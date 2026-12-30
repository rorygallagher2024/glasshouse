// Strict ES5 - node v0.12.2 on webOS 4 (LG OLED B8) has no ES6 support.
var say = require('./say');
var msg = say.msg;
var list = say.list;
var fs = require('fs');
var util = require('./util');
var readTrimmed = util.readTrimmed;
var execFile = require('./children').execFile;
var execFn = execFile;

var ADBLOCK_HOSTS_FILE = '/var/lib/tvweb/adblock_hosts';
// The repository's old name, kept: TVs' hosts files already carry this line,
// and it is how the blocker finds its own entries.
var ADBLOCK_MARKER = '# LG Ad & Telemetry Blackhole (lg-webos-dashboard)';
var ADBLOCK_LEGACY_MARKER = '# LG Ad & Telemetry Blackhole (lg-webos-mqtt)';
var ADBLOCK_FLAG_FILE = '/var/lib/tvweb/adblock_enabled';

var ADBLOCK_ADS = [
  'ad.lgappstv.com',
  'ad.lgsmartad.com',
  'info.lgsmartad.net',
  'lgad.cjpowercast.com',
  'ibis.lgappstv.com',
  'ibs.lgappstv.com',
  'lgsmartad.com',
  'rdx.lgtvcommon.com',
  'aic.lgtvcommon.com',
  'smartad.lge.com',
  'smartclip.com',
  'smartclip-services.com',
  'yumenetworks.com',
  // Alphonso is LG Ad Solutions' screen recognition (ACR) service. The TV asks
  // prov-lg for its setup and eulacheck for consent before anything else.
  'alphonso.tv',
  'lgads.tv',
  'ad-inserter.alphonso.tv',
  'config-overlay-ads.alphonso.tv',
  'prov-lg.alphonso.tv',
  'prov.alphonso.tv',
  'eulacheck.alphonso.tv',
  'bl-server.alphonso.tv',
  'clockskew.alphonso.tv',
  'acrdb.alphonso.tv',
  'ads.alphonso.tv',
  'api.alphonso.tv',
  'tvads.alphonso.tv',
  'sync.alphonso.tv',
  'tr.alphonso.tv',
  'tn.alphonso.tv',
  'insights.alphonso.tv',
  'bwlkup.alphonso.tv',
  // Seen on port 4433 from a factory-reset TV, while its setup still showed
  // the agreements unanswered (docs/ACR.md). Numbered siblings are not known.
  'eu-acr86.alphonso.tv',
  // Contacted by a B8 (OLED65B8SLC, webOS 4.4.3) in the UK on LG's own
  // settings (docs/ACR.md). No file on the TV names them.
  'eu-acr21.alphonso.tv',
  'eu-acr111.alphonso.tv',
  'eu-bl-server.alphonso.tv',
  'eu-clockskew.alphonso.tv',
  'cdn-aas-campaigns.alphonso.tv',
  // Ad companies the same TV went to when LG's Content Store opened, with
  // LG's optional agreements declined too.
  'eu-ssp-pix.adstk.io',
  'media.bidr.io',
  // Additional ad and APM endpoints in Life's Good Without Spying's lists;
  // their classification is upstream evidence, not a traffic capture here.
  'ruc.cdpbeacon.lgtvcommon.com',
  'eic-rum.elsa.lgecloudapm.com',
  'lgecloudapm.com',
  'tracking.lgtvsdp.com',
  // LG's remote diagnostics (/usr/sbin/remotediag on an OLED77C5PUA, webOS
  // 11.2.0): the servers it sends screen captures and logs to once LG support
  // starts a session. Nothing else names them.
  'rone-aic.lge.com',
  'rone-eic.lge.com',
  'rone-kic.lge.com',
  'rone-saic.lge.com',
  'rone-tv-aic.lge.com',
  'rone-tv-cic.lge.com',
  'rone-tv-eic.lge.com',
  'rone-tv-kic.lge.com',
  'rone-tv-saic.lge.com'
];

/*
 * The firmware builds these names with a prefix (gb.info.lgsmartad.com,
 * aic.cdpbeacon.lgtvcommon.com), and a hosts file only matches whole names. A
 * TV uses its own country code and LG's regional ones, so those are listed
 * rather than every country, which would cost the B8 ~4ms a lookup (74KB
 * table). The bare lgtvsdp.com and nextlgsdp.com families also serve the
 * Content Store, which is why only their rdx2 report subdomains are here: sdx
 * hands out us.rdx2.nextlgsdp.com as its report upload URL (getRdxServerUrl)
 * on a C4 on webOS 10.3.1. That one waits for the clock like the time servers
 * (see scheduleSdpBlock). The Content Store posts its request logs, with the
 * wired MAC address, to <store host's first label>.elastic.lgwebostv.com,
 * apart from the catalog.
 */
var ADBLOCK_REGIONAL = [
  'ad.lgsmartad.com',
  'info.lgsmartad.com',
  'ads.lgtvcommon.com',
  'videoads.lgtvcommon.com',
  'rdx2.lgtvsdp.com',
  'rdx2.nextlgsdp.com',
  'elastic.lgwebostv.com',
  'ibs.lgappstv.com',
  'ibsstat.lgappstv.com',
  'cdpbeacon.lgtvcommon.com',
  'cdpbeacon2.lgtvcommon.com',
  'wau.lgtvcommon.com',
  // adlogservice, a Python script LG updates over the air and runs through
  // com.webos.service.lsa, posts app and channel use with the TV's MAC address
  // to aic.api.adts.lgtvcommon.com (OLED77C5PUA, webOS 11.2.0). Its own config
  // gates it on the general terms alone, not on any advertising consent.
  'api.adts.lgtvcommon.com'
];
/*
 * LG's service regions, and the macro-regions its SDP names use, which its ad
 * hosts take too: a C1 (webOS 6.5) looked up eu7.info.lgsmartad.com, which no
 * tier blocked (#1556).
 */
var ADBLOCK_REGION_PREFIXES = ['aic', 'eic', 'kic', 'eu', 'eu7', 'af', 'as', 'la', 'me', 'na'];
// Until the TV has reported its country, the countries LG is seen using.
var ADBLOCK_FALLBACK_COUNTRIES = ['us', 'gb', 'au', 'br', 'ca', 'de', 'fr'];
var COUNTRY_FILE = '/var/lib/tvweb/country';

function countryPrefixes() {
  var country = (readTrimmed(COUNTRY_FILE) || '').toLowerCase();
  return /^[a-z]{2}$/.test(country) ? [country] : ADBLOCK_FALLBACK_COUNTRIES;
}

function regionPrefixes() {
  return ADBLOCK_REGION_PREFIXES.concat(countryPrefixes());
}

/*
 * Each name once, in order. Looked up rather than searched for: the full
 * tier's 392 names took a B8 (webOS 4.4) 14 ms, and the stats, Home's
 * heartbeat and its Home Assistant row all ask for a tier.
 */
function unique(list) {
  var seen = Object.create(null), out = [];
  for (var i = 0; i < list.length; i++) {
    if (seen[list[i]]) continue;
    seen[list[i]] = true;
    out.push(list[i]);
  }
  return out;
}

/**
 * @param {string[]} names
 * @param {string[]} [prefixes]
 * @param {string} [separator]
 */
function withPrefixes(names, prefixes, separator) {
  prefixes = prefixes || regionPrefixes();
  separator = separator || '.';
  var out = [];
  names.forEach(function (name) {
    out.push(name);
    for (var i = 0; i < prefixes.length; i++) out.push(prefixes[i] + separator + name);
  });
  return unique(out);
}

function adBlockAds() {
  return unique(ADBLOCK_ADS.concat(withPrefixes(ADBLOCK_REGIONAL)));
}

var ADBLOCK_PLATFORM = [
  'lgtvsdp.com',
  'us.lgtvsdp.com',
  'gb.lgtvsdp.com',
  'eu.lgtvsdp.com',
  'ngfts.lge.com',
  'aic-ngfts.lge.com',
  'eic-ngfts.lge.com',
  // From Huttunen's blocklist (docs/IMPLEMENTATION.md), not a capture of ours.
  // lgtviot.com is the ThinQ cloud, so the ThinQ app loses the TV on this tier.
  'lgchhomeapp.lgtvcommon.com',
  'lgtviot.com',
  // These also carry Home, account and pairing features, so they belong only
  // to Everything even where an upstream list groups them with tracking.
  'config.lgtvsdp.com',
  'thetake.com',
  'pnv.lgtvcommon.com',
  'wiseresource.lgtvcommon.com',
  'qcardservice.lgtvcommon.com',
  'ruc.homeprv.lgtvcommon.com',
  'ruc.nudge.lgtvcommon.com',
  'ruc.recommend.lgtvcommon.com',
  'ruc.service.lgtvcommon.com',
  'ruc.wiseconfig.lgtvcommon.com',
  'ruc.api.lgtviot.com',
  'ruc.commonpush.lgtviot.com',
  'ruc.push.lgtviot.com',
  'ruc.sports.lgtviot.com',
  'qt2-kic.lgtviot.com',
  'ruc-op-lss.lgthinq.com',
  'it-service.lgthinq.com',
  'lgthinq.com',
  'lss.lgthinq.com',
  'noti.lgthinq.com',
  'prd-api.lgthinq.com',
  // LG Channels depends on Pluto/Xumo as well as LG's own hosts.
  'eic.lgchhomeapp.lgtvcommon.com',
  'app-lgwebos.pluto.tv',
  'sp.pluto.tv',
  'tags.tiqcdn.com',
  'lg-channelplus-eu-beacons.xumo.com',
  'lg-channelplus-eu-mds.xumo.com',
  'bss.lgechannel.com',
  'lgechannel.com',
  'ueiwsp.com',
  'www.ueiwsp.com',
  // Amazon's Alexa SDK (libAVSCommon) fetches /generate_204 from it on a timer
  // to tell whether the TV is online, while Alexa runs; blocked, Alexa reads
  // the TV as offline.
  'avsxappcaptiveportal.com',
  // Google push messaging is a service endpoint, not an ad or telemetry host.
  'mtalk.google.com',
  'device-provisioning.googleapis.com',
  // The content CDN on webOS 11, from sdx's server list (OLED77C5PUA, 11.2.0).
  'ngfts.tv.wiselg.com',
  // Regional alias reported on a C4 running webOS 10.3.1.
  'eic-gfts.tv.wiselg.com',
  // Present in C5 firmware strings (webOS 10.3.1); no traffic captured.
  'dev-ruc-ngfts.tv.wiselg.com'
];

// These carry ThinQ and account services, so regional coverage belongs only
// in Everything. The firmware names are recorded in TV-RESEARCH.md.
var ADBLOCK_PLATFORM_REGIONAL = [
  'lgtviot.com',
  'api.lgtviot.com',
  'ocp.lgtviot.com',
  'commonpush.lgtviot.com',
  'push.lgtviot.com',
  'sports.lgtviot.com',
  'buddy.lgtviot.com',
  'lgeapi.com',
  // LG Channels' content API (cdp_service_secure): blocked, its /dashboard
  // and /gnb calls fail and the app shows NH501 (#1662). Its beacons,
  // cdpbeacon and cdpbeacon2, stay on Ads & telemetry.
  'cdpsvc.lgtvcommon.com'
];
// Blocking the Content Store's interface and recommendations breaks the store.
// Their documented variants use country prefixes (TV-RESEARCH.md).
var ADBLOCK_STORE_HOSTS = ['app.lgwebostv.com', 'lgrecommends.lgappstv.com'];
var ADBLOCK_HOME_HOSTS = ['cdplauncher.lgtvcommon.com', 'homeprv.lgtvcommon.com',
  'nudge.lgtvcommon.com', 'rdl.lgtvcommon.com', 'recommend.lgtvcommon.com',
  'service.lgtvcommon.com', 'wiseconfig.lgtvcommon.com'];
var ADBLOCK_THINQ_REGIONAL = ['connect-client.lgthinq.com', 'common.lgthinq.com',
  'iotservice.lgthinq.com', 'service.lgthinq.com', 'op-lss.lgthinq.com'];
// Home uses dotted service regions; ThinQ and OCP also use hyphenated ones.
var ADBLOCK_SERVICE_PREFIXES = ['aic', 'eic', 'kic'];

var ADBLOCK_SDP = [
  'nextlgsdp.com',
  'us.nextlgsdp.com',
  'gb.nextlgsdp.com',
  'de.nextlgsdp.com',
  'eu.nextlgsdp.com',
  // Documented macro-regions and WiseLG's RUC host share the clock gate.
  'af.nextlgsdp.com',
  'as.nextlgsdp.com',
  'la.nextlgsdp.com',
  'me.nextlgsdp.com',
  'na.nextlgsdp.com',
  'eu7.nextlgsdp.com',
  'ruc.tv.wiselg.com'
];
// Only these country7 names are documented upstream; do not invent de7 or gb7.
var ADBLOCK_SDP_VARIANT_COUNTRIES = ['au', 'br', 'cn', 'hk', 'id', 'il', 'jp',
  'kr', 'my', 'sg', 'tw', 'us', 'vn', 'za'];
/*
 * webOS 11 moved the service platform to tv.wiselg.com: on an OLED77C5PUA
 * (11.2.0) sdx's server list names <country>.tv.wiselg.com (US) for sign-in,
 * set-up, logging and Home, and <region>.tv.wiselg.com (AIC) for the Content
 * Store, search, app usage statistics (ibs) and the diagnostics report upload,
 * rdx/10.0.0/. One host serves them all, so it can only go with the platform,
 * and the clock comes from it there too (systemTimeSource "sdp"), so it waits
 * for the grace period as nextlgsdp.com does.
 */
var ADBLOCK_SDP_REGIONAL = ['tv.wiselg.com', 'nextlgsdp.com',
                            'ibs.nextlgsdp.com', 'ibsstat.nextlgsdp.com'];

function adBlockSdp() {
  var variants = countryPrefixes().filter(function (country) {
    return ADBLOCK_SDP_VARIANT_COUNTRIES.indexOf(country) !== -1;
  }).map(function (country) { return country + '7.nextlgsdp.com'; });
  return ADBLOCK_SDP.concat(withPrefixes(ADBLOCK_SDP_REGIONAL), variants);
}
var SDP_POLL_INTERVAL_MS = 3000;
var SDP_SLOW_POLL_INTERVAL_MS = 30000;
var SDP_SOURCE_WAIT_MS = 120000;
var sdpGraceActive = true;
var sdpAnySourceAccepted = false;
var sdpPollTimer = null;
var sdpCapTimer = null;


/*
 * The Homebrew Channel blackholes LG's update servers when its own flag file is
 * there, in a table it bind-mounts at boot - and it does that before running the
 * hooks that mount this one over the top (its startup.sh blocks at line 62 and
 * runs run-parts at 136). Switching this blocker on would otherwise switch its
 * update blocking off, silently, so its hosts go into this table too.
 */
var HBC_BLOCK_UPDATES_FLAG = '/var/luna/preferences/webosbrew_block_updates';
var MOUNTINFO = '/proc/self/mountinfo';
// The four names the Homebrew Channel's startup.sh blocks, plus /usr/sbin/update's
// dev endpoint (snu-dev) and download CDN (nsu, docs/development/TV-RESEARCH.md).
var HBC_UPDATE_HOSTS = ['snu.lge.com', 'su.lge.com', 'su-ssl.lge.com',
                        'snu-dev.lge.com', 'su-dev.lge.com', 'nsu.lge.com'];

/*
 * The owner's own list, uploaded from the dashboard. Only its names are kept,
 * apart from the lists above, and the table is built from both each time it
 * is written, so an update that adds or drops names in this version's lists
 * takes effect at the next start without the list being sent again. "add"
 * blocks the names with the tier's, "replace" blocks them instead of the
 * tier's; either way only while the blocker is on.
 */
var ADBLOCK_CUSTOM_FILE = '/var/lib/tvweb/adblock_custom.json';
var CUSTOM_MAX_NAMES = 10000;
var CUSTOM_SINK_ADDRS = { '0.0.0.0': 1, '127.0.0.1': 1, '::': 1, '::1': 1 };
var CUSTOM_NOT_NAMES = { 'localhost': 1, 'localhost.localdomain': 1, 'local': 1, 'broadcasthost': 1,
                         'ip6-localhost': 1, 'ip6-loopback': 1, 'ip6-localnet': 1, 'ip6-mcastprefix': 1,
                         'ip6-allnodes': 1, 'ip6-allrouters': 1, 'ip6-allhosts': 1, '0.0.0.0': 1 };
var customCache;   // undefined until read; null when there is no list

var CONSENT_LABELS = {
  acrAllowed:              [msg('srv.consent.acrAllowed', 'Screen content recognition'), msg('srv.consent.acrAllowed.detail', 'Lets LG identify what is on your screen to profile your viewing')],
  acrGdprAllowed:          [msg('srv.consent.acrGdprAllowed', 'Screen recognition (GDPR consent)'), msg('srv.consent.acrGdprAllowed.detail', 'The EU consent record for screen content recognition')],
  acrAdAllowed:            [msg('srv.consent.acrAdAllowed', 'Ads based on what you watch'), msg('srv.consent.acrAdAllowed.detail', 'Uses recognised screen content to target advertising')],
  customAdAllowed:         [msg('srv.consent.customAdAllowed', 'Personalised advertising'), msg('srv.consent.customAdAllowed.detail', 'Tailors the ads shown on your TV to you')],
  customadsAllowed:        [msg('srv.consent.customadsAllowed', 'Personalised advertising (secondary flag)'), msg('srv.consent.customadsAllowed.detail', 'A second personalised-advertising consent record')],
  cookiesAllowed:          [msg('srv.consent.cookiesAllowed', 'Advertising cookies'), msg('srv.consent.cookiesAllowed.detail', 'Stores cookies used for ad tracking')],
  thirdPartySharingAllowed:[msg('srv.consent.thirdPartySharingAllowed', 'Sharing your data with other companies'), msg('srv.consent.thirdPartySharingAllowed.detail', 'Passes your usage data to third parties')],
  additionalDataAllowed:   [msg('srv.consent.additionalDataAllowed', 'Additional usage data'), msg('srv.consent.additionalDataAllowed.detail', 'Extra analytics beyond what the TV needs to work')],
  remoteDiagAllowed:       [msg('srv.consent.remoteDiagAllowed', 'Remote diagnostics upload'), msg('srv.consent.remoteDiagAllowed.detail', 'Lets LG collect and upload diagnostic reports from your TV')],
  voiceAllowed:            [msg('srv.consent.voiceAllowed', 'Voice recordings'), msg('srv.consent.voiceAllowed.detail', 'Allows voice data to be collected and processed')],
  voice2Allowed:           [msg('srv.consent.voice2Allowed', 'Voice recordings (secondary flag)'), msg('srv.consent.voice2Allowed.detail', 'A second voice-data consent record')]
};

var CONSENT_LOCKED = {
  generalTermsAllowed: msg('srv.consent.locked.generalTerms', 'Acceptance of the terms themselves.'),
  networkAllowed:      msg('srv.consent.locked.network', 'Acceptance of network use.'),
  firstUseAllowed:     msg('srv.consent.locked.firstUse', 'Part of first-boot setup.'),
  allAllowed:          msg('srv.consent.locked.all', 'The Select-All. Read-only because whether writing it cascades to the other flags is untested.')
};

/*
 * Not listed at all. chpAllowed lets LG Channels change the channel list, which
 * is not tracking, and the TV accepts it again at every start-up with a notice
 * on screen (#359), so a switch for it could not stay off.
 */
var CONSENT_HIDDEN = { chpAllowed: true };

var CONSENT_GROUPS = [
  ['advertising', msg('srv.consent.group.advertising', 'Advertising')],
  ['watching',    msg('srv.consent.group.watching', 'What the TV watches and hears')],
  ['analytics',   msg('srv.consent.group.analytics', 'Analytics and sharing')],
  ['services',    msg('srv.consent.group.services', 'LG services')],
  ['unknown',     msg('srv.consent.group.unknown', 'No published description'),
   msg('srv.consent.group.unknown.note', 'The TV records these, but LG publishes nothing about them.')],
  ['platform',    msg('srv.consent.group.platform', 'Set on the TV itself'),
   msg('srv.consent.group.platform.note', 'Acceptance records rather than collection choices. Changed in the TV\'s own menus, under Settings \u203a General \u203a About This TV \u203a User Agreements.')]
];

var CONSENT_GROUP_OF = {
  customAdAllowed: 'advertising',
  customadsAllowed: 'advertising',
  cookiesAllowed: 'advertising',
  acrAdAllowed: 'advertising',

  acrAllowed: 'watching',
  acrGdprAllowed: 'watching',
  voiceAllowed: 'watching',
  voice2Allowed: 'watching',

  additionalDataAllowed: 'analytics',
  remoteDiagAllowed: 'analytics',
  thirdPartySharingAllowed: 'analytics',

  acrOnAllowed: 'watching',
  marketingOnAllowed: 'advertising',
  shoppingOnAllowed: 'advertising',

  networkAllowed: 'platform',
  generalTermsAllowed: 'platform',
  firstUseAllowed: 'platform',
  allAllowed: 'platform'
};

/*
 * Flags LG leaves unnamed, known by the agreement their mapping requires. By
 * agreement rather than by key, since which numbered slot LG uses for what can
 * differ by region: on UK firmware additional1Allowed maps to the Data
 * Partners Agreement, and acr2 reads it, logging it as "DPA". takeOnAllowed
 * maps to S_TAK, the Who.Where.What? agreement run with TheTake, and livepick
 * reads it. marketingOnAllowed maps to S_MKT and is read by sdx, which sends
 * the accepted terms to LG.
 */
var CONSENT_BY_DOCUMENT = {
  S_DPA: [msg('srv.consent.dpa', 'Sharing viewing data with data partners'),
          msg('srv.consent.dpa.detail', 'Lets LG and Alphonso, its screen recognition partner, pass viewing and device information to other companies for ad measurement and analytics'), 'analytics'],
  S_TAK: ['Who.Where.What?',
          msg('srv.consent.tak.detail', 'LG\'s content discovery, run with TheTake: identifies people, places and products in what is on screen, using viewing information that can include captured images of it'), 'watching'],
  S_MKT: [msg('srv.consent.mkt', 'Marketing messages'),
          msg('srv.consent.mkt.detail', 'Lets LG show marketing pop-ups and notifications on the TV: special offers and news about its content and services'), 'advertising']
};

// Named from what reads them, where no agreement of their own names them.
// adoverlay-service, which places ads over live TV, reads shoppingOnAllowed
// with customadsAllowed and acrOnAllowed. A C9 (webOS 4.10.2) has no such
// service, and there acr2 reads acrOnAllowed (#629).
// additional3Allowed: only sam names it, among additional1 to 5, to hold back
// an app whose requiredEULA is additional3; no app on a C6 (webOS 11.2.0) asks
// for it. Where a firmware ties it to an agreement of its own,
// CONSENT_BY_DOCUMENT names it first.
var CONSENT_READ_BY = {
  shoppingOnAllowed: msg('srv.consent.shoppingOn.detail', 'Read by the service that places ads and offers over live TV, alongside personalised advertising'),
  additional3Allowed: msg('srv.consent.additional3.detail', 'Read only by LG\'s app launcher, which holds back an app that asks for it while it is off. No app was found to ask for it.')
};

function consentByDocument(key) {
  if (CONSENT_LOCKED[key]) return null;
  var docs = loadConsentGroups()[key] || [];
  for (var i = 0; i < docs.length; i++) if (CONSENT_BY_DOCUMENT[docs[i]]) return CONSENT_BY_DOCUMENT[docs[i]];
  return null;
}

var CONSENT_NAMES = {
  networkAllowed:      msg('srv.consent.name.networkAllowed', 'Network use'),
  marketingOnAllowed:  msg('srv.consent.name.marketingOnAllowed', 'Marketing'),
  shoppingOnAllowed:   msg('srv.consent.name.shoppingOnAllowed', 'Shopping on live TV'),
  generalTermsAllowed: msg('srv.consent.name.generalTermsAllowed', 'Terms of Use and Privacy Policy'),
  acrOnAllowed:        msg('srv.consent.name.acrOnAllowed', 'Screen recognition (master consent)'),
  allAllowed:          msg('srv.consent.name.allAllowed', 'Select All')
};

var PRIVACY_DAEMONS = {
  acr2:       [msg('srv.daemon.acr2', 'Content recognition service'), msg('srv.daemon.acr2.detail', 'Identifies what is on screen'), 'bus'],
  admanager:  [msg('srv.daemon.admanager', 'Advertising service'), msg('srv.daemon.admanager.detail', 'Fetches and displays ads on the TV'), 'bus'],
  uploadd:    [msg('srv.daemon.uploadd', 'Diagnostics uploader'), msg('srv.daemon.uploadd.detail', 'Sends diagnostic data to LG'), 'upstart'],
  rdxd:       [msg('srv.daemon.rdxd', 'Diagnostics collector'), msg('srv.daemon.rdxd.detail', 'Gathers crash and diagnostic reports'), 'upstart']
};

/** @type {typeof import('./services')} */
var servicesModule = null;

/*
 * The bus starts some of LG's services on demand: their service file says
 * Type=dynamic, and ls-hubd runs the program the first time anything calls
 * one. com.webos.service.acr (acr2) and com.webos.service.admanager are such
 * on a CX (webOS 5.6.2) and a C5 (webOS 10.3.1), so a status query would start
 * either one again after it was stopped. On webOS 11, Luna's Type=dynamic
 * service files (acr2, admanager, voiceinput_sound) live under
 * /usr/share/luna-service2/services.d while /usr/share/dbus-1/system-services
 * holds only a few non-Luna D-Bus services. Such a service is asked only while
 * it runs. Read once: the files are on the read-only rootfs.
 */
var BUS_DIRS = [
  '/usr/share/luna-service2/services.d',
  '/usr/share/dbus-1/system-services',
  '/mnt/otycabi/usr/share/luna-service2/services.d',
  '/mnt/otncabi/usr/share/luna-service2/services.d'
];
var onDemand = null;

function onDemandPrograms() {
  if (onDemand) return onDemand;
  onDemand = {};
  BUS_DIRS.forEach(function (dir) {
    var files = [];
    try { files = fs.readdirSync(dir); } catch (e) {}
    files.forEach(function (f) {
      if (!/\.service$/.test(f)) return;
      var text = readTrimmed(dir + '/' + f) || '';
      if (!/^Type\s*=\s*dynamic\s*$/m.test(text)) return;
      var exec = /^Exec\s*=\s*(\S+)/m.exec(text), names = /^Name\s*=\s*(.+)$/m.exec(text);
      if (!exec || !names) return;
      names[1].split(';').forEach(function (n) {
        n = n.trim();
        if (n && !onDemand[n]) onDemand[n] = exec[1];
      });
    });
  });
  return onDemand;
}

// Whether a call to service would start it: started on demand, and its
// program not among psText's (ps -eo args).
// The commands running, as the first word of each ps -eo args line: a process
// that only names a program in its arguments (a grep, a shell) is not it.
function psCommands(psText) {
  var cmds = {};
  String(psText || '').split('\n').forEach(function (line) {
    var cmd = line.trim().split(/\s+/)[0];
    if (cmd) cmds[cmd] = true;
  });
  return cmds;
}

function wouldStart(service, psText) {
  var prog = onDemandPrograms()[service];
  if (!prog) return false;
  var cmds = psCommands(psText);
  return !(cmds[prog] || cmds[prog.split('/').pop()]);
}

var psArgs = function (cb) {
  execFn('/bin/ps', ['-eo', 'args'], { timeout: 4000 }, function (err, stdout) {
    cb(String(stdout || ''));
  });
};

// cb(answer), or cb(null) without asking where asking would start the service.
function askIfRunning(idle, uri, cb) {
  if (idle) return cb(null);
  luna(uri, {}, cb);
}

// The TV's own Limit ad tracking setting: true or false, or null where it has none.
function readLmt(cb) {
  luna('com.webos.settingsservice/getSystemSettings', { category: 'general', keys: ['lmt'] }, function (r) {
    var v = r && r.settings && r.settings.lmt;
    cb(v === undefined || v === null ? null : String(v).toLowerCase() === 'on');
  });
}

var luna = null;
var lunaCached = null;
var config = {};
var cachedAdBlockActive = null;
var lastAdBlockCheck = 0;
var cachedPrivacy = null;
/** @type {typeof import('./lgsettings')} */
var lgSettingsModule = null;
/** @type {typeof import('./apphosts')} */
var appHostsModule = null;
var lastPrivacyCheck = 0;
var privacyGeneration = 0;
var privacyInFlight = null;
var consentGroups = null;
var consentMapFound = false;

function clearCache() {
  cachedPrivacy = null;
  cachedAdBlockActive = null;
  privacyGeneration++;
  privacyInFlight = null;
}

function syncAppHosts() {
  if (appHostsModule) appHostsModule.sync();
  syncAirplayKeyCheck();
}

/*
 * AirPlay's first pairing after each power-on has the daemon ask
 * com.webos.service.mfi to check the TV's MFi key with LG, through sdx's
 * sdp_airplay service on <country>.nextlgsdp.com. With that blocked,
 * downloadKey answers -5 and the daemon waits 10 s, longer than the iPhone,
 * which says "Unable to Connect" (a B4, webOS 10.3.2, #1434). The daemon
 * skips the check while /tmp/mfi_key_requested exists, and a power-on deletes
 * that file but not a directory with something in it. So while this table
 * blocks the TV's country's time server, the directory is kept, with a folder of
 * Glasshouse's in it; once it does not, that folder goes, and the directory
 * if empty, and LG's check runs again. The key itself is still read from
 * the TV's secure store.
 */
var AIRPLAY_KEY_FLAG = '/tmp/mfi_key_requested';
var AIRPLAY_KEY_MINE = 'glasshouse';
var airplayFlagError = '';
// The file calls it makes, for a test to give it a filesystem of its own.
var airplayFs = fs;

// The host sdx gives sdp_airplay is the TV's country's: AE.nextlgsdp.com on a
// B4 set to the UAE. Ads & telemetry blocks rdx2.nextlgsdp.com but not it.
function blocksSdp() {
  if (!isTableMounted()) return false;
  var hosts = [];
  countryPrefixes().forEach(function (cc) { hosts.push(cc + '.nextlgsdp.com', cc + '.tv.wiselg.com'); });
  return adBlockList(flagMode()).some(function (n) { return hosts.indexOf(n) !== -1; });
}

function syncAirplayKeyCheck() {
  var mine = AIRPLAY_KEY_FLAG + '/' + AIRPLAY_KEY_MINE;
  try {
    if (blocksSdp()) {
      var st = null;
      try { st = airplayFs.lstatSync(AIRPLAY_KEY_FLAG); } catch (e) {}
      // The daemon's own marker: a file, which a power-on deletes.
      if (st && !st.isDirectory()) airplayFs.unlinkSync(AIRPLAY_KEY_FLAG);
      if (!st || !st.isDirectory()) airplayFs.mkdirSync(AIRPLAY_KEY_FLAG);
      if (!airplayFs.existsSync(mine)) {
        airplayFs.mkdirSync(mine);
        console.log('adblock: AirPlay skips LG\'s MFi key check while the time servers are blocked');
      }
    } else if (airplayFs.existsSync(mine)) {
      airplayFs.rmdirSync(mine);
      try { airplayFs.rmdirSync(AIRPLAY_KEY_FLAG); } catch (e) { /* the daemon's or another tool's, still in use */ }
      console.log('adblock: AirPlay checks its MFi key with LG again');
    }
    airplayFlagError = '';
  } catch (e) {
    if (airplayFlagError !== e.message) console.error('adblock: could not set AirPlay\'s key check: ' + e.message);
    airplayFlagError = e.message;
  }
}

function storeHost() {
  try {
    var j = JSON.parse(readTrimmed('/var/palm/data/com.webos.appInstallService/serverInfo') || '{}');
    var m = /^[a-z]+:\/\/([^\/:?#]+)/i.exec(String(j.serverUrl || ''));
    return m ? m[1].toLowerCase() : null;
  } catch (e) { return null; }
}

function isSdpGracePeriodActive() {
  return sdpGraceActive;
}

function adBlockPlatformBase() {
  return ADBLOCK_PLATFORM.concat(withPrefixes(ADBLOCK_PLATFORM_REGIONAL),
    withPrefixes(ADBLOCK_STORE_HOSTS, countryPrefixes()),
    withPrefixes(ADBLOCK_HOME_HOSTS, ADBLOCK_SERVICE_PREFIXES),
    withPrefixes(['ocp.lgtviot.com'], ADBLOCK_SERVICE_PREFIXES, '-'),
    withPrefixes(ADBLOCK_THINQ_REGIONAL, ADBLOCK_SERVICE_PREFIXES, '-'));
}

function adBlockPlatform() {
  var list = adBlockPlatformBase();
  var host = storeHost();
  // The TV sets its clock from the SDP servers' X-Server-Time header, not NTP
  // (systemTimeSource "sdp" on a C2, and on a C5 on webOS 11.2), so after a
  // power cut they are left reachable until the time is valid: see
  // scheduleSdpBlock. On webOS 11 the store host is one of them.
  var later = adBlockSdp();
  if (host && isSdpName(host)) later.push(host);
  else if (host) list.push(host);
  if (!isSdpGracePeriodActive()) list = list.concat(later);
  return unique(list);
}

// This version's own names for a tier, without the owner's list.
function ownBlockList(mode) {
  if (mode === 'off') return [];
  var list = mode === 'full' ? adBlockAds().concat(adBlockPlatform()) : adBlockAds();
  return isSdpGracePeriodActive() ? list.filter(function (n) { return !isSdpName(n); }) : list;
}

function isSdpName(name) {
  return /(^|\.)(nextlgsdp\.com|tv\.wiselg\.com)$/.test(name);
}

// What the table blocks for a tier, the owner's list included.
function adBlockList(mode) {
  var own = ownBlockList(mode);
  var c = customHosts();
  if (mode === 'off' || !c || !c.enabled) return own;
  // The TV's clock comes from nextlgsdp.com: see scheduleSdpBlock.
  var names = isSdpGracePeriodActive() ? c.names.filter(function (n) { return !isSdpName(n); }) : c.names;
  if (c.mode === 'replace') return names.slice();
  var seen = {};
  own.forEach(function (n) { seen[n] = 1; });
  return own.concat(names.filter(function (n) { return !seen[n]; }));
}

/*
 * The names in a hosts file or a plain list of names. A line that points a
 * name at an address other than a blackhole one is a redirect, not a block,
 * and is counted rather than taken. A name needs a dot, and a line with no
 * address holds one name, as a plain list does: an ordinary text file read
 * word by word gave "the" and "on" as names to block.
 */
function parseCustomHosts(text) {
  var names = [];
  var seen = {};
  var skipped = 0;
  String(text || '').split(/\r?\n/).forEach(function (raw) {
    var line = raw.replace(/#.*/, '').trim();
    if (!line) return;
    var parts = line.split(/\s+/);
    if (/^[0-9.]+$/.test(parts[0]) || parts[0].indexOf(':') !== -1) {
      if (!CUSTOM_SINK_ADDRS[parts[0]]) { skipped++; return; }
      parts = parts.slice(1);
    } else if (parts.length > 1) {
      skipped++;
      return;
    }
    parts.forEach(function (n) {
      n = n.toLowerCase().replace(/\.$/, '');
      if (CUSTOM_NOT_NAMES[n] || seen[n]) return;
      if (!/^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)+$/.test(n) || n.length > 253 ||
          /\.\d+$/.test(n)) {
        skipped++;
        return;
      }
      seen[n] = 1;
      names.push(n);
    });
  });
  return { names: names, skipped: skipped };
}

function customHosts() {
  if (customCache !== undefined) return customCache;
  customCache = null;
  try {
    var j = JSON.parse(fs.readFileSync(ADBLOCK_CUSTOM_FILE, 'utf8'));
    if (j && Array.isArray(j.names) && j.names.length && (j.mode === 'add' || j.mode === 'replace')) {
      // Switched off, the list stays on the TV and nothing in it is blocked.
      customCache = { mode: j.mode, names: j.names, updated: j.updated || null, enabled: j.enabled !== false,
                      file: typeof j.file === 'string' ? j.file : null };
    }
  } catch (e) {}
  return customCache;
}

// How the owner's list stands against this version's list for the tier in use.
function customSummary() {
  var c = customHosts();
  if (!c) return null;
  var mode = flagMode();
  var own = ownBlockList(mode === 'off' ? 'ads' : mode);
  var inList = {};
  c.names.forEach(function (n) { inList[n] = 1; });
  var shared = own.filter(function (n) { return inList[n]; }).length;
  return {
    mode: c.mode,
    enabled: c.enabled,
    file: c.file,
    count: c.names.length,
    updated: c.updated,
    shared: shared,
    ownCount: own.length,
    blocked: mode === 'off' ? 0 : adBlockList(mode).length
  };
}

/*
 * opts: { mode: 'add' | 'replace', text, file } to upload a list, which also
 * switches it on; { mode } alone to change how the kept one is used;
 * { enabled } alone to switch it on or off, keeping it; { clear: true } to
 * remove it. The table is rewritten at once if the blocker is on.
 */
function setCustomHosts(opts, cb) {
  opts = opts || {};
  var fail = function (error) {
    console.log('adblock: hosts list refused: ' + error);
    cb({ ok: false, error: error });
  };
  if (opts.clear) {
    try {
      if (fs.existsSync(ADBLOCK_CUSTOM_FILE)) fs.unlinkSync(ADBLOCK_CUSTOM_FILE);
    } catch (e) {
      return fail(msg('srv.adblock.custom.saveFailed', 'could not save your hosts list: {error}', { error: e.message }));
    }
    customCache = undefined;
    console.log('adblock: hosts list removed');
    return applyCustom(cb, { skipped: 0 });
  }
  var kept = customHosts();
  if (typeof opts.enabled === 'boolean' && opts.mode === undefined && opts.text === undefined) {
    if (!kept) return fail(msg('srv.adblock.custom.none', 'no hosts list has been uploaded'));
    opts.mode = kept.mode;
  }
  if (opts.mode !== 'add' && opts.mode !== 'replace') {
    return fail(msg('srv.adblock.custom.badMode', 'mode must be add or replace'));
  }
  var names;
  var skipped = 0;
  if (typeof opts.text === 'string') {
    var parsed = parseCustomHosts(opts.text);
    names = parsed.names;
    skipped = parsed.skipped;
    if (!names.length) return fail(msg('srv.adblock.custom.empty', 'No host names found in the file. A hosts file has lines such as 0.0.0.0 ads.example.com, and a plain list has one name on each line.'));
    if (names.length > CUSTOM_MAX_NAMES) {
      return fail(msg('srv.adblock.custom.tooMany', 'the file has {n} names; the most the TV takes is {max}',
                      { n: names.length, max: CUSTOM_MAX_NAMES }));
    }
  } else {
    var c = customHosts();
    if (!c) return fail(msg('srv.adblock.custom.none', 'no hosts list has been uploaded'));
    names = c.names;
  }
  var uploaded = typeof opts.text === 'string';
  var enabled = uploaded ? true : (typeof opts.enabled === 'boolean' ? opts.enabled : kept.enabled);
  try {
    fs.writeFileSync(ADBLOCK_CUSTOM_FILE, JSON.stringify({
      mode: opts.mode, names: names, enabled: enabled,
      // The name it had on the computer, only to show which list this is.
      file: uploaded ? String(opts.file || '').replace(/[\u0000-\u001f]/g, '').slice(0, 120) || null : kept.file,
      updated: uploaded ? new Date().toISOString() : kept.updated
    }), 'utf8');
  } catch (e) {
    return fail(msg('srv.adblock.custom.saveFailed', 'could not save your hosts list: {error}', { error: e.message }));
  }
  customCache = undefined;
  console.log('adblock: hosts list ' + (uploaded ? 'saved, ' + names.length + ' names, ' + skipped + ' left out' : 'kept') +
              ', ' + (opts.mode === 'add' ? 'with' : 'instead of') + ' the built-in list, ' + (enabled ? 'on' : 'off'));
  applyCustom(cb, { skipped: skipped });
}

function applyCustom(cb, extra) {
  var reply = function (err) {
    clearCache();
    cb({ ok: !err, error: err || undefined, custom: customSummary(), skipped: extra.skipped });
  };
  if (flagMode() === 'off' || !isTableMounted()) return reply(null);
  applyHostsTable(reply);
}

// Whether the clock wait applies: a tier or the owner's list naming a host under the time servers' domain.
function waitsForSdp(mode) {
  if (mode === 'full' || (mode === 'ads' && adBlockAds().some(isSdpName))) return true;
  var c = customHosts();
  return mode !== 'off' && !!c && c.enabled && c.names.some(isSdpName);
}

// Whether this server's table is over /etc/hosts, for ads, updates or both.
function isTableMounted() {
  var now = Date.now();
  if (cachedAdBlockActive !== null && (now - lastAdBlockCheck < 30000)) {
    return cachedAdBlockActive;
  }
  try {
    var hosts = fs.readFileSync('/etc/hosts', 'utf8');
    cachedAdBlockActive = hosts.indexOf(ADBLOCK_MARKER) !== -1 || hosts.indexOf(ADBLOCK_LEGACY_MARKER) !== -1;
    lastAdBlockCheck = now;
    return cachedAdBlockActive;
  } catch (e) {
    return false;
  }
}

function flagMode() {
  var flag = readTrimmed(ADBLOCK_FLAG_FILE);
  return !flag ? 'off' : flag === 'ads' ? 'ads' : 'full';
}

function adBlockMode() {
  return isTableMounted() ? flagMode() : 'off';
}

function isAdBlockActive() {
  return adBlockMode() !== 'off';
}

/*
 * Whether the table in use blocks a name, from the names it holds rather than
 * the tier: the SDP clock wait and the owner's list both change what a tier
 * blocks. 'level' where the tier's own list has it, 'list' where only the
 * owner's list does, null where it is reachable.
 */
function blockedBy(name) {
  var mode = adBlockMode();
  name = String(name || '').toLowerCase();
  if (mode === 'off' || !name || adBlockList(mode).indexOf(name) === -1) return null;
  var c = customHosts();
  var replaced = c && c.enabled && c.mode === 'replace';
  return !replaced && ownBlockList(mode).indexOf(name) !== -1 ? 'level' : 'list';
}

function tvUpdatesBlocked() {
  return fs.existsSync(HBC_BLOCK_UPDATES_FLAG);
}

/*
 * Answer device scans on the TV, until 0.139: each address on the TV's network
 * named as itself in the table. iconnectivity does not read the table (#244),
 * so it was taken out. A flag left by it is removed at start and the table
 * rebuilt without those lines, which are still told apart from other tools'.
 */
var OLD_LOCAL_LOOKUPS_FLAG = '/var/lib/tvweb/local_lookups';

function ip4Number(ip) {
  var p = String(ip).split('.');
  if (p.length !== 4) return null;
  var n = 0;
  for (var i = 0; i < 4; i++) {
    var b = +p[i];
    if (!/^\d{1,3}$/.test(p[i]) || b > 255) return null;
    n = n * 256 + b;
  }
  return n;
}

function isLocalLookupLine(line) {
  var parts = String(line).trim().split(/\s+/);
  return parts.length === 2 && parts[0] === parts[1] && ip4Number(parts[0]) !== null;
}

// Whether the table must be up: for a tier or update blocking.
function tableWanted(mode) {
  return mode !== 'off' || tvUpdatesBlocked();
}

// Both families for every name. A sinkhole with no AAAA record leaves the
// resolver to ask DNS for one, and the connection goes through on IPv6.
function sinkhole(lines, host) {
  lines.push('0.0.0.0\t' + host);
  lines.push('::\t' + host);
}

// Heads the lines this table carries over from other tools; 50-tvweb.sh writes it too.
var KEPT_HEADER = '# Kept from /etc/hosts, where other tools put them';

// The table's own comment lines, never carried over as another tool's.
var UPDATES_HEADER = '# TV software updates, blocked by the flag the Homebrew Channel also uses';
function ownComment(line) {
  return line === ADBLOCK_MARKER || line === ADBLOCK_LEGACY_MARKER || line === KEPT_HEADER || line === UPDATES_HEADER;
}

/*
 * Lines other tools put in /etc/hosts, such as AmazOff's redirect of Amazon's
 * player to a local nginx, and other blockers' sinkholes (Life's Good Without
 * Spying and LG App Update Blocker, #1370). Rewriting the table, or mounting
 * it, would otherwise drop them. In this table's own file, its sinkholes are
 * its own until KEPT_HEADER, or until another tool's comment, as a boot hook
 * appending its section leaves one; in another tool's file every sinkhole is
 * that tool's. A line is never kept if it is a localhost line, or a
 * non-sinkhole naming a host the table decides on: the Homebrew Channel points
 * the update servers at 127.0.0.1 and ::1 (a C4 on webOS 10.3.1), and those
 * must not outlive update blocking being switched off.
 *
 * Another tool's comments go with the lines after them, in their order: Life's
 * Good Without Spying looks for its marker in /etc/hosts to know its block is
 * up (#1716). A comment followed by nothing kept, such as the Homebrew
 * Channel's over its update lines, is left out, and the table's own never
 * kept. 50-tvweb.sh carries them over at boot the same way.
 */
function foreignHostsLines(text) {
  var managed = adBlockAds().concat(adBlockPlatformBase(), adBlockSdp(), HBC_UPDATE_HOSTS);
  var kept = [];
  var comments = [];
  text = String(text || '');
  var ours = text.indexOf(ADBLOCK_MARKER) !== -1 || text.indexOf(ADBLOCK_LEGACY_MARKER) !== -1;
  var othersSinkholes = !ours;
  var keep = function (line) {
    comments.forEach(function (c) { if (kept.indexOf(c) === -1) kept.push(c); });
    comments = [];
    if (kept.indexOf(line) === -1) kept.push(line);
  };
  var lines = text.split('\n');
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (!line) continue;
    if (line.charAt(0) === '#') {
      if (line === KEPT_HEADER) othersSinkholes = true;
      if (ownComment(line)) { comments = []; continue; }
      othersSinkholes = true;
      comments.push(line);
      continue;
    }
    if (/^(0\.0\.0\.0|::)\s/.test(line)) {
      if (othersSinkholes) keep(line);
      else comments = [];
      continue;
    }
    var names = line.split(/\s+/).slice(1);
    if (/localhost|ip6-/.test(line) || isLocalLookupLine(line) ||
        names.some(function (n) { return managed.indexOf(n.toLowerCase()) !== -1; })) {
      comments = [];
      continue;
    }
    keep(line);
  }
  return kept;
}

function currentForeignHostsLines() {
  try {
    return foreignHostsLines(fs.readFileSync('/etc/hosts', 'utf8'));
  } catch (e) {
    return [];
  }
}

function adBlockHostsTable(mode, foreign) {
  var list = adBlockList(mode);
  var lines = [
    '127.0.0.1\tlocalhost.localdomain\tlocalhost',
    '::1\tlocalhost ip6-localhost ip6-loopback',
    'fe00::0\tip6-localnet',
    'ff00::0\tip6-mcastprefix',
    'ff02::1\tip6-allnodes',
    'ff02::2\tip6-allrouters',
    '',
    ADBLOCK_MARKER
  ];
  for (var i = 0; i < list.length; i++) sinkhole(lines, list[i]);
  if (tvUpdatesBlocked()) {
    lines.push('', UPDATES_HEADER);
    for (var u = 0; u < HBC_UPDATE_HOSTS.length; u++) sinkhole(lines, HBC_UPDATE_HOSTS[u]);
  }
  // Kept even where the tier blocks the same name: the tool's line must
  // outlive the tier being switched off.
  if (foreign && foreign.length) {
    lines.push('', KEPT_HEADER);
    lines.push.apply(lines, foreign);
  }
  lines.push('');
  return lines.join('\n');
}

// In place, not renamed over: app jails bind-mount this file as their hosts.
function writeHostsTable(mode) {
  fs.writeFileSync(ADBLOCK_HOSTS_FILE, adBlockHostsTable(mode, currentForeignHostsLines()), 'utf8');
}

function clearSdpTimer() {
  if (sdpPollTimer) {
    clearInterval(sdpPollTimer);
    sdpPollTimer = null;
  }
  if (sdpCapTimer) {
    clearTimeout(sdpCapTimer);
    sdpCapTimer = null;
  }
  sdpAnySourceAccepted = false;
}

function finalizeSdpBlock(logMsg) {
  clearSdpTimer();
  if (!sdpGraceActive) return;
  sdpGraceActive = false;
  if (logMsg) console.log(logMsg);
  if (waitsForSdp(flagMode())) {
    try {
      writeHostsTable(flagMode());
      clearCache();
      if (isTableMounted()) syncAppHosts();
    } catch (e) {}
  }
}

function isTimeValid(r) {
  if (!r || r.returnValue === false) return false;
  var v = (r.timeValid !== undefined) ? r.timeValid : r.timevalid;
  if (v !== undefined) return v === true || v === 'true';
  // Older webOS versions (such as webOS 4 on the B8) omit timeValid: verify
  // the UTC timestamp has advanced past epoch into a modern year.
  var utc = Number(r.utc);
  return !isNaN(utc) && utc > 1577836800;
}

function isSdpSource(r) {
  if (!r) return false;
  var s = (r.systemTimeSource || r.source || r.timeSource || '');
  return typeof s === 'string' && s.toLowerCase() === 'sdp';
}

function checkSdpClockSync(isFirstCheck) {
  if (!luna) {
    finalizeSdpBlock('adblock: no luna wrapper; closing SDP grace period');
    return;
  }
  luna('com.webos.service.systemservice/time/getSystemTime', {}, function (r) {
    if (!sdpGraceActive) return;

    var valid = isTimeValid(r);
    var isSdp = isSdpSource(r);

    // On a restart / warm boot, the clock is already valid: skip the grace window.
    if (isFirstCheck && valid) {
      finalizeSdpBlock('adblock: system time already valid; skipping SDP grace period');
      return;
    }

    // On cold boot, block once timeValid with source sdp is reported.
    if (valid && isSdp) {
      finalizeSdpBlock('adblock: SDP clock sync complete (timeValid with source sdp); nextlgsdp.com blocked');
      return;
    }
    if (valid && sdpAnySourceAccepted) {
      finalizeSdpBlock('adblock: system time valid from another source; nextlgsdp.com blocked');
      return;
    }

    // If initial check was invalid (cold boot), start polling and cap timer.
    if (isFirstCheck && !sdpPollTimer) {
      startSdpPolling();
    }
  });
}

function pollSdpClockSync(intervalMs) {
  if (sdpPollTimer) clearInterval(sdpPollTimer);
  sdpPollTimer = setInterval(function () {
    checkSdpClockSync(false);
  }, intervalMs);
  if (sdpPollTimer && sdpPollTimer.unref) sdpPollTimer.unref();
}

function acceptAnyTimeSource() {
  sdpCapTimer = null;
  if (!sdpGraceActive) return;
  sdpAnySourceAccepted = true;
  console.log('adblock: no SDP clock sync after 120s; nextlgsdp.com stays reachable until the time is valid');
  pollSdpClockSync(SDP_SLOW_POLL_INTERVAL_MS);
}

function startSdpPolling() {
  if (sdpPollTimer || sdpCapTimer) return;
  sdpCapTimer = setTimeout(acceptAnyTimeSource, SDP_SOURCE_WAIT_MS);
  if (sdpCapTimer && sdpCapTimer.unref) sdpCapTimer.unref();
  pollSdpClockSync(SDP_POLL_INTERVAL_MS);
}

/*
 * Leaves nextlgsdp.com unblocked until getSystemTime reports timeValid with
 * source sdp, and skips the window when the time is already valid, as after
 * a restart. Blocking it before the clock is set would leave the TV with the
 * wrong time until the next boot, and every HTTPS connection failing with it,
 * so after two minutes a valid time from any source, such as one set by hand,
 * closes the window instead, and nothing short of that does.
 */
function scheduleSdpBlock() {
  if (!sdpGraceActive) return;
  if (sdpPollTimer || sdpCapTimer) return;
  checkSdpClockSync(true);
}

/*
 * Whether the mount on top of /etc/hosts is the Homebrew Channel's update
 * block: its start-up binds /tmp/hosts there, which the mount table lists as
 * /hosts on a tmpfs (webOS 10.3.2, Homebrew Channel 0.7.3). Another tool's
 * layer is a file of its own, and where the table cannot be read nothing is
 * taken for the Homebrew Channel's.
 */
function hbcLayerOnTop() {
  var top = topHostsLayer();
  return !!top && top.fstype === 'tmpfs' && top.root === '/hosts';
}

// The mount on top of /etc/hosts, from the mount table, or null.
function topHostsLayer() {
  var info;
  try { info = fs.readFileSync(MOUNTINFO, 'utf8'); } catch (e) { return null; }
  var layers = [], parents = {};
  info.split('\n').forEach(function (line) {
    var sides = line.split(' - ');
    var parts = sides[0].split(' ');
    if (sides.length < 2 || parts[4] !== '/etc/hosts') return;
    layers.push({ id: parts[0], root: parts[3], fstype: sides[1].split(' ')[0],
                  shared: parts.slice(6).some(function (f) { return /^shared:/.test(f); }) });
    parents[parts[1]] = true;
  });
  // The top one is the one no other is mounted on.
  return layers.filter(function (l) { return !parents[l.id]; })[0] || null;
}

/*
 * Binds the table over /etc/hosts. Where /etc/hosts is itself a mount shared
 * with others, a mount on it reaches them too: on a B4 (webOS 10.3.2) the
 * table also covered Life's Good Without Spying's file, which that tool's
 * layer is bound from (#1571); on a C2 (webOS 9.2) it also covered /tmp/hosts.
 * Made a slave first, /etc/hosts stops passing the bind on. The table's own
 * new bind mount still inherits the peer group of /var/lib (shared:39), so
 * /etc/hosts is made a slave again after binding; otherwise a mount another
 * tool puts over /etc/hosts later propagates back onto adblock_hosts (#1712).
 */
function isOwnHostsLayer(layer) {
  return !!(layer && layer.root && /\/adblock_hosts$/.test(layer.root));
}

function makeHostsSlave(cb) {
  var top = topHostsLayer();
  if (!top || !top.shared) return cb();
  execFn('/bin/mount', ['--make-slave', '/etc/hosts'], { timeout: 3000 }, function (err) {
    if (err) console.log('adblock: could not keep the table to /etc/hosts alone: ' + (err.message || err));
    cb();
  });
}

function mountTable(cb) {
  makeHostsSlave(function () {
    execFn('/bin/mount', ['--bind', ADBLOCK_HOSTS_FILE, '/etc/hosts'], { timeout: 3000 }, function (err) {
      if (err) return cb(err);
      makeHostsSlave(function () { cb(null); });
    });
  });
}

/*
 * Puts other tools' lines, written into the table while it was up, into the
 * /etc/hosts now under it, where that can be written: Life's Good Without
 * Spying's file on a B4, LG's /tmp/hosts on a C2 (#1571). False where it
 * cannot, as on a C4 (webOS 10.3.1) where it is the read-only rootfs.
 */
function putBackBelow(lines) {
  try {
    var below = fs.readFileSync('/etc/hosts', 'utf8');
    if (below.indexOf(ADBLOCK_MARKER) !== -1 || below.indexOf(ADBLOCK_LEGACY_MARKER) !== -1) return false;
    var text = below.replace(/\n*$/, '\n') + lines.join('\n') + '\n';
    fs.writeFileSync('/etc/hosts', text, 'utf8');
    var now = currentForeignHostsLines();
    return lines.every(function (line) { return now.indexOf(line) !== -1; });
  } catch (e) {
    return false;
  }
}

/*
 * One table carries both the ad block and the update block, so it stays
 * mounted while either is on. The Homebrew Channel mounts its own update block
 * at boot, under this one; with updates unblocked and nothing of ours to
 * mount, that layer is lifted too, or it would block until the next reboot.
 */
var hostsBusy = 0;
function applyHostsTable(cb) {
  hostsBusy++;
  var outer = cb;
  cb = function (err) { hostsBusy--; outer(err); };
  var mode = flagMode();
  var mounted = isTableMounted();
  var done = function () { clearCache(); syncAppHosts(); cb(null); };
  if (tableWanted(mode)) {
    try {
      writeHostsTable(mode);
    } catch (e) {
      return cb('could not write the hosts table: ' + e.message);
    }
    if (waitsForSdp(mode)) scheduleSdpBlock();
    else clearSdpTimer();
    if (mounted) {
      var top = topHostsLayer();
      if (top && top.shared && isOwnHostsLayer(top)) return makeHostsSlave(done);
      return done();
    }
    return mountTable(function (err) { if (!err) return done(); clearCache(); cb('could not mount the hosts table'); });
  }
  clearSdpTimer();
  // Other tools' lines went into the table while it was up. They go into the
  // /etc/hosts underneath where it can be written (putBackBelow); where it is
  // on the read-only rootfs (a C4 on webOS 10.3.1) they cannot, and the table
  // goes back up, blocking nothing, until the next reboot.
  var foreign = mounted ? currentForeignHostsLines() : [];
  var settle = function () {
    var below = currentForeignHostsLines();
    var lost = foreign.filter(function (line) { return below.indexOf(line) === -1; });
    if (!lost.length) return done();
    if (putBackBelow(lost)) {
      console.log('adblock: ' + lost.length + ' line(s) other tools added put back into /etc/hosts under the table');
      return done();
    }
    mountTable(function (err) { if (!err) return done(); clearCache(); cb('could not mount the hosts table'); });
  };
  var liftHbc = function () {
    var hosts = readTrimmed('/etc/hosts') || '';
    if (hosts.indexOf('webosbrew startup script') === -1) return settle();
    if (hbcLayerOnTop()) return execFn('/bin/umount', ['/etc/hosts'], { timeout: 3000 }, function () { settle(); });
    // Another tool's layer, made from a copy of the Homebrew Channel's, comment
    // and update block included (Life's Good Without Spying, #1369). It is left
    // where it is, with this table over it blocking nothing but that tool's own
    // lines, so the update block in its copy no longer applies.
    try {
      writeHostsTable('off');
    } catch (e) {
      return cb('could not write the hosts table: ' + e.message);
    }
    mountTable(function (err) { if (!err) return done(); clearCache(); cb('could not mount the hosts table'); });
  };
  if (!mounted) return liftHbc();
  if (foreign.length) {
    try {
      writeHostsTable('off');
    } catch (e) {
      return cb('could not write the hosts table: ' + e.message);
    }
  }
  execFn('/bin/umount', ['/etc/hosts'], { timeout: 3000 }, function () { clearCache(); liftHbc(); });
}

function setAdBlock(mode, cb) {
  try {
    if (mode === 'off') {
      if (fs.existsSync(ADBLOCK_FLAG_FILE)) fs.unlinkSync(ADBLOCK_FLAG_FILE);
      clearSdpTimer();
    } else {
      fs.writeFileSync(ADBLOCK_FLAG_FILE, mode, 'utf8');
      if (!waitsForSdp(mode)) clearSdpTimer();
    }
  } catch (e) {
    if (cb) cb({ ok: false, error: msg('srv.adblock.saveFailed', 'could not save the ad block setting: {error}', { error: e.message }) });
    return;
  }
  applyHostsTable(function (err) {
    if (cb) cb({ ok: !err, error: err || undefined, enabled: isAdBlockActive(), mode: adBlockMode() });
  });
}

/*
 * The Homebrew Channel 0.8.0 also stops LG's update check, and its nag on
 * screen, with the undocumented support.softwareUpdateEnable setting, set by
 * its own switch and at each boot while blocking is on, and it discards LG's
 * cached update details then (webosbrew/webos-homebrew-channel#264). The flag
 * alone, as this switch wrote it, stopped the nag only from the next boot, and
 * switching blocking off never set it back (#1363). Here it is set with the
 * flag, whatever the Homebrew Channel's version.
 */
var SW_UPDATE_CACHE = ['/mnt/lg/cmn_data/swupdate/Image_Update_Info.xml', '/mnt/lg/cmn_data/swupdate/Package_Update_Info.xml'];
function setUpdateCheck(enabled, cb) {
  cb = cb || function () {};
  if (!enabled) SW_UPDATE_CACHE.forEach(function (f) { try { fs.unlinkSync(f); } catch (e) { /* not there */ } });
  if (!luna) return cb(false);
  luna('com.webos.settingsservice/setSystemSettings', { category: 'support', settings: { softwareUpdateEnable: enabled } }, function (r) {
    if (!(r && r.returnValue)) console.log('privacy: LG\'s update check could not be ' + (enabled ? 'switched back on' : 'switched off'));
    cb(!!(r && r.returnValue));
  });
}

/*
 * At start: blocking on, LG's update check off too, as an older Homebrew
 * Channel left it, and LG's cached update details gone. Cached before the
 * block, they kept LG's update message coming up at every start on a
 * 55NANO796PC (webOS 5), its update check already off (#1363); the Homebrew
 * Channel 0.8.0 discards them at each boot too. Gone, the next start has no
 * update to tell of, and the block keeps LG from finding a new one.
 */
function checkUpdateSetting() {
  if (!tvUpdatesBlocked()) return;
  var dropped = 0;
  SW_UPDATE_CACHE.forEach(function (f) {
    try { fs.unlinkSync(f); dropped++; } catch (e) { /* not there */ }
  });
  if (dropped) console.log('privacy: TV updates are blocked; LG\'s cached update details discarded');
  if (!luna) return;
  luna('com.webos.settingsservice/getSystemSettings', { category: 'support', keys: ['softwareUpdateEnable'] }, function (r) {
    var v = r && r.settings && r.settings.softwareUpdateEnable;
    if (v === true || v === 'true') {
      console.log('privacy: TV updates are blocked; LG\'s update check switched off too');
      setUpdateCheck(false);
    }
  });
}

/*
 * Another tool can take the table off /etc/hosts while the TV runs: Life's
 * Good Without Spying unmounts /etc/hosts while it shows that tool's marker,
 * which the table now carries (#1716). The ad blocker then stopped, and the
 * Privacy tab said Off with the setting on, until the next start. Asked every
 * minute: the table is put back where it is wanted and not what /etc/hosts
 * shows, never while it is being changed here.
 */
function keepTable(cb) {
  cb = cb || function () {};
  if (hostsBusy || !tableWanted(flagMode())) return cb(false);
  clearCache();
  if (isTableMounted()) return cb(false);
  console.log('adblock: the table was taken off /etc/hosts, as another tool does when it applies its own block; put back');
  applyHostsTable(function (err) { cb(!err); });
}

function setTvUpdatesBlocked(on, cb) {
  try {
    if (on) fs.writeFileSync(HBC_BLOCK_UPDATES_FLAG, '', 'utf8');
    else if (fs.existsSync(HBC_BLOCK_UPDATES_FLAG)) fs.unlinkSync(HBC_BLOCK_UPDATES_FLAG);
  } catch (e) {
    if (cb) cb({ ok: false, error: msg('srv.tvUpdates.saveFailed', 'could not save the update setting: {error}', { error: e.message }) });
    return;
  }
  setUpdateCheck(!on);
  applyHostsTable(function (err) {
    if (cb) cb({ ok: !err, error: err || undefined, tvUpdatesBlocked: tvUpdatesBlocked() });
  });
}

function checkBootAdBlock(cliMode) {
  if (cliMode) return;
  try {
    if (fs.existsSync(OLD_LOCAL_LOOKUPS_FLAG)) {
      fs.unlinkSync(OLD_LOCAL_LOOKUPS_FLAG);
      if (isTableMounted()) return applyHostsTable(function () {});
    }
    // Rebuilt from the list in this version, so an update that adds names
    // takes effect without the mode being switched off and on.
    var mode = flagMode();
    var need = tableWanted(mode);
    if (need) writeHostsTable(mode);
    if (need && !isTableMounted()) {
      mountTable(function (err) {
        clearCache();
        if (!err) {
          syncAppHosts();
          console.log('adblock: restored /etc/hosts bind-mount from previous boot');
        }
      });
    } else {
      var top = topHostsLayer();
      if (top && top.shared && isOwnHostsLayer(top)) makeHostsSlave(function () { clearCache(); syncAppHosts(); });
      else syncAppHosts();
    }
    if (waitsForSdp(mode)) scheduleSdpBlock();
  } catch (e) {}
}

function loadConsentGroups() {
  if (consentGroups) return consentGroups;
  consentGroups = {};
  try {
    var j = JSON.parse(readTrimmed('/var/palm/license/eulaInfoNetwork.json') || '{}');
    var list = (j.eulaMappingList && j.eulaMappingList.eulaInfo) || [];
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (!e || !e.settingKey) continue;
      consentGroups[e.settingKey] = (e.mandatory || e.generalSelectAll || []).slice().sort();
      consentMapFound = true;
    }
  } catch (err) {}
  return consentGroups;
}

/*
 * cb(docs, absent): absent is true only where the settings service answers
 * that it has no such key, as webOS 2's does; a read that failed otherwise
 * (a timeout, a refusal) is not taken for a TV without agreement documents.
 */
function readConsentDocs(cb) {
  if (!luna) return cb(null, false);
  luna('com.webos.settingsservice/getSystemSettings', { keys: ['eulaInfoNetwork'] }, function (r) {
    var eln = r && r.settings && r.settings.eulaInfoNetwork;
    if (eln && Array.isArray(eln.eulaList)) return cb(eln, false);
    cb(null, !!(r && r.returnValue === false && /no matched result/i.test(String(r.errorText || ''))));
  });
}

function acceptedSet(eln) {
  var out = {};
  for (var i = 0; i < eln.eulaList.length; i++) {
    if (eln.eulaList[i].accepted) out[eln.eulaList[i].id] = true;
  }
  return out;
}

function docsSatisfied(need, accepted) {
  for (var i = 0; i < need.length; i++) if (!accepted[need[i]]) return false;
  return need.length > 0;
}

/**
 * The plan for a TV with consent flags but no agreement documents (webOS 2):
 * the one flag changes and the rest are written back as they were.
 */
function planFlagOnly(key, on, flags) {
  var nextFlags = {}, k;
  for (k in flags) if (flags.hasOwnProperty(k)) nextFlags[k] = flags[k];
  nextFlags[key] = on;
  return { flags: nextFlags, changed: flags[key] === on ? [] : [key] };
}

function planConsent(key, on, flags, eln) {
  var groups = loadConsentGroups();
  var accepted = acceptedSet(eln);
  var need = groups[key] || [];
  var i, k;

  if (on) {
    for (i = 0; i < need.length; i++) accepted[need[i]] = true;
  } else {
    var protectedDocs = {};
    for (k in groups) {
      if (!groups.hasOwnProperty(k)) continue;
      if (!CONSENT_LOCKED[k] || !flags[k]) continue;
      for (i = 0; i < groups[k].length; i++) protectedDocs[groups[k][i]] = true;
    }
    for (i = 0; i < need.length; i++) {
      if (!protectedDocs[need[i]]) delete accepted[need[i]];
    }
  }

  var nextFlags = {}, changed = [];
  for (k in flags) if (flags.hasOwnProperty(k)) nextFlags[k] = flags[k];
  for (k in groups) {
    if (!groups.hasOwnProperty(k) || !nextFlags.hasOwnProperty(k)) continue;
    if (CONSENT_LOCKED[k]) continue;
    if (nextFlags[k] && !docsSatisfied(groups[k], accepted)) {
      nextFlags[k] = false;
      changed.push(k);
    }
  }
  if (nextFlags[key] !== on) { nextFlags[key] = on; if (changed.indexOf(key) === -1) changed.push(key); }

  var nextDocs = JSON.parse(JSON.stringify(eln));
  for (i = 0; i < nextDocs.eulaList.length; i++) {
    nextDocs.eulaList[i].accepted = !!accepted[nextDocs.eulaList[i].id];
  }
  return { flags: nextFlags, docs: nextDocs, changed: changed };
}

function consentSettable(key) {
  if (CONSENT_LOCKED[key] || CONSENT_HIDDEN[key]) return false;
  if (CONSENT_LABELS[key]) return true;
  return !!loadConsentGroups()[key];
}

function consentPeers(key, groups) {
  var mine = groups[key], names = [];
  if (!mine || !mine.length) return names;
  for (var other in groups) {
    if (!groups.hasOwnProperty(other) || other === key) continue;
    if (!CONSENT_LABELS[other]) continue;
    if (groups[other].join(',') === mine.join(',')) names.push(msg('srv.consent.quoted', '"{name}"', { name: CONSENT_LABELS[other][0] }));
  }
  return names;
}

function consentGroup(key) {
  return CONSENT_GROUP_OF[key] || 'unknown';
}

function describeUnlabelled(key, on, groups) {
  var row = { key: key, enabled: on, settable: consentSettable(key), group: consentGroup(key) };
  if (CONSENT_NAMES[key]) row.label = CONSENT_NAMES[key];
  var docs = groups[key];
  if (docs) row.documents = docs;
  if (CONSENT_READ_BY[key]) { row.detail = CONSENT_READ_BY[key]; row.described = true; return row; }
  if (CONSENT_LOCKED[key]) {
    row.detail = CONSENT_LOCKED[key];
    return row;
  }
  if (!docs) {
    row.detail = consentMapFound
      ? msg('srv.consent.noAgreement', 'Tied to no agreement on this firmware.')
      : msg('srv.consent.noMapping', 'This TV publishes no agreement mapping, so there is nothing to go on.');
    return row;
  }
  var peers = consentPeers(key, groups);
  row.detail = peers.length
    ? msg('srv.consent.sameAgreement', 'Accepted under the same agreement as {names}.', { names: list(peers) })
    : msg('srv.consent.unnamedAgreement', 'Filed under an agreement the TV does not name.');
  return row;
}

function annotateConsent(consent, eln) {
  if (!consent || !eln) return;
  var titles = {}, i;
  for (i = 0; i < eln.eulaList.length; i++) {
    if (eln.eulaList[i].title) titles[eln.eulaList[i].id] = eln.eulaList[i].title;
  }
  var groups = loadConsentGroups();
  var rows = (consent.known || []).concat(consent.other || []);
  var flags = {}, byKey = {};
  for (i = 0; i < rows.length; i++) { flags[rows[i].key] = rows[i].enabled; byKey[rows[i].key] = rows[i]; }

  for (i = 0; i < rows.length; i++) {
    var row = rows[i], need = groups[row.key];
    if (!need) continue;
    var names = [];
    for (var j = 0; j < need.length; j++) if (titles[need[j]]) names.push(titles[need[j]]);
    if (names.length) {
      row.agreements = names;
      if (!CONSENT_LABELS[row.key] && !row.described) {
        // The agreement titles come from the TV, in its own language.
        row.detail = msg('srv.consent.acceptedUnder', 'Accepted under {agreements}.', { agreements: list(names) });
      }
    }
    if (!row.settable || !row.enabled) continue;
    var plan = planConsent(row.key, false, flags, eln);
    var also = [];
    for (var c = 0; c < plan.changed.length; c++) {
      var k = plan.changed[c];
      if (k === row.key || !byKey[k]) continue;
      also.push(byKey[k].label || k);
    }
    if (also.length) row.sharesWith = also;
  }
}

function readConsentFlags() {
  var raw = readTrimmed('/var/luna/preferences/eula');
  if (!raw) return null;
  var groups = loadConsentGroups();
  var out = { known: [], other: [] };
  var re = /"([a-zA-Z0-9_]+Allowed)"\s*:\s*(true|false)/g, m;
  while ((m = re.exec(raw)) !== null) {
    var key = m[1], on = m[2] === 'true';
    if (CONSENT_HIDDEN[key]) continue;
    var byDoc = CONSENT_LABELS[key] ? null : consentByDocument(key);
    if (CONSENT_LABELS[key]) {
      out.known.push({ key: key, label: CONSENT_LABELS[key][0], detail: CONSENT_LABELS[key][1],
                       enabled: on, settable: consentSettable(key),
                       group: consentGroup(key) });
    } else if (byDoc) {
      out.known.push({ key: key, label: byDoc[0], detail: byDoc[1], described: true,
                       enabled: on, settable: consentSettable(key), group: byDoc[2] });
    } else if (on || groups[key] || CONSENT_NAMES[key] || CONSENT_LOCKED[key]) {
      out.other.push(describeUnlabelled(key, on, groups));
    }
    // Otherwise left out: a flag that is off, that no agreement refers to and
    // that nothing on the TV reads (additional2 to 5 on the test TVs) says
    // nothing and can do nothing. It appears if it is ever on, or once a
    // firmware maps it to an agreement.
  }
  // The file's order is not stable: writing a flag moves it within the file,
  // so a list in that order reshuffles as flags are switched. Named flags go
  // in the order they are described above, the rest by key.
  var order = Object.keys(CONSENT_LABELS);
  function rank(f) { var i = order.indexOf(f.key); return i < 0 ? order.length : i; }
  out.known.sort(function (a, b) {
    return rank(a) - rank(b) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  });
  out.other.sort(function (a, b) { return a.key < b.key ? -1 : a.key > b.key ? 1 : 0; });
  return out;
}

/*
 * Whether a daemon can be switched off, and whether it is, come from the
 * background services switch (lib/services), which masks the unit or stops
 * the job and keeps it stopped. initctl list answers nothing on a CX
 * (webOS 5.6.2) and webOS 9, so it could not say.
 */
function runningDaemons(cb) {
  psArgs(function (txt) {
    var list = [];
    var cmds = psCommands(txt);
    for (var name in PRIVACY_DAEMONS) {
      if (!PRIVACY_DAEMONS.hasOwnProperty(name)) continue;
      var d = PRIVACY_DAEMONS[name];
      var onDemand = d[2] === 'bus';
      list.push({
        name: name,
        label: d[0],
        detail: d[1],
        running: !!(cmds['/usr/sbin/' + name] || cmds[name]),
        onDemand: onDemand,
        stoppable: !onDemand && !!servicesModule && servicesModule.available(name),
        heldDown: !!servicesModule && servicesModule.isDisabled(name)
      });
    }
    cb(list, txt);
  });
}

/*
 * The microphone switch on the TV itself, read where the model has one: a C5
 * (webOS 10.3.1) reports "on with switch" and reads the switch as a GPIO
 * level, "high" on and "low" off; a CX (webOS 5.6.2) has neither the setting
 * nor the service. null when there is nothing to show.
 */
function readMicSwitch(cb, ps) {
  var lunaFn = lunaCached || function (uri, params, ttl, done) { luna(uri, params, done); };
  lunaFn('com.webos.service.config/getConfigs', { configNames: ['tv.model.supportFarFieldVoice'] }, 3600000,
         function (c) {
    var support = String((c && c.configs && c.configs['tv.model.supportFarFieldVoice']) || '');
    if (!/^on with switch$/.test(support)) return cb(null);
    if (wouldStart('com.webos.service.voiceinput.sound', ps)) return cb(null);
    luna('com.webos.service.voiceinput.sound/getMicSwitchStatus', {}, function (r) {
      var st = r && r.returnValue !== false && r.micSwitchStatus;
      if (st !== 'high' && st !== 'low') return cb(null);
      cb({
        label: msg('srv.privacy.mic', 'Microphone switch'),
        detail: msg('srv.privacy.mic.detail', 'The switch on the TV itself. With it off, the TV\u2019s hands-free voice stops listening.'),
        on: st === 'high'
      });
    });
  });
}

/*
 * ACR as two separate checks: whether it is allowed (Live Plus, and the
 * consent flags this firmware's acr2 reads) and whether acr2 runs. They
 * differ: on a CX (webOS 5.6.2) with Live Plus off, acr2 was not running
 * 15 hours after boot, yet one status query started it and it ran, idle,
 * until stopped. livePlus is null where the TV has no such setting.
 */
function collectPrivacy(cb) {
  var now = Date.now();
  if (cachedPrivacy && (now - lastPrivacyCheck < 20000)) return cb(cachedPrivacy);
  if (privacyInFlight && privacyInFlight.gen === privacyGeneration) {
    privacyInFlight.cbs.push(cb);
    return;
  }
  var gen = privacyGeneration;
  var batch = { gen: gen, cbs: [cb] };
  privacyInFlight = batch;

  var out = { ok: true, consent: readConsentFlags(), consentWritable: config.allowControl,
              consentGroups: CONSENT_GROUPS };
  var lunaFn = lunaCached || function (uri, params, ttl, done) { luna(uri, params, done); };
  var got = {
    daemons: null, acrIdle: false, adIdle: false,
    elnRes: null, acrRes: null, capRes: null, adRes: null, lmtSetting: undefined,
    acrKeys: null, livePlusRes: null, mic: null, lgSettings: null
  };
  // 5 independent top-level branches: daemons (+ its ps-dependent calls),
  // eulaInfoNetwork, acrConsentKeys, livePlus, lgSettings.
  var pending = 5;
  function partDone() {
    if (--pending > 0) return;
    finish();
  }

  function finish() {
    var eln = got.elnRes && got.elnRes.settings && got.elnRes.settings.eulaInfoNetwork;
    if (eln && Array.isArray(eln.eulaList)) annotateConsent(out.consent, eln);

    out.daemons = got.daemons;
    var acr = got.acrRes;
    var cap = got.capRes;
    out.acr = {
      label: msg('srv.privacy.acr', 'Screen content recognition'),
      detail: msg('srv.privacy.acr.detail', 'LG\u2019s ACR captures what is on screen, from apps and HDMI alike, to work out what you watch and target ads at you.'),
      active: !!(acr && acr.ACRSolutionStatus),
      capturing: !!(cap && cap.status && cap.status !== 'stopped'),
      captureState: got.acrIdle ? 'stopped' : (cap && cap.status) ? cap.status : 'unknown'
    };
    if (got.acrIdle) out.acr.stopped = true;
    out.acr.running = (got.daemons || []).some(function (d) { return d.name === 'acr2' && d.running; });
    var flags = out.consent ? (out.consent.known || []).concat(out.consent.other || []) : [];
    out.acr.consents = flags.filter(function (f) { return got.acrKeys.indexOf(f.key) !== -1; })
      .map(function (f) { return { key: f.key, label: f.label || f.key, on: !!f.enabled }; });
    var lp = got.livePlusRes && got.livePlusRes.settings && got.livePlusRes.settings.livePlus;
    out.acr.livePlus = lp === undefined || lp === null ? null : String(lp).toLowerCase() === 'on';
    out.acr.consentOn = out.acr.livePlus === true || out.acr.consents.some(function (c) { return c.on; });

    var ad = got.adRes;
    var adOk = !!(ad && ad.returnValue !== false && ad.IFA !== undefined);
    var id = (adOk && ad.IFA) ? String(ad.IFA) : null;
    out.advertisingId = {
      available: adOk,
      label: msg('srv.privacy.adid', 'Advertising identifier'),
      detail: msg('srv.privacy.adid.detail', 'A unique ID your TV hands to advertisers so they can target ads at you. Resetting it breaks the link to your past activity.'),
      present: !!id,
      limitTracking: !!(ad && String(ad.LMT).toLowerCase() === 'on'),
      lmtKnown: adOk,
      limitTrackingLabel: msg('srv.privacy.lmt', 'Limit ad tracking'),
      limitTrackingDetail: msg('srv.privacy.lmt.detail', 'When on, apps are asked not to use this ID to profile you.')
    };
    if (got.adIdle) {
      out.advertisingId.stopped = true;
      if (got.lmtSetting !== null && got.lmtSetting !== undefined) {
        out.advertisingId.limitTracking = got.lmtSetting;
        out.advertisingId.lmtKnown = true;
      }
    }

    out.adblock = {
      enabled: isAdBlockActive(),
      mode: adBlockMode(),
      count: ownBlockList('full').length,
      adCount: adBlockAds().length,
      platform: adBlockPlatform(),
      custom: customSummary()
    };
    if (got.mic) out.microphone = got.mic;
    out.lgSettings = got.lgSettings;
    out.simple = simpleSummary(out);
    if (gen === privacyGeneration) {
      cachedPrivacy = out;
      lastPrivacyCheck = Date.now();
    }
    if (privacyInFlight === batch) privacyInFlight = null;
    for (var i = 0; i < batch.cbs.length; i++) batch.cbs[i](out);
  }

  try {
    runningDaemons(function (daemons, ps) {
      got.daemons = daemons;
      got.acrIdle = wouldStart('com.webos.service.acr', ps);
      got.adIdle = wouldStart('com.webos.service.admanager', ps);
      var psSub = 4;
      function subDone() { if (--psSub === 0) partDone(); }

      askIfRunning(got.acrIdle, 'com.webos.service.acr/getACRSolutionStatus', function (r) {
        got.acrRes = r;
        subDone();
      });
      askIfRunning(got.acrIdle, 'com.webos.service.acr/getVideoCaptureStatus', function (r) {
        got.capRes = r;
        subDone();
      });
      if (got.adIdle) {
        readLmt(function (setting) { got.lmtSetting = setting; subDone(); });
      } else {
        askIfRunning(false, 'com.webos.service.admanager/getAdid', function (r) { got.adRes = r; subDone(); });
      }
      readMicSwitch(function (mic) { got.mic = mic; subDone(); }, ps);
    });

    lunaFn('com.webos.settingsservice/getSystemSettings', { keys: ['eulaInfoNetwork'] }, 60000,
           function (elnRes) { got.elnRes = elnRes; partDone(); });

    acrConsentKeys(function (keys) { got.acrKeys = keys; partDone(); });

    luna('com.webos.settingsservice/getSystemSettings', { category: 'option', keys: ['livePlus'] },
         function (r) { got.livePlusRes = r; partDone(); });

    lgSettingsModule.collect(['promotions', 'uploads', 'hbbtv'], function (ls) {
      got.lgSettings = ls.rows;
      partDone();
    });
  } catch (e) {
    if (privacyInFlight === batch) privacyInFlight = null;
    throw e;
  }
}

/*
 * The short view both dashboards lead with: three things people mean by LG
 * tracking, what is still on under each, and how to switch each off. Voice is
 * left alone, since it runs features people use, and so is anything the TV
 * will not let this server change.
 */
var SIMPLE_KEEP = { voiceAllowed: 1, voice2Allowed: 1 };

function simpleSummary(p) {
  var flags = ((p.consent && p.consent.known) || []).concat((p.consent && p.consent.other) || []);
  var writable = p.consentWritable !== false;
  var onIn = function (group) {
    /** @type {any[]} */
    var out = [];
    for (var i = 0; i < flags.length; i++) {
      var f = flags[i];
      if (f.group !== group || !f.enabled || !f.settable || !writable || SIMPLE_KEEP[f.key]) continue;
      out.push({ label: f.label || f.key, action: 'consent', value: { key: f.key, enabled: false } });
    }
    return out;
  };
  var ad = p.advertisingId || {};
  var mode = (p.adblock && p.adblock.mode) || 'off';

  var watching = onIn('watching');
  if (p.acr && (p.acr.active || p.acr.livePlus === true) && writable) {
    watching.push({ label: p.acr.active ? msg('srv.privacy.item.acr', 'Content recognition is running')
                                        : msg('srv.privacy.item.livePlus', 'Live Plus is on'), action: 'acr', value: false });
  }
  var ads = onIn('advertising');
  if ((ad.available || ad.lmtKnown) && !ad.limitTracking && writable) {
    ads.push({ label: msg('srv.privacy.item.lmt', 'Limit ad tracking is off'), action: 'limitAdTracking', value: true });
  }
  if (mode === 'off') {
    ads.push({ label: msg('srv.privacy.item.adblock', 'LG\u2019s ad and tracking servers can be reached'), action: 'setAdBlock', value: 'ads' });
  }
  var reports = onIn('analytics');
  (p.daemons || []).forEach(function (x) {
    // Only what is running: one that is merely allowed to start is not on.
    if (!x.onDemand && x.stoppable && x.running) reports.push({ label: msg('srv.privacy.item.running', '{name} is running', { name: x.label }), service: x.name });
  });
  // LG's log upload settings, from lgsettings.js: the uploader reads them
  // before sending anything, and LG's own menus have no switch for them.
  (p.lgSettings || []).forEach(function (r) {
    if (r.section === 'uploads' && r.on && writable) reports.push({ label: msg('srv.privacy.item.upload', '{name} is on', { name: r.title }), action: 'lgSetting', value: { id: r.id, on: false } });
  });

  // LG's own ads and tips on screen, from lgsettings.js. Switching them off
  // stops nothing the TV does.
  var onScreen = [];
  (p.lgSettings || []).forEach(function (r) {
    if (r.section === 'promotions' && r.on && writable) onScreen.push({ label: r.title, action: 'lgSetting', value: { id: r.id, on: false } });
  });

  var areas = [
    { id: 'watching', name: msg('srv.privacy.area.watching', 'Screen recognition'), detail: msg('srv.privacy.area.watching.detail', 'LG identifying what you watch, to target ads at you.'), items: watching },
    { id: 'ads', name: msg('srv.privacy.area.ads', 'Ad tracking'), detail: msg('srv.privacy.area.ads.detail', 'Advertisers tracking the TV across apps, to target ads at you.'), items: ads },
    { id: 'reports', name: msg('srv.privacy.area.reports', 'Usage reports'), detail: msg('srv.privacy.area.reports.detail', 'Usage and diagnostic reports sent to LG, and data passed to other companies.'), items: reports },
    { id: 'onScreen', name: msg('srv.privacy.area.onScreen', 'LG ads on screen'), detail: msg('srv.privacy.area.onScreen.detail', 'Adverts, sponsored tiles and tips that LG shows on the TV.'), items: onScreen }
  ];
  var total = 0;
  areas.forEach(function (a) { total += a.items.length; });
  var kept = flags.filter(function (f) {
    return f.enabled && (SIMPLE_KEEP[f.key] || f.group === 'services');
  }).map(function (f) { return f.label || f.key; });
  return { total: total, areas: areas, kept: kept };
}

// then() unless the ad service is stopped, which calling it would undo.
function unlessAdServiceStopped(cb, then) {
  psArgs(function (ps) {
    if (wouldStart('com.webos.service.admanager', ps)) {
      return cb({ ok: false, error: msg('srv.privacy.adStopped', 'LG\u2019s advertising service is not running, and this would start it.') });
    }
    then(ps);
  });
}

function resetAdId(cb) {
  if (!luna) return cb({ ok: false, error: 'no luna wrapper' });
  unlessAdServiceStopped(cb, function () {
  luna('com.webos.service.admanager/getAdid', {}, function (before) {
    var was = (before && before.IFA) ? String(before.IFA) : null;
    luna('com.webos.service.admanager/resetIFA', {}, function (r) {
      luna('com.webos.service.admanager/getAdid', {}, function (after) {
        var now = (after && after.IFA) ? String(after.IFA) : null;
        clearCache();
        cb({
          ok: !!(r && r.returnValue !== false),
          changed: !!(was && now && was !== now)
        });
      });
    });
  });
  });
}

/*
 * Limit ad tracking is the TV's own setting, "lmt" in the general category,
 * which the ad service reports as LMT: on a C2 (webOS 9.2) writing one changed
 * the other within a second. Confirmed from the ad service, since that is the
 * value apps are given.
 */
function setLimitTracking(on, cb) {
  if (!luna) return cb({ ok: false, error: 'no luna wrapper' });
  // Not written where the TV has no such setting: what its settings service
  // does with a key it never had is untried.
  readLmt(function (was) {
    if (was === null) return cb({ ok: false, error: msg('srv.privacy.lmt.none', 'This TV has no Limit ad tracking setting.') });
    luna('com.webos.settingsservice/setSystemSettings',
         { category: 'general', settings: { lmt: on ? 'on' : 'off' } }, function (r) {
      if (!r || r.returnValue !== true) return cb({ ok: false, error: msg('srv.tvRefused', 'the TV would not change it') });
      var answer = function (now) {
        clearCache();
        cb(now === !!on ? { ok: true, limitTracking: now }
                        : { ok: false, error: msg('srv.notTaken', 'the setting did not take') });
      };
      psArgs(function (ps) {
        // With the ad service stopped, the setting is what it reads when it starts.
        if (wouldStart('com.webos.service.admanager', ps)) return readLmt(answer);
        luna('com.webos.service.admanager/getAdid', {}, function (ad) {
          answer(!!(ad && String(ad.LMT).toLowerCase() === 'on'));
        });
      });
    });
  });
}

function clearAdCookies(cb) {
  if (!luna) return cb({ ok: false, error: 'no luna wrapper' });
  unlessAdServiceStopped(cb, function () {
    luna('com.webos.service.admanager/inactivateCookies', {}, function (r) {
      clearCache();
      cb({ ok: !!(r && r.returnValue !== false) });
    });
  });
}

/*
 * The consent flags the ACR client reads, found by name in its binary. They
 * differ by firmware: acr2 on a C9 (webOS 4.10.2) names acrOnAllowed and not
 * acrAllowed (#629). acrAllowed alone where the binary cannot be read or
 * names neither, as before. Read once: the binary is on the read-only rootfs.
 */
var ACR_BINARY = '/usr/sbin/acr2';
var ACR_CONSENT_KEYS = ['acrAllowed', 'acrOnAllowed'];
var acrConsentFound = null;

function acrConsentKeys(cb) {
  if (acrConsentFound) return cb(acrConsentFound);
  fs.readFile(ACR_BINARY, function (err, buf) {
    var text = !err && buf ? buf.toString('binary') : '';
    var found = ACR_CONSENT_KEYS.filter(function (k) { return text.indexOf(k) !== -1; });
    acrConsentFound = found.length ? found : ['acrAllowed'];
    cb(acrConsentFound);
  });
}

function setConsent(ckey, cOn, cb) {
  if (!ckey) return cb({ ok: false, error: 'no consent flag named' });
  if (!consentSettable(ckey)) return cb({ ok: false, error: ckey + ' is not changeable from here' });
  if (!luna) return cb({ ok: false, error: 'no luna wrapper' });

  luna('com.webos.settingsservice/getSystemSettings', { keys: ['eulaStatus'] }, function (r) {
    var cur = r && r.settings && r.settings.eulaStatus;
    if (!cur || typeof cur !== 'object') return cb({ ok: false, error: msg('srv.consent.readFailed', 'could not read the consent flags') });
    if (!cur.hasOwnProperty(ckey)) return cb({ ok: false, error: 'no such consent flag: ' + ckey });

    readConsentDocs(function (eln, absent) {
      var plan, settings;
      if (!eln && !absent) return cb({ ok: false, error: msg('srv.consent.docsFailed', 'could not read the agreement documents') });
      if (eln) {
        plan = planConsent(ckey, cOn, cur, eln);
        settings = { eulaInfoNetwork: plan.docs, eulaStatus: plan.flags };
      } else {
        // webOS 2 keeps the flags but no eulaInfoNetwork: the flag is written alone,
        // which its settings service accepts and keeps.
        plan = planFlagOnly(ckey, cOn, cur);
        settings = { eulaStatus: plan.flags };
      }
      if (!plan.changed.length) {
        clearCache();
        return cb({ ok: true, key: ckey, enabled: cOn, changed: false });
      }
      luna('com.webos.settingsservice/setSystemSettings',
           { settings: settings }, function (w) {
        clearCache();
        if (!(w && w.returnValue)) {
          console.log('consent: ' + ckey + ' -> ' + cOn + ' (refused)');
          return cb({ ok: false, error: (w && w.errorText) || 'the TV refused the change' });
        }
        luna('com.webos.settingsservice/getSystemSettings', { keys: ['eulaStatus'] }, function (v) {
          var now = v && v.settings && v.settings.eulaStatus;
          var applied = !!(now && now[ckey] === cOn);
          // Only the flag switched here: one LG switched off with it, such as chpAllowed,
          // which the Privacy tab cannot switch on again, is left to LG's own menu.
          if (applied) rememberHeld('consent', ckey, !cOn);
          console.log('consent: ' + ckey + ' ' + cur[ckey] + ' -> ' + cOn +
                      (plan.changed.length > 1 ? ' (with ' + (plan.changed.length - 1) + ' sharing the agreement)' : '') +
                      (applied ? '' : ' (accepted but not applied)'));
          cb(applied
            ? { ok: true, key: ckey, enabled: cOn, changed: true, alsoChanged: plan.changed.length - 1 }
            : { ok: false, error: msg('srv.notApplied', 'the TV accepted the change without applying it') });
        });
      });
    });
  });
}

/*
 * What was switched off here is switched off again when the TV has turned it
 * back on, as LG's settings held off are (lgsettings.js): the consent flags,
 * and Live Plus. A flag switched on here is dropped from the record.
 */
var HELD_FILE = '/var/lib/tvweb/privacy-held.json';

function readHeld() {
  var h = util.readJson(HELD_FILE, null);
  return h && typeof h === 'object' && !Array.isArray(h) ? h : {};
}

// kind: 'consent' (name: the flag) or 'livePlus' (name ignored).
function rememberHeld(kind, name, off) {
  var held = readHeld();
  var id = kind === 'livePlus' ? 'livePlus' : 'consent:' + name;
  if (off) held[id] = true; else delete held[id];
  try { util.writeJsonAtomic(HELD_FILE, held); } catch (e) {
    console.log('privacy: could not record ' + id + ': ' + e.message);
  }
}

function reapplyHeld(cb) {
  cb = cb || function () {};
  var ids = Object.keys(readHeld());
  if (!ids.length || !luna) return cb();
  (function next(i) {
    if (i >= ids.length) return cb();
    var id = ids[i];
    if (id === 'livePlus') {
      return luna('com.webos.settingsservice/getSystemSettings', { category: 'option', keys: ['livePlus'] }, function (r) {
        var v = r && r.settings && r.settings.livePlus;
        if (v === undefined || v === null || String(v).toLowerCase() !== 'on') return next(i + 1);
        luna('com.webos.settingsservice/setSystemSettings', { category: 'option', settings: { livePlus: 'off' } }, function (w) {
          clearCache();
          console.log('privacy: livePlus ' + (w && w.returnValue ? 'put back off' : 'could not be put back off'));
          next(i + 1);
        });
      });
    }
    var key = id.slice('consent:'.length);
    luna('com.webos.settingsservice/getSystemSettings', { keys: ['eulaStatus'] }, function (r) {
      var cur = r && r.settings && r.settings.eulaStatus;
      if (!cur || cur[key] !== true) return next(i + 1);
      setConsent(key, false, function (c) {
        console.log('privacy: ' + key + (c && c.ok ? ' put back off' : ' could not be put back off'));
        next(i + 1);
      });
    });
  })(0);
}

function init(opts) {
  opts = opts || {};
  if (opts.stateDir) HELD_FILE = require('path').join(opts.stateDir, 'privacy-held.json');
  if (opts.lgSettings) lgSettingsModule = opts.lgSettings;
  if (opts.services) servicesModule = opts.services;
  if (opts.appHosts !== undefined) appHostsModule = opts.appHosts;
  if (opts.airplayFs) airplayFs = opts.airplayFs;
  execFn = opts.exec || execFile;
  if (opts.luna) luna = opts.luna;
  if (opts.lunaCached) lunaCached = opts.lunaCached;
  if (opts.config) config = opts.config;
  if (luna) learnCountry();
}

// Saved so the boot-time table is right before the settings service answers.
function learnCountry() {
  luna('com.webos.settingsservice/getSystemSettings',
       { category: 'option', keys: ['smartServiceCountryCode2'] }, function (r) {
    var cc = String((r && r.settings && r.settings.smartServiceCountryCode2) || '').toLowerCase();
    if (!/^[a-z]{2}$/.test(cc) || cc === (readTrimmed(COUNTRY_FILE) || '').toLowerCase()) return;
    try {
      fs.writeFileSync(COUNTRY_FILE, cc, 'utf8');
      if (isTableMounted()) { writeHostsTable(flagMode()); syncAppHosts(); }
    } catch (e) {}
  });
}

module.exports = {
  init: init,
  keepTable: keepTable,
  // For tests: earlier tests' real mounts still running count as a change in progress.
  _hostsIdle: function () { hostsBusy = 0; },
  checkUpdateSetting: checkUpdateSetting,
  isAdBlockActive: isAdBlockActive,
  adBlockMode: adBlockMode,
  blockedBy: blockedBy,
  adBlockPlatform: adBlockPlatform,
  adBlockList: adBlockList,
  ownBlockList: ownBlockList,
  parseCustomHosts: parseCustomHosts,
  customHosts: customHosts,
  setCustomHosts: setCustomHosts,
  customSummary: customSummary,
  setAdBlock: setAdBlock,
  tvUpdatesBlocked: tvUpdatesBlocked,
  setTvUpdatesBlocked: setTvUpdatesBlocked,
  checkBootAdBlock: checkBootAdBlock,
  resetAdId: resetAdId,
  setLimitTracking: setLimitTracking,
  clearAdCookies: clearAdCookies,
  collectPrivacy: collectPrivacy,
  readMicSwitch: readMicSwitch,
  wouldStart: wouldStart,
  _setBusDir: function (dir) { BUS_DIRS = Array.isArray(dir) ? dir.slice() : [dir]; onDemand = null; },
  _setPs: function (fn) { psArgs = fn; },
  simpleSummary: simpleSummary,
  setConsent: setConsent,
  rememberHeld: rememberHeld,
  reapplyHeld: reapplyHeld,
  acrConsentKeys: acrConsentKeys,
  _setAcrBinary: function (file) { ACR_BINARY = file; acrConsentFound = null; },
  readConsentFlags: readConsentFlags,
  clearCache: clearCache,
  ADBLOCK_ADS: ADBLOCK_ADS,
  ADBLOCK_PLATFORM: ADBLOCK_PLATFORM,
  adBlockHostsTable: adBlockHostsTable,
  foreignHostsLines: foreignHostsLines,
  hbcLayerOnTop: hbcLayerOnTop,
  CONSENT_LABELS: CONSENT_LABELS,
  CONSENT_LOCKED: CONSENT_LOCKED,
  CONSENT_GROUPS: CONSENT_GROUPS,
  isSdpGracePeriodActive: isSdpGracePeriodActive,
  _checkSdpClockSync: checkSdpClockSync,
  _setSdpGraceActive: function (b) { sdpGraceActive = b; },
  _clearSdpTimer: clearSdpTimer,
  _acceptAnyTimeSource: acceptAnyTimeSource,
  _finalizeSdpBlock: finalizeSdpBlock
};

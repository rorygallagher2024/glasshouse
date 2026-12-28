/*
 * dashboard-iptv.js - the TV app's IPTV tab: opening the guide, the ways into
 * the channel finder (iptv-finder.js), and how the provider is doing.
 * dashboard.html hands over what it uses of the page (install). Strict ES5.
 */
(function () {
  var LISTINGS_STALE_MS = 24 * 3600000;

  /** @param {any} h */
  function install(h) {
    var finder = h.finder;

    function num(n) { try { return Number(n).toLocaleString(); } catch (e) { return String(n); } }

    function when(ms) {
      var d = new Date(ms);
      if (new Date().toDateString() !== d.toDateString()) return day(ms, { day: 'numeric', month: 'long' });
      return h.clockText(d);
    }
    // Dates in the page's language; English ones day first, whatever the TV's region.
    function language() {
      var lang = typeof I18N !== 'undefined' && I18N.lang ? I18N.lang() : 'en';
      return lang === 'en' ? 'en-GB' : lang;
    }
    function day(ms, how) {
      try { return new Date(ms).toLocaleDateString(language(), how); } catch (e) { return new Date(ms).toLocaleDateString(); }
    }

    function playlistRow(p) {
      var acc = p.account || {}, about = [];
      if (p.channels !== null) about.push(t('tv.iptv.pl.has', '{n} channels in {groups} groups.', { n: num(p.channels), groups: num(p.groups || 0) }));
      if (p.refreshedAt) about.push(t('tv.iptv.pl.read', 'Last read {when}.', { when: when(p.refreshedAt) }));
      if (acc.expires) about.push(t('tv.iptv.pl.expires', 'The subscription runs to {when}.', { when: day(acc.expires, { day: 'numeric', month: 'long', year: 'numeric' }) }));
      var value = p.refreshing || p.queued ? t('tv.iptv.pl.reading', 'Being read') : p.loginRefused ? t('tv.iptv.pl.login', 'Login refused')
        : p.error ? t('tv.iptv.pl.failed', 'Could not be read') : t('tv.iptv.pl.ok', 'Up to date');
      return { label: p.label, value: value, cls: p.loginRefused || p.error ? 'warn' : 'act', act: 'iptvRefresh', key: p.id,
        press: t('tv.iptv.pl.press', 'Press OK to read it again'), hint: about.join(' '),
        warn: p.loginRefused ? t('tv.iptv.pl.loginWarn', 'The provider refused the login. Change it on the web dashboard’s TV & Radio tab.') : '' };
    }

    // The programme listings, which fail apart from the channels: a provider can serve one without the other.
    function listingsRow(p) {
      var stale = !p.guideAt || Date.now() - p.guideAt > LISTINGS_STALE_MS;
      return { label: t('tv.iptv.listings', 'Programme listings'),
        value: p.guideAt ? t('tv.iptv.listings.at', 'Updated {when}', { when: when(p.guideAt) }) : t('tv.iptv.listings.none', 'None yet'),
        cls: stale ? 'warn' : 'act', act: 'iptvListings', key: p.id, press: t('tv.iptv.listings.press', 'Press OK to fetch them again'),
        hint: t('tv.iptv.listings.hint', 'What is on now and next, for the guide. Not every channel has listings: event and pay-per-view channels rarely do.'),
        warn: stale && p.guideError ? t('tv.iptv.listings.warn', 'The provider did not answer the last time they were asked for. Glasshouse keeps trying.') : '' };
    }

    // **Off**, **On demand** and **Always**, in the order OK steps through them.
    function pauseRow(timeshift) {
      var mode = timeshift.mode;
      var value = mode === 'demand' ? t('home.tv.pauseOnDemand', 'On demand')
        : mode === 'always' ? t('home.tv.pauseAlways', 'Always') : t('common.off', 'Off');
      return { label: t('tv.iptv.pause', 'Timeshift'), value: value, cls: mode === 'off' ? 'off' : 'on',
        act: 'iptvPause', next: mode === 'off' ? 'demand' : mode === 'demand' ? 'always' : 'off',
        press: t('tv.press.change', 'Press OK to change'),
        hint: t('home.tv.pauseModeDesc', 'Only for pausing from a USB stick: channels whose M3U declares catch-up, or whose stream keeps its own past, pause without this setting. On demand records to USB when you press Pause. Always records from the start of playback. MPEG-TS channels only.') };
    }

    function rows(d) {
      if (!d || !d.playlists) return [];
      if (!d.playlists.length) {
        return [{ label: t('tv.home.tv.noPlaylist', 'No playlist'), value: '', plain: true, web: '/?tab=iptv',
          hint: t('tv.home.tv.addOnWeb', 'A playlist is added on the browser dashboard’s TV & Radio tab, where its link or login can be typed.'),
          scan: t('tv.settings.address.scan', 'Scan to open it on your phone.') }];
      }
      var r = [], total = 0, lineup = finder.lineup(), mine = lineup ? lineup.channels : [];
      d.playlists.forEach(function (p) { total += p.channels || 0; });
      r.push(h.head(t('tv.iptv.head.watch', 'Watch')));
      r.push(d.lineup ? { label: t('tv.iptv.guide', 'TV guide'), value: t('tv.apps.launch', 'Open'), cls: 'act opens', act: 'iptvGuide',
        press: t('tv.iptv.guide.press', 'Press OK to open the guide'),
        hint: t('tv.iptv.guide.hint', 'Your channels and what is on them. The remote’s Guide button can open it too: set that on the web dashboard’s TV & Radio tab.') }
        : { label: t('tv.iptv.guide', 'TV guide'), value: t('tv.iptv.guide.empty', 'No channels yet'), cls: 'off', plain: true,
          hint: t('tv.iptv.guide.emptyHint', 'Add a channel with Find channels below, and the guide opens here.') });
      r.push(h.head(t('tv.iptv.head.channels', 'Channels')));
      r.push({ label: t('tv.iptv.find', 'Find channels'), value: num(total), cls: 'act opens', act: 'iptvFind', press: t('tv.iptv.find.press', 'Press OK to search'),
        hint: t('tv.iptv.find.hint', 'Search everything your provider has by name, country, group and picture quality, and add what you want to watch.') });
      r.push({ label: t('tv.iptv.mine', 'My channels'), value: num(d.lineup), cls: 'act opens', act: 'iptvMine', key: 'all', press: t('tv.home.openList', 'Press OK to open'),
        hint: t('tv.iptv.mine.hint', 'The channels you have added, in the order the guide shows them. Reorder or remove them here.'),
        peek: mine.slice(0, 6).map(function (c) { return finder.label(c).name; }), peekMore: Math.max(0, mine.length - 6) });
      r.push({ label: t('tv.iptv.onHome', 'On Home'), value: t('home.tvm.someOf', '{n} of {total}', { n: d.selected, total: d.maxSelected }), cls: 'act opens', act: 'iptvMine', key: 'home',
        press: t('tv.home.openList', 'Press OK to open'), hint: t('tv.iptv.onHome.hint', 'The channels on Glasshouse Home’s IPTV row. Put your favourites here and choose their order.') });
      if (lineup && lineup.sections.length) {
        r.push({ label: t('tv.iptv.sections', 'Groups and numbering'), value: num(lineup.sections.length), cls: 'act opens', act: 'open', key: 'tvLineup', press: t('tv.home.openList', 'Press OK to open'),
          hint: t('tv.iptv.sections.hint', 'The groups you have added whole, the order they come in, and the number each starts at.') });
      }
      r.push(h.head(t('tv.iptv.head.provider', 'Provider')));
      d.playlists.forEach(function (p) {
        r.push(playlistRow(p));
        if (p.added) r.push(listingsRow(p));
      });
      if (d.timeshift) {
        r.push(h.head(t('tv.iptv.head.settings', 'Settings')));
        r.push(pauseRow(d.timeshift));
        if (d.playlists.some(function (p) { return p.kind === 'xtream'; })) {
          r.push({ label: t('home.tv.tsFirstTitle', 'Start Xtream channels as MPEG-TS'), value: d.tsFirst ? t('common.on', 'On') : t('common.off', 'Off'), cls: d.tsFirst ? 'on' : 'off',
            act: 'iptvTsFirst', on: !!d.tsFirst, press: d.tsFirst ? t('tv.press.switchOff', 'Press OK to switch off') : t('tv.press.switchOn', 'Press OK to switch on'),
            hint: t('home.tv.tsFirstDesc', 'Where the provider offers both, every channel starts as MPEG-TS rather than HLS. Yellow still switches a channel, and the TV remembers it.') });
        }
      }
      return r;
    }

    function failed(x) {
      if (x && x.ok) return false;
      h.flash(t('tv.failed', 'That did not work'));
      return true;
    }
    function act(r) {
      if (r.act === 'iptvFind') finder.openFind();
      else if (r.act === 'iptvMine') finder.openMine(r.key);
      else if (r.act === 'iptvGuide') {
        h.flash(t('tv.flash.opening', 'Opening…'));
        h.postJson('/api/iptv/open', {}, failed);
      } else if (r.act === 'iptvRefresh' || r.act === 'iptvListings') {
        h.postJson('/api/iptv/playlists', { action: r.act === 'iptvListings' ? 'refresh-guide' : 'refresh', id: r.key }, function (x) {
          if (!failed(x)) h.flash(t('tv.iptv.pl.started', 'Reading it now. This takes a minute or so.'));
          h.refetch();
        });
      } else if (r.act === 'iptvPause') {
        h.postJson('/api/iptv/timeshift', { mode: r.next }, function (x) { if (!failed(x)) h.refetch(); });
      } else if (r.act === 'iptvTsFirst') {
        h.postJson('/api/iptv/tsfirst', { on: !r.on }, function (x) { if (!failed(x)) h.refetch(); });
      } else return false;
      return true;
    }

    return { rows: rows, act: act };
  }

  /** @type {any} */ (window).TVWebIptvTab = { install: install };
})();

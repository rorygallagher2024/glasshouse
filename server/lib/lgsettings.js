/*
 * LG's own settings shown as a switch, a choice or a number, one row each.
 *
 * A row names the key in LG's settings service, its category, and the values
 * LG stores: for a switch, those for on and off; for a choice, each value
 * with its label; for a number, the range. store: 'string' is for a number
 * LG expects written back as text.
 *
 * port and column place an HDMI input's rows in the dashboard's table.
 *
 * greyable: LG greys out an HDMI input's settings while another input is on
 * screen, and these follow that. It greys other settings too - sound mode
 * while sound is not on the TV speakers - which stay changeable here.
 *
 * byUser: a switch LG's menu stores as onByUser and offByUser, where the TV
 * offers those, so that a default for the country does not replace it.
 *
 * ownList: every value the TV offers, named by labelOf, as for a picture row.
 *
 * unless: another key in the same category that, where the TV has it, takes
 * this row's place - a C2 keeps one Deep Colour for the input on screen, and
 * still reports the per-port keys a B8 uses, set to off and unused. Colour
 * temperature is the exception: see temperatureList.
 *
 * Choices and ranges differ between TVs - a B8 has six sound modes where a C2
 * has eight - so each is narrowed to what the TV's settings service describes
 * as visible. It is offered only where the TV reports the key,
 * so a TV without one (a B8 has no screen saver promotion) does not show it.
 * Adding a setting is adding a row here, with its strings; both dashboards
 * render the rows as they come.
 *
 * Each category is read whole, one call for all its rows: asking for a key
 * the TV does not have fails the whole call on some firmware. Sound is then
 * read again by name, for the keys the whole read returned (see collect).
 *
 * Strict ES5 for node 0.12 on webOS 4.
 */
var msg = require('./say').msg;
var names = require('./names');

// The levels LG offers for most of its picture processing.
var LEVELS = {
  off: msg('srv.lgs.level.off', 'Off'),
  low: msg('srv.lgs.level.low', 'Low'),
  medium: msg('srv.lgs.level.medium', 'Medium'),
  high: msg('srv.lgs.level.high', 'High'),
  auto: msg('srv.lgs.level.auto', 'Auto')
};
function lmh(value) { return { value: value, label: LEVELS[value] }; }

// The voice of audio guidance has two more, one at each end.
var FIVE_LEVELS = [
  { value: 'veryLow', label: msg('srv.lgs.audioGuidance.veryLow', 'Very low') }, lmh('low'), lmh('medium'), lmh('high'),
  { value: 'veryHigh', label: msg('srv.lgs.audioGuidance.veryHigh', 'Very high') }
];

/*
 * A row of the Picture tab. Like LG's own app, a change to one marks the
 * picture mode as adjusted (pictureSettingModified), which is what offers
 * Reset for it in LG's menu; modified: false is for the rows LG's app does
 * not mark, such as the mode itself. hideable: LG's menu leaves out a setting
 * it reports as not visible, such as Dynamic Tone Mapping for SDR video or
 * Local Dimming on an OLED, and so does the tab.
 */
function picture(r) {
  r.section = 'picture';
  if (!r.category) r.category = 'picture';
  r.greyable = true;
  r.hideable = true;
  if (r.modified !== false) r.modified = true;
  return r;
}

var CMS_DESC = {
  Saturation: msg('srv.lgs.cms.saturation.desc', 'How strong this colour is, without changing the others.'),
  Hue: msg('srv.lgs.cms.hue.desc', 'Shifts this colour towards its neighbours on the colour wheel.'),
  Luminance: msg('srv.lgs.cms.luminance.desc', 'How bright this colour is, without changing the others.')
};
function cms(colour, property, title) {
  var name = colour.charAt(0).toUpperCase() + colour.slice(1);
  return picture({ id: 'cms' + property + name, group: 'cms', cms: colour, part: property.toLowerCase(),
    key: 'colorManagement' + property + name, type: 'number', min: -30, max: 30, title: title, desc: CMS_DESC[property] });
}

/*
 * One band of LG's equaliser. The five are one list to LG, written whole, and
 * at: is this one's place in it. LG's older menus have a switch beside the
 * list (userEqualizer): with that off every band reads 0 here, and a change
 * to one switches it on, so there is no switch to find first. LG uses the
 * equaliser only in the Standard sound mode (see equaliserState).
 */
function band(at, id, title, desc) {
  return { id: id, section: 'equaliser', category: 'sound', key: 'userEqualizerValues', at: at, type: 'number', min: -10, max: 10,
    hideable: true, also: { userEqualizer: 'on', soundModeModified: 'true' }, title: title, desc: desc };
}

// The languages LG lists for subtitles, each by its own name.
var LANGUAGES = { alb: 'Shqip', ara: '\u0627\u0644\u0639\u0631\u0628\u064a\u0629', arm: '\u0540\u0561\u0575\u0565\u0580\u0565\u0576', aze: 'Az\u0259rbaycan', baq: 'Euskara', bel: '\u0411\u0435\u043b\u0430\u0440\u0443\u0441\u043a\u0430\u044f', bos: 'Bosanski',
  bul: '\u0411\u044a\u043b\u0433\u0430\u0440\u0441\u043a\u0438', cat: 'Català', ces: '\u010ce\u0161tina', cym: 'Cymraeg', cze: '\u010ce\u0161tina', dan: 'Dansk', deu: 'Deutsch', dut: 'Nederlands',
  eng: 'English', est: 'Eesti', eus: 'Euskara', fin: 'Suomi', fra: 'Français', fre: 'Français', ger: 'Deutsch', gla: 'Gàidhlig',
  gle: 'Gaeilge', glg: 'Galego', gre: '\u0395\u03bb\u03bb\u03b7\u03bd\u03b9\u03ba\u03ac', heb: '\u05e2\u05d1\u05e8\u05d9\u05ea', hrv: 'Hrvatski', hun: 'Magyar', ice: 'Íslenska', ita: 'Italiano',
  kaz: '\u049a\u0430\u0437\u0430\u049b\u0448\u0430', kor: '\ud55c\uad6d\uc5b4', lav: 'Latvie\u0161u', lit: 'Lietuvi\u0173', mac: '\u041c\u0430\u043a\u0435\u0434\u043e\u043d\u0441\u043a\u0438', may: 'Melayu', nld: 'Nederlands', nor: 'Norsk',
  pol: 'Polski', por: 'Português', ron: 'Român\u0103', rum: 'Român\u0103', rus: '\u0420\u0443\u0441\u0441\u043a\u0438\u0439', scc: 'Srpski', scr: 'Hrvatski', slk: 'Sloven\u010dina',
  slo: 'Sloven\u010dina', slv: 'Sloven\u0161\u010dina', spa: 'Español', sqi: 'Shqip', srp: 'Srpski', swe: 'Svenska', tha: '\u0e44\u0e17\u0e22', tur: 'Türkçe',
  ukr: '\u0423\u043a\u0440\u0430\u0457\u043d\u0441\u044c\u043a\u0430', uzb: 'O\u02bbzbekcha', vie: 'Ti\u1ebfng Vi\u1ec7t', wel: 'Cymraeg' };
function languageName(code) { return LANGUAGES.hasOwnProperty(code) ? LANGUAGES[code] : String(code); }

// LG's ads and promotions. Each is 'on' when the ads show; the names and
// meanings are those of LG's own Settings menu on webOS 9.2.
var ROWS = [
  { id: 'screenSaverAd', section: 'promotions', category: 'general', key: 'screenSaverAd', on: 'on', off: 'off',
    title: msg('srv.lgs.screenSaverAd', 'Screen saver ads'),
    desc: msg('srv.lgs.screenSaverAd.desc', 'Adverts that some apps, such as LG Channels, show in the screen saver. LG calls this Screen Saver Promotion.') },
  { id: 'homePromotion', section: 'promotions', category: 'general', key: 'homePromotion', on: 'on', off: 'off',
    title: msg('srv.lgs.homePromotion', 'Sponsored tiles on Home'),
    desc: msg('srv.lgs.homePromotion.desc', 'Adverts marked Sponsored on the Home screen. LG calls this Home Promotion.') },
  { id: 'contentRecommendation', section: 'promotions', category: 'other', key: 'contentRecommendation', on: 'on', off: 'off',
    title: msg('srv.lgs.contentRecommendation', 'Recommendations on Home'),
    desc: msg('srv.lgs.contentRecommendation.desc', 'Rows of recommended programmes and films on the Home screen. LG calls this Content Recommendation.') },
  { id: 'livePromotion', section: 'promotions', category: 'option', key: 'livePromotion', on: 'on', off: 'off',
    title: msg('srv.lgs.livePromotion', 'Ads while watching'),
    desc: msg('srv.lgs.livePromotion.desc', 'Adverts and offers shown over what is on screen, while LG\'s Live Plus is on. LG calls this Live Promotion.') },
  { id: 'aiNudge', section: 'promotions', category: 'general', key: 'aiNudge', on: 'on', off: 'off',
    title: msg('srv.lgs.aiNudge', 'Smart tips'),
    desc: msg('srv.lgs.aiNudge.desc', 'Suggestions for TV features that pop up while watching or using an app. LG calls this Smart Tips.') },
  { id: 'aiSettingsNudge', section: 'promotions', category: 'general', key: 'aiSettingsNudge', on: 'on', off: 'off',
    title: msg('srv.lgs.aiSettingsNudge', 'Smart tips in Settings'),
    desc: msg('srv.lgs.aiSettingsNudge.desc', 'Suggested settings shown in LG\'s Settings menu. LG calls this Smart Tips in Settings.') },

  // What the TV may upload to LG, kept as true/false rather than 'on'/'off'.
  // uploadd, the diagnostics uploader, subscribes to both and refuses to send
  // while either is false; PmLogDaemon, prosense and remotediag read
  // faultLogUpload. LG's own menus have no switch for either. hold: 'off'
  // because PmLogDaemon writes dbgLogUpload at each boot from LG's server's
  // answer (its debug log whitelist, rdxdev_secure): an OLED77C5PUA on webOS
  // 11.2.0 had it true again after every start, with LG's defaultSettings.json
  // saying false. An off chosen here is put back; see reapply.
  { id: 'dbgLogUpload', section: 'uploads', category: 'option', key: 'dbgLogUpload', on: true, off: false, hold: 'off',
    title: msg('srv.lgs.dbgLogUpload', 'Debug log upload'),
    desc: msg('srv.lgs.dbgLogUpload.desc', 'Lets the TV send its debug logs to LG. Some TVs switch it back on at each start; an off chosen here is kept. Not in LG\'s own menus.') },
  { id: 'faultLogUpload', section: 'uploads', category: 'option', key: 'faultLogUpload', on: true, off: false, hold: 'off',
    title: msg('srv.lgs.faultLogUpload', 'Fault log upload'),
    desc: msg('srv.lgs.faultLogUpload.desc', 'Lets the TV send crash and fault reports to LG. Not in LG\'s own menus.') },

  // LG's Game Optimizer, from its own app on webOS 9.2. LG keeps these for the
  // game input and genre in use, which it reports as the category's
  // dimension, and applies them while the picture mode is Game Optimizer.
  { id: 'gameGenre', section: 'game', category: 'other', key: 'gameGenre', type: 'choice',
    choices: [
      { value: 'Standard', label: msg('srv.lgs.gameGenre.standard', 'Standard') },
      { value: 'FPS', label: msg('srv.lgs.gameGenre.fps', 'First-person shooter') },
      { value: 'RPG', label: msg('srv.lgs.gameGenre.rpg', 'Role-playing') },
      { value: 'RTS', label: msg('srv.lgs.gameGenre.rts', 'Real-time strategy') },
      { value: 'Sports', label: msg('srv.lgs.gameGenre.sports', 'Sports') },
      { value: 'USER', label: msg('srv.lgs.gameGenre.user', 'User') }
    ],
    title: msg('srv.lgs.gameGenre', 'Game genre'),
    desc: msg('srv.lgs.gameGenre.desc', 'Tunes the picture for the kind of game. Each genre keeps its own stabilizer settings.') },
  { id: 'inputOptimization', section: 'game', category: 'other', key: 'inputOptimization', type: 'choice',
    choices: [
      { value: 'auto', label: msg('srv.lgs.inputOptimization.auto', 'Standard') },
      { value: 'on', label: msg('srv.lgs.inputOptimization.on', 'Boost') }
    ],
    title: msg('srv.lgs.inputOptimization', 'Prevent input delay'),
    desc: msg('srv.lgs.inputOptimization.desc', 'Standard cuts input lag for the kind of content; Boost cuts it further by matching the console\'s frame rate.') },
  { id: 'gameOptimization', section: 'game', category: 'other', key: 'gameOptimization', on: 'on', off: 'off',
    title: msg('srv.lgs.gameOptimization', 'VRR & G-Sync'),
    desc: msg('srv.lgs.gameOptimization.desc', 'Lets the TV follow the frame rate a console or PC sends, so motion stays smooth without tearing.') },
  { id: 'freesync', section: 'game', category: 'other', key: 'freesync', on: 'on', off: 'off',
    title: msg('srv.lgs.freesync', 'AMD FreeSync Premium'),
    desc: msg('srv.lgs.freesync.desc', 'The same for AMD graphics cards and consoles that use FreeSync.') },
  { id: 'enableALLM', section: 'game', category: 'other', key: 'enableALLM', on: 'on', off: 'off',
    title: msg('srv.lgs.enableALLM', 'ALLM'),
    desc: msg('srv.lgs.enableALLM.desc', 'Switches the TV to its low-latency game mode by itself when a connected device starts a game.') },
  { id: 'darkMode', section: 'game', category: 'other', key: 'darkMode', type: 'choice',
    choices: [
      { value: 'off', label: msg('srv.lgs.darkMode.off', 'Off') },
      { value: 'level1', label: msg('srv.lgs.darkMode.level1', 'Level 1') },
      { value: 'level2', label: msg('srv.lgs.darkMode.level2', 'Level 2') }
    ],
    title: msg('srv.lgs.darkMode', 'Dark room mode'),
    desc: msg('srv.lgs.darkMode.desc', 'Lowers the brightness for playing in a dark room.') },
  { id: 'blackStabilizer', section: 'game', category: 'other', key: 'blackStabilizer', type: 'number', min: 0, max: 20,
    title: msg('srv.lgs.blackStabilizer', 'Black stabilizer'),
    desc: msg('srv.lgs.blackStabilizer.desc', 'Lifts dark areas so detail in shadows is easier to see.') },
  { id: 'whiteStabilizer', section: 'game', category: 'other', key: 'whiteStabilizer', type: 'number', min: 0, max: 20,
    title: msg('srv.lgs.whiteStabilizer', 'White stabilizer'),
    desc: msg('srv.lgs.whiteStabilizer.desc', 'Tames bright areas so detail in highlights is easier to see.') },
  { id: 'aigamesound', section: 'game', category: 'sound', key: 'aigamesound', on: 'on', off: 'off',
    title: msg('srv.lgs.aigamesound', 'AI Game Sound'),
    desc: msg('srv.lgs.aigamesound.desc', 'Sets the sound for the game being played: effects, clear voices and surround.') },

  // Sound, as LG's Sound menu names it. The Control tab switches the output
  // too; it is here as well, beside the settings that depend on it. The
  // English is names.js's for each output, keyed here for translation.
  { id: 'soundOutput', section: 'sound', category: 'sound', key: 'soundOutput', type: 'choice',
    choices: [
      { value: 'tv_speaker', label: msg('srv.lgs.soundOutput.tvSpeaker', 'TV Speaker') },
      { value: 'external_arc', label: msg('srv.lgs.soundOutput.externalArc', 'HDMI ARC') },
      { value: 'external_optical', label: msg('srv.lgs.soundOutput.externalOptical', 'Optical') },
      { value: 'bt_soundbar', label: msg('srv.lgs.soundOutput.btSoundbar', 'Bluetooth') },
      { value: 'headphone', label: msg('srv.lgs.soundOutput.headphone', 'Headphone / AUX') },
      { value: 'tv_speaker_external_arc', label: msg('srv.lgs.soundOutput.tvSpeakerExternalArc', 'TV Speaker + HDMI ARC') },
      { value: 'tv_external_speaker', label: msg('srv.lgs.soundOutput.tvSpeakerOptical', 'TV Speaker + Optical'), describedOnly: true },
      { value: 'tv_speaker_bluetooth', label: msg('srv.lgs.soundOutput.tvSpeakerBluetooth', 'TV Speaker + Bluetooth') },
      { value: 'tv_speaker_headphone', label: msg('srv.lgs.soundOutput.tvSpeakerHeadphone', 'TV Speaker + Headphone') }
    ],
    title: msg('srv.lgs.soundOutput', 'Sound output'),
    desc: msg('srv.lgs.soundOutput.desc', 'Where the TV plays its sound. Sound mode and balance apply only to the TV speakers.') },
  { id: 'soundMode', section: 'sound', category: 'sound', key: 'soundMode', type: 'choice',
    choices: [
      { value: 'aiSoundPlus', label: msg('srv.lgs.soundMode.aiSoundPlus', 'AI Sound Pro') },
      { value: 'aiSound_soundbar', label: msg('srv.lgs.soundMode.aiSoundPlus', 'AI Sound Pro'), describedOnly: true },
      { value: 'aiSound', label: msg('srv.lgs.soundMode.aiSound', 'AI Sound') },
      { value: 'standard', label: msg('srv.lgs.soundMode.standard', 'Standard') },
      { value: 'news', label: msg('srv.lgs.soundMode.news', 'Clear Voice') },
      { value: 'movie', label: msg('srv.lgs.soundMode.movie', 'Cinema') },
      { value: 'sports', label: msg('srv.lgs.soundMode.sports', 'Sports') },
      { value: 'music', label: msg('srv.lgs.soundMode.music', 'Music') },
      { value: 'game', label: msg('srv.lgs.soundMode.game', 'Game Optimizer') }
    ],
    title: msg('srv.lgs.soundMode', 'Sound mode'),
    desc: msg('srv.lgs.soundMode.desc', 'How the TV tunes its sound, through its own speakers only. AI Sound Pro adjusts it to what is on by itself.') },
  { id: 'soundOutputDigital', section: 'sound', category: 'sound', key: 'soundOutputDigital', type: 'choice',
    choices: [
      { value: 'auto', label: msg('srv.lgs.soundOutputDigital.auto', 'Auto') },
      { value: 'pcm', label: msg('srv.lgs.soundOutputDigital.pcm', 'PCM') },
      { value: 'passThrough', label: msg('srv.lgs.soundOutputDigital.passThrough', 'Pass Through') }
    ],
    title: msg('srv.lgs.soundOutputDigital', 'Digital sound output'),
    desc: msg('srv.lgs.soundOutputDigital.desc', 'The audio sent to a soundbar or receiver over HDMI ARC/eARC or optical. Pass Through requests encoded audio; PCM sends decoded audio.') },
  { id: 'supportATMOS', section: 'sound', category: 'sound', key: 'supportATMOS', on: 'on', off: 'off', hideable: true,
    title: msg('srv.lgs.supportATMOS', 'Dolby Atmos'),
    desc: msg('srv.lgs.supportATMOS.desc', 'Enables Dolby Atmos processing for the TV\u2019s built-in speakers.') },
  // Factory defaults read back as "0", but LG's Settings app writes numbers
  // (webOS 4.4.3 and 9.2.2) and webOS 9 audiooutputd (libumi) calls
  // pbnjson::JValue::asNumber<int>() - strings are rejected and applied as 0.
  { id: 'audioBalance', section: 'sound', category: 'sound', key: 'audioBalance', type: 'number', min: -50, max: 50,
    title: msg('srv.lgs.audioBalance', 'Balance'),
    desc: msg('srv.lgs.audioBalance.desc', 'Between the left and right TV speakers, and only those. At 0 both play at the same level.') },
  { id: 'autoVolume', section: 'sound', category: 'sound', key: 'autoVolume', on: 'on', off: 'off',
    title: msg('srv.lgs.autoVolume', 'Automatic volume'),
    desc: msg('srv.lgs.autoVolume.desc', 'Keeps the volume level when switching channels. LG calls this Automatic Volume Adjustment.') },
  { id: 'btSpeakerMode', section: 'sound', category: 'general', key: 'blueToothSpeakerMode', on: 'on', off: 'off',
    title: msg('srv.lgs.btSpeakerMode', 'Bluetooth speaker mode'),
    desc: msg('srv.lgs.btSpeakerMode.desc', 'Lets phones in Bluetooth range connect and play music through the TV, even while it is switched off. LG calls this Bluetooth Speaker Mode.') },
  { id: 'eArcSupport', section: 'sound', category: 'sound', key: 'eArcSupport', on: 'on', off: 'off',
    title: msg('srv.lgs.eArcSupport', 'eARC'),
    desc: msg('srv.lgs.eArcSupport.desc', 'Sends lossless and Dolby Atmos audio to a soundbar or receiver on the HDMI (eARC) input, where both support it.') },

  { id: 'smartSoundMode', group: 'tuning', section: 'sound', category: 'sound', key: 'smartSoundMode', on: 'on', off: 'off', hideable: true,
    title: msg('srv.lgs.smartSoundMode', 'Adaptive sound control'),
    desc: msg('srv.lgs.smartSoundMode.desc', 'Adjusts the sound mode to what is playing, such as speech, music or cinema. LG calls this Adaptive Sound Control.') },
  { id: 'magicSpaceSound', group: 'tuning', section: 'sound', category: 'sound', key: 'magicSpaceSound', type: 'choice', hideable: true,
    choices: [
      { value: 'off', label: msg('srv.lgs.magicSpaceSound.off', 'Off') },
      { value: 'standard', label: msg('srv.lgs.magicSpaceSound.standard', 'Standard') },
      { value: 'bass', label: msg('srv.lgs.magicSpaceSound.bass', 'Bass boost') },
      { value: 'treble', label: msg('srv.lgs.magicSpaceSound.treble', 'Treble boost') },
      { value: 'flat', label: msg('srv.lgs.magicSpaceSound.flat', 'Flat') }
    ],
    title: msg('srv.lgs.magicSpaceSound', 'Acoustic tuning'),
    desc: msg('srv.lgs.magicSpaceSound.desc', 'Selects the room-tuned sound profile from LG\u2019s One Touch Sound Tuning or AI Acoustic Tuning.') },
  { id: 'tvSetupConfiguration', group: 'tuning', section: 'sound', category: 'sound', key: 'tvSetupConfiguration', type: 'choice', hideable: true,
    choices: [
      { value: 'stand', label: msg('srv.lgs.tvSetupConfiguration.stand', 'Stand') },
      { value: 'wall_mount', label: msg('srv.lgs.tvSetupConfiguration.wallMount', 'Wall-mounted') }
    ],
    title: msg('srv.lgs.tvSetupConfiguration', 'TV installation type'),
    desc: msg('srv.lgs.tvSetupConfiguration.desc', 'Tunes the TV speakers for a stand or wall mount.') },
  { id: 'soundOptimizer', group: 'tuning', section: 'sound', category: 'sound', key: 'soundOptimizer', type: 'choice', unless: 'tvSetupConfiguration', hideable: true,
    choices: [
      { value: 'normal', label: msg('srv.lgs.soundOptimizer.normal', 'Normal') },
      { value: 'stand', label: msg('srv.lgs.tvSetupConfiguration.stand', 'Stand') },
      { value: 'wall_mount', label: msg('srv.lgs.tvSetupConfiguration.wallMount', 'Wall-mounted') }
    ],
    title: msg('srv.lgs.tvSetupConfiguration', 'TV installation type'),
    desc: msg('srv.lgs.tvSetupConfiguration.desc', 'Tunes the TV speakers for a stand or wall mount.') },
  { id: 'volumeControl', group: 'tuning', section: 'sound', category: 'sound', key: 'volumeControl', type: 'choice', hideable: true,
    choices: [
      lmh('low'),
      lmh('medium'),
      lmh('high')
    ],
    title: msg('srv.lgs.volumeControl', 'Volume increase amount'),
    desc: msg('srv.lgs.volumeControl.desc', 'How much each press of Volume Up or Down changes the level.') },
  { id: 'digitalAudioPriority', group: 'tuning', section: 'sound', category: 'sound', key: 'digitalAudioPriority', type: 'choice', hideable: true,
    choices: [
      { value: 'auto', label: msg('srv.lgs.digitalAudioPriority.auto', 'Auto') },
      { value: 'mpeg', label: 'MPEG' },
      { value: 'dolbyDigital', label: 'Dolby Digital' },
      // LG stores "dobyDigitalPlus" without the second "l".
      { value: 'dobyDigitalPlus', label: 'Dolby Digital Plus' },
      { value: 'heAaC', label: 'HE-AAC' }
    ],
    title: msg('srv.lgs.digitalAudioPriority', 'DTV audio setting'),
    desc: msg('srv.lgs.digitalAudioPriority.desc', 'Preferred audio format for digital broadcast channels carrying more than one track.') },
  { id: 'soundModeSync', group: 'tuning', section: 'sound', category: 'sound', key: 'soundModeSync', on: 'on', off: 'off', hideable: true,
    title: msg('srv.lgs.soundModeSync', 'TV Sound Mode Share'),
    desc: msg('srv.lgs.soundModeSync.desc', 'Applies the TV\u2019s sound mode processing to a compatible LG soundbar over HDMI ARC or eARC.') },
  { id: 'lgSoundSync', group: 'tuning', section: 'sound', category: 'sound', key: 'lgSoundSync', on: 'on', off: 'off', hideable: true,
    title: msg('srv.lgs.lgSoundSync', 'LG Sound Sync'),
    desc: msg('srv.lgs.lgSoundSync.desc', 'Lets the TV remote control the volume of a compatible LG soundbar connected over optical.') },
  { id: 'deviceCntOfBtGeneral', group: 'tuning', section: 'sound', category: 'sound', key: 'deviceCntOfBtGeneral', type: 'choice', hideable: true,
    choices: [
      { value: 'singleConnection', label: msg('srv.lgs.btCount.single', 'One device') },
      { value: 'dualConnection', label: msg('srv.lgs.btCount.dual', 'Two devices') }
    ],
    title: msg('srv.lgs.btCount', 'Simultaneous Bluetooth devices'),
    desc: msg('srv.lgs.btCount.desc', 'Allows one or two Bluetooth headphones or speakers to connect at the same time.') },
  { id: 'tvPowerSound', group: 'tuning', section: 'sound', category: 'sound', key: 'tvPowerSound', on: 'on', off: 'off', hideable: true,
    title: msg('srv.lgs.tvPowerSound', 'TV power sound'),
    desc: msg('srv.lgs.tvPowerSound.desc', 'Plays a chime when the TV turns on or off.') },

  { id: 'avSyncBypass', group: 'avsync', section: 'sound', category: 'sound', key: 'avSyncBypass', on: 'on', off: 'off',
    title: msg('srv.lgs.avSyncBypass', 'AV sync bypass'),
    desc: msg('srv.lgs.avSyncBypass.desc', 'Sends audio without the TV\u2019s lip-sync delay. Useful when a soundbar, receiver or external amp adds its own delay; may leave TV speakers slightly ahead of the picture. LG calls this Bypass.') },
  { id: 'avSync', group: 'avsync', section: 'sound', category: 'sound', key: 'avSync', on: 'on', off: 'off', hideable: true,
    title: msg('srv.lgs.avSync', 'AV sync adjustment'),
    desc: msg('srv.lgs.avSync.desc', 'Enables manual lip-sync delay adjustments for the current input.') },
  // Written as JSON numbers for the same reason as audioBalance above.
  { id: 'avSyncSpeaker', group: 'avsync', section: 'sound', category: 'sound', key: 'avSyncSpeaker', type: 'number', min: 0, max: 60, hideable: true,
    title: msg('srv.lgs.avSyncSpeaker', 'TV speaker delay'),
    desc: msg('srv.lgs.avSyncSpeaker.desc', 'Adjusts the lip-sync delay for the TV speakers on the current input.') },
  { id: 'avSyncSpdif', group: 'avsync', section: 'sound', category: 'sound', key: 'avSyncSpdif', type: 'number', min: 0, max: 60, hideable: true,
    title: msg('srv.lgs.avSyncSpdif', 'Optical & HDMI ARC delay'),
    desc: msg('srv.lgs.avSyncSpdif.desc', 'Adjusts the lip-sync delay for Optical and HDMI ARC on the current input.') },
  { id: 'avSyncBtSurround', group: 'avsync', section: 'sound', category: 'sound', key: 'avSyncBtSurround', type: 'number', min: 0, max: 60, hideable: true,
    title: msg('srv.lgs.avSyncBtSurround', 'Bluetooth surround delay'),
    desc: msg('srv.lgs.avSyncBtSurround.desc', 'Adjusts the lip-sync delay for Bluetooth surround speakers on the current input.') },
  { id: 'avSyncWisa', group: 'avsync', section: 'sound', category: 'sound', key: 'avSyncWisa', type: 'number', min: 0, max: 60, hideable: true,
    title: msg('srv.lgs.avSyncWisa', 'WiSA speakers delay'),
    desc: msg('srv.lgs.avSyncWisa.desc', 'Adjusts the lip-sync delay for WiSA speakers on the current input.') },

  /*
   * Picture, as LG's Picture menu groups it on webOS 9.2. LG keeps these for
   * each input and picture mode, and its settings service reads and writes
   * those of the picture on screen when asked without a dimension, as LG's
   * own Settings app does. The names, ranges and help are that app's.
   */
  picture({ id: 'pictureMode', group: 'mode', key: 'pictureMode', type: 'choice', modified: false,
    choices: [], labelOf: function (v) { return names.pictureMode(v).display; },
    title: msg('srv.lgs.pictureMode', 'Picture mode'),
    desc: msg('srv.lgs.pictureMode.desc', 'The starting point for every setting below. The TV keeps a picture mode, and its adjustments, for each input.') }),
  picture({ id: 'filmMakerMode', group: 'mode', key: 'filmMakerMode', on: 'on', off: 'off', modified: false,
    title: msg('srv.lgs.filmMakerMode', 'FILMMAKER MODE auto start'),
    desc: msg('srv.lgs.filmMakerMode.desc', 'Switches to Filmmaker Mode by itself when a film or show asks for it.') }),

  picture({ id: 'backlight', group: 'brightness', key: 'backlight', type: 'number', min: 0, max: 100,
    title: msg('srv.lgs.backlight', 'Panel brightness'),
    desc: msg('srv.lgs.backlight.desc', 'How bright the screen is overall. LG calls this OLED Pixel Brightness, OLED Light on older OLEDs, and Backlight on an LCD.') }),
  picture({ id: 'contrast', group: 'brightness', key: 'contrast', type: 'number', min: 0, max: 100,
    title: msg('srv.lgs.contrast', 'Contrast'),
    desc: msg('srv.lgs.contrast.desc', 'The difference between bright and dark areas. Higher values brighten highlights.') }),
  picture({ id: 'brightness', group: 'brightness', key: 'brightness', type: 'number', min: 0, max: 100,
    title: msg('srv.lgs.brightness', 'Black level'),
    desc: msg('srv.lgs.brightness.desc', 'How bright the darkest parts of the picture are. Too high greys out black; too low hides shadow detail. LG calls this Screen Brightness on some TVs.') }),
  picture({ id: 'peakBrightness', group: 'brightness', key: 'peakBrightness', type: 'choice',
    choices: [lmh('off'), lmh('low'), lmh('medium'), lmh('high')],
    title: msg('srv.lgs.peakBrightness', 'Peak brightness'),
    desc: msg('srv.lgs.peakBrightness.desc', 'Lets small bright highlights, such as a lamp or the sun, go brighter than the rest of the picture.') }),
  picture({ id: 'dynamicContrast', group: 'brightness', key: 'dynamicContrast', type: 'choice',
    choices: [lmh('off'), lmh('low'), lmh('medium'), lmh('high')],
    title: msg('srv.lgs.dynamicContrast', 'Auto dynamic contrast'),
    desc: msg('srv.lgs.dynamicContrast.desc', 'Adjusts contrast scene by scene, from how bright each one is.') }),
  picture({ id: 'expressionEnhancer', group: 'brightness', key: 'expressionEnhancer', type: 'choice',
    choices: [lmh('off'),
      { value: 'detail', label: msg('srv.lgs.expressionEnhancer.detail', 'Detail') },
      { value: 'highlight', label: msg('srv.lgs.expressionEnhancer.highlight', 'Brightness') }],
    title: msg('srv.lgs.expressionEnhancer', 'Expression enhancer'),
    desc: msg('srv.lgs.expressionEnhancer.desc', 'Separates foreground from background in HDR video, favouring detail or brightness.') }),
  picture({ id: 'localDimming', group: 'brightness', key: 'localDimming', type: 'choice',
    choices: [lmh('off'), lmh('low'), lmh('medium'), lmh('high')],
    title: msg('srv.lgs.localDimming', 'Local dimming'),
    desc: msg('srv.lgs.localDimming.desc', 'Dims the backlight behind dark parts of the picture, so black looks blacker. LCD TVs only.') }),
  picture({ id: 'gamma', group: 'brightness', key: 'gamma', type: 'choice',
    choices: [
      { value: 'low', label: msg('srv.lgs.gamma.low', 'Low (1.9)') },
      { value: 'medium', label: msg('srv.lgs.gamma.medium', 'Medium (2.2)') },
      { value: 'high1', label: msg('srv.lgs.gamma.high1', 'High 1 (2.4)') },
      { value: 'high2', label: msg('srv.lgs.gamma.high2', 'High 2 (BT.1886)') }
    ],
    title: msg('srv.lgs.gamma', 'Gamma'),
    desc: msg('srv.lgs.gamma.desc', 'How quickly the picture brightens from black. A lower value brightens the mid-tones; a higher one darkens them.') }),
  /*
   * Kept for each input. LG keeps Video Range for each colour system, as
   * an object ({ ntsc, pal, ..., unknown }), and shows and changes the entry
   * for dimensionInfo's colorSystem, which is unknown on an HDMI input (a C2 on
   * webOS 9.2.2 and a B8 on 4.4.3). A G3 on webOS 9.2 keeps a plain value on
   * HDMI. perColourSystem: read and write it as LG's menu does.
   */
  picture({ id: 'blackLevel', group: 'brightness', key: 'blackLevel', type: 'choice', perColourSystem: true,
    choices: [
      { value: 'auto', label: msg('srv.lgs.blackLevel.auto', 'Auto') },
      { value: 'low', label: msg('srv.lgs.blackLevel.low', 'Limited') },
      { value: 'high', label: msg('srv.lgs.blackLevel.high', 'Full') }
    ],
    title: msg('srv.lgs.blackLevel', 'Video range'),
    desc: msg('srv.lgs.blackLevel.desc', 'Match it to the range the device on this input sends. A mismatch crushes shadows or turns black grey.') }),
  picture({ id: 'hdrDynamicToneMapping', group: 'brightness', key: 'hdrDynamicToneMapping', type: 'choice',
    choices: [
      { value: 'on', label: msg('srv.lgs.dtm.on', 'On') },
      { value: 'off', label: msg('srv.lgs.dtm.off', 'Off') },
      { value: 'HGIG', label: 'HGIG' }
    ],
    title: msg('srv.lgs.hdrDynamicToneMapping', 'Dynamic tone mapping'),
    desc: msg('srv.lgs.hdrDynamicToneMapping.desc', 'Adjusts HDR video scene by scene to suit the panel. HGIG leaves it to a console that supports it.') }),
  // Screen Off is never offered: it blanks the screen. On a European G3
  // (OLED55G36LA, webOS 9.2) any step but Auto raised LG's "may increase energy
  // consumption" prompt on the TV; the value held while it waited, OK kept
  // it and Cancel set Auto.
  picture({ id: 'energySaving', group: 'brightness', key: 'energySaving', type: 'choice', modified: false,
    also: { energySavingModified: 'true' }, exclude: ['screen_off'],
    choices: [
      { value: 'auto', label: msg('srv.lgs.energySaving.auto', 'Auto') },
      { value: 'off', label: msg('srv.lgs.energySaving.off', 'Off') },
      { value: 'min', label: msg('srv.lgs.energySaving.min', 'Minimum') },
      { value: 'med', label: msg('srv.lgs.energySaving.med', 'Medium') },
      { value: 'max', label: msg('srv.lgs.energySaving.max', 'Maximum') }
    ],
    title: msg('srv.lgs.energySaving', 'Energy saving step'),
    desc: msg('srv.lgs.energySaving.desc', 'Dims the screen to save power. Off leaves panel brightness as set. Some TVs, such as those sold in Europe, ask on screen to confirm any step but Auto, and go back to Auto if it is cancelled.') }),

  picture({ id: 'color', group: 'colour', key: 'color', type: 'number', min: 0, max: 100, track: 'saturation',
    title: msg('srv.lgs.color', 'Colour depth'),
    desc: msg('srv.lgs.color.desc', 'How saturated colours are. Higher values are more vivid.') }),
  picture({ id: 'tint', group: 'colour', key: 'tint', type: 'number', min: -50, max: 50, track: 'tint',
    title: msg('srv.lgs.tint', 'Tint'),
    desc: msg('srv.lgs.tint.desc', 'The balance between red and green in the picture.') }),
  picture({ id: 'colorTemperature', group: 'colour', key: 'colorTemperature', type: 'number', min: -50, max: 50, track: 'temperature',
    title: msg('srv.lgs.colorTemperature', 'Colour temperature'),
    desc: msg('srv.lgs.colorTemperature.desc', 'From warm, which is yellower, to cool, which is bluer. Filmmaker Mode starts at Warm 50.') }),
  // The list LG's menu has under White balance on older TVs (see temperatureList).
  picture({ id: 'whiteBalanceColorTemperature', group: 'colour', key: 'whiteBalanceColorTemperature', type: 'choice', unless: 'colorTemperature',
    choices: [
      { value: 'cool', label: msg('srv.lgs.wbTemperature.cool', 'Cool') },
      { value: 'medium', label: msg('srv.lgs.wbTemperature.medium', 'Medium') },
      { value: 'warm1', label: msg('srv.lgs.wbTemperature.warm1', 'Warm 1') },
      { value: 'warm2', label: msg('srv.lgs.wbTemperature.warm2', 'Warm 2') },
      { value: 'warm3', label: msg('srv.lgs.wbTemperature.warm3', 'Warm 3') }
    ],
    title: msg('srv.lgs.colorTemperature', 'Colour temperature'),
    desc: msg('srv.lgs.wbTemperature.desc', 'From cool, which is bluer, to warm, which is yellower.') }),
  picture({ id: 'colorGamut', group: 'colour', key: 'colorGamut', type: 'choice',
    choices: [
      { value: 'auto', label: msg('srv.lgs.colorGamut.auto', 'Auto detect') },
      { value: 'native', label: msg('srv.lgs.colorGamut.native', 'Native') },
      { value: 'normal', label: msg('srv.lgs.colorGamut.normal', 'Normal') },
      { value: 'wide', label: msg('srv.lgs.colorGamut.wide', 'Wide') },
      { value: 'extended', label: msg('srv.lgs.colorGamut.extended', 'Extended') },
      { value: 'dynamic', label: msg('srv.lgs.colorGamut.dynamic', 'Dynamic') },
      { value: 'srgb', label: 'sRGB' },
      { value: 'adobeRGB', label: 'Adobe RGB' }
    ],
    title: msg('srv.lgs.colorGamut', 'Colour gamut'),
    desc: msg('srv.lgs.colorGamut.desc', 'The range of colours shown. Auto detect follows the signal; Native and Dynamic stretch colours past it.') }),
  picture({ id: 'dynamicColor', group: 'colour', key: 'dynamicColor', type: 'choice',
    choices: [lmh('off'), lmh('low'), lmh('medium'), lmh('high'),
      { value: 'user', label: msg('srv.lgs.dynamicColor.user', 'User Selection') }],
    title: msg('srv.lgs.dynamicColor', 'Dynamic colour'),
    desc: msg('srv.lgs.dynamicColor.desc', 'Raises colour and saturation by itself to make the picture more vivid.') }),
  picture({ id: 'eyeComfortMode', group: 'colour', key: 'eyeComfortMode', on: 'on', off: 'off', modified: false,
    title: msg('srv.lgs.eyeComfortMode', 'Reduce blue light'),
    desc: msg('srv.lgs.eyeComfortMode.desc', 'Warms the picture to cut blue light.') }),
  // LG's Fine Tune, which it keeps as text.
  picture({ id: 'skinColor', group: 'colour', key: 'skinColor', type: 'number', min: -5, max: 5, store: 'string',
    title: msg('srv.lgs.skinColor', 'Skin colour'),
    desc: msg('srv.lgs.fineTune.desc', 'Fine-tunes one kind of colour without touching the rest.') }),
  picture({ id: 'skyColor', group: 'colour', key: 'skyColor', type: 'number', min: -5, max: 5, store: 'string',
    title: msg('srv.lgs.skyColor', 'Sky colour'),
    desc: msg('srv.lgs.fineTune.desc', 'Fine-tunes one kind of colour without touching the rest.') }),
  picture({ id: 'grassColor', group: 'colour', key: 'grassColor', type: 'number', min: -5, max: 5, store: 'string',
    title: msg('srv.lgs.grassColor', 'Grass colour'),
    desc: msg('srv.lgs.fineTune.desc', 'Fine-tunes one kind of colour without touching the rest.') }),

  // Two-point white balance, the gain for bright tones, the offset for dark,
  // each colour's pair side by side.
  picture({ id: 'wbRedGain', group: 'whiteBalance', key: 'whiteBalanceRedGain', type: 'number', min: -50, max: 50, track: 'red',
    title: msg('srv.lgs.wbRedGain', 'Red gain'), desc: msg('srv.lgs.wbGain.desc', 'This colour in the bright tones.') }),
  picture({ id: 'wbRedOffset', group: 'whiteBalance', key: 'whiteBalanceRedOffset', type: 'number', min: -50, max: 50, track: 'red',
    title: msg('srv.lgs.wbRedOffset', 'Red offset'), desc: msg('srv.lgs.wbOffset.desc', 'This colour in the dark tones.') }),
  picture({ id: 'wbGreenGain', group: 'whiteBalance', key: 'whiteBalanceGreenGain', type: 'number', min: -50, max: 50, track: 'green',
    title: msg('srv.lgs.wbGreenGain', 'Green gain'), desc: msg('srv.lgs.wbGain.desc', 'This colour in the bright tones.') }),
  picture({ id: 'wbGreenOffset', group: 'whiteBalance', key: 'whiteBalanceGreenOffset', type: 'number', min: -50, max: 50, track: 'green',
    title: msg('srv.lgs.wbGreenOffset', 'Green offset'), desc: msg('srv.lgs.wbOffset.desc', 'This colour in the dark tones.') }),
  picture({ id: 'wbBlueGain', group: 'whiteBalance', key: 'whiteBalanceBlueGain', type: 'number', min: -50, max: 50, track: 'blue',
    title: msg('srv.lgs.wbBlueGain', 'Blue gain'), desc: msg('srv.lgs.wbGain.desc', 'This colour in the bright tones.') }),
  picture({ id: 'wbBlueOffset', group: 'whiteBalance', key: 'whiteBalanceBlueOffset', type: 'number', min: -50, max: 50, track: 'blue',
    title: msg('srv.lgs.wbBlueOffset', 'Blue offset'), desc: msg('srv.lgs.wbOffset.desc', 'This colour in the dark tones.') }),

  /*
   * Multipoint white balance, as LG's Settings app has it on a C2 (webOS
   * 9.2.2: 2, 10 or 22 points) and a B8 (4.4.3: 2 or 20 points), and in HDR
   * on a C1 (webOS 6: 10 or 22 points by code value, #1968). The method says
   * which lists LG's menu shows and changes; the methods a context hides are
   * left out, as the TV reports them not visible. wbPoints is every
   * point of the method, one row whatever the number of points (see
   * pointsRow); the lists it is made from are read as pointsData rows.
   */
  picture({ id: 'wbMethod', group: 'whiteBalance', key: 'whiteBalanceMethod', type: 'choice',
    choices: [
      { value: '2', label: msg('srv.lgs.wbMethod.2', '2 points') },
      { value: '10', label: msg('srv.lgs.wbMethod.10', '10 points') },
      { value: '20', label: msg('srv.lgs.wbMethod.20', '20 points') },
      { value: '22', label: msg('srv.lgs.wbMethod.22', '22 points') },
      { value: '10code', label: msg('srv.lgs.wbMethod.10code', '10 points, code value') },
      { value: '20code', label: msg('srv.lgs.wbMethod.20code', '20 points, code value') },
      { value: '22code', label: msg('srv.lgs.wbMethod.22code', '22 points, code value') }
    ],
    title: msg('srv.lgs.wbMethod', 'Method'),
    desc: msg('srv.lgs.wbMethod.desc', 'With 2 points, the gain and offset set the white balance. With more, each colour is set at each signal level.') }),
  picture({ id: 'wbPoints', group: 'whiteBalance', type: 'points',
    title: msg('srv.lgs.wbPoints', 'Points'),
    desc: msg('srv.lgs.wbPoints.desc', 'Red, green, blue and luminance at each signal level, for the method chosen above.') }),
  picture({ id: 'wbData.whiteBalanceIre', group: 'whiteBalance', key: 'whiteBalanceIre', type: 'pointsData', modified: false }),
  picture({ id: 'wbData.whiteBalanceIre10pt', group: 'whiteBalance', key: 'whiteBalanceIre10pt', type: 'pointsData', modified: false }),
  picture({ id: 'wbData.whiteBalanceRed', group: 'whiteBalance', key: 'whiteBalanceRed', type: 'pointsData' }),
  picture({ id: 'wbData.whiteBalanceGreen', group: 'whiteBalance', key: 'whiteBalanceGreen', type: 'pointsData' }),
  picture({ id: 'wbData.whiteBalanceBlue', group: 'whiteBalance', key: 'whiteBalanceBlue', type: 'pointsData' }),
  picture({ id: 'wbData.adjustingLuminance', group: 'whiteBalance', key: 'adjustingLuminance', type: 'pointsData' }),
  picture({ id: 'wbData.whiteBalanceRed10pt', group: 'whiteBalance', key: 'whiteBalanceRed10pt', type: 'pointsData' }),
  picture({ id: 'wbData.whiteBalanceGreen10pt', group: 'whiteBalance', key: 'whiteBalanceGreen10pt', type: 'pointsData' }),
  picture({ id: 'wbData.whiteBalanceBlue10pt', group: 'whiteBalance', key: 'whiteBalanceBlue10pt', type: 'pointsData' }),
  picture({ id: 'wbData.adjustingLuminance10pt', group: 'whiteBalance', key: 'adjustingLuminance10pt', type: 'pointsData' }),

  // Colour management: saturation, hue and luminance for each of six colours.
  // cms names the colour and part the property, for the dashboard's grid.
  cms('red', 'Saturation', msg('srv.lgs.cms.redSaturation', 'Red saturation')),
  cms('red', 'Hue', msg('srv.lgs.cms.redHue', 'Red hue')),
  cms('red', 'Luminance', msg('srv.lgs.cms.redLuminance', 'Red luminance')),
  cms('green', 'Saturation', msg('srv.lgs.cms.greenSaturation', 'Green saturation')),
  cms('green', 'Hue', msg('srv.lgs.cms.greenHue', 'Green hue')),
  cms('green', 'Luminance', msg('srv.lgs.cms.greenLuminance', 'Green luminance')),
  cms('blue', 'Saturation', msg('srv.lgs.cms.blueSaturation', 'Blue saturation')),
  cms('blue', 'Hue', msg('srv.lgs.cms.blueHue', 'Blue hue')),
  cms('blue', 'Luminance', msg('srv.lgs.cms.blueLuminance', 'Blue luminance')),
  cms('cyan', 'Saturation', msg('srv.lgs.cms.cyanSaturation', 'Cyan saturation')),
  cms('cyan', 'Hue', msg('srv.lgs.cms.cyanHue', 'Cyan hue')),
  cms('cyan', 'Luminance', msg('srv.lgs.cms.cyanLuminance', 'Cyan luminance')),
  cms('magenta', 'Saturation', msg('srv.lgs.cms.magentaSaturation', 'Magenta saturation')),
  cms('magenta', 'Hue', msg('srv.lgs.cms.magentaHue', 'Magenta hue')),
  cms('magenta', 'Luminance', msg('srv.lgs.cms.magentaLuminance', 'Magenta luminance')),
  cms('yellow', 'Saturation', msg('srv.lgs.cms.yellowSaturation', 'Yellow saturation')),
  cms('yellow', 'Hue', msg('srv.lgs.cms.yellowHue', 'Yellow hue')),
  cms('yellow', 'Luminance', msg('srv.lgs.cms.yellowLuminance', 'Yellow luminance')),

  picture({ id: 'sharpness', group: 'clarity', key: 'sharpness', type: 'number', min: 0, max: 50,
    title: msg('srv.lgs.sharpness', 'Sharpness'),
    desc: msg('srv.lgs.sharpness.desc', 'Sharpens edges. Above 0 it can add outlines that are not in the source.') }),
  picture({ id: 'superResolution', group: 'clarity', key: 'superResolution', type: 'choice',
    choices: [lmh('off'), lmh('low'), lmh('medium'), lmh('high')],
    title: msg('srv.lgs.superResolution', 'Super resolution'),
    desc: msg('srv.lgs.superResolution.desc', 'Sharpens blurred and low-resolution parts of the picture.') }),
  picture({ id: 'noiseReduction', group: 'clarity', key: 'noiseReduction', type: 'choice',
    choices: [lmh('off'), lmh('low'), lmh('medium'), lmh('high'), lmh('auto')],
    title: msg('srv.lgs.noiseReduction', 'Noise reduction'),
    desc: msg('srv.lgs.noiseReduction.desc', 'Smooths out grain and stray pixels. It can soften fine detail and film grain too.') }),
  picture({ id: 'mpegNoiseReduction', group: 'clarity', key: 'mpegNoiseReduction', type: 'choice',
    choices: [lmh('off'), lmh('low'), lmh('medium'), lmh('high'), lmh('auto')],
    title: msg('srv.lgs.mpegNoiseReduction', 'MPEG noise reduction'),
    desc: msg('srv.lgs.mpegNoiseReduction.desc', 'Smooths the blocks and halos that compression leaves in streamed and recorded video.') }),
  picture({ id: 'smoothGradation', group: 'clarity', key: 'smoothGradation', type: 'choice',
    choices: [lmh('off'), lmh('low'), lmh('medium'), lmh('high')],
    title: msg('srv.lgs.smoothGradation', 'Smooth gradation'),
    desc: msg('srv.lgs.smoothGradation.desc', 'Smooths visible bands in gradients, such as a sky.') }),
  picture({ id: 'edgeEnhancer', group: 'clarity', key: 'edgeEnhancer', on: 'on', off: 'off',
    title: msg('srv.lgs.edgeEnhancer', 'Edge enhancer'),
    desc: msg('srv.lgs.edgeEnhancer.desc', 'Makes edges thinner and clearer.') }),
  picture({ id: 'dolbyPrecisionDetail', group: 'clarity', key: 'dolbyPrecisionDetail', on: 'on', off: 'off',
    title: msg('srv.lgs.dolbyPrecisionDetail', 'Precision Detail'),
    desc: msg('srv.lgs.dolbyPrecisionDetail.desc', 'Dolby Vision\'s own sharpening of fine texture, for Dolby Vision video only.') }),

  picture({ id: 'truMotionMode', perApp: true, group: 'motion', key: 'truMotionMode', type: 'choice',
    choices: [
      { value: 'off', label: msg('srv.lgs.truMotion.off', 'Off') },
      { value: 'cinemaClear', label: msg('srv.lgs.truMotion.cinemaClear', 'Cinematic Movement') },
      { value: 'natural', label: msg('srv.lgs.truMotion.natural', 'Natural') },
      { value: 'smooth', label: msg('srv.lgs.truMotion.smooth', 'Smooth Movement') },
      { value: 'clear', label: msg('srv.lgs.truMotion.clear', 'Clear') },
      { value: 'user', label: msg('srv.lgs.truMotion.user', 'User Selection') }
    ],
    title: msg('srv.lgs.truMotionMode', 'TruMotion'),
    desc: msg('srv.lgs.truMotionMode.desc', 'Adds frames between the source\'s own to smooth motion. Off keeps films as they were shot.') }),
  picture({ id: 'truMotionJudder', group: 'motion', key: 'truMotionJudder', type: 'number', min: 0, max: 10,
    title: msg('srv.lgs.truMotionJudder', 'De-judder'),
    desc: msg('srv.lgs.truMotionJudder.desc', 'How much TruMotion smooths stutter in slow pans. Used when TruMotion is User Selection.') }),
  picture({ id: 'truMotionBlur', group: 'motion', key: 'truMotionBlur', type: 'number', min: 0, max: 10,
    title: msg('srv.lgs.truMotionBlur', 'De-blur'),
    desc: msg('srv.lgs.truMotionBlur.desc', 'How much TruMotion clears blur from fast motion. Used when TruMotion is User Selection.') }),
  picture({ id: 'realCinema', group: 'motion', key: 'realCinema', on: 'on', off: 'off',
    title: msg('srv.lgs.realCinema', 'Real Cinema'),
    desc: msg('srv.lgs.realCinema.desc', 'Shows 24 fps films at a multiple of their own frame rate, so pans move as in a cinema.') }),
  picture({ id: 'motionProOLED', group: 'motion', key: 'motionProOLED', type: 'choice',
    choices: [lmh('off'), lmh('low'), lmh('medium'), lmh('high'), lmh('auto')],
    title: msg('srv.lgs.motionProOLED', 'OLED Motion'),
    desc: msg('srv.lgs.motionProOLED.desc', 'Inserts black frames to make motion clearer. It dims the picture and can flicker.') }),
  picture({ id: 'motionPro', group: 'motion', key: 'motionPro', on: 'on', off: 'off',
    title: msg('srv.lgs.motionPro', 'Motion Pro'),
    desc: msg('srv.lgs.motionPro.desc', 'Shows black between frames to make motion clearer. It dims the picture and can flicker.') }),

  /*
   * Aspect ratio is kept in a category of its own, for each app (an HDMI
   * input is an app here too). perApp: LG's own Settings app reads these, and
   * TruMotion, with the app on screen as app_id and writes them with
   * current_app; asked without, a G3 on webOS 9.2 answered only
   * arcMenuBySystem.
   */
  picture({ id: 'arcPerApp', perApp: true, group: 'aspect', category: 'aspectRatio', key: 'arcPerApp', type: 'choice', modified: false,
    choices: [
      { value: '16x9', label: '16:9' },
      { value: 'original', label: msg('srv.lgs.aspectRatio.original', 'Original') },
      { value: 'full_wide', label: msg('srv.lgs.aspectRatio.fullWide', 'Full Wide') },
      { value: '4x3', label: '4:3' },
      { value: '14x9', label: '14:9' },
      { value: '21x9', label: '21:9' },
      { value: '32x9', label: msg('srv.lgs.aspectRatio.32x9', 'Wide View (32:9)') },
      { value: '32x12', label: msg('srv.lgs.aspectRatio.32x12', 'Cinema View (32:12)') },
      { value: 'vertZoom', label: msg('srv.lgs.aspectRatio.vertZoom', 'Vertical Zoom') },
      { value: 'allDirZoom', label: msg('srv.lgs.aspectRatio.allDirZoom', '4-Way Zoom') },
      { value: 'zoom', label: msg('srv.lgs.aspectRatio.zoom', 'Zoom') },
      { value: 'cinema_zoom', label: msg('srv.lgs.aspectRatio.cinemaZoom', 'Cinema Zoom') }
    ],
    title: msg('srv.lgs.aspectRatio', 'Aspect ratio'),
    desc: msg('srv.lgs.aspectRatio.desc', 'How the picture fills the screen. Original shows it as the source sends it.') }),
  picture({ id: 'justScan', perApp: true, group: 'aspect', category: 'aspectRatio', key: 'justScan', type: 'choice', modified: false,
    choices: [lmh('auto'), { value: 'on', label: msg('srv.lgs.justScan.on', 'On') }, lmh('off')],
    title: msg('srv.lgs.justScan', 'Just Scan'),
    desc: msg('srv.lgs.justScan.desc', 'Shows every pixel the source sends, without cropping the edges. Turn it off if a line shows at the edge of the screen.') }),

  band(0, 'eq100', '100 Hz', msg('srv.lgs.eq.100', 'Deep bass')),
  band(1, 'eq300', '300 Hz', msg('srv.lgs.eq.300', 'Bass')),
  band(2, 'eq1k', '1 kHz', msg('srv.lgs.eq.1k', 'Voices')),
  band(3, 'eq3k', '3 kHz', msg('srv.lgs.eq.3k', 'How clear speech sounds')),
  band(4, 'eq10k', '10 kHz', msg('srv.lgs.eq.10k', 'Treble')),

  // HDMI inputs. Deep Colour on a C2 is one setting, for the input on screen.
  { id: 'deepColor', section: 'hdmi', column: 'deepColor', greyable: true, category: 'other', key: 'uhdDeepColor', type: 'choice',
    choices: [
      { value: 'off', label: msg('srv.lgs.deepColor.off', 'Off') },
      { value: 'on', label: msg('srv.lgs.deepColor.on', 'On') },
      { value: '4k', label: '4K' },
      { value: '8k', label: '8K' },
      { value: 'auto', label: msg('srv.lgs.deepColor.auto', 'Auto') }
    ],
    title: msg('srv.lgs.deepColor', 'HDMI Deep Colour'),
    desc: msg('srv.lgs.deepColor.desc', 'For the input on screen. Lets it take 4K HDR and high frame rates. The picture can drop out for a moment while the TV and the device agree the change, and turning it off also turns off Game Optimizer for that input.') },
  { id: 'deepColorHDMI1', section: 'hdmi', port: 1, column: 'deepColor', greyable: true, category: 'other', key: 'uhdDeepColorHDMI1', on: 'on', off: 'off', unless: 'uhdDeepColor',
    title: msg('srv.lgs.deepColorHdmi1', 'HDMI 1 Deep Colour'),
    desc: msg('srv.lgs.deepColorHdmi.desc', 'Lets the input take 4K HDR and high frame rates. The picture can drop out for a moment while the TV and the device agree the change.') },
  { id: 'deepColorHDMI2', section: 'hdmi', port: 2, column: 'deepColor', greyable: true, category: 'other', key: 'uhdDeepColorHDMI2', on: 'on', off: 'off', unless: 'uhdDeepColor',
    title: msg('srv.lgs.deepColorHdmi2', 'HDMI 2 Deep Colour'),
    desc: msg('srv.lgs.deepColorHdmi.desc', 'Lets the input take 4K HDR and high frame rates. The picture can drop out for a moment while the TV and the device agree the change.') },
  { id: 'deepColorHDMI3', section: 'hdmi', port: 3, column: 'deepColor', greyable: true, category: 'other', key: 'uhdDeepColorHDMI3', on: 'on', off: 'off', unless: 'uhdDeepColor',
    title: msg('srv.lgs.deepColorHdmi3', 'HDMI 3 Deep Colour'),
    desc: msg('srv.lgs.deepColorHdmi.desc', 'Lets the input take 4K HDR and high frame rates. The picture can drop out for a moment while the TV and the device agree the change.') },
  { id: 'deepColorHDMI4', section: 'hdmi', port: 4, column: 'deepColor', greyable: true, category: 'other', key: 'uhdDeepColorHDMI4', on: 'on', off: 'off', unless: 'uhdDeepColor',
    title: msg('srv.lgs.deepColorHdmi4', 'HDMI 4 Deep Colour'),
    desc: msg('srv.lgs.deepColorHdmi.desc', 'Lets the input take 4K HDR and high frame rates. The picture can drop out for a moment while the TV and the device agree the change.') },
  // 4:4:4 pass through, on the TVs whose menu has it: a C2 (webOS 9.2.2) keeps the keys and describes them as not shown.
  { id: 'chroma444HDMI1', section: 'hdmi', port: 1, column: 'chroma444', hideable: true, greyable: true, category: 'other', key: '444BypassHDMI1', on: 'on', off: 'off',
    title: msg('srv.lgs.chroma444Hdmi1', 'HDMI 1 4:4:4 pass through'),
    desc: msg('srv.lgs.chroma444Hdmi.desc', 'Shows every pixel\'s own colour, for sharp text from a PC.') },
  { id: 'chroma444HDMI2', section: 'hdmi', port: 2, column: 'chroma444', hideable: true, greyable: true, category: 'other', key: '444BypassHDMI2', on: 'on', off: 'off',
    title: msg('srv.lgs.chroma444Hdmi2', 'HDMI 2 4:4:4 pass through'),
    desc: msg('srv.lgs.chroma444Hdmi.desc', 'Shows every pixel\'s own colour, for sharp text from a PC.') },
  { id: 'chroma444HDMI3', section: 'hdmi', port: 3, column: 'chroma444', hideable: true, greyable: true, category: 'other', key: '444BypassHDMI3', on: 'on', off: 'off',
    title: msg('srv.lgs.chroma444Hdmi3', 'HDMI 3 4:4:4 pass through'),
    desc: msg('srv.lgs.chroma444Hdmi.desc', 'Shows every pixel\'s own colour, for sharp text from a PC.') },
  { id: 'chroma444HDMI4', section: 'hdmi', port: 4, column: 'chroma444', hideable: true, greyable: true, category: 'other', key: '444BypassHDMI4', on: 'on', off: 'off',
    title: msg('srv.lgs.chroma444Hdmi4', 'HDMI 4 4:4:4 pass through'),
    desc: msg('srv.lgs.chroma444Hdmi.desc', 'Shows every pixel\'s own colour, for sharp text from a PC.') },
  { id: 'audioFormatHDMI1', section: 'hdmi', port: 1, column: 'audioFormat', greyable: true, category: 'sound', key: 'inputAudioFormatHDMI1', type: 'choice',
    choices: [
      { value: 'bitstream', label: msg('srv.lgs.audioFormat.bitstream', 'Bitstream') },
      { value: 'pcm', label: msg('srv.lgs.audioFormat.pcm', 'PCM') }
    ],
    title: msg('srv.lgs.audioFormatHdmi1', 'HDMI 1 audio format'),
    desc: msg('srv.lgs.audioFormatHdmi.desc', 'What the TV asks the device on this input to send. Bitstream allows encoded audio; PCM requests decoded audio.') },
  { id: 'audioFormatHDMI2', section: 'hdmi', port: 2, column: 'audioFormat', greyable: true, category: 'sound', key: 'inputAudioFormatHDMI2', type: 'choice',
    choices: [
      { value: 'bitstream', label: msg('srv.lgs.audioFormat.bitstream', 'Bitstream') },
      { value: 'pcm', label: msg('srv.lgs.audioFormat.pcm', 'PCM') }
    ],
    title: msg('srv.lgs.audioFormatHdmi2', 'HDMI 2 audio format'),
    desc: msg('srv.lgs.audioFormatHdmi.desc', 'What the TV asks the device on this input to send. Bitstream allows encoded audio; PCM requests decoded audio.') },
  { id: 'audioFormatHDMI3', section: 'hdmi', port: 3, column: 'audioFormat', greyable: true, category: 'sound', key: 'inputAudioFormatHDMI3', type: 'choice',
    choices: [
      { value: 'bitstream', label: msg('srv.lgs.audioFormat.bitstream', 'Bitstream') },
      { value: 'pcm', label: msg('srv.lgs.audioFormat.pcm', 'PCM') }
    ],
    title: msg('srv.lgs.audioFormatHdmi3', 'HDMI 3 audio format'),
    desc: msg('srv.lgs.audioFormatHdmi.desc', 'What the TV asks the device on this input to send. Bitstream allows encoded audio; PCM requests decoded audio.') },
  { id: 'audioFormatHDMI4', section: 'hdmi', port: 4, column: 'audioFormat', greyable: true, category: 'sound', key: 'inputAudioFormatHDMI4', type: 'choice',
    choices: [
      { value: 'bitstream', label: msg('srv.lgs.audioFormat.bitstream', 'Bitstream') },
      { value: 'pcm', label: msg('srv.lgs.audioFormat.pcm', 'PCM') }
    ],
    title: msg('srv.lgs.audioFormatHdmi4', 'HDMI 4 audio format'),
    desc: msg('srv.lgs.audioFormatHdmi.desc', 'What the TV asks the device on this input to send. Bitstream allows encoded audio; PCM requests decoded audio.') },

  // HDMI-CEC, which LG calls SIMPLINK.
  { id: 'simplinkEnable', section: 'devices', category: 'other', key: 'simplinkEnable', on: 'on', off: 'off',
    title: msg('srv.lgs.simplinkEnable', 'SIMPLINK (HDMI-CEC)'),
    desc: msg('srv.lgs.simplinkEnable.desc', 'Lets the TV remote control devices connected over HDMI, such as a soundbar or console.') },
  { id: 'simplinkAutoPowerOn', section: 'devices', category: 'other', key: 'simplinkAutoPowerOn', on: 'on', off: 'off',
    title: msg('srv.lgs.simplinkAutoPowerOn', 'Auto power sync'),
    desc: msg('srv.lgs.simplinkAutoPowerOn.desc', 'Switching the TV off switches connected devices off, and switching a device on switches the TV on.') },
  // The password LG keeps beside this, password_ipcontrol, is never read.
  { id: 'ipControl', section: 'devices', category: 'option', key: 'enableIpControl', on: 'on', off: 'off',
    title: msg('srv.lgs.ipControl', 'IP control'),
    desc: msg('srv.lgs.ipControl.desc', 'Lets home automation systems control the TV over the network with LG\'s own protocol. Off unless something needs it.') },

  // How long the TV stays on without its remote being used, in hours. LG's nopd
  // counts it and follows a change at once (a C2 on webOS 9.2.2 and a B8 on
  // 4.4.3). It counts 4 hours as 3 hours 45 minutes, and the others in full.
  { id: 'autoPowerOff', section: 'timers', category: 'time', key: 'automaticStandBy', type: 'choice', hideable: true,
    choices: [
      { value: '0', label: LEVELS.off },
      { value: '2', label: msg('srv.lgs.autoPowerOff.h2', '2 hours') },
      { value: '4', label: msg('srv.lgs.autoPowerOff.h4', '4 hours') },
      { value: '6', label: msg('srv.lgs.autoPowerOff.h6', '6 hours') },
      { value: '8', label: msg('srv.lgs.autoPowerOff.h8', '8 hours') }
    ],
    title: msg('srv.lgs.autoPowerOff', 'Auto power off'),
    desc: msg('srv.lgs.autoPowerOff.desc', 'LG\u2019s own setting: switches the TV off after this long without the remote being used, even while something is playing. The TV shows a message five minutes before.') },

  // LG keeps these two under names that say otherwise: the On Timer's is
  // called 2 hours on every TV, and is 2 on a B8 and 4 on a C2.
  { id: 'noSignalOff', section: 'timers', category: 'time', key: 'autoOff15Min', on: 'on', off: 'off', hideable: true,
    title: msg('srv.lgs.noSignalOff', 'Switch off with no signal'),
    desc: msg('srv.lgs.noSignalOff.desc', 'Switches the TV off after 15 minutes with no picture from the channel or input it is on.') },
  { id: 'onTimerOff', section: 'timers', category: 'time', key: 'autoOff2HourOnTimer', on: 'on', off: 'off', hideable: true,
    title: msg('srv.lgs.onTimerOff', 'Switch off again after the On Timer'),
    desc: msg('srv.lgs.onTimerOff.desc', 'Where the On Timer switched the TV on and nobody uses the remote, switches it off after 2 hours, or 4 on newer TVs.') },

  // LG's Accessibility menu. needs: a row that only matters while that one is
  // on, so a page leaves it out until then. Screen zoom is newer than webOS 4.
  { id: 'audioGuidance', section: 'accessibility', category: 'option', key: 'audioGuidance', on: 'on', off: 'off', hideable: true,
    title: msg('srv.lgs.audioGuidance', 'Audio guidance'),
    desc: msg('srv.lgs.audioGuidance.desc', 'The TV speaks the names of LG\u2019s menus and settings as you move through them.') },
  { id: 'audioGuidanceSpeed', section: 'accessibility', category: 'option', key: 'audioGuidanceSpeed', type: 'choice', hideable: true, needs: 'audioGuidance',
    choices: [
      { value: 'verySlow', label: msg('srv.lgs.audioGuidance.verySlow', 'Very slow') },
      { value: 'slow', label: msg('srv.lgs.pointerSpeed.slow', 'Slow') },
      { value: 'medium', label: LEVELS.medium },
      { value: 'fast', label: msg('srv.lgs.pointerSpeed.fast', 'Fast') },
      { value: 'veryFast', label: msg('srv.lgs.audioGuidance.veryFast', 'Very fast') }
    ],
    title: msg('srv.lgs.audioGuidanceSpeed', 'Audio guidance speed'),
    desc: msg('srv.lgs.audioGuidanceSpeed.desc', 'How fast the voice speaks.') },
  { id: 'audioGuidancePitch', section: 'accessibility', category: 'option', key: 'audioGuidancePitch', type: 'choice', hideable: true, needs: 'audioGuidance',
    choices: FIVE_LEVELS,
    title: msg('srv.lgs.audioGuidancePitch', 'Audio guidance pitch'),
    desc: msg('srv.lgs.audioGuidancePitch.desc', 'How high or deep the voice sounds.') },
  { id: 'audioGuidanceVolume', section: 'accessibility', category: 'option', key: 'audioGuidanceVolume', type: 'choice', hideable: true, needs: 'audioGuidance',
    choices: FIVE_LEVELS,
    title: msg('srv.lgs.audioGuidanceVolume', 'Audio guidance volume'),
    desc: msg('srv.lgs.audioGuidanceVolume.desc', 'How loud the voice is.') },
  { id: 'audioDescription', section: 'accessibility', category: 'sound', key: 'audioDescription', on: 'on', off: 'off', hideable: true,
    title: msg('srv.lgs.audioDescription', 'Audio description'),
    desc: msg('srv.lgs.audioDescription.desc', 'A voice describes what is happening on screen, on TV programmes that are broadcast with one.') },
  { id: 'audioDescriptionVolume', section: 'accessibility', category: 'sound', key: 'audioDescriptionVolume', type: 'number', min: -15, max: 15, store: 'string',
    hideable: true, needs: 'audioDescription',
    title: msg('srv.lgs.audioDescriptionVolume', 'Audio description volume'),
    desc: msg('srv.lgs.audioDescriptionVolume.desc', 'How loud the description is beside the programme\u2019s own sound.') },
  { id: 'highContrast', section: 'accessibility', category: 'option', key: 'highContrast', on: 'on', off: 'off', hideable: true,
    title: msg('srv.lgs.highContrast', 'High contrast'),
    desc: msg('srv.lgs.highContrast.desc', 'Makes the text in LG\u2019s own menus stand out more.') },
  { id: 'screenZoom', section: 'accessibility', category: 'option', key: 'screenMagnification', on: 'on', off: 'off', hideable: true,
    title: msg('srv.lgs.screenZoom', 'Screen zoom'),
    desc: msg('srv.lgs.screenZoom.desc', 'Enlarges everything on the TV\u2019s screen. Hold the Home button on the remote to move around, change the size or stop.') },

  // Subtitles on the TV's own channels. LG lists the languages by code, and
  // each country's TV has its own set, so a TV offers those it describes.
  { id: 'subtitles', section: 'subtitles', category: 'caption', key: 'captionEnable', on: 'on', off: 'off', hideable: true,
    title: msg('srv.lgs.subtitles', 'Subtitles'),
    desc: msg('srv.lgs.subtitles.desc', 'Shows subtitles, or closed captions, on TV channels that have them.') },
  { id: 'hardOfHearing', section: 'subtitles', category: 'caption', key: 'hardOfHearing', on: 'on', off: 'off', hideable: true,
    title: msg('srv.lgs.hardOfHearing', 'Hard of hearing'),
    desc: msg('srv.lgs.hardOfHearing.desc', 'Uses the subtitles that also describe sounds, where a channel has them.') },
  { id: 'subtitleLanguageFirst', section: 'subtitles', category: 'option', key: 'subtitleLanguageFirst', type: 'choice', hideable: true,
    choices: [], ownList: true, labelOf: languageName,
    title: msg('srv.lgs.subtitleLanguageFirst', 'Subtitle language'),
    desc: msg('srv.lgs.subtitleLanguageFirst.desc', 'The language to show where a channel has more than one.') },
  { id: 'subtitleLanguageSecond', section: 'subtitles', category: 'option', key: 'subtitleLanguageSecond', type: 'choice', hideable: true,
    choices: [], ownList: true, labelOf: languageName,
    title: msg('srv.lgs.subtitleLanguageSecond', 'Second subtitle language'),
    desc: msg('srv.lgs.subtitleLanguageSecond.desc', 'Used where a channel does not have the first.') },

  // HbbTV, the services a broadcaster runs over its channels. LG's menu writes
  // onByUser and offByUser where the TV offers them (a C2) and on and off
  // where it does not (a B8). LG describes neither of the other two.
  { id: 'hbbTv', section: 'hbbtv', category: 'option', key: 'hbbTV', on: 'on', off: 'off', byUser: true, hideable: true,
    title: msg('srv.lgs.hbbTv', 'Broadcasters\u2019 online services'),
    desc: msg('srv.lgs.hbbTv.desc', 'Lets a TV channel load its own pages from the internet, such as its catch-up service or red button. LG calls this HbbTV.') },
  { id: 'hbbTvDnt', section: 'hbbtv', category: 'option', key: 'hbbTvDnt', on: 'on', off: 'off',
    title: msg('srv.lgs.hbbTvDnt', 'Ask broadcasters not to track'),
    desc: msg('srv.lgs.hbbTvDnt.desc', 'Tells those pages not to follow what you watch. It is up to each broadcaster to respect it.') },
  { id: 'hbbTvDeviceId', section: 'hbbtv', category: 'option', key: 'hbbTvDeviceId', on: 'on', off: 'off', byUser: true,
    title: msg('srv.lgs.hbbTvDeviceId', 'Give broadcasters an ID for this TV'),
    desc: msg('srv.lgs.hbbTvDeviceId.desc', 'Lets those pages recognise this TV when it comes back to them.') },

  // Newer TVs' own adjustments, kept apart from the picture modes.
  { id: 'aiPicture', section: 'aiPicture', category: 'aiPicture', key: 'ai_Picture', on: 'on', off: 'off', hideable: true, greyable: true,
    title: msg('srv.lgs.aiPicture', 'AI Picture'),
    desc: msg('srv.lgs.aiPicture.desc', 'Sharpens the picture and adds depth to suit what is playing. It has no effect on copy-protected video.') },
  { id: 'aiBrightness', section: 'aiPicture', category: 'aiPicture', key: 'ai_Brightness', on: 'on', off: 'off', hideable: true, greyable: true,
    title: msg('srv.lgs.aiBrightness', 'AI Brightness'),
    desc: msg('srv.lgs.aiBrightness.desc', 'Lifts dark areas to suit the light in the room and what is playing.') },
  { id: 'aiGenre', section: 'aiPicture', category: 'aiPicture', key: 'ai_Genre', on: 'on', off: 'off', hideable: true, greyable: true,
    title: msg('srv.lgs.aiGenre', 'AI Genre Selection'),
    desc: msg('srv.lgs.aiGenre.desc', 'Changes the picture to suit films, sport and other kinds of programme. It has no effect on copy-protected video.') },

  // The Magic Remote's pointer, as LG's Pointer options menu sets it. LG also
  // keeps pointerShape and pointerAlignment here, which its menus leave out.
  // hideable: a TV that keeps the keys but describes them as not shown, as one
  // sold without a Magic Remote might, does not offer them.
  { id: 'pointerSpeed', section: 'pointer', category: 'option', key: 'pointerSpeed', type: 'choice', hideable: true,
    choices: [
      { value: 'slow', label: msg('srv.lgs.pointerSpeed.slow', 'Slow') },
      { value: 'normal', label: msg('srv.lgs.pointerSpeed.normal', 'Normal') },
      { value: 'fast', label: msg('srv.lgs.pointerSpeed.fast', 'Fast') }
    ],
    title: msg('srv.lgs.pointerSpeed', 'Pointer speed'),
    desc: msg('srv.lgs.pointerSpeed.desc', 'How far the pointer moves for a turn of the Magic Remote.') },
  { id: 'pointerSize', section: 'pointer', category: 'option', key: 'pointerSize', type: 'choice', hideable: true,
    choices: [
      { value: 'small', label: msg('srv.lgs.pointerSize.small', 'Small') },
      { value: 'medium', label: msg('srv.lgs.pointerSize.medium', 'Medium') },
      { value: 'large', label: msg('srv.lgs.pointerSize.large', 'Large') }
    ],
    title: msg('srv.lgs.pointerSize', 'Pointer size'),
    desc: msg('srv.lgs.pointerSize.desc', 'The size of the Magic Remote\'s pointer on the screen.') }
];

var path = require('path');
var util = require('./util');

var luna = null;
var lunaCached = null;
var clearLunaCache = null;
/** @type {typeof import('./telemetry').masterVolume | null} */
var masterVolume = null;
var webosMajor = 0;
var expectEnergySavingFn = function () {};
var heldFile = null;

function init(opts) {
  luna = opts.luna;
  lunaCached = opts.lunaCached;
  clearLunaCache = opts.clearLunaCache;
  masterVolume = opts.masterVolume || null;
  webosMajor = parseInt(opts.webosVersion, 10) || 0;
  expectEnergySavingFn = typeof opts.expectEnergySaving === 'function' ? opts.expectEnergySaving : function () {};
  heldFile = path.join(opts.stateDir || '/var/lib/tvweb', 'lgsettings-held.json');
}

function readHeld() {
  var h = util.readJson(heldFile, null);
  return h && typeof h === 'object' && !Array.isArray(h) ? h : {};
}

function remember(r, value) {
  if (r.hold !== 'off') return;
  var held = readHeld();
  if (value === false) held[r.id] = false;
  else delete held[r.id];
  try { util.writeJsonAtomic(heldFile, held); } catch (e) {
    console.log('lgsettings: could not record ' + r.id + ': ' + e.message);
  }
}

function rowById(id) {
  for (var i = 0; i < ROWS.length; i++) if (ROWS[i].id === id) return ROWS[i];
  return null;
}

// The current picture as LG reports it, without the dashboard's defaults or
// conversions: each Picture key the TV returned, and the per-app ones
// (aspect ratio, Just Scan, TruMotion) for the app or input on screen.
function exportPicture(cb) {
  luna('com.webos.service.settings/getSystemSettings', { category: 'picture' }, function (r) {
    if (!r || r.returnValue !== true || !r.settings || typeof r.settings !== 'object' || Array.isArray(r.settings)) {
      return cb({ ok: false, error: msg('srv.lgs.pictureExportFailed', 'The current picture settings could not be exported.') });
    }
    var settings = {};
    function keep(key, value) { if (value !== null && value !== undefined) settings[key] = value; }
    var perApp = [];
    ROWS.forEach(function (row) {
      if (row.section !== 'picture') return;
      if (row.perApp) perApp.push(row);
      else if (row.category === 'picture') keep(row.key, r.settings[row.key]);
    });
    var dimension = {};
    ['input', 'pictureMode', 'dynamicRange'].forEach(function (key) {
      var value = r.dimension && r.dimension[key];
      dimension[key] = typeof value === 'string' ? value : null;
    });
    function done(appId) {
      dimension.app = appId || null;
      cb({ format: 'glasshouse-picture-settings', version: 1, created: new Date().toISOString(),
        dimension: dimension, settings: settings });
    }
    luna('com.webos.applicationManager/getForegroundAppInfo', {}, function (f) {
      var appId = f && typeof f.appId === 'string' && f.appId ? f.appId : null;
      if (!appId) return done(null);
      // One read per category, naming the keys, as LG's Settings app asks; a
      // key the TV lacks is left out rather than failing the export.
      var categories = [];
      perApp.forEach(function (row) { if (categories.indexOf(row.category) === -1) categories.push(row.category); });
      (function next(i) {
        if (i >= categories.length) return done(appId);
        var own = perApp.filter(function (row) { return row.category === categories[i]; });
        luna('com.webos.service.settings/getSystemSettings',
          { category: categories[i], app_id: appId, keys: own.map(function (row) { return row.key; }) }, function (res) {
            var got = (res && res.settings) || {};
            own.forEach(function (row) { keep(row.key, got[row.key]); });
            next(i + 1);
          });
      })(0);
    });
  });
}

// desc: what the TV's settings service describes for the key, if it was asked.
// factory: LG's default for it in the picture mode on screen, where known.
function rowValue(r, v, desc, factory) {
  var out = { id: r.id, section: r.section, type: r.type || 'switch', title: r.title, desc: r.desc };
  if (r.port) out.port = r.port;
  if (r.needs) out.needs = r.needs;
  if (r.column) out.column = r.column;
  if (r.group) out.group = r.group;
  if (r.cms) { out.cms = r.cms; out.part = r.part; }
  if (r.track) out.track = r.track;
  if (r.greyable && desc && desc.active === false) out.active = false;
  if (out.type === 'switch') out.on = v === r.on || (!!r.byUser && v === r.on + 'ByUser');
  // A number can come back as text even where LG's menu writes numbers:
  // backlight read "80" on a G3 after a write of "80" (the Control tab's).
  else out.value = out.type === 'number' ? Number(v) : v;
  if (r.choices) {
    out.choices = choicesFor(r, desc);
    // A value set outside this list, such as another output from LG's menu,
    // is shown by its own name rather than as the first choice.
    var known = false;
    for (var k = 0; k < out.choices.length; k++) if (out.choices[k].value === v) known = true;
    if (!known) {
      var current = { value: v, label: labelFor(r, v) };
      if (r.choices.some(function (choice) { return choice.value === v && choice.describedOnly; })) current.active = false;
      out.choices = out.choices.concat([current]);
    }
  }
  if (out.type === 'number') {
    out.min = desc && typeof desc.min === 'number' ? desc.min : r.min;
    out.max = desc && typeof desc.max === 'number' ? desc.max : r.max;
  }
  // def: LG's default, in the same form as on or value, for the settings a
  // picture mode's Reset puts back (those that mark the mode as adjusted).
  if (r.modified && factory !== undefined && factory !== null && typeof factory !== 'object') {
    if (out.type === 'switch') out.def = factory === r.on;
    else if (out.type === 'number') { if (!isNaN(Number(factory))) out.def = Number(factory); }
    else out.def = factory;
  }
  return out;
}

/*
 * The values a choice takes on this TV. A picture row takes them all from the
 * TV, in its order, since models and webOS versions differ in what they offer
 * (a C2 has eight sound modes where a B8 has six); its own list only names
 * them, and is the fallback where the TV describes nothing. Other rows offer
 * those of their own list the TV shows. exclude: values never offered here.
 */
function choicesFor(r, desc) {
  var shown = desc && desc.arrayExt;
  if (!shown) return r.choices.filter(function (choice) { return !choice.describedOnly; });
  var visible = shown.filter(function (c) {
    return c.visible !== false && c.active !== false && !(r.exclude && r.exclude.indexOf(c.value) !== -1);
  });
  if (r.section === 'picture' || r.ownList) {
    return visible.map(function (c) { return { value: c.value, label: labelFor(r, c.value) }; });
  }
  return r.choices.filter(function (c) {
    for (var i = 0; i < visible.length; i++) if (visible[i].value === c.value) return true;
    return false;
  });
}

// A value's name: the row's, or the picture mode's. A picture value the row
// does not name takes LG's level names, or is spelled out (cinemaClear reads
// "Cinema clear"); any other is shown as the TV gives it.
function labelFor(r, v) {
  if (r.labelOf) return r.labelOf(v);
  for (var i = 0; i < r.choices.length; i++) if (r.choices[i].value === v) return r.choices[i].label;
  if (r.id === 'soundOutput' && names.wowcastOutput(v)) return names.soundOutput(v).display;
  if (r.section !== 'picture') return String(v);
  if (LEVELS.hasOwnProperty(v)) return LEVELS[v];
  var text = String(v).replace(/_/g, ' ').replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// What getSystemSettingDesc says of one key. webOS 9.2 gives a number's range
// as values.range and a choice's values as values.arrayExt; the plain min, max
// and array are read too, for firmware that gives those.
function describe(x) {
  var vs = x.values || {};
  var range = vs.range || vs;
  var list = vs.arrayExt || (Array.isArray(vs.array) ? vs.array.map(function (v) { return { value: v }; }) : null);
  var d = list ? { arrayExt: list } : { min: range.min, max: range.max, step: range.interval };
  // LG greys out a setting it cannot change now, such as Deep Colour
  // while the TV is not on an HDMI input.
  d.active = !(x.ui && x.ui.active === false);
  d.visible = !(x.ui && x.ui.visible === false);
  return d;
}

// Where a row's value is kept: its category, or for a perApp row the
// category as LG keeps it for the app on screen.
function storeOf(r) { return r.perApp ? r.category + '@app' : r.category; }

// The app on screen, which perApp rows are read for. An HDMI input is an app
// too (com.webos.app.hdmi4).
function foregroundApp(ttl, cb) {
  lunaCached('com.webos.applicationManager/getForegroundAppInfo', {}, ttl, function (r) {
    cb(r && r.appId || null);
  });
}

/*
 * The lists each multipoint method keeps, as LG's Settings app picks them: on
 * a C2 (webOS 9.2.2) 22 points in whiteBalanceRed and the rest, 10 in
 * whiteBalanceRed10pt and the rest; on a B8 (4.4.3) 20 points in
 * whiteBalanceRed. ire is the key whose description lists the points' signal
 * levels, in the order of the lists' entries.
 *
 * The code value methods (HDR) keep the same lists. Their points are 10-bit
 * code values instead: code is the key whose getSystemSettingValues answers
 * a list of them for each mastering level ("540nit", "1000nit", "4000nit",
 * read from /mnt/lg/cmn_data/hdrCodeValue.json and hdrCodeValue10pt.json),
 * and LG's menu labels the points with the one for masterLuminanceLevel, in
 * the order of the lists' entries (com.palm.app.settings on a C2).
 */
var WB_POINTS = {
  '22': { ire: 'whiteBalanceIre', red: 'whiteBalanceRed', green: 'whiteBalanceGreen', blue: 'whiteBalanceBlue', luminance: 'adjustingLuminance' },
  '20': { ire: 'whiteBalanceIre', red: 'whiteBalanceRed', green: 'whiteBalanceGreen', blue: 'whiteBalanceBlue', luminance: 'adjustingLuminance' },
  '10': { ire: 'whiteBalanceIre10pt', red: 'whiteBalanceRed10pt', green: 'whiteBalanceGreen10pt', blue: 'whiteBalanceBlue10pt', luminance: 'adjustingLuminance10pt' },
  '22code': { code: 'whiteBalanceCodeValue', red: 'whiteBalanceRed', green: 'whiteBalanceGreen', blue: 'whiteBalanceBlue', luminance: 'adjustingLuminance' },
  '10code': { code: 'whiteBalanceCodeValue10pt', red: 'whiteBalanceRed10pt', green: 'whiteBalanceGreen10pt', blue: 'whiteBalanceBlue10pt', luminance: 'adjustingLuminance10pt' }
};

/*
 * A code value method's points, as text, for the mastering level on screen:
 * cb(list) or cb(null) where the TV answers none for it. ttl as lunaCached.
 */
function codeLevels(keys, ttl, cb) {
  if (!keys || !keys.code) return cb(null);
  lunaCached('com.webos.service.settings/getSystemSettings', { category: 'other', keys: ['masterLuminanceLevel'] }, ttl, function (o) {
    var level = o && o.settings && o.settings.masterLuminanceLevel;
    if (typeof level !== 'string' || !level) return cb(null);
    lunaCached('com.webos.service.settings/getSystemSettingValues', { category: 'picture', key: keys.code }, ttl, function (v) {
      var list = v && v.returnValue !== false && v[level];
      cb(Array.isArray(list) && list.length ? list.map(String) : null);
    });
  });
}
var WB_CHANNELS = ['red', 'green', 'blue', 'luminance'];

/*
 * The signal levels of the points, as text, from the description of the ire
 * key: a list of them on a C2 (2.5, 5, 7.5, 10 to 100), a range on a B8 (5 to
 * 100 in steps of 5, which LG's menu turns into entry level / 5 - 1).
 */
function pointLevels(d) {
  if (!d) return null;
  if (d.arrayExt) return d.arrayExt.map(function (c) { return String(c.value); });
  if (typeof d.min !== 'number' || typeof d.max !== 'number' || !(d.step > 0)) return null;
  var out = [];
  for (var v = d.min; v <= d.max + 1e-9 && out.length < 100; v += d.step) out.push(String(Math.round(v * 10) / 10));
  return out;
}

/*
 * Every point of the white balance method on screen, as one row: its signal
 * levels and, for each colour and the brightness the TV keeps a list for, the
 * value at each, the range, and LG's default. Left out for two points, for a
 * code value method whose points the TV does not list, and where a list's
 * length does not match the levels.
 */
function pointsRow(store, descs, factory, codes) {
  var row = rowById('wbPoints');
  var method = store.whiteBalanceMethod;
  var keys = WB_POINTS[method];
  var levels = keys && (keys.code ? codes : pointLevels(descs[keys.ire]));
  if (!levels || !levels.length) return null;
  var channels = [];
  WB_CHANNELS.forEach(function (c) {
    var list = store[keys[c]], d = descs[keys[c]];
    if (!Array.isArray(list) || list.length !== levels.length || !d || !d.visible) return;
    var def = factory[keys[c]];
    var ch = { channel: c, values: list.map(Number),
      min: typeof d.min === 'number' ? d.min : -50, max: typeof d.max === 'number' ? d.max : 50 };
    if (d.active === false) ch.active = false;
    if (Array.isArray(def) && def.length === levels.length) ch.def = def.map(Number);
    channels.push(ch);
  });
  if (!channels.length) return null;
  var out = { id: row.id, section: 'picture', type: 'points', group: row.group, title: row.title, desc: row.desc,
    method: method, levels: levels, channels: channels };
  // Code values rather than percentages of the signal.
  if (keys.code) out.unit = 'code';
  var md = descs.whiteBalanceMethod;
  if (md && md.active === false) out.active = false;
  return out;
}

// The colour system on screen, as LG's Settings app reads it for Video Range:
// a string, or null where the TV does not say.
function colourSystemNow(ttl, cb) {
  lunaCached('com.webos.service.settings/getSystemSettings', { category: 'dimensionInfo', keys: ['colorSystem'] }, ttl, function (r) {
    var cs = r && r.settings && r.settings.colorSystem;
    cb(typeof cs === 'string' && cs ? cs : null);
  });
}

// A perColourSystem row's value for the colour system on screen, where LG
// keeps one for each; any other value as it is.
function ofColourSystem(r, v, cs) {
  if (!r.perColourSystem || !v || typeof v !== 'object' || Array.isArray(v)) return v;
  return cs && typeof v[cs] === 'string' ? v[cs] : v;
}

/*
 * webOS 4 and 5 keep two colour temperatures, the slider and the list under
 * White balance, and report both as visible in every picture mode. LG's menu
 * has the list in these modes and the slider in the others. The modes are the
 * ones LG's Settings app names on a B8 (webOS 4.4.3); a CX (webOS 5) has the
 * list in Game and Filmmaker as well (#3133). A C2 (webOS 9.2.2) still reports the list, but
 * its menu has only the slider.
 */
var LIST_MODES = ['expert1', 'expert2', 'cinema', 'photo', 'hdrExternal', 'hdrCinema', 'dolbyHdrCinema', 'dolbyHdrDarkAmazon',
  'dolbyHdrCinemaBright', 'technicolorHdrCinema', 'technicolor', 'hdrTechnicolor', 'technicolorHdrTechnicolor'];
var LIST_MODES_BY_WEBOS = { 4: LIST_MODES, 5: LIST_MODES.concat(['game', 'hdrGame', 'filmMaker', 'hdrFilmMaker']) };

// Whether the list takes the slider's place for the picture on screen.
function temperatureList(store, descs) {
  var list = descs && descs.whiteBalanceColorTemperature;
  return !!(list && list.visible) && (LIST_MODES_BY_WEBOS[webosMajor] || []).indexOf(store.pictureMode) !== -1;
}

// Every row in a section the TV has, with its value now, and the dimension LG
// reports for each category: the game input and genre the game rows belong to,
// and the input, picture mode and dynamic range the picture rows belong to.
// ttl: how long a reading may be reused, 30 seconds unless given. descTtl:
// how long the descriptions may be, ttl unless given. They change with the
// input, the picture mode or the sound output, whose live events clear them
// (LIVE_STALE in tvweb.js), and a perApp one is asked for by app. only: the
// ids of the rows wanted, for a caller that draws a few of them: the others are
// not described, and LG's defaults and the white balance points are not read.
function collect(section, cb, ttl, descTtl, only) {
  if (!ttl) ttl = 30000;
  if (!descTtl || descTtl < ttl) descTtl = ttl;
  var sections = [].concat(section);
  var rows = ROWS.filter(function (r) { return sections.indexOf(r.section) !== -1 && (!only || only.indexOf(r.id) !== -1); });
  var stores = [];
  rows.forEach(function (r) { if (stores.indexOf(storeOf(r)) === -1) stores.push(storeOf(r)); });
  var values = {};
  var dims = {};
  var descs = {};
  var factory = {};
  var colourSystem = null;
  var codes = null;
  var appId = null;
  if (rows.some(function (r) { return r.perApp; })) foregroundApp(ttl, function (id) { appId = id; startStores(); });
  else startStores();

  function startStores() {
    if (!stores.length) return afterStores();
    var remaining = stores.length;
    stores.forEach(function (store) {
      readStore(store, function () {
        if (--remaining === 0) afterStores();
      });
    });
  }

  function afterStores() {
    if (!only && sections.indexOf('picture') !== -1 && codes === null) {
      // A code value method's points are listed for the mastering level.
      var method = values.picture && values.picture.whiteBalanceMethod;
      if (WB_POINTS[method] && WB_POINTS[method].code) {
        return codeLevels(WB_POINTS[method], ttl, function (list) { codes = list || false; afterStores(); });
      }
    }
    // Video Range kept for each colour system needs the one on screen.
    var split = rows.some(function (r) {
      var v = (values[storeOf(r)] || {})[r.key];
      return r.perColourSystem && v && typeof v === 'object';
    });
    if (!split) return finish();
    return colourSystemNow(ttl, function (cs) { colourSystem = cs; finish(); });
  }

  function finish() {
    var out = [];
    var listed = temperatureList(values.picture || {}, descs.picture);
    rows.forEach(function (r) {
      if (listed && r.id === 'colorTemperature') return;
      if (r.type === 'points' || r.type === 'pointsData') return;
      var store = values[storeOf(r)] || {};
      var v = r.at === undefined ? ofColourSystem(r, store[r.key], colourSystem) : bandsOf(store)[r.at];
      // An object is a setting kept some other way than the row's, such as
      // an app's Video Range, which LG keeps for each colour system, where
      // the colour system on screen is not known.
      if (v === undefined || v === null || typeof v === 'object') return;
      if (r.unless && store[r.unless] !== undefined && !(listed && r.id === 'whiteBalanceColorTemperature')) return;
      var desc = descs[storeOf(r)] && descs[storeOf(r)][r.key];
      if (r.hideable && desc && !desc.visible) return;
      // A key the TV keeps but does not describe, where it describes the
      // others, is not one its menu offers: a G3 (webOS 9.2) refused a write
      // to edgeEnhancer with "ERROR!! sending a request to DB".
      if (r.hideable && !desc && descs[storeOf(r)] && Object.keys(descs[storeOf(r)]).length) return;
      out.push(rowValue(r, v, desc, storeOf(r) === 'picture' ? ofColourSystem(r, factory[r.key], colourSystem) : undefined));
    });
    if (!only && sections.indexOf('picture') !== -1) {
      var points = pointsRow(values.picture || {}, descs.picture || {}, factory, codes || null);
      if (points) out.push(points);
      colourManagementState(out, dims.picture);
    }
    // A TV that describes none of its picture settings (an older webOS, or a
    // description that failed) gets no Picture rows: without LG's own
    // choices and ranges, the tab could offer what its menu does not.
    if (sections.indexOf('picture') !== -1 && !(descs.picture && Object.keys(descs.picture).length)) {
      out = out.filter(function (x) { return x.section !== 'picture'; });
    }
    equaliserState(out, values.sound || {});
    enrichSoundOutput(out, function () { cb({ ok: true, rows: out, dimensions: dims }); });
  }

  function readStore(store, done) {
    var own = rows.filter(function (r) { return storeOf(r) === store; });
    var cat = own[0].category;
    var perApp = own[0].perApp;
    if (perApp && !appId) return done();
    // LG's own Settings app asks for a perApp key by name, with the app; a
    // key the TV lacks fails the call but leaves the others in its answer.
    var ask = perApp ? { category: cat, app_id: appId, keys: own.map(function (r) { return r.key; }) } : { category: cat };
    lunaCached('com.webos.service.settings/getSystemSettings', ask, ttl, function (res) {
      values[store] = (res && (perApp || res.returnValue !== false) && res.settings) || {};
      if (res && res.dimension && !perApp) dims[cat] = res.dimension;
      var keys = own.map(function (r) { return r.key; })
                    .filter(function (k) { return values[store][k] !== undefined; });
      if (!keys.length) return done();
      if (cat !== 'sound' || perApp) return maybeDescribe(store, cat, perApp, own, keys, done);
      // The sound category read whole can lag a change: a G5 on webOS 10.3
      // reported Digital Sound Output as auto there and passThrough when the
      // key was named. On a C2 (webOS 10.3.1, #1118), naming soundOutputDigital
      // alongside other sound keys disagreed with LG's menu (passThrough vs
      // pcm), while naming it alone matched the menu. Only keys the whole read
      // returned are named, so no TV is asked for one it lacks.
      var batches = [];
      var sharedKeys = keys.filter(function (k) { return k !== 'soundOutputDigital'; });
      if (sharedKeys.length) batches.push(sharedKeys);
      if (keys.indexOf('soundOutputDigital') !== -1) batches.push(['soundOutputDigital']);
      var left = batches.length;
      batches.forEach(function (batch) {
        lunaCached('com.webos.service.settings/getSystemSettings', { category: cat, keys: batch }, ttl, function (now) {
          var current = (now && now.returnValue !== false && now.settings) || {};
          batch.forEach(function (k) { if (current[k] !== undefined) values[store][k] = current[k]; });
          if (--left === 0) maybeDescribe(store, cat, perApp, own, keys, done);
        });
      });
    });
  }

  function maybeDescribe(store, cat, perApp, own, keys, done) {
    var present = own.filter(function (r) { return values[store][r.key] !== undefined; });
    var needsDesc = (store === 'picture' && sections.indexOf('picture') !== -1) ||
      present.some(function (r) { return r.hideable || r.greyable || r.choices || r.type === 'number'; });
    if (!needsDesc) return done();
    describeStore(store, cat, perApp, keys, done);
  }

  // The values a choice or number may take on this TV, and whether it can
  // be changed now, which follows the input on screen.
  function describeStore(store, cat, perApp, keys, done) {
    var describeAsk = { category: cat, keys: keys };
    if (perApp) describeAsk.app_id = appId;
    lunaCached('com.webos.service.settings/getSystemSettingDesc', describeAsk, descTtl, function (d) {
      descs[store] = {};
      ((d && d.results) || []).forEach(function (x) { descs[store][x.key] = describe(x); });
      if (store !== 'picture' || only) return done();
      readFactory(keys, done);
    });
  }

  /*
   * LG's defaults for the picture mode on screen, which its Reset puts back:
   * getSystemSettingFactoryValue answers them for the same dimension as a read
   * without one (a C2 on webOS 9.2.2 and a B8 on 4.4.3). Keys it has no
   * default for come back in errorKey, with returnValue false and the others
   * still in settings, so the answer is used whatever returnValue says.
   */
  function readFactory(keys, done) {
    var own = keys.filter(function (k) {
      return ROWS.some(function (r) { return r.key === k && r.section === 'picture' && r.modified && !r.perApp; });
    });
    if (!own.length) return done();
    lunaCached('com.webos.service.settings/getSystemSettingFactoryValue', { category: 'picture', keys: own }, descTtl, function (f) {
      var got = f && f.settings && typeof f.settings === 'object' ? f.settings : {};
      own.forEach(function (k) { if (got[k] !== undefined) factory[k] = got[k]; });
      done();
    });
  }
}

// LG's volume display uses these live routes for WOW Orchestra. Match the
// configured transport too, so a change of output can drop the old label.
var WOW_ORCHESTRA_ROUTES = {
  tv_speaker_external_arc: 'tv_speaker_external_arc_harmony',
  wow_cast: 'tv_speaker_wow_cast',
  tv_speaker_wow_cast: 'tv_speaker_wow_cast'
};

// LG's Settings app labels the mode for the soundbar on these live routes.
var SOUNDBAR_MODE_ROUTES = {
  external_arc: 'external_arc_sound_mode_sync',
  wow_cast: 'wow_cast'
};

var WOWCAST_SUPPORT = 'com.webos.service.wowplay.supportWowCast';
var WOWCAST_INFO = 'com.webos.service.wowplay/getLatestConnectionInfo';

function readWowcast(ttl, cb) {
  lunaCached('com.webos.service.config/getConfigs', { configNames: [WOWCAST_SUPPORT] }, 300000, function (r) {
    if (!r || !r.configs || r.configs[WOWCAST_SUPPORT] !== true) return cb(null);
    lunaCached(WOWCAST_INFO, { subscribe: false }, ttl, function (status) { cb(status || {}); });
  });
}

function pairedWowcastDevice(status) {
  var device = status && status.device;
  return device && (device.p2pAddress || device.state === 'connected') ? device : null;
}

function wowcastProgress(status) {
  var device = status && status.returnValue === true && status.device;
  if (!device) return '';
  // While a request starts, LG can report only the address it is trying.
  if (device.state === 'connecting' || device.state === 'registering' ||
      (device.p2pRequesting && Object.keys(device).length === 1)) {
    return msg('audio.bt.connectWait', 'Connecting to {name}\u2026', { name: 'LG WOWCAST' });
  }
  return '';
}

function wowcastReason(status, device, value) {
  if (status && status.returnValue === true) {
    if (!device) return msg('srv.lgs.soundOutput.wowCastPair', 'Pair a soundbar in LG\u2019s Sound Out settings.');
    if (status.connectable === false && typeof status.reason === 'string' && status.reason.trim()) {
      return status.reason.trim();
    }
    if (value !== 'tv_speaker_wow_cast' || device.orchestraDevice === true) {
      if (status.connectable !== false && device.state === 'connected') return '';
      if (status.connectable === true && device.state === 'disconnected') return '';
    }
  }
  return msg('srv.lgs.soundOutput.wowCastUnavailable', 'The TV reports that WOWCAST is unavailable.');
}

function checkWowcastOutput(value, cb) {
  readWowcast(0, function (status) {
    var device = pairedWowcastDevice(status);
    cb(wowcastProgress(status) || wowcastReason(status, device, value), device);
  });
}

function addWowcastChoice(output, value, status, device) {
  var choice = { value: value, label: labelFor(rowById('soundOutput'), value) };
  var reason = output.wowcastConnection ? '' : wowcastReason(status, device, value);
  if (output.wowcastConnection || reason) choice.active = false;
  if (reason) choice.reason = reason;
  output.choices = output.choices.filter(function (c) { return c.value !== value; }).concat([choice]);
}

function enrichSoundOutput(rows, done) {
  var output = rows.filter(function (row) { return row.id === 'soundOutput'; })[0];
  if (!output) return done();
  readWowcast(5000, function (status) {
    var device = pairedWowcastDevice(status);
    var progress = wowcastProgress(status);
    if (progress) output.wowcastConnection = { detail: progress };
    if (device || output.value === 'wow_cast') {
      addWowcastChoice(output, 'wow_cast', status, device);
    }
    if ((device && device.orchestraDevice === true) || output.value === 'tv_speaker_wow_cast') {
      addWowcastChoice(output, 'tv_speaker_wow_cast', status, device);
    }
    var orchestraRoute = WOW_ORCHESTRA_ROUTES[output.value];
    var soundbarRoute = SOUNDBAR_MODE_ROUTES[output.value];
    var mode = typeof soundbarRoute === 'string' && rows.filter(function (row) { return row.id === 'soundMode'; })[0];
    if (!masterVolume || (typeof orchestraRoute !== 'string' && !mode)) return done();
    masterVolume(function (volume) {
      if (volume && typeof volume.soundOutput === 'string') {
        if (volume.soundOutput === orchestraRoute) output.badge = msg('srv.lgs.soundOutput.wowOrchestra', 'WOW Orchestra');
        if (mode && volume.soundOutput === soundbarRoute) mode.soundbarMode = true;
      }
      done();
    });
  });
}

// The equaliser's five values as the TV applies them: flat while it is off.
function bandsOf(store) {
  var list = store.userEqualizerValues;
  if (!Array.isArray(list) || store.userEqualizer === undefined) return [];
  return list.map(function (v) { return store.userEqualizer === 'on' ? Number(v) : 0; });
}

var bandWaiting = [];
function bandTurn(work) {
  bandWaiting.push(work);
  if (bandWaiting.length === 1) work(done);
  function done() {
    bandWaiting.shift();
    if (bandWaiting.length) bandWaiting[0](done);
  }
}

// Greyed out as in LG's menu, which uses it in the Standard sound mode, with
// sound on the TV's speakers or HDMI ARC (LG's menus on a C2 and a B8).
function equaliserUsed(sound) {
  return sound.soundMode === 'standard' && sound.smartSoundMode !== 'on' && sound.soundOutput !== 'tv_speaker_bluetooth' &&
    /^(tv_speaker|tv_external_speaker|builtin_soundbar|external_arc$)/.test(String(sound.soundOutput || ''));
}
function equaliserState(rows, sound) {
  if (equaliserUsed(sound)) return;
  rows.forEach(function (x) { if (x.section === 'equaliser') { x.active = false; x.inactive = 'equaliser'; } });
}

/*
 * Colour management as LG's menu has it. Where Dynamic colour offers User
 * Selection, LG names it Colour adjustment and its per-colour sliders apply only
 * there (a C2, webOS 9.2.2), so it heads them, and they are greyed out
 * otherwise. Game mode ignores them though the TV reports them active: on a C2
 * they changed nothing in Game and did in ISF Expert.
 */
function colourManagementState(rows, dimension) {
  var gate = rows.filter(function (x) { return x.id === 'dynamicColor'; })[0];
  var gated = !!(gate && gate.choices && gate.choices.some(function (c) { return c.value === 'user'; }));
  if (gated) {
    gate.group = 'cms';
    gate.title = msg('srv.lgs.colourAdjustment', 'Colour adjustment');
    gate.desc = msg('srv.lgs.colourAdjustment.desc', 'User Selection turns on the colour adjustments below.');
  }
  var game = /game/i.test(String(dimension && dimension.pictureMode || ''));
  rows.forEach(function (x) {
    if (x.group !== 'cms' || x === gate || x.active === false) return;
    if (game) { x.active = false; x.inactive = 'game'; }
    else if (gated && gate && gate.value !== 'user') { x.active = false; x.inactive = 'colourAdjustment'; }
  });
}

// value: true or false for a switch, one of the values the TV offers for a
// choice, a whole number in the TV's range for a number. Each is checked
// against what the TV describes now, or the row's own where it describes none.
function set(id, value, cb) {
  var r = rowById(id);
  if (!r || r.type === 'pointsData') return cb({ ok: false, error: msg('srv.lgsettings.unknown', 'Unknown setting') });
  if (r.type === 'points') return setPoint(r, value, cb);
  var inactive = { ok: false, error: r.section === 'picture' || r.section === 'aiPicture'
    ? msg('lgs.pictureInactive', 'Not available in the current picture mode, or for what is on screen.')
    : msg('lgs.inactive', 'Not available with the TV\u2019s current input or sound output.') };
  if (id === 'soundOutput' && names.wowcastOutput(value)) return selectWowcast();
  if (!r.perApp) return check({ category: r.category, keys: [r.key] });
  foregroundApp(0, function (appId) {
    if (!appId) return cb(inactive);
    check({ category: r.category, keys: [r.key], app_id: appId });
  });

  function selectWowcast() {
    checkWowcastOutput(value, function (reason, device) {
      if (reason) return cb({ ok: false, error: reason });
      if (device.state === 'connected') return write({ soundOutput: value });
      // LG reconnects a registered bar with its requested route in one call.
      luna('com.webos.service.wowplay/p2pConnect', { address: device.p2pAddress, soundOutput: value }, finishWrite);
    });
  }

  function check(ask) {
    luna('com.webos.service.settings/getSystemSettingDesc', ask, function (d) {
      var x = d && d.results && d.results[0];
      var desc = x && x.key === r.key ? describe(x) : null;
      if (r.hideable && desc && !desc.visible) return cb(inactive);
      var stored = valueToStore(r, value, desc);
      if (stored === undefined) return cb({ ok: false, error: msg('srv.lgsettings.badValue', 'That value is not one this setting takes') });
      var settings = {};
      settings[r.key] = stored;
      for (var k in r.also) settings[k] = r.also[k];
      /*
       * LG's menu greys out an HDMI input's settings while another input is on
       * screen, but its settings service stores a write regardless (a C2 did,
       * on webOS 9.2). So for those the greying is checked here, fresh, and
       * honoured.
       */
      if (r.greyable && desc && desc.active === false) return cb(inactive);
      if (r.at !== undefined) {
        // One of the list LG writes whole, from the TV's own reading now, and one
        // at a time: two together would each write the other's old value.
        return bandTurn(function (done) {
          var answer = cb;
          cb = function (res) { done(); answer(res); };
          luna('com.webos.service.settings/getSystemSettings', { category: r.category }, function (cur) {
            var sound = cur && cur.settings || {};
            if (bandsOf(sound).length <= r.at || !equaliserUsed(sound)) return cb(inactive);
            // Named, as the whole category can lag a change (see collect), and
            // the band moved just before would be put back.
            luna('com.webos.service.settings/getSystemSettings', { category: r.category, keys: [r.key, 'userEqualizer'] }, function (now) {
              var bands = bandsOf(now && now.settings || {});
              if (bands.length <= r.at) bands = bandsOf(sound);
              bands[r.at] = stored;
              settings[r.key] = bands;
              write(settings);
            });
          });
        });
      }
      if (r.section !== 'picture') return write(settings);
      var keys = ['pictureMode', 'pictureSettingModified'];
      if (r.perColourSystem) keys.push(r.key);
      luna('com.webos.service.settings/getSystemSettings', { category: 'picture', keys: keys }, function (cur) {
        var now = cur && cur.settings || {};
        // As the Control tab's picture mode: Gallery holds the picture as it is.
        if (cur && cur.dimension && cur.dimension.input === 'gallery') {
          return cb({ ok: false, error: msg('srv.lgs.galleryLocked', 'The picture is locked while Gallery is on screen.') });
        }
        if (r.modified) markAdjusted(now, settings);
        var kept = now[r.key];
        if (!r.perColourSystem || !kept || typeof kept !== 'object' || Array.isArray(kept)) return write(settings);
        // Kept for each colour system: LG's menu changes only the entry for
        // the one on screen, and writes the rest back as they were.
        luna('com.webos.service.settings/getSystemSettings', { category: 'dimensionInfo', keys: ['colorSystem'] }, function (d) {
          var cs = d && d.settings && d.settings.colorSystem;
          if (typeof cs !== 'string' || !cs) return cb(inactive);
          var each = {};
          for (var c in kept) each[c] = kept[c];
          each[cs] = stored;
          settings[r.key] = each;
          write(settings);
        });
      });
    });
  }

  // A perApp row is written as LG's app writes it, for the app on screen.
  function write(settings) {
    if (r.key === 'energySaving') expectEnergySavingFn();
    var payload = { category: r.category, settings: settings };
    if (r.perApp) payload.current_app = true;
    luna('com.webos.service.settings/setSystemSettings', payload, finishWrite);
  }

  function finishWrite(res) {
    clearLunaCache();
    if (res && res.returnValue) {
      remember(r, value);
      return cb({ ok: true });
    }
    cb({ ok: false, error: msg('srv.lgs.refused', 'The TV did not take the change.') });
  }
}

// The picture mode on screen marked as adjusted with a change, as LG's app
// marks it: now has the pictureMode and pictureSettingModified the TV reports.
function markAdjusted(now, settings) {
  var marked = now.pictureSettingModified;
  if (!now.pictureMode || !marked || typeof marked !== 'object' || marked[now.pictureMode] === true) return;
  var copy = {};
  for (var m in marked) copy[m] = marked[m];
  copy[now.pictureMode] = true;
  settings.pictureSettingModified = copy;
}

/*
 * One point of multipoint white balance: value is { point, channel, value },
 * point the entry in the method's list, channel red, green, blue or
 * luminance. Written as LG's Settings app writes it, the whole list with that
 * entry changed, for the method on screen, marking the mode as adjusted.
 */
function setPoint(r, value, cb) {
  var refused = { ok: false, error: msg('lgs.pictureInactive', 'Not available in the current picture mode, or for what is on screen.') };
  var bad = { ok: false, error: msg('srv.lgsettings.badValue', 'That value is not one this setting takes') };
  if (!value || typeof value !== 'object' || WB_CHANNELS.indexOf(value.channel) === -1 ||
      !isInt(value.point) || value.point < 0 || !isInt(value.value)) return cb(bad);
  luna('com.webos.service.settings/getSystemSettings', { category: 'picture', keys: ['pictureMode', 'pictureSettingModified', 'whiteBalanceMethod'] }, function (cur) {
    var now = cur && cur.settings || {};
    if (cur && cur.dimension && cur.dimension.input === 'gallery') {
      return cb({ ok: false, error: msg('srv.lgs.galleryLocked', 'The picture is locked while Gallery is on screen.') });
    }
    var keys = WB_POINTS[now.whiteBalanceMethod];
    if (!keys) return cb(refused);
    var key = keys[value.channel];
    luna('com.webos.service.settings/getSystemSettingDesc', { category: 'picture', keys: ['whiteBalanceMethod', keys.ire || keys.code, key] }, function (d) {
      var desc = {};
      ((d && d.results) || []).forEach(function (x) { desc[x.key] = describe(x); });
      var own = desc[key];
      if (!own || !own.visible || own.active === false || (desc.whiteBalanceMethod && desc.whiteBalanceMethod.active === false)) return cb(refused);
      if (typeof own.min !== 'number' || typeof own.max !== 'number' || value.value < own.min || value.value > own.max) return cb(bad);
      if (!keys.code) return write(pointLevels(desc[keys.ire]));
      codeLevels(keys, 0, write);
    });
    function write(levels) {
      luna('com.webos.service.settings/getSystemSettings', { category: 'picture', keys: [key] }, function (got) {
        var list = got && got.settings && got.settings[key];
        if (!levels || !Array.isArray(list) || list.length !== levels.length || value.point >= list.length) return cb(refused);
        var copy = list.slice();
        copy[value.point] = value.value;
        var settings = {};
        settings[key] = copy;
        markAdjusted(now, settings);
        luna('com.webos.service.settings/setSystemSettings', { category: 'picture', settings: settings }, function (res) {
          clearLunaCache();
          cb(res && res.returnValue ? { ok: true } : { ok: false, error: msg('srv.lgs.refused', 'The TV did not take the change.') });
        });
      });
    }
  });
}

function isInt(n) { return typeof n === 'number' && isFinite(n) && Math.floor(n) === n; }

/*
 * Puts the picture mode on screen back to LG's defaults, as the Reset in LG's
 * Picture menu does (com.palm.app.settings on a C2, webOS 9.2.2, and a B8,
 * 4.4.3): resetSystemSettings for the category with the dimension the TV
 * reports, which is the input, the picture mode and, on webOS 4, _3dStatus,
 * then the mode no longer marked as adjusted. Other inputs, other modes and
 * the per-app settings (aspect ratio, Just Scan, TruMotion) are left alone.
 *
 * LG's own Reset on a C2 is greyed out for a mode an ISF calibrator has
 * locked (isfMode set for it), until its PIN is given; one is refused here.
 * cb({ ok, pictureMode, input }).
 */
function resetPicture(cb) {
  var failed = { ok: false, error: msg('srv.lgs.resetFailed', 'The TV did not reset the picture mode.') };
  luna('com.webos.service.settings/getSystemSettings',
    { category: 'picture', keys: ['pictureMode', 'pictureSettingModified', 'isfMode'] }, function (cur) {
      var now = cur && cur.settings || {};
      var dim = cur && cur.dimension || {};
      var mode = typeof dim.pictureMode === 'string' ? dim.pictureMode : now.pictureMode;
      if (typeof mode !== 'string' || !mode || typeof dim.input !== 'string' || !dim.input) return cb(failed);
      if (dim.input === 'gallery') {
        return cb({ ok: false, error: msg('srv.lgs.galleryLocked', 'The picture is locked while Gallery is on screen.') });
      }
      var isf = now.isfMode && typeof now.isfMode === 'object' ? now.isfMode : null;
      if (isf && typeof isf[mode] === 'string' && isf[mode] !== 'none') {
        return cb({ ok: false, error: msg('srv.lgs.resetIsf', 'This picture mode is locked by an ISF calibration. Reset it from LG\u2019s own Picture menu.') });
      }
      var dimension = { input: dim.input, pictureMode: mode };
      if (typeof dim._3dStatus === 'string') dimension._3dStatus = dim._3dStatus;
      luna('com.webos.service.settings/resetSystemSettings', { category: 'picture', dimension: dimension }, function (res) {
        clearLunaCache();
        if (!res || res.returnValue !== true) return cb(failed);
        var done = function () { cb({ ok: true, pictureMode: mode, input: dim.input }); };
        var marked = now.pictureSettingModified;
        if (!marked || typeof marked !== 'object' || marked[mode] === false) return done();
        var copy = {};
        for (var m in marked) copy[m] = marked[m];
        copy[mode] = false;
        luna('com.webos.service.settings/setSystemSettings', { category: 'picture', settings: { pictureSettingModified: copy } }, function () {
          clearLunaCache();
          done();
        });
      });
    });
}

/*
 * Puts the white balance of the picture on screen back to LG's defaults, as
 * the Reset in LG's White Balance menu does (C2, webOS 9.2.2; B8, 4.4.3):
 * resetSystemSettings for the keys the TV lists in keyListForCopyWb, with no
 * dimension, so the TV resets them for the input and mode on screen. That list
 * is the method, gain, offset and every point list (and, on a C2, the colour
 * temperature); WB_RESET_KEYS stands in where a TV gives none. LG leaves the
 * mode marked as adjusted, and so does this. An ISF-locked mode and Gallery are
 * refused, as resetPicture refuses them. cb({ ok }).
 */
var WB_RESET_KEYS = ['whiteBalanceMethod', 'whiteBalancePoint', 'whiteBalanceRedGain', 'whiteBalanceGreenGain',
  'whiteBalanceBlueGain', 'whiteBalanceRedOffset', 'whiteBalanceGreenOffset', 'whiteBalanceBlueOffset',
  'whiteBalanceCodeValue', 'whiteBalanceIre', 'whiteBalanceLuminance', 'whiteBalanceRed', 'whiteBalanceGreen',
  'whiteBalanceBlue', 'adjustingLuminance'];

function resetWhiteBalance(cb) {
  var failed = { ok: false, error: msg('srv.lgs.wbResetFailed', 'The TV did not reset the white balance.') };
  luna('com.webos.service.settings/getSystemSettings',
    { category: 'picture', keys: ['pictureMode', 'isfMode'] }, function (cur) {
      var now = cur && cur.settings || {};
      var dim = cur && cur.dimension || {};
      var mode = typeof dim.pictureMode === 'string' ? dim.pictureMode : now.pictureMode;
      if (typeof mode !== 'string' || !mode) return cb(failed);
      if (dim.input === 'gallery') {
        return cb({ ok: false, error: msg('srv.lgs.galleryLocked', 'The picture is locked while Gallery is on screen.') });
      }
      var isf = now.isfMode && typeof now.isfMode === 'object' ? now.isfMode : null;
      if (isf && typeof isf[mode] === 'string' && isf[mode] !== 'none') {
        return cb({ ok: false, error: msg('srv.lgs.resetIsf', 'This picture mode is locked by an ISF calibration. Reset it from LG\u2019s own Picture menu.') });
      }
      // keyListForCopyWb is kept without a dimension, so it is asked for on its own.
      luna('com.webos.service.settings/getSystemSettings', { category: 'picture', keys: ['keyListForCopyWb'] }, function (got) {
        var list = got && got.settings && got.settings.keyListForCopyWb;
        var keys = Array.isArray(list) && list.length && list.every(function (k) { return typeof k === 'string' && k; }) ?
          list.slice() : WB_RESET_KEYS.slice();
        luna('com.webos.service.settings/resetSystemSettings', { category: 'picture', keys: keys }, function (res) {
          clearLunaCache();
          cb(res && res.returnValue === true ? { ok: true } : failed);
        });
      });
    });
}

function reapply(cb) {
  cb = cb || function () {};
  var held = readHeld();
  var ids = Object.keys(held);
  if (!ids.length || !luna) return cb();
  var i = 0;
  (function next() {
    if (i >= ids.length) return cb();
    var r = rowById(ids[i++]);
    if (!r || r.hold !== 'off') return next();
    luna('com.webos.service.settings/getSystemSettings', { category: r.category, keys: [r.key] }, function (res) {
      var now = res && res.settings ? res.settings[r.key] : undefined;
      if (now === undefined || now === r.off) return next();
      var settings = {};
      settings[r.key] = r.off;
      luna('com.webos.service.settings/setSystemSettings', { category: r.category, settings: settings }, function (w) {
        if (clearLunaCache) clearLunaCache();
        console.log('lgsettings: ' + r.id + (w && w.returnValue ? ' put back off' : ' could not be put back off'));
        next();
      });
    });
  })();
}

// The value LG stores for a row's value, or undefined if the TV does not take it.
function valueToStore(r, value, desc) {
  var type = r.type || 'switch';
  var stored;
  if (type === 'switch') {
    stored = value === true ? r.on : r.off;
    if (r.byUser && desc && desc.arrayExt && desc.arrayExt.some(function (c) { return c.value === stored + 'ByUser'; })) stored += 'ByUser';
  }
  else if (type === 'choice') {
    choicesFor(r, desc).forEach(function (c) { if (c.value === value) stored = value; });
  } else {
    var min = desc && typeof desc.min === 'number' ? desc.min : r.min;
    var max = desc && typeof desc.max === 'number' ? desc.max : r.max;
    if (typeof value === 'number' && value % 1 === 0 && value >= min && value <= max) stored = value;
  }
  return stored !== undefined && r.store === 'string' ? String(stored) : stored;
}

module.exports = {
  init: init,
  collect: collect,
  checkWowcastOutput: checkWowcastOutput,
  exportPicture: exportPicture,
  markAdjusted: markAdjusted,
  set: set,
  resetPicture: resetPicture,
  resetWhiteBalance: resetWhiteBalance,
  reapply: reapply,
  rowValue: rowValue,
  temperatureList: temperatureList,
  ROWS: ROWS
};

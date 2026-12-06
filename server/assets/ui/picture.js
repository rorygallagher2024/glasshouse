// The Picture tab: LG's picture settings for the picture on screen, grouped as
// LG's own Picture menu groups them, plus live signal/pipeline/latency
// insights. Which settings show, their choices and their ranges are the TV's.
let pictureTimer = null;
let pictureRevision = 0;
let pictureShown = '';
let pictureSelectedStage = '';
let pictureLastData = null;

function picturePolling(on) {
  clearTimeout(pictureTimer);
  pictureTimer = null;
  if (on) pictureTimer = setTimeout(() => loadPicture(true), 5000);
}

// The sections in LG's order. White balance and colour management are folded,
// as the calibration they are.
const PICTURE_GROUPS = [
  ['brightness', () => t('pic.brightness', 'Brightness')],
  ['colour', () => t('pic.colour', 'Colour')],
  ['clarity', () => t('pic.clarity', 'Clarity')],
  ['motion', () => t('pic.motion', 'Motion')],
  ['aspect', () => t('pic.aspect', 'Aspect ratio')]
];
const CMS_COLOURS = ['red', 'green', 'blue', 'cyan', 'magenta', 'yellow'];

// The input LG keeps these settings for, as the TV names it.
function pictureInput(dim, inputs) {
  const input = dim && dim.input;
  const port = /^hdmi(\d)$/.exec(input || '');
  if (port) {
    const name = (inputs || {})[input];
    return name && name.replace(/\s/g, '').toLowerCase() !== input ? name : 'HDMI ' + port[1];
  }
  if (input === 'default') return t('pic.input.apps', 'apps');
  if (input === 'dtv' || input === 'atv' || input === 'tv') return t('pic.input.tv', 'TV channels');
  return input || t('pic.input.unknown', 'this input');
}

function pictureRange(range) {
  return ({ sdr: 'SDR', hdr: 'HDR', hlg: 'HLG', dolbyHdr: 'Dolby Vision', technicolorHdr: 'Technicolor HDR' })[range] || range || '';
}

function picRow(rows, id) {
  return (rows || []).find(r => r.id === id) || null;
}

function picVal(rows, id) {
  const r = picRow(rows, id);
  if (!r || r.active === false) return null;
  return r.type === 'switch' ? !!r.on : r.value;
}

function picChoiceLabel(rows, id) {
  const r = picRow(rows, id);
  if (!r || r.active === false) return '';
  if (r.type === 'switch') return r.on ? t('common.on', 'On') : t('common.off', 'Off');
  const ch = (r.choices || []).find(c => c.value === r.value);
  return (ch && ch.label) || String(r.value == null ? '' : r.value);
}

function picActiveStr(v) {
  return typeof v === 'string' && v !== '' && v !== 'off';
}

function truMotionIsActive(rows, live) {
  const memc = live && live.engine && live.engine.memc;
  if (memc && ((memc.blur && memc.blur > 0) || (memc.judder && memc.judder > 0))) return true;
  const tmMode = picVal(rows, 'truMotionMode');
  const tmJudder = Number(picVal(rows, 'truMotionJudder') || 0);
  const tmBlur = Number(picVal(rows, 'truMotionBlur') || 0);
  const tmSlidersActive = (tmMode === 'user' || tmMode === null) && (tmJudder > 0 || tmBlur > 0);
  if (tmMode !== null) return tmMode !== 'off' && (tmMode !== 'user' || tmSlidersActive);
  return tmSlidersActive;
}

function pictureProfile(rows, dim, live) {
  const modeId = String((dim && dim.pictureMode) || picVal(rows, 'pictureMode') || '');
  const isGame = /game/i.test(modeId);
  const isAccurateMode = /(filmMaker|cinema|expert|isf|technicolor)/i.test(modeId);

  const memc = live && live.engine && live.engine.memc;
  const truMotionActive = truMotionIsActive(rows, live);
  const realCinema = picVal(rows, 'realCinema') === true;
  const motionPro = picVal(rows, 'motionPro') === true;

  const nr = picVal(rows, 'noiseReduction');
  const mpegNr = picVal(rows, 'mpegNoiseReduction');
  const smoothGrad = picVal(rows, 'smoothGradation');
  const superRes = picVal(rows, 'superResolution');
  const dynContrast = picVal(rows, 'dynamicContrast');
  const dynColor = picVal(rows, 'dynamicColor');
  const dtm = picVal(rows, 'hdrDynamicToneMapping');
  const sharp = Number(picVal(rows, 'sharpness') || 0);
  const color = Number(picVal(rows, 'color') || 50);
  const backlight = Number(picVal(rows, 'backlight') || 0);
  const peak = picVal(rows, 'peakBrightness');

  const drivers = [];
  if (truMotionActive) drivers.push(t('pic.driver.truMotion', 'TruMotion'));
  if (picActiveStr(nr) || picActiveStr(mpegNr)) drivers.push(t('pic.driver.nr', 'Noise reduction'));
  if (picActiveStr(smoothGrad)) drivers.push(t('pic.driver.smoothGrad', 'Smooth gradation'));
  if (picActiveStr(superRes)) drivers.push(t('pic.driver.superRes', 'Super resolution'));
  if (picActiveStr(dynContrast) || dtm === 'on') drivers.push(t('pic.driver.dynContrast', 'Dynamic tone or contrast'));
  if (sharp >= 15) drivers.push(t('pic.driver.sharpness', 'Edge sharpening ({value})', { value: sharp }));
  if (motionPro) drivers.push(t('srv.lgs.motionPro', 'Motion Pro'));
  if (realCinema && !isGame) drivers.push(t('pic.driver.realCinema', 'Real Cinema'));

  const lat = (live && live.latency) || {};
  const sig = (live && live.signal) || {};
  const lowDelay = lat.lowDelay === true || sig.allm === true;

  let latencyLevel = 'standard';
  if (lowDelay) latencyLevel = 'bypass';
  else if (!drivers.length) latencyLevel = 'fast';
  else if (truMotionActive || picActiveStr(nr) || picActiveStr(mpegNr) || drivers.length >= 4) latencyLevel = 'buffered';

  let accuracy = 'balanced';
  if (!truMotionActive && !picActiveStr(nr) && !picActiveStr(mpegNr) && !picActiveStr(dynContrast) && !picActiveStr(dynColor) && sharp <= 10 && (isAccurateMode || color <= 55)) {
    accuracy = 'high';
  } else if (picActiveStr(dynContrast) === true && (dynContrast === 'high' || dynColor === 'high' || sharp >= 25 || color >= 65)) {
    accuracy = 'enhanced';
  }

  let brightness = 'moderate';
  if (dynContrast === 'high' || peak === 'high' || (dim && dim.dynamicRange === 'dolbyHdr' ? backlight >= 45 : backlight >= 80)) {
    brightness = 'high';
  } else if (backlight > 0 && backlight <= 35 && dynContrast !== 'medium' && peak !== 'medium') {
    brightness = 'subdued';
  }

  let motion = 'direct';
  if (truMotionActive) motion = 'interpolated';
  else if (motionPro) motion = 'bfi';
  else if (realCinema || (memc && memc.name === 'pulldown55')) motion = 'pulldown';

  let rangeMismatch = '';
  const blackLevel = picVal(rows, 'blackLevel');
  if (sig.quantization === 'full' && blackLevel === 'low') rangeMismatch = 'fullOnLimited';
  else if (sig.quantization === 'limited' && blackLevel === 'high') rangeMismatch = 'limitedOnFull';

  return {
    accuracy, brightness, motion, latencyLevel, drivers, lowDelay, rangeMismatch,
    truMotionActive, realCinema, motionPro, sharp, nr, mpegNr, smoothGrad, superRes, dynContrast, dynColor, dtm, isGame
  };
}

function renderPictureFingerprint(rows, dim, live) {
  const host = q('pic-fp');
  if (!host) return;
  const p = pictureProfile(rows, dim, live);
  const accText = p.accuracy === 'high'
    ? t('pic.fp.accHigh', 'Neutral')
    : p.accuracy === 'enhanced' ? t('pic.fp.accEnhanced', 'Vivid / boosted') : t('pic.fp.accBalanced', 'Balanced');
  const brText = p.brightness === 'high'
    ? t('pic.fp.brHigh', 'High luminance')
    : p.brightness === 'subdued' ? t('pic.fp.brSubdued', 'Dim-room') : t('pic.fp.brModerate', 'Moderate');
  const motText = p.motion === 'interpolated'
    ? t('pic.fp.motInterp', 'Interpolated')
    : p.motion === 'bfi' ? t('pic.fp.motBfi', 'Black-frame insertion')
      : p.motion === 'pulldown' ? t('pic.fp.motPulldown', '24p pulldown') : t('pic.fp.motDirect', 'Direct');
  const latText = p.latencyLevel === 'bypass'
    ? t('pic.fp.latBypass', 'Low-latency bypass')
    : p.latencyLevel === 'fast' ? t('pic.fp.latFast', 'Minimal buffering')
      : p.latencyLevel === 'buffered' ? t('pic.fp.latBuffered', 'Extra buffering') : t('pic.fp.latStandard', 'Standard processing');

  const pills = [
    [t('pic.fp.accuracy', 'Accuracy'), accText, p.accuracy === 'high' ? 'good' : ''],
    [t('pic.fp.brightness', 'Brightness'), brText, ''],
    [t('pic.fp.motion', 'Motion'), motText, ''],
    [t('pic.fp.latency', 'Latency path'), latText, p.latencyLevel === 'bypass' ? 'good' : '']
  ].map(([k, v, cls]) =>
    '<span class="pic-fp-pill' + (cls ? ' ' + cls : '') + '"><span class="pic-fp-k">' + esc(k) + '</span> ' + esc(v) + '</span>'
  ).join('');

  let alert = '';
  if (p.rangeMismatch === 'fullOnLimited') {
    alert = '<div class="pic-fp-alert">' + esc(t('pic.rangeMismatch.fullOnLimited', 'Range mismatch: the HDMI source is sending Full RGB while Video range is set to Limited, which can crush dark shadows.')) + '</div>';
  } else if (p.rangeMismatch === 'limitedOnFull') {
    alert = '<div class="pic-fp-alert">' + esc(t('pic.rangeMismatch.limitedOnFull', 'Range mismatch: the HDMI source is sending Limited range while Video range is set to Full, which can wash out blacks.')) + '</div>';
  }
  host.innerHTML = '<div class="pic-fp-row">' + pills + '</div>' + alert;
  host.hidden = false;
}

function renderPictureCards(rows, dim, live) {
  const wrap = q('pic-insights');
  const list = q('pic-path');
  if (!wrap || !list) return;
  const p = pictureProfile(rows, dim, live);
  const sig = live && live.signal;
  const sc = live && live.scaling;
  const lat = live && live.latency;
  const eng = live && live.engine;

  // Card 1: Incoming signal
  let sigTitle = '';
  const sigMeta = [];
  if (sig && sig.width && sig.height) {
    sigTitle = sig.width + '\u00d7' + sig.height + (sig.refreshHz ? ' \u00b7 ' + sig.refreshHz + ' Hz' : '') + (sig.interlaced ? 'i' : '');
    if (sig.deviceName) sigMeta.push(sig.deviceName);
    const dr = sig.eotf || pictureRange(dim && dim.dynamicRange);
    if (dr) sigMeta.push(dr);
    if (sig.bitDepth) sigMeta.push(t('pic.bits', '{n}-bit', { n: sig.bitDepth }));
    if (sig.colorSpace) sigMeta.push(sig.colorSpace);
    if (sig.quantization === 'full') sigMeta.push(t('srv.lgs.blackLevel.high', 'Full'));
    else if (sig.quantization === 'limited') sigMeta.push(t('srv.lgs.blackLevel.low', 'Limited'));
    if (sig.allm) sigMeta.push('ALLM');
    if (sig.maxCll) sigMeta.push('MaxCLL ' + sig.maxCll + ' nits');
  } else {
    const range = pictureRange(dim && dim.dynamicRange);
    sigTitle = range || pictureInput(dim, {});
    sigMeta.push(pictureInput(dim, (pictureLastData && pictureLastData.inputs) || {}));
    sigMeta.push(t('pic.sig.noHdmiTiming', 'HDMI InfoFrames appear when an external HDMI stream is active.'));
  }

  // Card 2: Scaling & motion
  let scaleTitle = '';
  const scaleMeta = [];
  const ar = picChoiceLabel(rows, 'aspectRatio');
  const js = picChoiceLabel(rows, 'justScan');
  const tm = picChoiceLabel(rows, 'truMotionMode');
  let tmInHeadline = false;
  if (sc && sc.sourceW && sc.outW) {
    if (sc.native1to1) {
      scaleTitle = t('pic.scale.native', '1:1 Native');
      scaleMeta.push(sc.outW + '\u00d7' + sc.outH);
    } else {
      scaleTitle = sc.sourceW + '\u00d7' + sc.sourceH + ' \u2192 ' + sc.outW + '\u00d7' + sc.outH;
      if (sc.cropped) scaleMeta.push(t('pic.scale.cropped', 'Cropped or overscanned'));
    }
  } else if (eng && eng.panelHz) {
    scaleTitle = t('pic.panelHz', '{hz} Hz panel', { hz: eng.panelHz });
  } else if (p.motion === 'interpolated') {
    scaleTitle = tm ? t('pic.tmLabel', 'TruMotion: {value}', { value: tm }) : t('pic.fp.motInterp', 'Interpolated');
    tmInHeadline = !!tm;
  } else if (p.motion === 'bfi') {
    scaleTitle = t('srv.lgs.motionPro', 'Motion Pro');
  } else if (p.motion === 'pulldown') {
    scaleTitle = t('pic.fp.motPulldown', '24p pulldown');
  } else {
    scaleTitle = ar || t('pic.fp.motDirect', 'Direct');
  }
  if (sc && eng && eng.panelHz) scaleMeta.push(t('pic.panelHz', '{hz} Hz panel', { hz: eng.panelHz }));
  if (ar && ar !== scaleTitle) scaleMeta.push(t('srv.lgs.aspectRatio', 'Aspect ratio') + ': ' + ar);
  if (js) scaleMeta.push(t('srv.lgs.justScan', 'Just Scan') + ': ' + js);
  if (eng && eng.memc) {
    if ((eng.memc.blur && eng.memc.blur > 0) || (eng.memc.judder && eng.memc.judder > 0)) {
      scaleMeta.push(t('pic.memcActive', 'MEMC blur {blur}, judder {judder}', { blur: eng.memc.blur || 0, judder: eng.memc.judder || 0 }));
    } else if (eng.memc.name === 'pulldown55') {
      scaleMeta.push(t('pic.pulldown55', '5:5 cinema pulldown'));
    } else {
      scaleMeta.push(t('pic.memcOff', 'MEMC bypassed'));
    }
  } else if (tm && !tmInHeadline) {
    scaleMeta.push(t('pic.tmLabel', 'TruMotion: {value}', { value: tm }));
  }
  if (lat && lat.hdmi444) scaleMeta.push('4:4:4 chroma');

  // Card 3: Latency path
  let latTitle = '';
  let latCls = '';
  const latMeta = [];
  if (p.latencyLevel === 'bypass') {
    latTitle = t('pic.lat.bypass', 'Low-latency bypass');
    latCls = ' good';
    latMeta.push(t('pic.lat.bypassDesc', 'Low-delay hardware path is engaged; multi-frame smoothing is bypassed.'));
  } else if (p.latencyLevel === 'fast') {
    latTitle = t('pic.lat.fast', 'Fast path');
    latMeta.push(t('pic.lat.fastDesc', 'No frame-buffering filters active. Dedicated PQE silicon keeps CPU load minimal.'));
  } else if (p.latencyLevel === 'buffered') {
    latTitle = t('pic.lat.buffered', 'Buffered path');
  } else {
    latTitle = t('pic.lat.standard', 'Standard path');
  }
  if (lat && lat.delayMs) latMeta.push(t('pic.lat.delayMs', '{ms} ms driver delay', { ms: lat.delayMs }));
  if (lat && lat.frameDelay) latMeta.push(t('pic.lat.frames', '{n} frame(s) buffered', { n: lat.frameDelay }));
  if (!p.lowDelay && p.drivers.length) {
    latMeta.push(t('pic.lat.activeFilters', 'Active processing: {list}.', { list: p.drivers.join(', ') }));
  }

  list.innerHTML =
    '<li><div class="audio-label">' + esc(t('pic.card.signal', 'Incoming signal')) + '</div>' +
      '<div class="audio-value">' + esc(sigTitle) + '</div>' +
      '<div class="prot-desc">' + esc(sigMeta.join(' \u00b7 ')) + '</div></li>' +
    '<li><div class="audio-label">' + esc(t('pic.card.scaling', 'Scaling and motion')) + '</div>' +
      '<div class="audio-value">' + esc(scaleTitle) + '</div>' +
      '<div class="prot-desc">' + esc(scaleMeta.join(' \u00b7 ')) + '</div></li>' +
    '<li><div class="audio-label">' + esc(t('pic.card.latency', 'Latency path')) + '</div>' +
      '<div class="audio-value' + latCls + '">' + esc(latTitle) + '</div>' +
      '<div class="prot-desc">' + esc(latMeta.join(' ')) + '</div></li>';
  wrap.hidden = false;
}

function picturePipelineStages(rows, dim, live) {
  const sc = live && live.scaling;
  const eng = live && live.engine;
  const lat = live && live.latency;

  // 1. Scale & crop
  let scaleLevel = 'clean';
  let scaleBadge = t('pic.badge.native', '1:1');
  let scaleEffect = t('pic.stage.scale.clean', 'Each source pixel maps straight to the panel without rescaling or edge cropping.');
  const justScan = picVal(rows, 'justScan');
  if (sc && !sc.native1to1) {
    scaleLevel = 'subtle';
    scaleBadge = sc.cropped ? t('pic.badge.cropped', 'Cropped') : t('pic.badge.scaled', 'Scaled');
    scaleEffect = t('pic.stage.scale.scaled', 'The scaler converts {src} to {out} to fill the screen.', { src: sc.sourceW + '\u00d7' + sc.sourceH, out: sc.outW + '\u00d7' + sc.outH });
  } else if (justScan === 'off') {
    scaleLevel = 'subtle';
    scaleBadge = t('pic.badge.overscan', 'Overscan');
    scaleEffect = t('pic.stage.scale.overscan', 'Just Scan is off, so the edges of the picture may be slightly zoomed in.');
  }

  // 2. Clarity & Noise Reduction
  const sharp = Number(picVal(rows, 'sharpness') || 0);
  const superRes = picVal(rows, 'superResolution');
  const nr = picVal(rows, 'noiseReduction');
  const mpegNr = picVal(rows, 'mpegNoiseReduction');
  const smoothGrad = picVal(rows, 'smoothGradation');
  const clarityActive = [];
  if (sharp > 10) clarityActive.push(t('srv.lgs.sharpness', 'Sharpness') + ' ' + sharp);
  if (picActiveStr(superRes)) clarityActive.push(t('srv.lgs.superResolution', 'Super resolution') + ': ' + picChoiceLabel(rows, 'superResolution'));
  if (picActiveStr(nr)) clarityActive.push(t('srv.lgs.noiseReduction', 'Noise reduction') + ': ' + picChoiceLabel(rows, 'noiseReduction'));
  if (picActiveStr(mpegNr)) clarityActive.push(t('srv.lgs.mpegNoiseReduction', 'MPEG noise reduction') + ': ' + picChoiceLabel(rows, 'mpegNoiseReduction'));
  if (picActiveStr(smoothGrad)) clarityActive.push(t('srv.lgs.smoothGradation', 'Smooth gradation') + ': ' + picChoiceLabel(rows, 'smoothGradation'));

  let clarityLevel = 'clean';
  if (nr === 'high' || mpegNr === 'high' || sharp >= 25 || clarityActive.length >= 3) clarityLevel = 'heavy';
  else if (clarityActive.length > 0) clarityLevel = 'subtle';

  // 3. Tone & Contrast
  const backlight = picVal(rows, 'backlight');
  const dynContrast = picVal(rows, 'dynamicContrast');
  const dtm = picVal(rows, 'hdrDynamicToneMapping');
  const peak = picVal(rows, 'peakBrightness');
  const gamma = picChoiceLabel(rows, 'gamma');
  const toneActive = [];
  if (backlight !== null) toneActive.push(t('srv.lgs.backlight', 'Panel brightness') + ' ' + backlight);
  if (picActiveStr(dynContrast)) toneActive.push(t('srv.lgs.dynamicContrast', 'Auto dynamic contrast') + ': ' + picChoiceLabel(rows, 'dynamicContrast'));
  if (picActiveStr(dtm)) toneActive.push(t('srv.lgs.hdrDynamicToneMapping', 'Dynamic tone mapping') + ': ' + picChoiceLabel(rows, 'hdrDynamicToneMapping'));
  if (picActiveStr(peak)) toneActive.push(t('srv.lgs.peakBrightness', 'Peak brightness') + ': ' + picChoiceLabel(rows, 'peakBrightness'));
  if (gamma) toneActive.push(t('srv.lgs.gamma', 'Gamma') + ': ' + gamma);

  let toneLevel = 'clean';
  if (dynContrast === 'high' || (eng && eng.chipCtrl && eng.chipCtrl.contrast > 500)) toneLevel = 'heavy';
  else if (picActiveStr(dynContrast) || dtm === 'on' || picActiveStr(peak)) toneLevel = 'subtle';

  // 4. Colour & White Balance
  const color = picVal(rows, 'color');
  const temp = picVal(rows, 'colorTemperature');
  const dynColor = picVal(rows, 'dynamicColor');
  const eyeComfort = picVal(rows, 'eyeComfortMode') === true;
  const gamut = picChoiceLabel(rows, 'colorGamut');
  const colourActive = [];
  if (color !== null) colourActive.push(t('srv.lgs.color', 'Colour depth') + ' ' + color);
  if (temp !== null) colourActive.push(t('srv.lgs.colorTemperature', 'Colour temperature') + ' ' + temp);
  if (gamut) colourActive.push(t('srv.lgs.colorGamut', 'Colour gamut') + ': ' + gamut);
  if (picActiveStr(dynColor)) colourActive.push(t('srv.lgs.dynamicColor', 'Dynamic colour') + ': ' + picChoiceLabel(rows, 'dynamicColor'));
  if (eyeComfort) colourActive.push(t('srv.lgs.eyeComfortMode', 'Reduce blue light'));
  if (lat && lat.hdmi444) colourActive.push('4:4:4 chroma');

  let colourLevel = 'clean';
  if (dynColor === 'high' || (eng && eng.chipCtrl && eng.chipCtrl.saturation >= 145) || (Number(color) >= 65)) colourLevel = 'heavy';
  else if (picActiveStr(dynColor) || eyeComfort || (temp !== null && Number(temp) > 20)) colourLevel = 'subtle';

  // 5. Motion (FRC)
  const memc = eng && eng.memc;
  const tmModeRaw = picVal(rows, 'truMotionMode');
  const tmMode = picChoiceLabel(rows, 'truMotionMode');
  const truMotionActive = truMotionIsActive(rows, live);
  const realCinema = picVal(rows, 'realCinema') === true;
  const motionPro = picVal(rows, 'motionPro') === true;
  const motionActive = [];
  if (memc) {
    if ((memc.blur && memc.blur > 0) || (memc.judder && memc.judder > 0)) {
      motionActive.push(t('pic.memcActive', 'MEMC blur {blur}, judder {judder}', { blur: memc.blur || 0, judder: memc.judder || 0 }));
    } else if (memc.name) {
      motionActive.push(memc.name);
    }
  } else if (tmMode) {
    motionActive.push(t('pic.tmLabel', 'TruMotion: {value}', { value: tmMode }));
  }
  if (realCinema) motionActive.push(t('srv.lgs.realCinema', 'Real Cinema'));
  if (motionPro) motionActive.push(t('srv.lgs.motionPro', 'Motion Pro'));

  let motionLevel = 'clean';
  let motionBadge = t('pic.badge.bypass', 'Direct');
  let motionEffect = t('pic.stage.motion.clean', 'No synthetic frames are inserted, preserving original cadence and avoiding soap-opera smoothing.');
  if ((memc && ((memc.blur || 0) >= 5 || (memc.judder || 0) >= 5)) || (truMotionActive && /smooth|natural/i.test(String(tmModeRaw || '')))) {
    motionLevel = 'heavy';
    motionBadge = t('pic.badge.interp', 'Interpolated');
    motionEffect = t('pic.stage.motion.heavy', 'The motion processor synthesizes extra intermediate frames, making motion fluid at the cost of buffering delay and possible halo artifacts.');
  } else if (truMotionActive || motionPro) {
    motionLevel = 'subtle';
    motionBadge = motionPro ? 'BFI' : t('pic.badge.mild', 'Mild');
    motionEffect = motionPro
      ? t('pic.stage.motion.bfi', 'Black-frame insertion sharpens perceived motion by blanking part of each refresh, lowering brightness.')
      : t('pic.stage.motion.subtle', 'Light frame interpolation softens stutter while buffering extra frame data.');
  } else if (realCinema) {
    motionBadge = '24p';
    motionEffect = t('pic.stage.motion.realCinema', 'Real Cinema repeats 24 fps film frames evenly (5:5 pulldown on 120 Hz panels) instead of interpolating new ones.');
  }

  return [
    {
      id: 'scale',
      title: t('pic.stage.scale', 'Scale and crop'),
      badge: scaleBadge,
      level: scaleLevel,
      items: sc && sc.sourceW ? [sc.sourceW + '\u00d7' + sc.sourceH + ' \u2192 ' + sc.outW + '\u00d7' + sc.outH] : [picChoiceLabel(rows, 'aspectRatio') || t('pic.badge.native', '1:1')],
      effect: scaleEffect,
      lag: scaleLevel === 'clean' ? t('pic.lag.none', 'Zero extra latency.') : t('pic.lag.line', 'Uses the hardware scaler line buffer.')
    },
    {
      id: 'clarity',
      title: t('pic.stage.clarity', 'Clarity and NR'),
      badge: clarityLevel === 'clean' ? t('pic.badge.clean', 'Clean') : (clarityLevel === 'heavy' ? t('pic.badge.heavy', 'Heavy') : t('pic.badge.active', 'Active')),
      level: clarityLevel,
      items: clarityActive.length ? clarityActive : [t('pic.stage.noneActive', 'Filters off / neutral')],
      effect: clarityLevel === 'clean'
        ? t('pic.stage.clarity.clean', 'No spatial sharpening or temporal noise filters are altering fine film grain or texture.')
        : t('pic.stage.clarity.active', 'Edge sharpening adds artificial contrast halos around detail while noise filters average pixels across frames, smoothing grain and slight textures.'),
      lag: (picActiveStr(nr) || picActiveStr(mpegNr))
        ? t('pic.lag.tnr', 'Temporal noise reduction compares consecutive frames, adding processing work.')
        : t('pic.lag.none', 'Zero extra latency.')
    },
    {
      id: 'tone',
      title: t('pic.stage.tone', 'Tone and contrast'),
      badge: picActiveStr(dynContrast) || dtm === 'on' ? t('pic.badge.dynamic', 'Dynamic') : t('pic.badge.static', 'Fixed curve'),
      level: toneLevel,
      items: toneActive.length ? toneActive : [t('pic.stage.noneActive', 'Filters off / neutral')],
      effect: (picActiveStr(dynContrast) || dtm === 'on')
        ? t('pic.stage.tone.dynamic', 'Scene brightness is analysed frame by frame to boost contrast or remap HDR highlights.')
        : t('pic.stage.tone.static', 'Brightness follows a fixed gamma or EOTF curve without shifting exposure between scenes.'),
      lag: (picActiveStr(dynContrast) || dtm === 'on')
        ? t('pic.lag.hist', 'Dynamic histogram analysis inspects each frame ahead of display.')
        : t('pic.lag.none', 'Zero extra latency.')
    },
    {
      id: 'colour',
      title: t('pic.stage.colour', 'Colour and white balance'),
      badge: colourLevel === 'clean' ? t('pic.badge.neutral', 'Neutral') : (colourLevel === 'heavy' ? t('pic.badge.boosted', 'Boosted') : t('pic.badge.tuned', 'Shifted')),
      level: colourLevel,
      items: colourActive.length ? colourActive : [t('pic.stage.noneActive', 'Filters off / neutral')],
      effect: colourLevel === 'clean'
        ? t('pic.stage.colour.clean', 'Colour saturation and white point stay close to the mastered standard without dynamic expansion.')
        : t('pic.stage.colour.active', 'Colour temperature, gamut mapping, or saturation boost is shifting hues and skin tones for extra punch or cooler whites.'),
      lag: t('pic.lag.matrix', 'Applied in real-time colour matrix silicon with negligible delay.')
    },
    {
      id: 'motion',
      title: t('pic.stage.motion', 'Motion (FRC)'),
      badge: motionBadge,
      level: motionLevel,
      items: motionActive.length ? motionActive : [t('pic.stage.noneActive', 'Filters off / neutral')],
      effect: motionEffect,
      lag: motionLevel === 'clean'
        ? t('pic.lag.none', 'Zero extra latency.')
        : t('pic.lag.memc', 'Motion interpolation must buffer upcoming frames before drawing, noticeably increasing input lag.')
    }
  ];
}

function renderPicturePipeline(rows, dim, live) {
  const wrap = q('pic-pipeline');
  if (!wrap) return;
  const stages = picturePipelineStages(rows, dim, live);
  if (pictureSelectedStage && !stages.some(s => s.id === pictureSelectedStage)) pictureSelectedStage = '';

  const buttons = stages.map(s => {
    const sel = pictureSelectedStage === s.id;
    return '<button type="button" class="pic-stage ' + s.level + (sel ? ' selected' : '') + '" ' +
      'aria-expanded="' + (sel ? 'true' : 'false') + '" onclick="selectPictureStage(\'' + s.id + '\')">' +
      '<span class="pic-stage-name">' + esc(s.title) + '</span>' +
      '<span class="pic-stage-badge">' + esc(s.badge) + '</span>' +
    '</button>';
  }).join('');

  let detail = '';
  const active = stages.find(s => s.id === pictureSelectedStage);
  if (active) {
    detail = '<div class="pic-stage-detail" role="region" aria-label="' + esc(active.title) + '">' +
      '<div class="pic-stage-detail-top"><b>' + esc(active.title) + '</b><span class="pic-stage-items">' + esc(active.items.join(' \u00b7 ')) + '</span></div>' +
      '<p class="prot-desc">' + esc(active.effect) + ' ' + esc(active.lag) + '</p>' +
    '</div>';
  }

  wrap.innerHTML =
    '<div class="pic-pipe-head"><span class="lbl">' + esc(t('pic.pipe.title', 'Picture pipeline')) + '</span>' +
    '<span class="sub">' + esc(t('pic.pipe.hint', 'Select a stage to see what this mode is changing.')) + '</span></div>' +
    '<div class="pic-pipe">' + buttons + '</div>' + detail;
  wrap.hidden = false;
}

function selectPictureStage(id) {
  pictureSelectedStage = pictureSelectedStage === id ? '' : id;
  if (pictureLastData) renderPicturePipeline(pictureLastData.rows || [], pictureLastData.dimension || {}, pictureLastData.live || null);
}

function engineChip(label, on) {
  return '<span class="pic-eng-chip' + (on ? ' on' : '') + '">' + esc(label) + ': ' + esc(on ? t('common.on', 'On') : t('common.off', 'Off')) + '</span>';
}

function engineFold(live) {
  if (!live) return '';
  const eng = live.engine || {};
  const lat = live.latency || {};
  const sig = live.signal || {};
  const cells = [];

  if (lat.lowDelay !== undefined || lat.hdmi444 || eng.realCinema !== undefined || eng.motionPro !== undefined || eng.bypass !== undefined) {
    const chips = [];
    if (lat.lowDelay !== undefined) chips.push(engineChip(t('pic.eng.lowDelay', 'Low-delay bypass'), lat.lowDelay));
    if (lat.hdmi444) chips.push(engineChip('4:4:4 chroma', true));
    if (eng.realCinema !== undefined) chips.push(engineChip(t('srv.lgs.realCinema', 'Real Cinema'), eng.realCinema));
    if (eng.motionPro !== undefined) chips.push(engineChip(t('srv.lgs.motionPro', 'Motion Pro'), eng.motionPro));
    if (eng.bypass !== undefined) chips.push(engineChip(t('pic.eng.vpqBypass', 'VPQ bypass'), eng.bypass));
    if (chips.length) {
      cells.push('<div class="pic-eng-card"><div class="audio-label">' + esc(t('pic.eng.blocks', 'Hardware blocks')) + '</div>' +
        '<div class="pic-eng-chips">' + chips.join('') + '</div></div>');
    }
  }

  if (eng.chipCtrl) {
    const c = eng.chipCtrl;
    cells.push('<div class="pic-eng-card"><div class="audio-label">' + esc(t('pic.eng.registers', 'Silicon picture registers')) + '</div>' +
      '<div class="pic-eng-kv">' +
      '<span>' + esc(t('srv.lgs.contrast', 'Contrast')) + ': <b>' + esc(String(c.contrast)) + '</b></span>' +
      '<span>' + esc(t('srv.lgs.saturation', 'Saturation')) + ': <b>' + esc(String(c.saturation)) + '</b></span>' +
      (c.brightness != null ? '<span>' + esc(t('srv.lgs.brightness', 'Black level')) + ': <b>' + esc(String(c.brightness)) + '</b></span>' : '') +
      (c.hue != null ? '<span>' + esc(t('pic.cms.hue', 'Hue')) + ': <b>' + esc(String(c.hue)) + '</b></span>' : '') +
      '</div></div>');
  }

  if (eng.colorTempGain && eng.colorTempGain.length === 3) {
    const names = [t('pic.cms.red', 'Red'), t('pic.cms.green', 'Green'), t('pic.cms.blue', 'Blue')];
    const bars = eng.colorTempGain.map((g, idx) => {
      const pct = Math.max(0, Math.min(100, Math.round((g / 255) * 100)));
      return '<div class="pic-rgb-row"><span>' + esc(names[idx]) + '</span><div class="pic-rgb-track"><div class="pic-rgb-fill c' + idx + '" style="width:' + pct + '%"></div></div><span class="num">' + g + '</span></div>';
    }).join('');
    cells.push('<div class="pic-eng-card"><div class="audio-label">' + esc(t('pic.eng.wbGains', 'White-balance RGB gains')) + '</div>' +
      '<div class="pic-rgb-bars">' + bars + '</div></div>');
  }

  if (eng.memc || eng.film || eng.panelHz) {
    const items = [];
    if (eng.panelHz) items.push(t('pic.panelHz', '{hz} Hz panel', { hz: eng.panelHz }));
    if (eng.memc) {
      if (eng.memc.name) items.push(eng.memc.name);
      if (eng.memc.blur != null || eng.memc.judder != null) items.push(t('pic.memcActive', 'MEMC blur {blur}, judder {judder}', { blur: eng.memc.blur || 0, judder: eng.memc.judder || 0 }));
    }
    if (eng.film && eng.film.freq) items.push(t('pic.eng.filmFreq', '{hz} fps detected', { hz: eng.film.freq }));
    if (eng.orbitOn !== undefined) items.push(t('pic.eng.orbit', 'Pixel Shift: {state}', { state: eng.orbitOn ? t('common.on', 'On') : t('common.off', 'Off') }));
    if (eng.cpc != null) items.push('CPC: ' + eng.cpc);
    if (items.length) {
      cells.push('<div class="pic-eng-card"><div class="audio-label">' + esc(t('pic.eng.motionPanel', 'Motion and panel')) + '</div>' +
        '<div class="prot-desc">' + esc(items.join(' \u00b7 ')) + '</div></div>');
    }
  }

  if (sig && (sig.pixelClockMhz || sig.maxMasteringNits || sig.maxFall || sig.deviceName)) {
    const hdmi = [];
    if (sig.deviceName) hdmi.push(sig.deviceName);
    if (sig.pixelClockMhz) hdmi.push(sig.pixelClockMhz + ' MHz');
    if (sig.maxMasteringNits) hdmi.push(t('pic.eng.mastering', 'Mastering {nits} nits', { nits: sig.maxMasteringNits }));
    if (sig.maxCll) hdmi.push('MaxCLL ' + sig.maxCll);
    if (sig.maxFall) hdmi.push('MaxFALL ' + sig.maxFall);
    cells.push('<div class="pic-eng-card"><div class="audio-label">' + esc(t('pic.eng.hdmi', 'HDMI InfoFrame')) + '</div>' +
      '<div class="prot-desc">' + esc(hdmi.join(' \u00b7 ')) + '</div></div>');
  }

  if (!cells.length) return '';
  return '<details class="pv-d pic-fold" data-fold="engine"><summary><span class="pic-fold-t"><span>' + esc(t('pic.engine', 'Hardware engine')) + '</span>' +
    '<span class="pv-sub">' + esc(t('pic.engine.desc', 'Live silicon pipeline blocks, colour gains, and motion state read from the video driver. Picture processing runs in fixed-function PQE and FRC hardware, so changing picture modes has minimal effect on the TV’s Linux CPU or GPU.')) + '</span></span></summary>' +
    '<div class="pic-eng-grid">' + cells.join('') + '</div></details>';
}

async function loadPicture(fromPoll) {
  clearTimeout(pictureTimer);
  pictureTimer = null;
  const revision = ++pictureRevision;
  try {
    const res = await fetch(api('/api/picture'), { cache: 'no-store' });
    const d = await res.json();
    if (!res.ok || !d || d.ok === false) throw new Error((d && d.error) || t('common.unknownError', 'unknown error'));
    if (revision !== pictureRevision) return;
    renderPicture(d, fromPoll === true);
    pictureError('');
  } catch (e) {
    if (revision === pictureRevision && fromPoll !== true) {
      pictureError(e.message);
      if (q('pic-export-table')) q('pic-export-table').hidden = true;
      if (q('pic-fp')) q('pic-fp').hidden = true;
      if (q('pic-insights')) q('pic-insights').hidden = true;
      if (q('pic-pipeline')) q('pic-pipeline').hidden = true;
    }
  } finally {
    if (revision === pictureRevision && activeTab === 'picture') picturePolling(true);
  }
}

function pictureError(message) {
  const el = q('pic-error');
  el.innerHTML = message ? `<b>${esc(t('pic.readFailed', 'The TV’s picture settings could not be read.'))}</b>${esc(sentence(message))}` : '';
  el.hidden = !message;
}

async function downloadPicture() {
  const button = q('pic-export');
  if (button.disabled) return;
  button.disabled = true;
  pictureError('');
  try {
    const res = await fetch(api('/api/picture/export'), { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok || data.format !== 'glasshouse-picture-settings' || data.version !== 1) {
      throw new Error(data.error || t('common.unknownError', 'unknown error'));
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    // The input and mode tell apart several exports from one day.
    const part = v => String(v || '').replace(/^com\.webos\.app\./, '').replace(/[^A-Za-z0-9_-]+/g, '');
    const dim = data.dimension || {};
    a.download = ['glasshouse-picture', part(dim.input), part(dim.pictureMode), data.created.slice(0, 10)].filter(Boolean).join('-') + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } catch (e) {
    pictureError(e.message);
  } finally {
    button.disabled = false;
  }
}

// The tab is shown only where the TV offers picture settings, as the Game tab
// is only where it has a Game Optimizer.
async function checkPictureTab() {
  let d;
  try { d = await (await fetch(api('/api/picture'), { cache: 'no-store' })).json(); } catch (e) { return; }
  setPictureAvailable(!!(d && d.available));
}

function setPictureAvailable(on) {
  if (q('tab-btn-picture')) q('tab-btn-picture').hidden = !on;
  if (!on && activeTab === 'picture') showTab('control');
}

function renderPicture(d, fromPoll) {
  setPictureAvailable(d.available !== false);
  if (d.available === false) return;
  // A poll that finds nothing new leaves the page alone, and one that does
  // waits while a control is in use, so a slider is not redrawn under a drag.
  const shown = JSON.stringify([d.rows, d.dimension, d.writable, d.live || null]);
  if (fromPoll && shown === pictureShown) return;
  if (fromPoll && document.activeElement && document.activeElement.closest('#picpane select, #picpane input')) return;
  pictureShown = shown;
  pictureLastData = d;

  const rows = d.rows || [];
  // Shown once the settings are on the page, not alone while they load.
  if (q('pic-export-table')) q('pic-export-table').hidden = !rows.length;
  const mode = rows.find(r => r.id === 'pictureMode');
  const dim = d.dimension || {};
  q('pic-now').hidden = !mode;
  if (mode) {
    const name = (mode.choices.find(c => c.value === mode.value) || {}).label || mode.value;
    q('pic-mode').textContent = name;
    const range = pictureRange(dim.dynamicRange);
    q('pic-scope').textContent = range
      ? t('pic.scope', 'For {input}, in {range}. The TV keeps these settings for each input and picture mode, so they change with what is on screen.', { input: pictureInput(dim, d.inputs), range })
      : t('pic.scopeNoRange', 'For {input}. The TV keeps these settings for each input and picture mode, so they change with what is on screen.', { input: pictureInput(dim, d.inputs) });
    q('pic-mode-ctl').innerHTML = lgsControl(mode).replace(/<select\b/, '<select aria-label="' + esc(mode.title) + '"');
  }

  if (rows.length) {
    renderPictureFingerprint(rows, dim, d.live || null);
    renderPictureCards(rows, dim, d.live || null);
    renderPicturePipeline(rows, dim, d.live || null);
  } else {
    if (q('pic-fp')) q('pic-fp').hidden = true;
    if (q('pic-insights')) q('pic-insights').hidden = true;
    if (q('pic-pipeline')) q('pic-pipeline').hidden = true;
  }

  // Options of the mode itself, such as Filmmaker Mode's auto start, under it.
  const extra = rows.filter(r => r.group === 'mode' && r.id !== 'pictureMode');
  let html = extra.length ? '<div class="prot-table pic-extra">' + extra.map(pictureRow).join('') + '</div>' : '';
  PICTURE_GROUPS.forEach(([group, title]) => {
    const list = rows.filter(r => r.group === group);
    if (!list.length) return;
    // Settings the mode or the picture rule out are greyed, and said so once
    // under the heading rather than on each of them.
    const off = list.some(pictureOff);
    html += '<div class="pv-sec pic-sec">' + esc(title()) + '</div>' +
      (off ? '<div class="sub pic-off-note">' + esc(t('pic.offNote', 'Greyed out: not available in the current picture mode, or for what is on screen.')) + '</div>' : '') +
      '<div class="prot-table">' + list.map(pictureRow).join('') + '</div>';
  });
  const wb = rows.filter(r => r.group === 'whiteBalance');
  if (wb.length) {
    html += '<details class="pv-d pic-fold" data-fold="wb"><summary><span class="pic-fold-t"><span>' + esc(t('pic.whiteBalance', 'White balance')) + '</span>' +
      '<span class="pv-sub">' + esc(t('pic.whiteBalance.desc', 'Two-point calibration of the white point: gain sets each colour in the bright tones, offset in the dark. Leave at 0 without a meter.')) + '</span></span></summary>' +
      '<div class="prot-table pic-wb">' + wb.map(pictureRow).join('') + '</div></details>';
  }
  const cms = rows.filter(r => r.group === 'cms');
  if (cms.length) html += cmsFold(cms);
  const eng = engineFold(d.live || null);
  if (eng) html += eng;
  // Keep open folds open across a redraw.
  const open = [...q('pic-groups').querySelectorAll('details[open]')].map(x => x.dataset.fold);
  q('pic-groups').innerHTML = html;
  open.forEach(f => { const x = q('pic-groups').querySelector('details[data-fold="' + f + '"]'); if (x) x.open = true; });
  if (!d.writable) q('picpane').querySelectorAll('button[data-lgs],select[data-lgs],input[data-lgs]').forEach(el => { el.disabled = true; });
}

// Greyed out for the mode or what is on screen, with no reason of its own.
function pictureOff(r) {
  return r.active === false && !r.inactive && r.section === 'picture';
}

function pictureRow(r) {
  const off = pictureOff(r);
  // The control stays disabled; the note is the group's, under its heading.
  let html = lgsRow(r);
  if (off) html = html.replace(' ' + esc(lgsInactive(r)), '').replace('<div class="prot-row">', '<div class="prot-row pic-off">');
  return html.replace(/<(select|button)\b/, '<$1 aria-label="' + esc(r.title) + '"');
}

// Six colours down, saturation, hue and luminance across, each colour named
// beside its own swatch.
function cmsFold(rows) {
  const parts = [['saturation', t('pic.cms.saturation', 'Saturation')], ['hue', t('pic.cms.hue', 'Hue')], ['luminance', t('pic.cms.luminance', 'Luminance')]];
  const names = { red: t('pic.cms.red', 'Red'), green: t('pic.cms.green', 'Green'), blue: t('pic.cms.blue', 'Blue'),
    cyan: t('pic.cms.cyan', 'Cyan'), magenta: t('pic.cms.magenta', 'Magenta'), yellow: t('pic.cms.yellow', 'Yellow') };
  const colours = CMS_COLOURS.filter(c => rows.some(r => r.cms === c));
  // Colour adjustment, where it switches them on, heads them, with why they are greyed out.
  const gate = rows.find(r => !r.cms);
  const off = rows.find(r => r.cms && r.inactive);
  const head = (gate ? '<div class="prot-table pic-cms-gate">' + lgsRow(gate) + '</div>' : '') +
    (off ? '<div class="sub pic-cms-note">' + esc(lgsInactive(off)) + '</div>' : '');
  // On a phone the columns stack, so each slider carries its own label.
  const cell = (c, part) => {
    const r = rows.find(x => x.cms === c && x.part === part[0]);
    return '<div><span class="pic-part">' + esc(part[1]) + '</span>' + (r ? lgsControl(r) : '<span class="na">&mdash;</span>') + '</div>';
  };
  return '<details class="pv-d pic-fold" data-fold="cms"><summary><span class="pic-fold-t"><span>' + esc(t('pic.cms', 'Colour management')) + '</span>' +
    '<span class="pv-sub">' + esc(t('pic.cms.desc', 'Adjusts one colour at a time: how strong it is, which way its hue leans, and how bright it is.')) + '</span></span></summary>' +
    head + '<div class="pic-cms' + (off ? ' off' : '') + '"><div class="hh"></div>' + parts.map(p => '<div class="hh">' + esc(p[1]) + '</div>').join('') +
    colours.map(c => '<div class="in"><i class="pic-sw" data-colour="' + c + '"></i>' + esc(names[c]) + '</div>' + parts.map(p => cell(c, p)).join('')).join('') +
    '</div></details>';
}

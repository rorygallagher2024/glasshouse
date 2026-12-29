/*
 * test/test-home-darkening.js - Darkening in Glasshouse Home eases both the
 * scrim and the wallpaper's time-of-day dimming so Off (0%) shows image and
 * video wallpapers at full brightness, while 100% keeps the slot dimming.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

console.log('Running test-home-darkening.js ...');

var page = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'home.html'), 'utf8');
var from = page.indexOf('  var ANIM_SCRIM = 0.42;');
var to = page.indexOf('  var cardLookShown = null;', from);
assert.ok(from !== -1 && to > from, 'applyDarkening block found');

var scrim = { style: { opacity: '' } };
var layers = [{ style: { opacity: 0 } }, { style: { opacity: 0 } }];
var shade = { style: { opacity: 1 } };
var shownVideo = null;

var ctx = {
  anim: { style: 'off' },
  layout: { darkening: 100 },
  wallShown: 'morning@1',
  wallFront: 0,
  wallVideoEl: null,
  wallVideoPlaying: false,
  WALL_VIDEO_FADE_S: 2.5,
  wallSlot: function () { return { key: 'morning', strength: 0.7 }; },
  wallVideoIdle: function () { return false; },
  wallVideoShow: function (s) { shownVideo = s; shade.style.opacity = 1 - s; },
  $: function (id) {
    if (id === 'scrim') return scrim;
    if (id === 'wall') return { querySelectorAll: function () { return layers; } };
    return null;
  }
};
var sandbox = vm.createContext(ctx);
vm.runInContext(page.slice(from, to) + '\nthis.wallStrength = wallStrength; this.applyDarkening = applyDarkening;', sandbox);

// Default (100%): keeps the slot's own dimming and full scrim.
sandbox.applyDarkening(100);
assert.strictEqual(scrim.style.opacity, '1');
assert.ok(Math.abs(layers[0].style.opacity - 0.7) < 1e-9, '100% keeps slot strength');

// Halfway (50%): eases both scrim and layer opacity halfway toward full brightness.
sandbox.layout.darkening = 50;
sandbox.applyDarkening(50);
assert.strictEqual(scrim.style.opacity, '0.5');
assert.ok(Math.abs(layers[0].style.opacity - 0.85) < 1e-9, '50% eases toward 1.0');

// Off (0%): removes both scrim and layer dimming.
sandbox.layout.darkening = 0;
sandbox.applyDarkening(0);
assert.strictEqual(scrim.style.opacity, '0');
assert.strictEqual(layers[0].style.opacity, 1, 'Off shows image wallpaper at full opacity');

// Video wallpaper: Off lifts #wallShade completely, 100% restores slot shade, idle stays untouched.
sandbox.wallShown = null;
sandbox.wallVideoEl = { duration: 60, currentTime: 10 };
sandbox.wallVideoPlaying = true;
sandbox.applyDarkening(0);
assert.strictEqual(shownVideo, 1);
assert.strictEqual(shade.style.opacity, 0, 'Off removes video wallpaper shade');

sandbox.applyDarkening(100);
assert.ok(Math.abs(shownVideo - 0.7) < 1e-9);
assert.ok(Math.abs(shade.style.opacity - 0.3) < 1e-9, '100% restores video wallpaper shade');

shownVideo = null;
sandbox.wallVideoIdle = function () { return true; };
sandbox.applyDarkening(0);
assert.strictEqual(shownVideo, null, 'idle video fade is not interrupted');

console.log('  ✓ Darkening Off shows image and video wallpapers at full brightness');
console.log('\nALL test-home-darkening.js assertions passed!\n');

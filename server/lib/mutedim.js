'use strict';
/*
 * lib/mutedim.js - the picture darkened while the sound is muted, as for commercials
 *
 * A black shade drawn by the key filter (lib/remotekeys.js) inside the
 * compositor, as lib/levelbar's bar is. It follows LG's own audio service
 * there, so it needs nothing from the server once made, and no picture setting
 * is changed: a server that stops, or a TV switched off while muted, leaves
 * nothing to put back.
 *
 * The shade is a child of LG's full-screen view (views.fullscreen), which
 * holds only apps and inputs. LG's Home, menus, overlays, notices and mute
 * icon are siblings drawn after that view, so they stay bright. Beside LG's
 * volume view, where the level bar goes, it would cover all of them: that
 * view's parent is the root of every view (StarfishViewsRoot.qml, a B4 on
 * webOS 10.3.2).
 *
 * Never fully black, so the end of a commercial break can be seen.
 *
 * Strict ES5: runs on node 0.12.
 */
var SHADE = 'glasshouseMuteDim';
var STRENGTH = 0.7;
// A mute shorter than this does not darken the picture.
var WAIT_MS = 1500;
var FADE_MS = 600;

var SHADE_QML = [
  'import QtQuick 2.4',
  'import WebOSCompositorBase 1.0',
  'Item {',
  '    id: dim',
  '    objectName: "' + SHADE + '"',
  '    anchors.fill: parent',
  '    enabled: false',
  '    // Over the view\'s own containers, which LG stacks at 3 at most (picture in picture).',
  '    z: 100',
  '    property bool muted: LS.audioService.muted === true',
  '    // Dark a moment after muting, bright at once on unmuting.',
  '    function follow() {',
  '        wait.stop();',
  '        fade.stop();',
  '        shade.opacity = 0;',
  '        if (muted) wait.start();',
  '    }',
  '    onMutedChanged: follow()',
  '    Component.onCompleted: follow()',
  '    Timer { id: wait; interval: ' + WAIT_MS + '; onTriggered: fade.start() }',
  '    NumberAnimation { id: fade; target: shade; property: "opacity"; to: ' + STRENGTH + '; duration: ' + FADE_MS + ' }',
  '    Rectangle { id: shade; anchors.fill: parent; color: "black"; opacity: 0; visible: opacity > 0 }',
  '}'
].join('\n');

/*
 * The filter's part. The compositor keeps the shade when this copy of the
 * filter is dropped, so one left by an earlier copy is taken off first, also
 * when the setting is off.
 */
function filterSource() {
  return [
    'var glasshouseMuteShade = null;',
    'function glasshouseMuteDimSet(on) {',
    '    if (on && glasshouseMuteShade) return;',
    '    try {',
    '        var host = typeof views !== "undefined" && views && views.fullscreen ? views.fullscreen : null;',
    '        if (!host) return;',
    '        glasshouseMuteShade = null;',
    '        var kids = host.children || [];',
    '        for (var i = kids.length - 1; i >= 0; i--) {',
    '            if (kids[i] && kids[i].objectName === ' + JSON.stringify(SHADE) + ') kids[i].destroy();',
    '        }',
    '        if (on) glasshouseMuteShade = Qt.createQmlObject(' + JSON.stringify(SHADE_QML) + ', host, ' + JSON.stringify(SHADE) + ') || null;',
    '    } catch (e) {',
    '        console.warn("glasshouse keyfilter: " + e + "; picture not dimmed while muted");',
    '    }',
    '}'
  ].join('\n');
}

// In glasshouseKeysChanged, where value is glasshouse.remoteKeys.
function filterConfig() {
  return '        glasshouseMuteDimSet(value.muteDim === true);';
}

module.exports = {
  SHADE: SHADE,
  SHADE_QML: SHADE_QML,
  filterSource: filterSource,
  filterConfig: filterConfig
};

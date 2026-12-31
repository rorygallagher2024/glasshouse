# Screen saver design principles

What a Glasshouse screen saver should do, for OLED and LCD panels alike, and
the measurements behind the numbers. For how screen savers are staged and
started, see [IMPLEMENTATION.md](../IMPLEMENTATION.md); for the ones there
are, see [Screen savers](../dashboard/screen-savers.md); for making one of your
own, see [Writing a screen saver](WRITING-SCREENSAVERS.md).

## Even wear (OLED)

Burn-in is uneven aging: pixels lit longer, or brighter, dim sooner than the
rest. Over hours, every pixel should be lit for about the same time.

* Nothing stays still. A clock or a card moves; Clock moves every minute.
* No fixed center. Tunnels and radial bursts wear the middle of the panel, so
  their center wanders over the whole screen.
* For clocks and readings, move the whole display and respect the selected
  color. See the [Glasshouse design language](design-language.md#screen-savers).
* In generative artwork, colors turn. Blue subpixels age fastest, and LG's WRGB panels wear the white
  subpixel on bright or near-white areas held in place. Filament, Currents and
  Veils turn the whole color wheel every five minutes, slowly enough not to be
  seen moving.
* Each start begins at a random point in the saver's cycle, colors and layout
  included, so no two runs light the same pixels in the same order.

## Dark overall

An OLED pixel that is off does not wear and draws no power.

* Mostly black, with small bright details that move.
* SDR brightness only; never HDR peaks.
* A dim level (`__TVWEB_LEVEL__` 0) for dark rooms and night. Fading trails
  keep the average brightness down.
* Trails fade to true black. Multiplying alone leaves 8-bit pixels stuck at a
  low glow (2 × 0.97 rounds back to 2), so the fade also subtracts a little
  each frame.

## Knowing when to stop

* A screen saver should not keep the TV awake indefinitely. LG runs its short
  pixel compensation in standby after use, so a TV left in a screen saver
  postpones it. On a CX and a C5 with LG's defaults, Auto Power Off is off and
  nothing ends a screen saver once it has started.
* Screen Shift and Logo Luminance Adjustment are LG's; screen savers leave them
  alone.

## LCD and LED panels

* No OLED-style burn-in, though some temporary image retention.
* Black saves little on an edge-lit panel, and shows as gray or clouding;
  switching the screen off is the real saving.
* With local dimming, points of light on black bloom. Softer, larger shapes
  suit them better. Glasshouse's panel detection (`capabilities.oled`) can tell
  a saver which kind it is on.

## Light on the hardware

Heat ages the SoC and the power supply, and the TV may run a screen saver for
hours.

### Qt version

| TV | webOS | Qt |
| :--- | :--- | :--- |
| B8 | 4.4.3 | 5.6 |
| CX | 5.6.2 | 5.9.6 |
| C2 | 9.2 | 5.12 |
| C5 | 10.3.1 | 5.12 |

* Every screen saver imports `QtQuick 2.4` and `Eos.Window 0.1`, which webOS 4
  has, and uses nothing newer than the import:
  `scripts/check-screensavers.py` checks this. A file that fails to load shows
  black, with nothing logged.
* webOS 4 (Qt 5.6) is the oldest version custom screen savers are known to run
  on. webOS 2 and 3 are untried: `QtQuick 2.4` needs Qt 5.4 or later, and
  their Qt version has not been read.

### Shaders

* Filament, Currents and Veils draw with `ShaderEffect`; the earlier screen
  savers use Canvas and particles only. `ShaderEffect` and `ShaderEffectSource`
  (`recursive`, `live`, `scheduleUpdate()`, `textureSize`) have been in Qt
  since 5.0.
* Shaders are written in OpenGL ES 2 GLSL: `texture2D`, `gl_FragColor`, loops
  with constant bounds, no `#version` line. The CX reports an OpenGL ES 3.2
  context, but ES 2 is what every TV can be assumed to take.
* `highp` in a fragment shader is optional in ES 2. Mali GPUs (Midgard on the
  B8, Bifrost on the CX) support it.
* Music highway bends its track with a vertex shader on a `GridMesh` (10 × 160:
  with one column, each row's two triangles bent the lane lines into a
  sawtooth), far end first so nearer rows paint over a crest, and its laser
  walls the same way into a 960×540 layer. On an OLED55A19LA (webOS 6.5.3,
  a single-core Mali-G52) it ran at 55-60 fps and 28.6% of one core, most of
  that the JavaScript moving blocks and sparks. Half-rings cut by `clip`
  inside an item rotating with the road ended the screen saver 18 s in there,
  and a 512×512 layer per ring made it lag; shapes are drawn by shaders.
* Fireworks reconstructs a star's trail from its 3D flight path. Each
  vertex samples a different instant along the path. The stars in one
  burst share a grid, and the drifting embers share a second grid.
  Smoke is shaded on a 32 × 32 grid around the burst. There is no
  full-screen blur or history buffer.
* Pelagia draws the bell, six oral arms and 24 tentacles of each jellyfish
  with vertex shaders. Each set of tentacles shares one grid. Pinching both
  edges together between strands keeps the triangles joining them invisible.
  Distant jellyfish use fewer vertices. On an OLED65B8SLC (webOS 4.4.3),
  Pelagia averaged 59.4 fps over 90 seconds and used 15.3% of one CPU core
  over 96 seconds in a standalone QML window. The dim setting averaged
  59.3 fps over a separate 14 seconds.

* Tesseract is one `GridMesh`, 1 × 191: each group of four rows is one edge or
  corner of the figure, and the vertex shader turns it, projects it and widens
  it into a strip. Only a clock is sent to it for each frame. Worked out in
  JavaScript at 30 fps, the same figure took 95% of one core on the B8; in the
  shader it takes 7% at 60 fps.

### Resolution

* The window is 1920×1080 on every TV, not sized from `Screen`, which can
  report smaller (a 43LM5760PTC on webOS 4.5 drew in a corner).
* Feedback trails render into a 1280×720 `ShaderEffectSource`, and a
  per-pixel shader into 960×540; both are scaled up to the window. Soft
  shapes and trails do not show the difference.
* Measured on the CX: a feedback warp (last frame zoomed, rotated, faded) ran
  at 60 fps at 1080p, 720p and 540p; about 30 noise lookups per pixel ran at
  5.7 fps at 1080p and 21.7 fps at 540p. Feedback is nearly free; per-pixel
  math is the budget.

### Frame rate and CPU load

* 30 fps, from a `Timer` that calls `scheduleUpdate()` on a `live: false`
  source. An animation redraws the window at 60 regardless, and on a CX
  redrawing at 60 cost more CPU than the motion itself.
* One endless animation, even a colon's opacity, makes the TV redraw the whole
  picture 60 times a second. On a mostly still screen saver a fade is stepped
  from a `Timer`, ten times a second for the clocks' colon.
* The aim, a preference rather than a limit, is about 20% of one core on a CX,
  with Starfield's 13.7% as the reference. Particles moved in JavaScript cost
  the most; work moved into a shader costs the CPU almost nothing. [Screen
  saver performance](screensaver-performance.md) has what each one takes on a
  B8.
* Lines are drawn opaque, set dim or bright by their lightness, rather than
  translucent, which doubles up where each piece overlaps the last.

## Comfortable to look at

* Slow, continuous motion.
* Fewer than three flashes a second, and no large flashes of saturated red.
* Slow gradients dithered, so they do not band.

## Well behaved

* Any key on the remote ends it.
* No sound and no needless network traffic.
* A failure goes to black, never to a frozen bright frame.

## Licensing

Glasshouse is MIT. A screen saver is written from scratch; ideas can come
from anywhere, code only from compatible licenses.

* Usable: Butterchurn (MIT), Qt's examples (BSD), webgl-noise (MIT), Inigo
  Quilez's technique articles and their code (MIT).
* Not usable as code: GPL projects (KDE's screen savers, flam3, Kodi's
  Shadertoy add-on), Shadertoy's default license (CC BY-NC-SA), The Book of
  Shaders (all rights reserved), Lygia (noncommercial), and unlicensed
  MilkDrop preset packs.

## Screen saver folders

Each screen saver is a folder, read the same way wherever it is:

* `server/assets/screensavers/<folder>/`, Glasshouse's own, installed with it.
* `/var/lib/tvweb/screensavers/<folder>/` on the TV, added there. A Glasshouse
  update leaves this folder alone. Glasshouse installs one there itself, from
  `server/screensavers/`, as an example.

A folder's name is up to you, within these rules:

* lowercase letters `a`-`z`, digits `0`-`9` and `-` only - no capitals,
  spaces, `_` or `.`;
* starting with a letter or a digit;
* 1 to 32 characters.

`my-clock`, `pigs2` and `clock` (the same as one of Glasshouse's) are fine;
`My Clock`, `pigs_2` and `-pigs` are not. A folder named otherwise is still
listed, with the rule it breaks, and cannot be picked. A folder whose name
starts with `.` is hidden and left out. Glasshouse gives each screen saver an id from its
folder's name, for its own use: the setting that remembers which is in use, the
API and Home Assistant. For one added on the TV it puts `user-` in front - the
folder `pigs` is `user-pigs` - so it never clashes with one of Glasshouse's.
Only the id changes: the folder is not renamed, and the list shows the name
from `saver.json`. Everything in the folder except `saver.json` is staged, folders
below it too, with its main file as `main.qml`, so the QML refers to its own
files by name (`"star.png"`). Links are left out. The folder may hold up to 200
files and 5 MB.

`saver.json`:

```json
{
  "manifest": 1,
  "version": "1.0.0",
  "name": { "en": "Clock", "es": "Reloj" },
  "description": { "en": "A digital clock on black...", "es": "Un reloj digital..." },
  "license": "MIT",
  "uses": ["level"]
}
```

| Field | Required | Meaning |
| :--- | :--- | :--- |
| `manifest` | yes | The format, `1`. A folder in another format is listed but cannot be picked. |
| `version` | yes | The screen saver's own version. |
| `name`, `description` | yes | A string, or a map by language with `en`. The dashboard shows the viewer's language, else English. |
| `main` | no | The file to start: a QML file in the folder, or `web/index.html` for a web saver. Defaults to `main.qml` or `web/index.html` for its runtime. |
| `runtime` | no | `qml` (the default) or `web`. A web saver runs `web/index.html` in the system screen saver app's Web runtime and can use browser media playback. Switching runtimes closes the running saver first; after installing a runtime change, re-select that saver in settings. |
| `choices` | no | `{"default": "a", "options": [{"id": "a", "name": "A", "value": "x=1"}]}`: options the dashboard offers as a dropdown, the picked one's `value` (letters, digits and `. = & - _`) put in for `__TVWEB_CHOICE__`. An option's `group` puts it under a heading. `label` names the dropdown, `Animation` otherwise. Clock's is an example: `"true"` or `"false"` for a `bool`. Needs `choice` in `uses`. |
| `settings` | no | A list of settings the owner can change one by one, shown under the screen saver on the **Screensaver** tab. Needs `choices`. See [Settings of its own](#settings-of-its-own). |
| `previewPage` | no | An `.html` file in the folder that shows the screen saver beside its `settings`. See [A preview that follows them](#a-preview-that-follows-them). |
| `entities` | no | `{"daylight": "sensor.outdoor_daylight"}`: fixed Home Assistant entity slots (`sensor_1`, etc.) whose defaults can be overridden (with optional custom `label`) on the **Screensaver** tab. A blank id (`""`) leaves the slot for the owner to fill in; until then its placeholder is put in as an empty string. Each filled one is put in for `__TVWEB_HA_<name>__` as this server's local entity URL, carrying the dashboard's token. Up to 24. Needs `ha` or `ha-all` in `uses`. |
| `entityList` | no | `{"min": 2, "max": 100}`: an ordered, user-managed list of Home Assistant entities (1 to 100 items, with optional per-item `label`) configured on the **Screensaver** tab and injected into `__TVWEB_HA_LIST__` as a JSON array of `{ entity, label, url }`. Needs `ha-list` in `uses`. Starting the saver is refused when fewer than `min` entities are configured. |
| `author`, `license`, `homepage` | no | Shown under an added one. Glasshouse's own are MIT. |
| `uses` | no | What Glasshouse fills in: `level` puts `1` above 65% brightness and `0` at or below it for `__TVWEB_LEVEL__`, with a black layer over the screen saver for the steps between and below; `choice` puts the picked option's value for `__TVWEB_CHOICE__`; `stats` puts the TV's stats address, with the dashboard's token, for `__TVWEB_URL__`. Only what is listed is filled in. Only Glasshouse's own are given `stats`. `ha` fills in one address per slot in `entities`; `ha-list` fills in the configured array for `entityList`; `ha-all` puts one address for `/api/homeassistant`, which answers with every entity in `entities` in one request, for a saver with more readings than requests it wants to make; `color` replaces `__TVWEB_COLOR__` with a brightness-adjusted hex for the owner's selected colour preset (`White` by default); `news` puts the address of `/api/news` for `__TVWEB_NEWS__`, answering `{ ok, note, items: [{ source, title }] }` from the feeds on the Home tab, and like `stats` is given only to Glasshouse's own. Every saver has `__TVWEB_CLOCK12__` (`true` for 12-hour time) and `__TVWEB_LOCALE__`, the TV's menu language as Qt names a locale (`sv_SE`, empty before the TV has said), filled in whatever `uses` lists: LG's screen saver app keeps the QML locale at `en_US`, so a date is written with `d.toLocaleDateString(Qt.locale("__TVWEB_LOCALE__"), format)` rather than `Qt.formatDate`. |
| `requires` | no | `{"webos": 5}`: the oldest webOS it runs on. |
| `panels` | no | `["oled"]` or `["lcd"]`, for one made for one kind of panel. |
| `order` | no | Its place among Glasshouse's own. Added ones follow, by name. |

### Settings of its own

`choices` offers ready-made looks. `settings` lets the owner change parts of
the one picked:

```json
{
  "uses": ["choice"],
  "choices": {
    "default": "gold",
    "options": [
      { "id": "gold", "name": "Gold", "value": "dial=gold" },
      { "id": "steel", "name": "Steel", "value": "dial=steel", "settings": { "metal": "steel", "size": 70 } }
    ]
  },
  "settings": [
    { "key": "metal", "type": "select", "label": "Metal", "group": "Colors", "default": "gold",
      "options": [{ "value": "gold", "label": "Gold" }, { "value": "steel", "label": "Steel" }] },
    { "key": "accent", "type": "color", "label": "Accent", "group": "Colors", "default": "#c9a227" },
    { "key": "size", "type": "number", "slider": true, "label": "Size", "min": 60, "max": 100, "step": 5, "unit": "%", "default": 85 },
    { "key": "seconds", "type": "toggle", "label": "Seconds", "default": true },
    { "key": "marks", "type": "multiselect", "label": "Marks", "default": ["12", "6"],
      "options": [{ "value": "12" }, { "value": "3" }, { "value": "6" }, { "value": "9" }] }
  ]
}
```

They are written as a [launcher's settings](WRITING-LAUNCHERS.md#settings)
are, with two differences: there is no `text`, and the values of a `select` and
a `multiselect` are letters, digits and `. _ -` only.

What the owner changed follows the option's `value` in `__TVWEB_CHOICE__`, as
`&key=value`: with Steel picked and the seconds switched off, `dial=steel&seconds=0`.
A toggle is put in as `1` or `0`, a color without its `#`, and a multiselect
with commas between its values: `marks=12,3`, or `marks=` with none ticked.
With nothing changed, it is the option's `value` alone. An option's own
`settings` are where the tab shows its settings start, for those that differ
from their `default`; the QML has to know them from the option's `value`.

A Glasshouse from before `settings` ignores the list and offers the options
alone, so the same folder works on both. `multiselect` came after 0.198, and
an older one leaves out that setting alone. Read the string so that the last of
two values for a name counts, and hold each to its limits in the QML too:

```qml
property var set: ({ metal: "gold", accent: "c9a227", size: 85, seconds: "1" })
Component.onCompleted: {
    var s = set;
    "__TVWEB_CHOICE__".split("&").forEach(function (pair) {
        var at = pair.indexOf("=");
        if (at > 0) s[pair.slice(0, at)] = pair.slice(at + 1);
    });
    s.size = Math.max(60, Math.min(100, Number(s.size) || 85));
    set = s;
}
```

Limits are the place to protect the panel: a clock's drift speed has a `min`
above 0, and no Off.

#### Changes on screen

A change shows the next time the screen saver starts, unless it asks for it.
`__TVWEB_CHOICE_URL__` is the address that answers `{ "ok": true, "choice":
"dial=steel&seconds=0" }`, what `__TVWEB_CHOICE__` would be now. An older
Glasshouse leaves the placeholder as it is, so ask only where it starts with
`http`:

```qml
property string choice: "__TVWEB_CHOICE__"      // everything drawn is bound to it
property string choiceUrl: "__TVWEB_CHOICE_URL__"
property bool asking: false

Timer {
    interval: 1000; repeat: true; running: choiceUrl.indexOf("http") === 0
    onTriggered: {
        if (asking) return;
        asking = true;
        var x = new XMLHttpRequest();
        x.onreadystatechange = function () {
            if (x.readyState !== XMLHttpRequest.DONE) return;
            asking = false;
            try { var r = JSON.parse(x.responseText); if (r.ok) choice = r.choice; } catch (e) {}
        };
        x.open("GET", choiceUrl);
        x.send();
    }
}
```

#### A preview that follows them

`"previewPage": "preview.html"` names a page in the folder that draws the
screen saver beside its settings, as they are changed. The page listens for
messages and then says it is ready:

```js
window.addEventListener("message", function (e) {
    draw(e.data);   // { choice: "dial=steel&seconds=0", locale: "fi_FI", clock12: false }
});
parent.postMessage("ready", "*");
```

`choice` is what `__TVWEB_CHOICE__` would be, sent many times a second while a
slider moves. The frame is 16:9 and as small as 300 pixels wide. The page runs
in a sandbox: it loads scripts, styles, pictures and fonts from its own folder,
and connects to nothing else, so it draws made-up readings. A `preview.jpg`,
`.png` or `.webp` in the folder is the still picture in the gallery.

Changes are kept for each option in
`/var/lib/tvweb/screensaver-settings.json` until undone on the tab. One the
screen saver no longer allows, after an update, is left out.

### A screen saver's own values

A screen saver that draws Home Assistant values declares which ones in
`entities`, and reads each from the address Glasshouse puts in for it:

```json
{
  "uses": ["level", "ha"],
  "entities": { "daylight": "sensor.outdoor_daylight" }
}
```

```qml
var xhr = new XMLHttpRequest();
xhr.onreadystatechange = function () {
    if (xhr.readyState !== 4 || xhr.status !== 200) return;
    var d = JSON.parse(xhr.responseText);   // { ok, entity, state, attributes, updated, label? }
    daylightLine.text = "Daylight " + d.attributes.today_hms;
};
xhr.open("GET", "__TVWEB_HA_daylight__", true);
xhr.send();
```

The address is this server's, `/api/entity/<entity id>`, with the token every
other dashboard read takes, so no token reaches the QML. While that screen
saver is the one on the TV, the server answers for its configured entities and
404s the rest, so a QML file on the TV cannot read anything it did not say it
would. The `entities` map in `saver.json` supplies the default entity ID for each
slot, which users can override (along with an optional display `label`) on the
**Screensaver** tab without editing `saver.json`. It needs `homeAssistant.url`
and `homeAssistant.token` configured via the **Home Assistant** tab
(**Connect to Home Assistant**) or `config.json`; without them the address answers 503
and the screen saver draws whatever it can without it.

A saver with many readings can declare `ha-all` in `uses` instead, and read
them all in one request from the single address put in for `__TVWEB_HA_ALL__`,
this server's `/api/homeassistant` with the same token:

```json
{
  "ok": true,
  "entities": {
    "daylight": { "id": "sensor.outdoor_daylight", "state": "9.11",
                  "attributes": { "today_hms": "9:06:36" },
                  "updated": "2026-11-12T20:00:00+00:00", "label": "Daylight" }
  },
  "errors": { "rain": "no entity sensor.rain_today (404)" }
}
```

Each entity is under its short name from `entities`; `label` is there only
where the owner set one on the **Screensaver** tab, and `errors` only where a
read failed, under the same short names. The server reads the declared
entities together, so the answer comes as soon as the slowest does, and serves
only the screen saver on the TV's own entities, never one the request names.
Without Home Assistant configured it answers `{ "ok": false, "configured":
false, "entities": {} }`.

What the `state` means is the screen saver's business, not the server's: `9.11`
hours is `9h 07m` only because the saver says so.

A folder with something wrong - a `saver.json` that does not parse, a missing
field or main file, a placeholder its `uses` does not name - is listed, with
the reason, and cannot be picked. So is one whose QML would only show black,
since the TV reports nothing for QML it cannot load: unbalanced braces, no
plain `import QtQuick x.y` line, a property newer than that import, anchors a
`Row` or `Column` ignores, or an import newer than the TV's QtQuick (2.6 on
webOS 4, 2.9 on webOS 5, 2.12 on webOS 9 and 10). `lib/qmlcheck.js` checks
these on the TV; `scripts/check-screensavers.py` checks the same for every
folder in the repository.

The principles above are what Glasshouse's own follow. For one added on the
TV they are a guide, not a rule: it is not refused for being bright, busy or
still. What it does past the screen is noted under it in the list - reaching
the network, playing sound, opening apps or using the TV's services - and it
can still be picked.

## In short

Dark, always moving, spread evenly, changing color, time-limited, and cheap to
run.

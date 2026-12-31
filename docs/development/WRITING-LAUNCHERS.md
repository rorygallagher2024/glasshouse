# Writing a launcher

How to make a home screen of your own and use it in Glasshouse Home's place,
without changing Glasshouse. Setting one up is on the
[Home tab](../dashboard/launchers.md#custom-launcher); this page is for writing one.

A launcher is a web page. Glasshouse puts it where LG's Home was, so the Home
button, Back out of an app and waking on Home all open it, and it handles the
rest: the ways back to LG's Home, a launcher that stops answering, and each
webOS version's quirks. The launcher only has to draw itself and say what to
open.

## Start from the example

[example-launcher.html](example-launcher.html) is a whole launcher in one file:
the TV's apps and inputs as tiles, moved through with the arrow keys and opened
with OK. Download it, upload it on the Home tab under **Custom**, and
change it from there. Glasshouse Minimal, the plainest home screen that comes
with Glasshouse, is another, as a launcher in one file:
[`server/assets/home-minimal.html`](https://github.com/rorygallagher2024/glasshouse/blob/main/server/assets/home-minimal.html).

![Glasshouse Minimal on a C2 (webOS 9.2.2): Apps and Inputs, with the apps listed as names on black](../screenshots/launcher-minimal.jpg)

## What can be uploaded

- **A single `.html` file**, with its script and styles inline.
- **A `.zip` of the launcher's folder.** Its start page is `index.html`, or the
  `main` an `appinfo.json` beside it names, as a webOS app's does. A zip of the
  folder itself (everything inside one top folder) is read the same as a zip
  of its contents. Links in the zip are left out, and it must use standard
  (Deflate) compression or none.
- **An `.ipk`**, a webOS app package as `ares-package` makes one. Its web app
  is used; services and native apps in it are not.

Up to 50 MB uploaded, and 100 MB or 5,000 files unpacked. The launcher's title
on the dashboard is `appinfo.json`'s `title`, or else the start page's
`<title>`.

## How it runs

The files are served by Glasshouse on the TV, from
`http://localhost:<port>/home/launcher/`, so relative paths between them work
as they do on any site. The start page is opened in the app that holds LG's
Home's place: under LG's Home's own id on webOS 5 and later, and as the app
`com.tvweb.home` on webOS 3 and 4.

Glasshouse adds one script to the start page, first in its `<head>`:
`/assets/home-kit.js`. It sends the heartbeat that tells Glasshouse the
launcher is up, and gives the page `window.Glasshouse`, below. Nothing else on
the page is changed.

**Stay on the start page.** The heartbeat goes with it: a launcher that
navigates away to another page or site stops answering, and about 10 seconds
later Glasshouse gives LG's Home its place back (on webOS 3 and 4 it
opens the launcher again from its start page first). Show other content in an
`<iframe>`, or open it as an app.

**Draw for 1920x1080.** LG draws web apps at 1920x1080 or 1280x720, on 4K TVs
too; 4K is for video
([LG's page](https://webostv.developer.lge.com/develop/specifications/app-resolution)).
Another `resolution` in an app's `appinfo.json` does not change that.
On a TV that is not 4K, on webOS 3 to 6, Glasshouse opens your page at 1280x720.
Sizes in `vw` and `vh` fit both; a page in fixed pixels needs scaling to
`window.innerWidth`.

**Write for the oldest browser it should run on.** The page runs in the TV's
own browser engine: Chromium 38 on webOS 3 and 4 (53 from webOS 4.10), 68 on
webOS 5, and newer after that
([LG's list](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine)).
For webOS 3 and 4 that means ES5 (no `let`, arrow functions or
template literals) and CSS without `gap` in flexbox, grid or custom
properties. Glasshouse's own pages for the TV are written that way.

### Every TV Glasshouse Home runs on

A launcher that should run everywhere Glasshouse Home does, from webOS 3 to
11, keeps to Chromium 38: the syntax above, no calls such as `fetch`,
`Object.assign`, `String.includes`, `Element.closest`, `Map` or `Set`, and no
CSS such as grid, `gap`, custom properties, `min()`, `max()` or `clamp()`.
`scripts/check-es5.py` in Glasshouse's repository checks for these in a page
named `index.html`:

```
python3 scripts/check-es5.py path/to/index.html
```

It reads code, not what the code does, so some things only a TV shows:

- **Newer calls the check does not know,** such as `NodeList.forEach` or
  `Element.append` (Chromium 51 and 54). Loop over a `NodeList` by index, and
  use `appendChild`.
- **The screen:** lay it out in `vh` and `vw`, or percentages, so that it fills
  the TV's screen as Glasshouse Home does, on a 4K panel or not.
- **The remote:** every TV has the arrow keys, OK and Back; not every TV has a
  Magic Remote's pointer, so nothing should need it.
- **Memory:** a webOS 4 TV has far less than a newer one to share among the
  apps, and the launcher stays open behind every app.

Try it on the oldest TV you have.

**Keys** arrive as `keydown` events: the arrows are 37 to 40, OK is 13, Back is
461, and the red, green, yellow and blue buttons are 403 to 406. Back has no
page history to go back to, so a launcher can use it as it likes. Home is
Glasshouse's: a short press opens the launcher, and holding it opens LG's
Home.

**Memory is tight**, as on any TV. Launchers stay open behind every app, so
large images, video and timers that keep running cost every app the TV opens.
`Glasshouse.onCovered` says when to stop.

## Accent colour

To offer a colour picker under **Home → Home customisation → Colours**, add a default accent to the package's root `launcher.json`. Use a hash followed by six hexadecimal digits. The same manifest can also declare a wallpaper.

```json
{ "accent": "#96ddff" }
```

Glasshouse adds the selected colour to the start page and reloads it when the colour changes. Read it once when the page opens. Use the default on older Glasshouse releases.

```js
var setting = document.querySelector('meta[name="glasshouse-accent"]');
var accent = setting ? setting.content : '#96ddff';
```

Keep the focus indicator and labels legible even if the owner picks a colour close to the background.

## Wallpaper

To offer a picture picker under **Home → Home customisation**, include a JPEG in the package and name its path in `launcher.json` at the package root. For example, add this field to the existing manifest, or use this file for a personal ZIP.

```json
{ "wallpaper": "images/sky.jpg" }
```

Use that same file for the background. For an `index.html` at the root, this can be as simple as

```css
body { background: #080c1b url(images/sky.jpg) center / cover no-repeat }
```

Use letters A–Z or a–z, digits, hyphens and underscores in each path component and a `.jpg` or `.jpeg` extension. Keep the manifest within 64 KiB. A standalone HTML upload or web address has no package manifest.

Glasshouse serves a replacement JPEG at the same path and reloads the launcher when the owner changes or restores the wallpaper. A solid colour is a small JPEG, so use **cover** and keep labels readable over light and dark pictures. The bundled file stays in the package and works on older Glasshouse versions without any script or API check.

## Settings

To let the owner set options from the dashboard, list them under `settings`
in the package's root `launcher.json`. They appear under **Home → Home
customisation → Launcher settings** while the launcher is chosen, and are
saved with `Glasshouse.storage`, under each setting's `key`. This suits
anything a launcher would otherwise need editing and rebuilding for, such as
the address of a helper on the owner's network.

```json
{
  "settings": [
    { "key": "helper", "type": "text", "label": "Helper address",
      "help": "The Pi helper that reads the thermostat.", "placeholder": "http://192.168.1.10:8099" },
    { "key": "units", "type": "select", "label": { "en": "Temperature", "fr": "Température" },
      "options": [ { "value": "c", "label": "Celsius" }, { "value": "f", "label": "Fahrenheit" } ],
      "default": "c" },
    { "key": "shown", "type": "multiselect", "label": "On the first page", "default": ["apps", "inputs"],
      "options": [ { "value": "apps", "label": "Apps" }, { "value": "inputs", "label": "Inputs" }, { "value": "news", "label": "News" } ] },
    { "key": "clock24", "type": "toggle", "label": "24-hour clock", "default": true },
    { "key": "rows", "type": "number", "label": "Rows of apps", "min": 1, "max": 4, "step": 1, "default": 2 },
    { "key": "size", "type": "number", "slider": true, "label": "Tile size", "group": "Tiles", "min": 80, "max": 120, "step": 5, "unit": "%", "default": 100 },
    { "key": "edge", "type": "color", "label": "Tile outline", "group": "Tiles", "default": "#c9a227" }
  ]
}
```

Each setting has:

* `key`: a letter, then up to 63 letters, digits, `_`, `.` or `-`. It is the
  key the value is kept under.
* `type`: `toggle` (true or false), `select` (one of `options`, each
  `{ value, label }` with a string `value`), `multiselect` (any of `options`,
  as a list of their values, empty with none ticked), `number` (with optional `min`,
  `max`, `step` and `unit`, up to 8 characters shown after it), `color`
  (`#` and six lowercase hex digits) or `text` (with optional `maxLength`, up
  to 500 and 200 if left out, and `placeholder`).
* `slider`: `true` shows a `number` with a `min` and a `max` as a slider.
* `group`: a heading to put it under, as text or translations. Those without
  one come first.
* `label`, and optionally `help`: text, or an object of translations by
  language code with English (`en`) required. The dashboard uses the one for
  its own language where there is one, and English otherwise.
* `default`: used until the owner changes it. Left out, it is false, the first
  option, none ticked, `min` or 0, white, or empty text.

Up to 30 settings are shown. One that does not follow these rules is left
out, so check the dashboard after adding one.

`color`, `slider`, `unit` and `group` came after Glasshouse 0.196. An older one
leaves a `color` out, so have a color to fall back on, and shows a slider as a
box to type in. `multiselect` came after 0.198, and an older one leaves it out
too.

What none ticked means is the launcher's to decide, as everything or nothing:
say it in the `help`.

Read the values with `Glasshouse.storage.get` or `.all`: a setting the owner
has not changed reads as its default. `Glasshouse.storage.onChange` says when
the owner saves a change, without reloading the page. The launcher can also
change a setting itself with `storage.set`, and the dashboard shows the new
value.

Settings are kept on the TV beside the launcher's other values, across new
versions of it, and removed with it. Anything on the TV can read them, so do
not ask for passwords or other secrets this way.

## WebGL and 3D launchers

Custom launchers can render with WebGL (`<canvas>`) for smooth GPU-driven
transitions, 3D scenes and shaders without DOM reflow.
[Prism 3D](https://github.com/rorygallagher2024/glasshouse-catalog/tree/main/packages/launchers/prism-3d)
in the community catalog is a single-file WebGL 1 example alongside
`example-launcher.html`.

- **WebGL 1 vs WebGL 2:** webOS 4's browser only supports WebGL 1; WebGL 2
  starts on webOS 5. If your launcher requires WebGL 2 without a WebGL 1
  fallback, set `"requires": { "webos": 5 }` in `launcher.json` or its
  `registry.json` entry so older TVs do not list it.
- **Stop rendering when idle or covered:** cancel `requestAnimationFrame` as
  soon as animations settle, and pause immediately on `Glasshouse.onCovered`
  and `visibilitychange`. A launcher stays alive behind every open app.
- **Keep GPU work lean for older TVs:** avoid `antialias: true`, `discard` in
  fragment shaders, per-frame object/typed-array allocations and heavy
  full-screen per-pixel fragment effects on webOS 4. Use power-of-two textures
  (such as `256×256`) so WebGL 1 can generate hardware mipmaps
  (`LINEAR_MIPMAP_LINEAR`), and size icons close to LG's native `130×130` app
  icons rather than upscaling them across large quads.

## `window.Glasshouse`

Each call takes a callback in Node's style, `function (err, result)`. These
calls stay as they are across Glasshouse releases; the server's own routes
behind them may change.

`Glasshouse.catalogue(cb)`
:   The TV's apps and inputs, in the order the owner arranged them on the
    Home tab, which applies to a custom launcher as it does to Glasshouse Home.
    `result.wheelDirection` gives the owner's Magic Remote wheel preference,
    `horizontal` (default) or `vertical`. Use `onWheel` below to receive changes automatically.
    `result.clockHour12` is true where the owner chose a 12-hour clock. It is
    missing on Glasshouse 0.202.0 and earlier.
    `result.apps` is a list of `{ id, title, icon, hidden, folder }`: `icon` is
    a URL for an `<img>`, or null; `hidden` is true for apps the owner hid,
    such as LG's promotions, which a launcher should leave out; and `folder`
    is true for apps put in More apps, which a launcher can show apart or
    after the rest. A web page saved to the Home screen is an app here too,
    with an id starting `page:`, and opens in the browser chosen on the Apps tab.
    `result.inputs` is a list of
    `{ id, title, port, tuner, unused, hidden }`: each HDMI port, or each
    device behind it that the TV knows by HDMI-CEC, with `tuner` true for the
    TV's own tuner, `unused` true for a port with nothing plugged in, and
    `hidden` true for one the owner hid, or an unused one where they chose to
    leave those out.

`Glasshouse.channels(cb)`
:   The tuner's channels, as `{ id, number, title, radio }`, in the TV's order.
    Empty on a TV without a tuner or with no channels tuned.

`Glasshouse.setHidden(kind, id, hidden, cb)`
:   Hides (`true`) or shows (`false`) one app or input in Glasshouse Home's
    shared layout, so changes made on the TV and on the dashboard's Home tab
    stay in step. `kind` is `'app'` or `'input'`, and `id` is an id from
    `catalogue()`. Hiding an app that was in More apps removes it from More
    apps. Whole-row visibility and "hide unused inputs" on the Home tab are
    left as they are. Version 7 added `setHidden`.

`Glasshouse.setOrder(kind, ids, cb)`
:   Sets the order of apps or inputs in Glasshouse Home's shared layout and
    switches that row to custom order (**Your order** on the dashboard).
    `kind` is `'app'` or `'input'`, and `ids` is an array of ids from
    `catalogue()` in the desired order. Version 7 added `setOrder`.

`Glasshouse.open(kind, id, cb)`
:   Opens an app, input or channel: `kind` is `'app'`, `'input'` or
    `'channel'`, and `id` one from `catalogue()` or `channels()`, or `kind` is
    `'iptv'` and `id` one from `iptv.channels()`. Only those can be opened. An
    input opened by its device's tile selects that device through HDMI-CEC, as
    LG's own input picker does. An IPTV channel plays in the Glasshouse IPTV
    app, which asks for the PIN first where the channel is locked.

`Glasshouse.iptv.channels(cb)`, `.favourites(cb)`
:   The IPTV channels set up on the dashboard's TV & Radio tab, as
    `{ id, number, title, group, logo, favourite, radio, locked, playable }`.
    `channels` gives the whole lineup in its numbered order, and `favourites`
    the starred channels in the order of Glasshouse Home's IPTV row. `number`
    is text, `logo` a URL for an `<img>` or `null`, `locked` true where playing
    asks for the PIN, and `playable` false for a channel the TV cannot play or
    that is still being read. Both lists are empty where IPTV is not set up.
    `onChanged` is called when they may have changed.

`Glasshouse.iptv.guide(cb)`
:   Opens the IPTV guide in the Glasshouse IPTV app.

`Glasshouse.lgHome(cb)`
:   Opens LG's Home, until something else is opened or Home is pressed again.

`Glasshouse.iconUrl(appId)`
:   The URL of an app's icon.

`Glasshouse.onCovered(fn)`
:   Calls `fn(true)` when an app, an input or the screen saver comes over the
    launcher, and `fn(false)` when it is back on screen. Pause animations and
    timers while covered.

`Glasshouse.isCovered()`
:   Whether it is covered now.

`Glasshouse.onHome(fn)`
:   Calls `fn()` when Home is pressed while the launcher is on screen, and
    when it is opened again from an app: the time to close a menu or panel and
    go back to the launcher's first screen.

`Glasshouse.onChanged(fn)`
:   Calls `fn()` when what `catalogue()`, `channels()` or the `iptv` lists
    answer may have changed: an app installed or removed, a device behind an
    input naming itself over HDMI-CEC, channels tuned, the IPTV lineup edited.
    An input's id can change with its name, so a launcher should ask again
    rather than keep the ids it had.

`Glasshouse.storage.get(key, cb)`, `.set(key, value, cb)`, `.all(cb)`
:   Values the launcher keeps, such as its tile order or settings, saved by
    Glasshouse on the TV. The page's own `localStorage` and IndexedDB can come
    back empty after the TV is switched fully off and on (a G5 on webOS 11.2
    lost them at every power-on), so keep anything that matters here.
    `get` calls `cb(err, value)`, with `undefined` where nothing is kept;
    `set` keeps any JSON value, and `null` removes it; `all` calls
    `cb(err, { key: value })`. Up to 256 KB in all, for this launcher only.
    Kept when a new version of the launcher is uploaded, and removed with it.
    The launcher's [settings](#settings) are kept here too.

`Glasshouse.storage.onChange(fn)`
:   Calls `fn()` when the owner saves a change to the launcher's settings on
    the dashboard, once the values have been read again, so `get` and `all`
    give the new ones. A launcher's own `set` does not call it.

`Glasshouse.onBeat(fn)`
:   Calls `fn(view)` after each heartbeat, every 5 seconds, with what Glasshouse
    Home's own view shows, so a launcher never needs a heartbeat or polling loop
    of its own:

    * `covered`, `saver` and `screenOff`: true while something is over the
      launcher, while the screen saver is showing, and while the screen is off.
    * `weather`: what `Glasshouse.weather` gives, or `null`.
    * `info`: the Home Info lines the owner set up, as a list of
      `{ icon, label, value, unit, before }`. `icon` is a Material Design Icons
      name without its `mdi:` prefix, or empty. `value` is the text as Home
      Assistant gives it, which can be a raw number or date. `unit` and
      `before` are text to put after and before it, often empty.
    * `board`: `{ title, lines: [{ icon, label, value }] }`, or `null`.
    * `news`: the news strip's headlines, or an empty list.
    * `remoteBattery`: `{ level, step, low }` when the owner chose to show the
      remote's battery, or `null`. `level` is a percentage or `null`, and
      `step` is `'low'`, `'mid'` or `'high'` on a remote that gives only that.

    Each list is empty and each object `null` while it is not set up. Older
    versions have no `onBeat`, so check for it before registering.

`Glasshouse.setIptv(showing)`
:   Says whether the launcher's own IPTV guide or player is showing, so Home
    Assistant's media player shows IPTV as the source. Call it with `true` when
    the guide or player opens and `false` when it closes. Glasshouse is told at
    once, and again with every heartbeat until it changes. A launcher that never
    calls it leaves the source to the rest of Glasshouse.

`Glasshouse.weather(cb)`
:   The TV's cached weather from Glasshouse Home's weather setting, as
    `{ condition, temp, city, unit, high, low, rain }`, or `null` when weather is
    not configured or has not been fetched yet. `unit` is `'C'` or `'F'`, as the owner chose. `high`
    and `low` are today's highest and lowest temperature in that unit, and `rain`
    is today's highest chance of rain in percent. The last three are
    `null` when the weather comes from Home Assistant, and `unit` is where the
    automation does not send it. All four are missing on versions before 8.

`Glasshouse.ha.entities(cb)`
:   The Home Assistant entities the owner added to the Home Assistant bar, as a
    list of `{ id, name, domain, state, active, valueText, subText, adjustable,
    readOnly, pct, currentTemp, targetTemp, tempUnit, minTemp, maxTemp, step,
    hasTemp, hasColor, colorMode, rgb, hs, kelvin, minKelvin, maxKelvin,
    deviceClass, media, error }`, or
    an empty list when Home Assistant is not configured. Credentials stay on the TV.

    For a media player, such as a speaker, `media` is `{ playing, title,
    artist, album, position, duration, positionAt, groupMembers, canPlayPause,
    canPlay, canPause, canNext, canPrevious }`, and `null` for other
    entities. `position` and
    `duration` are in seconds, or `null` when the player does not say.
    `position` is where the track was at `positionAt` (milliseconds since
    1970); Home Assistant moves it only when playback starts, stops or seeks,
    so while `playing`, count on from `positionAt`. `groupMembers` lists the
    entity ids grouped with this player, itself included, or is empty. The
    `can` flags say which of the actions below the player takes. `readOnly`
    is about switching the player on and off, not these actions. Version 6
    added `media`.

    For lights, `colorMode` is the current Home Assistant mode (for example,
    `hs`, `rgb` or `color_temp`), or an empty string if unknown. `rgb` holds
    red, green and blue (0–255 each). `hs` holds hue in degrees and saturation
    as a percentage. Each array is `null` when unavailable. Older versions of
    Glasshouse can omit these fields, so check for them before use.

    Read the list again to pick up scene changes. When `colorMode` is
    `color_temp`, use `kelvin` for the temperature control even if Home
    Assistant also reports an RGB value.

`Glasshouse.ha.act(id, [action], [value], cb)`
:   Controls a configured Home Assistant entity. `action` defaults to
    `'toggle'`. For lights, use `'brightness'` with a percentage, `'color_temp'`
    with kelvin, `'color'` with an RGB array or `'hs'` with a hue and saturation
    pair. Use `'temperature'` for a thermostat or `'step'` for a relative change.
    For a media player, `'play'`, `'pause'`, `'play_pause'`, `'next'` and
    `'previous'` (version 6) control playback. Prefer `'play'` and `'pause'`
    for a button that shows one or the other: a speaker can take a few seconds
    to report a change, and a second `'play_pause'` sent before then can undo
    the first. The reply can still show the old state, so read the list again
    after a moment for the new state and track.
    View-only entities and entities not listed in Glasshouse are refused by the
    server.

`Glasshouse.ha.openBar(cb)`
:   Opens Glasshouse's native Home Assistant control bar overlay on the TV.

`Glasshouse.onWheel(fn)`
:   Calls `fn(step, direction)` once per notch, even when the TV hides the
    pointer. `step` is 1 for down or right and -1 for up or left. The current
    `direction` is `horizontal` or `vertical`. Use the same actions as the
    arrow keys. Pass `null` to stop. Older versions have no `onWheel`, so
    check for it before registering.

`Glasshouse.version`
:   8. Version 2 added `storage`, version 3 added `weather` and `ha`, version 4
    added `onWheel`, version 5 added `onBeat`, `setIptv`, `iptv`, opening
    IPTV channels with `open`, and `storage.onChange`, version 6 added
    media players' `media` and their `play`, `pause`, `play_pause`, `next`
    and `previous` actions, version 7 added `setHidden` and `setOrder`, and
    version 8 added the unit, high, low and chance of rain to `weather`.
    Raised if a call is added.

The page runs as a webOS app, so `window.PalmSystem` and `PalmServiceBridge`
are there too, for a launcher that already uses them. Glasshouse's calls work
the same on every webOS version it supports, which LG's services do not.

## A web page

Given a web address instead of a file, Glasshouse opens the page in a frame
that fills the screen, with the heartbeat beside it. The site runs as itself,
not as the TV's Home app: it has no `window.Glasshouse`, and the remote's keys
go to it as to any page.

A site that tells browsers not to show it inside another page shows nothing.
Home Assistant does that by default. Allow it in `configuration.yaml`, and
restart Home Assistant:

```yaml
http:
  use_x_frame_options: false
```

Home Assistant's own login is then needed on the TV once. A dashboard made for
a TV, without its sidebar and header, is easier to use with a remote: the
community's kiosk-mode card does that.

## Changing it

Upload it again: the new one replaces the old within a few seconds while it is
on screen, and the page is reloaded. While working on one, it is quicker to
try it in a computer's browser first: open
`http://<tv address>:<port>/home/launcher/`. `window.Glasshouse` works there
too, and opening an app opens it on the TV. Where the dashboard has a token,
the launcher and Glasshouse's calls answer only the TV itself.

## Sharing it

To publish a custom launcher in **Community launchers**:

1. Keep your web launcher in a GitHub repository (`index.html` at the root or inside one wrapper folder, pure HTML/JS/CSS without native services or binaries) and test it on a TV via **Home → Community → Install from a GitHub link or .zip URL**.
2. Tag a GitHub release attaching a `.zip` archive or web-app `.ipk` package and compute its SHA-256 checksum (`shasum -a 256 my-launcher.zip` or `sha256sum my-launcher.zip`).
3. Open a pull request against [rorygallagher2024/glasshouse-catalog](https://github.com/rorygallagher2024/glasshouse-catalog) adding your entry to `registry.json`.

## Troubleshooting

**LG's Home appears instead of the launcher.** The launcher stopped answering:
it left its start page, or a script error stopped the page before the
heartbeat began. Errors show in the browser console when the page is opened
on a computer as above. On the TV, Developer Mode's web app debugger shows the
page's console; [Server](../dashboard/server.md) has the switch that opens it
to the network.

**The upload is refused.** The message says why: a native app, a page outside
the launcher's folder, or no start page. A zip made with an unusual
compression method needs making again with standard compression.

**The web page is blank.** The site refuses to be shown in a frame; see
[A web page](#a-web-page).

# Writing an add-on

How to add a feature to Glasshouse without it being part of Glasshouse. Owners
install add-ons from the [Add-ons](../dashboard/addons.md) section of the Apps
tab; this page is for writing one.

An add-on is a webOS web app that works with Glasshouse through its HTTP API on
the TV. It opens from the TV's apps like any other, and Glasshouse gives it a
settings form on the dashboard, buttons to open it there, and a place in
backups. Glasshouse itself stays the same size whether an add-on is installed
or not, and an add-on that stops working takes nothing else with it.

## What an add-on is

One webOS web app, packaged as an `.ipk`, with:

- the package and the app both named `com.tvweb.addon.<id>`, where `<id>` is
  the add-on's id in the catalog: lowercase letters, digits and `-`, up to 32;
- an `appinfo.json` with `"type": "web"`, a local `.html` start page as `main`,
  and an `icon` (webOS installs an app without an icon but never lists or opens
  it);
- an `addon.json` beside `appinfo.json`, below;
- all of its scripts packaged inside the `.ipk` (do not load executable code
  from the internet at run time);
- nothing else: no background service and no native code anywhere in the
  package. An add-on can never run as root, and does what it does through the
  API, which every owner can read about here.

Glasshouse checks all of this before it installs an add-on, and refuses one
that does not follow it.

## Start from the example

[example-addon](https://github.com/rorygallagher2024/glasshouse/tree/main/docs/development/example-addon)
is a whole add-on: TV at a Glance shows the TV's name, webOS version, what is
on screen, the volume and how long the TV has been on, refreshed every few
seconds. OK on the remote mutes or unmutes, and Back closes it. It has four
settings and one action, and reads everything from the API, in plain ES5 so
that it runs on webOS 4.

## `addon.json`

```json
{
  "api": 1,
  "settings": [
    { "key": "size", "type": "select", "label": "Text size", "default": "normal",
      "options": [{ "value": "normal", "label": "Normal" }, { "value": "large", "label": "Large" }] },
    { "key": "temperature", "type": "toggle", "label": "Show the TV's temperature", "default": true }
  ],
  "actions": [
    { "id": "compact", "label": "Open compact" }
  ]
}
```

- `api` (required): the add-on API level the add-on was written for. This
  Glasshouse serves level 4, which includes levels 1 to 3. Use the
  lowest level that has what the add-on uses. An add-on for a newer level is not offered to a
  Glasshouse too old for it.
- `settings`: options the owner sets on the dashboard. They are written as a
  [launcher's settings](WRITING-LAUNCHERS.md#settings) are: `toggle`, `select`,
  `multiselect`, `number`, `color` or `text`, each with a `key`, a `label` (text, or translations by
  language code with English required) and an optional `help` and `default`.
  Up to 30 are shown. Anything on the TV can read them, so do not ask for
  passwords or other secrets this way.
- `actions`: up to 10 ways to open the add-on, each an `id` (lowercase letters,
  digits and `-`, starting with a letter) and a `label`. The dashboard shows
  each as a button beside **Open**, and the Remote tab offers each as a
  choice for a remote button. The add-on is opened with
  `{ "action": "<id>" }` as its launch parameters. On webOS 11 a few
  buttons (Guide, Home Hub, Input and ?) can only open the add-on without an
  action, so make what it shows then useful too.

- `permissions`: what the add-on needs beyond the open API, from the list
  under [Permissions](#permissions).

Anything else in the file is ignored, and a setting or action that does not
follow these rules is left out. A permission this Glasshouse does not know
stops the install with "This add-on needs a newer version of Glasshouse."

### Permissions

Most of the API needs no permission. A route that reads something sensitive
answers only an add-on that named its permission in `addon.json`, and only
while that add-on is the app in front, so an add-on left running behind
another app reads nothing. The route is told which add-on is asking with
`addon=<id>`.

| Permission | What it allows | Shown to the owner as |
|---|---|---|
| `screen` | [Scopes](#scopes) of what is on the screen, as counts | Read what is on the screen |
| `screenImage` | False colour and gamut zebra, a value for each pixel of a 160x90 capture | See a low-resolution picture of the screen |
| `messages` | [Messages](#messages-from-home-assistant) the owner's Home Assistant sends the add-on. Level 3 | Receive messages from Home Assistant |
| `powerChanges` | [TV standby and wake](#tv-standby-and-wake) as launch parameters. Level 4 | Run in the background when the TV wakes or enters standby |
| `receiverVolume` | [Experimental receiver volume](#experimental-receiver-volume) | Read the volume from a receiver at an address you enter |
| `receiverControl` | Remote buttons for the same receiver | Send volume and mute commands to your receiver over the local network |
| `sourceChanges` | [Changes of app or input](#changes-of-app-or-input) as launch parameters. Level 4 | Run in the background and see which app or input is selected |
| `inputTiles` | Virtual input tiles in Home and the Input Bar. Level 5 | Add virtual input tiles to Home and the Input Bar |

The owner sees an add-on's permissions on its card in the catalog and on the
Add-ons tab, and is asked to agree when installing it. An update that adds
a permission asks again. List them in the catalog entry too, as
`"permissions": ["screen"]`, so the card shows them before installing; the
package's own `addon.json` is what the install holds to, and the catalog's
checks compare the two.

## Reading settings and launch parameters

The add-on reads its settings from Glasshouse, which answers with every
setting it declared, at the value the owner chose or else its default:

```js
var x = new XMLHttpRequest();
x.open('GET', 'http://localhost:8080/api/addons/settings?id=glance', true);
x.onload = function () {
  var values = JSON.parse(x.responseText).values;   // { "size": "normal", "temperature": true }
};
x.send();
```

Its launch parameters are in `window.PalmSystem.launchParams`, a JSON string.
Opened again while it is open, from the dashboard or an action, the page gets a
`webOSRelaunch` event: read the parameters and settings again there.

Glasshouse's port is 8080 unless the owner changed it on the Server tab.

## The API

An add-on can use the routes and control actions below, which are add-on API
levels 3 and 4. Level 2 had all of them but `GET /api/addons/messages`, and level 1
had neither that nor `GET /api/signal` and `GET /api/addons/scopes`. They will be kept as they are for as long as
Glasshouse serves their level; anything else Glasshouse answers can change in
any release. Requests from
an app on the TV need no token. A `POST` needs `Content-Type:
application/json`, and changes nothing where the owner has switched off
control on the Server tab.

| Route | What it does |
| --- | --- |
| `GET /api/stats` | The TV's state, as the dashboard shows it: `device`, `system`, `app_name`, `display_title`, `volume`, `muted`, `powerState`, `uptime`, `temp` and more |
| `GET /api/sysinfo` | Facts about the TV's hardware: `board`, `ram`, `storage` and more |
| `GET /api/inputs` | The TV's inputs and their names |
| `GET /api/audio/now` | Where the sound goes and in what format: `output` (`id`, `name`), `receiver` (`link`: `eARC`, `ARC`, `inactive` or `unknown`; `format`, the codec sent to a soundbar or receiver) and `source` (`codec`, `immersive`, `sampleRate`, `channels`), each `null` where the TV cannot say |
| `GET /api/apps` | The apps installed on the TV |
| `POST /api/control` | `{ "action": ..., "value": ... }`, one of the actions below |
| `GET /api/iptv/lineup` | Internet TV's channels, where the owner has added playlists |
| `GET /api/iptv/guide` | What is on each channel now and next |
| `GET /api/iptv/logo` | A channel's logo, by `pl` and `id` |
| `POST /api/iptv/play` | Plays a channel: `{ "id": "<playlist>:<key>" }` |
| `GET /api/addons/settings` | The add-on's settings, by `id` |
| `GET /api/signal` | What the picture's signal is, as `signal`: see [The signal](#the-signal). Level 2 |
| `GET /api/addons/scopes` | Scopes of what is on the screen, for an add-on with the `screen` permission: see [Scopes](#scopes). Level 2 |
| `GET /api/addons/messages` | What Home Assistant has sent the add-on, for one with the `messages` permission: see [Messages from Home Assistant](#messages-from-home-assistant). Level 3 |

| Control action | `value` |
| --- | --- |
| `volume` | The volume, 0 to 100 |
| `volumeStep` | Up or down by that much, as the remote's volume keys do |
| `mute` | `true` or `false` |
| `screenOff`, `screenOn` | None: switches the picture off or on, sound kept |
| `input` | `hdmi1` to `hdmi4`, or `livetv` |
| `launchApp`, `closeApp` | An app id |
| `media`, `playback` | `play`, `pause`, `playPause`, `stop`, `rewind` or `fastForward` |
| `channel` | `up` or `down` |
| `toast` | A message to show on the TV |
| `sendText` | Text typed into the field in focus |
| `rcu` | A remote key: `up`, `down`, `left`, `right`, `ok`, `back`, `home`, `settings`, `0` to `9`, `red`, `green`, `yellow`, `blue`, `channelup`, `channeldown`, `guide` or `info` |
| `keyboardKey` | `enter` or `backspace` |

### The signal

`GET /api/signal` answers `{ "ok": true, "signal": { ... } }`. Every field is
there, `null` where the TV cannot say:

| Field | What it is |
| --- | --- |
| `input`, `hdmi` | The input's name, and its HDMI port number or `null` |
| `width`, `height`, `hz` | The signal's resolution and frame rate |
| `hdr` | The HDR type, such as `SDR`, `HDR10`, `HLG` or `Dolby Vision` |
| `colorimetry`, `chroma`, `bits` | Such as `BT.2020`, `4:2:0` and `10` |
| `masteringMax`, `masteringMin`, `maxCll`, `maxFall` | HDR10 metadata, in cd/m² |
| `hdcp`, `allm`, `vrr`, `vrrMin`, `vrrMax` | The HDMI link |
| `pictureMode` | The picture mode, by its name on the TV |

What a TV can say varies with its model and webOS version, and with the
input: an app or Live TV has fewer fields than an HDMI input.

### Scopes

`GET /api/addons/scopes?addon=<id>&kind=<kind>` measures what is on the
screen. It answers only the add-on `<id>`, which must have the permission the
`kind` needs and have its window on the screen. An add-on drawn over the
picture is an overlay web app, with `"defaultWindowType": "overlay"` and
`"transparent": true` in its `appinfo.json`.

Glasshouse captures the screen at 160x90, works out the answer and deletes
the capture. With `screen`, `kind` is one of `waveform` (luma), `overlay`
(R, G and B waveforms), `parade`, `histogram`, `vector`, `cie` (CIE 1931 xy)
or `cieuv` (CIE 1976 u'v'), or up to four of them joined by commas, which
one capture feeds. These are counts, never a picture.

With `screenImage`, `kind` can also be `false` or `zebra`, each asked for on
its own. They give a value for every pixel of the capture, row by row from
the top left, `w` by `h`: `false` a luma band in `bands`, from 0 up to the
number of `edges` (per cent of the luma range), and `zebra` a flag in
`flags`, 0 inside BT.709, 1 outside it but inside P3, 2 outside P3, with
the number outside in `outside`. That outlines what is on the screen, so the
owner is told so when installing. An add-on that wants both kinds of scope
names both permissions.

The answer is `{ "ok": true, "kind", "still", "data", "at" }`, where
`still` is true for `false` and `zebra`. `data` holds the
counts, with `stats` (peak and average levels), `primaries` and `hdr`; for
several kinds it is `{ "multi": true, "panels": { kind: ... } }`, and for a
black screen `{ "black": true }`. Protected video captures black.

A scope is refused with `reason`:

- `permission` (403): not the add-on named, it does not have the permission
  the `kind` needs, or it is not on the screen;
- `bad` (400): an unknown `kind`;
- `blocked` (503), with `busy`: PicCap or Hue Sync is capturing, the TV is in
  game mode, or Glasshouse could not check (`unverified`);
- `unsupported` or `failed` (503): the TV has no capture service, or the
  capture did not work.

The capture is of the picture after the TV's own processing, in 8 bits, so
readings are approximate, above all for HDR: read the shape. A capture takes
about 200 ms, so a few scopes a second is the most to ask for.

### TV standby and wake

If HDMI-CEC already switches a receiver with the TV, leave power control
to CEC. Check both devices first. On a Denon AVR-X2700H, **HDMI Control**
must be on for **Power Off Control** to work. **All** puts the receiver
in standby with the TV regardless of input. A LAN add-on can help when
CEC is off, or when the owner wants different behaviour.

Ask for the permission in `addon.json`:

```json
{ "api": 4, "permissions": ["powerChanges"] }
```

With controls enabled, Glasshouse asks webOS to preload the add-on once
per transition. Read `window.PalmSystem.launchParams` on load. The object
contains `{ "powerChange": "standby" }` or `{ "powerChange": "wake" }`.
This permission gives no app or input details. An add-on that also needs
the selected source must ask for `sourceChanges` separately.

A subscription's initial report and reconnects set the starting state.
On a CX running webOS 5.6.2, a full restart began in the active state
and sent no wake event. The next standby and wake both arrived. Screen savers and
turning the picture off or back on do not count. Delivery is best effort.
The TV can suspend before a request finishes. Keep the work short and
close the background page with `window.close()` on success, error or
timeout. A page left running can miss the next event. Do not close a
page the owner opened in front.

### Virtual input tiles

An add-on at API level 5 can declare virtual input tiles in `addon.json`
under `inputTiles` with the `inputTiles` permission:

```json
{
  "api": 5,
  "permissions": ["inputTiles", "sourceChanges"],
  "inputTiles": [
    { "id": "media-player", "name": "Kodi", "hdmi": 2 },
    { "id": "game", "name": "Nintendo Switch", "hdmi": 2 },
    { "id": "tv-audio", "name": "TV Audio" }
  ]
}
```

Each tile appears in Glasshouse Home and the Input Bar, where it can be
renamed, reordered, or hidden like other input tiles. Confirming a tile
switches to `hdmi` (`1`–`4`, when set) and preloads the add-on with
`{ "inputTile": { "id": "game", "hdmi": 2 } }` (or `hdmi: null` when
omitted) even if that HDMI port is already active.

### Changes of app or input

A volume preset add-on can react when the viewer switches from an HDMI
input to an app. Ask for this in `addon.json`:

```json
{ "api": 4, "permissions": ["sourceChanges"] }
```

Once the owner agrees, Glasshouse asks webOS to preload the add-on in
the background with these launch parameters for HDMI 2:

```json
{ "sourceChange": { "appId": "com.webos.app.hdmi2", "hdmi": 2 } }
```

For an app, `appId` is its webOS ID and `hdmi` is `null`. HDMI numbers
identify TV ports. Devices behind the same receiver share a port.

**The add-on must close its background page after each source change.**
Call `window.close()` as soon as the work finishes, including on error or
timeout. On the B8, C9 and CX, a page left open missed every change
after the first. A preload can succeed without the page receiving a
`webOSRelaunch` event.

Read `window.PalmSystem.launchParams` on load. Before applying a preset,
check the current source with `GET /api/stats` in case it changed while
the page loaded. If it changed, skip the preset and close the background
page. If the viewer already has the add-on open in the foreground, leave
that page open.

Glasshouse waits half a second for the selection to settle. It skips
initial and reconnect snapshots, other add-ons and changes while the
screen is off or showing a screen saver. Controls must be enabled.
Delivery depends on webOS honouring `preload: 'full'` and passing the
parameters to the page. A refused request is not retried in front.
Test several changes in a row on each target model. Check that the add-on
receives each change and the app in front keeps focus.

### Messages from Home Assistant

An add-on with the `messages` permission can be sent messages by an
automation in the owner's Home Assistant, over the TV's MQTT connection, and
be opened to show one. It cannot send anything back, and does not see
messages sent to other add-ons.

The automation publishes a JSON object to `<topicPrefix>/command/addon`:

| Field | What it is |
| --- | --- |
| `id` | The add-on's id |
| `message` | The message: any JSON, in whatever form the add-on defines. `null` takes away the one kept under `name` |
| `name` | Which message it is, such as `board` or `goal`: lowercase letters, digits and `-`, starting with a letter. `default` unless given |
| `minutes` | How long to keep it, up to 1440. Until Glasshouse restarts unless given |
| `open` | `true` opens the add-on. It is not opened while the TV's screen is off |
| `action` | One of the add-on's `actions` to open it with |

The whole object can be 16 KB. Glasshouse keeps the latest message under each
name, five names at most, in memory and never on disk.

`GET /api/addons/messages?addon=<id>` answers the add-on `<id>` while its
window is on the screen:

```json
{ "ok": true, "messages": { "goal": { "message": { "home": 2, "away": 1 }, "at": 1797890724000 } } }
```

`at` is when it came, in milliseconds. Opened for a message, the add-on has
its name as `message` in its launch parameters, beside any `action`; already
open, it gets them with a `webOSRelaunch` event. A page that asks as it opens
can be refused with `permission` (403) until its window is up: ask again a
quarter of a second apart, for up to 10 seconds. A transparent overlay must
also draw something first, such as a "One moment" card: on a C6 (webOS 11.1)
its window did not count as being on the screen while it was still empty. For
a message sent without `open`, ask every few seconds while the add-on is
showing.

Treat a message as text from outside: put it on the page with `textContent`,
never as HTML. List in the add-on's description what to send it, and say so
if it passes any of a message on to another service.

### Experimental receiver volume

This prototype extends API level 4 locally. Released versions reject the new
`receiverVolume` permission. An add-on declares a `volumeSource` in `addon.json`.

```json
{"port":8080,"path":"/status.xml","volume":"Level","mute":"Muted","value":"value","offset":0}
```

This reads `<Level><value>20.5</value></Level>` and
`<Muted><value>off</value></Muted>`. The offset converts the reported level
to 0 through 100 in half steps. Mute accepts on, off, 1 or 0.

Declare a text field named `receiverAddress` and a toggle named `receiverEnabled`.
The owner must save both. Defaults never opt anyone in. Only one enabled profile
can supply a level. It goes ahead of the level HDMI-CEC gives, which takes over
while the receiver does not answer. A paired soundbar takes priority.

Glasshouse reads a fixed XML path over HTTP on port 80 or 8080 at the saved
private IPv4 address. It sends no credentials and follows no redirects.
The read times out after 900 ms. The add-on needs no background process.

To let the remote control the receiver without CEC, request both
`receiverVolume` and `receiverControl`. Declare a `receiverControlEnabled`
toggle, off by default, and a `volumeControl` object with four fixed GET paths.
The host and port come from the reader. Each path ends in `.xml` followed by
a single command made of letters, digits, hyphens or underscores.

```json
{
  "volumeUp": "/key.xml?UP",
  "volumeDown": "/key.xml?DOWN",
  "muteOn": "/key.xml?MUTE",
  "muteOff": "/key.xml?UNMUTE"
}
```

Glasshouse sends the commands even when the add-on is closed. Use only
single steps and explicit mute states. A failed command is never retried.
The receiver must answer with HTTP 200 and expose the result in its status
document. Test each command and the status it returns before submitting a profile.

For receivers with fine volume steps, an optional `select` setting named
`receiverVolumeSteps` lets the owner choose one or two native steps per
press or held repeat. Label the choices in the receiver’s units.

```json
{
  "type": "select", "key": "receiverVolumeSteps", "label": "Volume step",
  "default": "1",
  "options": [
    { "value": "1", "label": "0.5 dB" },
    { "value": "2", "label": "1 dB" }
  ]
}
```

Without a saved choice Glasshouse sends one command. With two steps selected,
it waits for the first command to succeed before sending the second. A failed
command can leave a partial step. Mute always sends one command.
During a hold, Glasshouse limits receiver repeats to one per 160 ms and
samples the level as it changes. A new press cancels the readback wait.
The final reading can correct a delayed or partial step after release.

## Asking for something new

Add-ons keep Glasshouse small: the feature lives in the add-on, and only TVs
whose owners install it carry it. What an add-on needs from Glasshouse itself
is added to the API only when it meets all of these:

- **It is general.** More than one add-on or launcher could use it. A route
  shaped around one add-on is not added.
- **It is small**, and works on every webOS version Glasshouse supports, or
  says on the TVs where it cannot.
- **It hands over no secrets.** No passwords, tokens, account details or
  addresses that carry them, whatever the add-on is for.
- **It needs a permission if it is sensitive.** Anything that records,
  captures the screen or reads what the owner is doing comes with a new
  [permission](#permissions), which the owner sees and agrees to before
  installing.

Anything else stays in the add-on, a fork or a personal build. Before
writing the code, open an
[issue](https://github.com/rorygallagher2024/glasshouse/issues) that says
what is needed and which add-ons would use it. A new route comes with a new
API level.

## Trying it on a TV

Package it with `ares-package`, copy it to the TV and install it over SSH:

```bash
scp com.tvweb.addon.glance_1.0.0_all.ipk root@<tv-ip>:/tmp/
ssh root@<tv-ip> /var/lib/tvweb/tvwebctl install-addon /tmp/com.tvweb.addon.glance_1.0.0_all.ipk
```

It is checked as one from the catalog is, and appears under **Your add-ons**
on the dashboard. Add-ons cannot be installed from a link or a file on the
dashboard.

Every file in the `.ipk` needs a real date: webOS 5 refuses a package dated
1 January 1970, which Python's `tarfile` writes unless told otherwise, or one
dated in the future. The error is "ipk verified failed".

## Sharing it

Add-ons are listed in the main catalog only, after a review of their source:

1. Keep the add-on in a public repository, and tag a release with the `.ipk`
   attached. Work out its SHA-256 (`shasum -a 256 <file>.ipk` or `sha256sum
   <file>.ipk`).
2. Open a pull request against
   [rorygallagher2024/glasshouse-catalog](https://github.com/rorygallagher2024/glasshouse-catalog)
   adding an entry to `registry.json` with `"kind": "addon"`, the release's
   `downloadUrl` and `sha256`, and `sourceUrl` pointing at the tagged source,
   which is what is reviewed. `requires` can hold `"glasshouse"`, the oldest
   version it works with, `"api"`, its API level, and `"webos"`, the oldest
   webOS version.

Each new version is reviewed the same way. An add-on found doing something it
should not is revoked: it is no longer offered, it can no longer be opened from
the dashboard, and owners are asked to remove it.

## Removing it

**Remove** under **Your add-ons** removes the app and its settings.
Uninstalling Glasshouse removes every add-on, or `tvwebctl remove-addons` does
over SSH.

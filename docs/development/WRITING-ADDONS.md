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
- an `appinfo.json` that names an `icon` (webOS installs an app without one but
  never lists or opens it);
- an `addon.json` beside `appinfo.json`, below;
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
  Glasshouse serves level 1. An add-on for a newer level is not offered to a
  Glasshouse too old for it.
- `settings`: options the owner sets on the dashboard. They are written as a
  [launcher's settings](WRITING-LAUNCHERS.md#settings) are: `toggle`, `select`,
  `number` or `text`, each with a `key`, a `label` (text, or translations by
  language code with English required) and an optional `help` and `default`.
  Up to 30 are shown. Anything on the TV can read them, so do not ask for
  passwords or other secrets this way.
- `actions`: up to 10 ways to open the add-on, each an `id` (lowercase letters,
  digits and `-`, starting with a letter) and a `label`. The dashboard shows
  each as a button beside **Open**, and the Remote tab offers each as a
  choice for a remote button. The add-on is opened with
  `{ "action": "<id>" }` as its launch parameters.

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
| `screen` | Readings of what is on the screen | Read what is on the screen |

No route needs `screen` yet; it is there for the first one that will.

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
level 1. They will be kept as they are for as long as Glasshouse serves level
1; anything else Glasshouse answers can change in any release. Requests from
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
| `rcu` | A remote key: `up`, `down`, `left`, `right`, `ok`, `back`, `home` or `settings` |
| `keyboardKey` | `enter` or `backspace` |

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

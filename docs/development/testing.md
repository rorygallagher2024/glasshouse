# Testing and CI

This runs the checks GitHub runs on a pull request, apart from Home Assistant's and the package build:

```bash
scripts/check-all.sh
```

Commit first: one check reads the committed files. `--quick` leaves out the two slowest.

## Running part of it

| To run | Command |
| :-- | :-- |
| **All the unit tests** | `node test/run-all.js` |
| **Some of them**, by words in their file names | `node test/run-all.js home luna` |
| **Live IPTV pause**, with curl and loopback sockets | `node test/run-all.js home-iptv test-iptv.js iptv-timeshift backup-parts` |
| **Dreambox and OpenWebif reads**, with curl and loopback sockets | `node test/run-all.js iptv-dmm iptv-enigma2` |
| **Tools** screenshot navigation and downloads | `node test/test-screenshots-ui.js` |
| **Audio path**, including TVs that report only the selected output | `node test/test-audio-detection-ui.js` |
| **Metrics Overview** graphs and missing samples | `node test/test-metrics-overview.js` |
| **[Home benchmark](performance.md#measure-from-a-computer) tests, without a TV** | `python3 -B test/test_benchmark_home.py` |
| **The slowest ones, listed** | `node test/run-all.js --times` |
| **The dashboards in a browser** | `node scripts/check-dashboards.js` |
| **One group of those** | `CHECK_JOB=home node scripts/check-dashboards.js` (or `tabs`, `motion`) |
| **As if on a slow computer** | `CPU_SLOWDOWN=4 node scripts/check-dashboards.js` |

The remote view check tests taps between the arrows, the centre OK button and holding a button to repeat it.

The `home` group includes preloading Home and waking it after the screen saver. These checks advance the browser clock to cover several minutes of inactivity.

The volume display browser check covers the pill and both dial positions, including half steps, rounding, mute, the ends of the scale and the three colours on the Appearance tab.

The dashboard checks cover Home Assistant setup shortcuts, connection errors and MQTT discovery. Run them with `CHECK_JOB=tabs node scripts/check-dashboards.js`.

The dashboard checks cover switching between LG’s input list and Glasshouse Input bar.

The dashboard checks verify that refreshing the launcher gallery preserves focus and the preview image, and that the No Signal gallery marks one screen as selected.

The dashboard checks cover the Settings panel preview, including the order of visible controls and the highlight when a control has keyboard focus.

The Picture tests cover comparisons with LG’s defaults and the saved levels shown on profile cards. Run `node test/test-picture-reset-ui.js` and `node test/test-saved-pictures.js` to check them separately.

??? note "What some of them need installed"

    The browser checks cover opening Connections and choosing a No Signal screen under Inputs. To install the browser:

    ```bash
    npm install --no-save playwright && npx playwright install chromium
    ```

    The Home Assistant check, with Python 3.13:

    ```bash
    pip install homeassistant
    ./scripts/check-ha-discovery.py
    ```

    The documentation build is in [Contributing](../CONTRIBUTING.md#previewing-documentation-locally).

## What GitHub runs

| Workflow | What it checks | When |
| :-- | :-- | :-- |
| [`checks.yml`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/checks.yml) | Code rules, types, translations, entity stability against upstream release tags, the unit tests, the package, and that older versions can update to this one | Every pull request |
| [`dashboards.yml`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/dashboards.yml) | Every tab and Glasshouse Home, in a real browser against a pretend TV | When the server or its pages change |
| [`home-assistant.yml`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/home-assistant.yml) | Every entity, with Home Assistant's own code | When the server changes, and weekly |
| [`docs.yml`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/docs.yml) | This site and its links | When the docs change |

The IPTV test serves a local radio title and checks that repeated reads of the playing station make no further stream requests.

The TV & Radio browser check searches for a different channel and checks that the current programme stays visible above the results. It also filters Settings to Radio and checks that All brings the sources back. In Manage channels it checks that quality filters carry over between TV groups, clear when switching between TV and radio, and that a pending search cannot replace a newly opened group.

The unit tests run on Node 0.10, 0.12, 8, 16, 20 and 24, as TVs come with very different versions.

The browser checks include the [Privacy overview](details/testing.md#privacy-overview) and its shortcuts with voice recognition left on, plus the ad blocker comparison under Advanced.

The Server tab browser check covers the debugger firewall and listener status and both states of the optional fullscreen transition on a simulated TV. It checks the compatibility report locally without opening GitHub.

Run `node scripts/gen-remote-keys-doc.js --check` to verify the [remote key table](remote-keys.md), including the MR18 restriction on STB Power.

The Home IPTV browser check covers the programme guide at all three text sizes in both layouts.

The [Remote diagram check](details/testing.md#remote-diagram) checks the handset shapes and generic fallback, changes a mapping and checks the same button in the list.

## Writing a test

* [Contributing](../CONTRIBUTING.md#tests) has the rules, such as waiting for a thing and not a time.
* Tests run on Node 0.10 too, which has no `execSync`, `spawnSync` or `fs.mkdtempSync`.
* A browser check goes in the group it shares state with, or the shortest one.
* [The tests in detail](details/testing.md) says what each one covers. Add yours there.

## A pretend TV on your computer {#local-tv-emulation}

This runs the web dashboard, the TV app and Glasshouse Home without a TV:

```bash
npm run emulate
```

The emulator also prints a **Dashboard components** link at `/assets/components.html`.
Try the [dashboard controls](dashboard-design.md) in both themes without changing TV settings.
Restart after editing `scripts/dashboard-components.html`. The page stays out of the TV package.

To choose the model and more:

```bash
node scripts/emulate-tv.js --model b8 --home on --open
```

| Option | Choices |
| :-- | :-- |
| `--model` | `c2` (webOS 9.2), `b8` (4.4), `c3` (10.3), `cx` (5.6), `c1` (6.5) |
| `--webos` | Another version, such as `6.5.3` |
| `--home` | `on` or `off` |
| `--port` | `8080` unless you change it |

Switching Glasshouse Home on or off inside it does nothing.

## Measuring Glasshouse Home on a TV

This presses keys on the TV and reports how smoothly Home drew each frame:

```bash
scripts/tv.sh 192.168.1.131 frames scroll
```

| Scenario | What it does |
| :-- | :-- |
| `scroll` | Goes along the Apps row and back |
| `steps` | Moves one tile a second |
| `rows` | Moves down and up between rows |
| `recents` | Opens, scrolls and closes Recent apps |
| `scenarios` | Runs those four in turn |
| `return` | Opens the web browser, then comes back to Home |
| `cold` | Loads Home from nothing |
| `snow` | Times each part of Home's snow |

In the results, `over33` is how many frames took too long, and `worst` is the longest in milliseconds. [Measuring Home in detail](details/testing.md#measuring-glasshouse-home-on-a-tv) explains the rest.

The [Home performance baseline](performance.md) has results to compare with, and the longer benchmarks.

If Home doesn't open, look in `tvweb.log` for `home: wake skipped` or `home: open timeout`.

### IPTV pause on a TV

On webOS 4 and a newer TV, check both pause modes with a supported MPEG-TS
channel and a writable USB stick. Compare the paused picture with the first
picture after Play, including Play during on-demand startup. Check tap and
hold seeks, the position shown in the banner, and the Back and Stop actions.
For **On demand**, verify that the provider sees one connection, a jump to
live keeps the buffer, and ending the recording, confirming a channel change
or closing the player clears it. For **Always**, start another channel from
the dashboard while the first is recording and check that the new recording
survives the old player's exit. With two sound tracks, use **Green** while
paused, rewound and at live inside the recording. Check that the selected
sound plays from the same picture and that a paused switch stays paused.
Verify that both tracks remain in the list and the retained buffer survives
each switch. For **On demand**, check that **Stop** returns to the live relay
with the selected track. For Tvheadend pass, check that Pause starts with the
first track and **Green** offers the choice in the recording.

With teletext and DVB pages, check **Blue** after Pause, rewind, a sound switch
and return to live. On Linux, `node scripts/benchmark-timeshift-subs.js` uses
loopback and curl to report RSS and CPU ticks with the tap off, listing tracks
and forwarding subtitles.

## Releases

Install `ziglang==0.14.1` with pip and run `npm ci` before `python3 scripts/build-ipk.py`. The package build uses `native/tvbuild.py` to cross-compile the static ARM helper `bin/cecvolume`. The webOS 11 key filter is built by `native/keyfilter/build.py` into `server/bin/libglasshouse-keys.so`, included by source deploys and the package. To build either separately, run `python3 native/cecvolume/build.py` or `python3 native/keyfilter/build.py`; `python3 native/keyfilter/build.py --check` verifies the committed library.

`bin/homerelay`, `bin/standin` and `bin/libglasshouse-keys.so` are committed in `server/bin/`, so `deploy.sh`, updates from the dashboard and the package include them. After a change in `native/homerelay/`, `native/standin/` or `native/tvbuild.py`, run that folder's `build.py`; after a change in `native/keyfilter/`, run `python3 native/keyfilter/build.py`. Commit the results. CI fails when a committed binary differs from its source.

Terser removes comments
and extra spaces from the package's `tvweb.js` (keeping `TVWEB_VERSION` on
line 1 via `format.preamble` so source maps stay aligned) and `lib/*.js`,
escapes non-ASCII characters so the TV can keep the source in less memory, and
compacts `assets/i18n/*.json` by replacing `"from"` strings with `"h"` hashes.
The build checks that the result is ES5 and keeps function names. To look up a
stack trace from a TV, use the source maps for its version:
`server-maps-v<version>.tar.gz` on the release, or `dist/server-maps/` after
building the same revision. They stay off the TV. Releases also attach
`glasshouse-server-<version>.tar.gz` and `glasshouse-server-<version>.json` so
non-Homebrew-Channel self-updates install the compacted server bundle and fall
back to the source tarball if missing or mismatched. To try the same formatting
over SSH, run `server/deploy.sh --compact <tv-ip>` (or
`GLASSHOUSE_COMPACT=1 server/deploy.sh <tv-ip>`) after `npm ci`. A normal
deployment puts the original files back.

Publishing a release runs [`homebrew-channel.yml`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/homebrew-channel.yml), which checks
that the tag matches `TVWEB_VERSION`, verifies the release notes have a plain
summary above `## Details`, builds the `.ipk` in a read-only job, and then in a
separate publish job generates GitHub build provenance attestations, attaches
the package, the compacted server bundle and its manifest, its source maps and
the Homebrew Channel manifest to the release, and records the package's sha256
in the manifest.

A release's notes open with a short summary for people using Glasshouse, one
to three plain lines, then a `## Details` heading with the full notes and their
pull requests. The Server tab, the TV app and Home Assistant's update entity
show only the summary, so it leaves out changes to the docs and the code
that people using it would not notice. Releases before 0.91 have no summary,
and show none.

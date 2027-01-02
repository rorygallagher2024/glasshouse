# Working conventions

## Never push to main

Branch, push the branch and open a PR, "commit and push" included. Push to an
existing PR's branch rather than opening a second PR for the same work. The
maintainer merges.

## Draft until ready

Keep a PR in draft until it meets every rule in docs/CONTRIBUTING.md's "Rules
for a pull request" that applies: tried on a real TV with the result under
Testing, checks passing, translated, docs updated. Follow its "Guidelines" too,
and say why where a PR departs from one.

## Docs move with the change

Update the docs that describe a change in the same PR, before pushing:

- CI or `scripts/`: docs/development/testing.md. What a test covers:
  docs/development/details/testing.md. Its links into
  `.github/workflows/*.yml` name line ranges: check them when a workflow
  changes.
- What the dashboards show or do: that tab's page in docs/dashboard/, and its
  screenshot once released. Keep that page short. Limits, defaults, fallbacks
  and special cases go in the feature's page in docs/development/details/,
  where it has one.
- What the server changes on the TV: docs/development/details/tv-changes.md,
  and docs/TV-CHANGES.md, which sums it up, for a new kind of change.
- What contributors must do differently: docs/CONTRIBUTING.md.
- How LG's software works: docs/development/TV-RESEARCH.md (index) and the
  topic files under docs/development/tv-research/.

# Code map

The server runs on the TV under Node 0.12 (0.10 on webOS 2), so it and the
pages the TV's browser shows are strict ES5 (`scripts/check-es5.py`). Only
`ui.html` and `assets/ui/`, which run on a phone or computer, may use modern
JavaScript.

- `server/tvweb.js`: entry point, config, wiring, the MQTT bridge
  (`setupHomeAssistant`) and the heartbeat.
- `server/lib/routes.js`: every HTTP route, auth, first-run setup, serving
  the dashboard (`loadUI` inlines `assets/ui/`).
- `server/lib/`, one concern each: `telemetry` (stats, hardware), `controls`
  (power, volume, inputs), `ha` (Home Assistant entities), `topics`, `mqtt`,
  `mqtt-state` and `state` (live state), `luna` (luna-send calls and
  subscriptions), `children` (the turn each child process waits for),
  `notifications`, `privacy` (consent, ad blocking), `soundsystem` (which network soundbar is the TV's), `devtools` (the web app
  debugger), `oled` (panel care, service menu), `homescreen` and `homescreen-webos9` (LG's Home layout),
  `home` (Glasshouse Home), `homeinput` and `iptvstart` (the TV starting on it or on Glasshouse IPTV), `iptvreturn` (an app that closes going back to an IPTV channel), `home-launcher` (an owner's own launcher),
  `lgsettings` (LG's settings as rows), `mutedim` (panel brightness lowered while muted), `game`, `apps` (tiles, uninstall, saved pages), `browsers`,
  `installer` and `repo` (.ipk installs, the Homebrew Channel catalog),
  `services`, `appvpn` (each app's VPN, through the separate GlassTunnel app),
  `appdns` (an app's own DNS servers) and `doh` (DNS over HTTPS for
  it), `screensavers`, `idlesaver` (LG's idle screen saver), `updater` and `fetch` (self-update), `piccap`,
  `say` (server strings), `names` (raw values as display strings and Prometheus
  labels), `util`.
- `server/assets/ui.html`: the web dashboard's markup; its CSS and scripts are
  in `server/assets/ui/`, one per tab or concern.
- `server/assets/dashboard.html`, `setup.html`, `setup-phone.html`: the TV
  app's pages; `dashboard-app/` is the app. `home.html` and `home-app/` are
  Glasshouse Home.
- `server/assets/i18n/`: translations. `server/assets/screensavers/`: one
  folder per screen saver, with a `saver.json`. `server/screensavers/` is an
  example installed into the TV's folder for added ones.
- `server/tvwebctl`, `server/50-tvweb.sh`: start, stop, watchdog, boot hook.
  `server/deploy.sh` installs over SSH; its `FILES` list must name every file
  the server needs.
- `hbc/` and `scripts/build-ipk.py`: the Homebrew Channel package.
- `test/`: `node test/run-all.js` runs every `test-*.js`. Fixtures are real
  stats from a B8 (webOS 4), a CX (webOS 5), a G4 and a C4 (webOS 9).

Before pushing, run `scripts/check-all.sh`, which runs all of CI's checks. One
at a time: `node test/run-all.js`, `npx tsc`, `node scripts/check-upgrade.js`,
and `scripts/check-es5.py`, `check-module-calls.py`, `check-ui-ids.py`,
`check-strings.py`, `check-screensavers.py`, `check-drift.py`,
`check-entity-stability.py` and
`check-entities.py --stats test/fixtures/stats-b8-webos4.json`. Type a module
passed to another through init() as `/** @type {typeof import('./x')} */`, so
check-module-calls.py follows it.

Tests follow "Tests" in docs/CONTRIBUTING.md: wait for events, not fixed times;
take timings and commands through `init`; keep a new test under a second.

When forwarding auth headers, tokens or query parameters onto a derived or
redirected URL, verify same-origin (scheme, hostname and effective port), keep
redirects same-origin while carrying them, and add cross-origin regression
tests.

# Working with a TV

`scripts/tv.sh <address> version|app|luna|log|capture` covers the usual looks
at a rooted TV over SSH; run it bare for usage.

- `luna-send` prints nothing over SSH without a terminal: use `ssh -tt`, as
  tv.sh does, and strip the carriage returns.
- Glasshouse lives in `/var/lib/tvweb`: log `tvweb.log`, settings
  `config.json`. `server/deploy.sh <address>` installs a branch.
- Where `config.json` sets `host` to `127.0.0.1`, reach the dashboard through
  `ssh -L 18080:127.0.0.1:8080 root@<address>`.
- The app in front is empty while a Home screen is, and names the input
  (`com.webos.app.hdmi2`) while one is. An HDMI input shows another device's
  screen: capture it only when asked. Protected video captures black.
- Screen capture is `com.webos.service.capture/executeOneShot` on webOS 9 (a
  C2) and `com.webos.service.tv.capture` on webOS 4 (a B8); tv.sh tries both.

For background, read the doc for the area, not README.md:
docs/IMPLEMENTATION.md (platform quirks, how each subsystem works),
docs/development/details/ (exactly how a feature behaves, which the pages in
docs/dashboard/ only sum up; where it and the code disagree, the code is
right),
docs/HOME-ASSISTANT.md and docs/HOME-ASSISTANT-ENTITIES.md,
docs/development/details/tv-changes.md,
docs/development/tv-specs/index.md (tested TVs' hardware),
docs/development/TV-RESEARCH.md (index to topic files under
docs/development/tv-research/; read the matching topic before investigating
LG's software, and add findings there), docs/ACR.md, docs/SECURITY.md and docs/STRINGS.md.

# Writing conventions

For commit messages, PR descriptions, release notes, README and docs.

## Keep it short

Say what changed and why, then stop. Length follows the size of the change,
not the effort: a one-line fix gets one line, a PR description a paragraph or
two.

## PR descriptions: summary first

Use the headings in `.github/pull_request_template.md`, and fill in
**Testing** on every PR, saying so if it wasn't tried on a TV.
`gh pr create --body` leaves the template out, so copy the headings in. Where a
change shows on a screen, attach the screenshots the template asks for.

Open with a plain summary of what changes for people using Glasshouse, readable
by someone who hasn't seen the code: short sentences or a few bullets, no file
names, function names or PR numbers. Code changes, related PRs, config keys and
what was left out go under `## Technical details` after it. A small change can
skip the heading.

## Release notes

`server/lib/updater.js` (`releaseSummary`) shows only the text above an exact
`## Details` heading, up to 600 characters, on the Server tab, the TV app and
Home Assistant's update entity. Open with 1–3 plain sentences for users, with
no headings or bullets, leaving out refactors and doc changes. Then `## Details`
on its own line, with the bullets, PR numbers and any `###` subheadings.

## Don't narrate the work

No process commentary: what was tried, ruled out or a false alarm. A check that
found nothing isn't a finding. Record decisions and their reasons, not the
route to them.

The exception is a PR's **Testing** section (docs/CONTRIBUTING.md): the TV and
webOS version tried, what was done and seen, and what wasn't tested, as brief
facts. Where the change shows on a screen (dashboard, TV app, Glasshouse Home,
the TV's own screen), include a screenshot. `scripts/tv.sh <tv> capture
<out.jpg>` takes one from the TV; on webOS 4 it includes the HDMI picture,
which webOS 5 and later capture black.

## Third person in PRs, commits and release notes

They are project artefacts, not messages. Never "you", "your TV" or "as you
asked": write "the TV", "the panel switch". The README and docs may say "you".

## No filler structure

No headings, tables or bullets on a short change (`## Technical details` is
for larger PRs). Tables only for real matrices, such as a compatibility list.
Don't list what didn't change.

## Comments in code

Explain why where a reader would otherwise wonder or get it wrong: a platform
quirk, an ordering constraint, a value that looks wrong but isn't. Don't
restate the code. Keep the measured facts behind a decision (a value, a
version, a threshold), not the story.

## webOS versions

Name a webOS version as the TV reports it (`/etc/issue`, the dashboard): webOS
4.4, webOS 9, webOS 10. LG's year names (webOS 22 to 26) are the major version
plus 15; give one only in brackets, as "LG's webOS 25", where an owner would
look for it. A model year is not a webOS version: the C2 runs 9.2. Table:
docs/tested-tvs.md#webos-version-numbers.

## Names in code

Name functions, and anything used beyond a few lines, for what they do:
`readTrimmed`, `sendCommand`, not `rd` or `c`, as such names are read away from
their definition and must be searchable. Short names are fine for locals used
within a few lines, and for the dashboards' `q()` and `t()`.

# Strings on the dashboards

Dashboard text is keyed for translation: `data-t` in markup,
`t('key', 'English', {vars})` in script. docs/STRINGS.md has the rules, which
`scripts/check-strings.py` checks. New text in a part listed in that script's
`CONVERTED` needs a key.

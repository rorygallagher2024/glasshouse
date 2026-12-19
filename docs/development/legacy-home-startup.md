# Opt-in Home startup fallback for legacy webOS

Some webOS 3 firmware has no `general.homeAutoLaunch` setting and uses `com.webos.settingsservice` rather than `com.webos.service.settings`. Its boot log records the first foreground input under `Controller`, rather than `BootSequencer`. The normal Home boot-opening path therefore cannot establish the owner's auto-launch choice on that firmware.

The optional helper under `scripts/legacy-home-startup/` opens Glasshouse Home once during a cold start. The same opt-in flag supplies the missing auto-launch preference to the existing standby-wake handler. It is a manual compatibility workaround pending integration with the normal Home startup policy. It adds no dashboard setting and is not installed by `deploy.sh` or the Homebrew Channel package.

## Installation and removal

Install only on a rooted webOS 3 device with Glasshouse Home already enabled. Keep working recovery access. From a repository checkout, copy `legacy-home-start.js` to `/var/lib/tvweb/local/legacy-home-start.js`, and `60-glasshouse-home` to `/var/lib/webosbrew/init.d/60-glasshouse-home`. The script should be root-owned, with mode 0644; the hook should be root-owned, with mode 0755. Both parent directories must be writable only by root. A custom startup hook must have no filename extension for Homebrew Channel's `run-parts`.

The helper does nothing until this opt-in flag exists:

```sh
touch /var/lib/tvweb/legacy-home-autostart-enabled
```

A read-only check queries the current startup conditions without launching Home, including when invoked outside the startup window:

```sh
/usr/bin/node /var/lib/tvweb/local/legacy-home-start.js --check
```

The log is `/var/lib/webosbrew/legacy-home-start.log`. Test a cold start without pressing Home; allow time for Homebrew Channel and Glasshouse to start. Disabling it requires only:

```sh
rm -f /var/lib/tvweb/legacy-home-autostart-enabled
```

Remove the hook and helper before uninstalling Glasshouse:

```sh
rm -f /var/lib/webosbrew/init.d/60-glasshouse-home
rm -f /var/lib/tvweb/local/legacy-home-start.js
```

The installed helper depends on Glasshouse's internal Luna transport. Recheck compatibility after an update. Its opt-in flag is intentionally outside dashboard settings and their backup: it belongs to this manually installed workaround and must not silently activate on another device during restore.

## Guards and limits

The background hook never waits for the helper. The helper has a bounded deadline, runs only within the first 180 seconds of a webOS 3 boot, requires enabled Glasshouse Home and the opt-in flag, and respects an explicitly saved auto-launch-off choice. It waits for the local server and the Home app to be ready. Existing dashboard authentication is respected for the local readiness request; tokens are not logged.

Only interactive power-on reasons are accepted. The first boot input must be recognized, the current foreground must still match it, and the boot log must show no later foreground change. Foreground is read once more immediately before a single launch attempt. A marker under `/tmp` prevents a second attempt in the same boot; a failed launch is not retried. Unknown replies fail closed. It changes no LG settings or firmware.

It cannot detect every interaction that leaves no foreground change, and a final foreground race remains possible. The standalone helper handles cold startup only. For Quick Start+/standby resume, `lib/home.js` uses the opt-in flag only on webOS 3 with enabled Home, no saved off choice, and a settings reply confirming the auto-launch key is absent. Explicit LG on/off replies still take precedence; transport failures do not enable the fallback. The existing wake handler retains its power-reason, input-change, Home-availability, and cancellation guards. Removing the flag disables this preference fallback too. The normal Glasshouse boot path may acquire support for this firmware later; remove the workaround when that happens.

## Validation

The equivalent helper parsed and its read-only check ran on a physical legacy-webOS device's older Node runtime. A cold-start log recorded a Home launch request accepted around 51 seconds into boot, with the server ready around 48 seconds. Visible automatic opening is unconfirmed: the initial observer report was withdrawn because a Home-button press may have opened the launcher. The boot log also records Home becoming foreground around 53 seconds, with no Home-button event logged at that time. That supports automatic foreground activation, but visible automatic opening still needs a controlled observation.

A later Quick Start trial resumed the same running session (uptime did not reset). The cold-start hook therefore did not rerun, and the normal wake path logged `auto launch unreadable` because this firmware lacks the newer setting. The wake fix now supplies the explicit opt-in choice to that existing handler when the settings reply confirms a missing key; it has not yet passed a controlled physical wake test. Unit tests cover the launch decision and refusal cases without running TV commands. Controlled cold-start observation, repeated boots, end-to-end startup races, and successful warm-resume opening remain unverified.

A later controlled power-off/power-on test succeeded: the observer confirmed Home opened automatically without pressing Home. Logs show a full cold start (uptime reset), server readiness around 48 seconds and Home foreground around 52 seconds. Quick Start was enabled, but this trial did not exercise standby resume. The cold-start path now has one confirmed visible test; the new standby-wake path remains pending physical validation.

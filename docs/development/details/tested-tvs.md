---
search:
  exclude: true
---

# What was confirmed on each TV

What owners reported when each TV was added to [Tested TVs](../../tested-tvs.md): which features they tried, how it was rooted and what went wrong. It is for people and agents who need to know where a feature has been seen working. Later reports are in the issues and pull requests.

| Model | webOS | Firmware | Notes |
| :-- | :-- | :-- | :-- |
| 49LF632V-ZC | 2.2.3 |  | Settings service under its older name; server on Node 0.10 |
| 55UF850T-TB | 2.2.1 | 04.05.60 | Remote button events needed a fix for Node 0.10 ([#1256](https://github.com/rorygallagher2024/glasshouse/issues/1256)) |
| 49UF850V-ZB | 2.2.3 | 04.06.25 | palmbus confirmed with 0 fallbacks ([#2103](https://github.com/rorygallagher2024/glasshouse/issues/2103)) |
| 55UH600V-ZA | 2.2.3 | 04.26.35 | PicCap withheld on webOS 2 to prevent watchdog reboot ([#746](https://github.com/rorygallagher2024/glasshouse/issues/746)); runs cleanly |
| 55EG910V-ZB | 2.2.3 | 04.06.75 | Glasshouse Home confirmed ([#1725](https://github.com/rorygallagher2024/glasshouse/issues/1725)); telnet install, dashboard, TV app and built-in screen savers checked, except the 3D ones |
| 43UH610V-ZB | 3.4.3 | 05.70.50 | No SoC temp, eMMC wear, or OLED metrics by hardware design |
| 58UH635V | 3.x | 05.70.40 | no eMMC wear reported |
| OLED65B6D-Z | 3.4.3 | 05.70.55 | Rooted with mvpd-autoroot; tracking and ads disabled; custom screen savers refused without sam restart ([#1012](https://github.com/rorygallagher2024/glasshouse/issues/1012)) |
| OLED65B7V-Z | 3.9.3 | 06.10.65 | No SoC temperature or eMMC wear readings |
| 55SJ800V-ZB | 3.9.3 | 06.10.65 | Working fine |
| 43UJ634V-ZD | 3.9.3 | 06.10.70 | Rooted with dejavuln-autoroot; tracking and ads disabled |
| 43UJ750V-ZB | 3.9.3 | 06.10.65 | Glasshouse Home, Minimal, photos, weather and the Magic Remote confirmed ([#1573](https://github.com/rorygallagher2024/glasshouse/issues/1573)) |
| OLED65C8PUA | 4.4.0 | 05.50.15 | No `getAdid` on this firmware |
| OLED65B8SLC | 4.4.3 | 05.50.70 | Everything works. Misses a few metrics found on newer versions |
| OLED65B8PUA | 4.4.3 | 05.50.70 | Rooted; SSH install, live audio, HDMI ARC and SK10Y Wi-Fi soundbar confirmed ([#1841](https://github.com/rorygallagher2024/glasshouse/issues/1841)) |
| OLED65C8PJA | 4.4.3 | 05.50.70 | Working fine; adblock and screen saver confirmed |
| 32LK6100PLB | 4.4.3 | 05.50.70 | Rooted with faultmanager; dashboard, apps and SSH confirmed |
| 55UK6300PVB | 4.4.3 | 05.50.70 | Working; the Privacy tab's consents come back on after a restart ([#1145](https://github.com/rorygallagher2024/glasshouse/issues/1145)) |
| 43LM5760PTC | 4.5 |  | Configured with panel: lcd; service and web UI confirmed |
| OLED55C9PLA | 4.9.0 | 05.30.40 | Working fine |
| OLED65C9PLA | 4.10.2 |  | Working fine |
| 50UM7300AUE | 4.10.0 |  | Working; hiding system apps did not work |
| 55UM7100PLB | 4.10.2 | 05.40.97 | Homebrew Channel, telnet install; privacy controls and preload confirmed |
| 43UM7100PLB | 4.10.2 | 05.40.97 | Homebrew Channel, telnet install; Glasshouse Home's Recommended row confirmed |
| OLED77CX6LA | 5.5.0 | 04.50.90 | OLED Care, telemetry and MQTT bridge confirmed |
| OLED77CXAUA | 5.6.0 | 04.60.65 | Rooted with faultmanager; SSH install; dashboard and telemetry |
| FDUP43CSA | 5.6.0 | 04.60.95 | Furrion outdoor TV; rooted with ManifestBro; all features switched on and working on 0.203.0 ([#3154](https://github.com/rorygallagher2024/glasshouse/issues/3154)) |
| 75UN7070PUC | 5.6.1 | 04.63.25 | Rooted with slopbro; SSH install; telemetry disabled and ad blocker confirmed |
| OLED48CXPUB | 5.6.2 | 04.64.00 | Rooted with slopbro; dashboard, telemetry and API .ipk installs |
| OLED65CXPUA | 5.6.2 | 04.64.00 | Rooted with slopbro; dashboard, telemetry and API .ipk installs; palmbus confirmed ([#1857](https://github.com/rorygallagher2024/glasshouse/issues/1857)) |
| OLED55GX6LA | 5.6.2 | 04.64.00 | MQTT bridge and screen savers confirmed |
| 43UN73003LC | 5.6.2 | 04.64.00 | Glasshouse Home opened from the Home button, and an app from it ([#931](https://github.com/rorygallagher2024/glasshouse/pull/931)) |
| OLED48CX8LC | 5.6.2 | 04.74.00 | Glasshouse Bar and the input bar confirmed ([#1506](https://github.com/rorygallagher2024/glasshouse/issues/1506), [#1507](https://github.com/rorygallagher2024/glasshouse/issues/1507)) |
| OLED55CX3LA | 5.6.2 | 04.64.00 | Glasshouse Bar confirmed; Back from an app shows LG's Home ([#1500](https://github.com/rorygallagher2024/glasshouse/issues/1500)) |
| OLED48C14LB | 6.5.3 | 03.53.45 | Rooted with slopbro; telnet install; palmbus, OLED Care, SoC temp, eMMC wear and [hardware profile](../tv-specs/c1.md) confirmed |
| OLED65C14LB | 6.5.3 | 03.53.45 | Rooted with slopbro; telnet install; TV app setup, Glasshouse Bar and the input bar confirmed |
| OLED55C17LB | 6.5.3 | 03.53.45 | HDMI 2.1 diagnostics, remote battery reporting and palmbus confirmed ([#1844](https://github.com/rorygallagher2024/glasshouse/issues/1844)) |
| OLED55C1PUB | 6.x (6.3+) | 03.53.45 | SSH install and MQTT bridge confirmed |
| OLED65C15LA | 6.5.3 | 03.53.45 | In-app updates confirmed, 0.130.0 to 0.141.1 |
| OLED55B16LA | 6.5.3 | 03.53.45 | Rooted with slopbro; telnet install; palmbus on by default, Home Assistant board and eARC soundbar confirmed ([#2142](https://github.com/rorygallagher2024/glasshouse/issues/2142)) |
| OLED55A16LA | 6.5.3 | 03.53.45 | Homebrew Channel install; dashboard, MQTT bridge and Glasshouse Home confirmed; in-app updates 0.139.0 to 0.146.2 ([#1418](https://github.com/rorygallagher2024/glasshouse/issues/1418)) |
| 50UP81006LR | 6.5.0 | 03.51.16 | Installed over telnet; in-app update confirmed |
| 43UP80006LA | 6.5.3 | 03.53.45 | MQTT bridge confirmed |
| 50NANO753PR | 6.5.3 | 03.53.45 | Rooted with slopbro; kernel 4.4.84 has no firewall, so the web app debugger stays open to the network; telnet install confirmed |
| 65NANO85APA | 6.5.3 | 03.53.45 | SSH install; web and TV dashboards, telemetry, remote navigation, volume/mute and LCD backlight verified |
| OLED55G19LA | 6.5.3 | 03.53.45 | Advertising ID reset accepted without ID change on this firmware |
| OLED48A1PUA | 6.6.0 | 03.60.96 | Rooted with ManifestBro; install, dashboard, controls and IPTV confirmed on 0.203.0; a bar sometimes showed the loading ring for about 5 s and then returned to the last app ([#3158](https://github.com/rorygallagher2024/glasshouse/issues/3158)) |
| 43SQ700S-WB | 7.0.0 | 03.07.00 | Smart Monitor; Glasshouse Bar confirmed ([#1496](https://github.com/rorygallagher2024/glasshouse/issues/1496)) |
| OLED55A26LA | 7.3.0 | 03.30.14 | Input bar confirmed ([#1508](https://github.com/rorygallagher2024/glasshouse/issues/1508)); palmbus confirmed ([#1873](https://github.com/rorygallagher2024/glasshouse/issues/1873)) |
| OLED65C2PSC | 7.3.1 | 03.33.65 | palmbus works; audio output switched from HDMI ARC to TV Speakers when enabled, before `audio/master/*` went through luna-send ([#1874](https://github.com/rorygallagher2024/glasshouse/issues/1874)) |
| OLED65G29LA | 7.4.0 | 04.40.90 | Confirmed working |
| 55QNED826QB | 7.6.0 | 04.60.90 | Installed over SSH; MQTT bridge confirmed |
| 50QNED80UQA | 7.6.0 | 04.60.85 | Rooted with slopbro; SSH install; telemetry disabled and ad blocker confirmed |
| 65UQ801C0SB | 7.6.0 | 04.60.90 | Rooted with slopbro; SSH install; Glasshouse Home confirmed |
| 50UQ8050PSB | 7.6.0 | 04.60.90 | Glasshouse Bar and the input bar confirmed ([#1503](https://github.com/rorygallagher2024/glasshouse/issues/1503), [#1504](https://github.com/rorygallagher2024/glasshouse/issues/1504)) |
| 43UQ7500PSF | 7.6.0 | 04.60.92 | Rooted with flipperbro; webOS TV Lite; dashboard, privacy, ad blocker (Ads & telemetry), services, preload, remote keys and standalone Glasshouse Home confirmed ([#1982](https://github.com/rorygallagher2024/glasshouse/pull/1982), [#1983](https://github.com/rorygallagher2024/glasshouse/issues/1983)); kernel has no ip_tables |
| 55NANO763QA | 7.6.0 | 04.60.85 | palmbus caused audio cutout and Glasshouse freeze on `audio/master/getVolume`, which now goes through luna-send ([#2088](https://github.com/rorygallagher2024/glasshouse/issues/2088)) |
| 55NANO816QA | 7.6.0 | 04.60.92 | palmbus confirmed with the `audio/master/*` bypass; four calls moved to luna-send ([#2187](https://github.com/rorygallagher2024/glasshouse/issues/2187)) |
| OLED42C3PUA | 8.3.1 | 03.33.25 | First webOS 8 report |
| OLED77G3PUA | 8.4.0 | 13.40.76 | Glasshouse Bar confirmed; Glasshouse Home not taken as Home ([#1493](https://github.com/rorygallagher2024/glasshouse/issues/1493)) |
| OLED42C24LA | 9.2.2 | 23.25.55 | Rooted with jsbro-autoroot |
| OLED55C4PUA | 9.2.0 | 23.20.35 | Rooted with faultmanager; SSH install; no internet access |
| OLED55B46LA | 9.24.8 | 23.23.30 | Installed over telnet |
| OLED55G42LW | 10 | 33.31.68 | Rooted with slopbro, not the Homebrew Channel |
| OLED55B3PSA | 10.x | 33.31.75 | Rooted with SlopBro; Glasshouse Home daily for a month ([#1505](https://github.com/rorygallagher2024/glasshouse/issues/1505)); still rooted and working after LG's update to 11.2.0, 43.22.73 ([#2605](https://github.com/rorygallagher2024/glasshouse/issues/2605)) |
| OLED65C54LA | 10.1.0 | 33.11.35 | palmbus broke audio on HDMI ARC and internal speakers after ~5 min ([#1868](https://github.com/rorygallagher2024/glasshouse/issues/1868)) |
| OLED55C41LA | 10.2.0 | 33.21.85 | OLED Care, remote keys, privacy controls and screen saver confirmed |
| 50UT81006LA | 10.2.1 | 33.22.56 | Partial: blocking works; some settings reported not to apply |
| OLED55C31LA | 10.2.2 | 33.22.80 | Installed over SSH; in-app updates confirmed |
| OLED55CS6LA | 10.2.2 | 33.22.80 | palmbus confirmed over 24 h ([#1871](https://github.com/rorygallagher2024/glasshouse/issues/1871)) |
| OLED65G59LS | 10.3.0 | 33.30.92 | Glasshouse 0.162.0 running for a week; Glasshouse Home, MQTT bridge, ad blocker and Clock screen saver confirmed ([#1801](https://github.com/rorygallagher2024/glasshouse/issues/1801)) |
| OLED65CSPSA | 10.3.0 | 33.31.20 | Reported working |
| OLED65C41LA | 10.3.0 | 33.31.24 | Rooted with Dangbro; installed with webOS Dev Manager |
| OLED48C24LA | 10.3.0 | 33.31.24 | Rooted with DualBro / WTFBro; webOS 25 update |
| OLED42C34LA | 10.3.0 | 33.31.24 | palmbus confirmed ([#1999](https://github.com/rorygallagher2024/glasshouse/issues/1999)) |
| 43UT80006LA | 10.3.0 | 33.31.23 | webOS TV Lite; standalone Glasshouse Home and community launchers confirmed, opened by the Home button and kept after a restart; Prime Video plays |
| OLED65C3PUA | 10.3.1 | 33.31.68 | MQTT and volume control confirmed |
| OLED55C24LA | 10.3.1 | 33.31.68 | `audio/master/getVolume` over palmbus segfaulted `audiod`, dropping HDMI ARC to TV Speakers ([#1874](https://github.com/rorygallagher2024/glasshouse/issues/1874)) |
| OLED55C25LB | 10.3.1 | 33.31.68 | Reported working; screen saver confirmed |
| OLED55G2PSA | 10.3.1 | 33.31.68 | Rooted with Homebrew Channel; Glasshouse Home, telemetry, ad blocking confirmed |
| OLED65G45LW | 10.3.1 |  | Rooted with Dangbro |
| OLED77C4PSA | 10.3.1 | 33.31.68 | Rooted with Dangbro; resolution reported stuck at 1920x1081 |
| OLED48C55LA | 10.3.1 | 33.31.68 | Installed over telnet; in-app update to 0.37.2 confirmed |
| OLED77C57LA | 10.3.1 | 33.31.68 | MQTT, privacy, screen saver and web dashboard confirmed |
| OLED48C5PUA | 10.3.1 | 33.31.69 | Rooted with slopbro; dashboard, telemetry and API .ipk installs |
| 55UA73006LA | 10.3.1 | 33.31.61 | Homebrew Channel; SSH install; dashboard and telemetry confirmed |
| 65UT81006LA | 10.3.1 | 33.31.61 | palmbus confirmed ([#1999](https://github.com/rorygallagher2024/glasshouse/issues/1999)) |
| 55QNED82AUA | 10.3.1 | 33.31.61 | Rooted with slopbro; SSH install; privacy switches, Glasshouse Home confirmed |
| 50UA7500ZUA | 10.3.1 | 33.31.61 | Glasshouse Bar did not open ([#1501](https://github.com/rorygallagher2024/glasshouse/issues/1501)) |
| OLED42C26LB | 10.3.1 | 33.31.68 | Glasshouse Bar confirmed ([#1510](https://github.com/rorygallagher2024/glasshouse/issues/1510)) |
| OLED65C51LA | 10.3.1 | 33.31.68 | Glasshouse Bar confirmed; AirPlay tile cannot be hidden in it ([#1502](https://github.com/rorygallagher2024/glasshouse/issues/1502)) |
| 86UR8000AUA | 10.3.2 | 33.31.75 | Working; no firewall in its kernel, so the web app debugger stays open to the network |
| OLED65B2PUA | 10.3.2 | 33.31.75 | Rooted with Homebrew Channel; SSH install; Glasshouse Home and HDMI confirmed working after reboot |
| OLED77B46LA | 10.3.2 | 33.31.75 | Rooted with WTFBro; SSH install; Glasshouse Home, eARC audio and the input bar confirmed ([#1572](https://github.com/rorygallagher2024/glasshouse/issues/1572)) |
| 55QNED80SRA | 10.3.2 | 33.31.75 | Rooted with slopbro; SSH install; Glasshouse Home, privacy switches and app installs confirmed |
| 75QNED81SRA | 10.3.2 | 33.31.75 | Glasshouse Home, MQTT bridge, Home Assistant entities on the bar and ad blocking confirmed ([#2114](https://github.com/rorygallagher2024/glasshouse/issues/2114)) |
| 75QNED86T6A | 10.3.2 | 33.31.75 | Rooted with slopbro; SSH install; MQTT bridge confirmed; SoC temperature and eMMC wear reported; app install through the dashboard confirmed |
| 55UA75006LA | 10.3.2 | 33.31.80 | Rooted with slopbro; SSH install; Glasshouse Home and MQTT bridge confirmed; SoC temperature and eMMC wear reported |
| OLED65G5WUA | 10 | 33.30.69 | No screen saver tab; volume stuck at +10 on optical output |
| 42LX3Q6LA |, | 33.31.68 | Flex; model number has no OLED prefix |
| 43UT73006LA |, |  | Reported working |
| 43NU800BPSC | 11.0.0 | 43.02.50 | Rooted with slopbro; privacy controls confirmed |
| 85QNED84BUA | 11.0.1 | 43.11.76 | Dashboard, telemetry disabling and privacy controls confirmed |
| OLED77C6HUP | 11.1.0 | 43.11.66 | Rooted with slopbro; Homebrew Channel ([#1826](https://github.com/rorygallagher2024/glasshouse/issues/1826)) |
| OLED77C6HUP | 11.2.0 | 43.21.81 | SSH install of 0.203.0; TV app, dashboard, Metrics and System info confirmed; restart, standby, Glasshouse Home and media playback not tried ([#3156](https://github.com/rorygallagher2024/glasshouse/issues/3156)) |
| OLED77C64LA | 11.2.0 | 43.21.81 | Rooted with ManifestBro; Glasshouse 0.203.0; dashboard, Home Assistant over MQTT and remote keys, including holding a button, confirmed; nothing found that does not work |
| OLED65G2PUA | 11.2.0 | 43.22.27 | Rooted with ManifestBro; first install with `deploy.sh` from Git Bash on Windows 11, over telnet; dashboard, Metrics and System info confirmed; TV app, remote, Home Assistant and a TV restart not tried ([#3195](https://github.com/rorygallagher2024/glasshouse/issues/3195)) |
| OLED55B65LA | 11.2.0 | 43.22.53 | Installed over SSH with `deploy.sh`; dashboard and TV app tile confirmed, and the start-up hook is still there after a TV restart; no firewall; setup wizard, TV app and the dashboard's features not tried ([#3221](https://github.com/rorygallagher2024/glasshouse/issues/3221)) |
| OLED65C2PUA | 11.2.0 | 43.22.27 | Rooted with ManifestBro; first install with `deploy.sh` over telnet; dashboard and TV app tile confirmed; setup wizard, Glasshouse Home, privacy controls and a TV restart not tried ([#3217](https://github.com/rorygallagher2024/glasshouse/issues/3217)) |
| OLED65G6WUA | 11.1.0 | 43.10.69 | Rooted with slopbro; dashboard, telemetry, privacy, ad blocker, background services, Glasshouse Home, Clock screen saver, No Signal screen, remote keys, Picture/Audio, NTP, in-app update and MQTT bridge confirmed ([#1752](https://github.com/rorygallagher2024/glasshouse/issues/1752)) |
| OLED77C5PUA | 11.2.0 | 43.21.31 | Installed over SSH; dashboard, telemetry, privacy and log upload switches, ad blocker, preload (from the preload manager) and custom screen savers confirmed |
| OLED65G36LA | 11.2.0 | 43.21.71 | Rooted with DualBro; privacy, app installs and custom screen savers confirmed |
| OLED83G5WUA | 11.2.0 | 43.21.71 | Rooted with DualBro; runs with internet access blocked |
| OLED42C35LA | 11.2.0 | 43.21.71 | Working |
| OLED48C27LA | 11.2.0 | 43.21.74 | Rooted with SlopBro; SSH install; Glasshouse Home, IPTV, the input bar on the Alexa button, screen savers, privacy, ad blocker, background services and Picture confirmed on 0.196.0; Glasshouse Bar not offered for the Home button, as this `libsystemUI.so.1` (SHA-256 `c697220c…`) is not a known build |
| OLED55C61LA | 11.2.0 | 43.21.79 | Rooted with Dualbro; screen saver and remote keys confirmed |
| OLED65M59LA | 11.2.0 | 43.21.96 | Glasshouse 0.173.0 working ([#2245](https://github.com/rorygallagher2024/glasshouse/issues/2245)) |
| 55QNED72B6B | 11.2.0 | 43.21.37 | Rooted with slopbro; HBC telnet install, SSH set up afterwards; privacy, services, preload, HBC catalog and Content Store installs confirmed; kernel has no firewall; palmbus unavailable ([#1869](https://github.com/rorygallagher2024/glasshouse/issues/1869)) |
| 65MRGB87B6B | 11.2.0 | 43.21.88 | Rooted with slopbro; SSH install; dashboard, privacy, ad blocker, background services, Glasshouse Home, Clock screen saver, remote keys and NTP confirmed; kernel has no firewall ([#1721](https://github.com/rorygallagher2024/glasshouse/issues/1721)) |
| OLED65G69LS | 11.2.0 | 43.22.38 | Glasshouse 0.164.0 working; dashboard app management, Homebrew Channel and custom catalogs confirmed. HyperDRM install preview verified with the external manifest fix; no install performed ([#1909](https://github.com/rorygallagher2024/glasshouse/pull/1909)) |

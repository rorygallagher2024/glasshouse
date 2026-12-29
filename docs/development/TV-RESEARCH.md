# TV research

What has been found out about LG's webOS, dead ends included, so that nobody has to find it out twice. How Glasshouse itself works is in [Internals](../IMPLEMENTATION.md).

* **Search it before you investigate something.** It is one long page so that a single search covers it all.
* **Each heading names the TV and webOS version** the finding comes from. Other versions may differ.
* **Add what you find**, even if it led nowhere.

The notes are grouped by topic under `docs/development/tv-research/` so each area can be read on its own. Add new findings to the matching topic file.

| Topic | Covers | Sections |
| --- | --- | ---: |
| [Performance, memory and scheduling](tv-research/performance.md) | Node heap/memory, page and Home frame timings, 120 Hz compositor/browser refresh rates, process priority, cold-start timing, child process spawning and cgroups. | 11 |
| [Audio, volume and HDMI CEC](tv-research/audio-and-cec.md) | eARC/ARC, DTS/DTS:X, WOWCAST and WOW Orchestra, AV sync, Bluetooth audio, sound capture, live audio decoder state, volume bar layout, CEC devices and ARC volume. | 32 |
| [Home screen, overlays and apps](tv-research/home-and-apps.md) | Glasshouse Home takeover, LG Home layout and tile hiding, preload manager, app launches, overlays and input bars, recent apps, recommendations, search, app jails and DNS, HDMI inputs. | 63 |
| [Remote controls, key filters and voice](tv-research/remote-and-keys.md) | JavaScript, native C++ and Weston key filters, Magic Remote models, battery, wheel and pointer, USB F-keys, voice/microphone services and typing. | 33 |
| [IPTV, tuner, DRM and video playback](tv-research/media-and-iptv.md) | IPTV streams, DASH and Widevine/PlayReady DRM, radio, broadcast tuner channels and guide, live previews, WebRTC camera cards, MPEG-TS pausing and video overlays. | 18 |
| [Screen savers, display and picture settings](tv-research/screensavers-and-display.md) | Screen saver runners, timing, idle holds and panel care, No Signal screen, LG picture settings, calibration files, HDR/QMS, Hue Sync, light sensor, WebKit/Qt quirks and app draw sizes. | 25 |
| [Power, standby, boot and timers](tv-research/power-and-timers.md) | Active Standby, suspend, clocks, time zones, sleep and auto-power-off timers, Wake-on-LAN, cold boot app startup, switch-off logo, USB socket power and Energy Saving. | 23 |
| [Privacy, ad blocking, services and notifications](tv-research/privacy-and-services.md) | Consents, ACR, ad blocking and hosts layers, LG cloud uploads, regional service coverage, dynamic/blocked services, LG account sign-in, device scans, toasts and network checks. | 24 |
| [Platform internals and webOS versions](tv-research/platform-and-webos.md) | Palmbus, luna-send over SSH, Node TLS/HTTPS limits, system log, missing services/methods, Homebrew Channel packaging, webOS 2.2.3 full survey and webOS 10 to 11 upgrades. | 10 |

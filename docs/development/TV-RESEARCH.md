# TV research

What has been found out about LG's webOS, dead ends included, so that nobody has to find it out twice. How Glasshouse itself works is in [Internals](../IMPLEMENTATION.md).

* **Search all topics** in `docs/development/tv-research/` before investigating. A finding may span several topics.
* **Check the TV model and webOS version** in the heading. Other versions may differ.
* **Add findings to the matching topic**, including dead ends.

| Topic | Covers |
| --- | --- |
| [Performance, memory and scheduling](tv-research/performance.md) | Node heap/memory, page and Home frame timings, 120 Hz compositor/browser refresh rates, process priority, cold-start timing, child process spawning and cgroups. |
| [Audio, volume and HDMI CEC](tv-research/audio-and-cec.md) | eARC/ARC, DTS/DTS:X, WOWCAST and WOW Orchestra, AV sync, Bluetooth audio, sound capture, live audio decoder state, volume bar layout, CEC devices and ARC volume. |
| [Home screen, overlays and apps](tv-research/home-and-apps.md) | Glasshouse Home takeover, LG Home layout and tile hiding, preload manager, app launches, overlays and input bars, recent apps, recommendations, search, app jails and DNS, HDMI inputs. |
| [Remote controls, key filters and voice](tv-research/remote-and-keys.md) | JavaScript, native C++ and Weston key filters, Magic Remote models, battery, wheel and pointer, USB F-keys, voice/microphone services and typing. |
| [IPTV, tuner, DRM and video playback](tv-research/media-and-iptv.md) | IPTV streams, DASH and Widevine/PlayReady DRM, radio, broadcast tuner channels and guide, live previews, WebRTC camera cards, MPEG-TS pausing, network drives for recordings and video overlays. |
| [Screen savers, display and picture settings](tv-research/screensavers-and-display.md) | Screen saver runners, timing, IPTV guide idle timer, idle holds and panel care, No Signal screen, LG picture settings and what they act on, calibration files, HDR/QMS, Hue Sync, light sensor, WebKit/Qt quirks, volume and loading rings, and app draw sizes. |
| [Power, standby, boot and timers](tv-research/power-and-timers.md) | Active Standby, suspend, clocks, time zones, sleep and auto-power-off timers, Wake-on-LAN, cold boot app startup, switch-off logo, USB socket power and Energy Saving. |
| [Privacy, ad blocking, services and notifications](tv-research/privacy-and-services.md) | Consents, ACR, ad blocking and hosts layers, LG cloud uploads, regional service coverage, dynamic/blocked services, LG account sign-in, device scans, toasts, debugger firewall coverage and network checks. |
| [Platform internals and webOS versions](tv-research/platform-and-webos.md) | Palmbus, luna-send over SSH, Node TLS/HTTPS limits, system log, missing services/methods, Homebrew Channel packaging, webOS 2.2.3 full survey, webOS 10 to 11 upgrades, flash writes and temperature limits. |

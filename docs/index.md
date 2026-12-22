<p align="center"><img src="logo/glasshouse-512.png" width="112" alt="Glasshouse logo: a G whose top is a roof"></p>

# Glasshouse

**Own the glass.** Local control, customisation, privacy and smart home integration for rooted LG webOS TVs.

> [!NOTE]
>
> ## You bought the TV.
>
> **It's your TV and you should control it. You own the glass.**
>
> Designed for those who reject their network-connected home appliances being
> used as a platform for advertising, telemetry and vendor-controlled
> experiences, this project brings control, visibility and automation back to
> the device.
>
> It offers multiple ways to remove ads, withdraw from agreements and services
> designed to monetize your data, and make the TV a simpler, more streamlined
> experience — alongside a wide range of useful features, customisation and
> local smart-home integration.
>
> Glasshouse itself is local, transparent, and requires no cloud service.
> No nonsense, no data collection, no ads, no dark patterns. I don't want your data.

**Glasshouse** is a server that runs directly on a rooted LG webOS TV, providing both a live browser dashboard and a dashboard app.

Use it for remote control, app installation and removal, OLED panel care, privacy controls, service menu access, and hardware telemetry. It also includes an MQTT bridge for integrating the TV with Home Assistant and other smart-home software.

### Compatibility at a glance

* **webOS**: 2.2 through 11 (LG's webOS 26) confirmed; tested across 2015–2026 models. Other versions likely work as well. LG names its versions two ways: [webOS version numbers](tested-tvs.md#webos-version-numbers) gives both
* **Panels**: OLED (full panel wear telemetry and burn-in controls) and LCD (core dashboard, controls, and telemetry; OLED Care tab hides automatically)
* **Access**: Rooted via [Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel). Telnet or SSH. No external dependencies or internet access needed on the TV
* **Tested hardware**: 95 TVs across 61 series verified so far (LF632V, UF850T, EG910V, UH600V, UH6030, UH610V, UH635V, B6, B7, SJ80, UJ63, UJ65, UJ75, B8, C8, LK61, UK63, LM57, UM71, UM73, C9, CX, GX, UN70, UN73, A1, C1, G1, NANO75, NANO85, UP80, UP81, A2, B2, C2, G2, QNED82, UQ80, LX3, SQ700S, CS, B3, C3, G3, UR80, QNED80, B4, C4, G4, QNED86, UT73, UT81, C5, G5, UA73, UA75, C6, G6, MRGB87, NU80, QNED84). Other rooted models should work; [see full table](tested-tvs.md)

[Install](install.md){ .md-button .md-button--primary } [See the dashboard](dashboard/index.md){ .md-button }

<div id="screenshots"></div>

=== "Web dashboard"

    <p align="center">
      <a href="screenshots/dashboard.png"><img src="screenshots/dashboard.png" alt="Metrics tab: SoC temperature, system readouts, storage and Magic Remote battery, dark theme, with the screen glow on (OLED42C24LA)" width="440"></a>
      &nbsp;
      <a href="screenshots/dashboard-light.png"><img src="screenshots/dashboard-light.png" alt="Control tab: panel, source, volume, playback, sleep timer and power, light theme, with the screen glow on (OLED42C24LA)" width="440"></a>
      <br>
      <sub>Metrics and Control tabs in dark and light themes, with the <a href="dashboard/#screen-glow">screen glow</a> taking its colours from the TV, served directly from the TV with no cloud or external dependencies.</sub>
    </p>

=== "Remote"

    <p align="center">
      <a href="screenshots/control-remote.png"><img src="screenshots/control-remote.png" alt="The remote over the Control tab: power, Screen off, Input and Settings, a ring D-pad, volume, Back, Home, Mute and playback" width="560"></a>
      &nbsp;
      <a href="screenshots/control-remote-phone.png"><img src="screenshots/control-remote-phone.png" alt="The remote as a sheet on a phone" width="200"></a>
      <br>
      <sub><a href="dashboard/control/#the-remote-on-its-own">The remote</a> comes up over any tab from the Remote button, or keeps its own icon on a phone's Home Screen.</sub>
    </p>

=== "Glasshouse Home"

    <p align="center">
      <a href="screenshots/home.jpg"><img src="screenshots/home.jpg" alt="Glasshouse Home on the TV screen with apps and inputs" width="440"></a>
      &nbsp;
      <a href="screenshots/home-evening.jpg"><img src="screenshots/home-evening.jpg" alt="Glasshouse Home with an evening colour theme" width="440"></a>
      <br>
      <sub><a href="dashboard/home/">Glasshouse Home</a> replaces LG's ad-heavy launcher with a clean, instant app and input row on the TV.</sub>
    </p>

=== "TV app"

    <p align="center">
      <a href="screenshots/tv-app.png"><img src="screenshots/tv-app.png" alt="Glasshouse TV app running on the TV screen" width="680"></a>
      <br>
      <sub><a href="apps/tv-app/">The TV app</a> puts the same readings and controls on the TV screen itself, driven by the remote.</sub>
    </p>

=== "Home Assistant"

    <p align="center">
      <a href="https://github.com/user-attachments/assets/1d76b1a2-68d9-42a4-a497-b107d706b235"><img width="440" alt="Home Assistant MQTT entities" src="https://github.com/user-attachments/assets/1d76b1a2-68d9-42a4-a497-b107d706b235" /></a>
      &nbsp;
      <a href="https://github.com/user-attachments/assets/737b3106-e8a4-4c6b-ba96-b0bad130b600"><img width="440" alt="Custom dashboard leveraging MQTT data" src="https://github.com/user-attachments/assets/737b3106-e8a4-4c6b-ba96-b0bad130b600" /></a>
      <br>
      <sub>The TV arrives over <a href="HOME-ASSISTANT/">MQTT Discovery</a> as a single unified device with its controls, sensors, and remote button events.</sub>
    </p>

=== "Android app"

    <p align="center">
      <a href="screenshots/android-tvs.png"><img src="screenshots/android-tvs.png" alt="Android app showing a TV with its volume, Remote, Turn off and Open dashboard" width="280"></a>
      &nbsp;&nbsp;
      <a href="screenshots/android-dashboard.png"><img src="screenshots/android-dashboard.png" alt="Android app showing the full-screen TV dashboard" width="280"></a>
      <br>
      <sub><a href="apps/android/">Glasshouse for Android</a> keeps a list of TVs, shows which are online, wakes them with Wake-on-LAN, and opens each dashboard or remote full screen.</sub>
    </p>

=== "Pane (macOS)"

    <p align="center">
      <a href="apps/pane/"><img src="https://raw.githubusercontent.com/denisvinciguerra/pane-for-glasshouse/main/docs/screenshots/hero.png" alt="Pane macOS menu-bar remote" width="560"></a>
      <br>
      <sub><a href="apps/pane/">Pane</a> is a macOS menu-bar remote to control the TV, switch inputs, and adjust settings without opening a browser.</sub>
    </p>

=== "Pane (iOS)"

    <p align="center">
      <a href="apps/pane-ios/"><img src="https://raw.githubusercontent.com/denisvinciguerra/pane-for-glasshouse/main/docs/screenshots/iphone-remote.png" alt="Pane on an iPhone" width="220"></a>
      <br>
      <sub><a href="apps/pane-ios/">Pane for iPhone and iPad</a> brings the remote to the couch with sources, picture settings, and pinned shortcuts.</sub>
    </p>

## What it's for

This project is intended to give a rooted webOS TV a useful local control surface instead of requiring the owner to work around the TV's built-in menus, vendor services and cloud dependencies.

<div class="grid cards" markdown>

-   **[A cleaner Home screen](dashboard/home.md)**

    ---

    A replacement Home app with full control over what displays, and no ads: your own pictures or videos as the background, the remote's battery after the date, a row of [IPTV](dashboard/iptv.md) channels, a layout preset to start from, and your Home Assistant lights and switches. Or choose Glasshouse Minimal, Glasshouse Bar along the bottom of the picture, a launcher of your own, or a web page such as a Home Assistant dashboard. Reported working on webOS 3 to 7 and 9 to 11, and offered with a note on other versions.

-   **[Controlling the TV without the cloud](dashboard/control.md)**

    ---

    A remote that comes up over any tab or sits on a phone's Home Screen, with a D-pad, touchpad and keyboard, plus volume, inputs, power, sleep timer, Game Optimizer, and much more.

-   **[Watching IPTV](dashboard/iptv.md)**

    ---

    Channels from your own IPTV playlist, a satellite receiver on your network or the free Free-TV list, with a TV guide, catch-up, reminders and recording.

-   **[Picture and sound settings](dashboard/picture.md)**

    ---

    LG's picture and [sound](dashboard/audio.md) settings in one place, from white balance to AV sync, with a Reset back to LG's defaults. LG Wi-Fi soundbars can be controlled too.

-   **[Inputs and the No Signal screen](dashboard/inputs.md)**

    ---

    Rename, reorder and hide inputs, and replace LG's No Signal screen with a quieter one, your own photos, or a community design.

-   **[Seeing what the TV is configured to collect, and switching it off](dashboard/privacy.md)**

    ---

    One button to turn ads and telemetry off, including LG's content-recognition engine. Every data agreement is recorded in the app, with most of them switchable from the dashboard.

-   **[App management and debloating](dashboard/apps.md)**

    ---

    Install apps from the Homebrew Channel catalog, uninstall apps, keep LG's promotional apps off your TV, disable unnecessary background system services to free up RAM and CPU cycles, stop LG keeping apps loaded in the background that are never used, and hide non-removable built-in LG system apps from LG's Home.

-   **[Remapping the remote's buttons](dashboard/remote.md)**

    ---

    Point Netflix, Prime Video, Guide, the color keys and the TV's other shortcut buttons at any installed app, an HDMI input, Live TV, the input bar or Glasshouse Bar, or turn them off. A key can also step the screen's brightness.

-   **[Replacing the screen saver](dashboard/screen-savers.md)**

    ---

    Over 20 screensavers to choose from, including community screensavers to download, and customisable brightness settings. The picture frame turns the TV into a frame for your own photos, a folder on your NAS, or openly licensed paintings and space photography.

-   **[Integrating the TV with a smart home](HOME-ASSISTANT.md)**

    ---

    The MQTT bridge exposes the TV as a single device with its controls and telemetry, with Home Assistant support through MQTT Discovery and the same underlying interface available to other MQTT clients. An optional media player card brings power, volume, sources, apps and IPTV channels together, and button press events let your TV remote control your smart home.

-   **[Controlling your home from the TV](HOME-ASSISTANT.md#home-assistant-control-bar)**

    ---

    A remote button brings up a bar of your Home Assistant lights, thermostats, fans, blinds, locks and scenes over whatever is playing, and Glasshouse Home can show them as a row. Hold the remote's microphone button to ask Home Assistant something, such as "is the back door locked?", and its answer shows at the top of the screen, without LG's voice assistant. Home Assistant can also put a question on the screen, such as "Dim the lights for the film?", answered with the remote, and show the values you care about, such as the next bin day, beside the clock. When the doorbell rings, its camera can come up on the TV.

-   **[Seeing what the TV is actually doing](dashboard/metrics.md)**

    ---

    SoC temperature, CPU load, memory, Wi-Fi signal and throughput, storage health, watch time and much more.

-   **[OLED panel wear and burn-in protection](dashboard/oled-care.md)**

    ---

    Track panel hours, compensation cycles and the Pixel Refresher, and switch off any of the burn-in protections, including ones normally reachable only from the service menu.

-   **[Opening the service menu, and unlocking it where it is locked](dashboard/service-menu.md)**

    ---

    LG's own engineering menu, put on the TV screen from a browser which means no service remote is needed. Newer firmware shows a cut-down version of it until it is unlocked, which the dashboard can do as well.

-   **[Keeping LG's updates, and root, under your control](dashboard/advanced.md#system-updates)**

    ---

    Block the TV's own software updates, which can take root away, while apps keep updating. Glasshouse updates itself in one click, from the dashboard or from Home Assistant.

-   **[Screen time limits](dashboard/advanced.md#screen-time)**

    ---

    A daily limit, a bedtime, and limits for single apps or inputs, with a warning on screen before time runs out.

-   **[Ambient lighting](dashboard/ambient-light.md)**

    ---

    Switch [Hue Sync](huesync.md) and [PicCap](piccap.md) on and off from the dashboard or Home Assistant, and PicCap from a button on the remote too.

-   **[On the TV, a phone or a Mac](apps/tv-app.md)**

    ---

    An optional app puts the same readings and controls on the TV itself. [The Android app](apps/android.md) keeps a list of your TVs and wakes them, and [Pane](apps/pane.md), an independent community project, is a remote for Mac, iPhone and iPad.

</div>

See [Performance](performance.md) for how it compares with LG's own software.

---

## Disclaimer

**Use this software at your own risk.**

* **Root access and hardware.** This runs custom software with `root` privileges on an embedded TV OS. It is designed to be lightweight and to leave the read-only rootfs untouched, but the author accepts **no responsibility** for damage, bootloops, bricked devices, voided warranties, data loss or panel issues.
* **Power and control commands.** Reboot, power off, screen blanking and Pixel Refresher scheduling issue low-level `luna-send` calls. Understand what each does before using it.
* **Trademarks.** An independent, unofficial community project, not affiliated with or endorsed by LG Electronics. webOS is a trademark of LG Electronics.
* **Fonts.** Bundles [Outfit](https://github.com/Outfitio/Outfit-Fonts) and [Manrope](https://github.com/sharanda/manrope) under the [SIL Open Font License 1.1](https://openfontlicense.org/); licence texts ship in `server/assets/fonts/`.

## License

MIT. See [LICENSE](https://github.com/rorygallagher2024/glasshouse/blob/main/LICENSE).

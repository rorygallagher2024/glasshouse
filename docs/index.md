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

Glasshouse gives you control over how your LG TV looks, behaves and connects to the outside world. Keep the parts of webOS you like, replace the parts you don't, and switch off the things you never wanted in the first place.

Use as much or as little of Glasshouse as you like. It runs directly on your TV, with no Glasshouse account, subscription or separate server required.

<div class="grid cards" markdown>

-   **[Make Home your own](dashboard/launchers.md)**

    ---

    Tidy up LG's Home or replace it with an ad-free launcher. Choose Glasshouse Bar to open apps from a strip over live TV, [Glasshouse Home](dashboard/home.md) for a customisable layout with live previews, or Glasshouse Minimal for a simple list of apps and inputs. You can even use your Home Assistant dashboard as your Home screen.

-   **[Take back your privacy](dashboard/privacy.md)**

    ---

    Switch off screen recognition, ad tracking and usage reporting in one click. Review and withdraw consent to LG's data agreements. Block connections to advertising and telemetry servers directly on the TV.

-   **[Control the TV without the cloud](dashboard/control.md)**

    ---

    Use your phone or computer as a remote, complete with a touchpad and keyboard. The dashboard also runs [on the TV](apps/tv-app.md). Manage several TVs with [Glasshouse for Android](apps/android.md) or use [Pane](apps/pane.md), a community remote for Mac, iPhone and iPad.

-   **[Make the remote work for you](dashboard/remote.md)**

    ---

    Turn the Netflix button into a shortcut to your favourite app, use the colour keys to adjust brightness, or bring up a [strip of HDMI inputs](dashboard/inputs.md#glasshouse-input-bar) over whatever you're watching.

-   **[Bring your TV into your smart home](HOME-ASSISTANT.md)**

    ---

    Automate the TV with Home Assistant or MQTT. [Adjust the lights and blinds without leaving a film](HOME-ASSISTANT.md#home-assistant-control-bar), see who's at the door when the doorbell rings, [answer a question your automations put on screen](HOME-ASSISTANT.md#8-ask-a-question-on-the-tv), or [ask Home Assistant a question](https://www.youtube.com/watch?v=yYcizm98UXQ) using the Magic Remote.

-   **[Watch IPTV and listen to internet radio](dashboard/iptv.md)**

    ---

    Add your own playlists or connect a compatible satellite receiver on your network. Browse the TV guide, set reminders, record to USB and catch up on programmes where your provider offers an archive.

-   **[Choose how the TV behaves](dashboard/inputs.md)**

    ---

    [Open Home at power-on](dashboard/home.md#open-home-at-power-on) or stay on the last input. Rename, reorder or hide inputs, replace the No Signal screen and set [screen time limits](dashboard/advanced.md#screen-time) for individual apps or inputs.

-   **[Turn an idle TV into a picture frame](dashboard/screen-savers.md)**

    ---

    Show family photos from a network folder, paintings or space photography. Choose from built-in and downloadable screen savers and adjust their brightness.

-   **[Manage apps and remove unwanted software](dashboard/apps.md)**

    ---

    Install apps from the Homebrew Channel catalogue, keep LG's promotional apps off the TV and stop unused apps and services running in the background.

-   **[Fine-tune the picture](dashboard/picture.md), [sound](dashboard/audio.md) and [ambient lighting](dashboard/ambient-light.md)**

    ---

    Adjust white balance and audio sync, control compatible LG and Sonos soundbars, and switch Hue Sync or PicCap on and off.

-   **[See what the TV is doing](dashboard/metrics.md)**

    ---

    Match spikes in CPU or memory use to what was on screen. The process list names individual apps when the TV can identify them. Check temperature, Wi-Fi signal, storage health, and [game FPS](https://youtu.be/FdG7ClMMm_8) on supported picture modes. On OLED TVs, track [panel hours and compensation cycles](dashboard/oled-care.md).

-   **[Control firmware updates and protect root](dashboard/advanced.md#system-updates)**

    ---

    Block firmware updates that could remove root and still get app updates. Open the [service menu](dashboard/service-menu.md) without a service remote.

</div>

**Want a different look?** Prism 3D, Solstice and Meridian are official launchers you can download from the Home tab. Explore the [community catalogue](https://github.com/rorygallagher2024/glasshouse-catalog) for more launchers, screen savers and No Signal screens, or [build your own launcher](development/WRITING-LAUNCHERS.md).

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

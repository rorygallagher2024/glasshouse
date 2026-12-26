<div class="hero" markdown>

<canvas class="hero-art" aria-hidden="true"></canvas>

<img class="hero-logo" src="logo/glasshouse-512.png" width="72" alt="Glasshouse logo: a G whose top is a roof">

# Glasshouse

**Own the glass.** Local control, customisation, privacy and smart home integration for rooted LG webOS TVs.

[Install](install.md){ .md-button .md-button--primary } [See the dashboard](dashboard/index.md){ .md-button } [Compare performance](performance.md){ .md-button }

</div>

## You bought the TV.

**It's your TV and you should control it. You own the glass.**

LG’s software puts adverts, recommendations and tracking on a screen you paid for. Glasshouse gives you a say in what stays.

Glasshouse shows no ads and collects no usage data. No dark patterns. I don’t want your data.

Keep the parts of webOS you like. Replace the Home screen, input picker, quick settings or programme guide. Remove adverts, limit tracking and choose what runs in the background.

Glasshouse runs directly on the TV. Use the web dashboard on a phone or computer, open the TV app, connect Home Assistant, or just pick up the remote. There’s no Glasshouse account, subscription or separate server to run.

[Getting the most out of Glasshouse](getting-started.md) has six suggested setups and a [tour of the on-screen menus](getting-started.md#tour).

## Make your TV feel faster

On a 2018 LG B8, the [Glasshouse Input bar](dashboard/inputs.md#glasshouse-input-bar) appeared in **57 ms**. LG’s input menu took **just over three seconds**. For [quick settings](dashboard/settings-panel.md), Glasshouse opened sooner and used less memory on all three TVs tested.

### Time for quick settings to appear

<div class="menu-times" markdown>

<div class="menu-time">
  <strong>LG B8</strong>
  <span>LG</span><i aria-hidden="true" style="width:86.26%"></i><b>1,475 ms</b>
  <span>Glasshouse</span><i aria-hidden="true" style="width:2.87%"></i><b>49 ms</b>
</div>

<div class="menu-time">
  <strong>LG C1</strong>
  <span>LG</span><i aria-hidden="true" style="width:100.00%"></i><b>1,710 ms</b>
  <span>Glasshouse</span><i aria-hidden="true" style="width:27.08%"></i><b>463 ms</b>
</div>

<div class="menu-time">
  <strong>LG C2</strong>
  <span>LG</span><i aria-hidden="true" style="width:82.57%"></i><b>1,412 ms</b>
  <span>Glasshouse</span><i aria-hidden="true" style="width:1.35%"></i><b>23 ms</b>
</div>

</div>

Shorter bars mean less waiting. These are median opening times with Glasshouse Settings preloaded as usual. [See the full results](performance.md), including memory use and where LG’s software was faster.

## Compatibility at a glance

* **webOS**: 2.2 through 11 (LG's webOS 26) confirmed. [Compare LG’s version numbers and year names](tested-tvs.md#webos-version-numbers).
* **Panels**: OLED and LCD. Panel readings and burn-in protections depend on the model. OLED Care is hidden on LCD TVs.
* **Access**: A rooted TV with the [Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel) and SSH or telnet for installation. Local controls work without internet access.
* **Tested hardware**: more than 110 TVs, from 2015 to 2026. [Find yours](tested-tvs.md)

<div id="screenshots"></div>

=== "Web dashboard"

    <p align="center">
      <a href="screenshots/dashboard.png"><img src="screenshots/dashboard.png" alt="Metrics tab: SoC temperature, system readouts, storage and Magic Remote battery, dark theme, with the screen glow on (OLED42C24LA)" width="440"></a>
      &nbsp;
      <a href="screenshots/dashboard-light.png"><img src="screenshots/dashboard-light.png" alt="Control tab: panel, source, volume, playback, sleep timer and power, light theme, with the screen glow on (OLED42C24LA)" width="440"></a>
      <br>
      <sub>Metrics and Control tabs in dark and light themes, with the <a href="dashboard/#screen-glow">screen glow</a> taking its colours from the TV, served directly from the TV with no cloud or external dependencies.</sub>
    </p>

=== "Privacy"

    [![Privacy overview with all four categories off](screenshots/privacy-overview.png)](dashboard/privacy.md)

    Select a category to open its [privacy controls](dashboard/privacy.md).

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

<div class="grid cards" markdown>

-   **[Make Home your own](dashboard/launchers.md)**

    ---

    Tidy up LG’s Home or replace it. Open apps over live TV with Glasshouse Bar, choose [Glasshouse Home](dashboard/home/index.md) for live previews and widgets, or keep it simple with Glasshouse Minimal. You can even use your Home Assistant dashboard as Home.

-   **[Take back your privacy](dashboard/privacy.md)**

    ---

    Switch off screen recognition, ad tracking and usage reporting in one click. Review and withdraw consent to LG's data agreements. Block connections to advertising and telemetry servers directly on the TV.

-   **[Control the TV without the cloud](dashboard/control.md)**

    ---

    Use your phone or computer as a remote, complete with a touchpad and keyboard. The dashboard also runs [on the TV](apps/tv-app.md). Manage several TVs with [Glasshouse for Android](apps/android.md) or use [Pane](apps/pane.md), a community remote for Mac, iPhone and iPad.

-   **[Make the remote work for you](dashboard/remote.md)**

    ---

    Turn the Netflix button into a shortcut to your favourite app. Switch between recent apps and inputs with the [app switcher](dashboard/remote.md#app-switcher), or put the picture and sound controls you use most in [Glasshouse Settings](dashboard/settings-panel.md).

-   **[Bring your TV into your smart home](HOME-ASSISTANT.md)**

    ---

    Automate the TV with Home Assistant or MQTT. [Adjust the lights and blinds without leaving a film](ha/control-bar.md), see who's at the door when the doorbell rings, [answer a question your automations put on screen](ha/messages.md#ask-a-question), or [ask Home Assistant a question](https://www.youtube.com/watch?v=yYcizm98UXQ) using the Magic Remote.

-   **[Bring all your TV channels together](dashboard/iptv/index.md)**

    ---

    Browse aerial, cable and satellite channels alongside IPTV and internet radio in one guide. [Combine duplicate channels](dashboard/iptv/sources.md#the-same-channel-on-two-sources) under one number. Set reminders, record IPTV to USB and catch up where your provider offers an archive.

-   **[Choose how the TV behaves](dashboard/inputs.md)**

    ---

    [Open Home at power-on](dashboard/home/startup.md#when-the-tv-is-switched-on) or stay on the last input. Choose [what happens when an app closes](dashboard/home/startup.md#when-an-app-closes), rename or hide inputs, replace the No Signal screen and set [screen time limits](dashboard/advanced.md#screen-time).

-   **[Turn an idle TV into a picture frame](dashboard/screen-savers.md)**

    ---

    Show family photos from a network folder, paintings or space photography. Choose from built-in and downloadable screen savers and adjust their brightness.

-   **[Manage apps and free up memory](dashboard/apps.md)**

    ---

    Install apps from the Homebrew Channel catalogue and keep LG’s promotional apps off the TV. See [which apps are in memory](dashboard/apps.md#background), choose which stay ready to open and stop background services you don’t use.

-   **[Fine-tune the picture](dashboard/picture.md), [sound](dashboard/audio.md) and [ambient lighting](dashboard/ambient-light.md)**

    ---

    Adjust white balance and audio sync, control compatible LG and Sonos soundbars, and switch Hue Sync or PicCap on and off.

-   **[Find out what’s slowing the TV down](dashboard/metrics.md)**

    ---

    Match spikes in CPU or memory use to what was on screen. [See which apps are using the most memory](dashboard/metrics.md#performance) when the TV can identify them. Check temperature, Wi-Fi signal, storage health and, in supported picture modes, [game FPS](https://youtu.be/FdG7ClMMm_8). On OLED TVs, track [panel hours and compensation cycles](dashboard/oled-care.md).

-   **[Control firmware updates and protect root](dashboard/advanced.md#system-updates)**

    ---

    Block firmware updates that could remove root and still get app updates. Open the [service menu](dashboard/service-menu.md) without a service remote.

</div>

**Want a different look?** Prism 3D, Solstice and Meridian are official launchers with smooth, hardware-accelerated animation on compatible TVs. Download them individually from the Home tab. Explore the [community catalogue](https://github.com/rorygallagher2024/glasshouse-catalog) for more launchers, screen savers and No Signal screens, or [build your own launcher](development/WRITING-LAUNCHERS.md).

---

## Disclaimer

**Use this software at your own risk.**

* **Root access and hardware.** This runs custom software with `root` privileges on an embedded TV OS. It is designed to be lightweight and to leave the read-only rootfs untouched, but the author accepts **no responsibility** for damage, bootloops, bricked devices, voided warranties, data loss or panel issues.
* **Power and control commands.** Reboot, power off, screen blanking and Pixel Refresher scheduling issue low-level `luna-send` calls. Understand what each does before using it.
* **Trademarks.** An independent, unofficial community project, not affiliated with or endorsed by LG Electronics. LG and webOS are trademarks of LG Electronics.
* **Privacy and licences.** The [privacy policy](privacy-policy.md), and the [licences and trademarks](licences.md) of what Glasshouse includes.

## License

MIT. See [LICENSE](https://github.com/rorygallagher2024/glasshouse/blob/main/LICENSE).

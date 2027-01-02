# The dashboard

The dashboard is a web page served by the TV itself. Open `http://<tv-address>:8080/` in any browser on the same network; it needs no internet access.

## Getting around

Picture, Audio and Game pause their regular updates while the browser tab is hidden and refresh when you return.

The tabs are down the left, or behind the menu button on a phone. The row at the top of every tab shows what the TV is doing. Click what is on screen to switch input, and press **Remote** to bring up [the remote](control.md#the-remote-on-its-own).

=== "On a computer"

    ![The top of the dashboard on a wide screen: Apple TV on screen in Dolby Vision, the volume and Remote](../screenshots/header.png)

=== "On a phone"

    ![The top of the dashboard on a phone: the menu button, the tab's name, the volume and the remote, then Apple TV in Dolby Vision at 3840×2160](../screenshots/header-phone.png)

While a radio station plays on the TV, a line under this row shows the station and the song, with **Stop**. Click the station to open [Radio](iptv/index.md).

![The line under the top of the dashboard: Stereo FM, the artist and song playing, and Stop](../screenshots/header-radio.png)

* **Search** (or press `/`) finds any setting, section or app. The star beside a result pins it to the sidebar.
* **Preferences** has the dark and light themes, the [screen glow](#screen-glow) and the language.

## Languages

Glasshouse comes in 19 languages, translated by the community.

The dashboard follows your browser's language, or the one you choose under **Preferences**. On the TV, Glasshouse follows the TV's language. To change it, open the TV app and go to **System → Settings → Language**.

![Choosing a language in the TV app](../screenshots/tv-language.png)

[Translating the dashboards](../STRINGS.md) explains how to add or improve one.

## The tabs

You see only the tabs your TV can use.

<div class="grid cards" markdown>

-   **[Control](control.md)**

    ---

    The remote, with a D-pad, touchpad, motion and keyboard, plus inputs, volume, playback, picture presets and screen off.

-   **[Metrics](metrics.md)**

    ---

    Live temperatures, processor, memory and network, with Performance history, Storage, HDMI, Watch time and System info.

</div>

### Customise

<div class="grid cards" markdown>

-   **[Appearance](appearance.md)**

    ---

    The colour and transparency of the bars and Glasshouse Settings.

-   **[Home](home/index.md)**

    ---

    Glasshouse Home, an ad-free home screen in place of LG's, or another launcher: Glasshouse Bar, Glasshouse Minimal or your own, and Home Assistant on Home.

-   **[TV & Radio](iptv/index.md)**

    ---

    M3U playlists, Xtream logins and Enigma2 satellite tuners, channel lineup, EPG guide, timeshift, PIN lock and recordings.

-   **[Inputs](inputs.md)**

    ---

    Which inputs are offered and what they are called, the input bar, and the No Signal screen.

-   **[Settings panel](settings-panel.md)**

    ---

    What the remote's Settings key opens: LG's quick settings, or Glasshouse Settings with the controls you choose.

-   **[Remote](remote.md)**

    ---

    What the remote's buttons do, pressed or held, and the pointer.

-   **[Screen savers](screen-savers.md)**

    ---

    Twenty-one screen savers in place of LG's, from a picture frame and a clock to Home Assistant readings, and community ones to install.

-   **[Apps](apps.md)**

    ---

    Install and remove apps, saved web pages, apps kept in memory, background services, and DNS for single apps.

</div>

### TV settings

<div class="grid cards" markdown>

-   **[Privacy](privacy.md)**

    ---

    Screen recognition, ad tracking, data agreements and the ad blocker.

-   **[Picture](picture.md)**

    ---

    LG's picture settings for what is on screen.

-   **[Audio](audio.md)**

    ---

    Sound settings, LG Wi-Fi soundbars, Bluetooth audio, and the formats the TV and its receiver report.

-   **[Game](game.md)**

    ---

    Live frame rate, VRR and the Game Optimizer.

-   **[OLED Care](oled-care.md)**

    ---

    Panel wear and the burn-in protections, service-menu ones included.

-   **[Ambient Light](ambient-light.md)**

    ---

    PicCap and Hue Sync, switched and set up in one place.

-   **[System](advanced.md)**

    ---

    Power and standby, screen time limits, TV updates, HDMI, front lights and the [service menu](service-menu.md).

</div>

### Glasshouse

<div class="grid cards" markdown>

-   **[Home Assistant](../HOME-ASSISTANT.md)**

    ---

    The bridge to Home Assistant or another MQTT client, the Home Assistant API and the control bar.

-   **[Server](server.md)**

    ---

    Updates, backups, the TV's name, access and Glasshouse's own settings.

-   **[Tools](tools.md)**

    ---

    The TV's system log, Glasshouse's own log and the kernel's, in one list.

</div>

The [Glasshouse apps](../apps/tv-app.md) put the same dashboard on the TV itself, on Android, and on macOS, iPhone and iPad.

## Screen glow

The top of the page can glow with the colours on the TV's screen. Switch it on under **Preferences**. Each browser has its own switch.

Only the colours leave the TV, never a picture. The glow pauses during games and while PicCap or Hue Sync is running, and protected video such as Netflix gives none.

## In both themes

=== "Dark theme"

    ![Metrics tab: SoC temperature, system readouts, storage and Magic Remote battery, dark theme, with the screen glow on (OLED42C24LA)](../screenshots/dashboard.png)

=== "Light theme"

    ![Control tab: panel, source, volume, playback, sleep timer and power, light theme, with the screen glow on (OLED42C24LA)](../screenshots/dashboard-light.png)

*Metrics and Control tabs, shown in dark and light themes, with the [screen glow](#screen-glow) taking its colours from the TV.*

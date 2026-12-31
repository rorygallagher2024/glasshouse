[![Latest release](https://img.shields.io/github/v/release/rorygallagher2024/glasshouse)](https://github.com/rorygallagher2024/glasshouse/releases/latest) [![Buy Me A Coffee](https://img.shields.io/badge/Buy%20Me%20A%20Coffee-Donate-yellow.svg)](https://buymeacoffee.com/rorygallagher2024)
<p align="center"><img src="docs/logo/glasshouse-512.png" width="128" alt="Glasshouse logo: a G whose top is a roof"></p>

# Glasshouse

**Own the glass.** Local control, customisation, privacy and smart home integration for rooted LG webOS TVs.

> [!NOTE]
>
> ## You bought the TV.
>
> **It's your TV and you should control it. You own the glass.**
>
> LG’s software puts adverts, recommendations and tracking on a screen you paid for. Glasshouse gives you a say in what stays.
>
> Glasshouse shows no ads and collects no usage data. No dark patterns. I don’t want your data.

Keep the parts of webOS you like. Replace the Home screen, input picker, quick settings or programme guide. Remove adverts, limit tracking and choose what runs in the background.

Glasshouse runs directly on the TV. Use the web dashboard on a phone or computer, open the TV app, connect Home Assistant, or just pick up the remote. There’s no Glasshouse account, subscription or separate server to run.

https://github.com/user-attachments/assets/8547263e-c6be-438c-bf39-61deded7a6a2

[Tour the on-screen menus](https://rorygallagher2024.github.io/glasshouse/getting-started/#tour) · [Compare performance with LG](https://rorygallagher2024.github.io/glasshouse/performance/)

## Compatibility at a glance

* **webOS**: 2.2 through 11 (LG's webOS 26) confirmed. [Compare LG’s version numbers and year names](https://rorygallagher2024.github.io/glasshouse/tested-tvs/#webos-version-numbers).
* **Panels**: OLED and LCD. Panel readings and burn-in protections depend on the model. OLED Care is hidden on LCD TVs.
* **Access**: A rooted TV with the [Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel) and SSH or telnet for installation. Local controls work without internet access.
* **Tested hardware**: more than 140 TV models, from 2015 to 2026. [Find yours](https://rorygallagher2024.github.io/glasshouse/tested-tvs/)

**[Read the documentation](https://rorygallagher2024.github.io/glasshouse/)** for the features, installation, Home Assistant and security.

---

## Quick start

1. Root the TV and install the [Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel).
2. **Recommended:** [Reserve the TV's IP address](https://rorygallagher2024.github.io/glasshouse/install/#keep-the-same-ip-address) in your router so the dashboard stays at the same address.
3. Clone this repository on a computer on the same network as the TV.
4. Run `./deploy.sh <tv-ip>` from the `server/` directory.
5. Open `http://<tv-ip>:8080/` in a browser.

<details>
<summary>Prefer to install with an AI agent?</summary>

After steps 1 and 2, you can use a trusted coding agent on a computer with SSH access to the TV. The agent will have root access. Replace the example IP address in this prompt with your TV's address.

> Install Glasshouse from https://github.com/rorygallagher2024/glasshouse on my rooted LG webOS TV at 192.168.1.50. Follow the installation guide and check that the dashboard opens.
>
> Check Tested TVs for my model and software versions. If there's something new to report, draft a TV compatibility report using only what you verified. Leave out private details and ask me before posting anything to GitHub.

</details>

Open **Glasshouse** on the TV to try the recommended settings or keep LG’s for now. See the [installation guide](https://rorygallagher2024.github.io/glasshouse/install/) or [choose a setup](https://rorygallagher2024.github.io/glasshouse/getting-started/) to suit how you watch.

**Tried a new model or software version?** [Share a TV compatibility report](https://github.com/rorygallagher2024/glasshouse/issues/new?template=tv-compatibility.yml). Successful installations help other owners too.

---

## Make your TV feel faster

On a 2018 LG B8, the [Glasshouse Input bar](https://rorygallagher2024.github.io/glasshouse/dashboard/inputs/#glasshouse-input-bar) appeared in **57 milliseconds**. LG’s input menu took just over three seconds. [Glasshouse Settings](https://rorygallagher2024.github.io/glasshouse/dashboard/settings-panel/) appeared sooner and used less memory than LG’s quick settings on all three TVs tested.

| TV | Menu | LG | Glasshouse |
| :-- | :-- | --: | --: |
| B8 | Inputs | 3,107 ms | **57 ms** |
| C1 | Inputs | 312 ms | **294 ms** |
| C2 | Inputs | 1,074 ms | **24 ms** |
| B8 | Settings | 1,475 ms | **49 ms** |
| C1 | Settings | 1,710 ms | **463 ms** |
| C2 | Settings | 1,412 ms | **23 ms** |

These are median times until the menu appeared, with the Glasshouse bars preloaded as usual. Switching to an HDMI source takes additional time. [See how the tests were run](https://rorygallagher2024.github.io/glasshouse/performance/), how much memory each menu used and where LG’s software was quicker.

---

## What it's for

1. **[Make Home your own](https://rorygallagher2024.github.io/glasshouse/dashboard/launchers/).** Tidy up LG’s Home or replace it. Open apps over live TV with Glasshouse Bar, choose [Glasshouse Home](https://rorygallagher2024.github.io/glasshouse/dashboard/home/) for live previews and widgets, or keep it simple with Glasshouse Minimal. You can even use your Home Assistant dashboard as Home.

2. **[Take back your privacy](https://rorygallagher2024.github.io/glasshouse/dashboard/privacy/).** Switch off screen recognition, ad tracking and usage reporting in one click. Review and withdraw consent to LG's data agreements. Block connections to advertising and telemetry servers directly on the TV.

3. **[Control the TV without the cloud](https://rorygallagher2024.github.io/glasshouse/dashboard/control/).** Use your phone or computer as a remote, complete with a touchpad and keyboard. The dashboard also runs [on the TV](https://rorygallagher2024.github.io/glasshouse/apps/tv-app/). Manage several TVs with [Glasshouse for Android](https://rorygallagher2024.github.io/glasshouse/apps/android/) or use [Pane](https://rorygallagher2024.github.io/glasshouse/apps/pane/), a community remote for Mac, iPhone and iPad.

4. **[Make the remote work for you](https://rorygallagher2024.github.io/glasshouse/dashboard/remote/).** Turn the Netflix button into a shortcut to your favourite app. Switch between recent apps and inputs with the [app switcher](https://rorygallagher2024.github.io/glasshouse/dashboard/remote/#app-switcher), or put the picture and sound controls you use most in [Glasshouse Settings](https://rorygallagher2024.github.io/glasshouse/dashboard/settings-panel/).

5. **[Bring your TV into your smart home](https://rorygallagher2024.github.io/glasshouse/HOME-ASSISTANT/).** Automate the TV with Home Assistant or MQTT. [Adjust the lights and blinds without leaving a film](https://rorygallagher2024.github.io/glasshouse/ha/control-bar/), see who's at the door when the doorbell rings, [answer a question your automations put on screen](https://rorygallagher2024.github.io/glasshouse/ha/messages/#ask-a-question), or [ask Home Assistant a question](https://www.youtube.com/watch?v=yYcizm98UXQ) using the Magic Remote.

6. **[Bring all your TV channels together](https://rorygallagher2024.github.io/glasshouse/dashboard/iptv/).** Browse aerial, cable and satellite channels alongside IPTV and internet radio in one guide. [Combine duplicate channels](https://rorygallagher2024.github.io/glasshouse/dashboard/iptv/sources/#the-same-channel-on-two-sources) under one number. Set reminders, record IPTV to USB and catch up where your provider offers an archive.

7. **[Choose how the TV behaves](https://rorygallagher2024.github.io/glasshouse/dashboard/inputs/).** [Open Home at power-on](https://rorygallagher2024.github.io/glasshouse/dashboard/home/startup/#when-the-tv-is-switched-on) or stay on the last input. Choose [what happens when an app closes](https://rorygallagher2024.github.io/glasshouse/dashboard/home/startup/#when-an-app-closes), rename or hide inputs, replace the No Signal screen and set [screen time limits](https://rorygallagher2024.github.io/glasshouse/dashboard/advanced/#screen-time).

8. **[Turn an idle TV into a picture frame](https://rorygallagher2024.github.io/glasshouse/dashboard/screen-savers/).** Show family photos from a network folder, paintings or space photography. Choose from built-in and downloadable screen savers and adjust their brightness.

9. **[Manage apps and free up memory](https://rorygallagher2024.github.io/glasshouse/dashboard/apps/).** Install apps from the Homebrew Channel catalogue and keep LG’s promotional apps off the TV. See [which apps are in memory](https://rorygallagher2024.github.io/glasshouse/dashboard/apps/#background), choose which stay ready to open and stop background services you don’t use.

10. **[Fine-tune the picture](https://rorygallagher2024.github.io/glasshouse/dashboard/picture/), [sound](https://rorygallagher2024.github.io/glasshouse/dashboard/audio/) and [ambient lighting](https://rorygallagher2024.github.io/glasshouse/dashboard/ambient-light/).** Adjust white balance and audio sync, control compatible LG and Sonos soundbars, and switch Hue Sync or PicCap on and off.

11. **[Find out what’s slowing the TV down](https://rorygallagher2024.github.io/glasshouse/dashboard/metrics/).** Match spikes in CPU or memory use to what was on screen. [See which apps are using the most memory](https://rorygallagher2024.github.io/glasshouse/dashboard/metrics/#performance) when the TV can identify them. Check temperature, Wi-Fi signal, storage health and, in supported picture modes, [game FPS](https://youtu.be/FdG7ClMMm_8). On OLED TVs, track [panel hours and compensation cycles](https://rorygallagher2024.github.io/glasshouse/dashboard/oled-care/).

12. **[Control firmware updates and protect root](https://rorygallagher2024.github.io/glasshouse/dashboard/advanced/#system-updates).** Block firmware updates that could remove root and still get app updates. Open the [service menu](https://rorygallagher2024.github.io/glasshouse/dashboard/service-menu/) without a service remote.

**Want a different look?** Prism 3D, Solstice and Meridian are official launchers with smooth, hardware-accelerated animation on compatible TVs. Download them individually from the Home tab. Explore the [community catalogue](https://github.com/rorygallagher2024/glasshouse-catalog) for more launchers, screen savers and No Signal screens, or [build your own launcher](https://rorygallagher2024.github.io/glasshouse/development/WRITING-LAUNCHERS/).

---

## Screenshots

<p align="center">
  <a href="docs/screenshots/dashboard.png"><img src="docs/screenshots/dashboard.png" alt="Metrics tab: SoC temperature, system readouts, storage and Magic Remote battery, dark theme, with the screen glow on (OLED42C24LA)" width="440"></a>
  &nbsp;
  <a href="docs/screenshots/dashboard-light.png"><img src="docs/screenshots/dashboard-light.png" alt="Control tab: panel, source, volume, playback, sleep timer and power, light theme, with the screen glow on (OLED42C24LA)" width="440"></a>
  <br>
  <sub>Metrics and Control tabs, shown in dark and light themes, with the <a href="https://rorygallagher2024.github.io/glasshouse/dashboard/#screen-glow">screen glow</a> taking its colours from the TV.</sub>
</p>

<p align="center">
  <a href="docs/screenshots/privacy-overview.png"><img src="docs/screenshots/privacy-overview.png" width="720" alt="Privacy overview with screen recognition, ad tracking, usage reports and on-screen ads switched off"></a>
  <br>
  <sub>The <a href="https://rorygallagher2024.github.io/glasshouse/dashboard/privacy/">Privacy overview</a> shows what’s still on and opens the relevant controls.</sub>
</p>

<p align="center">
  <a href="https://github.com/user-attachments/assets/e89117bb-ef8d-4141-81aa-33f46a52cb24"><img src="https://github.com/user-attachments/assets/e89117bb-ef8d-4141-81aa-33f46a52cb24" alt="Community replacement home screen 1" width="440"></a>
  &nbsp;
  <a href="https://github.com/user-attachments/assets/0fbacfc4-1096-4656-b082-2b66a578ecb2"><img src="https://github.com/user-attachments/assets/0fbacfc4-1096-4656-b082-2b66a578ecb2" alt="Community replacement home screen 2" width="440"></a>
  <br>
  <a href="https://github.com/user-attachments/assets/d37905f9-26d4-48de-9e8e-4e1baca6d288"><img src="https://github.com/user-attachments/assets/d37905f9-26d4-48de-9e8e-4e1baca6d288" alt="Community replacement home screen 3" width="440"></a>
  &nbsp;
  <a href="https://github.com/user-attachments/assets/90c9ab73-8790-4036-9c36-9b2f48670e0d"><img src="https://github.com/user-attachments/assets/90c9ab73-8790-4036-9c36-9b2f48670e0d" alt="Glasshouse Minimal replacement home screen" width="440"></a>
  <br>
  <a href="docs/screenshots/launcher-accent-meridian.jpg"><img src="docs/screenshots/launcher-accent-meridian.jpg" alt="Meridian launcher" width="440"></a>
  <br>
<sub>Examples of replacement home screens available to use in Glasshouse including the fully featured <a href="https://rorygallagher2024.github.io/glasshouse/dashboard/home/">Glasshouse Home</a>, silky smooth hardware accelerated launchers, and the extremely lightweight 'minimal' launcher.</sub>
</p>

<p align="center">
  <a href="https://github.com/user-attachments/assets/d828cf64-59b6-4a1f-8c44-cd5fb5e921cd"><img src="https://github.com/user-attachments/assets/d828cf64-59b6-4a1f-8c44-cd5fb5e921cd" alt="Glasshouse TV and Radio interface with IPTV and audio-reactive radio visuals" width="720"></a>
  <br>
  <sub>The <a href="https://rorygallagher2024.github.io/glasshouse/dashboard/iptv/">TV &amp; Radio</a> guide brings together the TV’s own channels, IPTV and internet radio. The radio screen moves to the music.</sub>
</p>

<p align="center">
  <a href="https://github.com/user-attachments/assets/af48e945-26c4-47db-b56d-abbb07f0f4fe"><img src="https://github.com/user-attachments/assets/af48e945-26c4-47db-b56d-abbb07f0f4fe" alt="Glasshouse Bar launcher displayed over live content on a TV" width="320"></a>
  <br>
  <sub><a href="https://rorygallagher2024.github.io/glasshouse/dashboard/launchers/#glasshouse-bar">Glasshouse Bar</a> overlaid on a TV, and local control via a web browser</sub>
</p>

<p align="center">
  <a href="https://github.com/user-attachments/assets/654bf57e-4006-4d48-b397-b78e117e2d3d"><img src="https://github.com/user-attachments/assets/654bf57e-4006-4d48-b397-b78e117e2d3d" alt="Home Assistant Control Bar for controlling smart home devices from the TV" width="890"></a>
  <br>
  <sub>The <a href="https://rorygallagher2024.github.io/glasshouse/ha/control-bar/">Home Assistant Control Bar</a> for controlling smart home devices from the TV.</sub>
</p>

[More screenshots](https://rorygallagher2024.github.io/glasshouse/#screenshots), including Home Assistant.

---

## Android app

[Glasshouse for Android](https://github.com/rorygallagher2024/glasshouse-android) keeps a list of TVs, shows which are online and opens each one's dashboard full screen. A TV is added by scanning any QR code on its dashboard, which carries the token as well. See the [Android app documentation](https://rorygallagher2024.github.io/glasshouse/apps/android/) for more details.

It is on [Google Play](https://play.google.com/store/apps/details?id=org.glasshouse.android), for Android 10 and later. Problems and suggestions go in the app's [issues](https://github.com/rorygallagher2024/glasshouse-android/issues).

---

## Documentation

* [Installing](https://rorygallagher2024.github.io/glasshouse/install/) and [tested TVs](https://rorygallagher2024.github.io/glasshouse/tested-tvs/)
* [Getting the most out of Glasshouse](https://rorygallagher2024.github.io/glasshouse/getting-started/) and [performance compared with LG](https://rorygallagher2024.github.io/glasshouse/performance/)
* [The dashboard](https://rorygallagher2024.github.io/glasshouse/dashboard/), tab by tab
* [Home Assistant](https://rorygallagher2024.github.io/glasshouse/HOME-ASSISTANT/), [entities](https://rorygallagher2024.github.io/glasshouse/HOME-ASSISTANT-ENTITIES/) and [remote button events](https://rorygallagher2024.github.io/glasshouse/HOME-ASSISTANT-REMOTE-BUTTONS/)
* [Updating and uninstalling](https://rorygallagher2024.github.io/glasshouse/managing/)
* [Security](https://rorygallagher2024.github.io/glasshouse/SECURITY/)
* [What it changes on the TV](https://rorygallagher2024.github.io/glasshouse/TV-CHANGES/)
* [Internals](https://rorygallagher2024.github.io/glasshouse/IMPLEMENTATION/)

The pages are built from [docs/](docs/), so they can also be read there.

---

## Security

The dashboard has **no authentication by default**, for frictionless control from any phone or browser on a trusted local network. **Never expose port 8080 directly to the internet (do not port-forward).** [Security](https://rorygallagher2024.github.io/glasshouse/SECURITY/) covers the token, closing the port to the network, and MQTT.

---

## Support the project

Glasshouse is free, open-source, and maintained in spare time alongside community contributions. If it provides value to you, donations are much appreciated and help to offset the personal cost of LLM tokens used for development and webOS research.

[![Buy Me A Coffee](https://img.shields.io/badge/Buy%20Me%20A%20Coffee-Donate-yellow.svg)](https://buymeacoffee.com/rorygallagher2024)

---

## Disclaimer

**Use this software at your own risk.**

* **Root access and hardware.** This runs custom software with `root` privileges on an embedded TV OS. It is designed to be lightweight and to leave the read-only rootfs untouched, but the author accepts **no responsibility** for damage, bootloops, bricked devices, voided warranties, data loss or panel issues.
* **Power and control commands.** Reboot, power off, screen blanking and Pixel Refresher scheduling issue low-level `luna-send` calls. Understand what each does before using it.
* **Trademarks.** An independent, unofficial community project, not affiliated with or endorsed by LG Electronics. LG and webOS are trademarks of LG Electronics.
* **Privacy and licences.** The [privacy policy](https://rorygallagher2024.github.io/glasshouse/privacy-policy/), and the [licences and trademarks](https://rorygallagher2024.github.io/glasshouse/licences/) of what Glasshouse includes.

## License

MIT. See [LICENSE](LICENSE).

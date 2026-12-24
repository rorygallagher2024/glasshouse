<p align="center"><img src="docs/logo/glasshouse-512.png" width="128" alt="Glasshouse logo: a G whose top is a roof"></p>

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

* **webOS**: 2.2 through 11 (LG's webOS 26) confirmed; tested across 2015–2026 models. Other versions likely work as well. LG names its versions two ways: [webOS version numbers](https://rorygallagher2024.github.io/glasshouse/tested-tvs/#webos-version-numbers) gives both
* **Panels**: OLED (full panel wear telemetry and burn-in controls) and LCD (core dashboard, controls, and telemetry; OLED Care tab hides automatically)
* **Access**: Rooted via [Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel). Telnet or SSH. No external dependencies or internet access needed on the TV
* **Tested hardware**: 95 TVs across 61 series verified so far (LF632V, UF850T, EG910V, UH600V, UH6030, UH610V, UH635V, B6, B7, SJ80, UJ63, UJ65, UJ75, B8, C8, LK61, UK63, LM57, UM71, UM73, C9, CX, GX, UN70, UN73, A1, C1, G1, NANO75, NANO85, UP80, UP81, A2, B2, C2, G2, QNED82, UQ80, LX3, SQ700S, CS, B3, C3, G3, UR80, QNED80, B4, C4, G4, QNED86, UT73, UT81, C5, G5, UA73, UA75, C6, G6, MRGB87, NU80, QNED84). Other rooted models should work; [see full table](https://rorygallagher2024.github.io/glasshouse/tested-tvs/)

**[Read the documentation](https://rorygallagher2024.github.io/glasshouse/)** for the features, installation, Home Assistant and security.

---

## Quick start

1. Root the TV and install the [Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel).
2. Clone this repository on a computer on the same network as the TV.
3. Run `./deploy.sh <tv-ip>` from the `server/` directory.
4. Open `http://<tv-ip>:8080/` in a browser.

That's it. The dashboard is ready to use.

The [installation guide](https://rorygallagher2024.github.io/glasshouse/install/) has the details and troubleshooting.

---

## What it's for

https://github.com/user-attachments/assets/8547263e-c6be-438c-bf39-61deded7a6a2

Glasshouse gives you control over how your LG TV looks, behaves and connects to the outside world. Keep the parts of webOS you like, replace the parts you don't, and switch off the things you never wanted in the first place.

Use as much or as little of Glasshouse as you like. It runs directly on your TV, with no Glasshouse account, subscription or separate server required.

1. **[Make Home your own](https://rorygallagher2024.github.io/glasshouse/dashboard/launchers/).** Tidy up LG's Home or replace it with an ad-free launcher. Choose Glasshouse Bar to open apps from a strip over live TV, [Glasshouse Home](https://rorygallagher2024.github.io/glasshouse/dashboard/home/) for a customisable layout with live previews, or Glasshouse Minimal for a simple list of apps and inputs. You can even use your Home Assistant dashboard as your Home screen.

2. **[Take back your privacy](https://rorygallagher2024.github.io/glasshouse/dashboard/privacy/).** Switch off screen recognition, ad tracking and usage reporting in one click. Review and withdraw consent to LG's data agreements. Block connections to advertising and telemetry servers directly on the TV.

3. **[Control the TV without the cloud](https://rorygallagher2024.github.io/glasshouse/dashboard/control/).** Use your phone or computer as a remote, complete with a touchpad and keyboard. The dashboard also runs [on the TV](https://rorygallagher2024.github.io/glasshouse/apps/tv-app/). Manage several TVs with [Glasshouse for Android](https://rorygallagher2024.github.io/glasshouse/apps/android/) or use [Pane](https://rorygallagher2024.github.io/glasshouse/apps/pane/), a community remote for Mac, iPhone and iPad.

4. **[Make the remote work for you](https://rorygallagher2024.github.io/glasshouse/dashboard/remote/).** Turn the Netflix button into a shortcut to your favourite app, use the colour keys to adjust brightness, or bring up a [strip of HDMI inputs](https://rorygallagher2024.github.io/glasshouse/dashboard/inputs/#glasshouse-input-bar) over whatever you're watching.

5. **[Bring your TV into your smart home](https://rorygallagher2024.github.io/glasshouse/HOME-ASSISTANT/).** Automate the TV with Home Assistant or MQTT. [Adjust the lights and blinds without leaving a film](https://rorygallagher2024.github.io/glasshouse/HOME-ASSISTANT/#home-assistant-control-bar), see who's at the door when the doorbell rings, [answer a question your automations put on screen](https://rorygallagher2024.github.io/glasshouse/HOME-ASSISTANT/#8-ask-a-question-on-the-tv), or [ask Home Assistant a question](https://www.youtube.com/watch?v=yYcizm98UXQ) using the Magic Remote.

6. **[Watch IPTV and listen to internet radio](https://rorygallagher2024.github.io/glasshouse/dashboard/iptv/).** Add your own playlists or connect a compatible satellite receiver on your network. Browse the TV guide, set reminders, record to USB and catch up on programmes where your provider offers an archive.

7. **[Choose how the TV behaves](https://rorygallagher2024.github.io/glasshouse/dashboard/inputs/).** [Open Home at power-on](https://rorygallagher2024.github.io/glasshouse/dashboard/home/#open-home-at-power-on) or stay on the last input. Rename, reorder or hide inputs, replace the No Signal screen and set [screen time limits](https://rorygallagher2024.github.io/glasshouse/dashboard/advanced/#screen-time) for individual apps or inputs.

8. **[Turn an idle TV into a picture frame](https://rorygallagher2024.github.io/glasshouse/dashboard/screen-savers/).** Show family photos from a network folder, paintings or space photography. Choose from built-in and downloadable screen savers and adjust their brightness.

9. **[Manage apps and remove unwanted software](https://rorygallagher2024.github.io/glasshouse/dashboard/apps/).** Install apps from the Homebrew Channel catalogue, keep LG's promotional apps off the TV and stop unused apps and services running in the background.

10. **[Fine-tune the picture](https://rorygallagher2024.github.io/glasshouse/dashboard/picture/), [sound](https://rorygallagher2024.github.io/glasshouse/dashboard/audio/) and [ambient lighting](https://rorygallagher2024.github.io/glasshouse/dashboard/ambient-light/).** Adjust white balance and audio sync, control compatible LG and Sonos soundbars, and switch Hue Sync or PicCap on and off.

11. **[See what the TV is doing](https://rorygallagher2024.github.io/glasshouse/dashboard/metrics/).** Match spikes in CPU or memory use to what was on screen. The process list names individual apps when the TV can identify them. Check temperature, Wi-Fi signal, storage health, and [game FPS](https://youtu.be/FdG7ClMMm_8) on supported picture modes. On OLED TVs, track [panel hours and compensation cycles](https://rorygallagher2024.github.io/glasshouse/dashboard/oled-care/).

12. **[Control firmware updates and protect root](https://rorygallagher2024.github.io/glasshouse/dashboard/advanced/#system-updates).** Block firmware updates that could remove root and still get app updates. Open the [service menu](https://rorygallagher2024.github.io/glasshouse/dashboard/service-menu/) without a service remote.

**Want a different look?** Prism 3D, Solstice and Meridian are official launchers you can download from the Home tab. Explore the [community catalogue](https://github.com/rorygallagher2024/glasshouse-catalog) for more launchers, screen savers and No Signal screens, or [build your own launcher](https://rorygallagher2024.github.io/glasshouse/development/WRITING-LAUNCHERS/).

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
  <sub>Glasshouse has a better <a href="https://rorygallagher2024.github.io/glasshouse/dashboard/iptv/">TV &amp; Radio</a> experience including IPTV and audio-reactive visuals for radio.</sub>
</p>

<p align="center">
  <a href="https://github.com/user-attachments/assets/af48e945-26c4-47db-b56d-abbb07f0f4fe"><img src="https://github.com/user-attachments/assets/af48e945-26c4-47db-b56d-abbb07f0f4fe" alt="Glasshouse Bar launcher displayed over live content on a TV" width="320"></a>
  <br>
  <sub><a href="https://rorygallagher2024.github.io/glasshouse/dashboard/launchers/#glasshouse-bar">Glasshouse Bar</a> overlaid on a TV, and local control via a web browser</sub>
</p>

<p align="center">
  <a href="https://github.com/user-attachments/assets/654bf57e-4006-4d48-b397-b78e117e2d3d"><img src="https://github.com/user-attachments/assets/654bf57e-4006-4d48-b397-b78e117e2d3d" alt="Home Assistant Control Bar for controlling smart home devices from the TV" width="890"></a>
  <br>
  <sub>The <a href="https://rorygallagher2024.github.io/glasshouse/HOME-ASSISTANT/#home-assistant-control-bar">Home Assistant Control Bar</a> for controlling smart home devices from the TV.</sub>
</p>

[More screenshots](https://rorygallagher2024.github.io/glasshouse/#screenshots), including Home Assistant.

---

## Android app

[Glasshouse for Android](https://github.com/rorygallagher2024/glasshouse-android) keeps a list of TVs, shows which are online and opens each one's dashboard full screen. A TV is added by scanning any QR code on its dashboard, which carries the token as well. See the [Android app documentation](https://rorygallagher2024.github.io/glasshouse/apps/android/) for more details.

It is on [Google Play](https://play.google.com/store/apps/details?id=org.glasshouse.android), for Android 10 and later. Problems and suggestions go in the app's [issues](https://github.com/rorygallagher2024/glasshouse-android/issues).

---

## Documentation

* [Installing](https://rorygallagher2024.github.io/glasshouse/install/) and [tested TVs](https://rorygallagher2024.github.io/glasshouse/tested-tvs/)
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

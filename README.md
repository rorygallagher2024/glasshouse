<p align="center"><img src="docs/logo/glasshouse-512.png" width="128" alt="Glasshouse logo: a G whose top is a roof"></p>

# Glasshouse

**Own the glass.** A dashboard, privacy controls and Home Assistant bridge for rooted LG webOS TVs.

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

https://github.com/user-attachments/assets/a1efd451-681d-4c3b-87d7-8358ff3d19f3

This project is intended to give a rooted webOS TV a useful local control surface instead of requiring the owner to work around the TV's built-in menus, vendor services and cloud dependencies.

1. **[Cleaner Home screens](https://rorygallagher2024.github.io/glasshouse/dashboard/home/).** Glasshouse includes a choice of replacement home screens, and more available for download from the community. All designed to be fast, efficient, customisable, and without ads. Choose 'Glasshouse Minimal' for the lightest, fastest launcher, 'Glasshouse Bar' for a launcher which doesn't get in the way of viewing TV, or Glasshouse Home if you want something fully featured with weather, IPTV, home assistant integrations and tons of customisation options.

2. **[Controlling the TV without the cloud](https://rorygallagher2024.github.io/glasshouse/dashboard/control/).** Glasshouse facilitates fast, local control of your TV. The web dashboard includes a remote control, and comprehensive controls including D-pad, touchpad and keyboard, volume, inputs, power, sleep timer, Game Optimizer, and much more.

3. **[IPTV and Radio](https://rorygallagher2024.github.io/glasshouse/dashboard/iptv/).** Glasshouse includes IPTV and internet radio features. You can add your own sources or use the example lists included. It will connect to satellite receivers on your network, has a TV-guide,  catch-up, reminders, recording and more.

4. **[Picture and sound settings](https://rorygallagher2024.github.io/glasshouse/dashboard/picture/).** Glasshouse has the full set of picture and [sound](https://rorygallagher2024.github.io/glasshouse/dashboard/audio/) settings from white balance to AV sync. LG and Sonos Wi-Fi soundbars can be controlled too.

5. **Deep customisation of TV Functionality.** You can rename, reorder and hide [inputs](https://rorygallagher2024.github.io/glasshouse/dashboard/inputs/), replace the volume control (on supported versions), replace LG's No Signal screen with a quieter one, your own photos, or a community design, and much more.

6. **[Privacy Controls](https://rorygallagher2024.github.io/glasshouse/dashboard/privacy/).** On the web dashboard you will find one single button to turn all ads and telemetry off, including LG's content-recognition engine. Or you can use the advanced controls for full granular control over the data your TV can collect and every data agreement.

7. **[Debloating and app management](https://rorygallagher2024.github.io/glasshouse/dashboard/apps/).** Install apps from the Homebrew Channel catalog, uninstall apps, keep LG's promotional apps off your TV, disable unnecessary background system services to free up RAM and CPU cycles, stop LG keeping apps loaded in the background that are never used, and hide non-removable built-in LG system apps from LG's Home.

8. **[Remap the remote's buttons](https://rorygallagher2024.github.io/glasshouse/dashboard/remote/).** Point Netflix, Prime Video, Guide, the color keys and the TV's other shortcut buttons at any installed app, an HDMI input or Live TV, or turn them off. A key can also step the screen's brightness, or open [a strip of the HDMI inputs](https://rorygallagher2024.github.io/glasshouse/dashboard/inputs/#glasshouse-input-bar) or [Glasshouse Bar](https://rorygallagher2024.github.io/glasshouse/dashboard/launchers/#glasshouse-bar) over the picture.

9. **[Replacing the screen saver](https://rorygallagher2024.github.io/glasshouse/dashboard/screen-savers/).** Over 20 screensavers to choose from, including community screensavers to download, and customisable settings including brightness controls. A picture frame screensaver can notably turn your TV into a frame for your own photos, a folder on your NAS, or openly licensed paintings and space photography.

10. **[Integrating the TV with a smart home](https://rorygallagher2024.github.io/glasshouse/HOME-ASSISTANT/).** Glasshouse integrates with Home Assistant via the Home Assistant API and MQTT. This means full control of your TV via Home Assistant, and control of any device in your home through the TV. 

11. **[Controlling your home from the TV](https://rorygallagher2024.github.io/glasshouse/HOME-ASSISTANT/#home-assistant-control-bar).** A remote button brings up a bar of your Home Assistant lights, thermostats, fans, blinds, locks and scenes over whatever is playing, and Glasshouse Home can show them as a row. Hold the remote's microphone button to ask Home Assistant something, such as "is the back door locked?", and its answer shows at the top of the screen, without LG's voice assistant ([Example](https://www.youtube.com/watch?v=yYcizm98UXQ). Home Assistant can also put a question on the screen, such as "Dim the lights for the film?", answered with the remote, and show the values you care about, such as the next bin day, beside the clock. When the doorbell rings, its camera can come up on the TV.

12. **[Seeing what the TV is actually doing](https://rorygallagher2024.github.io/glasshouse/dashboard/metrics/).** SoC temperature, CPU load, memory, Wi-Fi signal and throughput, storage health, watch time and much more.

13. **[OLED panel wear and burn-in protection](https://rorygallagher2024.github.io/glasshouse/dashboard/oled-care/).** Track panel hours, compensation cycles and the Pixel Refresher, and switch off any of the burn-in protections, including ones normally reachable only from the service menu.

14. **[Open and unlock the service menu](https://rorygallagher2024.github.io/glasshouse/dashboard/service-menu/).** LG's own engineering menu, put on the TV screen from a browser which means no service remote is needed. Newer firmware shows a cut-down version of it until it is unlocked, which the dashboard can do as well.

15. **[Keep LG's updates, and root, under your control](https://rorygallagher2024.github.io/glasshouse/dashboard/advanced/#system-updates).** Block the TV's own software updates, which can take root away, while apps keep updating. Glasshouse updates itself in one click, from the dashboard or from Home Assistant.

16. **[Screen time limits](https://rorygallagher2024.github.io/glasshouse/dashboard/advanced/#screen-time).** A daily limit, a bedtime, and limits for single apps or inputs, with a warning on screen before time runs out.

17. **[Ambient lighting](https://rorygallagher2024.github.io/glasshouse/dashboard/ambient-light/).** Switch [Hue Sync](https://rorygallagher2024.github.io/glasshouse/huesync/) and [PicCap](https://rorygallagher2024.github.io/glasshouse/piccap/) on and off from the dashboard or Home Assistant, and PicCap from a button on the remote too.

18. **[On the TV, a phone or a Mac](https://rorygallagher2024.github.io/glasshouse/apps/tv-app/).** An optional app puts the same readings and controls on the TV itself. [The Android app](https://rorygallagher2024.github.io/glasshouse/apps/android/) keeps a list of your TVs and wakes them, and [Pane](https://rorygallagher2024.github.io/glasshouse/apps/pane/), an independent community project, is a remote for Mac, iPhone and iPad.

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
<sub>Examples of replacement home screens available to use in Glasshouse including the fully featured <a href="https://rorygallagher2024.github.io/glasshouse/dashboard/home/">Glasshouse Home</a>, silky smooth hardware accelerated launchers, and the extremely lightweight 'minimal' launcher.</sub>
</p>

<p align="center">
  <a href="docs/screenshots/launcher-accent-meridian.jpg"><img src="docs/screenshots/launcher-accent-meridian.jpg" alt="Meridian with gold highlights, the Apps list and a globe centred on Paris at night" width="440"></a>
  <br>
  <sub>Meridian on an LG OLED65B8SLC. The globe turns as you scroll through apps, inputs, live TV and Home Assistant.</sub>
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

Glasshouse is free, open-source, and maintained in spare time alongside community contributions. If it provides value to you, donations are much appreciated, helping to offset the personal cost of LLM tokens used for development and webOS research.

[![Buy Me A Coffee](https://img.shields.io/badge/Buy%20Me%20A%20Coffee-Donate-yellow.svg)](https://buymeacoffee.com/rorygallagher2024)

---

## Disclaimer

**Use this software at your own risk.**

* **Root access and hardware.** This runs custom software with `root` privileges on an embedded TV OS. It is designed to be lightweight and to leave the read-only rootfs untouched, but the author accepts **no responsibility** for damage, bootloops, bricked devices, voided warranties, data loss or panel issues.
* **Power and control commands.** Reboot, power off, screen blanking and Pixel Refresher scheduling issue low-level `luna-send` calls. Understand what each does before using it.
* **Trademarks.** An independent, unofficial community project, not affiliated with or endorsed by LG Electronics. webOS is a trademark of LG Electronics.
* **Fonts.** Bundles [Outfit](https://github.com/Outfitio/Outfit-Fonts) and [Manrope](https://github.com/sharanda/manrope) under the [SIL Open Font License 1.1](https://openfontlicense.org/); licence texts ship in `server/assets/fonts/`.

## License

MIT. See [LICENSE](LICENSE).

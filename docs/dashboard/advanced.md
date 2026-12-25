# System

The **System** tab, `/?tab=advanced` (called Advanced before 0.133), surfaces system settings that LG places several menus deep. They are in six views along the top of the tab: **Power & standby**, **Timers**, **Screen time**, **Accessibility**, **Display and devices** and **Updates and service**. Settings appear only on TV models that support them, and a view with none is left out. On the TV itself, they are located under **System**.

![System tab: its views along the top, with Quick Boot, Stay connected when off, Always Ready, Nightly power-down and Wake-on-LAN in Power & standby](../screenshots/advanced.png)

## Power and standby

### Staying connected while the TV is off

Switched off, an LG TV sleeps within a couple of minutes, and the dashboard and Home Assistant bridge sleep with it. On TVs that have LG's Always-on setting, **Stay connected when off** keeps the TV on the network with the screen dark instead: the dashboard keeps answering, Home Assistant keeps its readings and controls, and either can switch the TV back on.

The cost is power. On an OLED42C24LA it draws about 12 W while off (11.9 to 12.5 W measured), against almost nothing in normal standby. Glasshouse running makes effectively no difference: with it stopped, the draw was the same.

LG added this low-power awake state with its 2022 TVs (webOS 7). Older TVs can only stay awake in the state they pass through while switching off, which drew about 37 W on an OLED65B8SLC (webOS 4), so they are not offered the switch.

It does not hold all night. For five hours every night, 01:00 to 06:00 unless changed, LG suspends Always-on, and a TV switched off during those hours sleeps fully. It is offline until they end or it is switched on: the dashboard does not answer, and Home Assistant shows it asleep. LG fixes the length at five hours; **Nightly power-down**, next to the switch, moves them to hours the TV is not used.

The switch is under **System &rarr; Power & standby** in the web dashboard and **System &rarr; Power** on the TV, and setup offers it as a third step. TVs without the setting, such as webOS 4 models, do not show it; Wake-on-LAN still wakes them from standby.

### Nightly refresh reboot

On webOS 7 and later, LG's power management service (`tvpowerd`) automatically reboots the TV two minutes after switch-off once uptime passes 24 hours (`rebootByOnRegular`). When this reboot occurs outside the nightly power-down window, the TV starts up directly into Active Standby and arms a four-hour forced shutdown timer before the Always-on setting has loaded from disk. Because the setting arriving does not cancel the timer, the TV cuts power completely four hours later (at 14,411 seconds of uptime), dropping into cold standby.

When **Nightly refresh reboot** is enabled, Glasshouse adjusts the TV's in-memory refresh threshold (`com.webos.service.qbd/setResetTime`) on boot and around power transitions so that the maintenance reboot only fires inside your scheduled Nightly power-down window. When the reboot occurs inside the window, the TV enters deep sleep (Suspend) two minutes later, which properly clears the four-hour countdown timer and avoids daytime cold power-offs. Off by default; offered only on TVs supporting `qbd/getResetTime` with Stay connected on.

### Quick Boot

Switching off puts the TV into a light sleep rather than shutting it down completely, so it starts up faster. LG calls this Quick Start+.

### Bluetooth off while the TV is off

Experimental, off by default, and offered on webOS 11 with Quick Boot on. On some TVs, LG's own Bluetooth services don't answer when the TV goes to sleep, so the TV restarts instead, and later starts from cold with LG's Home ([#1995](https://github.com/rorygallagher2024/glasshouse/issues/1995)). With this on, Glasshouse stops them as the TV is switched off and starts them again as it comes on. The remote still switches the TV on, with its pointer working straight away. While the TV is off, Bluetooth headphones, soundbars and gamepads are disconnected and can't switch it on, and they reconnect when it comes on.

### Wake-on-LAN

Lets Home Assistant, a mobile app, or another network device switch the TV on from deep sleep using a Wake-on-LAN magic packet. LG refers to this as Mobile TV On.

### USB power

Experimental, and left alone by default. LG keeps the TV's USB sockets powered whenever it is awake, which includes being switched off with **Stay connected when off** on, so a light strip or a charger plugged into one never goes out. **USB power** has three choices:

* **On:** as LG has it.
* **Off while the TV is off:** the sockets go off with the TV and come back on with it.
* **Off:** they stay off.

![USB power set to Off: USB 1 with a phone is not ticked and always on, USB 2 is off, and USB 3 stays on for its drive](../screenshots/advanced-usb-power.png)

**Sockets to switch** picks the sockets this is for. Untick one to keep its power on, such as to switch only a light and keep a charger going. Not sure which socket is which? Plug a phone in and see where its name comes up.

A socket with a drive, a keyboard, a network adapter or anything else the TV is using is left on, and its tile says so. A phone that is only charging is switched off. With the sockets off, the TV can't notice something newly plugged in, so choose **On** before plugging in a drive.

Home Assistant can switch it too, with [USB Power](../HOME-ASSISTANT.md#13-switch-a-light-on-the-tvs-usb). What is plugged in is on the Metrics tab, under [Connections](metrics.md#connections).

Stopping or removing Glasshouse turns the sockets back on. It uses the switches LG's own software has for each socket. The choice is shown only on a TV where Glasshouse finds them and can tell the sockets from the connection the TV's own Wi-Fi and Bluetooth are on, which it never touches.

### Always Ready

On TVs that support LG's Always Ready feature, the **Always Ready** switch makes the TV show LG's Always Ready screen (such as a clock or artwork) when switched off with the remote, instead of going dark.

It is close to being on: an OLED42C24LA draws 31 W showing the clock. The dashboard and Home Assistant report the TV as switched off while it is active. The setting takes effect the next time the TV is switched off. The first time, webOS requests OK on the remote. Home turns the TV back on from the clock; the power button switches it fully off.

### Front lights

![Front lights: the standby light switch](../screenshots/advanced-lights.png)

* **Standby light:** Toggles the red standby indicator LED located on the front bezel of the TV.

## Timers

![Timers: the On Timer and Off Timer, each with a time, a switch and the days of the week, Auto power off, the two switches below it, and Power off when the remote isn't used](../screenshots/advanced-timers.png)

### On and Off Timers

LG's On Timer and Off Timer switch the TV on or off at a scheduled time, once or on chosen days of the week. Both are configured under **System &rarr; Timers** in the web dashboard, with the time and days. The TV dashboard shows them under **System &rarr; Power** and switches them on and off; the specific time and days are configured from a browser.

A TV switched on by the On Timer goes back off if nobody uses the remote, after two hours, or four on newer TVs such as a C2. **Switch off again after the On Timer** turns that off. On webOS 6 and later, an On Timer set to Live TV with no channel tuned turns the TV on to Home instead when triggered here.

### Auto power off

LG switches the TV off after a number of hours without the remote being used, even in the middle of a film. **Auto power off** under **System &rarr; Timers** sets how long: 2, 4, 6 or 8 hours, or **Off** so that it never does. It is on both dashboards, and a change applies at once.

* The TV shows a message five minutes before and an alert one minute before. Any button except Power keeps it on.
* LG counts 4 hours as 3 hours 45 minutes. The other choices run in full.
* This is LG's own setting, so it stays as it is set if Glasshouse is removed. A TV without it does not show the row.
* It is separate from [Power off when the remote isn't used](#power-off-when-the-remote-isnt-used), which is Glasshouse's own and can be shorter. With both on, whichever comes first switches the TV off.
* The other things that switch a TV off are not changed: the sleep timer, the Off Timer, and **Switch off with no signal**, LG's 15 minutes without a picture, which has a switch of its own below it.

### Power off when the remote isn't used

Switches the TV off once no button has been pressed on its remote for the time chosen: 30 minutes, 1, 1.5, 2, 3 or 4 hours. It is for a TV left playing after someone falls asleep or goes out, including a music app that never lets the screen saver start. The time counts while the TV is on, with its screen on or off, and starts again when it is switched on.

* A minute before, the TV shows a toast, and any button keeps it on.
* Any button or a turn of the wheel on the TV's remote counts as use, and so does a command from Glasshouse or Home Assistant. Moving the Magic Remote's pointer does not, as a remote lying on a bed moves it.
* **Volume buttons count as use:** on unless switched off. Off, the volume and mute buttons do not keep the TV on, so music played with the screen off still stops overnight.
* **Keep on in Game mode:** on unless switched off. A game console's controller presses nothing on the TV, so while the picture is in Game mode the TV is not switched off, and the time starts again when it leaves Game mode.

It needs the TV's remote to be readable (most TVs) and power actions allowed (`allowPower`), and is separate from the screen saver's [Power off after](screen-savers.md). In `config.json` it is `idlePowerOff`, with `minutes` (1 to 1440, 0 for off), `volumeCounts` and `skipGame`.

## Screen time

![Screen time: the limits switch, daily limit, bedtime, app and input limits, and what happens at each](../screenshots/advanced-screen-time.png)

Limits on how long the screen is on each day, under **System &rarr; Screen time**:

* **Daily limit:** the screen time allowed in a day, from midnight on the TV's clock.
* **Bedtime:** two times between which the TV is kept off. A window that ends earlier than it starts runs past midnight.
* **App and input limits:** minutes a day for one app or input, picked from those watched in the last 30 days.

The TV shows a toast five minutes before a limit and another when it is reached. A minute later it does what is chosen for that limit: for the daily limit and bedtime, switch the TV off, turn the screen off or only warn; for an app or input, go to Home, switch the TV off, turn the screen off or only warn. webOS 3 to 5 have no Home screen of their own, only LG's ribbon over what is playing, so there an app's limit switches the TV off instead of going to Home. A TV switched back on after its limit, or during bedtime, gets the same toast and minute again, except where the limit switched it off: then the toast is followed by the screen going off, and the TV switches off 5 minutes later, which leaves time to change the limit in Glasshouse. Only warn shows each toast once a day.

The limits are counted by [watch time](metrics.md#watch-time), so they apply only while it is on in the Server tab, and once the TV's clock is set. Time with the screen off or LG's screen saver showing is not counted, and nothing is done while it is off. Switching the TV off needs `allowPower`, which is on unless `config.json` turns it off. A limit set in `config.json` (`screenTime`) that is not in a list is kept and shown.

## Accessibility

![Accessibility: audio guidance with its speed, pitch and volume, audio description with its volume, high contrast and screen zoom](../screenshots/advanced-accessibility.png)

LG's own accessibility settings, on both dashboards. A TV without one of them does not show it.

* **Audio guidance** has the TV speak the names of LG's menus and settings. Its speed, pitch and volume appear once it is on.
* **Audio description** is the voice some TV programmes are broadcast with, describing what is on screen. Its volume, beside the programme's own sound, appears once it is on.
* **High contrast** makes the text in LG's menus stand out more.
* **Screen zoom** enlarges everything on the screen. The TV shows how to use it: holding the Home button on the remote moves around, changes the size or stops. An OLED42C24LA (webOS 9) has it and an OLED65B8SLC (webOS 4) does not.

### Subtitles

![Subtitles: a switch, hard of hearing, and the first and second language](../screenshots/advanced-subtitles.png)

LG's subtitle settings for TV channels: whether to show them, whether to use the ones that also describe sounds, and a first and second language. The languages are those the TV offers for its country. The TV app shows the languages, and a browser changes them. They apply to LG's Live TV; streaming apps and [internet TV](iptv/index.md) have their own.

## Display and devices

### Display

![Display: the LG logo switch](../screenshots/advanced-display.png)

* **12-hour clock:** Shows the time as `9:40 PM` rather than `21:40` on the TV dashboard, Glasshouse Home and the clock screen savers, and for the times set in the web dashboard: the timers, bedtime, the nightly power-down and a picture profile's time. Sets the TV's `timeFormat` preference (`HH12` or `HH24`), which webOS seeds as `HH12` by default and gives no menu switch for.
* **LG logo:** Controls whether the LG logo animation displays during power-on and power-off (LG Logo Display).
* **Switch-off picture:** In place of **LG logo** on TVs where Glasshouse can change it (tried on a C2, webOS 9): **LG logo**, **Old tube TV**, or **Off**. **Old tube TV** closes the picture to a bright line, then a dot that fades, in about a second; LG's logo takes three. The TV keeps the picture it last used until it restarts, so after a change the one before can still show.

![Old tube TV: the picture closing to a line, the line to a dot](../screenshots/switch-off-crt.jpg)

### HDMI inputs

![HDMI inputs: the device type of each input, and Deep Colour for the one on screen](../screenshots/advanced-hdmi.png)

* **Device type:** What is on each input, which LG's Home Hub calls its icon: PC, Games console, Set-top box, Streaming box, Blu-ray player or Home cinema. **PC** gives sharper text and does less to the picture. It can be changed for any input, whatever is on screen, and the input keeps its name.

  The TV can forget the type when a cable is unplugged. Glasshouse sets one chosen here again within a few seconds, and leaves an input alone where the TV has recognised another device on it. **Set by the TV** goes back to the TV's own choice, with the type it has in brackets.
* **Deep Colour:** Extended bandwidth for 4K HDR.
* **4:4:4 pass through:** Keeps coloured text from a PC sharp. Shown only on TVs whose own menu has it.

Deep Colour and 4:4:4 pass through can be changed only for the input on screen, as in LG's menu. Each input's audio format is on the [Audio tab](audio.md).

### Devices and connectivity

![Devices: SIMPLINK, auto power sync, IP control and auto device detection](../screenshots/advanced-devices.png)

* **SIMPLINK (HDMI-CEC):** Enables CEC control and auto power synchronization with connected devices over HDMI.
* **IP control:** Enables external IP control protocol support.
* **Auto device detection:** LG's own setting. Finds devices the TV can show on its Home Dashboard and control, from set-top boxes to smart lights, plugs, and switches. To do it, the TV looks up every address on the home network, which a network-wide ad blocker such as Pi-hole records as hundreds of requests. On some TVs, webOS 11 among them, those lookups carry on with this off.
* **Network device scans:** Glasshouse's own switch for those lookups. Off, Glasshouse replaces the scanner's program with a script that exits, and the TV cannot use it to find new devices for the Home Hub or LG's device setup. Off also stops the Magic Remote controlling a set-top box through LG's universal control. Leave it on if you use one. The preference stays off across restarts. The switch shows the saved preference, not a live verification that scanning has stopped; a C4 owner reports periodic scans with it off on webOS 10.3.1, which remains unresolved ([research](../development/TV-RESEARCH.md#lgs-device-scans-webos-922-c2-244)).

## Updates and service

### System updates

![System updates: Block TV software updates set to Blocked, Stop LG's updater and Update apps automatically, both off](../screenshots/advanced-updates.png)

* **Block TV software updates:** Recommended. An LG system update could break Glasshouse, or remove the root access it needs. Apps and Glasshouse's own updates are unaffected. If you do update the TV, check the [Privacy tab](privacy.md) afterwards, as an update can [switch some of LG's data collection back on](privacy.md#after-an-lg-update).
* **Stop LG's updater (experimental):** Off by default, and shown while updates are blocked. Some TVs still offer an update they already know about after starting from cold, before the block is in place ([#2506](https://github.com/rorygallagher2024/glasshouse/issues/2506)). This stops LG's updater itself, so nobody can accept one by accident. While it is on:
    * LG's own Software Update page stays on checking, and may show the version as 00.00.00.
    * The TV can't be updated from a USB stick.
    * The message may still appear once as the TV starts, as LG's updater can start before Glasshouse does.

    Switching it off, or allowing updates again, starts LG's updater again. Nothing in LG's software is changed.
* **Update apps automatically:** Updates apps from LG's store by themselves, LG's `option.appUpdateMode` set to `auto` (`manual` as LG ships it). LG keeps this switch out of its settings menus. Shown only where the TV has the setting.

### Service menu

Opens LG's engineering menus (**In Start** and **EZ Adjust**), unlocks the full menu on firmware that restricts it, and sends the default `0413` PIN to the TV without picking up the remote. See [Service menu access](service-menu.md).

PicCap and Hue Sync have their own [Ambient Light](ambient-light.md) page.

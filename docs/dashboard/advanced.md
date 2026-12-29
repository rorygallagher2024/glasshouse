# System

Power, timers, screen time limits, subtitles and TV updates. LG keeps most of these several menus deep. You see only the ones your TV has.

## Power and standby

**When the TV is off** shows what to expect when you switch off with the remote. With **Stay connected when off** on, the green hours show when the dashboard and Home Assistant can reach the TV. The striped hours show the nightly power-down. Change the start time to move the striped section.

![Power and standby with a nightly power-down from 01:00 to 06:00](../screenshots/advanced.png)

The timeline appears only when the TV reports its power-down hours. The clock on the TV illustration means **Always Ready** is on.

| Setting | What it does |
| :-- | :-- |
| **Quick Boot** | The TV starts faster, as it only sleeps when switched off. LG calls this Quick Start+. |
| **[Stay connected when off](#staying-connected-while-the-tv-is-off)** | The dashboard and Home Assistant keep working while the TV is off |
| **[Always Ready](#always-ready)** | Shows a clock or artwork when switched off, in place of a dark screen |
| **[Wake-on-LAN](#wake-on-lan)** | Lets other devices on your network switch the TV on |
| **[USB power](#usb-power)** | Switches off lights and chargers with the TV |
| **Standby light** | The red light on the front of the TV |

### Staying connected while the TV is off

An LG TV normally goes to sleep a couple of minutes after you switch it off, and the dashboard goes with it. **Stay connected when off** keeps it on your network with the screen dark, so Home Assistant and the dashboard can still reach it and switch it on.

* It is for 2022 TVs and newer (webOS 7).
* It uses about 12 W while off, measured on an OLED42C24LA. Normal standby uses almost nothing.
* For five hours a night the TV still sleeps fully, and can't be reached. **Nightly power-down** chooses which five, from 01:00 unless you change it.

??? note "The TV restarts or loses power during the day"

    From webOS 7, LG restarts the TV shortly after you switch it off, once it has been running for 24 hours. When that happens during the day, the TV can switch off completely four hours later.

    **Nightly refresh reboot** keeps those restarts to your nightly power-down hours. It is off to begin with.

??? note "The TV restarts by itself on webOS 11"

    On some webOS 11 TVs, Bluetooth stops the TV from sleeping, so it restarts instead. **Bluetooth off while the TV is off** gets round this. It is experimental, and off to begin with.

    The remote still switches the TV on. Bluetooth headphones, soundbars and gamepads disconnect while the TV is off, and can't switch it on.

### Always Ready

Shows LG's clock or artwork when you switch the TV off with the remote. The first time, the TV asks you to press **OK**.

It uses nearly as much power as watching: 31 W for the clock on an OLED42C24LA. Press **Home** to go back to the TV, or the power button to switch it fully off.

### Wake-on-LAN

Lets Home Assistant, a phone app or another device switch the TV on from standby. LG calls this Mobile TV On. Keep **Quick Boot** on for it to work.

### USB power

Stops a light strip or charger on the TV's USB from staying on all night. It is experimental.

![USB power set to Off: USB 1 with a phone is not ticked and always on, USB 2 is off, and USB 3 stays on for its drive](../screenshots/advanced-usb-power.png)

| Choice | What it does |
| :-- | :-- |
| **On** | Always on while the TV is awake, as LG has it |
| **Off while the TV is off** | Goes off and on with the TV |
| **Off** | Stays off |

Under **Sockets to switch**, untick any you want to leave on. To find out which is which, plug a phone in and see where its name appears.

A socket with a drive, keyboard or network adapter always stays on. Choose **On** before plugging in a new drive, as the TV can't see it otherwise. Home Assistant can [switch the sockets too](../HOME-ASSISTANT.md#13-switch-a-light-on-the-tvs-usb).

## Timers

![Timers: the On Timer and Off Timer, each with a time, a switch and the days of the week, Auto power off, the two switches below it, and Power off when the remote isn't used](../screenshots/advanced-timers.png)

| Setting | What it does |
| :-- | :-- |
| **On Timer** and **Off Timer** | Switch the TV on or off at a set time, once or on chosen days |
| **Switch off again after the On Timer** | Switches back off if nobody uses the remote, after two or four hours |
| **Auto power off** | LG's own limit on hours without the remote: 2, 4, 6, 8 or **Off** |
| **Switch off with no signal** | Switches off after 15 minutes without a picture |
| **[Power off when the remote isn't used](#power-off-when-the-remote-isnt-used)** | The same idea as Auto power off, from 30 minutes to 4 hours |

> [!TIP]
> If the TV switches itself off in the middle of a film, set **Auto power off** to **Off**.

### Power off when the remote isn't used

For a TV left on after you fall asleep, even while music is playing. The TV warns you a minute before, and any button keeps it on. Moving the pointer doesn't count.

* **Volume buttons count as use:** switch this off if you want music to stop overnight even when you change the volume.
* **Keep on in Game mode:** a controller doesn't press anything on the TV, so games are left alone unless you switch this off.

## Screen time

Limit how long the TV is used each day.

![Screen time: the limits switch, daily limit, bedtime, app and input limits, and what happens at each](../screenshots/advanced-screen-time.png)

* **Daily limit:** total time a day, from midnight.
* **Bedtime:** hours when the TV stays off.
* **App and input limits:** minutes a day for one app or input.

For each, choose what happens: switch the TV off, turn the screen off, or only warn. An app's limit can also go to Home. The TV warns you five minutes before, and again when time is up.

It needs [watch time](metrics.md#watch-time) switched on, on the **Server** tab.

??? note "If the TV is switched back on after a limit"

    It gives the same warning and another minute. If the limit switches the TV off, the screen then goes dark and the TV goes off five minutes later. That leaves time to change the limit in Glasshouse.

    On webOS 3 to 5, an app's limit switches the TV off instead of going to Home.

## Accessibility

![Accessibility: audio guidance with its speed, pitch and volume, audio description with its volume, high contrast and screen zoom](../screenshots/advanced-accessibility.png)

| Setting | What it does |
| :-- | :-- |
| **Audio guidance** | Speaks the names of LG's menus and settings |
| **Audio description** | Describes what is on screen, on programmes that have it |
| **High contrast** | Makes text in LG's menus stand out |
| **Screen zoom** | Enlarges everything. Hold **Home** to move around or stop. |

### Subtitles

Choose whether TV channels show subtitles, and in which languages. Streaming apps and [internet TV](iptv/index.md) have their own.

![Subtitles: a switch, hard of hearing, and the first and second language](../screenshots/advanced-subtitles.png)

## Display and devices

### Display

* **12-hour clock:** shows 9:40 PM in place of 21:40, in Glasshouse and its clocks.
* **LG logo:** hides the logo when the TV switches on and off.
* **Switch-off picture:** on some TVs, choose **LG logo**, **Old tube TV** or **Off** instead. Tried on a C2 with webOS 9. A change may not show until the TV restarts.

![Old tube TV: the picture closing to a line, the line to a dot](../screenshots/switch-off-crt.jpg)

### HDMI inputs

![HDMI inputs: the device type of each input, and Deep Colour for the one on screen](../screenshots/advanced-hdmi.png)

* **Device type:** tells the TV what is connected. **PC** gives sharper text. Glasshouse sets it again if the TV forgets.
* **Deep Colour:** the extra bandwidth 4K HDR needs.
* **4:4:4 pass through:** keeps coloured text from a PC sharp.

The last two can be changed only for the input on screen.

### Devices and connectivity

![Devices: SIMPLINK, auto power sync, IP control and auto device detection](../screenshots/advanced-devices.png)

* **SIMPLINK (HDMI-CEC):** lets the TV and connected devices control each other.
* **IP control:** lets other systems on your network control the TV.
* **Auto device detection:** looks for smart devices on your network.
* **Network device scans:** stops those searches, which can fill a Pi-hole's log with hundreds of requests. Leave it on if your Magic Remote controls a set-top box.

### Whole-TV DNS

Sets the TV's own DNS servers (**Automatic** or **Custom**, up to three IPv4 or IPv6 addresses, with a Cloudflare `1.1.1.1` / `1.0.0.1` preset). This is separate from per-app DNS and DNS-over-HTTPS on the Apps tab.

Before applying custom DNS, Glasshouse checks that every proposed server answers a DNS query directly over UDP port 53. After applying, it reads the setting back and checks DNS resolution again; if either check fails, it restores the previous state and verifies that too. Both custom DNS updates and restoring **Automatic** require ConnMan D-Bus (`busctl`) so the original mode can be identified and restored reliably; on TVs without ConnMan D-Bus, changes are refused safely. Automatic DNS health checks query the reported DHCP DNS servers directly rather than the TV's libc resolver, which cannot guarantee which server answered or abort cleanly on older Node runtimes.

## Updates and service

### System updates

![System updates: Block TV software updates set to Blocked, Stop LG's updater and Update apps automatically, both off](../screenshots/advanced-updates.png)

> [!IMPORTANT]
> Keep **Block TV software updates** on. An LG update could stop Glasshouse working, or remove the root access it needs.

* Your apps and Glasshouse still update.
* If you do update the TV, check the [Privacy tab](privacy.md#after-an-lg-update) afterwards.
* **Update apps automatically** updates apps from LG's store by themselves.

??? note "The TV still offers an update"

    Some TVs remember an update they found before it was blocked. **Stop LG's updater** stops it from being installed by accident. It is experimental. While it is on:

    * LG's own Software Update page stays on checking.
    * The TV can't be updated from a USB stick.
    * The message may still appear once as the TV starts.

### Service menu

Opens LG's engineering menus. See [Service menu access](service-menu.md) first.

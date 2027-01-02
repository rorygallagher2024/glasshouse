---
search:
  exclude: true
---

# Glasshouse for Android in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Glasshouse for Android](../../apps/android.md).

## Overview

[Glasshouse for Android](https://github.com/rorygallagher2024/glasshouse-android) is an Android companion app for Glasshouse on rooted LG webOS TVs. It keeps a list of TVs on your network, shows each one's state and what it is showing, turns TVs on and off (with Wake-on-LAN when they are fully off), and opens each TV's dashboard or remote full screen.

The app runs on Android 7 and later, and follows the dashboard's design: monochrome styling, Manrope typography, and light/dark theme matching.

<p align="center" markdown>
  &nbsp;&nbsp;&nbsp;&nbsp;
</p>

*The TV list, with volume, Remote, power and Open dashboard on each TV, and a TV's dashboard with the app's back button and section menu along the bottom.*

## How to get the app

Install [Glasshouse from Google Play](https://play.google.com/store/apps/details?id=org.glasshouse.android). Suggestions and bug reports go on the [GitHub repository issues page](https://github.com/rorygallagher2024/glasshouse-android/issues).

## Adding a TV

TVs can be added to the app in three ways:

* **Scan a QR code**: Scan the QR code shown under **System → Settings** in the TV app or on the web dashboard. This automatically imports the TV's address and access token. Scanning a TV that is already saved updates its token.
* **Network discovery**: Tap **Find TVs on this network** to discover Glasshouse TVs automatically using SSDP and local subnet scanning.
* **Manual address**: Enter the TV's IP address or hostname directly. The default port `8080` is used if none is specified.

Saved TVs, including their tokens, remain stored securely in private app storage and are excluded from cloud backups and device transfers.

## The TV list

Each TV is a card with its model number, the name given to it and its power state, and, while it is on, what is on screen and its volume, with the remote's volume steps and mute. **Turn on** or **Turn off** works from the list without opening the dashboard, and keeps saying so until the TV reports the change; **Open dashboard** opens it. A TV that answers also has **Remote** under its volume, which opens [the dashboard's remote](../../dashboard/control.md#the-remote-on-its-own) on its own. The list opens on each TV's last state, shown faint until the TV answers, and pulling it down checks every TV at once.

A **Quick Settings tile** turns one TV on and off: the one chosen with **Use for Quick Settings tile** in its card's menu, or the only one.

The **Remote** home screen widget (0.11.0 or later) opens the remote of the TV chosen when it is placed; Back goes to the TV list. A TV renamed in the app is renamed on the widget. With its TV removed, the widget reads **Remote** and opens the TV list.

## The remote

The dashboard's remote, opened from a TV's card or from **Remote** at the top of its dashboard, works as it does in a browser, with four things only the app can do:

* **The phone's volume keys** step the TV's volume while the remote is showing, and from version 0.9.0 on the dashboard's Control tab too: one step a press, and about six a second while held. Otherwise they are the phone's own.
* **Pull-to-refresh** is off while the remote is showing, and on the dashboard's Control tab while its Touchpad or Motion is up, so a drag down the touchpad moves the cursor rather than reloading the page.
* **A short buzz** on each press.
* **Motion**, beside Touchpad: hold the pad and point the phone to move the cursor, as a Magic Remote does. See [the remote](../../dashboard/control.md#the-remote-on-its-own).

The section menu at the foot of the screen stays in reach while the remote shows, and opening it closes the remote.

These need app version 0.6.0 or later (0.7.0 for Motion), and Glasshouse 0.156.0 or later on the TV for the remote opened from the dashboard.

## Turning a TV on

> [!IMPORTANT]
> A TV that is powered off or in standby can only be woken over the network if Wake-on-LAN is enabled. On the TV, turn on **Turn on via Wi-Fi** (or **Mobile TV On** on older webOS versions), or check Power under the dashboard's **System** tab.

* **Active Standby / Screen Off**: If the TV is in Active Standby (running panel clearing or Always Ready), the app displays a standby ring and a power button that triggers the server's `powerOn` API.
* **Cold Standby / Powered Off**: If the TV's MAC address is known, the app sends Wake-on-LAN magic packets across the local broadcast domain every five seconds until the server responds.

## Dashboard features

* **Full-screen WebView**: The dashboard displays full screen, hiding system bars and matching the TV's dark or light theme.
* **Controls at the bottom**: The back button and, on a phone, the dashboard's section menu sit in a bar along the bottom of the screen, within a thumb's reach. The menu is named after the section on screen, and replaces the page's own menu bar.
* **Pull-to-refresh**: Pull down at the top of any dashboard screen to reload the page.
* **Package sideloading**: Integrates with Android's system file picker, allowing `.ipk` Homebrew packages stored on your phone to be sideloaded directly onto the TV.
* **Battery efficient**: Polling and WebView JavaScript timers pause automatically whenever the app moves to the background.

## Source code & contributing

The app is open source under the MIT license. The source code, issue tracker, and release workflows are hosted on GitHub:

* **Repository**: [https://github.com/rorygallagher2024/glasshouse-android](https://github.com/rorygallagher2024/glasshouse-android)

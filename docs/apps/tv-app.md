# The TV app

Use Glasshouse on the TV itself, with the remote.

![The Glasshouse TV app showing live hardware metrics, temperatures, and storage health on true black](../screenshots/tv-app.png)

It has most of what the web dashboard has. For anything with a lot of typing, a phone is easier: **System → Settings** shows a code to scan.

## Getting around

| Button | What it does |
| :-- | :-- |
| **Left** and **Right** | Change tab |
| **Up** and **Down**, or the wheel | Move through the list |
| **Channel up** and **down** | Jump six rows |
| **OK** | Switch, open or confirm |
| **Back** | Go back, or close the app |

To change a slider, press **OK**, use **Left** and **Right**, then press **OK** again. With the pointer, click a row to select it and again to use it.

## Setting up for the first time {#first-run-setup-wizard}

=== "1. Welcome"

    Scan the code to open the dashboard on your phone, or choose **Get started**.

    ![Welcome screen of the Glasshouse TV app setup wizard with web dashboard QR code](../screenshots/tv-app-setup-welcome.png)

=== "2. Settings"

    Take Glasshouse's recommended settings, or keep LG's for now.

    ![Recommended setup choice in the TV app setup wizard](../screenshots/tv-app-setup-recommended.png)

=== "3. Home Assistant"

    Scan the code to type the details on your phone, or skip it.

    ![Home Assistant phone pairing QR code in the TV app setup wizard](../screenshots/tv-app-setup-handoff.png)

=== "4. Done"

    ![Setup wizard summary screen ready to open the dashboard](../screenshots/tv-app-setup-summary.png)

??? note "What the recommended settings are"

    | webOS | What is switched on |
    | :-- | :-- |
    | **4 to 10** | Glasshouse Bar, the input bar, Glasshouse Settings, the Clock screen saver, and LG's tracking and ads off |
    | **Others** | The Clock screen saver, and LG's tracking and ads off |

    [Stay connected when off](../dashboard/advanced.md#staying-connected-while-the-tv-is-off) is included on TVs that have it. The same choice is on the web dashboard after a new install.

## What you can do in it

=== "Apps"

    Install apps from the Homebrew Channel, update them, and hide LG's. You see what an app needs before you install it.

    ![Apps tab on the TV app, showing Homebrew catalog installation and home screen app hiding](../screenshots/tv-app-apps.png)

=== "Picture and sound"

    The same settings as the dashboard's [Picture](../dashboard/picture.md) and [Audio](../dashboard/audio.md) tabs.

    ![Audio tab on the office G3, showing its sound settings](../screenshots/audio-g3-tv-sound.png)

=== "System"

    Updates, screenshots, the sleep timer and power.

    ![The System tab: Updates, Settings and Screenshots at the top, then power and standby](../screenshots/tv-app-system.png)

=== "Connect a phone"

    **System → Settings** shows the dashboard's address and a code to scan. If you have forgotten the dashboard's password, switch it off here.

    ![Settings in the TV app, showing web dashboard address and pairing QR code](../screenshots/tv-app-settings.png)

=== "Ambient light"

    With [PicCap or Hue Sync](../dashboard/ambient-light.md) installed.

    ![Ambient Light controls in the TV app, simulated data](../screenshots/huesync-tv-controls.png)

There are also tabs for [TV & Radio](../dashboard/iptv/index.md), [Glasshouse Home](../dashboard/home/index.md), [Appearance](../dashboard/appearance.md) and [OLED Care](../dashboard/oled-care.md).

## Remove the app

Switch it off on the web dashboard's **Server** tab. The dashboard keeps working. You can add it back in the same place.

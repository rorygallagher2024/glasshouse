# Rows and tiles

Choose what is on Glasshouse Home and where it goes.

## Arrange on the TV

Hold **OK** on any tile. The bar at the bottom shows which buttons work.

| Button | What it does |
| :-- | :-- |
| **OK** | Pick a tile up, or put it down |
| **Left / Right** | Move the tile |
| **Up / Down** | Move the whole row |
| **Red** | Hide or show the tile |
| **Green** | Move an app into or out of **More apps** |
| **Yellow** | Reset the layout |

![Arranging on the TV: Netflix picked up in the Apps row, with the buttons that work along the bottom](../../screenshots/home-arrange.jpg)

## Arrange on the dashboard

Open **Home → Rows & tiles**. Here you can also rename apps, hide a whole row and add TV channels.

![Rows and tiles on the Home tab: each row with its Shown or Hidden switch, and its tiles](../../screenshots/home-dashboard.png)

* **More apps** is a folder at the end of the Apps row, for apps you want to keep but don't use often.
* **Your order** keeps a row as you arranged it. **Last opened** puts what you used last first.
* **Last watched, then random**, for channels, fills the row with others in an order that changes daily.
* **Recent apps** chooses which apps the app switcher may show.

The TV app's **Home** section has the same choices.

## Inputs

Every HDMI port has a tile, with an icon for the device on it. Devices behind a receiver get their own, and choosing one wakes it and switches the receiver over.

![Four inputs on Glasshouse Home with sample apps and guide data](../../screenshots/home-inputs.jpg)

Rename inputs, change their pictures, and hide empty ones on the [Inputs tab](../inputs.md#your-inputs).

??? note "Other tiles in this row"

    * **TV** opens the last channel you watched, where channels are tuned.
    * **TV Guide** opens Glasshouse's guide, where you have TV channels but no playlist.
    * **USB**, **AirPlay**, **Screen Share** and **All Inputs** appear where the TV has them.
    * **Media servers** appear once **Show media servers** is on, on the Inputs tab.
    * An input keeps its name and place when its device is switched off.

## Radio

Radio stations [on Home](../iptv/channels.md) have a row of their own, below IPTV's. Move or hide it like any other row.

## Recommended

This row shows what your streaming apps put on LG's Home, such as Netflix's *Continue watching*. **OK** opens the app at that title.

With an app highlighted, press **Down** to see that app's titles only. The pictures come straight from each app's own servers, as on LG's Home.

It is off to begin with, and works on webOS 10, 11 and 4.10. Other TVs may have no recommendations to show.

## Home Assistant

Control your lights, switches, blinds, locks, heating and scenes from Home.

![Home Assistant row with a light selected beside a thermostat, switch, fan, blinds and lock](../../screenshots/home-ha-row.png)

Add devices to the [Home Assistant bar](../../ha/control-bar.md) first, as the row shows the same ones. Then switch the row on under **Rows and tiles**.

| Button | What it does |
| :-- | :-- |
| **OK** | Switch it on or off, run a scene, or open a camera or a sensor's history |
| **CH+ / CH−** | Change brightness, speed, position or temperature |
| Hold **OK** | Open the device's card |

The card has every control the device offers and its last 24 hours. On a sensor's card, **Left** and **Right** change how far back it goes, up to 30 days.

![A light's card: a switch, a brightness slider, colours and whites, and the hours it was on](../../screenshots/ha-card-light.jpg)

??? note "Good to know"

    * A temperature sensor and a humidity sensor with matching names, such as `sensor.bedroom_temperature` and `sensor.bedroom_humidity`, share one tile.
    * A camera's picture opens faster because its app gets ready when you highlight the tile. It closes itself after 90 seconds unused.
    * Holding **OK** on a camera arranges the row, as **OK** already opens it.
    * With a camera open, **OK** switches it between its window and full screen, and **Back** closes it.
    * History longer than 24 hours needs a sensor that Home Assistant keeps long-term statistics for.

## Search

Search for films and series across the apps on your TV, and open one at the right title. Your IPTV channels and programmes are searched too.

> [!WARNING]
> Search sends what you type to LG's search service, the one LG's own Search app uses. It is off until you switch it on.

Press **Left** from the first tile of any row to reach it. **Search at the top** puts it above the rows instead.

If your ad blocker is set to **Everything**, LG's search is blocked and the switch is greyed out. **Ads & telemetry** allows it. With a Jellyfin server added, search stays on and looks only on that server, and nothing is sent to LG.

??? note "Add your Jellyfin servers"

    Films and series on up to five Jellyfin servers can be in the results. They open in Litefin or AIOStreams, one of which must be on the TV; AIOStreams must be a version that opens links.

    1. In Jellyfin's dashboard, make a key under **API keys**.
    2. On the **Home** tab, under **Search → Jellyfin servers**, enter the server's address, such as `http://192.168.1.10:8096`, and the key.

    Servers that work with Jellyfin apps, such as AIOStreams, can be added the same way, with the key they give.

    The key stays on the TV and is never shown again. What you type is also sent to these servers. An `https://` server needs a certificate from a public authority, such as Let's Encrypt.

## Live preview

Rest on an input or channel to see it live beside the clock. It is off to begin with.

![Small live preview with sample HDMI content and picture details](../../screenshots/home-preview-small.jpg)

| Option | What it does |
| :-- | :-- |
| **Preview size** | Small, medium or large |
| **Preview sound** | Plays the sound too |
| **Preview in the tile** | Plays inside the tile instead of beside the clock |
| **Keep the preview on** | Shows what you last watched until you highlight something else |

**Preview sound** needs webOS 4 or later, the last two webOS 5 or later.

![The IPTV row with BBC One previewing in its tile](../../screenshots/iptv-preview-in-tile.jpg)

??? note "Good to know"

    * Devices behind a receiver share one HDMI input, so each shows whatever the receiver is sending.
    * On webOS 4, previewing a TV channel makes it the last one watched.
    * The preview pauses while the screen saver runs.
    * A radio station has no picture, so it is previewed only with **Preview sound** on: you hear it, and its name shows beside the clock.

# Beside the clock

Small pieces of information that sit next to the clock. Each has its own setting on the **Home** tab.

## Weather

| Source | How it works |
| :-- | :-- |
| **From Home Assistant** | Shows what an [automation](../../ha/automations.md#the-weather) sends. This is the default. |
| **From the internet** | Shows [Open-Meteo](https://open-meteo.com/) weather for a place you search for, updated every 30 minutes while the screen is on |
| **Off** | No weather |

**Temperature** is °C or °F, or **Auto** to follow the place. The weather disappears if it hasn't been updated for three hours.

## Values from Home Assistant

Show up to four lines of your own, such as *Bin 1 · collected on Wednesday* or *Outside · 3.4 °C*.

1. Connect the [Home Assistant API](../../HOME-ASSISTANT.md#configuring-the-home-assistant-api).
2. Under **Values at a glance**, choose **Entities you pick**, then **Add a line**.
3. Press **Customise** on a line to change its name, or to add words before the value.

An automation can [send the lines](../../ha/automations.md#your-own-lines) instead.

??? note "Examples"

    **Attribute** shows one of the entity's details in place of its state. Find them in Home Assistant under **Developer tools → States**.

    | Entity | Attribute | Name | Text before | Shows |
    |---|---|---|---|---|
    | `sensor.bin_collection` | `next_date` | Bin 1 | collected | *Bin 1 · collected on Wednesday* |
    | `sensor.postnord_delivery_12345` | `next_delivery` | PostNord | arrives | *PostNord · arrives tomorrow* |
    | `sensor.yahoofinance_visc_st` | | Viscaria | | *Viscaria · 14.58 SEK* |
    | `sensor.outdoor_temperature` | | Outside | | *Outside · 3.4 °C* |

## A board from Home Assistant

A list of up to 20 lines, such as today's football scores, shown four at a time. It can also run along the bottom of the screen.

It needs MQTT and an automation that sends the lines. [Home Assistant](../../ha/automations.md#a-board) has an example.

## News

Headlines along the bottom of Home, from up to three feeds. Switch on **News strip**, then choose an example feed or paste an RSS or Atom address. Press **Add** to start reading it.

![Adding a news feed from an example or an address](../../screenshots/news-feed-editor.png)

* **Headlines** shows them **One at a time** or **Running** across the screen.
* **Speed** is **Slow** or **Normal**.

The [News screen saver](../screen-savers.md#news) uses the same feeds.

## Remote battery

The Magic Remote's battery level, shown **When low** (20% or less), **Always** or **Off**. Some remotes report only High, Medium or Low.

## Change the order

**Order beside the clock** moves the weather, values and board. It isn't available in Alternative View.

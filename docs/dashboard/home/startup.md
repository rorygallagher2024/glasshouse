# Starting up and the remote

Choose what you see when the TV is switched on, and how the remote moves around Home.

> [!TIP]
> For Glasshouse Home straight away, turn on **Quick Start+** in LG's settings. Without it, the TV starts from cold every time.

## When the TV is switched on

| Setting | What it does |
| :-- | :-- |
| **Open Home at power-on** | Opens Home instead of staying on the last input |
| **Start on Glasshouse Home** (experimental) | The TV starts on Glasshouse Home, never on the last input, and you can open an app sooner. For webOS 4 to 11. |
| **Hide LG's Home** | LG's Home opens only when you choose **LG Home**. For webOS 7 to 11, except TVs where [LG's Home stays beside Glasshouse Home](../../development/details/launchers.md). |
| **Let LG's Home open at power-on** | Lets LG's Home show first. Only offered while Quick Start+ is off. |

### After a cold start

From fully off, how soon Home opens depends on the setting:

| | Home is ready after |
| :-- | :-- |
| **Open Home at power-on** | 25 to 40 seconds. The last input shows until then. |
| **Start on Glasshouse Home** | 35 to 45 seconds. A list of your apps and inputs is there after about 20. |

That short list lets you open something before Home is ready. It is also there on webOS 2 to 6 when you press **Home**.

??? note "More about Open Home at power-on"

    * With Quick Start+ off, Glasshouse switches off LG's own version of this setting, as LG's Home would otherwise show for about 25 seconds first. LG's menu then says **Recent Input**. Use the switch here to change it.
    * Your setting is put back in LG's menu when you switch Glasshouse Home off.
    * With [Start on Glasshouse IPTV](../iptv/index.md) on, the TV starts on Glasshouse IPTV instead, whatever is set here and under **Let LG's Home open at power-on**.
    * Some webOS 3 TVs have no such setting of LG's. The switch is then there while Glasshouse Home is on, and starts off.
    * On webOS 5 and 6, LG's Home sometimes shows for about two seconds after a wake.
    * Some TVs, such as the C4, start from cold now and then even with Quick Start+ on.

??? note "More about Start on Glasshouse Home"

    * Glasshouse Home becomes one of the TV's inputs, so it is in LG's own input list too.
    * A device on an HDMI input is no longer switched on together with the TV.
    * If you use another launcher, the TV starts on that one.
    * It turns off [Start on Glasshouse IPTV](../iptv/index.md), as that turns this off.
    * If Glasshouse can't start, the TV goes back to starting on its last input. If nothing of Glasshouse runs at all, LG's Home opens after two minutes.
    * Tried on an OLED65B8SLC (webOS 4.4.3), an OLED42C24LA (webOS 9.2.2) and an OLED65C45LA (webOS 11.2.0).

??? note "More about Hide LG's Home"

    * It doesn't change what the TV starts on: that is still up to **Open Home at power-on**, **Start on Glasshouse Home** and [Start on Glasshouse IPTV](../iptv/index.md).
    * With **Open Home at power-on** and Quick Start+ on, your last input shows for about eight seconds after a wake before Glasshouse Home opens. Turn on **Start on Glasshouse Home** to skip it.
    * Holding **Home** does nothing. The **LG Home** tile still opens LG's Home.
    * If Glasshouse Home stops answering, it is opened again, up to three times. After that the screen can stay black until you open an app or restart the TV.
    * If you press **Home** before Glasshouse has started, or switch the TV on over the network, LG's Home can still show on some TVs.
    * **Let LG's Home open at power-on** isn't shown with it on.
    * It replaces **Hide LG's Home while the TV starts** from 0.202.0 and earlier, and stays on if you had that on. On webOS 11, restart the TV once before opening LG's Home.
    * Tried on an OLED65G26LA (webOS 11.2.0).

??? note "More about Let LG's Home open at power-on"

    * Glasshouse Home takes over once it is ready, about 25 seconds after power-on.
    * With this off, a device on the last input can switch on with the TV each time.
    * With it on, a TV switched on over the network opens Home, as the remote's power button does.

## When an app closes

On webOS 5 and 6, Glasshouse Home opens when an app closes. Switch on **Return to the last input when an app closes** to go back to Live TV or your HDMI input instead. It is off to begin with, and **Home** still opens Glasshouse Home.

It works with a launcher chosen in Home's place too. An app opened over a channel in Glasshouse IPTV, or soon after one played in Glasshouse Home, goes back to that channel.

??? note "With Start on Glasshouse Home on"

    Glasshouse Home counts as the last input until you open another one.

## Magic Remote

![Home button, wheel direction and sound settings](../../screenshots/home-wheel-direction.png)

| Setting | What it does |
| :-- | :-- |
| **Home button opens Glasshouse Bar** | The first press of **Home** opens the [Bar](../launchers.md#glasshouse-bar) over what you are watching, and the second opens Home. For webOS 4 to 10, and [some webOS 11 TVs](../launchers.md#use-the-bar-with-glasshouse-home). |
| **Magic Remote wheel** | **Left and right** moves along a row. **Up and down** moves between rows. |

To use only the arrows and wheel, switch off **Magic Remote pointer** on the [Appearance tab](../appearance.md).

## Sounds

Home can play a sound as you move around, with the buttons, the pointer or both. Choose **Click**, **Rollover** or **Your own**, an OGG, WAV or MP3 file of up to 512 KB. Sounds are off to begin with.

# LG's Home

Prefer LG's own home screen? Glasshouse can take things off it. These settings are on the **Home** tab while LG's Home is in use.

## Home screen layout

Switch off the parts you don't want, for a home screen with little more than your apps and inputs.

![Home screen layout on webOS 9, with HDMI 1 and HDMI 2 on Home, the banner, Quick Cards and recent input hidden, and the app tiles shown](../../screenshots/apps-home-layout.png)

| Part | webOS 9 | webOS 10 (experimental) | webOS 11 (experimental) |
| :-- | :-: | :-: | :-: |
| The large banner | ✅ | Change its picture | Change its picture |
| Quick Cards | ✅ | ✅ | ✅ |
| App tiles | ✅ | ➖ | ➖ |
| Recent input and device functions | ✅ | ➖ | ➖ |
| Side buttons | With the banner | ✅ | ➖ |
| My Page | ➖ | ➖ | ✅ |
| Recommended shelf | ➖ | ✅ | ✅ |
| Banner text | ➖ | ✅ | ✅ |

* **Inputs on Home** adds a tile for each HDMI input. On webOS 9 it names the device too.
* **Banner picture**, on webOS 10 and 11, is LG's, plain black or your own.
* **Put back LG's Home screen** undoes everything.

Changes take a few seconds and stay after a restart. Rows further down, such as LG Channels, come from LG and can't be removed. Other webOS versions don't have this setting. On webOS 10 and 11, switch it on at the top of the section first.

## Hide home screen system apps

Hide built-in apps that can't be uninstalled, such as Gallery, Music, Sports and Alexa. They stay on the TV, and you can show them again at any time.

![Hide home screen system apps switched on, with each built-in LG app as a tile marked hidden or shown](../../screenshots/apps-system-apps.png)

This is experimental. Switch it on first under **Server → Advanced → [Experimental features](../../experimental.md)**.

??? note "What differs by webOS version"

    | webOS | How it behaves |
    | :-- | :-- |
    | 2 | Hides only store apps that came with the TV, such as Netflix. A shown app comes back after a restart. The experimental switch isn't needed. |
    | 3 to 6 | The screen can go blank for a moment when an app is hidden and at each cold start |
    | 7 and 9 | Nothing to note |
    | 10 | Not offered: the TV doesn't let these apps be hidden. [Glasshouse Home](index.md) can hide them. |
    | 11 | Hides and restores tiles directly on the TV without the experimental switch or restarting the app manager |

    * The web browser can't be hidden, as other apps open links in it.
    * It isn't offered on an install from Homebrew Channel.
    * With Glasshouse Home on, [hide apps there](rows.md) instead.

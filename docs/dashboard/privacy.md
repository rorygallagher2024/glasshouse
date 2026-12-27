# Privacy

See what the TV collects and sends, and switch it off. LG spreads these settings over many menus.

![The Overview on the Privacy tab: screen recognition, ad tracking, usage reports and LG ads on screen, all off](../screenshots/privacy-overview.png)

The glasshouse has a solid green ring when all four areas are off. A dashed amber ring means something is still on. Voice recognition is left as it is and doesn’t change the colour.

Select a category with an arrow to open its settings under **Advanced**. To turn off everything listed in the overview, choose **Switch it all off**. If only the ad blocker is off, the button says **Block ads and tracking**.

| Section | What it covers |
| :-- | :-- |
| **What's running now** | Whether LG is identifying [what is on your screen](../ACR.md) at this moment |
| **What LG is allowed to collect** | The agreements recorded on the TV. You can withdraw here. New terms can be accepted only in LG's menus. |
| **Advertising identifier** | Limit ad tracking, reset the ID and clear ad cookies |
| **LG ads and promotions** | Adverts and suggestions on Home, in the screen saver and while you watch |
| **Log uploads to LG** | Debug logs and fault reports sent to LG |
| **TV channels online** | Web pages that TV channels can load, known as HbbTV, and whether they may track you |

??? note "See the whole tab"

    ![Privacy tab: an overview of what is still on, then the ad and telemetry blocker, advertising identifier, the data collection agreements grouped by subject with toggles, what is running now, and custom ad blocking](../screenshots/privacy.png)

## After an LG update

An LG update can switch some of this back on. Glasshouse switches data agreements, screen recognition and log uploads off again if you had switched them off here. **Limit ad tracking** and most on-screen adverts stay as the update left them, so check the summary afterwards.

## Block ads and tracking

Glasshouse can block LG's servers on the TV itself, without a Pi-hole. Open **Advanced** and select **Compare what each mode blocks** to check the effects before switching. **Custom ad blocking** sits directly below the comparison.

![Advanced privacy settings with Ads & telemetry selected and the comparison collapsed](../screenshots/privacy-advanced.png)

| Level | What it blocks |
| :-- | :-- |
| **Off** | Nothing |
| **Ads & telemetry** | LG's advertising, tracking and screen recognition. The Content Store, app updates and ThinQ keep working. |
| **Everything** | LG's own services as well |

> [!WARNING]
> **Everything** stops the LG ThinQ app, Content Store, firmware updates, LG Channels, Alexa and LG's search, including search on Glasshouse Home. Some apps may lose push notifications.

To block only TV updates, use [Block TV software updates](advanced.md#system-updates) instead.

??? note "If something stops working"

    * After you leave **Everything**, LG's apps can take about a minute to reconnect.
    * If apps show certificate errors after a power cut, check the TV's date. Set it by hand in LG's settings with **Set Automatically** off.
    * An app that uses its own DNS server isn't blocked.

### Your own list

Upload a hosts file or a list of domains under **Custom ad blocking**, up to 10,000 domains. Use it with Glasshouse's list or in place of it. Switch **Block its names** off to test whether it is breaking an app.

## Internet connection

Some apps, such as AirPlay, won't start if your router blocks the TV from the internet. **Privacy → Advanced → Internet connection** can help.

![Internet connection modes in the web dashboard](../screenshots/privacy-connection.png)

| Choice | What it does |
| :-- | :-- |
| **LG check** | Leaves it to LG |
| **Custom check** | Checks a website you choose. That site sees your public IP address. |
| **Simulate internet access** | Tells apps the TV is online. It doesn't give them internet access. |

The last two still need your router to answer DNS for `lgtvonline.lge.com`. Some TVs, such as a C2 on webOS 9.2.2, need only that, so the dashboard says so and doesn't offer the choices.

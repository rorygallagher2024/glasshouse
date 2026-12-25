# Privacy and data collection

The **Privacy** tab (`/?tab=privacy`) surfaces the TV's telemetry, advertising, and content-recognition settings in one place — most of which are buried across multiple submenus in LG's interface.

<div class="grid cards" markdown>

-   **One-click privacy summary**

    ---

    Opens with an at-a-glance status of screen recognition, ad tracking, and usage reporting, plus a single button to switch all of them off while leaving voice recognition untouched.

-   **Screen recognition (ACR) & services**

    ---

    Reports whether LG's content-recognition engine is running and sampling frames, shows the physical microphone switch state (on models that have one, such as the C5), and provides switches for LG's background diagnostics uploaders. See [What LG's ACR does](../ACR.md).

-   **Data agreements**

    ---

    Lists every data collection agreement recorded on the TV, grouped by subject, with switches to withdraw consent (kept off: the server switches one off again if the TV turns it back on, for example at boot). Accepting new terms is left to LG's own menus.

-   **Advertising ID & cookies**

    ---

    Displays the TV's advertising identifier, the **Limit ad tracking** toggle, and actions to reset the ID and clear stored ad cookies.

-   **On-screen ads & promotions**

    ---

    Individual switches for screen saver ads, Home screen sponsored tiles and recommendations, promotions shown while watching, and Smart Tips (each shown on TVs that support it).

-   **Log uploads to LG**

    ---

    Switches for whether the TV may send its debug logs and fault reports to LG, which LG's own menus don't have. Some TVs, such as a C5 on webOS 11.2, switch debug log upload back on at each start; an off chosen here is put back within a minute, and switching it on again leaves it to LG.

-   **TV channels online**

    ---

    LG calls this HbbTV: the pages a TV channel can load from the internet, such as its catch-up service or red button. Switches for allowing them at all, for asking broadcasters not to track what is watched, and on newer TVs for giving them an ID for the TV.

-   **On-TV ad & telemetry blocker**

    ---

    Blackholes LG's tracking, ad, and Alphonso ACR endpoints directly on the TV by bind-mounting a blocklist over `/etc/hosts` on boot.

</div>

## After an LG update

An LG system update can switch some of LG's data collection back on. An OLED55B3 had screen recognition, ad tracking and usage reports on again after going from webOS 10 to 11.2 ([#2605](https://github.com/rorygallagher2024/glasshouse/issues/2605)).

Data agreements, screen recognition (Live Plus) and log uploads go back off by themselves if they were switched off in Glasshouse. **Limit ad tracking**, most of the on-screen ads, and anything switched off in LG's own menus do not. Open the Privacy tab after an update: the summary at the top shows what is on, with one button to switch it off.

## On-TV ad & telemetry blocker

Three tier cards (**Off**, **Ads & telemetry**, **Everything**) show what each level allows or blocks at a glance. The built-in blocker runs directly on the TV without needing an external DNS sinkhole (such as Pi-hole), and automatically re-applies on boot.

Apps already running, and those started before the clock synced, get the
current list in their sandboxes too, and lose it again when blocking is
switched off. It covers lookups through the hosts file; an app that asks a DNS
server directly is not blocked.

=== "Ads & telemetry tier"

    Blocks LG's advertising, diagnostics, remote-diagnostics, customer-data and Alphonso screen-recognition servers, and the host LG's ad log script reports to, while leaving LG's core service platform reachable (so the Content Store, app updates, and LG ThinQ continue to work). On webOS 11 the diagnostics report upload shares its host with the Content Store, so it stays reachable on this tier; the Everything tier takes it.

    It includes LG's regional ad, video-ad and beacon hosts, and Alphonso's and LG Ads' endpoints.

=== "Everything tier"

    Adds the hosts that carry LG's platform services and Google push messaging:

    * **What stops working:** The LG ThinQ phone app, the Content Store, firmware updates, LG Channels, Alexa, and LG's search, so [Glasshouse Home's search](home/rows.md#search) is hidden while it blocks it. It also blocks LG from force-pushing promoted stub apps at the network level; to remove those while keeping the Content Store working, use **Remove LG-pushed apps** on the [Apps tab](apps.md#remove-lg-pushed-apps). (To block only firmware updates while keeping platform services, use **Block TV software updates** on the [System tab](advanced.md) instead.)
    * **Google push messaging:** Blocks `mtalk.google.com` and `device-provisioning.googleapis.com`, endpoints listed by Google for Firebase Cloud Messaging. Apps using them may lose push notifications. They stay reachable on **Ads & telemetry**.
    * **Content Store:** Blocks its interface at `app.lgwebostv.com` and recommendations at `lgrecommends.lgappstv.com`, including the TV's country variants such as `de.app.lgwebostv.com`. These stay reachable on **Ads & telemetry**; blocking them prevents the store from opening.
    * **Home and ThinQ:** Also blocks Home's recommendation and configuration services, additional ThinQ IoT, push and OCP hosts, and their documented regional names. Home recommendations, device pairing and smart-home features may stop working.
    * **LG Channels:** Includes its LG, Pluto and Xumo dependencies. Blocking these may also affect related Pluto features on the TV.
    * **Regional LG services:** Covers LG's known regions and the TV's country for the `nextlgsdp.com`, `ibs.nextlgsdp.com`, `ibsstat.nextlgsdp.com`, `lgeapi.com` and ThinQ IoT service families, plus ThinQ Connect's regional names. This includes `de.ibs.nextlgsdp.com`, `de.lgeapi.com`, `eic.lgtviot.com` and `eic-connect-client.lgthinq.com`. Blocking these may affect account sign-in, ThinQ, push notifications and store services. The list matches exact names, not every subdomain of these domains.
    * **WiseLG:** LG's platform on webOS 11 is `tv.wiselg.com`, which also carries the diagnostics report upload and app usage statistics. This tier blocks the bare host, regional names such as `aic.tv.wiselg.com` and `eic.tv.wiselg.com`, and the TV's country such as `de.tv.wiselg.com`. It also covers `ngfts.tv.wiselg.com`, `eic-gfts.tv.wiselg.com` and the firmware-listed `dev-ruc-ngfts.tv.wiselg.com`. All wait for clock sync. Some of these names are also reported on webOS 10.3.1.
    * **Additional service hosts:** Includes the reported `www.ueiwsp.com`, `eic-ocp.lgtviot.com`, `eic-ngfts.lge.com` and `eic-gfts.tv.wiselg.com` aliases. The last waits for clock sync like the other `tv.wiselg.com` names.
    * **AirPlay:** pairing keeps working. Once the clock is set, this tier blocks the server AirPlay checks the TV's MFi key with after each power-on, and the iPhone then gave up with "Unable to Connect". While it is blocked, Glasshouse has the TV skip that check; the key is still read from the TV itself.
    * **Clock sync after a power cut:** After a cold boot, the blocker waits for the TV to set its clock from LG's time servers before blocking them, including Germany's `de.nextlgsdp.com`. If the TV's date is still wrong and apps fail with certificate errors, set the time manually under **Settings › General › System › Time & Date** (with **Set Automatically** off).
    * **Additional time-server variants:** Known macro-region SDP names, `ruc.tv.wiselg.com` and documented country variants such as `us7.nextlgsdp.com` also wait for clock sync. Country variants follow the saved TV country; undocumented names such as `de7.nextlgsdp.com` are not generated.
    * **Switching back:** After switching away from **everything**, LG's built-in apps (such as Content Store or LG Channels) may take about a minute to reconnect while their browser engine's DNS cache expires.

    Google hosts that other services share, such as `www.googleapis.com` and `www.gstatic.com`, stay reachable; a custom list can add them. Scans of the local network have their own [Network device scans](advanced.md#devices-and-connectivity) switch.

=== "Custom hosts file"

    Under **Custom ad blocking** at the bottom of the Privacy tab, a custom hosts file or plain domain list can be uploaded from the browser:

    * **Supported format:** Standard hosts lines (`0.0.0.0`, `127.0.0.1`, `::`, or `::1` followed by a hostname) or one bare domain per line (up to 10,000 domains and 1 MB; lines redirecting to other IPs are skipped).
    * **Combine or replace:** Choose **Your file and Glasshouse's list** to merge the custom list with the active tier, or **Only your file** to block strictly the uploaded domains.
    * **Quick troubleshooting:** Toggle **Block its names** off to test whether a custom domain is breaking an app without deleting the uploaded file.

## Internet connection

Some apps, including AirPlay, can refuse to start when the router blocks
internet access for the TV. On supported TVs, open **Privacy → Advanced →
Internet connection** to choose how webOS checks connectivity.

* **LG check** keeps the standard LG check.
* **Custom check** sends a HEAD request to a public HTTPS address you choose.
  A 2xx response counts as online. The site sees your public IP address.
* **Simulate internet access** answers on the TV. Apps see an online status
  even if the router blocks the TV. This does not grant internet access.

Both alternatives still need a DNS answer for `lgtvonline.lge.com`.
Some TVs, such as an LG OLED42C24LA on webOS 9.2.2 and an OLED55C22LB on
webOS 10.3.1, count themselves online as soon as that lookup succeeds, without
loading the address. They already stay online when the router blocks the
internet, as long as it answers DNS, so the dashboard explains this instead of
offering the alternatives.
Confirmation requires a local response to ConnMan's probe. Some TVs report
general internet availability rather than a separate HTTP check result.
Use **Check now** to repeat the test. On the TV, pressing OK on
**Connection check** activates the next mode immediately, including the
custom site when you cycle through it. Edit the address in the web dashboard.

![Internet connection modes in the web dashboard](../screenshots/privacy-connection.png)

![Connection check in the TV dashboard](../screenshots/privacy-connection-tv.png)

## Full tab view

![Privacy tab: an overview of what is still on, then the ad and telemetry blocker, advertising identifier, the data collection agreements grouped by subject with toggles, what is running now, and custom ad blocking](../screenshots/privacy.png)

*Privacy controls, data agreements, advertising ID, LG telemetry blocking and custom ad blocking.*

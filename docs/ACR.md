# What LG's ACR does

Automatic content recognition (ACR) is how an LG TV works out what you are watching. LG's advertising company uses it to choose and measure adverts.

**To switch it off**, open the [Privacy tab](dashboard/privacy.md). To stop the TV contacting its servers too, switch on **Ads & telemetry** there.

## What it recognises

LG [says](https://www.lg.com/us/newsroom/corporate/statement-understanding-privacy-on-lg-smart-tvs) it listens to live TV, HDMI inputs and LG Channels, but not to apps such as Netflix or YouTube, and that it takes no screenshots or recordings.

LG's advertising company [describes it more broadly](https://lgads.tv/technology/): programmes, films, adverts, games and streaming apps, as they appear on the TV.

On a B8 (webOS 4.4), the software that does it can read the picture as well as the sound. LG's statement doesn't say which TVs it covers.

## What it is used for

LG's advertising company [offers advertisers](https://lgads.tv/technology/) people grouped by:

* the programmes, apps and genres they watch, and how much
* the devices, consoles and streaming services in the home
* region, city and ZIP code
* the adverts they have already seen

It also offers to [reach the same home](https://lgads.tv/solutions/) on phones, tablets and computers. LG says this needs a separate agreement.

## What one TV contacted {#what-one-tv-contacted}

A B8 in the UK was watched on 23 December 2026, for about 12 minutes from a restart in each run.

| | Recognition servers | Advertising servers |
| :-- | :-- | :-- |
| **LG's software, everything accepted, recognition running** | Yes | Yes |
| **LG's software, optional agreements declined** | None | Yes |
| **Glasshouse, blocking Ads & telemetry** | None | None |

* **Declining LG's agreements stopped recognition, but not the advertising servers.** The TV contacted those when LG's Content Store opened.
* **While recognition ran**, the TV sent about 30 KB in each run.
* **With Glasshouse**, the TV still reached LG for its clock, apps and updates.

This is one TV over a few runs. The connections are encrypted, so it shows who was contacted, not what was sent.

??? note "The servers and the runs"

    | | Runs | Recognition servers | Advertising servers |
    | --- | ---: | --- | --- |
    | LG's software, everything accepted, recognition running | 2 | `prov-lg`, `eu-acr21` or `eu-acr111`, `eu-bl-server`, `eu-clockskew` (all `.alphonso.tv`) | `gb.ad.lgsmartad.com`, `eu-ssp-pix.adstk.io` |
    | LG's software, everything accepted, recognition not running | 2 | `prov-lg.alphonso.tv` in one, which the home network blocked | `gb.ad.lgsmartad.com`, `eu-ssp-pix.adstk.io` |
    | LG's software, optional agreements declined | 2 | None | `gb.ad.lgsmartad.com`, `eu-ssp-pix.adstk.io`, and a lookup of `media.bidr.io` |
    | Glasshouse, blocking Ads & telemetry | 4 | None | None |

    `gb.ad.lgsmartad.com` is LG's. The others belong to other advertising companies. LG's setting to limit ad tracking was off in all six runs on LG's software. Recognition did not start in one of the three runs meant to include it, and why is not known.

## The settings that control it

LG says ACR stays off until you accept its **Viewing Information Agreement**. The Privacy tab lists the agreements behind it:

| On the Privacy tab | What it covers |
| :-- | :-- |
| **Screen content recognition** | ACR itself |
| **Screen recognition** | The consent for it. Which one the TV reads depends on its software. |
| **Ads based on what you watch** | Choosing adverts from it |
| **Sharing viewing data with data partners** | Passing it to other companies |
| **Personalised advertising** | Adverts based on your interests |

[ACR in detail](development/details/acr.md) has the sources, and how it differs between TVs.

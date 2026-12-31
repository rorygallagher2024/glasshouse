---
search:
  exclude: true
---

# LG's ACR in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [LG's ACR](../../ACR.md).

## Overview

Automatic content recognition (ACR) is how an LG TV works out what is being
watched on it. This page sets out what LG and its advertising arm say the data
is for, what the firmware on the tested TVs shows, and which Glasshouse
controls act on it. Claims are LG's own unless marked otherwise.

## Who receives it

LG Ad Solutions, formerly Alphonso, is LG's majority-owned advertising
business. Alphonso ran ACR for LG before the takeover, and its servers
(`prov-lg.alphonso.tv`, `eulacheck.alphonso.tv`) are still the ones the
firmware contacts to set ACR up. LG Ad Solutions advertises reach across
49 million addressable TVs in the US and 216 million worldwide
([factsheet](https://lgads.tv/exclusive-factsheet/)).

## What it recognises

LG Ad Solutions describes its ACR as measuring viewing "at the glass level":
programmes, films, ads, games and streaming apps as they appear on the TV,
across broadcast and streaming ([technology](https://lgads.tv/technology/)).

LG's own statement of 12 September 2026 is narrower. It says ACR uses audio
fingerprinting, collects no screenshots or recordings, and runs on live TV,
HDMI inputs and LG Channels but not inside third-party apps such as Netflix
or YouTube
([statement](https://www.lg.com/us/newsroom/corporate/statement-understanding-privacy-on-lg-smart-tvs)).
The statement followed an investigation by Gamers Nexus and Level1Techs,
which reported ACR fingerprinting both audio and video, including HDMI
sources ([summary](https://tbreak.com/lg-smart-tv-privacy-gamers-nexus/)).

On the B8 (webOS 4.4, firmware 05.50.70) the ACR client, `acr2`, contains
both an audio capture path and a video capture path that can read the
displayed picture or the incoming source, and its service reports a video
capture status and speed. The statement does not say which models or
firmware its description covers.

## What it is used for

LG Ad Solutions lists the audiences advertisers can buy from ACR data
([technology](https://lgads.tv/technology/)):

* viewers of particular shows, networks, apps, services and genres;
* the devices and pay-TV or streaming services a household uses, loyalty to
  them, and when it subscribes or cancels;
* which games consoles and titles are played;
* how much TV is watched, including light and heavy viewers, cord cutters and
  ad skippers;
* region, city and ZIP code;
* which ads have already been seen, and how often.

It also offers to reach "the connected LG household beyond the TV" on phones,
tablets and computers, and to measure campaigns by reach, frequency,
attribution and brand lift ([solutions](https://lgads.tv/solutions/)). Neither
page says how a TV is linked to other devices. Industry practice is to match
on the shared home IP address
([AdExchanger](https://www.adexchanger.com/ad-exchange-news/the-marketers-guide-to-acr-tech-in-smart-tvs/)).
LG's statement says that sharing for interest-based and cross-device
advertising needs consent beyond the Viewing Information Agreement.

## What controls it

LG says ACR is off until the Viewing Information Agreement is accepted. A
packet capture of a factory-reset LG OLED (model and firmware not given)
showed the TV contacting `eu-acr86.alphonso.tv` on port 4433, and looking up
`FI.info.lgsmartad.com`, while its setup was still showing the agreements
with nothing accepted. That shows the connection, not whether recognition
was running
([Huttunen, Fabricati Diem](https://fabricati-diem.inform.social/post/deshittification-as-a-service-part4-the-factory-reset-privacy-trap/)).

Several agreement flags decide whether ACR runs and what its data may be used
for; the Privacy tab lists each under a descriptive name:

| Flag in the Privacy tab | Controls |
| --- | --- |
| Screen content recognition | ACR itself, where the ACR client reads it |
| Screen recognition (GDPR consent) | the EU consent record for ACR |
| Screen recognition (master consent) | ACR on webOS 4.10; on firmware with a service that places ads over live TV, read by it with personalised advertising |
| Ads based on what you watch | using recognised content to choose ads |
| Sharing viewing data with data partners | LG and Alphonso passing viewing and device data to other companies |
| Personalised advertising | interest-based ads |

Which flag the ACR client, `acr2`, reads differs by firmware. On a C9
(webOS 4.10.2, firmware 05.50.00) it names `acrOnAllowed`, the master
consent, and not `acrAllowed`
([#629](https://github.com/rorygallagher2024/glasshouse/issues/629)).
Glasshouse's ACR switch sets the TV's Live Plus setting and whichever of the
two flags the client on the TV names, or `acrAllowed` where it names
neither. Withdrawing the master consent withdraws the agreements it rests on,
and with them any other flag resting on those agreements. Which flag starts
ACR has not been confirmed: on that C9 none of them did while the ad
blocker kept the TV from authenticating with LG.

Switching the flags off stops the TV acting on them. The ad blocker's **Ads &
telemetry** mode also blocks the Alphonso servers LG Ad Solutions runs ACR through, so a TV
that still has a flag on, or re-enables one after a firmware update, has
nowhere to send the data.

## What one TV contacted

An LG B8 (OLED65B8SLC, webOS 4.4.3, firmware 05.50.70) in the UK was watched on 23 December 2026 for the advertising and recognition servers it looked up or connected to. Each run was about 12 minutes from a restart: Live TV, then LG's Inputs, Content Store and Settings.

| | Runs | Recognition servers | Advertising servers |
| --- | ---: | --- | --- |
| LG's software, every agreement accepted, recognition running | 2 | `prov-lg`, `eu-acr21` or `eu-acr111`, `eu-bl-server`, `eu-clockskew` (all `.alphonso.tv`) | `gb.ad.lgsmartad.com`, `eu-ssp-pix.adstk.io` |
| LG's software, every agreement accepted, recognition not running | 2 | `prov-lg.alphonso.tv` in one, which the home network blocked | `gb.ad.lgsmartad.com`, `eu-ssp-pix.adstk.io` |
| LG's software, optional agreements declined | 2 | None | `gb.ad.lgsmartad.com`, `eu-ssp-pix.adstk.io`, and a lookup of `media.bidr.io` |
| Glasshouse, with **Ads & telemetry** blocking on | 4 | None | None |

* **Declining the agreements stopped recognition, not the advertising servers.** `gb.ad.lgsmartad.com` is LG's. The other two names belong to other companies' advertising services.
* **The advertising servers were contacted when LG's Content Store opened**, not while watching Live TV.
* **While recognition ran**, the TV sent about 30 KB to the `eu-acr` server in each run. `cdn-aas-campaigns.alphonso.tv` was also contacted in two of the four runs with the agreements accepted.
* **Glasshouse does not stop every connection to LG.** On **Ads & telemetry** the TV still reached LG's servers for its clock, app store and updates.

The connections are encrypted, so this shows which servers were contacted and how much was sent, not what was in it. It is one TV, in one country, over a few runs. LG's separate setting to limit ad tracking was off in all six runs on LG's software; switching it on might change what is contacted. Recognition did not start in one of the three runs meant to include it, and why is not known.

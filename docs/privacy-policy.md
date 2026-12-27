# Privacy policy

*Last updated: 26 December 2026*

Glasshouse collects no personal data. It has no accounts, analytics, advertising or crash reporting, and sends nothing about you or your TV to the developer.

This policy covers Glasshouse itself: the software on the TV and its dashboard. The [Privacy tab](dashboard/privacy.md) covers what LG's software collects and how to switch it off.

## What stays on the TV

Glasshouse keeps its settings and history on the TV, in `/var/lib/tvweb`. Depending on what you use, that includes:

* Passwords, tokens and logins you enter, such as those for Home Assistant, MQTT and TV playlists. The dashboard's own password is kept only as a hash.
* Pictures you add and channels you choose.
* Watch time, which is off until you switch it on. **Clear history** on the Server tab deletes it.
* Logs, which can name the apps in use and devices on your network.

By default, anyone on your home network can open the dashboard. [Security](SECURITY.md) explains how to set a password.

## What it connects to

Glasshouse connects to outside services only for the features you use. As with any website, the service sees your internet address.

| Feature | What it contacts |
| :--- | :--- |
| Updates | GitHub, when you check for or install one, or once a day if you switch that on |
| Community catalogue | GitHub, when you open a tab that lists it, or install or update something from it |
| Installing apps | The Homebrew Channel's repository, GitHub, and any other source you add |
| Weather from the internet | Open-Meteo, with the place you search for or its coordinates |
| Picture frame collections and downloadable wallpapers | The museum or archive you pick, or GitHub |
| Immich albums in Picture frame | Your Immich server |
| TV channels, radio, news and video backgrounds | The addresses you add, and the public list you pick from |
| Missing logos for the TV's own channels | GitHub, for the logos of the channels on the TV, if you switch it on |
| Recommended row on Glasshouse Home | The streaming apps' own servers, for the pictures on their cards |
| Search on Glasshouse Home | LG's search service, with what you type, and your Jellyfin server if you add one |
| DNS for one app | The DNS service you choose, with that app's lookups |

It also connects to services you set up yourself, such as Home Assistant, an MQTT broker, or a log or time server, and to any other address you enter.

[What the dashboard changes on the TV](TV-CHANGES.md#network) lists the addresses and how often each is contacted.

## Reporting a problem

**Report a problem** opens GitHub in your browser. A compatibility report fills in details of the TV for you to check. Nothing is sent until you submit it, and issues on GitHub are public.

## Other software

Add-ons, screen savers and launchers made by other people run on the TV and may connect to services of their own. The [Android app has its own privacy policy](https://github.com/rorygallagher2024/glasshouse-android/blob/main/PRIVACY.md). This documentation is hosted by GitHub Pages and loads its fonts from Google. Each of these companies has its own privacy policy.

## Changes and questions

Changes are made on this page, and its history is [on GitHub](https://github.com/rorygallagher2024/glasshouse/commits/main/docs/privacy-policy.md). Questions can be raised as [an issue](https://github.com/rorygallagher2024/glasshouse/issues), which is public.

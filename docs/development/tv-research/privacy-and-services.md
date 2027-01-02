# TV research: Privacy, ad blocking, services and notifications

Consents, ACR, ad blocking and hosts layers, LG cloud uploads, regional service coverage, dynamic/blocked services, LG account sign-in, device scans, toasts and network checks.

Back to the [TV research index](../TV-RESEARCH.md).

## DNS-only connectivity checks (webOS 9 and 10)

ConnMan 1.35 on an OLED55C22LB (webOS 10.3.1, executable build ID
`23cc9b42236b20dcb07b3a74f2bc1f56088d30f6`) selects a DNS-only online check
when `TakeDnsIpResolutionAsOnline=true` is set under `[General]` in
`/etc/connman/main.conf`. Disassembly showed separate DNS-only and HTTP paths,
with the setting read at daemon startup. The Luna `checkinternetstatus`
request sets the service's `RunOnlineCheck` property, but in DNS-only mode no
HTTP request is sent. An OLED42C24LA (webOS 9.2.2) has the same setting.

Bind-mounting a copy of `main.conf` with the setting false and restarting
ConnMan brings the HTTP check back, and simulation then confirmed within 5
seconds on the OLED42C24LA. The mount does not survive a reboot, so it would
need a ConnMan restart, and a few seconds offline, at every start. As these
TVs already count themselves online whenever the lookup succeeds, which the
alternatives need anyway, Glasshouse does not offer the check on them.

## AirPlay and the ConnMan probe (OLED65C68LA, webOS 11)

On this TV, ConnMan 1.35 uses `http://lgtvonline.lge.com/` for the IPv4
check in `/etc/connman/main.conf`. With internet access blocked at the router,
AirPlay reported that it needed a network connection after a restart.
A local HTTP 200 response with `X-ConnMan-Status: online` let ConnMan report
online and AirPlay screen mirroring worked over the LAN.

## Toasts as the screen comes on (C4, webOS 10.3.1)

A toast sent through `com.webos.notification/createToast` in the moment
`turnOnScreen` brings the screen back is accepted (`returnValue: true`) but not
seen. The same toast sent with the screen already on is. Screen-time limits
wait 5 seconds after the screen comes on before sending one.

`turnOffScreen` while LG's screen saver is showing does not hold: tvpower goes
from Screen Saver to Screen Off and back to Active 0.2 s later, with the screen
on. From Active it holds. Screen-time limits dismiss the screen saver with
Back first, as the screen saver tab does.

## Toasts with an icon (C1, webOS 6.5.1)

`Toast.qml` knows three `type`s. `standard`, the default, is the toast at the
bottom center, text only: its icon slot is 0 wide. `advanced` is the same
900-wide toast at the bottom with a 66 icon, and is clickable when it has an
`action`. `light` is the small toast that slides down at the top right, 50%
black, with a 36 icon, between 150 and 450 wide. The icon is `iconUrl`, a local file:
`SystemUI/Notification/Toast.qml` passes it through `Utils.applyImagePath`.
Sizes are at 1080p (`NotificationStyle.qml`). A toast stays about 5 seconds
whatever is asked.

On a B8 (webOS 4.4.3), `createToast` refuses `type: advanced` with "Message
is not parsed", with or without `iconUrl`; `light` and `standard` work, `light`
with its icon. A C2 (webOS 9.2.2) shows all three.

## Silencing or restyling LG's notifications (C2, webOS 9.2.2)

Silencing is not worth building on what LG offers. Restyling works from inside
the compositor (below). Tried on an OLED42C24LA.

- **`notification/disable` is not a switch for LG's messages.** It stops
  toasts, alerts (the dialogs with buttons, warnings among them), PIN prompts
  and input dialogs together. There is no way to name one kind.
- **`exceptions` lists who may still send,** by caller. A toast from a listed
  caller was shown and one from another was refused. LG sends its own from
  many services, so a list would have to name every one worth keeping, and one
  that is missed is lost with nothing said.
- **Switched off with `exceptions`, it can stay off.** `enable` was then refused
  to any other caller ("Caller does not exist in the exceptions list."), and
  `luna-send` is another caller each time, its name ending in its process id. A
  second list is refused with "exceptions already set". It had not worn off
  after 130 seconds, whatever `DisableThreasholdTimer: 120` in
  `/usr/palm/notificationmgr/config.json` is for. The state is in
  `/tmp/notificationmgr/status.json`, which a restart of the TV clears; killing
  `notificationmgr` and removing the file did too.
- **Switched off without `exceptions`, any caller can undo it.** That is what
  Glasshouse does for 4 seconds after the Alexa button.
- **The look is read once.** The colours, corners and sizes are in
  `SystemUI/Notification/NotificationStyle.qml`. With a changed copy
  bind-mounted over it, a new toast still had LG's colours: the compositor had
  the file loaded. A theme made that way would need the compositor restarted at
  every start of the TV, which closes what is on screen.
- **The loaded style can be changed in place.** The key filter runs inside the
  compositor. From `views.starfishVolume` it can go up to the top item and down
  to the one with `objectName` `toastView`, whose `style.toast` holds LG's
  values as writable properties: `lightBackgroundColor`, `backgroundColor`,
  `lightOpacity`, `backgroundRadius`, `lightIconSize`, `lightTextColor` and the
  rest. Set there, the next toast of each type had the new colours, corners and
  icon size, with nothing restarted. `Toast.qml` fixes the thin border's colour
  and the slide, so those stay LG's. The Appearance tab offers this
  as a switch. Not tried after a restart of the TV, on webOS 4, or on webOS 11,
  whose key filters are native.
- **Light toast shadows on webOS 5.6.2:** `Toast.qml` draws three fixed image slices over the background. They retain LG’s original shape when the background radius changes. The filter clears their image paths while restyling and restores them with LG’s other values.
- **Dolby Vision opacity on webOS 5.6.2:** The audio service sends its light toast with `opacity: 0.7`. `ToastView.qml` applies that opacity to the whole toast, independently of the background style. While restyling is on, the filter sets the model opacity to 1 so the chosen background transparency takes effect; it restores the original value when switched off.
- **The HDR and Dolby Vision notices look like ordinary light toasts.**
  `/usr/sbin/pqcontroller` names `createToast` and `light_toast_icon_hdr.png`,
  and `/usr/share/pqcontroller/images` has that picture and
  `light_toast_icon_dolby.png`. Light toasts sent with those pictures took the
  changed style. A notice set off by a real HDR source has not been watched.

What Glasshouse sends itself, such as messages from Home Assistant, it could
draw in a window of its own instead of as a toast.

## Debugger firewall coverage on the B8 and C2

On an OLED65B8SLC (webOS 4.4.3) and an OLED42C24LA (webOS 9.2.2), the IPv4 block on port 9998 was present. Both had IPv6 addresses and an `ip6tables` executable, but the kernel lacked `ip6_tables`. The debugger listened on IPv4 only at the time of the check. A missing IPv6 rule alone does not show that the debugger accepts IPv6 connections.

## No firewall in the kernel (50QNED80A6A, webOS 10)

A 50QNED80A6A on firmware 33.31.61 (LG's webOS 25, kernel 5.4.268, rooted
with Dangbro) has `iptables` 1.8.7 (legacy) but no packet filtering in its
kernel: `iptables` fails with `can't initialize iptables table 'filter'` after
`modprobe` finds no `ip_tables` module, `/proc/net/ip_tables_names` and
`/proc/net/netfilter` do not exist, and there is no `nft`. Developer Mode's
debugger on port 9998 stays reachable from the network (#699).

`/etc/systemd/system/scripts/webapp-mgr.sh` exports `ENABLE_INSPECTOR=1` and
starts WebAppMgr with `--remote-debugging-port=9998` whatever the mode (its
comment says "if in developer mode", but nothing tests for it). With Developer
Mode on (`/var/luna/preferences/devmode_enabled` is a directory), both a C2
(webOS 9.2.2) and the second TV in #699 listen on `0.0.0.0:9998`. An earlier
note here that a C2 did not listen on 9998 was mistaken. LG's browser engine,
`/usr/lib/libcbe.so`, names `remote-debugging-port` but no
`remote-debugging-address`, so the debugger cannot be bound to loopback by a
switch: without a firewall, only leaving out the port switch, which needs
WebAppMgr restarted, or turning Developer Mode off closes it.

A 50NANO753PR on firmware 03.53.45 (webOS 6.5.3, kernel 4.4.84) has no
`ip_tables` either, and no `tcpdump` or `strace`. A 50QNED87A6D on firmware
43.22.74 (webOS 11.2.0, #3048) also lacks `ip_tables` in its kernel, leaving
port 9998 open to the network.

## What a long hosts file costs (C2, webOS 9.2.2; B8, webOS 4.4.3)

Each `getaddrinfo` or `gethostbyname` reads `/etc/hosts` from the top, so its
length is paid on every lookup, for blocked names and all others. Measured with
Python's `gethostbyname` for the last name in the file, median of 12, in a
private mount namespace (`unshare`), which left the TV's own file alone:

| Names | Size | C2 | B8 |
| ----: | ---: | ---: | ---: |
| 500 | 17 KB | 0.2 ms | 0.8 ms |
| 10,000 | 350 KB | 4.2 ms | 14.4 ms |
| 50,000 | 1.8 MB | 21.4 ms | 72.8 ms |
| 150,000 | 5.3 MB | 64.4 ms | 218.4 ms |

Chromium may keep its own copy of the file; that was not measured. The custom
ad blocking limit of 10,000 names keeps the cost near 15 ms on the B8.

## LG's device scans (webOS 9.2.2, C2; #244)

On 13 November 2026, an OLED65C43LA owner (webOS 10.3.1, firmware 33.31.61)
reported periodic scans despite **Network device scans** being off, separately
from Auto device detection and Privacy's Everything tier. This is an unresolved
enforcement report, not a verified capture identifying the scanner. The switch
in stats reflects the saved disabled-services list, not the process or stub's
current state. `services.isStubbed()` checks for a mount at the executable's
path without checking its contents; enforcement retries after 30 s and every
five minutes. The report alone cannot distinguish a missing or ineffective
stub from another scanning process.

The owner's later Pi-hole log recorded 253 PTR queries at 11:40:17–18 CET on
13 November. The TV's boot-hook log started at 11:40:14, the server listened at
11:40:24 and its clock gate closed at 11:40:25. A later read-only check found
the scanner executable byte-for-byte equal to Glasshouse's stub. That snapshot
does not identify the process responsible for the earlier sweep. A
`de.nextlgsdp.com` query at 11:41:17 was after the gate closed; its originating
process and resolver path remain unidentified.

`iconnectivity` (UEI QuickSet) reverse-looks-up every address on the TV's
/24. On a C2 with `other.ueiEnable` off, opening the Home Hub's page for
connecting other devices sent 759 PTR queries in two minutes (three passes),
and nothing periodic followed. A reporter's TV sent all 253 every 5 minutes
(1.6 s each pass) alongside `www.ueiwsp.com`, and `discovery.meethue.com`
every 1.5 to 3.5 minutes; the C2 asks for the latter too. Other C1 (webOS
6.5.3) and C3 owners report the same with Auto device detection off.
Its state is in `/mnt/lg/cmn_data/iconnectivity` (`environ.conf` holds
`ueiEnable`; `qs_data/discovered_devices.db` is a SQLite table of the devices
it found).

- **A sweep is asked for.** One `luna://com.webos.service.ics/iot/getAllIoTDevices`
  call, the Home Hub's, started a pass of all 253 addresses within 5 s, with
  the stored device list intact, and nothing followed for 6.5 minutes. With
  no such call, 12 minutes with the device list emptied and 12 minutes with
  `ueiEnable` on each sent none; the emptied list refilled to 17 devices
  from other discovery. A TV that sweeps every 5 minutes has something
  asking every 5 minutes. `ls-monitor` shows the caller: the `TX call` lines
  to `com.webos.service.ics` name the sender and the app it acts for.
- **`/etc/hosts` does not answer them.** With the table naming all 253
  addresses as themselves, mounted where `iconnectivity` sees it, and
  `gethostbyaddr` answering from it, a sweep still sent 252 PTR queries.
  `iconnectivity` sends them to the DNS relay in `/etc/resolv.conf`
  (`connmand`, at `127.0.0.1` and `::1`), one socket per query, without the
  name service lookup that reads `/etc/hosts`, and `connmand` forwards them.
  Answer device scans on the TV (#1146) was built on the opposite reading,
  and was taken out.
- **The firewall cannot pick them out.** The C2's kernel offers only the
  `icmp`, `udp`, `tcp` and similar matches, no `string`, `u32`, `owner` or
  `bpf`, so a rule cannot tell a PTR query from any other DNS query, and
  `iconnectivity` runs as root like the rest. Sending all DNS through a relay
  on the TV would make every lookup depend on it.
- **Its own controls.** `com.webos.service.ics/debug/setDebugCmd`
  (`{ "debugCmd": "showTimerList" }` and others) answers `returnValue: true`
  and logs nothing, even with the `ICS` log contexts at `debug`; its strings name IP discovery
  methods (SubnetScan, Reverse DNS, mDNS, UPnP) and a device polling
  interval, with no luna method found that switches one off.
- **A stub holds it down.** `ls-hubd` starts it from
  `/usr/share/dbus-1/system-services/com.webos.service.ics.service`
  (`Type=dynamic`, `Exec=/usr/sbin/iconnectivity`) at each call, so killing
  it lasts until the next one. With a script that exits at once bind-mounted
  over `/usr/sbin/iconnectivity`, calls got no reply and nothing ran; the
  mount reached the app jails' copies too, and one `umount` took them all
  away, after which the next call started it again. `ps` and `pidof` do not
  list it: its executable link in `/proc` does.
- **What asks on webOS 11.** On an OLED65C2PUA (webOS 11.2.0, firmware
  43.21.74), `com.webos.iotframework` called `/iot/getAllIoTDevices` every
  300 s. It is started the same way (`Type=dynamic`,
  `/usr/palm/services/com.webos.iotframework/com.webos.iotframework`). The
  C2 on webOS 9.2.2 does not have it.
- **An hourly sweep is left.** On an OLED65C34LA (webOS 11.2.0, firmware
  43.21.71), with `iotframework` held down by a bind-mounted stub, the
  5-minute sweeps stopped and a full one came an hour later, then none for
  15 minutes. What asks for it, or whether `iconnectivity` keeps a timer of its
  own, was not found. Holding `iconnectivity` down stops it as well.
- **It is also universal control's IR blaster.** LG's settings and
  connection apps ask `com.webos.service.ics/blaster/` (`getURLforUEIDevices`,
  `deleteIPConnectionHistory`), and the input app reads a set-top box's set-up
  from it. On the C2, `blaster/getURLforUEIDevices {}` answered at once with
  QuickSet running (error 322, with no box set up) and not at all with it held
  down. Two owners with it held down had a set-top box stop answering the
  Magic Remote a few seconds after the TV started, and LG's Universal Remote
  settings spin and fail, until it was back (an A1 on webOS 6.3.1, a C2;
  #1266).

## `ls-monitor` restarts the TV (webOS 10.3.1, C5)

Running `ls-monitor` on the C5 made `ls-hubd` open a monitor socket per
service until it ran out of file handles (`Too many open files`, about 360 in
use normally, limit 1024). faultmanager recorded `fd leak is happened on
"process = ls-hubd"` in `/var/spool/faultmanager` and answered the next
suspend request with `rebootToSuspend`, so the TV restarted with
`PowerOnReason: rebootByFault` at its next standby. It happened both times
`ls-monitor` was run, and not without it.

## Consent flags on a CX and a C5 (webOS 5.6.2 and 10.3.1)

How the flags are rebuilt from the agreement documents is described in
IMPLEMENTATION.md; this is what two more firmwares showed.

- **Which flags exist.** Two CX on the same firmware and a C5 all have
  `acrAdAllowed`, `acrAllowed`, `acrGdprAllowed`, `acrOnAllowed`,
  `additional1Allowed`, `additionalDataAllowed`, `cookiesAllowed`,
  `customAdAllowed`, `customadsAllowed`, `generalTermsAllowed`,
  `marketingOnAllowed`, `networkAllowed`, `remoteDiagAllowed`,
  `thirdPartySharingAllowed`, `voiceAllowed` and `voice2Allowed`. Only the C5
  has `additional2Allowed` and `additional3Allowed`; only the CX have
  `takeOnAllowed`. `shoppingOnAllowed` was on the C5 and one of the two CX,
  so the same firmware can differ.
- **What rests on what.** `generalTermsAllowed` rests on `S_SVC` (Terms of
  Use) and `S_PRG` (Privacy Policy); on the C5 so does `additional3Allowed`.
  `networkAllowed` rests on no document.
- **A flag written off with its documents left accepted comes back at boot.**
  With every flag written off on its own, a reboot of all three put
  `generalTermsAllowed` back on, and `additional3Allowed` on the C5. All the
  others, `networkAllowed` among them, stayed off.
- **`networkAllowed` off** stops nothing visible: on a CX with it off, YouTube
  and Netflix opened to their profile screens and the Content Store listed
  apps, with some pictures missing. It held through a reboot on all three.
- **The Terms gate (CX).** With `S_SVC`, `S_PRG` or both withdrawn, the TV
  set `generalTermsAllowed` off at its next boot, and then YouTube, Netflix
  and the Content Store each opened `com.webos.app.eula` (LG's User
  Agreements screen) instead, on six of nine launches; the Home key on it
  asked whether to end User Agreements. With both accepted and the flag
  written off, launches were blocked at once. Accepting both again and
  setting the flag opened the apps without a restart. So the gate is the
  flag, which the TV sets at boot only when both documents are accepted.
  `chpAllowed` went off with the terms and stayed off after they came back.
- `general.launchEulaByHome` was already false on a CX and the C5; on the C5
  only the first-use app names it. Not tried.

## What `additional3Allowed` does (webOS 11.2.0, C6)

On an OLED55C6RLA (Russia, firmware 43.21.69), `additional3Allowed` is on and
the privacy tab had no description for it.

- `eulaInfoNetwork.json` maps the `additional3` group to `S_SVC` and `S_PRG`
  only, the same as `generalTermsAllowed` and `chpAllowed`.
- Of everything under `/usr` and `/etc`, only `/usr/sbin/sam` names it. It
  is one of `additional1Allowed` to `additional5Allowed`, which sam reads in
  its launch-time EULA check (`check_eula_from_cache`,
  `eula_is_not_allowed`). The check holds back an app whose `appinfo.json`
  names a group in `requiredEULA` that is off.
- No app asks for `additional3`. In `requiredEULA`, LG's apps in
  `/usr/palm/applications` and `/mnt/otncabi` name `generalTerms` (21) or
  `acrOn` (12). The store apps installed (Okko, VK Video, Kinopoisk,
  Rakuten TV, Deezer, Lampa) name `generalTerms`.

So on this firmware the flag allows and blocks nothing. Whether it comes back
on at boot here, as it did on the C5, was not tried.

## Privacy settings and what reads them (webOS 10.3.1, C5)

Readers were found by searching `/usr` and `/etc` for each key, so a reader
that builds the name at run time would be missed.

| Key | C5 value | Read by | Effect found |
|---|---|---|---|
| `option.dbgLogUpload` | true | `uploadd`, `PmLogDaemon` | Not in LG's menus (`ui.visible: false`). Once seen back on after a boot, with `uploadd` running 73 s in although its unit had been masked under `/run`. |
| `option.faultLogUpload` | false | `uploadd`, `remotediag`, `prosense`, `PmLogDaemon`, Settings, first use | Its description limits it to `KOR, USA`. |
| `option.usageCare` | true | Settings only | The Usage Care menu entry, which opens Family Care. Family Care's own code never reads it; its screen-time lock reads the `parentalControl` keys, and it has no network code. |
| `option.thirdPartyCookie` | `on` | the HbbTV plugin of WebAppMgr, Settings | HbbTV only. Values `on`, `off`, `onByUser`, `offByUser`. |
| `general.voiceLongDistance` | on | `voiceinput` | Off or on, no capture device was opened in Active or Active Standby; detection may run on the sound chip, so not settled. |
| `option.watchedListCollection` | `on` | none found (only `tvdataexchanger/spec.xml` names it) | Unknown. |

The CX has `voiceLongDistance` and `watchedListCollection` but none of the
other four. On both, `general.lmt` (Limit Ad Tracking) read on; the
advertising ID read `limitTracking: true` only after a reboot, while the
advertising service had not answered before it.

Others with no effect found:

- `option.webOSPromotionVideo` (on/off): nothing outside LG's settings
  definitions names it, on either TV.
- `general.homeAutoLaunchMode` (`full`) on the CX: no reader found.
- `general.powerOnScreen` takes only `todays` and `liveTv`, and only the
  broadcast service (`legacy-broadcast`) reads it.
- `hotelMode.enablePowerOnDefaultVolume` and `powerOnDefaultVolume` are set
  by LG's installation menu together with hotel mode itself. On the C5
  `audiod` reads the first; on the CX nothing outside that menu does. Not
  tried.

## LG host names in the firmware (webOS 5.6.2, CX; webOS 10.3.1, C5)

A search of `/usr` and `/etc` for names under `lgtvcommon`, `nextlgsdp`,
`lgtviot`, `lgthinq`, `ngfts`, `wiselg`, `lggalleryplus` and `lgsmartad`. None
of these was seen in a network capture; they are only what the firmware can
name.

- **Region prefixes.** Many names appear bare and with `aic.`, `eic.`,
  `eu.`, `kic.` and `us.` in front (`cdpbeacon`, `cdpsvc` and `wau` under
  `lgtvcommon.com`, `info.lgsmartad.com`), or as `aic-`, `eic-`, `kic-` and
  `qt2-` forms (`ngfts.lge.com`, the `lgthinq.com` services). A hosts entry
  blocks only the exact name, so the prefixed forms need their own lines.
- **Names held with a leading dot**: `.api.lgtviot.com` and `.lgtviot.com` on
  the CX, `.lgtviot.com`, `.buddy.lgtviot.com` and `.pnv.lgtvcommon.com` on the
  C5, which suggests the firmware puts a prefix in front at run time. Not
  confirmed.
- **CX only**: `fooddelivery`, `cpv` and `qt2-kic.imagesvc` under
  `lgtvcommon.com`. **C5 only**: the `nextlgsdp.com` names (`ibs`, `ibsstat`,
  `rdx2`, `qt2-US`), `dev-ruc-ngfts.tv.wiselg.com`, and `cpauth`,
  `qcardservice`, `rdl`, `wiseconfig`, `wiseresource` and `videoads` under
  `lgtvcommon.com`.
- **Both**: `nudge`, `recommend`, `rdx`, `homeprv`, `netflixvoice` and
  `videoacr` under `lgtvcommon.com`; `api`, `push` and `sports` under
  `lgtviot.com`; `ad`, `info` under `lgsmartad.com`.
- No `lggalleryplus.com` in either.

## Stale hosts copies across clock sync (C4, webOS 10.3.1)

On 12 November 2026, an OLED65C43LA running Glasshouse 0.143.1 with Everything
enabled held a correct 9,799-byte `/etc/hosts`. `getent hosts` answered `::`
for `de.nextlgsdp.com`, `eic.tv.wiselg.com` and `ngfts.tv.wiselg.com`.
Chromecast's running jail held an 8,104-byte ordinary copy, byte-for-byte the
pre-clock table, missing all 33 clock-delayed names. Its copy was dated six
seconds before the server reported the clock already valid and skipped the
grace period. A separate Python process chrooted into that jail resolved
`de.nextlgsdp.com` to public IPv4 addresses; the main hosts file blocked it.
This proves a resolver bypass through the stale copy, not which app caused
each earlier Pi-hole entry or that an HTTPS upload succeeded.

The running `lg.thinqai.adapter` and voice performer's jails held LG's
234-byte file with no blocker entries. YouTube's copy matched the current
table. Reboots can repeat the ordering: copying before the blocker starts
or the clock gate closes leaves a running app behind. Synchronization must
cover existing copies after each table change and the jailer's later resets,
including jails for background services.

Read-only owner checks of build `681736d5` on 13 November found all ten listed
jail hosts files equal to the TV's table, including Chromecast, ThinQ, voice,
YouTube and Netflix. `getent hosts` returned `::` for `www.ueiwsp.com`,
`de.lgeapi.com`, `de.nextlgsdp.com` and `eic.tv.wiselg.com`. These establish the
copies and the queried resolver's state at that time; they do not establish
that every running client consults them or prevent requests before startup.

## Regional service coverage

An owner's Pi-hole log reports `de.ibs.nextlgsdp.com`, `de.lgeapi.com`,
`eic.lgtviot.com` and `eic-connect-client.lgthinq.com` with Everything selected.
These are reported DNS lookups, not a project network capture or proof of a
successful connection. A hosts entry for `nextlgsdp.com` or `lgtviot.com`
cannot cover their subdomains.

The firmware string search above names `ibs`, `ibsstat`, the ThinQ API, push,
sports and buddy families, and LG's dotted and hyphenated regional prefixes.
[Own Your Glass's extracted SDX configuration](https://github.com/JulioFerrero/own-your-glass/blob/main/etc/blocklist-oyg.txt)
also identifies `ibs.nextlgsdp.com` and `ibsstat.nextlgsdp.com` as the
`ibis_secure` and `ibis_stat_secure` services, and names `common.lgthinq.com`
and `connect-client.lgthinq.com` for ThinQ. This establishes service names,
not the payloads sent by each regional endpoint.

Everything expands these service families with LG's known regional prefixes
and the TV's country; ThinQ Connect uses `aic-`, `eic-` and `kic-`. Generated
siblings are coverage derived from those patterns, not observed traffic on
every region's TVs. They remain in Everything because account, store and
ThinQ features may depend on them. New names under `nextlgsdp.com` keep the
existing wait for a valid clock. `lgtvonline.lge.com` remains the connectivity
check described below.

### Additional hostnames reported on the C4

On 13 November 2026 the same owner reported these names after updating main
and restarting the TV. DNS activity alone does not identify a request's
payload or prove that a connection succeeded. Post-startup checks of the
synchronization are described above; the earlier DNS activity does not identify
an individual app's resolver behavior.

| Names reviewed | Coverage and evidence |
| :--- | :--- |
| `de.nextlgsdp.com`, `de.lgeapi.com`, `eic.tv.wiselg.com` | Already in Everything. SDP and WiseLG names wait for the clock; stale jail copies can omit them after that wait ends. |
| `eic-ngfts.lge.com` | Added to Everything alongside `aic-ngfts.lge.com`; Home search's poster URLs above use this European host. |
| `www.ueiwsp.com` | Added to Everything alongside the bare domain; also observed alongside the device scans above. Blocking this cloud host does not stop the LAN PTR sweep. |
| `eic-ocp.lgtviot.com` | Added as an exact reported alias. A read-only string search on the C4 found `ocp.lgtviot.com` in `/usr/sbin/ocpservice`; this does not establish the regional endpoint's payload. |
| `eic-gfts.tv.wiselg.com` | Added as an exact reported alias, with the WiseLG clock gate. Its function has not been independently established. |
| `device-provisioning.googleapis.com` | Added to Everything: Google's FCM network documentation lists it alongside `mtalk.google.com`. The lookup does not identify which TV component used it. |
| `clients1.google.com` | Left out: Google lists certificate-revocation checks and app approval among its uses. No request path was captured on this TV. |
| `clients2.google.com` | Left out: Google documents both crash/WebRTC update logs and extension downloads here. No request path was captured on this TV. |
| `www.googleapis.com` | A later reported lookup; left out because Google documents shared APIs and connectivity probes here. The hostname alone does not establish telemetry. |
| `clients3.google.com`, `clients4.google.com` | Left out: shared Google services, including clock synchronization and crash reporting, rather than a dedicated LG tracking endpoint. |
| `tools.google.com` | Left out: Google documents update configuration for Omaha here. Its use on this TV is unverified. |
| `www.gstatic.com` | Left out: Google documents shared sign-in assets and connectivity probes here. |
| `clients3` | Left out: a bare label is a different query from `clients3.google.com`; its origin is unknown. |

[Google's FCM network requirements](https://firebase.google.com/docs/cloud-messaging/network-configuration)
identify the provisioning endpoint. Its
[Android Enterprise requirements](https://support.google.com/work/android/answer/10513641?hl=en)
describe the shared `clients` hosts, and the
[Chrome endpoint reference](https://support.google.com/chrome/a/answer/6334001?hl=en)
describes Omaha, static assets and connectivity checks. The
[Chrome proxy endpoint list](https://support.google.com/chrome/a/answer/14113552?hl=en)
also documents shared API, extension-download and logging uses. These describe Google's
platforms, not captured webOS request paths. Earlier reported
`connectivitycheck.gstatic.com` and `www.google.com` remain outside the list as
connectivity/shared service hosts. The earlier `lgtvonline.lge.com` exclusion
still applies. Owners can add exact names to a custom
list, with the risk of breaking services that share them; Everything is not a
firewall or a wildcard DNS policy.

### Content Store interface and recommendations

On 13 November 2026 the C4 owner also reported `de.app.lgwebostv.com`.
[Life's Good Without Spying's Content Store list](https://github.com/lewisdoesstuff/lifesgoodwithoutspying/blob/0057ce44d5b4494ad85cf5975d599c58d5f25871/app/init/blocklist.d/32-lgrecommends.txt)
identifies `app.lgwebostv.com` as the store interface and
`lgrecommends.lgappstv.com` as app recommendations. It lists both bare hosts
and 71 country variants of each, and reports store errors 202 or -102 when
blocked. This is that project's evidence; the C4 lookup does not establish
its request path or payload, and the other variants were not captured on it.

Both families are blocked only in Everything, using the bare host and saved
TV country, or the existing fallback countries before it is known. No LG
region prefixes are inferred for these families. They do not carry the known
SDP clock endpoints, so they are blocked before clock sync too. The store's
request-log family, `elastic.lgwebostv.com`, remains in Ads & telemetry.

### WiseLG names beyond the reported alias

The existing list generates `tv.wiselg.com`, LG's dotted regional names
(`aic.`, `eic.`, `kic.`, `eu.`) and the TV's country, and blocks
`ngfts.tv.wiselg.com`. The owner's `eic-gfts.tv.wiselg.com` is a separate
hyphenated name; neither the bare host nor `eic.tv.wiselg.com` covers it.
The firmware search above also found `dev-ruc-ngfts.tv.wiselg.com` on a C5
running webOS 10.3.1. It is now an exact Everything entry, with the same clock
gate. Its presence in firmware does not establish use on the owner's C4.
Other guessed `gfts` or `ngfts` regional and development combinations are not
added without a firmware name or traffic report. No exhaustive inventory of
all WiseLG subdomains has been established.

### Additional categorized domain coverage

[Life's Good Without Spying's domain lists at `0057ce44`](https://github.com/lewisdoesstuff/lifesgoodwithoutspying/tree/0057ce44d5b4494ad85cf5975d599c58d5f25871/app/init/blocklist.d)
identify additional SmartAd, ACR, APM, Home, ThinQ, SDP and LG Channels endpoints.
This is upstream classification and reported resolution testing, not a capture
establishing the payloads or users of every name on a Glasshouse test TV. The
upstream [MIT notice](../../licenses/lifesgoodwithoutspying-MIT.txt) is retained.

Glasshouse adds SmartAd's country family, regional ad/video-ad and second beacon
families, the legacy `lgad.cjpowercast.com`, Alphonso's `ad-inserter` and
`config-overlay-ads`, `lgads.tv`, `tracking.lgtvsdp.com` and dedicated APM names
to Ads & telemetry. Home configuration/recommendations, additional ThinQ
services, OCP and common push remain Everything-only because they can carry
features as well as reporting. LG Channels' exact LG, Pluto and Xumo names
also belong only to Everything, including the shared analytics name
`tags.tiqcdn.com`; this can affect related Pluto features.

Country and regional families use bounded prefix generation rather than the
upstream list's full country enumeration. Home uses the bare names and
`aic`/`eic`/`kic`; additional RUC and development aliases are exact entries.
Generated siblings are inferred coverage, not traffic observed on every region.
The classification does not import generic shared Google or streaming domains.
Firmware-update names remain under the existing separate update-block switch.

The SDP list documents `af`, `as`, `la`, `me`, `na` and `eu7` macro-region names
and these `country7` names: `au`, `br`, `cn`, `hk`, `id`, `il`, `jp`, `kr`, `my`,
`sg`, `tw`, `us`, `vn` and `za`. Glasshouse includes only the saved country's
documented variant, or applicable fallback countries before it is known.
It does not infer a variant for every country: no `de7` or `gb7` is listed.
Those names and the exact `ruc.tv.wiselg.com` also remain reachable until the
existing clock gate closes. Unlike the upstream project's fixed 60-second
SDP delay, this gate requires valid time.

The C4 owner subsequently reported testing the expanded coverage with no
functional problems observed so far. Domains and the LAN-wide scan still
appeared in Pi-hole during boot; no further queries were observed after
Glasshouse was fully started during that test. This does not identify the
requesting processes or establish the behavior of other TVs and webOS versions.

## Report and store log hosts (C4, webOS 10.3.1)

- **sdx uploads reports to `rdx2.nextlgsdp.com`.**
  `com.webos.service.sdx/getRdxServerUrl` answers
  `https://US.rdx2.nextlgsdp.com/rdx/9.0.0/` on a US C4, so the older
  `rdx2.lgtvsdp.com` names no longer cover it. It is a different name from
  `us.nextlgsdp.com`, which sdx signs in to and the Content Store uses.
- **The Content Store logs its requests to `elastic.lgwebostv.com`.** LG's
  store frontend (`com.webos.app.discovery`, loaded from LG's servers) posts
  to `<first label of its API host>.elastic.lgwebostv.com/logs/<type>`:
  `us.` on a US TV, with `st` and `qt` test hosts mapped to `qt2`. Each post
  carries the TV's wired MAC address and a request id, and the request logs
  also carry the device platform, language, SDK version and FCK headers. It
  is fire-and-forget, and with it sinkholed the store still opens and lists
  apps.

## ACR on a CX (webOS 5.6.2)

- **`acr2` starts on demand.** Its D-Bus service file is `Type=dynamic`, so
  any call to `com.webos.service.acr`, such as a status query, starts it. A
  running `acr2` is not a sign ACR is on. Idle, it used 0.08 s of CPU in about
  15 minutes, 3.5 MB, and only bus sockets, with `libvtcapture` mapped and the
  Alphonso library (`libalphonsosolution.so`) not.
- **What starts it on a stock TV.** The activity manager's
  `/etc/palm/activities/com.webos.service.acr/activity-com.webos.service.acr.start.json`
  ("Start ACR service when TV on") calls `acr/startAcr` once
  `bootManager/getBootStatus` reports `rest-boot-done`. LG's input app
  (`com.webos.app.inputcommon`) and the `com.webos.app.acr*` apps call the
  service as well; in `/usr/sbin` only `livepick-plus` names it.
- **With Live Plus off it does not stay running after boot.** On a CX with
  `livePlus` off and the ACR consents off, `acr2` was not running 15 hours
  after boot, and its data folder has no record of a run. Its strings include
  a `Quit` path, the eula check it logs (`generalTerms`, `livePlus`, `IBA`,
  `DPA`), and an activity `acr_wake_up_by_liveplus_on` ("ACR service as
  dynamic for live plus menu"), which reads as a trigger to start it again
  when Live Plus is switched on. That it ran and quit was not seen: the
  activity list was not readable and nothing was logged.
- **Started by a call, it stays.** On the same CX a single
  `getACRSolutionStatus` started it (answer `ACRSolutionStatus: false`), and it
  was still running 5 minutes 20 seconds later: no CPU time, 3.5 MB, 8 sockets,
  no `/tmp/acr.xml`. A SIGTERM ended it, and nothing started it again within
  30 s. So a status query undoes what switching Live Plus off achieves until
  the next reboot; Glasshouse's Privacy panel asks it only while it runs.
- **Started that way, it collects nothing.** With Live Plus and
  `acrOnAllowed` off, an `acr2` started by `getACRSolutionStatus` was watched
  for 2 minutes: no CPU time, 5 threads throughout, `libvtcapture` mapped and
  the Alphonso library not, no network sockets (8 local bus sockets), no
  `/tmp/acr.xml`, `getVideoCaptureStatus` `stopped` with `captureSpeed` 0, and
  `ACRSolutionStatus` false at the start and the end.
- **`/tmp/acr.xml` is a downloaded configuration**, not a switch. Its strings
  in `acr2` are "[Configuration] Initialize : downloading config file", with
  `/mnt/lg/cmn_data/acr.xml` as a fallback that does not exist. On a CX and
  the C5 it read `ACR_On="true"`, audio capture and `send_data` true while
  ACR reported itself stopped. Rewritten to false, it was true again about
  30 s later and stayed false after a second rewrite; what wrote it back was
  not found. It was gone after a reboot on the CX, and still there on the C5.
- **ACR switched on** (`livePlus` on, `acrOnAllowed` on) changed nothing in
  3 minutes: no Alphonso library loaded, `getACRSolutionStatus` false,
  capture stopped, no network sockets, no `/tmp/acr.xml`. No input had a
  signal.
- **Why it went no further:** traced over a restart of `acr2`, it reads the
  country, `eulaStatus`, `livePlus`, the device name, sdx `getServer`
  (Production) and `getPublishFlag` (true), then asks
  `com.webos.service.sdx/getDeviceAuthenticationStatus`, gets
  `isDeviceAuthenticated: false, provisioningCompleted: false`, and stops.
  Whether that was the network consent being off, the hosts block, or both
  was not tested.
- `/etc/pmlog.d/acr.conf` points the `acr` context at `/var/log/acr.log`,
  which is never created; even at debug level nothing reached
  `/var/log/messages`.

## LG's other privacy daemons with the consents off (webOS 5.6.2, CX)

On a CX with every ad, voice, diagnostics and marketing consent off,
`acr2` is the only one of these that the consents keep from running. The
others start whatever the consents say, and sit idle:

| Daemon | Started by | After 16 hours |
|---|---|---|
| `admanager` | activity `com.webos.service.admanager.start`: `admanager/start` once `connectionmanager` reports the internet up; also on demand (`Type=dynamic`) | running, 1 s CPU |
| `adoverlay-service` | activity `com.webos.service.adoverlay.start`: `startAdoverlay` at `rest-boot-done`; also on demand | running, under 1 s CPU |
| `livepick-plus` | activity `com.webos.service.livepickplus.start`: `livepickplus/wakeup` once the internet is up | running, 1 s CPU |
| `voiceinput`, `voiceconductor`, `nlpmanager` | systemd units | running; 14 s, 1 s and 42 s CPU |

None had a network socket open. None of their start activities names a
consent, so there is no consent to switch off that stops them; what keeps
`uploadd`, `rdxd`, `nudge`, `contentminer` and `remotelogger` stopped is
Glasshouse's background services switch, which masks their units.
Glasshouse calls only `admanager` (the advertising ID, its reset and cookies)
and `voiceinput.sound` (the microphone switch), and asks either only while
it runs.

## The microphone switch (webOS 10.3.1, C5)

The C5 has a far-field microphone (`tv.model.supportFarFieldVoice`: "on with
switch"; `WoV PDM Mic` on ALSA card 1) and a switch for it on the TV.
`voiceinput.sound/getMicSwitchStatus` reads the switch as a GPIO level:
`high` is on, `low` off. Flipping it off logged "MIC SWITCH Status Changed:
1 -> 0", took ThinQ's voice activation off with reason "Mic Switch", and
showed a toast saying the microphone is off. Before the flip, in Active
Standby, voice activation was already off with reason `tvPowerState`, so
wake-word listening does not run in standby.

## LG's cloud and its uploads on webOS 11.2 (OLED77C5PUA, firmware 43.21.31)

- **The service platform is `tv.wiselg.com`.** sdx's server list,
  `/mnt/lg/cmn_data/sdp/sdx/server_addr_version.conf`, has one block, `11.0.0`,
  naming `tv.wiselg.com` (and `tv.wiselg.cn`) for every service: `domainType`
  `default` services (`sdp_auth`, `sdp_init`, `sdp_common`, `sdp_logging`,
  `sdp_home`) are reached as `<country>.tv.wiselg.com`, `ric` services
  (`sdp_apps`, `sdp_search`, `sdp_nlp`, `ibis_secure`, `ibis_stat_secure`,
  `rdx_secure` at `rdx/10.0.0/`, `nudge_log_secure`, `cdpbeacon_secure`,
  `lgshoplog_secure`) as `<region>.tv.wiselg.com`. `getServerUrl` answered
  `http://US.tv.wiselg.com` and `getRdxServerUrl`
  `https://AIC.tv.wiselg.com/rdx/10.0.0/`; `appInstallService`'s `serverInfo`
  names `http://US.tv.wiselg.com`. `lgtvsdp.com` and `nextlgsdp.com` are not in
  the list. `systemTimeSource` is `sdp`, so the clock comes from these hosts.
- **uploadd is started by the bus, not its unit.**
  `/usr/share/luna-service2/services.d/com.palm.uploadd.service` is
  `Type=dynamic`, so a call to it runs `/usr/sbin/uploadd -v` whatever
  `uploadd.service` is masked to; PmLogDaemon, faultmanager, prosense, rdxd,
  alwaysready, arccontroller, iot-proxy and remotediag name it. With its unit
  masked, it was found running 64 to 76 s after each of four boots and stopped
  by the server's first check. It names no host: it asks sdx for
  `getRdxServerUrl`, `getServerUrl`, `getHttpHeaderForServiceRequest` and
  sends through `sdx/send`. It reads `option.dbgLogUpload` (true from the
  factory) and `option.faultLogUpload` (false); PmLogDaemon, prosense and
  remotediag read `faultLogUpload`. `/var/spool/uploadd/pending`,
  `/var/spool/rdxd` and `/var/log/reports/librdx` were empty with rdxd masked.
- **adlogservice.** `/mnt/lg/cmn_data/adlogservice/data/adlogservice.enc` is an
  encrypted Python script (`script_version` 0.38, with a `backup/` record from
  August), run by `com.webos.service.lsa` (`Type=dynamic`, which reads
  `generalTermsAllowed`, `sdx/getHttpHeaderForServiceRequest` and the power
  state). Its `adlogservice-config.json` enables it on `generalTermsAllowed`
  alone. Its bytecode names `aic.api.adts.lgtvcommon.com/api/v2/advertisement`,
  `https://{}{}.tv.wiselg.com/authr5`, `mac`, `app_id` and `channel`. Neither
  host is in the tested blocklists of earlier releases.
- **remotediag** (`/usr/sbin/remotediag`) names `rone-aic.lge.com`,
  `rone-eic.lge.com`, `rone-kic.lge.com`, `rone-saic.lge.com` and `rone-tv-*`
  siblings, and LG-internal addresses. Its unit has
  `ConditionPathExists=/mnt/lg/cmn_data/remoteDebug/remoteDebug.sh`, absent
  here, so it does not run.
- **remotelogger** (`/usr/sbin/remotelogger`, running since first boot) names
  no host or URL and holds one local socket; its strings name `/var/log/crashd`,
  `/dev/mem`, `/dev/kmsg` and `/proc/thermalinfo/soc_temperature`.
- **The updater** (`/usr/sbin/update`) checks `https://snu.lge.com/...laf`
  (`snu-dev.lge.com` and an IP for test), which the Homebrew Channel's update
  block covers; `http://nsu.lge.com:5100/` is the download CDN it uses after a
  check answers (`responseUpdate.cdnUrl`). On a C2 (webOS 9.2.2) the hub
  launches it on demand from the D-Bus service file
  `com.webos.service.update.service`; `update.service`, wanted by
  `webos-mbd.target`, only pings it once. On a B8 (webOS 4.4.3) the upstart job
  `update` runs it at `minimal-boot-done`, with no respawn.
- **Holding a hub service down leaves its callers waiting.** For a
  `Type=dynamic` service the hub starts its program at a call and sends no error
  when that exits, so with a stub over `/usr/sbin/update` a call to
  `com.webos.service.update` is never answered (over 5 s on a B8, webOS 4.4.3).
  LG's Settings waits for `getExpertMode`, needing a success and not only an
  error, before its Bluetooth list (webOS 5.6.2), and Home Assistant's
  `webostv` for `getCurrentSWInformation` before it connects (#2982). A program
  of ours mounted there can answer: the role files tie the name to the path, and
  `/proc/<pid>/exe` of a bind-mounted program is the path it is mounted on. A
  script cannot, as its `exe` is the shell. `native/standin` answers in 0.02 s
  and takes 1.4 MB while it runs. `getVersion` gives the firmware as hex digits
  and `01`: 05.50.70 is `0x05507001`.
- **Automatic standby.** `time.automaticStandBy` in the settings service, in
  hours: `0`, `2`, `4`, `6` or `8`. `nopd` counts it from
  `/etc/palm/nop-conf.json`, with a message 5 minutes before and an alert 1
  minute before. It read `8` on a C2 (webOS 9.2.2) and `4` on a B8 (webOS
  4.4.3).
- **No preload list in configd.** `com.webos.service.preloadmanager.supportAppList`
  is a missing config; `preloadmanager/getPreloadPolicy` answers the list, with
  the same fields (`id`, `isEnabled`, `isAllowed`, `requiredMemory`,
  `preloadMode`, `preloadType`, `staticPriority`), naming LG Channels, Home,
  HDMI 2, YouTube, the browser, Prime Video and Live TV; sam's log shows the
  preload manager launching them at each boot. The allow list is
  `/var/preferences/webos-preload-manager-conf.json` (`version` 3).
- **Other hosts in the firmware, not telemetry.** `lgtvonline.lge.com` is
  connman's online check (`/etc/connman/main.conf`); `www.lge.com` and
  `dlnadevicename.lge.com` are UPnP and DLNA descriptions; `hlm.lge.com`,
  `dokdo.lge.com`, `wam.lge.com` and `collab.lge.com` are LG-internal
  references in configuration; `lgthinq.com`, `lgeapi.com` and `lgtviot.com`
  are the ThinQ account and IoT cloud (accountmanager, iot-client, iot-proxy,
  the Matter service).
- **No `/etc/issue`.** The release is in `/etc/starfish-release`
  (`Rockhopper release 11.2.0-2901 (queue-qilian)`), `/etc/os-release`
  (`VERSION_ID=11.2.0`) and `/var/run/nyx/os_info.json`; the kernel is
  6.12.44, 64-bit, with 32-bit userspace.
- **Usage events stay in `/var/log/messages`.** pqcontroller writes
  `NL_PICTURE_PERIODIC_REPORT` (picture mode, backlight, `zip_code`, the app)
  and sam `NL_APP_LAUNCH_BEGIN`; lginput2 logs each remote press. With the
  uploaders stopped these go nowhere.
- **LG switches `dbgLogUpload` on at boot.** `/etc/palm/defaultSettings.json`
  has it false, yet it was true again after every start, with
  `/var/luna/preferences/option` rewritten at boot. PmLogDaemon's strings have
  the mechanism: `dbgWhitelist_update` asks sdx's `rdxdev_secure` service
  (`fileInfo?version=`, on `tv.wiselg.com`), downloads `dbgWhitelist.enc`
  through the download manager into `/mnt/lg/cmn_data/whitelist/` (version 6
  here, `dbglogversion`), and writes
  `{"category":"option", "settings":{"dbgLogUpload": %s}}` from the answer;
  "UserReport Off" writes `faultLogUpload` false. uploadd subscribes to both
  keys and answers "isDbgLogUpload flag is false" while it is off. A write of
  false from the dashboard held until the next boot only.

## The Homebrew Channel's update block and other hosts layers (OLED77B46LA, webOS 10.3.2)

With its "Block system updates" flag set, the Homebrew Channel's start-up binds
`/tmp/hosts` over `/etc/hosts`, with the comment
`# This file is dynamically regenerated on boot by webosbrew startup script`
and loopback entries for LG's update hosts. `/proc/self/mountinfo` lists it as
root `/hosts` on a `tmpfs`. Life's Good Without Spying 0.11.3 then binds a file
of its own, `/var/lib/webosbrew/lifesgoodwithoutspying.hosts` on ext4, built
from a copy of `/etc/hosts`, so it carries the same comment and update entries.
The comment alone does not say whose layer is on top; the mount table's root
and filesystem do (#1369). On webOS 9 and 10, a new bind mount from `/var/lib`
also inherits `/var/lib`'s `shared:` peer group in `/proc/self/mountinfo`, so a
mount made over `/etc/hosts` without calling `mount --make-slave /etc/hosts`
again after binding propagates back onto `/var/lib/tvweb/adblock_hosts` (#1712).

## Holding down LG's account client (C2, webOS 9.2.2; B4, webOS 10.3.2)

Settings waits for `com.webos.service.accountmanager/getLoginUserData` before it
shows; with LG's servers blocked and an account signed in, that took 6.8 to
over 30 s on a B4 with webOS 10.3.2 (#1456). There `/usr/bin/run-service`
refuses to start any service named in
`/var/preferences/servicemanager/blocked-services.json` (`{"blockedServices":
[...]}`, holding `com.webos.service.signlanguageavatar` from LG), so a call to
one that is not running fails at once. The C2 has neither file. On the C2 the
hub starts `/usr/sbin/accountmanager` on demand, and with a program that exits
at once mounted over it, the same call was still waiting after 90 s.

## LG account sign-in and its AM error codes (C6, webOS 11.2.0)

Observed on an OLED65C64LA (webOS 11.2.0, firmware 43.21.63) with LG Account
switched off in Background services.

- **The sign-in page is LG's, loaded at each open.** `com.webos.app.membership`
  (in `/mnt/otncabi/usr/palm/applications/`) holds only a loader: it asks
  `sdx/getHttpHeaderForServiceRequest` for the headers, takes the country from
  their `HOST` (`<country>.tv.wiselg.com`), and submits them as a form to
  `https://<country>.membership.lgwebostv.com/account/membership-webapp_2026/membership.html`.
  The page's script makes the calls to the TV.
- **Its error codes name the call that failed.** The script labels each luna
  call with a `displayApiName` and a `displayApiType` of `L`, and an error
  shows as `L/<name>/999/<name>.<errorCode>`. The `AM` ones are
  `com.webos.service.accountmanager`: `AM.001` `loginAccount`, `AM.002`
  `registerAccountSwitching`, `AM.003` `responseAccountSwitchingRequest`,
  `AM.004` `updateAccountData`, `AM.005` `getLoginHistory`, `AM.006`
  `getLoginID`, `AM.007` `getLoginUserData`, `AM.008` `getAccountData`,
  `AM.009` `logoutAccount`, `AM.010` `deleteAccount`.
- **AM.007.-1 is the account client held down.** With
  `com.webos.service.accountmanager` in
  `/var/preferences/servicemanager/blocked-services.json`, `getLoginUserData`
  with `{"serviceName":"LGE"}` answers `errorCode: -1`, "is not running", and
  the page shows `L/AM.007/999/AM.007.-1`, "Please try again later", over a
  QR code and device code that were made without it. The program started by
  hand (`systemd-run`) answers it with `returnValue: true` and the signed-in
  `id`, and sign-in and Content Store installs work; taken off the list, the
  hub starts it on demand again. Its unit, `accountmanager.service`, only
  pings it (`ExecStart=/usr/bin/luna-send ... /com/palm/luna/private/ping`).
- **A page left waiting stays.** Opening Apps while it failed could leave
  the loader's spinner on a black screen in front; it went with
  `applicationManager/closeByAppId` for `com.webos.app.membership`.

## Consent flags (49UF850V, webOS 2.2.3)

`eulaStatus` holds `acrAllowed`, `additionalDataAllowed`, `cookiesAllowed`,
`customAdAllowed`, `customadsAllowed`, `generalTermsAllowed`,
`networkAllowed`, `remoteDiagAllowed` and `voiceAllowed`. There is no
`eulaInfoNetwork`: `getSystemSettings` for it answers `returnValue: false`,
"There is no matched result from DB". `setSystemSettings` with the whole
`eulaStatus` and one flag changed is accepted, reads back changed, and kept
across a reboot.

## Dynamic services on webOS 11.2.0 (OLED65C45LA, firmware 43.21.96)

Verified on 27 December 2026:

- `/usr/bin/run-service` checks `/var/preferences/servicemanager/blocked-services.json`
  (`grep -w "\"$LS_SERVICE_NAMES\""`) and exits `1` before `exec "$@"`.
- `com.palm.uploadd.service` (`Exec=/usr/sbin/uploadd -v`) is `Type=dynamic`, so
  masking `uploadd.service` alone does not stop bus activation; adding
  `com.palm.uploadd` to `blocked-services.json` blocks it.
- `/usr/sbin/livepick` is absent; webOS 11 ships `/usr/sbin/livepick-plus`
  (`com.webos.service.livepickplus.service`, `Type=dynamic`).

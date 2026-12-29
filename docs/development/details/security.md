---
search:
  exclude: true
---

# Security in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Security](../../SECURITY.md).

## Overview

This server has **no authentication by default**, and binds dual-stack to
`::` (`0.0.0.0` on a kernel without IPv6), so it is reachable from anywhere on
your network. Anyone who can reach the port can use every enabled control. On a home LAN that is usually the point; understand
it before exposing it more widely.

## A configuration error at startup

If Glasshouse cannot read an existing configuration or the file named by
`--config`, the dashboard answers only on the TV. Controls, power commands
and settings saves stay disabled. Check `tvweb.log`, correct the file and
restart Glasshouse. A new installation without a configuration still uses
the defaults above.

## The basics

- **Set a password**, on the [Server tab](../../dashboard/server.md#viewing-and-privacy).
  Other devices then sign in to open the dashboard. See [A password](#a-password).
- **Or set a token**, for scripts and other programs. Put `"token": "something-long"` in `config.json` and every
  `/api/` request must carry `?k=something-long` or an
  `Authorization: Bearer something-long` header. Open the dashboard once with
  the token in the URL; the browser remembers it and the page takes it out of
  the address bar, so it stays out of history and shared links. The server
  also sets an `HttpOnly` cookie on that first visit, so a bookmark or an
  Add to Home Screen shortcut keeps working even where the browser's
  `localStorage` is not shared (a standalone web app on iOS, for instance).
  The cookie is `SameSite=Strict`, so another site's page never sends it.
  Browsers don't keep cookies apart by port, though, so another web service
  on the TV's own address would be sent it too.
  This gates the HTTP API only: **MQTT and the Home
  Assistant integration are unaffected**, since they use a separate channel.
- **Give monitoring a read-only token.** `"readToken": "another-long-secret"`
  in `config.json` can read but not change: only
  `GET` and `HEAD` on the paths in `READ_ROUTES` in `server/lib/routes.js`
  answer, among them `/api/stats`, `/api/prometheus/metrics`, `/api/caps`
  and `/api/logs` (always redacted for it); anything else is `403`. Send it as
  `Authorization: Bearer` or `?k=`; it does not open the dashboard. It is used
  only alongside `token` or a password, with at least 16 characters and a value
  that is not the token's;
  otherwise the server ignores it and logs `security: readToken ignored: <reason>`.
  Prometheus, Uptime Kuma or a Home Assistant `rest` sensor can then watch the
  TV without a key that can power it off or install apps. For the read token,
  `/api/stats` omits the TV's network identity: MAC/IP addresses, host name,
  Wi-Fi name and the remote's MAC. **Read-only token**, under **Advanced** on
  the Server tab, generates one and removes it, with no restart, in a dashboard
  opened with the `token`; being signed in with a password is not enough. A
  generated token is shown once.
- **Never port-forward this.** It is designed for a trusted LAN.
- **Bind to `127.0.0.1` to keep the on-TV app but close the port.** With
  `"host": "127.0.0.1"` nothing on the network can connect to port 8080, while
  the on-TV app, which connects over the TV's own loopback, keeps working. The
  app's QR codes are hidden in this mode, since they would point a phone at an
  address the server no longer answers on.
- **A second port opens with a Sonos soundbar.** While its volume is followed
  over ARC, the server listens on the dashboard's port plus three (8083), or one
  the system picks where that is taken, on the TV's network address, for the
  soundbar's own volume events. It takes nothing else: a post
  from another address, or without the subscription's id, is refused, and an
  event only changes the level shown. `host` does not apply to it.
- No CORS headers are sent, so other websites cannot read your telemetry from
  your browser. Cross-origin `POST`s are refused, and `/api/control` requires
  `Content-Type: application/json`.
- Remember the wider context: rooted webOS exposes an **unauthenticated root
  telnet on port 23**. That is a far bigger exposure than this server, and it
  is worth closing off if you have not already.
- **Turn the dashboard off if you do not use it.** `"web": { "enabled": false }`
  removes the HTTP endpoint altogether, which is stronger than gating it with a
  token. An MQTT-only install has no reason to expose one. The on-TV app runs on
  the same server, so it stops working too; a first install in this state does
  not add it.
- **`"allowPower": false`** hides and refuses power off, power on and reboot,
  in the dashboard and in Home Assistant, for a TV that should never be
  switched off over the network. The other controls stay.
- **The web app debugger is closed to the network.** Developer Mode, which a
  rooted TV keeps on, opens WebAppMgr's DevTools on port 9998 to anyone on the
  network, with no login. Every Homebrew app is inspectable, so that is code
  running inside the Homebrew Channel, whose service runs as root, or inside
  the on-TV app, which needs no token. The server drops the port at its firewall
  on every interface but loopback when it starts. The rule is in memory only:
  it goes at a reboot and comes back when the server starts. DevTools remains
  reachable over ssh with `ssh -L 9998:localhost:9998 root@<tv-ip>` and
  `http://localhost:9998`. Where the kernel has no `ip6_tables` (a C1, webOS 6)
  the rule covers IPv4 only, which leaves the port open on any IPv6 address the
  TV has. Some kernels have no firewall at all (a 50QNED80A6A, webOS 10): there
  the port stays open, and the Server tab says so in place of its switch.
  WebAppMgr has no setting to listen only on the TV itself, so on such a TV
  keep it on a network untrusted devices cannot reach, such as its own VLAN or
  a guest network that keeps devices apart. Turning Developer Mode off
  closes it, but on a rooted TV it also stops the Homebrew Channel starting. `{ "allowNetworkDebugger": true }` in `config.json` (or toggled
  from the Server tab) leaves the port open for `ares-inspect`, and the server
  takes out a rule left by an earlier start. Uninstalling from the Homebrew
  Channel removes the rule too.

## Names a website can have

A website can make its own name lead to the TV's address (DNS rebinding). Its
page, open in any browser at home, then reads and sends to the TV as the
dashboard does. So with no password or token, Glasshouse answers only to:

- an IP address, or a name without a dot, such as `lgwebostv`
- names ending in `.local`, `.localhost`, `.localdomain`, `.lan`, `.home`,
  `.home.arpa`, `.internal`, `.intranet`, `.fritz.box` or `.ts.net`, which a
  website cannot have
- the names listed in `apps.hosts` in `config.json`

Any other name gets a 403 that says so, for the page, the API and the pointer's
socket. With a password or a token such a page gets no further than sign-in, as
its browser holds no cookie for that name, so other names, such as a reverse
proxy's, are served then. A request made on the TV under any other name is not
taken for the TV itself: it needs the password, and is not told the token.

A saved login goes only where it was saved for. Changing the MQTT broker's
address, or switching TLS off, needs the password again; so does a new address
for Home Assistant (its token) or an IPTV provider or tuner (its login).

## Apps on the TV

An app on the TV, an add-on or a screen saver asks from the TV itself, so it
needs no token, and can read and control what the dashboard can. What would
outlast it, or reach beyond the TV, is refused it all the same, with the token
or without:

- changing SSH keys, and installing packages from anywhere, which the TV's
  screen allows
- Home Assistant's address, token and list of entities, and which entities the
  Home Assistant bar works
- the microphone, unless a button is set to voice
- a screenshot by pressing its button: only the remote's own press takes one
- the scopes, without the add-on's permission

An added screen saver is not given the token. Pictures of recent apps and the
scopes are given only to the TV itself, the pictures also to a request with the
token.

Every POST under `/api/` is refused to another website, by its `Origin`. An
app's page says `file://` or nothing; `null`, which a website can bring about,
is taken from the TV only, and not on Chromium 39 to 58 (webOS 4), which can
send JSON without asking first.

---

## Installing code

Anything that installs code on the TV, from a Glasshouse update to an app, a launcher or a community add-on, is limited as follows.

- **The upgrade and install endpoints install code.** `allowControl` gates
  them along with everything else, so on a default install anyone who can reach
  the port can move the TV to the current release, and can install any app in
  the Homebrew Channel catalog. The upgrade comes from a fixed repository over
  verified TLS. A catalog install must use https and match the sha256 hash the
  catalog lists, and the package must keep to its own ids: nothing under
  `com.webos.`, `com.palm.` or `com.lge.`, nothing already on the TV's system
  partition, and not the Homebrew Channel or the dashboard's own package. That
  still lets a reachable client choose which catalog app runs on the TV, so
  `token` or `"allowControl": false` closes it.
- **Installing from a URL or an uploaded file is allowed on the TV's screen.**
  Such a package has no catalog behind it, so the routes refuse unless
  `apps.sideload` is on or the request carries the `token`. The switch on the
  Apps tab has the TV ask first (`lib/sideload.js`), and someone there allows
  it with the remote; Don't allow has the focus, the card ignores keys for its
  first 2 seconds, and it goes after a minute. A signed-in browser and the TV's
  own web browser are asked too: anyone on the network can set the first
  password, and the dashboard's pointer can work the TV's browser. While the
  question is up Glasshouse sends no key press, click or Enter itself
  (`lib/keyguard.js`), so the dashboard's remote cannot answer it. Only the
  token skips it. `apps.sideload` can also be set in `config.json`, and
  switching it off never asks. The package is held
  to the same id rules as a catalog one, and an optional sha256 is checked when
  given, but nothing vouches for what it does. An upload must be sent as
  `application/octet-stream` with a `Content-Length`, because a form post is a
  request a page on another site can send without a preflight. Once sideloading
  is on, a client that can reach the port can run any package on the TV, so
  switch it off again after use, or set a password. `apps.sideload` without a
  token opens exactly that, and the server logs a warning at start.
- **A catalog app can be given root.** On a default install, a client that can
  reach the port can install an app from the Homebrew Channel catalog and run
  its services as root, as the Homebrew Channel itself would. An app from the
  Homebrew Channel's catalog whose services need root gets it on install
  without a separate prompt, as it would through the Homebrew Channel, and
  gets it again after each update, since a reinstall undoes it. Root needs
  the Homebrew Channel. `token` or
  `"allowControl": false` closes this too. A package from a URL, a file or an
  `apps.repos` catalog is never elevated automatically: the request must name
  the services listed in its preview, and a later update asks again. The TV's
  own dashboard offers root only for the Homebrew Channel's catalog, since the
  remote cannot name services.
- **The install routes check the Host header more strictly.** They answer only
  to an IP address, `localhost` or a name listed in `apps.hosts` in
  `config.json`, which is file-only, with or without a password. A name such as
  `lgtv.local` has to be added there to install from it.
  [Names a website can have](#names-a-website-can-have) is the rule for the rest.
- **A custom launcher runs as the TV's Home app.** An uploaded launcher's page
  runs in the app that holds LG's Home's place, which can call the TV's own
  services, so uploading one is held to the rule for installing a package from
  a file (`apps.sideload` or the token) and to the Host check above. A launcher
  given as a web address is shown in a sandboxed frame of Glasshouse's page so
  it cannot replace the outer page, and setting one is held to the same
  sideload or token rule: webOS can still inject its service bridge into frames
  on some versions, so only point it at a site you trust. Where a token is set,
  the launcher's files are served only to the TV itself or with the token.
- **`apps.repos` adds trust.** Each extra catalog listed there can offer
  packages for installation, with their hashes. Its packages are not treated
  as vetted: root for them is confirmed service by service, as for a URL, and
  is never given back on an update. Every entry must be served over https.
  The Apps tab can add and remove catalogs only where an install from a URL
  is allowed (`apps.sideload` or the token), since a catalog
  added there is trusted as a URL install is, and the server logs each one
  added.
- **Community catalog add-ons follow the same rules as sideloads and launchers.**
  Catalog packages are downloaded over HTTPS and verified against the SHA-256
  checksum in `glasshouse-catalog` (refusing any item listed in `revoked` and
  surfacing a removal warning if already installed). Installing an unlisted
  add-on from a GitHub or archive URL requires `apps.sideload` or the token,
  and passes the same `Host` header check. Community screen savers
  cannot declare `stats`, `art`, or `news` in `uses` (since those expose
  dashboard tokens), community No Signal screens run inside
  `com.webos.app.inputcommon` with files served from `/nosignal/<id>/` over
  authenticated routes, and community launchers run inside the Home app with
  the same access as an uploaded custom launcher.
- **An upload disconnected while space is being reserved is cancelled before its staging file opens.** Its reservation is released, as for a connection dropped during streaming.

## What leaves the TV

- **The Tools tab shows the TV's logs** - its system log, Glasshouse's own and,
  if asked, the kernel's - to whoever can reach the dashboard, as `/api/logs`,
  and LG's power timeout log as `/api/logs/power-timeouts`.
  They name the apps in use, the network and the broker the TV talks to. A
  token gates them with the rest of the API.
- **A restored backup does not decide where the logs go.** A file may be
  someone else's, so a log server it names and unredacted logs are left out, and
  the page says so.
- **Syslog forwarding is off by default.** With `syslog.server` set in
  `config.json` the same logs go to that server as plain UDP: unencrypted,
  unauthenticated, and readable by anything on the path. Addresses,
  credentials and postcodes are redacted unless `"redact": false` is set.
- **Setting the clock from NTP is off by default.** With a time server set,
  from the Server tab or as `ntp.server`, the TV takes its time from that
  server over plain UDP, unauthenticated, and anything that can answer in its
  place can set the TV's clock. The Server tab can change it only where
  controls are allowed, and with the token where one is set.
- **Music highway and the wireframe radio screen listen to what the TV
  plays.** While either is
  on screen, the server records the TV's sound output (the mix it plays, not
  a microphone) with `arecord`, or from the audio driver on webOS 4, and turns it into levels and beats as it
  arrives, keeping only the last fraction of a second; nothing is saved or
  sent anywhere, and recording stops 3 seconds after it
  closes. Whoever can reach the dashboard can read those levels at
  `/api/audio/levels`, which a token gates with the rest of the API.

## IPTV

An IPTV playlist's link often carries a token, and an Xtream playlist's play
links carry its user name and password in their path. On the TV they are
kept in `/var/lib/tvweb/iptv`, a folder only root can read (mode 700, its
files 600), and they stay there:

- The dashboard and the TV app are given each playlist's name, host, channel
  count and account details, never its link, user name or password. A
  password is write-only: an edit that leaves it blank keeps the one saved,
  unless it moves the source to another server, which needs the login again.
- The play link is given only to a request from the TV itself, Glasshouse
  Home's page, which plays it; the same request from the network gets 403.
  So are a DASH channel's licence server, licence headers and keys, and an
  M3U's catch-up template, which can carry the account's token.
- A licence server on the TV itself (`localhost`, `127.0.0.0/8`, `::1` and
  their other spellings) is dropped from a playlist, whatever
  `allowLoopback` says: Glasshouse Home runs on `http://127.0.0.1:8080`, so
  its licence request would reach Glasshouse's own API as the page. Home also
  refuses a licence request to the TV itself or its own origin, such as one
  an MPD names, and the server does not read an MPD there unless
  `allowLoopback` is on.
- An M3U's catch-up address on the TV itself is never given to Home either,
  unless `allowLoopback` is on. The finished address is checked, and one whose
  host is not plain ASCII is refused, as a browser may read it as loopback.
- Licence headers go only to the origin (scheme, host and port) of the
  licence server they were set for. The browser follows a redirect itself,
  headers and all, so a page cannot stop one; Home refuses a licence or keys
  that a redirect brought from another origin.
- Failures are reported as codes (the provider refused the login, answered
  503, could not be reached), never in curl's or the provider's own words,
  which can repeat the link. Nothing about a playlist goes to Home Assistant,
  Prometheus or the logs, and so not to a syslog server either. The channel
  and programme on now do go to Home Assistant, as what the TV is playing.
- The downloads are read by a separate worker process, not the server, and
  are parsed as they arrive rather than saved: nothing but the list of
  channels it derives is written, and that only inside the folder above.
- Logos and guide links found in a playlist are fetched only over http or
  https and only without a user name in them; a logo is kept only if its
  first bytes are a PNG, JPEG or WebP, and is 256 KB at most.
- A login written into the owner's own guide link (`http://user:pass@host/...`)
  is sent as HTTP Basic, to curl on its standard input and never in a command
  line, and the address is asked for without it.

A satellite tuner's login is kept the same way. It goes to curl on its
standard input, never in a command line, and is sent only to the tuner's own
address: a picon on another host is fetched without it. A tuner's channels are played through a relay on the TV that only Home's own page may use (the same request from the network gets 403), and that asks only the tuner's host, with the login only once its stream port has refused a channel without it. Home's own player reads a provider's MPEG-TS channels through the same relay, which asks only that channel's play link and the redirects it answers with. The tuner's address
is stored as a bare origin, and an address with a user name in it is refused.

A programme from a channel's archive is played the same way: its address
carries the login and is given only to Home's own page.

The PIN that locks channels on Glasshouse Home is kept as a salted SHA-256
hash in IPTV's settings, checked by the server, five wrong tries a
minute at most, and cleared only by a request from the network (a
dashboard), not from the TV itself. It is a lock on Home, not on the play
links: someone who can reach the server from the TV can still play a locked
channel.

Removing a playlist on the TV & Radio tab deletes its folder at once.

## A password

A password set on the Server tab closes the dashboard and every `/api/` route
to other devices until they sign in.

- **Who is not asked:** the TV itself, so its apps and the remote work as
  before, and MQTT, so Home Assistant does too. A `token` or `readToken` in
  `config.json` keeps working beside it.
- **What is kept:** a salted PBKDF2 hash of the password, 100,000 rounds, and a
  SHA-256 hash of each signed-in browser's key, in `/var/lib/tvweb/signin.json`,
  which only root can read. It is not in a backup.
- **Signed in:** each browser holds a random key of its own in a cookie its
  pages cannot read, for 90 days, 50 browsers at most. A page inside another
  site's frame, such as Home Assistant's Webpage card, is not sent the cookie:
  open that one with a `token` in its address.
- **Wrong tries:** five a minute from one address, and 30 a minute in all.
- **Forgotten:** switch it off in the Glasshouse app on the TV, under
  **System**, then **Settings**, or delete `signin.json` over SSH and restart Glasshouse.
- **What it does not do:** it does not encrypt anything. The password and the
  cookie cross the network as plain HTTP, so someone able to watch the traffic
  can read them: use a password you use nowhere else. It does not close telnet,
  which gives root to anyone on the network
  ([Moving from telnet to SSH](#moving-from-telnet-to-ssh)). And it does not
  stand in for a `token` where one is required, for SSH keys and for installing
  packages from anywhere, as anyone on the network could set the first password.

## Narrowing access

| Setting                        | Browser on the network                                                   | App on the TV | MQTT  |
| :----------------------------- | :----------------------------------------------------------------------- | :------------ | :---- |
| A password, on the Server tab  | after signing in, or with the `token` where there is one                | works         | works |
| `"token": "your-secret-token"` | with `?k=your-secret-token`, `Authorization: Bearer your-secret-token`, or the `tvweb_k` cookie | works         | works |
| `"readToken": "another-long-secret"` | read-only: `GET`/`HEAD` on `READ_ROUTES`, with `Authorization: Bearer` or `?k=`; needs `token` or a password | works         | works |
| `"host": "0.0.0.0"`            | over IPv4 only                                                           | works         | works |
| `"host": "127.0.0.1"`          | no: port 8080 is closed to the network                                  | works         | works |
| `"web": { "enabled": false }`  | no                                                                       | does not work | works |

`"host": "127.0.0.1"` is the one to use to keep the on-TV app while closing the port to everything else.

The app runs on the same server, so switching the web server off entirely leaves its tile with nothing to open, so remove it from the **Server** tab first; a first install with the web server off does not add it.

## Moving from telnet to SSH

A rooted webOS TV exposes an **unauthenticated root shell on port 23**. Anyone
on your network gets root with no credentials, which makes every other measure
here mitigation rather than a fix: nothing stored on the TV is secret
while it is open.

The Homebrew Channel ships dropbear, so this needs no extra software. If you
already have your key on the TV and telnet turned off, you are done; there is
nothing here for you.

**The order matters.** The Homebrew Channel sets a placeholder root password
(`alpine`, a publicly known default) *unless* `/home/root/.ssh/authorized_keys`
already exists. Enabling SSH without a key installed therefore gets you
password login as root with a password everybody knows: no safer than
telnet.

1. In the Homebrew Channel, turn **SSH** on.
2. **Reboot.** The flag is only read at boot.
3. Install your key. The Server tab's **SSH keys**, under Advanced, takes a
   pasted public key, with no password involved. Or the placeholder password
   `alpine` gets you in this once:
   ```bash
   ssh-copy-id root@<tv-ip>
   ```
   Prefer not to use that password at all? Append your key over telnet instead:
   ```bash
   mkdir -p /home/root/.ssh
   echo 'ssh-ed25519 AAAA...' >> /home/root/.ssh/authorized_keys
   chmod 700 /home/root/.ssh && chmod 600 /home/root/.ssh/authorized_keys
   ```
4. **Reboot again.** With a key present the placeholder password is no longer
   set, and only key auth works.
5. Confirm it: `ssh root@<tv-ip>`
6. Now turn **telnet** off in the Homebrew Channel.

**Do not turn telnet off before step 5.** If SSH does not come up you will have
no root access, and recovery means re-rooting the TV.

A key is a way in that outlasts the dashboard, so the Server tab changes keys
only for a request with the `token` from another device, not for one with only the password, nor from
the TV itself: the TV is given the token for its QR codes, so any app there can bring it. Otherwise it only lists them, by fingerprint. Its **Delete the key file** puts the `alpine` password back from
the next reboot, for a TV whose keys are lost; add a key again straight after.

`deploy.sh` prefers SSH and falls back to telnet automatically, so it keeps
working throughout. `--telnet` forces the old path if you need it.

---

## Hardening the MQTT bridge

Anyone who can publish to the TV's command topics can control it as the
dashboard does. Two things cannot be sent over MQTT, as they decide who can
reach the TV: opening the web app debugger to the network, and the dashboard's
port. The text of notifications and questions is left out of the log. A retained
`powerOff` or `reboot` is ignored, as the broker sends it again at every
connection.

A saved login is sent only as it was saved: the broker's password and Home
Assistant's token have to be given again to change the address, or to switch off
the certificate check. Voice goes to a new Home Assistant address only once
someone allows it on the TV with the remote, as the dashboard may be open to the
network. What was said and answered is cleared after 30 seconds.

Worth doing properly, because this is the part that reaches beyond the TV. The
broker credentials live in `config.json` **on the TV**, and a rooted webOS set
has an unauthenticated root shell on port 23: so treat anything stored
there as readable by anyone on your network. `tvweb` tightens the file to `0600`
at startup, but that is mitigation, not a fix.

The Home Assistant API token, set on the **Home Assistant** tab for the Home
Assistant screen savers, is kept there too, as plain text, like the broker
password. Encrypting it would not help: the server has to use it, so the key
would sit on the same TV. It never leaves the TV through Glasshouse: the
dashboard only reports whether one is set, backups leave it out, the screen
savers' QML files never contain it, and it is sent only to the saved Home
Assistant address. A long-lived token can do whatever its Home Assistant user
can, so create it under a user made for the TV rather than an administrator,
and revoke it from that user's profile page if the TV is ever compromised.

The question that matters is not whether the bridge is authenticated (it is),
but **what that credential is allowed to do**. Reuse your main Home Assistant
MQTT user and a compromised TV can publish to any topic on the broker,
including the ones driving your lights, locks or alarms.

**1. Give the TV its own broker user with a restricted ACL.** With this in
place, a compromised TV can only lie about its own telemetry:

```conf
# /etc/mosquitto/aclfile
user lgtv
topic write  lgtv/#
topic read   lgtv/command/#
topic write  homeassistant/+/lg_tv/#
```

The last line is deliberately narrow: unrestricted write access to
`homeassistant/#` would let a compromised TV register arbitrary new entities
via MQTT Discovery.

**2. Encrypt the connection.** Without TLS the username and password cross your
network in cleartext in every CONNECT packet, and a reconnect loop resends them
every few seconds:

```json
"mqtt": { "tls": true, "port": 8883 }
```

On TVs whose Node is 0.12, such as a B7 on webOS 3.9, Node does not trust
Let's Encrypt certificates: its built-in root list predates ISRG Root X1, and the connection
fails with "unable to get local issuer certificate". Copy the root that signs
the broker's chain (for Let's Encrypt, ISRG Root X1) to
`/var/lib/tvweb/mqtt-ca.pem` and restart tvweb; the broker is then verified
against that file instead of the built-in list. The same file works for a
broker with a self-signed certificate or a private CA. Home Assistant's HTTPS
and WebSocket connections also use it, covering the same Node 0.12 and
private-CA case: they try the TV's built-in roots first, use the file only if
a certificate is refused, and remember that choice for that address. A public
Home Assistant certificate therefore stays trusted while the file holds a
private broker root. The file must contain every root Home Assistant needs
that the TV itself lacks; the broker still verifies against the file instead
of the built-in list.

Set `"tlsRejectUnauthorized": false` only if your broker uses a self-signed
certificate and the TV cannot be given its CA: the traffic stays
encrypted, but the broker is no longer authenticated, so only do it on a
network you trust.

**3. Consider network segmentation.** Putting the TV on its own VLAN that can
reach only the broker is sound defence in depth. It does not replace the ACL:
the TV must reach the broker by definition, so a stolen credential still works
from inside the segment. The ACL is what limits the blast radius.

**4. Close the root telnet.** While port 23 is an open root shell, nothing
stored on the TV is secret and every measure above is mitigation around that
fact. Installing openssh via the Homebrew Channel and disabling telnet is the
single biggest improvement you can make.

---

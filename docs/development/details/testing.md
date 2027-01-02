---
search:
  exclude: true
---

# The tests in detail

What each test and browser check covers, and why some are written the way they are. Look a test up here by its file name. To run them, read [Testing and CI](../testing.md).

Every pull request is checked on [GitHub Actions](https://github.com/rorygallagher2024/glasshouse/actions) before it is merged. Most of
the checks exist because a mistake of that kind once reached a release, or
could have without anyone noticing: the TV gives little feedback when
something is wrong, and Home Assistant and the TV's own browser fail quietly.

## On every pull request

`test-benchmark-home.js` runs Python tests with sample webOS events and CPU
counters. They check both dashboard app IDs, launch pairing, incomplete
runs, server restarts and units. An idle-only run must launch no apps,
leave both return times null and reject a sample if Home changes. A shell
check distinguishes a missing event log from a readable, quiet one.
The [Home benchmark](../performance.md#measure-from-a-computer) itself runs
separately against a TV.

`test-process-owners.js` checks WebAppMgr renderer IDs, shared processes,
reused PIDs and missing running-app data. The dashboard check
`visitProcessOwners` checks app labels in both Performance lists and
a redacted diagnostics download when the memory sample fails.

`test-error-box.js` checks the box every dashboard error is shown in, and that no dashboard file writes an error as plain text.

`test-signin.js` checks the dashboard's password: nothing changes until one is set, then other devices sign in while the TV and the tokens carry on, five wrong tries a minute, browsers signed out by a change of password, and a damaged file leaving the dashboard shut until the TV switches the password off.

`test-read-token-manage.js` checks generating and removing the read-only token: only with the main token, not from the TV or a browser signed in with the password, saved beside the other settings, shown once and in use without a restart. The dashboard check `visitServerTab` covers its row.

`test-iptv-logos.js` checks the logos looked up for the TV's own channels: names matched whole, the country's folder first, only the channels given asked for, what was found kept over a restart, and a failure tried again an hour later. `test-iptv-logo-copies.js` checks them redrawn: lettering cut out of its box for one colour, white lettering dark on a white tile, and colours kept where one colour would leave a plain box. With logos in their own colours, the Home checks draw one of each kind: coloured lettering on a black backing and a logo of one bright colour keep theirs, and lettering made for a white page turns white.

`test-tvchannels.js` checks the TV's own channels for Home Assistant: every option different, the channel on in Live TV or in Glasshouse, one put on by its option, number, name or id, and an empty answer asked again. `test-home.js` checks that Live TV's channel is followed for it with Home off.

`test-ha.js` also checks that Home Assistant receives the TV display state, wake reason, and live IPTV programme metadata. It checks every known power state against the display enum, unknown readings, empty IPTV values and removal of retained sensor discovery when the media player is published.

`test-iptv-idle.js` checks that status checks and native channel discovery leave the player unloaded, including after a restart. Opening the guide loads it. A hidden channel stays hidden and saved reminders and recordings start without opening the guide.

The Home IPTV browser check delays the player script with channels in the lineup and none pinned. The rows must accept navigation while the script is pending. Pressing OK on the guide tile must open the guide once the channel list arrives. Moving away cancels that request, and an early search must include matching channels once they arrive.

The IPTV browser check opens the playback banner twice and checks that the same logo image stays loaded. Switching to a channel without artwork or listings must clear the logo and progress bar.

`visitRadioCountry` edits internet radio sources on the dashboard: the form must start from the country each was added for, and saving it unchanged must keep that country, its link and the source's name. `test-iptv.js` checks the server reports that country, and that a lineup's station stays once it has left its country's most played: asked for by id, by name where no id is known, and kept when that request fails.

`visitRadioStations` picks internet radio stations one by one: the search must ask for the name and country given, a station is added once and can be taken out, a failed search and a change of list must lose nothing typed or chosen, a source opened again must send the same stations, and a full list must take no more.

`test-home-iptv-lineup.js` checks that losing focus or detecting a held number key cancels channel entry. Simulated digit timers cover both a blur event and a focus check at expiry, as well as short presses and repeated digits with or without keyup. It also checks that the Magic Remote's wheel changes channel and starts only the one it stops on, moves the focus in the channel list, and leaves the question about losing the recording open. The dashboard check `visitPlayerWheel` covers the wheel's stream opening and closing with the player while the pointer is on, and a notch from both sources counting once.

The same lineup suite checks that ten-second taps accumulate into one
jump, holds accelerate independently of key repeat, and missing releases
settle. It checks the banner's progress and selected target, polling while
visible, and the remaining time and automatic resume after a paused seek.
It covers seeking before Play in **On demand**, clamping to the retained
stream and opening the channel list with **OK**. In both modes a jump to
live plays on and keeps the recording. The Back tests cover confirmation,
dismissal and timeout with the paused picture kept, held-key repeats and
the five-second window for the on-demand end prompt. They also check the
Rewind and Fast Forward keys, that any other key dismisses a question, and
that a failed channel is tried again while recording. `test-iptv.js` checks
that the preview on Home keeps an **Always** recording and ends an **On
demand** one. Further cases cover
Stop in both modes, channel changes from the player and guide, and closing
the on-demand player with live preview enabled.

The lineup test also drives live descriptions by click, Yellow and the Programme info action. It covers the stream format menu, programme expiry, and replies arriving after a channel change or dismissal. In the guide it checks current and later programme details, selection after dismissal, and closing the guide with the window open. The Home seam test checks duplicate Programme info relaunches. The Remote keys tests check availability, foreground routing and press and hold assignments. The route and tuner tests cover the single-channel guide response, and the pack test reads a programme that started the previous UTC day.

The lineup test also checks the guide's initial tab and channel with several playlists, one playlist, one playlist beside the TV tuner, a hidden or absent section tab, and the TV tuner. It covers the default and reordered tabs, explicit opening choices and their fallbacks, returning to a saved position from the player, and lineup or recordings replies that arrive after the guide opens. `test-home.js` covers saving and clearing the opening choice in the Home layout.

The browser checks row fit, channel paging and timeline alignment at every guide text size in Compact and Detailed. It also checks that the guide shades programmes on now, and only those, up to the dot that marks the current time.

`test-home.js` checks that only a dashboard guide request resets the recognised screen saver timer, and the guide still opens if LG does not answer.

`test-home-iptv-seam.js` checks that moving between visible guide programmes reuses their rows, that a channel with no listings still gets a highlight, and that scrolling in either direction replaces only the row leaving the screen. Closing the guide releases the listings on return to Home and keeps them when returning to playback. Simulated remote presses check the shorter wait after a tap, repeated steps and the fallback for a missing key release. It checks the default and custom selection styles. The browser check measures the 1324 px timeline and checks the selected title and time against the light fill. With Large selected, the preview must fit above the guide, leave the programme visible and return to Large on closing. The browser also checks that the guide can preview with Home previews off and vice versa, that its layout can differ from Home and that widgets stay out of the header. `test-home.js` covers the fallback while another launcher is selected. In the standalone IPTV app, the guide over a playing radio station must fit nine rows in Compact and eight in Detailed. Both show the time beside the timeline even with Home’s clock hidden, then hide it when playback resumes full screen. The seam test also checks that expired listings are released while the guide is closed and refreshed while open. It checks the Standard and Black playback banners, the five-second timeout during playback and the 30-second timeout while paused or after a failure.

`test-home-iptv-seam.js` checks that channel progress advances without redrawing unrelated rows and that sport, IPTV, radio, a missing bar or a moving row still get a full refresh.

`test-home-iptv-seam.js` also runs the refresh timers with Home hidden. It checks that the clock, wallpaper, programmes and catalogue wait while guide expiry, playback and the standalone IPTV app keep working. `visitHomeLoadedAhead` checks the preload reads the catalogue and programmes once. `visitHomeSaverWake` advances five minutes under the screen saver and checks that the clock keeps time, polling pauses and Home catches up once on waking.

`test-screensaver-preview.js` checks that gallery previews leave the selection in place, refuse to start in standby, dismiss an idle saver before launching, and remove the temporary copy when dismissed.

`test-arc-dashboard.js` covers the receiver volume fallback, synchronized HDMI ARC sliders, direct receiver control and combined TV speaker output.

`test-soundbar.js` uses a simulated LG speaker to check fragmented replies, pairing by model name and device identifier, a bar that rejects some views, Connect reading through the selected bar's open connection, stream cleanup after a dashboard disconnect, supported controls (filtering out non-selectable decoding modes `15` and `18`), level offsets, delayed write confirmations, live volume changes with and without a notification, and that a viewer joining is not sent the same state twice. `test-soundbar-ui.js` checks that volume and mute stay tied to the bar and a differing ARC volume from the TV appears separately. It checks that the LG heading shows the make before pairing and the speaker name and model separately from status messages afterwards. It also checks the Connect and Reconnect labels, address errors and Bose polling when the page becomes visible again. A successful poll of the saved soundbar leaves a failed new address marked.

`test-soundbar-preload.js` checks that entering Audio leaves a collapsed section idle, opening it reads the selected soundbar, and closing it stops polling or the LG event stream. It also checks reopening with recent and older Bose readings and leaving Audio.

`test-apphosts.js` checks old jail copies, launch resets, new jails and
recreated `etc` directories, missed watches, atomic writes, symlink refusal,
write failures, file modes and restoring marked copies when blocking ends.
It covers restrictive umasks, short writes, descriptor and temporary-file
cleanup after a partial write fails, and restoration retries both when blocking
ends and at startup with it off. Rechecking stops once restoration succeeds.
Metadata failures (`EIO` and `EACCES`) at the jail, `etc` and hosts file keep
restoration pending without delaying other jails; missing paths (`ENOENT`
and `ENOTDIR`) do not keep retries running.
Unreadable jail-root metadata leaves the active fallback running.
Initial source read failures (`EIO`, `ENOENT`), empty files and incomplete
tables recover through the fallback with blocking on or off, without changing
jail copies before recovery. Successful restoration stops the recovery timer.
It checks real filesystem notifications as well as injected watch events
(on macOS with a 1 s recheck behind them, as FSEvents can drop an event that
comes just after a watch starts),
including `etc` and jail resets that reuse their inodes, and verifies that callbacks
arriving after shutdown cannot restart watching.
`test-sound-capture.js` runs webOS 4's sound reader against a stand-in for
the audio driver. `test-audiolevels.js` feeds `audiolevels.js` generated tones in place of
`arecord`, through `init`: a 100 Hz tone fills the 80-160 Hz band and not the
2.5 kHz one, bass that comes and goes counts beats, a second of quiet reads
silent, capture runs on the "App" capture device and stops once nobody asks,
a failed start waits before trying again, and a TV without the device says
so and starts nothing.
`test-beattrack.js` feeds `beattrack.js` frames of a 120 BPM bar (kick on
each beat, clap on 2 and 4, hats between, a crash on 1): the tempo is found
within 1.5 BPM, the beat clock within 25 ms, beat 1 and the claps in the
pattern where they are; bars without bass are a breakdown counting down to a
phrase line with the tempo held, the bass coming back is a drop, a bar
without bass is neither, and a tempo locked at half moves up once the kick
lands on every beat.
`test-privacy-apphosts.js` exercises the real synchronizer with simulated
mounts: clock sync both before and after mounting, tier and custom-list
changes, learned countries, update-only blocking, disabling and a failed
mount. It never runs a mount command. Debounce and fallback timings come
through `init`; the filesystem checks wait for the changed file.

`test-picture-export.js` checks the read-only picture export through the LG
settings module and the HTTP handler: values kept as read, keys the TV left
out omitted, the per-app settings read for the app on screen and left out
without one, context, authentication, controls disabled, rejected methods and
read failures. It asserts that only one current-picture read is made per
export, without writes or cache invalidation. `test-picture-export-ui.js`
checks the web download and its file name, duplicate clicks, object URL
cleanup and error handling; it runs on Node 8
and later, where the web dashboard's JavaScript parses.

`test-privacy.js` checks that `mtalk.google.com` is sinkholed on IPv4 and IPv6
only in the Everything tier, and stays out of the Ads & telemetry and off tables.
Regional platform checks cover the reported German and European hosts,
ThinQ's hyphenated prefixes, a country outside the fallback list and an
unknown or invalid country. They check IPv4/IPv6 blocking only in Everything,
without duplicate names, and leave connectivity checks unblocked.
The reported UEI, OCP, content CDN aliases and Google's
FCM provisioning endpoint are covered on both address families only in
Everything; shared Google service hosts, including `www.googleapis.com` and
`clients1.google.com` through `clients4.google.com`, stay out. The
`nextlgsdp.com`, `ibs`, `ibsstat` and known WiseLG platform and CDN names,
including `dev-ruc-ngfts.tv.wiselg.com`, wait for clock sync, then enter the
table on both address families. AirPlay's MFi key check is skipped, through `/tmp/mfi_key_requested`, only while the table blocks the TV's country's time server: with Everything once the clock is set, not with Ads & telemetry or before the clock, a file left by the daemon gives way to the directory, and switching off removes Glasshouse's folder but leaves one still holding another tool's. Other blockers' sinkholes are carried over
from a file Glasshouse did not write and from under the table's own `# Kept
from /etc/hosts` header, including with only TV updates blocked, and stay when
a tier is switched off while the tier's own names go. It also checks that
`collectPrivacy` starts independent reads in parallel, coalesces concurrent
calls and drops in-flight batch attachment after `clearCache`.

Content Store interface and recommendation hosts are blocked on both address
families only in Everything, before and after clock sync. Tests cover bare
hosts, the saved country, uppercase country codes, missing or invalid country
fallbacks, and the absence of unselected countries and LG region prefixes.
The privacy/app-hosts integration check verifies that tier and country changes
also replace these entries in running app copies.

Additional domain coverage checks advertising, ACR and APM hosts on both tiers,
and Home, ThinQ and LG Channels dependencies only in Everything, on IPv4 and
IPv6. SmartAd country entries follow the saved country. SDP macro-regions,
WiseLG's RUC name and documented `country7` variants remain reachable until
clock sync; tests cover US, Australian and German settings, uppercase codes,
missing or invalid countries and the omission of undocumented variants.
The integration check verifies that the new service and clock entries reach
existing jail copies, leave them on a tier change and follow a country change.

`test-appdns.js` checks that an app's DNS servers are written into its jail's
`resolv.conf`, written again when a watch sees the jailer's copy, taken out
again for the TV's, and set at start for a jail made later; that the boot
hook's copies in `appdns/` follow each change; that only installed
apps with a jail are offered; and that addresses are checked, three at most.
`test-doh.js` checks the DNS server that sends lookups on over HTTPS: a query
over UDP and over TCP goes on with ID 0 and comes back with its own, a failure
comes back as SERVFAIL with the error kept, an answer too long for UDP sends
the resolver to TCP, and an address no longer used is closed.
`test-appdns-ui.js` runs the Apps tab's renderer for it on Node 8 and later:
hidden without app sandboxes, a row per app with its servers escaped, the
editor filled in, and a refused address shown beside the field.

`test-network.js` checks whole-TV DNS validation (rejecting loopback,
multicast, unspecified and link-local IPv6 addresses), RFC 1035 packet
encoding and response checks, ConnMan `busctl` and `dbus-send` parsing,
preflight checks, local loopback proxy verification, DHCP restore settle
retries, rollback and dismissible error persistence, concurrency locking, and
route auth/write checks.

`test-appvpn.js` checks the VPN for apps against a stand-in for GlassTunnel's
Luna service: nothing asked without GlassTunnel, its profiles and errors as the
dashboard gets them, a choice passed on, only an `http` or `https` address for new
files let through, and Home waiting for an app's VPN, but not for long.
`test-appvpn-ui.js` runs its section of the Apps tab on Node 8 and
later: hidden without GlassTunnel, states and escaping, an app given a profile,
GlassTunnel's page opened for new files, and any other kind of address not. The TV app's lists are used with
the remote's keys in `scripts/check-dashboards.js`.

`test-remotebattery.js` checks LG's `mrcu/getDeviceInfo` responses (numeric
readings taking precedence over Bluetooth, and stepped `"HIGH"` / `"MID"` /
`"LOW"` readings on older stacks or as a fallback when GATT fails),
Bluetooth GATT reads on webOS 9, 10 and 11, keeping the last exact charge when
a GATT read fails and the cached percentage still fits the reported step,
retrying after five minutes rather than an hour when only a coarse step could
be read on a GATT platform,
short and full service UUIDs, missing or unreadable battery characteristics,
unavailable service enumeration, mismatched or ambiguous paired remotes,
disconnect cleanup, read throttling, and readings cached by Bluetooth address.
`test-remote-battery-ui.js` runs the dashboard's Magic Remote card renderer
against its markup on Node 16 and later, checking that the card is hidden when
no reading is available, shows the percentage and the model's name when present,
and renders 0% and standby/connected states. Every remote in the catalogue gets
the same body as on the Remote tab, and an unknown one the plain drawing. System info lists the remote's details, and
only those the TV gives.
`test-sysinfo-ui.js` checks, on Node 16 and later, that System info shows how
much has been written to the flash beside **Storage**, the daily average only
with a date, and neither on a TV with no count.
`test-refresh-rate-ui.js` checks the refresh rate's drawing on Node 16 and
later: a screen for every 10 Hz over the same depth at any rate, and the
explanation on hover rather than written out. It also checks that the lamp beside
**Room light** brightens with the reading.

`test-audio-output-preference.js` advances a fake clock to check that a brief output change is ignored and that a stable mismatch restores the preference after two seconds. Unknown output and standby are ignored. The suite checks default Bluetooth behaviour, wired and mixed routes, a route change just before the write, restoring after a pause, manual switching and backup of the opt-in setting. The restore event carries the previous output and fires only when the audio service confirms the preferred route.

`test-audio.js` exercises the public audio endpoint with captured G3/Marantz
declarations: receiver formats remain separate from TV capabilities, an eARC
EDID flag does not promote ARC, stale driver values do not become live audio,
and corrupt or missing evidence remains unknown. LG capability aliases and
DTS:X Profile 1 declarations are checked in advanced and basic receiver lists,
SAD strings and full EDIDs, including DTS-HD without the DTS:X bit.
Decoder tests distinguish the source count from Dolby processing and DTS
transport widths while retaining sample rate and estimated bitrate.
HDMI decoder fixtures cover integer channel counts, 5.1 and 7.1 layouts,
and malformed or out-of-range values.
An app's MAT stream is named in place of the DD+ or PCM it declared; a port with
no traffic, the bypass block's kept format and HDMI PCM do not count as one.
The driver is read for it once a stream, again for the next, and at most three
times while nothing has passed yet.
Live channel counts carry no HDMI port name and no downmix flag; speakers come
only from an InfoFrame allocation that agrees with the live count; the TV audio
delay is read from the `Delay` line under the B8's `Speaker` or `Headphone`
heading in `/proc/lg/amst0/status`, for those two outputs alone.

For every successful Audio tab reading, the same suite checks that
`GET /api/audio/now` returns the same public fields using only the two sound
settings queries, ARC state and audio input. Both the Audio tab and the
add-on must ask for ARC state once with `subscribe: true` for a CX to reply.
The add-on path skips the HDMI receiver map and starts no helper.

Additional driver-fallback cases verify both Realtek (`Connect=HDMI0` with kHz `SamplingRate=48`) and
`HDMI_PORT*` (Hz `SamplingRate=48000`) incoming HDMI audio. A named read of the sound output
wins over a stale whole-category read, and a refused one leaves the category's
values. Synthetic C9 cases cover `dimension.input`, HAWK2's native EDID, invalid
checksums/lengths/bytes, failed native reads without family fallback, and
omission of unspecified, disconnected or unstable channel metadata. They check
logical input parameters and that native-app playback never reads an arbitrary
HDMI port. Channel metadata does not establish a codec, playback or eARC
negotiation. Additional C9 cases identify one connected CEC audio system when
the ARC service is unavailable; failed, disconnected, non-audio, negative ARC
flags and ambiguous devices do not choose a receiver. Explicit inactive ARC
state remains inactive despite CEC presence. `test-audio-detection-ui.js` checks
receiver naming, escaping and the distinction between device detection,
unknown live status and negotiated transport. It loads the web Audio
script directly on Node 8.12 and later.

`test-boseauth.js` checks that deselecting Bose pauses renewal, including
during a request, and that reselecting it uses the latest saved credentials.
It simulates Azure and Bose to check delayed networking,
renewal on startup, wake, before expiry and after days offline, rotation
across restarts, concurrent reads, retry
delays, rejected grants, redirects and replacement of a pairing. Short writes finish even
with multibyte names. Interrupted writes and files over 32 KiB leave the
previous pairing intact. A new address saved after a renewed sign-in could not be
stored does not stop the renewals. A wake during a renewal that then fails tries
again at once, and setting the clock back does not put a retry off. A certificate
Node's own roots refuse is checked once more against the TV's. `test-bose-wake.js`
checks which screen changes renew the sign-in, including a server started in
Active Standby.

`test-boselogin.js` checks the sign-in on Bose's own page: that only the address
it ends on is taken, for the sign-in started last, and that its code is sent
once with the matching verifier. To try it against Bose, run
`node scripts/bose-login.js` on a computer. It prints how long each token lasts,
never a token, and saves nothing.

`test-bosefind.js` answers the mDNS query with whole, shortened, cut off and
looping packets, and checks that only the address asked for is taken. A name goes
back in the next question byte for byte, asked once a round, and the number of
speakers and the length of their names are bounded.
It checks names and models from TXT records, including a separate answer
without a model. `test-soundbar-ui.js` checks the Bose and Sonos speaker lists, connecting during a search, the address
filled in by a choice and that polling leaves the list available.
`test-bosesetup.js` goes through connecting on the Audio tab: no or several
speakers, a wrong address, no Internet, a soundbar that does not answer, and
removing it, its status, and a new address. It checks that the model is saved
separately from the speaker name and added to an older pairing on reconnect.
If another Bose takes the saved address, Reconnect finds the paired speaker by ID
or reports it missing without starting a new sign-in. Nothing is saved until the
soundbar answers. An oversized refresh token leaves the old pairing active and its file
unchanged. A timeout keeps the previous address. With renewal pending, a
verified new address is saved. Reconnect and Refresh request renewal immediately,
while polling leaves the retry schedule alone. A rejected
renewal allows signing in again while the old token still works.
No dashboard response contains a token. The settings tests check the advertised
choices and steps, missing or disabled speakers, read-back after a write, that an unanswered read is reported and a refused one is not, and that periodic updates skip capability and accessory discovery.
The dashboard test checks the format, sound mode, rear slider and read-only view,
that an incomplete read is repeated three times at most, and that controls are
enabled again after a change while the card is pressed.
A simulated setting timeout in `test-bose.js` leaves the volume connection open.

`test-bosenotice.js` checks that a sign-in that ended is said on the TV once, only
after a wake. `test-soundsystem.js` checks the choice of one network soundbar: what
is taken where none was made, that another make paired earlier never gets the volume,
and that pairings are kept.

`test-bose.js` runs the Bose driver against a simulated soundbar: nothing is sent
before the certificate is checked, one connection carries every request and the
soundbar's own changes and is made again when it is lost, and a soundbar that
refuses a step is read and set instead. It checks both explicit `NOTIFY` events
and the Soundbar 700’s volume and mute changes without `msgtype`, `reqID` or
`status`. It also goes through
`lib/networkvolume.js`, with the sign-in coming late, and with the real
`lib/cecdevice.js` as on a C1: with no token, with one that runs out and with a
soundbar out of reach as the TV wakes, the CEC reader runs and the volume keys
are the TV's before any is pressed.

`test-sonos.js` simulates soundbar responses to check local addresses, device
identity, TV input formats, optional controls and setting readback. It rejects
speech changes on Arc Ultra and writes to devices with a different identity.
Reads check the soundbar's identity once a minute and a change every time.
`test-sonosfind.js` answers the SSDP search with a household's speakers and checks
that only soundbars on the local network whose description confirms their ID are offered, that one is paired
at once and several are listed, and that a paired soundbar that moved is followed to its new address, also with **Reconnect**, and that one switched off is looked for less and less often until it answers.
`test-sonosvolume.js` runs `lib/networkvolume.js`, which every make of soundbar shares, with the Sonos driver against a simulated soundbar. Rapid presses are sent one write at a time.
When opposite steps cancel in the queue, both requests finish without another
write. It is read once at the start, then only after a volume key the TV sent and
only over ARC, until the level settles. A soundbar that does not answer has its
level cleared and is left alone for a while, with the CEC log or the Linux
monitor used meanwhile where there is one, from the level the soundbar last
confirmed, until it answers again, also where it reports nothing over CEC. `test-cecvolume.js` checks that each key then shows, and that a report
behind the keys does not take the bar back. The first press after the TV wakes is
retried once if unanswered. Leaving ARC before the failure cancels the retry.
Home Assistant is given the
soundbar's level only while it is what is set. `test-sonosevents.js` checks that
only the soundbar's own events are taken, that its state at the start is told
apart from a change, that a subscription that lapsed or failed, or was made
from an address the TV no longer has, is made again, that where no first
event comes that is logged once and the subscription ended, as in standby, until
the TV wakes, and that its port follows the dashboard's, or is the system's choice
where that is taken.
`test-homerelay.js` checks that volume starts and restarts wait for a timer,
a pending start can be cancelled, and repeated requests start only one relay.
The relay takes volume without Home and older binaries give the keys back.
`test-cecvolume.js` also checks that the level, mute and step the CEC log held before
the start are known with nothing handed on for them, and that the TV's Mute key
turns the mute over once a press, corrected by the next report.
The TV's Audio page waits for the first Sonos read only; after that it is
answered from the last read while a held next read is still pending.

The suite also checks that wrong targets, unverified helpers, read-only
mode and cross-origin requests cannot launch the privileged helper. On a
mocked OLED83G54LW with the native package, it checks that HD payload is
reported only with every readiness signal, that leftover changes ask for
restoration, that a receiver or link not fit for the mode is refused before
the controller runs, and that a failed or incomplete disable is not confirmed.
Hardware qualification of a DTS override still requires a source-to-receiver
trial.

The dashboard check takes the Bluetooth card on the Audio tab through a search,
a device found, pairing, connected, refused and nothing found, at phone width,
with the TV's answers made up. It pairs nothing.

The dashboard check opens both Audio tabs: the sound settings come first and
are gone from the TV app's System tab, experimental forwarding asks for a
second OK to enable and stops in one, and unsupported, read-only and
failed-read states offer no override. Helper writes are intercepted in the
browser; this does not qualify forwarding on hardware. Both tabs render C9
source channel metadata separately from incoming audio. The web tab check holds the receiver
response while sound settings load. It checks that a failed diagnostics read
leaves those settings usable, that a retry restores the readings and that a
late response cannot overwrite a newer change.

`test-lgsettings.js` checks that picture writes refuse hidden settings and
inactive choices, alongside locked rows and values outside the TV's range, and
that a TV which describes none of its picture settings is offered none, and
that colour management follows Colour adjustment where the TV offers User
Selection and is greyed out in Game mode. Colour temperature is checked as a
list or a slider by picture mode on webOS 4 and 5, and as the slider alone on
newer TVs and in modes LG does not list. Sound settings read again by name
win over the whole category's, only keys the whole read returned are named,
and a failed named read leaves the category's values. The ARC soundbar's
AI Sound Pro uses LG's own value and can be selected only when LG lists it
as available. Both Audio dashboards title the mode **Sound mode (Sound Bar)**
when the live HDMI ARC or WOWCAST route targets the soundbar's mode.
HDMI ARC and WOWCAST carry a WOW Orchestra badge only when the
live audio service confirms the mode. The WOWCAST tests cover pairing,
availability, selection and the translated refusal on Node 0.10 and 0.12 as
well. The browser checks that the
TV app shows the badge before **On** in **Also use TV speakers**, or beside the
output name when the switch is unavailable. It checks that the web dashboard
lists the mode with the sound output details at desktop and phone widths.
The TV app previews outputs and modes while cycling and applies the final
choice after a pause or when the selection moves away. The browser check
covers restarting the delay on each press, restoring a refused mode and
keeping the extra TV speakers on while previewing another output. It also
checks switching the extra TV speakers and selecting the combined Optical
route.
The settings test checks that combined Optical can be selected only when LG
lists it as available. Both dashboards show connection progress during WOWCAST
registration or connection and show LG's reason when the route is blocked.
The TV app skips blocked WOWCAST choices when cycling, and the web dashboard disables
them in its selector. `test-names.js` covers the combined
WOWCAST output name. `visitSettingsBarSoundOutput` checks that Left and Right
skip unavailable outputs in Glasshouse Settings. The Audio browser check
also verifies that a blocked WOWCAST preference can be cleared.
`test-audio-output-preference.js` covers hiding unpaired outputs, retaining
saved unavailable choices, refusing blocked writes and reconnecting a
paired WOWCAST soundbar when restoring its preference. `test-lgsettings.js`
also checks that `collect` reads stores in parallel and skips
`getSystemSettingDesc` when none of a store's returned rows need descriptions.

`visitHaFirstUse` checks that the doorbell shortcut shows both connections are needed and opens API setup first. The notifications shortcut opens MQTT setup.

`visitRadioLine` in `check-dashboards.js` checks the line with the station playing under the web dashboard's header: on every tab but Radio's, fitting a phone, and staying when its Stop is refused. `visitRadioStop` checks the TV's side: Stop closes the station it was pressed for, no other channel, and leaves the Glasshouse IPTV app on its guide.

`visitLabelGaps` in `check-dashboards.js` opens every tab and view of the web dashboard on a wide page and checks that each control is within 700px of the start of its row.

`test-testcards.js` checks the picture test cards: the app installed once and opened once, changing card without opening it again, the HDR cards left out on a TV without HDR, what was on screen coming back on closing, a page that has gone being noticed, standby and a failed install being refused, and every card having its video and its entry in `deploy.sh`. In the browser checks, `visitTestCard` presses the remote's keys on the TV page and `visitPictureCards` goes through the cards on the web dashboard.

`test-picture-times.js` checks picture profiles used at a time of day: from one's time to the next, on each input as it comes on screen, after the TV was off, and never over a picture that is not a saved one or one chosen by hand. Solar cases cover signed offsets, a missed sunset, the date line, polar day and night, mixed local and solar times, and where the place comes from.

`test-mutedim.js` covers receiver mute, loss of control and independent TV mute. It checks Dim the picture while muted against a TV that keeps a brightness for each input and picture mode: it is lowered on muting and put back on unmuting, for each input shown meanwhile, also where the TV only takes a write for the picture on screen; one set while dimmed is kept; and what a stopped server or a TV switched off left dimmed is put back.

`test-volume.js` checks that the C9's `mastervolume_ext_speaker_bt` reads as
Bluetooth. It also checks that cached stats follow the current ARC level without another volume request or a change to an earlier response. `test-names.js` checks its label and `test-ha.js` checks that the
one Bluetooth choice still sends the setting key `bt_soundbar`.

The TV dashboard check adjusts two picture sliders before the first write
answers. Both changes must be sent, including when the first write is refused
or its connection fails. With no picture settings offered, neither dashboard
shows the Picture tab.

[`checks.yml`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/checks.yml) runs these on each pull request and each merge to main.

| Check | What it catches |
| :--- | :--- |
| [`check-es5.py`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/checks.yml#L30-L31) | Newer JavaScript in the on-TV server or the TV app, and characters above `U+00FF` in server JS files (which force V8 to keep module sources as 2-byte UTF-16). webOS 2 runs node 0.10 and webOS 4 (the B8) 0.12, where ES6 is a parse error and the server never starts. |
| [`Modules parse`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/checks.yml#L33-L34) | A syntax error in `tvweb.js` or a server module. |
| [`check-ui-ids.py`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/checks.yml#L36-L37) | An element the dashboard's script reaches for that the page no longer has. |
| [`check-module-calls.py`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/checks.yml#L41-L42) | A call to something a server module no longer exports, such as a caller left behind by a rename. TypeScript reads it as `any` in JavaScript, so only this finds it. |
| [`check-strings.py`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/checks.yml#L44-L45) | Rejects blank translations, dashboard text without a key and English joined from pieces with `+`. Lists outdated translations and counts blank ones as missing. [Translating the dashboards](../../STRINGS.md) has the rules. |
| [`check-screensavers.py`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/checks.yml#L47-L48) | Blank translations in screen saver names, descriptions or choices, QML that the TV's QtQuick version cannot load, `entityList` manifest bounds, `settings` and the values options give them, and placeholders (`level`, `stats`, `choice`, `ha`, `ha-list`, `color`) a folder's `uses` does not name. |
| [`check-drift.py`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/checks.yml#L50-L51) | The [entity reference](../../HOME-ASSISTANT-ENTITIES.md) out of step with the entities the server publishes, a dashboard file missing from `deploy.sh`'s list, which would never be installed, and [the remotes page](../remotes.md) that is not what the remote catalogue makes. [The remote keys page](../remote-keys.md) is checked by `test/test-remote-keys-doc.js` instead, with each key's LG button name against a TV's key table. |
| [`check-entity-stability.py`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/checks.yml#L54-L55) | A Home Assistant entity from the last release that has gone, been renamed or changed domain, which leaves it unavailable and stops every automation that used it. CI fetches the project's release tags so the check also works on forks without tags. A deliberate removal is listed in [`scripts/retired-entities.txt`](https://github.com/rorygallagher2024/glasshouse/blob/main/scripts/retired-entities.txt) with the reason. |
| [`shellcheck`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/checks.yml#L58-L59) | Mistakes in `deploy.sh`, `tvwebctl`, the boot script, `check-all.sh` and `tv.sh`. |
| [`TypeScript`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/checks.yml#L61-L62) | Type errors, from the JSDoc types in the server's JavaScript. |
| [`check-entities.py`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/checks.yml#L64-L65) | A Home Assistant entity reading a field the TV's telemetry does not have, checked against a B8's real telemetry. A field read with a fallback (`else`, or `or` another field) may be absent. |
| [`check-upgrade.js`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/checks.yml#L68-L69) | A release the updater already installed on a TV would refuse. The updaters of the latest release and the oldest still in use install the change in place, from a local copy, as a TV does when it updates; 0.82.0 and 0.82.1 could not be installed that way (#586). Each must also leave `bin/homerelay` and `bin/libglasshouse-keys.so` on the TV. |
| [`Package build`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/checks.yml#L72-L104) | The Homebrew Channel `.ipk` still builds, and passes the Homebrew Channel's own compatibility check for webOS 2.2 and later, the oldest confirmed (a 49LF632V). It also fails when either committed native binary differs from what its source builds. |
| [`Unit tests`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/checks.yml#L110-L159) | Each part of the server, and one suite that starts the whole server against a fake TV and MQTT broker, with a TV that answers, one that answers late, wrongly or not at all, MQTT disabled, and a Glasshouse Home file missing, and checking the dashboard keeps answering and telemetry keeps flowing. |

No unit test runs a TV's own commands on the computer it runs on. A module
that restarts LG's services, such as `apps.js` and `samrescan.js`, takes the
function that runs them from its `init`, and the tests pass one that records
the command instead: run for real, the sam restart in `test-apps.js` asked a
Linux computer for a password and could end a Mac's own processes (#918).

## On each supported TV's node

`test-devtools.js` checks both debugger firewall rules, either rule alone, missing firewall support, local and dual-stack listeners, unreadable socket tables, startup log severity on partial firewall coverage (`INFO` vs `WARN`), Developer Mode off and retries that preserve the saved access preference.

The unit tests run on node 0.10 (webOS 2, a 49LF632V), 0.12 (webOS 4, the B8), 8.12 (webOS 6), 16
(webOS 9, the C2), 20 and 24, each in parallel in the [`tv-node` job](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/checks.yml#L108-L157). A computer's node
accepts calls an older one lacks.

Now and then a unit-test job's runner used to stop answering: the job was cancelled at 10 minutes and GitHub kept no log of it. The last of those runners showed `tvwebctl` running, beside `server-boot` or on its own. That suite drives the real watchdog, which finds what to stop by pid file and by pattern across every process it can see, so CI leaves it out of run-all (`TEST_SKIP=tvwebctl`) and runs it in a step of its own, in a process namespace (`unshare --pid --mount-proc`) where it sees and can stop only its own processes. Its release of LG's Home is a stub there (`TVWEB_RELEASE`), so the runner never runs the TV's. The step runs as root, which the runner cannot stop at the job's time limit, so `timeout` ends the suite after 150 s and lists the processes left with what each waits on, and each `tvwebctl` command it runs fails it after 30 s.

So the tests run on node 0.10 as well, and use none of what it lacks: no
`execSync`, `spawnSync`, `fs.mkdtempSync`, zlib's sync calls or `Buffer#equals`
unless a fallback is in place. `test/test-syslog.js` and `test/test-logs.js`
make temporary folders without `mkdtempSync`, and `test/test-installer.js`
gzips without `zlib.gzipSync`. The suites that run the repository's own scripts
through `execSync`, `test-module-calls.js`, `test-tvwebctl.js` and
`test-remote-worker.js`, skip on node 0.10.

`test-appsize.js` checks that only a TV which says it is not 4K, from webOS 3,
has its apps drawn at 1280x720, and that every page laid out in fixed pixels
fits that size. `test-install-app.js` checks that an installed app asks for it.

`test-apps.js` checks that the QML and web screen saver preview helpers stay
out of the app lists and that Glasshouse refuses to uninstall either one.
It also checks that another section can retry a missing app list and that a
refresh reads it again, and that webOS 11 hides and restores built-in system
tiles via `updateLaunchPoint` without bind mounts, `sam` restarts, or the
experimental switch while leaving LG's own pre-hidden system launch points out,
and that restoring all of them keeps a tile the TV refuses on the hidden list
and reports it. It also checks that partial failures in webOS 11
`setTileHidingEnabled(true)` and `setTileHidingEnabled(false)` return `ok: false`
without flipping the flag (rolling back tiles hidden during a failed enable),
that the uninstall restore path shows a tile with remote controls disabled,
keeps failed IDs and the flag on partial failure for retry, and clears both once
restored, and that `tvwebctl restore-tiles` initializes `apps` and `samrescan`
for webOS 7/9 restores without running startup housekeeping.
`test-apps-route.js` checks that all four sections
share the list without sending the raw app metadata to the dashboard.
`test-home-recommended.js` checks the Recommended row's cards, preferring valid
`image` artwork with fallback to `image_4k`.

For temporary debug logging, `test-logs.js` checks expiry, early stop and
the service log rate limit. `test-routes.js` checks write permissions and
durations. `test-luna-debug.js` checks that only persistent debug logging
flushes each service line to disk.

Some of what node 0.10 lacks only fails when the call is made, on a TV. It
takes `'inherit'` only as a child's whole `stdio`, not in the list, which kept
the remote's buttons from reaching Home Assistant on webOS 2;
`test-spawn-stdio.js` fails on one in the server's code.

`test-installer.js` checks that Glasshouse's own package install holds the
restart and install guards, then releases both before reporting success or failure.
`test-hbc-install.js` runs the Homebrew Channel installer in temporary folders.
It checks concurrent installs, stale locks, incomplete copies and that a leftover
`config.json` in the package cannot replace saved settings or skip first-time setup.

`test-remote-worker.js` runs the remote-button worker's Python tests
(`test/test_remote_buttons.py`) under Python 3: a disconnected device and one at
EOF are dropped rather than read in a busy loop, a device with nothing to read
yet is kept, a device that comes back is reopened and its buttons arrive, and
pointer movement is reported at most once a second.
The tests load the worker without Python's `json` module and check that a device
name with quotes, control characters and Unicode survives on one line.
The worker itself stays Python 2.7 compatible for the TV.

Remote-key log checks include the first press immediately after assigning a
key: the reader polls from its saved byte offset, so the press is not lost
before its first read.

`test-repo.js` checks mixed inline and external manifests, relative URLs on later pages, skipping unreadable or invalid manifests, and reusing the catalog cache for install lookups. It also checks declared source URLs from the Homebrew Channel and added catalogs, including missing, malformed and unsafe addresses, GitHub downloads mapped to their repository, and other `.ipk` downloads omitted without changing installation URLs. `test-catalog-ui.js` checks source-link escaping, new-tab attributes, placement beside the primary action using the idle pill style, and availability across app states and disabled controls in both lists, including corrected and omitted download links.

`test-panel-vitals.js` checks that Panel vitals rotates one reading at a time,
keeps its place when the TV refreshes the readings and skips missing sensors. It also checks that
Panel vitals (tiles) never shows one reading on two tiles, whichever sensors the TV has.

`test-saver-manifests.js` reads screen saver folders, checks that brightness keeps the Bright and Dim levels at 100% and 65% with a layer between and below, the order and ids, a folder with something wrong listed with the reason, staging, the stats and audio addresses (with tokens kept to built-ins), translated names, migrating retired built-ins like Music highway, what one added on the TV does past the screen, and that folder cautions are cached without retaining source text and invalidate when a file changes. An installed homebrew app's screen saver is listed from its app, by either file name, with the same checks, an app without one is left out, only its QML is staged, and one whose app has gone counts as LG's.

`test-receivercontrol.js` simulates a receiver and the TV's audio subscriptions to check permission, ARC routing, one or two commands per volume step, held keys, confirmed mute, quiet checks for unmute, failed requests and cancellation when settings, power or output change.

`test-addon-events.js` feeds app and power changes to the state subscriptions and checks that only a settled selection reaches add-ons. It checks one standby or wake per power transition and skips initial reports, reconnects, picture-only changes and disabled controls. It also checks that an add-on cannot start a loop. `test-addons.js` checks package rules (`type: "web"`, local `.html` `main`, icon, no services or native code), the permission prompt, background launch parameters, revocation and removal with a simulated application manager. `test-notifications.js` checks that LG's energy-saving confirmation popup is approved only inside the window opened when Glasshouse changes the setting, and that `qmlcheck.reaches` flags JS `fetch()`.

`test-catalog.js` checks fetching and caching the community catalog, SHA-256 verification and mismatch rejection, installing and updating screen savers and No Signal screens (`user-<id>`, including single-folder ZIP stripping and QML checks), installing custom launchers under `community-*` IDs, installing unlisted GitHub/archive links gated by sideloading, rejecting and flagging `revoked` entries, and removing installed add-ons cleanly. It checks that extra catalogs and direct downloads cannot claim official launcher IDs.

`test-homeassistant.js` checks `/api/homeassistant`, the one answer a screen saver gets for all the values it declares: that it takes the token every other read takes, that it reads each declared entity once and answers with only those, under the saver's own short names and with no calendar, that the staged QML is handed the single address with the token and no placeholder is left, that a saver which declares nothing is served nothing without asking Home Assistant again, and that an API switched off is reported as unconfigured rather than retried.

`test-screensaver-video.js` checks that a screen saver that plays video is put in LG's manual mode on webOS 9 as on webOS 10 and later, and that other TVs with a QML stock screen saver are not asked. `test-screensaver-showing.js` checks that a switch made while a screen saver is on screen closes it with Back before sam rereads the app and asks for the new one only after, that one which will not close leaves the switch undone, and that tvpower stuck at Screen Saver Ready is reported as stuck. `test-screensaver-shadowed.js` checks that the start-up clean-up leaves a staged screen saver alone while it is mounted over LG's app, even when the app saver it names reads as gone, and still clears one that is not mounted. `test-screensaver-video.js` checks that on a TV whose stock screen saver is Flutter a screen saver that plays video puts the app in screenmanager's manual mode, asked for again until screenmanager answers, that an app's other QML files count for this without being staged, but not those in its `node_modules` or past the limit on entries looked through, that any other and LG's own put it back to auto, and that a TV whose stock one is QML is not asked. `test-screensaver-choices.js` checks that a screen saver's options are listed under their groups, and that the one picked is filled into its QML and an unknown one is its default. `test-saver-settings.js` checks a screen saver's own settings: what is refused in its `saver.json`, that only what is changed follows the option's value, that a value outside a setting's list or limits is neither saved nor filled in, that a change leaves the saver's other files alone, and that each option keeps its own changes until they are undone. `test-saver-preview-page.js` checks that a screen saver's preview page is served in a sandbox, and that its QML, `saver.json` and anything outside its folder are not.

`test-cecdiscovery.js` checks late adapters and logs, Sonos priority over the monitor, missing or failed helpers, longer waits after a reader that keeps stopping, split messages, mute and one request per monitor start on ARC, including after a reader failure, source change, setting toggle or subscription renewal. An unknown power state or standby keeps the reader stopped. Waking on ARC starts it once. Repeated ARC and power notifications do not restart it. A monitor-only helper receives no argument. After a request, the first reading and consecutive duplicates stay quiet until a volume key or five seconds have passed. Changes in level or mute and monitor-only reports draw normally. `test-cechold.js` checks display timing during holds, half steps reported after the bar moves, a partial reply to a hold that could look like a half step, the receiver's own remote used after an unanswered key, and keys at the receiver's loudest. `test-remotekeys.js` checks that the Linux monitor alone offers the volume bar only where the filter can draw it. See the [native reader setup](../native-cec.md) for a hardware check.

`test-cecpacing.js` checks single volume steps with and without release support, split records, held keys, missing feedback, cancellation and the skipped response when the queue is full. It also checks that only a learned single step from a paced press is shown immediately on a C1. On a TV with the [Linux reader](../native-cec.md), compare five rapid taps with five separate CEC press and release pairs, then switch to TV speakers during a burst and check for stray steps.

`test-remote-buttons.js` checks the codes of the buttons reported to Home Assistant, that the Python worker that reads the devices has the same codes as `remotebuttons.js`, and that the Remote Button entity declares every reported button as an event type. The worker starts with `-S` to skip Python’s site packages and save memory. `test-remotekeys.js` also checks that Power off requests standby once on release, works with the panel blank, and does not switch off after a press that wakes the TV. `test-inputbanner.js` checks **Hide the input launch banner** (patching `InputBanner.qml` only where `onVisibleChanged: {` appears once, leaving Live TV and manual OK banners intact, bind-mounting, gracefully closing stale background HDMI inputs via `closeByAppId` while deferring the foreground HDMI input until switched away and never closing shared-PID processes, skipping `Back` while hidden, and unmounting cleanly) and **Close the input banner at once**: Back is sent once, a moment after an HDMI input with a player on SIMPLINK comes to the front, and not for an input with nothing on SIMPLINK or only a sound bar, another app, an input left before it was due, the state at start, or with the switch off.

`test-remotekeys.js` checks that the Home Assistant choice is offered only with MQTT on and for those buttons, and that the filter keeps a key set to it from the TV. It also checks that the signal info choice is offered, and that its key launches LG's `com.webos.app.tvhotkey` with `freesync-info` once, on the press and not on the release or auto-repeat.

`test-screensaver-dropped.js` checks that Glasshouse declines a second idle request during a direct launch, releases the hold on dismissal and stops closing a directly launched saver when LG takes over, even before the launch reply, and that the power trace skips repeated steps and omits unknown values. It also covers a refused request's fallback, remote dismissal and restart recovery, failed closes, delayed replies, and playback or source changes that must prevent a launch, that a video screen saver the TV ends within 6 s of starting it, with no key since, is launched again directly where LG's screen saver is Flutter, and not after a key, after longer, for one without video or on the QML runner, and that the pointer moving or clicking ends a Glasshouse screen saver the TV started, once for a stream of movement, while LG's own is left to end itself. `test-remote-buttons.js` checks that Home, coloured buttons and ordinary keys reach the dismissal handler through both parsed events and the worker stream, including split lines, and that pointer reports reach their handler.

`test-services.js` checks the background services catalog, boot hook generation and deduplication, stub-mounted (including `/usr/sbin/livepick-plus` on webOS 11) and SIGTERM-ignoring services, `uploadd` holding `com.palm.uploadd` on LG's service block list on webOS 10 and 11, and multi-unit services (such as Voice Control & Microphone sharing `voiceconductor.service` safely with Remote keys' AI button). `test-services-account.js` checks that LG Account is offered only where webOS 10's service block list is, that switching it off adds it to that list beside LG's own entries and switching it on or uninstalling takes it off, and that it is added again at start if gone.

`test-nowplaying.js` checks the Now playing card's server side with a fake Home Assistant: a song already playing learnt rather than shown, the next one shown with its cover and position, the same song from a group's second player shown once, paused or TV sound ignored, Spotify's device named, a long gap starting over, and settings checked and kept. `test-saver-manifests.js` checks that the card goes into the staged screen saver only while it is on.

`test-chime.js` checks that every sound is a 16-bit FLAC, and the sound with notifications and camera cards: a message's own `sound` going before the switch, an unknown name playing the chime, and none with the TV off, over a voice reply or where the TV cannot play one. `test-tvspeaker.js` checks that a TV without `mpg123` plays them with `paplay`, and a voice reply too, as a 16-bit WAV only. `test-chime-route.js` checks the dashboard's side, and that a refused message has none.

`test-haentity.js` checks that a rejected token entered under **Test connection** leaves the saved connection’s status unchanged.

`test-havoice.js` checks Home Assistant voice with a fake voice input service and Home Assistant: a hold sent to Assist and answered, the stream always stopped before one is started, the start and stop sharing one luna-send service name, a stop still being tried given up at the next press, a tap, LG's own stop and nothing heard, a microphone that answers on a retry and one that never does, webOS 11 reading the remote's microphone button directly and drawing the card through `com.tvweb.inputbar`, and the Voice switch and pipeline picker putting back what the button did before. `test-haentity.js` feeds split headers, fragmented messages and interleaved pings to the socket reader. It checks that a large frame uses one payload buffer and releases it on delivery. It also checks the frames `assistRun` sends, its pipeline choice and the TV's device. `test-haentity-ca.js` checks that Home Assistant's REST, camera stream, HLS relay and WebSocket HTTPS requests try the TV's built-in roots first even when `mqtt-ca.pem` is present, fall back to the file once when a certificate is refused, remember that choice for each address, and do not fall back for a hostname mismatch or timeout. `test-services.js` checks that voiceinput is kept running for it, started beside voiceconductor for a moment, left out of the boot hook, and switched off again once no key needs it.

`test-saver-entity-slots.js` checks that a Home Assistant screen saver's entity slot declared blank, as Ambient's are, is saved, labelled and cleared, and that a slot the screen saver does not declare is refused.

`test-home.js` also checks that a USB drive is ejected by the storage service's own id, that a refusal is reported, and that nothing but a USB drive in the list can be ejected. `test-usb-eject.js` checks the dashboard's route: the TV is asked for its drives only with one plugged in, and nothing is ejected with controls off or from another site. The Input bar's eject check steps onto the tile without ejecting, presses OK, and follows what the tile says until the bar closes.

`test-home.js` also checks that AV and Component inputs, as a 32LM637B reports them, are listed beside HDMI with their connection and open through their own apps, and that Screen Share opens Home Hub's guide where Home Hub's script has it, and is not offered elsewhere. `test-homebar.js` checks that choosing Glasshouse Bar gives LG's Home its place back, installs its app and points the Home key at it, then keeps it preloaded, that a refused Home key removes the app again, that it is not offered where the input bar is not, and that switching it off gives the Home key back and removes the app. It also checks that a remote key set to open the Bar keeps it preloaded, and that its app stays when the Bar stops being the launcher while a key opens it. `test-habar.js` checks `haentity.callService` requests, `habar` entity list validation and formatting (including light brightness, colour-temperature and RGB capabilities), restricting service actions to entities configured on the bar, domain toggles, steps and light brightness/colour-temperature/RGB actions (`light`, `climate`, `fan`, `cover`, `lock`, `scene`), an entity with control withheld shown as a reading and its changes refused, a camera opening its card to watch (full screen where set, with control withheld or not, its tile saying whether it plays as video), preloading, backup-parts round-trips, and Quick Access assignment. `test-habar-page.js` runs the bar's page on Node 8 and later, and checks that a preloaded copy loads itself again once the server serves another page, at once while hidden and only after closing while on screen, and not where the same page is served again, that a bar the server opens shows even when its page is hidden as it loads, while a preload stays out of sight, and that a bar shown with no relaunch, as Quick Access can leave it, opens and is not closed by a press sent again. It also checks that hiding the bar briefly cancels the pending open even when both visibility events fire, so a relaunch on the next showing opens it, and that a number key reaching a closing page holds its close back. `test-hacamera-page.js` runs the camera card's page the same way, and checks that a compact card is shown as a banner, shrinks to the picture (`bare`) when title, message and options are empty while keeping the picture's space on error, and collapses a failed picture to the text when text or buttons are present, while the large card keeps the picture's space, that a portrait camera's picture is shrunk to keep the large card on the screen, and that the restart button stands before the options on a card with a picture and options only, and that a card with a key delay ignores the remote, Back included, until it is over, filling a ring with the seconds left that then turns into an X. `test-ask-page.js` runs the question card's page the same way and checks its key delay, its ring and its dimmed buttons. `test-ha-picker.js` checks the dashboards' entity picker: that a place lists only the types it takes and the rest under **Other types**, groups by area with entities without one after and unavailable ones last, and narrows to an area or to those with none, that a search matches area names, and that a list (the bar, say) stays open for the next pick until it is full while a single slot closes on its pick. The dashboard check closes the picker with Escape, checks that the hidden rows are gone and reopens the picker to verify the list returns. It also checks that **Video cameras** keeps only cameras with a stream, and none on a TV that plays no camera video. `test-hacamera-live.js` checks the card's HLS player on fragmented MP4 built in the test: the video track and its avcC from an init segment with an audio track first, each sample's time, length and keyframe from a part, and the fragments it takes from Home Assistant's low-latency playlist, starting at the newest independent part and not fetching a whole segment again once its parts were. `test-haentity.js` checks that a camera's HLS stream is asked for over the socket (`camera/stream`), that a refusal or polling mode is reported, and that the relay unzips the playlists, passes only `_HLS_msn` and `_HLS_part`, and refuses a file Home Assistant does not name; `test-hacamera.js` that the stream's folder and the restart button are the card's own, for its token only, that a camera watched from the bar opens large or full screen without a countdown and without telling Home Assistant, and that video is offered from webOS 8.

`test-home.js` also checks that a port whose tile changes once a CEC device on it is listed has the view draw its tiles again, and that the tile drawn before still opens that port, and only that port.

`test-audio-detection-ui.js` verifies the Audio tab's live signal path, including `Live audio status unavailable` vs `No audio`, CEC detection vs `ARC`/`eARC`, a channel count given as a number, speakers drawn and named only from the ones the source lists (left, centre and right is 3.0, not 2.1), DTS Enabler named beside the TV's model with the formats left as they are, and the TV audio delay.

The dashboard checks measure the sliders, links and buttons on six tabs at phone width: each is at least 24px to press, or has that much room to itself, as WCAG 2.2 (2.5.8) asks.

`test-fullscreen.js` runs the transition control with a fake command runner and
the helper with simulated mounts, signals and health checks. It covers missing
support, a conflicting override, failed activation, a busy lock, stop,
compositor replacement and retrying removal after a failed check.
The Server tab check hides the switch on an unknown build and exercises both
directions on a simulated supported build.

The Server tab check simulates pending, partial and complete debugger protection, including missing and potentially exposed listeners, and checks that Retry never requests network access. It and `test-tile-hiding-gate.js` also verify that `#exp-tilehiding-row` starts hidden, stays hidden when `allowTileHiding` is `null`, and is shown and toggled when `allowTileHiding` is boolean.

The dashboard checks open the Server tab: **Ask on the TV** follows the daily check, Advanced keeps its groups, an SSH key with no comment is numbered, and About's links are there once. The compatibility report check compares the preview and copy text with the GitHub form fields, skips unknown versions and checks that a stats refresh cannot change what gets shared.

The dashboard checks exercise **Colour** and **Transparency** on the Appearance tab and in the TV app: each saved with its key alone, drawn in the preview, drawn back when the TV refuses it, and the tab left out where Glasshouse Home cannot run. They also cover cached Glasshouse Bar tiles and active Home Assistant devices. LG's notifications are checked the same way, and left out where the TV cannot change them. `test-levelbar.js` runs the filter's part on made-up values of LG's: changed, recoloured, made transparent or solid (including black), put back by another copy of the filter, and found late as a TV starts. It checks LG's shadow images and a notice's own opacity are restored on switching off, later notices stay untouched, and a new activation saves the current values. `test-home.js` checks that the previous Input bar preference survives colour changes. `test-settingsbar.js` checks that the drawer receives it.

`test-home.js` checks that Glasshouse Home pauses periodic LG Home preload requests in standby and reapplies the policy on wake.

`test-home.js` also checks that restarting the compositor opens Home again only when Home or no app is in front, leaving an HDMI input or running app alone, and cancels any pending reopen if the TV enters standby. An input that was in front as the restart began is opened again where it lost its picture or nothing is in front, once, and not over something opened since.

`test-bootwake.js` checks that LG's bootd config is copied with the Wake-on-LAN reasons opening Home, written again when LG's changes, left alone where it already maps them or someone else's file is in place, and removed again only when written here.

With Apps as cards off, upload, replace and remove an app icon in Home → Rows and tiles → Apps. Check its shape, launch target and original icon after removal. Switch to cards and check the wide artwork stays separate. `test-home.js` checks that a tile override stays out of the card library.

`test-home.js` also checks that apps take card icons from the card icon folder by title, or by a part of their app id only where the title has it, or the one chosen for them, that only names an app title can match are listed or served, that the card and pulse switches are saved only when sent as true or false, that the sound as focus moves is one Home has and that the two it ships with are there, that card transparency keeps to steps of ten from 0 to 90, and that card icons and the own sound uploaded from a dashboard are held to a card icon name, a PNG of at most 1280 × 720, and an OGG, WAV or MP3 file, that a new sound replaces the last whatever its kind, and that removing an icon clears any app's choice of it.

`test-home-save-ui.js` checks that a save on the dashboard's Home tab that ends in an error leaves the tab able to save the next change.

`test-home-preview-handoff.js` checks that a moving row positions the preview once per frame and an instant jump positions it immediately.

`test-home-darkening.js` checks that Home's **Darkening** setting eases both the scrim and the wallpaper's time-of-day dimming, so **Off** (0%) shows image and video wallpapers at full brightness while 100% keeps the slot dimming and idle video fade-outs are left untouched.

`test-home-video-idle.js` checks that Home's video background fades out and lets the video go after two minutes without a key, that a key plays it again, and that with the TV's screen saver time known it plays until that time and then asks for the screen saver; `test-home.js` that the heartbeat brings that time from LG's settings and that the screen saver is started only with the view in front and the TV awake.

`test-home.js` also checks the lines and the board beside the clock: lines from entities chosen on the dashboard are read through Home Assistant at most every 30 seconds, or at each heartbeat while Home Assistant pushes changes, and kept when a read fails, they are read again too where webOS 11 runs Home from the start copy with nothing mounted, and lines and a board Home Assistant pushes are capped, cleared by an empty push and not shown without MQTT. It checks too that the input the TV starts on opens Home where webOS 11 runs it from the start copy, and goes on waiting while LG's Home is in its own place or the TV refuses the copy. `test-news.js` checks the news feeds: titles read from RSS 2.0, RSS 1.0 and Atom, decoded and stripped of markup; feeds kept to three http or https addresses; each read every 10 minutes at most, 2 after a failure, keeping its last headlines; and the feeds' headlines taking turns.

`test-updateask.js` checks **Ask on the TV**: a release the update check finds is asked about after a wake, with Later focused and its summary cut at a sentence to fit, not over another question, which it waits for; Update now installs it, followed on the card a step at a time from the updater's state (or with a notice where the card cannot), and a failed install says so on the card and in a notice; an answer is remembered so the release is not asked about again, a question left unanswered is asked again, and nothing is asked with the switch, the daily check or controls off. Where the daily check has not run, the release is looked for first, and again until the network is up.

`test-autoupdate.js` checks **Install updates automatically** and what the dashboard is told installs next: the newest release out for the configured wait (three days by default, or straight away) is installed while the TV is off, or after it is switched on where it slept or stopped; not on a TV switched straight back on, during a recording or while a channel plays; three times at most for one release; and never together with **Ask on the TV**. It also checks custom delays, invalid fallback values, saving valid delays and rejecting invalid ones.

`test-home.js` also checks that an input keeps its hiding, place and custom name whether the TV lists the device on its port or not, and that with two devices on a port neither takes a setting kept for the port.

`test-screensavers.js` and `test-nosignal.js` check that Pelagia appears in both the built-in screen saver gallery and the No Signal picker.

`test-nosignal.js` checks that the No Signal screen is patched with the dynamic `glasshouseNoSignal` controller for plain, disconnected cable icon, Picture frame, and installed community `user-<id>` QML modes only where the expected QML lines are there exactly once (and gates LG's `PhotoSlide` gallery mode on `lg` mode when present on webOS 9+), that `validateFolder` / `listCustom` / `resolve` validate QML and prevent directory traversal, that switching modes (including back to LG's screen) while dynamically mounted updates `Screensaver.qml` and `/api/nosignal/live` in place without restarting `com.webos.app.inputcommon`, that an initial mount restarts the input app only once no input is in front or the one in front has nothing coming in, at seven looks running so a player starting from off or changing its video mode does not count (while an older input behind an app still holds restarts back, `#1755`), that a server start leaves a mounted copy alone, and that missing/removed custom screens fall back cleanly to LG's screen.

`test-idlesaver.js` checks that a duplicate request during a direct launch is left alone, that an idle screen saver refused by panel care is asked for again without its hold, and that the hold is put back when it closes or is still refused, but not over an app that has come to the front since. An app that still refuses it is not lifted again until another app is in front, the TV leaves On or 30 minutes have passed. Failed restores are retried, a lost policy reply remains tracked, and a server restart recovers an outstanding lift. Delayed idle callbacks respect later power changes, and a dashboard lift expires if no screen saver starts. Its own request's refusal, playback (non-preview app video on the main screen included while the media state reads idle, while Home, broadcast and inset tile previews still lift it) and a TV without `setEplAppInfo` are left alone. The assertions run on Node 0.10 and 0.12 as well as newer versions.

`test-luna-absent.js` checks that a failed call to an LG service missing from the TV's service files makes later calls to it fail at once, for 10 minutes, while listed services and homebrew ones keep being called, and that a renamed service the TV lists only by its legacy name moves to that name after no answer under the newer one, rather than being skipped. `test-luna-missing-method.js` checks that a method the service answers "Unknown method" for is answered with that refusal, without a call, for 10 minutes, each caller getting its own copy, that the service's other methods and other refusals are still asked, and that it is asked again after the 10 minutes.

`test-luna-slow.js` checks that the tuner's channel list, 4.6 MB and 3.6 s on a satellite TV, is given a longer wait and a larger reply limit and is asked for without `-f`, while other calls keep their 2 s wait and `-f`.

`test-weather.js` checks Open-Meteo's weather codes against the badge's conditions by day and night, place searches kept to usable results at four decimals, an unknown language asked in English, and °F asked for only for a place in a country that uses it. `test-home.js` also checks the remote battery badge each Remote battery choice sends, a step remote's High, Medium or Low sent as that step and low at Low, and the setting offered only with a remote paired whose read has not given up as unsupported; `test-remotebattery.js` that a step is kept beside its level and across a restart, a saved file from before steps were kept included. `test-home.js` checks that the internet weather is asked for only with a place chosen and the screen on, not again within 30 minutes, kept across a restart and through a failed request, that Home Assistant's pushes are not shown while it is chosen, and that a Weather switch saved off before the choice stays off. It also checks the order beside the clock: weather, lines and board unless chosen, each kept once, one left out put after those saved, and a chosen order kept.

`test-window-state.js` checks that short gaps in window focus do not publish empty remote attributes, persistent gaps do, standby clears immediately, and reconnects republish the retained state. The server boot test checks that the three SurfaceManager subscriptions start only with MQTT enabled.

The state-push suite checks `keyboard_visible` from the window list: pushed on change, the app under it kept as the control target, false in standby, and left out on a TV without the method. `test-controls.js` checks that with Glasshouse Bar chosen the dashboard's Home opens the Bar, with a press of its own, rather than LG's Home, and that remote keys go to the remote's device while the keyboard is up and that typing, Enter and Backspace reach the input method service in order, and that the Server tab's TV name is saved and applied without a restart, with empty putting back LG and the model; `test-mqtt-remote.js` that typed text keeps its spaces and schedules no telemetry read.

`test-compat.js` checks `lib/compat.js`: each webOS version tried, untried or not offered, the report links filled in with the TV's webOS, model, firmware and Glasshouse version, and the table in docs/features-by-version.md saying the same as the code. It also reads the main tables in `docs/features-by-version.md`: a feature with a version limit in the code must be marked as not available on exactly those versions, so a limit that changes has to change the page too.

`test-config-startup.js` checks that a fresh install can start without settings,
while an unreadable or invalid file keeps the dashboard on the TV and disables
controls until the file is repaired and the server restarted.

`test-config-unreadable.js` checks that a setting saved while `config.json` cannot be read, as after a hand edit left a trailing comma, is refused and leaves the file as it was, where it used to replace the file with that one setting.

<a id="remote-diagram"></a>
The STB Power tests in `test-remotekeys.js` and `test-notifications.js` check profile changes, matching the physical press to LG’s setup alert and running the assignment only after a successful dismissal.

The Remote browser check covers three handset shapes and the generic diagram for multiple or unknown remotes. The three buttons at the bottom are checked on the MR18, MR19 and MR20, which share a shape. It selects Green and then Red on the handset, assigns brightness to Red, and checks the changed marker, the list entry and the layout of the brightness controls. It also checks that closing a picker shows any changes made while it was open.

`test-remotes.js` checks `lib/remotes.json` and `lib/remotes.js`: List and Guide are both available on the MR18, every key in the catalogue is one the Remote tab can set with known evidence, every named image exists, names find their remote regardless of prefix or spacing, and off-remote keys fold only when every detected remote is catalogued with a finished list. `test-remotedetect.js` checks `lib/remotedetect.js`: reading the paired remote and `lginput2` presses from the tail of `/var/log/messages` (including classic syslog dates), remembering seen names without addresses, the 30 s cache, input device family hints, and the 30-day automatic selection window.

`test-boothook.js` runs the boot hook's part that stops LG's Home against a process that is slow to close and one that ignores the request, and checks that Glasshouse Home is opened once, after it has gone (#2310). `test-home.js` checks that a page the app manager has lost track of is ended before Home is opened again.

`test-home.js` checks that switching on has sam read the mounted app before LG's Home is stopped and switching off the reverse, that on webOS 11 an LG Home started again is stopped and the preload manager told not to keep it while the place is held, both undone with the place and neither done on webOS 9 or 10, that a switch-on on webOS 4 whose key filter will not take the Home key removes the app it installed, that on webOS 3, which has no key filters, a short Home press opens the app and a held one leaves LG's ribbon with nothing written to a key filter, and that it is not switched on there where the remote cannot be read, that on webOS 4 no starting notice holds the Home key and a press the view does not answer closes it and opens it afresh before LG's ribbon has the key, that elsewhere a short press with the view in front opens it again, which closes its folder, guide or player, and from another app leaves the opening to the TV and the page's escape when its first load fails is ignored, that the heartbeat says when the view is covered, by the screen saver or on webOS 4 by what is in front, that where eim names neither `hdmiPlugIn` nor `connected`, as on a B8, the ports' HDMI reading says which are plugged in, that on webOS 11 the view is closed and opened again once after a wake while it is in front, but not where an app was opened since, after a switch-off or on other webOS, and that an input picked on the view just after a wake is neither closed under by that reopening nor has Home opened over it, that on webOS 10 sam rereads it on a block and release and has it as the home category's app, that a server finding it mounted with an earlier release's manifest has sam read the new one even after a restart between staging and rereading, that a refused upgrade puts LG's Home back and reports failure, that Hide LG's Home holds LG's auto launch off, also with Quick Start+ on, and changes nothing about what the TV starts on, the last input, Glasshouse Home or Glasshouse IPTV, that Glasshouse Home still opens over the last input after a wake where Open Home at power-on is on and stays closed where it is off, that it is refused where Glasshouse Home runs beside LG's, that a held Home is then ignored and a view that does not answer opened again three times at most, that what earlier releases changed to hide LG's Home is undone, that a starting notice the TV will not take leaves a switch on or off standing, that webOS 4, 10 and 11 are offered as tried, webOS 3, webOS 8 and webOS 12 untried with report links, webOS 2 untried and run as on webOS 3, and a version lib/compat refuses switched off at start and refused, webOS 3 as on webOS 4 and webOS 8 using takeover, that after a start the rows come from the lists last read while they are read again, a change among them reloading the view, that LG's files go back where sam does not take the app, the ways back to LG's Home and the return, a switch-off cut short being finished at start, what earlier builds changed being put back once, failed saves, a healthy view whose heartbeats later stop, a heartbeat check held up by a suspend that waits for the view rather than calling it hung, a switch-off that ends the check, and the weather Home Assistant pushes kept across a restart, capped, hidden once 3 hours old and cleared by an empty push, with the Weather switch on until switched off and saved, a short Home press that brings no heartbeat: WebAppMgr started and the view opened again where it is not running, as for a view that stops beating, LG's Home given its place where it will not start, or where it is running once the longer wait for a page still loading is over, the view kept where it answers within that wait, and nothing done when the view answers. It also checks that a view gone quiet behind another app's window is left alone, that on webOS 6 an input put back over LG's Home just after sam restarts has LG's Home opened again once, and that a C1's 6.4.0 answer of no `defaultApps` at all reads as unset. A short Home press followed by an input opened from the view, or by anything else coming to the front, keeps Glasshouse Home. A view opened after a wake or by the boot hook whose page never runs gives LG's Home its place after the short wait, one whose page runs only after the longer wait, and one that answers, or an input chosen meanwhile, keeps Glasshouse Home. It also checks that the wallpaper's darkening is 100% until set, taken from 0 to 100 and kept when not sent, that a Glasshouse Home switched on fresh is Pure white while one that saved the view's own look keeps it, that LG's layout is left alone unless the empty one is chosen, that the choice applies at once while Glasshouse Home has the place, that a TV an earlier build left on the empty layout keeps it, that LG's notifications and search are on the Apps row, marked as opening over Home, that fading and leaving out inputs with nothing plugged in stay off until switched on and outlast a reset, beside inputs hidden one by one, which are kept, and that a row set to Last opened puts what was opened last first, from the view or the remote, with the channel Live TV was on even when the view asks before Live TV has left, records nothing while Glasshouse Home is off, and forgets a row put back in its own order. `test-tvwebctl.js` also checks that a third restart in ten minutes gives LG's Home its place back. `test-remotekeys.js` checks that a mapping which could not be deleted is reported as a failed change, and that the starting notice holds Home for 90 s after the filter loads, and not at all without the compositor's timer. `test-tesseract.js` checks the tesseract screen saver's shader: 16 corners and 32 edges, four at each corner, every motion coming round within its clock, which starts again without a jump, and the figure staying on screen through the whole cycle.

`test-receiverlevel.js` checks that a receiver read by an add-on goes ahead of a CEC monitor that gives no
level, that CEC takes over while it does not answer and it is asked again, that a wake asks it first, and
that a paired soundbar stays ahead of both.

`test-remotekeys.js` checks that AirPlay is offered only where the TV has it, and that the server opens its page once for each press, or its app where the page is refused. It checks that the input bar is offered only where allowed, has its app installed before a key is saved, refuses the key when the install fails, has its app removed when no key opens it, by `dropInputBar` and by `restore`, and that the filter hands a press to the bar as Right while it is in front rather than opening it again, or relaunches it where a further press is set to close it. It checks the same for Glasshouse Bar on a key: offered where the bars are, its app installed first unless the Bar is the launcher, a number with each press as the Home key opens it, and its app removed when no key opens it, unless the Bar is the launcher, and by `restore`. It checks that **Show the sound system's volume** puts the filter in the chain with no key set and reaches it, and that levels are written only where the filter's bar can draw them. It checks for a Brightness key that the bar's app is put on the TV and opens once for each press with the level and the style, that a held key reads the level once and goes on from what it wrote, that the style is LG's unless horizontal or vertical is set, and that with no bar the key still changes the brightness, opens nothing, has the bar's app taken off the TV and put back, first, by the next style that shows one, which is refused if the app cannot be installed; `test-levelbar.js` that the level the bar's page asks for comes from a subscription to the backlight, from a read while that has not answered or has closed, that the subscription is stopped when no one asks and started by the next ask, that the style is read at most every two seconds, and that the four styles are the only valid ones and that the filter's part opens the bar once for each press and only where a Brightness key is set, and that an external speaker's level is written to configd one at a time with only the latest waiting, drawn by the filter as a volume when it was written in the last 4 s and kept otherwise, that switched off or cleared the filter forgets the level and gives LG's bar back, that over ARC the bar takes the place of LG's volume bar, and that a drawn speaker stands in where LG's picture is missing; `test-cecvolume.js` that a received `<Report Audio Status>` in LG's CEC log gives the level and mute, and an unknown (0x7F) or reserved level none, that the TV's Volume Up and Down to the audio system step the last reported level, which the next report corrects, by the step learned from the reports (half a level on a receiver that moves half a level for each key, as a Denon does, and a whole one where a held key's reports come late), shown only once no report has come for a moment, so one press is not shown ahead and then put back, that only lines written after the start are read, and that a rotated log, or one cut shorter in place, is read from its start once; `test-volumeoverlay.js` and `test-overlay-style.js` that webOS 11's display is opened with the look chosen, and that the choice is kept; `test-speakerbar.js` that a level is handed on only while switched on and the sound goes out over ARC or eARC, never muted, that leaving ARC or switching off clears it, and that stopping lets go of the log and the sound output's subscription; `test-inputbar.js` that the bar is offered on webOS 4 to 11, untried on webOS 8 and 12 and later, and not before webOS 4, and that it is preloaded while a key opens it and the TV is on, again after each close, and tried again at most five times. `test-volumeoverlay.js` also checks that with the display's page connected the levels go to it with no launch, that the window is opened ahead of the first key but not over a screen saver or while the picture is off, that it closes as the TV goes off, that one that took a key is no longer kept open, and that a page that goes away has the next level launched. `check-dashboards.js` checks the page's side: the window kept between levels, a late earlier level dropped, and keys taken again when it opens for something else. `test-settingsbar.js` checks webOS compatibility gating for Glasshouse Settings, that `state()` returns the simple controls without contrast, sleep timer, screen off and signal context, that `act()` routes each control and LG Settings launch, and that the overlay preloads after closing, that the Picture page lists its groups without white balance and colour management, and that a game picture mode opens the Game page with one read where it opened there last, with nothing more read outside a game mode or on a TV without the Game Optimizer. `test-game.js` checks the frame rate history: a reading a second whoever asks, an hour at most, and none behind an app or without VRR. `visitSettingsBarPages` walks the pages with the remote's keys and checks that the frame rate is asked for only on the Game page; `visitGameHistory` checks the Game tab's graph. `test-recommended.js` checks the capability-aware recommended first-run preset on supported TVs vs TVs without overlay bars, that already-customised TVs skip it, that demo mode has no side effects, and that `apply()` and `dismiss()` persist completion. With **Home button opens Glasshouse Bar** on, it checks a Home press from the remote and one sent over the network, which arrives as another key.

`test-settingsbar.js` also covers the Bluetooth page: offered under Sound output only while that is Bluetooth, nothing asked of the Bluetooth service until it opens, and an unreadable list. The browser check follows a device that connects, one that is switched off, and one found by a scan and paired. Another chooses Bluetooth with no device connected, where the panel keeps the choice and offers the page. `test-settingsbar.js` and `test-sound-output.js` check that the TV is then not asked to change, and `test-btaudio.js` how a connected device is told.

`test-receivercontrol.js` checks immediate feedback, replaced repeats and
settled corrections. `test-levelbar.js` checks that a pending reversal survives
a slow write and clears on mute, output loss or a quiet update.

`test-tvvolume.js` checks volume and mute changes, repeated reports at 0 and 100 with and without a button name, and switching away from the TV speakers. `test-volumeoverlay.js` checks that LG's bar is hidden only once the window opens and returns if opening it fails or the output changes. Waking the TV must not replay the old level. Late replies from ARC must leave the TV speakers' display alone. `test-overlay-style.js` checks the setting and its change callback, and that a look and the TV speakers are saved together. `test-remotekeys-ui.js` checks what the Volume display list shows and saves, with and without a sound system.

On webOS 11, `test-routes.js` checks that `POST /api/remotekeys` passes `tvVolumeBar` to its setter only with controls enabled and reports a rejected value. `test-backup-parts.js` checks that the setting is saved and restored both on and off without a sound system, and skipped where unavailable or invalid. `test-volumeoverlay.js` checks that the TV speakers' levels carry the current Appearance colour to an open window. `visitVolumeDial` checks all three colours on the pill and both dial positions, including a return to Graphite at the same level.

The volume dial browser check covers half steps and rounding. `test-levelbar.js` checks that the TV receives the half step even when muted.

`test-levelbar.js` also checks that the Dial, Slim bar and Glass pill follow LG's WOW Orchestra flag, hide the badge when LG hides the level and use the selected look's background for the badge. It checks dial sizing at 1280, 1366 and 1920 pixels wide and the arc from empty to full. It and `test-barspinner.js` check that the level bar and loading ring use native Qt Quick items without a separate Canvas scale, and `test-barspinner.js` checks that the rotating loading ring uses no `clip: true` items.

`test-i18n-pick.js` checks how Home follows the TV menu language while respecting explicit choices. It also checks which language the pages pick: the browser's, except one translated only in part on a page it does not cover in full, and one chosen or asked for in the address on every page. A language with its region, such as `pt-br`, is picked whole, and only for that region.

The launcher accent test in `test-home-launcher.js` covers opt-in, invalid values, stale saves, the colour served on the start page, persistence across an update and restart, and restoration of the default.

The launcher wallpaper tests in `test-home-launcher.js` exercise opt-in, a stale upload, invalid JPEG rejection, replacement through the original URL, persistence across an update and restart, restoration and removal.

`test-home-launcher.js` checks the menu locale in the TV’s Home heartbeat and puts a custom launcher in Glasshouse Home's place through the HTTP routes: a single HTML file, a zip of a folder and an ipk's web app each unpacked and served with the kit first in the start page's head, the start page and title taken from `appinfo.json` or the page, links and macOS's extra files left out of a zip, and a web address shown in the sandboxed frame with its address escaped and no top navigation. A zip reaching outside its folder, a native app, a file of another kind and an upload the TV has no room for are refused, keeping the launcher before them. Only a launcher kept can be chosen, Home's page and the heartbeat follow the choice, Minimal, which comes with Glasshouse, is listed first, served with the kit when chosen and never removed, removing the chosen one gives Glasshouse Home its place again, and the first release's single launcher is kept as the owner's own, still chosen. It also keeps values through `/api/home/store` for the chosen launcher: read back, removed with `null`, a missing key and a store over 256 KB refused, kept past a new upload of the launcher, and deleted with it.

`test-home-kit.js` checks the launcher API with simulated Home Assistant bar responses, including a light changing from hue and saturation to colour temperature between reads and missing colour values.

`test-home-picture.js` reads a G3's receiver files with Glasshouse Home on screen: the signal and HDR of the input behind it, the picture mode asked for with both input and dynamic range, an empty input, and HDR from the receiver's packets (PQ, HLG, none, Dolby Vision). Only the mode for the range coming in is asked for, none without a signal, and a channel's SDR mode. It also checks that tracking runs only while Glasshouse Home, picture details and the TV are all on, that it retains an app's first video before any app plate is read, and that standby or switching either off stops it and leaves the recorded video available.

`test-pushedapps.js` checks **Remove LG-pushed apps**: switching it on snapshots existing removable internal stub apps into the baseline without removing them, newly appearing stubs under the apps folder are automatically removed (falling back to `appinfo.json` on disk if `listApps` omits `internalInstallationOnly`) while regular apps, non-removable stubs, system-folder stubs and protected app IDs are untouched, forgotten or manually uninstalled baseline stubs are removed if re-pushed, failed removals stop after three tries per session, `allowControl: false` refuses toggling and skips removal, and state persists across restarts.

The same suite checks the preview's HDMI signal read and a channel's decoded
format through the public picture read, including SDR, HLG, HDR10, Dolby
Vision and Technicolor HDR selecting their stored picture modes, and another
broadcast's HDR context being ignored. `test-home.js` checks that Live preview
defaults to off and saves its choice. The browser check changes Picture details
during HDMI and channel previews, without restarting playback, rejects a late
reply after the details are disabled, and checks that switching Live preview
off releases its media source. Both Home layouts are checked for the source and details beside a small preview and below medium and large previews. Desktop media methods are stubbed; webOS
decoding, sound and CEC still need a real TV.
Delayed guide and catalogue replies cannot reopen a preview after **OK**;
a refused launch or returning to Home allows it again.
A browser check opens Glasshouse Home with each animated background and
checks that it shows, draws on its canvas and hides the wallpaper pictures,
and that Off takes it away and leaves the canvas without pixels. The upload
check opens the dashboard's Background section on None, where the pictures'
settings are hidden, and chooses Pictures, whose sets leave Black out. `test-home.js` checks that only the backgrounds
offered are kept, and their colours: Time of day unless chosen, a preset, or
`#rrggbb` of one's own.
A browser check sets up a custom launcher on the Home tab: its button opens
the section, a web address with Glasshouse Home on becomes the TV's Home at
once, the Apps and Inputs rows stay to arrange while it is in use without
Glasshouse Home's other settings, the four choices read LG Home, Glasshouse
Home, Glasshouse Minimal and Custom, Custom's settings show only while it is
chosen or being set up, and all five launcher choices (LG Home, Glasshouse
Bar, Glasshouse Home, Glasshouse Minimal and Custom) switch on a single
click, the upload is offered only where installing from a file is,
and Remove takes it away. It
then uploads a page to the real server and checks that `window.Glasshouse`
lists the fake TV's apps before the page's own script runs.
A second browser check covers the TV tile and the preview's options: the TV
tile previews its last channel as a broadcast preview, an app tile previews
nothing, **Preview in the tile** puts the preview in the tile in focus and keeps
it there when the rows are rebuilt, when picture details arrive and when the
input has no picture, where it is hidden on the tile, and **Keep the preview on** shows the input
last watched with the focus on Apps. A heartbeat saying the screen saver is over
the view stops the preview, and the next one without it brings it back. `test-home.js` checks the TV tile is first
in the Inputs row on a TV with channels, absent without them, opens Live TV,
and that Keep the preview on, Preview in the tile and Preview sound default to
off and save. Preview sound also rejects non-boolean values. `test-preview-mute.js` covers a
channel's or input's preview on webOS 4: muted by the TV once it plays, and
heard again full screen or with Preview sound on.

`test-tuner-subtitles.js` covers the TV's own subtitles for a channel in
Glasshouse's player: its list, the one the TV's settings pick, one switched on and off, and ids
it refuses. `test-subtitle-layers.js` checks that each app that plays one has the window layers the TV
puts them in. `test-layerfocus.js` checks the request that keeps the remote with the player, against a stand-in
for the TV's window manager, with each way it can be refused.

`test-hostname.js` checks that stats include the cached local name without
waiting for a reverse lookup. It uses real timers because stats collection
also waits for `df`; a simulated clock can reach the collection's timeout
before that process replies.

`test-pointer.js` checks pointer-event validation, batched LG text commands,
big-endian Unix-socket framing, connection reuse, shutdown, failure cooldown and
refused socket creation. Successful batches report activity once, including
scrolling; failed socket creation reports none. `test-pointer-websocket.js` checks the dashboard's
WebSocket upgrade, 403 refusal with controls disabled and masked JSON messages
into LG's pointer stream.

`test-routes.js` checks that an upload aborted before its file opens leaves no staged file, including a disconnect while disk space is being reserved. Between uploads it waits, up to 5 s, for the last one's file to be cleared, rather than a fixed time a slow runner can outlast. It also checks that the phone's setup link serves its page, `i18n.js` and a language file with the one-time code, the page asking for `i18n.js` with it, and refuses them without. And that the dashboard's stylesheet and scripts are put inline in its page whether ui.html's lines end in LF or in CR LF, as Git for Windows checks them out.

`test-stats-timeout.js` checks that a stats collection past its limit answers its callers with the last complete one, or the empty stand-in when none has finished, and carries on with no second collection started beside it; that `expireStats` does not take that fallback away; and that one given up on after 60 s answers no caller of the next.

The Home suite also checks auto-launch restoration with a delayed settings
read, no write when auto launch was already off, and a refused takeover with
and without an earlier hold. Wake cases cover source changes, standby,
server stop and switch-off, including delayed power-on reason replies, and
a wake with Quick Start+ on, where LG's own auto launch value is read and
nothing is opened with Home already in front.

## Home Assistant

[`home-assistant.yml`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/home-assistant.yml) builds every discovery config the server can publish and
runs each through Home Assistant's own validation (the media player's, which a
separate integration reads, is left out), then checks that the volume
entities are available exactly when the TV lets their volume be changed. Home
Assistant creates no entity for a config it rejects, and says so only in its
own log, which is how Volume and Mute went missing in 0.78.0. It also renders
every template that reads telemetry against the stats each fixture TV reported
and fails on any warning Home Assistant logs: a field missing from the payload
is logged on every message, which was tens of thousands of lines an hour with
a few TVs (#761).

The job keeps the installed Home Assistant for a week, so it runs the newest release from the first run each week, the weekly scheduled one included.

It runs when the server or the check changes, not for documentation, and
weekly, since Home Assistant is not pinned: a release that starts rejecting a
config shows there first.

## The dashboards in a browser

[`dashboards.yml`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/dashboards.yml) starts the real server against a fake TV, opens every tab of
the web dashboard and the TV app in a headless browser, and fails on any
script error or failed request, naming the tab. A 404 for an app's icon is
not a failure: it is how the server says an app has none, and the fake TV's
installed apps have no icon files. A function a page calls that has gone, or an
element it reaches for that has moved, breaks only when that tab opens, which
no unit test does. It runs when the server, the pages or the fake TV change.

The checks run in groups side by side, each against its own server and fake TV, since the Home checks change the layout and uploads they read back. The slowest group sets the run's length, so a new check goes in the group it shares state with, or in the shortest. CI runs them as three jobs, each on a machine of its own: `tabs`, the tabs of both dashboards and the TV app's checks, `home`, the Home view's, and `motion`, the scrolling and motion checks, which measure the rows frame by frame and missed frames sharing CI's processor with the others. `CHECK_JOB` runs one job's groups locally; without it every group runs, scrolling and motion last. Each check prints its time as it ends, and one still running after 60 s is stopped and reported by name, so a stall cannot hold a job: each job also fails after 5 minutes. The fake TV starts its children without the gaps between starts a real TV needs, and a tab is done once each address it has asked for has answered once, rather than when it stops polling, which it never does.

A check that waits for something to arrive, a reply or a tile opening, waits for it with `waitUntil`, up to a few seconds, rather than for a fixed time. Replies come in real time, after a faked clock has moved on, and a CI runner can take longer than a wait that is enough on a laptop: a fixed 100 ms for the preview's picture reply failed there now and then. A check that something stays off still looks after a fixed wait, so that it does not pass before the wrong state appears. A step that acts only on something that may not be there checks for it first: an action on a missing element waits out Playwright's 30 s before failing, so `.catch()` after one costs that whole wait, as opening a folded channel section did on every run.

For the Home view, arranging checks cover a late catalogue reply, resetting after moving a tile, and an update noticed while arranging. Picture checks cover a layout with picture details left at their default (off), the plate's single mode and OLED light, an input with no signal keeping its line level with the source's first line, a delayed reply after changing source, and a delayed reply after switching picture details off. Its service replies are simulated; the page and its timers run in Chromium.

On a row of four apps, the wheel moves focus in either direction without moving the row, stops at the end and opens the highlighted app on a stationary click. Moving the pointer restores hover. A press that moves 10 pixels within an app icon still opens the app. The Bar steps across a short row in either mode. On a long row, reopening the Bar after changing app labels resets focus and updates the scroll limit. Both bars reuse tile measurements during arrow and wheel navigation. The Home Assistant bar check covers focus changes on a short row, repeated pointer movement within a tile and scrolling through 16 entities. Minimal uses the launcher kit to switch tabs horizontally and move through the list vertically. The kit test checks duplicate events, hidden pages and the browser fallback. With vertical navigation, a notch moves between Apps and Inputs. Inactive apps keep the same effective opacity during the glide. A click still opens the highlighted input when a different tile moves under the pointer. With the pointer off, a relayed notch and a browser wheel event together move focus only once.

With rows along the bottom, reversing the wheel mid-glide must bring the first row and its highlight back into place without reloading an empty video preview. With Smooth scrolling off, the row must land immediately.

Scrolling checks, on a row of 30 apps under the pointer, cover hovering a tile leaving its row in place, the pointer resting at the screen's side gliding the row and coming to rest when it moves away, a click held still while the row glides opening the tile under the pointer, the wheel moving the row a tile a notch and a click after it opening the tile now under the pointer, moving down a row leaving the scrolled row where it is, the keys focusing a tile in view, and the rows still gliding after Recent apps closes while its cards glide. Motion checks track the row each frame as it accelerates, brakes into its last tile and slows to a stop when the pointer moves away. To compare different refresh rates, the speed check requires at least 1,080 pixels per second over a window of at least 100 ms. A guide check moves a channel's programme on through the minute's refresh and finds its tile left in place rather than the rows rebuilt.

The app switcher checks cover the remote shortcut, recent destination order, excluded apps, hidden inputs, snapshot fallback and closing a background app. They also cover where the channel watched last is sorted in, and that **OK** on it plays it in Home rather than opening an app. The browser checks cover Home and the remote overlay, including held OK, cancelling Close, Close all with an input in the strip, wheel and pointer selection, and dismissing a pending request. The remote filter tests cover a dedicated Recent key and a colour key.

Home's TV tile is checked with **Open TV channels in** set each way: it opens LG's Live TV, or names, previews and plays in the page the last of the TV's own channels watched there, also where LG's Live TV was last on another, and opens the guide with none. A channel's tile in the Channels row plays in the page, and Back returns to it; one only LG's Live TV can show opens there. The bars' TV tile is checked over LG's Live TV with **Open TV channels in** set to Glasshouse: it opens Glasshouse, Live TV where the Glasshouse IPTV app is missing, and nothing else where that app is already starting. With Glasshouse IPTV in front, OK on it in the Input bar only closes the bar.

The Home Assistant connection checks distinguish a broker login failure from an API token rejection. They check that the device registry is read only on request, that a missing TV and an unavailable list give different results, and that reconnecting clears old results. `test-mqtt-try-route.js` checks access to the lookup and the limited response. `test-haentity.js` covers multiple TVs and a missing device.

On the Home Assistant tab, a change not saved is checked to be marked, to survive opening another tab, to go with **Discard** without touching the other connection's form, and to be asked about before the page is left. A change put back by hand is no longer marked.

The Home Assistant tab's MQTT half is checked to follow what is saved: moving **Connect to the broker** leaves the diagram as it was and says it is not saved, an unreachable broker is not described as seeing the TV, and the camera's note shows while the Home Assistant connection is off. On the Settings panel tab, the controls and the preview are checked to show only while a remote button opens Glasshouse Settings, pressed or held.

The Input bar checks cover the optional previous destination, including explicit OK, hidden inputs and keeping the shortcut out of local storage. They check that a further press closes the bar where that is on, and moves on otherwise. They check that the bar is activated and drawn again twice as it opens, and not once it is closed, hidden or switching, or while only preloaded. They also cover rapid stepping, limiting focus changes to two tiles and reusing the current input tile on reopen. The Glasshouse Settings check follows focus across a key press, wheel step and pointer movement, verifying that the drawer keeps its rows and saves a pending brightness change once.

A weather check finds the badge hidden until the heartbeat brings a push, then drawn with an SVG icon, the rounded temperature, city and condition, hidden again when a heartbeat brings none, and Open-Meteo's weather credited in the corner, the credit gone with the weather. A Weather setting check on the Home tab, with the place search answered by the check itself, so it never reaches Open-Meteo, shows the search only for From the internet, finds no places for an unknown name, saves a chosen place with the source, and hides the search again when switched off. `visitHomeTopOrder` has the lines chosen before the weather and finds them drawn left of it, and in the Alternative View the weather with no order of its own set, keeping that view's layout. A remote battery check finds the badge after the date hidden until the heartbeat brings it, then a percentage, a step remote's Medium, and Low and 15% drawn in orange, hidden again when a heartbeat brings none; its setting check shows the Remote battery row where the remote's battery can be read, saves Always from it, and finds it hidden where it cannot. Browser checks cover graphite and blue-grey tiles in Home and the Input Bar, and blue-grey on Glasshouse Bar and the Home Assistant bar. Home colour checks cover custom accents matching the stylesheet's original colours, custom tile highlight fills (in both standard and Alternative views), restoring dark labels on the light selection in Alternative View, changes and reset arriving through the heartbeat, and malformed colour values being discarded without stopping the server.

Home visibility checks delay the layout reply behind the source reply: last watched stays hidden until its saved switch is known and updates as soon as a changed layout arrives. They also cover app counts, CEC addresses, older layouts with no switches, the clock keeping its place, and with the clock switched off and the rows along the bottom, the clock hidden and the rows lower, and in Alternative View the clock right of Last watched and no row titles. `test-home.js` covers saving each switch, switching them back on and ignoring non-boolean updates.

The bar checks cover the line round Glasshouse Bar and the Home Assistant bar, which tiles slide under, the same space on every side of Glasshouse Bar's tiles, app colours behind logos, hiding and restoring app labels on a warm Glasshouse Bar, hovering over apps, keeping the input name visible and wrapping focus to the end of both bars.

The Home Assistant bar page test checks that an unchanged poll skips rendering, translated hints still update and a late response cannot undo a device action. The next fresh poll can still report that the device reverted.
It also checks that a click above the shade closes the bar, a click on the bar keeps it open, and an open entity card closes first.
The Input bar, the app switcher and the channel list are checked in the same way, and a click after the wheel, or another press of the button, takes the highlighted item wherever the pointer rests. A step in the channel list must keep the rows it does not change. A radio screen's drawing must keep full size, fade out and pause behind the list, the guide or another window such as Glasshouse Bar, and resume after.

The Glasshouse Bar order check moves an input between two apps on the Home tab, drags one, hides an app from the Bar alone, and puts the usual order back. The Bar scrolling check draws such an order on the bar itself.

The Home availability check verifies that Home, Minimal and uploaded launchers show their own wheel instructions. LG Home and external pages hide the selector. It also covers a TV with neither Glasshouse Home nor LG's Home's options, which has no Home tab; one with LG's Home's options alone, which shows them, Open Home at power-on usable among them, without Glasshouse Home's switch or options; Glasshouse Home switched on, which leaves LG's Home's layout and hidden system apps out; and with live preview enabled, standalone webOS 6 keeping Preview sound, Keep the preview on and Preview in the tile visible while webOS 4 hides them. `visitHomeUpDown` moves along a row of apps over wider input tiles and checks Down reaches the input under the app, and Up the app over the input, not the tiles last focused there. `visitHomePointerOff` switches the pointer off: the cursor is hidden through `PalmSystem. `visitHomePreviewWebos4` has the view report webOS 4.4.3 and a channel answer no signal, as a C8 does: the TV tile's channel plays as `service/webos-broadcast`, and stays up once playing rather than being blanked as off air. `visitInputBarBehindHome` opens the input bar with HDMI 2 last watched: under a Home screen, OK on it switches to it; on screen, OK switches to nothing. `visitInputBarSwitchOnOk` checks that an arrow step switches a second later by default, and with Switch only on OK not until OK. `visitHomeBarPrewarm` opens Glasshouse Bar under a simulated preload: while hidden, it renders the cached row and fetches app icons without showing the window, and when `webOSRelaunch` opens it with a changed active input, it updates the `.now` marker without replacing the rendered icon DOM node; it also verifies a preload relaunch while open is ignored, a distinct keyfilter `press` closes it at once, a duplicate `press` leaves it closing, and another distinct `press` cancels the fade-out. `visitHomeBarScroll` checks that a row longer than the screen moves a tile a notch of the wheel and back, steps along while the pointer rests at its far end, stops when it leaves, and jumps rather than glides with Smooth scrolling off. `visitHomeBarIconsReady` checks that the Bar's icons are images decoded in the frame that draws them, that it keeps them beside its cached row, and that opened again with the icon server down it draws every one from what it kept. `visitHomeBarTiles` checks that AirPlay hidden as an app stays out of the Bar, that AirPlay only among the inputs is drawn as an input with its icon, and that Screen Share opens with Home Hub's guide parameter. `visitHomeBarHaTile` checks that the optional Home Assistant shortcut tile stays hidden when off and launches `com.tvweb.habar` when enabled. `visitHomeHaRow` checks that Glasshouse Home's Home Assistant row stays hidden while opted out, toggles switches and flashes scenes on OK, steps adjustable entities via both `Channel Up`/`Down` and clickable step buttons while leaving `Up`/`Down` for row navigation, and `test-home.js` checks opt-in `haRow` / `haBarInHomeBar` persistence and `haBar` availability gating. `visitHomeReturnOnce` returns to the view as a relaunch and the page shown again, in both orders, and checks each asks for the catalogue and what is on once and, given a catalogue with the `rev` it has, leaves the rows' tiles in place. `visitHomePreviewSize` measures the preview at Small, Medium and Large in both views: 356×200, 512×288 and 640×360, each with the small one's top right corner, and the rows starting below the picture. `visitHomePreviewSizeDetails` turns on the picture details with a Medium or Large preview in both views: the input's name sits under the preview on the left, the details on the right without overlapping it, Last watched is hidden beside it, and the rows start below both. `test-home-lg-options.js` checks the server's side: the Home tab offered for hiding system apps on webOS 3.8, and for Open Home at power-on alone, the options only sent when asked for, no tab with none of them, and hiding system apps neither offered nor switched on under Glasshouse Home. `test-tile-hiding-handover.js` checks its handover to Glasshouse Home: the apps it hid hidden there, those in More apps kept, and sam never restarted for it.

The Home watchdog checks reproduce a C3's LG Guide overlay while Home remains the foreground card: multiple missed heartbeats leave Guide alone, closing it resumes hang recovery without a new heartbeat, and unfocused overlays, failed focus reads or a focus result absent from the window list do not mask a stopped view. A fresh heartbeat arriving during the focus query cancels the stale recovery attempt. The suite uses its fake clock.

For the TV app dashboard, checks verify the two-column layout geometry (the row list on the left and the hint pane on the right with non-zero dimensions and horizontal adjacency), remote D-pad navigation (`ArrowDown`, `ArrowUp`, `PageDown`), list translateY scrolling with the scroll arrow indicator, tab switching (`ArrowRight`, `ArrowLeft`), and that the OLED Care tab is dropped when running on a non-OLED (LCD) TV profile.

`test-perfhistory.js` checks that the activity timeline labels HDMI input changes, combines native and directly launched screensaver state into one start and end, and leaves those events out of the performance chart.

### Privacy overview

`visitAdblockCards` switches the ad blocker off and back on. The glasshouse should turn amber and then green, even with voice recognition on. The Ad tracking shortcut opens the blocker. A TV without promotion controls has no shortcut to them. When only the blocker is off, the button offers to block ads and tracking. The check also opens the three-mode comparison and the advertising identifier controls.

## Documentation

[`docs.yml`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/docs.yml) builds this site on each pull request that changes it, with every
link and section link checked, and [`docs-publish.yml`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/docs-publish.yml) publishes it when the
change is merged.

## Running them locally

From the repository root, `scripts/check-all.sh` runs the checks CI runs, side by side, and shows the output of any that fail. It runs `npm ci` only when `package-lock.json` has changed since the last install, and `--quick` leaves out the dashboard and updater checks. `check-upgrade.js` reads the committed tree, so commit first.

The script requires Bash on the development computer: its `-nt` file timestamp
comparison is supported by Bash but is not portable to POSIX `sh`.

```bash
scripts/check-all.sh
```

`node test/run-all.js` runs only the unit tests, twice as many suites at a time as the computer has processors (`TEST_CONCURRENCY` sets another number), the ones whose header says `@slow` first, so the longest, the server start-up at about 40 s, sets the total. Every suite at once (136) starved GitHub's 4-processor runners until the runner was lost and the job hung; the job now also fails after 5 minutes. GitHub still loses a runner now and then: the job goes silent, is stopped at the limit or told the runner lost communication, and leaves no log. Such a runner had stopped answering altogether, and did not take the cancel at the limit either, where a test that only hangs is cancelled with its log; halving the suites at once made no difference (11 lost of 156 jobs, against 10 of 162). So in CI the unit tests run in a 6 GB memory cap of their own, a `systemd-run` scope: a suite that runs away with memory is killed there, and the job fails with run-all naming it and the kernel's memory-kill lines printed after. A runner was still lost once inside the cap, so if they go on, memory is not the cause. A suite ended by any signal counts as failed. [`rerun-lost-runners.yml`](https://github.com/rorygallagher2024/glasshouse/blob/main/.github/workflows/rerun-lost-runners.yml#L16-L61) then re-runs the failed jobs once, including on a pull request from a fork, but only when every failed job ended that way: a test that fails or hangs leaves a log and is never re-run. Every 5 seconds it prints each suite still running and for how long: a job whose runner stops answering keeps no log, and the lines its page showed before then are the only word of what was running. Words after it run only the suites whose file name contains one, as `node test/run-all.js home luna`, and `--times` lists the slowest. A failing suite's output is printed again after the results, so the end of a long CI log shows it. A suite whose header says `@shards N` is started N times, each copy running every Nth step through `test/shard.js`; each step then sets up what it needs, as no copy sees the steps another runs. Suites whose mocks answer without real network, file or process I/O, `test-home.js` among them, run their timers on `test/fake-clock.js`: the clock jumps to the next timer whenever nothing else is left to run, so a step that waits out a 10 s grace period takes no time and can never fire short of it. Suites with real I/O wait for what they check through `test/wait-for.js`. The suites' temporary files go in one folder, which is removed when the run ends or is stopped.

The dashboard check needs Playwright and its browser:

```bash
npm install --no-save playwright && npx playwright install chromium
node scripts/check-dashboards.js
```

The Inputs check verifies that the bar settings follow remote assignments and that switching back restores the previous choice.

The Home Assistant row check verifies a rounded focus ring without a square outline, compares name and reading positions across devices and checks that a second line clears the level indicator in standard and Alternative View.

The App Cards checks cover dark transparent icons, app colours behind logos, custom artwork on black, hidden labels and visible focus inside More apps.

The Home layout checks verify that four HDMI inputs fit between the row margins, their names and status lines align, and the next programme fits inside a channel tile with room below it.

The Home news rest check reads the scrolling news line: it must scroll, wait while the screen saver covers Home, and scroll again after it.

The Home pulse check reads the animation on the app in focus as a square tile, a card, a shaped tile without its name and in the Alternative View, there also with an icon that fills its tile. Each must pulse, stop while the screen saver covers Home, and pulse again after it.

The Home return check simulates the previous app still covering Home on the first heartbeat. The page must leave its resting state promptly whether webOS shows the page or sends the relaunch first.

The Home launcher check verifies that a refresh keeps keyboard focus and the original preview image. It simulates a failed Prism 3D download and a retry. The picker must show the error, keep the current launcher selected and show just one Prism 3D card after installation. Opening the picker with no community launchers installed must make no catalogue request.

The Inputs check verifies that the No Signal gallery marks exactly one screen as selected.

The web dashboard check moves the pointer over disabled buttons and presses them. Their colours and position must stay fixed, the row underneath must receive no click, and enabled buttons must still respond to hover.

Run `node test/test-local-connectivity.js` on Node 16.20 or newer to test the
ConnMan responder with simulated DNS, HTTPS and firewall operations.
On Node 0.10, 0.12 and 8 the test checks that the module loads and stays
inactive without calling Luna or modifying firewall rules. On the TV, support
depends on the DNS resolver, the ConnMan probe URL, the relay port range and
the installed system tools. The test covers both the `/usr/bin/pidof` and
`/bin/pidof` layouts, including process lookup and missing executables.
It also checks the system bus socket layout, including ConnMan queries when
the socket is only present under `/var/run/dbus`.
The status checks cover firmware that lacks the HTTP-specific connectivity
field, and require a local probe response even if webOS already reports online.
Checking a custom site also requires URL parsing
and request cancellation. Verify the actual network response on hardware.
`CHECK_JOB=connectivity node scripts/check-dashboards.js` exercises both
privacy panels in all dashboard languages. The regular tabs job runs the
English case. Playwright supplies the connection status and records mode
changes without contacting a TV or the selected website.

A check that finds a problem runs once more on its own before the run fails:
one that passes the second time is listed as `flaky:` with what it first found,
and does not fail the run, while one that fails twice does. CI's runners are
shared and slower than a computer, so a check that times something rather than
waiting for it fails there now and then. `CPU_SLOWDOWN=4` runs every page on a
CPU slowed four times, which finds such a check before CI does:

```bash
CPU_SLOWDOWN=4 node scripts/check-dashboards.js
```

The Home Assistant check needs Python 3.13 and the `homeassistant` package:

```bash
pip install homeassistant
./scripts/check-ha-discovery.py
```

The documentation check needs MkDocs, Material for MkDocs, and `markdown-callouts`:

```bash
pip install 'mkdocs>=1.6,<2' 'mkdocs-material>=9.7,<10' 'markdown-callouts>=0.4,<0.5'
NO_MKDOCS_2_WARNING=1 mkdocs build
```

Use `NO_MKDOCS_2_WARNING=1 mkdocs serve` to preview the site locally at `http://127.0.0.1:8000/glasshouse/` with live reloading.

## Measuring Glasshouse Home on a TV

The [Home performance baseline](../performance.md) gives launch times, idle CPU
and server memory on the C2 and B8, with steps to compare a PR against its base.

The [cold startup benchmark](../performance.md#cold-home-startup-and-first-focus-movement)
checks when Right first moves tile focus after opening standalone Home.
It needs a temporary test build. `test-benchmark-startup.js` exercises the
generated listener and launch timing with simulated events and no TV.

For a missed launch at power-on, check `home: wake skipped` in `tvweb.log`.
The webOS 3 test in `test-home.js` covers a wake after the screen saver
where the TV reports its input too late.

If Home fails to open, look for `home: open timeout` in `tvweb.log`.
The warning records the wait in milliseconds, whether this was a retry,
the foreground app at the start and end of the wait, the window app IDs
and types at timeout, the age of the last heartbeat and whether WebAppMgr
was running. A null heartbeat age means no heartbeat has arrived since
initialisation. A null window list means the query failed, an empty list
means the TV reported no windows. `test-home.js` checks that the warning
omits window titles and stays silent when the page answers in time.

`scripts/tv.sh <tv> frames [key ...]` measures how smoothly Glasshouse Home
runs while keys are pressed. While `/var/lib/tvweb/home-trace` exists, the
view records each frame, the browser's long tasks and the time its main
functions take, and sends them with its heartbeat every 5 s. The server logs
each as a `home: frames` line. The command creates the file, presses the keys
through the dashboard's remote 0.15 s apart, prints the lines, and removes the
file however it ends. For example, Home, a run along the Apps row, and Recent
apps opened and closed:

```bash
scripts/tv.sh 192.168.1.131 frames home wait wait right right right right right right down right right wait back wait wait back
```

`over33` counts frames that took longer than two vsyncs at 60 Hz, and
`worst` is the longest, in ms. `hist` counts frame gaps up to 17, 34, 50, 67,
100, 150, 250 and 500 ms and over. `long` lists long tasks, which webOS 4's
browser does not report. `fn` gives each timed function's calls, average and
longest ms; the times are inclusive, so `render` contains `applyFocus`.
`req` gives each request's count, average and longest ms from send to reply,
`rebuilds` the times the rows were redrawn and `rowsReplaced` the rows that
redraw replaced, and `errors` the page's script errors (up to ten). A gap with nothing in `fn` to explain it is the browser's
own work: style, layout, painting or decoding images. The time the page was
hidden is not counted as a gap; the first gap after it is shown again starts
at that moment, so a return's own work is in it. Beside each `home: frames`
line, a `home: luna` line counts the luna-send children the server started
since the last one, by URI (one `sendKeyCode` per key is the harness's own).

The keys are sent on the TV over loopback, so a TV whose dashboard needs a
token from the network needs nothing more. A named scenario replaces the
keys: `scroll` (36 keys along the Apps row and back), `steps` (single steps
a second apart), `rows` (down and up between rows), `recents` (Recent apps
opened, scrolled and closed), `return` (the web browser opened, then Home
10 s after it is in front; the run checks that the browser opened and Home
returned), `cold` (the view reloaded, printing its start marks as `boot`:
`navStart`, `opened` at the script's start, `scriptEnd`, `catalogueSent` and
`catalogueReply`, `firstRender` and `firstRenderMs`, and `firstFrame`, all
epoch ms) and `scenarios` (the first four in turn). Each run first prints a
`bench:` line with the TV's webOS, the build it runs (`build.json`: version,
commit and whether the tree was dirty) and its load average, then the forks
the whole system made while the keys were pressed (`/proc/stat`, threads
included). It fails if Home sends no trace within 15 s, a key is refused,
or `cold` receives no new page-load marks. It refuses to start while a trace
is already on, so two runs cannot share one.

```bash
scripts/tv.sh 192.168.1.131 frames return
```

`frames snow` times Home's snow part by part, with Home in front and the
snow lying on the tiles: for three beats each it switches one part off or
changes it (`probe <names>` in the trace file, which the view turns into rules
of its own) and prints one line a beat: the probe, frames in 5 s, those over
33 ms and the worst gap. `nocaps`, `noicicles` and `noflakes` take the settled
snow, the icicles or the falling flakes away, `halfflakes` every second flake,
`plaincaps` draws the caps as plain white, `flatcaps` paints the caps and icicles
with the rows rather than as layers of their own, `noglow` takes the glow off the near flakes, `noshadow` the text
shadow off the rows, and `under` puts the flakes behind the rows. `base` is
the snow as it is, at the start and the end.

### Streaming app retention

The [retention benchmark](../performance.md#streaming-app-retention) follows
the streaming app through a visit to standalone Home. `test-benchmark-retention.js`
runs the Python tests with simulated app lists, process counters and window
events. They cover reused PIDs, shared renderers, missing samples and a
failed Home reset without connecting to a TV.

## Local TV emulation

`scripts/emulate-tv.js` runs the server inside a simulated TV environment with procfs, sysfs, Luna calls, installed apps, remote key filters, and recent apps mocked. It serves the web dashboard, the TV app dashboard, and Glasshouse Home locally for development and visual testing without physical TV hardware:

```bash
npm run emulate
node scripts/emulate-tv.js [--port 8080] [--model c2|b8|c3|cx|c1] [--webos 6.5.3] [--home on|off] [--open]
```

The models are a C2 (webOS 9.2), a B8 (webOS 4.4), a C3 (webOS 10.3), a CX (webOS 5.6) and a C1 (webOS 6.5). `--webos` reports another version on the chosen model, for a version no profile covers. Glasshouse Home starts switched on from webOS 7, where main supports it; `--home on` starts it switched on elsewhere, for a branch that adds a version. Switching it in the emulator changes nothing, since nothing is mounted. The pages run in the computer's browser, not the TV's, so the emulator does not show what an older TV's browser gets wrong. LG's pointer input is a socket in the emulator that takes the remote's Touchpad and Motion, and its terminal logs each click and, twice a second, the moves and where the cursor would be.


Home recovery checks cover a switch-off cut short, failed layout restoration and its retry, failed migration without losing the snapshot or removing the old app, closing the old app when it is left running in the background, and a missing first heartbeat when Home already has the foreground id. A refused device tile is followed by a remote input switch to check that Last opened still records the whole input. Remote-key checks cover clearing the startup notice on escape and retrying a configd write after the local map was saved. Browser checks cover pending/failed layout edits, each row's Order on the view, the Home tab and the TV app, edits attempted during an Order save and refresh, keeping unsaved moves when Order changes, clicking Order while a tile is held, first-catalogue failure, delayed readiness, the Home tab left out where Glasshouse Home is not offered, and the Apps tab's notes while it is on.

In the TV app, the Order check opens Apps, Inputs and Channels, changes each
row's order and checks that Back returns to its entry. The IPTV check
also verifies that the entry's channel preview follows Last opened order.
The Apps preview counts folder contents separately and shows More apps as
one tile, and hidden rows are marked before opening them.
The player check waits for preview playback and leases before opening it;
the keys for opening before the preview's delay expires are sent together.
It compares the video edges with the Home screen after opening a preview
with the clock on the left and after opening a channel with the clock
centred and live previews off (#2104). With the guide over the player,
it counts stream requests and video releases while browsing, returning with
Back, selecting the current channel and tuning to another channel. After
tuning, Back brings the guide up over the channel, the Guide button closes
only the guide, Back in a guide browsed since returns to the channel, and Back
twice in a row leaves both. `test-home-iptv-lineup.js` covers the pointer, the
programme window and **Back goes to the previous channel**.

`test-home.js` also checks LG's native CEC launch contract: a receiver and a
console on the same port select their own device IDs, a direct source selects
its ID, and missing or unusable IDs and non-CEC inputs open the port alone.
Last watched on that port names the device the TV last selected there, read
fresh past the cached device list, and every device on the port when the TV
has not recorded one. The C1's STR-AN1000 appears once with either CEC role
selected, keeps its custom name and opens through the audio system ID.
Players with matching names and different or missing addresses stay separate.

The shuffled pictures check loads each picture slowly, so Home asks for it several times, and looks again after the next heartbeat: only that picture may be showing.

`test-home-wallpaper-upload.js` exercises the real HTTP boundary: rejected and interrupted uploads preserve the previous image, concurrent uploads are refused, the lock is released after an abort, an uploaded JPEG survives reinitialisation and is served with its image type, and one time of day's picture is removed alone, an unknown one refused. With the download stubbed, a chosen set is fetched from its tag and not again once on the TV, the owner's own pictures are kept while it shows, a picture that fails its checksum or download is not kept and leaves the choice as it was, and an older install's four example pictures become the landscape set while other uploads become the owner's own. The dashboard check chooses **Your own**, then Morning and uploads to it, preparing a PNG as JPEG, shows the pending upload in a second tab and the picture once done, drops an image on Evening, removes Morning alone and then all of them. The same test adds pictures to the shuffled collection, which the first chooses, each under a name made on the TV and served by it, an id that is a path refused; it fills the collection to its limit, has the next upload refused, and removes one picture and then all of them; `test-home.js` checks the interval's default and that only the offered ones are kept. A second dashboard check, `visitHomeShuffle`, chooses **Your own, shuffled**, uploads three images chosen at once one after another, saves an interval, removes one picture and then the rest, and on the view, with its clock moved on a minute at a time, sees each of four pictures once in four minutes.

`test-homescreen-webos10.js` checks webOS 10's Home screen layout over a stand-in folder: the banner taking the height of the rows hidden, nothing changed before the experimental switch is on, the layout put back after a restart of the TV, the banner text hidden by a copy of LG's language files with the two strings blank and LG's left alone, a black or uploaded banner picture in each size folder, an upload cropped for each shape the banner takes with the one for its shape shown and the others kept until a part shown or hidden needs them, a bad upload refused with the picture before kept, and putting LG's Home screen back forgetting the choices and the upload.

`test-homescreen-webos11.js` checks webOS 11's Home screen layout over a stand-in folder: the banner taking the height of hidden rows while moving `autoFocus` onto `appList` when Recommended is hidden, dropping My Page (`pageCount="1" defaultPage="0"`), the experimental switch and reapply after a restart, blanking banner strings in `i18n`, writing a 32-byte solid-black ASTC texture or uploaded JPEG over each `.astc` banner file across shapes, restoring LG's Home screen, and reading `home.xml` from under Glasshouse Home's bind mount while refusing changes and skipping reapply until it is unmounted.

`test-home-early.js` checks the apps and inputs offered before the server is up: the list and icons kept beside the two pages, readable whatever the umask, and the pages drawing them, opening one, and leaving the screen to Home once the keys rest.

`test-home-preload.js` checks that standalone Glasshouse Home (`com.tvweb.home`, webOS 2–6 and standalone webOS 7/10) is preloaded on start, after closing, and on power-on, skipped while the TV is switching off or off, or on non-standalone webOS versions, and that `home-app/index.html` forwards `preload=1` to `home.html`. A simulated webOS 3.9 TV closes Home every 25 seconds during Netflix playback. The test checks the delay after each successful preload, its cap and a normal Home opening. `test-barpress.js` checks that using one bar leaves another bar’s delay intact and that a stable preload resets the delay.

`test-home-recent-apps.js` exercises the recent-app HTTP routes: refused and
unconfirmed stops retain their cards for retry, unavailable running lists
report failure, Close all stops web and native apps while preserving Home,
unlisted apps and newer cards, and snapshots stay out of shared caches while an
unchanged one keeps its address and is answered with a 304. The browser
check covers held OK acting once on release, close errors above the panel,
and Back or a Home relaunch cancelling a delayed panel reply.

`test-ask-page.js` and `test-hacamera-page.js` check that corner prompts and camera cards use the chosen appearance, including solid black.

`test-hacamera-app.js` runs the camera app's page started ahead of a card, which waits, takes a card's token on relaunch and closes itself where none comes, and Glasshouse Home's asking for it: once as a camera's tile takes focus, and not for another tile, under the screen saver or while the page is away.

`test-habar.js` also checks that a temperature sensor brings the humidity named beside it, but not one with a tile of its own, and that history covers only the spans the card offers, past a day only for a sensor with statistics. `test-habar-page.js` opens a reading's card with a press and drives it with the arrows and the pointer.

`test-home-date.js` runs Glasshouse Home's date with the browser's default locale at en-US, as on webOS 10: a Russian page gets Russian words with the month as it follows a number (`24 октября`), and the line starts with a capital, an English page is unchanged, a browser without `formatToParts` still uses the page's language, and so does a page in a language with its region. It is skipped on a node without full ICU.

`test-immich.js` runs the Picture frame against a small Immich server of its
own. Most of it is about where the API key may go. It also checks that an HDR
preview is shown without its gain map, that refused previews are passed over
for another, up to five in a row, and that a WebP or JPEG XL preview is named.

`test-home-search.js` feeds a G3's real answer for "Dune" to Glasshouse
Home's search: one film on three services is one title, only the TV's apps
are listed, a listed title opens in its app at the id LG's item detail gives,
anything not listed opens nothing, and LG's error is a failure. With a G3's
details for Severance and The Bear, a series opens at Prime Video's first
season and at Disney+'s first episode, and with no detail a title opens at
its item id less LG's service tag. A B8's answer for "the office" is listed
by the category each title is under, its detail asked of `sdp_secure` when
`sdp_onnow` gives none, and a title opened with the id put into the app's
template, or as its `contentTarget` without one. From the G3's answers for promo words,
trailers, teasers and sneak peeks are never listed while Trailer Park Boys
and Trailer War are, a series never opens at a trailer numbered as its first
episode, and switched off the search asks LG nothing.
Delayed app-list replies cannot replace a newer search's launch targets, and
an empty answer removes the preceding search's targets. Partial host discovery
retries the unanswered service after a minute. Switching Search off or blocking
its host during a series lookup prevents further detail reads and the launch.

The browser check exercises search through the Home view: editing the query clears
the previous titles before the typing delay, Enter waits for its reply, failed queries can be retried,
and repeated OK during a detail lookup sends one launch. Returning from that
app keeps the panel, a changed sleep counter closes it, late search replies
cannot refill a closed panel, and switching search off removes its entry point.
Home interaction fixtures mark both introductory hints as seen so hint saves
do not count as layout edits.

`test-iptvstart.js` checks **Start on Glasshouse IPTV**: opened once at each
switch-on, never again as it is left, nothing in standby, and the last physical
input put back once the TV is on. `test-home-early.js` has the input's page open
that input itself where the server does not answer, and `test-home.js` the
switch with Glasshouse Home switched on, the IPTV app removed and an uninstall.

`test-iptvreturn.js` checks which apps go back to the Glasshouse IPTV channel
they were opened over as they close, and `test-home.js` that it is opened
before the TV opens its last input.

`test-iptv-headings.js` checks which names in a provider's list are
headings left out of search and browse (`### UK General ###`), and that one
written the same way that names a guide (`*** DYN Programm Guide ***`) is not.

`test-iptv-reread.js` has a provider whose channel links change with every
read: the playlist is read again as often as chosen and after a channel gives
up, and the lineup's channel plays from the new link.

`test-iptv-parse.js` feeds IPTV's readers in chunks of every size,
from one character up: an M3U with a BOM, CRLF, a name with commas after a
quoted group with commas, `#EXTGRP`, `#EXTVLCOPT` and `|User-Agent=` headers,
`#KODIPROP` DRM (on DASH kept for the player, also before `#EXTINF`; on HLS marked), Kodi's stream and manifest headers before `#EXTINF`, films and series to leave out, a bare URL, a multicast link
and comma lists of guide links; Xtream's JSON with brackets and escaped
quotes inside strings, and a refusal object where the list should be; an
XMLTV guide with a DTD whose entity must not expand, CDATA, numeric entities,
offsets and shortened times. Logins are refused by `auth` and `status`
whatever the HTTP status, short EPG text is decoded only when it is base64 of
UTF-8 text, a guide id matches loosely only where one guide channel does,
iptv-org's notes after a name ("(1080p)", "[Geo-blocked]") don't keep its
guide from it while HD and +1 still tell channels apart, a guide that has
the notes too is matched by the whole name, an entry the owner chose is taken
from its own guide alone, two channels whose links differ only in a rotated
token keep separate keys, and an archive address names its start in the
panel's own time, worked out from its clock.
An event channel's name gives its start and title in each shape providers
write it, in the zone the name gives, the owner's where it gives none, with
North America's summer time, and ordinary channels whose names hold a time,
a date or a number ("BBC One 18:00", "Sky Sports 24/7") give none.
`test-iptv.js` checks that LG's screen saver is refused while one of the TV's own channels plays full screen in Glasshouse, and not once it is paused or closed.

`test-iptv.js` checks the Sport row's list from a lineup: an event that is on,
ended by the guide's programme on its channel, never a link, and the zone
setting kept and refused when it is no zone.

`test-iptv-dmm.js` uses a local Dreambox stand-in to check the HTTP 404 fallback,
session POSTs and one retry on 412, TV and radio bouquet order, stable channel
keys, picons, interleaved guide events and blocked cross-origin redirects.
It checks that login and session values stay out of curl arguments and worker
output. `--parser-only` runs the XML checks without loopback sockets.

`test-iptv-enigma2.js` does the same against a stand-in for a satellite
receiver's OpenWebif behind a Basic login: a wrong login stopping at the
first request, TV and radio bouquets read as groups (each with its band, a radio one named for
its provider and Radio) with markers left out, a radio station played through the
relay with a black picture and null packets while the receiver is silent, a bare
`host:port` accepted, picons fetched with the login and kept, the guide
matched by service reference and cut at a week, a channel with no guide not
breaking the others, an edit keeping or clearing the login, no address, user
name or password in any reply, and the tuner's own takeover: a tuner showing
live TV moved only when none is free and never one that records or streams,
and the relay for a tuner's channels (asked without the login, again with it
once refused and with it at once from then on, a refused one a 502, and a
login switch on with none saved refused), its sound tracks read from the PMT of the
channel's program and let go with its subtitles once the stream ends, and a
track asked for by language or PID the only one passed on. A tuner's HLS is read from its OpenWebif's WebTV page (off, an
older OpenWebif and an address with a login are none), its channels play as
MPEG-TS through the relay or as HLS straight from the tuner, switched per
channel and kept across a restart (a saved `hlsFirst` dropped), and no longer
offer HLS once the tuner stops serving it. A tuner whose OpenWebif's `/api/about` says it transcodes (an older one, or
`transcoding: false`, is not offered it, and its transcoded channels play as
MPEG-TS) can play a channel transcoded by its encoder, on 8002
unless another port is set (one out of range refused, and 8002 again once
emptied): kept for the channel and relayed from the encoder's port with that
stream's own program read for its sound track. A transcoded channel opened
twice at once asks a stand-in encoder that, like a receiver's, gives its one
stream to the latest request only once, and the first relay plays on after
the second goes.
The first read checks the half-second pause between requests. The steps
after it ask for a shorter one (`requestGapMs`), to keep the test quick.

`test-iptv-health.js` checks temporary provider and gateway errors on a stream
and its first variant. A lineup check in `test-iptv.js` gives every channel
a 503. A playable channel stays available and a protected one stays marked.

`test-iptv.js` runs the server module with real worker processes and curl
against a local provider: a playlist read and published 0600 in a 0700
folder, search leaving out a provider's `### NEWS ###` headings, an added
channel's logo, play link and now and next from the playlist's own guide, a
500 keeping the last list, an edit replacing it, a refused Xtream login not
tried again until edited, a blank password keeping the saved one, no link,
token, user name or password in any reply, the row's order and removal, a
whole group added as a section numbered after the picks with its guide from
the Xtream `xmltv.php`, sections moved and given start numbers, a channel
taken out of a group staying out until added again, a rename and a star
reaching the row, a hidden group left out of a whole-playlist search, Undo
putting a channel taken out back at its number, a removed playlist's
folder deleted, and a channel whose variant playlist names FairPlay found to
be protected once checked, marked in the lineup and given no play link,
while one with a plain AES-128 key is not. It also checks a channel's saved
HLS or MPEG-TS choice across a restart, stream event logging without URLs,
the relay asking again for a stream that goes quiet in the same response,
that live pause defaults to Off and reads the old setting at startup, and that
**Always** needs a full-screen MPEG-TS stream and a writable stick. A
channel with an archive keeps a day-old programme in its guide and plays one
from the panel's archive address. Channels without an archive and
programmes outside the archive cannot play this way. An M3U channel's plays from its own Flussonic address. Home's search finds a
channel by its name and programmes by title, on now and from the archive,
accents aside, with no link or login in the answer. A channel locks only with
the PIN, which is set once and kept as a hash, checked with five wrong tries
a minute, and cleared only from a dashboard, unlocking every channel.
It is skipped where there is no curl. `test-iptv-drm.js` checks which HLS keys the TV's player cannot use,
and the resolving of a master playlist's first variant.
`test-iptv-catchup.js` checks an M3U's own catch-up against webos-iptv-player's examples: which attributes give a channel an archive and for how long, the `#EXTM3U` line's as defaults, what is left out (`vod`, `{catchup-id}`, a start to the day), each type's address, the variables with their shifts and formats, the correction, the TV's local time, and that an address on the TV itself is refused, however it is written, unless `allowLoopback` is on. `test-iptv.js` reads such a playlist through the worker: a channel naming its own catch-up ends the header's for the others, the template stays out of the lineup, and `/api/iptv/catchup` builds the address, up to now for a programme still on, and none outside the archive, for a channel without one or, without `allowLoopback`, on the TV itself.
`test-iptv-dash.js` checks DASH channels' DRM: Kodi's three ways of writing it, ClearKey keys in each form, an MPD's `ContentProtection` and `default_KID`s, and Home's DASH player against a stand-in DRM service and Shaka Player. A clear channel gets the TV's player through `mediaOption`; PlayReady loads a client, sends its licence server and custom data and unloads it, a channel change waiting for the last unload and dropping a load it superseded; Widevine and ClearKey load Shaka once, with a licence's headers on licence requests only, the next channel waiting for its destroy; licence requests are refused to the TV itself (also in decimal, hex and IPv4-mapped forms) and to the page's own origin, their headers go only to the licence server's origin (scheme, host and port), and a licence or ClearKey keys that a redirect brought from another origin are refused; a licence server on the TV itself is dropped from a playlist; a ClearKey server is asked for an MPD's key IDs; a DRM failure is said at once and anything else reconnected; an M3U's DASH archive plays through the same player with the channel's DRM. `test-iptv.js` reads a playlist of DASH channels through the worker: DRM on HLS is marked, the licence stays out of the lineup, and `/api/iptv/stream` gives each channel's DRM, from the playlist or its MPD, an MPD naming another system being marked when checked.

The XMLTV test keeps the subtitle for recordings and checks the title boundary when the name includes a colon. Whitespace around the name and a blank subtitle are covered. The browser checks the bold episode heading above the synopsis for separate and combined fields.

`test-iptv.js` reads an HDHomeRun lineup from a stand-in tuner. Two guides reuse a channel ID for different channels. The test checks that exact names distinguish HD variants, a truncated feed cannot supply partial listings, the fallback fills a gap without overlapping the first guide and the tuner’s authenticated XMLTV icon is served locally. `test-iptv-guide-login.js` checks that the previous hour stays available without displacing upcoming listings and that short programmes trigger an early refresh from saved schedules. `test-iptv-enigma2.js` checks that earlier listings stay in the cache while the live guide shows the current programme. `test-iptv-parse.js` checks UK aliases, HD and +1. The browser first-run check verifies the three numbered extra guide labels and submits both guide links in order. The test keeps the channel number, filters protected and off-device entries, and checks the relay URL, audio selection, native MPEG-2 playback path and handling of an 805 All Tuners In Use response.

`test-iptv.js` checks the Tvheadend login from the playlist request through native MPEG-TS playback. It checks that a login in the M3U link authenticates the playlist and the matching channel, that a redirect drops the login and that the original stream bytes arrive unchanged. Channels with a different host, port, protocol, path or profile, or their own login, token or ticket, stay outside the authenticated relay. `test-home-iptv.js` checks that a still first frame does not dismiss the connecting screen until the playback clock advances.

`test-iptv-hls.js` checks the playlists of `lib/iptv-hls.js` with a stand-in curl: secure addresses passed through for webOS 2, a master playlist given in one of its sound tracks with only the qualities that have it, how a track is matched by name, language and place, and that a redirect to the TV itself is refused. `test-iptv.js` checks the same from a channel's stream request.

`test-home-iptv.js` advances the native player’s watch through two HDHomeRun startup retries and checks recovery, exhaustion, cancellation and the exclusions for previews and other sources. It also checks that a tuner channel the server calls `AUDIO_ONLY` enters radio mode after the grace period, whether the state arrives immediately or later in the wait, while one with no picture and no `AUDIO_ONLY` still hands off to LG's Live TV after the 20-second wait, a picture that takes 15 seconds plays, and a channel locked with the TV's PIN hands off after 6. In the TV log, `tuner-start` records milliseconds to headers, first bytes and relay output or closure. A `nopicture` reconnect records the media element’s ready and network states, playback time and buffered seconds. The existing stream event limit applies.

`test-iptv-splice.js` checks how the IPTV relay joins an MPEG-TS stream
across a provider's reconnect. Fed in pieces that cut packets in half, a
connection's PES packets pass in order. A PES cut short by the close comes whole
from the next connection, and the seconds that connection sends again are dropped.
Before a PMT, a stream passes as it is. Timestamps compare across the 33-bit wrap,
and a step back of more than a minute counts as the stream starting again and is reported, so the relay can end the response.

`test-iptv-tsaudio.js` checks how the relay keeps one of a tuner channel's sound
tracks. Nothing chosen, or a choice the channel lacks, the stream passes byte for
byte. Chosen by PID or language (a description for the visually impaired only
when nothing else is in it), the PMT lists that track alone with a correct CRC and
the others' packets are dropped, though not a PCR riding on one. A PAT of several
programs is read for the channel's own, a PMT over two packets is gathered and
sent on with its continuity counter counting on by one, and the output is the
same however the stream is cut. A teletext descriptor's subtitle pages are read,
not its index page, and every packet is handed on for the teletext decoder. A
radio station goes out with its own PAT and PMT (H.264 beside the station's
entry for its sound, the PCR where it sends it, the CRC right), its sound's
packets as they came, and a black frame every 40 ms of its PTS, up to 0.2 s
ahead.

`test-iptv-teletext.js` checks the decoding of a tuner channel's teletext
subtitles: a page's rows gathered until its magazine's next header, with Polish
national characters, kept with the header's PTS; a page sent again kept once, a
cleared page as an empty cue, rows kept without the erase flag, cues asked for
after a seq, other PIDs left alone, and a PES without its length dropped
once past the most one can be.

`test-iptv-dvbsub.js` builds DVB subtitles as a broadcaster sends them and
checks what the relay draws: both fields, the colours sent and the standard
ones, the place on the screen, the PTS, a cleared screen as an empty cue, and a
damaged set passed over.

`test-home-iptv.js` checks Home's IPTV player module (`assets/home-iptv.js`): buffer depth and next-gap calculations, provider prebuffer levels and persisted per-channel cushion/format settings, sound and subtitle tracks chosen from a list with the chosen languages taken by the next stream, an HLS channel opened again in the sound track picked and switched in the player where it cannot be, one with no choice of sound track not asked for it again until the TV lists more, its tracks named by language and one the TV lists twice shown once, a pause kept when another is picked, a TV channel's subtitles switched off for the guide and on channel change, wiring of play, native playback, stream events, leases and stop, and that `home.html` loads `home-iptv.css` into `#iptv-look` and swaps the chosen text and accent colours into the guide and player styles.

The player test checks immediate freezing on Pause, sending the buffered
lead, queuing Play during recorder startup and holding the old frame until
native playback advances. With frame copying unavailable, a paused seek
opens at the last chosen target whether the worker replies before or
after it is selected. Paused seeks wait for frame data, and the test checks
mute restoration on success, replacement, decoder failure and close.
Seeking reuses the recording, and Stop waits for live playback before
releasing it. Sound switches cover paused, rewound and live positions in
**On demand** and **Always**, a recording or seek still opening, Stop with
the new live track, and a failed Pause after a choice. The Tvheadend pass
fixture starts the recording on its first track despite a saved preference.

`test-home-iptv-seam.js` checks that Green can still open the recorded track
list while a seek is opening.

`test-iptv-timeshift-sound.js` checks PID and language selection, the
default track, split packets, program selection, subtitle PIDs and tuner
radio output. It tests discontinuous reads, the first PTS across reset and
wrap, resume offsets, request validation and track-list precedence.

`test-iptv-timeshift-text.js` checks subtitle tracks in a multi-program PAT,
wire IDs shared with live playback, split teletext PES packets, umlauts,
cleared pages and cue retention. It also checks reader replacement, early
selection of a remembered DVB page and precedence over older relays.

`test-iptv-timeshift-mirror.js` covers the teletext list and cues, a DVB burst
before Home polls again, the clock after a rewind and reader cleanup at the end.
Subtitle and sound messages preserve each other's state.
`test-iptv-timeshift-subs.js` uses loopback to request two audio PIDs from the
real worker, including a repeated resume at the same location. It verifies
that the file contains both tracks and playback retains subtitle packets.
It checks both subtitle kinds with a multi-program PAT, text and clears after
a rewind, new clocks after a reconnect and a resume, and tap shutdown.

`test-iptv.js` also covers the legacy boolean setting and a delayed close
from the old player after another page requests a channel. It verifies
that **On demand** leaves HLS out, rejects Pause before the live relay runs,
and joins the existing provider connection without losing or duplicating
bytes at a split TS packet. The recording survives Play and stops on
request. `test-backup-parts.js` restores **On demand** and both legacy
booleans, then checks that each backup exports the corresponding mode.

`test-iptv-timeshift.js` runs the recording for pausing live TV: the real
worker records a local provider's MPEG-TS packets through curl into a folder
standing in for a USB stick, with 20-packet chunks and a 5-chunk buffer, and
the test reads it back as Home's player would. It checks a writable stick is
found, the local URL carries a token and never the provider's, the provider
is asked with a player's User-Agent, another token gets a 404, every packet
arrives in order, a reconnect and a paused player go on from their place,
the buffer keeps its size, back to live starts at the live point, a rewind
past what is kept starts at the oldest packet, another
channel and an expired lease end the recording and empty the folder, and a
provider's refusal gives a 502 and direct play for that channel after, and
curl aborting before exec is started again. It also checks Home's clock for
a pause, with its unit (min or h). It is skipped where there is no curl.

`test-iptv-worker.js` runs real playlist workers against a local provider with
a shell that sends itself SIGABRT before executing curl. It checks that an
early abort is retried once, repeated aborts stop after two attempts, and a
partial body, ordinary network error or other signal is never retried, and
two aborts are reported as such rather than as a network failure. A
failed job leaves no partial snapshot. A large guide leaves the next one its
share of the list an entry is chosen from, and iptv-org's notes are left out
of a name only where none of the guides has the channel as it is. The native
webOS libuv fault still needs a Node 8 TV; the test injects its downloader
exit signal. It also gives
the worker a link to one stream, by its pieces and by its qualities, and checks that
each becomes one channel named as its source.

`test-iptv-guide-login.js` runs a real guide worker against a local provider
that answers 401 without a login. A guide link with a user name and password
in it is read, the login going as HTTP Basic, and curl's recorded arguments
hold neither the password nor the address with the login in it. The fixture
interleaves channels with programme entries and checks that channels defined
later are imported and that a later duplicate name invalidates a provisional
name match.

`test-iptv-reminders.js` checks reminders for IPTV programmes: set
once, one already started or malformed refused, kept 0600 over a restart,
said once a minute before the start, and one whose programme ended unseen
dropped unsaid.

`test-iptv-recordings.js` checks that every node worker in `server/lib` is in
`tvwebctl`'s list of children the watchdog leaves alone, and runs recordings with the real worker and curl
against a local provider and a folder for a stick: a programme on now written
at once, through a dropped download, one at a time; an ended programme, a
channel without MPEG-TS and a missing stick refused; a second part at the
size limit; a recording cut by the server stopping kept; one to come started
half a minute early and a missed one marked; removing one deleting its
files; the owner's margins, a lead before the start and a tail that keeps the
next recording off, within their limits; and a series, one for a channel and
a title, its episodes marked, one taken off not added again, and ended with
its recordings to come. It is skipped where there is no curl.

`test-iptv-guides.js` checks the guide entry an owner chooses for a channel:
the same guide under a new password, malformed choices dropped, the closest
names suggested, with +1 as another channel, a search by the words of a name or
the start of one in an ID, and the whole list by name, a page at a time.
`test-iptv.js` chooses entries from real guides: the same ID in two guides, an
entry with nothing on, Undo, choices made while the guides are read or just
before a restart, a guide that fails, gives the entry another ID or has
another link, and an Xtream favourite beside the panel's short EPG, from the
panel's whole guide or an extra one. Hidden programmes show in no list,
schedule or search.

`test-iptv-lineup.js` checks the lineup's rules alone: a version 1 selection
becoming one section of favourites, numbering through sections with a start
number already passed moved on, a channel in two sections counted once, a
channel removed from a pick ahead of its group staying out of both, the 60
favourites, stars kept by a channel another section still carries, renames,
the 2,000 cap, moved keys followed, by a chosen guide entry too, malformed
entries dropped, several groups added or sections removed in one edit, stars
for many stopping at a full row, channels moved out of a group into a new
section and added into one, sections and single channels taken out in one
edit, and a refused
edit leaving the selection as it was. The owner's lists hold a channel in
several, only from the lineup, through a restart, a moved key and a removed
playlist, with an empty list going and no number moving. A lock follows its
channel through a restart and a moved key, and goes with its playlist. Channels
combined into one keep every other number, the place the owner picked or the
TV's own, and the chosen source; edits and locks reach all of them; and only
the same name on two sources is suggested.

`test-iptv-same.js` checks what the pages are given for a combined channel,
from saved files: its sources, the one it is recorded from, another source's
listings where its own have run out, Home Assistant's channels, and Undo.

`test-iptv-icy.js` checks ICY Now Playing metadata extraction (`lib/iptv-icy.js`):
`parseIcyMeta` parsing `Artist - Track`, apostrophes, HTML entities (by name and
by number) and blank values, and `probe` sending `Icy-MetaData: 1`, following redirects, reading a
single `icy-metaint` block, caching supported and unsupported stations, and
skipping HLS streams.

`scripts/fake-iptv.js` is a provider to drive IPTV by hand or in the
emulator (it is not deployed). It serves an M3U and an Xtream panel with
the quirks above, logos in the styles real ones come in (and dead links), an
XMLTV guide, and three live HLS test channels from ffmpeg, one without CORS:

```bash
node scripts/fake-iptv.js --port 8090
node scripts/fake-iptv.js --port 8091 --channels 100000 --guide-channels 16000 --no-video
node scripts/fake-iptv.js --port 8095 --channels 20000 --groups 120 --no-video
node scripts/fake-iptv.js --port 8090 --host 127.0.0.1 --groups 120 --copies --no-video
```

`--copies` lists each channel at several qualities under every country, to
search by. `--host` sets the address in its links: `127.0.0.1` for the
emulator on a computer whose firewall keeps its own network address closed,
where the logos never arrive and added channels wait for them.

Its last group, `Sport | Events`, is channels named after an event each, in
the shapes providers write them, two started and three to come, with one from
last week and an empty slot: Home's Sport row from its lineup.

Every third Xtream channel keeps an archive of two days: its guide (XMLTV and
`get_simple_data_table`) lists those days, and `/timeshift/...` answers a
finished HLS playlist of a six-minute recording with a clock, made by ffmpeg
at start, for a start given in the panel's own time (an hour ahead of UTC)
within the days kept, and 404 otherwise. `/admin/state` lists the last
archive requests as `archive`, with the start each was read as.

`/live/u/p/<id>.ts` is the same channel as one MPEG-TS stream, for Home's
own player and for recordings. The emulator has a folder standing in for a
USB stick (`iptv.usbRoot` and `iptv.mountsFile` in its config), so pausing
live TV and recordings can be tried in it.

`--groups` adds that many country groups (*DE | Sport*, *FR | News* and so
on), as a subscription of hundreds of groups lists them, for the channel
manager.

Its M3U takes `?mode=401`, `403`, `429` (with `Retry-After`), `500`, `html`,
`gzip`, `slow` and `truncate`; a wrong Xtream password is `auth: 0` with HTTP
200, three in a minute block the address for a minute, and its live links
redirect to a token that expires after 90 s. It allows one connection, counted
as a panel does, by the client address that fetched a segment in the last
12 s, so a TV changing channel replaces its own; `/admin/state` reports
`concurrentSessions` apart, the streams fetching segments in the last 4 s,
which stays at 1 when each is closed before the next opens.
`/admin/rotate` rotates every M3U token. The second command makes a
100,000-entry playlist and a guide of about 200 MB unzipped, for the size
drills. The emulator starts IPTV's overdue jobs after 5 s rather than
3 to 8 minutes (`iptv.catchupMs` in its config).

The Home tab loads IPTV playlist settings from `assets/ui/iptv.js` and
the channel manager from `assets/ui/tvchannels.js`, with a channel's programme
guide in `assets/ui/tvguide.js`; the browser check exercises them through
their page entry points.

The browser check drives IPTV on Glasshouse Home with its API answered
in the page: the row's names tidied, a channel previewed after its dwell with
the lease taken, the preview grown into the player without opening the stream
again, Yellow switching that player to MPEG-TS, a refused format save shown
with OK to retry, a late save reply leaving a reopened player alone, OK during
the dwell giving one stream and keeping the player's picture,
the channel list changing channel after releasing the last stream, Back, the
guide's schedule, and the add panel listing a playlist's groups. It then
drives the channel manager the same way: a hidden group left out, a group's
channels listed and added whole, a star, a Shift-click run added from the
bar in one edit, Delete taking a selected channel out, Escape clearing a
selection before it closes the page and its address, a channel's guide entry
chosen from the list and by a search, one pane at a time at phone width, and
in the TV app, the groups, a channel added with OK, and Back up one list.

`test-havoice.js` checks that a new Home Assistant address is allowed on the TV before voice goes there, `test-fetch.js` that BusyBox's `wget` is not used for https, and `test-iptv-icy.js` that a station's address that may hold a login is never asked with its certificate unchecked.

`test-tv-apps.js` checks what is refused to an app on the TV, a website and an open dashboard: SSH keys and packages with the token the TV is given, any POST from another website, the Home Assistant bar's list, pictures of recent apps, scopes, LG's services with controls off, and Home Assistant's token for a spoken reply elsewhere.

`test-sideload.js` checks that packages from anywhere are allowed on the TV: the question names who asks and has Don't allow focused, only its own answer switches the setting on, it is not asked with the TV off, over another card or behind a key press on its way, and while it is up no key, click or Enter of Glasshouse's own is sent. `test-routes.js` checks the names the dashboard answers to, with and without a password or token, and that a saved MQTT password needs giving again for a new broker address; `test-iptv.js` and `test-iptv-enigma2.js` check the same for an IPTV login.

The sideload route check forces an upload to abort before its file opens,
then confirms that the eventual descriptor closes and the staging file is
removed. This catches Node 0.12's destroy-before-open behaviour without
relying on the filesystem finishing within a fixed delay.

The IPTV regression checks also cover a full 2,000-channel lineup
through real workers, a bulk add that overlaps channels already carried,
and failed selection saves (including Undo) without changing the lineup or
its history. Home accepts unstarred lineup channels and refuses unknown
ones; the generated remote filter opens the standalone Home app's guide
when the Home key names it. Browser checks cover the Guide tile and
now-and-next without favourites, and a delayed response from the previous
provider leaving the chosen provider's groups in place.
With **Preview in the tile** on, the browser check verifies the IPTV preview
fills its tile, opens at full-screen size and returns without reopening the
stream, and leaves the hidden rows when the guide opens.
The TV app's manager check opens the lineup through the Home tab with
Glasshouse Home enabled in its API fixture, then uses the remote keys.
The audio route checks use a readable stream for request bodies, including
the UTF-8 decoding used by every JSON POST.
The split-character route fixture uses the server's buffer helper so it
also runs on Node 0.10 and 0.12.

`test-huesync-settings.js` covers captured Hue Sync response encodings, native
write payloads, validation, unavailable settings, rejected and ignored writes,
control permissions, retained MQTT JSON and discovery. The streaming regression
suites retain their power-only fixtures. The fuller retail-app capture establishes the boolean write protocol, but these
mocks do not establish Glasshouse behavior on hardware.

`test-huesync-events.js` uses synthetic identifiers and diagnostic objects. It
covers native subscription values, privacy filtering, reconnect hydration,
read/event races, transient availability, unsupported keys, external busy and
readiness blockers, shared write serialization, delayed completion, ignored and
delayed stops, subscription teardown and polling fallback. The dashboard check
also exercises automatic-start notifications, stale controls remaining visible,
busy/read-only locking and all settings without a submenu or status paragraph. Never add the raw setup capture, pairing
codes, credentials, bridge/device IDs or real entertainment-area names to tests.

The drift check includes Hue Sync's dynamic entity IDs from the catalogue,
so the documented settings rows are checked alongside static
entities. Computed ID prefixes are not treated as complete entity IDs.

Home Assistant discovery validation now includes the synthetic
`test/fixtures/huesync-settings.json` settings. It renders all eight controls with fresh, stale and missing state and checks the select command
mappings. This covers the final templates after safe-field rewriting, where
missing JSON properties become `none` rather than undefined.

The Hue Sync event tests also verify that internal readiness and busy status
create no Home Assistant diagnostic entities or diagnostic MQTT publications.

The saver entity slots check gives Home Assistant: Ambient's first slot an entity and expects its Label row at once, with the field still focused, then confirms a label with Tab while typing in the next field and expects that field to keep its focus and text.

The saver settings check changes a select, a toggle and a slider of a screen saver's own and expects one save with all three, a refused color put back, and **Undo all changes** only while something is changed. Boxes ticked at the end of a long list are saved together, and the list stays there when it is drawn again. Its preview page is told of a slider as it moves, and cannot reach the dashboard.

The Inputs and Remote dashboard check covers Remote appearing from Control without fetching the Apps catalogue, including a TV with only Quick Access, the inputs and their switches, the
Input key's choice of LG's list or the input bar, the No Signal switch, remote
keys on the Remote tab and not the Apps tab, and no Remote tab on a TV with no
keys to set.

`test-dashboard-background.js` checks that hiding the dashboard stops Picture,
Audio and Game polling, that late replies cannot restart it and that returning
refreshes the selected tab once.

`test-dashboard-iptv-pause.js` checks that the TV app's pause row shows **Off**,
**On demand** and **Always**, and that **OK** sends the next one.

Ambient Light dashboard checks cover the web page below OLED Care, the TV menu
between Audio and Screen Saver, every Hue Sync setting directly accessible, and
independent PicCap/Hue Sync switches. The
web Control shortcuts stay below Volume and share state and write permissions
with Ambient Light. Checks cover narrow/light and wide/dark layouts, native
command types, duplicate area names, failed writes, read-only/busy states and
disappearing integrations. Both dashboards check separate integration categories,
Hue Sync before PicCap, Enabled labels in settings, shorter remote labels, and
availability combinations with neither, either or both integrations. Missing integrations leave no empty
headings or shortcuts. PicCap descriptions name both Hyperion and HyperHDR.
`test-dashboard-view.js` also checks the TV menu order, flat row grouping, empty
state and per-field stale permissions.
The browser checks verify that all four Hue Sync boolean settings use standard
On/Off pill toggles, send native booleans and retain their confirmed state after
a refused write. Both dashboards hide the Ambient Light tab when neither
integration is available, including on deep links, and keep it for a stopped
integration. The web tab returns when an integration becomes available again.
`test-routes.js` verifies both integrations' write permissions. Screenshots use
synthetic data. The Hue Sync checks wait for intercepted requests to finish
before closing each page, so pending stats replies cannot outlive the page.

`test-quickaccess-restore.js` checks that what LG had on a Quick Access key is kept the first time it is changed and only then, that As LG has it puts it back, Quick Help on 9 among them, that restoring puts back every key changed, the owner's own choices included, and that a key changed before anything was kept gets LG's default.

`test-remote-numberpad.js` checks the five navigation keys, arrow repeats, conflicting assignments, stale confirmations, rollback, restart and a settings backup restored with navigation on. It checks that the five keys still navigate until the switch goes off and the restored presses and holds take effect. `test-remotekeys-ui.js` checks the confirmation list, cancel and the switch in read-only mode.

`test-remotekeys-ui.js` checks the Remote tab's number pad (a press and a hold for each number, Quick Access's hold gone once the press is set, a hold of its own in its place where the TV allows one, and which numbers show for a remote without them), that off-remote buttons sold elsewhere stay hidden while folding and reappear when folding is off, unknown or changed, and the Audio tab's volume rows, with the volume's look on the Appearance tab only where the TV can show it. `visitAppearance` checks in the browser that the look and the switch-off picture are there and nowhere else, and that the theme and screen glow are only under **Preferences**. The Remote folding dashboard check sets a hold through the picker's search and resets every button.

`test-remote-availability.js` checks the lightweight Remote availability route: Quick Access needs one settings read, remote keys are checked only as a fallback, and neither path collects the Apps catalogue or writes settings.

`test-screenshots.js` checks the capture payload, timestamp filename, save notices with and without a dashboard token, legacy-service fallback and clearing images after an in-flight capture. Retention checks cover immediate oldest-first deletion after a capture, overlapping writes and scans, budget fallback, keeping the newest capture even above the budget, and preservation of unrelated files.

`test-remotekeys.js` checks stored screenshot assignments, lookup from the existing evdev codes and LG key table, and removal when switched off. The remote-button tests feed the same Blue code from IR, Magic Remote and paired network devices and check that only the physical key-downs reach capture. `test-remotekeys-ui.js` checks the visible and accessible labels, including an add-on action's label in the page's language, and that Dim the picture while muted shows with or without Volume display and sends the other state.

`test-remotekeys-holds.js` checks what holding a button does: which buttons can have a hold, a long press doing it once, a short press done on the way up or handed back to LG by either route, a button without a hold acting as it goes down, a setting changed while a button is down, a bar's app kept while only a hold opens it, and Reset all buttons.

`test-remotekeys.js` checks that guide presses and holds carry a press ID and pass the foreground app only when it is on the return list. `test-home-iptv-seam.js` checks that duplicate launches leave the guide alone, a distinct press closes it without a playing channel, a press made over another source or an opening from a dashboard without a playing channel keeps it, and Back returns to the source, except over a playing channel. `visitGuideLeft` checks in the browser that Back and the button return to the input, and from a guide opened over Home to the tile chosen before, and that with fading on Home goes dark first and stays where Home is pressed meanwhile. `test-home.js` checks the return list, launching by app ID and the foreground handoff when the native key opens Home.

`visitIptvAppSearch` checks the guide's search in the Glasshouse IPTV app: it shows, stays through a heartbeat and a new catalogue with Home's own search off, keeps what was found when the TV's keyboard closes, and is left for the guide as it was or for the channel found.

`test-remotekeys-addons.js` checks the Open add-on choice: each installed add-on and each declared action offered, and the add-on's app not offered on its own; the filter launching the app with the action as its parameters once per press; an add-on not installed, an undeclared action or the bare app refused; and a key set to a revoked or removed add-on left to LG, read back as not set, and acting again once the add-on is back.

`test-screenshots-api.js` exercises the HTTP routes with header authentication, listing order, private PNG reads, refused capture requests, individual deletion, clearing all and read-only access. It checks the JSON and Origin guards, unauthenticated network requests, traversal, symlinks, directories and empty files. Replacing a pathname after opening still serves the original bytes; disconnecting before streaming closes the descriptor. Clear-all checks cover partial failure, retry, an empty gallery and preservation of unrelated files, symlinks and directories. Browser approval checks cover remote-only prompts, cookie isolation, read-only access, denial, timeout, both expiry periods, restart, the token gate and revocation on the TV. The server boot test confirms that the screenshot module is wired into the running process. The fake TV redirects `/tmp` under its fixture root so cleanup cannot delete host files.

`test-screenshots-ui.js` runs the complete gallery script with one DOM fixture and a controlled clock. It checks the locked gallery before and after enabling screenshots, header-authenticated downloads with the original PNG filename, URL cleanup, invalid image replies, failed-preview retries, unchanged polling and keyboard focus after previews load. Refreshing, adding a capture and returning to the page reuse unchanged PNGs and blob URLs; removed or changed captures release their previous URLs. Storage totals follow the list, show zero when empty and use the server's effective budget, including on unchanged polls. Viewer checks cover loaded-URL reuse, close/outside/Escape behavior, focus, polling pause/resume, late replies and closing before URL cleanup.

Deletion checks cover two-press confirmation, five-second expiry, switching targets, cancellation on hide, read-only state or disappearance, feedback, refreshed lists and serialized writes. Surviving preview and image elements, their source assignments and focus are preserved through deletion and unchanged Refresh. Clear all shares that confirmation, survives polling, needs fresh confirmation after failure and is disabled when empty. Switching off shares the same confirmation, while switching on and Retry each take one press. These VM checks do not verify browser layout or completed downloads.

The TV dashboard browser check switches screenshots on, verifies the saved count before and after refreshing with remote keys, checks the file size and action prompts, and verifies that the preview appears above the title, follows the focused screenshot and clears when focus leaves. Closing the full-screen viewer releases its image.
`test-nativekeyfilter.js` checks the webOS 11 native Weston key filter module: default `/run/tvweb/keyfilter` paths, `0700`/`0600` directory, config and socket modes, binary config encoding, content-hashed `.so` staging at index 0 of `com.webos.surfacemanager.keyFiltersCpp`, idempotency when unchanged, hot-upgrade cleanup, `AF_UNIX` event packet validation, synchronous 1-byte `'A'`/`'H'`/`'N'` ACK responses without waiting for EOF, held-socket press/release tracking, orphan release rejection (`'N'`), `onCancel` on unexpected held-socket close and malformed follow-up packets, dropping stale events when the ACK write fails with `EPIPE`, temporary `passThrough` bypass, fail-open empty config, and `restore()`. `test-remotekeys-nativefilter.js` exercises `remotekeys.js` end-to-end over the socket on webOS 11 with the native key filter active by default: the **Full remote keys (webOS 11)** switch (out of the TV's list of filters when off, every choice kept, streaming buttons that open an app still working, backups, a restarted server, on again), the same streaming buttons where configd refuses the filter, graceful unsupported response when the `.so` or `keyFiltersCpp` is missing, `'A'`/`'H'`/`'N'` ACK verification, full key/choice exposure, zero writes on `ensure()`/`recheckNative()` with no keys set, standby `mapping_info` sync (`watchLg`, double-write on wake and rate limit), `ai` to `voice` migration and clearing unsupported legacy hold-only `multikeyhold`, legacy `remotekeys-lg.json` and `remotekeys-toasts-off` cleanup, one-time `libguidepatch-*` unmount/cleanup (including Live TV and `VDEC` deferral), apps, add-on actions, Nothing, Screen off and Power off on release, Settings Bar read-ahead, hold-only hand-back (`<= 511`) and refusal (`> 511`), Brightness repeat pacing and channel key forwarding to `homeAdjustPress`, Home Assistant press and hold events, Home Bar short/hold handling, orphan release/repeat rejection, lost-release cancellation (including overdue hold timers, Home 800 ms hold, Home Assistant `hold_stop`, and stale close after a second press), and `restore()`. `test-remotekeys-nativefilter.js` also verifies that `setStarting()` and `setHome('')` leave the native key filter config and socket untouched on webOS 11 (e.g. during `tvwebctl stop` / `home-takeover.js --release`), and that `setHome(target)` is refused without starting the listener. `native/keyfilter/build.py --test` checks the shared C config parser, protected key denylist, `/run/tvweb/keyfilter/` socket path restrictions, ACK and cooldown constants, monotonic timeout cooldown helpers, held-slot allocation/eviction, keeping the release of an accepted press from LG, and emitted ARM32 ELF32 `.so` headers, `.bss` layout, and `.hash` exports.

`test-remotekeys-nativefilter-actions.js` checks webOS 11 native key filter action edge cases: `setBrightnessBarStyle` reinstalling `com.tvweb.inputbar` on webOS 11, `PROGRAMME_INFO` handing back on HDMI and opening info only on Glasshouse IPTV or Glasshouse Home, leaving buttons that cannot be replayed with LG, the guide's launch carrying the press's ID and the input or app it was pressed over, `media:playpause` sending OK on HDMI and querying `com.webos.media/getForegroundAppInfo` for pause/play in webOS apps with multiple players, `action:screenOff` reapplying `mapping_info` after blanking, `applyNativeFilter` propagating `applyFilterTable` failures, and `restore()` preserving the bars and `remotekeys.json` on `setConfigs` failure while still removing `keyFiltersCpp` when the runtime `.so` is already absent.

`test-externalpq-route.js` exercises the stored calibration POST route: missing
and wrong bearer tokens are refused before reading files, malformed JSON is
rejected, and authenticated DPG and cube replies preserve the stored bytes and
metadata with controls disabled. `test-lutslots.js` covers refusal when multiple
color spaces match and no `colorSpace` is supplied.

### Native PCM input

The audio route tests cover stereo and six-channel RAW, transport-stream
LPCM, missing and false signal flags, and ambiguous converters. They also
check that Opus and MPEG audio do not inherit stale HDMI PCM properties.

`test-home-aquarium.js` checks that preloading prepares Aquarium once, starts no frame loop until wake, follows a changed sky colour and releases the canvas when switched off.

`test-remotekeys.js` checks mapped Home Assistant presses and paired hold start/stop events, including separate held-key codes, raw aliases, duplicate releases and missing reply callbacks, stop-before-start delivery and recovery from a lost stop or physical release, and an older hold arriving after a newer one. `test-remote-buttons.js` checks discovery names and keeps the entity without a raw input reader when remapping works; `test-mqtt-remote.js` checks legacy press event names, distinct hold event names and non-retained delivery.

`test-lazy.js` checks that `lib/homescreen.js` loads only the matching webOS layout module, that `lib/art.js` does not load `lib/dlna.js` or `lib/immich.js` when no Immich config exists, and that `lib/iptv.js` does not load its subtitle, DRM, catch-up or relay leaf helpers on `init()`.

`test-compact-server.js` checks that `scripts/compact-server.js` refuses live `server/` and `server/lib/` paths in place, compacts staged `tvweb.js` (keeping a unique `TVWEB_VERSION` in the first 256 bytes and accurate `tvweb.js.map` line/column mappings via `format.preamble`), `lib/*.js` (ASCII-only, ES5) and `assets/i18n/*.json` (replacing `"from"` with `"h"` hashes while keeping `lib/say.js` dictionaries identical, and skipping i18n with `i18n: false`), and writes source maps. `test-updater.js` also checks that non-Homebrew-Channel updates install the compacted server bundle when its sha256 matches and fall back to the source tarball on a missing manifest or checksum mismatch.

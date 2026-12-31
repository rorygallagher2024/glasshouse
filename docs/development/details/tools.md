---
search:
  exclude: true
---

# Tools in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Tools](../../dashboard/tools.md).

## Overview

The **Tools** tab, `/?tab=tools`, has two parts along its top: **System logs**, live logs for system activity, service telemetry and hardware diagnostics, and **Screenshots** (`/?tab=tools&open=screenshots`).

## Screenshots

Screenshots are off until **Take screenshots with a remote key** is switched on here or in the TV app. Switching it off puts any screenshot key back as LG has it and deletes the saved images. If either step fails, the switch reports the error and offers **Retry**.

With the server running, a physical key set to **Screenshot** in [Remote keys](../../dashboard/remote.md#remote-keys) saves a picture of the screen in the chosen mode and resolution. Only presses from recognized LG IR and Magic Remote devices can take a screenshot. The TV shows a notice each time.

A screenshot shows whatever was on the TV, perhaps someone else's viewing. On the TV, open the installed Glasshouse app's **System → Screenshots** to switch the feature on or off and view captures. Highlight a capture to preview it above its title on the right. Press **OK** to open it full screen and **Back** to close it. **Refresh** shows the number of saved screenshots. Press **OK** on it to update the list. Each capture shows its file size. The switch works from any dashboard with controls on, like other settings. With controls enabled, **Request access on TV** asks for remote approval. The request expires after 30 seconds. The browser keeps an HTTP-only cookie. A matching code identifies the request but cannot grant access. A browser approved for one hour or 90 days can view and download captures. A [token](../../SECURITY.md#a-token) also permits deletion with controls enabled. Turning screenshots off revokes browser approvals.

Open **Screenshots** to view the saved captures, newest first.

Each card shows the capture time and resolution; hover over the image for its filename. Select a loaded preview to enlarge it. Close with **×**, outside the image or Escape; keyboard focus returns to the preview. **Download** shows the file size and saves the original PNG and filename.

After a successful capture, old screenshots are removed oldest first to target 32 MiB of saved images. The total size and target appear beside **Clear all**. Set `"screenshots": { "maxMiB": 64 }` in `/var/lib/tvweb/config.json` and restart the server to change the target. The value must be positive; missing or invalid values use 32 MiB. The newest capture is kept even if it exceeds the target. Images also disappear when the TV restarts.

The gallery refreshes every three seconds while open and visible, pausing during deletion and viewing. **Refresh** clears the previous result, reloads the list and retries failed previews. Already loaded images are reused when refreshing or returning to the gallery. Deleting an image keeps the remaining previews in place. Viewing, downloading and refreshing work with controls disabled.

**Delete** asks for a second press on the same image within five seconds. **Clear all** uses the same confirmation to delete every saved screenshot. Choosing another deletion, switching off, closing Screenshots, leaving Tools or hiding the browser cancels the confirmation. Manual deletion requires controls enabled. A failed deletion shows the error and refreshes the remaining images.

## System logs

Under its title, the tab says whether these logs are also sent to a log server on the network; [Log forwarding](../../syslog.md) explains how to set that up.

### Log sources

* **System (`/var/log/messages`)**: webOS system daemon logs written by PmLogDaemon, tracking system services (e.g. `sam`, `audiooutputd`, `pqcontroller`, `fancontroller`).
* **Glasshouse (`/var/lib/tvweb/tvweb.log`)**: Output from the Glasshouse server, stamped with the TV's uptime so it interleaves with the other sources, and tagged `[INFO]`, `[WARN]`, `[ERR]` or `[DBG]`. When the file has just been trimmed, the lines kept from before are shown with it. The file outlives a restart of the TV, and lines from an earlier boot come before this boot's. A crash is written as `fatal:` lines with the error, its stack and the memory in use.
* **Kernel (`dmesg`)**: Linux kernel ring buffer, covering device drivers, thermal alerts, USB events, and network interfaces.

### Inspection features

* **Multi-source interleaving**: Merges lines from selected sources into a single unified timeline based on monotonic seconds since boot.
* **Filtering & search**: Instant search with match highlighting, plus level filters (All, Errors, Warnings, Info), with the number of errors and warnings shown on their filters.
* **Live view & pause**: The view follows new lines as they are written, fetching only what is new, and stops while the browser tab is hidden. It opens at the newest line; scrolling up holds it in place, and **Jump to latest** follows again.
* **Inspector drawer**: Clicking any log line expands detailed metadata and renders pretty-printed, syntax-highlighted JSON for structured webOS event payloads.
* **Export & copy**: The lines shown, after any filter, copied to the clipboard or saved as a timestamped `.txt` file for a bug report. On a TV with Stay connected (webOS 7 and later), the export also ends with LG's power timeout log when the TV has one. It names the service that did not answer the last time the TV tried to sleep and restarted instead, and it survives that restart, which clears the other logs.
* **Hide private details**: On by default, it takes passwords, tokens, serial numbers, postcodes and locations, Wi-Fi network names, and MAC and IP addresses out of the log on the page and what is copied or exported, so a screenshot is safe to share too. Untick it to see them. The filter still finds a line by what is hidden in it. The logs can still name the apps in use, so it is worth reading them before posting.

### Debug logging

Choose **30 min** or **120 min** and switch **Debug logging** on before
reproducing a problem. The time left appears beside the switch. Switch it
off early or let it expire. Restarting Glasshouse ends the session.

Temporary logging adds remote key timings and up to two TV service log
lines per second. These go to the normal Glasshouse log, including any
[log forwarding](../../syslog.md) set up for it. Older entries can roll out
of the log during a long session.

**Download diagnostics** saves the latest 1,000 Glasshouse entries, or
as many as are available, regardless of the filters on screen. It always
hides private details using the same rules as Export. It also requests
the current [CPU and memory lists](../../dashboard/metrics.md#performance), including
app names or IDs and process numbers. Sampling takes about five seconds.
If a list is unavailable, the download still includes the log.
Download while the problem is happening and check the file before sharing it.

### Log levels

If debug logging is already enabled in the server settings, the switch stays on and the timer is unavailable. The persistent level is set in `/var/lib/tvweb/config.json`:

```json
"logging": { "level": "info" }
```

`info`, the default, writes the server's normal activity. `quiet` leaves that out and writes only warnings and errors. `debug` adds extra detail for troubleshooting: each call to the TV's services as it starts and ends, flushed to disk at once so the last lines survive a TV that restarts itself, and the timing of each remote key. The level is read when the server starts, so a change takes effect after `/var/lib/tvweb/tvwebctl restart` or a reboot of the TV.

*Live webOS system logs, Glasshouse daemon events, and kernel ring buffer diagnostics.*

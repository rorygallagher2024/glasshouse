# Experimental Linux CEC reader

The optional helper reads the TV's own HDMI-CEC hardware, which the kernel offers as `/dev/cec0`, and needs it to support monitor mode. The helper opens the adapter read-only in `CEC_MODE_MONITOR` alongside LG's EIM. It forwards volume keys and audio reports. With `--initial`, a separate non-exclusive initiator sends one Give Audio Status (`05 71`) from the TV to the audio system. The monitor receives the reply like any other Report Audio Status. If the request fails or goes unanswered, monitoring continues without a retry.

The Homebrew Channel IPK includes `bin/cecvolume`, a static 32-bit ARM executable. The TV kernel must support 32-bit ARM programs and CEC ioctls. The build checks that the ioctl numbers match the AArch64 probes. A matching number alone does not establish that the driver accepts a 32-bit caller.

Without LG's log, Glasshouse runs `bin/cecvolume --probe` when the helper and device exist. The probe sends nothing and returns `R` for monitoring alone or `Q` when the adapter also supports transmission. Glasshouse checks for a late log or adapter every ten seconds and waits a minute after failure before retrying. A reader that keeps stopping within a minute of its start is tried after a minute three times, then after twice as long each time, up to an hour.

The monitor waits for both ARC and a power state that confirms the TV is on. Standby stops it and clears the level. Screen Off keeps audio running. On ARC, Glasshouse passes `--initial` at each monitor start if the probe returned `Q`. Repeated ARC notifications leave the running monitor alone. The receiver can report its level both spontaneously and in reply. For five seconds after a request, only the first valid report and consecutive duplicates update the dashboard silently. A change in level or mute follows the normal display path. A volume key ends the quiet period immediately. With `R`, all reports follow the normal path.

The helper announces release support with a two-byte record (P, 0). After a volume key (K, key code), it forwards User Control Released from TV to audio system (R, 0). Older helpers leave the server's timing unchanged. While this monitor runs, single volume steps wait for release before sending the next key through LG. A missing press or release frees the next step after 700 ms. Up to four steps can wait, each for at most two seconds. Stopping the monitor cancels them. Once the tracker has learned a one-level step, it estimates the new level on the first observed press after dispatch, without the usual 250 ms wait.

Turn on **Show the sound system's volume** under **Audio**. Glasshouse prefers the LG log, then a paired Sonos, then the monitor. Switch to TV speakers and return to ARC. Before pressing a key, check that a receiver that answers shows its level on the dashboard without opening the volume bar or changing volume or mute. Turn the option off and back on while still on ARC and check that the level returns. Then test a volume key and mute.

## Deploying from source

`server/deploy.sh` does not copy the helper. Run these commands from the checkout root after deploying the server. Replace `TV` with the TV's address. The temporary filename lets a running reader finish with the old binary. Reopen the Audio tab once Glasshouse detects the helper.

```sh
python3 -m pip install ziglang==0.14.1
python3 native/cecvolume/build.py
ssh root@TV 'mkdir -p /var/lib/tvweb/bin'
scp -O dist/cecvolume root@TV:/var/lib/tvweb/bin/cecvolume.new
ssh root@TV 'cd /var/lib/tvweb/bin && chmod 755 cecvolume.new && mv -f cecvolume.new cecvolume'
```

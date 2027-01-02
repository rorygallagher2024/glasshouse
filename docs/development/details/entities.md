---
search:
  exclude: true
---

# Home Assistant entities in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Home Assistant entities](../../HOME-ASSISTANT-ENTITIES.md).

## Overview

Every entity the TV publishes, by category. Which categories are published is set on the dashboard's **MQTT** tab: see [Entity selection](../../HOME-ASSISTANT.md#entity-selection).

## Controls & Switches
| Domain | Entity ID | Name | Description |
| :--- | :--- | :--- | :--- |
| `switch` | `switch.lg_tv_display_panel` | OLED Display Panel | Blanks/turns off OLED panel while audio plays |
| `switch` | `switch.lg_tv_mute` | Mute | Toggle audio mute. Unavailable over optical |
| `switch` | `switch.lg_tv_pixel_refresher_schedule` | Schedule Pixel Refresher | Schedule/cancel 1-hour calibration for next standby |
| `switch` | `switch.lg_tv_ad_blocker` | Ad & Telemetry Blocker | On-TV `/etc/hosts` blackhole for LG ad/tracking domains. On is the Ads & telemetry tier; Everything is chosen on the dashboard, and shows as on |
| `switch` | `switch.lg_tv_usb_power` | USB Power | The power of the TV's USB sockets, such as for a light plugged into one. Published only on a TV that has [USB power](../../dashboard/advanced.md#usb-power) |
| `switch` | `switch.lg_tv_piccap` | PicCap Capture | PicCap's screen capture for an ambient light, where PicCap is installed and answering |
| `switch` | `switch.lg_tv_huesync` | Hue Sync | Hue Sync's streaming to Philips Hue and Ambience lights, where the Hue Sync app is installed and answering |
| `switch` | `switch.lg_tv_standby_light` | Standby LED | Toggle standby front indicator LED |
| `switch` | `switch.lg_tv_logo_light` | Logo Light | Toggle front illuminated TV logo |
| `number` | `number.lg_tv_volume` | Volume | Volume slider (0–100), with the level from 0 to 1 as `volume_level` for a [universal media player](../../HOME-ASSISTANT.md#universal-media-player-setup). Unavailable when the level is set on an external sound device |
| `select` | `select.lg_tv_input_source` | Input Source | Live TV, and HDMI 1–4 under the names the TV's settings give them (`Apple TV (HDMI2)`, as the Active App sensor shows them). The options update when an input is renamed; the `input_ids` attribute maps each option to its input (`hdmi1`–`hdmi4`, `livetv`), which stays the same |
| `select` | `select.lg_tv_app` | Launch App | Installed apps and LG Settings; `app_ids` attribute maps option labels to stable app IDs. `app_colors` gives each app's `iconColor` from its `appinfo.json` as `#rrggbb`, where it has one, and with **Share app icons** on under **Advanced** on the Home Assistant tab, `app_icons` gives each app's icon as `http://<tv-ip>:8082/icons/<appId>.png` |
| `select` | `select.lg_tv_picture_mode` | Picture Mode | Switch profiles (ISF Dark/Bright, Cinema, Game, Standard) |
| `select` | `select.lg_tv_picture_profile` | Picture Profile | The [picture profiles](../../dashboard/picture.md#picture-profiles) saved on the TV, by name, and the one in use. Unknown while the picture matches none. Only there once a profile is saved |
| `select` | `select.lg_tv_energy_saving` | Energy Saving Step | Auto, Off, Minimum, Medium, Maximum, Screen off |
| `select` | `select.lg_tv_sound_output` | Sound Output | Switch outputs (TV Speaker, HDMI ARC, Optical, Headphone) |
| `event` | `event.lg_tv_preferred_sound_output_restored` | Preferred Sound Output Restored | Fires when Glasshouse confirms a [preferred output](../../dashboard/audio.md) has been restored. The `restored` event carries `from_output` and `to_output`. |
| `select` | `select.lg_tv_sleep_timer` | Sleep Timer | Off, 10, 30, 60, 90, 120 minutes |
| `switch` | `switch.lg_tv_on_timer` | On Timer | LG's On Timer, with its time and repeat days as attributes. The time and days are set on the dashboard |
| `switch` | `switch.lg_tv_off_timer` | Off Timer | LG's Off Timer, with its time and repeat days as attributes. The time and days are set on the dashboard |
| `select` | `select.lg_tv_channel` | Channel | The TV's own channels, by aerial, satellite or cable: the one on now, and any other to change to. Unknown while something else is on. Channels hidden on the TV and LG Channels are left out, and at most 1,000 are listed. Published only on a TV that has channels |
| `button` | `button.lg_tv_channel_up` | Channel Up | One channel up, as the remote's key. Published only on a TV that has channels |
| `button` | `button.lg_tv_channel_down` | Channel Down | One channel down, as the remote's key. Published only on a TV that has channels |
| `button` | `button.lg_tv_volume_up` | Volume Up | One step up, as the remote's key; reaches an HDMI ARC/eARC receiver that takes no set level. Unavailable over optical |
| `button` | `button.lg_tv_volume_down` | Volume Down | One step down, as the remote's key. Unavailable over optical |
| `button` | `button.lg_tv_remote_up` | Remote Up | Presses Up on the remote |
| `button` | `button.lg_tv_remote_down` | Remote Down | Presses Down on the remote |
| `button` | `button.lg_tv_remote_left` | Remote Left | Presses Left on the remote |
| `button` | `button.lg_tv_remote_right` | Remote Right | Presses Right on the remote |
| `button` | `button.lg_tv_remote_ok` | Remote OK | Presses OK on the remote |
| `button` | `button.lg_tv_remote_back` | Remote Back | Presses Back on the remote |
| `button` | `button.lg_tv_remote_home` | Remote Home | Presses Home on the remote |
| `text` | `text.lg_tv_keyboard_text` | Keyboard Text | Types up to 100 characters into the focused text field, as LG's phone app does. Its state is always empty, so what is typed stays out of Home Assistant's history |
| `button` | `button.lg_tv_keyboard_enter` | Keyboard Enter | Presses Enter in the focused text field |
| `button` | `button.lg_tv_keyboard_backspace` | Keyboard Backspace | Deletes one character in the focused text field |
| `event` | `event.lg_tv_remote_button` | Remote Button | Fires when a colored button (red, green, yellow, blue), a streaming button (Netflix, Prime Video, Disney+, LG Channels, Rakuten TV, Alexa), or Volume up, Volume down or Mute (`volume_up`, `volume_down`, `mute`) is pressed on the remote |
| `event` | `event.lg_tv_question_answer` | Question Answer | Fires with the answer to a question sent to `command/ask`: `answer` with the option in `choice`, or `dismissed`, `timeout`, `replaced`, `closed` or `failed` ([how to ask](../../HOME-ASSISTANT.md#8-ask-a-question-on-the-tv)) |
| `event` | `event.lg_tv_camera_answer` | Camera Answer | Fires when a camera card sent to `command/haCamera` ends: `answer` with the button in `choice`, or `dismissed`, `timeout`, `replaced`, `closed` or `failed` ([a doorbell camera on the TV](../../HOME-ASSISTANT.md#10-a-doorbell-camera-on-the-tv)) |
| `button` | `button.lg_tv_play` | Play | Resume media playback |
| `button` | `button.lg_tv_pause` | Pause | Pause media playback |
| `button` | `button.lg_tv_play_pause` | Play / Pause | Toggle media playback |
| `button` | `button.lg_tv_stop` | Stop | Stop media playback |
| `button` | `button.lg_tv_rewind` | Rewind | Presses Rewind on the remote |
| `button` | `button.lg_tv_fast_forward` | Fast Forward | Presses Fast Forward on the remote |
| `switch` | `switch.lg_tv_oled_screen_shift` | OLED Screen Shift | Pixel orbiting, on OLED TVs |
| `select` | `select.lg_tv_oled_logo_dimming` | OLED Logo Dimming | Local logo dimming: Off, Light, High |
| `select` | `select.lg_tv_screensaver_mode` | Screen Saver | Choose from the TV’s available screen savers, including [Pelagia](../../dashboard/screen-savers.md#pelagia). Set brightness on the dashboard’s Screen savers tab. |
| `button` | `button.lg_tv_screensaver` | Start Screensaver | Starts the webOS screensaver, or dismisses one that is showing. Where the TV refuses the request, it opens the screen saver itself, except while something is playing full screen or playback cannot be checked ([Screen savers](../../dashboard/screen-savers.md)) |
| `text` | `text.lg_tv_screen_notification` | Screen Notification | Send custom toast messages to TV screen |
| `text` | `text.lg_tv_weather` | Weather Push | Write-only: set to a JSON string, `{"condition":"partlycloudy","temp":14.2,"city":"Paris"}`, to show the weather badge next to the clock on Glasshouse Home, while its Weather setting is From Home Assistant. `condition` is any Home Assistant weather condition (`sunny`, `partlycloudy`, `rainy`, …); `city` is optional, shown under the temperature when set; `unit` is optional too, `"°C"` or `"°F"`, and lets the Home tab's **Temperature** setting convert it; a push with no numeric `temp` is ignored, an empty one clears it, and one older than 3 hours is no longer shown ([an automation](../../HOME-ASSISTANT.md#6-the-weather-on-glasshouse-home)) ([Home](../../dashboard/home/index.md#what-is-on-screen)) |
| `text` | `text.lg_tv_home_info` | Home Info Push | Write-only: set to a JSON list, `[{"icon":"trash-can","label":"Bin 1","value":"in 4 days"}]`, to show up to four lines beside the clock on Glasshouse Home, each an icon, a label and a value. Kept until the next push; an empty one or `[]` clears them. Home Assistant's text entities take 255 characters at most, so a longer list is published to `<topicPrefix>/command/homeInfo` ([an automation](../../HOME-ASSISTANT.md#7-your-own-lines-on-glasshouse-home)) ([values at a glance](../../dashboard/home/clock.md#values-from-home-assistant)) |
| `text` | `text.lg_tv_home_board` | Home Board Push | Write-only: set to a JSON object, `{"title":"Football today","minutes":10,"lines":[{"label":"Arsenal 2–1 Chelsea","value":"67'"}]}`, to show a titled board of up to twenty lines on Glasshouse Home, four at a time. Not kept across a restart; with `minutes` it goes that long after the last push, and an empty push clears it. A longer one is published to `<topicPrefix>/command/homeBoard` ([Home](../../dashboard/home/clock.md#a-board-from-home-assistant)) |
| `button` | `button.lg_tv_restart` | Restart TV | Reboots the TV (not published when `allowPower` is false) |
| `button` | `button.lg_tv_power_off` | Power Off TV | Powers off the TV (not published when `allowPower` is false) |
| `button` | `button.lg_tv_power_on` | Power On TV | Turns the TV back on from Active Standby, while it is still finishing panel compensation; in plain standby the bridge is offline (not published when `allowPower` is false) |
| `sensor` | `sensor.lg_tv_display_state` | TV Display State | One of On, Screen off, Screen Saver, Always Ready, Standby, Off or Starting up. Unrecognised readings show as unknown. |
| `binary_sensor` | `binary_sensor.lg_tv_power` | Power | On while the TV is on, off while it is switched off or in standby, and unavailable while the server is gone |
| `media_player` | `media_player.lg_tv_media_player` | *(device name)* | Power, volume, mute, sound output, play/pause/stop/skip, a source list and media browser of the TV's inputs and installed apps with their icons, and the current app or input's icon as the card's cover, in one card. Published only with [grzegorz914/homeassistant-mqtt-media-player](../../HOME-ASSISTANT.md#through-a-separate-integration) installed and **Media player** on under **Advanced** on the Home Assistant tab (`universalMediaPlayer` in `config.json`); the icons need `iconServer` on as well |

Playback reaches an HDMI source over CEC, where the TV has only one key for both halves of play/pause. Pause and Play / Pause behave as expected there; Play toggles rather than only resuming. On the built-in apps all four are exact. An app with no media pipe, one playing through Web Audio, can't say whether it is playing, so Play / Pause sends it Pause and Play in turn, starting with Pause.

## OLED Panel Health (OLED TVs only)
| Domain | Entity ID | Name | Description |
| :--- | :--- | :--- | :--- |
| `sensor` | `sensor.lg_tv_oled_panel_hours` | OLED Panel Hours | Total cumulative operating hours (`h`) |
| `sensor` | `sensor.lg_tv_oled_hours_since_compensation` | OLED Hours Since Short Cycle | Hours elapsed since last 4h compensation (`h`) |
| `sensor` | `sensor.lg_tv_oled_hours_until_compensation` | OLED Hours Until Short Cycle | Hours until next short compensation due (`h`) |
| `sensor` | `sensor.lg_tv_oled_compensation_status` | OLED Compensation Status | `Idle` or `Running` (active panel maintenance) |
| `sensor` | `sensor.lg_tv_oled_hours_since_refresher` | OLED Hours Since Pixel Refresher | Hours elapsed since last 2,000h deep refresher (`h`) |
| `sensor` | `sensor.lg_tv_oled_hours_until_refresher` | OLED Hours Until Pixel Refresher | Hours until next 2,000h deep refresher due (`h`) |
| `sensor` | `sensor.lg_tv_oled_refresher_status` | Pixel Refresher Status | `Idle`, `Scheduled`, or `Running` (2,000h deep cycle) |
| `sensor` | `sensor.lg_tv_oled_short_cycles` | OLED Short Cycles Completed | Lifetime completed Off-RS short compensation cycles |
| `sensor` | `sensor.lg_tv_oled_refresher_cycles` | OLED Refresher Cycles Completed | Lifetime completed JB 2,000-hour deep refresher cycles |
| `sensor` | `sensor.lg_tv_oled_gsr_stress_count` | OLED GSR Stress Events | Lifetime static-image stress events counted by Global Stress Reduction; withheld on TVs that do not report it |
| `sensor` | `sensor.lg_tv_oled_failure_alerts` | OLED Compensation Failures | Total compensation failure alerts recorded on TV |
| `binary_sensor` | `binary_sensor.lg_tv_oled_asbl_dimmer` | OLED ASBL Protection | State of Auto Static Brightness Limiter / GSR dimmer |
| `binary_sensor` | `binary_sensor.lg_tv_screen_saver_active` | Screen Saver | Whether a screen saver is on screen now; withheld on TVs that do not report it |

## HDMI 2.1 & Live Stream Telemetry
| Domain | Entity ID | Name | Description |
| :--- | :--- | :--- | :--- |
| `sensor` | `sensor.lg_tv_video_signal` | Video Signal | HDMI resolution & refresh rate (e.g. `3840x2160 @ 120Hz`) |
| `sensor` | `sensor.lg_tv_hdmi_link_mode` | HDMI Link Mode | Active link rate (e.g. `FRL 48 Gbps (12G 4L)`, `TMDS`) |
| `sensor` | `sensor.lg_tv_hdmi_chroma` | HDMI Chroma Subsampling | Chroma format (e.g. `RGB 4:4:4`, `YCbCr 4:2:2`) |
| `sensor` | `sensor.lg_tv_hdmi_hdcp` | HDMI HDCP Version | HDCP protocol version (e.g. `2.3`, `2.2`, `1.4`) |
| `binary_sensor` | `binary_sensor.lg_tv_hdmi_allm` | HDMI ALLM | Auto Low Latency Mode active status |
| `binary_sensor` | `binary_sensor.lg_tv_hdmi_vrr` | HDMI VRR | Variable Refresh Rate active status |
| `sensor` | `sensor.lg_tv_video_colorimetry` | Video Colorimetry | Color space standard (e.g. `BT.709`, `BT.2020`) |
| `sensor` | `sensor.lg_tv_dynamic_range` | Dynamic Range | **Dolby Vision**, **HDR**, or **SDR** |
| `sensor` | `sensor.lg_tv_picture_mode` | Picture Mode | Current profile (e.g. *Dolby Vision Cinema*, *Game*) |
| `number` | `number.lg_tv_oled_light` | OLED Light | Sets the current picture mode's OLED Light (`0–100`); **Backlight** on an LCD. Follows the remote and mode changes as they happen |
| `sensor` | `sensor.lg_tv_panel_dimming` | Panel Dimming | Dynamic backlight/panel dimming state |
| `sensor` | `sensor.lg_tv_audio_output` | Audio Output | Output the audio service is driving (e.g. *HDMI ARC*, *Headphone / AUX*) |
| `sensor` | `sensor.lg_tv_active_app` | Active App | Current foreground app or friendly CEC device; `app_id` attribute identifies the app. Where the TV reports its windows, `control_app_id` names the one the remote's keys reach, such as LG's Settings or Home over an HDMI input, or is empty with nothing focused or the TV off. Empty window transitions settle for 200 ms; standby clears it immediately. `keyboard_visible` is true while LG's on-screen keyboard is up over that window, and is left out where the TV has no window list; while it is up, the remote buttons are sent as presses of the remote's own keys, which the keyboard follows |
| `sensor` | `sensor.lg_tv_sound_format` | Sound Format | Format of the sound the app or input on screen is sending, as the dashboard's Sound panel shows it (e.g. *Opus*, *PCM*, *Dolby Digital Plus · Dolby Atmos*), or *None* while nothing plays. Attributes `codec` and `immersive` give the TV's own names (`eac3`, `atmos`). Published once the TV has answered with a format, which webOS 4 does not |
| `sensor` | `sensor.lg_tv_iptv_channel` | IPTV Channel | Channel playing in Glasshouse IPTV, unknown when idle. Published only without the optional MQTT media player, which shows the channel as `media_title`. |
| `sensor` | `sensor.lg_tv_iptv_programme` | IPTV Programme | Current guide listing, unknown when idle or when no listing is available. Published only without the optional MQTT media player, which shows the programme and times as `media_series_title`. |
| `sensor` | `sensor.lg_tv_play_state` | Player State | State of the TV's own media pipeline (`playing`, `paused`, `stopped`), or `idle` with nothing playing. Published once the TV has reported playback, and kept from then on |

The five HDMI entities are published per field, and only once the TV has
reported that field. An HDMI 2.0 port reports as connected but carries none of
the 2.1 lines, so a 2018 TV such as a B8 gets none of them rather than a row
of Unknowns.

## Hardware, Remote & System Diagnostics
| Domain | Entity ID | Name | Description |
| :--- | :--- | :--- | :--- |
| `sensor` | `sensor.lg_tv_remote_battery` | Magic Remote Battery | Battery percentage of the paired Magic Remote (`%`); a remote that reports only high, medium or low (an MR19) reads 100, 50 or 10. Read when the remote is first used after the TV switches on, then at most hourly: from LG's remote service on webOS 4, over Bluetooth on webOS 9, 10 and 11. Not read on other versions. Unknown until the remote has been read once; remembered across restarts |
| `sensor` | `sensor.lg_tv_soc_architecture` | SoC Architecture | Processor platform (e.g. `Alpha 9 Gen 5 (O22)`) |
| `sensor` | `sensor.lg_tv_oled_cell_type` | OLED Cell ID | Panel silicon cell identification (e.g. `08/00/1/03`) |
| `sensor` | `sensor.lg_tv_tcon_firmware` | TCON Firmware | Timing Controller FPGA firmware version |
| `sensor` | `sensor.lg_tv_soc_temperature` | SoC Temperature | TV processor temperature (`°C`) |
| `sensor` | `sensor.lg_tv_cpu_load` | CPU Usage | Share of the whole processor in use since the last update (`%`); parked cores count as idle |
| `sensor` | `sensor.lg_tv_gpu_clock` | GPU Clock | Real-time GPU frequency (`MHz`) |
| `sensor` | `sensor.lg_tv_memory_usage` | Memory Usage | System RAM usage (`%`) |
| `sensor` | `sensor.lg_tv_swap_usage` | Swap Usage | Swap usage (`%`), backed by zram or a flash partition depending on the TV |
| `sensor` | `sensor.lg_tv_app_storage_free` | App Storage Free | Available storage on `/media/developer` (`GB`) |
| `sensor` | `sensor.lg_tv_ambient_light` | Ambient Light | Ambient room illuminance in `lux`, approximate, from the TV's own light sensor. Published once the TV has given a reading, and kept from then on. Many TVs only read the sensor with Energy Saving Step on **Auto**; on any other step it is `unknown` ([Room light](../../dashboard/metrics.md#room-light)) |
| `sensor` | `sensor.lg_tv_wifi_signal` | Wi-Fi Signal | Wi-Fi signal strength (`dBm`) |
| `sensor` | `sensor.lg_tv_download_rate` | Download Rate | Live network throughput (`kB/s`) |
| `sensor` | `sensor.lg_tv_upload_rate` | Upload Rate | Live network upload throughput (`kB/s`) |
| `sensor` | `sensor.lg_tv_flash_health` | Flash Storage Health | eMMC remaining health estimate (`>90% (Healthy)`) |
| `sensor` | `sensor.lg_tv_flash_wear` | Flash Wear Level | JEDEC write-cycle consumption (`0–10%`) |
| `sensor` | `sensor.lg_tv_mac_address` | MAC Address | MAC address of the interface the TV is using (diagnostic) |
| `sensor` | `sensor.lg_tv_last_wake_reason` | Last TV Wake Reason | What LG reports last woke the TV, such as Remote key or HDMI CEC. |
| `sensor` | `sensor.lg_tv_uptime` | Uptime | When the TV's processor last booted; standby does not reset it, but on a TV that suspends in standby, such as a B8 with Quick Start, it comes out later than the real boot (diagnostic) |
| `sensor` | `sensor.lg_tv_watch_time_today` | Watch Time Today | Hours the screen has been on since the TV's local midnight, not counting time with the panel off or LG's screen saver showing (`h`). Published only while **Watch time** is on in the Server tab |
| `sensor` | `sensor.lg_tv_watch_time_week` | Watch Time, Last 7 Days | The same over today and the six days before it (`h`) |
| `sensor` | `sensor.lg_tv_watch_top_app_today` | Most Watched Today | The app or input on screen longest today |
| `sensor` | `sensor.lg_tv_tvweb_version` | Server Version | Version of this server, not TV firmware (diagnostic) |
| `update` | `update.lg_tv_server_update` | Server Update | Latest release, a summary of what each release since the installed one brings, and an install button. Published only while **Check for updates daily** is on in the dashboard's Server tab &mdash; see [Updating](../../managing.md#updating) |

## LG settings

The TV's own settings that the dashboard's Picture, System, Game and Privacy tabs change, as switches, selects and numbers. Each is published only on TVs that have it: a webOS 4 TV has no Game Optimizer, eARC or Bluetooth speaker mode, for example. Those marked disabled by default appear under the device's configuration and can be enabled in Home Assistant. An HDMI input's own settings, such as Deep Colour, are in the off-by-default **Input settings** category below: LG changes Deep Colour only while that input is on screen.

| Domain | Entity ID | Name | Description |
| :--- | :--- | :--- | :--- |
| `select` | `select.lg_tv_sound_mode` | Sound Mode | The TV's sound mode, from the modes it offers (AI Sound Pro, Standard, Cinema, and so on). TV speakers only |
| `switch` | `switch.lg_tv_bluetooth_speaker_mode` | Bluetooth Speaker Mode | Lets phones in range play music through the TV, even while it is off |
| `switch` | `switch.lg_tv_simplink` | SIMPLINK (HDMI-CEC) | Lets the TV remote control devices connected over HDMI |
| `switch` | `switch.lg_tv_auto_power_sync` | Auto Power Sync | Switching the TV off switches connected devices off, and a device switching on switches the TV on |
| `select` | `select.lg_tv_game_genre` | Game Genre | Game Optimizer genre: Standard, First-person shooter, Role-playing, Real-time strategy, Sports or User |
| `select` | `select.lg_tv_prevent_input_delay` | Prevent Input Delay | Game Optimizer input lag reduction: Standard or Boost |
| `switch` | `switch.lg_tv_allm_setting` | ALLM | Whether the TV switches to low-latency mode when a device starts a game |
| `switch` | `switch.lg_tv_reduce_blue_light` | Reduce Blue Light | Warms the picture to cut blue light (LG calls this Eye Comfort Mode) |
| `select` | `select.lg_tv_digital_sound_output` | Digital Sound Output | *Disabled by default.* Auto, PCM or Pass Through, where the TV offers them |
| `number` | `number.lg_tv_balance` | Balance | *Disabled by default.* Left and right TV speaker balance, -50 to 50 |
| `switch` | `switch.lg_tv_automatic_volume` | Automatic Volume | *Disabled by default.* Keeps the volume level when switching channels |
| `switch` | `switch.lg_tv_earc` | eARC | *Disabled by default.* Lossless and Dolby Atmos audio to an eARC soundbar or receiver |
| `switch` | `switch.lg_tv_ip_control` | IP Control | *Disabled by default.* LG's own network control protocol |
| `switch` | `switch.lg_tv_vrr_gsync` | VRR & G-Sync | *Disabled by default.* Variable refresh rate, for the game input in use |
| `switch` | `switch.lg_tv_freesync_premium` | AMD FreeSync Premium | *Disabled by default.* AMD's variable refresh rate, for the game input in use |
| `select` | `select.lg_tv_dark_room_mode` | Dark Room Mode | *Disabled by default.* Off, Level 1 or Level 2 |
| `number` | `number.lg_tv_black_stabilizer` | Black Stabilizer | *Disabled by default.* 0 to 20, for the game input and genre in use |
| `number` | `number.lg_tv_white_stabilizer` | White Stabilizer | *Disabled by default.* 0 to 20, for the game input and genre in use |
| `switch` | `switch.lg_tv_ai_game_sound` | AI Game Sound | *Disabled by default.* Sound tuned to the game being played |
| `switch` | `switch.lg_tv_screen_saver_ads` | Screen Saver Ads | *Disabled by default.* Adverts some apps show in the screen saver |
| `switch` | `switch.lg_tv_home_sponsored_tiles` | Sponsored Tiles on Home | *Disabled by default.* Adverts marked Sponsored on the Home screen |
| `switch` | `switch.lg_tv_home_recommendations` | Recommendations on Home | *Disabled by default.* Recommended programmes and films on the Home screen |
| `switch` | `switch.lg_tv_ads_while_watching` | Ads While Watching | *Disabled by default.* Adverts and offers shown over what is on screen, with Live Plus on |
| `switch` | `switch.lg_tv_smart_tips` | Smart Tips | *Disabled by default.* Feature suggestions that pop up while watching |
| `switch` | `switch.lg_tv_smart_tips_in_settings` | Smart Tips in Settings | *Disabled by default.* Suggested settings in LG's Settings menu |

### Advanced settings categories (off by default)

Four more categories of LG settings can be turned on under **What Home Assistant gets** on the **MQTT** tab. Their entities are published only while the category is on, and are created enabled. Values and commands follow the same rows as above; a setting that does not apply to what is on screen reads unknown.

#### Picture settings

Off unless **Picture settings** is on under **What Home Assistant gets** on the MQTT tab. Each is a setting of the picture on screen, like the Picture tab's own.

| Domain | Entity ID | Name | Description |
| :--- | :--- | :--- | :--- |
| `switch` | `switch.lg_tv_film_maker_mode` | FILMMAKER MODE Auto Start | Switches to Filmmaker Mode by itself when a film or show asks for it. |
| `number` | `number.lg_tv_contrast` | Contrast | The difference between bright and dark areas. |
| `number` | `number.lg_tv_black_level` | Black Level | How bright the darkest parts of the picture are. |
| `select` | `select.lg_tv_peak_brightness` | Peak Brightness | Lets small bright highlights, such as a lamp or the sun, go brighter than the rest of the picture. |
| `select` | `select.lg_tv_dynamic_contrast` | Auto Dynamic Contrast | Adjusts contrast scene by scene, from how bright each one is. |
| `select` | `select.lg_tv_gamma` | Gamma | How quickly the picture brightens from black. |
| `select` | `select.lg_tv_video_range` | Video Range | Match it to the range the device on this input sends. |
| `number` | `number.lg_tv_color_depth` | Colour Depth | How saturated colours are. |
| `number` | `number.lg_tv_tint` | Tint | The balance between red and green in the picture. |
| `number` | `number.lg_tv_color_temperature` | Colour Temperature | From warm, which is yellower, to cool, which is bluer. |
| `select` | `select.lg_tv_white_balance_color_temperature` | White Balance Colour Temperature | Cool to Warm 3, on webOS 4 and 5 in the picture modes where LG's menu has this list instead of the slider. |
| `select` | `select.lg_tv_color_gamut` | Colour Gamut | The range of colours shown. |
| `select` | `select.lg_tv_color_adjustment` | Colour Adjustment | User Selection turns on the colour adjustments below. |
| `number` | `number.lg_tv_skin_color` | Skin Colour | Fine-tunes one kind of colour without touching the rest. |
| `number` | `number.lg_tv_sky_color` | Sky Colour | Fine-tunes one kind of colour without touching the rest. |
| `number` | `number.lg_tv_grass_color` | Grass Colour | Fine-tunes one kind of colour without touching the rest. |
| `number` | `number.lg_tv_wb_red_gain` | Red Gain | This colour in the bright tones. |
| `number` | `number.lg_tv_wb_red_offset` | Red Offset | This colour in the dark tones. |
| `number` | `number.lg_tv_wb_green_gain` | Green Gain | This colour in the bright tones. |
| `number` | `number.lg_tv_wb_green_offset` | Green Offset | This colour in the dark tones. |
| `number` | `number.lg_tv_wb_blue_gain` | Blue Gain | This colour in the bright tones. |
| `number` | `number.lg_tv_wb_blue_offset` | Blue Offset | This colour in the dark tones. |
| `select` | `select.lg_tv_wb_method` | White Balance Method | With 2 points, the gain and offset set the white balance. |
| `number` | `number.lg_tv_cms_saturation_red` | Red Saturation | How strong this colour is, without changing the others. |
| `number` | `number.lg_tv_cms_hue_red` | Red Hue | Shifts this colour towards its neighbours on the colour wheel. |
| `number` | `number.lg_tv_cms_luminance_red` | Red Luminance | How bright this colour is, without changing the others. |
| `number` | `number.lg_tv_cms_saturation_green` | Green Saturation | How strong this colour is, without changing the others. |
| `number` | `number.lg_tv_cms_hue_green` | Green Hue | Shifts this colour towards its neighbours on the colour wheel. |
| `number` | `number.lg_tv_cms_luminance_green` | Green Luminance | How bright this colour is, without changing the others. |
| `number` | `number.lg_tv_cms_saturation_blue` | Blue Saturation | How strong this colour is, without changing the others. |
| `number` | `number.lg_tv_cms_hue_blue` | Blue Hue | Shifts this colour towards its neighbours on the colour wheel. |
| `number` | `number.lg_tv_cms_luminance_blue` | Blue Luminance | How bright this colour is, without changing the others. |
| `number` | `number.lg_tv_cms_saturation_cyan` | Cyan Saturation | How strong this colour is, without changing the others. |
| `number` | `number.lg_tv_cms_hue_cyan` | Cyan Hue | Shifts this colour towards its neighbours on the colour wheel. |
| `number` | `number.lg_tv_cms_luminance_cyan` | Cyan Luminance | How bright this colour is, without changing the others. |
| `number` | `number.lg_tv_cms_saturation_magenta` | Magenta Saturation | How strong this colour is, without changing the others. |
| `number` | `number.lg_tv_cms_hue_magenta` | Magenta Hue | Shifts this colour towards its neighbours on the colour wheel. |
| `number` | `number.lg_tv_cms_luminance_magenta` | Magenta Luminance | How bright this colour is, without changing the others. |
| `number` | `number.lg_tv_cms_saturation_yellow` | Yellow Saturation | How strong this colour is, without changing the others. |
| `number` | `number.lg_tv_cms_hue_yellow` | Yellow Hue | Shifts this colour towards its neighbours on the colour wheel. |
| `number` | `number.lg_tv_cms_luminance_yellow` | Yellow Luminance | How bright this colour is, without changing the others. |
| `number` | `number.lg_tv_sharpness` | Sharpness | Sharpens edges. |
| `select` | `select.lg_tv_super_resolution` | Super Resolution | Sharpens blurred and low-resolution parts of the picture. |
| `select` | `select.lg_tv_noise_reduction` | Noise Reduction | Smooths out grain and stray pixels. |
| `select` | `select.lg_tv_mpeg_noise_reduction` | MPEG Noise Reduction | Smooths the blocks and halos that compression leaves in streamed and recorded video. |
| `select` | `select.lg_tv_smooth_gradation` | Smooth Gradation | Smooths visible bands in gradients, such as a sky. |
| `select` | `select.lg_tv_tru_motion_mode` | TruMotion | Adds frames between the source's own to smooth motion. |
| `number` | `number.lg_tv_tru_motion_judder` | De-judder | How much TruMotion smooths stutter in slow pans. |
| `number` | `number.lg_tv_tru_motion_blur` | De-blur | How much TruMotion clears blur from fast motion. |
| `switch` | `switch.lg_tv_real_cinema` | Real Cinema | Shows 24 fps films at a multiple of their own frame rate, so pans move as in a cinema. |
| `switch` | `switch.lg_tv_motion_pro` | Motion Pro | Shows black between frames to make motion clearer. |
| `select` | `select.lg_tv_arc_per_app` | Aspect Ratio | How the picture fills the screen. |
| `select` | `select.lg_tv_just_scan` | Just Scan | Shows every pixel the source sends, without cropping the edges. |

#### Sound settings

Off unless **Sound settings** is on under **What Home Assistant gets** on the MQTT tab.

| Domain | Entity ID | Name | Description |
| :--- | :--- | :--- | :--- |
| `switch` | `switch.lg_tv_support_atmos` | Dolby Atmos | Enables Dolby Atmos processing for the TV’s built-in speakers. |
| `switch` | `switch.lg_tv_adaptive_sound` | Adaptive Sound Control | Adjusts the sound mode to what is playing, such as speech, music or cinema. |
| `select` | `select.lg_tv_acoustic_tuning` | Acoustic Tuning | Selects the room-tuned sound profile from LG’s One Touch Sound Tuning or AI Acoustic Tuning. |
| `select` | `select.lg_tv_installation_type` | TV Installation Type | Tunes the TV speakers for a stand or wall mount. |
| `select` | `select.lg_tv_volume_step` | Volume Increase Amount | How much each press of Volume Up or Down changes the level. |
| `select` | `select.lg_tv_dtv_audio` | DTV Audio Setting | Preferred audio format for digital broadcast channels carrying more than one track. |
| `switch` | `switch.lg_tv_sound_mode_share` | TV Sound Mode Share | Applies the TV’s sound mode processing to a compatible LG soundbar over HDMI ARC or eARC. |
| `switch` | `switch.lg_tv_lg_sound_sync` | LG Sound Sync | Lets the TV remote control the volume of a compatible LG soundbar connected over optical. |
| `select` | `select.lg_tv_bt_simultaneous` | Simultaneous Bluetooth Devices | Allows one or two Bluetooth headphones or speakers to connect at the same time. |
| `switch` | `switch.lg_tv_tv_power_sound` | TV Power Sound | Plays a chime when the TV turns on or off. |
| `switch` | `switch.lg_tv_av_sync_bypass` | AV Sync Bypass | Sends audio without the TV’s lip-sync delay. |
| `switch` | `switch.lg_tv_av_sync` | AV Sync Adjustment | Enables manual lip-sync delay adjustments for the current input. |
| `number` | `number.lg_tv_av_sync_speaker` | TV Speaker Delay | Adjusts the lip-sync delay for the TV speakers on the current input. |
| `number` | `number.lg_tv_av_sync_spdif` | Optical & HDMI ARC Delay | Adjusts the lip-sync delay for Optical and HDMI ARC on the current input. |
| `number` | `number.lg_tv_av_sync_bluetooth` | Bluetooth Surround Delay | Adjusts the lip-sync delay for Bluetooth surround speakers on the current input. |
| `number` | `number.lg_tv_av_sync_wisa` | WiSA Speakers Delay | Adjusts the lip-sync delay for WiSA speakers on the current input. |

#### Input settings

Off unless **Input settings** is on under **What Home Assistant gets** on the MQTT tab. HDMI Deep Colour is for the input on screen; each audio format is for its HDMI input.

| Domain | Entity ID | Name | Description |
| :--- | :--- | :--- | :--- |
| `select` | `select.lg_tv_deep_color` | HDMI Deep Colour | For the input on screen. |
| `select` | `select.lg_tv_audio_format_hdmi1` | HDMI 1 Audio Format | What the TV asks the device on this input to send. |
| `select` | `select.lg_tv_audio_format_hdmi2` | HDMI 2 Audio Format | What the TV asks the device on this input to send. |
| `select` | `select.lg_tv_audio_format_hdmi3` | HDMI 3 Audio Format | What the TV asks the device on this input to send. |
| `select` | `select.lg_tv_audio_format_hdmi4` | HDMI 4 Audio Format | What the TV asks the device on this input to send. |

#### Other settings

Off unless **Other settings** is on under **What Home Assistant gets** on the MQTT tab.

| Domain | Entity ID | Name | Description |
| :--- | :--- | :--- | :--- |
| `select` | `select.lg_tv_pointer_speed` | Pointer Speed | How far the pointer moves for a turn of the Magic Remote. |
| `select` | `select.lg_tv_pointer_size` | Pointer Size | The size of the Magic Remote's pointer on the screen. |
| `switch` | `switch.lg_tv_debug_log_upload` | Debug Log Upload | Lets the TV send its debug logs to LG. |
| `switch` | `switch.lg_tv_fault_log_upload` | Fault Log Upload | Lets the TV send crash and fault reports to LG. |

### Hue Sync settings

These entities accompany the existing Hue Sync streaming switch, only for
settings the app can read. All belong to Controls & Media.

| Type | ID | Setting |
| --- | --- | --- |
| `number` | `number.lg_tv_huesync_brightness` | Brightness, 0–100% |
| `select` | `select.lg_tv_huesync_intensity` | Subtle, Moderate, High, Extreme |
| `select` | `select.lg_tv_huesync_sync_mode` | Video or Game |
| `select` | `select.lg_tv_huesync_current_ec` | Entertainment area name and ID |
| `switch` | `switch.lg_tv_huesync_background_lightning_video` | Background light in video mode |
| `switch` | `switch.lg_tv_huesync_background_lightning_games` | Background light in game mode |
| `switch` | `switch.lg_tv_huesync_auto_start` | Automatic start |
| `switch` | `switch.lg_tv_huesync_auto_start_notification` | Automatic-start notification |

See [Hue Sync](../../huesync.md#sync-settings) for payloads and hardware-validation status.

# Home Assistant entities

Every control and reading the TV adds to Home Assistant. Names start with your TV's device ID, `lg_tv` unless you changed it. You see only the ones your TV has, in the groups you [switched on](HOME-ASSISTANT.md#entity-selection).

<div class="entity-tables" markdown>

## Controls

| Domain | Entity ID | Name | Description |
| :--- | :--- | :--- | :--- |
| `switch` | `switch.lg_tv_display_panel` | OLED Display Panel | Blanks/turns off OLED panel while audio plays |
| `switch` | `switch.lg_tv_mute` | Mute | Toggle audio mute. Unavailable over optical |
| `switch` | `switch.lg_tv_pixel_refresher_schedule` | Schedule Pixel Refresher | Schedule/cancel 1-hour calibration for next standby |
| `switch` | `switch.lg_tv_ad_blocker` | Ad & Telemetry Blocker | On-TV `/etc/hosts` blackhole for LG ad/tracking domains. On is the Ads & telemetry tier; Everything is chosen on the dashboard, and shows as on |
| `switch` | `switch.lg_tv_usb_power` | USB Power | The power of the TV's USB sockets, such as for a light plugged into one. Published only on a TV that has [USB power](dashboard/advanced.md#usb-power) |
| `switch` | `switch.lg_tv_piccap` | PicCap Capture | PicCap's screen capture for an ambient light, where PicCap is installed and answering |
| `switch` | `switch.lg_tv_huesync` | Hue Sync | Hue Sync's streaming to Philips Hue and Ambience lights, where the Hue Sync app is installed and answering |
| `switch` | `switch.lg_tv_standby_light` | Standby LED | Toggle standby front indicator LED |
| `switch` | `switch.lg_tv_logo_light` | Logo Light | Toggle front illuminated TV logo |
| `number` | `number.lg_tv_volume` | Volume | 0 to 100. Unavailable when an external sound device sets the level |
| `select` | `select.lg_tv_input_source` | Input Source | Live TV and HDMI 1 to 4, under your names for them. The `input_ids` attribute has [names that never change](ha/automations.md#on-the-tv) |
| `select` | `select.lg_tv_app` | Launch App | Installed apps and LG Settings. Attributes: `app_ids`, `app_colors`, and `app_icons` when you [share app icons](ha/advanced.md#app-icons-for-launchers) |
| `select` | `select.lg_tv_picture_mode` | Picture Mode | Switch profiles (ISF Dark/Bright, Cinema, Game, Standard) |
| `select` | `select.lg_tv_picture_profile` | Picture Profile | Your saved [picture profiles](dashboard/picture.md#picture-profiles). Appears once you save one |
| `select` | `select.lg_tv_energy_saving` | Energy Saving Step | Auto, Off, Minimum, Medium, Maximum, Screen off |
| `select` | `select.lg_tv_sound_output` | Sound Output | Switch outputs (TV Speaker, HDMI ARC, Optical, Headphone) |
| `event` | `event.lg_tv_preferred_sound_output_restored` | Preferred Sound Output Restored | Fires when Glasshouse confirms a [preferred output](dashboard/audio.md) has been restored. The `restored` event carries `from_output` and `to_output`. |
| `select` | `select.lg_tv_sleep_timer` | Sleep Timer | Off, 10, 30, 60, 90, 120 minutes |
| `switch` | `switch.lg_tv_on_timer` | On Timer | LG's On Timer, with its time and repeat days as attributes. The time and days are set on the dashboard |
| `switch` | `switch.lg_tv_off_timer` | Off Timer | LG's Off Timer, with its time and repeat days as attributes. The time and days are set on the dashboard |
| `select` | `select.lg_tv_channel` | Channel | Channels from an aerial, satellite or cable, up to 1,000. Unknown while something else is on |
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
| `text` | `text.lg_tv_keyboard_text` | Keyboard Text | Types up to 100 characters into the text field on screen. Home Assistant keeps no record of them |
| `button` | `button.lg_tv_keyboard_enter` | Keyboard Enter | Presses Enter in the focused text field |
| `button` | `button.lg_tv_keyboard_backspace` | Keyboard Backspace | Deletes one character in the focused text field |
| `event` | `event.lg_tv_remote_button` | Remote Button | Reports button presses and mapped `press`, `hold_start` and `hold_stop` actions. See [Remote buttons](HOME-ASSISTANT-REMOTE-BUTTONS.md) |
| `event` | `event.lg_tv_question_answer` | Question Answer | Fires with the answer to a [question](ha/messages.md#ask-a-question) |
| `event` | `event.lg_tv_camera_answer` | Camera Answer | Fires when a [camera card](ha/cameras.md#the-answers) closes |
| `button` | `button.lg_tv_play` | Play | Resume media playback |
| `button` | `button.lg_tv_pause` | Pause | Pause media playback |
| `button` | `button.lg_tv_play_pause` | Play / Pause | Toggle media playback |
| `button` | `button.lg_tv_stop` | Stop | Stop media playback |
| `button` | `button.lg_tv_rewind` | Rewind | Presses Rewind on the remote |
| `button` | `button.lg_tv_fast_forward` | Fast Forward | Presses Fast Forward on the remote |
| `switch` | `switch.lg_tv_oled_screen_shift` | OLED Screen Shift | Pixel orbiting, on OLED TVs |
| `select` | `select.lg_tv_oled_logo_dimming` | OLED Logo Dimming | Local logo dimming: Off, Light, High |
| `select` | `select.lg_tv_screensaver_mode` | Screen Saver | Choose from the TV’s available screen savers, including [Pelagia](dashboard/screen-savers.md#pelagia). Set brightness on the dashboard’s Screen savers tab. |
| `button` | `button.lg_tv_screensaver` | Start Screensaver | Starts the screen saver, or closes one that is showing |
| `text` | `text.lg_tv_screen_notification` | Screen Notification | Send custom toast messages to TV screen |
| `text` | `text.lg_tv_weather` | Weather Push | Shows the [weather](ha/automations.md#the-weather) on Glasshouse Home. Write only |
| `text` | `text.lg_tv_home_info` | Home Info Push | Shows [up to four lines](ha/automations.md#your-own-lines) beside the clock on Glasshouse Home. Write only, up to 255 characters |
| `text` | `text.lg_tv_home_board` | Home Board Push | Shows a [board](ha/automations.md#a-board) on Glasshouse Home. Write only, up to 255 characters |
| `button` | `button.lg_tv_restart` | Restart TV | Reboots the TV (not published when `allowPower` is false) |
| `button` | `button.lg_tv_power_off` | Power Off TV | Powers off the TV (not published when `allowPower` is false) |
| `button` | `button.lg_tv_power_on` | Power On TV | Switches the TV on while it is still connected. To wake it from sleep, [use Wake-on-LAN](ha/media-player.md#switch-the-tv-on) |
| `sensor` | `sensor.lg_tv_display_state` | TV Display State | One of On, Screen off, Screen Saver, Always Ready, Standby, Off or Starting up. Unrecognised readings show as unknown. |
| `binary_sensor` | `binary_sensor.lg_tv_power` | Power | On while the TV is on, off while it is switched off or in standby, and unavailable while the server is gone |
| `media_player` | `media_player.lg_tv_media_player` | *(device name)* | All the controls in [one card](ha/media-player.md#with-an-integration). Needs a separate integration |

On an HDMI device, **Play** switches between play and pause, as HDMI has only one key for both.

## OLED panel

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

## Picture, sound and what is playing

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
| `sensor` | `sensor.lg_tv_active_app` | Active App | The app or input on screen. Attributes: `app_id`, `control_app_id` (what the remote is controlling) and `keyboard_visible` |
| `sensor` | `sensor.lg_tv_sound_format` | Sound Format | Such as *PCM* or *Dolby Digital Plus · Dolby Atmos*. Attributes: `codec`, `immersive`. Not on webOS 4 |
| `sensor` | `sensor.lg_tv_iptv_channel` | IPTV Channel | Channel playing in Glasshouse IPTV. Not there with the media player integration, which shows it itself |
| `sensor` | `sensor.lg_tv_iptv_programme` | IPTV Programme | What is on that channel now. Not there with the media player integration |
| `sensor` | `sensor.lg_tv_play_state` | Player State | `playing`, `paused`, `stopped` or `idle` |

The HDMI readings appear only on TVs that report them. An HDMI 2.0 TV, such as a B8, has none.

## Hardware and system {#hardware-remote-system-diagnostics}

| Domain | Entity ID | Name | Description |
| :--- | :--- | :--- | :--- |
| `sensor` | `sensor.lg_tv_remote_battery` | Magic Remote Battery | Magic Remote battery (`%`), read at most once an hour. webOS 4, 9, 10 and 11 only |
| `sensor` | `sensor.lg_tv_soc_architecture` | SoC Architecture | Processor platform (e.g. `Alpha 9 Gen 5 (O22)`) |
| `sensor` | `sensor.lg_tv_oled_cell_type` | OLED Cell ID | Panel silicon cell identification (e.g. `08/00/1/03`) |
| `sensor` | `sensor.lg_tv_tcon_firmware` | TCON Firmware | Timing Controller FPGA firmware version |
| `sensor` | `sensor.lg_tv_soc_temperature` | SoC Temperature | TV processor temperature (`°C`) |
| `sensor` | `sensor.lg_tv_cpu_load` | CPU Usage | Share of the whole processor in use since the last update (`%`); parked cores count as idle |
| `sensor` | `sensor.lg_tv_gpu_clock` | GPU Clock | Real-time GPU frequency (`MHz`) |
| `sensor` | `sensor.lg_tv_memory_usage` | Memory Usage | System RAM usage (`%`) |
| `sensor` | `sensor.lg_tv_swap_usage` | Swap Usage | Swap usage (`%`), backed by zram or a flash partition depending on the TV |
| `sensor` | `sensor.lg_tv_app_storage_free` | App Storage Free | Available storage on `/media/developer` (`GB`) |
| `sensor` | `sensor.lg_tv_ambient_light` | Ambient Light | Approximate [room light](dashboard/metrics.md#room-light) in `lux`. Many TVs read it only with Energy Saving on **Auto** |
| `sensor` | `sensor.lg_tv_wifi_signal` | Wi-Fi Signal | Wi-Fi signal strength (`dBm`) |
| `sensor` | `sensor.lg_tv_download_rate` | Download Rate | Live network throughput (`kB/s`) |
| `sensor` | `sensor.lg_tv_upload_rate` | Upload Rate | Live network upload throughput (`kB/s`) |
| `sensor` | `sensor.lg_tv_flash_health` | Flash Storage Health | eMMC remaining health estimate (`>90% (Healthy)`) |
| `sensor` | `sensor.lg_tv_flash_wear` | Flash Wear Level | JEDEC write-cycle consumption (`0–10%`) |
| `sensor` | `sensor.lg_tv_mac_address` | MAC Address | MAC address of the interface the TV is using (diagnostic) |
| `sensor` | `sensor.lg_tv_last_wake_reason` | Last TV Wake Reason | What LG reports last woke the TV, such as Remote key or HDMI CEC. |
| `sensor` | `sensor.lg_tv_uptime` | Uptime | When the TV last started from cold (diagnostic) |
| `sensor` | `sensor.lg_tv_watch_time_today` | Watch Time Today | Hours the screen has been on since midnight (`h`). Needs **Watch time** on in the Server tab |
| `sensor` | `sensor.lg_tv_watch_time_week` | Watch Time, Last 7 Days | The same over today and the six days before it (`h`) |
| `sensor` | `sensor.lg_tv_watch_top_app_today` | Most Watched Today | The app or input on screen longest today |
| `sensor` | `sensor.lg_tv_tvweb_version` | Server Version | Version of this server, not TV firmware (diagnostic) |
| `update` | `update.lg_tv_server_update` | Server Update | The latest release, with an install button. Needs **Check for updates daily** on in the Server tab. See [Updating](managing.md#updating) |

## LG settings

The TV's own settings, on TVs that have them. Those marked *Disabled by default* can be enabled on the TV's page in Home Assistant.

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

### More settings {#advanced-settings-categories-off-by-default}

These four groups are off until you switch them on under [What Home Assistant gets](HOME-ASSISTANT.md#entity-selection). A setting that doesn't apply to what is on screen reads unknown.

??? note "Picture settings (52)"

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

??? note "Sound settings (16)"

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

??? note "Input settings (5)"

    HDMI Deep Colour is for the input on screen.


    | Domain | Entity ID | Name | Description |
    | :--- | :--- | :--- | :--- |
    | `select` | `select.lg_tv_deep_color` | HDMI Deep Colour | For the input on screen. |
    | `select` | `select.lg_tv_audio_format_hdmi1` | HDMI 1 Audio Format | What the TV asks the device on this input to send. |
    | `select` | `select.lg_tv_audio_format_hdmi2` | HDMI 2 Audio Format | What the TV asks the device on this input to send. |
    | `select` | `select.lg_tv_audio_format_hdmi3` | HDMI 3 Audio Format | What the TV asks the device on this input to send. |
    | `select` | `select.lg_tv_audio_format_hdmi4` | HDMI 4 Audio Format | What the TV asks the device on this input to send. |

??? note "Other settings (4)"

    | Domain | Entity ID | Name | Description |
    | :--- | :--- | :--- | :--- |
    | `select` | `select.lg_tv_pointer_speed` | Pointer Speed | How far the pointer moves for a turn of the Magic Remote. |
    | `select` | `select.lg_tv_pointer_size` | Pointer Size | The size of the Magic Remote's pointer on the screen. |
    | `switch` | `switch.lg_tv_debug_log_upload` | Debug Log Upload | Lets the TV send its debug logs to LG. |
    | `switch` | `switch.lg_tv_fault_log_upload` | Fault Log Upload | Lets the TV send crash and fault reports to LG. |

</div>

### Hue Sync settings

With the [Hue Sync](huesync.md#sync-settings) app installed, for the settings it can read.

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

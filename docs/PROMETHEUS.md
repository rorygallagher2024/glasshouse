# Prometheus metrics

Record the TV's readings over time with [Prometheus](https://prometheus.io/), and graph them in [Grafana](https://grafana.com/) or send yourself alerts. VictoriaMetrics and other tools that read Prometheus metrics work too.

For example, you can follow panel hours and storage wear over the years, watch temperatures during games, or be told when the remote's battery is low.

## Set it up

1. On the [Server tab](dashboard/server.md), switch on **Prometheus**.
2. If you use a password or token, [make a read-only token](SECURITY.md#a-token) and save it in a file for Prometheus.
3. Add the TV to Prometheus:

```yaml
scrape_configs:
  - job_name: glasshouse
    metrics_path: /api/prometheus/metrics
    scrape_interval: 15s
    authorization:
      credentials_file: /etc/prometheus/glasshouse-token
    static_configs:
      - targets: ["192.168.1.20:8080"]
```

Without a password or token, leave out the `authorization` lines. Every 15 seconds is often enough.

??? note "Try it without setting up Prometheus"

    From the Glasshouse folder on your computer:

    ```bash
    ./scripts/run-prometheus.sh <tv-ip>
    ```

    It downloads Prometheus if you don't have it, and opens it at `http://localhost:9090`.

## Useful queries

| What you want | Query |
| :-- | :-- |
| Processor use | `1 - avg without (cpu, mode) (rate(glasshouse_cpu_seconds_total{mode="idle"}[5m]))` |
| Panel hours | `glasshouse_oled_panel_usage_seconds_total / 3600` |
| Panel use since its last clean | `glasshouse_oled_panel_usage_seconds_total - glasshouse_oled_last_compensation_usage_seconds` |
| Time since the TV was switched on | `time() - glasshouse_power_on_time_seconds` |

## Metrics

Names don't change, so your graphs keep working. Values are in bytes, hertz and seconds, and shares run from 0 to 1. A reading the TV doesn't have is left out, not shown as 0.

??? note "Power, system and network (24)"

    | Metric | Type | Labels | Value |
    | :-- | :-- | :-- | :-- |
    | `glasshouse_info` | gauge | `model`, `firmware`, `webos`, `version` | 1 |
    | `glasshouse_boot_time_seconds` | gauge |  | When the TV last booted, as a Unix time; later than the real boot on a TV that suspends in standby |
    | `glasshouse_system_on` | gauge |  | 1 when on, including with the screen off |
    | `glasshouse_screen_on` | gauge |  | 1 when the screen is on, including a screen saver |
    | `glasshouse_power_on_info` | gauge | `reason` | 1 |
    | `glasshouse_power_on_time_seconds` | gauge |  | When the TV last powered on, as a Unix time; none in standby |
    | `glasshouse_soc_temperature_celsius` | gauge |  | SoC temperature |
    | `glasshouse_cpu_seconds_total` | counter | `cpu`, `mode` | Time each online core has spent in each mode |
    | `glasshouse_cpu_frequency_hertz` | gauge |  | Processor clock |
    | `glasshouse_gpu_frequency_hertz` | gauge |  | GPU clock |
    | `glasshouse_memory_total_bytes` | gauge |  | `MemTotal` |
    | `glasshouse_memory_available_bytes` | gauge |  | `MemAvailable` |
    | `glasshouse_swap_total_bytes` | gauge |  | `SwapTotal` |
    | `glasshouse_swap_free_bytes` | gauge |  | `SwapFree` |
    | `glasshouse_network_receive_bytes_total` | counter | `interface` | Bytes received on the interface in use |
    | `glasshouse_network_transmit_bytes_total` | counter | `interface` | Bytes sent on the interface in use |
    | `glasshouse_wifi_signal_dbm` | gauge |  | Wi-Fi signal level |
    | `glasshouse_wifi_link_quality` | gauge |  | Wi-Fi link quality, on the driver's own scale |
    | `glasshouse_emmc_pre_eol_state` | gauge | `state` | 1 for the current eMMC state: `normal`, `warning`, `urgent` |
    | `glasshouse_emmc_life_used_ratio` | gauge | `type` | eMMC estimated life used, in steps of 0.1 |
    | `glasshouse_app_storage_size_bytes` | gauge |  | Size of the app storage filesystem |
    | `glasshouse_app_storage_available_bytes` | gauge |  | Space available there for new apps |
    | `glasshouse_remote_battery_ratio` | gauge |  | Magic Remote battery, read from the remote over Bluetooth |
    | `glasshouse_adblock_enabled` | gauge |  | 1 when ad blocking is in place |

??? note "OLED panel (13)"

    | Metric | Type | Labels | Value |
    | :-- | :-- | :-- | :-- |
    | `glasshouse_oled_panel_usage_seconds_total` | counter |  | Time the panel has been in use |
    | `glasshouse_oled_last_compensation_usage_seconds` | gauge |  | Panel usage at the last short compensation cycle |
    | `glasshouse_oled_compensation_interval_seconds` | gauge |  | Panel usage between short compensation cycles |
    | `glasshouse_oled_compensation_running` | gauge |  | 1 while a short compensation cycle runs |
    | `glasshouse_oled_compensation_runs_total` | counter |  | Short compensation cycles completed |
    | `glasshouse_oled_last_refresher_usage_seconds` | gauge |  | Panel usage at the last Pixel Refresher run |
    | `glasshouse_oled_refresher_interval_seconds` | gauge |  | Panel usage between automatic Pixel Refresher runs |
    | `glasshouse_oled_refresher_runs_total` | counter |  | Pixel Refresher runs completed |
    | `glasshouse_oled_refresher_running` | gauge |  | 1 while a Pixel Refresher run is in progress |
    | `glasshouse_oled_refresher_scheduled` | gauge |  | 1 while a Pixel Refresher run waits for the next standby |
    | `glasshouse_oled_failure_alerts_total` | counter |  | Panel maintenance failure alerts recorded |
    | `glasshouse_oled_gsr_stress_events_total` | counter |  | Stress events Global Stress Reduction has counted |
    | `glasshouse_oled_protection_enabled` | gauge | `protection` | 1 when the protection is on: `asbl`, `gsr` |

??? note "Picture and sound (5)"

    | Metric | Type | Labels | Value |
    | :-- | :-- | :-- | :-- |
    | `glasshouse_picture_backlight_ratio` | gauge |  | Backlight of the picture mode in use, OLED light on an OLED |
    | `glasshouse_sound_info` | gauge | `output`, `mode` | 1 |
    | `glasshouse_sound_input_info` | gauge | `codec`, `immersive` | 1 while something plays |
    | `glasshouse_volume_ratio` | gauge |  | Volume, while the TV sets the level |
    | `glasshouse_muted` | gauge |  | 1 while the sound is muted |

??? note "What is on screen, and the HDMI source (14)"

    | Metric | Type | Labels | Value |
    | :-- | :-- | :-- | :-- |
    | `glasshouse_foreground_app_info` | gauge | `app_id`, `app_name` | 1 |
    | `glasshouse_signal_info` | gauge | `dynamic_range`, `picture_mode` | 1 |
    | `glasshouse_signal_low_latency` | gauge |  | 1 while the picture is in low-latency mode (ALLM) |
    | `glasshouse_signal_vrr` | gauge |  | 1 while the HDMI source uses VRR |
    | `glasshouse_signal_width_pixels` | gauge |  | Width of the HDMI source's picture |
    | `glasshouse_signal_height_pixels` | gauge |  | Height of the HDMI source's picture |
    | `glasshouse_signal_refresh_hertz` | gauge |  | Refresh rate of the HDMI signal |
    | `glasshouse_signal_frame_rate_hertz` | gauge | `vrr_type` | Frame rate the HDMI source presents |
    | `glasshouse_signal_format_info` | gauge | `type`, `eotf`, `colorimetry`, `encoding` | 1 |
    | `glasshouse_signal_hdr_mastering_luminance_max_nits` | gauge |  | Peak luminance of the mastering display |
    | `glasshouse_signal_hdr_mastering_luminance_min_nits` | gauge |  | Black level of the mastering display |
    | `glasshouse_signal_hdr_content_light_level_max_nits` | gauge |  | Brightest pixel in the content (MaxCLL) |
    | `glasshouse_signal_hdr_frame_average_light_level_max_nits` | gauge |  | Brightest frame average in the content (MaxFALL) |
    | `glasshouse_signal_game_mode` | gauge |  | 1 while the source is in game mode |

??? note "HDMI inputs (5)"

    | Metric | Type | Labels | Value |
    | :-- | :-- | :-- | :-- |
    | `glasshouse_hdmi_input_info` | gauge | `input`, `app_id`, `name` | 1 |
    | `glasshouse_hdmi_link_info` | gauge | `input`, `phy_mode`, `chroma`, `hdcp` | 1 |
    | `glasshouse_hdmi_link_bits_per_second` | gauge | `input` | Rate of the input's link |
    | `glasshouse_hdmi_qms` | gauge | `input` | 1 while Quick Media Switching is active on the link |
    | `glasshouse_hdmi_source_powered` | gauge | `input` | 1 while a powered source is on the input's cable |

??? note "Logs, time and watch time (9)"

    | Metric | Type | Labels | Value |
    | :-- | :-- | :-- | :-- |
    | `glasshouse_syslog_messages_total` | counter | `source` | Log lines sent to the syslog server |
    | `glasshouse_syslog_errors_total` | counter |  | Log lines that could not be sent, and were dropped |
    | `glasshouse_ntp_clock_sets_total` | counter |  | Times the clock was set from the NTP server |
    | `glasshouse_ntp_errors_total` | counter |  | NTP syncs that set no clock |
    | `glasshouse_ntp_offset_seconds` | gauge |  | The server's time less the TV's at the last answer |
    | `glasshouse_ntp_round_trip_seconds` | gauge |  | Round trip to the server for the last answer |
    | `glasshouse_ntp_stratum` | gauge |  | The server's stratum in the last answer |
    | `glasshouse_ntp_last_answer_timestamp_seconds` | gauge |  | When the last answer came, as a Unix time |
    | `glasshouse_watch_seconds_total` | counter | `app` | Time the TV was on with the app or input in front |

## Label values

A value not listed here is LG's own name for it.

??? note "Picture and sound"

    | Label | Values |
    | :-- | :-- |
    | `dynamic_range` | `sdr`, `hdr`, `dolby_vision`, `technicolor` |
    | `picture_mode` | `personalized`, `vivid`, `standard`, `eco`, `cinema`, `cinema_bright`, `sports`, `game`, `photo`, `filmmaker`, `expert_bright`, `expert_dark`, `hdr_effect` |
    | `output` | Such as `tv_speaker`, `external_arc`, `external_optical`, `bt_soundbar`, `headphone`, `tv_external_speaker` |
    | `mode` (sound) | `standard`, `ai_sound`, `ai_sound_plus`, `movie`, `news`, `sports`, `music`, `game` |
    | `codec` | Such as `pcm`, `opus`, `aac`, `ac3`, `eac3`, `truehd`. Not on webOS 4. |
    | `immersive` | `dolby_atmos`, `dts_x`, `none` |

??? note "HDMI"

    | Label | Values |
    | :-- | :-- |
    | `input` | `hdmi1` to `hdmi4` |
    | `phy_mode` | `frl_48`, `frl_40`, `frl_32`, `frl_24`, `frl_18`, `frl_9`, `tmds_6g`, `tmds_3g`, `other` |
    | `chroma`, `encoding` | `rgb_444`, `ycbcr_444`, `ycbcr_422`, `ycbcr_420` |
    | `hdcp` | `2_3`, `2_2`, `1_4`, `none` |
    | `type` | Such as `sdr`, `hdr10`, `dolby_vision`, `dolby_vision_low_latency` |
    | `eotf` | `sdr`, `hdr`, `pq`, `hlg` |
    | `vrr_type` | Such as `gsync`, or `off` |

??? note "Everything else"

    | Label | Values |
    | :-- | :-- |
    | `protection` | `asbl` (Temporal Peak Control), `gsr` (Global Stress Reduction) |
    | `state` (storage) | `normal`, `warning`, `urgent` |
    | `reason` | Why the TV came on, such as `remote_key`, `wake_on_wifi`, `always_on` |
    | `source` (logs) | `system`, `glasshouse`, `kernel` |
    | `app` (watch time) | An app or input, `screen_off` or `screen_saver` |

[Prometheus in detail](development/details/prometheus.md) says when each reading is there, and what it measures.

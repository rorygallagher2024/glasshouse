# Advanced set-up

For config files, several TVs, app icons, and MQTT without Home Assistant.

## Several TVs

Each TV needs its own topic prefix and device ID, or they overwrite each other. Set both on each TV's **Home Assistant** tab.

## Set up from a config file

Useful for several TVs, or to keep settings in version control. From `server/`:

```sh
cp ../config.example.json config.json
```

Fill in the broker under `mqtt`, set `enabled` to `true`, and run `./deploy.sh <tv-ip>`. For settings of its own, name a TV's file `config.<tv-ip>.json`.

`deploy.sh` never replaces a config that is already on the TV. Change that one from the dashboard, or edit `/var/lib/tvweb/config.json` on the TV and restart Glasshouse.

??? note "Settings that are only in the file"

    These decide who can reach Glasshouse, so the dashboard can't change most of them:

    | Setting | What it does |
    | :-- | :-- |
    | `port` | The dashboard's port. The Server tab has this too. |
    | `host` | The address it answers on |
    | `token` | The [token](../SECURITY.md#the-basics) needed to use it |
    | `allowControl` | `false` makes it read only |
    | `allowPower` | `false` removes power off, power on and restart |
    | `syslog` | Sends logs to [another computer](../syslog.md) |
    | `apps.hosts` | Other names the dashboard may be opened by without a password, and any name used to install apps, such as `lgtv.local` |
    | `apps.sideload` | `true` allows installing apps from a link or file. The Apps tab can switch it on too, allowed on the TV. |
    | `fetch.ip` | `"4"` or `"6"`: the kind of internet address to try first |

## Use only one half

| What you want | `web.enabled` | `mqtt.enabled` |
| :-- | :-: | :-: |
| Dashboard and Home Assistant | `true` | `true` |
| Dashboard only, as it comes | `true` | `false` |
| Home Assistant only | `false` | `true` |

Home Assistant only is the most private, as nothing on your network can open the dashboard. You then change settings in the file.

## MQTT without Home Assistant

Anything that reads MQTT can use it, such as Node-RED or Telegraf.

| Topic | What it carries |
| :-- | :-- |
| `lgtv/telemetry` | The TV's readings, as JSON |
| `lgtv/status` | Whether the TV is online |
| `lgtv/command/*` | Commands to the TV |

```sh
mosquitto_sub -h <broker> -t 'lgtv/#' -v
```

## App icons on a dashboard {#app-icons-for-launchers}

Show the TV's apps as tiles on a Home Assistant dashboard. On the **Home Assistant** tab, under **Advanced**, switch on **Share app icons** and press **Save & restart**.

Each icon is then at `http://<tv-ip>:8082/icons/<app id>.png`. Anyone on your network can see them, and so which apps you have. The **Launch App** entity lists every app ID and icon under **Attributes**.

In Home Assistant, edit a dashboard, choose **Add card → Manual**, and paste one of these:

??? example "Tiles that open an app"

    ```yaml
    type: grid
    columns: 4
    square: true
    cards:
      - type: picture
        image: http://192.168.1.20:8082/icons/netflix.png
        tap_action:
          action: perform-action
          perform_action: select.select_option
          target:
            entity_id: select.lg_tv_app
          data:
            option: Netflix
      - type: picture
        image: http://192.168.1.20:8082/icons/youtube.leanback.v4.png
        tap_action:
          action: perform-action
          perform_action: select.select_option
          target:
            entity_id: select.lg_tv_app
          data:
            option: YouTube
    ```

??? example "A list of every app"

    ```yaml
    type: markdown
    title: TV apps
    content: >
      {% set ids = state_attr('select.lg_tv_app', 'app_ids') or {} %}
      {% set icons = state_attr('select.lg_tv_app', 'app_icons') or {} %}
      {% for name, id in ids.items() if id in icons %}
      <img src="{{ icons[id] }}" height="48" alt=""> {{ name }}
      {% endfor %}
    ```

Browsers block the icons if you open Home Assistant over `https`, as with Home Assistant Cloud.

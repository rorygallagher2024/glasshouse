# Network time (NTP)

Set the TV's clock from a time server on your own network, instead of LG's.

Most people don't need this. It is for networks that already have a time server, such as a router or NAS, and for TVs that [block LG's servers](dashboard/privacy.md).

> [!NOTE]
> The clock matters: with the wrong date, apps refuse to load or install.

## Set it up

1. On the [Server tab](dashboard/server.md), open **Advanced**.
2. Switch on **Set the clock from a time server**.
3. Type its address, such as `time.lan` or `192.168.1.1`, and press **Save**.

For a port other than 123, add it after a colon: `time.lan:1123`.

| What you see | What it means |
| :-- | :-- |
| **On** | It works. The last time it was set and checked is shown. |
| **No answer** | The server didn't reply. Glasshouse asks again every 30 seconds. |
| **Not taking the time** | The server replied, but the TV kept its own time. Glasshouse tries again every hour. |

Glasshouse asks when it starts, every hour, and when the TV switches on.

> [!WARNING]
> NTP isn't protected. Use a server on a network you trust.

??? note "In the settings file"

    In `/var/lib/tvweb/config.json`, then restart Glasshouse:

    ```json
    "ntp": { "server": "time.lan", "port": 123, "enabled": true }
    ```

[Internals](IMPLEMENTATION.md#setting-the-clock-from-ntp) covers how it works.

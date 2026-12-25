# Log forwarding (syslog)

Send the TV's logs to a log server you already run, such as Grafana Loki, rsyslog or Vector. Without one, read them on the [Tools tab](dashboard/tools.md).

## Set it up

In `/var/lib/tvweb/config.json` on the TV, add this and restart Glasshouse:

```json
"syslog": {
  "server": "logs.lan",
  "port": 514,
  "hostname": "",
  "sources": ["system", "glasshouse"],
  "redact": true
}
```

| Setting | What it does |
| :-- | :-- |
| `server` | The log server's address. Leave it empty to switch forwarding off. |
| `port` | Usually 514 |
| `hostname` | The name shown for the TV. Empty uses the TV's own. |
| `sources` | `system` (the TV's log), `glasshouse`, and `kernel`, which is read every 30 seconds |
| `redact` | Removes addresses, logins and postcodes |

> [!WARNING]
> Keep `redact` on. The TV's logs include your postcode, and syslog isn't encrypted.

The Tools tab shows how many lines have been sent.

Logs go as RFC 5424 over UDP. In Alloy, use `loki.source.syslog` with `syslog_format = "rfc5424"`. [Internals](IMPLEMENTATION.md#forwarding-the-logs-to-syslog) covers how it works.

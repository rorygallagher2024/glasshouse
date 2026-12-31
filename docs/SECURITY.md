# Security

Glasshouse trusts your home network. **Until you set a password, anyone on it can open the dashboard and control the TV.** For many homes that is fine.

> [!CAUTION]
> Never make the dashboard reachable from the internet, such as by forwarding a port on your router.

## What to do first {#the-basics}

| | What it stops |
| :-- | :-- |
| **[Switch telnet off](#moving-from-telnet-to-ssh)** | Anyone on your network controlling the whole TV. This matters most. |
| **[Set a password](#a-password)** | Other people at home using the dashboard |
| **[Give the TV its own Home Assistant login](#hardening-the-mqtt-bridge)** | A compromised TV reaching your lights and locks |

## Set a password {#a-password}

On the [Server tab](dashboard/server.md#viewing-and-privacy). Each phone or computer then signs in once, and stays signed in for 90 days.

* The TV itself and Home Assistant don't need it.
* **Forgotten it?** On the TV, open the Glasshouse app and go to **System → Settings** to switch it off.

> [!WARNING]
> Use a password you don't use anywhere else. The dashboard isn't encrypted, so someone watching your network could read it.

## Switch telnet off {#moving-from-telnet-to-ssh}

Rooting a TV often leaves telnet open: full control of the TV, with no password. SSH replaces it.

**Keep to this order.** If you switch telnet off before SSH works, you may have to root the TV again.

1. In the Homebrew Channel, switch **SSH** on.
2. Restart the TV.
3. Add your computer's key, in one of the ways below.
4. Restart the TV again.
5. Check that it works: `ssh root@<tv-ip>`
6. In the Homebrew Channel, switch **telnet** off.

=== "From your computer"

    The password is `alpine`. It stops working once your key is added and the TV has restarted.

    ```bash
    ssh-copy-id root@<tv-ip>
    ```

=== "From the dashboard"

    On the **Server** tab, open **Advanced → SSH keys** and paste your public key. This needs a [token](#a-token).

=== "Over telnet"

    ```bash
    mkdir -p /home/root/.ssh
    echo 'ssh-ed25519 AAAA...' >> /home/root/.ssh/authorized_keys
    chmod 700 /home/root/.ssh && chmod 600 /home/root/.ssh/authorized_keys
    ```

> [!WARNING]
> Don't stop after step 2. Without a key, SSH accepts `alpine`, which everybody knows.

## Protect Home Assistant {#hardening-the-mqtt-bridge}

The TV keeps its Home Assistant login. If it is your main one, someone who gets into the TV can reach everything in your home.

**For MQTT**, make a user just for the TV, and limit it to the TV's own topics. In Mosquitto:

```conf
# /etc/mosquitto/aclfile
user lgtv
topic write  lgtv/#
topic read   lgtv/command/#
topic write  homeassistant/+/lg_tv/#
```

**For the access token**, create it under a Home Assistant user made for the TV, not an administrator.

??? note "Encrypt the connection to the broker"

    ```json
    "mqtt": { "tls": true, "port": 8883 }
    ```

    If the TV doesn't accept your broker's certificate, copy the root certificate that signed it to `/var/lib/tvweb/mqtt-ca.pem` and restart Glasshouse. Older TVs, such as a B7, need this for Let's Encrypt.

    Set `"tlsRejectUnauthorized": false` only if that isn't possible, and only on a network you trust.

??? note "Put the TV on its own network"

    A VLAN that reaches only the broker adds some protection. Limit the TV's login as well, as the TV can still reach the broker.

??? note "If the dashboard says it does not answer to a name"

    Without a password, it opens by the TV's IP address and by home network names such as `lgtv.local`. That keeps websites from posing as the TV. To use another name, such as your own domain, set a password first, or add the name to [`apps.hosts`](ha/advanced.md).

## A token, for scripts {#a-token}

For scripts and other programs, add a long secret to `config.json`:

```json
"token": "something-long"
```

Every request then needs it, as `?k=something-long` or an `Authorization: Bearer` header. Open the dashboard once with `?k=` in its address, and the browser remembers it.

**To only watch the TV**, such as from Prometheus, use a **Read-only token**. It can't change anything, and leaves out the TV's network details. Open the dashboard with your token, and create one on the **Server** tab under **Advanced**. With a password instead of a token, add `"readToken"` to `config.json`, with at least 16 characters.

## Screenshot access

A dashboard password alone does not unlock [screenshots](dashboard/tools.md#screenshots). Approve only requests you started, and check the code on both screens. Approval covers existing and future images for the chosen period. Use the shorter option on a shared computer.

Revoking access on the TV stops future reads by approved browsers. It cannot recall images already loaded or downloaded. A dashboard token still works separately.

## Close it further

| Setting in `config.json` | On your network | On the TV | Home Assistant |
| :-- | :-- | :-- | :-- |
| `"allowControl": false` | Can look, not change | Can look, not change | Readings only |
| `"allowPower": false` | Can't switch the TV off or on | Same | Same |
| `"host": "127.0.0.1"` | Closed | Works | Works |
| `"web": { "enabled": false }` | Closed | Closed | Works |

## Installing apps and add-ons

* **From the catalogues**, a download is checked against the fingerprint the catalogue lists.
* **From a link or a file**, nothing vouches for it, so it is off until you allow it on the TV, with its remote.
* **Any app you install can do a lot on a rooted TV**, and some run with full access. Install only what you trust.
* **Until you set a password or token**, anyone on your network can install apps too.

## What leaves the TV

No usage data. Glasshouse contacts the internet only for what you ask of it, such as updates, apps and IPTV. Log forwarding, network time and daily update checks are off to begin with.

IPTV playlists and passwords stay on the TV, in a folder only its administrator can read. The dashboard never shows them.

<span id="iptv"></span>

??? note "More about IPTV"

    * A playlist's link and password go only to its own provider.
    * They are left out of logs, Home Assistant and Prometheus.
    * Removing a playlist deletes its files at once.
    * The PIN for locked channels hides them on Glasshouse Home. It isn't strong protection against someone with access to the TV.

??? note "Sound and the screen savers that move to it"

    Music highway and the wireframe radio picture listen to what the TV is playing, not to a microphone. Nothing is recorded or sent, and it stops when they close.

??? note "The web app inspector"

    LG's Developer Mode opens an inspector on port 9998 without a password. At startup, Glasshouse normally tries to block network access over both IPv4 and IPv6. Check **Server → Advanced → Web app debugger** for the result. Expand the result for each protocol. **No network exposure detected** means each protocol had a confirmed block or no network listener at the last check. A listener without a confirmed block may allow passwordless access. Closing and reopening the details refreshes the check.

## If the settings file has a mistake

The dashboard answers only on the TV, and controls are off, until it is fixed. `tvweb.log` says what is wrong.

[Security in detail](development/details/security.md) covers what each part of Glasshouse accepts, checks and stores.

# Updating and uninstalling

## Updating

Open the **Server** tab. When there is a newer release, press **Install**. Your settings are kept.

**Roll back** returns to the version before, on TVs set up with `deploy.sh`.

### Check automatically {#checking-automatically}

Switch on **Check for updates daily** on the Server tab. It is off to begin with, as it contacts GitHub. Nothing about your TV is sent.

A new version then shows at the foot of the dashboard, and Home Assistant can install it.

To have new versions installed for you, also switch on **Install updates automatically**. See [the Server tab](dashboard/server.md).

??? note "From a computer"

    ```bash
    ssh root@<tv-ip> /var/lib/tvweb/tvwebctl update
    ```

    Add `--check` to look without installing. To go back a version:

    ```bash
    ssh root@<tv-ip> /var/lib/tvweb/tvwebctl rollback
    ```

??? note "To a version that isn't released yet"

    In the folder you [installed from](install.md#1-get-the-files):

    ```bash
    git pull
    ./deploy.sh <tv-ip>
    ```

    Use the same options as the first time.

??? note "If you installed the .ipk file"

    **Install** works in the same way, but there is no **Roll back**. From version 0.121.0 or older, install the newer `.ipk` from [GitHub](https://github.com/rorygallagher2024/glasshouse/releases) by hand once.

## Uninstalling

If you installed Glasshouse as an app, uninstall it in the Homebrew Channel. LG's Home and any system tiles hidden by Glasshouse are restored automatically.

If you used `deploy.sh`, connect to the TV and put its own settings back:

```bash
ssh root@<tv-ip>
```

```bash
cd /var/lib/tvweb
./tvwebctl restore-home
./tvwebctl restore-keys
./tvwebctl restore-tiles
./tvwebctl restore-glasshouse-home
./tvwebctl remove-addons
./tvwebctl stop
```

Then remove Glasshouse:

```bash
rm -rf /var/lib/tvweb /media/developer/temp/glasshouse-install
rm -f /var/lib/webosbrew/init.d/50-tvweb* /var/lib/webosbrew/init.d/20-tvweb-services /var/lib/webosbrew/init.d/20-services.sh
rm -f /var/lib/webosbrew/tvweb-boot.log*
```

??? note "What each command puts back"

    | Command | What it does |
    | :-- | :-- |
    | `restore-home` | Undoes changes to LG's Home screen |
    | `restore-keys` | Gives the remote's buttons back their own jobs |
    | `restore-tiles` | Shows system tiles hidden by Glasshouse |
    | `restore-glasshouse-home` | Takes Glasshouse Home away |
    | `remove-addons` | Removes add-ons from the catalogue |
    | `stop` | Stops Glasshouse |

LG settings you changed, such as the picture, stay as you left them. [What it changes on the TV](TV-CHANGES.md) lists everything.

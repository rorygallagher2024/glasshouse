# Tools

Take screenshots of the TV, and read its logs when something goes wrong.

## Screenshots

Save a picture of the TV's screen with a button on the remote.

1. Switch on **Take screenshots with a remote key**.
2. On the [Remote tab](remote.md#remote-keys), set a button to **Screenshot**.
3. Press it. The TV shows a notice, and the picture appears here.

Click a picture to enlarge it, or press **Download** to save it. You can also see them on the TV, in the Glasshouse app under **System → Screenshots**.

> [!NOTE]
> Screenshots are deleted when the TV restarts, or when you switch this off. Download any you want to keep.

??? note "Good to know"

    * A screenshot shows whatever was on the TV, perhaps someone else's viewing.
    * Seeing them from another device needs a Glasshouse [token](../SECURITY.md#the-basics).
    * The oldest are removed once they take up 32 MiB. To change that, set `"screenshots": { "maxMiB": 64 }` in `/var/lib/tvweb/config.json` and restart Glasshouse.

## System logs

![Tools tab: source, level and line filters, search, Live switch, and the log](../screenshots/tools.png)

The logs of the TV (**System**), Glasshouse and the kernel, in one list. Search them, or show only errors and warnings. Click a line for more about it.

**Hide private details** is on to begin with. It takes out passwords, serial numbers, locations and network names, on the page and in anything you copy or export. Read a log before you post it, as it can still name the apps you use.

### Report a problem

![Debug logging with 30 minutes remaining and the Download diagnostics button](../screenshots/tools-debug.png)

1. Switch on **Debug logging** for 30 or 120 minutes.
2. Make the problem happen.
3. Press **Download diagnostics** while it is happening.
4. Attach the file to your [report](https://github.com/rorygallagher2024/glasshouse/issues).

The file has Glasshouse's log, and the apps using the most processor and memory. Private details are always hidden in it.

??? note "Change how much is logged"

    Set the level in `/var/lib/tvweb/config.json`, then restart Glasshouse:

    ```json
    "logging": { "level": "info" }
    ```

    | Level | What is written |
    | :-- | :-- |
    | `quiet` | Warnings and errors only |
    | `info` | Normal activity. This is the default. |
    | `debug` | Extra detail, including every call to the TV and each remote key |

    To send the logs to another computer, see [Log forwarding](../syslog.md).

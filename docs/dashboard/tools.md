# Tools

Take screenshots of the TV, and read its logs when something goes wrong.

## Screenshots

Save a picture of the TV's screen with a button on the remote.

1. Switch on **Take screenshots with a remote key**.
2. On the [Remote tab](remote.md#remote-keys), set a button to **Screenshot**.
3. Press it. Open **System → Screenshots** in the Glasshouse TV app to see the picture.

To view and download screenshots on another device, choose **Request access on TV**. Check that the codes match, then use the remote to allow access for **1 hour** or **90 days**.

![Screenshots of Pelagia, Fireworks and Starfield in the Tools gallery](../screenshots/tools-gallery.jpg)

Click a picture to enlarge it. Use the arrows or the left and right keys to move between pictures. Press **Download** to save it.

> [!NOTE]
> Screenshots are deleted when the TV restarts, or when you switch this off. Download any you want to keep.

### Gallery locked on this device

The lock only applies to this browser. Screenshots still save on the TV. A [dashboard token](../SECURITY.md#a-token) also unlocks the gallery and allows deletion with controls enabled.

To remove all browser approvals, open **System → Screenshots** in the Glasshouse TV app and press **OK** twice on **Revoke all browser access to screenshots**.

![Request access on TV in the locked gallery](../screenshots/tools-gallery-locked.png)

![TV prompt showing the browser, matching code and both access periods](../screenshots/tools-screenshot-approval.png)

??? note "Good to know"

    * A screenshot shows whatever was on the TV, perhaps someone else's viewing.
    * The oldest are removed once they take up 32 MiB. To change that, set `"screenshots": { "maxMiB": 64 }` in `/var/lib/tvweb/config.json` and restart Glasshouse.

## System logs

![System logs with counts for errors, warnings and information, filters and sample entries](../screenshots/tools.png)

The logs of the TV (**System**), Glasshouse and the kernel, in one list. The counts cover the loaded lines before searching. Select a count to filter by level, or **All** to clear the filter. Click a line or press Enter on it to see the full entry.

**Hide private details** is on to begin with. It takes out passwords, serial numbers, locations and network names, on the page and in anything you copy or export. Read a log before you post it, as it can still name the apps you use.

### Report a problem

![Debug logging with the countdown running and the Download diagnostics button](../screenshots/tools-debug.png)

1. Switch on **Debug logging** for 30 or 120 minutes. The timer shows how long is left.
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

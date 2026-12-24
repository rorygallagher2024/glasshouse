# Add-ons

Add-ons are TV apps that add features to Glasshouse without making it any
bigger. They are on the **Apps** tab under **Add-ons**, `/?tab=apps`.

Each add-on in the list was reviewed before it was listed. An add-on is a
single web app: it has no background service and no native code, so it cannot
run as root or change Glasshouse, and it works only through the same API the
dashboard uses. Add-ons are made by their authors, not by Glasshouse, and are
installed from the [Glasshouse catalog](https://github.com/rorygallagher2024/glasshouse-catalog)
only, never from a link or a file.

## Your add-ons

Each installed add-on has an **Open** button, and a button for each of the
ways it can be opened, such as a compact view. It also opens from the TV's
apps like any other app, and a button on the remote can open it, or one of its
ways, on webOS 4 to 10 ([Remote keys](remote.md#available-actions)). Its settings are below it, and are saved as soon as
they are changed; **Reset to defaults** puts them all back. An add-on that is
open when its settings change reads them the next time it is opened.

An add-on can ask to run in the background when you change apps or inputs.
Agree only if you want it to know which app or input you select. For
example, a volume preset add-on could adjust the sound when you switch
from live TV to HDMI 2. Remove the add-on to stop sharing changes.

An add-on that can **receive messages from Home Assistant** says so before it is
installed. It sees only what your own automations send it
([Send a message to an add-on](../HOME-ASSISTANT.md#11-send-a-message-to-an-add-on)).

Add-ons are not listed under **Manage applications**, and are removed here.

## Add-ons from the catalog

Lists the add-ons that work with this TV and this version of Glasshouse, with
**Install**, **Update** and **Remove**. One that needs a newer Glasshouse is
listed once Glasshouse has been updated.

An add-on that is found doing something it should not is revoked. It can no
longer be opened from the dashboard or a remote button, it says why, and it
offers **Remove**.

## Backups and uninstalling

A [backup](server.md) carries each add-on's settings. Restored on another TV,
they are put back for the add-ons installed there.

Removing an add-on removes its settings. Uninstalling Glasshouse removes every
add-on, as does `tvwebctl remove-addons` over SSH ([Uninstalling](../managing.md#uninstalling)).

## Writing one

[Writing an add-on](../development/WRITING-ADDONS.md) covers what an add-on
can do and how to list one in the catalog.

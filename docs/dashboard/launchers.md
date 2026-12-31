# Launchers

Choose what opens when you press **Home** on the remote. Go to **Home → Launchers** and click a card. **In use** marks the current launcher.

![Official launcher downloads under Choose your launcher](../screenshots/official-launchers.jpg)

| Launcher | What it is like |
| :-- | :-- |
| **LG Home** | The home screen that came with the TV |
| **[Glasshouse Home](home/index.md)** | Your apps, inputs and channels, with your own background and no adverts |
| **[Glasshouse Minimal](#glasshouse-minimal)** | A plain list of apps and inputs, and a clock |
| **[Glasshouse Bar](#glasshouse-bar)** | A row along the bottom, over what you are watching |
| **Prism 3D** | A rotating gallery of glass tiles |
| **Solstice** | A floating dock over a lake at sunset |
| **Meridian** | A globe that turns as you browse |
| **[Custom](#custom-launcher)** | Your own launcher or web page |

Prism 3D, Solstice and Meridian are official Glasshouse launchers. Press **Download** first, then click the card to use one. More are on the [Community](community.md) tab.

Glasshouse Bar works on webOS 2 and 4 to 10, and on a few webOS 11 TVs. The rest are offered on every version. [Features by webOS version](../features-by-version.md) shows what has been tried.

> [!TIP]
> On an older or slower TV, Glasshouse Bar and Glasshouse Minimal are the quickest.

## Switching it on and off

Choosing **LG Home** puts everything back within a few seconds. LG's own files are never changed.

You can also open LG's Home without switching:

* Hold **Home** for a second.
* Choose the **LG Home** tile at the end of the Apps row.

If Glasshouse stops working, LG's Home comes back by itself.

### Starting up

After a full power off, Glasshouse Home is ready in about 25 to 40 seconds. With **Quick Start+** on in LG's settings, it is there straight away. [Starting up](home/startup.md) has the choices.

Two settings are for particular TVs:

| Setting | webOS | What it does |
| :-- | :-: | :-- |
| **Hide LG's Home while the TV starts** | 9 and 11, except 11.0.0 | Keeps LG's Home from showing first after a cold start |
| **Unresponsive remote control after a wake** | 11 | Try **Reopen Home** if the remote stops working after standby |

> [!WARNING]
> With **Hide LG's Home while the TV starts** on, always choose **LG Home** before removing Glasshouse by hand. Otherwise the TV can be left with a blank Home.

??? failure "Home is blank after removing Glasshouse"

    Connect over SSH and run the command for your version.

    webOS 9:

    ```sh
    rm -rf /mnt/lg/cmn_data/manifest /tmp/checkpoint/*com.webos.app.home* /mnt/lg/cmn_data/checkpoint/*com.webos.app.home* && reboot
    ```

    webOS 11:

    ```sh
    [ -f /media/system/apps/usr/palm/applications/com.webos.app.home/.glasshouse-home ] && rm -rf /media/system/apps/usr/palm/applications/com.webos.app.home && reboot
    ```

??? note "What differs by webOS version"

    | webOS | Good to know |
    | :-- | :-- |
    | 2 | Glasshouse Home can be slow. The Bar opens from the Magic Remote only. For about 40 seconds after a cold start, Home opens LG's Home. |
    | 2 and 3 | Pressing **Home** three times quickly gives the button back to LG for a while |
    | 4 | **Back** closes Glasshouse Home and returns to the input |
    | 5 and 6 | Switching launcher closes the apps that are open |
    | 11 | **Hide LG's Home while the TV starts** doesn't work on some firmware. Glasshouse notices and switches to the usual way. LG's Home can't be opened while it is in use. |

## Glasshouse Minimal

Your apps and inputs as two lists of names on black, with the time. **Left** and **Right** choose the list, and **OK** opens. LG's Home is the last entry under Apps.

![Glasshouse Minimal on a C2: Apps and Inputs, with the apps listed as names on black](../screenshots/launcher-minimal.jpg)

It shows the apps and order you chose under **Rows and tiles**. To move through the names with the Magic Remote's wheel, set **Magic Remote wheel** to **Up and down**.

## Glasshouse Bar

A row of apps and inputs along the bottom, while the picture stays on screen. Press **Home** to open it, and **Home** or **Back** to close it.

| Default | Transparency on |
| --- | --- |
| ![Glasshouse Bar with YouTube selected and a green dot under the current input](../screenshots/home-bar-floating.jpg) | ![Glasshouse Bar with the picture visible through the background](../screenshots/home-bar-transparent.jpg) |

It starts with the same apps and order as Glasshouse Home's Apps row, without saved web pages.

| Setting | What it does |
| :-- | :-- |
| **Clock** | Shows the time above the bar |
| **App labels** | Shows the highlighted app's name |
| **Inputs** | Shows your inputs after the apps |
| **Home Assistant bar tile** | Adds a tile that opens the [Home Assistant bar](../HOME-ASSISTANT.md#home-assistant-control-bar) |

Its colour and transparency are on the [Appearance tab](appearance.md).

### Put the Bar in your own order

Open **Order on Glasshouse Bar** on the Home tab. Drag apps and inputs into any order, or hide the ones you don't want on the Bar.

![Order on Glasshouse Bar, with three inputs first, then YouTube and Netflix, and the web browser hidden](../screenshots/home-bar-order.png)

* Until you change something there, the Bar follows the Apps row and the Inputs tab.
* Glasshouse Home and the Input bar keep their own order.
* **Use the usual order** puts it back.

### Use the Bar with Glasshouse Home

* **On the Home button:** switch on **Home button opens Glasshouse Bar**. The first press opens the Bar over the picture, and the second opens Glasshouse Home. For webOS 4 to 10, and [some webOS 11 TVs](../features-by-version.md#why-some-versions-are-not-offered).
* **On another button:** choose **Glasshouse Bar** for it on the [Remote tab](remote.md#available-actions).

??? note "Glasshouse Bar on webOS 11"

    Check the **Glasshouse Bar** column for [your TV and firmware](../features-by-version.md#why-some-versions-are-not-offered). Choosing the Bar, or switching **Home button opens Glasshouse Bar** on or off, restarts the TV's screen. That takes about 35 seconds, and it happens again each time the TV starts.

## Custom launcher

Use a launcher you wrote or downloaded, or a web page such as a Home Assistant dashboard. Click **Custom**, then:

* **Upload a launcher:** an `.ipk`, `.zip` or `.html` file of up to 50 MB. Switch on [Install app from a URL or file](apps.md#install-app-from-a-url-or-file) first.
* **Or open a web page:** an address starting with `http://` or `https://`. Some sites refuse to be shown this way. Home Assistant needs [a setting](../development/WRITING-LAUNCHERS.md#a-web-page).

You can have one at a time, and **Remove** deletes it.

> [!WARNING]
> A launcher can do anything on the TV that Glasshouse can, so only use one you trust.

[Writing a launcher](../development/WRITING-LAUNCHERS.md) explains how to make your own.

## Make a launcher yours

Where a launcher supports them, these are under **Home → Home customisation**:

| Setting | What it does |
| :-- | :-- |
| **Colours** | Changes the accent colour |
| **Launcher wallpaper** | Uses your picture or a plain colour |
| **Launcher settings** | The launcher's own options |

=== "Accent"

    ![Meridian with gold highlights on a B8](../screenshots/launcher-accent-meridian.jpg)

=== "Wallpaper"

    ![Prism 3D with Solstice's artwork on a B8](../screenshots/launcher-wallpaper-prism.jpg)

=== "Wallpaper settings"

    ![Prism 3D wallpaper controls on the Home tab](../screenshots/launcher-wallpaper.png)

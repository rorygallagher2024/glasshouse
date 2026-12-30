# Look and layout

These are under **Home customisation** on the **Home** tab. Colours for the tiles are on the [Appearance tab](../appearance.md).

With **Glasshouse Home** selected, hover over a starting layout to try it in **Preview**. Click a layout to apply it to the TV. The preview updates as you change the clock, rows, icons and background.

Select the preview to enlarge it, or collapse **Preview** to give the controls more room. It shows an approximation of the first screen. Animated backgrounds are stills and live video stays on the TV.

![The Home layout controls beside a preview of the clock, apps and inputs](../../screenshots/home-layout-preview.webp)

## Layout

| Setting | What it does |
| :-- | :-- |
| **Alternative View** | A compact layout with a smaller clock and rounded, see-through tiles |
| **Rows along the bottom** | Puts the rows at the bottom, as on LG's Home |
| **Centre the rows** | Centres rows that fit on the screen |
| **Space under the clock** | Keeps some space above the first row when there are more rows than fit |
| **Clock position** | Left, centre or right |
| **Icon shape** | Square, squircle, circle, leaf, arch or drop |

=== "Alternative View"

    ![Glasshouse Home in Alternative View with the rows along the bottom](../../screenshots/home-alternative.jpg)

=== "Along the bottom"

    ![Glasshouse Home with the clock off and the rows along the bottom](../../screenshots/home-bottom.jpg)

=== "Centred"

    ![Glasshouse Home in Alternative View with the rows centred along the bottom and the clock in the centre](../../screenshots/home-centred.jpg)

=== "Minimal"

    ![Alternative View with the clock, Last watched and CEC addresses off, and apps and one input over the Abstract wallpaper](../../screenshots/home-minimal.jpg)

=== "Icon shapes"

    ![The apps row in each icon shape: Square and Squircle, Circle and Leaf, Arch and Drop](../../screenshots/home-icon-shapes.jpg)

=== "Icons that fill the tile"

    ![Glasshouse Home with app icons filling their tiles](../../screenshots/home-icons-fill.jpg)

=== "IPTV channels as square icons"

    ![Glasshouse Home with app icons and IPTV channels filling their square tiles](../../screenshots/home-square-channels.jpg)

The icon shapes come from the [Hearth](https://github.com/rudra-avatar/Hearth) launcher ([MIT](../../licenses/hearth-MIT.txt)).

## Shown on Home

| Setting | What it does |
| :-- | :-- |
| **Clock and date** | Shows the clock |
| **Last watched** | Names what you last watched, and marks its tile |
| **App count** | Shows how many apps are visible, such as "4 of 18 shown" |
| **App labels** | Shows app names under the icons, and above Glasshouse Bar |
| **App icons fill the tile** | Icons go right to the edge |
| **Apps as cards** | Wide cards instead of square icons |
| **IPTV channels as square icons** | IPTV and radio channels use square icons with their names below, like apps, instead of programme cards |
| **Card transparency** | How see-through the cards are, up to 90% |
| **Pulse on the app in focus** | The frame around the highlighted app glows gently |
| **Picture details** | The picture mode, brightness and signal, such as 4K 120 Hz |
| **CEC addresses** | The HDMI-CEC address of each input |

## Your own icons

Go to **Rows and tiles → Apps** and click an app's icon. **Upload** adds your picture and **Remove** brings the original back.

* **Icons:** use a square picture, with nothing important in the corners.
* **Cards:** use a wide logo with a transparent background, about 640 × 360. They look best on black.

![Glasshouse Home with a custom Cinema card alongside apps using their own icons](../../screenshots/home-app-cards.jpg)

??? note "Add many card pictures at once"

    Copy PNG files to `/var/lib/tvweb/home-icons` on the TV:

    ```bash
    scp youtube.png root@<tv>:/var/lib/tvweb/home-icons/
    ```

    * Each file is at most 1280 × 720 and 1 MB, and the folder holds up to 64 MB.
    * Name each one after its app, in lower case with underscores: `youtube_music.png` for YouTube Music, `disney_plus.png` for Disney+.
    * If an app gets the wrong picture, click its card and use **Or use an icon already on the TV**.

## Animations

| Setting | To begin with | What it does |
| :-- | :-: | :-- |
| **Fade in and out** | Off | Fades when you open or leave an app |
| **Wallpaper drift** | On | Moves the picture very slightly, to look after an OLED panel |
| **Wallpaper cross-fade** | On | Fades between the pictures for each time of day |
| **Smooth scrolling** | On | Rows glide instead of jumping, on Glasshouse Bar and the Home Assistant bar too |
| **Sliding panels** | On | Recent apps, Search and More apps slide in |
| **Snow** | Off | Snow falls in December, when it snows where you are, or always |

**When it snows** needs the [weather](clock.md#weather) switched on. **Snow settles on the tiles** lets it build up on your icons, then melt.

# Background

Choose what is behind Glasshouse Home, on the **Home** tab under **Background**.

| Choice | What you get |
| :-- | :-- |
| **None** | Pure black, which is best for an OLED panel. This is the default. |
| **[Pictures](#pictures)** | One for each part of the day, or your own in a random order |
| **[Animated](#animated)** | Slow-moving light, an aquarium and more |
| **[Video](#video)** | Videos from links you add |

**Darkening** keeps the clock and rows easy to read. Turn it down to see more of the picture.

=== "Darkening 100%"

    ![Glasshouse Home with the Abstract afternoon wallpaper darkened behind the rows](../../screenshots/home-darkening-full.jpg)

=== "Darkening off"

    ![The same wallpaper with no darkening](../../screenshots/home-darkening-off.jpg)

=== "Evening"

    ![Glasshouse Home with an uploaded evening wallpaper](../../screenshots/home-evening.jpg)

=== "None"

    ![Glasshouse Home on its default pure black background](../../screenshots/home-black.jpg)

## Pictures

* **Landscape** and **Abstract** are ready-made sets with a picture for morning, afternoon, evening and night. The one you choose is downloaded to the TV, about 820 KB.
* **Your own** lets you upload a picture for each time of day.
* **Your own, shuffled** shows up to 50 of your pictures in turn. **A new picture every** sets how often, from 1 minute to an hour.

Upload JPEG, PNG or WebP pictures of up to 25 MB. They are resized to fit the screen.

![Personal wallpapers uploaded for all four times of day](../../screenshots/home-wallpaper-upload.png)

## Animated

| Background | What it looks like |
| :-- | :-- |
| **Light waves** | Soft bands of light with bright edges |
| **Particles** | Small lights rising and twinkling |
| **Aquarium** | Fish, weed and bubbles |
| **Aurora** | Curtains of light from the top |
| **Glow** | Large pools of colour, slowly blending |
| **Constellations** | Drifting points joined by fine lines |
| **Ripples** | Drops falling on still water |

**Background colours** follow the time of day unless you pick a preset or your own.

Moving around Home can be less smooth with an animation, mostly on older TVs.

## Video

Paste links to your videos, one per line, and press **Save videos**. Up to 50 play without sound, in order or with **Random order**. They are streamed each time, not copied to the TV.

The video stops while a preview or channel plays, and to let the screen saver start.

### Which video links work

* **A link to the video file itself**, such as `https://example.com/videos/beach.mp4`. A YouTube, Vimeo or Google Drive page won't work.
* **A link to a playlist** in the format Apple TV's aerial screen savers use, which can add captions.

MP4 or MOV files in H.264 at 1080p are the safe choice. Most TVs also play HEVC. Links with a user name or password in them are refused.

??? tip "Use videos on your own network"

    Any computer or NAS that shares files over HTTP works. So does Home Assistant: a file in its `www` folder is at `http://<home-assistant>:8123/local/<file>`.

??? note "Write a playlist with captions"

    ```json
    {"assets": [
      {"accessibilityLabel": "Greenland",
       "url-1080-H264": "https://example.com/videos/greenland.mov",
       "pointsOfInterest": {"0": "Over the ice", "20": "Past the ridge"}}
    ]}
    ```

    * `accessibilityLabel` or `title` is the scene's name.
    * `pointsOfInterest` holds the captions, each with the second it starts.
    * The first of these found is played: `url-1080-H264`, `url-1080-SDR`, `url-1080-HDR`, `url-4K-SDR`, `url-4K-HDR`, `url`.
    * The list can be called `assets` or `entries`.

    Most videos in Apple's own playlists had been removed by November 2026, so it is better to make your own.

    **Captions** can be switched off, moved to any corner and resized.

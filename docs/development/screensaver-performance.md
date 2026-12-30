# Screen saver performance

What each screen saver costs the TV while it shows. Measure on the **same TV**
before and after a change to a screen saver, and add the result here.

The aim, a preference rather than a limit, is about 20% of one core or less.

## Results

Measured on 23 December 2026 with Glasshouse 0.191.0, on a
[B8](tv-specs/b8.md) (OLED65B8SLC, webOS 4.4.3, firmware 05.50.70), which has
four cores. The TV was awake with nothing playing.

* **Screen saver** is the processor time the screen saver's own process
  (`qml-runner`) uses, as a share of one core.
* **TV's drawing** is the same for `surface-manager`, which puts the picture
  on the screen. It rises with the frames drawn: about 17% to 21% at 60 a
  second, about half that at 30.
* **Graphics chip** is its interrupts a second, a rough guide to how often it
  is given work.

| Screen saver | Screen saver | TV's drawing | Memory | Graphics chip |
| --- | ---: | ---: | ---: | ---: |
| News | 0% | 0% | 32 MB | 14 |
| Clock | 2% | 4% | 32 MB | 131 |
| Home Assistant: Ambient | 2% | 4% | 31 MB | 116 |
| Neo | 4% | 9% | 32 MB | 173 |
| Panel vitals (tiles) | 5% | 4% | 57 MB | 106 |
| Veils | 5% | 10% | 33 MB | 218 |
| Bokeh | 7% | 18% | 30 MB | 491 |
| Tesseract | 7% | 19% | 28 MB | 485 |
| Harmonograph | 9% | 20% | 57 MB | 487 |
| Starfield | 10% | 21% | 33 MB | 489 |
| Pelagia | 15% | 17% | 36 MB | 257 |
| Fireworks | 16% | 20% | 36 MB | 478 |
| Filament | 20% | 19% | 45 MB | 523 |
| Panel vitals | 21% | 5% | 54 MB | 112 |
| Incense | 26% | 21% | 41 MB | 549 |
| Currents | 28% | 18% | 45 MB | 528 |
| Murmuration | 29% | 18% | 46 MB | 534 |
| Vortex | 29% | 19% | 46 MB | 524 |

Panel vitals is uneven: its three samples were 4%, 37% and 21%, as it reads the
TV in bursts. One of Incense's three was 60%, the others 26%.

Not measured: Picture frame and Home Assistant: Data Display, which need pictures or Home
Assistant entities, and Video, which needs webOS 10.

## Changes

| Date | TV | Screen saver | Change | Before | After |
| --- | --- | --- | --- | ---: | ---: |
| 23 December 2026 | B8 | Tesseract | Its geometry moved to the graphics chip, and 60 frames a second instead of 30 | 95% | 7% |
| 23 December 2026 | B8 | Clock | The colon fades in ten steps a second, not on every frame | 7% | 2% |
| 23 December 2026 | B8 | Home Assistant: Ambient | As for Clock | 8% | 2% |

For these two clocks the TV's own drawing fell too, from 19% and 20% to 4%, as
the TV no longer redraws the whole picture 60 times a second for the colon.

## How to measure

1. Open the screen saver with **Preview on TV** on the Screensaver tab, and
   leave it 9 seconds to settle. Some use far more while they start: Bokeh
   reads 44% in its first seconds and 7% after.
2. Take three samples of 4 seconds and use the middle one. A preview closes
   after 30 seconds.
3. For the screen saver, add fields 14 and 15 of `/proc/<pid>/stat` at the
   start and end of a sample. A tick is a hundredth of a second, so the ticks
   used divided by the seconds is the share of one core.
   [Writing a screen saver](WRITING-SCREENSAVERS.md#making-it-a-good-one) has a
   command for it. `surface-manager` is read the same way.
4. The graphics chip's count is the `mali` lines of `/proc/interrupts`.

A TV with another processor gives other figures, so compare only within one TV.

# Home and the bars

Use [Alternative View](../dashboard/home.md#home-customisation) and the three bars as references for controls on the TV. The [Home performance baseline](performance.md) covers opening and idling on older hardware.

## Colour and focus

Graphite is the default across Home and the bars. See the [Glasshouse design language](design-language.md) for the shared palette. The bars share a gradient from `#303236` through `#111214` to `#18191b`. Use `#232528` for neutral input and device tiles. Blue-grey is an optional cooler version of the same surfaces. The volume and Brightness displays are flat, in the middle of each gradient: `#222224` and `#1b242e`. Both use the Home layout's `surfaceTone` setting, chosen on the [Appearance tab](../dashboard/appearance.md).

With **Transparency** on, the three docks use 38% opacity and neutral tiles use 72%. The Settings drawer uses 72% with solid controls. Apply transparency to backgrounds only. Keep focus, artwork and device states legible over a bright picture.

Keep artwork in its original colours. Frame it with a light ring. A selected text tile can use a near-white fill with dark text. Check the second line, icons and progress bars against that fill. On older TVs, a box shadow follows rounded corners where an outline can look square.

Keep the user's accent and tile highlight separate from the background choice. Amber belongs to the optional Warm preset or a meaningful state such as a light being on. Pair state colours with words or icons.

## Layout and motion

Keep icon, title and detail lines aligned along a row. Reserve space for missing details. Check long translations, hidden labels, custom icon shapes and the edge of the visible row. The TV draws at 1920 × 1080. In Alternative View, app labels use 20 px type with a 24 px line height and a 6 px gap below the icon.

Move the row with a transform. Keep the dock still and avoid animating gradients or shadows during navigation. Check rapid wheel movement in both directions and Smooth scrolling switched off.

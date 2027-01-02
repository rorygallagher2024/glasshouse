# Glasshouse design language

Glasshouse uses white, black and graphite. Use size, weight and spacing to show which information matters most. Save colour for a state, artwork or a choice the owner has made. There is no default accent hue.

## Dashboard

Use the theme variables in `server/assets/ui/ui.css`. The `--w` steps are white on dark surfaces and dark on light ones. Use `--w80` or stronger for links. Keep actions such as Connect neutral. Use green for an enabled toggle or positive status and `pill bad` for removal. Give a status an icon or a word as well as its colour.

Use Manrope for reading and Outfit for large display text. Onest supplies missing Cyrillic glyphs. Keep body text, links and tags at least 14 px. The existing 12.5 px uppercase labels and buttons are exceptions. Check text contrast against the actual background in both themes and meet at least 4.5:1.

See [Dashboard design](dashboard-design.md) for the component reference and examples. Reuse the surrounding rows, controls and dividers. Keep each label close to its control and check long translations at phone width.

## TV

Use graphite for Home and the bars. The bar gradient runs from `#303236` through `#111214` to `#18191b`. Neutral device tiles use `#232528`. Blue-grey and Black are optional surface colours. In Black, surfaces are `#000`, always solid, and the selected item has an outline, not a fill. Keep the owner's accent and tile highlight independent of it. Amber belongs to a chosen preset or a meaningful state such as a light being on.

Keep artwork in its own colours. Give focused artwork a light ring that follows its corners. Check icons and secondary text when focus changes the fill. Align titles across a row even when some details are missing.

Check focus from the sofa with the remote and pointer. Move rows with transforms and keep shadows and gradients still during scrolling. See [Home and the bars](home-design.md) for sizing and motion examples.

## Screen savers

For clocks and readings, start with white on black. [Panel vitals](../dashboard/screen-savers.md#panel-vitals) keeps the numbers neutral and applies the chosen colour to small details. Declare `color` in `uses` and use `"__TVWEB_COLOR__"` in QML. Glasshouse already supplies the dim version at lower brightness.

Move the entire display, including labels and decorations. Generative artwork can cycle through colours. See [Screen saver design principles](SCREENSAVER-DESIGN.md) and [Writing a screen saver](WRITING-SCREENSAVERS.md).

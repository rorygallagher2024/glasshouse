<!--
Bug fixes, docs, translations, and hardware/webOS compatibility fixes are welcome directly.
For new features or large changes, open an issue or discussion and wait for maintainer feedback on scope before building it.
-->

## Summary

<!-- Plain-English summary of what changes for people using Glasshouse. -->

<!-- Link the relevant issue or discussion, including any agreement on scope for substantial features. -->

## Technical details

<!-- Optional for small changes. For substantial changes, mention additional background work,
dependencies, memory use or costs to owners who won't use the feature. Include measurements where relevant. -->

## Testing

<!-- TV model and webOS version tried, what was tested and seen, and what wasn't tested. -->

<!-- Dashboard controls and examples: https://github.com/rorygallagher2024/glasshouse/blob/main/docs/development/dashboard-design.md -->
<!-- If this PR changes anything visible on screen, attach screenshots here before marking it ready for review:
     - Web dashboard: dark theme, light theme, and phone width
     - TV app, Glasshouse Home, overlays, or TV screen: TV capture (scripts/tv.sh <tv-ip> capture out.jpg) or emulator screenshot -->

## Checklist

- [ ] Tried on a real TV (where applicable)
- [ ] Screenshots attached for any UI change (dark, light and phone width for web dashboard; TV capture or emulator for TV UI)
- [ ] `scripts/check-all.sh` passes
- [ ] New or changed strings are translated (`python3 scripts/check-strings.py --missing`)
- [ ] Relevant docs updated

# Glasshouse roadmap

Glasshouse aims to give owners more control over how their TV works and make everyday actions feel fast, even on older sets.

**These are ideas under consideration.** There are no promised features or delivery dates. The maintainer may change priorities, narrow an idea or drop it entirely.

Keeping Glasshouse lightweight matters more than completing this list. A shortcut that saves a second on one TV may cost another TV enough memory to reload a streaming app. Sometimes the best answer is a smaller change to an existing feature, an optional add-on or leaving things as they are.

**Thinking of contributing?** For a new feature or large change, [open an issue](https://github.com/rorygallagher2024/glasshouse/issues/new) or start a discussion and wait for maintainer feedback on the scope and approach. A roadmap entry doesn't guarantee a merge. See [What belongs in Glasshouse?](CONTRIBUTING.md#what-belongs-in-glasshouse).

## Current priorities

The emphasis is on making everyday tasks faster and more reliable, keeping Glasshouse lightweight and supporting older TVs. Improvements to existing features are particularly welcome.

### Performance and efficiency

* **Keep streaming apps in memory.** Measure how much memory Glasshouse uses at startup and after opening the dashboard. Check whether [streaming apps keep their place](development/performance.md#streaming-app-retention) after a visit to Home.
* **Speed up input changes behind a receiver.** Home already [opens other inputs without checking them first](development/performance.md#opening-an-input-from-home). Find a safe way to do the same where several devices share one input.
* **Make Home usable earlier.** After a [cold boot](https://github.com/rorygallagher2024/glasshouse/issues/2353), a list of apps and inputs works before the server on webOS 2 to 6 and with **Start on Glasshouse Home**. Find a safe way to offer it on webOS 7 and later without that option.
* **Reduce background work.** [Little is left to cut](development/performance.md#what-glasshouse-does-while-you-watch) while watching HDMI. Look at IPTV and Active Standby in the same way.

### Reliability and compatibility

* **Consistent startup and app exits.** Investigate where LG Home appears unexpectedly on wake, after closing an app or when a device disconnects. Return to the owner's chosen launcher or input where possible.
* **Catch regressions on older TVs.** Expand automated tests with examples from more webOS versions, including the TV app's layout and remote navigation on older browsers.

### Everyday usability

* **Simplify first use.** Help owners get from [installation](install.md) to their first task, such as choosing a Home screen or blocking ads. Look for settings that could be combined or replaced with sensible defaults.
* **Local search.** [Search on Home](dashboard/home/rows.md#search) finds films, series, and IPTV channels and programmes. Add apps, inputs and settings, and make it work from any launcher. Start with information already on the TV.

### Owner control

* **Devices behind a receiver.** Each has its own tile on Home and the input bar. Explore [grouping them by HDMI port](https://github.com/rorygallagher2024/glasshouse/issues/1420) on the input bar.
* **More from profiles.** Picture profiles can be applied by hand, at a time of day or from Home Assistant. Explore adding sound, such as headphones late at night, and applying a profile when a particular app or input opens.

### Extensibility

* **Help specialised features live independently.** Where several [add-ons](development/WRITING-ADDONS.md) need the same TV capability, explore a small, reusable API extension.

## How to tell whether a change helps

Extend the [performance baseline](development/performance.md) on the B8 and C2. Compare the same actions on the same TV and firmware, including stock webOS where there's a direct equivalent. Report cold starts and repeat visits separately.

Measure when the remote first works, how consistently focus moves and how long it takes to see a picture after switching channels or inputs. Check idle CPU, memory and whether background apps have to reload. Publish repeatable comparisons so owners can judge the trade-offs on hardware like theirs.

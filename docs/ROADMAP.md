# Glasshouse roadmap

Glasshouse aims to give owners more control over how their TV works and make everyday actions feel fast, even on older sets.

**These are ideas under consideration.** There are no promised features or delivery dates. The maintainer may change priorities, narrow an idea or drop it entirely.

Keeping Glasshouse lightweight matters more than completing this list. A shortcut that saves a second on one TV may cost another TV enough memory to reload a streaming app. Sometimes the best answer is a smaller change to an existing feature, an optional add-on or leaving things as they are.

**Thinking of contributing?** A roadmap entry doesn't guarantee that a pull request will be accepted. Before investing time in a substantial change, please discuss the approach and scope in an existing issue or [open a new one](https://github.com/rorygallagher2024/glasshouse/issues/new). Each proposal is reviewed on its own merits, including its impact on owners who won't use it. See the [contributing guide](CONTRIBUTING.md).

## Where to start

* **Speed up input changes.** Remove redundant queries and intermediate screens. Measure the delay before Glasshouse requests the switch separately from the wait for the first picture.
* **A small frame rate counter while playing.** The frame rate graph is there to look at and close. Explore a counter small enough to leave in a corner for a whole game, and what drawing it costs.
* **Make Home usable earlier.** After a [cold boot](https://github.com/rorygallagher2024/glasshouse/issues/2353), a list of apps and inputs works before the server on webOS 2 to 6 and with **Start on Glasshouse Home**. Find a safe way to offer it on webOS 7 and later without that option.
* **Reduce background work.** [Little is left to cut](development/performance.md#what-glasshouse-does-while-you-watch) while watching HDMI. Look at IPTV and Active Standby in the same way.

## More of the everyday TV experience

* **Consistent startup and app exits.** Investigate where LG Home appears unexpectedly on wake, after closing an app or when a device disconnects. Return to the owner's chosen launcher or input where possible.
* **One programme guide.** The TV's own channels are in the guide beside IPTV and radio. Next: play them in Glasshouse, and join a channel that comes both ways into one row.
* **Local search.** Find an app, input, channel, programme or setting from any launcher. Start with information already on the TV.
* **Devices behind a receiver.** Make [devices that share one HDMI input](https://github.com/rorygallagher2024/glasshouse/issues/1420) easier to identify and switch between.
* **More from profiles.** Picture profiles can be applied by hand, at a time of day or from Home Assistant. Explore adding sound, such as headphones late at night, and applying a profile when a particular app or input opens.

## How to tell whether a change helps

Extend the [performance baseline](development/performance.md) on the B8 and C2. Compare the same actions on the same TV and firmware, including stock webOS where there's a direct equivalent. Report cold starts and repeat visits separately.

Measure when the remote first works, how consistently focus moves and how long it takes to see a picture after switching channels or inputs. Check idle CPU, memory and whether background apps have to reload. Publish repeatable comparisons so owners can judge the trade-offs on hardware like theirs.

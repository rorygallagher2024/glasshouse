# Glasshouse roadmap

Glasshouse aims to give owners more control over how their TV works and make everyday actions feel fast, even on older sets.

**These are ideas under consideration.** There are no promised features or delivery dates. The maintainer may change priorities, narrow an idea or drop it entirely.

Keeping Glasshouse lightweight matters more than completing this list. A shortcut that saves a second on one TV may cost another TV enough memory to reload a streaming app. Sometimes the best answer is a smaller change to an existing feature, an optional add-on or leaving things as they are.

**Thinking of contributing?** A roadmap entry doesn't guarantee that a pull request will be accepted. Before investing time in a substantial change, please discuss the approach and scope in an existing issue or [open a new one](https://github.com/rorygallagher2024/glasshouse/issues/new). Each proposal is reviewed on its own merits, including its impact on owners who won't use it. See the [contributing guide](CONTRIBUTING.md).

## Where to start

* **Smoother controls.** Start with Glasshouse Settings and the Input Bar. Try moving the highlight without rebuilding the settings list. Compare sustained scrolling with Glasshouse Bar on older TVs.
* **Switch between apps and inputs.** Start with a [Back to… tile](https://github.com/rorygallagher2024/glasshouse/issues/1829) that names the previous destination. Explore a remote shortcut to jump straight back and a recent apps, inputs and IPTV channels list that works with any launcher.
* **Personalise Glasshouse Settings.** Let owners choose and order the controls they use most. Explore shortcuts that depend on what's playing, such as motion controls during a film or signal information while gaming.

## Startup and efficiency

* **Make Home usable earlier.** After a [cold boot](https://github.com/rorygallagher2024/glasshouse/issues/2353), could a saved list of apps and inputs accept remote commands while the server starts? Check which TVs can launch a selection safely at that point.
* **Keep frequently used controls ready.** Measure the memory cost of preloading Home and each bar. Find out when releasing a rarely used view helps a streaming app stay in memory.
* **Reduce background work.** Look for polling, timers, animations and disk writes that can stop while watching HDMI, streaming, playing IPTV or in Active Standby.
* **Speed up input changes.** Remove redundant queries and intermediate screens. Measure the delay before Glasshouse requests the switch separately from the wait for the first picture.

## More of the everyday TV experience

* **Consistent startup and app exits.** Investigate where LG Home appears unexpectedly on wake, after closing an app or when a device disconnects. Return to the owner's chosen launcher or input where possible.
* **Notifications.** Quiet hours and a list of recent messages cover Home Assistant's. Explore [consistent styling](https://github.com/rorygallagher2024/glasshouse/issues/1635) and quiet hours for LG's own messages. Keep important safety and panel care warnings visible.
* **One programme guide.** Explore browsing tuner channels, IPTV and radio together, with shared favourites, channel controls and programme information.
* **Local search.** Find an app, input, channel, programme or setting from any launcher. Start with information already on the TV.
* **HDMI devices and gaming.** Make connected devices easier to identify and switch between, including [devices behind a receiver](https://github.com/rorygallagher2024/glasshouse/issues/1420). Explore a compact game bar for signal details and commonly used game settings.
* **Picture and sound profiles.** Recall a group of settings with one button, or apply it when opening a particular app or input. A late-night profile might lower panel brightness and switch to headphones.

## How to tell whether a change helps

Extend the [performance baseline](development/performance.md) on the B8 and C2. Compare the same actions on the same TV and firmware, including stock webOS where there's a direct equivalent. Report cold starts and repeat visits separately.

Measure when the remote first works, how consistently focus moves and how long it takes to see a picture after switching channels or inputs. Check idle CPU, memory and whether background apps have to reload. Publish repeatable comparisons so owners can judge the trade-offs on hardware like theirs.

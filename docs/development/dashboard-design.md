# Dashboard design

Start with the decision the owner needs to make. For a soundbar, show which one is connected and how to change it. Show the address field during setup and the sound controls once it answers. Put troubleshooting details behind a disclosure.

## Try the controls

Run `npm run emulate` and open **Dashboard components** at the address it prints. Switch themes, try the controls and expand **Show markup** under any example. These examples use the dashboard stylesheet. They make no requests to a TV.

Use the same classes in [ui.html](https://github.com/rorygallagher2024/glasshouse/blob/main/server/assets/ui.html). The examples use plain English for readability. [Translate](../STRINGS.md) labels, errors and changing values in the dashboard.

[Dark theme](../screenshots/components-dark.webp) · [Light theme](../screenshots/components-light.webp) · [Phone width](../screenshots/components-phone.webp)

## Choose a control

| What the owner sees | Use | Example |
| --- | --- | --- |
| An action that runs once | `button.pill.idle` | Connect, Sign in, Finish, Refresh |
| A setting with two states | `button.pill.pill-toggle` | On in green, Off in neutral |
| A reading | `span.pill` with a word | Connected in green, Offline in neutral |
| A choice of several values | A labelled `select.pill-sel` | Guide layout |
| A continuous value | A labelled range inside `vol-wrap` with a visible output | Brightness |
| A value to type | A labelled input inside `.home-info-input` | IP address |
| A destructive action | `button.pill.bad` | Remove a pairing |

Use `updateToggle` from `ui/format.js` to keep the label, colour and switch position together. Set `aria-pressed` from the same value and give the button a stable accessible name. Show the confirmed state after a write. A green Connect button looks as though the device is already connected.

## Build a section

* Use `pv-sec` for a section title and `prot-table` for its rows. Within each `prot-row`, put `prot-title` and optional `prot-desc` in `prot-main`, then the control in `prot-status`. Use `details.pv-d` for optional steps.
* A `prot-table` in any tab becomes two columns on a wide page, and a row left on its own keeps its control in the first column, so every control stays beside its label. `check-dashboards.js` fails if one ends up further than 700px from the start of its row.
* Keep the shared control dimensions. A standard pill is 32 px high and a text field is at least 44 px high. Let wide controls wrap below their label. Avoid local overrides that make one tab's buttons a different height.
* Follow the [design language](design-language.md#dashboard). Use Manrope for reading and Outfit for headings. Keep text, links and tags at least 14 px, with the existing 12.5 px uppercase buttons and labels as exceptions. Use `--w80` or stronger for links. Measure 4.5:1 contrast against the rendered background in both themes.
* Explain a cloud requirement **before** connection. Say what leaves the TV, what stays local and how to stop later contact. Use a visible `pv-note` for a consequence that affects the decision.
* Give immediate feedback. Keep typed values after an error. Use a status region for progress. A disabled action needs a visible reason.
* Load expensive details on demand. Stop live updates when hidden, reuse pending reads and avoid background polling for unconfigured features. Keep motion brief and respect reduced motion.

## Show an error

Every failure uses the same box: a red line on the left, the text in the normal colour. Never write an error as plain or coloured text.

| Where it failed | Use |
| --- | --- |
| A line that also shows progress, such as "Installing…" | `noteError(el, reason, title)` |
| A card or list drawn as HTML | `errorBox(reason, title)` |
| A field in a form | An empty `err-note` with `role="alert"` under the field, named in its `aria-describedby` |
| A control with no room beside it, such as the remote | `showErr(reason)`, the banner at the top |

* **Put it where the owner pressed.** An install that fails shows its error on that card, not at the end of the list.
* **Say what did not happen, then why.** The title is "Burn-in check was not installed." and the reason follows it. Leave the title out when the reason already says both.
* **Say what to do next** when there is something the owner can do, such as switching the TV on or checking an address.
* **Keep it until it is out of date.** Clear it when the owner tries again, not on a timer.
* **Keep red for failures.** Something to be careful of is a `pv-note warn`. Something switched off or not set up yet is ordinary text.

Both helpers are in `ui/format.js`. They escape the text and start it with a capital. `test/test-error-box.js` fails when a file writes `e.message` straight into the page.

## Before opening a pull request

Check keyboard focus and long translations at phone width. Try loading, empty, connected and failure states, including a retry. Compare neighbouring controls in both themes. Include [screenshots and testing results](../CONTRIBUTING.md#rules-for-a-pull-request) showing the changed flow.

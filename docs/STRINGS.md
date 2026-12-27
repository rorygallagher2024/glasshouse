# Strings

Text shown on the dashboards is written in English where it is used, with a key
next to it. A translation is a file that maps the same keys to another language.
English needs no file, so reading the markup or the script shows the real words.

`scripts/check-strings.py` enforces what follows, and runs in CI.

## Adding a string

In markup, key the element that holds the text, and nothing but the text:

```html
<div class="prot-title" data-t="server.checkDaily">Check daily</div>
<button data-t="server.checkNow">Check now</button>
```

An attribute takes `data-t-` and its name, with the English in the attribute:

```html
<div role="group" aria-label="Theme" data-t-aria-label="theme">
```

`title`, `aria-label` and `placeholder` are covered.

In the page's script, call `t()` with a literal key and literal English, one
literal however long rather than pieces joined with `+`. Values go in through
named placeholders:

```js
t('server.install', 'Install v{version}', { version: v })
```

## Keys

Lowercase words joined by dots, camelCase within a word:
`server.tvUpdates.block.desc`. Start with the tab or page (`server.`, `adv.`),
or `common.` for words used across it such as `common.on`.

One key, one English text. Where the same words appear in several places, such
as a description on both dashboards, use the same key, so the check notices when
one copy is edited and the others are not. Different wording needs a different
key.

## Rules

- **Whole sentences.** Never build a sentence from pieces such as
  `n + t('x', ' of ') + total`. Other languages order words differently. Put the
  sentence in one string with placeholders: `'{n} of {total} on'`.
- **Never translate a value.** Anything compared with what the TV reports, sent
  to the server or the TV, or used as a state stays in English. Only what is
  shown goes through `t()`. Keep state in a variable or `dataset`, never read it
  back from displayed text.
- **Script-owned text is keyed in the script.** An element whose text the script
  sets gets no `data-t`, and holds a placeholder such as `&mdash;` in the
  markup until the script fills it.
- **No local variable named `t`** in a page that loads `/assets/i18n.js`. It
  would hide `t()` in that function.

## Counts

Many languages need more than two forms of a word after a number: in Polish it
is 1 kanał, 2 kanały and 5 kanałów. A translation of a string with `{n}` can
hold the other forms beside `text`, and the one for the number is shown:

```json
"home.tv.channels": { "text": "{n} kanałów", "few": "{n} kanały", "one": "{n} kanał", "from": "{n} channels" }
```

| Language | Forms, with the numbers each is for | `text` is for |
|---|---|---|
| Polish | `one` 1, `few` 2 to 4, 22 to 24, 32 to 34 and so on | 0, 5 to 21, 25 to 31 and so on |
| Czech | `one` 1, `few` 2 to 4 | 0, 5 and up |
| Russian, Serbian | `one` 1, 21, 31 and so on, `few` 2 to 4, 22 to 24 and so on | 0, 5 to 20, 25 to 30 and so on |
| Lithuanian | `one` 1, 21, 31 and so on, `few` 2 to 9, 22 to 29 and so on | 0, 10 to 20, 30 and so on |
| Arabic | `zero` 0, `one` 1, `two` 2, `few` 3 to 10, `many` 11 to 99, and the same after a hundred, such as 103 | 100 to 102, 200 to 202 and so on |

- Every form can be left out: `text` is shown in its place. So a translation
  with `text` alone works as it always has, and forms can be added a few
  strings at a time.
- `text` is also shown for a number that is not whole, such as 1.5.
- Only `{n}` chooses the form. Another count in the same string does not.
- Each form keeps the placeholders of the English. One for a single number,
  such as `one` in Polish or `two` in Arabic, can leave `{n}` out and say it in
  words.
- Where the script has a string of its own for 1, such as `1 channel`, `one` of
  the other string is still used for 21 and 31 in Russian, Serbian and
  Lithuanian.

The rules are `pluralForm` in `server/assets/i18n.js` and `server/lib/say.js`,
and `PLURAL_FORMS` in `scripts/check-strings.py`.

## Messages from the server

Text the server sends a page - an error, a screen saver's name, an agreement's
description - is written with `msg()`, from `server/lib/say.js`:

```js
error: msg('srv.update.busy', 'an update is already running')
error: msg('srv.saver.stageFailed', 'could not stage the screen saver: {error}', { error: e.message })
```

The key and the English follow the rules for `t()`: both literal, the English
one literal rather than pieces joined with `+`.

`msg()` returns the English, so the server, Home Assistant, MQTT and the log
all carry on in English. When a page is in another language it says so on its
requests, and the server swaps the messages in its answer for their
translations, from the same file the page uses. Only fields a page shows are
changed - `error`, `label`, `detail` and the rest of `DISPLAY_FIELDS` in
`say.js` - and only strings `msg()` made, so a raw value that reads the same as
a message is left alone.

What reaches the TV without a page, such as a toast, is put in the TV's menu
language with `say.forLocale(text, clock.qtLocale())` before it is sent. So is
what the server writes into a page it stages on the TV, such as the Video screen
saver's messages.

Glasshouse Bar and the input bar are files on the TV that load no translation,
so the words they show come with the catalogue they read, as `text`, in the TV's
menu language. These are words a name from the TV can also be, such as Screen
Share, so they are looked up by key with `say.textForLocale(key, english,
locale)`, which takes a key and its English as `msg()` does but leaves them
unmarked, and a TV app called Screen Share keeps its name everywhere else.

Errors a page cannot cause, such as a malformed request, stay in English
without `msg()`. Names that come from the TV itself, such as its inputs, are
shown as the TV gives them.

## Converting part of a page

Key every piece of text in it, then add the element's id to `CONVERTED` in
`scripts/check-strings.py`. From then on, text added there without a key fails
the check.

## Adding a language

1. `./scripts/check-strings.py --template > server/assets/i18n/<lang>.json`
   writes every key with its English as `from` and an empty `text`.
2. Fill in `text`, keeping each `{placeholder}` as it is. Omit entries you
   have yet to translate. The checker rejects empty or whitespace-only text
   and counts it as missing. The TV and dashboard fall back to English for
   missing or blank translations.
3. Add the two-letter code to `LANGS` in `server/assets/i18n.js`, the
   language's name in its own words to `NAMES` there, and the file to `FILES`
   in `server/deploy.sh`. The Language list in the sidebar's Preferences is
   built from `LANGS` and `NAMES`. Where a region's language differs enough to
   need its own file, the code is in lowercase with the region, as `pt-br`, for
   the file and in `saver.json` too. Only that region's browsers follow it;
   those of other regions take the two-letter code, if there is one.
4. A language translated only in part goes in `PARTIAL` there too, with the
   pages it covers in full: `web` (the dashboard), `tv` (the TV app) and
   `home` (Glasshouse Home). Following the browser's language, it is used only
   on those pages, so none mixes it with English; elsewhere only once chosen,
   and the list marks it as partial. A language that covers every page leaves
   `PARTIAL`.
5. A language written right to left goes in `RTL` there. The web dashboard is
   then laid out right to left, with the D-pad kept as it is so its arrows
   point the way they move. The TV app, Glasshouse Home and the TV's setup page
   keep the left-to-right layout, as the remote's Left and Right move that way
   there, with each span of text kept in its own direction.

The page follows the browser's language. `?lang=es` picks one for testing.

## Keeping a translation current

Each entry records the English it was translated from. When the English changes,
the entry is **outdated**: the page shows the new English, not a translation of
the old words, and `./scripts/check-strings.py` lists it with the new English to
translate. Outdated entries never fail the check, so editing English is never
blocked on a translation. `--missing` lists strings a language has no entry for.

#!/usr/bin/env python3
"""
Check that every element the dashboard script reaches for actually exists.

q('x') returns null for an id that is not in the markup, and the next property
access throws. The render runs inside a try/catch, so nothing looks broken - the
page simply stops updating part way through, which is how a stale id left behind
after moving a block between tabs went unnoticed until two tabs vanished.

Two kinds of reference are fine and are not reported:

  * a guarded one - `if (q('x'))` or `q('x') && ...` - which is how the page
    reaches for something that is only on one kind of set.
  * an id built at runtime, from a template like id="row-${k}"; anything
    sharing that prefix could exist.

The page is also checked for an id used twice in the markup: getElementById
returns the first, so the second copy sits on screen empty while the script
fills the first.

A function declared twice is reported too, in this page's scripts and in the TV
app (dashboard.html): the later one quietly replaces the first everywhere.

    ./scripts/check-ui-ids.py [file]

The page is read with the scripts and stylesheet it loads from assets/ui/,
which the server puts back inline before serving it.

Exits non-zero if any id is reached for unguarded and never defined, or is
used twice in the markup, or a function is declared twice.
"""
import re, sys, pathlib

path = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else 'server/assets/ui.html')
page = path.read_text(encoding='utf-8')
parts = [(path, page)] + [(path.parent / rel, (path.parent / rel).read_text(encoding='utf-8'))
                          for rel in re.findall(r'"/assets/(ui/[\w-]+\.(?:js|css))"', page)]
src = '\n'.join(text for _, text in parts)

defined = set(re.findall(r'\bid="([^"$]+)"', src))
# id="row-${...}" - anything starting with that prefix may be built at runtime
dynamic = [m for m in re.findall(r'\bid="([^"$]*)\$\{', src) if m]

def is_dynamic(name):
    return any(name.startswith(p) for p in dynamic)

problems = []
for where, text in parts:
    for n, line in enumerate(text.split('\n'), 1):
        code = re.sub(r'//.*$', '', line)
        for m in re.finditer(r"""\bq\(\s*['"]([^'"]+)['"]\s*\)""", code):
            name = m.group(1)
            if name in defined or is_dynamic(name):
                continue
            # A name tested anywhere on the line guards every use of it there:
            # `if (q('x')) q('x').hidden = ...` is one statement, not two chances
            # to throw.
            pat = re.escape("q('%s')" % name) + r"\s*(?:\)|&&)"
            guarded = re.search(pat, code) is not None
            if not guarded:
                problems.append((where, n, name))

for where, n, name in problems:
    print('%s:%d: no element with id "%s"' % (where, n, name))

# An id used twice in the markup: getElementById returns the first, so a script
# fills one element while the other sits on screen empty. A page that renders a
# block into two places has to give each copy its own id.
seen, twice = set(), []
for n, line in enumerate(page.split('\n'), 1):
    for name in re.findall(r'\bid="([^"$]+)"', line):
        if name in seen and (n, name) not in twice:
            twice.append((n, name))
        seen.add(name)
for n, name in twice:
    print('%s:%d: id "%s" is used more than once' % (path, n, name))

# Two top-level functions with one name: the later one wins for every caller.
again = []
tv_app = path.parent / 'dashboard.html'
for group in (parts, [(tv_app, tv_app.read_text(encoding='utf-8'))] if tv_app.exists() else []):
    first = {}
    for where, text in group:
        for n, line in enumerate(text.split('\n'), 1):
            m = re.match(r'(?:async )?function\s+(\w+)\s*\(', line)
            if not m:
                continue
            if m.group(1) in first:
                again.append((where, n, m.group(1), first[m.group(1)]))
            else:
                first[m.group(1)] = '%s:%d' % (where, n)
for where, n, name, before in again:
    print('%s:%d: function "%s" is already declared at %s' % (where, n, name, before))

total = len(problems) + len(twice) + len(again)
print('%d defined, %d dynamic prefixes, %d unguarded and missing, %d used twice, %d functions declared twice'
      % (len(defined), len(dynamic), len(problems), len(twice), len(again)))
sys.exit(1 if total else 0)

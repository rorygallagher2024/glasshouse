#!/usr/bin/env python3
"""
Check the screen saver QML against the QtQuick version it declares.

qml-runner on the TV reports nothing at all for a file it cannot load - not on
stdout, not in the system log - so a QML mistake shows up as a screen saver
that simply never draws. These are the two mistakes that have actually shipped:

  * a property newer than the `import QtQuick x.y` line at the top, which makes
    the whole file fail to load. A B8 runs Qt 5.6 and a C2 runs Qt 5.12, but
    the import version is what decides availability, not the Qt build.
  * anchors on a direct child of a Row or Column, which QML refuses for the
    axis that the layout owns, so the item silently lands somewhere else.

It also checks each screen saver folder, as the server reads them
(docs/development/SCREENSAVER-DESIGN.md has the format): its saver.json
parses, is format 1 and has a name, a description and a version;
its main file is there; and every placeholder its QML uses is one it asks for
in uses. Web runtime savers use web/index.html as their main file. Glasshouse's
own, in server/assets/screensavers, also need Spanish and
the MIT license. The ones in server/screensavers are installed into the TV's
folder for added screen savers, as an example of one, so they are checked as
anyone's would be.

    ./scripts/check-screensavers.py                every folder in the repository
    ./scripts/check-screensavers.py my-saver/      a screen saver of your own
    ./scripts/check-screensavers.py a.qml b.qml    single QML files

A folder given by path is checked as one added on a TV would be.

Exits non-zero if anything is flagged.
"""
import json, re, sys, pathlib

# property -> QtQuick version that introduced it
SINCE = {
    'topPadding': (2, 6), 'bottomPadding': (2, 6),
    'leftPadding': (2, 6), 'rightPadding': (2, 6), 'padding': (2, 6),
    'advance': (2, 10), 'renderTypeQuality': (2, 15),
    'palette': (2, 13), 'containmentMask': (2, 11),
}
# anchors a Row or Column will not honour on its own children
BANNED = {
    'Column': ('left', 'right', 'horizontalCenter', 'fill', 'centerIn'),
    'Row':    ('top', 'bottom', 'verticalCenter', 'fill', 'centerIn'),
}

def check(path):
    src = path.read_text(encoding='utf-8')
    lines = src.splitlines()
    bad = []

    # Braces, ignoring those inside strings and comments. An unbalanced file
    # fails to load with no message at all, the same as any other QML mistake.
    # Strings first: a path like "file:///usr/share/fonts/x.ttf" contains //,
    # and stripping comments before strings would eat the rest of that line.
    stripped = re.sub(r'"(?:[^"\\\n]|\\.)*"', '""', src)
    stripped = re.sub(r"'(?:[^'\\\n]|\\.)*'", "''", stripped)
    stripped = re.sub(r'/\*.*?\*/', '', stripped, flags=re.S)
    stripped = re.sub(r'//[^\n]*', '', stripped)
    opens, closes = stripped.count('{'), stripped.count('}')
    if opens != closes:
        bad.append((0, 'unbalanced braces: %d open, %d close' % (opens, closes)))

    m = re.search(r'^\s*import\s+QtQuick\s+(\d+)\.(\d+)\s*$', src, re.M)
    if not m:
        bad.append((0, 'no plain "import QtQuick x.y" line found'))
        ver = (99, 99)
    else:
        ver = (int(m.group(1)), int(m.group(2)))

    # Track brace depth so a Row/Column's direct children can be told apart
    # from anything nested deeper inside them.
    depth = 0
    layouts = []          # (depth_of_body, kind)
    for n, line in enumerate(lines, 1):
        code = re.sub(r'//.*$', '', line)

        for prop, since in SINCE.items():
            if re.search(r'(^|[\s{;])' + prop + r'\s*:', code) and ver < since:
                bad.append((n, '%s needs QtQuick %d.%d, file imports %d.%d'
                            % (prop, since[0], since[1], ver[0], ver[1])))

        am = re.search(r'anchors\.(\w+)\s*:', code)
        if am and layouts:
            body_depth, kind = layouts[-1]
            # Depth at the anchor itself, not at the start of the line: an
            # element written on one line opens its own brace first, and
            # without this a legal `Item { Text { anchors... } }` reads the
            # same as a direct child.
            before = code[:am.start()]
            here = depth + before.count('{') - before.count('}')
            if here == body_depth + 1 and am.group(1) in BANNED[kind]:
                bad.append((n, 'anchors.%s on a direct child of %s is ignored'
                            % (am.group(1), kind)))

        start = re.match(r'\s*(Row|Column)\s*\{', code)
        opens = code.count('{')
        closes = code.count('}')
        if start and opens:
            layouts.append((depth + 1, start.group(1)))
        depth += opens - closes
        while layouts and depth < layouts[-1][0]:
            layouts.pop()

    return bad

SAVERS = pathlib.Path('server/assets/screensavers')
EXAMPLES = pathlib.Path('server/screensavers')
# "ha" has one placeholder per entity the saver declares, so it has none here.
USES = {'level': '__TVWEB_LEVEL__', 'stats': '__TVWEB_URL__', 'audio': '__TVWEB_AUDIO__', 'choice': '__TVWEB_CHOICE__', 'videos': '__TVWEB_VIDEOS__', 'home-weather': '__TVWEB_HOME_WEATHER__', 'video-busy': '__TVWEB_VIDEO_BUSY__', 'ha': '', 'ha-list': '__TVWEB_HA_LIST__', 'ha-all': '__TVWEB_HA_ALL__', 'color': '__TVWEB_COLOR__', 'art': '__TVWEB_ART__', 'news': '__TVWEB_NEWS__'}

def setting_allows(s, v):
    """Whether a setting can have this value, as server/lib/settingfields.js reads it."""
    if s['type'] == 'toggle':
        return isinstance(v, bool)
    if s['type'] == 'color':
        return isinstance(v, str) and bool(re.match(r'^#[0-9a-f]{6}\Z', v))
    if s['type'] == 'select':
        return isinstance(v, str) and any(o['value'] == v for o in s['options'])
    if s['type'] == 'multiselect':
        values = [o['value'] for o in s['options']]
        return isinstance(v, list) and all(x in values for x in v) and all(v.count(x) == 1 for x in v)
    if not is_number(v) or v < s.get('min', v) or v > s.get('max', v):
        return False
    steps = (v - s.get('min', 0)) / s['step'] if s.get('step') else 0
    return abs(steps - round(steps)) < 1e-9

def is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)

def is_name(v):
    return isinstance(v, str) and bool(v.strip()) or isinstance(v, dict) and isinstance(v.get('en'), str) and bool(v['en'].strip())

def setting_problem(s):
    """What is wrong with one of saver.json's settings, or None."""
    if not isinstance(s, dict) or not re.match(r'^[A-Za-z][A-Za-z0-9_.-]{0,63}\Z', str(s.get('key'))):
        return 'needs a key: a letter, then up to 63 letters, digits, _, . or -'
    if not is_name(s.get('label')) or any(k in s and not is_name(s[k]) for k in ('group', 'help')):
        return 'needs a label in English, and a group and help in English where it has them'
    if s.get('type') not in ('toggle', 'select', 'multiselect', 'number', 'color'):
        return 'needs a type of toggle, select, multiselect, number or color'
    if s['type'] in ('select', 'multiselect'):
        options = s.get('options')
        if not isinstance(options, list) or not 1 <= len(options) <= 64 or not all(
                isinstance(o, dict) and is_name(o.get('label', o.get('value'))) and
                isinstance(o.get('value'), str) and re.match(r'^[A-Za-z0-9_.-]{1,100}\Z', o['value']) for o in options):
            return 'needs 1 to 64 options, each with a value of letters, digits and . _ -, and a label in English'
        if len(set(o['value'] for o in options)) != len(options):
            return 'has two options with the same value'
    if s['type'] == 'number':
        if not all(is_number(s[k]) for k in ('min', 'max', 'step') if k in s) or s.get('step', 1) <= 0:
            return 'needs numbers for min, max and step, and a step above 0'
        if 'min' in s and 'max' in s and s['min'] > s['max']:
            return 'has a min above its max'
        if 'slider' in s and (s['slider'] is not True or 'min' not in s or 'max' not in s or s['max'] - s['min'] < s.get('step', 1)):
            return 'needs a min and a max at least a step apart to be a slider'
        if not isinstance(s.get('unit', ''), str) or len(s.get('unit', '')) > 8:
            return 'has a unit over 8 characters'
    if 'default' in s and not setting_allows(s, s['default']):
        return 'needs a default it allows'
    return None

def check_settings(m, check_text):
    """Problems with saver.json's settings, and the options' values for them."""
    settings = m['settings']
    choices = m.get('choices')
    if not isinstance(choices, dict) or not isinstance(choices.get('options'), list):
        return ['saver.json: settings needs choices']
    if not isinstance(settings, list) or not 1 <= len(settings) <= 30:
        return ['saver.json: settings is a list of 1 to 30']
    bad = []
    for i, s in enumerate(settings):
        wrong = setting_problem(s)
        if wrong:
            bad.append('saver.json: settings[%d] %s' % (i, wrong))
            continue
        for field in ('label', 'group', 'help'):
            check_text('settings[%d].%s' % (i, field), s.get(field))
        for o in s.get('options', []) if s['type'] in ('select', 'multiselect') else []:
            check_text('settings[%d].options.%s' % (i, o['value']), o.get('label'))
    if bad:
        return bad
    known = {s['key']: s for s in settings}
    if len(known) != len(settings):
        bad.append('saver.json: two settings have the same key')
    for o in choices['options']:
        start = o.get('settings', {}) if isinstance(o, dict) else {}
        if not isinstance(start, dict):
            bad.append('saver.json: option "%s": settings maps keys to values' % o.get('id'))
            continue
        for k, v in start.items():
            if k not in known or not setting_allows(known[k], v):
                bad.append('saver.json: option "%s": %s cannot be %s' % (o.get('id'), k, json.dumps(v)))
    return bad

def check_folder(d, own):
    """Problems with one saver folder's saver.json, and its main QML file."""
    bad = []
    if not re.match(r'^[a-z0-9][a-z0-9-]{0,31}$', d.name):
        bad.append('folder name can only have lowercase letters, digits and -, starting with a letter or digit, up to 32 characters')
    try:
        m = json.loads((d / 'saver.json').read_text(encoding='utf-8'))
    except Exception as e:
        return ['saver.json: %s' % e], []
    if not isinstance(m, dict):
        return ['saver.json is not an object'], []
    if m.get('manifest') != 1:
        bad.append('saver.json: manifest must be 1')
    def check_text(field, value):
        if isinstance(value, dict):
            for lang, text in value.items():
                if not isinstance(text, str) or not text.strip():
                    bad.append('saver.json: %s.%s needs non-blank text' % (field, lang))
        elif isinstance(value, str) and not value.strip():
            bad.append('saver.json: %s needs non-blank text' % field)

    choices = m.get('choices')
    if isinstance(choices, dict):
        check_text('choices.label', choices.get('label'))
        options = choices.get('options')
        if isinstance(options, list):
            for i, option in enumerate(options):
                if isinstance(option, dict):
                    check_text('choices.options[%d].name' % i, option.get('name'))
    page = m.get('previewPage')
    if page is not None:
        if not isinstance(page, str) or not re.match(r'^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.html\Z', page) or not (d / page).is_file():
            bad.append('saver.json: previewPage must name an .html file in the folder')
        elif 'settings' not in m:
            bad.append('saver.json: previewPage is shown beside settings, and there are none')
    if 'settings' in m:
        bad += check_settings(m, check_text)
    for field in ('name', 'description'):
        check_text(field, m.get(field))
        v = m.get(field)
        if own and not (isinstance(v, dict) and v.get('en') and v.get('es')):
            bad.append('saver.json: %s needs en and es' % field)
        elif not (isinstance(v, str) and v) and not (isinstance(v, dict) and v.get('en')):
            bad.append('saver.json: %s needs English' % field)
    if not isinstance(m.get('version'), str) or not m.get('version'):
        bad.append('saver.json: version missing')
    if own and m.get('license') != 'MIT':
        bad.append('saver.json: Glasshouse\'s own screen savers are MIT')
    for use in ('stats', 'audio', 'art', 'news'):
        if not own and use in m.get('uses', []):
            bad.append('saver.json: only Glasshouse\'s own screen savers are given ' + use)
    entities = m.get('entities')
    if entities is not None:
        if not isinstance(entities, dict) or not entities or len(entities) > 24:
            bad.append('saver.json: entities maps short names to Home Assistant entity ids, up to 24 of them')
        else:
            for name, eid in entities.items():
                if not re.match(r'^[a-z][a-z0-9_]{0,31}$', str(name)):
                    bad.append('saver.json: entity name "%s" can only have lowercase letters, digits and _, starting with a letter' % name)
                # Blank leaves the slot for the owner to fill in on the Screensaver tab.
                if not isinstance(eid, str) or (eid != '' and not re.match(r'^[a-z0-9_]+\.[a-z0-9_]+$', eid)):
                    bad.append('saver.json: entity "%s" is not a Home Assistant entity id, such as sensor.outdoor_temperature, or blank' % name)
    uses_list = m.get('uses', [])
    if ('ha' in uses_list or 'ha-all' in uses_list) != bool(entities):
        bad.append('saver.json: entities and "ha" or "ha-all" in uses go together')
    entity_list = m.get('entityList')
    if entity_list is not None:
        if not isinstance(entity_list, dict):
            bad.append('saver.json: entityList must be an object with min and max')
        else:
            emin = entity_list.get('min', 1)
            emax = entity_list.get('max', 100)
            if not isinstance(emin, int) or not isinstance(emax, int) or emin < 1 or emax > 100 or emax < emin:
                bad.append('saver.json: entityList needs min/max between 1 and 100 with max >= min')
    if ('ha-list' in m.get('uses', [])) != (entity_list is not None):
        bad.append('saver.json: entityList and "ha-list" in uses go together')
    if 'id' in m:
        bad.append('saver.json: no id - the folder name is the id')
    runtime = m.get('runtime', 'qml')
    if runtime not in ('qml', 'web'):
        bad.append('saver.json: runtime must be qml or web')
    main = m.get('main', 'web/index.html' if runtime == 'web' else 'main.qml')
    if runtime == 'web' and main != 'web/index.html':
        bad.append('saver.json: web runtime main must be web/index.html')
    if runtime == 'qml' and not re.match(r'^[\w.-]+\.qml$', str(main)):
        bad.append('saver.json: qml runtime main must be a .qml file')
    uses = m.get('uses', [])
    for u in uses:
        if u not in USES:
            bad.append('saver.json: unknown use "%s"' % u)
    main_path = d / main
    if not main_path.is_file():
        return bad + ['%s missing' % main], []
    src = main_path.read_text(encoding='utf-8')
    for u, ph in USES.items():
        if ph and ph in src and u not in uses:
            bad.append('%s uses %s without "%s" in uses' % (main, ph, u))
    # __TVWEB_HA_<name>__ for each entity the saver declares, and no other.
    for name in sorted(set(re.findall(r'__TVWEB_HA_([a-z0-9_]*)__', src))):
        if not entities or name not in entities:
            bad.append('%s uses __TVWEB_HA_%s__, which saver.json does not name under entities' % (main, name))
    # Every QML file in it, as the TV checks them all.
    return bad, sorted(p for p in d.rglob('*.qml') if p.is_file())

args = [pathlib.Path(a) for a in sys.argv[1:]]
files = []
fails = 0
for a in args:
    if a.is_dir():
        if not (a / 'saver.json').is_file():
            fails += 1
            print('%s: no saver.json - not a screen saver folder' % a)
            continue
        problems, qmls = check_folder(a if a.name else a.resolve(), False)
        if problems:
            fails += 1
            for msg in problems:
                print('%s: %s' % (a, msg))
        files += qmls
    else:
        files.append(a)
if not args:
    shown = lambda root: sorted(p for p in root.iterdir() if p.is_dir() and not p.name.startswith('.'))
    folders = [(d, True) for d in shown(SAVERS)]
    if EXAMPLES.is_dir():
        folders += [(d, False) for d in shown(EXAMPLES)]
    for d, own in folders:
        problems, qmls = check_folder(d, own)
        if problems:
            fails += 1
            for msg in problems:
                print('%s: %s' % (d, msg))
        files += qmls
    stray = sorted(p for p in SAVERS.iterdir() if p.is_file())
    for p in stray:
        fails += 1
        print('%s: belongs in a saver\'s own folder' % p)

for f in files:
    problems = check(f)
    if problems:
        fails += 1
        for n, msg in problems:
            print('%s:%d: %s' % (f, n, msg))
    else:
        print('%s: ok' % f)

sys.exit(1 if fails else 0)

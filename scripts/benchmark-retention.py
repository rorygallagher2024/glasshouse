#!/usr/bin/env python3
"""Check whether an app's process survives a visit to standalone Glasshouse Home."""
import argparse
import json
import re
import shlex
import subprocess
import sys
import time

HOME = 'com.tvweb.home'


def process_id(running, app):
    matches = [a for a in running if a['id'] == app]
    if not matches:
        return None
    if len(matches) != 1:
        raise ValueError('Multiple instances of the app')
    entry = matches[0]
    field = 'webprocessid' if entry.get('appType') == 'web' else 'processid'
    pid = str(entry.get(field) or '')
    if not re.fullmatch('[1-9][0-9]*', pid):
        raise ValueError('No usable ' + field)
    if any(a['id'] != app and str(a.get(field)) == pid for a in running):
        raise ValueError('Shared process')
    return pid


def visibility(log, app, since):
    start = None
    for line in log.splitlines():
        m = re.search(r'\[([0-9.]+)\].*?\b(NL_APP_LAUNCH_BEGIN|NL_VSC)\s+(\{.*\})', line)
        if not m or float(m[1]) < since:
            continue
        event = json.loads(m[3])
        if event.get('app_id') != app:
            continue
        if m[2] == 'NL_APP_LAUNCH_BEGIN':
            if start is not None:
                return None
            start = float(m[1])
        elif start is not None and event.get('visible') is True:
            return round((float(m[1]) - start) * 1000, 2)
    return None


def outcome(before, away, after):
    if not before or not after:
        return 'unknown'
    if before != after:
        return 'replaced'
    if away != before:
        return 'unknown'
    return 'retained'


class TV:
    def __init__(self, target):
        self.target = target

    def ssh(self, cmd, terminal=False):
        args = ['ssh', '-tt' if terminal else '-T', '-o', 'BatchMode=yes', '-o', 'LogLevel=ERROR',
                '-o', 'ConnectTimeout=8', '--', self.target, cmd]
        return subprocess.check_output(args, timeout=15, text=True, stdin=subprocess.DEVNULL)

    def manager(self, method, **data):
        command = 'luna-send -n 1 luna://com.webos.applicationManager/' + method
        reply = json.loads(self.ssh(command + ' ' + shlex.quote(json.dumps(data)), True))
        if not reply.get('returnValue'):
            raise ValueError('TV refused ' + method)
        return reply

    def expect(self, app):
        if self.manager('getForegroundAppInfo').get('appId') != app:
            raise ValueError('Expected ' + app + ' in front')

    def process(self, app):
        running = self.manager('running')['running']
        pid = process_id(running, app)
        if not pid:
            return None
        # A recycled PID has a different start time in field 22 of /proc/PID/stat.
        raw = self.ssh('cat /proc/{0}/stat; grep "^Pss:" /proc/{0}/smaps_rollup 2>/dev/null || :'.format(pid))
        lines = raw.splitlines()
        start = int(lines[0].rsplit(')', 1)[1].split()[19])
        pss = int(lines[1].split()[1]) if len(lines) > 1 else None
        return (pid, start), pss

    def open(self, app):
        since = float(self.ssh('cat /proc/uptime').split()[0])
        self.manager('launch', id=app)
        time.sleep(5)
        self.expect(app)
        log = self.ssh("grep -E 'NL_APP_LAUNCH_BEGIN|NL_VSC' /var/log/messages | tail -100")
        return visibility(log, app, since)


def measure(tv, app, reset):
    tv.expect(app)
    initial = tv.process(app)
    if not initial:
        raise ValueError('No initial app process')
    old_home = tv.process(HOME)
    if reset:
        if old_home:
            tv.manager('closeByAppId', id=HOME)
        time.sleep(6)
    tv.expect(app)
    home = tv.process(HOME)
    if reset and old_home and home and old_home[0] == home[0]:
        raise ValueError('Home did not close')
    before = tv.process(app)
    if not before or before[0] != initial[0]:
        raise ValueError('App changed during preparation')
    home_ms = tv.open(HOME)
    away = tv.process(app)
    tv.expect(HOME)
    back_ms = tv.open(app)
    after = tv.process(app)
    return {
        'app': app, 'reset_home': reset, 'home_running_before': bool(home),
        'home_pss_kib': home[1] if home else None,
        'app_pss_kib': [s[1] if s else None for s in (before, away, after)],
        'home_visible_ms': home_ms, 'app_visible_ms': back_ms,
        'process': outcome(before[0], away and away[0], after and after[0]),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('target', help='SSH target, e.g. root@tv')
    parser.add_argument('app', help='ID of the app already in front')
    parser.add_argument('--reset-home', action='store_true',
                        help='Close standalone Home in the background and wait six seconds before testing')
    args = parser.parse_args()
    if args.app == HOME or not re.fullmatch('[a-zA-Z0-9._-]+', args.app):
        parser.error('Expected a streaming app ID')
    try:
        print(json.dumps(measure(TV(args.target), args.app, args.reset_home)))
    except (ValueError, OSError, KeyError, IndexError, subprocess.SubprocessError) as error:
        sys.exit('Incomplete trial. Check the foreground app and TV. ' + str(error))


if __name__ == '__main__':
    main()

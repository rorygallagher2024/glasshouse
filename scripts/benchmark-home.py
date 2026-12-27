#!/usr/bin/env python3
"""Measure one selected launcher from a computer. See docs/development/performance.md."""
import argparse
import json
import re
import shlex
import statistics
import subprocess
import sys
import time

DASHBOARD = 'com.tvweb.dashboard'
PACKAGED = 'io.github.rorygallagher2024.lg-webos-dashboard'
HOME = 'com.tvweb.home'
LG_HOME = 'com.webos.app.home'


def launch_time(lines, app, since):
    """Pair only this cycle's launch and visible event. Reject ambiguous samples."""
    start = end = None
    for line in lines.splitlines():
        match = re.search(r'\[([0-9.]+)\].*?\b(NL_APP_LAUNCH_BEGIN|NL_VSC)\s+(\{.*\})', line)
        if not match or float(match[1]) < since:
            continue
        event = json.loads(match[3])
        if event.get('app_id') != app:
            continue
        if match[2] == 'NL_APP_LAUNCH_BEGIN':
            if start is not None:
                raise ValueError('Repeated launch. Check for a fallback and repeat the run.')
            start = float(match[1])
        elif event.get('visible') is False and end is not None:
            raise ValueError('Home was hidden during the sample.')
        elif event.get('visible') is True and start is not None and end is None:
            end = float(match[1])
    if start is None or end is None or end < start:
        raise ValueError('No matching launch and visibility pair. Check the Home app ID and TV log.')
    return (end - start) * 1000


def idle_samples(output):
    lines = iter(output.splitlines())
    cores, ticks = map(int, next(lines).split())
    samples = []
    for _ in range(4):
        uptime, pid = next(lines).split()
        cpu = list(map(int, next(lines).split()[1:]))
        busy = sum(cpu[:3] + cpu[5:8])
        process = next(lines).split()
        server = int(process[13]) + int(process[14])
        rss = int(next(lines).split()[1]) / 1024
        if samples and pid != samples[-1][0]:
            raise ValueError('Server restarted during sampling.')
        samples.append((pid, float(uptime), busy, server, rss))

    rows = []
    for previous, current in zip(samples, samples[1:]):
        capacity = (current[1] - previous[1]) * cores * ticks
        if capacity <= 0 or any(current[i] < previous[i] for i in (2, 3)):
            raise ValueError('Invalid CPU counters.')
        rows.append([(current[i] - previous[i]) * 100 / capacity for i in (2, 3)] + [current[4]])
    return rows


# Open the log before the pipeline so tail cannot hide a failure to open it.
EVENTS = "{ grep -E 'NL_APP_LAUNCH_BEGIN|NL_VSC' | tail -100; } < /var/log/messages"


# One SSH session for the four snapshots keeps connection setup out of the intervals.
SAMPLE = """
set -e
echo "$(grep -c '^processor' /proc/cpuinfo) $(getconf CLK_TCK)"
for i in 0 1 2 3; do
  if [ "$i" != 0 ]; then sleep 10; fi
  pid=$(cat /var/run/tvweb.pid)
  echo "$(cut -d ' ' -f 1 /proc/uptime) $pid"
  head -1 /proc/stat
  cat /proc/$pid/stat
  grep '^VmRSS:' /proc/$pid/status
done
"""


def summary(values):
    return {'median': round(statistics.median(values), 2),
            'range': [round(min(values), 2), round(max(values), 2)],
            'samples': [round(v, 2) for v in values]}


def measure(target, app, dashboard=DASHBOARD, idle_only=False):
    def ssh(command, tty=False):
        args = ['ssh', '-o', 'LogLevel=ERROR', '-tt' if tty else '-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8',
                '--', target, command]
        return subprocess.check_output(args, timeout=50, text=True, stdin=subprocess.DEVNULL)

    def manager(method, payload):
        command = 'luna-send -n 1 luna://com.webos.applicationManager/' + method
        reply = json.loads(ssh(command + ' ' + shlex.quote(json.dumps(payload)), tty=True))
        if not reply.get('returnValue'):
            raise ValueError('TV refused ' + method)
        return reply

    def check_front(expected):
        if manager('getForegroundAppInfo', {}).get('appId') != expected:
            raise ValueError('Expected ' + expected + ' in front. Check the TV and repeat.')

    def launch(target_app):
        manager('launch', {'id': target_app})
        time.sleep(3)  # The published baseline gives each app three seconds.
        check_front(target_app)

    check_front(app)
    if ssh('test ! -e /var/lib/tvweb/home-trace || echo tracing').strip():
        raise ValueError('Turn off the frame trace first.')
    times = []
    if idle_only:
        since = float(ssh('cat /proc/uptime').split()[0])
    for index in range(0 if idle_only else 7):
        print('Return %d of 7' % (index + 1), file=sys.stderr)
        launch(dashboard)
        since = float(ssh('cat /proc/uptime').split()[0])
        launch(app)
        times.append(launch_time(ssh(EVENTS), app, since))

    print('Leave Home idle for 40 seconds.', file=sys.stderr)
    time.sleep(10)
    check_front(app)
    rows = idle_samples(ssh(SAMPLE))
    check_front(app)
    # Home can crash and be relaunched between the two foreground checks.
    if idle_only:
        changes = re.finditer(r'\[([0-9.]+)\].*?\b(?:NL_APP_LAUNCH_BEGIN|NL_VSC)\s+(\{.*\})', ssh(EVENTS))
        if any(float(m[1]) >= since and json.loads(m[2]).get('app_id') == app for m in changes):
            raise ValueError('Home changed during idle sampling.')
    elif launch_time(ssh(EVENTS), app, since) != times[-1]:
        raise ValueError('Home changed during idle sampling.')
    return {'app': app, 'first_ms': None if idle_only else round(times[0], 2),
            'repeat_ms': None if idle_only else summary(times[1:]),
            'tv_cpu_percent': summary([r[0] for r in rows]),
            'server_cpu_percent': summary([r[1] for r in rows]),
            'server_rss_mib': summary([r[2] for r in rows])}


def main():
    parser = argparse.ArgumentParser(description='Switch between the dashboard and the selected Home seven times, then sample idle CPU and memory.')
    parser.add_argument('target', help='SSH target, e.g. root@tv')
    parser.add_argument('--app', choices=[HOME, LG_HOME], default=HOME, help='Home app ID')
    parser.add_argument('--dashboard', choices=[DASHBOARD, PACKAGED], default=DASHBOARD,
                        help='Dashboard app ID for script or Homebrew Channel installs')
    parser.add_argument('--idle-only', action='store_true', help='Sample Home without switching apps')
    args = parser.parse_args()
    try:
        print(json.dumps(measure(args.target, args.app, args.dashboard, args.idle_only), indent=2))
    except (ValueError, IndexError, StopIteration, OSError, subprocess.SubprocessError) as error:
        sys.exit('Incomplete benchmark. Check SSH, foreground app and TV counters. ' + str(error))


if __name__ == '__main__':
    main()

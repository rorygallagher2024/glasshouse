"""Synthetic webOS log and proc records. No SSH connection."""
import importlib.util
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    'benchmark', Path(__file__).resolve().parents[1] / 'scripts/benchmark-home.py')
benchmark = importlib.util.module_from_spec(spec)
spec.loader.exec_module(benchmark)

BEGIN = '[12.950] sam NL_APP_LAUNCH_BEGIN {"app_id":"com.tvweb.home"}'
VISIBLE = '[13.011] LSM NL_VSC {"app_id": "com.tvweb.home", "visible": true}'


def counters(pid=13):
    samples = ['4 100']
    for i in range(4):
        server = [str(pid), '(node)', 'S'] + ['0'] * 10 + [str(i * 4), '0']
        samples.extend(['%s %s' % (100 + i * 10, pid), 'cpu %s 0 0 900 100 0 0 0' % (200 * i),
                        ' '.join(server), 'VmRSS: 51200 kB'])
    return '\n'.join(samples)


class BenchmarkTests(unittest.TestCase):
    def test_pair_ignores_old_launch_wrong_window_and_hidden_event(self):
        lines = [BEGIN.replace('12.', '11.'), VISIBLE, BEGIN,
                 VISIBLE.replace('home', 'homeinput').replace('13.011', '13.001'),
                 VISIBLE.replace('true', 'false').replace('13.011', '13.005'), VISIBLE]
        self.assertAlmostEqual(benchmark.launch_time('\n'.join(lines), benchmark.HOME, 12), 61)

    def test_missed_and_ambiguous_returns_fail(self):
        for lines in ([BEGIN], [VISIBLE], [BEGIN, BEGIN, VISIBLE],
                      [BEGIN, VISIBLE, VISIBLE.replace('true', 'false')]):
            with self.assertRaises(ValueError):
                benchmark.launch_time('\n'.join(lines), benchmark.HOME, 12)

    def test_full_run_separates_first_return_and_rechecks_idle(self):
        calls = []

        def reply(command, **kwargs):
            cmd = command[-1]
            if 'getForegroundAppInfo' in cmd:
                app = calls[-1] if calls else benchmark.HOME
                return '{"returnValue":true,"appId":"%s"}' % app
            if '/launch ' in cmd:
                calls.append(benchmark.HOME if benchmark.HOME in cmd else
                             benchmark.PACKAGED if benchmark.PACKAGED in cmd else benchmark.DASHBOARD)
                return '{"returnValue":true}'
            if cmd.startswith('test '):
                return ''
            if cmd == 'cat /proc/uptime':
                return '12.0 0'
            if cmd == benchmark.SAMPLE:
                return counters()
            if cmd == benchmark.EVENTS:
                visible = VISIBLE.replace('13.011', '13.200') if len(calls) == 2 else VISIBLE
                return BEGIN + '\n' + visible
            self.fail('Unexpected command')

        with patch.object(benchmark.subprocess, 'check_output', side_effect=reply), \
             patch.object(benchmark.time, 'sleep'):
            result = benchmark.measure('tv', benchmark.HOME)
        self.assertEqual(calls, [benchmark.DASHBOARD, benchmark.HOME] * 7)
        self.assertEqual(result['first_ms'], 250)
        self.assertEqual(result['repeat_ms']['samples'], [61] * 6)
        calls.clear()
        with patch.object(benchmark.subprocess, 'check_output', side_effect=reply), patch.object(benchmark.time, 'sleep'):
            benchmark.measure('tv', benchmark.HOME, benchmark.PACKAGED)
        self.assertEqual(calls, [benchmark.PACKAGED, benchmark.HOME] * 7)

    def test_idle_only_does_not_launch_or_report_return_times(self):
        since = 14
        def reply(command, **kwargs):
            cmd = command[-1]
            if 'getForegroundAppInfo' in cmd:
                return '{"returnValue":true,"appId":"com.tvweb.home"}'
            if cmd.startswith('test '):
                return ''
            if cmd == 'cat /proc/uptime':
                return '%s 0' % since
            if cmd == benchmark.SAMPLE:
                return counters()
            if cmd == benchmark.EVENTS:
                return BEGIN + '\n' + VISIBLE
            self.fail('Unexpected command ' + cmd)

        with patch.object(benchmark.subprocess, 'check_output', side_effect=reply), patch.object(benchmark.time, 'sleep'):
            result = benchmark.measure('tv', benchmark.HOME, idle_only=True)
            since = 12
            with self.assertRaisesRegex(ValueError, 'Home changed'):
                benchmark.measure('tv', benchmark.HOME, idle_only=True)
        self.assertIsNone(result['first_ms'])
        self.assertIsNone(result['repeat_ms'])
        self.assertEqual(result['server_rss_mib']['median'], 50)

    @unittest.skipUnless(shutil.which('sh'), 'Needs a POSIX shell')
    def test_missing_log_fails_but_quiet_log_is_valid(self):
        with tempfile.TemporaryDirectory() as folder:
            command = ['sh', '-c', benchmark.EVENTS.replace('/var/log/messages', './messages')]
            missing = subprocess.run(command, cwd=folder, capture_output=True)
            self.assertNotEqual(missing.returncode, 0)
            Path(folder, 'messages').touch()
            self.assertEqual(subprocess.check_output(command, cwd=folder), b'')

    def test_idle_units(self):
        self.assertEqual(benchmark.idle_samples(counters()), [[5, 0.1, 50]] * 3)

    def test_restart_invalidates_sample(self):
        with self.assertRaises(ValueError):
            benchmark.idle_samples(counters().replace('120 13', '120 42'))

    def test_median_before_rounding(self):
        self.assertEqual(benchmark.summary([21, 65, 24, 50, 22, 49])['median'], 36.5)


if __name__ == '__main__':
    unittest.main()

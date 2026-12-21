"""Offline cases for the standalone Home retention benchmark."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location(
    'retention', Path(__file__).resolve().parents[1] / 'scripts/benchmark-retention.py')
bench = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bench)


class RetentionTests(unittest.TestCase):
    def test_web_renderer_and_native_process(self):
        apps = [dict(id='web', appType='web', webprocessid='17', processid='20'),
                dict(id='player', appType='native', webprocessid='', processid='30')]
        self.assertEqual(bench.process_id(apps, 'web'), '17')
        self.assertEqual(bench.process_id(apps, 'player'), '30')
        self.assertIsNone(bench.process_id(apps, 'other'))

    def test_shared_invalid_or_duplicate_pid(self):
        app = dict(id='web', appType='web', webprocessid='17')
        for running in ([app, dict(app, id='other')], [app, app],
                        [dict(app, webprocessid='17;')], [dict(app, webprocessid='')]):
            with self.assertRaises(ValueError):
                bench.process_id(running, 'web')

    def test_start_time_and_optional_pss(self):
        tv = bench.TV('example')
        tv.manager = Mock(return_value={'running': [dict(id='video', processid='87')]})
        stat = '87 (Video (app)) S ' + '0 ' * 18 + '42 0 0\n'
        tv.ssh = Mock(side_effect=[stat, stat + 'Pss: 8123 kB\n'])
        self.assertEqual(tv.process('video'), (('87', 42), None))
        self.assertEqual(tv.process('video'), (('87', 42), 8123))

    def test_reused_pid_and_missing_samples(self):
        old, new = ('12', 100), ('12', 900)
        self.assertEqual(bench.outcome(old, old, old), 'retained')
        self.assertEqual(bench.outcome(old, old, new), 'replaced')
        self.assertEqual(bench.outcome(old, None, new), 'replaced')
        self.assertEqual(bench.outcome(old, None, old), 'unknown')
        self.assertEqual(bench.outcome(old, old, None), 'unknown')

    def test_hidden_events_and_unmatched_launches(self):
        start = '[3.25] sam NL_APP_LAUNCH_BEGIN {"app_id":"video"}'
        end = '[3.30] lsm NL_VSC {"app_id":"video","visible":true}'
        log = '\n'.join([start, end.replace('true', 'false'), end])
        self.assertEqual(bench.visibility(log, 'video', 3), 50)
        self.assertIsNone(bench.visibility(log, 'video', 4))
        self.assertIsNone(bench.visibility(log, 'other', 3))
        self.assertIsNone(bench.visibility(start + '\n' + log, 'video', 3))

    def test_reset_and_return(self):
        tv = Mock()
        app = (('25', 100), 9123)
        tv.process.side_effect = [app, (('10', 1), 900), (('14', 6), 910), app, app, app]
        tv.open.side_effect = [30, 40]
        with patch.object(bench.time, 'sleep'):
            result = bench.measure(tv, 'video', True)
        tv.manager.assert_called_once_with('closeByAppId', id=bench.HOME)
        self.assertEqual(result['home_pss_kib'], 910)
        self.assertEqual(result['process'], 'retained')
        self.assertEqual(result['app_visible_ms'], 40)

    def test_normal_visit_leaves_home_running_and_reports_restart(self):
        tv = Mock()
        app = (('25', 100), 9123)
        home = (('10', 1), 900)
        tv.process.side_effect = [app, home, home, app, None, (('25', 600), 8123)]
        tv.open.side_effect = [None, 40]
        result = bench.measure(tv, 'video', False)
        tv.manager.assert_not_called()
        self.assertTrue(result['home_running_before'])
        self.assertEqual(result['app_pss_kib'], [9123, None, 8123])
        self.assertEqual(result['process'], 'replaced')
        self.assertIsNone(result['home_visible_ms'])

    def test_no_switch_after_failed_reset(self):
        tv = Mock()
        tv.process.return_value = (('10', 1), 900)
        with patch.object(bench.time, 'sleep'), self.assertRaises(ValueError):
            bench.measure(tv, 'video', True)
        tv.open.assert_not_called()


if __name__ == '__main__':
    unittest.main()

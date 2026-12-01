import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('status_gateway', Path(__file__).with_name('priceai-status-gateway.py'))
gateway = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gateway)


class StatusGateway(unittest.TestCase):
    def test_accepts_only_the_two_read_only_actions(self):
        self.assertEqual(set(gateway.ACTIONS), {'status', 'discovery-status'})
        for action in gateway.ACTIONS:
            self.assertEqual(gateway.parse_action(json.dumps({'action': action}).encode()), action)
        for raw in [b'{"action":"deploy"}', b'{"action":"rollback"}', b'{"action":["status"]}',
                    b'{"action":"status;id"}', b'{}', b'[]', b'"status"', b'', b' ' * 1025]:
            with self.subTest(raw=raw[:30]), self.assertRaises(ValueError):
                gateway.parse_action(raw)

    def check(self, ids, health):
        def fake_run(args, **kwargs):
            if args[:2] == ['docker', 'ps']:
                return ids(args[-1].rsplit('=', 1)[1])
            return health
        with patch.object(gateway, 'run', side_effect=fake_run), \
                patch.object(gateway, 'capacity', return_value={'diskUsedPercent': 1}):
            return gateway.status()['services']

    def test_reports_every_expected_service_including_missing_ones(self):
        services = self.check(lambda name: '' if name == 'collector-tunnel-v2' else 'abc', 'healthy')
        self.assertEqual([s['name'] for s in services], gateway.SERVICES)
        for service in services:
            missing = service['name'] == 'collector-tunnel-v2'
            self.assertEqual((service['replicas'], service['healthy']), (0, False) if missing else (1, True))

    def test_containers_without_a_passing_healthcheck_are_unhealthy(self):
        for health in ['unhealthy', 'starting', '']:
            self.assertFalse(any(s['healthy'] for s in self.check(lambda name: 'abc', health)))

    def test_discovery_runs_the_fixed_command_and_drops_raw_errors(self):
        calls = []
        def fake_run(args, **kwargs):
            calls.append(args)
            return 'container123' if args[:2] == ['docker', 'ps'] else json.dumps(
                {'healthy': False, 'providers': [{'provider': 'x', 'lastError': 'secret url', 'issues': ['persistent_failure']}]})
        with patch.object(gateway, 'run', side_effect=fake_run):
            result = gateway.discovery_status()
        self.assertEqual(calls[1], ['docker', 'exec', 'container123', '/bin/sh', '-ec', gateway.DISCOVERY])
        self.assertEqual(result, {'healthy': False, 'providers': [{'provider': 'x', 'issues': ['persistent_failure']}]})

    def test_discovery_requires_exactly_one_worker(self):
        for ids in ['', 'a\nb']:
            with patch.object(gateway, 'run', return_value=ids), self.assertRaises(RuntimeError):
                gateway.discovery_status()


if __name__ == '__main__':
    unittest.main()

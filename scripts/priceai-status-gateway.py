#!/usr/bin/env python3
"""Root-owned forced SSH command for the production monitor. Read-only.

Accepts two fixed actions on stdin and never deploys, restarts or reads
configuration. Monitor output lands in public Actions logs, so images, addresses
and raw crawl errors are left out. The installed copy must be synced by an
administrator; merging this file does not update the server.
"""
import fcntl
import json
import os
import shutil
import subprocess
import sys

PROJECT = 'priceai-priceaistaging-hskmdx'
SERVICES = ['web', 'channel-worker', 'official-worker', 'postgres', 'collector-tunnel-v2']
LOCK = '/run/priceai-status-gateway.lock'
# The worker derives its database URL from a mounted secret at startup, so a
# plain `docker exec` does not inherit it. Heap and time are bounded because
# this shares the channel worker's memory limit.
DISCOVERY = (
    'PASSWORD=$(cat /run/priceai-secret/db_password); '
    'export WORKER_DATABASE_URL="postgresql://priceai:${PASSWORD}@postgres:5432/priceai" '
    'NODE_OPTIONS=--max-old-space-size=192; '
    'exec timeout 45 node --import tsx apps/worker/src/discovery-status.ts'
)


def run(args, timeout=30):
    result = subprocess.run(args, text=True, capture_output=True, timeout=timeout,
                            stdin=subprocess.DEVNULL)
    if result.returncode:
        # Output may contain credentials or configuration. Never echo it.
        raise RuntimeError(f'{args[0]} operation failed (exit {result.returncode})')
    return result.stdout.strip()


def container_ids(service):
    return run(['docker', 'ps', '-q',
                '--filter', 'label=com.docker.compose.project=' + PROJECT,
                '--filter', 'label=com.docker.compose.service=' + service]).split()


def capacity():
    disk = shutil.disk_usage('/var/lib/docker')
    stat = os.statvfs('/var/lib/docker')
    return {'diskUsedPercent': round((1 - disk.free / disk.total) * 100, 1),
            'freeGiB': round(disk.free / 2**30, 1),
            'inodeUsedPercent': round((1 - stat.f_favail / stat.f_files) * 100, 1)}


def status():
    result = capacity()
    result['services'] = []
    for service in SERVICES:
        ids = container_ids(service)
        states = [run(['docker', 'inspect', '-f',
                       '{{if .State.Health}}{{.State.Health.Status}}{{end}}', cid]) for cid in ids]
        result['services'].append({'name': service, 'replicas': len(ids),
                                   'healthy': bool(states) and all(s == 'healthy' for s in states)})
    return result


def discovery_status():
    ids = container_ids('channel-worker')
    if len(ids) != 1:
        raise RuntimeError('Channel worker is not uniquely running')
    result = json.loads(run(['docker', 'exec', ids[0], '/bin/sh', '-ec', DISCOVERY], timeout=60))
    for provider in result['providers']:
        provider.pop('lastError', None)
    return result


ACTIONS = {'status': status, 'discovery-status': discovery_status}


def parse_action(raw):
    if len(raw) > 1024:
        raise ValueError('Request too large')
    payload = json.loads(raw)
    action = payload.get('action') if isinstance(payload, dict) else None
    if not isinstance(action, str) or action not in ACTIONS:
        raise ValueError('Unsupported action')
    return action


def main():
    os.umask(0o077)
    action = parse_action(sys.stdin.buffer.read(1025))
    with open(LOCK, 'w') as lock:
        # One check at a time: repeated calls must not pile up in the worker.
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        print(json.dumps(ACTIONS[action]()))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        # Exception text can include command output. Only print our own messages.
        print(str(error) if type(error) in (RuntimeError, ValueError)
              else 'Status check failed: ' + type(error).__name__, file=sys.stderr)
        sys.exit(1)

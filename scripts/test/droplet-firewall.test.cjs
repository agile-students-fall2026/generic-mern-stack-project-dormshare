const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, writeFileSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const script = path.resolve(__dirname, '../droplet-firewall.sh');
const apply = ['--apply', '--ssh-tested'];
const commands = [
  'allow 22/tcp', 'allow 80/tcp', 'allow 443/tcp',
  'default deny incoming', 'default allow outgoing', '--force enable', 'status verbose',
];

function fixture(t, { uid = '0', system = 'Linux', ufw = true, fail = '' } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dormshare-firewall-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, 'calls');
  const probes = path.join(dir, 'probes');
  writeFileSync(log, '');
  writeFileSync(probes, '');
  const stub = (name, text) => writeFileSync(path.join(dir, name), `#!/bin/sh\n${text}\n`, { mode: 0o700 });
  stub('id', `printf 'id\\n' >> "$PROBE_LOG"\nprintf '%s\\n' '${uid}'`);
  stub('uname', `printf 'uname\\n' >> "$PROBE_LOG"\nprintf '%s\\n' '${system}'`);
  if (ufw) stub('ufw', 'printf "%s\\n" "$*" >> "$CALL_LOG"\n[ "$*" != "$FAIL_COMMAND" ]');
  return {
    run: (args = [], env = {}) => spawnSync('/bin/bash', [script, ...args], {
      env: { PATH: dir, CALL_LOG: log, PROBE_LOG: probes, FAIL_COMMAND: fail, ...env },
      encoding: 'utf8', timeout: 5000,
    }),
    calls: () => readFileSync(log, 'utf8').trim().split('\n').filter(Boolean),
    probes: () => readFileSync(probes, 'utf8'),
  };
}

test('preview works without Linux, root or UFW and never runs commands', t => {
  const f = fixture(t, { uid: '501', system: 'Darwin', ufw: false });
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  for (const command of commands) assert.ok(result.stdout.includes(`ufw ${command}`));
  assert.deepEqual(f.calls(), []);
  assert.equal(f.probes(), '');
});

test('help and invalid arguments never change the firewall', t => {
  const f = fixture(t);
  assert.equal(f.run(['--help']).status, 0);
  for (const args of [['--apply'], ['--ssh-tested'], ['--reset'], [...apply, 'extra']]) {
    const result = f.run(args);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Usage:/);
  }
  assert.deepEqual(f.calls(), []);
  assert.equal(f.probes(), '');
});

test('apply rejects a non-Linux system before UFW runs', t => {
  const f = fixture(t, { system: 'Darwin' });
  const result = f.run(apply);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Linux/);
  assert.deepEqual(f.calls(), []);
});

test('apply requires root before UFW runs', t => {
  const f = fixture(t, { uid: '1000' });
  const result = f.run(apply);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /sudo\/root/);
  assert.deepEqual(f.calls(), []);
});

test('apply rejects missing UFW', t => {
  const f = fixture(t, { ufw: false });
  const result = f.run(apply);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /UFW|ufw/);
  assert.deepEqual(f.calls(), []);
});

test('apply rejects a custom SSH port without printing connection details', t => {
  const f = fixture(t);
  const result = f.run(apply, { SSH_CONNECTION: '192.0.2.10 45678 192.0.2.20 2222' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SSH port 22/);
  assert.doesNotMatch(result.stdout + result.stderr, /192\.0\.2/);
  assert.deepEqual(f.calls(), []);
});

test('apply permits SSH before enabling and repeats without resetting rules', t => {
  const f = fixture(t);
  for (let i = 0; i < 2; i++) {
    const result = f.run(apply, { SSH_CONNECTION: '192.0.2.10 45678 192.0.2.20 22' });
    assert.equal(result.status, 0, result.stderr);
  }
  assert.deepEqual(f.calls(), [...commands, ...commands]);
});

test('console apply works without SSH_CONNECTION', t => {
  const f = fixture(t);
  assert.equal(f.run(apply).status, 0);
  assert.deepEqual(f.calls(), commands);
});

test('any UFW failure stops the remaining commands', t => {
  for (let i = 0; i < commands.length; i++) {
    const f = fixture(t, { fail: commands[i] });
    assert.notEqual(f.run(apply).status, 0);
    assert.deepEqual(f.calls(), commands.slice(0, i + 1));
  }
});

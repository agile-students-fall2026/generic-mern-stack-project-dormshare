// Regression tests for deploy/release.sh, deploy/public-check.sh and deploy.yml (#272).
// Docker, sudo, git, curl and sleep are replaced by command stubs, so nothing here
// touches Docker, the network, credentials, a database or a Droplet.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const release = path.resolve(__dirname, '../release.sh');
const publicCheck = path.resolve(__dirname, '../public-check.sh');
const workflow = readFileSync(path.resolve(__dirname, '../../.github/workflows/deploy.yml'), 'utf8');

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const DIGEST_A = `sha256:${'1'.repeat(64)}`;
const DIGEST_B = `sha256:${'2'.repeat(64)}`;
const DIGEST_C = `sha256:${'3'.repeat(64)}`;

const stubs = {
  // sudo allows only `sudo -n docker ...`, like the agreed permission contract.
  sudo: `echo "sudo $*" >> "$T/calls"
[ "$1" = "-n" ] || { echo "sudo: a password is required" >&2; exit 1; }
shift
[ "$1" = "docker" ] || { echo "sudo: a password is required" >&2; exit 1; }
exec "$@"`,
  docker: `echo "docker $*" >> "$T/calls"
case "$1" in
  login|logout) exit 0 ;;
  compose)
    shift; sub=""
    while [ $# -gt 0 ]; do
      case "$1" in --env-file|-f) shift 2 ;; pull|up) sub=$1; break ;; *) shift ;; esac
    done
    ref=$(sed -n 's/^DORMSHARE_IMAGE_TAG=//p' "$DORMSHARE_APP_DIR/.deploy/release.env")
    digest=\${ref#*@}
    case "$sub" in
      pull)
        [ -n "$FAIL_PULL_DIGEST" ] && [ "$digest" = "$FAIL_PULL_DIGEST" ] && exit 1
        echo "$digest" >> "$T/pulled"; exit 0 ;;
      up)
        [ -n "$FAIL_UP_DIGEST" ] && [ "$digest" = "$FAIL_UP_DIGEST" ] && exit 1
        [ -n "$STUCK_OLD" ] || echo "id:$digest" > "$T/running"
        exit 0 ;;
    esac ;;
  image)
    digest=\${5#*@}
    grep -qx "$digest" "$T/pulled" 2>/dev/null || exit 1
    echo "id:$digest" ;;
  inspect)
    cat "$T/running" 2>/dev/null || exit 1 ;;
esac`,
  git: `echo "git $*" >> "$T/calls"
case "$*" in *"checkout"*"$FAIL_CHECKOUT_SHA"*) [ -n "$FAIL_CHECKOUT_SHA" ] && exit 1 ;; esac
exit 0`,
  curl: `echo "curl $*" >> "$T/calls"
out=""; fmt=""; url=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out=$2; shift 2 ;;
    -w) fmt=$2; shift 2 ;;
    --proto|--max-time) shift 2 ;;
    -*) shift ;;
    *) url=$1; shift ;;
  esac
done
[ -n "$FAIL_URL" ] && case "$url" in *"$FAIL_URL"*) exit 7 ;; esac
[ -n "$HEALTH_DOWN" ] && case "$url" in *127.0.0.1*) exit 22 ;; esac
case "$url" in
  */api/health) body=\${STUB_HEALTH_BODY:-'{"status":"ok"}'} ;;
  *) body=\${STUB_APP_BODY:-'<!doctype html><html><head><title>DormShare</title></head><body><div id="root"></div></body></html>'} ;;
esac
[ -n "$out" ] && printf '%s' "$body" > "$out"
case "$fmt" in *http_code*) printf '%s' "\${STUB_STATUS:-200}" ;; esac
exit 0`,
  sleep: 'exit 0',
};

function fixture(t, { current, running } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dormshare-release-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const app = path.join(dir, 'app');
  const bin = path.join(dir, 'bin');
  const state = path.join(dir, 'state');
  for (const d of [app, bin, state, path.join(app, '.deploy')]) mkdirSync(d, { recursive: true });
  writeFileSync(path.join(app, '.env'), 'PLACEHOLDER=1\n');
  writeFileSync(path.join(app, 'docker-compose.yml'), '# stub\n');
  for (const [name, body] of Object.entries(stubs)) {
    writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  }
  if (current) writeFileSync(path.join(app, '.deploy', 'current'), `${current.sha} ${current.digest}\n`);
  if (running) {
    writeFileSync(path.join(state, 'running'), `id:${running}\n`);
    writeFileSync(path.join(state, 'pulled'), `${running}\n`);
  }
  const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');
  const env = (extra = {}) => ({
    PATH: `${bin}:/usr/bin:/bin`, T: state, DORMSHARE_APP_DIR: app,
    DORMSHARE_HEALTH_TRIES: '2', DORMSHARE_HEALTH_WAIT: '0',
    DORMSHARE_PUBLIC_TRIES: '2', DORMSHARE_PUBLIC_WAIT: '0', ...extra,
  });
  return {
    run: (args, extra = {}) => spawnSync('/bin/bash', [release, ...args], { env: env(extra), encoding: 'utf8', timeout: 10000 }),
    check: (args, extra = {}) => spawnSync('/bin/bash', [publicCheck, ...args], { env: env(extra), encoding: 'utf8', timeout: 10000 }),
    calls: () => read(path.join(state, 'calls')).split('\n').filter(Boolean),
    deployState: (name) => read(path.join(app, '.deploy', name)).trim(),
    running: () => read(path.join(state, 'running')).trim(),
    setRunning: (digest) => { writeFileSync(path.join(state, 'running'), `id:${digest}\n`); },
    pulled: () => read(path.join(state, 'pulled')).split('\n').filter(Boolean),
  };
}

const previous = { sha: SHA_A, digest: DIGEST_A };

test('a healthy deploy starts the digest and is only recorded by commit', t => {
  const f = fixture(t, { current: previous, running: DIGEST_A });
  const deploy = f.run(['deploy', SHA_B, DIGEST_B]);
  assert.equal(deploy.status, 0, deploy.stderr);
  assert.equal(f.running(), `id:${DIGEST_B}`);
  assert.equal(f.deployState('current'), `${SHA_A} ${DIGEST_A}`);
  const commit = f.run(['commit']);
  assert.equal(commit.status, 0, commit.stderr);
  assert.equal(f.deployState('current'), `${SHA_B} ${DIGEST_B}`);
});

test('Docker pull failure reports failure and restores the previous release', t => {
  const f = fixture(t, { current: previous, running: DIGEST_A });
  const result = f.run(['deploy', SHA_B, DIGEST_B], { FAIL_PULL_DIGEST: DIGEST_B });
  assert.equal(result.status, 10);
  assert.match(result.stderr, /Could not pull/);
  assert.equal(f.running(), `id:${DIGEST_A}`);
  assert.equal(f.deployState('current'), `${SHA_A} ${DIGEST_A}`);
});

test('Docker startup failure reports failure and restores the previous release', t => {
  const f = fixture(t, { current: previous, running: DIGEST_A });
  const result = f.run(['deploy', SHA_B, DIGEST_B], { FAIL_UP_DIGEST: DIGEST_B });
  assert.equal(result.status, 10);
  assert.match(result.stderr, /could not start/);
  assert.equal(f.running(), `id:${DIGEST_A}`);
});

test('an old container answering health does not count as a deployed release', t => {
  const f = fixture(t, { current: previous, running: DIGEST_A });
  const result = f.run(['deploy', SHA_B, DIGEST_B], { STUCK_OLD: '1' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /not the intended image/);
  assert.equal(f.deployState('current'), `${SHA_A} ${DIGEST_A}`);
  const commit = f.run(['commit'], { STUCK_OLD: '1' });
  assert.notEqual(commit.status, 0);
  assert.equal(f.deployState('current'), `${SHA_A} ${DIGEST_A}`);
});

test('commit refuses a pending release whose image is not the one running', t => {
  const f = fixture(t, { current: previous, running: DIGEST_A });
  assert.equal(f.run(['deploy', SHA_B, DIGEST_B]).status, 0);
  f.setRunning(DIGEST_A);
  const commit = f.run(['commit']);
  assert.notEqual(commit.status, 0);
  assert.match(commit.stderr, /not the pending image/);
  assert.equal(f.deployState('current'), `${SHA_A} ${DIGEST_A}`);
});

test('rollback pulls the previous image again, with the registry login still active', t => {
  const f = fixture(t, { current: previous });
  assert.equal(f.pulled().includes(DIGEST_A), false, 'previous image is not on the Droplet');
  assert.equal(f.run(['deploy', SHA_B, DIGEST_B], { FAIL_UP_DIGEST: DIGEST_B }).status, 10);
  assert.ok(f.pulled().includes(DIGEST_A), 'rollback pulled the previous digest');
  assert.equal(f.running(), `id:${DIGEST_A}`);
  assert.ok(!f.calls().some(call => call.includes('docker logout')), 'release.sh never logs out itself');
});

test('after an explicit rollback, a later failed deploy restores the rolled-back release', t => {
  const f = fixture(t, { current: previous, running: DIGEST_A });
  assert.equal(f.run(['deploy', SHA_B, DIGEST_B]).status, 0);
  assert.equal(f.run(['commit']).status, 0);
  assert.equal(f.deployState('current'), `${SHA_B} ${DIGEST_B}`);
  // Explicit rollback restores A and must record A as the current release.
  const rollback = f.run(['rollback']);
  assert.equal(rollback.status, 10, rollback.stderr);
  assert.equal(f.running(), `id:${DIGEST_A}`);
  assert.equal(f.deployState('current'), `${SHA_A} ${DIGEST_A}`);
  // Deploying C then failing must put back A, not the already rolled-back B.
  const failed = f.run(['deploy', 'c'.repeat(40), DIGEST_C], { FAIL_UP_DIGEST: DIGEST_C });
  assert.equal(failed.status, 10);
  assert.equal(f.running(), `id:${DIGEST_A}`);
  assert.equal(f.deployState('current'), `${SHA_A} ${DIGEST_A}`);
});

test('a failed restore is reported as a failed rollback', t => {
  const f = fixture(t, { current: previous, running: DIGEST_A });
  const result = f.run(['deploy', SHA_B, DIGEST_B], { FAIL_UP_DIGEST: DIGEST_B, FAIL_PULL_DIGEST: DIGEST_A });
  assert.equal(result.status, 11);
  assert.match(result.stderr, /ROLLBACK FAILED/);
});

test('with nothing to restore the failure is reported, not hidden', t => {
  const f = fixture(t);
  const result = f.run(['deploy', SHA_B, DIGEST_B], { FAIL_UP_DIGEST: DIGEST_B });
  assert.equal(result.status, 12);
  assert.match(result.stderr, /nothing to restore/);
});

test('a republished tag cannot change what rollback restores', t => {
  const f = fixture(t, { current: previous, running: DIGEST_A });
  // Same commit, newly published image under the same sha tag, different digest.
  const result = f.run(['deploy', SHA_A, DIGEST_C], { FAIL_UP_DIGEST: DIGEST_C });
  assert.equal(result.status, 10);
  assert.equal(f.running(), `id:${DIGEST_A}`);
  assert.match(f.deployState('release.env'), new RegExp(`@${DIGEST_A}$`));
  assert.equal(f.deployState('current'), `${SHA_A} ${DIGEST_A}`);
});

test('every Docker call follows the sudo -n docker contract', t => {
  const f = fixture(t, { current: previous, running: DIGEST_A });
  assert.equal(f.run(['deploy', SHA_B, DIGEST_B]).status, 0);
  assert.equal(f.run(['commit']).status, 0);
  const sudoCalls = f.calls().filter(call => call.startsWith('sudo '));
  assert.ok(sudoCalls.length > 0);
  for (const call of sudoCalls) assert.match(call, /^sudo -n docker /);
  assert.ok(!sudoCalls.some(call => /sudo -n env/.test(call)));
});

test('bad arguments are rejected before anything runs', t => {
  const f = fixture(t, { current: previous, running: DIGEST_A });
  assert.equal(f.run(['deploy', 'not-a-sha', DIGEST_B]).status, 2);
  assert.equal(f.run(['deploy', SHA_B, 'latest']).status, 2);
  assert.equal(f.run(['bogus']).status, 2);
  assert.deepEqual(f.calls(), []);
});

test('public checks reject an http origin and any path', t => {
  const f = fixture(t);
  assert.notEqual(f.check(['--validate', 'http://dormshare.duckdns.org']).status, 0);
  assert.notEqual(f.check(['--validate', 'https://dormshare.duckdns.org/app']).status, 0);
  assert.notEqual(f.check(['--validate', 'https://']).status, 0);
  assert.equal(f.check(['--validate', 'https://dormshare.duckdns.org']).status, 0);
  assert.equal(f.check(['--validate', 'https://example.org:8443']).status, 0);
  assert.notEqual(f.check(['http://dormshare.duckdns.org']).status, 0);
  assert.deepEqual(f.calls(), []);
});

test('a failing public endpoint fails the public check, using HTTPS only', t => {
  const f = fixture(t);
  const ok = f.check(['https://dormshare.duckdns.org']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(f.calls().every(call => call.includes("--proto =https")));
  const bad = f.check(['https://dormshare.duckdns.org'], { FAIL_URL: '/inbox' });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /Public check failed/);
});

test('a redirect to HTTP is not a passing public check', t => {
  const f = fixture(t);
  const result = f.check(['https://dormshare.duckdns.org'], { STUB_STATUS: '302' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /last HTTP status 302/);
  assert.doesNotMatch(result.stdout, /passed/);
  assert.ok(f.calls().every(call => !/\s-L\s|--location/.test(call)), 'redirects are never followed');
});

test('public checks accept the current app title and reject another application', t => {
  const f = fixture(t);
  const currentApp = readFileSync(path.resolve(__dirname, '../../front-end/index.html'), 'utf8');
  const ok = f.check(['https://dormshare-gsqz.onrender.com'], { STUB_APP_BODY: currentApp });
  assert.equal(ok.status, 0, ok.stderr);
  const otherApp = currentApp.replace(/<title>[^<]*<\/title>/, '<title>Another application</title>');
  const wrong = f.check(['https://dormshare-gsqz.onrender.com'], { STUB_APP_BODY: otherApp });
  assert.notEqual(wrong.status, 0);
  assert.match(wrong.stderr, /expected app/);
});

test('a 200 maintenance placeholder is not a passing public check', t => {
  const f = fixture(t);
  const placeholder = '<html><body>Back soon</body></html>';
  // The placeholder answers /api/health too, so it is not the {"status":"ok"} JSON.
  const health = f.check(['https://dormshare.duckdns.org'], { STUB_HEALTH_BODY: placeholder, STUB_APP_BODY: placeholder });
  assert.notEqual(health.status, 0);
  assert.match(health.stderr, /api\/health \(expected api/);
  // Healthy API but the frontend routes serve a placeholder instead of the app.
  const app = f.check(['https://dormshare.duckdns.org'], { STUB_APP_BODY: placeholder });
  assert.notEqual(app.status, 0);
  assert.match(app.stderr, /expected app/);
  // A JSON body without status "ok" fails too.
  const down = f.check(['https://dormshare.duckdns.org'], { STUB_HEALTH_BODY: '{"status":"down"}' });
  assert.notEqual(down.status, 0);
});

test('the workflow keeps GHCR login through rollback and deploys by digest', () => {
  const step = (name) => workflow.indexOf(`- name: ${name}`);
  assert.ok(step('Let the Droplet pull from GHCR') > 0);
  assert.ok(step('Roll back after a failed verification') > step('Deploy on the Droplet'));
  assert.ok(step('Log the Droplet out of GHCR') > step('Roll back after a failed verification'));
  assert.ok(step('Log the Droplet out of GHCR') > step('Verify the site after a failed Droplet deploy'));
  assert.match(workflow, /if: always\(\) && steps\.login\.conclusion != 'skipped'/);
  assert.match(workflow, /deploy \$RELEASE_SHA \$IMAGE_DIGEST/);
  assert.match(workflow, /public-check\.sh --validate/);
  const deployStep = workflow.slice(step('Deploy on the Droplet'), step('Check the public site over HTTPS'));
  assert.doesNotMatch(deployStep, /logout/);
});

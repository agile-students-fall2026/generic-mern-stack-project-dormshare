const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { deploymentUrl, queueDeployment } = require('../render-deploy.cjs');
const hook = 'https://api.render.com/deploy/srv-dcpmubkipgvc73bbe96g?key=private-fixture-key';
const sha = 'a'.repeat(40);

test('the hook queues exactly the approved SHA without following redirects', async () => {
  let requested, cancelled = false;
  const message = await queueDeployment({ hook, sha, fetchImpl: async (url, options) => {
    requested = url;
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    return { ok: true, status: 200, body: { cancel: async () => { cancelled = true; } } };
  } });
  assert.equal(requested.searchParams.get('ref'), sha);
  assert.equal(requested.searchParams.get('key'), 'private-fixture-key');
  assert.equal(cancelled, true);
  assert.match(message, /accepted the deployment request/);
  assert.doesNotMatch(message, /private-fixture-key|https:|is live|succeeded/);
});

test('invalid hooks or revisions fail before making any request', async () => {
  for (const invalid of [undefined, '', 'not a URL', hook.replace('https:', 'http:'),
    hook.replace('api.render.com', 'api.render.com.attacker.example'),
    hook.replace('api.render.com', 'user:password@api.render.com'),
    hook.replace('srv-dcpmubkipgvc73bbe96g', 'srv-another'),
    hook.replace('?key=private-fixture-key', ''), hook + '&key=duplicate',
    hook + '&ref=' + sha, hook + '#fragment', hook.replace('?key=', '?other=')]) {
    await assert.rejects(queueDeployment({ hook: invalid, sha, fetchImpl: () => assert.fail('Unexpected network request') }), /Invalid Render deploy hook\./);
  }
  for (const invalid of [undefined, '', 'master', 'A'.repeat(40), 'a'.repeat(39), `${sha}&key=other`]) {
    assert.throws(() => deploymentUrl(hook, invalid), /Invalid release SHA\./);
  }
});

test('provider and network errors never expose the private hook or response body', async () => {
  await assert.rejects(queueDeployment({ hook, sha, fetchImpl: async () => {
    throw new Error(hook);
  } }), { message: 'Render deploy request failed. Check connectivity and the private hook setting.' });
  for (const status of [302, 401, 404, 409, 500]) {
    await assert.rejects(queueDeployment({ hook, sha, fetchImpl: async () => ({
      ok: false, status, body: { cancel: async () => {} },
      text: () => assert.fail('Response body must not be read'),
      json: () => assert.fail('Response body must not be read'),
    }) }), { message: `Render rejected the deploy request (HTTP ${status}).` });
  }
});

test('a response cleanup failure does not hide a successful enqueue', async () => {
  const result = await queueDeployment({ hook, sha, fetchImpl: async () => ({
    ok: true, status: 202, body: { cancel: async () => { throw new Error(hook); } },
  }) });
  assert.match(result, /accepted the deployment request/);
  assert.doesNotMatch(result, /private-fixture-key/);
});

test('the workflow only exposes its hook after a current trusted master push passes CI', () => {
  const workflow = readFileSync(path.resolve(__dirname, '../../.github/workflows/render-deploy.yml'), 'utf8');
  for (const gate of ["vars.RENDER_DEPLOY_ENABLED == 'true'", "github.event.workflow_run.conclusion == 'success'",
    "github.event.workflow_run.event == 'push'", "github.event.workflow_run.head_branch == 'master'",
    'github.event.workflow_run.head_repository.full_name == github.repository']) assert.ok(workflow.includes(gate), gate);
  assert.match(workflow, /workflows: \["CI"\]/);
  assert.doesNotMatch(workflow, /workflow_dispatch|pull_request_target|contents: write/);
  assert.match(workflow, /permissions:\n  contents: read/);
  assert.doesNotMatch(workflow, /^concurrency:/m, 'Ineligible workflow runs must not enter the release queue');
  assert.match(workflow, /^    concurrency:\n      group: render-deploy-production\n      cancel-in-progress: false/m);
  assert.match(workflow, /ref: \$\{\{ github.event.workflow_run.head_sha \}\}\n          persist-credentials: false/);
  assert.match(workflow, /gh api "repos\/\$\{GITHUB_REPOSITORY\}\/commits\/master" --jq \.sha/);
  const checkoutAt = workflow.indexOf('- uses: actions/checkout@');
  const setupAt = workflow.indexOf('- uses: actions/setup-node@');
  const guardAt = workflow.indexOf('- name: Skip a superseded release');
  const queueAt = workflow.indexOf('- name: Queue the exact checked revision');
  assert.ok(checkoutAt < setupAt && setupAt < guardAt && guardAt < queueAt,
    'Recheck master after runner setup and immediately before exposing the hook');
  assert.doesNotMatch(workflow.slice(checkoutAt, guardAt), /if: steps\.current/);
  const secretStep = workflow.slice(queueAt);
  assert.match(secretStep, /if: steps.current.outputs.superseded == 'false'/);
  assert.match(secretStep, /RENDER_DEPLOY_HOOK: \$\{\{ secrets.RENDER_DEPLOY_HOOK \}\}/);
  assert.match(secretStep, /run: node deploy\/render-deploy\.cjs/);
  assert.equal(workflow.match(/secrets\.RENDER_DEPLOY_HOOK/g).length, 1);
});


test('eligible Render jobs have a queue that retired or skipped workflows cannot replace', () => {
  const workflow = readFileSync(path.resolve(__dirname, '../../.github/workflows/render-deploy.yml'), 'utf8');
  const legacy = readFileSync(path.resolve(__dirname, '../../.github/workflows/deploy.yml'), 'utf8');
  const renderGroups = [...workflow.matchAll(/^\s*group:\s*(.+)$/gm)].map(match => match[1]);
  const legacyGroups = [...legacy.matchAll(/^\s*group:\s*(.+)$/gm)].map(match => match[1]);
  assert.equal(renderGroups.length, 1);
  assert.ok(renderGroups.every(group => !legacyGroups.includes(group)), 'Render and Droplet queues must not collide');
  assert.doesNotMatch(workflow, /^concurrency:/m);
  const release = workflow.slice(workflow.indexOf('  release:'));
  assert.match(release, /^    if: >-/m, 'Eligibility belongs to the release job');
  assert.match(release, /^    concurrency:\n      group:/m, 'Concurrency belongs to the eligible release job');
});

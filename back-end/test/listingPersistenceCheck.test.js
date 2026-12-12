import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'mocha';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPersistence } from '../../scripts/check-listing-persistence.mjs';
import { createTestApp } from './helpers/app.js';
import { mockData } from './fixtures.js';

// Real Express API + private temporary files. This verifies the checker, not Atlas
// persistence or a production restart. No private settings, accounts or email.
describe('Listing persistence evidence check (#268)', () => {
  let data, directory, snapshot, server, origin;
  const sha = 'a'.repeat(40);
  const nextSha = 'b'.repeat(40);
  const script = fileURLToPath(new URL('../../scripts/check-listing-persistence.mjs', import.meta.url));
  const args = (mode, changes = {}) => [mode, ...Object.entries({
    '--url': origin, '--ids': '1', '--snapshot': snapshot, '--release': sha, ...changes,
  }).flat()];
  async function listen(port = 0) {
    const app = createTestApp({ store: { load: async () => data } });
    server = app.listen(port, '127.0.0.1');
    await once(server, 'listening');
    origin = `http://127.0.0.1:${server.address().port}`;
  }
  const close = () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));

  beforeEach(async () => {
    data = mockData();
    data.listings[0].image = '/listing-images/placeholder.png';
    directory = await mkdtemp(join(tmpdir(), 'dormshare-268-check-'));
    snapshot = join(directory, 'baseline.json');
    await listen();
  });
  afterEach(async () => { if (server?.listening) await close(); await rm(directory, { recursive: true, force: true }); });

  it('compares stable fields across a fixture server restart and keeps the baseline unchanged', async () => {
    data.listings.push({ ...data.listings[0], id: 2 });
    const before = structuredClone(data);
    assert.equal((await checkPersistence(args('capture', { '--ids': '2,1' }))).status, 'CAPTURED');
    assert.deepEqual(data, before, 'capture only reads the application');
    const saved = await readFile(snapshot, 'utf8');
    assert.equal((await stat(snapshot)).mode & 0o777, 0o600);
    const port = server.address().port;
    await close();
    // Volatile/non-contract fields do not cause false persistence failures.
    data.listings.forEach((listing) => Object.assign(listing, { updatedAt: '2099-01-01', unrelated: 'ignored' }));
    await listen(port);
    const result = await checkPersistence(args('compare', { '--ids': '1,2', '--release': nextSha }));
    assert.equal(result.status, 'PASS');
    assert.equal(result.recordsChecked, 2);
    assert.equal(result.baselineRelease, sha);
    assert.equal(result.release, nextSha);
    assert.equal(await readFile(snapshot, 'utf8'), saved);
    assert.equal(JSON.stringify(result).includes(before.listings[0].title), false);
    assert.equal(saved.includes(before.listings[0].title), false, 'snapshots contain hashes, not listing values');
    assert.equal(saved.includes(before.listings[0].ownerId), false);
  });

  it('fails when a stable field changes, without printing its value or updating the baseline', async () => {
    await checkPersistence(args('capture'));
    const before = await readFile(snapshot, 'utf8');
    data.listings[0].title = 'PRIVATE_NEW_TITLE';
    await assert.rejects(checkPersistence(args('compare')), (error) => /Fields: title/.test(error.message) && !error.message.includes('PRIVATE'));
    assert.equal(await readFile(snapshot, 'utf8'), before);
  });

  it('fails if a listing disappears or stops being publicly available', async () => {
    await checkPersistence(args('capture'));
    data.listings[0].status = 'paused';
    await assert.rejects(checkPersistence(args('compare')), /failing HTTP status/);
  });

  it('refuses overwrites, different targets/selections and malformed snapshots', async () => {
    await checkPersistence(args('capture'));
    await assert.rejects(checkPersistence(args('capture')), /never overwritten/);
    await assert.rejects(checkPersistence(args('compare', { '--ids': '2' })), /different origin\/record/);
    await assert.rejects(checkPersistence(args('compare', { '--url': 'https://other.example' })), /different origin\/record/);
    await writeFile(snapshot, '{invalid');
    await assert.rejects(checkPersistence(args('compare')), /valid snapshot/);
  });

  it('rejects snapshots inside Git trees and symlinks to an existing snapshot', async () => {
    await assert.rejects(checkPersistence(args('capture', { '--snapshot': fileURLToPath(new URL('../private-snapshot.json', import.meta.url)) })), /outside all Git/);
    await checkPersistence(args('capture'));
    const link = join(directory, 'link.json');
    await symlink(snapshot, link);
    await assert.rejects(checkPersistence(args('compare', { '--snapshot': link })), /valid snapshot/);
  });

  it('rejects credential-bearing URLs, remote HTTP, unsafe IDs and missing or duplicate flags', async () => {
    for (const url of ['https://user:PRIVATE@example.test', 'https://example.test?token=PRIVATE', 'https://example.test/path', 'http://example.test']) {
      await assert.rejects(checkPersistence(args('capture', { '--url': url })), (error) => !error.message.includes('PRIVATE'));
    }
    for (const ids of ['', '1,1', '0', '1e2', '-1', '9007199254740992']) await assert.rejects(checkPersistence(args('capture', { '--ids': ids })), /listing IDs/);
    await assert.rejects(checkPersistence(['capture']), /Usage:/);
    await assert.rejects(checkPersistence(['capture', '--url', origin, '--url', origin, '--ids', '1', '--release', sha]), /Usage:/);
  });

  it('the CLI exits nonzero for changed fields without printing listing values', async () => {
    await checkPersistence(args('capture'));
    data.listings[0].price += 1;
    const failure = await promisify(execFile)(process.execPath, [script, ...args('compare')]).then(() => null, (error) => error);
    assert.equal(failure.code, 1);
    assert.equal(JSON.parse(failure.stderr).status, 'FAIL');
    assert.match(failure.stderr, /price/);
    assert.equal(failure.stdout, '');
  });

  it('runs the actual capture/compare CLI successfully even through a symlink', async () => {
    const link = join(directory, 'checker.mjs');
    await symlink(script, link);
    const before = structuredClone(data);
    const capture = await promisify(execFile)(process.execPath, [link, ...args('capture')]);
    assert.equal(JSON.parse(capture.stdout).status, 'CAPTURED');
    const compare = await promisify(execFile)(process.execPath, [link, ...args('compare', { '--release': nextSha })]);
    assert.equal(JSON.parse(compare.stdout).status, 'PASS');
    assert.equal(compare.stderr, '');
    assert.deepEqual(data, before, 'both CLI modes only read the application');
  });

  it('bypasses a cached successful listing response so changed data cannot falsely pass', async () => {
    await close();
    const cache = new Map();
    server = createServer((request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      if (new URL(request.url, 'http://localhost').pathname === '/api/health') return response.end('{"status":"ok"}');
      // Simulate an intermediary caching by full request URL, ignoring request
      // no-cache headers. A fresh query must prevent reusing its older result.
      if (!cache.has(request.url)) cache.set(request.url, JSON.stringify(data.listings[0]));
      response.end(cache.get(request.url));
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = `http://127.0.0.1:${server.address().port}`;
    await checkPersistence(args('capture'));
    data.listings[0].title = 'Changed after restart';
    await assert.rejects(checkPersistence(args('compare')), /Fields: title/);
    assert.equal(cache.size, 2);
  });

  it('rejects a successful HTML fallback or a redirect without following it', async () => {
    await close();
    let redirect = false, followed = false;
    server = createServer((request, response) => {
      if (request.url.startsWith('/redirect-target')) followed = true;
      response.writeHead(redirect ? 302 : 200, redirect
        ? { location: '/redirect-target' } : { 'content-type': 'text/html' });
      response.end('PRIVATE_HTML_OR_REDIRECT_BODY');
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = `http://127.0.0.1:${server.address().port}`;
    await assert.rejects(checkPersistence(args('capture')), /non-JSON content/);
    redirect = true;
    await assert.rejects(checkPersistence(args('capture')), (error) => /failed or timed out/.test(error.message) && !error.message.includes('PRIVATE'));
    assert.equal(followed, false);
    await assert.rejects(readFile(snapshot), { code: 'ENOENT' });
  });

  it('prints CLI help successfully without needing a target or snapshot', async () => {
    const result = await promisify(execFile)(process.execPath, [script, '--help']);
    assert.match(result.stdout, /capture\|compare/);
    assert.equal(result.stderr, '');
    await assert.rejects(readFile(snapshot), { code: 'ENOENT' });
  });

  it('rejects an unhealthy API without exposing its response body', async () => {
    await close();
    server = createServer((_request, response) => {
      response.writeHead(503, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'PRIVATE_RESPONSE_BODY' }));
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = `http://127.0.0.1:${server.address().port}`;
    const failure = await promisify(execFile)(process.execPath, [script, ...args('capture')]).then(() => null, (error) => error);
    assert.equal(failure.code, 1);
    assert.equal(JSON.parse(failure.stderr).status, 'FAIL');
    assert.equal(failure.stderr.includes('PRIVATE_RESPONSE_BODY'), false);
    await assert.rejects(readFile(snapshot), { code: 'ENOENT' });
  });
});

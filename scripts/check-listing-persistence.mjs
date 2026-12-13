// #268: public GET requests only; restart/deployment stays with the service owner.
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { dirname, resolve, parse } from 'node:path';
import { fileURLToPath } from 'node:url';

const fields = ['id', 'ownerId', 'title', 'category', 'description', 'price', 'image', 'rentalTerms', 'status'];
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
class CheckError extends Error {}
const requireCheck = (condition, message) => { if (!condition) throw new CheckError(message); };
const usage = 'Usage: node scripts/check-listing-persistence.mjs capture|compare --url URL --ids 1,2 --snapshot /private/path.json --release COMMIT_SHA';

function options(args) {
  const [mode, ...rest] = args;
  requireCheck(['capture', 'compare'].includes(mode) && rest.length === 8, usage);
  const flags = new Map();
  for (let i = 0; i < rest.length; i += 2) {
    requireCheck(['--url', '--ids', '--snapshot', '--release'].includes(rest[i]) && !flags.has(rest[i]), usage);
    flags.set(rest[i], rest[i + 1]);
  }
  let url;
  try { url = new URL(flags.get('--url')); } catch { throw new CheckError('Provide a valid target URL.'); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  requireCheck((url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) &&
    !url.username && !url.password && !url.search && !url.hash && url.pathname === '/',
  'Use a root HTTPS URL without credentials/query/fragment; HTTP is allowed only on loopback for local checks.');
  const ids = flags.get('--ids').split(',').map((id) => /^[1-9]\d*$/.test(id) ? Number(id) : NaN);
  requireCheck(ids.length > 0 && ids.length <= 20 && ids.every(Number.isSafeInteger) && new Set(ids).size === ids.length,
    'Select between 1 and 20 distinct positive listing IDs.');
  const release = flags.get('--release');
  requireCheck(/^[a-f0-9]{7,40}$/i.test(release), 'Provide the actual deployed commit SHA as --release.');
  return { mode, origin: url.origin, ids: ids.sort((a, b) => a - b), snapshot: resolve(flags.get('--snapshot')), release };
}

async function snapshotPath(path) {
  // Resolve parent symlinks and refuse any Git checkout, including a different
  // checkout from the script's own. Snapshots never belong in version control.
  let parent;
  try { parent = await realpath(dirname(path)); } catch { throw new CheckError('Create the private snapshot directory first.'); }
  const target = resolve(parent, parse(path).base);
  for (let directory = parent; ; directory = dirname(directory)) {
    let entry;
    try { entry = await lstat(resolve(directory, '.git')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    requireCheck(!entry, 'Store snapshots outside all Git working trees.');
    if (dirname(directory) === directory) break;
  }
  return target;
}

async function jsonGet(origin, path) {
  let response;
  try {
    // Cache-control headers alone can be ignored by an intermediary. A unique
    // query also prevents ordinary URL-keyed caches from replaying the baseline.
    const url = new URL(path, origin);
    url.searchParams.set('persistenceCheck', randomUUID());
    response = await fetch(url, { method: 'GET', redirect: 'error', cache: 'no-store',
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache, no-store' }, signal: AbortSignal.timeout(10000) });
  } catch { throw new CheckError('A public API request failed or timed out; check the target and service health.'); }
  requireCheck(response.ok, 'A public API request returned a failing HTTP status; check availability and selected published records.');
  requireCheck(/application\/json\b/i.test(response.headers.get('content-type') ?? ''), 'The API returned non-JSON content.');
  try { return await response.json(); } catch { throw new CheckError('The API returned invalid JSON.'); }
}

async function fingerprints(origin, ids) {
  requireCheck((await jsonGet(origin, '/api/health'))?.status === 'ok', 'The public health check is not healthy.');
  const records = [];
  for (const id of ids) {
    const listing = await jsonGet(origin, `/api/listings/${id}`);
    requireCheck(listing?.id === id && listing.status === 'published' &&
      typeof listing.price === 'number' && Number.isFinite(listing.price) && listing.price >= 0 &&
      fields.filter((field) => !['id', 'price'].includes(field)).every((field) => typeof listing[field] === 'string' && listing[field].trim()),
    'A selected listing is missing required published listing fields.');
    records.push({ id, hashes: Object.fromEntries(fields.map((field) => [field, hash(listing[field])])) });
  }
  return records;
}

async function readSnapshot(path, expected) {
  let file;
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = await file.stat();
    requireCheck(stat.isFile() && stat.size < 256 * 1024, 'Use a regular, bounded snapshot file.');
    const saved = JSON.parse(await file.readFile('utf8'));
    requireCheck(saved.version === 1 && saved.origin === expected.origin &&
      JSON.stringify(saved.ids) === JSON.stringify(expected.ids) && typeof saved.release === 'string' && /^[a-f0-9]{7,40}$/i.test(saved.release) &&
      typeof saved.capturedAt === 'string' && Number.isFinite(Date.parse(saved.capturedAt)) &&
      Array.isArray(saved.records) && saved.records.length === expected.ids.length &&
      saved.records.every((record, index) => record.id === expected.ids[index] && record.hashes &&
        Object.keys(record.hashes).length === fields.length && fields.every((field) => /^[a-f0-9]{64}$/.test(record.hashes[field]))),
    'Snapshot is invalid or targets a different origin/record selection.');
    return saved;
  } catch (error) {
    if (error instanceof CheckError) throw error;
    throw new CheckError('Could not read a valid snapshot; capture one first.');
  } finally { await file?.close(); }
}

export async function checkPersistence(args) {
  const selected = options(args);
  const path = await snapshotPath(selected.snapshot);
  const baseline = selected.mode === 'compare' ? await readSnapshot(path, selected) : null;
  const records = await fingerprints(selected.origin, selected.ids);
  if (!baseline) {
    let file;
    try {
      file = await open(path, 'wx', 0o600);
      await file.writeFile(`${JSON.stringify({ version: 1, origin: selected.origin, ids: selected.ids,
        release: selected.release, capturedAt: new Date().toISOString(), records }, null, 2)}\n`);
    } catch { throw new CheckError('Could not create a new snapshot; existing files are never overwritten.'); }
    finally { await file?.close(); }
    return { status: 'CAPTURED', recordsChecked: records.length, release: selected.release,
      note: 'Baseline only. Coordinate a restart/redeployment, then compare the same URL and records.' };
  }
  const changed = new Set();
  records.forEach((record, index) => fields.forEach((field) => {
    if (record.hashes[field] !== baseline.records[index].hashes[field]) changed.add(field);
  }));
  requireCheck(changed.size === 0, `Selected listing data changed. Fields: ${[...changed].join(', ')}.`);
  return { status: 'PASS', recordsChecked: records.length, baselineRelease: baseline.release, release: selected.release,
    baselineCapturedAt: baseline.capturedAt, comparedAt: new Date().toISOString(),
    note: 'Selected public listing fields match. Record the coordinated restart/redeployment separately.' };
}

if (process.argv[1] && await realpath(process.argv[1]).catch(() => null) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === '--help') console.log(usage);
    else console.log(JSON.stringify(await checkPersistence(args), null, 2));
  }
  catch (error) {
    console.error(JSON.stringify({ status: 'FAIL', error: error instanceof CheckError ? error.message : 'Persistence check failed; no raw diagnostics are printed.' }));
    process.exitCode = 1;
  }
}

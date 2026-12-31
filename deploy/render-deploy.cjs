// Queue an exact, CI-approved revision without exposing the secret hook URL.
const expectedService = 'srv-dcpmubkipgvc73bbe96g';

function deploymentUrl(hook, sha) {
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) throw new Error('Invalid release SHA.');
  let url;
  try { url = new URL(hook); } catch { throw new Error('Invalid Render deploy hook.'); }
  if (url.origin !== 'https://api.render.com' || url.username || url.password ||
      url.pathname !== `/deploy/${expectedService}` || url.hash ||
      [...url.searchParams.keys()].length !== 1 || !url.searchParams.get('key')) {
    throw new Error('Invalid Render deploy hook.');
  }
  url.searchParams.set('ref', sha);
  return url;
}

async function queueDeployment({ hook, sha, fetchImpl = globalThis.fetch }) {
  const url = deploymentUrl(hook, sha);
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
    });
  } catch {
    // Network errors can contain the entire secret-bearing request URL.
    throw new Error('Render deploy request failed. Check connectivity and the private hook setting.');
  }
  // Render response bodies are deliberately neither read nor logged.
  await response.body?.cancel().catch(() => {});
  if (!response.ok) throw new Error(`Render rejected the deploy request (HTTP ${response.status}).`);
  return `Render accepted the deployment request for ${sha}. Check Render for the rollout result.`;
}

module.exports = { deploymentUrl, queueDeployment };
if (require.main === module) {
  queueDeployment({ hook: process.env.RENDER_DEPLOY_HOOK, sha: process.env.RELEASE_SHA })
    .then((message) => console.log(message))
    .catch((error) => { console.error(error.message); process.exitCode = 1; });
}

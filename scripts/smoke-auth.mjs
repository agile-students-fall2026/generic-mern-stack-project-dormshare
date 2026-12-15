const { SMOKE_BASE_URL, SMOKE_EMAIL, SMOKE_PASSWORD } = process.env;

let origin;
try {
  const url = new URL(SMOKE_BASE_URL);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.username || url.password || url.search || url.hash ||
    url.pathname !== "/"
  ) throw new Error();
  origin = url.origin;
} catch {
  console.error("Set SMOKE_BASE_URL to a valid HTTPS origin.");
  process.exit(1);
}

const expectedEmail = SMOKE_EMAIL?.trim().toLowerCase();

if (!expectedEmail || !SMOKE_PASSWORD) {
  console.error("Private test credentials are required.");
  process.exit(1);
}

async function request(path, { token, body } = {}) {
  return fetch(`${origin}/api${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
}

let failed = false;

async function check(label, work) {
  try {
    const result = await work();
    if (!result) throw new Error();
    console.log(`PASS: ${label}`);
    return result;
  } catch {
    console.error(`FAIL: ${label}`);
    failed = true;
  }
}

await check("Public health", async () => {
  const response = await request("/health");
  return response.status === 200 && (await response.json()).status === "ok";
});

const protectedPaths = ["/users/me", "/owner/dashboard", "/notifications"];

for (const path of protectedPaths) {
  await check(`Anonymous access rejected: ${path}`, async () =>
    (await request(path)).status === 401);
}

await check("Invalid session rejected", async () =>
  (await request("/users/me", { token: "invalid" })).status === 401);

await check("Demo account directory disabled", async () =>
  (await request("/auth/demo-users")).status === 404);

await check("Demo login disabled", async () =>
  (await request("/auth/demo-login", { body: {} })).status === 404);

const session = await check("Verified account sign-in", async () => {
  const response = await request("/auth/login", {
    body: { email: expectedEmail, password: SMOKE_PASSWORD },
  });
  if (response.status !== 200) return false;

  const result = await response.json();
  return typeof result.token === "string" && result.token.length > 0 &&
    result.user?.emailVerified === true && !result.user.isDemo &&
    typeof result.user.id === "string" &&
    typeof result.user.email === "string" &&
    result.user.email.trim().toLowerCase() === expectedEmail
    ? result : false;
});

if (session) {
  await check("Session revalidation", async () => {
    const response = await request("/users/me", { token: session.token });
    if (response.status !== 200) return false;

    const { user } = await response.json();
    return user?.id === session.user.id &&
      user.emailVerified === true &&
      typeof user.email === "string" &&
      user.email.trim().toLowerCase() === expectedEmail;
  });

  for (const path of protectedPaths.slice(1)) {
    await check(`Authenticated access: ${path}`, async () =>
      (await request(path, { token: session.token })).status === 200);
  }
}

process.exitCode = failed ? 1 : 0;

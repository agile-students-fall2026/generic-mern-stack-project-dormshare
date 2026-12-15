import assert from 'node:assert/strict';
import { describe, it } from 'mocha';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(
  new URL('../../scripts/smoke-auth.mjs', import.meta.url)
);

const email = 'fixture@nyu.edu';
const wrongEmail = 'wrong@nyu.edu';
const password = 'synthetic-fixture-password';
const token = 'synthetic-fixture-token';

async function runSmoke({
  loginEmail = email,
  profileEmail = loginEmail,
  profileId = 'fixture-id',
} = {}) {
  const loginUser = {
    id: 'fixture-id',
    email: loginEmail,
    emailVerified: true,
    isDemo: false,
  };

  const profileUser = {
    ...loginUser,
    id: profileId,
    email: profileEmail,
  };

  const server = createServer((req, res) => {
    req.resume();

    const signedIn =
      req.headers.authorization === `Bearer ${token}`;

    let status = 404;
    let body = {};

    if (req.url === '/api/health') {
      status = 200;
      body = { status: 'ok' };
    } else if (req.url === '/api/auth/login') {
      status = 200;
      body = { token, user: loginUser };
    } else if ([
      '/api/users/me',
      '/api/owner/dashboard',
      '/api/notifications',
    ].includes(req.url)) {
      status = signedIn ? 200 : 401;
      body = signedIn ? { user: profileUser } : {};
    }

    res.writeHead(status, {
      'Content-Type': 'application/json',
      Connection: 'close',
    });
    res.end(JSON.stringify(body));
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  try {
    const result = await promisify(execFile)(
      process.execPath,
      [script],
      {
        timeout: 10000,
        env: {
          SMOKE_BASE_URL:
            `http://127.0.0.1:${server.address().port}`,
          SMOKE_EMAIL: '  Fixture@NYU.EDU  ',
          SMOKE_PASSWORD: password,
        },
      }
    ).then(
      ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
      error => ({
        code: error.code,
        stdout: error.stdout ?? '',
        stderr: error.stderr ?? '',
      })
    );

    for (const secret of [email, wrongEmail, password, token]) {
      assert.equal(
        (result.stdout + result.stderr)
          .toLowerCase().includes(secret.toLowerCase()),
        false,
        'Smoke check must not expose account details or secrets'
      );
    }

    return result;
  } finally {
    await new Promise((resolve, reject) =>
      server.close(error => error ? reject(error) : resolve())
    );
  }
}

describe('Production authentication smoke checker (#267)', function () {
  this.timeout(15000);

  it('passes all 11 checks for the intended verified account', async () => {
    const result = await runSmoke();

    assert.equal(result.code, 0);
    assert.equal(result.stderr, '');
    assert.equal(
      result.stdout.split('\n')
        .filter(line => line.startsWith('PASS:')).length,
      11
    );
  });

  it('rejects a consistently returned wrong verified account', async () => {
    const result = await runSmoke({
      loginEmail: wrongEmail,
    });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /FAIL: Verified account sign-in/);
  });

  it('rejects a mismatched email during session revalidation', async () => {
    const result = await runSmoke({
      profileEmail: wrongEmail,
    });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /FAIL: Session revalidation/);
  });

  it('rejects a mismatched user ID during session revalidation', async () => {
    const result = await runSmoke({
      profileId: 'different-id',
    });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /FAIL: Session revalidation/);
  });
});

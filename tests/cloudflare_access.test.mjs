import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';
import { verifyAccess } from '../cloudflare/access.mjs';

const teamDomain = 'polo-team.cloudflareaccess.com';
const audience = 'polo-admin-audience';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256', use: 'sig' };
const originalFetch = globalThis.fetch;

function token(claimOverrides = {}, signingKey = privateKey) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'test-key' })).toString('base64url');
  const claims = Buffer.from(JSON.stringify({
    iss: `https://${teamDomain}`,
    aud: [audience],
    exp: Math.floor(Date.now() / 1000) + 60,
    email: 'admin@example.com',
    name: 'Store Admin',
    ...claimOverrides,
  })).toString('base64url');
  const input = `${header}.${claims}`;
  return `${input}.${sign('RSA-SHA256', Buffer.from(input), signingKey).toString('base64url')}`;
}

function request(assertion) {
  return new Request('https://store.example.com/admin', {
    headers: assertion ? { 'Cf-Access-Jwt-Assertion': assertion } : {},
  });
}

const env = {
  ACCESS_TEAM_DOMAIN: teamDomain,
  ACCESS_AUD: audience,
  ADMIN_EMAIL: 'admin@example.com',
};

test('Cloudflare Access accepts a valid signed identity for the configured admin', async () => {
  globalThis.fetch = async (url) => {
    assert.equal(String(url), `https://${teamDomain}/cdn-cgi/access/certs`);
    return Response.json({ keys: [jwk] });
  };
  try {
    assert.deepEqual(await verifyAccess(request(token()), env), {
      email: 'admin@example.com',
      name: 'Store Admin',
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Cloudflare Access rejects missing, expired, wrong-audience, and unauthorized identities', async () => {
  globalThis.fetch = async () => Response.json({ keys: [jwk] });
  try {
    await assert.rejects(verifyAccess(request(), env), { status: 401 });
    await assert.rejects(verifyAccess(request(token({
      exp: Math.floor(Date.now() / 1000) - 1,
    })), env), { status: 401 });
    await assert.rejects(verifyAccess(request(token({ aud: ['other-audience'] })), env), { status: 401 });
    await assert.rejects(verifyAccess(request(token({ email: 'other@example.com' })), env), { status: 403 });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Cloudflare Access rejects a modified JWT signature', async () => {
  globalThis.fetch = async () => Response.json({ keys: [jwk] });
  try {
    const assertion = token();
    const parts = assertion.split('.');
    parts[1] = Buffer.from(JSON.stringify({
      iss: `https://${teamDomain}`,
      aud: [audience],
      exp: Math.floor(Date.now() / 1000) + 60,
      email: 'admin@example.com',
    })).toString('base64url');
    await assert.rejects(verifyAccess(request(parts.join('.')), env), { status: 401 });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

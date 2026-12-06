import validation from '../server/validation.js';

const InputError = validation.InputError;
let keysCache;

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function decodeJwtPart(value) {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}

async function accessKeys(teamDomain, forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && keysCache && keysCache.domain === teamDomain && keysCache.expiresAt > now) {
    return keysCache.keys;
  }
  const response = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!response.ok) throw new Error(`Could not load Cloudflare Access signing keys (${response.status}).`);
  const { keys } = await response.json();
  if (!Array.isArray(keys) || keys.length === 0) throw new Error('Cloudflare Access returned no signing keys.');
  keysCache = { domain: teamDomain, keys, expiresAt: now + 60 * 60 * 1000 };
  return keys;
}

export async function verifyAccess(request, env) {
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) throw new InputError('Sign in through Cloudflare Access to continue.', 401);
  const parts = token.split('.');
  if (parts.length !== 3) throw new InputError('Invalid Cloudflare Access identity.', 401);

  let header;
  let claims;
  try {
    header = decodeJwtPart(parts[0]);
    claims = decodeJwtPart(parts[1]);
  } catch {
    throw new InputError('Invalid Cloudflare Access identity.', 401);
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') {
    throw new InputError('Invalid Cloudflare Access identity.', 401);
  }

  const teamDomain = String(env.ACCESS_TEAM_DOMAIN || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const expectedAudience = String(env.ACCESS_AUD || '');
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const now = Math.floor(Date.now() / 1000);
  if (!teamDomain || !expectedAudience || claims.iss !== `https://${teamDomain}` ||
      !audiences.includes(expectedAudience) || !Number.isFinite(claims.exp) || claims.exp <= now ||
      (Number.isFinite(claims.nbf) && claims.nbf > now)) {
    throw new InputError('Cloudflare Access identity is expired or not authorized.', 401);
  }

  let keys = await accessKeys(teamDomain);
  let jwk = keys.find((key) => key.kid === header.kid);
  if (!jwk) {
    keys = await accessKeys(teamDomain, true);
    jwk = keys.find((key) => key.kid === header.kid);
  }
  if (!jwk) throw new InputError('Cloudflare Access signing key was not found.', 401);

  let valid = false;
  try {
    const key = await crypto.subtle.importKey('jwk', jwk, {
      name: 'RSASSA-PKCS1-v1_5',
      hash: 'SHA-256',
    }, false, ['verify']);
    valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      decodeBase64Url(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
  } catch {
    valid = false;
  }
  if (!valid) throw new InputError('Cloudflare Access identity could not be verified.', 401);

  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
  const allowedEmail = String(env.ADMIN_EMAIL || '').trim().toLowerCase();
  if (!email || !allowedEmail || email !== allowedEmail) {
    throw new InputError('This Cloudflare identity is not authorized as a store administrator.', 403);
  }
  return { email, name: typeof claims.name === 'string' ? claims.name : email };
}

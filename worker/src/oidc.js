// Is this request from this repository's own GitHub Actions run? Actions can ask GitHub for a short-lived token that
// says which repository and workflow it is. Checking GitHub's signature on it means no password has to be stored
// at either end.
const ISSUER = 'https://token.actions.githubusercontent.com';
export const AUDIENCE = 'nuclearbills-alerts';
let keys = null, fetched = 0;

const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const part = s => JSON.parse(new TextDecoder().decode(bytes(s)));

async function keyFor(kid, get) {
  if (!keys || Date.now() - fetched > 3600e3 || !keys.some(k => k.kid === kid)) {
    const res = await get(`${ISSUER}/.well-known/jwks`);
    if (!res.ok) throw new Error(`GitHub's keys: HTTP ${res.status}`);
    keys = (await res.json()).keys; fetched = Date.now();
  }
  return keys.find(k => k.kid === kid);
}

export async function fromActions(token, { repository, ownerId }, { get = fetch, now = Date.now() } = {}) {
  try {
    const [h, p, s] = String(token).split('.');
    if (!s) return false;
    const head = part(h), claims = part(p);
    if (head.alg !== 'RS256' || claims.iss !== ISSUER || claims.aud !== AUDIENCE) return false;
    if (claims.exp * 1000 < now || (claims.nbf || 0) * 1000 > now + 60e3) return false;
    if (claims.repository !== repository || String(claims.repository_owner_id) !== String(ownerId)) return false;
    if (!['schedule', 'workflow_dispatch', 'push', 'workflow_run'].includes(claims.event_name)) return false;
    const jwk = await keyFor(head.kid, get);
    if (!jwk) return false;
    const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, bytes(s), new TextEncoder().encode(`${h}.${p}`));
  } catch (e) { console.error('oidc:', e.message); return false; }
}

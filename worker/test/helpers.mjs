// Runs the Worker in Miniflare (the same runtime as Cloudflare's) with a fresh D1, emails kept in the outbox.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TOKEN = 'test-token';
export const SITE = 'https://leonmgarcia.com/nuclearbills/';
export const ORIGIN = 'https://leonmgarcia.com';

export async function worker(vars = {}, options = {}) {
  const packed = Boolean(process.env.PACKED);      // the one file that goes to Cloudflare, with the settings it carries
  const mf = new Miniflare({
    modules: true, scriptPath: path.join(DIR, packed ? 'dist/_worker.js' : 'src/index.js'), modulesRoot: DIR, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    compatibilityDate: '2026-08-01', d1Databases: ['DB'],
    bindings: { ...(packed ? {} : { SITE_URL: SITE, ALLOWED_ORIGINS: ORIGIN, MAIL_FROM: 'Nuclear Bills <bills@leonmgarcia.com>', REPOSITORY: 'leongarcia2023/nuclearbills', REPOSITORY_OWNER_ID: '216680026' }), EMAIL_MODE: 'log', TEST_TOKEN: TOKEN, ...vars },
    ...options,
  });
  const url = String(await mf.ready).replace(/\/$/, '');
  const db = await mf.getD1Database('DB');
  const call = async (method, p, body, headers = {}) => {
    const res = await fetch(url + p, { method, headers: { ...(body != null ? { 'content-type': 'application/json' } : {}), ...headers }, body: body == null ? undefined : typeof body === 'string' ? body : JSON.stringify(body), redirect: 'manual' });
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  };
  const internal = (p, body) => call('POST', p, body, { authorization: `Bearer ${TOKEN}` });
  const site = (p, body) => call('POST', p, body, { origin: ORIGIN });
  const outbox = async () => (await db.prepare('SELECT * FROM outbox ORDER BY id').all()).results;
  return { mf, url, db, call, internal, site, outbox, close: () => mf.dispose() };
}
export const linkToken = (text, param) => (text.match(new RegExp(`[?&]${param}=([A-Za-z0-9_.-]+)`)) || [])[1];

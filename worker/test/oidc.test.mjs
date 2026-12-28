import test from 'node:test';
import assert from 'node:assert/strict';
import { fromActions, AUDIENCE } from '../src/oidc.js';

const b64 = x => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
const me = { repository: 'leongarcia2023/nuclearbills', ownerId: '216680026' };

test("only this repository's own workflow runs get in", async () => {
  const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const other = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', publicKey)), kid: 'k1' };
  let asked = 0;
  const get = async url => { asked++; assert.equal(url, 'https://token.actions.githubusercontent.com/.well-known/jwks'); return { ok: true, json: async () => ({ keys: [jwk] }) }; };
  const now = Date.parse('2026-12-28T12:00:00Z'), sec = now / 1000;
  const good = { iss: 'https://token.actions.githubusercontent.com', aud: AUDIENCE, repository: me.repository, repository_owner_id: '216680026', event_name: 'schedule', ref: 'refs/heads/main', nbf: sec - 10, exp: sec + 300 };
  const sign = async (claims, key = privateKey, head = { alg: 'RS256', kid: 'k1', typ: 'JWT' }) => {
    const body = `${b64(head)}.${b64(claims)}`;
    return `${body}.${Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(body))).toString('base64url')}`;
  };
  const check = async t => fromActions(t, me, { get, now });
  assert.equal(await check(await sign(good)), true);
  assert.equal(await check(await sign({ ...good, repository: 'someone/nuclearbills' })), false, "someone else's repository");
  assert.equal(await check(await sign({ ...good, repository_owner_id: '1' })), false, 'the name taken over by another account');
  assert.equal(await check(await sign({ ...good, aud: 'https://github.com/leongarcia2023' })), false, 'a token meant for something else');
  assert.equal(await check(await sign({ ...good, exp: sec - 1 })), false, 'expired');
  assert.equal(await check(await sign({ ...good, event_name: 'pull_request' })), false, 'a pull request');
  assert.equal(await check(await sign(good, other.privateKey)), false, 'signed by someone else');
  assert.equal(await check(await sign(good, privateKey, { alg: 'none', kid: 'k1' })), false);
  const t = await sign(good);
  assert.equal(await check(t.replace(/\.[^.]+\./, `.${b64({ ...good, ref: 'x' })}.`)), false, 'altered after signing');
  assert.equal(await check('nonsense'), false);
  assert.equal(asked, 1, "GitHub's keys are fetched once and kept");
});

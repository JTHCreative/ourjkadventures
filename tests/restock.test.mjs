// "tell me when it's back", for a sold-out size (server/restock.js): signing up only while it's sold out, one email
// per person sent by the owner once it's back on the shelf, and the stop link takes the address off this list too.
// Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../site/_worker.js';
import { _resetCaches } from '../server/firebase.js';
import { _resetShopCache } from '../server/shop.js';
import { _resetCatalogCache } from '../server/catalog.js';
import { fakeWorld, sign, env as baseEnv } from './helpers.mjs';

const products = JSON.parse(fs.readFileSync(new URL('../site/products.json', import.meta.url)));
const OWNER = 'owner@example.com';
const str = (s) => ({ stringValue: s });
// the fake Square: V_AUS has 3 on the shelf, V_AUS_L 48, V_POM none
const LINKS = { aussie: 'V_AUS', 'aussie:large': 'V_AUS_L', pomeranian: 'V_POM', 'pomeranian:large': 'V_AUS_L' };

function setup({ open = true } = {}) {
  _resetCaches();
  _resetShopCache();
  _resetCatalogCache();
  const w = fakeWorld();
  w.g.docs['settings/shop'] = { open: { booleanValue: open } };
  w.g.docs['settings/square_sandbox'] = Object.fromEntries(Object.entries(LINKS).map(([k, v]) => [k, str(v)]));
  const sent = [];
  const fetchFn = async (url, opts = {}) => {
    const u = String(url);
    if (u.startsWith('https://cloudflare-dns.com/dns-query')) {
      const name = new URL(u).searchParams.get('name');
      return name === 'example.com' ? Response.json({ Status: 0, Answer: [{ type: 15, data: '10 mail.example.com.' }] }) : Response.json({ Status: 3 });
    }
    if (u.startsWith('https://api.resend.com/')) {
      const list = u.endsWith('/batch') ? JSON.parse(opts.body) : [JSON.parse(opts.body)];
      sent.push(...list);
      return Response.json(u.endsWith('/batch') ? { data: list.map((_, i) => ({ id: 'e' + i })) } : { id: 'e1' });
    }
    return w.fetchFn(url, opts);
  };
  globalThis.fetch = fetchFn;
  const ASSETS = { fetch: async () => Response.json(products) };
  const env = { ...baseEnv, ADMIN_EMAILS: OWNER, ASSETS, RESEND_API_KEY: 're_test' };
  const call = async (method, path, { token, body, ip = '1.2.3.4' } = {}) => {
    const headers = { 'CF-Connecting-IP': ip };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return worker.fetch(new Request('https://x.test' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  };
  return { ...w, env, call, sent };
}
const owner = () => sign({ email: OWNER });
const back = async (s, key, email, opts) => { const r = await s.call('POST', '/api/notify/back', { body: { key, email }, ...opts }); return [r.status, await r.json()]; };
const summary = async (s) => (await (await s.call('GET', '/api/admin/restock', { token: await owner() })).json());

test('signing up works only for a size that is sold out right now, and sends nothing', async () => {
  const s = setup();
  assert.deepEqual(await back(s, 'pomeranian', 'Pup@Example.com'), [200, { status: 'added' }]);
  assert.deepEqual(await back(s, 'pomeranian', 'pup@example.com'), [200, { status: 'already' }]);
  // on the shelf: nothing to wait for
  assert.deepEqual(await back(s, 'aussie', 'pup@example.com'), [409, { error: 'in stock' }]);
  // a size we don't sell, a bad address, a domain that takes no mail
  assert.deepEqual(await back(s, 'corgi:large', 'pup@example.com'), [400, { error: 'key' }]);
  assert.deepEqual(await back(s, 'pomeranian', 'pup@'), [400, { error: 'email' }]);
  assert.deepEqual((await back(s, 'pomeranian', 'pup@gmial-typo.test'))[1], { error: 'domain' });
  assert.equal(s.sent.length, 0);
  const sum = await summary(s);
  assert.deepEqual(sum.sizes.map((x) => [x.key, x.name, x.waiting, x.stock]), [['pomeranian', 'pomeranian pin', 1, 0]]);
  assert.equal(sum.sizes[0].preview.subject, 'the pomeranian pin is back!');
});

test('only the owner sees the lists or sends, and only once the size is back and the shop is open', async () => {
  const s = setup();
  await back(s, 'pomeranian', 'pup@example.com');
  assert.equal((await s.call('GET', '/api/admin/restock')).status, 401);
  assert.equal((await s.call('GET', '/api/admin/restock', { token: await sign({ email: 'someone@example.com' }) })).status, 403);
  // still sold out: nothing goes
  const early = await s.call('POST', '/api/admin/restock', { token: await owner(), body: { key: 'pomeranian' } });
  assert.equal(early.status, 400);
  assert.equal((await early.json()).error, 'not back yet');
  // restocked (here: linked to an item with some on the shelf), and sent once
  s.g.docs['settings/square_sandbox'].pomeranian = str('V_AUS');
  _resetCatalogCache();
  const r = await (await s.call('POST', '/api/admin/restock', { token: await owner(), body: { key: 'pomeranian' } })).json();
  assert.equal(r.sent, 1);
  assert.equal(s.sent.length, 1);
  assert.deepEqual(s.sent[0].to, ['pup@example.com']);
  assert.equal(s.sent[0].subject, 'the pomeranian pin is back!');
  assert.match(s.sent[0].text, /https:\/\/x\.test\/pup-club\/pomeranian/);
  // kept on the list, marked emailed: a second press sends nothing more
  const again = await (await s.call('POST', '/api/admin/restock', { token: await owner(), body: { key: 'pomeranian' } })).json();
  assert.equal(again.sent, 0);
  assert.equal(s.sent.length, 1);
  assert.deepEqual((await summary(s)).sizes.map((x) => [x.waiting, x.emailed]), [[0, 1]]);
});

test('the stop link in any of our emails takes the address off the back-in-stock lists too', async () => {
  const s = setup();
  await back(s, 'pomeranian', 'pup@example.com');
  s.g.docs['settings/square_sandbox'].pomeranian = str('V_AUS');
  _resetCatalogCache();
  await s.call('POST', '/api/admin/restock', { token: await owner(), body: { key: 'pomeranian' } });
  const code = /email\.html\?stop=([^\s]+)/.exec(s.sent[0].text)[1];
  const stop = await s.call('POST', '/api/notify/stop', { body: { code } });
  assert.deepEqual(await stop.json(), { stopped: true });
  assert.deepEqual((await summary(s)).sizes, []);
});

test('the owner can take one address off a size\'s list', async () => {
  const s = setup();
  await back(s, 'pomeranian', 'pup@example.com');
  const r = await (await s.call('DELETE', '/api/admin/restock/person', { token: await owner(), body: { key: 'pomeranian', email: 'pup@example.com' } })).json();
  assert.equal(r.removed.email, 'pup@example.com');
  assert.deepEqual(r.sizes, []);
});

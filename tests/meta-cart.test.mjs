// Tests for a cart from Meta's shop on Facebook and Instagram: /checkout?products=<square id>:<qty>,... is read back as
// our own bag keys by /api/meta-cart (server/meta-cart.js), and no Square id ever reaches the browser's catalog.
// Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../site/_worker.js';
import { _resetCaches } from '../server/firebase.js';
import { _resetShopCache } from '../server/shop.js';
import { _resetCatalogCache } from '../server/catalog.js';
import { parseProducts, toLines } from '../server/meta-cart.js';
import { fakeWorld, env as baseEnv } from './helpers.mjs';

const products = JSON.parse(fs.readFileSync(new URL('../site/products.json', import.meta.url)));
const str = (s) => ({ stringValue: s });

function setup() {
  _resetCaches();
  _resetShopCache();
  _resetCatalogCache();
  const w = fakeWorld();
  w.g.docs['settings/shop'] = { open: { booleanValue: true } };
  w.g.docs['settings/square_sandbox'] = { aussie: str('V_AUS'), 'aussie:large': str('V_AUS_L'), pomeranian: str('V_POM') };
  globalThis.fetch = w.fetchFn;
  return { ...w, env: { ...baseEnv, ASSETS: { fetch: async () => Response.json(products) } } };
}
const cart = async (env, query) => worker.fetch(new Request('https://x.test/api/meta-cart' + query), env);

test('meta\'s products list is read as id and quantity pairs, and nothing odd gets through', () => {
  assert.deepEqual(parseProducts('A:3,B:1'), [{ id: 'A', qty: 3 }, { id: 'B', qty: 1 }]);
  // the same product twice is added up, never past 20
  assert.deepEqual(parseProducts('A:2,A:3'), [{ id: 'A', qty: 5 }]);
  assert.deepEqual(parseProducts('A:50'), [{ id: 'A', qty: 20 }]);
  // no quantity means one
  assert.deepEqual(parseProducts('A'), [{ id: 'A', qty: 1 }]);
  // nonsense, zero, negatives, fractions, extra colons and odd characters are dropped
  assert.deepEqual(parseProducts('A:0,B:-1,C:1.5,D:x,E:1:2,<script>:1,,'), []);
  assert.deepEqual(parseProducts(''), []);
  assert.deepEqual(parseProducts(null), []);
  // unknown ids are counted, not guessed
  assert.deepEqual(toLines([{ id: 'X', qty: 1 }, { id: 'A', qty: 2 }], { A: 'aussie' }), { lines: [{ key: 'aussie', qty: 2 }], missing: 1 });
  // an id that is the name of something every object has is still unknown
  assert.deepEqual(toLines([{ id: 'constructor', qty: 1 }], {}), { lines: [], missing: 1 });
});

test('square item ids (what meta\'s catalog uses) and variation ids both become our bag keys', async () => {
  const { env } = setup();
  // the address is encoded the way meta sends it: %3A for the colon and %2C for the comma
  const r = await cart(env, '?products=I_AUS%3A2%2CI_AUS_L%3A1%2CV_POM%3A3&cart_origin=instagram');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { lines: [{ key: 'aussie', qty: 2 }, { key: 'aussie:large', qty: 1 }, { key: 'pomeranian', qty: 3 }], missing: 0 });
});

test('ids that aren\'t on the site are counted as missing, and an empty list is just empty', async () => {
  const { env } = setup();
  // I_OLD is in square but not linked to anything on the site
  assert.deepEqual(await (await cart(env, '?products=I_OLD%3A1%2CNOPE%3A2%2CI_AUS%3A1')).json(), { lines: [{ key: 'aussie', qty: 1 }], missing: 2 });
  assert.deepEqual(await (await cart(env, '')).json(), { lines: [], missing: 0 });
  assert.equal((await worker.fetch(new Request('https://x.test/api/meta-cart?products=I_AUS%3A1', { method: 'POST' }), env)).status, 405);
});

test('the browser\'s catalog still carries no square ids', async () => {
  const { env } = setup();
  const text = await (await worker.fetch(new Request('https://x.test/api/catalog'), env)).text();
  for (const id of ['I_AUS', 'V_AUS', 'I_POM', 'V_POM']) assert.equal(text.includes(id), false, id);
  assert.equal(text.includes('metaIds'), false);
});

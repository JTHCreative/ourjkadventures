// Tests for a product's add-ons: the bay area board's frame and custom message, priced by Square modifiers.
// Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../site/_worker.js';
import { _resetCaches } from '../server/firebase.js';
import { _resetShopCache } from '../server/shop.js';
import { _resetCatalogCache } from '../server/catalog.js';
import { cleanBoardMessage } from '../server/checkout.js';
import { fakeWorld, env as baseEnv } from './helpers.mjs';

const products = JSON.parse(fs.readFileSync(new URL('../site/products.json', import.meta.url)));
const str = (s) => ({ stringValue: s });
const BOARD = 'bay-area-pin-board';
const ALL = { aussie: 'V_AUS', [BOARD]: 'V_AUS_L', [BOARD + '+frame']: 'M_FRAME', [BOARD + '+message']: 'M_MSG' };

function setup(links = ALL) {
  _resetCaches(); _resetShopCache(); _resetCatalogCache();
  const w = fakeWorld();
  w.g.docs['settings/shop'] = { open: { booleanValue: true } };
  w.g.docs['settings/square_sandbox'] = Object.fromEntries(Object.entries(links).map(([k, v]) => [k, str(v)]));
  globalThis.fetch = w.fetchFn;
  return { ...w, env: { ...baseEnv, ASSETS: { fetch: async () => Response.json(products) } } };
}
const HOME = { name: 'pup person', email: 'buyer@example.com', line1: '1 main st', line2: '', city: 'oakland', state: 'CA', zip: '94607' };
const post = (env, path, items, extra = {}) => worker.fetch(new Request('https://x.test' + path, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ items, ship_to: HOME, heard_from: 'google', ...extra })
}), env);
const catalog = async (env) => (await worker.fetch(new Request('https://x.test/api/catalog'), env)).json();

test('the catalog offers the board\'s add-ons with Square\'s prices, only once they are linked', async () => {
  let { env } = setup();
  const board = (await catalog(env)).items.find((p) => p.slug === BOARD);
  assert.deepEqual(board.addons, [
    { id: 'frame', name: 'frame', label: 'add a light wood frame', price_cents: 3500 },
    { id: 'message', name: 'custom message', label: 'add a message printed on the map', price_cents: 1500, letters: 40 }
  ]);
  assert.equal(JSON.stringify(board).includes('M_FRAME'), false);
  // only the frame linked: only the frame offered. nothing linked, or the board itself unlinked: no add-ons
  ({ env } = setup({ [BOARD]: 'V_AUS_L', [BOARD + '+frame']: 'M_FRAME' }));
  assert.deepEqual((await catalog(env)).items.find((p) => p.slug === BOARD).addons.map((a) => a.id), ['frame']);
  ({ env } = setup({ [BOARD + '+frame']: 'M_FRAME' }));
  assert.equal((await catalog(env)).items.find((p) => p.slug === BOARD).addons, undefined);
  // a pin has none
  assert.equal((await catalog(env)).items.find((p) => p.slug === 'aussie').addons, undefined);
});

test('a board with a frame and a message: Square modifiers on the line, the words in its note, priced by Square', async () => {
  const { env, sq } = setup();
  const r = await post(env, '/api/checkout', [{ key: BOARD + '+frame+message', qty: 1, message: '  the  huis,\nest. 2019 ' }, { key: BOARD, qty: 1 }]);
  assert.equal(r.status, 200);
  const order = sq.links.at(-1).order;
  // (the hosted page takes no uids; the quote below goes through Square's uid check)
  assert.deepEqual(order.line_items.map((l) => [l.catalog_object_id, (l.modifiers || []).map((m) => m.catalog_object_id), l.note || '']), [
    ['V_AUS_L', ['M_FRAME', 'M_MSG'], 'print on the board: "the huis, est. 2019"'],
    ['V_AUS_L', [], '']
  ]);
  assert.ok(sq.links.at(-1).payment_note.includes('print on the board: "the huis, est. 2019"'));
  // the summary: board $15 (this fake's price) + frame $35 + message $15, and a plain board $15
  const q = await (await post(env, '/api/checkout/quote', [{ key: BOARD + '+frame+message', qty: 2, message: 'hi' }, { key: BOARD + '+frame', qty: 1 }])).json();
  assert.deepEqual(q.lines, [{ key: BOARD + '+frame+message', qty: 2, cents: 13000 }, { key: BOARD + '+frame', qty: 1, cents: 5000 }]);
  assert.equal(q.items_cents, 18000);
});

test('a message add-on needs its words, up to its letters; and add-ons that aren\'t linked can\'t be bought', async () => {
  const { env, sq } = setup({ aussie: 'V_AUS', [BOARD]: 'V_AUS_L', [BOARD + '+message']: 'M_MSG' });
  for (const message of [undefined, '', '   ', 'x'.repeat(41), 42]) {
    const r = await post(env, '/api/checkout', [{ key: BOARD + '+message', qty: 1, message }]);
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { error: 'message', key: BOARD + '+message', letters: 40 });
  }
  assert.equal((await post(env, '/api/checkout', [{ key: BOARD + '+message', qty: 1, message: 'x'.repeat(40) }])).status, 200);
  assert.equal((await post(env, '/api/checkout', [{ key: BOARD + '+frame', qty: 1 }])).status, 400);
  assert.equal((await post(env, '/api/checkout', [{ key: 'aussie+message', qty: 1, message: 'hi' }])).status, 400);
  assert.equal((await post(env, '/api/checkout', [{ key: BOARD + '+message+message', qty: 1, message: 'hi' }])).status, 400);
  assert.equal(sq.links.length, 1);
  assert.equal(cleanBoardMessage('a​b\u0007c', 40), 'a b c');
});

test('boards with and without add-ons come off one shelf', async () => {
  const { env, sq } = setup();
  sq.stock.V_AUS_L = 2;
  const r = await post(env, '/api/checkout', [{ key: BOARD, qty: 1 }, { key: BOARD + '+frame', qty: 2 }]);
  assert.equal(r.status, 409);
  assert.deepEqual((await r.json()).items, [{ key: BOARD, stock: 2 }, { key: BOARD + '+frame', stock: 2 }]);
  assert.equal((await post(env, '/api/checkout', [{ key: BOARD, qty: 1 }, { key: BOARD + '+frame', qty: 1 }])).status, 200);
});

test('a board with add-ons still pays for ground shipping', async () => {
  const { env, sq } = setup();
  assert.equal((await post(env, '/api/checkout', [{ key: 'aussie', qty: 3 }, { key: BOARD + '+frame', qty: 1 }])).status, 200);
  assert.equal(sq.links.at(-1).order.service_charges[0].amount_money.amount, 700);
});

test('/admin names a board with its add-ons and shows the words to print', async () => {
  const { env } = setup();
  const { namer } = await import('../server/shipped.js');
  const name = await namer(env, 'https://x.test', globalThis.fetch);
  assert.deepEqual(name({ catalog_object_id: 'V_AUS_L', quantity: '1', modifiers: [{ name: 'Frame' }, { name: 'Custom Message' }], note: 'print on the board: "the huis"' }),
    { name: 'bay area pin board, with frame and custom message', qty: 1, slug: BOARD, path: '/bay-area-pin-board', message: 'the huis' });
  assert.equal(name({ catalog_object_id: 'V_AUS', quantity: '2' }).name, 'aussie pin');
});

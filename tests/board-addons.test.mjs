// Tests for a board's add-ons: a frame and names, priced by Square modifiers on the board's own Square item.
// Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../site/_worker.js';
import { _resetCaches } from '../server/firebase.js';
import { _resetShopCache } from '../server/shop.js';
import { _resetCatalogCache, addonsFor } from '../server/catalog.js';
import { fakeWorld, env as baseEnv } from './helpers.mjs';

const products = JSON.parse(fs.readFileSync(new URL('../site/products.json', import.meta.url)));
const str = (s) => ({ stringValue: s });
const BOARD = 'bay-area-pin-board';

function setup() {
  _resetCaches();
  _resetShopCache();
  _resetCatalogCache();
  const w = fakeWorld();
  w.g.docs['settings/shop'] = { open: { booleanValue: true } };
  w.g.docs['settings/square_sandbox'] = { aussie: str('V_AUS'), [BOARD]: str('V_BOARD') };
  globalThis.fetch = w.fetchFn;
  const env = { ...baseEnv, ASSETS: { fetch: async () => Response.json(products) } };
  return { ...w, env };
}
const HOME = { name: 'pup person', email: 'buyer@example.com', line1: '1 main st', line2: '', city: 'oakland', state: 'CA', zip: '94607' };
const post = (env, path, body) => worker.fetch(new Request('https://x.test' + path, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
}), env);
const quote = (env, items) => post(env, '/api/checkout/quote', { items });
const checkout = (env, items) => post(env, '/api/checkout', { items, ship_to: HOME, heard_from: 'google' });

test('the board offers its frame and names, priced by Square, with no Square ids shown', async () => {
  const { env } = setup();
  const c = await (await worker.fetch(new Request('https://x.test/api/catalog'), env)).json();
  const board = c.items.find((p) => p.slug === BOARD);
  assert.equal(board.sizes[0].price_cents, 7000);
  const [frame, custom] = board.sizes[0].addons;
  assert.equal(frame.id, 'frame');
  assert.equal(frame.none, 'no frame');
  // matched to Square's names whatever their capitals, each $35
  assert.deepEqual(frame.choices.map((x) => [x.id, x.price_cents]), [['white', 3500], ['black', 3500], ['brown', 3500]]);
  assert.deepEqual(custom.choices.map((x) => [x.id, x.price_cents, !!x.names, !!x.photo]), [['names', 1500, true, false], ['emojis', 3000, true, true]]);
  // a modifier list switched off on the item (its "white frame" at 1 cent) is never used
  assert.ok(!JSON.stringify(c).includes('"price_cents":1,'));
  assert.ok(!/M_WHITE|ML_FRAME|V_BOARD/.test(JSON.stringify(c)));
  // pins don't have any
  assert.equal(c.items.find((p) => p.slug === 'aussie').sizes[0].addons, undefined);
});

test('a choice with no matching modifier in Square is not offered', () => {
  const p = products.items.find((x) => x.slug === BOARD);
  const v = { modifier_lists: ['L1'] };
  const got = addonsFor(p, v, [
    { id: 'M1', name: 'White Frame', price_cents: 3500, list_id: 'L1' },
    { id: 'M2', name: 'brown frame', price_cents: 3500, list_id: 'OTHER' }
  ]);
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].choices.map((x) => x.id), ['white']);
  assert.deepEqual(addonsFor(p, v, []), []);
});

test('the quote adds the frame and names at Square prices', async () => {
  const { env } = setup();
  const r = await quote(env, [{ key: BOARD, qty: 1, addons: { frame: 'brown', custom: 'emojis' }, names: '  justin,   kitty and luna ' }]);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.items_cents, 7000 + 3500 + 3000);
  assert.deepEqual(j.lines, [{ key: BOARD, qty: 1, addons: { frame: 'brown', custom: 'emojis' }, names: 'justin, kitty and luna', cents: 13500 }]);
  // a board's shipping is in its price
  assert.deepEqual([j.shipping.free, j.shipping.cents], [true, 0]);
});

test('the Square order points at the modifiers and carries the names', async () => {
  const { env, sq } = setup();
  const r = await checkout(env, [
    { key: BOARD, qty: 1, addons: { frame: 'white', custom: 'names' }, names: 'justin & kitty' },
    { key: BOARD, qty: 1, addons: { custom: 'emojis' }, names: 'the hui family' },
    { key: BOARD, qty: 1 },
    { key: 'aussie', qty: 1 }
  ]);
  assert.equal(r.status, 200);
  const order = sq.links[0].order;
  const lines = order.line_items;
  assert.deepEqual(lines.map((l) => [l.catalog_object_id, l.quantity, (l.modifiers || []).map((m) => m.catalog_object_id)]), [
    ['V_BOARD', '1', ['M_WHITE', 'M_NAMES']],
    ['V_BOARD', '1', ['M_EMOJI']],
    ['V_BOARD', '1', []],
    ['V_AUS', '1', []]
  ]);
  assert.equal(lines[0].note, 'names: "justin & kitty"');
  assert.match(lines[1].note, /^names: "the hui family" \/ we'll email you for a photo of up to three/);
  assert.equal(lines[2].note, undefined);
  // the owner is reminded to ask for the photo
  assert.match(sq.links[0].payment_note, /names and emojis: email the buyer for a photo of up to 3/);
});

test('the same board with the same choices is one line', async () => {
  const { env } = setup();
  const one = { key: BOARD, qty: 1, addons: { frame: 'black', custom: 'names' }, names: 'jo' };
  const j = await (await quote(env, [one, { ...one, addons: { custom: 'names', frame: 'black' } }])).json();
  assert.deepEqual(j.lines.map((l) => l.qty), [2]);
  assert.equal(j.items_cents, 2 * (7000 + 3500 + 1500));
});

test('names are needed for a names choice, and kept short', async () => {
  const { env } = setup();
  let r = await quote(env, [{ key: BOARD, qty: 1, addons: { custom: 'names' } }]);
  assert.equal(r.status, 400);
  assert.deepEqual(await r.json(), { error: 'addons', key: BOARD, reason: 'names' });
  r = await quote(env, [{ key: BOARD, qty: 1, addons: { custom: 'names' }, names: 'x'.repeat(81) }]);
  assert.equal(r.status, 400);
  // names without a names choice are dropped, not painted
  const j = await (await quote(env, [{ key: BOARD, qty: 1, addons: { frame: 'white' }, names: 'sneaky' }])).json();
  assert.equal(j.lines[0].names, undefined);
});

test('a choice the shop does not offer is refused, never guessed', async () => {
  const { env } = setup();
  for (const addons of [{ frame: 'gold' }, { glitter: 'yes' }, { frame: 7 }, ['white']]) {
    const r = await quote(env, [{ key: BOARD, qty: 1, addons }]);
    assert.equal(r.status, 409, JSON.stringify(addons));
    assert.equal((await r.json()).error, 'addons');
  }
  // pins have no add-ons at all
  const r = await quote(env, [{ key: 'aussie', qty: 1, addons: { frame: 'white' } }]);
  assert.equal(r.status, 409);
});

test('boards with different choices share the shelf', async () => {
  const { env } = setup();
  // four boards on the shelf
  const r = await quote(env, [
    { key: BOARD, qty: 3, addons: { frame: 'white' } },
    { key: BOARD, qty: 2, addons: { frame: 'black' } }
  ]);
  assert.equal(r.status, 409);
  assert.deepEqual((await r.json()).items, [{ key: BOARD, stock: 4 }]);
});

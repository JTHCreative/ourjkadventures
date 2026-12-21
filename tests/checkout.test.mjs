// Tests for /api/catalog and /api/checkout: Square prices and stock, the open sign, and signed-in orders.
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
const str = (s) => ({ stringValue: s });

// shopOpen: true, false, or undefined for "no switch saved yet"
function setup(shopOpen, links = { aussie: 'V_AUS', 'aussie:large': 'V_AUS_L', pomeranian: 'V_POM' }) {
  _resetCaches();
  _resetShopCache();
  _resetCatalogCache();
  const w = fakeWorld();
  if (shopOpen !== undefined) w.g.docs['settings/shop'] = { open: { booleanValue: shopOpen } };
  w.g.docs['settings/square_sandbox'] = Object.fromEntries(Object.entries(links).map(([k, v]) => [k, str(v)]));
  globalThis.fetch = w.fetchFn;
  const env = { ...baseEnv, ASSETS: { fetch: async () => Response.json(products) } };
  return { ...w, env };
}
// every checkout carries where it ships (u.s. states only, see tests/ship-to.test.mjs)
const HOME = { name: 'pup person', email: 'buyer@example.com', line1: '1 main st', line2: '', city: 'oakland', state: 'CA', zip: '94607' };
const checkout = (env, items, token, extra = {}) => worker.fetch(new Request('https://x.test/api/checkout', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
  body: JSON.stringify({ items: items || [{ key: 'aussie', qty: 1 }], ship_to: HOME, heard_from: 'google', ...extra })
}), env);
const catalog = async (env) => (await worker.fetch(new Request('https://x.test/api/catalog'), env)).json();

test('the catalog takes prices and stock from Square for linked products only', async () => {
  const { env } = setup(true);
  const c = await catalog(env);
  assert.equal(c.open, true);
  const aussie = c.items.find((p) => p.slug === 'aussie');
  assert.deepEqual(aussie.sizes, [
    { size: 'standard', key: 'aussie', price_cents: 1200, stock: 3, inches: 1.25 },
    { size: 'large', key: 'aussie:large', price_cents: 1500, stock: 48, inches: 2 }
  ]);
  // ticked "sold out" in Square wins over the count
  assert.deepEqual(c.items.find((p) => p.slug === 'pomeranian').sizes, [{ size: 'standard', key: 'pomeranian', price_cents: 1200, stock: 0, inches: 1.25 }]);
  // not linked yet: on the site, but nothing to buy
  assert.deepEqual(c.items.find((p) => p.slug === 'corgi').sizes, []);
  assert.equal(JSON.stringify(c).includes('V_AUS'), false);
});

test('while the shop is closed the catalog shows no stock', async () => {
  const { env } = setup(false);
  const c = await catalog(env);
  assert.equal(c.open, false);
  assert.ok(c.items.every((p) => p.sizes.every((s) => s.stock === 0)));
});

test('the catalog is remembered for a minute', async () => {
  const { env, sq } = setup(true);
  await catalog(env);
  const n = sq.calls.length;
  await catalog(env);
  await catalog(env);
  assert.equal(sq.calls.length, n);
});

test('a closed shop refuses everyone, signed in or not', async () => {
  const { env, sq } = setup(false);
  assert.equal((await checkout(env, null, await sign({}))).status, 403);
  assert.equal(sq.links.length, 0);
});

test('no open sign at all, or a Firestore that cannot be reached, means closed', async () => {
  const { env, sq, g } = setup(undefined);
  assert.equal((await checkout(env)).status, 403);
  _resetShopCache();
  _resetCatalogCache();
  g.docs['settings/shop'] = { open: { booleanValue: true } };
  const down = { ...env, FIREBASE_SERVICE_ACCOUNT: '{"client_email":"x","private_key":"broken"}' };
  assert.equal((await checkout(down)).status, 403);
  assert.equal(sq.links.length, 0);
});

test('checkout points at the Square items, so Square lowers the stock, and never sends a price', async () => {
  const { env, sq } = setup(true);
  const r = await checkout(env, [{ key: 'aussie', qty: 2 }, { key: 'aussie:large', qty: 1 }, { key: 'aussie', qty: 1 }]);
  assert.equal(r.status, 200);
  assert.deepEqual(sq.links[0].order.line_items, [
    { catalog_object_id: 'V_AUS', quantity: '3' },
    { catalog_object_id: 'V_AUS_L', quantity: '1' }
  ]);
  assert.equal(JSON.stringify(sq.links[0].order).includes('price'), false);
  // no shipping choice sent (a bag from before the choice existed): the first one, ground, free on $51 of pins
  assert.equal(sq.links[0].payment_note, 'found us: google or ai search / free ground shipping (2 to 5 days)');
  const small = await checkout(env, [{ key: 'aussie', qty: 1 }]);
  assert.equal(small.status, 200);
  // the shipping line is on the order (Square refuses its shipping_fee option with its address form off)
  assert.deepEqual(sq.links[1].order.service_charges, [{
    uid: 'shipping', name: 'ground shipping (2 to 5 days)', amount_money: { amount: 499, currency: 'USD' },
    calculation_phase: 'TOTAL_PHASE', taxable: false
  }]);
  assert.equal(sq.links[1].checkout_options.shipping_fee, undefined);
});

test('the catalog lists the shipping choices, and checkout charges the one picked at our price', async () => {
  const { env, sq } = setup(true);
  const c = await catalog(env);
  assert.deepEqual(c.shipping.map((o) => [o.id, o.cents]), [['ground', 499], ['priority', 1300], ['express', 3600]]);
  assert.deepEqual(c.shipping.map((o) => [o.id, o.cents]), products.shipping.map((o) => [o.id, o.cents]));
  for (const [id, cents] of [['ground', 499], ['priority', 1300], ['express', 3600]]) {
    const r = await checkout(env, null, null, { shipping: id });
    assert.equal(r.status, 200, id);
    assert.equal(sq.links.at(-1).order.service_charges[0].amount_money.amount, cents);
    assert.ok(sq.links.at(-1).order.service_charges[0].name.startsWith(id + ' shipping'));
  }
});

test('ground is free when the pins come to $34, counted at Square prices; the others still cost', async () => {
  const { env, sq } = setup(true);
  const c = await catalog(env);
  assert.equal(c.shipping.find((o) => o.id === 'ground').free_over_cents, 3400);
  // $15 + $15 = $30: under, ground costs
  assert.equal((await checkout(env, [{ key: 'aussie:large', qty: 2 }])).status, 200);
  assert.equal(sq.links.at(-1).order.service_charges[0].amount_money.amount, 499);
  assert.equal(sq.links.at(-1).payment_note, 'found us: google or ai search');
  // $12 + $12 + $15 = $39: over, ground is free
  assert.equal((await checkout(env, [{ key: 'aussie', qty: 2 }, { key: 'aussie:large', qty: 1 }])).status, 200);
  assert.equal(sq.links.at(-1).order.service_charges, undefined);
  // $45 of pins: no shipping line to pay, and a note on the payment so the owner knows to send it ground
  assert.equal((await checkout(env, [{ key: 'aussie:large', qty: 3 }])).status, 200);
  assert.equal(sq.links.at(-1).order.service_charges, undefined);
  assert.equal(sq.links.at(-1).payment_note, 'found us: google or ai search / free ground shipping (2 to 5 days)');
  // priority and express are never free
  assert.equal((await checkout(env, [{ key: 'aussie:large', qty: 3 }], null, { shipping: 'priority' })).status, 200);
  assert.equal(sq.links.at(-1).order.service_charges[0].amount_money.amount, 1300);
});

test('a board ships free (its shipping is in its price), and shipping is only for the pins', async () => {
  const { env, sq } = setup(true, { aussie: 'V_AUS', 'aussie:large': 'V_AUS_L', 'bay-area-pin-board': 'V_AUS_L' });
  // only boards: no shipping line whatever speed was picked, and the owner is told the printer sends it
  assert.equal((await checkout(env, [{ key: 'bay-area-pin-board', qty: 3 }], null, { shipping: 'express' })).status, 200);
  let made = sq.links.at(-1);
  assert.equal(made.order.service_charges, undefined);
  assert.equal(made.order.fulfillments[0].shipment_details.shipping_type, 'board');
  assert.match(made.payment_note, /board: shipping is in its price, it ships on its own from printful/);
  assert.doesNotMatch(made.payment_note, /ground/);
  // a board and $45 of pins: the pins reach free ground by themselves, and the board doesn't get in the way
  assert.equal((await checkout(env, [{ key: 'aussie:large', qty: 3 }, { key: 'bay-area-pin-board', qty: 1 }])).status, 200);
  made = sq.links.at(-1);
  assert.equal(made.order.service_charges, undefined);
  assert.match(made.payment_note, /free ground shipping/);
  // a board and $12 of pins: the pins pay their shipping, at the speed picked
  assert.equal((await checkout(env, [{ key: 'aussie', qty: 1 }, { key: 'bay-area-pin-board', qty: 1 }], null, { shipping: 'priority' })).status, 200);
  made = sq.links.at(-1);
  assert.equal(made.order.service_charges[0].amount_money.amount, 1300);
  assert.equal(made.order.fulfillments[0].shipment_details.shipping_type, 'priority');
});

test('checkout refuses a shipping choice we do not offer, and ignores any price sent with it', async () => {
  const { env, sq } = setup(true);
  for (const shipping of ['free', '', null, 3600, { id: 'express' }]) {
    assert.equal((await checkout(env, null, null, { shipping })).status, 400, JSON.stringify(shipping));
  }
  assert.equal(sq.links.length, 0);
  const r = await checkout(env, null, null, { shipping: 'express', shipping_cents: 1, price: 1 });
  assert.equal(r.status, 200);
  assert.equal(sq.links[0].order.service_charges[0].amount_money.amount, 3600);
});

test('checkout refuses more than is on the shelf, checked fresh', async () => {
  const { env, sq } = setup(true);
  await catalog(env); // the one-minute list says 3 aussies
  sq.stock.V_AUS = 1; // the booth just sold two
  const r = await checkout(env, [{ key: 'aussie', qty: 2 }]);
  assert.equal(r.status, 409);
  assert.deepEqual((await r.json()).items, [{ key: 'aussie', stock: 1 }]);
  assert.equal((await checkout(env, [{ key: 'pomeranian', qty: 1 }])).status, 409);
  assert.equal(sq.links.length, 0);
});

test('checkout refuses keys it does not sell and silly quantities', async () => {
  const { env } = setup(true);
  for (const items of [[{ key: 'corgi', qty: 1 }], [{ key: 'aussie:huge', qty: 1 }], [{ slug: 'aussie', qty: 1 }],
    [{ key: 'aussie', qty: 0 }], [{ key: 'aussie', qty: 21 }], [{ key: 'aussie', qty: 15 }, { key: 'aussie', qty: 15 }]]) {
    assert.equal((await checkout(env, items)).status, 400, JSON.stringify(items));
  }
});

test('a signed-in checkout tags the order and notes it for order history', async () => {
  const { env, sq, g } = setup(true);
  const r = await checkout(env, null, await sign({}));
  assert.equal(r.status, 200);
  assert.deepEqual(sq.links[0].order.metadata, { heard_from: 'google', uid: 'uid123' });
  // Square refuses a pre-filled email together with the order's shipment: the email rides on the shipment
  assert.equal(sq.links[0].pre_populated_data, undefined);
  assert.equal(sq.links[0].order.fulfillments[0].shipment_details.recipient.email_address, 'buyer@example.com');
  assert.ok(g.docs['users/uid123/orders/ORDER_1']);
});

test('signed out, or with a bad ticket, checkout still works but nothing is tagged', async () => {
  const { env, sq, g } = setup(true);
  assert.equal((await checkout(env)).status, 200);
  assert.equal((await checkout(env, null, 'not-a-ticket')).status, 200);
  assert.deepEqual(sq.links[0].order.metadata, { heard_from: 'google' });
  assert.equal(sq.links[1].pre_populated_data, undefined);
  assert.deepEqual(Object.keys(g.docs).filter((k) => !k.startsWith('settings/')), []);
});

test('Square\'s page never offers a coupon box or loyalty rewards (no discounts, ever)', async () => {
  const { env, sq } = setup(true);
  assert.equal((await checkout(env)).status, 200);
  assert.equal(sq.links[0].checkout_options.enable_coupon, false);
  assert.equal(sq.links[0].checkout_options.enable_loyalty, false);
});

test('Square\'s page offers Apple Pay', async () => {
  const { env, sq } = setup(true);
  assert.equal((await checkout(env)).status, 200);
  assert.deepEqual(sq.links[0].checkout_options.accepted_payment_methods, { apple_pay: true });
});

test('sales tax is Square\'s own per-item tax (the booth\'s), never a rate typed into Cloudflare', async () => {
  const { env, sq } = setup(true);
  assert.equal((await checkout({ ...env, TAX_PERCENT: '9.25' })).status, 200);
  const order = sq.links[0].order;
  assert.deepEqual(order.pricing_options, { auto_apply_taxes: true });
  assert.equal(order.taxes, undefined);
  // and the shipping line is never taxed
  assert.equal(order.service_charges[0].taxable, false);
});

test('"how did you hear about us?" is required, listed in the catalog, and tagged on the Square order', async () => {
  const { env, sq } = setup(true);
  const c = await catalog(env);
  // the owner's list and order (2026-12-16); "somewhere else" asks where
  assert.deepEqual(c.heard_from.map((h) => h.label), ['social media', 'google or ai search', 'etsy', 'craft fair or market', 'peninsula humane society & spca', 'word of mouth', "i've bought from you before", 'somewhere else']);
  assert.deepEqual(c.heard_from.filter((h) => h.other).map((h) => h.id), ['somewhere-else']);
  assert.equal(c.heard_other_max, 100);
  // no answer, one that isn't ours, or an older choice no longer offered: refused before anything reaches Square
  assert.equal((await checkout(env, null, null, { heard_from: undefined })).status, 400);
  for (const old of ['tiktok', 'friends-family', 'instagram']) {
    const r = await checkout(env, null, null, { heard_from: old });
    assert.equal(r.status, 400, old);
    assert.equal((await r.json()).error, 'heard_from');
  }
  // "somewhere else" without their words: refused, and the page is told which box needs them
  const bare = await checkout(env, null, null, { heard_from: 'somewhere-else', heard_from_other: '   ' });
  assert.equal(bare.status, 400);
  assert.deepEqual(await bare.json(), { error: 'heard_from', reason: 'other' });
  assert.equal(sq.links.length, 0);
  // answered: the id on the order's metadata, and the words on the payment note in the Square dashboard
  assert.equal((await checkout(env, null, null, { heard_from: 'bought-before' })).status, 200);
  assert.equal(sq.links[0].order.metadata.heard_from, 'bought-before');
  assert.equal(sq.links[0].order.metadata.heard_from_other, undefined);
  assert.ok(sq.links[0].payment_note.startsWith("found us: i've bought from you before"));
  // somewhere else, with where: kept on the order (cleaned, at most 100 letters) and on the note
  assert.equal((await checkout(env, null, null, { heard_from: 'somewhere-else', heard_from_other: '  a <b>dog park</b>\nflyer ' + 'x'.repeat(200) })).status, 200);
  const other = sq.links[1].order.metadata.heard_from_other;
  assert.ok(other.startsWith('a  b dog park /b  flyer x'.replace(/\s+/g, ' ')));
  assert.equal(other.length, 100);
  assert.ok(sq.links[1].payment_note.startsWith('found us: somewhere else: a b dog park /b flyer'));
});

// Tests for promo codes (server/promo-codes.js): an order we hand over ourselves, so no address and no shipping. never
// money off a pin. The owner's side on /admin, checkout with a code, and handing the order over.
// Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../site/_worker.js';
import { _resetCaches } from '../server/firebase.js';
import { _resetShopCache } from '../server/shop.js';
import { _resetCatalogCache } from '../server/catalog.js';
import { cleanCode, codeStatus, countUse, WRONG_PER_DAY } from '../server/promo-codes.js';
import { view, movedEmail } from '../server/shipped.js';
import { thanksEmail } from '../server/square-webhook.js';
import { fakeWorld, sign, env as baseEnv } from './helpers.mjs';

const products = JSON.parse(fs.readFileSync(new URL('../site/products.json', import.meta.url)));
const str = (s) => ({ stringValue: s });
const OWNER = 'owner@example.com';
const CODES = '/api/admin/promo-codes';

function setup() {
  _resetCaches(); _resetShopCache(); _resetCatalogCache();
  const w = fakeWorld();
  w.g.docs['settings/shop'] = { open: { booleanValue: true } };
  w.g.docs['settings/square_sandbox'] = { aussie: str('V_AUS'), 'bay-area-pin-board': str('V_BOARD') };
  // reading and moving one order along, which the shared pretend Square doesn't do
  globalThis.fetch = async (url, opts = {}) => {
    const m = /\/v2\/orders\/(ORDER_\d+)$/.exec(String(url));
    const search = String(url).endsWith('/v2/orders/search');
    if (search) return Response.json({ orders: w.sq.orders.map((o) => o.order) });
    if (!m) return w.fetchFn(url, opts);
    const o = w.sq.orders.find((x) => x.order.id === m[1]).order;
    if (opts.method === 'PUT') {
      const ch = JSON.parse(opts.body).order.fulfillments[0];
      o.fulfillments[0].state = ch.state;
      Object.assign(o.fulfillments[0].shipment_details, ch.shipment_details || {});
    }
    return Response.json({ order: o });
  };
  const env = { ...baseEnv, SQUARE_APPLICATION_ID: 'sandbox-app', ADMIN_EMAILS: OWNER, ASSETS: { fetch: async () => Response.json(products) } };
  return { ...w, env };
}
async function call(env, method, path, body, email = OWNER) {
  const headers = { 'Content-Type': 'application/json', ...(email ? { Authorization: 'Bearer ' + (await sign({ email })) } : {}) };
  const res = await worker.fetch(new Request('https://x.test' + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  return { status: res.status, body: await res.json() };
}
const make = (env, extra = {}) => call(env, 'POST', CODES, { code: 'family 26', note: 'the cousins', starts: '2020-01-01', ends: '', max: 0, ...extra });
const quote = (env, extra = {}) => call(env, 'POST', '/api/checkout/quote', { items: [{ key: 'aussie', qty: 1 }], shipping: 'priority', promo_code: 'family26', ...extra }, null);
const pay = (env, extra = {}) => call(env, 'POST', '/api/checkout/pay', {
  items: [{ key: 'aussie', qty: 1 }], shipping: 'priority', promo_code: 'family26', ship_to: { name: 'cousin pup', email: 'cousin@example.com' },
  heard_from: 'google', source_id: 'cnon:card-nonce-ok', attempt: 'attempt-0001', ...extra
}, null);

test('codes are tidied, and their days are california days with both ends included', () => {
  assert.equal(cleanCode(' family-26 '), 'FAMILY26');
  for (const bad of ['ab', 'a/b/c', '', null, 'x'.repeat(21), 'émile']) assert.equal(cleanCode(bad), null);
  const c = { on: true, starts: '2026-12-01', ends: '2026-12-31', max: 2, uses: 0 };
  assert.equal(codeStatus(c, '2026-11-30'), 'scheduled');
  assert.equal(codeStatus(c, '2026-12-01'), 'live');
  assert.equal(codeStatus(c, '2026-12-31'), 'live');
  assert.equal(codeStatus(c, '2027-01-01'), 'ended');
  assert.equal(codeStatus({ ...c, uses: 2 }, '2026-12-05'), 'used up');
  assert.equal(codeStatus({ ...c, on: false }, '2026-12-05'), 'off');
  assert.equal(codeStatus({ ...c, ends: '' }, '2040-01-01'), 'live');
});

test('only the owner can see or make codes, and mistakes are refused', async () => {
  const { env, g } = setup();
  assert.equal((await call(env, 'GET', CODES, null, 'someone@example.com')).status, 403);
  assert.equal((await call(env, 'POST', CODES, { code: 'MINE', starts: '2020-01-01' }, null)).status, 401);
  for (const [extra, why] of [[{ code: '!!' }, 'code'], [{ starts: '' }, 'starts'], [{ ends: 'soon' }, 'ends'], [{ ends: '2019-01-01' }, 'backwards'],
    [{ ends: '2020-02-01' }, 'past'], [{ max: 1.5 }, 'max'], [{ max: -1 }, 'max'], [{ note: 'x'.repeat(101) }, 'note']]) {
    assert.equal((await make(env, extra)).body.error, why);
  }
  // a percent or an amount is nothing we know: it isn't kept
  const made = await make(env, { percent: 50, amount_off: 500 });
  assert.equal(made.body.made, 'FAMILY26');
  assert.equal(made.body.codes[0].status, 'live');
  assert.doesNotMatch(JSON.stringify(g.docs['promo_codes_sandbox/FAMILY26']), /percent|amount_off/);
  assert.equal((await make(env)).body.error, 'taken');
});

test('a code takes the shipping off and nothing else: the pin and its tax stay full price', async () => {
  const { env } = setup();
  await make(env);
  const q = (await quote(env)).body;
  assert.equal(q.promo_code, 'FAMILY26');
  assert.deepEqual([q.items_cents, q.shipping.cents, q.tax_cents, q.total_cents], [1200, 0, 113, 1313]);
});

test('paying with a code: no address, no shipping line, no discount, and the use is counted once', async () => {
  const { env, sq, g } = setup();
  await make(env);
  const r = await pay(env);
  assert.equal(r.status, 200);
  assert.equal(r.body.url, 'https://x.test/thank-you.html?pickup=1');
  const order = sq.orders[0].order;
  assert.equal(order.service_charges, undefined);
  assert.equal(order.discounts, undefined);
  assert.equal(order.metadata.promo_code, 'FAMILY26');
  const d = order.fulfillments[0].shipment_details;
  assert.equal(d.shipping_type, 'pickup or drop-off');
  assert.deepEqual(d.recipient, { display_name: 'cousin pup', email_address: 'cousin@example.com' });
  assert.equal(sq.payments[0].body.shipping_address, undefined);
  assert.match(sq.payments[0].body.note, /pickup or drop-off, nothing to ship \(code FAMILY26\)/);
  // the same press again, and the same order again: still one use
  await pay(env);
  assert.equal(await countUse(env, 'FAMILY26', order.id, 1313, globalThis.fetch), false);
  const c = (await call(env, 'GET', CODES)).body.codes[0];
  assert.equal(c.uses, 1);
  assert.equal(c.cents, 1313);
  const uses = (await call(env, 'GET', CODES + '/uses?code=FAMILY26')).body.uses;
  assert.deepEqual(uses.map((u) => [u.id, u.cents]), [[order.id, 1313]]);
  // which order, never who
  assert.doesNotMatch(JSON.stringify(Object.entries(g.docs).filter(([k]) => k.startsWith('promo_'))), /cousin@|cousin pup/);
});

test('a declined card uses nothing up, and a limit is kept', async () => {
  const { env, sq } = setup();
  await make(env, { max: 1 });
  assert.equal((await pay(env, { source_id: 'cnon:card-declined' })).status, 402);
  assert.equal((await quote(env)).status, 200);
  assert.equal((await pay(env, { attempt: 'attempt-0002' })).status, 200);
  assert.equal((await quote(env)).body.reason, 'used up');
  const n = sq.payments.length;
  assert.equal((await pay(env, { attempt: 'attempt-0003' })).body.reason, 'used up');
  assert.equal(sq.payments.length, n);
});

test('codes that are off, over, early, made up, or with a board are refused, and without one the address is still needed', async () => {
  const { env } = setup();
  await make(env);
  assert.equal((await quote(env, { items: [{ key: 'aussie', qty: 1 }, { key: 'bay-area-pin-board', qty: 1 }] })).body.reason, 'board');
  assert.equal((await quote(env, { promo_code: 'nope' })).body.reason, 'unknown');
  assert.equal((await quote(env, { promo_code: { a: 1 } })).body.reason, 'unknown');
  await call(env, 'PATCH', CODES, { code: 'FAMILY26', on: false });
  assert.equal((await quote(env)).body.reason, 'ended');
  await call(env, 'PATCH', CODES, { code: 'FAMILY26', on: true });
  await call(env, 'PATCH', CODES, { code: 'FAMILY26', starts: '2020-01-01', ends: '2020-02-01' });
  assert.equal((await quote(env)).body.reason, 'ended');
  await call(env, 'PATCH', CODES, { code: 'FAMILY26', starts: '2999-01-01', ends: '' });
  assert.equal((await quote(env)).body.reason, 'scheduled');
  assert.equal((await pay(env, { promo_code: undefined })).body.error, 'address');
  // Square's hosted page can't take one
  assert.equal((await call(env, 'POST', '/api/checkout', { items: [{ key: 'aussie', qty: 1 }], promo_code: 'FAMILY26' }, null)).body.reason, 'checkout');
});

test('guessing stops working after a day\'s worth of wrong ones', async () => {
  const { env } = setup();
  await make(env);
  for (let i = 0; i < WRONG_PER_DAY; i++) assert.equal((await quote(env, { promo_code: 'guess' + i })).body.reason, 'unknown');
  assert.equal((await quote(env)).body.reason, 'limit');
});

test('hide, show, change and delete', async () => {
  const { env, g } = setup();
  await make(env);
  await pay(env);
  // a working code can't be tucked out of sight
  assert.equal((await call(env, 'PATCH', CODES, { code: 'FAMILY26', hidden: true })).body.error, 'still on');
  await call(env, 'PATCH', CODES, { code: 'FAMILY26', on: false });
  assert.equal((await call(env, 'PATCH', CODES, { code: 'FAMILY26', hidden: true })).body.codes[0].hidden, true);
  assert.equal((await call(env, 'PATCH', CODES, { code: 'FAMILY26', hidden: false })).body.codes[0].hidden, false);
  await call(env, 'PATCH', CODES, { code: 'FAMILY26', hidden: true });
  const on = (await call(env, 'PATCH', CODES, { code: 'FAMILY26', on: true })).body.codes[0];
  assert.deepEqual([on.hidden, on.status], [false, 'live']);
  // changing it keeps its count
  const changed = (await call(env, 'PATCH', CODES, { code: 'FAMILY26', note: 'new', starts: '2020-01-01', ends: '', max: 5 })).body.codes[0];
  assert.deepEqual([changed.note, changed.max, changed.uses], ['new', 5, 1]);
  assert.equal((await call(env, 'PATCH', CODES, { code: 'OTHER', on: true })).status, 404);
  assert.deepEqual((await call(env, 'DELETE', CODES, { code: 'FAMILY26' })).body.codes, []);
  assert.equal(Object.keys(g.docs).some((k) => k.startsWith('promo_code_uses_') || k.startsWith('promo_codes_')), false);
  assert.equal((await quote(env)).body.reason, 'unknown');
  // an order paid just as its code was deleted doesn't bring half a code back
  assert.equal(await countUse(env, 'FAMILY26', 'ORDER_9', 100, globalThis.fetch), false);
  assert.equal(g.docs['promo_codes_sandbox/FAMILY26'], undefined);
});

test('the order is handed over, not shipped: no tracking number, no email, and the words say so', async () => {
  const { env, sq } = setup();
  await make(env);
  await pay(env);
  const id = sq.orders[0].order.id;
  const list = (await call(env, 'GET', '/api/admin/orders')).body.orders;
  assert.deepEqual([list[0].pickup, list[0].promo, list[0].preview], [true, 'FAMILY26', undefined]);
  assert.equal((await call(env, 'POST', '/api/admin/orders', { id, tracking: '9400111899223817576194' })).body.error, 'pickup');
  const done = await call(env, 'POST', '/api/admin/orders', { id, handed: true });
  assert.deepEqual([done.status, done.body.emailed, done.body.orders.length], [200, false, 0]);
  const f = sq.orders[0].order.fulfillments[0];
  assert.equal(f.state, 'COMPLETED');
  assert.equal(f.shipment_details.tracking_number, undefined);
  const past = (await call(env, 'GET', '/api/admin/orders/history')).body.orders[0];
  assert.deepEqual([past.pickup, past.shipped], [true, true]);
  // an ordinary order can't be "handed over", which would skip its email
  await pay(env, { promo_code: undefined, attempt: 'attempt-0002', ship_to: { name: 'p', email: 'p@example.com', line1: '1 main st', city: 'oakland', state: 'CA', zip: '94607' } });
  assert.equal((await call(env, 'POST', '/api/admin/orders', { id: sq.orders[1].order.id, handed: true })).body.error, 'needs tracking');
});

test('the thank-you and new-date emails don\'t promise a parcel', () => {
  const o = { id: 'ORDER_1', metadata: { promo_code: 'FAMILY26' }, line_items: [], fulfillments: [{ type: 'SHIPMENT', state: 'PROPOSED', shipment_details: { shipping_type: 'pickup or drop-off', recipient: { display_name: 'cousin pup', email_address: 'c@example.com' } } }] };
  const order = view(o, (l) => l, 'https://x.test');
  for (const m of [thanksEmail(order, 'https://x.test'), movedEmail(order, { from: '2027-01-01', to: '2027-02-01', pins: ['corgi pin'] }, 'https://x.test')]) {
    assert.doesNotMatch(m.text, /tracking|usps|on its way|ships|going to:|, {2}/);
  }
  assert.match(thanksEmail(order, 'https://x.test').text, /pick it up, or when we can drop it off/);
});

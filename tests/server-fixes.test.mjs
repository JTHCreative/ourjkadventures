// The bugs found in the december 2026 look through the server code, one test each, so they stay fixed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { env as base, fakeGoogle, sign } from './helpers.mjs';
import { _resetCaches } from '../server/firebase.js';
import { closeRound, setAvailable, setPreorder, scramble } from '../server/interest.js';
import { ordersToShip, markShipped } from '../server/shipped.js';
import { reviews, claimGuestReviews, setReviewStatus, _resetReviewCache } from '../server/reviews.js';
import { orderPaid } from '../server/square-webhook.js';
import { sendBatch } from '../server/email.js';
import { mediaRoute, mediaFor, _resetMediaCache } from '../server/media.js';
import { account } from '../server/account.js';
import { admin } from '../server/admin.js';

const productsJson = await readFile(new URL('../site/products.json', import.meta.url), 'utf8');
const ASSETS = { fetch: async (r) => (new URL(r.url).pathname === '/products.json' ? new Response(productsJson) : new Response('', { status: 404 })) };
const REVIEW_PHOTOS = { put: async () => {}, get: async () => ({ body: 'picture' }), delete: async () => {} };
const env = { ...base, ASSETS, REVIEW_PHOTOS, RESEND_API_KEY: 're_test', ADMIN_EMAILS: 'owner@example.com' };
const S = (v) => ({ stringValue: v });
const N = (n) => ({ integerValue: String(n) });
const T = (d = new Date()) => ({ timestampValue: d.toISOString() });
const B = (v) => ({ booleanValue: v });
const ORIGIN = 'https://ourjkadventures.com';

function websiteOrder(id, extra = {}) {
  return {
    id, location_id: 'loc', state: 'OPEN', line_items: [], total_money: { amount: 1200 }, tenders: [{ type: 'CARD' }],
    fulfillments: [{ uid: 'f', type: 'SHIPMENT', state: 'PROPOSED', shipment_details: { recipient: { email_address: 'buyer@example.com', address: {} } } }], ...extra
  };
}

test('a paid order still shows in "orders to ship" behind hundreds of unpaid and refunded ones', async () => {
  _resetCaches();
  const g = fakeGoogle();
  const all = Array.from({ length: 1100 }, (_, i) => websiteOrder('OLDORDER' + i, i % 2 ? { tenders: undefined } : { refunds: [{ status: 'COMPLETED', amount_money: { amount: 1200 } }] }));
  all.push(websiteOrder('NEWPAIDORDER'));
  const fetchFn = async (url, opts = {}) => {
    if (!String(url).endsWith('/v2/orders/search')) return g.fetchFn(String(url), opts);
    const b = JSON.parse(opts.body);
    const at = Number(b.cursor || 0);
    return Response.json({ orders: all.slice(at, at + b.limit), ...(at + b.limit < all.length ? { cursor: String(at + b.limit) } : {}) });
  };
  assert.deepEqual((await ordersToShip(env, ORIGIN, fetchFn)).map((o) => o.id), ['NEWPAIDORDER']);
});

test('the thank-you is noted even when the owner\'s gift alert fails, so a retry never thanks twice', async () => {
  _resetCaches();
  const g = fakeGoogle();
  const sent = [];
  let alertsDown = true;
  const fetchFn = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('/v2/orders/')) return Response.json({ order: websiteOrder('GIFTORDER1', { metadata: { gift: 'yes' } }) });
    if (u.includes('resend.com')) {
      const key = opts.headers['Idempotency-Key'];
      if (key.startsWith('gift') && alertsDown) return new Response('down', { status: 500 });
      sent.push(key);
      return Response.json({});
    }
    return g.fetchFn(u, opts);
  };
  await assert.rejects(orderPaid(env, ORIGIN, 'GIFTORDER1', fetchFn));
  await assert.rejects(orderPaid(env, ORIGIN, 'GIFTORDER1', fetchFn));
  alertsDown = false;
  assert.deepEqual(await orderPaid(env, ORIGIN, 'GIFTORDER1', fetchFn), { thanked: false, alerted: true });
  assert.deepEqual(sent, ['thanks-GIFTORDER1', 'gift-GIFTORDER1']);
});

test('an email that went out counts as sent even if the day\'s tally can\'t be written', async () => {
  _resetCaches();
  const g = fakeGoogle();
  const fetchFn = async (url, opts) => (String(url).includes('resend.com') ? Response.json({}) : String(url).endsWith(':commit') ? new Response('', { status: 500 }) : g.fetchFn(String(url), opts));
  assert.equal(await sendBatch(env, [{ to: 'a@example.com', subject: 's', text: 't' }], 'k', fetchFn), 1);
});

test('two switches flipped at the same moment are both saved, and switching off clears only its own', async () => {
  _resetCaches();
  const g = fakeGoogle();
  const slow = async (url, opts) => { await new Promise((r) => setTimeout(r, 2)); return g.fetchFn(String(url), opts); };
  await Promise.all([setAvailable(env, 'german-shepherd', false, slow), setAvailable(env, 'pug', false, slow)]);
  assert.deepEqual(g.docs['settings/available_sandbox'], { 'german-shepherd': B(false), pug: B(false) });
  await Promise.all([setPreorder(env, 'pit-bull', true, slow), setPreorder(env, 'pug', true, slow)]);
  await setPreorder(env, 'pit-bull', false, slow);
  assert.deepEqual(g.docs['settings/preorder_sandbox'], { pug: B(true) });
  // a name with a dash in it has to be quoted for the real Firestore
  assert.ok(g.bodies.some((b) => b.includes('`pit-bull`')));
});

test('a guest review picked for the home page keeps its tick when it joins an account', async () => {
  _resetCaches(); _resetReviewCache();
  const g = fakeGoogle();
  const who = await scramble(env, 'email|pup@example.com');
  g.docs['reviews/corgi_g' + who] = { slug: S('corgi'), guest: B(true), who: S(who), rating: N(5), text: S('lovely'), name: S('juniper h.'), status: S('approved'), homePage: B(true), createdAt: T() };
  assert.equal(await claimGuestReviews(env, { sub: 'u1', email: 'pup@example.com', email_verified: true }, g.fetchFn), 1);
  assert.deepEqual(g.docs['reviews/corgi_u1'].homePage, B(true));
});

test('a photo this copy of the server hasn\'t heard of yet still shows', async () => {
  _resetCaches(); _resetMediaCache();
  const g = fakeGoogle();
  const id = 'a'.repeat(32);
  const ask = () => mediaRoute(new Request(ORIGIN + '/api/media/photo?id=' + id), env, g.fetchFn);
  await mediaFor(env, null, g.fetchFn);
  assert.equal((await ask()).status, 404);
  g.docs['media/' + id] = { slug: S('corgi'), photo: S(id + '.10x10'), createdAt: T() };
  assert.equal((await ask()).status, 200);
});

test('a review photo approved on another copy of the server shows within a minute, not ten', async (t) => {
  _resetCaches(); _resetReviewCache();
  const g = fakeGoogle();
  const id = 'b'.repeat(32);
  const ask = () => reviews(new Request(ORIGIN + '/api/reviews/photo?id=' + id), env, g.fetchFn);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  assert.equal((await ask()).status, 404);
  g.docs['reviews/corgi_u1'] = { slug: S('corgi'), uid: S('u1'), rating: N(5), status: S('approved'), photos: S(id + '.10x10'), createdAt: T() };
  const queries = () => g.calls.filter((c) => c.endsWith(':runQuery')).length;
  const before = queries();
  // straight away: not asked again, so made-up photo numbers can't run up database reads
  assert.equal((await ask()).status, 404);
  assert.equal(queries(), before);
  t.mock.timers.tick(61 * 1000);
  assert.equal((await ask()).status, 200);
});

test('clearing an "i\'m interested" count that is already 0 leaves it at 0', async () => {
  _resetCaches();
  const g = fakeGoogle();
  g.docs['interest_sandbox/corgi'] = { slug: S('corgi'), count: N(0) };
  g.docs['interest_votes_sandbox/corgi_x'] = { slug: S('corgi') };
  await closeRound(env, 'corgi', g.fetchFn);
  assert.equal(g.docs['interest_sandbox/corgi'].count.integerValue, '0');
  assert.equal(g.docs['interest_votes_sandbox/corgi_x'], undefined);
});

test('deleting an account takes everything kept under it, a used pin on us included', async () => {
  _resetCaches(); _resetReviewCache();
  const g = fakeGoogle();
  g.docs['users/uid123'] = { email: S('pup@example.com') };
  g.docs['users/uid123/orders/O1'] = { createdAt: T() };
  g.docs['users/uid123/collection/AUS7K2M9'] = { slug: S('aussie') };
  g.docs['users/uid123/redemptions/O1'] = { key: S('corgi') };
  g.docs['users/uid123/locks/free_pin'] = { at: T() };
  g.docs['users/someone-else/orders/O2'] = { createdAt: T() };
  const res = await account(new Request(ORIGIN + '/api/account', { method: 'DELETE', headers: { Authorization: 'Bearer ' + (await sign({})) } }), env, g.fetchFn);
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(g.docs), ['users/someone-else/orders/O2']);
});

test('a database hiccup answers "unavailable", never a crash, on the owner\'s photos and a guest\'s review', async () => {
  _resetCaches(); _resetReviewCache(); _resetMediaCache();
  const g = fakeGoogle();
  const down = async (url, opts) => (String(url).includes('firestore.googleapis.com') ? new Response('down', { status: 500 }) : g.fetchFn(String(url), opts));
  const owner = { Authorization: 'Bearer ' + (await sign({ email: 'owner@example.com' })) };
  assert.equal((await admin(new Request(ORIGIN + '/api/admin/media', { headers: owner }), env, down)).status, 503);
  const guest = { slug: 'corgi', rating: 5, text: 'lovely', name: 'juniper hsu', email: 'pup@example.com' };
  assert.equal((await reviews(new Request(ORIGIN + '/api/reviews', { method: 'POST', body: JSON.stringify(guest) }), env, down)).status, 503);
});

test('an order whose card was declined is not a paid order: it never shows as one to ship, and can\'t be shipped', async () => {
  _resetCaches();
  const declined = websiteOrder('DECLINED1', { tenders: [{ type: 'CARD', card_details: { status: 'FAILED' } }] });
  const retried = websiteOrder('RETRIED1', { tenders: [{ type: 'CARD', card_details: { status: 'FAILED' } }, { type: 'CARD', card_details: { status: 'CAPTURED' } }] });
  const orders = [declined, retried], g = fakeGoogle();
  const calls = [];
  const fetchFn = async (url, opts = {}) => {
    if (!String(url).includes('squareup')) return g.fetchFn(String(url), opts);
    calls.push((opts.method || 'GET') + ' ' + url);
    if (String(url).endsWith('/v2/orders/search')) return Response.json({ orders });
    return Response.json({ order: orders.find((o) => String(url).endsWith('/' + o.id)) });
  };
  assert.deepEqual((await ordersToShip(env, ORIGIN, fetchFn)).map((o) => o.id), ['RETRIED1']);
  assert.equal((await markShipped(env, ORIGIN, 'DECLINED1', '9400111899223817576194', fetchFn)).status, 404);
  assert.ok(!calls.some((c) => c.startsWith('PUT')));
});

test('/admin shows a product that starts switched off as off, until the owner switches it on', async () => {
  _resetCaches();
  const g = fakeGoogle();
  const owner = { Authorization: 'Bearer ' + (await sign({ email: 'owner@example.com' })) };
  const fetchFn = async (url, opts) => (String(url).includes('squareup') ? Response.json({}) : g.fetchFn(String(url), opts));
  const look = async () => (await (await admin(new Request(ORIGIN + '/api/admin/products', { headers: owner }), env, fetchFn)).json()).available;
  let on = await look();
  assert.equal(on.terrier, false);
  assert.equal(on.yorkie, true);
  g.docs['settings/available_sandbox'] = { terrier: B(true) };
  on = await look();
  assert.equal(on.terrier, true);
});

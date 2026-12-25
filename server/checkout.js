// j+k adventures: checkout. Three ways in, all built on the same order, put together here from our own catalog:
//
//   POST /api/checkout/quote  the checkout page's order summary: each line, shipping, Square's sales tax, the tip
//                             and the total. no address needed: tax is each item's own (the booth's), not by state
//   POST /api/checkout/pay    the checkout page's "pay" button: the card (or Apple Pay / Google Pay) was turned
//                             into a one-time token by Square's own form in the browser (the Web Payments SDK), so
//                             no card number ever reaches us. we make the Square order and charge the token for it
//   GET  /api/checkout/status the checkout page asking "did that pay press go through?" after the tab was closed
//                             mid-payment: { paid, url }. we keep only pay press -> Square order, nothing personal
//   POST /api/checkout        Square's hosted payment page (a payment link), kept as the fallback while the
//                             embedded form isn't set up (SQUARE_APPLICATION_ID missing)
//
// Like a till where the customer only says what they want and which shipping: the till looks up every price itself.
// The browser sends keys ("aussie", "aussie:large"), quantities, a shipping choice, the address, a gift note and a
// tip choice. Prices come from Square, shipping from products.json, tax from Square. A tip is the buyer's own choice
// on top (5, 10 or 15 percent of the items, or an amount of their own, at most TIP_MAX_CENTS); percentages are
// worked out here from Square's prices. Never a discount: nothing here takes anything off. A promo code (promo_code,
// server/promo-codes.js) only says we hand the order over ourselves: no address, and so no shipping to pay.

import { productName } from './products.js';
import { json } from './reply.js';
import { noteOrder } from './account.js';
import { configured as firebaseConfigured, userFromRequest, firestoreGet, firestoreSet, firestoreCommit } from './firebase.js';
import { PATH } from './codes.js';
import { getCatalog, shippingCharge } from './catalog.js';
import { square as askSquare, stockCounts, squareMode } from './square.js';
import { cleanShipTo, cleanPickup, PICKUP, cleanGift, squareAddress, addressLine, noteGift } from './ship-to.js';
import { checkCode, countUse } from './promo-codes.js';
import { shopToday, whenWords } from './preorder-words.js';
import { cleanHeardFrom } from './heard-from.js';
import { purchaseDetails, purchaseEvent } from './meta.js';
import { checkEmojiPhotos, attachEmojiPhotos, emojiPhotoMetadata, ORDER_PHOTOS_MAX } from './emoji-photos.js';

const MAX_LINES = 30;
export const lineUid = (key) => key.replace(/:/g, '.');
const MAX_QTY = 20;
export const TIP_PERCENTS = [5, 10, 15];
// the names painted on a personalized board: one short line
export const NAMES_MAX = 80;
export const TIP_MAX_CENTS = 10000;

const ATTEMPT_RE = /^[A-Za-z0-9-]{8,64}$/;
// where each paid pay press is noted: which Square order it became, and the thank-you page to show. like a coat
// check ticket stub: the number and the hook, never whose coat it is
const attemptPath = (env, attempt) => 'checkout_attempts_' + squareMode(env) + '/' + attempt;

export async function checkoutRoute(request, env, url, ctx) {
  if (url.pathname === '/api/checkout/status') return attemptStatus(request, env, url);
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  if (!env.SQUARE_ACCESS_TOKEN || !env.SQUARE_LOCATION_ID) return json({ error: 'not configured' }, 503);
  let body;
  try { body = await request.json(); } catch (e) { return json({ error: 'bad request' }, 400); }
  if (!body || typeof body !== 'object') return json({ error: 'bad request' }, 400);
  if (url.pathname === '/api/checkout/quote') return quote(request, env, url, body);
  if (url.pathname === '/api/checkout/pay') return pay(request, env, url, body, ctx);
  return paymentLink(request, env, url, body);
}

// Square's answer either way, as { ok, status, data }: a declined card is an answer here, not an accident. status 0
// means we couldn't reach Square at all
async function square(env, path, body) {
  try { return { ok: true, status: 200, data: await askSquare(env, 'POST', path, body) }; } catch (e) {
    return { ok: false, status: e.status || 0, data: e.data || {} };
  }
}

// the tip: none, one of the three percentages of the items, or an amount of their own in cents
export function cleanTip(raw, itemsCents) {
  if (raw === undefined || raw === null || raw === 0) return { cents: 0 };
  if (typeof raw !== 'object') return { error: 'tip' };
  if (raw.percent !== undefined) {
    if (!TIP_PERCENTS.includes(raw.percent)) return { error: 'tip' };
    return { cents: Math.round(itemsCents * raw.percent / 100), percent: raw.percent };
  }
  const c = raw.cents;
  if (!Number.isInteger(c) || c < 0 || c > TIP_MAX_CENTS) return { error: 'tip' };
  return { cents: c };
}

/* ---------- add-ons: a board's frame and its names ---------- */
// The browser says which choice it wants in each group ({ frame: 'brown', custom: 'names' }) and, for names, what to
// paint. The choices and their prices are ours (the catalog, from Square's modifiers): a choice we don't offer is
// refused, never guessed. Returns { picks, names } or { error }.
export function cleanAddons(en, w) {
  const raw = w.addons;
  const picks = [];
  if (raw !== undefined && raw !== null) {
    if (typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length > 5) return { error: 'choice' };
    for (const [gid, cid] of Object.entries(raw)) {
      if (cid === null || cid === '' || cid === undefined) continue;
      const g = (en.addons || []).find((x) => x.id === gid);
      const c = g && typeof cid === 'string' && g.choices.find((x) => x.id === cid);
      if (!c) return { error: 'choice' };
      picks.push({ group: g.id, ...c });
    }
  }
  // a pack the buyer fills (mix & match stickers): every pup has to be picked
  if ((en.addons || []).some((g) => g.pick && !picks.some((c) => c.group === g.id))) return { error: 'picks' };
  const wantsNames = picks.some((c) => c.names);
  if (!wantsNames) return { picks, names: '' };
  const names = typeof w.names === 'string' ? w.names.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  if (!names) return { error: 'names' };
  if (names.length > NAMES_MAX) return { error: 'names' };
  return { picks, names };
}
// one line's words for Square: the names, and the photos for the emojis (sent with the order, or to come by email)
function addonNote(line) {
  const photos = line.photos || [];
  const pups = line.picks.filter((c) => c.pick);
  return [
    pups.length ? 'picks: ' + pups.map((c) => c.name).join(', ') : '',
    line.names ? 'names: "' + line.names + '"' : '',
    line.picks.some((c) => c.photo)
      ? (photos.length ? photos.length + ' photo' + (photos.length > 1 ? 's' : '') + ' for the emojis, sent with the order' : "we'll email you for a photo of up to three to draw as emojis")
      : ''
  ].filter(Boolean).join(' / ');
}

/* ---------- the collector's path: a pin on us at ten (docs/collectors-path-spec.md) ---------- */
// Someone who has registered ten pins may add one pin to an order, on us, once. It rides with a paid order, never alone
// (there's always at least one paid line here), and only through our own checkout page. Like the tenth stamp on a
// coffee card: the card is checked by us, at the till, not by the customer.
// The pin goes on the order as its own line with no price ("collector's path pin: corgi pin"), typed in rather
// than pointed at the Square item, so no price is ever marked down: every pin's price stays what it is.
// Square can't lower the stock count for a typed line, so the line's note asks the owner to take one off.
const FREE_PIN_UID = 'collectors-path-pin';
const LOCK_MS = 10 * 60 * 1000;
const lockPath = (uid) => 'users/' + encodeURIComponent(uid) + '/locks/free_pin';

// has this buyer a pin on us to use? null when signed out, not confirmed, or not at ten
async function freePinBuyer(request, env) {
  const buyer = await buyerOf(request, env);
  if (!buyer || buyer.email_verified !== true) return null;
  let me = null;
  try { me = await firestoreGet(env, 'users/' + encodeURIComponent(buyer.sub)); } catch (e) { return null; }
  return me && (me.charges || 0) >= PATH.pin && me.freePinUsed !== true ? buyer : null;
}
// has this buyer a first look at new pins? (the collector's path, three pins)
async function hasFirstLook(request, env) {
  const buyer = await buyerOf(request, env);
  if (!buyer || buyer.email_verified !== true) return false;
  try {
    const me = await firestoreGet(env, 'users/' + encodeURIComponent(buyer.sub));
    return !!me && me.earlyAccess === true;
  } catch (e) { return false; }
}
function pinWordsFor(catalog, key) {
  const en = catalog.byKey[key];
  const item = catalog.items.find((p) => p.slug === en.slug);
  return (en.size === 'large' ? 'large ' : '') + productName(item) + ' pin';
}
// One pay press at a time may use the pin: a note that can only be made once (Firestore refuses a second), so two
// tabs pressing pay together can't both get one. A note left behind by a press that never finished goes stale.
async function holdFreePin(env, uid) {
  const take = () => firestoreCommit(env, [{ create: lockPath(uid), data: { at: new Date() } }]);
  if (await take()) return true;
  const had = await firestoreGet(env, lockPath(uid));
  if (had && had.at && Date.now() - new Date(had.at).getTime() < LOCK_MS) return false;
  await firestoreCommit(env, [{ remove: lockPath(uid), any: true }]);
  return take();
}
async function letGoFreePin(env, uid) {
  try { await firestoreCommit(env, [{ remove: lockPath(uid), any: true }]); } catch (e) { console.log('free pin hold not released', e.message); }
}
// the order is paid: the pin on us is used, and the order is noted. the count stays at ten: the path doesn't start
// again yet (the owner is still deciding how a second time round should work)
async function useFreePin(env, uid, orderId, key) {
  const at = new Date();
  const user = 'users/' + encodeURIComponent(uid);
  const noted = await firestoreCommit(env, [
    { create: user + '/redemptions/' + orderId, data: { key, at } },
    { change: user, data: { freePinUsed: true, freePinAvailable: false, lastFreePinAt: at } },
    { remove: lockPath(uid), any: true }
  ]);
  if (!noted) throw new Error('already noted, or the account is gone');
}

// Everything every checkout shares: read the items, the shelf, shipping, the address and the gift, and put the
// Square order together. addressNeeded: false for the quote (the summary shows before the address is typed).
// Returns { res } (an answer to send back now) or the pieces of the order.
// ours: false for Square's hosted page, where a pin on us and a promo code can't be used
async function prepare(request, env, url, body, addressNeeded, ours = true) {
  const wanted = Array.isArray(body.items) ? body.items : [];
  if (!wanted.length || wanted.length > MAX_LINES) return { res: json({ error: 'bad items' }, 400) };

  // which Square item each key is, and its price, come from our own catalog (server/catalog.js), never the browser
  let catalog;
  try { catalog = await getCatalog(env, url); } catch (e) { return { res: json({ error: 'catalog' }, 500) }; }
  // the open sign (settings/shop in Firestore, flipped on /admin). closed, or unreadable, means nobody checks out
  if (!catalog.open) return { res: json({ error: 'shop closed' }, 403) };

  // the shipping choice: the browser names one (ground, priority, express), the price is ours (products.json).
  // no choice at all (a bag opened before the choice existed) means the first one, ground
  const shipOptions = catalog.shipping || [];
  if (!shipOptions.length) return { res: json({ error: 'shipping' }, 500) };
  const shipId = body.shipping === undefined ? shipOptions[0].id : body.shipping;
  const ship = shipOptions.find((o) => o.id === shipId);
  if (!ship) return { res: json({ error: 'bad shipping' }, 400) };

  // a promo code: we hand this one over ourselves (pickup or drop-off), so there's nothing to ship and no address to
  // ask for. checked fresh every time. one we can't read right now is refused, never waved through
  let promo = null;
  if (body.promo_code !== undefined && body.promo_code !== null && body.promo_code !== '') {
    if (!ours) return { res: json({ error: 'promo', reason: 'checkout' }, 400) };
    let got;
    try { got = firebaseConfigured(env) ? await checkCode(env, request, body.promo_code) : { error: 'unavailable', status: 503 }; } catch (e) {
      console.log('promo code unreadable', e.message);
      got = { error: 'unavailable', status: 503 };
    }
    if (got.error) return { res: json({ error: 'promo', reason: got.error }, got.status) };
    promo = got.code;
  }

  // where it goes: u.s. states and d.c. only, checked here (server/ship-to.js), never trusted from the browser.
  // the field tells the page which box needs another look
  let address = null;
  if (addressNeeded) {
    const shipTo = promo ? cleanPickup(body.ship_to) : cleanShipTo(body.ship_to);
    if (!shipTo.ok) return { res: json({ error: 'address', field: shipTo.field, reason: shipTo.error }, 400) };
    address = shipTo.value;
  }
  // a gift: a short note we write by hand on a card. null when it isn't one, or when we hand it over ourselves
  const gift = addressNeeded && !promo ? cleanGift(body.gift) : null;
  if (gift && gift.error) return { res: json({ error: 'gift', reason: gift.error }, 400) };
  // "how did you hear about us?": required on every order, one of our choices (server/heard-from.js)
  // "somewhere else" needs their words too (heard_from_other); without them it's refused like no answer at all
  const heard = addressNeeded ? cleanHeardFrom(body.heard_from, body.heard_from_other) : null;
  if (addressNeeded && !heard) return { res: json({ error: 'heard_from', ...(body.heard_from === 'somewhere-else' ? { reason: 'other' } : {}) }, 400) };

  // each line of the order: a key, how many, and its add-ons (a board's frame and names). the same thing twice is one
  // line; the same board with other choices is a line of its own
  const qtyByKey = {};
  const bySig = {};
  const orderLines = [];
  for (const w of wanted) {
    const key = w && w.key;
    const qty = Math.floor(Number(w && w.qty));
    if (typeof key !== 'string' || !catalog.byKey[key] || !(qty >= 1) || qty > MAX_QTY) return { res: json({ error: 'bad item' }, 400) };
    const extra = cleanAddons(catalog.byKey[key], w);
    if (extra.error) return { res: json({ error: 'addons', key, reason: extra.error }, extra.error === 'names' || extra.error === 'picks' ? 400 : 409) };
    // photos for the emojis: only with a choice that draws from them, each one ours and not on another order yet
    let photos = [];
    if (w.photos !== undefined && w.photos !== null && !(Array.isArray(w.photos) && !w.photos.length)) {
      if (!extra.picks.some((c) => c.photo)) return { res: json({ error: 'addons', key, reason: 'photos' }, 400) };
      let got;
      try { got = await checkEmojiPhotos(env, w.photos); } catch (e) { return { res: json({ error: 'photos' }, 503) }; }
      if (got.error) return { res: json({ error: 'addons', key, reason: 'photos' }, 409) };
      photos = got.ids;
    }
    qtyByKey[key] = (qtyByKey[key] || 0) + qty;
    if (qtyByKey[key] > MAX_QTY) return { res: json({ error: 'bad item' }, 400) };
    const sig = JSON.stringify([key, extra.picks.map((c) => c.group + '.' + c.id).sort(), extra.names, photos]);
    if (bySig[sig]) { bySig[sig].qty += qty; continue; }
    const line = { key, qty, picks: extra.picks, names: extra.names, photos };
    bySig[sig] = line;
    orderLines.push(line);
  }
  // a board is made to order and sent straight from the printer, so there's nothing for us to hand over
  if (promo && Object.keys(qtyByKey).some((k) => catalog.byKey[k].kind === 'board')) return { res: json({ error: 'promo', reason: 'board' }, 400) };
  // each line's uid is its key with the ":" swapped for "." ("aussie.large"): Square allows only letters, numbers,
  // dots, underscores and hyphens there, and slugs never have a dot. a line with add-ons gets a number after it
  const seen = {};
  // a photo goes with one board line only, and an order carries a few boards' worth at most
  const allPhotos = orderLines.flatMap((l) => l.photos);
  if (new Set(allPhotos).size !== allPhotos.length || allPhotos.length > ORDER_PHOTOS_MAX) return { res: json({ error: 'addons', reason: 'photos' }, 400) };
  orderLines.forEach((l) => {
    if (!l.picks.length && !l.names) { l.uid = lineUid(l.key); return; }
    seen[l.key] = (seen[l.key] || 0) + 1;
    l.uid = lineUid(l.key) + '-' + seen[l.key];
    l.unit_cents = catalog.byKey[l.key].price_cents + l.picks.reduce((n, c) => n + c.price_cents, 0);
  });
  orderLines.forEach((l) => { if (l.unit_cents === undefined) l.unit_cents = catalog.byKey[l.key].price_cents; });

  // collectors first: a pin the owner has switched to "collectors first" can only be bought by a signed-in account
  // with a first look (three pins registered at some point, a confirmed email). checked here, never in the browser
  const earlyKeys = Object.keys(qtyByKey).filter((k) => catalog.byKey[k].early);
  if (earlyKeys.length && !(await hasFirstLook(request, env))) return { res: json({ error: 'early', items: earlyKeys.map((k) => ({ key: k })) }, 403) };

  // a fresh look at the shelf, not the one-minute-old list, so we never sell what the booth just sold.
  // pre-order pins aren't on the shelf yet: they're limited only by how many one order may hold (MAX_QTY)
  const keys = Object.keys(qtyByKey);
  const preorderKeys = keys.filter((k) => catalog.byKey[k].preorder);
  const shelfKeys = keys.filter((k) => !catalog.byKey[k].preorder);
  let onShelf = {};
  if (shelfKeys.length) {
    try { onShelf = await stockCounts(env, shelfKeys.map((k) => catalog.byKey[k].variation_id)); } catch (e) {
      console.log('stock check failed', e.message);
      return { res: json({ error: 'square unreachable' }, 502) };
    }
  }
  // the "sold out" tick in the Square dashboard counts as none on the shelf
  const left = (k) => (catalog.byKey[k].preorder ? MAX_QTY : catalog.byKey[k].marked_sold_out ? 0 : onShelf[catalog.byKey[k].variation_id] || 0);
  const short = keys.filter((k) => qtyByKey[k] > left(k));
  if (short.length) return { res: json({ error: 'stock', items: short.map((k) => ({ key: k, stock: left(k) })) }, 409) };

  // the collector's path: a pin on us. the browser only names which pin; whether they've earned one is ours to check
  let freePin = null;
  if (body.free_pin !== undefined && body.free_pin !== null) {
    const key = body.free_pin;
    if (!ours) return { res: json({ error: 'free_pin', reason: 'checkout' }, 400) };
    const en = typeof key === 'string' ? catalog.byKey[key] : null;
    // a pin from the shelf: not a board, and not a pre-order still being made
    if (!en || en.kind !== 'pin' || en.preorder) return { res: json({ error: 'free_pin', reason: 'pin' }, 400) };
    const buyer = await freePinBuyer(request, env);
    if (!buyer) return { res: json({ error: 'free_pin', reason: 'not ready' }, 403) };
    let shelf = onShelf[en.variation_id];
    if (shelf === undefined) {
      try { shelf = (await stockCounts(env, [en.variation_id]))[en.variation_id] || 0; } catch (e) { return { res: json({ error: 'square unreachable' }, 502) }; }
    }
    const there = en.marked_sold_out ? 0 : shelf;
    // one more than they're buying has to be on the shelf
    if (there < (qtyByKey[key] || 0) + 1) return { res: json({ error: 'free_pin', reason: 'stock', key }, 409) };
    freePin = { key, uid: buyer.sub, words: pinWordsFor(catalog, key) };
  }

  // a pre-order in the bag: the whole order waits and ships together once the last pre-order pin arrives, around
  // the latest of their dates. a pin is only on sale as a pre-order with its date, so every one has one
  const today = shopToday();
  const dateOf = (k) => catalog.items.find((p) => p.slug === catalog.byKey[k].slug).preorder_date;
  const pinWords = (k) => 'pre-order. expected to ship ' + whenWords(dateOf(k), today);
  const shipDate = preorderKeys.length ? preorderKeys.map(dateOf).sort().pop() : null;
  const preorderWords = preorderKeys.length ? 'pre-order: the whole order ' + (promo ? 'is ready' : 'ships') + ' together ' + whenWords(shipDate, today) : '';

  // pointing at the Square item (not typing a name and price) is what lets Square lower the stock count. add-ons point
  // at Square's own modifiers, so Square prices them too
  const lines = orderLines.map((l) => {
    const note = [catalog.byKey[l.key].preorder ? pinWords(l.key) : '', addonNote(l)].filter(Boolean).join(' / ');
    return {
      uid: l.uid, catalog_object_id: catalog.byKey[l.key].variation_id, quantity: String(l.qty),
      ...(l.picks.some((c) => c.modifier_id) ? { modifiers: l.picks.filter((c) => c.modifier_id).map((c) => ({ catalog_object_id: c.modifier_id })) } : {}),
      ...(note ? { note } : {})
    };
  });
  const currency = catalog.currency;
  const itemsCents = orderLines.reduce((n, l) => n + l.unit_cents * l.qty, 0);
  if (freePin) {
    lines.push({
      uid: FREE_PIN_UID, name: "collector's path pin: " + freePin.words, quantity: '1', base_price_money: { amount: 0, currency },
      note: 'a pin on us for ten pins registered. take one ' + freePin.words + ' off the count in square, and pack its code card with it as usual.'
    });
  }

  // a board's shipping is in its price: worked out here, before the shipment is written
  const charge = promo ? { cents: 0, free: true } : shippingCharge(ship, keys.map((k) => ({ kind: catalog.byKey[k].kind, price_cents: catalog.byKey[k].price_cents, qty: qtyByKey[k] })), Boolean(freePin));
  const hasBoard = keys.some((k) => catalog.byKey[k].kind === 'board');
  // nothing but stickers on ground: they go by stamped mail, so the order says that instead of "ground"
  const stamped = !promo && Boolean(ship.sticker_name) && !freePin && keys.every((k) => catalog.byKey[k].kind === 'sticker');
  const shipWords = promo ? PICKUP : charge.boardsOnly ? 'board shipping, in its price' : (stamped ? ship.sticker_name : ship.name + ' shipping') + (ship.days ? ' (' + ship.days + ')' : '');
  const giftWords = gift ? (gift.message ? 'gift. write on the card: "' + gift.message + '"' : 'gift. blank card, no note') : '';
  const order = { location_id: env.SQUARE_LOCATION_ID, line_items: lines };
  // the address rides on the order itself, so it shows in the Square dashboard with the order and its buyer
  if (address) {
    order.fulfillments = [{
      type: 'SHIPMENT',
      state: 'PROPOSED',
      shipment_details: {
        recipient: { display_name: address.name, email_address: address.email, ...(promo ? {} : { address: squareAddress(address) }) },
        ...(promo ? {} : { carrier: 'USPS' }),
        shipping_type: promo ? PICKUP : charge.boardsOnly ? 'board' : stamped ? ship.sticker_name : ship.name,
        ...(shipDate ? { expected_shipped_at: shipDate + 'T17:00:00Z' } : {}),
        ...(gift || preorderKeys.length ? { shipping_note: [preorderWords, giftWords].filter(Boolean).join(' / ') } : {})
      }
    }];
  }
  // the card note rides on the order itself, where /admin reads it (our own gift record keeps no personal details)
  if (gift) order.metadata = { gift: 'yes', ...(gift.message ? { gift_note: gift.message } : {}) };
  if (preorderKeys.length) order.metadata = { ...(order.metadata || {}), preorder: 'yes' };
  // where they heard about us, tagged on the order so we can count it later
  if (heard) order.metadata = { ...(order.metadata || {}), heard_from: heard.id, ...(heard.other ? { heard_from_other: heard.other } : {}) };
  // which promo code it used, for /admin
  if (promo) order.metadata = { ...(order.metadata || {}), promo_code: promo };
  if (freePin) order.metadata = { ...(order.metadata || {}), free_pin: freePin.key };
  // the emoji photos' numbers, so /admin can show them with the order
  if (allPhotos.length) order.metadata = { ...(order.metadata || {}), ...emojiPhotoMetadata(allPhotos) };
  // sales tax: Square applies each item's own tax, the same one the booth uses (today "Millbrae Sales Tax"), so
  // web and booth sales sit under one tax in Square's reports and the rate lives in one place. the shipping line
  // is marked not taxable. (TAX_PERCENT in Cloudflare is no longer read: setting it can't add tax twice)
  order.pricing_options = { auto_apply_taxes: true };

  // the shipping price is a line on the order itself (a "service charge"), not Square's shipping_fee option: see
  // docs/decisions.md. Not taxed. free ground (pins at $33 or more): no line, and a note on the payment says how to send it
  const notes = [];
  // first, so the 500-letter cut never drops it: shows on the payment in the Square dashboard
  if (heard) notes.push('found us: ' + heard.label + (heard.other ? ': ' + heard.other : ''));
  if (preorderKeys.length) notes.push(preorderWords);
  if (freePin) notes.push("collector's path: a " + freePin.words + ' on us');
  // names and emojis: the photos came with the order (they're on /admin), or the buyer waits to hear from us for some
  if (allPhotos.length) notes.push('names and emojis: ' + allPhotos.length + ' photo' + (allPhotos.length > 1 ? 's' : '') + ' with the order, on /admin');
  if (orderLines.some((l) => l.picks.some((c) => c.photo) && !l.photos.length)) notes.push('names and emojis: email the buyer for a photo of up to 3');
  // the board comes from the printer on its own, its shipping already paid in its price
  if (hasBoard) notes.push('board: shipping is in its price, it ships on its own from printful');
  if (promo) {
    notes.push(PICKUP + ', nothing to ship (code ' + promo + ')');
  } else if (charge.boardsOnly) {
    // nothing else to send
  } else if (charge.free) {
    notes.push('free ' + shipWords);
  } else {
    order.service_charges = [{
      uid: 'shipping', name: shipWords, amount_money: { amount: charge.cents, currency: currency },
      calculation_phase: 'TOTAL_PHASE', taxable: false
    }];
  }
  // the payment note shows on the payment in the Square dashboard: a gift says so, with where it goes
  if (gift) notes.push(giftWords + ' ship to: ' + addressLine(address));

  return {
    catalog, keys, qtyByKey, orderLines, allPhotos, order, address, gift, ship, charge, shipDate, currency, itemsCents, freePin, promo,
    // Square takes at most 500 characters here; the full note and address are on the shipment too
    paymentNote: notes.length ? notes.join(' / ').slice(0, 500) : null
  };
}

// a signed-in buyer: their account, so the order can go on their order history. a missing or bad ticket just
// means a signed-out checkout
async function buyerOf(request, env) {
  if (!firebaseConfigured(env)) return null;
  try { return await userFromRequest(request, env); } catch (e) { return null; }
}

// after an order is made: the signed-in buyer's order history and the owner's list of cards to write.
// neither ever blocks checkout: the order and its notes are in Square either way
async function afterOrder(env, buyer, gift, orderId) {
  if (buyer && orderId) {
    try { await noteOrder(env, buyer.sub, orderId); } catch (e) { console.log('order note failed', e.message); }
  }
  if (gift && orderId && firebaseConfigured(env)) {
    try { await noteGift(env, orderId, fetch); } catch (e) { console.log('gift note failed', e.message); }
  }
}

// the emoji photos are the order's now, so they're kept. never blocks the sale: the order lists them either way
async function keepPhotos(env, ids, orderId) {
  if (!ids || !ids.length || !orderId) return;
  try { await attachEmojiPhotos(env, ids, orderId); } catch (e) { console.log('emoji photos not kept', e.message); }
}

function thankYou(url, shipDate, promo) {
  const says = [shipDate ? 'preorder=' + shipDate : '', promo ? 'pickup=1' : ''].filter(Boolean).join('&');
  return url.origin + '/thank-you.html' + (says ? '?' + says : '');
}

const amountOf = (m) => (m && Number.isInteger(m.amount) ? m.amount : 0);

/* ---------- the order summary ---------- */

async function quote(request, env, url, body) {
  const p = await prepare(request, env, url, body, false);
  if (p.res) return p.res;
  const tip = cleanTip(body.tip, p.itemsCents);
  if (tip.error) return json({ error: 'tip' }, 400);
  // Square works the order out exactly as it will charge it, tax and all, without making it
  const r = await square(env, '/v2/orders/calculate', { order: p.order });
  const o = r.data && r.data.order;
  if (!r.ok || !o) {
    console.log('square calculate error', r.status, JSON.stringify(r.data && r.data.errors));
    return json({ error: 'square' }, 502);
  }
  const byUid = {};
  (o.line_items || []).forEach((l) => { byUid[l.uid] = l; });
  const lines = p.orderLines.map((l) => ({
    key: l.key, qty: l.qty,
    ...(l.picks.length ? { addons: Object.fromEntries(l.picks.map((c) => [c.group, c.id])) } : {}),
    ...(l.names ? { names: l.names } : {}),
    cents: byUid[l.uid] ? amountOf(byUid[l.uid].gross_sales_money) || amountOf(byUid[l.uid].base_price_money) * l.qty : l.unit_cents * l.qty
  }));
  const total = amountOf(o.total_money);
  return json({
    currency: p.currency,
    lines,
    items_cents: lines.reduce((n, l) => n + l.cents, 0),
    shipping: { id: p.ship.id, cents: p.charge.cents, free: p.charge.free },
    tax_cents: amountOf(o.total_tax_money),
    tip_cents: tip.cents,
    total_cents: total + tip.cents,
    // the promo code that's on it, as we read it: nothing to ship
    ...(p.promo ? { promo_code: p.promo } : {}),
    ...(p.shipDate ? { preorder_date: p.shipDate } : {}),
    // the collector's path: the pin on us that's on this order, and whether this buyer has one to use
    ...(p.freePin ? { free_pin: { key: p.freePin.key } } : {}),
    ...(p.freePin || (request.headers.get('Authorization') && (await freePinBuyer(request, env))) ? { free_pin_ready: true } : {})
  });
}

/* ---------- paying on our own page ---------- */

async function sha(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

// what a card problem means for the buyer: the page has the words. anything we don't know is "declined"
const CARD_PROBLEMS = {
  CVV_FAILURE: 'cvv', VERIFY_CVV_FAILURE: 'cvv', INVALID_EXPIRATION: 'expiry', INVALID_EXPIRATION_DATE: 'expiry',
  ADDRESS_VERIFICATION_FAILURE: 'zip', VERIFY_AVS_FAILURE: 'zip', INVALID_POSTAL_CODE: 'zip',
  INSUFFICIENT_FUNDS: 'funds', CARD_EXPIRED: 'expiry', INVALID_CARD: 'card', INVALID_CARD_DATA: 'card',
  CARD_NOT_SUPPORTED: 'card', CARD_DECLINED_VERIFICATION_REQUIRED: 'verify'
};

async function pay(request, env, url, body, ctx) {
  if (!env.SQUARE_APPLICATION_ID) return json({ error: 'not configured' }, 503);
  const source = body.source_id;
  if (typeof source !== 'string' || !source || source.length > 500) return json({ error: 'payment' }, 400);
  // one "pay" press: the page keeps the same id while it retries after a dropped connection, so a second press
  // can't make a second order or charge twice. a fresh one after a declined card
  const attempt = body.attempt;
  if (typeof attempt !== 'string' || !ATTEMPT_RE.test(attempt)) return json({ error: 'bad request' }, 400);
  // this pay press already went through (the tab was closed mid-payment and opened again): never charge it twice
  const before = await paidAttempt(env, url, attempt);
  if (before) return json({ ok: true, url: before, already: true });

  const p = await prepare(request, env, url, body, true);
  if (p.res) return p.res;
  const tip = cleanTip(body.tip, p.itemsCents);
  if (tip.error) return json({ error: 'tip' }, 400);
  const buyer = await buyerOf(request, env);
  if (buyer) p.order.metadata = { ...(p.order.metadata || {}), uid: buyer.sub };
  if (tip.cents) p.order.metadata = { ...(p.order.metadata || {}), tip: String(tip.cents) };
  if (!p.freePin) return charge(request, env, url, body, ctx, p, tip, buyer, source, attempt);

  // a pin on us: one pay press at a time may use it, and it's only used up once the order is paid
  let held = false;
  try { held = await holdFreePin(env, p.freePin.uid); } catch (e) { console.log('free pin hold failed', e.message); }
  if (!held) return json({ error: 'free_pin', reason: 'busy' }, 409);
  let res;
  try { res = await charge(request, env, url, body, ctx, p, tip, buyer, source, attempt); } catch (e) {
    await letGoFreePin(env, p.freePin.uid);
    throw e;
  }
  if (res.status !== 200) await letGoFreePin(env, p.freePin.uid);
  return res;
}

// the Square order, then the payment for it
async function charge(request, env, url, body, ctx, p, tip, buyer, source, attempt) {
  const made = await square(env, '/v2/orders', {
    idempotency_key: 'jka-' + (await sha(attempt + JSON.stringify(p.order))),
    order: p.order
  });
  const order = made.data && made.data.order;
  if (!made.ok || !order || !order.id) {
    console.log('square order error', made.status, JSON.stringify(made.data && made.data.errors));
    return json({ error: 'square' }, 502);
  }
  const total = amountOf(order.total_money);
  if (!(total > 0)) return json({ error: 'square' }, 502);
  // the total the buyer saw (and a wallet showed). the server still decides the price; this only makes sure nobody is
  // charged a different amount than they agreed to, if a price changed in Square mid-checkout. nothing is charged,
  // and the page shows the new total to confirm. an older page that doesn't send it is charged as before
  const expected = body.expected_total_cents;
  if (expected !== undefined && expected !== total + tip.cents) {
    return json({ error: 'total', total_cents: total + tip.cents }, 409);
  }

  const paid = await square(env, '/v2/payments', {
    // Square allows at most 45 characters here
    idempotency_key: (await sha(attempt + '|' + source + '|' + order.id + '|' + tip.cents)).slice(0, 44),
    source_id: source,
    order_id: order.id,
    location_id: env.SQUARE_LOCATION_ID,
    // the order's own total, as Square worked it out; the tip goes on top of it
    amount_money: { amount: total, currency: p.currency },
    ...(tip.cents ? { tip_money: { amount: tip.cents, currency: p.currency } } : {}),
    autocomplete: true,
    buyer_email_address: p.address.email,
    ...(p.promo ? {} : { shipping_address: squareAddress(p.address) }),
    ...(p.paymentNote ? { note: p.paymentNote } : {})
  });
  const payment = paid.data && paid.data.payment;
  if (!paid.ok || !payment || !['COMPLETED', 'APPROVED'].includes(payment.status)) {
    const codes = ((paid.data && paid.data.errors) || []).map((e) => e && e.code).filter(Boolean);
    console.log('square payment error', paid.status, codes.join(','));
    if (paid.status >= 400 && paid.status < 500 && paid.status !== 401 && paid.status !== 429) {
      const reason = codes.map((c) => CARD_PROBLEMS[c]).find(Boolean) || 'declined';
      return json({ error: 'declined', reason }, 402);
    }
    return json({ error: 'square' }, 502);
  }
  const done = thankYou(url, p.shipDate, p.promo);
  // the order's notes, all written at once so the thank-you page comes up sooner. the sale is done either way: each
  // one only logs if it can't be written
  await Promise.all([
    afterOrder(env, buyer, p.gift, order.id),
    keepPhotos(env, p.allPhotos, order.id),
    // the promo code was used once more
    p.promo && countUse(env, p.promo, order.id, total).then((ok) => { if (!ok) console.log('promo code use not counted', order.id); }, (e) => console.log('promo code use not counted', e.message)),
    // the pin on us is used. if this can't be written the hold goes stale by itself and their pin is still waiting,
    // which errs in the collector's favour
    p.freePin && useFreePin(env, p.freePin.uid, order.id, p.freePin.key).catch((e) => console.log('free pin not counted', e.message)),
    // so a tab closed mid-payment can find out it went through, instead of paying again
    firebaseConfigured(env) && firestoreSet(env, attemptPath(env, attempt), { order: order.id, url: new URL(done).pathname + new URL(done).search, createdAt: new Date() })
      .catch((e) => console.log('attempt note failed', e.message))
  ]);
  // the meta pixel's Purchase (server/meta.js): the thank-you page fires it with this ticket number, and, unless the
  // buyer turned it off on the cookie note, we tell meta ourselves with the same one. never blocks the sale
  const purchase = purchaseDetails(p.catalog, p.keys.map((k) => ({ key: k, qty: p.qtyByKey[k] })), order.id, total, p.currency);
  try {
    await purchaseEvent(env, request, ctx, { consent: body.meta, details: purchase, orderId: order.id, email: p.address.email, origin: url.origin });
  } catch (e) { console.log('meta purchase failed', e.message); }
  return json({ ok: true, url: done, purchase });
}

// the thank-you page for a pay press that was paid, or null (not paid, not noted, or the note can't be read)
async function paidAttempt(env, url, attempt) {
  if (!firebaseConfigured(env)) return null;
  let doc = null;
  try { doc = await firestoreGet(env, attemptPath(env, attempt)); } catch (e) { return null; }
  return doc && typeof doc.url === 'string' && doc.url.startsWith('/thank-you') ? url.origin + doc.url : null;
}

// "did that pay press go through?" the id is a long random one only that browser knows, and the answer holds only the
// thank-you page to show
async function attemptStatus(request, env, url) {
  if (request.method !== 'GET') return json({ error: 'method' }, 405);
  const attempt = url.searchParams.get('attempt') || '';
  if (!ATTEMPT_RE.test(attempt)) return json({ error: 'bad request' }, 400);
  const done = await paidAttempt(env, url, attempt);
  return json(done ? { paid: true, url: done } : { paid: false });
}

/* ---------- Square's hosted payment page (the fallback) ---------- */

async function paymentLink(request, env, url, body) {
  // no pin on us here: Square's page takes the money later, and we'd have no sure moment to count it as used
  const p = await prepare(request, env, url, body, true, false);
  if (p.res) return p.res;
  const buyer = await buyerOf(request, env);
  if (buyer) p.order.metadata = { ...(p.order.metadata || {}), uid: buyer.sub };
  // the uids are only for reading the quote back; the hosted page doesn't need them
  p.order.line_items.forEach((l) => { delete l.uid; });

  const options = {
    // the thank-you page says when a pre-order ships
    redirect_url: thankYou(url, p.shipDate),
    // Square's own address form is off: the address can't be changed to one we don't ship to
    ask_for_shipping_address: false,
    // no discounts, ever (CLAUDE.md): no "add coupon" box and no loyalty rewards to redeem on Square's page,
    // whatever the Square account's own checkout settings say
    enable_coupon: false,
    enable_loyalty: false,
    // Apple Pay on Square's checkout page. Square's page lives on Square's own web address, so we need no domain file
    accepted_payment_methods: { apple_pay: true }
  };
  if (env.SUPPORT_EMAIL) options.merchant_support_email = env.SUPPORT_EMAIL;
  // no pre_populated_data: Square refuses a pre-filled email alongside the order's shipment ("Only one of
  // [fulfillment, buyer_email] fields should be set"). The buyer's email is already on the shipment's recipient

  const r = await square(env, '/v2/online-checkout/payment-links', {
    idempotency_key: crypto.randomUUID(),
    order: p.order,
    checkout_options: options,
    ...(p.paymentNote ? { payment_note: p.paymentNote } : {})
  });
  if (r.status === 0) return json({ error: 'square unreachable' }, 502);
  const link = r.data && r.data.payment_link;
  const target = link && (link.url || link.long_url);
  if (!r.ok || !target) {
    console.log('square error', r.status, JSON.stringify(r.data && r.data.errors));
    return json({ error: 'square' }, 502);
  }
  await afterOrder(env, buyer, p.gift, link.order_id);
  await keepPhotos(env, p.allPhotos, link.order_id);
  return json({ url: target });
}

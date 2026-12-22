// j+k adventures: code cards. Every pin we sell goes out with a little card, and on the card is a code. Typing the
// code in (or scanning the card's QR code) puts that pin in the buyer's collection and adds one to their Collector's
// Path. Like a raffle ticket stub: it proves a real pin left our hands, and it only works once.
//
// A code is 8 characters, like AUS7K2M9. The first three say which pin (AUS = the aussie, the "code" in
// products.json). The other five are drawn at random from LETTERS: no vowels, so a card can't spell a word by
// accident, and no 0, 1 or L, which look like other characters in print. That's about 17 million codes per pin.
//
//   POST /api/codes/register   { code }   (signed in, email confirmed)
//        -> { status: "registered", pin, charges, counted, reached? }   it's yours now. reached: the step this
//                                                    pin just got them to ("early", "gift" or "pin")
//           { status: "yours", pin }                 you registered this card before
//           { status: "taken" }                      someone else registered it first
//           { status: "unknown" }                    no such card (or a cancelled one). counts as a wrong try
//           { status: "limit" }                      too many wrong tries this hour
//           { error: "code" } (400), { error: "signed out" } (401), { error: "confirm" } (403: email not confirmed)
//   GET  /api/collection                  (signed in) -> { charges, pins: [{ id, slug, name, size, at, on, x, y, r, z }] },
//                                         newest first. "my collection": the pins someone has registered, and where
//                                         each sits on their own pin board (on: false means still in the tray)
//   POST /api/collection/board { pins: [{ id, x, y, r, z } | { id, off: true }] }   (signed in) -> { saved: n }
//        where they've put their pins. x and y are the pin's middle, as a share of the board's width and height
//        (0 to 1), so the board looks the same on a phone and a desk. r is the turn in degrees, z which pin is on
//        top. Only pins already in their collection can be moved: the board never adds or removes a pin.
//   (owner, through server/admin.js) codeCards, makeBatch, removeBatch, batchCodes, lookUp, setCancelled, setShipped, changeCode, unregister, collectors
//
// Firestore, server only (firestore.rules blocks browsers):
//   codes/{CODE}                     { slug, size, batch, createdAt, claimedBy?, claimedAt?, cancelled?, free?, number?, shipped? }
//                                    shipped: the owner's note that it has gone out with a pin
//                                    free: the card for a pin on us. it joins the collection without a step
//   code_claims/{CODE}               { uid, at }   made once, by whoever registers the card first. this is the lock:
//                                                  Firestore refuses to make it twice, so two people can't both win
//   code_batches/{id}                { slug, size, count, claimed, waiting, createdAt, createdBy, numbers? }   one print run.
//                                    waiting: cards marked shipped that nobody has registered yet
//   code_numbers/{slug}_{size}_{n}   { pin, number, code }   a numbered pin's number, taken by one working card
//   code_tries/{uid}_{hour}          { count }     wrong guesses by one account in one hour
//   users/{uid}/collection/{CODE}    { slug, size, at, on?, x?, y?, r?, z? }   the pins someone has registered, kept
//                                    for good, and where each sits on their board
//   users/{uid}                      charges, lifetimeCharges go up by one (only ever here, on the server)
// Codes are kept as they are, not scrambled: the owner needs to download a print run again, and with only five
// random characters a scrambled copy could be unscrambled by trying them all anyway. See docs/decisions.md.

import {
  configured, userFromRequest, firestoreGet, firestoreList, firestoreQuery, firestoreCommit, firestoreUpdate
} from './firebase.js';
import { siteProducts } from './catalog.js';
import { userPath } from './account.js';

// the collector's path: what each count brings (docs/pricing-and-loyalty.md). every reward adds something; none of
// them is ever money off. the first look and the little extra happen once per person; the pin repeats every ten
export const PATH = { early: 3, gift: 6, pin: 10 };

// What an account should say, worked out from its count: the fields to change, or null when it's already right.
// Like a punch card checked against its own punches: it can be run any number of times and lands in the same place.
//   earlyAccess        true from 3, for good
//   gift6Awarded       true from 6, for good. pendingGift6 is true until the extra has gone out with an order
//   freePinAvailable   true at 10 until the pin on us has been used (freePinUsed, set by server/checkout.js).
//                      the count stops at 10 and, for now, the path doesn't start again: the owner hasn't decided
//                      how a second time round should work (docs/decisions.md)
export function rewardChanges(me) {
  const count = (me && me.charges) || 0;
  const to = {};
  if (count >= PATH.early && me.earlyAccess !== true) to.earlyAccess = true;
  if (count >= PATH.gift && me.gift6Awarded !== true) { to.gift6Awarded = true; to.pendingGift6 = true; }
  const pinReady = count >= PATH.pin && me.freePinUsed !== true;
  if (pinReady !== (me.freePinAvailable === true)) to.freePinAvailable = pinReady;
  return Object.keys(to).length ? to : null;
}
// reads the account, brings its rewards up to date, and returns it with what just changed (`reached`)
export async function settleRewards(env, uid, fetchFn = fetch) {
  const me = (await firestoreGet(env, userPath(uid), fetchFn)) || {};
  const to = rewardChanges(me);
  if (to) await firestoreUpdate(env, userPath(uid), to, fetchFn);
  return { ...me, ...(to || {}), reached: to || {} };
}
function rewardView(me) {
  return {
    early: me.earlyAccess === true,
    gift: me.pendingGift6 === true ? 'coming' : me.gift6Awarded === true ? 'sent' : '',
    pin: me.freePinAvailable === true ? 'ready' : me.freePinUsed === true ? 'used' : ''
  };
}

export const LETTERS = '23456789BCDFGHJKMNPQRSTVWXYZ';
export const CODE_LENGTH = 8;
export const TRIES_PER_HOUR = 10;
export const BATCH_MAX = 200;
const BATCHES_SHOWN = 300;
const COLLECTION_MAX = 300;

function json(body, status) {
  return new Response(JSON.stringify(body), { status: status || 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

// what someone typed, tidied: capitals, and no spaces or dashes ("aus-7k2m9" is AUS7K2M9). null if it can't be a code
export function cleanCode(s) {
  if (typeof s !== 'string' || s.length > 40) return null;
  const code = s.toUpperCase().replace(/[\s\-_.]/g, '');
  if (code.length !== CODE_LENGTH || !/^[A-Z]{3}/.test(code)) return null;
  for (const ch of code.slice(3)) if (!LETTERS.includes(ch)) return null;
  return code;
}

// the pins that have code cards: [{ slug, name, prefix, sizes }]
export function codePins(products) {
  return (products.items || []).filter((p) => p.kind === 'pin' && typeof p.code === 'string' && /^[A-Z]{3}$/.test(p.code))
    .map((p) => ({ slug: p.slug, name: p.slug === 'golden' ? 'goldie' : p.name, prefix: p.code, sizes: p.sizes || ['standard'], numbered: numberedSizes(p),
      // the metal the pin is plated in, for its shine in my collection. silver unless products.json says gold
      plating: p.plating === 'gold' ? 'gold' : 'silver' }));
}
// Numbered pins: some sizes are made in a numbered run ("numbered": { "large": 50 } in products.json: the large
// aussie is one of 50). Each of those cards carries its pin's number, 1 to 50, and no two working cards for the
// same pin and size share one. Like the "12/50" pencilled on a print. Standard pins aren't numbered.
function numberedSizes(p) {
  const out = {};
  for (const [size, of] of Object.entries(p.numbered || {})) if (Number.isInteger(of) && of > 0 && of <= 500) out[size] = of;
  return out;
}
const numberDoc = (slug, size, n) => 'code_numbers/' + slug + '_' + size + '_' + n;
// the numbers already on a working card for this pin and size
async function numbersTaken(env, slug, size, fetchFn) {
  const rows = await firestoreQuery(env, 'code_numbers', { pin: slug + ':' + size }, 600, fetchFn);
  return new Set(rows.map((r) => r.number));
}

// five random characters. bytes that would make some characters likelier than others are thrown back
export function randomTail() {
  let out = '';
  const fair = 256 - (256 % LETTERS.length);
  while (out.length < CODE_LENGTH - 3) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < fair && out.length < CODE_LENGTH - 3) out += LETTERS[b % LETTERS.length];
    }
  }
  return out;
}

// number: the pin's own number in a numbered run (7, shown as "no. 7 of 50"), from the card
function pinView(pins, slug, size, number) {
  const p = pins.find((x) => x.slug === slug);
  const of = p && p.numbered ? p.numbered[size || 'standard'] : 0;
  return {
    slug, size: size || 'standard', name: p ? p.name : slug.replace(/-/g, ' '), plating: p ? p.plating : 'silver',
    ...(Number.isInteger(number) && number > 0 ? { number, of: of || number } : {})
  };
}

/* ---------- the customer's side ---------- */
export async function codesRoute(request, env, fetchFn = fetch) {
  const url = new URL(request.url);
  const isCollection = url.pathname === '/api/collection';
  const isBoard = url.pathname === '/api/collection/board';
  if (request.method !== (isCollection ? 'GET' : 'POST')) return json({ error: 'method' }, 405);
  if (!configured(env)) return json({ error: 'not configured' }, 503);
  let user;
  try { user = await userFromRequest(request, env, fetchFn); } catch (e) {
    console.log('token check failed', e.message);
    return json({ error: 'unavailable' }, 503);
  }
  if (!user) return json({ error: 'signed out' }, 401);
  try {
    const pins = codePins(await siteProducts(env, url.origin));
    if (isCollection) return json(await collection(env, user.sub, pins, fetchFn));
    if (isBoard) {
      let layout = {};
      try { layout = (await request.json()) || {}; } catch (e) {}
      const out = await saveBoard(env, user.sub, layout, fetchFn);
      return out.error ? json({ error: out.error }, out.status) : json(out);
    }
    // an email nobody has confirmed could be anyone's, so it can't collect yet
    if (user.email_verified !== true) return json({ error: 'confirm' }, 403);
    let body = {};
    try { body = (await request.json()) || {}; } catch (e) {}
    const code = cleanCode(body.code);
    if (!code) return json({ error: 'code' }, 400);
    return json(await register(env, user.sub, code, pins, fetchFn));
  } catch (e) {
    console.log('codes error', e.message);
    return json({ error: 'unavailable' }, 503);
  }
}

async function register(env, uid, code, pins, fetchFn) {
  const hour = new Date().toISOString().slice(0, 13);
  const triesPath = 'code_tries/' + encodeURIComponent(uid + '_' + hour);
  const tries = await firestoreGet(env, triesPath, fetchFn);
  if (tries && tries.count >= TRIES_PER_HOUR) return { status: 'limit' };

  const card = await firestoreGet(env, 'codes/' + code, fetchFn);
  if (!card || card.cancelled === true) {
    await firestoreCommit(env, [{ add: triesPath, field: 'count', data: { hour } }], fetchFn);
    return { status: 'unknown' };
  }
  const pin = pinView(pins, card.slug, card.size, card.number);
  if (card.claimedBy) return card.claimedBy === uid ? { status: 'yours', pin } : { status: 'taken' };

  // all of it or none of it: the lock, the card, the collection and the count
  const at = new Date();
  const writes = [
    { create: 'code_claims/' + code, data: { uid, at } },
    { change: 'codes/' + code, data: { claimedBy: uid, claimedAt: at } },
    { create: userPath(uid) + '/collection/' + code, data: { slug: card.slug, size: card.size || 'standard', at, ...(card.number ? { number: card.number } : {}), ...(card.free === true ? { free: true } : {}) } }
  ];
  // the card that goes with a pin on us: the pin joins the collection, but a free pin never earns a step.
  // the path stops at ten: a pin registered after that still joins the collection and the lifetime count
  const before = (await firestoreGet(env, userPath(uid), fetchFn)) || {};
  const atTheEnd = (before.charges || 0) >= PATH.pin;
  if (card.free !== true) writes.push({ add: userPath(uid), fields: atTheEnd ? ['lifetimeCharges'] : ['charges', 'lifetimeCharges'], data: { lastPinAt: at } });
  if (card.batch) writes.push({ add: 'code_batches/' + card.batch, field: 'claimed', data: { lastClaimAt: at } });
  // it was out with a buyer and waiting: not any more
  if (card.batch && card.shipped === true) writes.push({ add: 'code_batches/' + card.batch, field: 'waiting', by: -1, data: { lastClaimAt: at } });
  if (!(await firestoreCommit(env, writes, fetchFn))) {
    // someone got there a moment before (or this is a second press of the same button)
    const now = await firestoreGet(env, 'code_claims/' + code, fetchFn);
    return now && now.uid === uid ? { status: 'yours', pin } : { status: 'taken' };
  }
  // the pin is theirs whatever happens next: a hiccup here is put right the next time their collection is opened
  let me = {};
  try { me = await settleRewards(env, uid, fetchFn); } catch (e) { console.log('rewards not settled', e.message); }
  const reached = me.reached || {};
  return {
    status: 'registered', pin, charges: me.charges || 0, counted: card.free !== true && !atTheEnd, ...(atTheEnd && card.free !== true ? { full: true } : {}),
    // the step this pin just reached, if any: "early" (3), "gift" (6) or "pin" (10)
    ...(reached.freePinAvailable ? { reached: 'pin' } : reached.gift6Awarded ? { reached: 'gift' } : reached.earlyAccess ? { reached: 'early' } : {})
  };
}

async function collection(env, uid, pins, fetchFn) {
  let me;
  try { me = await settleRewards(env, uid, fetchFn); } catch (e) { me = (await firestoreGet(env, userPath(uid), fetchFn)) || {}; }
  const rows = await firestoreList(env, userPath(uid) + '/collection', COLLECTION_MAX, fetchFn);
  const num = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const list = rows.map((r) => ({
    id: r.id, ...pinView(pins, r.slug, r.size, r.number), at: r.at ? new Date(r.at).toISOString() : '',
    on: r.on === true, x: num(r.x, 0.5), y: num(r.y, 0.5), r: num(r.r, 0), z: num(r.z, 0),
    // a pin on us joins the collection without taking a step, so the path map leaves it off
    ...(r.free === true ? { free: true } : {})
  }));
  list.sort((a, b) => b.at.localeCompare(a.at));
  return { charges: (me && me.charges) || 0, rewards: rewardView(me || {}), pins: list };
}

// one pin's place on the board, tidied. null if it isn't a place
export function cleanPlace(p) {
  if (!p || typeof p !== 'object') return null;
  const id = cleanCode(p.id);
  if (!id || id !== p.id) return null;
  if (p.off === true) return { id, data: { on: false } };
  const ok = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
  if (!ok(p.x, 0, 1) || !ok(p.y, 0, 1) || !ok(p.r, -180, 180) || !ok(p.z, 0, 100000)) return null;
  const round = (v, places) => Math.round(v * places) / places;
  return { id, data: { on: true, x: round(p.x, 10000), y: round(p.y, 10000), r: round(p.r, 10), z: Math.round(p.z) } };
}

// { saved: n } or { error, status }. all of it or none of it
async function saveBoard(env, uid, body, fetchFn) {
  const sent = body.pins;
  if (!Array.isArray(sent) || !sent.length || sent.length > COLLECTION_MAX) return { error: 'pins', status: 400 };
  const places = sent.map(cleanPlace);
  if (places.includes(null) || new Set(places.map((p) => p.id)).size !== places.length) return { error: 'pins', status: 400 };
  // "change" only touches a pin that's already there, so nobody can add one to their collection this way
  const done = await firestoreCommit(env, places.map((p) => ({ change: userPath(uid) + '/collection/' + p.id, data: p.data })), fetchFn);
  return done ? { saved: places.length } : { error: 'not yours', status: 404 };
}

// account.js calls this when an account is deleted: the pins come off, the cards stay used
export async function forgetCollection(env, uid, fetchFn = fetch) {
  const rows = await firestoreList(env, userPath(uid) + '/collection', COLLECTION_MAX, fetchFn);
  if (rows.length) await firestoreCommit(env, rows.map((r) => ({ remove: userPath(uid) + '/collection/' + encodeURIComponent(r.id), any: true })), fetchFn);
}

/* ---------- the owner's side (server/admin.js has already checked who is asking) ---------- */
// { pins, batches: [{ id, slug, name, size, count, claimed, at }] }, newest print run first
export async function codeCards(env, origin, fetchFn = fetch) {
  const pins = codePins(await siteProducts(env, origin));
  const rows = await firestoreList(env, 'code_batches', BATCHES_SHOWN, fetchFn);
  const batches = rows.map((b) => ({
    id: b.id, ...pinView(pins, b.slug, b.size), count: b.count || 0, claimed: b.claimed || 0, free: b.free === true,
    // marked shipped by the owner and not registered yet
    waiting: Math.max(0, b.waiting || 0),
    // a numbered run: which numbers this batch's cards carry, "1-25" or "3, 7-9"
    ...(b.numbers ? { numbers: b.numbers } : {}),
    at: b.createdAt ? new Date(b.createdAt).toISOString() : ''
  }));
  batches.sort((a, b) => b.at.localeCompare(a.at));
  // for each numbered pin and size, how many numbers have no working card yet: { "aussie:large": 25 }
  const left = {};
  await Promise.all(pins.flatMap((pin) => Object.entries(pin.numbered).map(async ([size, of]) => {
    left[pin.slug + ':' + size] = of - (await numbersTaken(env, pin.slug, size, fetchFn)).size;
  })));
  return { pins, batches, max: BATCH_MAX, numbersLeft: left };
}

// a new print run. { made: id } or { error, status }
export async function makeBatch(env, origin, body, who, fetchFn = fetch) {
  const pins = codePins(await siteProducts(env, origin));
  const pin = pins.find((p) => p.slug === body.slug);
  if (!pin) return { error: 'slug', status: 400 };
  const size = body.size === undefined ? pin.sizes[0] : body.size;
  if (!pin.sizes.includes(size)) return { error: 'size', status: 400 };
  const count = body.count;
  if (!Number.isInteger(count) || count < 1 || count > BATCH_MAX) return { error: 'count', status: 400 };

  // cards that join a collection without adding a step. /admin no longer offers this (2026-11-28): while the path
  // stops at ten, an ordinary card registered by someone at ten adds no step anyway. kept so cards already made this
  // way still behave, and for the day a second time round means a free pin's card must not count
  if (body.free !== undefined && typeof body.free !== 'boolean') return { error: 'free', status: 400 };
  const free = body.free === true;

  const id = crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  const createdAt = new Date();
  const of = pin.numbered[size] || 0;
  // a code that's already in use would spoil the whole lot, so on that (very rare) day we draw again
  for (let attempt = 0; attempt < 4; attempt++) {
    // a numbered pin: the cards take the lowest numbers that have no working card yet, in order
    let numbers = [];
    if (of) {
      const taken = await numbersTaken(env, pin.slug, size, fetchFn);
      for (let n = 1; n <= of && numbers.length < count; n++) if (!taken.has(n)) numbers.push(n);
      if (numbers.length < count) return { error: 'numbers', status: 409, left: numbers.length, of };
    }
    const codes = new Set();
    while (codes.size < count) codes.add(pin.prefix + randomTail());
    const writes = [...codes].map((code, i) => ({ create: 'codes/' + code, data: { slug: pin.slug, size, batch: id, createdAt, ...(free ? { free: true } : {}), ...(of ? { number: numbers[i] } : {}) } }));
    // one note per number: Firestore won't make it twice, so two batches made at once can't share a number
    numbers.forEach((n, i) => writes.push({ create: numberDoc(pin.slug, size, n), data: { pin: pin.slug + ':' + size, number: n, code: [...codes][i] } }));
    writes.push({ create: 'code_batches/' + id, data: { slug: pin.slug, size, count, claimed: 0, createdAt, createdBy: who || '', ...(free ? { free: true } : {}), ...(of ? { numbers: numberRanges(numbers) } : {}) } });
    if (await firestoreCommit(env, writes, fetchFn)) return { made: id };
  }
  throw new Error('could not draw fresh codes');
}
// [1, 2, 3, 7, 9, 10] -> "1-3, 7, 9-10"
export function numberRanges(list) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    let j = i;
    while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
    out.push(i === j ? String(list[i]) : list[i] + '-' + list[j]);
    i = j;
  }
  return out.join(', ');
}

function cardView(code, card) {
  return {
    code, status: card.cancelled === true ? 'cancelled' : card.claimedBy ? 'registered' : 'open',
    ...(card.number ? { number: card.number } : {}),
    // the owner's own note that this card has gone out with a pin and is waiting to be registered
    shipped: card.shipped === true,
    at: card.claimedAt ? new Date(card.claimedAt).toISOString() : ''
  };
}

// every card in one print run, for the spreadsheet and the owner's table:
// { batch, codes: [{ code, status, at, number?, email? }] } or { error, status }
export async function batchCodes(env, origin, id, fetchFn = fetch, countOnly = false) {
  if (typeof id !== 'string' || !/^[0-9a-f]{20}$/.test(id)) return { error: 'id', status: 400 };
  const b = await firestoreGet(env, 'code_batches/' + id, fetchFn);
  if (!b) return { error: 'no such batch', status: 404 };
  // just the tally: one small read, so the page's open table can ask every few seconds whether anything changed
  // (like glancing at the counter on a turnstile before going to look at the whole list)
  if (countOnly) return { batch: { id, count: b.count || 0, claimed: b.claimed || 0, waiting: Math.max(0, b.waiting || 0) } };
  const pins = codePins(await siteProducts(env, origin));
  const rows = await firestoreQuery(env, 'codes', { batch: id }, BATCH_MAX, fetchFn);
  const codes = rows.map((r) => cardView(r.id, r)).sort((a, b2) => (a.number || 0) - (b2.number || 0) || a.code.localeCompare(b2.code));
  const run = pins.find((x) => x.slug === b.slug);
  const of = (run && run.numbered[b.size]) || 0;
  // who registered each one: the account's email, for the owner's table. one look-up per person, not per card
  const uids = [...new Set(rows.map((r) => r.claimedBy).filter(Boolean))];
  const emails = {};
  await Promise.all(uids.map(async (uid) => {
    try { const who = await firestoreGet(env, userPath(uid), fetchFn); emails[uid] = (who && who.email) || ''; } catch (e) { emails[uid] = ''; }
  }));
  rows.forEach((r) => { const c = codes.find((x) => x.code === r.id); if (c && r.claimedBy) c.email = emails[r.claimedBy] || ''; });
  return { batch: { id, ...pinView(pins, b.slug, b.size), count: b.count || 0, claimed: b.claimed || 0, waiting: Math.max(0, b.waiting || 0), free: b.free === true, ...(of ? { of } : {}), at: b.createdAt ? new Date(b.createdAt).toISOString() : '' }, codes };
}

// Remove a print run: every card in it that nobody has registered is deleted and stops working (a numbered card's
// number is freed). Like shredding the unsold tickets. A card someone has registered is never touched: the pin is
// in their collection, so those cards stay and the run stays in the list showing only them.
// { removed: n, kept: n } or { error, status }
export async function removeBatch(env, id, fetchFn = fetch) {
  if (typeof id !== 'string' || !/^[0-9a-f]{20}$/.test(id)) return { error: 'id', status: 400 };
  const b = await firestoreGet(env, 'code_batches/' + id, fetchFn);
  if (!b) return { error: 'no such batch', status: 404 };
  const rows = await firestoreQuery(env, 'codes', { batch: id }, BATCH_MAX, fetchFn);
  const going = rows.filter((r) => !r.claimedBy);
  const kept = rows.length - going.length;
  const shippedGone = going.filter((r) => r.shipped === true && r.cancelled !== true).length;
  const writes = going.map((r) => ({ remove: 'codes/' + r.id, any: true }));
  // a cancelled card gave its number up already (another card may have it now), so only working cards free theirs
  going.filter((r) => r.number && r.cancelled !== true).forEach((r) => writes.push({ remove: numberDoc(r.slug, r.size || 'standard', r.number), any: true }));
  // what's left of a numbered run says which numbers it still holds
  const keptNumbers = rows.filter((r) => r.claimedBy && r.number).map((r) => r.number).sort((x, y) => x - y);
  writes.push(kept
    ? { change: 'code_batches/' + id, data: { count: kept, claimed: kept, waiting: 0, trimmedAt: new Date(), ...(b.numbers ? { numbers: numberRanges(keptNumbers) } : {}) } }
    : { remove: 'code_batches/' + id, any: true });
  await firestoreCommit(env, writes, fetchFn);
  return { removed: going.length, kept, shipped: shippedGone };
}

// one card, by its code: { card: { code, status, at, pin, email } } or { error, status }
export async function lookUp(env, origin, typed, fetchFn = fetch) {
  const code = cleanCode(typed);
  if (!code) return { error: 'code', status: 400 };
  const card = await firestoreGet(env, 'codes/' + code, fetchFn);
  if (!card) return { error: 'no such card', status: 404 };
  const pins = codePins(await siteProducts(env, origin));
  let email = '';
  if (card.claimedBy) {
    const who = await firestoreGet(env, userPath(card.claimedBy), fetchFn);
    email = (who && who.email) || '';
  }
  return { card: { ...cardView(code, card), pin: pinView(pins, card.slug, card.size, card.number), email, free: card.free === true } };
}

// Change a card's code to one the owner picks (say, to match cards that were printed before the site made codes).
// Everything else about the card stays: its pin, size, batch, number and shipped note. Like putting a new label on
// the same drawer. The new code has to look like any other (the pin's own three letters, then five characters from
// LETTERS) and not be in use. Only a card nobody has registered and that isn't cancelled can be changed: a
// registered code is already in someone's collection under its old name.
// { card } (the card under its new code) or { error, status }
export async function changeCode(env, origin, typed, typedNew, fetchFn = fetch) {
  const found = await lookUp(env, origin, typed, fetchFn);
  if (found.error) return found;
  const fresh = cleanCode(typedNew);
  if (!fresh) return { error: 'new code', status: 400 };
  const old = found.card.code;
  if (fresh === old) return found;
  if (found.card.status !== 'open') return { error: found.card.status, status: 409 };
  const pin = codePins(await siteProducts(env, origin)).find((p) => p.slug === found.card.pin.slug);
  // an aussie card's code starts with the aussie's letters, so the register page still says which pin it is
  if (!pin || !fresh.startsWith(pin.prefix)) return { error: 'prefix', status: 400, prefix: pin ? pin.prefix : '' };
  const card = await firestoreGet(env, 'codes/' + old, fetchFn);
  const data = {};
  for (const [k, v] of Object.entries(card)) if (v !== null && v !== undefined) data[k] = ['createdAt', 'shippedAt'].includes(k) ? new Date(v) : v;
  const writes = [{ create: 'codes/' + fresh, data }, { remove: 'codes/' + old }];
  if (card.number) writes.push({ change: numberDoc(card.slug, card.size || 'standard', card.number), data: { code: fresh } });
  // the new code is already another card's (or the old one changed under us): nothing is changed
  if (!(await firestoreCommit(env, writes, fetchFn))) return { error: 'taken', status: 409 };
  return lookUp(env, origin, fresh, fetchFn);
}

// Shipped: the owner's own note on a card that it has gone out with a pin (handed over at a fair, or packed in an
// order) and is waiting for its buyer to register it. Like ticking a name off a guest list at the door: it changes
// nothing about what the card does, it only tells the owner which cards are out in the world. A registered card
// has plainly gone out already, and a cancelled one can't, so neither can be ticked.
// { card } or { error, status }
export async function setShipped(env, origin, typed, shipped, fetchFn = fetch) {
  const found = await lookUp(env, origin, typed, fetchFn);
  if (found.error) return found;
  if (typeof shipped !== 'boolean') return { error: 'shipped must be true or false', status: 400 };
  if (found.card.status !== 'open') return { error: found.card.status, status: 409 };
  if (found.card.shipped === shipped) return found;
  const code = found.card.code;
  const card = await firestoreGet(env, 'codes/' + code, fetchFn);
  const writes = [{ change: 'codes/' + code, data: { shipped, shippedAt: shipped ? new Date() : null } }];
  // the batch keeps a tally of cards out and waiting, so an open table elsewhere notices the change
  if (card.batch && (await firestoreGet(env, 'code_batches/' + card.batch, fetchFn))) writes.push({ add: 'code_batches/' + card.batch, field: 'waiting', by: shipped ? 1 : -1, data: { lastClaimAt: new Date() } });
  if (!(await firestoreCommit(env, writes, fetchFn))) return { error: 'unavailable', status: 503 };
  return lookUp(env, origin, typed, fetchFn);
}

// Un-register a card: the owner's undo for a card registered by mistake, or by the wrong person. The pin comes out
// of that account's collection, the card is free to be registered again, and the account's count is worked out
// afresh from the pins it still has (while the path stops at ten and never starts again, the count is simply how
// many counting pins someone has, up to ten: like recounting the stamps on a card after peeling one off).
// A first look and a little extra already given stay given, and a pin on us already sent stays sent.
// { card } or { error, status }
export async function unregister(env, origin, typed, fetchFn = fetch) {
  const found = await lookUp(env, origin, typed, fetchFn);
  if (found.error) return found;
  if (found.card.status !== 'registered') return { error: 'not registered', status: 409 };
  const code = found.card.code;
  const card = await firestoreGet(env, 'codes/' + code, fetchFn);
  const uid = card.claimedBy;
  // all of it or none of it: the pin out of the collection, the lock off, the card back to open
  const writes = [
    { remove: userPath(uid) + '/collection/' + code, any: true },
    { remove: 'code_claims/' + code, any: true },
    { change: 'codes/' + code, data: { claimedBy: null, claimedAt: null, unregisteredAt: new Date() } }
  ];
  if (card.batch && (await firestoreGet(env, 'code_batches/' + card.batch, fetchFn))) {
    writes.push({ add: 'code_batches/' + card.batch, field: 'claimed', by: -1, data: { lastClaimAt: new Date() } });
    // a card that had been marked shipped is back to being out with a buyer and waiting
    if (card.shipped === true) writes.push({ add: 'code_batches/' + card.batch, field: 'waiting', data: { lastClaimAt: new Date() } });
  }
  if (!(await firestoreCommit(env, writes, fetchFn))) return { error: 'unavailable', status: 503 };
  // the account's count, from the pins it still has. an account that has since been deleted has nothing to recount
  try {
    if (await firestoreGet(env, userPath(uid), fetchFn)) {
      const left = (await firestoreList(env, userPath(uid) + '/collection', COLLECTION_MAX, fetchFn)).filter((r) => r.free !== true).length;
      await firestoreUpdate(env, userPath(uid), { charges: Math.min(PATH.pin, left), lifetimeCharges: left }, fetchFn);
      await settleRewards(env, uid, fetchFn);
    }
  } catch (e) { console.log('count not redone after un-registering', e.message); }
  return lookUp(env, origin, typed, fetchFn);
}

// cancel a card that was lost or misprinted, or put it back. a registered card can't be cancelled: the pin is
// already in someone's collection
export async function setCancelled(env, origin, typed, cancelled, fetchFn = fetch) {
  const found = await lookUp(env, origin, typed, fetchFn);
  if (found.error) return found;
  if (typeof cancelled !== 'boolean') return { error: 'cancelled must be true or false', status: 400 };
  if (found.card.status === 'registered') return { error: 'registered', status: 409 };
  const writes = [{ change: 'codes/' + found.card.code, data: cancelled ? { cancelled, shipped: false } : { cancelled } }];
  // a card marked shipped and then cancelled is no longer out and waiting
  if (cancelled && found.card.shipped) {
    const was = await firestoreGet(env, 'codes/' + found.card.code, fetchFn);
    if (was && was.batch && (await firestoreGet(env, 'code_batches/' + was.batch, fetchFn))) writes.push({ add: 'code_batches/' + was.batch, field: 'waiting', by: -1, data: { lastClaimAt: new Date() } });
  }
  // a numbered card: cancelling it frees its number for a new card, and putting it back takes the number again
  // (which can't be done once another card has it)
  const { pin } = found.card;
  if (pin.number && cancelled !== (found.card.status === 'cancelled')) {
    const note = numberDoc(pin.slug, pin.size, pin.number);
    writes.push(cancelled ? { remove: note, any: true } : { create: note, data: { pin: pin.slug + ':' + pin.size, number: pin.number, code: found.card.code } });
  }
  if (!(await firestoreCommit(env, writes, fetchFn))) return { error: 'number taken', status: 409 };
  return lookUp(env, origin, typed, fetchFn);
}

// who has reached what on the collector's path, for the owner: { early, gift, pin }, each [{ email, name, pins }].
// early: everyone with a first look at new pins. gift: their little extra hasn't gone out yet. pin: a pin on us is
// waiting for their next order
export async function collectors(env, fetchFn = fetch) {
  const who = (rows) => rows.map((u) => ({ email: u.email || '', name: [u.firstName, u.lastName].filter(Boolean).join(' '), pins: u.lifetimeCharges || 0 }))
    .filter((u) => u.email).sort((a, b) => a.email.localeCompare(b.email));
  const [early, gift, pin] = await Promise.all([
    firestoreQuery(env, 'users', { earlyAccess: true }, 500, fetchFn),
    firestoreQuery(env, 'users', { pendingGift6: true }, 500, fetchFn),
    firestoreQuery(env, 'users', { freePinAvailable: true }, 500, fetchFn)
  ]);
  return { early: who(early), gift: who(gift), pin: who(pin), path: PATH };
}


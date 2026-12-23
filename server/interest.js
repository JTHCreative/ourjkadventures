// j+k adventures: "i'm interested", for products that are not in the shop yet.
// The owner marks each product available or not on /admin. A product that is not available is never for sale
// (even if it is linked to Square and has stock); instead it shows an "i'm interested" button, open or closed.
// Each tap adds one to that product's tally, and the tallies are shown in public.
//
//   POST   /api/interest   { slug }   -> { counted: true, count }
//                                     or { counted: false, reason: "already" | "limit", count }
//   DELETE /api/interest   { slug }   tapped again: take this browser's vote back
//                                     -> { removed: true, count } or { removed: false, reason: "not counted", count }
//
// One vote each, as best a website can tell without asking people to sign in. Two checks, like a coat check
// (your ticket) and a doorman (who counts heads from each door):
//   1. a ticket: a small random cookie, jka_voter, set on the first tap. one vote per pin per ticket.
//   2. a door count: at most IP_DAILY_CAP votes per pin per day from one internet connection (IP address).
//      a cap rather than one vote per connection, because a whole household, office or craft fair can share one.
// Neither the ticket nor the IP address is stored as it is: both are scrambled first with a key only the server
// has (a one-way HMAC), and the IP is scrambled together with the day, so it can't be matched up across days.
//
// Firestore, all server only (firestore.rules blocks browsers). "<mode>" is the Square mode, so practising in the
// sandbox never touches the real tallies:
//   settings/available_<mode>          { aussie: true, corgi: false, ... }   missing means available (but see STARTS_OFF)
//   settings/preorder_<mode>           { corgi: true, ... }                   missing means not on pre-order
//   settings/early_<mode>              { corgi: true, ... }                   collectors first: only accounts with a
//                                                                             first look can buy it
//   settings/new_<mode>                { corgi: true, ... }                   marked new by hand: a "new" badge on the
//                                                                             pup club board while it's in the shop
//   settings/preorder_dates_<mode>     { corgi: "2026-12-15", ... }           when a pre-order pin is expected in
//   interest_<mode>/{slug}             { slug, count }                        the public tally
//   interest_votes_<mode>/{slug}_{h}   { slug, at, ipDoc }                    one per ticket per pin. ipDoc says which
//                                                                             door count to give back if it's taken back
//   interest_ips_<mode>/{slug}_{h}     { slug, day, count }                   votes from one connection on one day

import { configured, firestoreGet, firestoreSet, firestoreList, firestoreQuery, firestoreCommit } from './firebase.js';
import { squareMode } from './square.js';
import { fromOurSite } from './same-site.js';

export const IP_DAILY_CAP = 10;
const COOKIE = 'jka_voter';
const YEAR = 365 * 24 * 60 * 60;

function availableDoc(env) { return 'settings/available_' + squareMode(env); }
function preorderDoc(env) { return 'settings/preorder_' + squareMode(env); }
function earlyDoc(env) { return 'settings/early_' + squareMode(env); }
function newDoc(env) { return 'settings/new_' + squareMode(env); }
function preorderDatesDoc(env) { return 'settings/preorder_dates_' + squareMode(env); }
function tallies(env) { return 'interest_' + squareMode(env); }
function votes(env) { return 'interest_votes_' + squareMode(env); }
function ips(env) { return 'interest_ips_' + squareMode(env); }

/* ---------- available or not (set by the owner) ---------- */
// { corgi: false, ... }. Anything not saved counts as available, except the ones in STARTS_OFF below.
export async function readAvailability(env, fetchFn = fetch) {
  const doc = (await firestoreGet(env, availableDoc(env), fetchFn)) || {};
  const out = {};
  for (const [k, v] of Object.entries(doc)) if (typeof v === 'boolean') out[k] = v;
  return out;
}
export function isAvailable(availability, slug) {
  const set = availability ? availability[slug] : undefined;
  return typeof set === 'boolean' ? set : !STARTS_OFF.has(slug);
}
// Products added to the site before they exist: they start out switched off ("coming soon", with the "i'm interested"
// button) without anyone touching /admin. Once the owner flips the available switch, the switch is what counts.
export const STARTS_OFF = new Set(['terrier', 'terrier-stickers']);

export async function setAvailable(env, slug, available, fetchFn = fetch) {
  const doc = await readAvailability(env, fetchFn);
  doc[slug] = available === true;
  await firestoreSet(env, availableDoc(env), doc, fetchFn);
}

/* ---------- pre-order (set by the owner) ---------- */
// Between "not in the shop yet" and "in the shop": the pin is being made. It can be bought now and ships when it
// arrives (since 2026-11-09), nothing left to vote on. Pre-order wins over the available switch.
// { corgi: true, ... }
export async function readPreorder(env, fetchFn = fetch) {
  const doc = (await firestoreGet(env, preorderDoc(env), fetchFn)) || {};
  const out = {};
  for (const [k, v] of Object.entries(doc)) if (v === true) out[k] = true;
  return out;
}
export function isPreorder(preorder, slug) { return !!preorder && preorder[slug] === true; }

export async function setPreorder(env, slug, on, fetchFn = fetch) {
  const doc = await readPreorder(env, fetchFn);
  if (on === true) doc[slug] = true;
  else delete doc[slug];
  await firestoreSet(env, preorderDoc(env), doc, fetchFn);
}

/* ---------- collectors first (set by the owner) ---------- */
// A pin that's for sale (available, or on pre-order with its date) but, for now, only to collectors with a first
// look: the reward at three pins on the collector's path. Everyone else sees it and a line saying so. Like opening
// the booth half an hour early for the regulars. { corgi: true, ... }
export async function readEarly(env, fetchFn = fetch) {
  const doc = (await firestoreGet(env, earlyDoc(env), fetchFn)) || {};
  const out = {};
  for (const [k, v] of Object.entries(doc)) if (v === true) out[k] = true;
  return out;
}
export function isEarly(early, slug) { return !!early && early[slug] === true; }
export async function setEarly(env, slug, on, fetchFn = fetch) {
  const doc = await readEarly(env, fetchFn);
  if (on === true) doc[slug] = true;
  else delete doc[slug];
  await firestoreSet(env, earlyDoc(env), doc, fetchFn);
}

/* ---------- new (set by the owner, by hand) ---------- */
// a pin the owner has marked new: a small "new" badge on the pup club board while it's in the shop, like the
// "new arrivals" card at the front of a craft fair table. it stays until the owner switches it off. { corgi: true, ... }
export async function readNew(env, fetchFn = fetch) {
  const doc = (await firestoreGet(env, newDoc(env), fetchFn)) || {};
  const out = {};
  for (const [k, v] of Object.entries(doc)) if (v === true) out[k] = true;
  return out;
}
export function isNew(fresh, slug) { return !!fresh && fresh[slug] === true; }
export async function setNew(env, slug, on, fetchFn = fetch) {
  const doc = await readNew(env, fetchFn);
  if (on === true) doc[slug] = true;
  else delete doc[slug];
  await firestoreSet(env, newDoc(env), doc, fetchFn);
}

/* ---------- the pre-order date (set by the owner) ---------- */
// when a pin on pre-order is expected in stock and ready to ship: "2026-12-15". { corgi: "2026-12-15", ... }
// kept even while pre-order is off, so switching it back on brings the date back
export function cleanDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s ? s : null;
}
export async function readPreorderDates(env, fetchFn = fetch) {
  const doc = (await firestoreGet(env, preorderDatesDoc(env), fetchFn)) || {};
  const out = {};
  for (const [k, v] of Object.entries(doc)) if (cleanDate(v)) out[k] = v;
  return out;
}
// date: "YYYY-MM-DD", or null to clear it
export async function setPreorderDate(env, slug, date, fetchFn = fetch) {
  const doc = await readPreorderDates(env, fetchFn);
  if (date) doc[slug] = date;
  else delete doc[slug];
  await firestoreSet(env, preorderDatesDoc(env), doc, fetchFn);
}

// what the shop goes by: both switches together, and the pre-order dates. available here means for sale outright,
// so a pre-order pin counts as false. { available: { corgi: false, ... }, preorder: { corgi: true, ... }, dates: { corgi: "2026-12-15" } }
export async function readShopStates(env, fetchFn = fetch) {
  const [availability, preorder, dates, early, fresh] = await Promise.all([readAvailability(env, fetchFn), readPreorder(env, fetchFn), readPreorderDates(env, fetchFn), readEarly(env, fetchFn), readNew(env, fetchFn)]);
  const available = { ...availability };
  for (const slug of Object.keys(preorder)) available[slug] = false;
  return { available, preorder, dates, early, fresh };
}

/* ---------- the tallies ---------- */
// Each pin's tally doc: { slug, count, round, asked }. count is this round's taps. A round ends when the owner sends
// "it's here" to everyone waiting (closeRound): count goes back to 0, every vote is cleared, round goes up by one and
// asked keeps how many asked last time, for /admin ("5 people asked for it before it arrived"). Browsers remember a
// vote with its round, so a new round means they show "i'm interested!" again (site/assets/app.js).
// { corgi: { count: 12, round: 0, asked: 0 }, ... }
export async function readTallies(env, fetchFn = fetch) {
  const out = {};
  for (const d of await firestoreList(env, tallies(env), 300, fetchFn)) {
    out[d.id] = { count: typeof d.count === 'number' ? Math.max(0, d.count) : 0, round: Number(d.round) || 0, asked: Number(d.asked) || 0 };
  }
  return out;
}
// { corgi: 12, ... }, only the ones with taps this round
export async function readInterest(env, fetchFn = fetch) {
  const out = {};
  for (const [slug, t] of Object.entries(await readTallies(env, fetchFn))) if (t.count > 0) out[slug] = t.count;
  return out;
}
// { corgi: 5, ... }: how many asked in the round that ended, for products that arrived
export async function readAsked(env, fetchFn = fetch) {
  const out = {};
  for (const [slug, t] of Object.entries(await readTallies(env, fetchFn))) if (t.asked > 0) out[slug] = t.asked;
  return out;
}

// The pin arrived and everyone waiting has their email: this round of "i'm interested" is over. Like wiping the
// tally off the chalkboard once the order came in, with a note in the corner of how many it was. Returns the old count.
export async function closeRound(env, slug, fetchFn = fetch, { keepAsHistory = true } = {}) {
  const tallyPath = tallies(env) + '/' + encodeURIComponent(slug);
  const t = (await firestoreGet(env, tallyPath, fetchFn)) || {};
  const count = Math.max(0, Number(t.count) || 0);
  const mine = await firestoreQuery(env, votes(env), { slug }, 5000, fetchFn);
  if (!count && !mine.length) return 0;
  // the tally first: from here on, every browser's remembered vote is from an old round
  // cleared by hand on /admin (a stray tap, say): the count goes, but it isn't kept as "asked before it arrived"
  const data = { slug, round: (Number(t.round) || 0) + 1, ...(keepAsHistory ? { asked: count } : {}) };
  await firestoreCommit(env, [{ add: tallyPath, field: 'count', by: -count, data }], fetchFn);
  for (let i = 0; i < mine.length; i += 400) {
    await firestoreCommit(env, mine.slice(i, i + 400).map((v) => ({ remove: votes(env) + '/' + encodeURIComponent(v.id), any: true })), fetchFn);
  }
  return count;
}

/* ---------- scrambling ---------- */
// The key is made from the Firebase service account (already a secret in Cloudflare), so there is nothing new to set up.
let keyCache = { key: null, from: null };
async function hmacKey(env) {
  if (keyCache.key && keyCache.from === env.FIREBASE_SERVICE_ACCOUNT) return keyCache.key;
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const seed = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('jka-interest|' + (sa.private_key || '')));
  const key = await crypto.subtle.importKey('raw', seed, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  keyCache = { key, from: env.FIREBASE_SERVICE_ACCOUNT };
  return key;
}
export async function scramble(env, text) {
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(env), new TextEncoder().encode(text)));
  return [...sig.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function readTicket(request) {
  const m = new RegExp('(?:^|;\\s*)' + COOKIE + '=([0-9a-f-]{36})(?:;|$)').exec(request.headers.get('Cookie') || '');
  return m ? m[1] : null;
}

function json(body, status, extraHeaders) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(extraHeaders || {}) }
  });
}

async function productSlugs(request, env) {
  const res = await env.ASSETS.fetch(new Request(new URL('/products.json', request.url)));
  if (!res.ok) throw new Error('products.json ' + res.status);
  return ((await res.json()).items || []).map((p) => p.slug);
}

// onCounted(slug, count) lets the catalog's one-minute memory catch up straight away
export async function interestRoute(request, env, fetchFn = fetch, onCounted) {
  if (request.method !== 'POST' && request.method !== 'DELETE') return json({ error: 'method' }, 405);
  if (!configured(env)) return json({ error: 'not configured' }, 503);
  // only taps from our own pages: another website can't make its visitors vote
  if (!fromOurSite(request)) return json({ error: 'origin' }, 403);

  let body = {};
  try { body = (await request.json()) || {}; } catch (e) {}
  const slug = body.slug;
  if (typeof slug !== 'string' || !/^[a-z0-9-]{1,40}$/.test(slug)) return json({ error: 'slug' }, 400);

  // taking a vote back needs the ticket that cast it. no ticket, nothing of theirs to take back
  if (request.method === 'DELETE') return takeBack(request, env, slug, fetchFn, onCounted);

  // a fresh ticket for a first-time visitor, kept for a year and only ever sent back to this address
  let ticket = readTicket(request);
  const headers = {};
  if (!ticket) {
    ticket = crypto.randomUUID();
    headers['Set-Cookie'] = COOKIE + '=' + ticket + '; Path=/api/interest; Max-Age=' + YEAR + '; HttpOnly; Secure; SameSite=Lax';
  }

  try {
    if (!(await productSlugs(request, env)).includes(slug)) return json({ error: 'slug' }, 400, headers);
    // a product that's in the shop takes no votes: there's nothing to wait for. nor one that's being made already
    const states = await readShopStates(env, fetchFn);
    if (isPreorder(states.preorder, slug)) return json({ error: 'preorder' }, 409, headers);
    if (isAvailable(states.available, slug)) return json({ error: 'available' }, 409, headers);

    const tallyPath = tallies(env) + '/' + encodeURIComponent(slug);
    const countNow = async () => { const d = await firestoreGet(env, tallyPath, fetchFn); return (d && d.count) || 0; };

    const day = new Date().toISOString().slice(0, 10);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const ipPath = ips(env) + '/' + encodeURIComponent(slug + '_' + (await scramble(env, 'ip|' + day + '|' + ip)));
    const votePath = votes(env) + '/' + encodeURIComponent(slug + '_' + (await scramble(env, 'ticket|' + ticket)));

    const fromHere = await firestoreGet(env, ipPath, fetchFn);
    if (fromHere && fromHere.count >= IP_DAILY_CAP) return json({ counted: false, reason: 'limit', count: await countNow() }, 200, headers);

    // the vote, the tally and the door count go in together. if this ticket already voted for this pin, none of them do
    const counted = await firestoreCommit(env, [
      { create: votePath, data: { slug, at: new Date(), ipDoc: ipPath } },
      { add: tallyPath, field: 'count', data: { slug } },
      { add: ipPath, field: 'count', data: { slug, day } }
    ], fetchFn);
    const count = await countNow();
    if (!counted) return json({ counted: false, reason: 'already', count }, 200, headers);
    if (onCounted) onCounted(slug, count);
    return json({ counted: true, count }, 200, headers);
  } catch (e) {
    console.log('interest error', e.message);
    return json({ error: 'unavailable' }, 503, headers);
  }
}

// Tapped again: like handing the ticket back at the coat check. The vote, one off the tally, and one off the door
// count it was added to (that day's, even if today is another day) all go together, so the tally can't drift or
// go below zero. Votes from before this existed have no ipDoc: their door count simply runs out at midnight.
async function takeBack(request, env, slug, fetchFn, onCounted) {
  const ticket = readTicket(request);
  try {
    if (!(await productSlugs(request, env)).includes(slug)) return json({ error: 'slug' }, 400);
    const tallyPath = tallies(env) + '/' + encodeURIComponent(slug);
    const countNow = async () => { const d = await firestoreGet(env, tallyPath, fetchFn); return Math.max(0, (d && d.count) || 0); };
    const votePath = ticket && votes(env) + '/' + encodeURIComponent(slug + '_' + (await scramble(env, 'ticket|' + ticket)));
    const vote = votePath && (await firestoreGet(env, votePath, fetchFn));
    if (!vote) return json({ removed: false, reason: 'not counted', count: await countNow() });
    const writes = [{ remove: votePath }, { add: tallyPath, field: 'count', by: -1, data: { slug } }];
    // only a door count this server wrote itself: never a path that could point somewhere else
    if (typeof vote.ipDoc === 'string' && vote.ipDoc.startsWith(ips(env) + '/' + encodeURIComponent(slug + '_'))) {
      writes.push({ add: vote.ipDoc, field: 'count', by: -1, data: { slug } });
    }
    // false here means a second tap beat this one to it: the vote is gone either way
    const removed = await firestoreCommit(env, writes, fetchFn);
    const count = await countNow();
    if (onCounted) onCounted(slug, count);
    return json(removed ? { removed: true, count } : { removed: false, reason: 'not counted', count });
  } catch (e) {
    console.log('interest take back error', e.message);
    return json({ error: 'unavailable' }, 503);
  }
}

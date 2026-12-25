// j+k adventures: promo codes for friends and family we hand the order to ourselves.
//
// A code does one thing: it says "no need to ship this one". Checkout stops asking for an address, shipping is nothing,
// and the order says "pickup or drop-off". Like a friend saying "i'll grab it from you on sunday": there's no postage
// because there's no parcel. It is never a discount: every pin, its tax and the total of the items stay what they are,
// and there is no percent or dollar field here to fill in (CLAUDE.md, "no discounts, ever").
//
// The owner makes and looks after them in "promo codes" on /admin (server/admin.js has checked who is asking):
// a code, a private note, the days it works (california's calendar, both days included), and how many orders it's good
// for. Every use is written down when the order is paid, so /admin can say how often each was used and on which orders.
// Checkout (server/checkout.js) checks the code itself on every quote and every pay press, never the browser.
//
// Firestore, server only. "<mode>" is the Square mode, so practising never touches the real ones:
//   promo_codes_<mode>/{CODE}           { note, starts, ends ("" for no end), max (0 for no limit), on, hidden, uses,
//                                         cents, lastUsedAt, createdAt }
//   promo_code_uses_<mode>/{order id}   { code, cents, at }   which order, never who
//   promo_code_ips_<mode>/{h}           wrong guesses from one connection on one day, scrambled (visitor-limit.js)

import { visitorLimit } from './visitor-limit.js';
import { firestoreGet, firestoreCreate, firestoreUpdate, firestoreList, firestoreQuery, firestoreCommit } from './firebase.js';
import { squareMode, isOrderId } from './square.js';
import { cleanDate } from './interest.js';
import { cleanWords } from './pin-requests.js';
import { shopToday } from './preorder-words.js';

export const CODE_RE = /^[A-Z0-9]{3,20}$/;
export const NOTE_MAX = 100;
export const USES_MAX = 10000;
export const WRONG_PER_DAY = 20;
const LIST_MAX = 300;

const codesIn = (env) => 'promo_codes_' + squareMode(env);
const usesIn = (env) => 'promo_code_uses_' + squareMode(env);

// "family 26" and "Family-26" are both FAMILY26. null when it can't be a code
export function cleanCode(s) {
  if (typeof s !== 'string' || s.length > 60) return null;
  const c = s.replace(/[\s-]/g, '').toUpperCase();
  return CODE_RE.test(c) ? c : null;
}

// where a code stands today: "off" (switched off by the owner), "used up", "ended", "scheduled" or "live"
export function codeStatus(c, today = shopToday()) {
  if (c.on !== true) return 'off';
  if (c.max > 0 && (c.uses || 0) >= c.max) return 'used up';
  if (c.ends && c.ends < today) return 'ended';
  if (c.starts && c.starts > today) return 'scheduled';
  return 'live';
}

/* ---------- checkout ---------- */
// is this code good right now? { code } or { error: why, status }. the wrong-guess count stops someone trying words
// until one works; a connection past it is turned away even with a right one, so guessing on tells them nothing
export async function checkCode(env, request, raw, fetchFn = fetch) {
  const code = cleanCode(raw);
  if (!code) return { error: 'unknown', status: 400 };
  const guesses = await visitorLimit(env, request, { folder: 'promo_code_ips_' + squareMode(env), label: 'promo-code-ip', max: WRONG_PER_DAY }, fetchFn);
  if (guesses.reached) return { error: 'limit', status: 429 };
  const c = await firestoreGet(env, codesIn(env) + '/' + code, fetchFn);
  if (!c) {
    await guesses.count();
    return { error: 'unknown', status: 400 };
  }
  const status = codeStatus(c);
  return status === 'live' ? { code } : { error: status === 'off' ? 'ended' : status, status: 400 };
}

// the order is paid: one more use. all written together, and once per order however many times it's asked. false when it
// was already counted, or the code was deleted in between (the order still says which code it used).
// two orders paying at the very same moment can both take a code's last use: worth one postage, so it isn't locked
export async function countUse(env, code, orderId, cents, fetchFn = fetch) {
  const at = new Date();
  const path = codesIn(env) + '/' + code;
  return firestoreCommit(env, [
    { create: usesIn(env) + '/' + orderId, data: { code, cents, at } },
    { change: path, data: { lastUsedAt: at } },
    { add: path, field: 'uses', by: 1, data: { lastUsedAt: at } },
    { add: path, field: 'cents', by: cents, data: { lastUsedAt: at } }
  ], fetchFn);
}

/* ---------- the owner's side ---------- */
const iso = (d) => (d ? new Date(d).toISOString() : '');

// newest first: { codes: [...], today }
export async function listCodes(env, fetchFn = fetch) {
  const today = shopToday();
  const codes = (await firestoreList(env, codesIn(env), LIST_MAX, fetchFn)).map((c) => ({
    code: c.id, note: c.note || '', starts: c.starts || '', ends: c.ends || '', max: c.max || 0, on: c.on === true,
    hidden: c.hidden === true, uses: c.uses || 0, cents: c.cents || 0, lastUsedAt: iso(c.lastUsedAt), createdAt: iso(c.createdAt),
    status: codeStatus(c, today)
  }));
  codes.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { codes, today };
}

// the details the owner types: { value } or { error }
function cleanDetails(b) {
  const note = cleanWords(b.note === undefined ? '' : b.note, NOTE_MAX, false);
  if (note === null) return { error: 'note' };
  const starts = cleanDate(b.starts);
  if (!starts) return { error: 'starts' };
  const noEnd = b.ends === undefined || b.ends === null || b.ends === '';
  const ends = noEnd ? '' : cleanDate(b.ends);
  if (!noEnd && !ends) return { error: 'ends' };
  if (ends && ends < starts) return { error: 'backwards' };
  const max = b.max === undefined || b.max === null || b.max === '' ? 0 : b.max;
  if (!Number.isInteger(max) || max < 0 || max > USES_MAX) return { error: 'max' };
  return { value: { note, starts, ends, max } };
}

export async function makeCode(env, body, fetchFn = fetch) {
  const code = cleanCode(body.code);
  if (!code) return { error: 'code', status: 400 };
  const d = cleanDetails(body);
  if (d.error) return { error: d.error, status: 400 };
  if (d.value.ends && d.value.ends < shopToday()) return { error: 'past', status: 400 };
  const made = await firestoreCreate(env, codesIn(env), code, { ...d.value, on: true, hidden: false, uses: 0, cents: 0, createdAt: new Date() }, fetchFn);
  return made ? { made: code } : { error: 'taken', status: 409 };
}

// one change at a time: new details ({ note, starts, ends, max }), the switch ({ on }), or tidying it away ({ hidden }).
// only a code that has stopped working can be hidden, so none is ever working out of sight; one that's changed or
// switched back on comes back into view
export async function changeCode(env, body, fetchFn = fetch) {
  const code = cleanCode(body.code);
  const path = codesIn(env) + '/' + code;
  const had = code && (await firestoreGet(env, path, fetchFn));
  if (!had) return { error: 'no such code', status: 404 };
  let change;
  if (typeof body.hidden === 'boolean') {
    if (body.hidden && ['live', 'scheduled'].includes(codeStatus(had))) return { error: 'still on', status: 409 };
    change = { hidden: body.hidden };
  } else if (typeof body.on === 'boolean') {
    change = body.on ? { on: true, hidden: false } : { on: false };
  } else {
    const d = cleanDetails(body);
    if (d.error) return { error: d.error, status: 400 };
    change = { ...d.value, hidden: false };
  }
  await firestoreUpdate(env, path, change, fetchFn);
  return { changed: code };
}

// gone for good, with its list of uses. the orders themselves stay in square, and still say which code they used
export async function removeCode(env, raw, fetchFn = fetch) {
  const code = cleanCode(raw);
  const path = codesIn(env) + '/' + code;
  if (!code || !(await firestoreGet(env, path, fetchFn))) return { error: 'no such code', status: 404 };
  for (;;) {
    const uses = await firestoreQuery(env, usesIn(env), { code }, LIST_MAX, fetchFn);
    if (!uses.length) break;
    await firestoreCommit(env, uses.map((u) => ({ remove: usesIn(env) + '/' + u.id, any: true })), fetchFn);
  }
  await firestoreCommit(env, [{ remove: path, any: true }], fetchFn);
  return { removed: code };
}

// the orders one code was used on, newest first: { uses: [{ id, number, cents, at }] }
export async function codeUses(env, raw, fetchFn = fetch) {
  const code = cleanCode(raw);
  if (!code) return { error: 'code', status: 400 };
  const uses = (await firestoreQuery(env, usesIn(env), { code }, LIST_MAX, fetchFn)).filter((u) => isOrderId(u.id))
    .map((u) => ({ id: u.id, number: u.id.slice(-6).toUpperCase(), cents: u.cents || 0, at: iso(u.at) }));
  uses.sort((a, b) => b.at.localeCompare(a.at));
  return { uses };
}

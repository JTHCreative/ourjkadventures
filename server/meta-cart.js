// Meta's shop on Facebook and Instagram: when someone checks out there, Meta sends them to our checkout page with
// their cart in the address, like /checkout?products=WEZTYIAJQUKXKKOCJJKHZE32%3A2%2CLWGOQ3NWCXIIRHA6UIVM277T%3A1
// (two of one, one of the other). The ids are our Square ids (the catalog in Commerce Manager comes from Square).
// Like a shopping list written in the supplier's part numbers: this route reads it back as our own names, so the
// page never sees a Square id (publicCatalog keeps those on the server).
//
//   GET /api/meta-cart?products=<id>:<qty>,<id>:<qty>
//   -> { lines: [{ key: 'aussie', qty: 2 }, { key: 'aussie:large', qty: 1 }], missing: 0 }
//
// missing counts ids we don't know (or that aren't linked to anything on the site). Whether each line can be bought
// right now (open, in stock, available) is for the page to say, from the catalog, as it does for any bag. Prices,
// as always, are worked out at /api/checkout/pay. A coupon from Meta is ignored: we don't do discounts.
import { getCatalog } from './catalog.js';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_ENTRIES = 50;
const MAX_QTY = 20;

// "A:2,B:1" (already decoded by URLSearchParams) -> [{ id, qty }], quantities added up per id, bad entries dropped
export function parseProducts(raw) {
  const out = new Map();
  const parts = String(raw || '').split(',').slice(0, MAX_ENTRIES);
  for (const part of parts) {
    const [id, q, extra] = part.trim().split(':');
    if (extra !== undefined || !ID_RE.test(id || '')) continue;
    const qty = q === undefined || q === '' ? 1 : Number(q);
    if (!Number.isInteger(qty) || qty < 1) continue;
    out.set(id, Math.min((out.get(id) || 0) + qty, MAX_QTY));
  }
  return [...out].map(([id, qty]) => ({ id, qty }));
}

export function toLines(entries, metaIds) {
  const lines = new Map();
  let missing = 0;
  for (const { id, qty } of entries) {
    const key = Object.prototype.hasOwnProperty.call(metaIds || {}, id) ? metaIds[id] : null;
    if (!key) { missing++; continue; }
    lines.set(key, Math.min((lines.get(key) || 0) + qty, MAX_QTY));
  }
  return { lines: [...lines].map(([key, qty]) => ({ key, qty })), missing };
}

export async function metaCartRoute(request, env, url, fetchFn = fetch) {
  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  });
  if (request.method !== 'GET') return json({ error: 'method' }, 405);
  const entries = parseProducts(url.searchParams.get('products'));
  if (!entries.length) return json({ lines: [], missing: 0 });
  try {
    const c = await getCatalog(env, request.url, fetchFn);
    return json(toLines(entries, c.metaIds));
  } catch (e) {
    console.log('meta cart: ' + e.message);
    return json({ error: 'unavailable' }, 503);
  }
}

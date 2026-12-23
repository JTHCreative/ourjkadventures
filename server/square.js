// j+k adventures: reading Square, the register. Square holds the real item list, prices and stock counts
// (the same ones the booth uses). The catalog and stock parts here only read; checkout.js makes orders and payments,
// and shipped.js moves orders along, all through square() below.
//
// Cloudflare settings: SQUARE_ACCESS_TOKEN (secret), SQUARE_LOCATION_ID, SQUARE_ENV ("sandbox" or "production").
// The token needs the ITEMS_READ and INVENTORY_READ permissions (see docs/setup/square.md).

const SQUARE_VERSION = '2026-09-16';

export function squareMode(env) { return env.SQUARE_ENV === 'sandbox' ? 'sandbox' : 'production'; }
function squareHost(env) {
  return squareMode(env) === 'sandbox' ? 'https://connect.squareupsandbox.com' : 'https://connect.squareup.com';
}
// a Square order's id, as far as we'd put one in an address
export function isOrderId(s) { return typeof s === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(s); }
// was money taken for this order? Square also keeps a declined card on the order (a "tender" marked FAILED), so having
// one isn't enough: at least one has to have gone through
export function moneyTaken(o) {
  return !!o && (o.tenders || []).some((t) => !['FAILED', 'VOIDED'].includes(((t && t.card_details) || {}).status));
}
export function isPaid(o) { return moneyTaken(o) && o.state !== 'CANCELED'; }
export function squareConfigured(env) { return !!(env.SQUARE_ACCESS_TOKEN && env.SQUARE_LOCATION_ID); }

// One call to Square, the only place the website talks to it. Throws when Square says no, with e.status (404, ...) and
// what Square said (e.data)
export async function square(env, method, path, body, fetchFn = fetch) {
  const res = await fetchFn(squareHost(env) + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + env.SQUARE_ACCESS_TOKEN,
      'Square-Version': SQUARE_VERSION,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = data && data.errors && data.errors[0] && data.errors[0].code;
    const e = new Error('square ' + method + ' ' + path + ' ' + res.status + (code ? ' ' + code : ''));
    e.status = res.status;
    e.data = data;
    throw e;
  }
  return data;
}

// is this catalog object sold at our location?
function atLocation(obj, loc) {
  if (!obj || obj.is_deleted) return false;
  if (obj.present_at_all_locations) return !(obj.absent_at_location_ids || []).includes(loc);
  return (obj.present_at_location_ids || []).includes(loc);
}

// one variation, boiled down to what the shop needs. price is null if Square has no fixed price for it.
function describe(item, variation, loc) {
  const d = variation.item_variation_data || {};
  const over = (d.location_overrides || []).find((o) => o.location_id === loc) || {};
  const money = over.price_money || d.price_money;
  const itemName = (item && item.item_data && item.item_data.name) || '';
  const vName = d.name || '';
  // the item's modifier lists that are switched on for it (the board's frame and personalize choices)
  const lists = ((item && item.item_data && item.item_data.modifier_list_info) || [])
    .filter((m) => m && m.modifier_list_id && m.enabled !== false).map((m) => m.modifier_list_id);
  return {
    id: variation.id,
    item: itemName,
    item_id: (item && item.id) || '',
    modifier_lists: lists,
    // "Regular" is Square's name for "the only one", so it is left off
    label: itemName + (vName && vName.toLowerCase() !== 'regular' ? ', ' + vName : ''),
    sku: d.sku || '',
    price_cents: d.pricing_type === 'FIXED_PRICING' && money && Number.isInteger(money.amount) ? money.amount : null,
    currency: (money && money.currency) || 'USD',
    tracked: (over.track_inventory !== undefined ? over.track_inventory : d.track_inventory) === true,
    // the "sold out" tick in the Square dashboard, which wins over any count
    marked_sold_out: over.sold_out === true,
    sellable: atLocation(variation, loc) && atLocation(item, loc) && !(item && item.item_data && item.item_data.is_archived)
  };
}

// Every variation of every item at our location: the choices in the admin page's dropdowns.
export async function listVariations(env, fetchFn = fetch) {
  const loc = env.SQUARE_LOCATION_ID;
  const out = [];
  let cursor = '';
  for (let page = 0; page < 50; page++) {
    const data = await square(env, 'GET', '/v2/catalog/list?types=ITEM' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), null, fetchFn);
    for (const item of data.objects || []) {
      for (const v of (item.item_data && item.item_data.variations) || []) {
        const one = describe(item, v, loc);
        if (one.sellable) out.push(one);
      }
    }
    cursor = data.cursor;
    if (!cursor) break;
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

// The named variations, as { id: description }. Missing or deleted ones are simply left out.
export async function getVariations(env, ids, fetchFn = fetch) {
  const out = {};
  if (!ids.length) return out;
  const loc = env.SQUARE_LOCATION_ID;
  for (let i = 0; i < ids.length; i += 1000) {
    const data = await square(env, 'POST', '/v2/catalog/batch-retrieve',
      { object_ids: ids.slice(i, i + 1000), include_related_objects: true }, fetchFn);
    const items = {};
    for (const o of data.related_objects || []) if (o.type === 'ITEM') items[o.id] = o;
    for (const v of data.objects || []) {
      if (v.type !== 'ITEM_VARIATION' || v.is_deleted) continue;
      out[v.id] = describe(items[v.item_variation_data && v.item_variation_data.item_id], v, loc);
    }
  }
  return out;
}

// How many are on the shelf at our location, as { id: count }. Anything Square has no count for is 0.
export async function stockCounts(env, ids, fetchFn = fetch) {
  const out = {};
  ids.forEach((id) => { out[id] = 0; });
  if (!ids.length) return out;
  for (let i = 0; i < ids.length; i += 1000) {
    let cursor;
    for (let page = 0; page < 50; page++) {
      const data = await square(env, 'POST', '/v2/inventory/counts/batch-retrieve', {
        catalog_object_ids: ids.slice(i, i + 1000),
        location_ids: [env.SQUARE_LOCATION_ID],
        states: ['IN_STOCK'],
        ...(cursor ? { cursor } : {})
      }, fetchFn);
      for (const c of data.counts || []) {
        if (c.state === 'IN_STOCK' && c.location_id === env.SQUARE_LOCATION_ID && c.catalog_object_id in out) {
          out[c.catalog_object_id] = Math.max(0, Math.floor(Number(c.quantity) || 0));
        }
      }
      cursor = data.cursor;
      if (!cursor) break;
    }
  }
  return out;
}

// a modifier list, or a modifier inside one, is everywhere unless Square says otherwise (nested ones often carry
// no location details at all)
function notAway(obj, loc) {
  if (!obj || obj.is_deleted) return false;
  if ((obj.absent_at_location_ids || []).includes(loc)) return false;
  if (obj.present_at_all_locations === false) return (obj.present_at_location_ids || []).includes(loc);
  return true;
}

// The named modifier lists' modifiers (a board's "white frame", "names"), as [{ id, name, price_cents, list }].
// Like the price tags on the add-ons shelf: only ones with a fixed price, sold at our location, are given back.
export async function getModifiers(env, listIds, fetchFn = fetch) {
  const out = [];
  if (!listIds.length) return out;
  const loc = env.SQUARE_LOCATION_ID;
  const data = await square(env, 'POST', '/v2/catalog/batch-retrieve', { object_ids: listIds.slice(0, 1000) }, fetchFn);
  for (const l of data.objects || []) {
    if (l.type !== 'MODIFIER_LIST' || !notAway(l, loc)) continue;
    const ld = l.modifier_list_data || {};
    for (const m of ld.modifiers || []) {
      const d = (m && m.modifier_data) || {};
      if (!notAway(m, loc)) continue;
      const over = (d.location_overrides || []).find((o) => o.location_id === loc) || {};
      if (over.sold_out === true) continue;
      const money = over.price_money || d.price_money;
      if (!money || !Number.isInteger(money.amount) || money.amount < 0) continue;
      out.push({ id: m.id, name: String(d.name || ''), price_cents: money.amount, currency: money.currency || 'USD', list_id: l.id, list: String(ld.name || '') });
    }
  }
  return out;
}

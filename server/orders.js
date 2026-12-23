// j+k adventures: order history. Square is the register; we only keep a note of which orders a
// signed-in buyer started. Here we ask Square about those orders and keep the ones that were paid.

import { square, moneyTaken } from './square.js';

function money(m) { return m && typeof m.amount === 'number' ? { cents: m.amount, currency: m.currency || 'USD' } : null; }

// Square calls it "COMPLETED" once you mark an order done in the dashboard
function status(order) {
  if (order.state === 'CANCELED') return 'canceled';
  if (order.state === 'COMPLETED') return 'complete';
  return 'paid';
}

export async function paidOrders(env, uid, orderIds, fetchFn = fetch) {
  if (!orderIds.length) return [];
  if (!env.SQUARE_ACCESS_TOKEN || !env.SQUARE_LOCATION_ID) throw new Error('square not configured');
  const out = [];
  for (let i = 0; i < orderIds.length; i += 100) {
    const body = await square(env, 'POST', '/v2/orders/batch-retrieve', { location_id: env.SQUARE_LOCATION_ID, order_ids: orderIds.slice(i, i + 100) }, fetchFn);
    for (const o of body.orders || []) {
      // only this person's orders, and only ones that were paid (not checkouts left half way, or declined cards)
      if (!o.metadata || o.metadata.uid !== uid) continue;
      if (!moneyTaken(o)) continue;
      out.push({
        id: o.id,
        number: (o.id || '').slice(-6).toUpperCase(),
        date: o.closed_at || o.updated_at || o.created_at,
        status: status(o),
        items: (o.line_items || []).map((l) => ({ name: l.name, qty: Number(l.quantity) || 1 })),
        total: money(o.total_money)
      });
    }
  }
  out.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return out;
}

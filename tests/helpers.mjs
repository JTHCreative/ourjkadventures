// Shared fakes for the tests: a pretend Google (sign-in keys, Firestore, auth admin) and a pretend Square.
export const PROJECT = 'jk-test';
export const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

async function keypair() {
  return crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
}
const google = await keypair();
export const stranger = await keypair();
const googleJwk = { ...(await crypto.subtle.exportKey('jwk', google.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
const saPem = '-----BEGIN PRIVATE KEY-----\n' +
  Buffer.from(await crypto.subtle.exportKey('pkcs8', (await keypair()).privateKey)).toString('base64') + '\n-----END PRIVATE KEY-----\n';

export async function sign(claims, { key = google.privateKey, kid = 'k1', alg = 'RS256' } = {}) {
  const t = Math.floor(Date.now() / 1000);
  const body = { aud: PROJECT, iss: 'https://securetoken.google.com/' + PROJECT, sub: 'uid123', iat: t - 10, exp: t + 3600, auth_time: t - 10, email: 'pup@example.com', email_verified: true, ...claims };
  const unsigned = enc({ alg, kid, typ: 'JWT' }) + '.' + enc(body);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  return unsigned + '.' + Buffer.from(sig).toString('base64url');
}

// a pretend Google (key list, token exchange, Firestore, auth admin) and a pretend Square
export function fakeGoogle() {
  const docs = {};
  const calls = [];
  // what was written, as sent
  const bodies = [];
  const squareOrders = {};
  const fetchFn = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    calls.push(method + ' ' + url);
    if (typeof opts.body === 'string') bodies.push(opts.body);
    if (url.includes('securetoken@system')) return new Response(JSON.stringify({ keys: [googleJwk] }), { headers: { 'Cache-Control': 'max-age=100' } });
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'server-token', expires_in: 3600 });
    if (url.endsWith('/v2/orders/batch-retrieve')) {
      const ids = JSON.parse(opts.body).order_ids;
      return Response.json({ orders: ids.map((id) => squareOrders[id]).filter(Boolean) });
    }
    if (opts.headers && opts.headers.Authorization !== 'Bearer server-token') return new Response('no', { status: 401 });
    if (url.endsWith('/documents:commit')) {
      // all or nothing, like the real one: check every create first, then apply
      const writes = JSON.parse(opts.body).writes;
      const path = (n) => n.split('/documents/')[1];
      for (const w of writes) {
        if (w.currentDocument && w.currentDocument.exists === false && docs[path(w.update.name)]) {
          return Response.json({ error: { status: 'ALREADY_EXISTS' } }, { status: 409 });
        }
        if (w.update && w.currentDocument && w.currentDocument.exists === true && !docs[path(w.update.name)]) {
          return Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 });
        }
        if (w.delete && w.currentDocument && w.currentDocument.exists === true && !docs[path(w.delete)]) {
          return Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 });
        }
      }
      for (const w of writes) {
        if (w.delete) { delete docs[path(w.delete)]; continue; }
        const p = path(w.update.name);
        docs[p] = w.updateMask ? Object.assign(docs[p] || {}, w.update.fields) : w.update.fields;
        // like the real one: a plain name or one in backticks, and a named field with no value is removed
        for (const f of (w.updateMask || {}).fieldPaths || []) {
          if (!/^([A-Za-z_]\w*|`[^`]+`)$/.test(f)) throw new Error('field name needs backticks: ' + f);
          const name = f.replace(/`/g, '');
          if (!(name in (w.update.fields || {}))) delete docs[p][name];
        }
        for (const t of w.updateTransforms || []) {
          const had = docs[p][t.fieldPath] ? Number(docs[p][t.fieldPath].integerValue) : 0;
          docs[p][t.fieldPath] = { integerValue: String(had + Number(t.increment.integerValue)) };
        }
      }
      return Response.json({ writeResults: [] });
    }
    if (url.endsWith('/documents:runQuery')) {
      // top-level collection, equality filters only (all the server uses)
      const sq = JSON.parse(opts.body).structuredQuery;
      const col = sq.from[0].collectionId;
      const w = sq.where ? (sq.where.compositeFilter ? sq.where.compositeFilter.filters : [sq.where]) : [];
      const rows = Object.keys(docs).filter((k) => k.split('/').length === 2 && k.startsWith(col + '/'))
        .filter((k) => w.every((f) => JSON.stringify(docs[k][f.fieldFilter.field.fieldPath]) === JSON.stringify(f.fieldFilter.value)))
        .slice(0, sq.limit || 1000)
        .map((k) => ({ document: { name: 'projects/x/databases/(default)/documents/' + k, fields: docs[k] } }));
      return Response.json(rows.length ? rows : [{ readTime: 'now' }]);
    }
    const m = /documents\/([^?]+)(?:\?(.*))?$/.exec(url);
    if (m) {
      const q = new URLSearchParams(m[2] || '');
      const p = m[1].split('/').map(decodeURIComponent).join('/');
      const isCollection = p.split('/').length % 2 === 1;
      if (method === 'GET' && isCollection) {
        const documents = Object.keys(docs).filter((k) => k.startsWith(p + '/') && k.split('/').length === p.split('/').length + 1)
          .map((k) => ({ name: 'projects/x/databases/(default)/documents/' + k, fields: docs[k] }));
        return Response.json({ documents });
      }
      if (method === 'GET') return docs[p] ? Response.json({ fields: docs[p] }) : new Response('{}', { status: 404 });
      if (method === 'POST') {
        const full = p + '/' + q.get('documentId');
        if (docs[full]) return new Response('{}', { status: 409 });
        docs[full] = JSON.parse(opts.body).fields;
        return Response.json({});
      }
      if (method === 'PATCH') {
        // with currentDocument.exists=true it only updates; without it, it creates or replaces
        if (!docs[p] && q.get('currentDocument.exists') === 'true') return new Response('{}', { status: 404 });
        if (q.has('updateMask.fieldPaths')) docs[p] = Object.assign(docs[p] || {}, JSON.parse(opts.body).fields);
        else docs[p] = JSON.parse(opts.body).fields;
        return Response.json({});
      }
      if (method === 'DELETE') { delete docs[p]; return Response.json({}); }
    }
    if (url.endsWith('/accounts:delete')) return Response.json({});
    return new Response('unexpected ' + url, { status: 500 });
  };
  return { docs, calls, bodies, fetchFn, squareOrders };
}

export const env = { SQUARE_ACCESS_TOKEN: 'sq', SQUARE_LOCATION_ID: 'loc', SQUARE_ENV: 'sandbox', FIREBASE_PROJECT_ID: PROJECT, FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'sa@jk-test.iam.gserviceaccount.com', private_key: saPem }) };

// a pretend Square catalog and stock list, shaped like the real one (items with "Regular" variations)
export const LOC = 'loc';
function sqItem(id, name, varId, cents, opts = {}) {
  return {
    type: 'ITEM', id, is_deleted: false, present_at_all_locations: false, present_at_location_ids: [opts.loc || LOC],
    item_data: {
      name, is_archived: !!opts.archived,
      ...(opts.lists ? { modifier_list_info: opts.lists.map((l) => ({ modifier_list_id: l, enabled: l !== 'ML_OFF' })) } : {}),
      variations: [{
        type: 'ITEM_VARIATION', id: varId, is_deleted: false, present_at_all_locations: false, present_at_location_ids: [opts.loc || LOC],
        item_variation_data: {
          item_id: id, name: 'Regular', sku: 'SKU-' + varId, pricing_type: 'FIXED_PRICING',
          price_money: { amount: cents, currency: 'USD' }, track_inventory: true,
          location_overrides: opts.soldOutTick ? [{ location_id: LOC, track_inventory: true, sold_out: true }] : []
        }
      }]
    }
  };
}
export function fakeSquare() {
  const items = [
    sqItem('I_AUS', 'Aussie Standard Pin', 'V_AUS', 1200),
    sqItem('I_AUS_L', 'Large Aussie Pin (Exclusive)', 'V_AUS_L', 1500),
    sqItem('I_POM', 'Pomeranian Standard Pin', 'V_POM', 1200, { soldOutTick: true }),
    sqItem('I_OLD', 'Old Pin', 'V_OLD', 1000, { archived: true }),
    sqItem('I_ELSE', 'Elsewhere Pin', 'V_ELSE', 1000, { loc: 'other-loc' }),
    // a board with add-ons: its frame and personalize choices are Square modifier lists on the item
    sqItem('I_BOARD', 'Bay Area Pin Board', 'V_BOARD', 7000, { lists: ['ML_FRAME', 'ML_CUSTOM', 'ML_OFF'] })
  ];
  const mod = (id, name, cents, extra = {}) => ({ type: 'MODIFIER', id, is_deleted: false, present_at_all_locations: true, modifier_data: { name, price_money: { amount: cents, currency: 'USD' }, ...extra } });
  const modifierLists = [
    { type: 'MODIFIER_LIST', id: 'ML_FRAME', is_deleted: false, present_at_all_locations: true, modifier_list_data: { name: 'Frame', modifiers: [
      mod('M_WHITE', 'White Frame', 3500), mod('M_BLACK', 'black frame', 3500), mod('M_BROWN', 'Brown frame', 3500)
    ] } },
    { type: 'MODIFIER_LIST', id: 'ML_CUSTOM', is_deleted: false, present_at_all_locations: true, modifier_list_data: { name: 'Personalize', modifiers: [
      mod('M_NAMES', 'Names', 1500), mod('M_EMOJI', 'Names and emojis', 3000)
    ] } },
    // switched off on the item: never offered
    { type: 'MODIFIER_LIST', id: 'ML_OFF', is_deleted: false, present_at_all_locations: true, modifier_list_data: { name: 'Old', modifiers: [mod('M_GOLD', 'white frame', 1)] } }
  ];
  const modifiers = () => modifierLists.flatMap((l) => l.modifier_list_data.modifiers);
  const stock = { V_AUS: 3, V_AUS_L: 48, V_POM: 5, V_OLD: 9, V_ELSE: 9, V_BOARD: 4 };
  const links = [];
  const orders = [];
  const payments = [];
  const calls = [];
  const variations = () => items.flatMap((i) => i.item_data.variations);
  const fetchFn = async (url, opts = {}) => {
    calls.push((opts.method || 'GET') + ' ' + url);
    if (url.includes('/v2/catalog/list')) return Response.json({ objects: items });
    if (url.endsWith('/v2/catalog/batch-retrieve')) {
      const ids = JSON.parse(opts.body).object_ids;
      if (ids.every((id) => id.startsWith('ML_'))) return Response.json({ objects: modifierLists.filter((l) => ids.includes(l.id)) });
      const objects = variations().filter((v) => ids.includes(v.id));
      const related = items.filter((i) => objects.some((v) => v.item_variation_data.item_id === i.id));
      return Response.json({ objects, related_objects: related });
    }
    if (url.endsWith('/v2/inventory/counts/batch-retrieve')) {
      const b = JSON.parse(opts.body);
      return Response.json({ counts: b.catalog_object_ids.filter((id) => id in stock).map((id) => ({
        catalog_object_id: id, catalog_object_type: 'ITEM_VARIATION', state: 'IN_STOCK', location_id: b.location_ids[0], quantity: String(stock[id])
      })) });
    }
    if (url.endsWith('/v2/online-checkout/payment-links')) {
      const body = JSON.parse(opts.body);
      // like the real one: a shipment on the order and a pre-filled email can't go together
      if (body.order && body.order.fulfillments && body.pre_populated_data && body.pre_populated_data.buyer_email) {
        return Response.json({ errors: [{ category: 'INVALID_REQUEST_ERROR', code: 'CONFLICTING_PARAMETERS', detail: 'Only one of [fulfillment, buyer_email] fields should be set.' }] }, { status: 400 });
      }
      // and its shipping_fee option needs Square's own address form switched on
      if (body.checkout_options && body.checkout_options.shipping_fee && body.checkout_options.ask_for_shipping_address === false) {
        return Response.json({ errors: [{ category: 'INVALID_REQUEST_ERROR', code: 'INVALID_VALUE', detail: "Invalid object `AskForShippingAddress`: AskForShippingAddress cannot be set to 'false' if ShippingFee is present.", field: 'ask_for_shipping_address' }] }, { status: 400 });
      }
      links.push(body);
      return Response.json({ payment_link: { url: 'https://square.link/u/abc', order_id: 'ORDER_' + links.length } });
    }
    // working an order out, and making one: line prices from the catalog, the booth's 9.375% tax on items only
    // (auto_apply_taxes), the shipping line untaxed, like the real account
    if (url.endsWith('/v2/orders/calculate') || url.endsWith('/v2/orders')) {
      const body = JSON.parse(opts.body);
      const o = body.order;
      // like the real one: a uid may hold only letters, numbers, dots, underscores and hyphens
      const badUid = [...o.line_items, ...(o.service_charges || [])].find((l) => l.uid !== undefined && !/^[A-Za-z0-9._-]+$/.test(l.uid));
      if (badUid) return Response.json({ errors: [{ code: 'INVALID_VALUE', detail: 'Invalid uid: `' + badUid.uid + '`.', category: 'INVALID_REQUEST_ERROR' }] }, { status: 400 });
      const line_items = o.line_items.map((l) => {
        // a line typed in by hand (no catalog item) carries its own name and price, like the real one
        const v = l.catalog_object_id ? variations().find((x) => x.id === l.catalog_object_id) : null;
        // modifiers add their own Square price to each one, like the real one. an unknown one is refused
        const adds = (l.modifiers || []).map((m) => modifiers().find((x) => x.id === m.catalog_object_id));
        if (adds.some((m) => !m)) return null;
        const price = (v ? v.item_variation_data.price_money.amount : l.base_price_money.amount) + adds.reduce((n, m) => n + m.modifier_data.price_money.amount, 0);
        const gross = price * Number(l.quantity);
        const tax = o.pricing_options && o.pricing_options.auto_apply_taxes ? Math.round(gross * 0.09375) : 0;
        return { ...l, base_price_money: { amount: price, currency: 'USD' }, gross_sales_money: { amount: gross, currency: 'USD' }, total_tax_money: { amount: tax, currency: 'USD' }, total_money: { amount: gross + tax, currency: 'USD' } };
      });
      if (line_items.includes(null)) return Response.json({ errors: [{ code: 'NOT_FOUND', category: 'INVALID_REQUEST_ERROR' }] }, { status: 400 });
      const tax = line_items.reduce((n, l) => n + l.total_tax_money.amount, 0);
      const svc = (o.service_charges || []).reduce((n, c) => n + c.amount_money.amount, 0);
      const total = line_items.reduce((n, l) => n + l.total_money.amount, 0) + svc;
      const made = { ...o, line_items, total_tax_money: { amount: tax, currency: 'USD' }, total_service_charge_money: { amount: svc, currency: 'USD' }, total_money: { amount: total, currency: 'USD' } };
      if (url.endsWith('/v2/orders/calculate')) return Response.json({ order: made });
      // the same idempotency key gives back the same order, like the real one
      const had = orders.find((x) => x.key === body.idempotency_key);
      if (had) return Response.json({ order: had.order });
      made.id = 'ORDER_' + (orders.length + 1);
      made.state = 'OPEN';
      orders.push({ key: body.idempotency_key, order: made });
      return Response.json({ order: made });
    }
    if (url.endsWith('/v2/payments')) {
      const body = JSON.parse(opts.body);
      if (body.idempotency_key.length > 45) return Response.json({ errors: [{ code: 'VALUE_TOO_LONG', field: 'idempotency_key' }] }, { status: 400 });
      const had = payments.find((x) => x.body.idempotency_key === body.idempotency_key);
      if (had) return Response.json({ payment: had.payment });
      const order = orders.find((x) => x.order.id === body.order_id);
      // an order's payment has to be the order's own total (the tip goes on top)
      if (!order || body.amount_money.amount !== order.order.total_money.amount) {
        return Response.json({ errors: [{ code: 'INVALID_VALUE', detail: 'amount does not match the order total' }] }, { status: 400 });
      }
      const problem = { 'cnon:card-declined': 'GENERIC_DECLINE', 'cnon:card-cvv': 'CVV_FAILURE' }[body.source_id];
      if (problem) return Response.json({ errors: [{ category: 'PAYMENT_METHOD_ERROR', code: problem }], payment: { status: 'FAILED' } }, { status: 402 });
      const payment = { id: 'PAY_' + (payments.length + 1), status: body.autocomplete ? 'COMPLETED' : 'APPROVED', order_id: body.order_id, amount_money: body.amount_money, tip_money: body.tip_money };
      payments.push({ body, payment });
      order.order.tenders = [{ type: 'CARD' }];
      return Response.json({ payment });
    }
    return null;
  };
  return { items, stock, links, orders, payments, calls, fetchFn };
}

// Google and Square together, for code that talks to both
export function fakeWorld() {
  const g = fakeGoogle();
  const sq = fakeSquare();
  const fetchFn = async (url, opts = {}) => (await sq.fetchFn(String(url), opts)) || g.fetchFn(String(url), opts);
  return { g, sq, fetchFn };
}

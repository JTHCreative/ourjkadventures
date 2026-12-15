// Visitor counts for the "analytics" page on /admin, from Cloudflare Web Analytics (which counts visits without
// cookies). Cloudflare won't let its own dashboard sit inside another page, so the server asks Cloudflare's reporting
// service (the GraphQL Analytics API) for the totals and /admin draws them. Like asking the shop's door counter for
// its tally instead of carrying the counter home.
//
//   CF_ACCOUNT_ID                the Cloudflare account id (a variable: not secret, but kept out of the repo)
//   CF_ANALYTICS_TOKEN (secret)  an API token that can only read analytics: Account > Account Analytics > Read
//   CF_WEB_ANALYTICS_SITE_TAG    optional: Web Analytics' id for the site. Without it, visits to our own address count
//
// Only totals come back: visits, page views, which pages, where people came from and what device. Never who.
// Answers are kept for ten minutes, so opening /admin again doesn't ask Cloudflare every time.

const API = 'https://api.cloudflare.com/client/v4/graphql';
const HOST = 'ourjkadventures.com';
export const VISITOR_PERIODS = { '7d': 7, '30d': 30 };
const CACHE_MS = 10 * 60 * 1000;
let cache = new Map();
export function _resetVisitorCache() { cache = new Map(); }

export function visitorsConfigured(env) { return !!(env.CF_ACCOUNT_ID && env.CF_ANALYTICS_TOKEN); }

const query = (filter) => `query Visitors($account: string!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      total: rumPageloadEventsAdaptiveGroups(filter: ${filter}, limit: 1) { count sum { visits } }
      days: rumPageloadEventsAdaptiveGroups(filter: ${filter}, limit: 100, orderBy: [date_ASC]) { count sum { visits } dimensions { date } }
      pages: rumPageloadEventsAdaptiveGroups(filter: ${filter}, limit: 10, orderBy: [count_DESC]) { count dimensions { requestPath } }
      from: rumPageloadEventsAdaptiveGroups(filter: ${filter}, limit: 12, orderBy: [sum_visits_DESC]) { sum { visits } dimensions { refererHost } }
      devices: rumPageloadEventsAdaptiveGroups(filter: ${filter}, limit: 5, orderBy: [sum_visits_DESC]) { sum { visits } dimensions { deviceType } }
    }
  }
}`;

const day = (d) => d.toISOString().slice(0, 10);
const num = (v) => Math.max(0, Math.round(Number(v) || 0));

// the last N days, today included (UTC, as Cloudflare counts them)
export function periodRange(period, now = new Date()) {
  const days = VISITOR_PERIODS[period];
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1)));
  return { start, end: now, days };
}

// an empty referrer is someone who typed the address, tapped a bookmark or came from an app that hides it.
// our own address is people moving between our pages, not somewhere they came from
function fromName(host) {
  const h = String(host || '').toLowerCase().replace(/^www\./, '');
  if (!h) return 'typed in, a bookmark or an app';
  if (h === HOST) return null;
  if (/(^|\.)instagram\.com$/.test(h)) return 'instagram';
  if (/(^|\.)facebook\.com$|^fb\.me$/.test(h)) return 'facebook';
  if (/(^|\.)google\.[a-z.]+$/.test(h)) return 'google';
  return h;
}

export function shapeReport(period, data, now = new Date()) {
  const a = (data && data.viewer && data.viewer.accounts && data.viewer.accounts[0]) || {};
  const total = (a.total && a.total[0]) || {};
  const { start, days } = periodRange(period, now);
  // every day in the period, with nothing for the quiet ones
  const byDay = new Map((a.days || []).map((r) => [r.dimensions && r.dimensions.date, r]));
  const dayRows = [];
  for (let i = 0; i < days; i++) {
    const d = day(new Date(start.getTime() + i * 86400000));
    const r = byDay.get(d);
    dayRows.push({ date: d, visits: r ? num(r.sum && r.sum.visits) : 0, views: r ? num(r.count) : 0 });
  }
  const pages = (a.pages || []).map((r) => ({ path: String((r.dimensions && r.dimensions.requestPath) || '/'), views: num(r.count) }))
    .filter((p) => p.views > 0);
  // the same place under two names (www.instagram.com and l.instagram.com) is added up
  const fromMap = new Map();
  for (const r of a.from || []) {
    const name = fromName(r.dimensions && r.dimensions.refererHost);
    const v = num(r.sum && r.sum.visits);
    if (name && v) fromMap.set(name, (fromMap.get(name) || 0) + v);
  }
  const from = [...fromMap].map(([name, visits]) => ({ name, visits })).sort((x, y) => y.visits - x.visits).slice(0, 8);
  const devices = (a.devices || []).map((r) => ({ type: String((r.dimensions && r.dimensions.deviceType) || 'other').toLowerCase(), visits: num(r.sum && r.sum.visits) }))
    .filter((d) => d.visits > 0);
  return { period, visits: num(total.sum && total.sum.visits), views: num(total.count), days: dayRows, pages, from, devices };
}

export async function visitorReport(env, period, fetchFn = fetch, now = new Date()) {
  if (!VISITOR_PERIODS[period]) return { error: 'bad period', status: 400 };
  if (!visitorsConfigured(env)) return { configured: false };
  const hit = cache.get(period);
  if (hit && hit.until > Date.now()) return hit.value;
  const { start, end } = periodRange(period, now);
  // written into the question itself (each value made safe with JSON.stringify): only dates and our own ids go in
  const tag = String(env.CF_WEB_ANALYTICS_SITE_TAG || '');
  const site = /^[a-f0-9]{32}$/i.test(tag) ? 'siteTag: ' + JSON.stringify(tag) : 'requestHost: ' + JSON.stringify(HOST);
  const filter = '{ AND: [{ datetime_geq: ' + JSON.stringify(start.toISOString()) + ', datetime_leq: ' + JSON.stringify(end.toISOString()) + ' }, { bot: 0 }, { ' + site + ' }] }';
  let value;
  try {
    const r = await fetchFn(API, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.CF_ANALYTICS_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: query(filter), variables: { account: String(env.CF_ACCOUNT_ID) } })
    });
    const j = await r.json().catch(() => ({}));
    const errors = Array.isArray(j.errors) ? j.errors : [];
    if (!r.ok || errors.length || !j.data) {
      // cloudflare's own words, so the owner can tell a wrong key from a wrong account id. never the key itself
      const said = errors.map((e) => e && e.message).filter(Boolean).join(' ').slice(0, 300) || 'status ' + r.status;
      console.log('visitors: ' + said);
      return { configured: true, error: said };
    }
    value = { configured: true, ...shapeReport(period, j.data, now) };
  } catch (e) {
    console.log('visitors: ' + e.message);
    return { configured: true, error: 'cloudflare didn\'t answer' };
  }
  cache.set(period, { value, until: Date.now() + CACHE_MS });
  return value;
}

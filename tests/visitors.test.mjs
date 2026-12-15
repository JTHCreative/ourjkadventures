// Tests for the visitor counts on /admin's analytics page: Cloudflare Web Analytics' totals, read with a read-only key
// (server/visitors.js). Cloudflare is faked here.
// Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { admin } from '../server/admin.js';
import { _resetCaches } from '../server/firebase.js';
import { _resetVisitorCache, shapeReport, periodRange } from '../server/visitors.js';
import { fakeWorld, sign, env as baseEnv } from './helpers.mjs';

const OWNER = 'owner@example.com';
const NOW = new Date('2026-12-15T18:00:00Z');
const CF = { CF_ACCOUNT_ID: 'acct123', CF_ANALYTICS_TOKEN: 'cf-secret-token' };

function answer() {
  return {
    viewer: {
      accounts: [{
        total: [{ count: 40, sum: { visits: 12 } }],
        days: [
          { count: 10, sum: { visits: 3 }, dimensions: { date: '2026-12-13' } },
          { count: 30, sum: { visits: 9 }, dimensions: { date: '2026-12-15' } }
        ],
        pages: [{ count: 20, dimensions: { requestPath: '/' } }, { count: 12, dimensions: { requestPath: '/pup-club/corgi' } }, { count: 0, dimensions: { requestPath: '/x' } }],
        from: [
          { sum: { visits: 5 }, dimensions: { refererHost: 'l.instagram.com' } },
          { sum: { visits: 2 }, dimensions: { refererHost: 'www.instagram.com' } },
          { sum: { visits: 3 }, dimensions: { refererHost: '' } },
          { sum: { visits: 9 }, dimensions: { refererHost: 'ourjkadventures.com' } },
          { sum: { visits: 1 }, dimensions: { refererHost: 'www.google.com' } }
        ],
        devices: [{ sum: { visits: 8 }, dimensions: { deviceType: 'Mobile' } }, { sum: { visits: 4 }, dimensions: { deviceType: 'desktop' } }]
      }]
    }
  };
}

function setup(extraEnv = CF, reply = () => Response.json({ data: answer(), errors: null })) {
  _resetCaches();
  _resetVisitorCache();
  const w = fakeWorld();
  const asked = [];
  const fetchFn = async (url, opts = {}) => {
    if (String(url) === 'https://api.cloudflare.com/client/v4/graphql') { asked.push(opts); return reply(opts); }
    return w.fetchFn(url, opts);
  };
  const env = { ...baseEnv, ADMIN_EMAILS: OWNER, ...extraEnv };
  const get = async (q = '?period=7d', email = OWNER) => admin(new Request('https://x.test/api/admin/visitors' + q, {
    headers: { Authorization: 'Bearer ' + await sign({ email }) }
  }), env, fetchFn);
  return { get, asked };
}

test('the numbers come back tidied: every day in the period, top pages, places added up, our own site left out', () => {
  const r = shapeReport('7d', answer(), NOW);
  assert.equal(r.visits, 12);
  assert.equal(r.views, 40);
  assert.equal(r.days.length, 7);
  assert.deepEqual(r.days[0], { date: '2026-12-09', visits: 0, views: 0 });
  assert.deepEqual(r.days[4], { date: '2026-12-13', visits: 3, views: 10 });
  assert.deepEqual(r.days[6], { date: '2026-12-15', visits: 9, views: 30 });
  assert.deepEqual(r.pages, [{ path: '/', views: 20 }, { path: '/pup-club/corgi', views: 12 }]);
  assert.deepEqual(r.from, [{ name: 'instagram', visits: 7 }, { name: 'typed in, a bookmark or an app', visits: 3 }, { name: 'google', visits: 1 }]);
  assert.deepEqual(r.devices, [{ type: 'mobile', visits: 8 }, { type: 'desktop', visits: 4 }]);
  assert.equal(periodRange('30d', NOW).start.toISOString(), '2026-11-16T00:00:00.000Z');
});

test('only the owner can see visitors, and only for 7 or 30 days', async () => {
  const s = setup();
  assert.equal((await s.get('?period=7d', 'someone@example.com')).status, 403);
  assert.equal((await s.get('?period=year')).status, 400);
  assert.equal(s.asked.length, 0);
});

test('without the key it says so, and asks cloudflare nothing', async () => {
  const s = setup({});
  const r = await s.get();
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { configured: false });
  assert.equal(s.asked.length, 0);
});

test('asks cloudflare with the read-only key, for our site, without bots, and keeps the answer a while', async () => {
  const s = setup();
  const r = await (await s.get()).json();
  assert.equal(r.configured, true);
  assert.equal(r.visits, 12);
  assert.equal(s.asked.length, 1);
  assert.equal(s.asked[0].headers.Authorization, 'Bearer cf-secret-token');
  const body = JSON.parse(s.asked[0].body);
  assert.equal(body.variables.account, 'acct123');
  assert.match(body.query, /rumPageloadEventsAdaptiveGroups/);
  assert.match(body.query, /bot: 0/);
  assert.match(body.query, /requestHost: "ourjkadventures.com"/);
  // the key never goes back to the page
  assert.equal(JSON.stringify(r).includes('cf-secret-token'), false);
  await s.get();
  assert.equal(s.asked.length, 1, 'the second look comes from the saved answer');
});

test('a site tag, when set, picks the site instead of the address; anything odd in it is ignored', async () => {
  let s = setup({ ...CF, CF_WEB_ANALYTICS_SITE_TAG: '0123456789abcdef0123456789abcdef' });
  await s.get();
  assert.match(JSON.parse(s.asked[0].body).query, /siteTag: "0123456789abcdef0123456789abcdef"/);
  s = setup({ ...CF, CF_WEB_ANALYTICS_SITE_TAG: '"} evil' });
  await s.get();
  const q = JSON.parse(s.asked[0].body).query;
  assert.equal(q.includes('evil'), false);
  assert.match(q, /requestHost: "ourjkadventures.com"/);
});

test('when cloudflare says no, the page gets its words, not the key, and nothing is kept', async () => {
  const s = setup(CF, () => Response.json({ data: null, errors: [{ message: 'not authorized for that account' }] }));
  const r = await (await s.get()).json();
  assert.deepEqual(r, { configured: true, error: 'not authorized for that account' });
  await s.get();
  assert.equal(s.asked.length, 2, 'a failed answer is asked again next time');
});

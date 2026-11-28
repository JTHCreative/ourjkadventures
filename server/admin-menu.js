// j+k adventures: the owner's menu groups on /admin, kept with their account so a phone and a laptop show the same
// groups (site/assets/admin-menu.js draws them). Only how the owner's own page is laid out: nothing a shopper sees.
//
//   GET  /api/admin/menu              -> { saved: true|false, groups: [{ id, name, icon, pages }] }
//   POST /api/admin/menu { groups }   -> the same, after saving
//   (server/admin.js has already checked who is asking)
//
// Firestore, server only: admin_menus/{uid}  { groups: "<the list, as one line of JSON>", updatedAt }
// The page checks the list again before using it (which pages and icons really exist is the page's to know); here
// we only make sure it is a small, tidy list and nothing else.

import { firestoreGet, firestoreSet } from './firebase.js';

export const MAX_GROUPS = 8;
const MAX_PAGES = 40;
const MAX_NAME = 24;

// [{ id, name, icon, pages }] or null if it isn't a list of groups
export function tidyGroups(raw) {
  if (!Array.isArray(raw) || raw.length > MAX_GROUPS) return null;
  const ids = new Set();
  const out = [];
  for (const g of raw) {
    if (!g || typeof g !== 'object' || typeof g.id !== 'string' || !/^g[a-z0-9]{1,16}$/.test(g.id) || ids.has(g.id)) return null;
    ids.add(g.id);
    if (typeof g.name !== 'string' || typeof g.icon !== 'string' || !/^[a-z-]{1,30}$/.test(g.icon)) return null;
    const name = g.name.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
    if (!name) return null;
    if (!Array.isArray(g.pages) || g.pages.length > MAX_PAGES) return null;
    if (g.pages.some((p) => typeof p !== 'string' || !/^admin-[a-z0-9-]{1,40}$/.test(p))) return null;
    out.push({ id: g.id, name, icon: g.icon, pages: [...new Set(g.pages)] });
  }
  return out;
}

const path = (uid) => 'admin_menus/' + encodeURIComponent(uid);

export async function readMenu(env, uid, fetchFn = fetch) {
  const doc = await firestoreGet(env, path(uid), fetchFn);
  if (!doc || typeof doc.groups !== 'string') return { saved: false, groups: [] };
  let groups = null;
  try { groups = tidyGroups(JSON.parse(doc.groups)); } catch (e) {}
  return { saved: true, groups: groups || [] };
}

// { saved, groups } or { error, status }
export async function saveMenu(env, uid, body, fetchFn = fetch) {
  const groups = tidyGroups(body && body.groups);
  if (!groups) return { error: 'groups', status: 400 };
  await firestoreSet(env, path(uid), { groups: JSON.stringify(groups), updatedAt: new Date() }, fetchFn);
  return { saved: true, groups };
}

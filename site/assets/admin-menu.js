/* j+k adventures: the admin page's menu groups (admin.html). The owner can sort the menu's pages into groups, like
   folders on a phone's home screen: a bar of groups sits above the bar of pages, and picking a group shows only
   its pages. Groups are made, renamed, given an icon and filled while the menu is in rearrange mode (the arrows
   icon). They're kept with the owner's account (/api/admin/menu, server/admin-menu.js), so a phone and a laptop
   show the same groups; a copy in this browser (localStorage) draws them at once while the server answers.

   The 20 icons are from Lucide (lucide.dev), version 0.460.0, copied in here so nothing extra is loaded.
   ISC License. Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT).
   All other copyright (c) for Lucide are held by Lucide Contributors 2022. */

// what goes inside each icon's <svg viewBox="0 0 24 24">, by Lucide's own name
export const ICONS = {
  "store": "<path d=\"m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7\" /><path d=\"M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8\" /><path d=\"M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4\" /><path d=\"M2 7h20\" /><path d=\"M22 7v3a2 2 0 0 1-2 2a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12a2 2 0 0 1-2-2V7\" />",
  "package": "<path d=\"M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z\" /><path d=\"M12 22V12\" /><path d=\"m3.3 7 7.703 4.734a2 2 0 0 0 1.994 0L20.7 7\" /><path d=\"m7.5 4.27 9 5.15\" />",
  "truck": "<path d=\"M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2\" /><path d=\"M15 18H9\" /><path d=\"M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14\" /><circle cx=\"17\" cy=\"18\" r=\"2\" /><circle cx=\"7\" cy=\"18\" r=\"2\" />",
  "tags": "<path d=\"m15 5 6.3 6.3a2.4 2.4 0 0 1 0 3.4L17 19\" /><path d=\"M9.586 5.586A2 2 0 0 0 8.172 5H3a1 1 0 0 0-1 1v5.172a2 2 0 0 0 .586 1.414L8.29 18.29a2.426 2.426 0 0 0 3.42 0l3.58-3.58a2.426 2.426 0 0 0 0-3.42z\" /><circle cx=\"6.5\" cy=\"9.5\" r=\".5\" fill=\"currentColor\" />",
  "ticket": "<path d=\"M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z\" /><path d=\"M13 5v2\" /><path d=\"M13 17v2\" /><path d=\"M13 11v2\" />",
  "gift": "<rect x=\"3\" y=\"8\" width=\"18\" height=\"4\" rx=\"1\" /><path d=\"M12 8v13\" /><path d=\"M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7\" /><path d=\"M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5\" />",
  "heart": "<path d=\"M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z\" />",
  "star": "<path d=\"M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z\" />",
  "mail": "<rect width=\"20\" height=\"16\" x=\"2\" y=\"4\" rx=\"2\" /><path d=\"m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7\" />",
  "users": "<path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\" /><circle cx=\"9\" cy=\"7\" r=\"4\" /><path d=\"M22 21v-2a4 4 0 0 0-3-3.87\" /><path d=\"M16 3.13a4 4 0 0 1 0 7.75\" />",
  "image": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\" ry=\"2\" /><circle cx=\"9\" cy=\"9\" r=\"2\" /><path d=\"m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21\" />",
  "megaphone": "<path d=\"m3 11 18-5v12L3 14v-3z\" /><path d=\"M11.6 16.8a3 3 0 1 1-5.8-1.6\" />",
  "chart-column": "<path d=\"M3 3v16a2 2 0 0 0 2 2h16\" /><path d=\"M18 17V9\" /><path d=\"M13 17V5\" /><path d=\"M8 17v-3\" />",
  "settings": "<path d=\"M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z\" /><circle cx=\"12\" cy=\"12\" r=\"3\" />",
  "folder": "<path d=\"M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z\" />",
  "pin": "<path d=\"M12 17v5\" /><path d=\"M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z\" />",
  "paw-print": "<circle cx=\"11\" cy=\"4\" r=\"2\" /><circle cx=\"18\" cy=\"8\" r=\"2\" /><circle cx=\"20\" cy=\"16\" r=\"2\" /><path d=\"M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z\" />",
  "sparkles": "<path d=\"M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z\" /><path d=\"M20 3v4\" /><path d=\"M22 5h-4\" /><path d=\"M4 17v2\" /><path d=\"M5 18H3\" />",
  "credit-card": "<rect width=\"20\" height=\"14\" x=\"2\" y=\"5\" rx=\"2\" /><line x1=\"2\" x2=\"22\" y1=\"10\" y2=\"10\" />",
  "clipboard-list": "<rect width=\"8\" height=\"4\" x=\"8\" y=\"2\" rx=\"1\" ry=\"1\" /><path d=\"M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2\" /><path d=\"M12 11h4\" /><path d=\"M12 16h4\" /><path d=\"M8 11h.01\" /><path d=\"M8 16h.01\" />"
};

export const GROUPS_KEY = 'jka_admin_menu_groups';
export const GROUP_KEY = 'jka_admin_menu_group';
export const MAX_GROUPS = 8;
export const MAX_NAME = 24;
const DEFAULT_ICON = 'folder';

// a group's name as typed: one line, no odd characters, not too long. empty becomes "new group"
export function cleanName(s) {
  const t = typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) : '';
  return t || 'new group';
}
// What was saved, made safe to use: [{ id, name, icon, pages }]. Anything that isn't a group is dropped, a page
// that no longer exists is forgotten, and a page sits in one group at most (the first that lists it).
export function cleanGroups(raw, pageIds) {
  if (!Array.isArray(raw)) return [];
  const known = new Set(pageIds);
  const used = new Set();
  const ids = new Set();
  const out = [];
  for (const g of raw) {
    if (out.length >= MAX_GROUPS) break;
    if (!g || typeof g !== 'object' || typeof g.id !== 'string' || !/^g[a-z0-9]{1,16}$/.test(g.id) || ids.has(g.id)) continue;
    ids.add(g.id);
    const pages = [];
    for (const p of Array.isArray(g.pages) ? g.pages : []) {
      if (typeof p === 'string' && known.has(p) && !used.has(p)) { used.add(p); pages.push(p); }
    }
    out.push({ id: g.id, name: cleanName(g.name), icon: Object.prototype.hasOwnProperty.call(ICONS, g.icon) ? g.icon : DEFAULT_ICON, pages });
  }
  return out;
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}
// an icon, drawn from our own list above (never from anything typed in)
function iconEl(name) {
  const span = el('span', 'admin-group-icon');
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" focusable="false">' + ICONS[name] + '</svg>';
  return span;
}
const read = (key) => { try { return localStorage.getItem(key); } catch (e) { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, value); } catch (e) {} };

/* ---------- lifting a button off the page (shared by the groups bar here and the page buttons in admin.js) ----------
   Like lifting a card off a table: a copy of the button floats above the page with a shadow, under the pointer or
   finger, while the button itself becomes an empty dashed spot. The other buttons slide aside as that spot moves.
   Letting go settles the copy into the spot, or, onto a group, it shrinks into that group's button. All still under
   reduced motion: things just move, without the lift and slides. */
export function stillMotion() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
// up it comes: { ghost, dx, dy }, the copy placed exactly over the button and where the pointer holds it
export function liftUp(li, x, y) {
  const r = li.getBoundingClientRect();
  const ghost = li.cloneNode(true);
  ghost.className = 'admin-lift-ghost';
  ghost.removeAttribute('data-group');
  ghost.removeAttribute('data-section');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
  Object.assign(ghost.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  document.body.appendChild(ghost);
  li.classList.add('is-lifted');
  requestAnimationFrame(() => ghost.classList.add('is-up'));
  return { ghost, dx: x - r.left, dy: y - r.top };
}
export function liftFollow(lift, x, y) {
  lift.ghost.style.left = (x - lift.dx) + 'px';
  lift.ghost.style.top = (y - lift.dy) + 'px';
}
// fn moves buttons around; the ones in lis glide from where they were to where they are now (first, last, invert,
// play), all but skip, the lifted one, whose spot simply moves
export function slideAround(lis, skip, fn) {
  const before = new Map(lis.map((x) => [x, x.getBoundingClientRect()]));
  fn();
  if (stillMotion()) return;
  lis.forEach((x) => {
    if (x === skip || !x.isConnected) return;
    const was = before.get(x);
    const now = x.getBoundingClientRect();
    const dx = was.left - now.left;
    const dy = was.top - now.top;
    if (!dx && !dy) return;
    x.style.transition = 'none';
    x.style.transform = 'translate(' + dx + 'px, ' + dy + 'px)';
    requestAnimationFrame(() => requestAnimationFrame(() => {
      x.style.transition = 'transform 0.18s ease';
      x.style.transform = '';
    }));
  });
}
function whenDone(ghost, ms, fn) {
  let done = false;
  const finish = () => { if (!done) { done = true; fn(); } };
  ghost.addEventListener('transitionend', finish, { once: true });
  setTimeout(finish, ms);
}
// let go: the copy settles into the button's spot, then the real button shows again
export function liftLand(lift, li) {
  const land = () => { lift.ghost.remove(); li.classList.remove('is-lifted'); };
  if (stillMotion()) { land(); return; }
  const r = li.getBoundingClientRect();
  lift.ghost.classList.remove('is-up');
  lift.ghost.classList.add('is-landing');
  lift.ghost.style.left = r.left + 'px';
  lift.ghost.style.top = r.top + 'px';
  whenDone(lift.ghost, 320, land);
}
// let go over a group: the copy shrinks into the middle of the group's button (rect: where it was), and the real
// button shows again back in its own place
export function liftInto(lift, li, rect) {
  const land = () => { lift.ghost.remove(); li.classList.remove('is-lifted'); };
  if (stillMotion() || !rect) { land(); return; }
  const g = lift.ghost.getBoundingClientRect();
  lift.ghost.classList.remove('is-up');
  lift.ghost.classList.add('is-going');
  lift.ghost.style.left = (rect.left + rect.width / 2 - g.width / 2) + 'px';
  lift.ghost.style.top = (rect.top + rect.height / 2 - g.height / 2) + 'px';
  li.classList.remove('is-lifted');
  whenDone(lift.ghost, 340, () => lift.ghost.remove());
}

// o: { nav, list, said, show(pageId), load(), store(groups) }. nav is the menu card, list the <ul> of page buttons
// (each <li> has data-section and an .admin-menu-btn), said a quiet status line for screen readers, show opens a
// page. load() reads the account's groups ({ saved, groups }), store(groups) saves them there; both may fail, and
// the page then carries on with this browser's copy.
export function mountGroups(o) {
  const { nav, list, said } = o;
  const pageLis = () => [...list.children];
  const pageName = (li) => li.querySelector('.admin-menu-btn').textContent.trim();
  let groups = [];
  try { groups = cleanGroups(JSON.parse(read(GROUPS_KEY) || '[]'), pageLis().map((li) => li.dataset.section)); } catch (e) { groups = []; }
  let current = read(GROUP_KEY) || 'all';     // which group's pages are showing: a group id, or "all"
  let arranging = false;
  let editing = null;                          // the group whose name and icon are open, while rearranging
  let picked = null;                           // the page last touched while rearranging, for the "put it in" drop-down

  const groupOf = (pageId) => groups.find((g) => g.pages.includes(pageId)) || null;
  const byId = (id) => groups.find((g) => g.id === id) || null;
  // every change is kept in this browser straight away, and sent to the account a breath after the last one
  let sendTimer = null;
  const send = async () => {
    try { await o.store(groups); } catch (e) { said.textContent = 'your groups are saved on this device, but we couldn\'t save them to your account just now.'; }
  };
  const save = () => {
    write(GROUPS_KEY, JSON.stringify(groups));
    if (!o.store) return;
    clearTimeout(sendTimer);
    sendTimer = setTimeout(send, 600);
  };

  /* ---------- the bar and the editing bits, built once ---------- */
  const bar = el('div', 'admin-groups');
  const groupList = el('ul', 'admin-group-list');
  groupList.setAttribute('aria-label', 'page groups');
  bar.appendChild(groupList);
  nav.insertBefore(bar, nav.firstChild);

  const edit = el('div', 'admin-group-edit');
  edit.hidden = true;
  const nameField = el('div', 'field');
  const nameLabel = el('label', null, 'group name');
  nameLabel.htmlFor = 'admin-group-name';
  const nameInput = el('input');
  nameInput.id = 'admin-group-name';
  nameInput.type = 'text';
  nameInput.maxLength = MAX_NAME;
  nameInput.autocomplete = 'off';
  nameField.append(nameLabel, nameInput);
  const iconSet = el('fieldset', 'admin-group-icons');
  iconSet.appendChild(el('legend', null, 'icon'));
  const iconGrid = el('div', 'admin-group-icon-grid');
  Object.keys(ICONS).forEach((name) => {
    const b = el('button', 'admin-group-icon-btn');
    b.type = 'button';
    b.dataset.icon = name;
    b.setAttribute('aria-label', name.replace(/-/g, ' '));
    b.title = name.replace(/-/g, ' ');
    b.appendChild(iconEl(name));
    iconGrid.appendChild(b);
  });
  iconSet.appendChild(iconGrid);
  const removeBtn = el('button', 'link-btn', 'remove this group');
  removeBtn.type = 'button';
  edit.append(nameField, iconSet, removeBtn);

  const move = el('p', 'admin-group-move');
  move.hidden = true;
  const moveLabel = el('label');
  moveLabel.htmlFor = 'admin-group-move';
  const moveSelect = el('select');
  moveSelect.id = 'admin-group-move';
  move.append(moveLabel, moveSelect);
  // a group with no pages in it yet says so, under the (empty) list
  const empty = el('p', 'caption admin-group-empty');
  empty.hidden = true;
  list.after(empty);
  nav.append(edit, move);

  /* ---------- drawing ---------- */
  function groupButton(id, name, icon) {
    const li = el('li');
    li.dataset.group = id;
    const b = el('button', 'admin-group-btn');
    b.type = 'button';
    if (icon) b.appendChild(iconEl(icon));
    b.appendChild(el('span', null, name));
    li.appendChild(b);
    return li;
  }
  function paintBar() {
    groupList.textContent = '';
    groupList.appendChild(groupButton('all', 'all'));
    groups.forEach((g) => groupList.appendChild(groupButton(g.id, g.name, g.icon)));
    if (arranging && groups.length < MAX_GROUPS) {
      const li = el('li');
      const add = el('button', 'admin-group-btn admin-group-add', '+ new group');
      add.type = 'button';
      add.dataset.add = '1';
      li.appendChild(add);
      groupList.appendChild(li);
    }
    // nothing to choose between: no bar, until rearrange mode offers "new group"
    bar.hidden = !groups.length && !arranging;
    [...groupList.children].forEach((li) => {
      const b = li.querySelector('.admin-group-btn');
      if (!li.dataset.group) return;
      const on = arranging ? editing && editing.id === li.dataset.group : current === li.dataset.group;
      b.classList.toggle('is-current', !!on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      const n = li.dataset.group === 'all' ? pageLis().length : byId(li.dataset.group).pages.length;
      b.setAttribute('aria-label', (li.dataset.group === 'all' ? 'all pages' : byId(li.dataset.group).name) + ', ' + (n === 1 ? '1 page' : n + ' pages') + (arranging && li.dataset.group !== 'all' ? '. open to rename it or change its icon' : ''));
    });
  }
  // which pages show: the chosen group's, or all of them under "all", rearranging or not. so pages can be put in
  // order within a group, and "all" is where every page is, to drag one onto a group
  function paintPages() {
    const g = byId(current);
    if (!g) current = 'all';
    if (picked && (!picked.isConnected || (g && groupOf(picked.dataset.section) !== g))) picked = null;
    pageLis().forEach((li) => {
      const mine = groupOf(li.dataset.section);
      li.hidden = !!g && mine !== g;
      // the page last tapped while rearranging (the one the "put it in" drop-down is about) wears the shop's red
      li.classList.toggle('is-picked', arranging && li === picked);
      // while rearranging, each page wears its group's icon, so it's clear where everything is
      const btn = li.querySelector('.admin-menu-btn');
      const had = btn.querySelector('.admin-group-icon');
      if (had) had.remove();
      if (arranging && mine) btn.insertBefore(iconEl(mine.icon), btn.firstChild);
    });
    empty.hidden = !(g && !g.pages.length);
    empty.textContent = !g ? '' : arranging
      ? 'no pages in ' + g.name + ' yet. open "all" and drag pages onto it, or pick a page there and use the drop-down.'
      : 'no pages in ' + g.name + ' yet. press the arrows icon to put some in.';
  }
  function paintEdit() {
    edit.hidden = !(arranging && editing);
    if (!edit.hidden) {
      if (document.activeElement !== nameInput) nameInput.value = editing.name;
      iconGrid.querySelectorAll('.admin-group-icon-btn').forEach((b) => {
        const on = b.dataset.icon === editing.icon;
        b.classList.toggle('is-current', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    move.hidden = !(arranging && picked && groups.length);
    if (!move.hidden) {
      moveLabel.textContent = 'put "' + pageName(picked) + '" in: ';
      moveSelect.textContent = '';
      const none = el('option', null, 'no group');
      none.value = '';
      moveSelect.appendChild(none);
      groups.forEach((g) => { const opt = el('option', null, g.name); opt.value = g.id; moveSelect.appendChild(opt); });
      const mine = groupOf(picked.dataset.section);
      moveSelect.value = mine ? mine.id : '';
    }
  }
  function paint() { paintBar(); paintPages(); paintEdit(); }

  /* ---------- changing things ---------- */
  // a page goes into a group (or out of all of them with null). a page is only ever in one
  function put(pageId, group) {
    groups.forEach((g) => { g.pages = g.pages.filter((p) => p !== pageId); });
    if (group) group.pages.push(pageId);
    save();
    const li = pageLis().find((x) => x.dataset.section === pageId);
    said.textContent = (li ? pageName(li) : 'that page') + (group ? ' is in ' + group.name + '.' : ' is in no group.');
    paint();
  }
  function pick(id) {
    current = byId(id) ? id : 'all';
    write(GROUP_KEY, current);
    if (arranging) editing = byId(current);
    paint();
    // the page that's open may not be in this group: open the group's first page instead
    const open = pageLis().find((li) => li.querySelector('.is-current'));
    if (open && open.hidden) {
      const first = pageLis().find((li) => !li.hidden);
      if (first) o.show(first.dataset.section);
    }
  }
  groupList.addEventListener('click', (e) => {
    const b = e.target.closest('.admin-group-btn');
    if (!b) return;
    if (b.dataset.add) {
      const g = { id: 'g' + Date.now().toString(36) + Math.floor(Math.random() * 36).toString(36), name: 'new group', icon: DEFAULT_ICON, pages: [] };
      groups.push(g);
      save();
      pick(g.id);
      said.textContent = 'new group made. give it a name and an icon, then put pages in it.';
      nameInput.focus();
      nameInput.select();
      return;
    }
    const id = b.parentNode.dataset.group;
    pick(id);
    if (arranging && editing) nameInput.focus();
  });
  nameInput.addEventListener('input', () => {
    if (!editing) return;
    editing.name = cleanName(nameInput.value);
    save();
    paintBar();
  });
  nameInput.addEventListener('blur', () => { if (editing) nameInput.value = editing.name; });
  iconGrid.addEventListener('click', (e) => {
    const b = e.target.closest('.admin-group-icon-btn');
    if (!b || !editing) return;
    editing.icon = b.dataset.icon;
    save();
    paint();
  });
  removeBtn.addEventListener('click', () => {
    if (!editing) return;
    const gone = editing;
    groups = groups.filter((g) => g !== gone);
    if (current === gone.id) { current = 'all'; write(GROUP_KEY, current); }
    editing = null;
    save();
    paint();
    said.textContent = gone.name + ' removed. its pages are in no group now.';
  });
  moveSelect.addEventListener('change', () => { if (picked) put(picked.dataset.section, byId(moveSelect.value)); });
  // touching a page while rearranging picks it for the drop-down
  // (a finger's tap doesn't always move the focus, so the press counts too)
  const pickPage = (e) => {
    const li = e.target.closest('li');
    if (!arranging || !li || li === picked) return;
    picked = li;
    paintPages();
    paintEdit();
  };
  list.addEventListener('focusin', pickPage);
  list.addEventListener('pointerdown', pickPage);

  /* ---------- dragging a page onto a group (the menu's own drag tells us where the pointer is) ---------- */
  function groupUnder(x, y) {
    return [...groupList.children].find((li) => {
      if (!li.dataset.group) return false;
      const r = li.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    }) || null;
  }
  function hover(x, y) {
    const over = arranging ? groupUnder(x, y) : null;
    [...groupList.children].forEach((li) => li.classList.toggle('is-target', li === over));
    return !!over;
  }
  // where the page landed: { group, rect } when it was dropped on a group (or on "all", which takes it out of its
  // group), rect being where that group's button was, for the page to shrink into. null anywhere else
  function drop(li, x, y) {
    const over = arranging ? groupUnder(x, y) : null;
    [...groupList.children].forEach((g) => g.classList.remove('is-target'));
    if (!over) return null;
    const rect = over.getBoundingClientRect();
    const id = over.dataset.group;
    put(li.dataset.section, id === 'all' ? null : byId(id));
    // the group's button gives a little bump as the page goes in (the bar was just redrawn, so find it again)
    const now = [...groupList.children].find((g) => g.dataset.group === id);
    if (now && !stillMotion()) {
      now.classList.add('is-got');
      setTimeout(() => now.classList.remove('is-got'), 420);
    }
    return { group: id, rect };
  }

  /* ---------- picking a group up and putting it somewhere else in the bar (rearrange mode only) ---------- */
  // it lifts off the bar (liftUp above) while the others slide aside to show where it will land; letting go settles
  // it into that gap. "all" stays first and "+ new group" last; only the groups between move. arrow keys on a
  // focused group do the same, one place a press
  const movable = (li) => !!li && !!li.dataset.group && li.dataset.group !== 'all';
  const groupLis = () => [...groupList.children].filter(movable);
  // keep the groups in the order their buttons now sit, save, and say where it went
  function keepOrder(li) {
    const order = groupLis().map((x) => x.dataset.group);
    groups.sort((x, y) => order.indexOf(x.id) - order.indexOf(y.id));
    save();
    const g = byId(li.dataset.group);
    said.textContent = (g ? g.name : 'that group') + ', ' + (order.indexOf(li.dataset.group) + 1) + ' of ' + order.length + '.';
  }
  let lift = null;        // { li, id, x, y, up, ghost, dx, dy }
  let justLifted = false; // the click that ends a drag shouldn't also open the group
  groupList.addEventListener('pointerdown', (e) => {
    if (!arranging || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const li = e.target.closest('li');
    if (!movable(li)) return;
    lift = { li, id: e.pointerId, x: e.clientX, y: e.clientY, up: false };
    document.addEventListener('pointermove', liftMove);
    document.addEventListener('pointerup', liftDrop);
    document.addEventListener('pointercancel', liftDrop);
  });
  function liftMove(e) {
    if (!lift || e.pointerId !== lift.id) return;
    if (!lift.up) {
      if (Math.hypot(e.clientX - lift.x, e.clientY - lift.y) < 5) return;
      Object.assign(lift, liftUp(lift.li, lift.x, lift.y), { up: true });
    }
    liftFollow(lift, e.clientX, e.clientY);
    // which group the pointer is over: the gap moves before or after it, by which half it's on
    const over = groupLis().find((x) => {
      if (x === lift.li) return false;
      const r = x.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    });
    if (!over) return;
    const r = over.getBoundingClientRect();
    const before = e.clientX < r.left + r.width / 2;
    if ((before && over.previousElementSibling === lift.li) || (!before && over.nextElementSibling === lift.li)) return;
    slideAround(groupLis(), lift.li, () => groupList.insertBefore(lift.li, before ? over : over.nextElementSibling));
  }
  function liftDrop(e) {
    if (!lift || e.pointerId !== lift.id) return;
    document.removeEventListener('pointermove', liftMove);
    document.removeEventListener('pointerup', liftDrop);
    document.removeEventListener('pointercancel', liftDrop);
    const was = lift;
    lift = null;
    if (!was.up) return;
    justLifted = true;
    setTimeout(() => { justLifted = false; }, 0);
    keepOrder(was.li);
    liftLand(was, was.li);
  }
  groupList.addEventListener('click', (e) => { if (justLifted) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  groupList.addEventListener('keydown', (e) => {
    if (!arranging) return;
    const li = e.target.closest('li');
    if (!movable(li)) return;
    const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
    const ahead = e.key === 'ArrowRight' || e.key === 'ArrowDown';
    if (!back && !ahead) return;
    e.preventDefault();
    const prev = li.previousElementSibling;
    const next = li.nextElementSibling;
    if (back && movable(prev)) slideAround(groupLis(), null, () => groupList.insertBefore(li, prev));
    else if (ahead && movable(next)) slideAround(groupLis(), null, () => groupList.insertBefore(next, li));
    else return;
    li.querySelector('.admin-group-btn').focus();
    keepOrder(li);
  });

  paint();
  // the account's groups, once the server answers: they win over this browser's copy. an account with none saved
  // yet takes this browser's groups, so groups made before they were kept with the account aren't lost
  if (o.load) {
    Promise.resolve().then(o.load).then((got) => {
      if (!got || arranging) return;
      if (got.saved) {
        groups = cleanGroups(got.groups, pageLis().map((li) => li.dataset.section));
        write(GROUPS_KEY, JSON.stringify(groups));
        paint();
        const open = pageLis().find((li) => li.querySelector('.is-current'));
        if (open && open.hidden) { current = (groupOf(open.dataset.section) || { id: 'all' }).id; write(GROUP_KEY, current); paint(); }
      } else if (groups.length) send();
    }).catch(() => {});
  }
  return {
    // rearrange mode on or off
    setArranging(on) {
      arranging = on;
      // the group showing when rearranging starts is the one to edit; "all" edits none
      editing = on ? byId(current) : null;
      if (!on) picked = null;
      paint();
    },
    // a page was opened some other way (the address, a reload): make sure its button can be seen
    reveal(pageId) {
      const li = pageLis().find((x) => x.dataset.section === pageId);
      if (!li || !li.hidden) return;
      const mine = groupOf(pageId);
      current = mine ? mine.id : 'all';
      write(GROUP_KEY, current);
      paint();
    },
    hover, drop,
    forget() { groups = []; current = 'all'; editing = null; save(); write(GROUP_KEY, current); paint(); }
  };
}

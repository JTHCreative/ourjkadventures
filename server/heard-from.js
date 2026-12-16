// "how did you hear about us?": asked at checkout (required), just before payment, so we can look back at where our
// buyers come from. The answer is tagged on the Square order two ways: metadata heard_from (the id, exact, for
// counting) and a line in the payment note ("found us: google or ai search"), which shows on the payment in the
// Square dashboard. "somewhere else" asks where, in a box of its own: that's kept too, as metadata heard_from_other
// and in the note ("found us: somewhere else: a friend's instagram post").
// To add a choice, add it here: the checkout page builds its drop-down from this list (via /api/catalog), in this order.
// Ids already on orders keep their meaning: give a changed choice a new id, and move the old one to RETIRED.
export const HEARD_FROM = [
  { id: 'social-media', label: 'social media' },
  { id: 'google', label: 'google or ai search' },
  { id: 'etsy', label: 'etsy' },
  { id: 'craft-fairs', label: 'craft fair or market' },
  { id: 'spca', label: 'peninsula humane society & spca' },
  { id: 'word-of-mouth', label: 'word of mouth' },
  { id: 'bought-before', label: "i've bought from you before" },
  { id: 'somewhere-else', label: 'somewhere else', other: true }
];
// choices checkout used to offer (until 2026-12-16), so older orders still read properly in "where buyers come from".
// never offered again and never accepted at checkout
export const RETIRED = [
  { id: 'friends-family', label: 'friends & family (an older choice)' },
  { id: 'instagram', label: 'instagram (an older choice)' },
  { id: 'facebook', label: 'facebook (an older choice)' }
];
// how long the "somewhere else" answer may be. Square keeps up to 255 characters in a metadata value
export const OTHER_MAX = 100;

// the label for any id an order may carry: today's choices, then the older ones
export function heardLabel(id) {
  const h = HEARD_FROM.find((x) => x.id === id) || RETIRED.find((x) => x.id === id);
  return h ? h.label : id;
}

// the choice the browser sent, or null when it isn't one of today's. "somewhere else" needs its words:
// { id, label, other } or null
export function cleanHeardFrom(raw, otherRaw) {
  const h = HEARD_FROM.find((x) => x.id === raw);
  if (!h) return null;
  if (!h.other) return h;
  const other = typeof otherRaw === 'string'
    ? otherRaw.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, OTHER_MAX) : '';
  return other ? { ...h, other } : null;
}

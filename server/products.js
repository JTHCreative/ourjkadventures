// j+k adventures: products.json (what the website shows) and what we call each thing in it.

export async function siteProducts(env, origin) {
  const res = await env.ASSETS.fetch(new Request(new URL('/products.json', origin)));
  if (!res.ok) throw new Error('products.json ' + res.status);
  return res.json();
}

// the golden retriever pin is shown as "goldie"
export function productName(p) { return p.slug === 'golden' ? 'goldie' : p.name; }
// "the corgi pin", "the bay area pin board"
export function productNoun(p) {
  // a board or a sticker pack's name already says what it is ("aussie sticker 3-pack")
  return p.kind === 'pin' ? productName(p) + ' pin' : productName(p);
}
// where a product lives on the site
export function productPath(p) {
  if (p.kind === 'board') return p.slug === 'bay-area-pin-board' ? '/bay-area-pin-board' : '/pin-boards';
  if (p.series === 'pup-club') return '/pup-club/' + encodeURIComponent(p.slug);
  if (p.kind === 'sticker') return '/pup-club-stickers';
  return { hometown: '/hometown-series', zodiac: '/chinese-zodiac' }[p.series] || '/shop';
}

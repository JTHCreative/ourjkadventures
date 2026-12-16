"""Make the PNG pictures the "it's here" email uses (site/assets/img/email/<slug>.png).

Many mail apps, Gmail among them, don't show WebP pictures, so the email gets PNG copies of the site's
pictures, 480px (shown at 240px, sharp on phones). Run from the repo root after adding a product:

    python3 scripts/email-pictures.py

Needs Pillow (pip install pillow). The logo (logo.png) is made once from logo.svg and kept; this leaves it alone.
"""
import glob
import os

from PIL import Image

OUT = 'site/assets/img/email'
# products whose picture isn't in the pins folder
OTHERS = {'bay-area-pin-board': 'site/assets/img/bay-area-board-brown-1118.webp'}


def save(src, slug, box):
    im = Image.open(src).convert('RGBA')
    im.thumbnail(box, Image.LANCZOS)
    path = os.path.join(OUT, slug + '.png')
    im.save(path, optimize=True)
    print(path, im.size, os.path.getsize(path) // 1024, 'KB')


os.makedirs(OUT, exist_ok=True)
for f in sorted(glob.glob('site/assets/img/pins/*.webp')):
    save(f, os.path.basename(f)[:-5], (480, 480))
for slug, src in OTHERS.items():
    save(src, slug, (480, 600))

# sticker packs: each shows its pup's drawing (the same art as the stickers, until there are photos of the packs).
# the mix & match pack shows three pups side by side
import json
products = json.load(open('site/products.json'))
for p in products['items']:
    if p.get('kind') != 'sticker':
        continue
    if p.get('pup'):
        save('site/assets/img/pins/' + p['pup'] + '.webp', p['slug'], (480, 480))
    elif p.get('picks'):
        trio = [Image.open('site/assets/img/pins/' + s + '.webp').convert('RGBA') for s in ('aussie', 'corgi', 'shiba')]
        for im in trio:
            im.thumbnail((240, 240), Image.LANCZOS)
        sheet = Image.new('RGBA', (600, 260), (0, 0, 0, 0))
        for i, im in enumerate(trio):
            sheet.alpha_composite(im, (10 + i * 185, (260 - im.height) // 2))
        path = os.path.join(OUT, p['slug'] + '.png')
        sheet.save(path, optimize=True)
        print(path, sheet.size, os.path.getsize(path) // 1024, 'KB')

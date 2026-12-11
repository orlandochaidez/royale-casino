# Lobby thumbnail for Royale Scratchers from REAL screenshots of the four ticket covers in the shop (no generated art).
# Usage: npm run build:test && python3 scripts/make_scratchers_thumb.py  -> public/thumbs/royale-scratchers.webp (640x360)
import asyncio, io, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'tests'))
from serve import start
from playwright.async_api import async_playwright
from PIL import Image, ImageDraw, ImageFilter
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'thumbs', 'royale-scratchers.webp')
start(8942)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={'width': 1280, 'height': 900}, device_scale_factor=3)
        await pg.goto('http://127.0.0.1:8942/arcade/casino/#/play/royale-scratchers')
        await pg.wait_for_selector('[data-testid=sx-shop]')
        await pg.wait_for_timeout(1500)
        await pg.add_style_tag(content='.sx-card-ticket{transform:none!important;filter:none!important}')
        shots = []
        for t in ['lucky7s', 'neon', 'christmas', 'treasure']:
            png = await pg.locator(f'[data-testid=sx-card-{t}] svg.sx-card-ticket').screenshot(omit_background=True)
            shots.append(Image.open(io.BytesIO(png)).convert('RGBA'))
        await b.close()
    W, H = 640, 360
    bg = Image.new('RGB', (W, H))
    px = bg.load()
    for y in range(H):
        for x in range(W):
            r = min(1.0, (((x - 320) / 420) ** 2 + ((y - 120) / 300) ** 2) ** 0.5)
            c0, c1 = (70, 22, 80), (8, 10, 24)
            px[x, y] = tuple(int(c0[i] + (c1[i] - c0[i]) * r) for i in range(3))
    th = 300
    spots = [(-12, 112, 52), (-4, 252, 30), (4, 392, 30), (12, 532, 52)]
    for im, (ang, cx, cy) in zip(shots, spots):
        w = int(im.width * th / im.height)
        t = im.resize((w, th), Image.LANCZOS).rotate(-ang, resample=Image.BICUBIC, expand=True)
        sh = Image.new('L', t.size, 0)
        sh.paste(t.split()[3].point(lambda a: 150 if a > 10 else 0))
        sh = sh.filter(ImageFilter.GaussianBlur(10))
        bg.paste((0, 0, 0), (cx - t.width // 2 + 6, cy + 12), sh)
        bg.paste(t, (cx - t.width // 2, cy), t)
    bg.save(OUT, 'WEBP', quality=84, method=6)
    print('royale-scratchers', bg.size, os.path.getsize(OUT))
asyncio.run(main())

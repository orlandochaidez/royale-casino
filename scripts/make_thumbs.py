# Lobby thumbnails from REAL screenshots of each game (no generated art). Serves dist-test next to the site clone.
# Usage: python3 scripts/make_thumbs.py   -> public/thumbs/<id>.webp (640x360) ; rerun after a game's look changes.
import asyncio, io, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'tests'))
from serve import start
from playwright.async_api import async_playwright
from PIL import Image, ImageDraw, ImageFilter
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'thumbs')
os.makedirs(OUT, exist_ok=True)
start(8941)
B = 'http://127.0.0.1:8941'
def save(png, box, name):
    im = Image.open(io.BytesIO(png)).convert('RGB').crop(box).resize((640, 360), Image.LANCZOS)
    im.save(os.path.join(OUT, name + '.webp'), 'WEBP', quality=82, method=6)
    print(name, im.size)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        pg = await b.new_page(viewport={'width': 1280, 'height': 800}, device_scale_factor=2)
        await pg.goto(B + '/arcade/casino/?result=17#/play/royale-roulette')
        await pg.wait_for_selector('[data-testid=native-game] [data-testid=play]')
        await pg.wait_for_timeout(1500)
        bb = await pg.locator('.wheel-holder').first.bounding_box()
        png = await pg.screenshot(clip={'x': bb['x'], 'y': bb['y'], 'width': bb['width'], 'height': bb['height']})
        # the real wheel, cut out round, on the roulette card's felt gradient
        wheel = Image.open(io.BytesIO(png)).convert('RGBA')
        d = int(360 * 0.94)
        wheel = wheel.resize((d, d), Image.LANCZOS)
        mask = Image.new('L', (d * 4, d * 4), 0)
        ImageDraw.Draw(mask).ellipse((0, 0, d * 4 - 1, d * 4 - 1), fill=255)
        mask = mask.resize((d, d), Image.LANCZOS)
        bg = Image.new('RGB', (640, 360))
        px = bg.load()
        for y in range(360):
            for x in range(640):
                r = min(1.0, (((x - 320) / 400) ** 2 + ((y - 170) / 260) ** 2) ** 0.5)
                c0, c1 = (31, 111, 58), (11, 28, 38)
                px[x, y] = tuple(int(c0[i] + (c1[i] - c0[i]) * r) for i in range(3))
        shadow = Image.new('L', (640, 360), 0)
        ImageDraw.Draw(shadow).ellipse((320 - d // 2 + 6, 180 - d // 2 + 14, 320 + d // 2 + 6, 180 + d // 2 + 14), fill=140)
        shadow = shadow.filter(ImageFilter.GaussianBlur(14))
        bg.paste((0, 0, 0), (0, 0), shadow)
        bg.paste(wheel, (320 - d // 2, 180 - d // 2), mask)
        bg.save(os.path.join(OUT, 'royale-roulette.webp'), 'WEBP', quality=84, method=6)
        print('royale-roulette', bg.size)
        for gid, path in [('dragon-fortune', '/arcade/lucky-lights-slots/'), ('sirena-bonita', '/arcade/sirena-bonita-slots/')]:
            sp = await b.new_page(viewport={'width': 412, 'height': 760}, device_scale_factor=2)
            await sp.goto(B + path)
            await sp.wait_for_timeout(8000)
            png = await sp.screenshot()
            Image.open(io.BytesIO(png)).save(os.path.join('/tmp', gid + '_full.png'))
            # logo + jackpot plaques + the top of the reels
            save(png, (0, 0, 824, 464), gid)
            await sp.close()
        await b.close()
asyncio.run(main())

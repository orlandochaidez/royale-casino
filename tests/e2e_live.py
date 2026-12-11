# Read-only verification of the DEPLOYED hub (production build) at https://orlandochaidez.com/arcade/casino/.
# It never writes to the site; it only plays in a fresh browser profile (its own localStorage).
# Usage: python3 tests/e2e_live.py desk|iphone|se   (one viewport per run; each prints a PASS/FAIL table)
#   BASE_URL overrides the hub URL (e.g. a local server) so the same checks run against a branch build.
import asyncio, sys, io, os, json, time
from playwright.async_api import async_playwright
from PIL import Image, ImageStat, ImageChops

URL = os.environ.get('BASE_URL', 'https://orlandochaidez.com/arcade/casino/')
# SERVE_DIST=dist: serve that build next to the site clone (tests/serve.py) and check it instead of the live site
if os.environ.get('SERVE_DIST'):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    os.environ['HUB'] = os.path.abspath(os.environ['SERVE_DIST'])
    from serve import start
    _port = int(os.environ.get('PORT', '8996'))
    start(_port)
    URL = f'http://127.0.0.1:{_port}/arcade/casino/'
TAG = 'live' if URL.startswith('https://orlandochaidez.com') else 'branchprod'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'shots')
os.makedirs(OUT, exist_ok=True)
VIEWS = {'desk': (1280, 800, False), 'iphone': (390, 844, True), 'se': (375, 548, True)}
rows = []
# Chip used for the roulette round: the live build has 1,000 chips; Royale Coins builds start at 10,000 (CHIP=10000).
CHIP = int(os.environ.get('CHIP', '1000'))

def check(name, ok, detail=''):
    rows.append((name, bool(ok), detail))
    print(('  PASS ' if ok else '  FAIL ') + name + (f'  [{detail}]' if detail else ''), flush=True)

def stddev(png):
    return ImageStat.Stat(Image.open(io.BytesIO(png)).convert('L')).stddev[0]

async def tap(pg, sel, mob):
    loc = pg.locator(sel).first
    await (loc.tap() if mob else loc.click())

async def overflow(pg):
    return await pg.evaluate('''(()=>{const d=document.documentElement, s=document.querySelector("[data-testid=hub-scroll]");
      return {page: d.scrollWidth <= innerWidth + 1 && document.body.scrollWidth <= innerWidth + 1, inner: s ? s.scrollWidth <= s.clientWidth + 1 : true}})()''')

async def slot(pg, gid, mob, tag):
    try:
        await pg.wait_for_selector(f'[data-testid=embedded-game][data-game="{gid}"][data-phase=ready]', timeout=30000)
    except Exception:
        ph = await pg.get_attribute('[data-testid=embedded-game]', 'data-phase')
        check(f'{gid}: opens in the hub', False, f'phase {ph}')
        return
    sb = await pg.get_attribute('[data-testid=game-frame]', 'sandbox')
    check(f'{gid}: opens in the hub (sandbox without allow-same-origin)', 'allow-same-origin' not in sb and 'allow-scripts' in sb, sb)
    await pg.wait_for_timeout(7000)
    fr = pg.locator('[data-testid=game-frame]')
    png1 = await fr.screenshot()
    sd = stddev(png1)
    check(f'{gid}: renders', sd > 25, f'pixel stddev {sd:.0f}')
    bb = await fr.bounding_box()
    x, y = bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] * 0.895
    if mob: await pg.touchscreen.tap(x, y)
    else: await pg.mouse.click(x, y)
    await pg.wait_for_timeout(1200)
    png2 = await fr.screenshot()
    diff = ImageStat.Stat(ImageChops.difference(Image.open(io.BytesIO(png1)).convert('L'), Image.open(io.BytesIO(png2)).convert('L'))).mean[0]
    check(f'{gid}: spins (picture changes after pressing SPIN)', diff > 2, f'mean pixel change {diff:.1f}')
    await pg.screenshot(path=f'{OUT}/{TAG}_{tag}_{gid}.png')

async def run(view):
    w, h, mob = VIEWS[view]
    print(f'== {view} {w}x{h} {URL}', flush=True)
    async with async_playwright() as p:
        kw = {}
        px = os.environ.get('HTTPS_PROXY') or os.environ.get('https_proxy')
        if px and URL.startswith('https://'):
            from urllib.parse import urlparse
            u = urlparse(px)
            kw['proxy'] = {'server': f'{u.scheme}://{u.hostname}:{u.port}', 'username': u.username or '', 'password': u.password or ''}
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'], **kw)
        ctx = await b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if mob else 1, is_mobile=mob, has_touch=mob)
        pg = await ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(f'pageerror {e}'))
        pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        try:
            r = await pg.goto(URL, wait_until='domcontentloaded', timeout=60000)
            await pg.wait_for_selector('[data-testid=game-grid]', timeout=30000)
            n = await pg.locator('[data-testid^=card-]').count()
            ov = await overflow(pg)
            dz = await pg.locator('[data-testid=card-royale-coin-dozer]').count()
            # 5 cards on a build without Scratchers, 6 with it (CARDS=6 to require it)
            want = int(os.environ.get('CARDS', '0')) or None
            sx = await pg.locator('[data-testid=card-royale-scratchers]').count()
            ok_n = (n == want) if want else (n == 5 + sx)
            check(f'lobby loads with {n} game cards (incl. Coin Dozer{", Scratchers" if sx else ""}), no sideways overflow', r.status == 200 and ok_n and dz == 1 and ov['page'] and ov['inner'], f'status {r.status}, cards {n}, {ov}')
            check('production build exposes no wallet handle', await pg.evaluate('window.__casino && window.__casino.wallet === undefined'))
            await pg.wait_for_timeout(800)
            await pg.screenshot(path=f'{OUT}/{TAG}_{view}_home.png')
            # navigation: hamburger on phones, top nav on desktop
            burger = await pg.locator('[data-testid=menu-open]').is_visible()
            if mob:
                await tap(pg, '[data-testid=menu-open]', mob)
                await pg.wait_for_selector('[data-testid=menu]', timeout=5000)
                links = await pg.locator('[data-testid=menu] a, [data-testid=menu] button').count()
                await pg.wait_for_timeout(400)
                await pg.screenshot(path=f'{OUT}/{TAG}_{view}_menu.png')
                await tap(pg, '[data-testid=menu-close]', mob)
                await pg.wait_for_timeout(400)
                gone = await pg.locator('[data-testid=menu]').count() == 0
                check('hamburger menu opens, lists links, closes', burger and links >= 6 and gone, f'{links} links')
            else:
                nav = await pg.locator('.cz-nav a').count()
                check('top nav on desktop (no hamburger)', not burger and nav >= 2, f'{nav} nav links')
            # history
            if mob:
                await tap(pg, '[data-testid=menu-open]', mob); await tap(pg, '[data-testid=menu-history]', mob)
            else:
                await tap(pg, '[data-testid=nav-history]', mob)
            await pg.wait_for_selector('[data-testid=history]', timeout=8000)
            st = await pg.locator('[data-testid=ledger-status]').inner_text()
            check('history page shows a verified ledger', 'Ledger verified' in st, st.strip()[:80])
            # settings
            if mob:
                await tap(pg, '[data-testid=menu-open]', mob); await tap(pg, '[data-testid=menu-settings]', mob)
            else:
                await tap(pg, '[data-testid=open-hub-settings]', mob)
            await pg.wait_for_selector('[data-testid=hub-settings]', timeout=5000)
            toggles = await pg.locator('[data-testid=hub-settings] input[type=checkbox]').count()
            await tap(pg, '[data-testid=modal-close]', mob)
            await pg.wait_for_timeout(300)
            check('settings opens with sound / motion / fast toggles and closes', toggles == 3 and await pg.locator('[data-testid=hub-settings]').count() == 0, f'{toggles} toggles')
            await pg.goto(URL + '#/', wait_until='domcontentloaded')
            await pg.wait_for_selector('[data-testid=game-grid]')
            # roulette: a real round on the shared wallet
            await tap(pg, '[data-testid=card-royale-roulette]', mob)
            await pg.wait_for_selector('[data-testid=native-game] [data-testid=play]', timeout=30000)
            await pg.wait_for_function('window.__RR && window.__RR.state', timeout=20000)
            b0 = await pg.evaluate('window.__casino.balance()')
            await tap(pg, f'[data-chip="{CHIP}"]', mob)
            loc = pg.locator('[data-bet="red"]').first
            await loc.scroll_into_view_if_needed()
            await tap(pg, '[data-bet="red"]', mob)
            await tap(pg, '[data-testid=play]', mob)
            await pg.wait_for_function('window.__casino.pending().length === 1', timeout=8000)
            debited = await pg.evaluate('window.__casino.balance()') == b0 - CHIP
            await pg.wait_for_function('!window.__RR.isSpinning() && window.__RR.state().phase === "idle"', timeout=45000)
            await pg.wait_for_timeout(300)
            s = await pg.evaluate('window.__RR.state()')
            b1 = await pg.evaluate('window.__casino.balance()')
            ok = debited and b1 == b0 - CHIP + s['last']['totalReturn'] and s['balance'] == b1 and await pg.evaluate('window.__casino.verify()') == [] and await pg.evaluate('window.__casino.pending()') == []
            check('roulette plays a real round on the shared wallet (debit before result, one payout, ledger verifies)', ok, f'result {s["last"]["result"]}, return {s["last"]["totalReturn"]}, {b0} -> {b1}')
            await pg.screenshot(path=f'{OUT}/{TAG}_{view}_roulette.png')
            await tap(pg, '[data-testid=hub-home]', mob)
            await pg.wait_for_selector('[data-testid=game-grid]', timeout=8000)
            shown = await pg.get_attribute('[data-testid=hub-balance]', 'data-value')
            check('back to lobby from roulette, lobby balance matches the wallet', shown == str(b1), f'{shown}')
            for gid in ['dragon-fortune', 'sirena-bonita']:
                await tap(pg, f'[data-testid=card-{gid}]', mob)
                await slot(pg, gid, mob, view)
                ov = await overflow(pg)
                await tap(pg, '[data-testid=hub-home]', mob)
                await pg.wait_for_selector('[data-testid=game-grid]', timeout=8000)
                check(f'{gid}: back to lobby', pg.url.endswith('#/') and ov['page'], pg.url)
            real = [e for e in errs if 'AudioContext' not in e and 'focus-without-user-activation' not in e]
            check('no page errors', not real, '; '.join(real[:3]))
        except Exception as e:
            check('run completed', False, str(e)[:300])
        await b.close()
    print(f'RESULT {view}: {sum(1 for r in rows if r[1])}/{len(rows)} passed', flush=True)
    with open(os.path.join(OUT, f'{TAG}_{view}.json'), 'w') as f:
        json.dump([{'check': a, 'pass': b2, 'detail': c} for a, b2, c in rows], f, indent=1)

asyncio.run(run(sys.argv[1] if len(sys.argv) > 1 else 'desk'))

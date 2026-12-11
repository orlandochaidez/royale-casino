# Playwright E2E for Royale Scratchers inside the hub (tests/serve.py mimics GitHub Pages).
# Usage: python3 tests/e2e_scratchers.py [desk] [phone] [preview]
#   desk  : 1280x800, real mouse drag scratch
#   phone : 390x844 touch device, real one-finger touch drag (CDP touch events -> pointerType 'touch')
#   preview: BASE (default https://orlandochaidez.com) + PREVIEW_PATH (default /arcade/scratchers-preview/), desk + phone,
#            and checks the live wallet keys are untouched
# Each run: buy, partial scratch, reload mid-scratch (same ticket, same outcome, same foil, no payout), Scratch All
# (settles once), reload again (no double pay), My Tickets + reopen, all four tickets, insufficient credits.
import asyncio, sys, os, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from serve import start
from playwright.async_api import async_playwright

PORT = int(os.environ.get('PORT', '8933'))
OUT = os.environ.get('SHOTS', os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'shots', 'scratchers'))
os.makedirs(OUT, exist_ok=True)
G = 'royale-scratchers'
fails = []
def check(c, m):
    print(('  ok   ' if c else '  FAIL ') + m, flush=True)
    if not c: fails.append(m)

async def ctx_page(b, w, h, mob):
    ctx = await b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=3 if mob else 1, is_mobile=mob, has_touch=mob)
    pg = await ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(f'pageerror {e}'))
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'focus-without-user-activation' not in m.text else None)
    return ctx, pg, errs

async def bal(pg): return int(await pg.evaluate('window.__casino.balanceExact()'))
async def pending(pg): return await pg.evaluate(f'window.__casino.pending().filter(p => p.gameId === "{G}")')
async def entries(pg): return await pg.evaluate(f'window.__casino.entries().filter(e => e.gameId === "{G}")')
async def store(pg): return await pg.evaluate('(()=>{const k=Object.keys(localStorage).find(k=>k.endsWith(":scratchers:v1")); return k ? JSON.parse(localStorage.getItem(k)) : null})()')
async def clear_px(pg):
    # transparent share of the foil canvas (foil only covers the play spots, so this rises as you scratch)
    return await pg.evaluate('''(()=>{const c=document.querySelector("[data-testid=scratch-canvas]"); if(!c) return -1;
      const d=c.getContext("2d").getImageData(0,0,c.width,c.height).data; let t=0; for(let i=3;i<d.length;i+=16) if(d[i]<20) t++; return t/(d.length/16)})()''')

async def press(pg, sel, mob):
    loc = pg.locator(sel).first
    await loc.scroll_into_view_if_needed()
    if mob: await loc.tap()
    else: await loc.click()

async def drag(pg, ctx, mob, pts):
    """A real continuous drag: mouse on desktop, one finger (touch events) on phones."""
    if not mob:
        await pg.mouse.move(*pts[0]); await pg.mouse.down()
        for p in pts[1:]: await pg.mouse.move(*p, steps=2)
        await pg.mouse.up()
        return
    cdp = await ctx.new_cdp_session(pg)
    await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': pts[0][0], 'y': pts[0][1]}]})
    for p in pts[1:]:
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': p[0], 'y': p[1]}]})
    await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
    await cdp.detach()

async def no_overflow(pg, label):
    sc = await pg.evaluate('({sw: document.documentElement.scrollWidth, cw: innerWidth, bw: document.body.scrollWidth, scroll: (()=>{const m=document.querySelector(".sx-main"); return m ? [m.scrollWidth, m.clientWidth] : [0,0]})()})')
    check(sc['sw'] <= sc['cw'] + 1 and sc['bw'] <= sc['cw'] + 1 and sc['scroll'][0] <= sc['scroll'][1] + 1, f'{label}: no horizontal overflow {sc}')

async def buy(pg, theme, mob):
    await press(pg, '[data-testid=sx-tab-shop]', mob)
    await press(pg, f'[data-testid=sx-play-{theme}]', mob)
    await pg.wait_for_selector('[data-testid=sx-buy-sheet]')
    await press(pg, '[data-testid=sx-buy]', mob)
    await pg.wait_for_selector('[data-testid=sx-ticket-screen][data-status=active]', timeout=10000)
    await pg.wait_for_timeout(500)

async def flow(b, hub, name, w, h, mob, lobby=True):
    ctx, pg, errs = await ctx_page(b, w, h, mob)
    await flow_in(ctx, pg, errs, hub, name, w, h, mob, lobby)
    await ctx.close()

async def flow_in(ctx, pg, errs, hub, name, w, h, mob, lobby=True):
    print(f'{name} {w}x{h}')
    await pg.goto(hub)
    if lobby:
        await pg.wait_for_selector(f'[data-testid=card-{G}]', timeout=20000)
        others = [await pg.locator(f'[data-testid=card-{g}]').count() for g in ['royale-roulette', 'royale-plinko', 'royale-coin-dozer', 'dragon-fortune', 'sirena-bonita']]
        check(all(c == 1 for c in others), f'{name}: lobby still has Roulette, Plinko, Coin Dozer, Dragon Fortune, Sirena Bonita {others}')
        await pg.locator(f'[data-testid=card-{G}]').scroll_into_view_if_needed()
        await pg.screenshot(path=f'{OUT}/{name}_lobby.png')
        await press(pg, f'[data-testid=card-{G}]', mob)
    else:
        await pg.goto(hub + f'#/play/{G}')
    await pg.wait_for_selector('[data-testid=sx-shop]', timeout=20000)
    await pg.wait_for_timeout(800)
    check(await pg.locator('[data-testid^=sx-card-]').count() == 4, f'{name}: shop shows 4 tickets')
    await no_overflow(pg, f'{name} shop')
    await pg.screenshot(path=f'{OUT}/{name}_shop.png')
    await press(pg, '[data-testid=sx-rules-neon]', mob)
    await pg.wait_for_selector('[data-testid=sx-rules] [data-testid=sx-prize-table]')
    rows = await pg.locator('[data-testid=sx-rules] tbody tr').count()
    check(rows == 15, f'{name}: Neon Fortune rules show its 15-row prize table ({rows})')
    await pg.screenshot(path=f'{OUT}/{name}_rules.png')
    await press(pg, '[data-testid=sx-modal-close]', mob)

    # ---- buy Lucky 7s ----
    b0 = await bal(pg)
    await press(pg, '[data-testid=sx-play-lucky7s]', mob)
    await pg.wait_for_selector('[data-testid=sx-buy-sheet]')
    await pg.screenshot(path=f'{OUT}/{name}_buy_sheet.png')
    await press(pg, '[data-testid=sx-buy]', mob)
    await pg.wait_for_selector('[data-testid=sx-ticket-screen][data-status=active]', timeout=10000)
    await pg.wait_for_timeout(600)
    p = await pending(pg)
    check(len(p) == 1 and p[0]['stake'] == 100_000, f'{name}: purchase is one held wallet round of 100K ({len(p)})')
    tid = p[0]['roundId'] if p else ''
    outcome = p[0]['meta']['outcome'] if p else None
    check(await bal(pg) == b0 - 100_000, f'{name}: price taken exactly once')
    check(isinstance(outcome, dict) and len(outcome.get('cells', [])) == 9, f'{name}: complete outcome stored before any scratch')
    await pg.screenshot(path=f'{OUT}/{name}_ticket_new.png')
    c0 = await clear_px(pg)

    # ---- real drag scratch across the top row ----
    bb = await pg.locator('[data-testid=scratch-canvas]').bounding_box()
    y = bb['y'] + bb['height'] * 0.44
    pts = [(bb['x'] + bb['width'] * (0.12 + 0.76 * i / 40), y + (i % 6 - 3) * bb['height'] * 0.012) for i in range(41)]
    await drag(pg, ctx, mob, pts)
    await pg.wait_for_timeout(400)
    # then scrub the first spot back and forth until it snaps open
    zz = []
    for i in range(9):
        yy = bb['y'] + bb['height'] * (0.365 + 0.145 * i / 8)
        xs = [0.125, 0.35] if i % 2 == 0 else [0.35, 0.125]
        zz += [(bb['x'] + bb['width'] * x, yy) for x in xs]
    await drag(pg, ctx, mob, zz)
    await pg.wait_for_timeout(700)
    c1 = await clear_px(pg)
    check(c1 > c0 + 0.01, f'{name}: dragging removes foil ({c0:.3f} -> {c1:.3f} clear)')
    st = await store(pg)
    rec = (st or {}).get('tickets', {}).get(tid, {})
    check(bool(rec.get('mask')) and rec.get('status') == 'active', f'{name}: scratch mask saved with the ticket')
    rev1 = len(rec.get('revealed', []))
    check(rev1 >= 1 and '0' in rec.get('revealed', []), f'{name}: scrubbing a spot reveals it ({rec.get("revealed")})')
    prog = await pg.text_content('[data-testid=sx-progress]')
    check(await pg.get_attribute('[data-testid=sx-ticket-screen]', 'data-complete') == '0', f'{name}: partly scratched, not complete ({prog.split("·")[0].strip()})')
    check(len([e for e in await entries(pg) if e['type'] == 'payout']) == 0, f'{name}: nothing paid while scratching')
    await pg.screenshot(path=f'{OUT}/{name}_scratched.png')

    # ---- reload mid-scratch ----
    await pg.reload()
    await pg.wait_for_selector('[data-testid=sx-ticket-screen][data-status=active]', timeout=20000)
    await pg.wait_for_timeout(900)
    check(await pg.get_attribute('[data-testid=sx-ticket]', 'data-ticket') == tid, f'{name}: reload reopens the same ticket')
    p2 = await pending(pg)
    check(len(p2) == 1 and p2[0]['meta']['outcome'] == outcome, f'{name}: reload keeps the same predetermined outcome')
    c2 = await clear_px(pg)
    check(abs(c2 - c1) < 0.04 and c2 > c0 + 0.01, f'{name}: reload restores the same scratched foil ({c1:.3f} vs {c2:.3f})')
    check(await bal(pg) == b0 - 100_000, f'{name}: reload charged nothing and paid nothing')
    rec2 = ((await store(pg)) or {}).get('tickets', {}).get(tid, {})
    check(len(rec2.get('revealed', [])) == rev1, f'{name}: revealed spots kept ({rev1})')
    await pg.screenshot(path=f'{OUT}/{name}_after_reload.png')

    # ---- scratch all -> settles once ----
    await press(pg, '[data-testid=sx-reveal-all]', mob)
    await pg.wait_for_selector('[data-testid=sx-result][data-settled="1"]', timeout=15000)
    prize = int(await pg.get_attribute('[data-testid=sx-result]', 'data-prize'))
    pays = [e for e in await entries(pg) if e['type'] == 'payout' and e['roundId'] == tid]
    check(len(pays) == 1 and int(pays[0]['amount']) == prize, f'{name}: fully revealed ticket paid once ({prize})')
    check(await bal(pg) == b0 - 100_000 + prize, f'{name}: balance = start - price + prize')
    check(len(await pending(pg)) == 0, f'{name}: round closed')
    await pg.wait_for_timeout(2500)
    await pg.screenshot(path=f'{OUT}/{name}_done.png')

    # ---- reload again: no double pay ----
    await pg.reload()
    await pg.wait_for_selector('[data-testid=sx-shop], [data-testid=sx-ticket-screen]', timeout=20000)
    await pg.wait_for_timeout(1000)
    check(await bal(pg) == b0 - 100_000 + prize and len([e for e in await entries(pg) if e['type'] == 'payout' and e['roundId'] == tid]) == 1, f'{name}: reload after payout pays nothing more')
    await press(pg, '[data-testid=sx-tab-mine]', mob)
    await pg.wait_for_selector('[data-testid=sx-mine]')
    row = pg.locator(f'[data-testid=sx-row][data-ticket="{tid}"]')
    check(await row.count() == 1 and await row.get_attribute('data-status') == 'settled', f'{name}: ticket listed in My Tickets as completed')
    played = await pg.text_content('[data-testid=sx-played]')
    check(played.strip() == '1', f'{name}: totals show 1 ticket played ({played})')
    await pg.screenshot(path=f'{OUT}/{name}_my_tickets.png')
    await press(pg, f'[data-testid=sx-row][data-ticket="{tid}"]', mob)
    await pg.wait_for_selector('[data-testid=sx-result]')
    check(await pg.locator('[data-testid=scratch-canvas]').count() == 0 and await bal(pg) == b0 - 100_000 + prize, f'{name}: reopened ticket shows its result without paying again')

    # ---- the other three tickets ----
    for theme, price in [('neon', 1_000_000), ('christmas', 5_000_000), ('treasure', 10_000_000)]:
        before = await bal(pg)
        await buy(pg, theme, mob)
        p = await pending(pg)
        rid = p[0]['roundId'] if p else ''
        check(len(p) == 1 and p[0]['stake'] == price, f'{name} {theme}: one held round of {price:,}')
        await press(pg, '[data-testid=sx-reveal-all]', mob)
        await pg.wait_for_selector('[data-testid=sx-result][data-settled="1"]', timeout=15000)
        pz = int(await pg.get_attribute('[data-testid=sx-result]', 'data-prize'))
        check(await bal(pg) == before - price + pz, f'{name} {theme}: settled exactly (prize {pz:,})')
        await pg.wait_for_timeout(1800)
        await pg.screenshot(path=f'{OUT}/{name}_{theme}.png')
    check(await pg.evaluate('window.__casino.verify()') == [], f'{name}: ledger verifies')
    await no_overflow(pg, f'{name} ticket')
    check(not errs, f'{name}: no page errors {errs[:3]}')

async def insufficient(b, hub):
    print('insufficient credits (new wallet of 50,000 RC, test build ?rcStart)')
    ctx, pg, errs = await ctx_page(b, 390, 844, True)
    await pg.goto(hub + f'?rcStart=50000#/play/{G}')
    await pg.wait_for_selector('[data-testid=sx-shop]', timeout=20000)
    check(await bal(pg) == 50_000, 'wallet starts at 50,000')
    dis = [await pg.locator(f'[data-testid=sx-play-{t}]').is_disabled() for t in ['lucky7s', 'neon', 'christmas', 'treasure']]
    check(all(dis), f'every ticket is disabled when the balance is below its price {dis}')
    check(len(await pending(pg)) == 0 and await bal(pg) == 50_000, 'nothing charged')
    await pg.screenshot(path=f'{OUT}/insufficient.png')
    await ctx.close()

async def flow_preview(b, url, name, w, h, mob, base):
    ctx, pg, errs = await ctx_page(b, w, h, mob)
    await pg.goto(base + '/arcade/casino/')
    await pg.wait_for_timeout(3000)
    live = await pg.evaluate('Object.fromEntries(Object.keys(localStorage).filter(k => k.startsWith("royale-casino:") && k !== "royale-casino:tabs").map(k => [k, localStorage.getItem(k)]))')
    await pg.goto(url)
    await pg.wait_for_selector('[data-testid=preview-banner]', timeout=30000)
    await pg.wait_for_timeout(800)
    await pg.screenshot(path=f'{OUT}/{name}_preview_lobby.png')
    # same browser profile: play the full flow in the preview, then check the live keys
    await flow_in(ctx, pg, errs, url, name, w, h, mob)
    after = await pg.evaluate('Object.fromEntries(Object.keys(localStorage).filter(k => k.startsWith("royale-casino:") && k !== "royale-casino:tabs").map(k => [k, localStorage.getItem(k)]))')
    check(after == live and any('wallet' in k for k in live), f'{name}: live casino wallet keys untouched by the preview ({list(live)[:3]}; the shared tab heartbeat key is excluded)')
    pk = await pg.evaluate('Object.keys(localStorage).filter(k => k.startsWith("royale-casino-scratchers-preview"))')
    check(any('wallet:v2' in k for k in pk) and any('scratchers:v1' in k for k in pk), f'{name}: preview wallet and tickets under their own keys {pk[:4]}')
    await ctx.close()

async def celebrations(b, hub):
    # test builds only: ?sxDraw fixes the prize-table draw, so each celebration level can be shown and checked
    print('celebrations (test build ?sxDraw)')
    cases = [('small', 0, 1), ('big', 3_200_000, 10), ('major', 3_402_000, 500), ('top', 3_402_800, 5000)]
    for mob, w, h in [(False, 1280, 800), (True, 390, 844)]:
        for tier, draw, x in cases:
            if mob and tier in ('small', 'big'): continue
            ctx, pg, errs = await ctx_page(b, w, h, mob)
            await pg.goto(hub + f'?sxDraw={draw}#/play/{G}')
            await pg.wait_for_selector('[data-testid=sx-shop]', timeout=20000)
            b0 = await bal(pg)
            await buy(pg, 'lucky7s', mob)
            await press(pg, '[data-testid=sx-reveal-all]', mob)
            await pg.wait_for_selector('[data-testid=celebration]', timeout=15000)
            got = await pg.get_attribute('[data-testid=celebration]', 'data-tier')
            await pg.wait_for_timeout(1300 if tier != 'small' else 500)
            tag = 'phone' if mob else 'desk'
            await pg.screenshot(path=f'{OUT}/celebrate_{tag}_{tier}.png')
            check(got == tier and await bal(pg) == b0 - 100_000 + 100_000 * x, f'{tag} {tier}: {x}x win shows the {tier} celebration and pays {100_000 * x:,}')
            await press(pg, '[data-testid=celebration-skip]', mob)
            await pg.wait_for_timeout(300)
            check(await pg.locator('[data-testid=celebration]').count() == 0, f'{tag} {tier}: celebration skippable')
            check(not errs, f'{tag} {tier}: no page errors {errs[:2]}')
            await ctx.close()
    # reduced motion: still banner, no particles
    ctx, pg, errs = await ctx_page(b, 1280, 800, False)
    await pg.goto(hub)
    await pg.evaluate('localStorage.setItem("royale-casino:settings:v1", JSON.stringify({sound:true,reducedMotion:true,fastMode:false}))')
    await pg.goto(hub + f'?sxDraw=3402800#/play/{G}')
    await pg.wait_for_selector('[data-testid=sx-shop]', timeout=20000)
    await buy(pg, 'lucky7s', False)
    await press(pg, '[data-testid=sx-reveal-all]', False)
    await pg.wait_for_selector('[data-testid=celebration]', timeout=15000)
    cls = await pg.get_attribute('[data-testid=celebration]', 'class')
    check('still' in cls and await pg.locator('.sx-cel-canvas').count() == 0, f'reduced motion: top prize shown as a still banner without particles ({cls})')
    await pg.screenshot(path=f'{OUT}/celebrate_reduced_motion.png')
    await ctx.close()

async def main():
    which = sys.argv[1:] or ['desk', 'phone']
    local = any(x in which for x in ['desk', 'phone', 'celebrate'])
    if local: start(PORT)
    hub = f'http://127.0.0.1:{PORT}/arcade/casino/'
    async with async_playwright() as p:
        kw = {}
        px = os.environ.get('HTTPS_PROXY') or os.environ.get('https_proxy')
        if 'preview' in which and px and '127.0.0.1' not in os.environ.get('BASE', ''):
            from urllib.parse import urlparse
            u = urlparse(px)
            kw['proxy'] = {'server': f'{u.scheme}://{u.hostname}:{u.port}', 'username': u.username or '', 'password': u.password or ''}
        b = await p.chromium.launch(**kw)
        if 'desk' in which: await flow(b, hub, 'desk', 1280, 800, False)
        if 'phone' in which:
            await flow(b, hub, 'phone', 390, 844, True)
            await insufficient(b, hub)
        if 'celebrate' in which or 'desk' in which: await celebrations(b, hub)
        if 'preview' in which:
            base = os.environ.get('BASE', 'https://orlandochaidez.com')
            url = base + os.environ.get('PREVIEW_PATH', '/arcade/scratchers-preview/')
            for name, w, h, mob in [('preview_desk', 1280, 800, False), ('preview_phone', 390, 844, True)]:
                await flow_preview(b, url, name, w, h, mob, base)
        await b.close()
    print('FAILURES:', len(fails)); [print('  -', f) for f in fails]
    sys.exit(1 if fails else 0)
asyncio.run(main())

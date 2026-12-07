# Playwright E2E for Royale Plinko inside the hub (tests/serve.py mimics GitHub Pages).
# Usage: python3 tests/e2e_plinko.py [desk] [phone] [preview]
#   desk/phone : against the local test build (dist-test) at http://127.0.0.1:PORT/arcade/casino/
#   preview    : against BASE (default https://orlandochaidez.com) + /arcade/casino-preview/ (production preview build)
import asyncio, sys, os, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from serve import start
from playwright.async_api import async_playwright

PORT = int(os.environ.get('PORT', '8932'))
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'shots', 'plinko')
os.makedirs(OUT, exist_ok=True)
fails = []
def check(c, m):
    print(('  ok   ' if c else '  FAIL ') + m, flush=True)
    if not c: fails.append(m)

async def ctx_page(b, w, h, mob):
    ctx = await b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if mob else 1, is_mobile=mob, has_touch=mob)
    pg = await ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(f'pageerror {e}'))
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'focus-without-user-activation' not in m.text else None)
    return ctx, pg, errs

BAL = 'BigInt(window.__casino.balanceExact())'
async def bal(pg): return int(await pg.evaluate('window.__casino.balanceExact()'))
async def pending(pg): return await pg.evaluate('window.__casino.pending().filter(p => p.gameId === "royale-plinko")')
async def plinko_entries(pg): return await pg.evaluate('window.__casino.entries().filter(e => e.gameId === "royale-plinko")')
async def press(pg, sel, mob):
    loc = pg.locator(sel).first
    if mob: await loc.tap()
    else: await loc.click()

async def open_plinko(pg, hub):
    await pg.goto(hub + '#/play/royale-plinko')
    await pg.wait_for_selector('[data-testid=pk-play]', timeout=20000)
    await pg.wait_for_timeout(400)

async def landed(pg, timeout=15000):
    await pg.wait_for_function('document.querySelector("[data-testid=plinko]").dataset.inflight === "0" && window.__casino.pending().filter(p => p.gameId === "royale-plinko").length === 0', timeout=timeout)

async def no_overflow(pg, label):
    sc = await pg.evaluate('({sw: document.documentElement.scrollWidth, cw: innerWidth, sh: document.documentElement.scrollHeight, ch: innerHeight, bw: document.body.scrollWidth})')
    check(sc['sw'] <= sc['cw'] + 1 and sc['bw'] <= sc['cw'] + 1 and sc['sh'] <= sc['ch'] + 1, f'{label}: no horizontal/vertical page overflow {sc}')
    root = await pg.evaluate('(()=>{const r=document.querySelector("[data-testid=plinko]"); return [r.scrollWidth, r.clientWidth, r.scrollHeight, r.clientHeight]})()')
    check(root[0] <= root[1] + 1 and root[2] <= root[3] + 1, f'{label}: game fits its screen {root}')

async def single_drop(pg, mob, label):
    b0 = await bal(pg)
    await pg.fill('[data-testid=pk-bet]', '1000000'); await pg.locator('[data-testid=pk-bet]').blur()
    await press(pg, '[data-testid=pk-play]', mob)
    await pg.wait_for_function('window.__casino.pending().some(p => p.gameId === "royale-plinko")', timeout=5000)
    p = await pending(pg)
    check(len(p) == 1 and p[0]['stake'] == 1_000_000, f'{label}: round reserved and stored as pending before it lands ({p and p[0]["roundId"][:12]})')
    meta = p[0]['meta'] if p else {}
    check(isinstance(meta.get('path'), str) and len(meta['path']) == meta.get('rows'), f'{label}: pending round carries its predetermined path {meta.get("path")}')
    check(await bal(pg) == b0 - 1_000_000, f'{label}: stake taken at drop time')
    infl = await pg.get_attribute('[data-testid=plinko]', 'data-inflight')
    check(infl == '1', f'{label}: ball in flight (data-inflight={infl})')
    await landed(pg)
    rid = p[0]['roundId']
    e = [x for x in await plinko_entries(pg) if x['roundId'] == rid]
    check(sorted(x['type'] for x in e) == ['bet', 'payout'], f'{label}: ledger has exactly one bet and one payout for the round')
    pay = next((x['amount'] for x in e if x['type'] == 'payout'), None)
    check(await bal(pg) == b0 - 1_000_000 + int(pay), f'{label}: balance = start - stake + payout ({pay})')
    check(await pg.evaluate('window.__casino.verify()') == [], f'{label}: ledger verifies')
    drops = await pg.text_content('[data-testid=pk-stat-drops]') if await pg.locator('[data-testid=pk-stat-drops]').count() else None
    return rid, meta, int(pay)

async def desk(b, hub):
    print('desk 1280x800')
    ctx, pg, errs = await ctx_page(b, 1280, 800, False)
    await pg.goto(hub)
    await pg.wait_for_selector('[data-testid=card-royale-plinko]', timeout=15000)
    check(await pg.locator('[data-testid=card-royale-plinko] .cz-card-plinko').count() == 1, 'lobby: Royale Plinko card with its own art')
    check(await pg.locator('[data-testid=card-royale-roulette]').count() == 1 and await pg.locator('[data-testid=card-dragon-fortune]').count() == 1 and await pg.locator('[data-testid=card-sirena-bonita]').count() == 1, 'lobby: Roulette, Dragon Fortune and Sirena Bonita cards still there')
    await pg.locator('[data-testid=card-royale-plinko]').scroll_into_view_if_needed()
    await pg.screenshot(path=f'{OUT}/desk_lobby.png')
    await pg.click('[data-testid=card-royale-plinko]')
    await pg.wait_for_selector('[data-testid=pk-play]', timeout=20000)
    hb = await pg.get_attribute('[data-testid=pk-balance]', 'data-value')
    check(int(hb) == await bal(pg), f'plinko shows the shared wallet balance {hb}')
    await no_overflow(pg, 'desk plinko')
    rid, meta, pay = await single_drop(pg, False, 'desk single ball')
    # help panel: table + RTP for the current config
    await pg.click('[data-testid=pk-help]')
    rtp = await pg.text_content('[data-testid=pk-rtp]')
    rows = await pg.locator('[data-testid=pk-help-panel] tbody tr').count()
    check(rtp.endswith('%') and 97.5 < float(rtp[:-1]) < 98.5 and rows == 13, f'help: RTP {rtp} and 13 buckets for 12 rows')
    await pg.screenshot(path=f'{OUT}/desk_help.png')
    await pg.keyboard.press('Escape'); await pg.mouse.click(5, 790)
    # multi-ball: 5 balls at once, each its own round
    await pg.select_option('[data-testid=pk-rows]', '16'); await pg.select_option('[data-testid=pk-risk]', 'high')
    b0 = await bal(pg)
    for i in range(5):
        await pg.click('[data-testid=pk-play]'); await pg.wait_for_timeout(60)
    await pg.wait_for_timeout(700)
    p = await pending(pg)
    check(len(p) == 5 and len({x['roundId'] for x in p}) == 5, f'multi-ball: 5 balls in flight, 5 distinct reserved rounds ({len(p)})')
    check(await bal(pg) == b0 - 5_000_000, 'multi-ball: 5 stakes taken')
    await pg.screenshot(path=f'{OUT}/desk_multiball.png')
    check(await pg.locator('[data-testid=pk-rows]').is_disabled(), 'rows locked while balls are in the air')
    await landed(pg, 20000)
    ids = {x['roundId'] for x in p}
    e = [x for x in await plinko_entries(pg) if x['roundId'] in ids]
    paid = sum(x['amount'] for x in e if x['type'] == 'payout')
    check(len([x for x in e if x['type'] == 'bet']) == 5 and len([x for x in e if x['type'] == 'payout']) == 5, 'multi-ball: 5 bets, 5 payouts, none twice')
    check(await bal(pg) == b0 - 5_000_000 + paid, 'multi-ball: balance exact')
    await pg.screenshot(path=f'{OUT}/desk_after_multiball.png')
    # cap: a 6th press while 5 are in the air is refused
    await pg.select_option('[data-testid=pk-rows]', '12'); await pg.select_option('[data-testid=pk-risk]', 'medium')
    await pg.click('[data-testid=pk-settings]'); await pg.select_option('[data-testid=pk-maxballs]', '2'); await pg.click('[data-testid=pk-settings]')
    for i in range(4):
        await pg.click('[data-testid=pk-play]'); await pg.wait_for_timeout(40)
    await pg.wait_for_timeout(500)
    check(len(await pending(pg)) <= 2, f'cap of 2 balls in flight respected ({len(await pending(pg))})')
    await landed(pg)
    await pg.click('[data-testid=pk-settings]'); await pg.select_option('[data-testid=pk-maxballs]', '5'); await pg.click('[data-testid=pk-settings]')
    # auto: 6 rounds, fast
    n0 = len([x for x in await plinko_entries(pg) if x['type'] == 'bet'])
    await pg.click('[data-testid=pk-mode-auto]')
    await pg.fill('[data-testid=pk-auto-rounds]', '6'); await pg.check('[data-testid=pk-auto-fast]')
    await pg.click('[data-testid=pk-play]')
    await pg.wait_for_function('document.querySelector("[data-testid=plinko]").dataset.auto === "1"', timeout=3000)
    await pg.wait_for_timeout(500)
    await pg.screenshot(path=f'{OUT}/desk_auto_running.png')
    await pg.wait_for_function('document.querySelector("[data-testid=plinko]").dataset.auto === "0"', timeout=30000)
    await landed(pg)
    n1 = len([x for x in await plinko_entries(pg) if x['type'] == 'bet'])
    check(n1 - n0 == 6, f'auto: exactly 6 balls for 6 rounds ({n1 - n0})')
    # auto until stopped, then Stop
    await pg.fill('[data-testid=pk-auto-rounds]', '0')
    await pg.click('[data-testid=pk-play]')
    await pg.wait_for_timeout(1500)
    await pg.click('[data-testid=pk-play]')  # Stop
    t_stop = len([x for x in await plinko_entries(pg) if x['type'] == 'bet'])
    await landed(pg)
    await pg.wait_for_timeout(1200)
    n2 = len([x for x in await plinko_entries(pg) if x['type'] == 'bet'])
    check(n2 - t_stop <= 1 and n2 > n1, f'auto: Stop halts new drops ({n2 - n1} dropped, {n2 - t_stop} after Stop)')
    check(await pg.evaluate('window.__casino.verify()') == [], 'ledger verifies after auto')
    # stop on loss with a tiny limit stops quickly
    await pg.fill('[data-testid=pk-auto-loss]', '2500000'); await pg.fill('[data-testid=pk-bet]', '1000000')
    n3 = len([x for x in await plinko_entries(pg) if x['type'] == 'bet'])
    await pg.click('[data-testid=pk-play]')
    await pg.wait_for_function('document.querySelector("[data-testid=plinko]").dataset.auto === "0"', timeout=60000)
    await landed(pg)
    st = await pg.text_content('[data-testid=pk-auto-status]')
    n4 = len([x for x in await plinko_entries(pg) if x['type'] == 'bet'])
    check(n4 > n3, f'auto with stop-on-loss 2.5M ran and stopped by itself: {st}')
    await pg.fill('[data-testid=pk-auto-loss]', '')
    await pg.click('[data-testid=pk-mode-manual]')
    # stats panel numbers match the ledger for this session
    drops = int((await pg.text_content('[data-testid=pk-stat-drops]')).replace(',', ''))
    allp = await plinko_entries(pg)
    check(drops == len([x for x in allp if x['type'] == 'bet']), f'stats: balls dropped {drops} = ledger bets')
    wag = int(await pg.get_attribute('[data-testid=pk-stat-wagered]', 'data-value'))
    check(wag == sum(x['amount'] for x in allp if x['type'] == 'bet'), 'stats: total wagered = ledger')
    await pg.screenshot(path=f'{OUT}/desk_stats.png')
    # leaving mid-drop settles the ball once
    await pg.click('[data-testid=pk-play]')
    await pg.wait_for_function('window.__casino.pending().some(p => p.gameId === "royale-plinko")', timeout=5000)
    p = await pending(pg)
    await pg.click('[data-testid=pk-exit]')
    await pg.wait_for_selector('[data-testid=game-grid]', timeout=5000)
    await pg.wait_for_function('window.__casino.pending().length === 0', timeout=5000)
    e = [x for x in await plinko_entries(pg) if x['roundId'] == p[0]['roundId']]
    check(sorted(x['type'] for x in e) == ['bet', 'payout'], 'leaving mid-drop: the round settles exactly once')
    # refresh mid-drop
    await pg.goto(hub + '#/play/royale-plinko'); await pg.wait_for_selector('[data-testid=pk-play]')
    b0 = await bal(pg)
    await pg.click('[data-testid=pk-play]')
    await pg.wait_for_function('window.__casino.pending().some(p => p.gameId === "royale-plinko")', timeout=5000)
    p = await pending(pg)
    await pg.reload()
    await pg.wait_for_selector('[data-testid=pk-play]', timeout=20000)
    await pg.wait_for_function('window.__casino.pending().length === 0', timeout=8000)
    e = [x for x in await plinko_entries(pg) if x['roundId'] == p[0]['roundId']]
    pay = sum(x['amount'] for x in e if x['type'] == 'payout')
    check(sorted(x['type'] for x in e) == ['bet', 'payout'], 'refresh mid-drop: the pending round is settled once on reload')
    check(await bal(pg) == b0 - p[0]['stake'] + pay, 'refresh mid-drop: no coins lost or duplicated')
    try:
        await pg.wait_for_selector('[data-testid=pk-msg]', timeout=4000)
        m = await pg.text_content('[data-testid=pk-msg]')
    except Exception:
        m = ''
    check('interrupted' in m, f'refresh mid-drop: player is told ({m!r})')
    await pg.reload(); await pg.wait_for_selector('[data-testid=pk-play]'); await pg.wait_for_timeout(800)
    e2 = [x for x in await plinko_entries(pg) if x['roundId'] == p[0]['roundId']]
    check(len(e2) == 2, 'second reload pays nothing more')
    # insufficient credits
    await pg.fill('[data-testid=pk-bet]', '100000000'); await pg.press('[data-testid=pk-bet]', 'Enter')
    await pg.evaluate('''async () => { const w = window.__casino.wallet; while (w.balance > 60000000n) { const need = w.balance - 50000000n > 100000000n ? 100000000n : w.balance - 50000000n; const id = 'plk-drain-' + crypto.randomUUID(); const m = {v:1, rows:8, risk:'high', path:'00001111', stake: need.toString()}; const r = await w.reserve('royale-plinko', {roundId:id, stake:need, meta:m}); if (!r.ok) return r.reason; const pay = (need * 3000n) / 10000n; await w.settle('royale-plinko', id, pay); } return 'ok' }''')
    b0 = await bal(pg)
    check(await pg.input_value('[data-testid=pk-bet]') == '100000000', 'bet stays at 100M after the balance drops')
    await pg.click('[data-testid=pk-play]')
    await pg.wait_for_selector('[data-testid=pk-msg]', timeout=3000)
    m = await pg.text_content('[data-testid=pk-msg]')
    check(('Not enough' in m) and await bal(pg) == b0 and len(await pending(pg)) == 0, f'insufficient credits: clear message, nothing charged ({m!r}, balance {b0})')
    await pg.screenshot(path=f'{OUT}/desk_insufficient.png')
    check(await pg.locator('[data-testid=pk-msg-refill]').count() == 1, 'insufficient: free refill offered (balance below the refill line)')
    # roulette still works natively
    await pg.goto(hub + '#/play/royale-roulette')
    await pg.wait_for_selector('[data-testid=native-game][data-game=royale-roulette] [data-testid=play]', timeout=20000)
    check(True, 'Royale Roulette still opens natively')
    check(not errs, f'no page errors {errs[:3]}')
    await ctx.close()

async def phone(b, hub, w=390, h=844, name='iphone'):
    print(f'{name} {w}x{h}')
    ctx, pg, errs = await ctx_page(b, w, h, True)
    await pg.goto(hub)
    await pg.wait_for_selector('[data-testid=card-royale-plinko]', timeout=15000)
    await pg.locator('[data-testid=card-royale-plinko]').scroll_into_view_if_needed()
    await pg.screenshot(path=f'{OUT}/{name}_lobby.png')
    await pg.locator('[data-testid=card-royale-plinko]').tap()
    await pg.wait_for_selector('[data-testid=pk-play]', timeout=20000)
    await no_overflow(pg, f'{name} plinko')
    bb = await pg.locator('[data-testid=pk-play]').bounding_box()
    check(bb and bb['y'] + bb['height'] <= h and bb['height'] >= 44, f'{name}: PLAY fully on screen near the bottom, thumb-sized {bb}')
    cv = await pg.locator('[data-testid=pk-canvas]').bounding_box()
    check(cv['height'] >= h * 0.35, f'{name}: board is the dominant element ({cv["height"]:.0f}px tall)')
    await single_drop(pg, True, f'{name} single ball')
    more = await pg.locator('[data-testid=pk-more]').is_visible()
    if more: await pg.locator('[data-testid=pk-more]').tap()
    await pg.select_option('[data-testid=pk-rows]', '16'); await pg.select_option('[data-testid=pk-risk]', 'high')
    if more: await pg.locator('[data-testid=pk-more]').tap()
    for i in range(3):
        await pg.locator('[data-testid=pk-play]').tap(); await pg.wait_for_timeout(120)
    await pg.wait_for_timeout(900)
    await pg.screenshot(path=f'{OUT}/{name}_16rows_flight.png')
    await landed(pg, 20000)
    await pg.wait_for_timeout(300)
    await pg.screenshot(path=f'{OUT}/{name}_16rows_after.png')
    await no_overflow(pg, f'{name} after drops')
    check(not errs, f'{name}: no page errors {errs[:3]}')
    await ctx.close()

async def preview(b):
    base = os.environ.get('BASE', 'https://orlandochaidez.com')
    hub = base + '/arcade/casino-preview/'
    print('preview', hub)
    for (w, h, mob, name) in [(1280, 800, False, 'live_desk'), (390, 844, True, 'live_iphone')]:
        ctx, pg, errs = await ctx_page(b, w, h, mob)
        # a live player with an existing wallet on the same site: the preview must not touch it
        await pg.goto(base + '/arcade/casino/')
        await pg.wait_for_timeout(2500)
        live_keys = await pg.evaluate('Object.fromEntries(Object.keys(localStorage).filter(k => k.startsWith("royale-casino:wallet")).map(k => [k, localStorage.getItem(k)]))')
        await pg.goto(hub)
        await pg.wait_for_selector('[data-testid=preview-banner]', timeout=20000)
        await pg.wait_for_selector('[data-testid=card-royale-plinko]')
        await pg.screenshot(path=f'{OUT}/{name}_lobby.png')
        await open_plinko(pg, hub)
        check(await bal(pg) == 5_000_000_000, f'{name}: preview starts its own 5B RC test wallet')
        await single_drop(pg, mob, f'{name} preview single ball')
        for i in range(3):
            await press(pg, '[data-testid=pk-play]', mob); await pg.wait_for_timeout(150)
        await pg.wait_for_timeout(900)
        await pg.screenshot(path=f'{OUT}/{name}_plinko.png')
        await landed(pg, 20000)
        await no_overflow(pg, f'{name} preview')
        after = await pg.evaluate('Object.fromEntries(Object.keys(localStorage).filter(k => k.startsWith("royale-casino:wallet")).map(k => [k, localStorage.getItem(k)]))')
        check(after == live_keys and len(live_keys) >= 1, f'{name}: live wallet keys untouched by the preview ({list(live_keys)})')
        pk = await pg.evaluate('Object.keys(localStorage).filter(k => k.startsWith("royale-casino-preview"))')
        check(any('wallet:v2' in k for k in pk), f'{name}: preview wallet lives under its own keys {pk[:4]}')
        check(not errs, f'{name}: no page errors {errs[:3]}')
        await ctx.close()

async def main():
    which = sys.argv[1:] or ['desk', 'phone']
    if 'desk' in which or 'phone' in which: start(PORT)
    hub = f'http://127.0.0.1:{PORT}/arcade/casino/'
    async with async_playwright() as p:
        kw = {}
        px = os.environ.get('HTTPS_PROXY') or os.environ.get('https_proxy')
        if 'preview' in which and px and '127.0.0.1' not in os.environ.get('BASE', ''):  # sandbox egress goes through an authenticating proxy
            from urllib.parse import urlparse
            u = urlparse(px)
            kw['proxy'] = {'server': f'{u.scheme}://{u.hostname}:{u.port}', 'username': u.username or '', 'password': u.password or ''}
        b = await p.chromium.launch(**kw)
        if 'desk' in which: await desk(b, hub)
        if 'phone' in which:
            await phone(b, hub)
            await phone(b, hub, 844, 390, 'landscape')
            await phone(b, hub, 360, 740, 'a360')
        if 'preview' in which: await preview(b)
        await b.close()
    print('FAILURES:', len(fails)); [print('  -', f) for f in fails]
    sys.exit(1 if fails else 0)
asyncio.run(main())

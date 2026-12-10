# Smoke test of Royale Coin Dozer in the DEPLOYED hub (or any hub URL): read-only toward the site, plays in a fresh
# browser profile. Checks: lobby lists every game; a drop is charged by the wallet; a tray win is credited at once
# (a `col:` payout, no drop needed) exactly once, and survives a reload with no double pay; Roulette and Plinko open.
# Usage: python3 tests/e2e_dozer_live.py desk|phone [URL]     SHOTS=<dir> for screenshots
import asyncio, sys, os, json, time
from playwright.async_api import async_playwright

VIEW = sys.argv[1] if len(sys.argv) > 1 else 'desk'
URL = sys.argv[2] if len(sys.argv) > 2 else 'https://orlandochaidez.com/arcade/casino/'
SHOTS = os.environ.get('SHOTS', os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'shots', 'dozer-live'))
os.makedirs(SHOTS, exist_ok=True)
W, H, MOB = {'desk': (1280, 800, False), 'phone': (390, 844, True)}[VIEW]
GAMES = ['royale-roulette', 'royale-plinko', 'royale-coin-dozer', 'dragon-fortune', 'sirena-bonita']
fails = []
def check(c, m):
    print(('  ok   ' if c else '  FAIL ') + m, flush=True)
    if not c: fails.append(m)

WALLET_JS = '''(()=>{const k=Object.keys(localStorage).find(k=>k==="royale-casino:wallet:v2")||"royale-casino:wallet:v1";
  const s=JSON.parse(localStorage.getItem(k)||"null"); return s && {key:k, collections:s.collections||null}})()'''

async def entries(pg):
    return await pg.evaluate('window.__casino.entries()')

SNAP = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'dozer-near-collect-snapshot.json')

async def seed_machine(pg):
    # Headless software GL runs the physics at ~6 steps/s, so a brand-new machine takes many minutes to push a coin
    # off. For the test profile only, start from a saved machine whose front row is about to fall (made in Node from
    # the same engine). No wallet data is touched: the wallet still prices and pays every collection itself.
    snap = open(SNAP).read()
    await pg.evaluate('([s]) => { localStorage.setItem("royale-casino:coin-dozer:machine", s); localStorage.setItem("royale-casino:coin-dozer:prefs", JSON.stringify({quality: "low", camera: "classic"})); }', [snap])

async def open_dozer(pg):
    await pg.goto(URL + '#/play/royale-coin-dozer', timeout=90000)
    await pg.wait_for_selector('[data-testid=coin-dozer]', timeout=60000)
    await pg.wait_for_selector('[data-testid=dozer-loading]', state='detached', timeout=120000)
    await pg.wait_for_timeout(1500)

async def drop(pg):
    btn = pg.locator('[data-testid=dozer-drop]')
    if MOB: await btn.tap()
    else: await btn.click()

async def main():
    kw = {}
    px = os.environ.get('HTTPS_PROXY') or os.environ.get('https_proxy')
    if px and '127.0.0.1' not in URL:
        from urllib.parse import urlparse
        u = urlparse(px)
        kw['proxy'] = {'server': f'{u.scheme}://{u.hostname}:{u.port}', 'username': u.username or '', 'password': u.password or ''}
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'], **kw)
        ctx = await b.new_context(viewport={'width': W, 'height': H}, device_scale_factor=2 if MOB else 1, is_mobile=MOB, has_touch=MOB, ignore_https_errors=True)
        pg = await ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(f'pageerror {e}'))
        pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        # lobby
        await pg.goto(URL, timeout=90000)
        await pg.wait_for_selector('[data-testid=game-grid]', timeout=60000)
        await pg.wait_for_timeout(1500)
        await pg.screenshot(path=f'{SHOTS}/{VIEW}-lobby.png')
        cards = await pg.evaluate('[...document.querySelectorAll("[data-testid^=card-]")].map(e=>e.dataset.testid.slice(5))')
        check(all(g in cards for g in GAMES), f'lobby shows every game incl. Coin Dozer {cards}')
        check(await pg.evaluate('window.__casino.wallet === undefined'), 'production build: no wallet handle')
        # dozer: a drop is charged
        await seed_machine(pg)
        await open_dozer(pg)
        await pg.screenshot(path=f'{SHOTS}/{VIEW}-dozer.png')
        b0 = int(await pg.evaluate('window.__casino.balanceExact()'))
        await drop(pg)
        await pg.wait_for_timeout(1500)
        es = await entries(pg)
        bets = [e for e in es if e['gameId'] == 'royale-coin-dozer' and e['type'] == 'bet' and not e['roundId'].startswith('col:')]
        check(len(bets) == 1 and int(bets[0]['amount']) == 100000, f'one drop charged 100K RC ({len(bets)} bets)')
        # no more drops: a coin reaching the tray is credited by the wallet on its own (a col: payout)
        t0 = time.time(); col = []
        while time.time() - t0 < 180 and not col:
            await pg.wait_for_timeout(1000)
            col = [e for e in await entries(pg) if e['type'] == 'payout' and e['roundId'].startswith('col:')]
        check(len(col) > 0, f'a tray win was credited instantly without another drop ({time.time()-t0:.0f}s after the drop; ~6 physics steps/s headless)')
        # stop dropping: wins that land now are credited without another drop
        n_bets = len([e for e in await entries(pg) if e['type'] == 'bet' and not e['roundId'].startswith('col:')])
        await pg.wait_for_timeout(8000)
        es = await entries(pg)
        n_bets2 = len([e for e in es if e['type'] == 'bet' and not e['roundId'].startswith('col:')])
        col2 = [e for e in es if e['type'] == 'payout' and e['roundId'].startswith('col:')]
        check(n_bets2 == n_bets, f'no drops while idle ({n_bets} -> {n_bets2}); col payouts {len(col)} -> {len(col2)} (paid without a drop)')
        tray = await pg.evaluate('JSON.parse(localStorage.getItem("royale-casino:coin-dozer:ledger")||"{}").tray?.length ?? -1')
        check(tray == 0, f'tray empty once paid ({tray})')
        check(await pg.evaluate('window.__casino.verify()') == [] and await pg.evaluate('window.__casino.pending()') == [], 'ledger verifies, no open rounds')
        await pg.screenshot(path=f'{SHOTS}/{VIEW}-dozer-played.png')
        w = await pg.evaluate(WALLET_JS)
        settled = (w.get('collections') or {}).get('settled', [])
        check(len(settled) == len(set(settled)) and len(settled) > 0, f'{len(settled)} collection ids paid, none twice')
        snap = await pg.evaluate('({b: window.__casino.balanceExact(), e: window.__casino.entries()})')
        bal = int(snap['b'])
        col_ids = {e['roundId'] for e in snap['e'] if e['type'] == 'payout' and e['roundId'].startswith('col:')}
        # reload: nothing paid again
        await pg.reload()
        await pg.wait_for_selector('[data-testid=coin-dozer]', timeout=60000)
        await pg.wait_for_selector('[data-testid=dozer-loading]', state='detached', timeout=120000)
        bal_r = int(await pg.evaluate('window.__casino.balanceExact()'))
        es = await entries(pg)
        new_col = [e for e in es if e['type'] == 'payout' and e['roundId'].startswith('col:') and e['roundId'] not in col_ids]
        w2 = await pg.evaluate(WALLET_JS)
        settled2 = (w2.get('collections') or {}).get('settled', [])
        check(len(settled2) == len(set(settled2)) and set(settled) <= set(settled2), f'after reload: paid ids still unique ({len(settled)} -> {len(settled2)})')
        # balance may only have grown by new collections that landed after the reload (new ids), never by old ones again
        grown = sum(int(e['amount']) for e in new_col)
        check(bal_r == bal + grown, f'after reload: balance {bal} -> {bal_r} = +{grown} from {len(new_col)} new tray wins only')
        check(await pg.evaluate('window.__casino.verify()') == [], 'after reload: ledger verifies')
        # roulette and plinko still open
        for gid, sel in [('royale-roulette', '[data-testid=native-game] [data-testid=play]'), ('royale-plinko', '[data-testid=native-game]')]:
            await pg.goto(URL + '#/', timeout=60000)
            await pg.wait_for_selector('[data-testid=game-grid]', timeout=30000)
            await pg.locator(f'[data-testid=card-{gid}]').first.click()
            try:
                await pg.wait_for_selector(sel, timeout=45000)
                await pg.wait_for_timeout(2000)
                await pg.screenshot(path=f'{SHOTS}/{VIEW}-{gid}.png')
                check(True, f'{gid} opens')
            except Exception as e:
                check(False, f'{gid} opens: {str(e)[:120]}')
        real = [e for e in errs if 'AudioContext' not in e and 'focus-without-user-activation' not in e]
        check(not real, f'no page errors {real[:3]}')
        print('balance', b0, '->', bal, '->', bal_r)
        await b.close()
    print('FAILURES:', len(fails)); [print('  -', f) for f in fails]
    sys.exit(1 if fails else 0)
asyncio.run(main())

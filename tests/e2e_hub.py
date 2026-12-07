# Playwright E2E for the built hub, served next to the site clone (tests/serve.py, mimics GitHub Pages).
# Usage: python3 tests/e2e_hub.py desk|deskslots|iphone|se|a360|a412|settlefail|rc|saves_df|saves_sb|saves_standalone|live
#   rc   : Royale Coins: migration off/opt-in/auto+grant/rollback, 1.5T and 20B display, hover/tap exact balance
#   desk : full feature pass at 1280x800
#   iphone/se/a360/a412 : layout, menu, roulette round, both slots render
#   live : smoke test of the deployed hub at https://orlandochaidez.com/arcade/casino/ (production build)
import asyncio, sys, io, os, json, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from serve import start
from playwright.async_api import async_playwright
from PIL import Image, ImageStat

PORT = int(os.environ.get('PORT', '8910'))
BASE = os.environ.get('BASE', f'http://127.0.0.1:{PORT}')
HUB = BASE + '/arcade/casino/'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'shots')
os.makedirs(OUT, exist_ok=True)
# Royale Coins: hub roulette chips start at 10K (presets 10K-100M), so every amount below is the old one x U.
U = 100
START = 5_000_000_000
# Lose `need` RC in valid roulette rounds (<=1B per round, <=100M per spot) through the wallet's real bet path.
DRAIN_JS = '''async (target) => { const w = window.__casino.wallet; const T = BigInt(target);
  for (let g = 0; g < 40 && w.balance > T; g++) { let need = w.balance - T; if (need > 1000000000n) need = 1000000000n;
    const bets = {}; let i = 1; let left = need;
    while (left > 0n) { const v = left > 100000000n ? 100000000n : left; bets['n:' + i] = Number(v); left -= v; i++; }
    const id = crypto.randomUUID(); const r = await w.reserve('royale-roulette', {roundId: id, stake: need, meta: {result: 0, bets}});
    if (!r.ok) return 'refused ' + r.reason; await w.settle('royale-roulette', id, 0); }
  return w.balance.toString(); }'''
def rc_compact(v):
    units = [(10**15, 'Qa'), (10**12, 'T'), (10**9, 'B'), (10**6, 'M'), (10**3, 'K')]
    for u, sfx in units:
        if v >= u:
            t = v * 10 // u
            return f'{t // 10:,}' + (f'.{t % 10}' if t % 10 else '') + sfx
    return str(v)

fails = []
def check(c, m):
    print(('  ok   ' if c else '  FAIL ') + m, flush=True)
    if not c: fails.append(m)

def stddev(png):
    return ImageStat.Stat(Image.open(io.BytesIO(png)).convert('L')).stddev[0]

async def bal(pg): return await pg.evaluate('window.__casino.balance()')
async def entries(pg): return await pg.evaluate('window.__casino.entries()')

async def no_overflow(pg, label):
    sc = await pg.evaluate('({sh: document.documentElement.scrollHeight, ch: innerHeight, sw: document.documentElement.scrollWidth, cw: innerWidth, bs: document.body.scrollWidth})')
    check(sc['sh'] <= sc['ch'] + 1 and sc['sw'] <= sc['cw'] + 1 and sc['bs'] <= sc['cw'] + 1, f'{label}: no page overflow {sc}')
    inner = await pg.evaluate('(()=>{const s=document.querySelector("[data-testid=hub-scroll]"); return s? [s.scrollWidth, s.clientWidth]: null})()')
    if inner: check(inner[0] <= inner[1] + 1, f'{label}: no sideways scroll in the lobby {inner}')

async def new_ctx(b, w, h, mob):
    ctx = await b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if mob else 1, is_mobile=mob, has_touch=mob)
    pg = await ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(f'pageerror {e}'))
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'focus-without-user-activation' not in m.text else None)
    return ctx, pg, errs

async def tap(pg, sel, mob):
    loc = pg.locator(sel).first
    if mob: await loc.tap()
    else: await loc.click()

async def roulette_round(pg, mob, bets, chip, expect_return):
    """Place bets through the roulette UI inside the hub and play one forced round."""
    await pg.wait_for_selector('[data-testid=native-game] [data-testid=play]', timeout=20000)
    await pg.wait_for_function('window.__RR && window.__RR.state', timeout=20000)
    b0 = await bal(pg)
    await tap(pg, f'[data-chip="{chip}"]', mob)
    for bid in bets:
        loc = pg.locator(f'[data-bet="{bid}"]').first
        await loc.scroll_into_view_if_needed()
        await tap(pg, f'[data-bet="{bid}"]', mob)
    stake = chip * len(bets)
    check((await pg.evaluate('window.__RR.state().total')) == stake, f'roulette table total {stake}')
    await tap(pg, '[data-testid=play]', mob)
    await pg.wait_for_function('window.__casino.pending().length === 1', timeout=5000)
    check(await bal(pg) == b0 - stake and await pg.evaluate('window.__RR.isSpinning()'), 'hub wallet debited before the result shows')
    p = await pg.evaluate('window.__casino.pending()')
    check(len(p) == 1 and p[0]['stake'] == stake and p[0]['gameId'] == 'royale-roulette', f'round persisted as pending in the shared wallet {p and p[0]["roundId"][:8]}')
    await pg.wait_for_function('!window.__RR.isSpinning() && window.__RR.state().phase === "idle"', timeout=30000)
    await pg.wait_for_timeout(200)
    st = await pg.evaluate('window.__RR.state()')
    check(st['last']['totalReturn'] == expect_return, f'roulette return {st["last"]["totalReturn"]} == {expect_return}')
    check(await bal(pg) == b0 - stake + expect_return, f'hub wallet {await bal(pg)} == {b0 - stake + expect_return}')
    check(st['balance'] == await bal(pg), 'roulette shows the shared wallet balance')
    e = await entries(pg)
    rid = p[0]['roundId']
    mine = [x for x in e if x['roundId'] == rid]
    check(sorted(x['type'] for x in mine) == ['bet', 'payout'] and len(mine) == 2, f'ledger: one bet + one payout for round {rid[:8]}')
    check(await pg.evaluate('window.__casino.verify()') == [], 'ledger integrity check passes')
    return rid

async def slot(pg, gid, mob, name, shoot=True):
    await pg.wait_for_selector(f'[data-testid=embedded-game][data-game="{gid}"]', timeout=10000)
    try:
        await pg.wait_for_selector(f'[data-testid=embedded-game][data-game="{gid}"][data-phase=ready]', timeout=25000)
        check(True, f'{gid}: frame loaded')
    except Exception:
        ph = await pg.get_attribute('[data-testid=embedded-game]', 'data-phase')
        check(False, f'{gid}: frame loaded (phase {ph})')
        return
    sb = await pg.get_attribute('[data-testid=game-frame]', 'sandbox')
    check('allow-same-origin' not in sb and 'allow-scripts' in sb, f'{gid}: sandbox "{sb}"')
    await pg.wait_for_timeout(6000)  # Phaser boot + asset load
    fr = pg.locator('[data-testid=game-frame]')
    png1 = await fr.screenshot()
    sd = stddev(png1)
    check(sd > 25, f'{gid}: game actually renders inside the frame (pixel stddev {sd:.0f})')
    paths = {'dragon-fortune': ('/arcade/casino/slots/dragon-fortune/', '/arcade/lucky-lights-slots/'), 'sirena-bonita': ('/arcade/casino/slots/sirena-bonita/', '/arcade/sirena-bonita-slots/')}[gid]
    frame = [f for f in pg.frames if f != pg.main_frame and any(x in f.url for x in paths)]
    check(len(frame) == 1, f'{gid}: frame found')
    if frame:
        cv = await frame[0].evaluate('(()=>{const c=document.querySelector("canvas"); return c ? [c.width, c.height] : null})()')
        check(cv is not None, f'{gid}: Phaser canvas present {cv}')
        ls = await frame[0].evaluate('(()=>{let w; try{w = localStorage.getItem("royale-casino:wallet:v1")}catch(e){w = e.name} let ss; try{sessionStorage.length; ss="readable"}catch(e){ss=e.name} return [w, ss, self.origin]})()')
        check(ls[0] in (None, 'SecurityError') and ls[1] == 'SecurityError' and ls[2] == 'null', f'{gid}: frame cannot read hub storage (wallet key {ls[0]}, sessionStorage {ls[1]}, origin {ls[2]})')
        par = await frame[0].evaluate('(()=>{try{return parent.document.title}catch(e){return e.name}})()')
        check(par == 'SecurityError', f'{gid}: frame cannot reach the hub page ({par})')
        # Rejected messages: the frame tries to credit the hub wallet
        SS = '(window.__casino.slotSaves ? window.__casino.slotSaves() : {accepted: 0, rejected: 0})'
        b0 = await bal(pg); n0 = await pg.evaluate('window.__casino.ignoredMessages()'); s0 = await pg.evaluate(SS)
        await frame[0].evaluate('''for (const m of [{type:"payout", amount:1e9}, {type:"settle", roundId:"x", payout:1e9}, {t:"changed"}, {wallet:{balance:1e12}}, "credit 1000000"]) parent.postMessage(m, "*")''')
        await pg.wait_for_timeout(300)
        n1 = await pg.evaluate('window.__casino.ignoredMessages()'); s1 = await pg.evaluate(SS)
        own_saves = s1['accepted'] - s0['accepted']  # the game's own save messages that may land in the same window
        check(n1 - n0 - own_saves == 5 and await bal(pg) == b0, f'{gid}: 5 wallet messages from the frame received and ignored (balance unchanged; {own_saves} genuine saves meanwhile)')
    # press SPIN inside the frame (bottom centre) and confirm the picture changes
    bb = await fr.bounding_box()
    await pg.mouse.click(bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] * 0.895) if not mob else await pg.touchscreen.tap(bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] * 0.895)
    await pg.wait_for_timeout(1200)
    png2 = await fr.screenshot()
    a = Image.open(io.BytesIO(png1)).convert('L'); c = Image.open(io.BytesIO(png2)).convert('L')
    from PIL import ImageChops
    diff = ImageStat.Stat(ImageChops.difference(a, c)).mean[0]
    print(f'  info {gid}: mean pixel change after pressing spin {diff:.1f}')
    if shoot: await pg.screenshot(path=f'{OUT}/{name}_{gid}.png')

async def mobile(b, name, w, h):
    print(f'== {name} {w}x{h}'); t0 = time.time()
    ctx, pg, errs = await new_ctx(b, w, h, True)
    await pg.goto(HUB + '?result=17')
    await pg.wait_for_selector('[data-testid=game-grid]')
    await pg.evaluate('localStorage.clear(); localStorage.setItem("royale-casino:settings:v1", JSON.stringify({sound:true, reducedMotion:false, fastMode:true}))')
    await pg.reload(); await pg.wait_for_selector('[data-testid=game-grid]'); await pg.wait_for_timeout(500)
    await no_overflow(pg, 'lobby')
    check(await pg.locator('[data-testid^=card-]').count() == 4, '4 game cards (Roulette, Plinko, two slots)')
    for sel in ['[data-testid=menu-open]', '[data-testid=hub-balance]', '[data-testid=open-profile]']:
        bb = await pg.locator(sel).bounding_box()
        check(bb and bb['x'] >= 0 and bb['x'] + bb['width'] <= w and bb['y'] >= 0, f'{sel} on screen')
    await pg.screenshot(path=f'{OUT}/{name}_home.png')
    await pg.locator('[data-testid=disclaimer]').scroll_into_view_if_needed()
    check(await pg.locator('[data-testid=disclaimer]').is_visible(), 'disclaimer visible in the lobby')
    # hamburger
    await tap(pg, '[data-testid=menu-open]', True)
    await pg.wait_for_selector('[data-testid=menu]')
    await pg.wait_for_timeout(300)
    await pg.screenshot(path=f'{OUT}/{name}_menu.png')
    await tap(pg, '[data-testid=menu-history]', True)
    await pg.wait_for_selector('[data-testid=history]')
    check(await pg.locator('[data-testid=menu]').count() == 0, 'menu closes after navigating')
    await no_overflow(pg, 'history')
    await tap(pg, '[data-testid=menu-open]', True)
    await tap(pg, '[data-testid=menu-game-royale-roulette]', True)
    # roulette round inside the hub: 17 straight (10K) + black (10K) -> 360K + 20K
    await roulette_round(pg, True, ['n:17', 'black'], 100 * U, 3800 * U)
    await no_overflow(pg, 'roulette in hub')
    rb = await pg.locator('[data-testid=hub-home]').bounding_box()
    check(rb and rb['y'] >= 0 and rb['x'] >= 0, 'roulette shows the Lobby button')
    await pg.screenshot(path=f'{OUT}/{name}_roulette.png')
    await tap(pg, '[data-testid=hub-home]', True)
    await pg.wait_for_selector('[data-testid=game-grid]')
    check(await pg.get_attribute('[data-testid=hub-balance]', 'data-value') == str(await bal(pg)), 'lobby balance matches after returning')
    for gid in ['dragon-fortune', 'sirena-bonita']:
        await tap(pg, f'[data-testid=card-{gid}]', True)
        await slot(pg, gid, True, name, shoot=(gid == 'sirena-bonita'))
        await no_overflow(pg, f'{gid} view')
        await tap(pg, '[data-testid=hub-home]', True)
        await pg.wait_for_selector('[data-testid=game-grid]')
    real = [e for e in errs if 'AudioContext' not in e]
    check(not real, f'no page errors {real[:3]}')
    print('  time', round(time.time() - t0), 's')
    await ctx.close()

async def desk(b):
    print('== desk 1280x800'); t0 = time.time()
    ctx, pg, errs = await new_ctx(b, 1280, 800, False)
    await pg.goto(HUB + '?result=17,0,26,5,9,17,17,17')
    await pg.wait_for_selector('[data-testid=game-grid]')
    await pg.evaluate('localStorage.clear(); localStorage.setItem("royale-casino:settings:v1", JSON.stringify({sound:true, reducedMotion:false, fastMode:true}))')
    await pg.reload(); await pg.wait_for_selector('[data-testid=game-grid]'); await pg.wait_for_timeout(500)
    check(await bal(pg) == START, 'new player starts with 5,000,000,000 RC')
    check(await pg.locator('[data-testid=hub-balance] .rc-num').inner_text() == '5B' and await pg.get_attribute('[data-testid=hub-balance]', 'data-value') == str(START), 'header shows 5B, exact value in the DOM')
    await no_overflow(pg, 'lobby')
    await pg.screenshot(path=f'{OUT}/desk_home.png')
    check(await pg.locator('[data-testid=menu-open]').is_visible() is False, 'no hamburger on desktop (top nav instead)')
    # profile
    await pg.click('[data-testid=open-profile]')
    await pg.fill('[data-testid=profile-name]', 'Big Dawg')
    await pg.locator('[data-testid=avatar-option]').nth(10).click()
    await pg.click('[data-testid=profile-save]')
    # settings
    await pg.click('[data-testid=open-hub-settings]')
    await pg.wait_for_selector('[data-testid=hub-settings]')
    await pg.screenshot(path=f'{OUT}/desk_settings.png')
    await pg.keyboard.press('Escape')
    await pg.reload(); await pg.wait_for_selector('[data-testid=game-grid]')
    txt = await pg.locator('.cz-hero').inner_text()
    check('Big Dawg' in txt and '👑' in txt, 'profile name + avatar saved across reload')
    s = await pg.evaluate('JSON.parse(localStorage.getItem("royale-casino:settings:v1"))')
    check(s['fastMode'] is True, 'settings persisted')
    # roulette: launch from card, round 1 (17)
    await pg.click('[data-testid=card-royale-roulette]')
    check('#/play/royale-roulette' in pg.url, 'card opens #/play/royale-roulette')
    rset = await pg.evaluate('JSON.parse(localStorage.getItem("royale-casino:roulette:settings") || "{}")')
    await roulette_round(pg, False, ['n:17', 'red', 'black', 'sp:17-20'], 100 * U, (3600 + 200 + 1800) * U)
    st = await pg.evaluate('window.__RR.state()')
    # hub fast mode was applied to roulette
    rs = await pg.evaluate('JSON.parse(localStorage.getItem("royale-casino:roulette:settings"))')
    check(rs['fastSpin'] is True and rs['muted'] is False, f'hub settings applied to roulette (fastSpin {rs["fastSpin"]}, muted {rs["muted"]})')
    check(await pg.evaluate('localStorage.getItem("royale-roulette:save:v1")') is None, 'standalone roulette save untouched by hub play')
    # rapid clicks: 10 play clicks + Space spam -> exactly one round (result 0)
    n0 = len(await entries(pg)); b0 = await bal(pg)
    await pg.evaluate('for (let i=0;i<10;i++) document.querySelector("[data-testid=play]").click()')
    for _ in range(5): await pg.keyboard.press('Space')
    await pg.wait_for_function('!window.__RR.isSpinning() && window.__RR.state().phase === "idle"', timeout=30000)
    await pg.wait_for_timeout(400)
    e = await entries(pg)
    check(len(e) - n0 == 2, f'rapid clicks: exactly one bet + one payout ({len(e) - n0} new entries)')
    check(await bal(pg) == b0 - 400 * U + 0, f'result 0: all four bets lose ({await bal(pg)})')
    # full screen
    if await pg.locator('[data-testid=hub-fullscreen]').count():
        await pg.click('[data-testid=hub-fullscreen]')
        await pg.wait_for_timeout(500)
        fs = await pg.evaluate('document.fullscreenElement && document.fullscreenElement.dataset.testid')
        check(fs == 'game-stage', f'full-screen puts the game stage full screen ({fs})')
        await pg.screenshot(path=f'{OUT}/desk_roulette_fullscreen.png')
        await pg.evaluate('document.exitFullscreen().catch(()=>{})')
    else:
        check(False, 'full-screen button present')
    # refresh mid-round: result 26 on [n:17, red, black, sp:17-20] -> black wins 200
    await pg.click('[data-testid=play]')
    await pg.wait_for_function('window.__casino.pending().length === 1', timeout=5000)
    p = await pg.evaluate('window.__casino.pending()')
    check(len(p) == 1 and await pg.evaluate('window.__RR.isSpinning()'), 'round pending (and wheel spinning) before reload')
    b_mid = await bal(pg)
    await pg.reload()
    await pg.wait_for_function('window.__casino && window.__RR && window.__RR.state')
    await pg.evaluate('window.__casino.recovered()')
    await pg.wait_for_timeout(500)
    e = await entries(pg)
    paid = [x for x in e if x['roundId'] == p[0]['roundId'] and x['type'] == 'payout']
    check(len(paid) == 1 and paid[0]['amount'] == 200 * U, f'reload settled the interrupted round once ({[x["amount"] for x in paid]})')
    check(await bal(pg) == b_mid + 200 * U and await pg.evaluate('window.__casino.pending()') == [], 'balance after recovery, no open rounds')
    await pg.reload(); await pg.wait_for_function('window.__casino'); await pg.wait_for_timeout(500)
    check(len([x for x in await entries(pg) if x['roundId'] == p[0]['roundId']]) == 2, 'second reload pays nothing more')
    # leave mid-spin via the Lobby button -> settled once (forced next: 5 -> red wins 200)
    await pg.wait_for_selector('[data-testid=native-game] [data-testid=play]')
    await pg.click('[data-testid=play]')
    await pg.wait_for_function('window.__casino.pending().length === 1', timeout=5000)
    p = await pg.evaluate('window.__casino.pending()')
    await pg.click('[data-testid=hub-home]')
    await pg.wait_for_selector('[data-testid=game-grid]')
    await pg.wait_for_timeout(2500)
    e = await entries(pg)
    paid = [x for x in e if x['roundId'] == p[0]['roundId'] and x['type'] == 'payout']
    check(len(paid) == 1, f'leaving mid-spin settles the round exactly once ({len(paid)})')
    # history view
    await pg.click('[data-testid=nav-history]')
    await pg.wait_for_selector('[data-testid=ledger] li')
    n_rows = await pg.locator('[data-testid=ledger] li').count()
    check(n_rows == len(await entries(pg)), f'history lists every ledger entry ({n_rows})')
    check('Ledger verified' in await pg.locator('[data-testid=ledger-status]').inner_text(), 'history shows ledger verified')
    await pg.screenshot(path=f'{OUT}/desk_history.png')
    # refill: drain via the wallet's real bet path (losing rounds within the table limits)
    left = await pg.evaluate(DRAIN_JS, '0')
    check(left == '0', f'drained through valid losing rounds ({left})')
    await pg.click('a[href="#/"]')
    await pg.wait_for_selector('[data-testid=hub-refill]')
    await pg.click('[data-testid=hub-refill]')
    await pg.wait_for_function(f'window.__casino.balance() === {START}')
    check(await pg.locator('[data-testid=hub-refill]').count() == 0, 'free refill tops up to 5,000,000,000 and hides')
    # untrusted game ids are refused by the wallet
    r = await pg.evaluate('window.__casino.wallet.reserve("dragon-fortune", {roundId: crypto.randomUUID(), stake: 10, meta: {}}).then(r => ({ok: r.ok, reason: r.reason}))')
    check(r == {'ok': False, 'reason': 'untrusted-game'}, f'wallet refuses embedded game ids {r}')
    # cross-tab with real Web Locks: two pages race for the last credits
    pg2 = await ctx.new_page()
    await pg2.goto(HUB); await pg2.wait_for_function('window.__casino')
    await pg.evaluate(DRAIN_JS, '1000000000')
    await pg.wait_for_timeout(300)
    stake = 600_000_000  # 6 spots x 100M, result 1 loses all; only one of two fits in 1B
    bets6 = '{' + ', '.join(f'"n:{i}": 100000000' for i in range(2, 8)) + '}'
    res = await asyncio.gather(*[q.evaluate(f'window.__casino.wallet.reserve("royale-roulette", {{roundId: crypto.randomUUID(), stake: {stake}, meta: {{result: 1, bets: {bets6}}}}}).then(r => ({{ok: r.ok, reason: r.reason}}))') for q in (pg, pg2)])
    check(sum(1 for x in res if x['ok']) == 1, f'two tabs racing: exactly one bet accepted {[x.get("reason") for x in res]}')
    await pg.wait_for_timeout(400)
    check(await bal(pg) == await bal(pg2) == 400_000_000, f'both tabs see 400,000,000 ({await bal(pg)}, {await bal(pg2)})')
    pend = await pg.evaluate('window.__casino.pending()')
    res = await asyncio.gather(*[q.evaluate(f'window.__casino.wallet.settle("royale-roulette", "{pend[0]["roundId"]}", 0).then(r => ({{ok: r.ok, already: r.already}}))') for q in (pg, pg2)])
    check(sorted(x['already'] for x in res) == [False, True], 'two tabs settling the same round: paid once')
    check(await pg.evaluate('window.__casino.verify()') == [] and await pg2.evaluate('window.__casino.verify()') == [], 'ledger verifies in both tabs')
    await pg2.close()
    real = [e for e in errs if 'AudioContext' not in e and 'Failed to load resource' not in e]
    check(not real, f'no page errors {real[:3]}')
    print('  time', round(time.time() - t0), 's')
    await ctx.close()

async def deskslots(b):
    print('== desk slots 1280x800'); t0 = time.time()
    ctx, pg, errs = await new_ctx(b, 1280, 800, False)
    await pg.goto(HUB)
    await pg.wait_for_selector('[data-testid=game-grid]')
    # slot error / retry path: make the page 404, then let it through
    await pg.route('**/arcade/casino/slots/dragon-fortune/', lambda r: r.fulfill(status=404, body='nope'))
    await pg.click('[data-testid=card-dragon-fortune]')
    await pg.wait_for_selector('[data-testid=frame-error]', timeout=10000)
    t = await pg.locator('[data-testid=frame-error]').inner_text()
    check('404' in t, f'unreachable game shows an error with the status ({t.splitlines()[1] if len(t.splitlines())>1 else t})')
    await pg.screenshot(path=f'{OUT}/desk_frame_error.png')
    await pg.unroute('**/arcade/casino/slots/dragon-fortune/')
    await pg.click('[data-testid=frame-retry]')
    await slot(pg, 'dragon-fortune', False, 'desk')
    # navigate between games: dragon -> lobby -> sirena
    await pg.click('[data-testid=hub-home]')
    await pg.wait_for_selector('[data-testid=game-grid]')
    await pg.click('[data-testid=card-sirena-bonita]')
    await slot(pg, 'sirena-bonita', False, 'desk')
    if await pg.locator('[data-testid=hub-fullscreen]').count():
        await pg.click('[data-testid=hub-fullscreen]')
        await pg.wait_for_timeout(800)
        check(await pg.evaluate('!!document.fullscreenElement'), 'slot view goes full screen')
        await pg.screenshot(path=f'{OUT}/desk_sirena_fullscreen.png')
        await pg.evaluate('document.exitFullscreen().catch(()=>{})')
    await pg.click('[data-testid=hub-home]')
    await pg.wait_for_selector('[data-testid=game-grid]')
    check(pg.url.endswith('#/'), 'back at the lobby')
    real = [e for e in errs if 'AudioContext' not in e and 'Failed to load resource' not in e]
    check(not real, f'no page errors {real[:3]}')
    print('  time', round(time.time() - t0), 's')
    await ctx.close()

async def live(b, only=None):
    print('== live https://orlandochaidez.com/arcade/casino/ (production build)')
    for (n, w, h, mob) in [('live_desk', 1280, 800, False), ('live_iphone', 390, 844, True)]:
        if only and n != only: continue
        ctx, pg, errs = await new_ctx(b, w, h, mob)
        r = await pg.goto('https://orlandochaidez.com/arcade/casino/', wait_until='domcontentloaded', timeout=60000)
        check(r.status == 200, f'{n}: hub 200')
        await pg.wait_for_selector('[data-testid=game-grid]', timeout=20000)
        check(await pg.evaluate('window.__casino.wallet === undefined'), f'{n}: production build exposes no wallet handle')
        await pg.screenshot(path=f'{OUT}/{n}_home.png')
        await tap(pg, '[data-testid=card-royale-roulette]', mob)
        await pg.wait_for_selector('[data-testid=native-game] [data-testid=play]', timeout=20000)
        b0 = await bal(pg)
        await tap(pg, '[data-chip="1000"]', mob)
        await tap(pg, '[data-bet="red"]', mob)
        await tap(pg, '[data-testid=play]', mob)
        await pg.wait_for_function('window.__RR.state().phase === "spinning"', timeout=8000)
        await pg.wait_for_function('!window.__RR.isSpinning() && window.__RR.state().phase === "idle"', timeout=40000)
        st = await pg.evaluate('window.__RR.state()')
        check(await bal(pg) == b0 - 1000 + st['last']['totalReturn'] and st['balance'] == await bal(pg), f'{n}: live roulette round settled through the shared wallet (result {st["last"]["result"]})')
        check(await pg.evaluate('window.__RR.ballNumber()') == st['last']['result'], f'{n}: ball in the pocket of the result')
        await tap(pg, '[data-testid=hub-home]', mob)
        for gid in ['dragon-fortune', 'sirena-bonita']:
            await tap(pg, f'[data-testid=card-{gid}]', mob)
            await slot(pg, gid, mob, n, shoot=True)
            await tap(pg, '[data-testid=hub-home]', mob)
            await pg.wait_for_selector('[data-testid=game-grid]')
        real = [e for e in errs if 'AudioContext' not in e]
        check(not real, f'{n}: no page errors {real[:3]}')
        await ctx.close()


async def frame_of(pg, gid):
    for _ in range(50):
        fr = [f for f in pg.frames if f'/arcade/casino/slots/{gid}/' in f.url]
        if fr: return fr[0]
        await pg.wait_for_timeout(100)
    return None

async def spin_in_frame(pg, mob=False):
    fr = pg.locator('[data-testid=game-frame]')
    bb = await fr.bounding_box()
    x, y = bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] * 0.895
    if mob: await pg.touchscreen.tap(x, y)
    else: await pg.mouse.click(x, y)

async def open_slot(pg, gid):
    await pg.goto(HUB + '#/')
    await pg.wait_for_selector('[data-testid=game-grid]')
    await pg.click(f'[data-testid=card-{gid}]')
    await pg.wait_for_selector(f'[data-testid=embedded-game][data-game="{gid}"][data-phase=ready]', timeout=25000)
    await pg.wait_for_timeout(6500)

async def saved(pg, gid, key):
    d = await pg.evaluate(f'window.__casino.slotSave("{gid}")')
    return json.loads(d[key]) if key in d else None

async def spin_and_settle(pg, gid, key, min_spin, tries=4):
    """Press SPIN until a save with spinIndex >= min_spin lands, then wait until the game stops re-saving (win count-ups)."""
    for _ in range(tries):
        await spin_in_frame(pg)
        for _ in range(30):
            await pg.wait_for_timeout(300)
            s = await saved(pg, gid, key)
            if s and s['spinIndex'] >= min_spin: break
        if s and s['spinIndex'] >= min_spin: break
    last, same = None, 0
    for _ in range(40):
        cur = await pg.evaluate(f'window.__casino.slotSave("{gid}")')
        same = same + 1 if cur == last else 0
        last = cur
        if same >= 6: break
        await pg.wait_for_timeout(250)
    return await saved(pg, gid, key)

FORGE_IN_FRAME = """([g, key, other, otherGame]) => { const P = (m) => parent.postMessage(m, "*");
  P({t:"rc-slot-save", v:1, game:g, data:{"royale-casino:wallet:v1": JSON.stringify({balance: 1e12})}});
  P({t:"rc-slot-save", v:1, game:g, data:{[other]: "{}"}});
  P({t:"rc-slot-save", v:1, game:otherGame, data:{[other]: "{}"}});
  P({t:"rc-slot-save", v:1, game:g, data:{[key]: "x".repeat(70000)}});
  P({t:"rc-slot-save", v:2, game:g, data:{[key]: "{}"}});
  P({t:"rc-slot-save", v:1, game:g, data:{[key]: "{}"}, op:"credit", amount: 1e9});
  P({t:"rc-slot-save", v:1, game:"royale-roulette", data:{}});
  P({type:"payout", amount:1e9}); P({type:"settle", roundId:"x", payout:1e9}); }"""

FORGE_ATTACKER_FRAME = """([g, k]) => new Promise((res) => {
  const f = document.createElement("iframe"); f.sandbox = "allow-scripts";
  const m = {t: "rc-slot-save", v: 1, game: g, data: {[k]: JSON.stringify({balance: 999999999999})}};
  f.srcdoc = "<script>parent.postMessage(" + JSON.stringify(m) + ", '*')</scr" + "ipt>";
  document.body.appendChild(f); setTimeout(() => { f.remove(); res(); }, 800); })"""

async def saves(b, only=None, standalone=True):
    print('== slot saves inside the hub 1280x800', only or 'both', flush=True); t0 = time.time()
    ctx, pg, errs = await new_ctx(b, 1280, 800, False)
    await pg.goto(HUB); await pg.wait_for_selector('[data-testid=game-grid]')
    await pg.evaluate('localStorage.clear()'); await pg.reload(); await pg.wait_for_selector('[data-testid=game-grid]')
    wallet0 = await pg.evaluate('localStorage.getItem("royale-casino:wallet:v1")')
    for gid, key in [('dragon-fortune', 'dragonFortune.v1'), ('sirena-bonita', 'sirenaBonita.v1')]:
        if only and gid != only: continue
        await open_slot(pg, gid)
        sb = await pg.get_attribute('[data-testid=game-frame]', 'sandbox')
        check('allow-same-origin' not in sb, f'{gid}: still sandboxed without allow-same-origin ({sb})')
        fr = await frame_of(pg, gid)
        check(fr is not None, f'{gid}: hub frames its own copy under /arcade/casino/slots/{gid}/')
        s1 = await spin_and_settle(pg, gid, key, 1)
        check(s1 is not None and s1['spinIndex'] >= 1, f'{gid}: a spin is saved into the hub save slot (balance {s1 and s1["balance"]}, spin {s1 and s1["spinIndex"]})')
        # leave and come back: the game boots from the saved data
        await pg.click('[data-testid=hub-home]'); await pg.wait_for_selector('[data-testid=game-grid]')
        await open_slot(pg, gid)
        fr = await frame_of(pg, gid)
        inner = json.loads(await fr.evaluate(f'localStorage.getItem("{key}")'))
        cur = await saved(pg, gid, key)
        check(inner['spinIndex'] >= s1['spinIndex'] and inner['balance'] == cur['balance'] and inner['spinIndex'] == cur['spinIndex'], f'{gid}: balance survives leaving and coming back (frame sees {inner["balance"]} at spin {inner["spinIndex"]}; saved before leaving {s1["balance"]} at spin {s1["spinIndex"]})')
        # prove the GAME uses it: plant a distinctive balance in the hub's slot, reload, spin; the next save continues from it
        planted = dict(s1); planted['balance'] = 123_456_700
        await pg.evaluate('([g,k,v]) => localStorage.setItem("royale-casino:slot-saves:v1:" + g, JSON.stringify({v:1, data: {[k]: v}}))', [gid, key, json.dumps(planted)])
        await pg.reload(); await pg.wait_for_selector('[data-testid=embedded-game][data-phase=ready]', timeout=25000); await pg.wait_for_timeout(6500)
        s2 = await spin_and_settle(pg, gid, key, s1['spinIndex'] + 1)
        check(s2 and s2['spinIndex'] >= s1['spinIndex'] + 1 and abs(s2['balance'] - 123_456_700) < 5_000_000 * (s2['spinIndex'] - s1['spinIndex']), f'{gid}: across a reload the game continues from the saved balance ({s2 and s2["balance"]}, spin {s2 and s2["spinIndex"]})')
        await pg.screenshot(path=f'{OUT}/saves_{gid}_after_reload.png')
        # forged messages from inside the frame
        fr = await frame_of(pg, gid)
        st0 = await pg.evaluate('window.__casino.slotSaves()'); bal0 = await bal(pg); slot0 = await pg.evaluate(f'window.__casino.slotSave("{gid}")')
        other = 'sirenaBonita.v1' if gid == 'dragon-fortune' else 'dragonFortune.v1'
        other_game = 'sirena-bonita' if gid == 'dragon-fortune' else 'dragon-fortune'
        await fr.evaluate(FORGE_IN_FRAME, [gid, key, other, other_game])
        await pg.wait_for_timeout(300)
        # wrong source: the hub window itself, and an attacker frame, each posting a valid-looking save
        await pg.evaluate('([g,k]) => window.postMessage({t:"rc-slot-save", v:1, game:g, data:{[k]: JSON.stringify({balance: 999999999999})}}, "*")', [gid, key])
        await pg.evaluate(FORGE_ATTACKER_FRAME, [gid, key])
        await pg.wait_for_timeout(300)
        st1 = await pg.evaluate('window.__casino.slotSaves()')
        slot1 = await pg.evaluate(f'window.__casino.slotSave("{gid}")')
        # 7 forged saves + 2 wallet ops from the frame, and 2 valid-looking saves from the wrong source
        check(st1['rejected'] - st0['rejected'] == 11, f'{gid}: 11 forged messages rejected (wallet key, other game key / id, oversized, bad version, extra fields, roulette id, payout, settle, wrong source x2) {st0} -> {st1}')
        genuine = st1['accepted'] - st0['accepted']
        clean = list(slot1.keys()) == [key] and json.loads(slot1[key]).get('balance') != 999999999999 and (slot1 == slot0 or genuine > 0)
        check(clean and await bal(pg) == bal0 and await pg.evaluate('window.__casino.verify()') == [], f'{gid}: save slot, wallet balance and ledger unchanged by forged messages (genuine saves meanwhile: {genuine})')
        await pg.click('[data-testid=hub-home]'); await pg.wait_for_selector('[data-testid=game-grid]')
    check(await pg.evaluate('localStorage.getItem("royale-casino:wallet:v1")') == wallet0, 'wallet storage untouched by all slot play and saves')
    # standalone pages unaffected: no shim, real storage, and hub save slots untouched by standalone play
    if not standalone:
        await ctx.close(); print('  time', round(time.time() - t0), 's'); return
    dump = 'JSON.stringify(Object.keys(localStorage).filter(k=>k.startsWith("royale-casino:slot-saves")).sort().map(k=>[k, localStorage.getItem(k)]))'
    hub_saves = await pg.evaluate(dump)
    for gid, path, key in [('dragon-fortune', '/arcade/lucky-lights-slots/', 'dragonFortune.v1'), ('sirena-bonita', '/arcade/sirena-bonita-slots/', 'sirenaBonita.v1')]:
        html = await (await pg.request.get(BASE + path)).text()
        check('slot-save-shim' not in html, f'{gid}: standalone page has no shim')
        sp = await ctx.new_page()
        await sp.goto(BASE + path); await sp.wait_for_timeout(6500)
        native = await sp.evaluate('(() => { const d = Object.getOwnPropertyDescriptor(window, "localStorage") || Object.getOwnPropertyDescriptor(Window.prototype, "localStorage"); return !!d && String(d.get).includes("native code") })()')
        v = None
        for _ in range(4):
            await sp.mouse.click(640, 800 * 0.895)
            for _ in range(15):
                await sp.wait_for_timeout(300)
                v = await sp.evaluate(f'localStorage.getItem("{key}")')
                if v and json.loads(v)['spinIndex'] >= 1: break
            if v and json.loads(v)['spinIndex'] >= 1: break
        check(native and v is not None and json.loads(v)['spinIndex'] >= 1, f'{gid}: standalone page plays and saves to its own real localStorage')
        await sp.close()
    check(hub_saves == await pg.evaluate(dump), 'standalone play does not change the hub save slots')
    real = [e for e in errs if 'AudioContext' not in e and 'Failed to load resource' not in e]
    check(not real, f'no page errors {real[:3]}')
    print('  time', round(time.time() - t0), 's')
    await ctx.close()



BREAK_STORAGE = """() => { window.__realSet = window.__realSet || Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) { if (String(k).startsWith('royale-casino:wallet')) { const e = new Error('The quota has been exceeded.'); e.name = 'QuotaExceededError'; throw e; } return window.__realSet.call(this, k, v); }; }"""
FIX_STORAGE = "() => { if (window.__realSet) Storage.prototype.setItem = window.__realSet; }"

async def settlefail(b):
    print('== settle failure in the hub 1280x800', flush=True); t0 = time.time()
    ctx, pg, errs = await new_ctx(b, 1280, 800, False)
    await pg.goto(HUB + '?result=17,17,17')
    await pg.wait_for_selector('[data-testid=game-grid]')
    await pg.evaluate('localStorage.clear(); localStorage.setItem("royale-casino:settings:v1", JSON.stringify({sound:false, reducedMotion:false, fastMode:true}))')
    await pg.reload(); await pg.wait_for_selector('[data-testid=game-grid]')
    await pg.click('[data-testid=card-royale-roulette]')
    await pg.wait_for_selector('[data-testid=native-game] [data-testid=play]')
    await pg.wait_for_function('window.__RR && window.__RR.state')
    # 1) storage fails during settle -> banner, round stays pending, then storage comes back -> paid once
    await pg.click(f'[data-chip="{100 * U}"]'); await pg.click('[data-bet="n:17"]')
    b0 = await bal(pg)
    await pg.click('[data-testid=play]')
    await pg.wait_for_function('window.__casino.pending().length === 1', timeout=5000)
    rid = (await pg.evaluate('window.__casino.pending()'))[0]['roundId']
    await pg.evaluate(BREAK_STORAGE)
    await pg.wait_for_selector('[data-testid=settle-banner]', timeout=30000)
    st = await pg.evaluate('window.__RR.state()')
    check(st['phase'] == 'spinning' and st['settleIssue'] and st['settleIssue']['retryable'], f'failed settle keeps the round pending with a retry state {st["settleIssue"]}')
    check(await bal(pg) == b0 - 100 * U and len(await pg.evaluate('window.__casino.pending()')) == 1, 'no payout recorded while storage is failing')
    await pg.wait_for_timeout(1500)
    st = await pg.evaluate('window.__RR.state()')
    check(st['settleIssue']['attempts'] >= 2, f'it retries on its own (attempt {st["settleIssue"]["attempts"]})')
    await pg.screenshot(path=f'{OUT}/settle_banner.png')
    await pg.evaluate(FIX_STORAGE)
    await pg.wait_for_selector('[data-testid=settle-banner]', state='detached', timeout=15000)
    e = [x for x in await entries(pg) if x['roundId'] == rid]
    check(sorted(x['type'] for x in e) == ['bet', 'payout'] and await bal(pg) == b0 - 100 * U + 3600 * U, f'storage back: the round paid exactly once ({[x["type"] for x in e]}, balance {await bal(pg)})')
    st = await pg.evaluate('window.__RR.state()')
    check(st['phase'] == 'idle' and st['last']['totalReturn'] == 3600 * U, 'roulette shows the result once it is settled')
    # 2) storage fails during settle, the player presses Retry many times, then storage returns: still one payout
    await pg.click('[data-testid=play]')
    await pg.wait_for_function('window.__casino.pending().length === 1', timeout=5000)
    rid2 = (await pg.evaluate('window.__casino.pending()'))[0]['roundId']
    await pg.evaluate(BREAK_STORAGE)
    await pg.wait_for_selector('[data-testid=settle-retry]', timeout=30000)
    for _ in range(4): await pg.click('[data-testid=settle-retry]')
    await pg.evaluate(FIX_STORAGE)
    await pg.evaluate('for (let i = 0; i < 5; i++) document.querySelector("[data-testid=settle-retry]")?.click()')
    await pg.wait_for_selector('[data-testid=settle-banner]', state='detached', timeout=15000)
    e = [x for x in await entries(pg) if x['roundId'] == rid2]
    check(len([x for x in e if x['type'] == 'payout']) == 1, f'Retry spam + auto retries: one payout ({len(e)} entries)')
    # 3) storage fails during settle, then the page reloads: recovery settles it once
    b1 = await bal(pg)
    await pg.click('[data-testid=play]')
    await pg.wait_for_function('window.__casino.pending().length === 1', timeout=5000)
    rid3 = (await pg.evaluate('window.__casino.pending()'))[0]['roundId']
    await pg.evaluate(BREAK_STORAGE)
    await pg.wait_for_selector('[data-testid=settle-banner]', timeout=30000)
    await pg.reload()
    await pg.wait_for_function('window.__casino && window.__casino.recovered')
    await pg.evaluate('window.__casino.recovered()')
    await pg.wait_for_timeout(600)
    e = [x for x in await entries(pg) if x['roundId'] == rid3]
    check(len([x for x in e if x['type'] == 'payout']) == 1 and await bal(pg) == b1 - 100 * U + 3600 * U and await pg.evaluate('window.__casino.pending()') == [], f'reload after a failed settle: recovered and paid once ({await bal(pg)})')
    await pg.reload(); await pg.wait_for_function('window.__casino'); await pg.wait_for_timeout(600)
    check(len([x for x in await entries(pg) if x['roundId'] == rid3]) == 2, 'another reload pays nothing more')
    # 4) a new tab opened while a round is stuck in a live tab does not steal it; the owner settles it
    await pg.wait_for_selector('[data-testid=native-game] [data-testid=play]')
    await pg.click('[data-testid=play]')
    await pg.wait_for_function('window.__casino.pending().length === 1', timeout=5000)
    rid4 = (await pg.evaluate('window.__casino.pending()'))[0]['roundId']
    await pg.evaluate(BREAK_STORAGE)
    await pg.wait_for_selector('[data-testid=settle-banner]', timeout=30000)
    pg2 = await ctx.new_page(); await pg2.goto(HUB); await pg2.wait_for_function('window.__casino')
    await pg2.evaluate('window.__casino.recovered()'); await pg2.wait_for_timeout(400)
    check(len(await pg2.evaluate('window.__casino.pending()')) == 1, 'a second tab leaves the live tab’s stuck round alone')
    await pg.evaluate(FIX_STORAGE)
    await pg.wait_for_selector('[data-testid=settle-banner]', state='detached', timeout=15000)
    await pg2.wait_for_timeout(400)
    check(len([x for x in await pg2.evaluate('window.__casino.entries()') if x['roundId'] == rid4 and x['type'] == 'payout']) == 1 and await pg2.evaluate('window.__casino.verify()') == [], 'owner tab settled it once; both tabs agree')
    await pg2.close()
    real = [x for x in errs if 'AudioContext' not in x and 'Failed to load resource' not in x and 'quota' not in x.lower()]
    check(not real, f'no page errors {real[:3]}')
    print('  time', round(time.time() - t0), 's')
    await ctx.close()

# ---------- Royale Coins: migration paths, exact-balance display, screenshots ----------
def fnv64(st):
    h1, h2 = 0x811c9dc5, 0xcbf29ce4
    for ch in st:
        c = ord(ch)
        h1 = ((h1 ^ c) * 0x01000193) & 0xffffffff
        h2 = ((h2 ^ ((c * 31) & 0xffff)) * 0x01000193) & 0xffffffff
    return f'{h1:08x}{h2:08x}'

def v1_wallet(balance):
    """A schema-v1 wallet exactly as the original build stores it (numbers, hash chain from genesis)."""
    wid = '11111111-2222-4333-8444-555555555555'
    e = {'id': 'aaaaaaaa-0000-4000-8000-000000000001', 'seq': 1, 'roundId': f'grant-{wid}', 'gameId': 'casino', 'type': 'refill',
         'amount': balance, 'balanceAfter': balance, 'timestamp': 1765000000000, 'prev': fnv64('royale-casino-genesis'), 'note': 'starting credits'}
    e['hash'] = fnv64('|'.join(str(x) for x in [e['prev'], e['id'], e['seq'], e['roundId'], e['gameId'], e['type'], e['amount'], e['balanceAfter'], e['timestamp'], e['note']]))
    return json.dumps({'v': 1, 'walletId': wid, 'startingBalance': 1_000_000, 'checkpoint': {'seq': 0, 'balance': 0, 'hash': fnv64('royale-casino-genesis'), 'settled': []}, 'entries': [e], 'pending': {}})

async def fresh_with(pg, url, v1=None):
    await pg.goto(url); await pg.wait_for_function('window.__casino')
    await pg.evaluate('([v1]) => { localStorage.clear(); if (v1) localStorage.setItem("royale-casino:wallet:v1", v1); localStorage.setItem("royale-casino:settings:v1", JSON.stringify({sound:false, reducedMotion:true, fastMode:true})) }', [v1])
    await pg.reload(); await pg.wait_for_function('window.__casino'); await pg.evaluate('window.__casino.migrationDone()'); await pg.wait_for_timeout(300)

async def rc(b):
    print('== royale coins', flush=True); t0 = time.time()
    V1 = v1_wallet(1_234_560)
    ctx, pg, errs = await new_ctx(b, 1280, 800, False)
    # 1) migration OFF (default): an existing v1 player keeps the exact balance in v1 format, nothing written to v2
    await fresh_with(pg, HUB + '?rcMigration=off', V1)
    check(await pg.evaluate('window.__casino.storageFormat()') == 'v1' and await bal(pg) == 1_234_560, f'migration off: v1 wallet kept as is ({await bal(pg)})')
    check(await pg.evaluate('localStorage.getItem("royale-casino:wallet:v2")') is None and await pg.evaluate('localStorage.getItem("royale-casino:wallet:v1")') == V1, 'migration off: storage untouched on load')
    check(await pg.locator('[data-testid=migration-offer]').count() == 0, 'migration off: no upgrade prompt')
    # 2) opt-in: banner, nothing changes until pressed; pressing migrates with a backup, balance identical
    await fresh_with(pg, HUB + '?rcMigration=opt-in', V1)
    check(await pg.locator('[data-testid=migration-offer]').is_visible() and await pg.evaluate('window.__casino.storageFormat()') == 'v1', 'opt-in: offer shown, still v1')
    await pg.screenshot(path=f'{OUT}/rc_optin_offer.png')
    await pg.click('[data-testid=migration-upgrade]')
    await pg.wait_for_function('window.__casino.storageFormat() === "v2"', timeout=5000)
    check(await bal(pg) == 1_234_560 and await pg.evaluate('localStorage.getItem("royale-casino:wallet:v1:pre-rc-migration")') == V1, 'opt-in: migrated, balance identical, byte-identical backup kept')
    check(await pg.evaluate('window.__casino.verify()') == [] and (await pg.evaluate('window.__casino.migration()'))['balanceAtMigration'] == '1234560', 'opt-in: v2 ledger verifies, migration recorded')
    # rollback (documented console step) -> v1 with progress, auto-migration then refused on this device
    r = await pg.evaluate('window.__casino.wallet.rollbackMigration().then(r => ({ok: r.ok, reason: r.reason}))')
    check(r['ok'] and await pg.evaluate('window.__casino.storageFormat()') == 'v1' and await pg.evaluate('localStorage.getItem("royale-casino:wallet:v2")') is None, f'rollback restores v1 {r}')
    await pg.goto(HUB + '?rcMigration=auto'); await pg.wait_for_function('window.__casino'); await pg.evaluate('window.__casino.migrationDone()')
    check(await pg.evaluate('window.__casino.storageFormat()') == 'v1', 'after rollback, auto-migration does not run again on this device')
    # 3) auto + grant (both only when switched on): migrates on load and grants the one-time top-up exactly once
    await fresh_with(pg, HUB + '?rcMigration=auto&rcGrant=1', V1)
    check(await pg.evaluate('window.__casino.storageFormat()') == 'v2' and await bal(pg) == START, f'auto + grant: migrated and topped up to 5B ({await bal(pg)})')
    await pg.reload(); await pg.wait_for_function('window.__casino'); await pg.evaluate('window.__casino.migrationDone()')
    g = [x for x in await entries(pg) if x.get('note') == 'migration grant']
    check(len(g) == 1 and g[0]['amount'] == START - 1_234_560 and await bal(pg) == START, 'grant recorded once in the ledger; reload grants nothing more')
    # 4) huge balances: exact everywhere, compact header, hover shows the exact amount
    await fresh_with(pg, HUB + '?rcStart=1500000000000&result=17')
    check(await pg.evaluate('window.__casino.balanceExact()') == '1500000000000' and await pg.locator('[data-testid=hub-balance] .rc-num').inner_text() == '1.5T', 'header shows 1.5T for 1,500,000,000,000')
    await pg.hover('[data-testid=hub-balance]')
    await pg.wait_for_timeout(300)
    tip = pg.locator('[data-testid=hub-balance-exact]')
    check(await tip.is_visible() and (await tip.inner_text()).strip() == '1,500,000,000,000 RC', f'desktop hover shows the exact balance ({await tip.inner_text()})')
    bb = await tip.bounding_box()
    check(bb and bb['x'] >= 0 and bb['x'] + bb['width'] <= 1280, f'exact-balance bubble on screen {bb}')
    await pg.screenshot(path=f'{OUT}/rc_desk_header_hover.png')
    await pg.mouse.move(600, 500); await pg.wait_for_timeout(300)
    await pg.screenshot(path=f'{OUT}/rc_desk_header_compact.png', clip={'x': 0, 'y': 0, 'width': 1280, 'height': 140})
    # roulette in the hub shows the same compact balance and bubble
    await pg.click('[data-testid=card-royale-roulette]')
    await pg.wait_for_function('window.__RR && window.__RR.state')
    await pg.wait_for_timeout(500)
    check(await pg.locator('[data-testid=native-game] [data-testid=balance] .rc-num').inner_text() == '1.5T', 'roulette header: 1.5T')
    chips = await pg.evaluate('[...document.querySelectorAll("[data-chip]")].map(e => +e.dataset.chip)')
    check(chips == [10000, 50000, 100000, 500000, 1000000, 5000000, 10000000, 50000000, 100000000], f'roulette presets 10K-100M in the hub {chips}')
    await pg.hover('[data-testid=native-game] [data-testid=balance]'); await pg.wait_for_timeout(300)
    t2 = await pg.locator('[data-testid=native-game] [data-testid=balance-exact]').inner_text()
    check(t2.strip() == '1,500,000,000,000 RC', f'roulette hover bubble exact ({t2})')
    await pg.screenshot(path=f'{OUT}/rc_desk_roulette_hover.png')
    # a max-limit round: 100M straight on 17 -> +3.5B, exact
    await pg.click('[data-chip="100000000"]'); await pg.click('[data-bet="n:17"]')
    await pg.click('[data-chip="10000"]'); r2 = await pg.evaluate('window.__RR.engine.place("n:17", 10000)')
    check(r2 == {'ok': False, 'reason': 'limit'}, f'per-spot max 100M enforced in the UI engine {r2}')
    await pg.click('[data-testid=play]')
    await pg.wait_for_function('!window.__RR.isSpinning() && window.__RR.state().phase === "idle" && window.__RR.state().last', timeout=30000)
    check(await pg.evaluate('window.__casino.balanceExact()') == str(1_500_000_000_000 - 100_000_000 + 3_600_000_000), f'max round settled exactly ({await pg.evaluate("window.__casino.balanceExact()")})')
    await pg.click('[data-testid=hub-home]'); await pg.wait_for_selector('[data-testid=game-grid]')
    await pg.click('[data-testid=nav-history]'); await pg.wait_for_selector('[data-testid=ledger] li')
    await pg.screenshot(path=f'{OUT}/rc_desk_history.png')
    check('Ledger verified' in await pg.locator('[data-testid=ledger-status]').inner_text(), 'history: ledger verified')
    check(await pg.locator('[data-testid=disclaimer]').count() >= 1 and 'Virtual credits only. No monetary value. Not real gambling.' in await pg.content(), 'disclaimer present')
    await ctx.close()
    # 5) iPhone: tap shows the exact balance, tap elsewhere hides it
    ctx, pg, errs2 = await new_ctx(b, 390, 844, True)
    await fresh_with(pg, HUB + '?rcStart=20000000000')
    check(await pg.locator('[data-testid=hub-balance] .rc-num').inner_text() == '20B', 'iPhone header shows 20B')
    await pg.screenshot(path=f'{OUT}/rc_iphone_header_compact.png', clip={'x': 0, 'y': 0, 'width': 390, 'height': 160})
    await pg.locator('[data-testid=hub-balance]').tap(); await pg.wait_for_timeout(300)
    tip = pg.locator('[data-testid=hub-balance-exact]')
    bb = await tip.bounding_box()
    check(await tip.is_visible() and (await tip.inner_text()).strip() == '20,000,000,000 RC', 'iPhone tap shows the exact balance')
    check(bb and bb['x'] >= 0 and bb['x'] + bb['width'] <= 390, f'bubble fits the iPhone screen {bb}')
    await pg.screenshot(path=f'{OUT}/rc_iphone_header_tap.png')
    await pg.screenshot(path=f'{OUT}/rc_iphone_header_tap_crop.png', clip={'x': 0, 'y': 0, 'width': 390, 'height': 180})
    await pg.locator('.cz-hero h1').tap(); await pg.wait_for_timeout(300)
    check(not await tip.is_visible(), 'tap elsewhere hides it')
    await no_overflow(pg, 'iPhone lobby with RC')
    await tap(pg, '[data-testid=card-royale-roulette]', True)
    await pg.wait_for_function('window.__RR && window.__RR.state'); await pg.wait_for_timeout(600)
    await pg.locator('[data-testid=native-game] [data-testid=balance]').tap(); await pg.wait_for_timeout(300)
    t3 = pg.locator('[data-testid=native-game] [data-testid=balance-exact]')
    bb3 = await t3.bounding_box()
    check(await t3.is_visible() and (await t3.inner_text()).strip() == '20,000,000,000 RC' and bb3 and bb3['x'] >= 0 and bb3['x'] + bb3['width'] <= 390, f'iPhone roulette: tap shows exact balance on screen {bb3}')
    await pg.screenshot(path=f'{OUT}/rc_iphone_roulette_tap.png')
    real = [e for e in errs + errs2 if 'AudioContext' not in e and 'Failed to load resource' not in e]
    check(not real, f'no page errors {real[:3]}')
    print('  time', round(time.time() - t0), 's')
    await ctx.close()


async def main():
    which = sys.argv[1:] or ['desk']
    if not any(x.startswith('live') for x in which): start(PORT)
    async with async_playwright() as p:
        kw = {}
        px = os.environ.get('HTTPS_PROXY') or os.environ.get('https_proxy')
        if any(x.startswith('live') for x in which) and px:  # sandbox egress goes through an authenticating proxy
            from urllib.parse import urlparse
            u = urlparse(px)
            kw['proxy'] = {'server': f'{u.scheme}://{u.hostname}:{u.port}', 'username': u.username or '', 'password': u.password or ''}
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'], **kw)
        for v in which:
            try:
                if v == 'desk': await desk(b)
                elif v == 'deskslots': await deskslots(b)
                elif v == 'settlefail': await settlefail(b)
                elif v == 'rc': await rc(b)
                elif v == 'saves_df': await saves(b, 'dragon-fortune', False)
                elif v == 'saves_sb': await saves(b, 'sirena-bonita', False)
                elif v == 'saves_standalone': await saves(b, 'none', True)
                elif v == 'iphone': await mobile(b, 'iphone', 390, 844)
                elif v == 'se': await mobile(b, 'se', 375, 548)
                elif v == 'a360': await mobile(b, 'a360', 360, 800)
                elif v == 'a412': await mobile(b, 'a412', 412, 915)
                elif v == 'live': await live(b)
                elif v == 'live_desk': await live(b, 'live_desk')
                elif v == 'live_iphone': await live(b, 'live_iphone')
            except Exception as e:
                fails.append(f'{v} crashed: {str(e)[:600]}'); print('  CRASH', str(e)[:600])
        await b.close()
    print('\nFAILURES:' if fails else '\nALL PASSED', *fails, sep='\n  ')
asyncio.run(main())

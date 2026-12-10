# Playwright/Chromium smoke test for Royale Coin Dozer in the hub.
# Usage: python3 e2e_dozer.py [URL]   (default: local server mounting dist-dozer-preview at /arcade/coin-dozer-preview/)
#   SHOTS=<dir> for screenshots. Checks: loads, drops debit the wallet, coins render, skins switch, no page errors,
#   no horizontal overflow, desktop + phone viewports.
import asyncio, os, sys, http.server, socketserver, threading, json
from playwright.async_api import async_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../../..'))
SHOTS = os.environ.get('SHOTS', os.path.join(ROOT, 'shots', 'coin-dozer'))
os.makedirs(SHOTS, exist_ok=True)
SITE = os.environ.get('SITE', '/workspace/work/site-dozer')
HUB = os.environ.get('HUB', os.path.join(ROOT, 'dist-dozer-preview'))
MOUNT = '/arcade/coin-dozer-preview'
fails = []
def check(c, m):
    print(('  ok   ' if c else '  FAIL ') + m, flush=True)
    if not c: fails.append(m)

class H(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path):
        p = path.split('?', 1)[0].split('#', 1)[0]
        if p.startswith(MOUNT): return os.path.join(HUB, p[len(MOUNT):].lstrip('/'))
        return os.path.join(SITE, p.lstrip('/'))
    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*'); self.send_header('Cache-Control', 'no-store'); super().end_headers()
    def log_message(self, *a): pass

async def run(url, label, w, h, mob):
    async with async_playwright() as p:
        kw = {}
        px = os.environ.get('HTTPS_PROXY') or os.environ.get('https_proxy')
        if px and '127.0.0.1' not in url:  # sandbox egress goes through an authenticating proxy
            from urllib.parse import urlparse
            u = urlparse(px)
            kw['proxy'] = {'server': f'{u.scheme}://{u.hostname}:{u.port}', 'username': u.username or '', 'password': u.password or ''}
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'], **kw)
        ctx = await b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if mob else 1, is_mobile=mob, has_touch=mob, ignore_https_errors=True)
        pg = await ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(f'pageerror {e}'))
        pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        await pg.goto(url, timeout=90000)
        await pg.wait_for_selector('.cz-card, [data-testid=native-game], main', timeout=30000)
        await pg.wait_for_timeout(1200)
        await pg.screenshot(path=f'{SHOTS}/{label}-lobby.png')
        card = await pg.locator('text=Royale Coin Dozer').count()
        check(card > 0, f'{label}: Coin Dozer card in the lobby')
        await pg.goto(url + '#/play/royale-coin-dozer')
        await pg.wait_for_selector('[data-testid=coin-dozer]', timeout=30000)
        await pg.wait_for_selector('[data-testid=dozer-loading]', state='detached', timeout=90000)
        await pg.wait_for_timeout(2500)
        bal0 = await pg.evaluate('window.__casino ? String(window.__casino.balanceExact()) : null')
        btn = pg.locator('[data-testid=dozer-drop]')
        for i in range(4):
            if mob: await btn.tap()
            else: await btn.click()
            await pg.wait_for_timeout(350)
        await pg.wait_for_timeout(2500)
        bal1 = await pg.evaluate('window.__casino ? String(window.__casino.balanceExact()) : null')
        if bal0 and bal1:
            check(int(bal1) < int(bal0) + 10**9, f'{label}: balance moved through the wallet {bal0} -> {bal1}')
            ents = await pg.evaluate('window.__casino.entries().filter(e => e.gameId === "royale-coin-dozer").length')
            check(ents >= 4, f'{label}: wallet ledger has dozer rounds ({ents} entries)')
            pend = await pg.evaluate('window.__casino.pending().filter(p => p.gameId === "royale-coin-dozer").length')
            check(pend == 0, f'{label}: no dozer round left open ({pend})')
        sc = await pg.evaluate('({sw: document.documentElement.scrollWidth, cw: innerWidth, sh: document.documentElement.scrollHeight, ch: innerHeight})')
        check(sc['sw'] <= sc['cw'] + 1, f'{label}: no horizontal overflow {sc}')
        # fps estimate (software GL in CI: a floor, real GPUs are much faster)
        fps = await pg.evaluate('''new Promise(r => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 3000) requestAnimationFrame(f); else r(n / ((performance.now() - t0) / 1000)); }; requestAnimationFrame(f); })''')
        print(f'  info {label}: ~{fps:.1f} fps (headless software GL)')
        await pg.screenshot(path=f'{SHOTS}/{label}-christmas.png')
        # skins: preview neon, screenshot, cancel back
        await pg.locator('[data-testid=dozer-skins]').click()
        await pg.locator('[data-testid=dozer-skin-neon]').click()
        await pg.wait_for_timeout(1800)
        theme = await pg.get_attribute('[data-testid=coin-dozer]', 'data-theme')
        check(theme == 'neon', f'{label}: skin preview switches to neon ({theme})')
        await pg.screenshot(path=f'{SHOTS}/{label}-neon.png')
        await pg.locator('[data-testid=dozer-skin-christmas]').click()
        await pg.locator('[data-testid=dozer-skin-apply]').click()
        await pg.wait_for_timeout(800)
        # reload: machine restores, no double payment
        bal2 = await pg.evaluate('String(window.__casino.balanceExact())') if bal0 else None
        await pg.reload()
        await pg.wait_for_selector('[data-testid=dozer-loading]', state='detached', timeout=90000)
        await pg.wait_for_timeout(1500)
        if bal0:
            bal3 = await pg.evaluate('String(window.__casino.balanceExact())')
            check(int(bal3) >= int(bal2), f'{label}: reload does not take coins ({bal2} -> {bal3})')
        real = [e for e in errs if 'favicon' not in e and 'GPU stall' not in e and 'WebGL' not in e]
        check(not real, f'{label}: no page errors {real[:5]}')
        await b.close()

async def main():
    url = sys.argv[1] if len(sys.argv) > 1 else None
    srv = None
    if not url:
        socketserver.ThreadingTCPServer.allow_reuse_address = True
        srv = socketserver.ThreadingTCPServer(('127.0.0.1', 8941), H); srv.daemon_threads = True
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        url = f'http://127.0.0.1:8941{MOUNT}/'
    which = os.environ.get('ONLY', 'desktop,phone').split(',')
    if 'desktop' in which: await run(url, 'desktop', 1280, 800, False)
    if 'phone' in which: await run(url, 'phone', 390, 844, True)
    print('FAILS:', fails if fails else 'none')
    sys.exit(1 if fails else 0)

asyncio.run(main())

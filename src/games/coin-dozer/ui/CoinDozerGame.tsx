/**
 * Royale Coin Dozer UI: canvas + HUD + controls. Portable: everything hub-specific comes in through `host`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './dozer.css';
import type { KV } from '../../../wallet/Wallet';
import type { DozerBank } from '../adapter/bank';
import { DozerController, type DropResult } from '../engine/controller';
import { DozerRenderer, CAMERA_PRESETS, type CameraPreset } from '../engine/render/renderer';
import type { Quality } from '../engine/render/decor';
import { DozerAudio } from '../audio/sound';
import { THEMES, DEFAULT_THEME, getTheme } from '../themes';
import { BONUS, DEFAULT_COST, DROP_COSTS, PAYOUT_BP, RATE, SPECIAL, MYSTERY_BP, type CoinType } from '../economy/config';
import type { BonusKind } from '../engine/bonuses';
import type { GameEvent } from '../engine/game';
import { M, pusherFront } from '../physics/machine';
import { rc, fullRC } from './format';

export interface DozerHost {
  bank: DozerBank;
  storage: KV | null;
  /** e.g. 'royale-casino:coin-dozer:' */
  storagePrefix: string;
  settings: { muted: boolean; reducedMotion: boolean };
  onExit?: () => void;
  onFullscreen?: () => void;
  /** shown as a ribbon: this build uses a separate demo wallet */
  previewLabel?: string;
}

interface Prefs {
  theme: string;
  quality: 'auto' | Quality;
  camera: CameraPreset;
  music: number;
  sfx: number;
  cost: string;
}
const DEFAULT_PREFS: Prefs = { theme: DEFAULT_THEME, quality: 'auto', camera: 'classic', music: 0.35, sfx: 0.8, cost: DEFAULT_COST.toString() };

interface Banner {
  id: number;
  title: string;
  sub: string;
  big: boolean;
}

const isPhone = () => typeof window !== 'undefined' && Math.min(window.innerWidth, window.innerHeight) < 600;
const autoQuality = (): Quality => (isPhone() ? 'medium' : 'high');

export default function CoinDozerGame({ host }: { host: DozerHost }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ctlRef = useRef<DozerController | null>(null);
  const viewRef = useRef<DozerRenderer | null>(null);
  const audio = useMemo(() => new DozerAudio(), []);
  const prefsKey = host.storagePrefix + 'prefs';
  const [prefs, setPrefsState] = useState<Prefs>(() => {
    try {
      const raw = host.storage?.getItem(prefsKey);
      const p = raw ? { ...DEFAULT_PREFS, ...JSON.parse(raw) } : DEFAULT_PREFS;
      if (!DROP_COSTS.map(String).includes(p.cost)) p.cost = DEFAULT_PREFS.cost;
      return p;
    } catch {
      return DEFAULT_PREFS;
    }
  });
  const setPrefs = useCallback(
    (p: Partial<Prefs>) =>
      setPrefsState((old) => {
        const n = { ...old, ...p };
        try {
          host.storage?.setItem(prefsKey, JSON.stringify(n));
        } catch {
          /* ignore */
        }
        return n;
      }),
    [host.storage, prefsKey],
  );
  const [loading, setLoading] = useState<string | null>('Warming up the machine…');
  const [error, setError] = useState<string | null>(null);
  const [balance, setBalance] = useState<bigint>(host.bank.balance);
  const [hud, setHud] = useState({ tray: 0n, coins: 0, candy: 0, stars: 0, set: [] as string[], fps: 0, quality: 'high' as Quality, won: 0n, staked: 0n, drops: 0, biggest: 0n, queue: 0 });
  const [banner, setBanner] = useState<Banner | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [panel, setPanel] = useState<null | 'settings' | 'skins' | 'paytable'>(null);
  const [previewTheme, setPreviewTheme] = useState<string | null>(null);
  const [auto, setAuto] = useState(false);
  const [lastWin, setLastWin] = useState<{ v: bigint; id: number } | null>(null);
  const debug = typeof location !== 'undefined' && /[?&#]dozerDebug=1/.test(location.href);
  const [debugOn, setDebugOn] = useState(false);
  const cost = BigInt(prefs.cost);
  const activeTheme = getTheme(previewTheme ?? prefs.theme);

  // wallet balance
  useEffect(() => host.bank.subscribe(() => setBalance(host.bank.balance)), [host.bank]);

  // boot: physics + restore + renderer + loop
  useEffect(() => {
    let alive = true;
    let raf = 0;
    let unsub: (() => void) | null = null;
    (async () => {
      try {
        const ctl = await DozerController.open({ bank: host.bank, kv: host.storage, prefix: host.storagePrefix });
        if (!alive) {
          ctl.dispose();
          return;
        }
        ctlRef.current = ctl;
        const q: Quality = prefs.quality === 'auto' ? autoQuality() : prefs.quality;
        const view = new DozerRenderer(canvasRef.current!, ctl, getTheme(prefs.theme), q);
        view.reducedMotion = host.settings.reducedMotion;
        view.setCamera(prefs.camera);
        viewRef.current = view;
        audio.setPack(getTheme(prefs.theme));
        unsub = ctl.on((e) => onEvent(e));
        if (ctl.recovered.drops) setToast(`Restored ${ctl.recovered.drops} unfinished drop${ctl.recovered.drops > 1 ? 's' : ''} from last time.`);
        else if (ctl.restoreKind === 'relayout') setToast('The saved machine could not be restored exactly, so its coins were laid out again. Nothing was lost.');
        setLoading(null);
        setBalance(host.bank.balance);
        let last = performance.now();
        let frames = 0, acc = 0, hudAt = 0, slowWindows = 0;
        const loop = (now: number) => {
          raf = requestAnimationFrame(loop);
          const dt = Math.min(0.1, (now - last) / 1000);
          last = now;
          if (document.hidden) return;
          ctl.advance(dt);
          view.frame(dt);
          // motor follows the pusher speed
          const t = ctl.game.time;
          audio.motorLevel(Math.min(1, Math.abs(pusherFront(t + 0.05) - pusherFront(t)) * 12));
          frames++;
          acc += dt;
          if (acc >= 2) {
            const fps = frames / acc;
            frames = 0;
            acc = 0;
            // dynamic quality (Auto only): step down after two slow windows
            if (prefsRef.current.quality === 'auto' && fps < 42) {
              slowWindows++;
              if (slowWindows >= 2 && view.quality !== 'low') {
                view.setQuality(view.quality === 'high' ? 'medium' : 'low');
                slowWindows = 0;
              }
            } else slowWindows = 0;
            setHud((h) => ({ ...h, fps: Math.round(fps), quality: view.quality }));
          }
          if (now - hudAt > 150) {
            hudAt = now;
            const L = ctl.ledger.s;
            setHud((h) => ({
              ...h,
              tray: ctl.ledger.trayValue(),
              coins: ctl.game.coinCount,
              candy: ctl.game.bonus.candy,
              stars: ctl.game.bonus.stars,
              set: [...ctl.game.bonus.set],
              queue: ctl.game.bonus.queue.length,
              won: BigInt(L.totals.won),
              staked: BigInt(L.totals.staked),
              drops: L.totals.drops,
              biggest: BigInt(L.totals.biggest),
            }));
          }
        };
        raf = requestAnimationFrame(loop);
      } catch (e) {
        console.error(e);
        setError('The coin machine could not start on this device (WebGL or WebAssembly is unavailable).');
        setLoading(null);
      }
    })();
    const onHide = () => ctlRef.current?.save(true);
    const onResize = () => viewRef.current?.resize();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    window.addEventListener('resize', onResize);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    if (canvasRef.current && ro) ro.observe(canvasRef.current);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      unsub?.();
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
      viewRef.current?.dispose();
      viewRef.current = null;
      ctlRef.current?.dispose();
      ctlRef.current = null;
      audio.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const themeRef = useRef(activeTheme);
  themeRef.current = activeTheme;

  // theme / quality / camera / sound follow prefs
  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    if (v.theme.id !== activeTheme.id) v.setTheme(activeTheme);
    audio.setPack(activeTheme);
  }, [activeTheme, audio, loading]);
  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    const q = prefs.quality === 'auto' ? autoQuality() : prefs.quality;
    if (v.quality !== q) v.setQuality(q);
  }, [prefs.quality, loading]);
  useEffect(() => viewRef.current?.setCamera(prefs.camera), [prefs.camera, loading]);
  useEffect(() => {
    audio.setVolumes({ muted: host.settings.muted, sfx: prefs.sfx, music: prefs.music });
    if (viewRef.current) viewRef.current.reducedMotion = host.settings.reducedMotion;
  }, [audio, host.settings.muted, host.settings.reducedMotion, prefs.sfx, prefs.music]);
  useEffect(() => viewRef.current?.setDebug(debugOn), [debugOn, loading]);

  const bannerId = useRef(0);
  const sessionWin = useRef(0n);
  const showBanner = (title: string, sub: string, big: boolean) => {
    const id = ++bannerId.current;
    setBanner({ id, title, sub, big });
    window.setTimeout(() => setBanner((b) => (b && b.id === id ? null : b)), big ? 4200 : 2600);
  };

  function onEvent(e: GameEvent) {
    viewRef.current?.onEvent(e);
    const th = themeRef.current;
    if (e.k === 'drop') {
      if (e.src === 'drop') audio.drop();
      else audio.clink(0.6);
      window.setTimeout(() => audio.clink(0.4), 380);
      window.setTimeout(() => audio.clink(0.3), 620);
    } else if (e.k === 'collect') {
      const special = !['bronze', 'silver', 'gold'].includes(e.t);
      audio.collect(special);
      const v = e.items.reduce((a, it) => a + BigInt(it.d) * BigInt(itemBpLocal(it)) / 10_000n, 0n);
      if (v > 0n) {
        setLastWin({ v, id: e.id });
        sessionWin.current += v;
        if (viewRef.current) viewRef.current.counterText = rc(sessionWin.current);
      }
      for (const k of e.triggered) {
        if (k === 'jackpot') {
          audio.jackpot();
          showBanner(th.bonusNames.jackpot, `+${rc(v)} RC`, true);
        } else if (k === 'celebration') {
          if (!e.triggered.includes('jackpot')) showBanner(th.bonusNames.celebration, `+${rc(v)} RC`, true);
        } else {
          audio.bonus(k);
          showBanner(th.bonusNames[k], bonusSub(k), false);
        }
      }
      if ((SPECIAL as readonly string[]).includes(e.t) && !e.triggered.length) showBanner(th.coinNames[e.t as (typeof SPECIAL)[number]], `+${rc(v)} RC`, false);
    } else if (e.k === 'drain') {
      audio.slide();
    }
  }

  const aimRef = useRef(0);
  const setAim = (x: number) => {
    aimRef.current = x;
    if (viewRef.current) viewRef.current.aimX = x;
  };

  const doDrop = useCallback(
    async (x = aimRef.current): Promise<DropResult | null> => {
      const ctl = ctlRef.current;
      if (!ctl) return null;
      audio.unlock();
      const r = await ctl.drop(x, cost);
      if (!r.ok) {
        if (r.reason === 'insufficient') {
          setAuto(false);
          setToast(host.bank.canRefill?.() ? 'Not enough Royale Coins for this drop. Free refill available.' : 'Not enough Royale Coins for this drop. Try a smaller coin.');
        } else if (r.reason !== 'rate' && r.reason !== 'busy') setToast('That drop did not go through. Nothing was charged.');
      }
      return r;
    },
    [audio, cost, host.bank],
  );

  // auto-drop
  useEffect(() => {
    if (!auto) return;
    const iv = window.setInterval(() => {
      const spread = (Math.sin(Date.now() / 700) * (M.drop.maxX - M.drop.minX)) / 2.4;
      void doDrop(Math.max(M.drop.minX, Math.min(M.drop.maxX, aimRef.current + spread * 0.25)));
    }, 1000 / RATE.autoDropsPerSec);
    return () => clearInterval(iv);
  }, [auto, doDrop]);

  // hold-to-drop
  const holdRef = useRef<number | null>(null);
  const startHold = () => {
    void doDrop();
    stopHold();
    holdRef.current = window.setInterval(() => void doDrop(), 1000 / RATE.holdDropsPerSec);
  };
  const stopHold = () => {
    if (holdRef.current !== null) clearInterval(holdRef.current);
    holdRef.current = null;
  };
  useEffect(() => stopHold, []);

  const multi = () => {
    for (let i = 0; i < 5; i++) {
      const x = Math.max(M.drop.minX, Math.min(M.drop.maxX, aimRef.current + (i - 2) * 0.9));
      window.setTimeout(() => void doDrop(x), i * 90);
    }
  };

  // canvas pointer: mouse aims on move and drops on click; touch aims on tap/drag (never drops by accident); wheel/pinch zoom
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef(0);
  const downAt = useRef<{ x: number; y: number; t: number } | null>(null);
  const onPointerMove = (e: React.PointerEvent) => {
    const ps = pointers.current;
    if (ps.has(e.pointerId)) ps.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ps.size === 2) {
      const [a, b] = [...ps.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.current) viewRef.current?.zoomBy(pinch.current / d);
      pinch.current = d;
      return;
    }
    if (e.pointerType === 'mouse' || ps.size === 1) {
      const x = viewRef.current?.pickAimX(e.clientX, e.clientY);
      if (x != null) setAim(x);
    }
  };
  const onPointerDown = (e: React.PointerEvent) => {
    audio.unlock();
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    downAt.current = { x: e.clientX, y: e.clientY, t: performance.now() };
    const x = viewRef.current?.pickAimX(e.clientX, e.clientY);
    if (x != null) setAim(x);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = 0;
    const d = downAt.current;
    if (e.pointerType === 'mouse' && d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6 && performance.now() - d.t < 400) void doDrop();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        void doDrop();
      } else if (e.code === 'ArrowLeft') setAim(Math.max(M.drop.minX, aimRef.current - 0.4));
      else if (e.code === 'ArrowRight') setAim(Math.min(M.drop.maxX, aimRef.current + 0.4));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [doDrop]);
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      viewRef.current?.zoomBy(e.deltaY > 0 ? 1.06 : 1 / 1.06);
    };
    c.addEventListener('wheel', onWheel, { passive: false });
    return () => c.removeEventListener('wheel', onWheel);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  const cycleCamera = () => {
    const i = CAMERA_PRESETS.findIndex((p) => p.id === prefs.camera);
    setPrefs({ camera: CAMERA_PRESETS[(i + 1) % CAMERA_PRESETS.length].id });
  };
  const camLabel = CAMERA_PRESETS.find((p) => p.id === prefs.camera)?.label ?? '';
  const ui = activeTheme.ui;
  const style = { ['--dz-drop' as string]: ui.drop, ['--dz-special' as string]: ui.special, ['--dz-panel' as string]: ui.panel, ['--dz-text' as string]: ui.text, ['--dz-accent' as string]: ui.accent } as React.CSSProperties;

  // marquee line
  useEffect(() => {
    if (viewRef.current) viewRef.current.marqueeLine = hud.tray > 0n ? `TRAY ${rc(hud.tray)} RC` : `JACKPOT ${rc((cost * BigInt(BONUS.jackpotBp)) / 10_000n)} RC`;
  }, [hud.tray, cost]);

  return (
    <div className="dz-root" style={style} data-testid="coin-dozer" data-theme={activeTheme.id}>
      <canvas
        ref={canvasRef}
        className="dz-canvas"
        data-testid="dozer-canvas"
        onPointerMove={onPointerMove}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      />
      {host.previewLabel && <div className="dz-ribbon">{host.previewLabel}</div>}

      <header className="dz-top">
        {host.onExit && (
          <button className="dz-icon" onClick={host.onExit} aria-label="Back to lobby" data-testid="dozer-exit">
            ‹
          </button>
        )}
        <div className="dz-title">
          <b>Royale Coin Dozer</b>
          <span>
            {activeTheme.name}
            {activeTheme.status === 'preview' ? ' · skin preview' : ''}
          </span>
        </div>
        <div className="dz-bal" data-testid="dozer-balance" title={`${fullRC(balance)} RC`}>
          <small>Balance</small>
          <b>{rc(balance)} RC</b>
        </div>
        {host.onFullscreen && (
          <button className="dz-icon" onClick={host.onFullscreen} aria-label="Fullscreen">
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M2 6V2h4M12 2h4v4M16 12v4h-4M6 16H2v-4" />
            </svg>
          </button>
        )}
        <button className="dz-icon" onClick={() => setPanel(panel === 'settings' ? null : 'settings')} aria-label="Settings" data-testid="dozer-settings">
          ⚙
        </button>
      </header>

      <div className="dz-chips">
        <div className={`dz-chip ${hud.tray > 0n ? 'on' : ''}`} data-testid="dozer-tray" title="Coins that fall into the payout tray are paid to your balance right away.">
          <small>Tray</small>
          <b>{rc(hud.tray)}</b>
        </div>
        {hud.candy > 0 && (
          <div className="dz-chip candy">
            <small>{activeTheme.bonusNames['candy-cane']}</small>
            <b>×{BONUS.candyCane.mult} · {hud.candy}</b>
          </div>
        )}
        <div className="dz-chip">
          <small>Stars</small>
          <b>
            {Array.from({ length: BONUS.stars.needed }, (_, i) => (i < hud.stars ? '★' : '☆')).join('')}
          </b>
        </div>
        <div className="dz-chip set" title={`Collect one of each for the ${activeTheme.bonusNames.jackpot}`}>
          <small>Set</small>
          <b>
            {SPECIAL.map((s) => (
              <i key={s} className={hud.set.includes(s) ? 'lit' : ''} title={activeTheme.coinNames[s]}>
                {SET_GLYPH[s]}
              </i>
            ))}
          </b>
        </div>
      </div>

      {lastWin && (
        <div key={lastWin.id} className="dz-win">
          +{rc(lastWin.v)}
        </div>
      )}
      {banner && (
        <div key={banner.id} className={`dz-banner ${banner.big ? 'big' : ''}`} role="status">
          <b>{banner.title}</b>
          <span>{banner.sub}</span>
        </div>
      )}

      <footer className="dz-controls">
        <div className="dz-denoms" role="radiogroup" aria-label="Coin value">
          {DROP_COSTS.map((c) => (
            <button key={c.toString()} role="radio" aria-checked={c === cost} className={c === cost ? 'on' : ''} onClick={() => setPrefs({ cost: c.toString() })} data-testid={`dozer-cost-${c}`}>
              {rc(c)}
            </button>
          ))}
        </div>
        <div className="dz-actions">
          <button className="dz-small" onClick={() => setPanel(panel === 'skins' ? null : 'skins')} data-testid="dozer-skins">
            🎨<span>Skins</span>
          </button>
          <button className="dz-small" onClick={cycleCamera} data-testid="dozer-camera">
            🎥<span>{camLabel}</span>
          </button>
          <button
            className="dz-drop"
            data-testid="dozer-drop"
            onPointerDown={(e) => {
              e.preventDefault();
              startHold();
            }}
            onPointerUp={stopHold}
            onPointerLeave={stopHold}
            onPointerCancel={stopHold}
            onContextMenu={(e) => e.preventDefault()}
            disabled={!!loading || !!error}
          >
            DROP
            <small>{rc(cost)} RC</small>
          </button>
          <button className="dz-small" onClick={multi} disabled={!!loading} data-testid="dozer-multi">
            ×5<span>Drop 5</span>
          </button>
          <button className={`dz-small ${auto ? 'on' : ''}`} onClick={() => (audio.unlock(), setAuto((a) => !a))} disabled={!!loading} data-testid="dozer-auto">
            ⟳<span>{auto ? 'Auto on' : 'Auto'}</span>
          </button>
        </div>
        <p className="dz-note">Free demo credits · Royale Coins have no cash value</p>
      </footer>

      {panel === 'settings' && (
        <div className="dz-sheet" data-testid="dozer-settings-panel">
          <div className="dz-sheet-head">
            <b>Settings</b>
            <button className="dz-icon" onClick={() => setPanel(null)} aria-label="Close">
              ✕
            </button>
          </div>
          <label>
            Music <input type="range" min={0} max={1} step={0.05} value={prefs.music} onChange={(e) => setPrefs({ music: Number(e.target.value) })} />
          </label>
          <label>
            Effects <input type="range" min={0} max={1} step={0.05} value={prefs.sfx} onChange={(e) => setPrefs({ sfx: Number(e.target.value) })} />
          </label>
          {host.settings.muted && <p className="dz-muted">Casino sound is muted (lobby settings).</p>}
          <div className="dz-row">
            <span>Quality</span>
            {(['auto', 'low', 'medium', 'high'] as const).map((q) => (
              <button key={q} className={prefs.quality === q ? 'on' : ''} onClick={() => setPrefs({ quality: q })}>
                {q}
              </button>
            ))}
          </div>
          <div className="dz-row">
            <span>Camera</span>
            {CAMERA_PRESETS.map((p) => (
              <button key={p.id} className={prefs.camera === p.id ? 'on' : ''} onClick={() => setPrefs({ camera: p.id })}>
                {p.label}
              </button>
            ))}
          </div>
          {debug && (
            <div className="dz-row">
              <span>Debug</span>
              <button className={debugOn ? 'on' : ''} onClick={() => setDebugOn((d) => !d)}>
                Collider view
              </button>
            </div>
          )}
          <button className="dz-link" onClick={() => setPanel('paytable')}>
            Paytable and rules ›
          </button>
          <div className="dz-stats">
            <span>Drops {hud.drops}</span>
            <span>Spent {rc(hud.staked)}</span>
            <span>Won {rc(hud.won)}</span>
            <span>Best coin {rc(hud.biggest)}</span>
            <span>
              {hud.coins} coins · {hud.fps} fps · {hud.quality}
            </span>
          </div>
        </div>
      )}

      {panel === 'paytable' && (
        <div className="dz-sheet wide" data-testid="dozer-paytable">
          <div className="dz-sheet-head">
            <b>Paytable · {rc(cost)} RC coins</b>
            <button className="dz-icon" onClick={() => setPanel(null)} aria-label="Close">
              ✕
            </button>
          </div>
          <p>Each drop costs {rc(cost)} RC and puts one coin in. Coins that fall off the front edge pay by type times the value they were dropped at; coins that fall off the sides are lost. Coins that reach the tray are paid to your balance right away.</p>
          <table>
            <tbody>
              {(['bronze', 'silver', 'gold', 'pink', 'green'] as CoinType[]).map((t) => (
                <tr key={t}>
                  <td>{COIN_LABEL[t]}</td>
                  <td>{t === 'green' ? `mystery ${Math.min(...MYSTERY_BP) / 10_000}–${Math.max(...MYSTERY_BP) / 10_000}×` : `${PAYOUT_BP[t] / 10_000}×`}</td>
                  <td>{t === 'green' ? '' : rc((cost * BigInt(PAYOUT_BP[t])) / 10_000n)}</td>
                </tr>
              ))}
              {SPECIAL.map((t) => (
                <tr key={t}>
                  <td>{activeTheme.coinNames[t]}</td>
                  <td colSpan={2}>{SPECIAL_RULE(t, activeTheme.bonusNames)}</td>
                </tr>
              ))}
              <tr>
                <td>{activeTheme.bonusNames.jackpot}</td>
                <td colSpan={2}>One of each special coin: {BONUS.jackpotBp / 10_000}× ({rc((cost * BigInt(BONUS.jackpotBp)) / 10_000n)})</td>
              </tr>
            </tbody>
          </table>
          <p className="dz-muted">Skins change looks and sound only. Physics and payouts are identical in every skin. Measured return over long play is about 94% once the machine's pile is built (about 90% counting a brand-new machine's first drops).</p>
        </div>
      )}

      {panel === 'skins' && (
        <div className="dz-sheet wide" data-testid="dozer-skins-panel">
          <div className="dz-sheet-head">
            <b>Skins</b>
            <button
              className="dz-icon"
              onClick={() => {
                setPreviewTheme(null);
                setPanel(null);
              }}
              aria-label="Close"
            >
              ✕
            </button>
          </div>
          <div className="dz-skins">
            {THEMES.map((t) => (
              <button key={t.id} className={`dz-skin ${activeTheme.id === t.id ? 'on' : ''}`} onClick={() => setPreviewTheme(t.id)} data-testid={`dozer-skin-${t.id}`}>
                <span className="sw" style={{ background: `linear-gradient(135deg, ${t.colors.cabinet}, ${t.colors.trim} 55%, ${t.colors.ledB})` }} />
                <b>{t.name}</b>
                <small>{t.status === 'full' ? 'Featured' : t.status === 'functional' ? 'Ready' : 'Preview'}</small>
              </button>
            ))}
          </div>
          <p className="dz-muted">{activeTheme.tagline}</p>
          <div className="dz-row end">
            <button
              onClick={() => {
                setPreviewTheme(null);
                setPanel(null);
              }}
            >
              Cancel
            </button>
            <button
              className="primary"
              data-testid="dozer-skin-apply"
              onClick={() => {
                setPrefs({ theme: activeTheme.id });
                setPreviewTheme(null);
                setPanel(null);
              }}
            >
              Apply {activeTheme.name}
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div className="dz-toast" role="status">
          {toast}
          {host.bank.canRefill?.() && toast.includes('refill') && (
            <button
              onClick={() => {
                void host.bank.refill?.();
                setToast(null);
              }}
            >
              Refill
            </button>
          )}
        </div>
      )}
      {(loading || error) && (
        <div className="dz-loading" data-testid="dozer-loading">
          <div className="dz-spinner" />
          <p>{error ?? loading}</p>
        </div>
      )}
    </div>
  );
}

const SET_GLYPH: Record<(typeof SPECIAL)[number], string> = { tree: '🎄', present: '🎁', snowflake: '❄', bell: '🔔', star: '★' };
const COIN_LABEL: Record<string, string> = { bronze: 'Bronze', silver: 'Silver', gold: 'Gold', pink: 'Pink jackpot coin', green: 'Green mystery coin' };
const SPECIAL_RULE = (t: (typeof SPECIAL)[number], n: Record<BonusKind, string>) =>
  ({
    tree: `${PAYOUT_BP.tree / 10_000}× festive bonus`,
    present: `mystery: 3–20× or ${n['present-rain']} (${BONUS.presentRain.coins} free coins)`,
    snowflake: `${PAYOUT_BP.snowflake / 10_000}× + ${n['candy-cane']}: next ${BONUS.candyCane.coins} bronze/silver/gold pay ×${BONUS.candyCane.mult}`,
    bell: `${PAYOUT_BP.bell / 10_000}× + ${n['gold-rush']}: ${BONUS.goldRush.coins} gold coins released`,
    star: `${PAYOUT_BP.star / 10_000}× · ${BONUS.stars.needed} stars start the ${n['christmas-round']}`,
  })[t];
function bonusSub(k: BonusKind) {
  switch (k) {
    case 'present-rain':
      return `${BONUS.presentRain.coins} free coins!`;
    case 'gold-rush':
      return `${BONUS.goldRush.coins} gold coins released!`;
    case 'candy-cane':
      return `Next ${BONUS.candyCane.coins} coins pay ×${BONUS.candyCane.mult}`;
    case 'christmas-round':
      return `${BONUS.stars.roundCoins} free coins + ×${BONUS.candyCane.mult}`;
    default:
      return '';
  }
}
import { itemBp as itemBpLocal } from '../economy/payout';

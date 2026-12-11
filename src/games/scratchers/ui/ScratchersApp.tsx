/**
 * Royale Scratchers UI: ticket shop, purchase sheet with rules and odds, the scratch screen, My Tickets.
 * All money goes through ScratchService (wallet rounds); this file only draws and routes.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { RCAmount } from '@roulette/components/RCAmount';
import { formatRCCompact, formatRCFull } from '@roulette/engine/rc';
import { getDef, SHOP } from '../engine/defs';
import { evaluate, maxX, tableStats } from '../engine/engine';
import { areaIds } from '../engine/layout';
import type { TicketDef } from '../engine/types';
import { TicketArt } from '../art/TicketArt';
import { themeOf } from '../art/themes';
import { ScratchLayer, type ScratchHandle } from './ScratchLayer';
import { Celebration, type Tier } from './Celebration';
import { ScratchSound } from './sound';
import type { ScratchService } from '../service';
import type { TicketRec } from '../store';
import type { KV } from '../../../wallet/Wallet';
import './scratchers.css';

export interface ScratchersHost {
  service: ScratchService;
  muted: boolean;
  reducedMotion: boolean;
  onExit: () => void;
  canRefill: () => boolean;
  refill: () => Promise<boolean>;
  kv: KV;
  isPreview: boolean;
}

const VIEW_KEY = 'royale-casino:scratchers:view';
const DISCLAIMER = 'Virtual credits only. No monetary value. Not real gambling.';
type View = { name: 'shop' } | { name: 'ticket'; id: string } | { name: 'mine' };

const REASONS: Record<string, string> = {
  insufficient: 'Not enough Royale Coins for this ticket.',
  'lock-timeout': 'The wallet is busy in another tab. Try again in a moment.',
  storage: "Couldn't save to this browser's storage. Nothing was charged.",
  integrity: 'The wallet needs attention (see the lobby). Nothing was charged.',
  'needs-migration': 'Upgrade your wallet in the lobby to buy tickets.',
};

function useVersion(sub: (f: () => void) => () => void) {
  const v = useRef(0);
  return useSyncExternalStore(
    useCallback(
      (f: () => void) =>
        sub(() => {
          v.current++;
          f();
        }),
      [sub],
    ),
    () => v.current,
  );
}

export function tierFor(def: TicketDef, x: number): Tier | null {
  if (x <= 0) return null;
  if (x >= maxX(def)) return 'top';
  if (x >= def.celebrate.major) return 'major';
  if (x >= def.celebrate.big) return 'big';
  return 'small';
}

export default function ScratchersApp({ host }: { host: ScratchersHost }) {
  const { service } = host;
  const sound = useMemo(() => new ScratchSound(), []);
  useEffect(() => () => sound.dispose(), [sound]);
  useVersion(useCallback((f) => service.bank.subscribe(f), [service]));
  useVersion(useCallback((f) => service.store.subscribe(f), [service]));
  const prefs = service.store.prefs();
  useEffect(() => sound.set(host.muted, prefs.volume), [sound, host.muted, prefs.volume]);

  const [view, setViewState] = useState<View>(() => {
    const id = host.kv.getItem(VIEW_KEY);
    const r = id ? service.store.get(id) : undefined;
    return r && r.status === 'active' ? { name: 'ticket', id: r.meta.id } : { name: 'shop' };
  });
  const setView = useCallback(
    (v: View) => {
      setViewState(v);
      try {
        if (v.name === 'ticket') host.kv.setItem(VIEW_KEY, v.id);
        else host.kv.removeItem(VIEW_KEY);
      } catch {
        /* ignore */
      }
    },
    [host.kv],
  );
  const [sheet, setSheet] = useState<string | null>(null);
  const [rules, setRules] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // reconcile with the wallet now, when another tab changes things, and when the page comes back
  useEffect(() => {
    let t = 0;
    const kick = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => void service.sync(), 60);
    };
    kick();
    const offW = service.bank.subscribe(kick);
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key.includes('scratchers')) service.store.refresh();
    };
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', kick);
    return () => {
      offW();
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', kick);
      window.clearTimeout(t);
    };
  }, [service]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const buy = useCallback(
    async (defId: string) => {
      if (busy) return;
      setBusy(true);
      sound.unlock();
      try {
        const r = await service.buy(defId);
        if (r.ok) {
          sound.purchase();
          setSheet(null);
          setView({ name: 'ticket', id: r.ticket.meta.id });
        } else setToast(REASONS[r.reason] ?? `Couldn't buy the ticket (${r.reason}). Nothing was charged.`);
      } finally {
        setBusy(false);
      }
    },
    [busy, service, sound, setView],
  );

  const all = service.store.list();
  const active = all.filter((r) => r.status === 'active');
  const balance = service.bank.balance;

  return (
    <div className="sx-app" data-testid="scratchers" data-view={view.name}>
      <header className="sx-top">
        <button type="button" className="sx-icon" onClick={host.onExit} aria-label="Back to the casino lobby" data-testid="sx-exit">
          ‹
        </button>
        <div className="sx-brand">
          <ScratchLogo />
          <span>
            Royale <b>Scratchers</b>
          </span>
        </div>
        <nav className="sx-tabs" aria-label="Scratchers">
          <button type="button" className={view.name === 'shop' ? 'on' : ''} onClick={() => setView({ name: 'shop' })} data-testid="sx-tab-shop">
            Shop
          </button>
          <button type="button" className={view.name === 'mine' ? 'on' : ''} onClick={() => setView({ name: 'mine' })} data-testid="sx-tab-mine">
            My Tickets{active.length ? <i className="sx-count">{active.length}</i> : null}
          </button>
        </nav>
        <div className="sx-bal" title={DISCLAIMER}>
          <span className="sx-coin" aria-hidden>
            ◆
          </span>
          <RCAmount value={balance} testId="sx-balance" align="end" unit />
        </div>
        <button type="button" className="sx-icon" onClick={() => setSettingsOpen(true)} aria-label="Scratchers settings" data-testid="sx-settings">
          ⚙︎
        </button>
      </header>
      {host.isPreview && <p className="sx-preview">Preview build · demo wallet on this device, separate from your live casino balance.</p>}

      <main className="sx-main">
        {view.name === 'shop' && <Shop balance={balance} onPick={(id) => (sound.select(), setSheet(id))} onRules={setRules} active={active} onResume={(id) => setView({ name: 'ticket', id })} />}
        {view.name === 'mine' && <MyTickets service={service} onOpen={(id) => setView({ name: 'ticket', id })} />}
        {view.name === 'ticket' && (
          <TicketScreen
            key={view.id}
            id={view.id}
            service={service}
            sound={sound}
            reducedMotion={host.reducedMotion}
            instant={prefs.instantReveal}
            busy={busy}
            onBuyAgain={buy}
            onShop={() => setView({ name: 'shop' })}
            onMine={() => setView({ name: 'mine' })}
            onRules={setRules}
          />
        )}
      </main>

      {sheet && <BuySheet def={getDef(sheet)!} balance={balance} busy={busy} onBuy={() => void buy(sheet)} onClose={() => setSheet(null)} canRefill={host.canRefill()} onRefill={() => void host.refill()} />}
      {rules && <RulesModal def={getDef(rules)!} onClose={() => setRules(null)} />}
      {settingsOpen && (
        <Modal title="Scratchers settings" onClose={() => setSettingsOpen(false)} testid="sx-settings-panel">
          <label className="sx-field">
            <span>
              <b>Volume</b>
              <span className="sx-muted">{host.muted ? 'Sound is off in the casino settings.' : 'Scratch, reveal and win sounds.'}</span>
            </span>
            <input type="range" min={0} max={1} step={0.05} value={prefs.volume} disabled={host.muted} onChange={(e) => service.store.setPrefs({ ...prefs, volume: Number(e.target.value) })} data-testid="sx-volume" />
          </label>
          <label className="sx-field sx-check">
            <span>
              <b>Instant reveal</b>
              <span className="sx-muted">Uncover every new ticket at once, no scratching needed.</span>
            </span>
            <input type="checkbox" checked={prefs.instantReveal} onChange={(e) => service.store.setPrefs({ ...prefs, instantReveal: e.target.checked })} data-testid="sx-instant" />
          </label>
          <p className="sx-muted sx-small">Sound on/off and reduced motion follow the casino settings. {DISCLAIMER}</p>
        </Modal>
      )}
      {toast && (
        <div className="sx-toast" role="alert" data-testid="sx-toast">
          {toast}
        </div>
      )}
    </div>
  );
}

function ScratchLogo() {
  return (
    <svg viewBox="0 0 36 36" width="28" height="28" aria-hidden>
      <defs>
        <linearGradient id="sxlg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ff2ea6" />
          <stop offset="1" stopColor="#39ff88" />
        </linearGradient>
      </defs>
      <rect x="3" y="6" width="30" height="24" rx="5" fill="#120a24" stroke="url(#sxlg)" strokeWidth="2.5" />
      <circle cx="3" cy="18" r="3.5" fill="#0f212e" />
      <circle cx="33" cy="18" r="3.5" fill="#0f212e" />
      <path d="M10 22 C14 14 18 24 22 15 C24 12 26 14 27 12" stroke="#dfe6ee" strokeWidth="3.5" fill="none" strokeLinecap="round" />
    </svg>
  );
}

// ---------------- shop ----------------
function Shop({ balance, onPick, onRules, active, onResume }: { balance: bigint; onPick: (id: string) => void; onRules: (id: string) => void; active: TicketRec[]; onResume: (id: string) => void }) {
  return (
    <div className="sx-shop" data-testid="sx-shop">
      <section className="sx-hero">
        <h1>
          Scratch. Reveal. <span>Win big.</span>
        </h1>
        <p className="sx-muted">Pick a ticket, buy it with Royale Coins, and scratch the foil with your finger or mouse. Every result is decided the moment you buy, and every prize goes straight to your casino wallet.</p>
      </section>
      {active.length > 0 && (
        <div className="sx-resume" data-testid="sx-resume">
          <span>
            You have {active.length} unfinished ticket{active.length > 1 ? 's' : ''}.
          </span>
          <button type="button" className="sx-btn sx-btn-green" onClick={() => onResume(active[0].meta.id)}>
            Keep scratching
          </button>
        </div>
      )}
      <div className="sx-grid">
        {SHOP.map((id) => {
          const def = getDef(id)!;
          const st = tableStats(def);
          const th = themeOf(def.theme);
          const price = BigInt(def.price);
          return (
            <article key={id} className={`sx-card sx-theme-${def.theme}`} data-testid={`sx-card-${def.theme}`} style={{ '--sx-a': th.accent, '--sx-b': th.accent2 } as React.CSSProperties}>
              <button type="button" className="sx-card-art" onClick={() => onPick(id)} aria-label={`${def.name}: view and buy`}>
                <TicketArt def={def} cover className="sx-card-ticket" />
              </button>
              <div className="sx-card-body">
                <p className="sx-type">{th.type}</p>
                <h3>{def.name}</h3>
                <p className="sx-muted sx-small">{def.tagline}</p>
                <dl className="sx-facts">
                  <div>
                    <dt>Price</dt>
                    <dd>{formatRCCompact(price)} RC</dd>
                  </div>
                  <div>
                    <dt>Top prize</dt>
                    <dd className="gold">{formatRCCompact(price * BigInt(st.maxX))} RC</dd>
                  </div>
                  <div>
                    <dt>Any prize</dt>
                    <dd>1 in {(1 / st.pWin).toFixed(2)}</dd>
                  </div>
                </dl>
                <div className="sx-card-actions">
                  <button type="button" className="sx-btn sx-btn-ghost" onClick={() => onRules(id)} data-testid={`sx-rules-${def.theme}`}>
                    Rules &amp; prizes
                  </button>
                  <button type="button" className="sx-btn sx-btn-green" onClick={() => onPick(id)} disabled={balance < price} data-testid={`sx-play-${def.theme}`}>
                    {balance < price ? 'Not enough RC' : 'Play'}
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
      <p className="sx-disclaimer">{DISCLAIMER} Ticket results come from a published prize table and a secure random draw; they never depend on your balance or past tickets.</p>
    </div>
  );
}

function BuySheet({ def, balance, busy, onBuy, onClose, canRefill, onRefill }: { def: TicketDef; balance: bigint; busy: boolean; onBuy: () => void; onClose: () => void; canRefill: boolean; onRefill: () => void }) {
  const price = BigInt(def.price);
  const st = tableStats(def);
  const short = balance < price;
  return (
    <Modal title={def.name} onClose={onClose} testid="sx-buy-sheet" wide>
      <div className="sx-sheet">
        <div className="sx-sheet-art">
          <TicketArt def={def} cover />
        </div>
        <div className="sx-sheet-info">
          <p className="sx-type">{themeOf(def.theme).type}</p>
          <h4>How to play</h4>
          <ul className="sx-rules">
            {def.rules.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          <PrizeTable def={def} compact />
          <p className="sx-small sx-muted">
            Odds of any prize 1 in {(1 / st.pWin).toFixed(2)} · expected return {(st.rtp * 100).toFixed(1)}% of the price · top prize {formatRCCompact(price * BigInt(st.maxX))} RC.
          </p>
          <div className="sx-buyrow">
            <div>
              <span className="sx-muted sx-small">Ticket price</span>
              <b className="sx-price">{formatRCFull(price)} RC</b>
            </div>
            <button type="button" className="sx-btn sx-btn-green sx-btn-lg" disabled={busy || short} onClick={onBuy} data-testid="sx-buy">
              {short ? 'Not enough RC' : busy ? 'Buying…' : `Buy for ${formatRCCompact(price)} RC`}
            </button>
          </div>
          {short && canRefill && (
            <button type="button" className="sx-btn sx-btn-ghost" onClick={onRefill}>
              Free refill
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}

function PrizeTable({ def, compact }: { def: TicketDef; compact?: boolean }) {
  const st = tableStats(def);
  const price = BigInt(def.price);
  const rows = st.rows.map((r) => r).sort((a, b) => b.x - a.x);
  return (
    <table className={`sx-table${compact ? ' compact' : ''}`} data-testid="sx-prize-table">
      <thead>
        <tr>
          <th>Win</th>
          <th>Prize</th>
          <th>Odds</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            <td>{r.label}</td>
            <td>
              {formatRCCompact(price * BigInt(r.x))} <span className="sx-muted">({r.x}×)</span>
            </td>
            <td>1 in {r.oneIn >= 1000 ? Math.round(r.oneIn).toLocaleString('en-US') : r.oneIn.toFixed(1)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RulesModal({ def, onClose }: { def: TicketDef; onClose: () => void }) {
  const st = tableStats(def);
  const price = BigInt(def.price);
  return (
    <Modal title={`${def.name}: rules & prizes`} onClose={onClose} testid="sx-rules" wide>
      <ul className="sx-rules">
        {def.rules.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      <PrizeTable def={def} />
      <div className="sx-statrow">
        <div>
          <span>Ticket price</span>
          <b>{formatRCFull(price)} RC</b>
        </div>
        <div>
          <span>Odds of any prize</span>
          <b>1 in {(1 / st.pWin).toFixed(2)}</b>
        </div>
        <div>
          <span>Expected return</span>
          <b>{(st.rtp * 100).toFixed(2)}%</b>
        </div>
        <div>
          <span>Top prize</span>
          <b>{formatRCFull(price * BigInt(st.maxX))} RC</b>
        </div>
      </div>
      <p className="sx-small sx-muted">
        Prizes include the ticket price: a 1× prize gets your coins back (break-even). The whole result is drawn from this table with a secure random number the moment you buy, then shown on the ticket; scratching order changes nothing. Losing tickets are filled at random. Odds never change with your balance or history. {DISCLAIMER}
      </p>
    </Modal>
  );
}

// ---------------- ticket ----------------
function TicketScreen({
  id,
  service,
  sound,
  reducedMotion,
  instant,
  busy,
  onBuyAgain,
  onShop,
  onMine,
  onRules,
}: {
  id: string;
  service: ScratchService;
  sound: ScratchSound;
  reducedMotion: boolean;
  instant: boolean;
  busy: boolean;
  onBuyAgain: (defId: string) => void;
  onShop: () => void;
  onMine: () => void;
  onRules: (id: string) => void;
}) {
  const rec = service.store.get(id);
  const layer = useRef<ScratchHandle>(null);
  const [cel, setCel] = useState<{ tier: Tier; amount: bigint } | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [justSettled, setJustSettled] = useState(false);
  const def = rec ? getDef(rec.meta.def) : undefined;
  const initial = useRef(rec ? { mask: rec.mask, revealed: rec.revealed } : null);

  const onProgress = useCallback(
    async (areas: string[], mask: string) => {
      const r = await service.reveal(id, areas, mask);
      if (r && r.ok && !r.already && r.prize !== undefined) {
        const cur = service.store.get(id);
        const d = cur && getDef(cur.meta.def);
        if (!d) return;
        setJustSettled(true);
        const x = Number(r.prize / BigInt(d.price));
        const t = tierFor(d, x);
        if (t) {
          if (t === 'small') sound.match(), sound.coins(5);
          else sound.fanfare(t);
          setCel({ tier: t, amount: r.prize });
        } else sound.lose();
      }
    },
    [id, service, sound],
  );

  const revealAll = useCallback(async () => {
    setRevealing(true);
    try {
      await layer.current?.revealAll();
    } finally {
      setRevealing(false);
    }
  }, []);

  // instant-reveal preference: uncover a fresh ticket right away
  useEffect(() => {
    if (instant && rec && rec.status === 'active' && rec.revealed.length === 0) {
      const t = window.setTimeout(() => void revealAll(), 250);
      return () => window.clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (!rec || !def) {
    return (
      <div className="sx-empty">
        <p>This ticket isn't on this device anymore.</p>
        <button type="button" className="sx-btn sx-btn-green" onClick={onShop}>
          Back to the shop
        </button>
      </div>
    );
  }
  const ids = areaIds(def);
  const revealedSet = new Set(rec.revealed);
  const complete = ids.every((a) => revealedSet.has(a));
  const ev = evaluate(def, rec.meta.outcome);
  const wins = new Set(complete ? ev.lines.flatMap((l) => l.areas) : []);
  const price = BigInt(def.price);
  const prize = price * BigInt(ev.x);
  const settled = rec.status === 'settled';
  const th = themeOf(def.theme);

  return (
    <div className={`sx-play sx-theme-${def.theme}`} style={{ '--sx-a': th.accent, '--sx-b': th.accent2 } as React.CSSProperties} data-testid="sx-ticket-screen" data-status={rec.status} data-complete={complete ? '1' : '0'}>
      <div className="sx-stage">
        <div
          className={`sx-ticket${complete ? ' done' : ''}${complete && ev.x > 0 ? ' won' : ''}`}
          data-testid="sx-ticket"
          data-ticket={rec.meta.id}
          tabIndex={0}
          role="group"
          aria-label={`${def.name} ticket. ${complete ? 'Fully revealed.' : 'Scratch the foil, or press Enter to reveal the next spot.'}`}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !complete) {
              e.preventDefault();
              layer.current?.revealNext();
            }
          }}
        >
          <TicketArt def={def} outcome={rec.meta.outcome} revealed={revealedSet} wins={wins} ticketNo={rec.meta.id} />
          {!complete && initial.current && (
            <ScratchLayer
              ref={layer}
              def={def}
              ticketId={rec.meta.id}
              initialMask={initial.current.mask}
              initialRevealed={initial.current.revealed}
              reducedMotion={reducedMotion}
              sound={sound}
              onProgress={onProgress}
            />
          )}
          {cel && cel.tier !== 'top' && <Celebration tier={cel.tier} amount={cel.amount} theme={th} themeName={def.theme} reducedMotion={reducedMotion} onDone={() => setCel(null)} />}
        </div>
      </div>
      {cel && cel.tier === 'top' && <Celebration tier="top" amount={cel.amount} theme={th} themeName={def.theme} reducedMotion={reducedMotion} onDone={() => setCel(null)} />}

      <aside className="sx-side">
        <div className="sx-side-head">
          <p className="sx-type">{th.type}</p>
          <h2>{def.name}</h2>
          <p className="sx-muted sx-small" data-testid="sx-progress" aria-live="polite">
            {complete ? 'Fully revealed' : `Revealed ${rec.revealed.filter((a) => ids.includes(a)).length} of ${ids.length}`} · ticket {rec.meta.id.slice(0, 8)} · {new Date(rec.meta.at).toLocaleString()}
          </p>
        </div>
        {!complete && (
          <div className="sx-actions">
            <button type="button" className="sx-btn sx-btn-green sx-btn-lg" onClick={() => void revealAll()} disabled={revealing} data-testid="sx-reveal-all">
              Scratch all
            </button>
            <button type="button" className="sx-btn sx-btn-ghost" onClick={() => onRules(def.id)}>
              Rules &amp; odds
            </button>
          </div>
        )}
        {!complete && (
          <div className="sx-howto">
            <h4>How to play</h4>
            <ul className="sx-rules">
              {def.rules.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
            <p className="sx-small sx-muted">Drag across the foil to scratch. Keyboard: focus the ticket and press Enter to uncover the next spot.</p>
          </div>
        )}
        {complete && (
          <div className={`sx-result ${ev.x > 0 ? 'win' : 'lose'}`} data-testid="sx-result" data-prize={prize.toString()} data-settled={settled ? '1' : '0'}>
            <p className="sx-result-head">{ev.x > 0 ? (ev.x === 1 ? 'Break-even win' : 'Winner!') : 'No win this time'}</p>
            {ev.lines.length > 0 && (
              <ul className="sx-lines">
                {ev.lines.map((l, i) => (
                  <li key={i}>
                    {l.label} <b>{formatRCCompact(price * BigInt(l.x))}</b>
                  </li>
                ))}
                {ev.mult > 1 && <li>Golden Key × {ev.mult}</li>}
              </ul>
            )}
            <dl className="sx-money">
              <div>
                <dt>Ticket cost</dt>
                <dd>−{formatRCFull(price)}</dd>
              </div>
              <div>
                <dt>Prize (gross)</dt>
                <dd data-testid="sx-gross">{formatRCFull(prize)}</dd>
              </div>
              <div className="net">
                <dt>Net</dt>
                <dd className={prize > price ? 'pos' : prize < price ? 'neg' : ''}>
                  {prize >= price ? '+' : '−'}
                  {formatRCFull(prize >= price ? prize - price : price - prize)} RC
                </dd>
              </div>
            </dl>
            <p className="sx-small sx-muted" data-testid="sx-paid">
              {settled ? (rec.auto ? 'Credited to your wallet automatically (ticket was left unscratched).' : justSettled ? 'Paid to your Royale Coins wallet.' : 'Already paid to your wallet.') : rec.status === 'void' ? 'This ticket has no open wallet round.' : 'Paying…'}
            </p>
            <div className="sx-actions">
              <button type="button" className="sx-btn sx-btn-green sx-btn-lg" disabled={busy || service.bank.balance < price} onClick={() => onBuyAgain(def.id)} data-testid="sx-buy-again">
                {service.bank.balance < price ? 'Not enough RC' : `Buy another · ${formatRCCompact(price)}`}
              </button>
              <button type="button" className="sx-btn sx-btn-ghost" onClick={onShop}>
                Shop
              </button>
              <button type="button" className="sx-btn sx-btn-ghost" onClick={onMine}>
                My Tickets
              </button>
            </div>
          </div>
        )}
        <p className="sx-disclaimer">{DISCLAIMER}</p>
      </aside>
    </div>
  );
}

// ---------------- my tickets ----------------
function MyTickets({ service, onOpen }: { service: ScratchService; onOpen: (id: string) => void }) {
  const all = service.store.list();
  const t = service.store.totals();
  const active = all.filter((r) => r.status === 'active');
  const done = all.filter((r) => r.status === 'settled' || r.status === 'void');
  const net = BigInt(t.won) - BigInt(t.spent);
  return (
    <div className="sx-mine" data-testid="sx-mine">
      <div className="sx-statrow">
        <div>
          <span>Tickets played</span>
          <b data-testid="sx-played">{t.played.toLocaleString('en-US')}</b>
        </div>
        <div>
          <span>Coins spent</span>
          <b>
            <RCAmount value={t.spent} testId="sx-spent" />
          </b>
        </div>
        <div>
          <span>Coins won</span>
          <b>
            <RCAmount value={t.won} testId="sx-won" />
          </b>
        </div>
        <div>
          <span>Net</span>
          <b className={net > 0n ? 'pos' : net < 0n ? 'neg' : ''}>
            <RCAmount value={net} signed />
          </b>
        </div>
      </div>
      <h3>Unfinished ({active.length})</h3>
      {active.length === 0 && <p className="sx-muted sx-small">No tickets waiting to be scratched.</p>}
      <ul className="sx-list">
        {active.map((r) => (
          <TicketRow key={r.meta.id} r={r} onOpen={onOpen} />
        ))}
      </ul>
      <h3>Completed ({done.length})</h3>
      {done.length === 0 && <p className="sx-muted sx-small">Finished tickets show up here.</p>}
      <ul className="sx-list" data-testid="sx-history">
        {done.map((r) => (
          <TicketRow key={r.meta.id} r={r} onOpen={onOpen} />
        ))}
      </ul>
      <p className="sx-disclaimer">{DISCLAIMER}</p>
    </div>
  );
}

function TicketRow({ r, onOpen }: { r: TicketRec; onOpen: (id: string) => void }) {
  const def = getDef(r.meta.def);
  if (!def) return null;
  const th = themeOf(def.theme);
  const price = BigInt(r.meta.price);
  const prize = r.prize !== undefined ? BigInt(r.prize) : null;
  const ev = evaluate(def, r.meta.outcome);
  return (
    <li>
      <button type="button" className="sx-row" onClick={() => onOpen(r.meta.id)} data-testid="sx-row" data-status={r.status} data-ticket={r.meta.id}>
        <span className="sx-row-thumb" style={{ backgroundImage: `url("${th.image}")` }} aria-hidden />
        <span className="sx-row-main">
          <b>{def.name}</b>
          <span className="sx-muted sx-small">
            {new Date(r.meta.at).toLocaleString()} · #{r.meta.id.slice(0, 8)}
          </span>
          <span className="sx-small">{r.status === 'active' ? `In progress · ${r.revealed.length} spots revealed` : prize && prize > 0n ? ev.lines.map((l) => l.label).join(' + ') + (ev.mult > 1 ? ` × ${ev.mult} key` : '') : r.status === 'void' ? 'No wallet round' : 'No win'}</span>
        </span>
        <span className="sx-row-amt">
          <span className="sx-muted sx-small">−{formatRCCompact(price)}</span>
          {r.status === 'active' ? <b className="sx-pill">Resume</b> : <b className={prize && prize > 0n ? 'pos' : ''}>{prize && prize > 0n ? `+${formatRCCompact(prize)}` : '0'}</b>}
        </span>
      </button>
    </li>
  );
}

function Modal({ title, onClose, children, testid, wide }: { title: string; onClose: () => void; children: React.ReactNode; testid: string; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="sx-modal-back" onClick={onClose}>
      <div className={`sx-modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} data-testid={testid}>
        <div className="sx-modal-head">
          <h2>{title}</h2>
          <button type="button" className="sx-icon" aria-label="Close" onClick={onClose} data-testid="sx-modal-close">
            ✕
          </button>
        </div>
        <div className="sx-modal-body">{children}</div>
      </div>
    </div>
  );
}

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactElement } from 'react';
import { GAMES, COMING_SOON, getGame, type GameConfig, type NativeGame, type NativeModuleProps } from './games/registry';
import { EmbeddedFrame } from './games/EmbeddedFrame';
import { wallet, useWallet, useSettings, setSettings, useProfile, setProfile, AVATARS, store } from './state/casino';
import type { LedgerEntry } from './wallet/ledger';
import { COLLECTION_ROUND_PREFIX } from './wallet/Wallet';
import { RCAmount } from '@roulette/components/RCAmount';
import { formatRCCompact } from '@roulette/engine/rc';
import { economyConfig } from './economy/config';
import { IS_PREVIEW } from './state/storage';

export const DISCLAIMER = 'Virtual credits only. No monetary value. Not real gambling.';
const count = (n: number) => n.toLocaleString('en-US');

type Route = { name: 'home' } | { name: 'history' } | { name: 'play'; id: string };

function parseHash(): Route {
  const h = window.location.hash.replace(/^#\/?/, '');
  const [a, b] = h.split('/');
  if (a === 'history') return { name: 'history' };
  if (a === 'play' && b && getGame(b)) return { name: 'play', id: b };
  return { name: 'home' };
}
function go(path: string) {
  if (window.location.hash !== `#/${path}`) window.location.hash = `/${path}`;
}

const nativeCache = new Map<string, ComponentType<NativeModuleProps>>();
function nativeComponent(g: NativeGame) {
  let c = nativeCache.get(g.id);
  if (!c) {
    c = lazy(g.load);
    nativeCache.set(g.id, c);
  }
  return c;
}

export default function App() {
  const [route, setRoute] = useState<Route>(parseHash);
  const [menu, setMenu] = useState(false);
  const [panel, setPanel] = useState<null | 'settings' | 'profile'>(null);
  const settings = useSettings();
  useEffect(() => {
    const f = () => {
      setRoute(parseHash());
      setMenu(false);
    };
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  useEffect(() => {
    document.documentElement.classList.toggle('cz-reduce', settings.reducedMotion);
  }, [settings.reducedMotion]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenu(false);
        setPanel(null);
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const stageRef = useRef<HTMLDivElement>(null);
  const fullscreen = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void el.requestFullscreen?.().catch(() => {});
  }, []);
  const exitGame = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    go('');
  }, []);

  if (route.name === 'play') {
    const g = getGame(route.id)!;
    return (
      <div className="cz-stage cz-enter-stage" ref={stageRef} data-testid="game-stage">
        {g.trust === 'native-verified' ? (
          <NativeHost game={g} onExit={exitGame} onFullscreen={fullscreen} />
        ) : (
          <EmbeddedFrame key={g.id} game={g} onExit={exitGame} onFullscreen={fullscreen} />
        )}
      </div>
    );
  }

  return (
    <div className="cz-app">
      <TopBar route={route} onMenu={() => setMenu(true)} onPanel={setPanel} />
      <main className="cz-scroll" data-testid="hub-scroll">
        <div className="cz-view" key={route.name}>
          {route.name === 'home' ? <Home onPanel={setPanel} /> : <History />}
        </div>
        <footer className="cz-footer">
          <p className="cz-disclaimer" data-testid="disclaimer">
            {DISCLAIMER}
          </p>
          <p className="cz-muted cz-small">Free to play. No deposits, no purchases, no cash-out. Credits can't be exchanged for anything.</p>
          {!store.persistent && <p className="cz-muted cz-small">Storage is off in this browser, so progress lasts only until you close the tab.</p>}
        </footer>
      </main>
      {menu && <Drawer route={route} onClose={() => setMenu(false)} onPanel={(p) => (setMenu(false), setPanel(p))} />}
      {panel === 'settings' && <SettingsPanel onClose={() => setPanel(null)} />}
      {panel === 'profile' && <ProfilePanel onClose={() => setPanel(null)} />}
    </div>
  );
}

function NativeHost({ game, onExit, onFullscreen }: { game: NativeGame; onExit: () => void; onFullscreen: () => void }) {
  const C = nativeComponent(game);
  return (
    <Suspense
      fallback={
        <div className="cz-embed-overlay" data-testid="native-loading">
          <div className="cz-spinner" aria-hidden />
          <p>Loading {game.name}…</p>
        </div>
      }
    >
      <C gameId={game.id} onExit={onExit} onFullscreen={onFullscreen} />
    </Suspense>
  );
}

function Logo() {
  return (
    <a className="cz-logo" href="#/" aria-label="Royale Casino lobby">
      <svg viewBox="0 0 36 36" width="30" height="30" aria-hidden>
        <defs>
          <linearGradient id="czg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#00e701" />
            <stop offset="1" stopColor="#00a3ff" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="32" height="32" rx="9" fill="#0f212e" stroke="url(#czg)" strokeWidth="2.5" />
        <path d="M9 23 L10.5 13 L14.5 17.5 L18 11 L21.5 17.5 L25.5 13 L27 23 Z" fill="url(#czg)" />
        <rect x="9" y="24.5" width="18" height="2.6" rx="1.3" fill="url(#czg)" />
      </svg>
      <span>
        Royale <b>Casino</b>
      </span>
    </a>
  );
}

function WalletPill() {
  const w = useWallet();
  return (
    <div className="cz-wallet" title={DISCLAIMER}>
      <span className="cz-coin">◆</span>
      <RCAmount value={w.balance} testId="hub-balance" align="end" unit />
      {w.canRefill() && (
        <button type="button" className="cz-refill" data-testid="hub-refill" onClick={() => void w.refill()}>
          Free refill
        </button>
      )}
    </div>
  );
}

function TopBar({ route, onMenu, onPanel }: { route: Route; onMenu: () => void; onPanel: (p: 'settings' | 'profile') => void }) {
  const p = useProfile();
  return (
    <header className="cz-top">
      <button type="button" className="cz-icon cz-burger" aria-label="Open menu" data-testid="menu-open" onClick={onMenu}>
        <span />
        <span />
        <span />
      </button>
      <Logo />
      <nav className="cz-nav" aria-label="Main">
        <a href="#/" className={route.name === 'home' ? 'on' : ''}>
          Lobby
        </a>
        <a href="#/history" className={route.name === 'history' ? 'on' : ''} data-testid="nav-history">
          History
        </a>
      </nav>
      <div className="cz-top-right">
        <WalletPill />
        <button type="button" className="cz-avatar" aria-label="Profile" data-testid="open-profile" onClick={() => onPanel('profile')}>
          {p.avatar}
        </button>
        <button type="button" className="cz-icon cz-hide-sm" aria-label="Settings" data-testid="open-hub-settings" onClick={() => onPanel('settings')}>
          ⚙︎
        </button>
      </div>
    </header>
  );
}

function Drawer({ route, onClose, onPanel }: { route: Route; onClose: () => void; onPanel: (p: 'settings' | 'profile') => void }) {
  const p = useProfile();
  return (
    <div className="cz-drawer-back" onClick={onClose} data-testid="menu">
      <aside className="cz-drawer" onClick={(e) => e.stopPropagation()} aria-label="Menu">
        <div className="cz-drawer-head">
          <Logo />
          <button type="button" className="cz-icon" aria-label="Close menu" data-testid="menu-close" onClick={onClose}>
            ✕
          </button>
        </div>
        <button type="button" className="cz-drawer-profile" onClick={() => onPanel('profile')}>
          <span className="cz-avatar big">{p.avatar}</span>
          <span>
            <b>{p.name}</b>
            <span className="cz-muted cz-small">Edit profile</span>
          </span>
        </button>
        <a href="#/" className={`cz-drawer-link ${route.name === 'home' ? 'on' : ''}`} onClick={onClose}>
          🏠 Lobby
        </a>
        <a href="#/history" className={`cz-drawer-link ${route.name === 'history' ? 'on' : ''}`} onClick={onClose} data-testid="menu-history">
          🧾 Transaction history
        </a>
        <button type="button" className="cz-drawer-link" onClick={() => onPanel('settings')} data-testid="menu-settings">
          ⚙︎ Settings
        </button>
        <p className="cz-drawer-sub">Games</p>
        {GAMES.map((g) => (
          <a key={g.id} href={`#/play/${g.id}`} className="cz-drawer-link" onClick={onClose} data-testid={`menu-game-${g.id}`}>
            <span aria-hidden>{g.art.glyph}</span> {g.name}
          </a>
        ))}
        <div className="cz-drawer-foot">
          <p className="cz-disclaimer">{DISCLAIMER}</p>
          <a className="cz-muted cz-small" href="/directory/">
            ← All arcade games
          </a>
        </div>
      </aside>
    </div>
  );
}

function Home({ onPanel }: { onPanel: (p: 'settings' | 'profile') => void }) {
  const w = useWallet();
  const p = useProfile();
  const featured = GAMES[0];
  return (
    <div className="cz-home">
      {w.integrityIssue && (
        <div className="cz-banner" role="status" data-testid="integrity-banner">
          {w.integrityIssue}
        </div>
      )}
      {IS_PREVIEW && (
        <div className="cz-banner cz-preview" role="status" data-testid="preview-banner">
          Preview build. It uses its own test wallet on this device, separate from your live casino balance.
        </div>
      )}
      <MigrationOffer />
      <section className="cz-hero">
        <div className="cz-hero-glow" aria-hidden />
        <div className="cz-hero-text">
          <p className="cz-eyebrow">
            Welcome back,{' '}
            <button type="button" className="cz-linkbtn" onClick={() => onPanel('profile')}>
              {p.avatar} {p.name}
            </button>
          </p>
          <h1>
            Spin. Stack. <span>Play free.</span>
          </h1>
          <p className="cz-muted">One wallet of Royale Coins (RC) for every native game, plus your favorite slots, all in one lobby.</p>
          <div className="cz-row">
            <a className="cz-btn cz-btn-green cz-btn-lg" href={`#/play/${featured.id}`} data-testid="hero-play">
              Play {featured.name}
            </a>
            <a className="cz-btn cz-btn-lg" href="#/history">
              History
            </a>
          </div>
        </div>
        <div className="cz-hero-card">
          <p className="cz-muted cz-small">Royale Coins</p>
          <p className="cz-hero-bal">
            <span className="cz-coin">◆</span> <RCAmount value={w.balance} testId="hero-balance" align="start" unit />
          </p>
          <p className="cz-muted cz-small">Shared by native games. Free refill below {formatRCCompact(w.refillThreshold)} RC.</p>
        </div>
      </section>

      <section>
        <div className="cz-sec-head">
          <h2>Games</h2>
          <span className="cz-muted cz-small">{GAMES.length} games</span>
        </div>
        <div className="cz-grid" data-testid="game-grid">
          {GAMES.map((g) => (
            <GameCard key={g.id} g={g} />
          ))}
        </div>
      </section>

      <section>
        <div className="cz-sec-head">
          <h2>Coming soon</h2>
        </div>
        <div className="cz-soon">
          {COMING_SOON.map((c) => (
            <div key={c.id} className="cz-soon-card">
              <span aria-hidden>{c.glyph}</span> {c.name}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function GameCard({ g }: { g: GameConfig }) {
  return (
    <a className="cz-card" href={`#/play/${g.id}`} data-testid={`card-${g.id}`} aria-label={`Play ${g.name}`}>
      <div className="cz-card-art" style={{ background: g.art.image ? `url("${g.art.image}") center 30% / cover no-repeat, ${g.art.bg}` : g.art.bg }}>
        {g.art.svg === 'roulette' ? (
          <RouletteArt />
        ) : g.art.svg === 'plinko' ? (
          <PlinkoArt />
        ) : g.art.logo ? (
          <img className="cz-card-logo" src={g.art.logo} alt="" loading="lazy" onError={(e) => ((e.currentTarget.style.display = 'none'))} />
        ) : (
          <span className="cz-card-glyph" aria-hidden>
            {g.art.glyph}
          </span>
        )}
        {g.art.thumb && <img className="cz-card-thumb" src={g.art.thumb} alt="" loading="lazy" decoding="async" onError={(e) => (e.currentTarget.style.display = 'none')} />}
        <span className="cz-card-shade" aria-hidden />
        <span className={`cz-badge ${g.trust === 'native-verified' ? 'native' : 'embed'}`}>{g.badge}</span>
      </div>
      <div className="cz-card-body">
        <div>
          <p className="cz-card-cat">{g.category}</p>
          <h3>{g.name}</h3>
          <p className="cz-muted cz-small">{g.tagline}</p>
        </div>
        <span className="cz-play" aria-hidden>
          ▶
        </span>
      </div>
    </a>
  );
}

/** Card art for Royale Plinko: neon peg triangle, two balls with trails, multiplier buckets (original SVG). */
function PlinkoArt() {
  const rows = 7;
  const pegs: ReactElement[] = [];
  for (let r = 0; r < rows; r++)
    for (let j = 0; j < r + 3; j++) {
      const x = 100 + (j - (r + 2) / 2) * 15;
      const y = 22 + r * 13;
      pegs.push(<circle key={`${r}-${j}`} cx={x} cy={y} r="2.5" fill="#fff" filter="url(#pkglow)" />);
    }
  const bcol = ['#FF1493', '#FFB13D', '#00FF66', '#3DF2FF', '#7B5CFF', '#3DF2FF', '#00FF66', '#FFB13D', '#FF1493'];
  return (
    <svg className="cz-card-plinko" viewBox="0 0 200 140" aria-hidden>
      <defs>
        <filter id="pkglow" x="-200%" y="-200%" width="500%" height="500%">
          <feGaussianBlur stdDeviation="1.6" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <linearGradient id="pktrail" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#00FF66" stopOpacity="0" />
          <stop offset="1" stopColor="#00FF66" stopOpacity="0.8" />
        </linearGradient>
        <linearGradient id="pktrail2" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FF1493" stopOpacity="0" />
          <stop offset="1" stopColor="#FF1493" stopOpacity="0.8" />
        </linearGradient>
      </defs>
      {pegs}
      <path d="M100 6 Q 98 20 92.5 26 Q 88 33 85 39" stroke="url(#pktrail)" strokeWidth="4" fill="none" strokeLinecap="round" />
      <circle cx="85" cy="40" r="5.6" fill="#00FF66" filter="url(#pkglow)" />
      <path d="M115 52 Q 119 60 122.5 66 Q 126 74 130 79" stroke="url(#pktrail2)" strokeWidth="4" fill="none" strokeLinecap="round" />
      <circle cx="130" cy="80" r="5.6" fill="#FF1493" filter="url(#pkglow)" />
      {bcol.map((c, i) => (
        <rect key={i} x={100 + (i - 4) * 15 - 6.5} y="111" width="13" height="11" rx="3" fill={c} filter="url(#pkglow)" />
      ))}
    </svg>
  );
}

const WHEEL = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
/** Card art for roulette: a small European wheel drawn in SVG. */
function RouletteArt() {
  const segs = WHEEL.map((n, i) => {
    const a0 = (i / 37) * Math.PI * 2 - Math.PI / 2;
    const a1 = ((i + 1) / 37) * Math.PI * 2 - Math.PI / 2;
    const p = (r: number, a: number) => `${50 + r * Math.cos(a)} ${50 + r * Math.sin(a)}`;
    const fill = n === 0 ? '#419e3f' : REDS.has(n) ? '#fe2247' : '#1b2a33';
    return <path key={n} d={`M${p(30, a0)} L${p(46, a0)} A46 46 0 0 1 ${p(46, a1)} L${p(30, a1)} A30 30 0 0 0 ${p(30, a0)}Z`} fill={fill} />;
  });
  return (
    <svg className="cz-card-wheel" viewBox="0 0 100 100" aria-hidden>
      <circle cx="50" cy="50" r="49" fill="#5b3a1e" stroke="#f2b10c" strokeWidth="1.5" />
      {segs}
      <circle cx="50" cy="50" r="30" fill="#0f3b24" stroke="#f2b10c" strokeWidth="1" />
      <circle cx="50" cy="50" r="12" fill="#c9a23a" />
      <path d="M50 30 L53 50 L50 70 L47 50Z M30 50 L50 47 L70 50 L50 53Z" fill="#f2d675" />
      <circle cx="50" cy="12" r="3.2" fill="#fff" />
    </svg>
  );
}

function gameName(id: string) {
  return id === 'casino' ? 'Casino' : getGame(id)?.name ?? id;
}

function History() {
  const w = useWallet();
  const [filter, setFilter] = useState('all');
  // a tray payout is a zero-stake round (bet 0 + payout): show only its payout line
  const all = w.entries().filter((e) => !(e.type === 'bet' && e.amount === '0' && e.roundId.startsWith(COLLECTION_ROUND_PREFIX)));
  const rows = useMemo(() => (filter === 'all' ? all : all.filter((e) => e.gameId === filter)), [all, filter]);
  const issues = w.verify();
  const totals = useMemo(() => {
    let bet = 0n,
      won = 0n,
      rounds = 0;
    for (const e of all) {
      if (e.type === 'bet') (bet += BigInt(e.amount)), rounds++;
      if (e.type === 'payout') won += BigInt(e.amount);
    }
    return { bet, won, rounds };
  }, [all]);
  return (
    <div className="cz-history" data-testid="history">
      <div className="cz-sec-head">
        <h2>Transaction history</h2>
        <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter by game" className="cz-select">
          <option value="all">All</option>
          <option value="casino">Refills</option>
          {GAMES.filter((g) => g.trust === 'native-verified').map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </div>
      <div className="cz-stats">
        <div>
          <span className="cz-muted cz-small">Rounds</span>
          <b>{count(totals.rounds)}</b>
        </div>
        <div>
          <span className="cz-muted cz-small">Wagered</span>
          <b>
            <RCAmount value={totals.bet} testId="hist-wagered" />
          </b>
        </div>
        <div>
          <span className="cz-muted cz-small">Returned</span>
          <b>
            <RCAmount value={totals.won} testId="hist-returned" />
          </b>
        </div>
      </div>
      <p className={`cz-small ${issues.length ? 'cz-bad' : 'cz-good'}`} data-testid="ledger-status">
        {issues.length ? `Ledger problem: ${issues[0]}` : `✓ Ledger verified · ${all.length} recent entries · ${w.pendingRounds().length} open rounds`}
      </p>
      <p className="cz-muted cz-small">Slots in the lobby keep their own balances, so their spins are not listed here.</p>
      <ul className="cz-ledger" data-testid="ledger">
        {rows.slice(0, 300).map((e) => (
          <LedgerRow key={e.id} e={e} />
        ))}
        {!rows.length && <li className="cz-muted">Nothing yet.</li>}
      </ul>
    </div>
  );
}

function LedgerRow({ e }: { e: LedgerEntry }) {
  const sign = e.type === 'bet' ? '−' : '+';
  const amount = BigInt(e.amount);
  const label =
    e.type === 'bet' ? 'Bet' : e.type === 'payout' ? (e.roundId.startsWith(COLLECTION_ROUND_PREFIX) ? 'Tray win' : amount > 0n ? 'Win' : 'No win') : e.note === 'starting credits' ? 'Starting coins' : e.note === 'migration grant' ? 'Migration grant' : 'Free refill';
  return (
    <li className={`cz-lrow ${e.type}`} data-type={e.type} data-round={e.roundId}>
      <div>
        <b>{label}</b>
        <span className="cz-muted cz-small">
          {gameName(e.gameId)} · {new Date(e.timestamp).toLocaleString()} · #{e.roundId.slice(0, 8)}
        </span>
      </div>
      <div className="cz-lamt">
        <b className={e.type === 'bet' ? 'neg' : amount > 0n ? 'pos' : ''}>
          {sign}
          <RCAmount value={amount} align="end" unit />
        </b>
        <span className="cz-muted cz-small">
          bal <RCAmount value={e.balanceAfter} align="end" />
        </span>
      </div>
    </li>
  );
}

function Modal({ title, onClose, children, testid }: { title: string; onClose: () => void; children: React.ReactNode; testid: string }) {
  return (
    <div className="cz-modal-back" onClick={onClose}>
      <div className="cz-modal" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()} data-testid={testid}>
        <div className="cz-modal-head">
          <h2>{title}</h2>
          <button type="button" className="cz-icon" aria-label="Close" onClick={onClose} data-testid="modal-close">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Toggle({ label, hint, on, set, testid }: { label: string; hint: string; on: boolean; set: (v: boolean) => void; testid: string }) {
  return (
    <label className="cz-toggle">
      <span>
        <b>{label}</b>
        <span className="cz-muted cz-small">{hint}</span>
      </span>
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} data-testid={testid} />
      <i aria-hidden />
    </label>
  );
}

function SettingsPanel({ onClose }: { onClose: () => void }) {
  const s = useSettings();
  return (
    <Modal title="Settings" onClose={onClose} testid="hub-settings">
      <Toggle label="Sound" hint="Native games. Slots have their own sound buttons." on={s.sound} set={(v) => setSettings({ ...s, sound: v })} testid="set-sound" />
      <Toggle label="Reduced motion" hint="Shorter spins, no shake or particles." on={s.reducedMotion} set={(v) => setSettings({ ...s, reducedMotion: v })} testid="set-motion" />
      <Toggle label="Fast mode" hint="Quicker rounds in native games." on={s.fastMode} set={(v) => setSettings({ ...s, fastMode: v })} testid="set-fast" />
      <p className="cz-disclaimer">{DISCLAIMER}</p>
    </Modal>
  );
}

function ProfilePanel({ onClose }: { onClose: () => void }) {
  const p = useProfile();
  const [name, setName] = useState(p.name);
  return (
    <Modal title="Player profile" onClose={onClose} testid="hub-profile">
      <p className="cz-muted cz-small">Saved only on this device.</p>
      <label className="cz-field">
        <span>Name</span>
        <input value={name} maxLength={20} onChange={(e) => setName(e.target.value)} onBlur={() => setProfile({ name })} data-testid="profile-name" />
      </label>
      <p className="cz-field-label">Avatar</p>
      <div className="cz-avatars">
        {AVATARS.map((a) => (
          <button key={a} type="button" className={`cz-avatar ${a === p.avatar ? 'sel' : ''}`} onClick={() => setProfile({ avatar: a })} aria-label={`Avatar ${a}`} data-testid="avatar-option">
            {a}
          </button>
        ))}
      </div>
      <div className="cz-row">
        <button
          type="button"
          className="cz-btn cz-btn-green"
          data-testid="profile-save"
          onClick={() => {
            setProfile({ name });
            onClose();
          }}
        >
          Save
        </button>
      </div>
      <p className="cz-muted cz-small">Wallet {wallet.walletId.slice(0, 8)} · Royale Coins have no monetary value.</p>
    </Modal>
  );
}

/**
 * Shown only when the economy config sets migration to 'opt-in' and this device still has a v1 (pre-RC) wallet.
 * Nothing changes until the player presses Upgrade. Balance is kept exactly; a backup of the old data is kept.
 */
function MigrationOffer() {
  const w = useWallet();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const cfg = economyConfig();
  if (cfg.migration.mode !== 'opt-in' || w.storageFormat !== 'v1') return msg ? <div className="cz-banner" role="status">{msg}</div> : null;
  return (
    <div className="cz-banner" role="status" data-testid="migration-offer">
      Your wallet uses the older format. Upgrade it to Royale Coins to keep exact balances at any size. Your balance stays the same.{' '}
      <button
        type="button"
        className="cz-btn cz-btn-green"
        disabled={busy}
        data-testid="migration-upgrade"
        onClick={() => {
          setBusy(true);
          void wallet
            .migrate('opt-in')
            .then(async (r) => {
              if (r.ok && cfg.migrationGrant.enabled) await wallet.applyMigrationGrant();
              setMsg(r.ok ? 'Wallet upgraded to Royale Coins.' : "Couldn't upgrade right now. Your wallet is unchanged.");
            })
            .finally(() => setBusy(false));
        }}
      >
        Upgrade wallet
      </button>
    </div>
  );
}

/**
 * Royale Plinko: the game screen (React). Portable: everything hub-specific (the wallet, settings, navigation)
 * arrives through `host`. Virtual credits only. No monetary value. Not real gambling.
 *
 * Order of every drop: validate the bet -> decide the round in full (fair bits, bucket, multiplier, exact payout) ->
 * reserve the stake in the bank (the round, with its decided outcome, is stored as pending) -> only then animate the
 * ball along that exact path -> on landing settle the predetermined payout exactly once.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createRound, describeRound, type PlinkoRound } from './engine';
import { RISKS, ROWS, bucketProbabilities, formatMultiplier, rtp, tableFor, type PlinkoRisk, type PlinkoRows } from './tables';
import { PlinkoRenderer, BALL_COLORS, bucketColor } from './renderer';
import { PlinkoSound } from './sound';
import { PlinkoStats } from './stats';
import { AutoRun, type AutoStopReason } from './auto';
import { ReserveQueue, settleWithRetry, type PlinkoBank } from './bank';
import { compact, full, parseAmount, signed } from './format';
import './plinko.css';

export interface PlinkoLimits {
  minBet: bigint;
  maxBet: bigint;
  presets: bigint[];
}
export interface PlinkoHost {
  bank: PlinkoBank;
  settings: { muted: boolean; reducedMotion: boolean; fast: boolean };
  limits: PlinkoLimits;
  onExit?: () => void;
  onFullscreen?: () => void;
  /** where the player's Plinko preferences are kept (bet, risk, rows, volume) */
  storage?: { getItem(k: string): string | null; setItem(k: string, v: string): void } | null;
  storagePrefix?: string;
  /** hard ceiling for balls in flight; the player picks 1..this (default 25) */
  maxBallsCap?: number;
}

interface Prefs {
  bet: string;
  risk: PlinkoRisk;
  rows: PlinkoRows;
  volume: number;
  mute: boolean;
  ambience: boolean;
  maxBalls: number;
  /** true once the player picks a balls-in-play count themselves */
  maxBallsSet?: boolean;
  statsOpen: boolean;
}
const DEFAULT_PREFS: Prefs = { bet: '100000', risk: 'medium', rows: 12, volume: 0.6, mute: false, ambience: false, maxBalls: 25, statsOpen: true };
/** Phones start with the stats folded so the board gets the room. */
const wideScreen = () => typeof window === 'undefined' || window.innerWidth >= 900;

function loadPrefs(h: PlinkoHost): Prefs {
  try {
    const raw = h.storage?.getItem((h.storagePrefix ?? 'plinko:') + 'prefs');
    const p = raw ? (JSON.parse(raw) as Partial<Prefs>) : {};
    const out = { ...DEFAULT_PREFS, statsOpen: wideScreen(), ...p };
    if (!RISKS.includes(out.risk)) out.risk = DEFAULT_PREFS.risk;
    if (!ROWS.includes(out.rows)) out.rows = DEFAULT_PREFS.rows;
    if (typeof out.bet !== 'string' || parseAmount(out.bet) === null) out.bet = DEFAULT_PREFS.bet;
    out.volume = Math.max(0, Math.min(1, Number(out.volume) || 0));
    // Default is 25 balls in play; a stored count only sticks once the player picked it themselves.
    if (p.maxBallsSet !== true) out.maxBalls = DEFAULT_PREFS.maxBalls;
    out.maxBalls = Math.max(1, Math.min(h.maxBallsCap ?? 25, Math.floor(Number(out.maxBalls) || 1)));
    return out;
  } catch {
    return { ...DEFAULT_PREFS, statsOpen: wideScreen() };
  }
}

const REASONS: Record<string, string> = {
  insufficient: 'Not enough Royale Coins for this bet.',
  limit: 'That bet is outside the table limits.',
  'bad-stake': 'Enter a valid bet.',
  'duplicate-round': 'That drop was already placed.',
  'lock-timeout': 'The wallet is busy in another tab. Try again in a moment.',
  storage: "Couldn't save to this browser's storage. Nothing was charged.",
  'needs-migration': 'Your wallet needs the Royale Coins upgrade for this amount. Nothing was charged.',
  integrity: 'Wallet check failed. Nothing was charged.',
  'untrusted-game': 'This game is not allowed to use the wallet.',
};
const AUTO_STOP: Record<AutoStopReason, string> = {
  user: 'Auto stopped.',
  rounds: 'Auto finished all rounds.',
  profit: 'Auto stopped: profit target reached.',
  loss: 'Auto stopped: loss limit reached.',
  insufficient: 'Auto stopped: not enough Royale Coins for the next ball.',
  error: 'Auto stopped: the wallet refused a drop.',
};

function detectLite() {
  const n = (globalThis.navigator ?? {}) as Navigator & { deviceMemory?: number };
  return (n.hardwareConcurrency ?? 8) <= 4 || (n.deviceMemory ?? 8) <= 2;
}

/** Balance that counts toward its new value (display only; the exact value is always in data-value and the title). */
function useCountUp(v: bigint, off: boolean) {
  const [shown, setShown] = useState(v);
  const from = useRef(v);
  useEffect(() => {
    if (off || shown === v) {
      setShown(v);
      from.current = v;
      return;
    }
    const a = Number(from.current), b = Number(v);
    if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(b - a) > 1e15) {
      setShown(v);
      from.current = v;
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const step = () => {
      const u = Math.min(1, (performance.now() - t0) / 450);
      const e = 1 - (1 - u) ** 3;
      if (u >= 1) {
        setShown(v);
        from.current = v;
        return;
      }
      setShown(BigInt(Math.round(a + (b - a) * e)));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      from.current = v;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, off]);
  return shown;
}

function Amount({ value, exact, testId, className }: { value: bigint; exact?: bigint; testId?: string; className?: string }) {
  const ex = exact ?? value;
  return (
    <span className={`pk-amt ${className ?? ''}`} data-testid={testId} data-value={ex.toString()} title={`${full(ex)} RC`}>
      {compact(value)}
    </span>
  );
}

export default function PlinkoGame({ host }: { host: PlinkoHost }) {
  const { bank, limits } = host;
  const cap = Math.max(1, host.maxBallsCap ?? 25);
  const reduced = host.settings.reducedMotion;
  const [prefs, setPrefsState] = useState<Prefs>(() => loadPrefs(host));
  const setPrefs = useCallback(
    (p: Partial<Prefs>) =>
      setPrefsState((cur) => {
        const next = { ...cur, ...p };
        try {
          host.storage?.setItem((host.storagePrefix ?? 'plinko:') + 'prefs', JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      }),
    [host.storage, host.storagePrefix],
  );
  const balance = useSyncExternalStore(
    (f) => bank.subscribe(f),
    () => bank.balance,
  );
  const shownBalance = useCountUp(balance, reduced);

  const [mode, setMode] = useState<'manual' | 'auto'>('manual');
  const [betText, setBetText] = useState(prefs.bet);
  const bet = parseAmount(betText);
  const [msg, setMsg] = useState<{ text: string; kind: 'info' | 'bad' | 'good' } | null>(null);
  const [inFlight, setInFlight] = useState(0);
  const [lastWin, setLastWin] = useState<{ bp: number; payout: bigint; stake: bigint; id: string } | null>(null);
  const [statsV, setStatsV] = useState(0);
  const [help, setHelp] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [more, setMore] = useState(false);
  const [autoRounds, setAutoRounds] = useState('10');
  const [autoProfit, setAutoProfit] = useState('');
  const [autoLoss, setAutoLoss] = useState('');
  const [autoFast, setAutoFast] = useState(false);
  const [autoOn, setAutoOn] = useState(false);
  const [autoInfo, setAutoInfo] = useState<{ launched: number; net: bigint } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<PlinkoRenderer | null>(null);
  const sound = useMemo(() => new PlinkoSound(), []);
  const stats = useMemo(() => new PlinkoStats(), []);
  const queue = useMemo(() => new ReserveQueue(), []);
  const flying = useRef(new Map<string, PlinkoRound & { auto: AutoRun | null }>());
  const reserving = useRef(0);
  const colorIx = useRef(0);
  const autoRef = useRef<AutoRun | null>(null);
  const autoTimer = useRef(0);
  const mounted = useRef(true);
  const msgTimer = useRef(0);
  const lite = useMemo(detectLite, []);
  const fast = host.settings.fast || (autoOn && autoFast);

  const table = tableFor(prefs.risk, prefs.rows);
  const say = useCallback((text: string, kind: 'info' | 'bad' | 'good' = 'info', ms = 3800) => {
    setMsg({ text, kind });
    window.clearTimeout(msgTimer.current);
    if (ms) msgTimer.current = window.setTimeout(() => mounted.current && setMsg(null), ms);
  }, []);

  // ---------- sound settings ----------
  useEffect(() => {
    sound.setMuted(host.settings.muted || prefs.mute);
    sound.setVolume(prefs.volume);
    sound.setAmbience(prefs.ambience);
  }, [sound, host.settings.muted, prefs.mute, prefs.volume, prefs.ambience]);
  useEffect(() => {
    const unlock = () => sound.unlock();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [sound]);

  // ---------- landing: settle the predetermined payout exactly once ----------
  const onLand = useCallback(
    async (id: string) => {
      const r = flying.current.get(id);
      if (!r) return;
      sound.land(r.multiplierBp);
      const res = await settleWithRetry(bank, r.roundId, r.payout);
      flying.current.delete(id);
      if (!mounted.current) return;
      setInFlight(flying.current.size + reserving.current);
      if (!res.ok) {
        say('A win is waiting to be credited. It will be added automatically shortly.', 'bad', 6000);
        r.auto?.onSettled(r.stake, 0n);
        r.auto?.stop('error');
        return;
      }
      stats.record({ roundId: r.roundId, rows: r.meta.rows, risk: r.meta.risk, bucket: r.bucket, multiplierBp: r.multiplierBp, stake: r.stake, payout: r.payout });
      setStatsV((v) => v + 1);
      setLastWin({ bp: r.multiplierBp, payout: r.payout, stake: r.stake, id: r.roundId });
      if (r.multiplierBp >= 100_000) sound.celebration();
      else if (r.multiplierBp >= 20_000) sound.bigWin();
      else if (r.multiplierBp > 10_000) sound.smallWin();
      if (r.auto) {
        r.auto.onSettled(r.stake, r.payout);
        setAutoInfo({ launched: r.auto.launched, net: r.auto.net });
      }
    },
    [bank, say, sound, stats],
  );

  // ---------- renderer ----------
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const R = new PlinkoRenderer(c, {
      reducedMotion: reduced,
      lite,
      onPeg: (row, rows) => sound.peg(row, rows),
      onLand: (id) => void onLand(id),
    });
    renderer.current = R;
    return () => {
      R.destroy();
      renderer.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    renderer.current?.setOptions({ reducedMotion: reduced, lite, onLand: (id) => void onLand(id) });
  }, [reduced, lite, onLand]);
  useEffect(() => {
    renderer.current?.setBoard(prefs.rows, table);
  }, [prefs.rows, table]);

  // ---------- recovered rounds (a reload or closed tab mid-drop) ----------
  useEffect(() => {
    let off = false;
    void bank.takeRecovered?.().then((list) => {
      if (off || !list.length) return;
      let total = 0n;
      for (const x of list) {
        total += x.payout;
        try {
          const d = describeRound(x.meta);
          stats.record({ roundId: x.roundId, rows: d.rows, risk: d.risk, bucket: d.bucket, multiplierBp: d.multiplierBp, stake: BigInt(d.stake), payout: d.payout });
        } catch {
          /* unreadable: refunded by the host */
        }
      }
      setStatsV((v) => v + 1);
      say(`${list.length} interrupted drop${list.length > 1 ? 's were' : ' was'} settled: ${compact(total)} RC returned.`, 'good', 7000);
    });
    return () => {
      off = true;
    };
  }, [bank, say, stats]);

  // ---------- leaving: settle balls still in the air with their decided payouts ----------
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(autoTimer.current);
      autoRef.current?.stop('user');
      for (const r of flying.current.values()) void bank.settle(r.roundId, r.payout);
      sound.dispose();
    };
  }, [bank, sound]);

  // ---------- one drop ----------
  const betIssue = (stake: bigint | null): string | null => {
    if (stake === null || stake <= 0n) return 'Enter a valid bet.';
    if (stake < limits.minBet) return `Minimum bet is ${compact(limits.minBet)} RC.`;
    if (stake > limits.maxBet) return `Maximum bet is ${compact(limits.maxBet)} RC.`;
    return null;
  };
  const busyCap = autoOn ? prefs.maxBalls : prefs.maxBalls;

  const drop = useCallback(
    async (auto: AutoRun | null): Promise<'ok' | 'full' | AutoStopReason> => {
      const stake = parseAmount(betText);
      const issue = betIssue(stake);
      if (issue) {
        say(issue, 'bad');
        return 'error';
      }
      if (flying.current.size + reserving.current >= busyCap) {
        if (!auto) say(`${busyCap} ball${busyCap > 1 ? 's' : ''} already in play. Change the limit in ⚙︎.`, 'info', 2000);
        return 'full';
      }
      if (stake! > bank.balance) {
        say(bank.canRefill() ? 'Not enough Royale Coins. Grab a free refill.' : REASONS.insufficient, 'bad', 5000);
        return 'insufficient';
      }
      if (auto && !auto.canLaunch(stake!)) return auto.reason ?? 'user';
      // the outcome is decided here, before the stake is taken and before anything is drawn
      const round = createRound({ stake: stake!, rows: prefs.rows, risk: prefs.risk });
      reserving.current++;
      setInFlight(flying.current.size + reserving.current);
      let res: Awaited<ReturnType<PlinkoBank['reserve']>>;
      try {
        res = await queue.run(() => bank.reserve({ roundId: round.roundId, stake: round.stake, meta: round.meta }));
      } catch {
        res = { ok: false, reason: 'storage' };
      }
      reserving.current--;
      if (!mounted.current) {
        if (res.ok) void bank.settle(round.roundId, round.payout);
        return 'user';
      }
      if (!res.ok) {
        setInFlight(flying.current.size + reserving.current);
        say(REASONS[res.reason] ?? `Drop refused (${res.reason}). Nothing was charged.`, 'bad', 5000);
        return res.reason === 'insufficient' ? 'insufficient' : 'error';
      }
      auto?.onReserved(round.stake);
      flying.current.set(round.roundId, { ...round, auto });
      setInFlight(flying.current.size + reserving.current);
      const color = BALL_COLORS[colorIx.current++ % BALL_COLORS.length];
      const isWin = round.multiplierBp >= 10_000;
      renderer.current?.addBall({
        id: round.roundId,
        bits: round.meta.path,
        color,
        multiplierBp: round.multiplierBp,
        label: isWin ? `+${compact(round.payout)}` : formatMultiplier(round.multiplierBp),
        hopMs: fast ? 70 : reduced ? 110 : 140,
      });
      sound.release();
      if (!renderer.current) void onLand(round.roundId);
      return 'ok';
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [betText, prefs.rows, prefs.risk, busyCap, bank, queue, fast, reduced, onLand, say, sound],
  );

  // ---------- auto ----------
  const dropRef = useRef(drop);
  dropRef.current = drop;
  const stopAuto = useCallback(
    (reason: AutoStopReason = 'user') => {
      window.clearTimeout(autoTimer.current);
      const run = autoRef.current;
      if (run) {
        run.stop(reason);
        say(AUTO_STOP[run.reason ?? reason], reason === 'user' || reason === 'rounds' || reason === 'profit' ? 'info' : 'bad', 5000);
      }
      autoRef.current = null;
      setAutoOn(false);
    },
    [say],
  );
  const autoTick = useCallback(async () => {
    const run = autoRef.current;
    if (!run || !mounted.current) return;
    if (!run.running) return stopAuto(run.reason ?? 'user');
    const r = await dropRef.current(run);
    if (autoRef.current !== run) return; // stopped meanwhile
    if (r !== 'ok' && r !== 'full') return stopAuto(r);
    if (!run.running) return stopAuto(run.reason ?? 'user');
    const gap = autoFast || host.settings.fast ? 130 : 300;
    autoTimer.current = window.setTimeout(() => void autoTick(), r === 'full' ? 120 : gap);
  }, [autoFast, host.settings.fast, stopAuto]);
  const startAuto = () => {
    sound.click();
    const rounds = autoRounds.trim() === '' ? 0 : Number(autoRounds.replace(/[,\s]/g, ''));
    if (!Number.isInteger(rounds) || rounds < 0 || rounds > 100000) return say('Rounds must be 0 (until stopped) to 100,000.', 'bad');
    const profit = autoProfit.trim() ? parseAmount(autoProfit) : null;
    const loss = autoLoss.trim() ? parseAmount(autoLoss) : null;
    if ((autoProfit.trim() && profit === null) || (autoLoss.trim() && loss === null)) return say('Stop amounts must be whole RC amounts like 5M.', 'bad');
    const issue = betIssue(bet);
    if (issue) return say(issue, 'bad');
    const run = new AutoRun({ rounds, stopOnProfit: profit, stopOnLoss: loss });
    autoRef.current = run;
    setAutoInfo({ launched: 0, net: 0n });
    setAutoOn(true);
    void autoTick();
  };

  const play = () => {
    sound.unlock();
    sound.click();
    if (mode === 'auto') return autoOn ? stopAuto('user') : startAuto();
    void drop(null);
  };

  // keyboard: space / enter drops a ball (manual) when focus is not in a field
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.code !== 'Space' || /INPUT|SELECT|TEXTAREA|BUTTON/.test(t?.tagName ?? '')) return;
      e.preventDefault();
      if (mode === 'manual') void drop(null);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [mode, drop]);

  // ---------- bet helpers ----------
  const maxAllowed = balance < limits.maxBet ? balance : limits.maxBet;
  const setBet = (v: bigint) => {
    let x = v;
    if (x > maxAllowed) x = maxAllowed;
    if (x < limits.minBet) x = limits.minBet;
    setBetText(x.toString());
    setPrefs({ bet: x.toString() });
    sound.click();
  };
  const commitBet = () => {
    const v = parseAmount(betText);
    if (v === null) {
      setBetText(prefs.bet);
      return;
    }
    let x = v;
    if (x > limits.maxBet) x = limits.maxBet;
    if (x > balance && balance >= limits.minBet) x = balance;
    if (x < limits.minBet) x = limits.minBet;
    setBetText(x.toString());
    setPrefs({ bet: x.toString() });
  };

  const locked = inFlight > 0 || autoOn;
  const probs = useMemo(() => bucketProbabilities(prefs.rows), [prefs.rows]);
  const cfgRtp = useMemo(() => rtp(prefs.risk, prefs.rows), [prefs.risk, prefs.rows]);
  void statsV;

  const playLabel = mode === 'auto' ? (autoOn ? 'Stop Auto' : 'Start Auto') : 'PLAY';
  const betInvalid = betIssue(bet);

  const controls = (
    <>
      <div className="pk-seg" role="tablist" aria-label="Mode">
        {(['manual', 'auto'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            className={mode === m ? 'on' : ''}
            disabled={autoOn}
            data-testid={`pk-mode-${m}`}
            onClick={() => {
              sound.click();
              setMode(m);
            }}
          >
            {m === 'manual' ? 'Manual' : 'Auto'}
          </button>
        ))}
      </div>

      <label className="pk-field">
        <span className="pk-label">
          Bet amount <span className="pk-dim">{bet !== null ? `${full(bet)} RC` : '—'}</span>
        </span>
        <div className={`pk-betrow ${betInvalid && betText ? 'invalid' : ''}`}>
          <span className="pk-coin" aria-hidden>
            ◆
          </span>
          <input
            inputMode="numeric"
            value={betText}
            disabled={autoOn}
            onChange={(e) => setBetText(e.target.value)}
            onBlur={commitBet}
            onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
            aria-label="Bet amount in Royale Coins"
            data-testid="pk-bet"
          />
          <button type="button" disabled={autoOn} onClick={() => bet && setBet(bet / 2n)} data-testid="pk-half">
            ½
          </button>
          <button type="button" disabled={autoOn} onClick={() => bet && setBet(bet * 2n)} data-testid="pk-double">
            2×
          </button>
        </div>
      </label>
      <div className="pk-quick" role="group" aria-label="Quick bets">
        <button type="button" disabled={autoOn} onClick={() => setBet(limits.minBet)} data-testid="pk-min">
          Min
        </button>
        <button type="button" disabled={autoOn} onClick={() => setBet(maxAllowed)} data-testid="pk-max">
          Max
        </button>
        {limits.presets.map((p) => (
          <button
            key={p.toString()}
            type="button"
            disabled={autoOn || p > balance}
            className={bet === p ? 'on' : ''}
            onClick={() => setBet(p)}
            data-testid={`pk-preset-${p}`}
          >
            {compact(p)}
          </button>
        ))}
      </div>

      <div className={`pk-more ${more ? 'open' : ''}`}>
        <div className="pk-two">
          <label className="pk-field">
            <span className="pk-label">Risk</span>
            <select value={prefs.risk} disabled={locked} onChange={(e) => (sound.click(), setPrefs({ risk: e.target.value as PlinkoRisk }))} data-testid="pk-risk">
              {RISKS.map((r) => (
                <option key={r} value={r}>
                  {r[0].toUpperCase() + r.slice(1)}
                </option>
              ))}
            </select>
          </label>
          <label className="pk-field">
            <span className="pk-label">Rows</span>
            <select value={prefs.rows} disabled={locked} onChange={(e) => (sound.click(), setPrefs({ rows: Number(e.target.value) as PlinkoRows }))} data-testid="pk-rows">
              {ROWS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
        </div>
        {locked && <p className="pk-hint">Risk and rows unlock when every ball has landed.</p>}

        {mode === 'auto' && (
          <div className="pk-auto" data-testid="pk-auto">
            <label className="pk-field">
              <span className="pk-label">Number of balls <span className="pk-dim">0 = until stopped</span></span>
              <input inputMode="numeric" value={autoRounds} disabled={autoOn} onChange={(e) => setAutoRounds(e.target.value)} data-testid="pk-auto-rounds" />
            </label>
            <div className="pk-two">
              <label className="pk-field">
                <span className="pk-label">Stop on profit</span>
                <input inputMode="text" placeholder="off" value={autoProfit} disabled={autoOn} onChange={(e) => setAutoProfit(e.target.value)} data-testid="pk-auto-profit" />
              </label>
              <label className="pk-field">
                <span className="pk-label">Stop on loss</span>
                <input inputMode="text" placeholder="off" value={autoLoss} disabled={autoOn} onChange={(e) => setAutoLoss(e.target.value)} data-testid="pk-auto-loss" />
              </label>
            </div>
            <label className="pk-check">
              <input type="checkbox" checked={autoFast} disabled={autoOn} onChange={(e) => setAutoFast(e.target.checked)} data-testid="pk-auto-fast" />
              <span>Fast animation</span>
            </label>
            {autoInfo && (
              <p className="pk-hint" data-testid="pk-auto-status">
                {autoOn ? 'Running' : 'Last run'}: {autoInfo.launched} ball{autoInfo.launched === 1 ? '' : 's'} · net{' '}
                <b className={autoInfo.net > 0n ? 'pk-pos' : autoInfo.net < 0n ? 'pk-neg' : ''}>{signed(autoInfo.net)}</b>
              </p>
            )}
          </div>
        )}
      </div>
    </>
  );

  return (
    <div className={`pk-root ${reduced ? 'pk-reduced' : ''} ${lite ? 'pk-lite' : ''}`} data-testid="plinko" data-inflight={inFlight} data-auto={autoOn ? '1' : '0'}>
      <header className="pk-top">
        {host.onExit && (
          <button type="button" className="pk-icon" onClick={host.onExit} aria-label="Back to lobby" data-testid="pk-exit">
            ←
          </button>
        )}
        <div className="pk-brand" aria-label="Royale Plinko">
          <PlinkoMark />
          <span>
            Royale <b>Plinko</b>
          </span>
        </div>
        <div className="pk-top-right">
          <div className="pk-bal" title={`${full(balance)} RC`}>
            <span className="pk-coin">◆</span>
            <Amount value={shownBalance} exact={balance} testId="pk-balance" />
            <span className="pk-unit">RC</span>
          </div>
          {bank.canRefill() && (
            <button type="button" className="pk-refill" onClick={() => void bank.refill()} data-testid="pk-refill">
              Refill
            </button>
          )}
          <button type="button" className="pk-icon" aria-label="How it works" onClick={() => setHelp(true)} data-testid="pk-help">
            ?
          </button>
          <button type="button" className="pk-icon" aria-label="Game settings" onClick={() => setSettingsOpen((v) => !v)} data-testid="pk-settings">
            ⚙︎
          </button>
          {host.onFullscreen && (
            <button type="button" className="pk-icon pk-hide-xs" aria-label="Fullscreen" onClick={host.onFullscreen} data-testid="pk-fullscreen">
              ⛶
            </button>
          )}
        </div>
      </header>

      <div className="pk-main">
        <aside className="pk-side" aria-label="Plinko controls">
          <div className="pk-side-scroll">{controls}</div>
          <div className="pk-play-wrap">
            <button type="button" className="pk-more-btn" onClick={() => setMore((v) => !v)} aria-expanded={more} data-testid="pk-more">
              {more ? 'Less ▾' : `${prefs.risk[0].toUpperCase() + prefs.risk.slice(1)} · ${prefs.rows} rows${mode === 'auto' ? ' · Auto' : ''} ▴`}
            </button>
            <button
              type="button"
              className={`pk-play ${mode === 'auto' && autoOn ? 'stop' : ''}`}
              onClick={play}
              data-testid="pk-play"
              aria-label={playLabel}
            >
              {playLabel}
              {inFlight > 0 && mode === 'manual' && <span className="pk-badge">{inFlight}</span>}
            </button>
          </div>
        </aside>

        <section className="pk-board" aria-label="Plinko board">
          <canvas ref={canvasRef} className="pk-canvas" data-testid="pk-canvas" />
          <div className="pk-recent" data-testid="pk-recent" aria-label="Recent multipliers">
            {stats.recent.slice(0, 8).map((d) => (
              <span key={d.roundId} style={{ background: bucketColor(d.bucket, d.rows) }} className="pk-chip">
                {formatMultiplier(d.multiplierBp)}
              </span>
            ))}
          </div>
          {lastWin && (
            <div key={lastWin.id} className={`pk-last ${lastWin.bp >= 10_000 ? 'win' : ''}`} data-testid="pk-last">
              <b>{formatMultiplier(lastWin.bp)}</b>
              <Amount value={lastWin.payout} testId="pk-last-payout" />
            </div>
          )}
          {msg && (
            <div className={`pk-msg ${msg.kind}`} role="status" data-testid="pk-msg">
              {msg.text}
              {msg.kind === 'bad' && bank.canRefill() && (
                <button type="button" onClick={() => void bank.refill().then(() => setMsg(null))} data-testid="pk-msg-refill">
                  Free refill
                </button>
              )}
            </div>
          )}
        </section>

        <StatsPanel stats={stats} rows={prefs.rows} open={prefs.statsOpen} onToggle={() => setPrefs({ statsOpen: !prefs.statsOpen })} />
      </div>

      {settingsOpen && (
        <div className="pk-pop" role="dialog" aria-label="Plinko settings" data-testid="pk-settings-panel">
          <div className="pk-pop-head">
            <b>Game settings</b>
            <button type="button" className="pk-icon" onClick={() => setSettingsOpen(false)} aria-label="Close">
              ✕
            </button>
          </div>
          <label className="pk-check">
            <input type="checkbox" checked={!prefs.mute} onChange={(e) => setPrefs({ mute: !e.target.checked })} data-testid="pk-sound" />
            <span>Sound {host.settings.muted && <em className="pk-dim">(off in casino settings)</em>}</span>
          </label>
          <label className="pk-field">
            <span className="pk-label">Volume</span>
            <input type="range" min={0} max={100} value={Math.round(prefs.volume * 100)} onChange={(e) => setPrefs({ volume: Number(e.target.value) / 100 })} data-testid="pk-volume" />
          </label>
          <label className="pk-check">
            <input type="checkbox" checked={prefs.ambience} onChange={(e) => setPrefs({ ambience: e.target.checked })} />
            <span>Soft ambience</span>
          </label>
          <label className="pk-field">
            <span className="pk-label">Balls in play at once</span>
            <select value={prefs.maxBalls} onChange={(e) => setPrefs({ maxBalls: Number(e.target.value), maxBallsSet: true })} data-testid="pk-maxballs">
              {Array.from({ length: cap }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <p className="pk-hint">Virtual credits only. No monetary value. Not real gambling.</p>
        </div>
      )}

      {help && (
        <div className="pk-modal-back" onClick={() => setHelp(false)}>
          <div className="pk-modal" role="dialog" aria-label="How Royale Plinko works" onClick={(e) => e.stopPropagation()} data-testid="pk-help-panel">
            <div className="pk-pop-head">
              <b>
                How it works · {prefs.risk[0].toUpperCase() + prefs.risk.slice(1)} · {prefs.rows} rows
              </b>
              <button type="button" className="pk-icon" onClick={() => setHelp(false)} aria-label="Close">
                ✕
              </button>
            </div>
            <p>
              Each ball meets one peg per row and goes left or right with equal chance, decided by your browser's cryptographic random number generator
              before the ball is drawn. The bucket is the number of rights, so edge buckets are rare and middle buckets are common. Your bet, balance and
              history never affect where a ball lands.
            </p>
            <p>
              Payout = bet × multiplier, rounded down to a whole coin. Expected return of this setup:{' '}
              <b data-testid="pk-rtp">{cfgRtp.percent.toFixed(3)}%</b>.
            </p>
            <table className="pk-table">
              <thead>
                <tr>
                  <th>Bucket</th>
                  <th>Multiplier</th>
                  <th>Chance</th>
                </tr>
              </thead>
              <tbody>
                {table.map((bp, k) => (
                  <tr key={k}>
                    <td>{k + 1}</td>
                    <td style={{ color: bucketColor(k, prefs.rows) }}>{formatMultiplier(bp)}</td>
                    <td>
                      {(probs[k].p * 100).toPrecision(3)}% <span className="pk-dim">1 in {formatOdds(probs[k].den, probs[k].num)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="pk-hint">Virtual credits only. No monetary value. Not real gambling. Results are random; past drops do not predict future ones.</p>
          </div>
        </div>
      )}
    </div>
  );
}

function formatOdds(den: bigint, num: bigint) {
  const v = Number(den) / Number(num);
  return v >= 100 ? Math.round(v).toLocaleString('en-US') : v.toFixed(v >= 10 ? 1 : 2);
}

function StatsPanel({ stats, rows, open, onToggle }: { stats: PlinkoStats; rows: number; open: boolean; onToggle: () => void }) {
  const hist = stats.histogram[rows] ?? Array(rows + 1).fill(0);
  const peak = Math.max(1, ...hist);
  return (
    <section className={`pk-stats ${open ? 'open' : ''}`} data-testid="pk-stats" aria-label="Session statistics">
      <button type="button" className="pk-stats-head" onClick={onToggle} aria-expanded={open} data-testid="pk-stats-toggle">
        <b>Session stats</b>
        <span className="pk-dim">
          {stats.drops} ball{stats.drops === 1 ? '' : 's'} · net <span className={stats.net > 0n ? 'pk-pos' : stats.net < 0n ? 'pk-neg' : ''}>{signed(stats.net)}</span> {open ? '▾' : '▸'}
        </span>
      </button>
      {open && (
        <div className="pk-stats-body">
          <dl>
            <div>
              <dt>Balls dropped</dt>
              <dd data-testid="pk-stat-drops">{stats.drops.toLocaleString('en-US')}</dd>
            </div>
            <div>
              <dt>Total wagered</dt>
              <dd>
                <Amount value={stats.wagered} testId="pk-stat-wagered" />
              </dd>
            </div>
            <div>
              <dt>Total returned</dt>
              <dd>
                <Amount value={stats.returned} testId="pk-stat-returned" />
              </dd>
            </div>
            <div>
              <dt>Session net</dt>
              <dd className={stats.net > 0n ? 'pk-pos' : stats.net < 0n ? 'pk-neg' : ''} data-testid="pk-stat-net" data-value={stats.net.toString()}>
                {signed(stats.net)}
              </dd>
            </div>
            <div>
              <dt>Largest multiplier</dt>
              <dd>{stats.largestMultiplierBp ? formatMultiplier(stats.largestMultiplierBp) : '—'}</dd>
            </div>
            <div>
              <dt>Biggest payout</dt>
              <dd>
                <Amount value={stats.biggestPayout} />
              </dd>
            </div>
          </dl>
          <p className="pk-label">Where balls landed ({rows} rows)</p>
          <div className="pk-hist" data-testid="pk-hist">
            {hist.map((n, k) => (
              <span key={k} title={`Bucket ${k + 1}: ${n}`} style={{ height: `${Math.max(2, (n / peak) * 100)}%`, background: bucketColor(k, rows) }} />
            ))}
          </div>
          <p className="pk-hint">For fun only: every ball is independent, so these numbers can't predict the next one.</p>
        </div>
      )}
    </section>
  );
}

/** The Royale Plinko mark: a small peg triangle with a green ball and a pink bucket (original art). */
export function PlinkoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect x="1" y="1" width="30" height="30" rx="8" fill="#0B1220" stroke="#00FF66" strokeWidth="1.6" />
      {[
        [16, 9],
        [12, 14],
        [20, 14],
        [8, 19],
        [16, 19],
        [24, 19],
      ].map(([x, y]) => (
        <circle key={`${x}${y}`} cx={x} cy={y} r="1.5" fill="#fff" />
      ))}
      <circle cx="14" cy="11.5" r="2.4" fill="#00FF66" />
      <rect x="6" y="23" width="6" height="4" rx="1.2" fill="#FF1493" />
      <rect x="13" y="23" width="6" height="4" rx="1.2" fill="#7B5CFF" />
      <rect x="20" y="23" width="6" height="4" rx="1.2" fill="#FF1493" />
    </svg>
  );
}

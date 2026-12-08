/**
 * Isolated embed for an untrusted game: sandboxed iframe, loading screen, reachability pre-check,
 * timeout + retry, full-screen and return-to-lobby. The only thing the hub accepts from the frame is that game's own
 * save data (strictly validated, see ../slots/saveBridge.ts); nothing the frame posts can reach the wallet.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { EmbeddedGame } from './registry';
import { slotSaves, slotSaveStats } from '../state/casino';
import { validateSaveMessage, SAVE_MSG_TYPE } from '../slots/saveBridge';
import { LoadingMessages } from './LoadingMessages';

type Phase = 'checking' | 'loading' | 'ready' | 'error';

export function EmbeddedFrame({ game, onExit, onFullscreen }: { game: EmbeddedGame; onExit: () => void; onFullscreen: () => void }) {
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<Phase>('checking');
  const [err, setErr] = useState('');
  const timer = useRef(0);
  const frame = useRef<HTMLIFrameElement>(null);
  // The frame reads this once at boot: this game's saved data only. Fixed per attempt, so it never changes under a live frame.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const frameName = useMemo(() => slotSaves.frameName(game.id), [game.id, attempt]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const src = frame.current?.contentWindow ?? null;
      const looksLikeSave = !!e.data && typeof e.data === 'object' && (e.data as { t?: unknown }).t === SAVE_MSG_TYPE;
      if ((!src || e.source !== src) && !looksLikeSave) return; // unrelated: the global guard counts and drops it
      const v = validateSaveMessage({ source: e.source, origin: e.origin, data: e.data }, { source: src, gameId: game.id, policy: game.save });
      if (v.ok && slotSaves.write(game.id, v.data)) slotSaveStats.accepted++;
      else {
        slotSaveStats.rejected++;
        slotSaveStats.lastRejected = v.ok ? 'storage' : v.why;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [game]);

  useEffect(() => {
    let dead = false;
    setPhase('checking');
    setErr('');
    const ctl = new AbortController();
    // Pre-check: the iframe's load event also fires for a 404 page, so ask for the page first.
    fetch(game.url, { method: 'GET', cache: 'no-store', signal: ctl.signal })
      .then((r) => {
        if (dead) return;
        if (!r.ok) {
          setPhase('error');
          setErr(`The game page answered ${r.status}.`);
          return;
        }
        setPhase('loading');
      })
      .catch(() => {
        if (dead) return;
        setPhase('error');
        setErr('The game page could not be reached. Check your connection.');
      });
    timer.current = window.setTimeout(() => {
      if (dead) return;
      setPhase((p) => {
        if (p === 'ready' || p === 'error') return p;
        setErr(`The game did not finish loading within ${Math.round(game.timeoutMs / 1000)} seconds.`);
        return 'error';
      });
    }, game.timeoutMs);
    return () => {
      dead = true;
      ctl.abort();
      window.clearTimeout(timer.current);
    };
  }, [game, attempt]);

  const fs = typeof document !== 'undefined' && document.fullscreenEnabled;
  return (
    <div className="cz-embed" data-testid="embedded-game" data-game={game.id} data-phase={phase}>
      <div className="cz-embed-bar">
        <button type="button" className="cz-back" onClick={onExit} data-testid="hub-home" aria-label="Back to the casino lobby">
          <span aria-hidden>‹</span> Lobby
        </button>
        <div className="cz-embed-title">
          <span aria-hidden>{game.art.glyph}</span> {game.name}
          <span className="cz-chip-note" title={game.ownBalanceNote}>
            Own balance · saves
          </span>
        </div>
        <div className="cz-embed-actions">
          <a className="cz-icon" href={game.standaloneUrl} target="_blank" rel="noopener" aria-label={`Open ${game.name} on its own page`} title="Open on its own page">
            ↗
          </a>
          <button type="button" className="cz-icon" aria-label="Reload game" data-testid="frame-reload" onClick={() => setAttempt((a) => a + 1)}>
            ⟳
          </button>
          {fs && (
            <button type="button" className="cz-icon" aria-label="Full screen" data-testid="hub-fullscreen" onClick={onFullscreen}>
              ⛶
            </button>
          )}
        </div>
      </div>
      <div className="cz-embed-stage">
        {phase !== 'checking' && phase !== 'error' && (
          <iframe
            key={attempt}
            ref={frame}
            name={frameName}
            title={game.name}
            src={game.url}
            sandbox={game.sandbox}
            allow={game.allow}
            referrerPolicy="same-origin"
            loading="eager"
            data-testid="game-frame"
            onLoad={() => setPhase((p) => (p === 'loading' ? 'ready' : p))}
          />
        )}
        {(phase === 'checking' || phase === 'loading') && (
          <div className="cz-embed-overlay" data-testid="frame-loading">
            <div className="cz-spinner" aria-hidden />
            <LoadingMessages name={game.name} />
            <p className="cz-muted cz-small">{game.ownBalanceNote}</p>
          </div>
        )}
        {phase === 'error' && (
          <div className="cz-embed-overlay" role="alert" data-testid="frame-error">
            <p className="cz-err-title">{game.name} didn't load</p>
            <p className="cz-muted">{err}</p>
            <div className="cz-row">
              <button type="button" className="cz-btn cz-btn-green" onClick={() => setAttempt((a) => a + 1)} data-testid="frame-retry">
                Retry
              </button>
              <button type="button" className="cz-btn" onClick={onExit}>
                Back to lobby
              </button>
            </div>
          </div>
        )}
      </div>
      <p className="cz-disclaimer cz-embed-foot">Virtual credits only. No monetary value. Not real gambling.</p>
    </div>
  );
}

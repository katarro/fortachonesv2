'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import type { User } from '../../lib/types';
import { notifyPartner } from '../../lib/services';
import { getReturnHref, getServerReturnHref } from '../../lib/game-nav';
import { subscribeNone } from '../../lib/session';
import { useGameSession } from '../../lib/use-game-session';
import { useTapRace } from '../../lib/use-tap-race';
import { targetLocked, type GameState, type Phase } from '../../lib/tap-race';
import { useToast } from '../Toast';
import LoginView from '../LoginView';
import { TapRaceSkeleton } from '../Skeletons';
import SadFace from '../SadFace';
import RaceLane from './RaceLane';
import TargetPicker from './TargetPicker';

const VIBRATE_KEY = 'fortachones-vibrar';
const INVITE_COOLDOWN_S = 60;

const TITLES: Record<Phase, string> = {
  connecting: 'Conectando…',
  lobby: 'Prepárense',
  countdown: 'Alístense',
  playing: '¡A tocar!',
  finishing: 'Contando…',
  result: 'Resultado',
  aborted: 'Partida cancelada',
};

function readVibrate(): boolean {
  try {
    return localStorage.getItem(VIBRATE_KEY) !== 'off';
  } catch {
    return true;
  }
}

function abortText(reason: GameState['abortReason'], partnerName: string): string {
  if (reason === 'peer_left') return `${partnerName} se desconectó`;
  if (reason === 'hidden') return 'La app pasó a segundo plano y se canceló la partida';
  return `No llegó el resultado de ${partnerName}`;
}

function describe(p: GameState['me']): string {
  return p.finishMs !== null ? `${(p.finishMs / 1000).toFixed(2)} s` : `${p.count} toques`;
}

function RaceTopbar({ backHref, user, onBack }: { backHref: string; user?: User; onBack?: () => void }) {
  return (
    <header className="topbar gutter">
      <div className="inner">
        <Link className="icon-btn" href={backHref} aria-label="Volver" onClick={onBack} style={{ justifySelf: 'start' }}>
          <svg className="icon"><use href="#i-left" /></svg>
        </Link>
        <div className="brand">Carrera de toques</div>
        <div className="who">
          {user && (
            <svg className="avatar" data-user={user.username} viewBox="0 0 120 120" aria-hidden="true">
              <use href={`#${user.face}`} />
            </svg>
          )}
        </div>
      </div>
    </header>
  );
}

export default function TapRaceView() {
  const session = useGameSession();
  const backHref = useSyncExternalStore(subscribeNone, getReturnHref, getServerReturnHref);

  // Sin parpadeo de login: con sesion guardada se muestra el skeleton hasta tener el usuario.
  if (session.status === 'checking') return <TapRaceSkeleton />;
  if (session.status === 'out' || !session.user) return <LoginView onLogin={session.login} />;
  if (!session.partner) {
    return (
      <>
        <RaceTopbar backHref={backHref} user={session.user} />
        <div className="gutter">
          <main className="inner single race">
            <section className="panel race-panel">
              <p className="empty">No encontramos a tu pareja en los perfiles, así que no hay con quién jugar.</p>
              <Link className="btn" href={backHref}>Volver</Link>
            </section>
          </main>
        </div>
      </>
    );
  }
  return <TapRaceGame user={session.user} partner={session.partner} backHref={backHref} />;
}

function TapRaceGame({ user, partner, backHref }: { user: User; partner: User; backHref: string }) {
  const showToast = useToast();
  const { state, clockReady, countdown, tap, setReady, setTarget, rematch, leave } = useTapRace(user, partner);
  const { phase, me, peer, session } = state;
  const [vibrate, setVibrate] = useState(readVibrate);
  const [cooldown, setCooldown] = useState(0);
  const locked = phase === 'countdown' || phase === 'playing' || phase === 'finishing';

  // Sin scroll ni rebote durante la partida.
  useEffect(() => {
    if (!locked) return;
    const root = document.documentElement;
    root.classList.add('race-lock');
    return () => root.classList.remove('race-lock');
  }, [locked]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown(c => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    if (phase === 'aborted') showToast(abortText(state.abortReason, partner.display_name));
  }, [phase, state.abortReason, partner.display_name, showToast]);

  useEffect(() => {
    if (phase === 'result' && state.winner === 'me') navigator.vibrate?.([80, 40, 120]);
  }, [phase, state.winner]);

  function handleTap() {
    if (phase === 'playing' && vibrate) navigator.vibrate?.(8);
    tap();
  }

  function toggleVibrate(on: boolean) {
    setVibrate(on);
    try { localStorage.setItem(VIBRATE_KEY, on ? 'on' : 'off'); } catch { /* sin almacenamiento */ }
  }

  function invite() {
    setCooldown(INVITE_COOLDOWN_S);
    void notifyPartner({
      partnerId: partner.id,
      actorId: user.id,
      type: 'game_invite',
      refId: Date.now(),
      title: 'Carrera de toques',
      body: `${user.display_name} te invita a jugar`,
    });
    showToast(`Invitación enviada a ${partner.display_name}`);
  }

  const { target } = state;
  const winnerUser = state.winner === 'me' ? user : state.winner === 'peer' ? partner : null;
  const loserUser = state.winner === 'me' ? partner : state.winner === 'peer' ? user : null;
  const note = phase === 'lobby'
    ? `Gana quien llegue primero a ${target} toques`
    : phase === 'connecting' ? 'Un momento…' : '';

  return (
    <>
      <RaceTopbar backHref={backHref} user={user} onBack={leave} />
      <section className="band gutter race-band">
        <div className="inner">
          <div className="band-head">
            <div>
              <h1>{TITLES[phase]}</h1>
              {note && <p className="band-note">{note}</p>}
            </div>
            <div className="race-score" aria-label="Marcador de esta sesión">
              <span className="chip">Tú {session.me}</span>
              <span className="chip">{partner.display_name} {session.peer}</span>
              {session.ties > 0 && <span className="chip">Empates {session.ties}</span>}
            </div>
          </div>
        </div>
      </section>

      <div className="gutter">
        <main className="inner single race" data-phase={phase}>
          <RaceLane player={user} label="Tú" count={me.count} target={target} mine />
          <RaceLane player={partner} label={partner.display_name} count={peer.count} target={target} />

          {phase === 'connecting' && (
            <section className="panel race-panel"><p className="empty">Conectando con el juego…</p></section>
          )}

          {phase === 'lobby' && (
            <section className="panel race-panel">
              <p>{peer.online ? `${partner.display_name} está aquí${peer.ready ? ' y ya está lista/o' : ''}` : `Esperando a ${partner.display_name}…`}</p>
              {peer.online && !clockReady && <p className="race-detail">Sincronizando relojes…</p>}
              <div className="race-actions">
                <button className={me.ready ? 'btn btn-ghost' : 'btn'} type="button" aria-pressed={me.ready}
                  disabled={!clockReady} onClick={() => setReady(!me.ready)}>
                  {me.ready ? 'Cancelar listo' : 'Listo'}
                </button>
                {!peer.online && (
                  <button className="btn btn-ghost" type="button" disabled={cooldown > 0} onClick={invite}>
                    {cooldown > 0 ? `Invitar de nuevo en ${cooldown} s` : `Invitar a ${partner.display_name}`}
                  </button>
                )}
              </div>
              <TargetPicker value={target} locked={targetLocked(state)} onChange={setTarget} />
              <label className="choice race-choice">
                <input type="checkbox" checked={vibrate} onChange={e => toggleVibrate(e.target.checked)} />
                Vibrar al tocar
              </label>
            </section>
          )}

          {locked && (
            <div className="race-stage">
              <button className="race-pad" type="button" aria-label="Tocar"
                aria-disabled={phase !== 'playing'}
                onPointerDown={e => { e.preventDefault(); handleTap(); }}
                onKeyDown={e => {
                  if (e.key !== ' ' && e.key !== 'Enter') return;
                  e.preventDefault();
                  if (!e.repeat) handleTap();
                }}>
                <span className="race-pad-count">{me.count}</span>
                <span className="race-pad-label">
                  {phase === 'finishing' ? 'Esperando el resultado…' : `de ${target} toques`}
                </span>
              </button>
              <div className="race-overlay" aria-live="assertive">
                {countdown !== null && <span key={countdown}>{countdown === 0 ? '¡Ya!' : countdown}</span>}
              </div>
            </div>
          )}

          {phase === 'result' && (
            <section className="panel race-panel" aria-live="polite">
              <div className="race-faces">
                {winnerUser && (
                  <div className="race-face" data-outcome="win">
                    <svg className="avatar race-winner" data-user={winnerUser.username} viewBox="0 0 120 120" aria-hidden="true">
                      <use href={`#${winnerUser.face}`} />
                    </svg>
                    <span>{winnerUser.display_name} ganó</span>
                  </div>
                )}
                {loserUser && (
                  <div className="race-face" data-outcome="lose">
                    <SadFace user={loserUser} className="goodbye-face race-sad" />
                    <span>{loserUser.display_name} perdió</span>
                  </div>
                )}
                {!winnerUser && (
                  <svg className="avatar race-winner" data-user={user.username} viewBox="0 0 120 120" aria-hidden="true">
                    <use href={`#${user.face}`} />
                  </svg>
                )}
              </div>
              <h2>{state.winner === 'me' ? '¡Ganaste!' : state.winner === 'peer' ? 'Perdiste' : '¡Empate!'}</h2>
              <p className="race-detail">Tú: {describe(me)} · {partner.display_name}: {describe(peer)}</p>
              <div className="race-actions">
                <button className="btn" type="button" onClick={rematch}>Revancha</button>
                <Link className="btn btn-ghost" href={backHref} onClick={leave}>Salir</Link>
              </div>
            </section>
          )}

          {phase === 'aborted' && (
            <section className="panel race-panel" aria-live="polite">
              <h2>{abortText(state.abortReason, partner.display_name)}</h2>
              <div className="race-actions">
                <button className="btn" type="button" onClick={rematch}>Volver al lobby</button>
                <Link className="btn btn-ghost" href={backHref} onClick={leave}>Salir</Link>
              </div>
            </section>
          )}
        </main>
      </div>
    </>
  );
}

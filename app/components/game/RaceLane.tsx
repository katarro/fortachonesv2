import type { User } from '../../lib/types';
import { progressPct } from '../../lib/tap-race';

interface Props {
  player: User;
  label: string;
  count: number;
  target: number;
  mine?: boolean;
}

/** Carril de un jugador: avatar grande, nombre, contador y barra de progreso hacia la meta. */
export default function RaceLane({ player, label, count, target, mine = false }: Props) {
  return (
    <div className="race-lane" data-mine={mine}>
      <svg className="avatar race-avatar" data-user={player.username} viewBox="0 0 120 120" aria-hidden="true">
        <use href={`#${player.face}`} />
      </svg>
      <div className="race-lane-body">
        <div className="race-lane-head">
          <span>{label}</span>
          <span className="race-count">{count}/{target}</span>
        </div>
        <div className="race-track" role="progressbar" aria-label={`Progreso de ${label}`}
          aria-valuemin={0} aria-valuemax={target} aria-valuenow={count}>
          <span className="race-fill" data-user={player.username} style={{ width: `${progressPct(count, target)}%` }} />
        </div>
      </div>
    </div>
  );
}

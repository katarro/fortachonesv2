import type { Metadata } from 'next';
import TapRaceRoute from '../components/game/TapRaceRoute';

export const metadata: Metadata = {
  title: 'Carrera de toques · Fortachones',
  description: 'Carrera de toques para dos: gana quien llegue primero a la meta.',
};

// Sin datos dinamicos: se prerenderiza. Sesion, tema y canal en tiempo real viven en el cliente.
export default function Juego1Page() {
  return <TapRaceRoute />;
}

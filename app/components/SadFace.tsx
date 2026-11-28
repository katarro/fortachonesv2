import type { User } from '../lib/types';

/** Cara triste por usuario (modal "No me dejes" y resultado de la Carrera de toques). */
export default function SadFace({ user, className = 'goodbye-face' }: { user: User; className?: string }) {
  const isFortachona = user.username === 'fortachona';
  const skin = isFortachona ? 'var(--skin-a)' : 'var(--skin-b)';
  const ink = isFortachona ? 'var(--hair-a)' : 'var(--hair-b)';
  return (
    <svg className={className} viewBox="0 0 200 200" role="img" aria-label={`Cara triste de ${user.display_name}`}>
      {isFortachona && <path fill={ink} d="M100 20C50 20 18 60 20 110c1 30-6 50-10 70 20 10 40 6 52-6h76c12 12 32 16 52 6-4-20-11-40-10-70 2-50-30-90-80-90z"/>}
      <circle cx="100" cy="105" r="72" fill={skin}/>
      <path fill={ink} d={isFortachona
        ? 'M30 98C34 56 62 32 100 32s66 24 70 66c-20-18-44-26-70-26s-50 8-70 26z'
        : 'M26 100C20 50 58 22 100 22s80 28 74 78c-14-16-40-28-74-28s-60 12-74 28z'}/>
      <path d="M58 92l28-13M142 92l-28-13" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round"/>
      <circle cx="74" cy="108" r="7.5" fill={ink}/>
      <circle cx="126" cy="108" r="7.5" fill={ink}/>
      <path d="M76 156q24-24 48 0" fill="none" stroke="var(--lip)" strokeWidth="6" strokeLinecap="round"/>
      <path className="tear" d="M70 118c5 8 8 12 8 16a8 8 0 0 1-16 0c0-4 3-8 8-16z"/>
      <path className="tear tear-late" d="M130 118c5 8 8 12 8 16a8 8 0 0 1-16 0c0-4 3-8 8-16z"/>
    </svg>
  );
}

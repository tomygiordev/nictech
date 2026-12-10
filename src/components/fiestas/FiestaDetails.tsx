import { Link } from 'react-router-dom';
import { useFiestaState } from '@/hooks/use-fiesta';

export const FiestaHeaderTrim = () => {
  const fiesta = useFiestaState();
  if (!fiesta.active) return null;

  const christmas = fiesta.phase === 'navidad';
  const leftColor = christmas ? '#97313A' : '#C39A49';
  const rightColor = christmas ? '#345B49' : '#97313A';

  return (
    <div
      aria-hidden="true"
      data-fiesta-detail="header"
      className="pointer-events-none absolute inset-x-0 top-0 z-10 flex h-6 items-start justify-between sm:h-9"
    >
      {[leftColor, rightColor].map((color, index) => (
        <svg
          key={color}
          viewBox="0 0 112 38"
          focusable="false"
          className={index === 0 ? 'h-full w-auto' : 'h-full w-auto -scale-x-100'}
        >
          <path d="M0 5c34 0 56-1 89-5M28 5v15m34-17v9" fill="none" stroke="#AB833D" strokeWidth="1.5" />
          <path d="M25 18h6v4h-6zm35-8h4v4h-4z" fill="#C39A49" />
          <circle cx="28" cy="28" r="7" fill={color} />
          <circle cx="62" cy="19" r="5.5" fill={index === 0 ? rightColor : leftColor} />
          <path d="M22 26q6 4 12 0m24-8q4 3 8 0" fill="none" stroke="#F8F1E4" strokeWidth="1.3" />
        </svg>
      ))}
    </div>
  );
};

const garlandOrnaments = [
  { at: 3.5, center: 15, radius: 5 },
  { at: 10, center: 20, radius: 7 },
  { at: 17.6, center: 13, radius: 4 },
  { at: 24.8, center: 19, radius: 6 },
  { at: 31.7, center: 15, radius: 6 },
  { at: 39.1, center: 17, radius: 5 },
  { at: 46.3, center: 12, radius: 4 },
  { at: 53.9, center: 16, radius: 6 },
  { at: 60.7, center: 12, radius: 4 },
  { at: 68.2, center: 17, radius: 5 },
  { at: 75.1, center: 20, radius: 7 },
  { at: 82.5, center: 15, radius: 5 },
  { at: 89.9, center: 19, radius: 6 },
  { at: 96.5, center: 14, radius: 4 },
];

export const FiestaHeaderGarland = () => {
  const fiesta = useFiestaState();
  if (!fiesta.active) return null;

  const colors = fiesta.phase === 'navidad'
    ? ['#97313A', '#345B49', '#AB833D']
    : ['#AB833D', '#97313A', '#345B49'];

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      data-fiesta-detail="header"
      data-fiesta-trim="garland"
      className="pointer-events-none absolute inset-x-0 top-0 z-10 h-7 w-full"
      fill="none"
    >
      <line x1="0" x2="100%" y1="1.5" y2="1.5" stroke="#AB833D" strokeWidth="1" />
      {garlandOrnaments.map(({ at, center, radius }, index) => (
        <svg key={at} x={`${at}%`} width="1" height="28" overflow="visible">
          <line x1="0" x2="0" y1="1.5" y2={center - radius} stroke="#AB833D" strokeWidth="1" />
          <rect x="-2" y={center - radius - 2} width="4" height="3" fill="#AB833D" rx="0.5" />
          <circle cy={center} r={radius} fill={colors[index % colors.length]} />
          <path
            d={`M${2 - radius} ${center - 1} Q0 ${center + 2} ${radius - 2} ${center - 1}`}
            stroke="#F8F1E4"
            strokeWidth="1"
          />
        </svg>
      ))}
    </svg>
  );
};

export const FiestaBow = () => {
  const fiesta = useFiestaState();
  if (!fiesta.active) return null;

  return (
    <svg
      aria-hidden="true"
      data-fiesta-detail="bow"
      focusable="false"
      viewBox="0 0 26 20"
      className="h-4 w-5 shrink-0"
      fill="none"
      stroke="#E7C88D"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M11.5 8.5C8.3 3 3 2.5 3 6.5s5 4.4 8.5 2m3 0C17.7 3 23 2.5 23 6.5s-5 4.4-8.5 2M12 10c-.7 3-2.5 5.2-5 6.5m7-6.5c.7 3 2.5 5.2 5 6.5" />
      <rect x="11" y="7" width="4" height="4" rx="1" fill="#E7C88D" />
    </svg>
  );
};

const giftMessages = {
  navidad: 'Para regalar en Navidad',
  'anio-nuevo': 'Para estrenar en Año Nuevo',
  cierre: 'Para empezar el año',
};

export const FiestaGiftNote = ({ from }: { from: 'promos' | 'combos' }) => {
  const { phase } = useFiestaState();
  if (phase === 'fuera') return null;

  const toCombos = from === 'promos';

  return (
    <p data-fiesta-detail="gift" className="mt-1 flex justify-center">
      <span className="inline-flex items-center rounded bg-[hsl(var(--fiesta-cream))] px-2.5 text-xs text-[hsl(var(--fiesta-pine))]">
        <span className="font-fiesta">{giftMessages[phase]}</span>
        <Link
          to={toCombos ? '/combos' : '/promos'}
          className="ml-2 inline-flex min-h-9 shrink-0 items-center rounded px-1.5 font-semibold text-[hsl(var(--fiesta-red))] underline underline-offset-4 hover:decoration-2 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[hsl(var(--fiesta-red))]"
        >
          {toCombos ? 'Ver combos' : 'Ver promos'}
        </Link>
      </span>
    </p>
  );
};

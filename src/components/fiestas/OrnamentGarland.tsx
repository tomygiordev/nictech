const TONES = {
  cream: 'radial-gradient(circle at 32% 26%, #FFFCF4 0%, #F1E5CF 44%, #D3BE99 100%)',
  red: 'radial-gradient(circle at 32% 26%, #CB5A61 0%, #972B32 46%, #570F14 100%)',
  brass: 'radial-gradient(circle at 32% 26%, #F4DDA9 0%, #C59E49 46%, #856322 100%)',
} as const;

type Tone = keyof typeof TONES;

interface Ornament {
  size: number;
  drop: number;
  tone: Tone;
}

/**
 * Esferas colgadas del borde superior de la tarjeta de Fiestas. Alturas y
 * tamaños desparejos a propósito: una fila pareja se lee como puntos, no como
 * adornos colgados a mano.
 */
const ORNAMENTS: Ornament[] = [
  { size: 13, drop: 9, tone: 'cream' },
  { size: 26, drop: 34, tone: 'red' },
  { size: 16, drop: 15, tone: 'brass' },
  { size: 30, drop: 44, tone: 'brass' },
  { size: 14, drop: 11, tone: 'cream' },
  { size: 22, drop: 26, tone: 'red' },
  { size: 18, drop: 19, tone: 'cream' },
  { size: 28, drop: 40, tone: 'cream' },
  { size: 12, drop: 8, tone: 'brass' },
  { size: 24, drop: 29, tone: 'brass' },
  { size: 14, drop: 12, tone: 'red' },
  { size: 27, drop: 37, tone: 'cream' },
  { size: 16, drop: 16, tone: 'brass' },
  { size: 22, drop: 24, tone: 'red' },
];

export const OrnamentGarland = () => {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 flex justify-between px-3 sm:px-6"
    >
      {ORNAMENTS.map((ornament, index) => (
        <span
          key={index}
          className={`fiesta-ornament flex flex-col items-center ${index % 2 === 1 ? 'hidden sm:flex' : 'flex'}`}
          style={{ animationDelay: `${index * 45}ms` }}
        >
          <span
            className="w-px bg-[hsl(var(--fiesta-brass)/0.45)]"
            style={{ height: ornament.drop }}
          />
          <span className="h-[3px] w-[4px] rounded-[1px] bg-[hsl(var(--fiesta-brass))]" />
          <span
            className="block rounded-full shadow-[inset_-2px_-3px_5px_rgba(0,0,0,0.28)]"
            style={{
              width: ornament.size,
              height: ornament.size,
              background: TONES[ornament.tone],
            }}
          />
        </span>
      ))}
    </div>
  );
};

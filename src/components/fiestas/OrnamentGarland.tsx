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
 * Esferas chicas colgadas del borde superior de la barra de Fiestas. Alturas y
 * tamaños desparejos a propósito: una fila pareja se lee como puntos.
 */
const ORNAMENTS: Ornament[] = [
  { size: 8, drop: 4, tone: 'cream' },
  { size: 12, drop: 10, tone: 'red' },
  { size: 9, drop: 6, tone: 'brass' },
  { size: 14, drop: 11, tone: 'brass' },
  { size: 8, drop: 5, tone: 'cream' },
  { size: 11, drop: 8, tone: 'red' },
  { size: 10, drop: 7, tone: 'cream' },
  { size: 13, drop: 12, tone: 'cream' },
  { size: 8, drop: 4, tone: 'brass' },
  { size: 12, drop: 9, tone: 'brass' },
  { size: 9, drop: 6, tone: 'red' },
  { size: 13, drop: 10, tone: 'cream' },
  { size: 9, drop: 5, tone: 'brass' },
  { size: 11, drop: 8, tone: 'red' },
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
          <span className="h-[2px] w-[3px] rounded-[1px] bg-[hsl(var(--fiesta-brass))]" />
          <span
            className="block rounded-full shadow-[inset_-1px_-2px_3px_rgba(0,0,0,0.26)]"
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

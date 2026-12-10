import { Link } from 'react-router-dom';
import { useFiestaState } from '@/hooks/use-fiesta';
import { OrnamentGarland } from './OrnamentGarland';

/**
 * Barra de Fiestas de la portada. Una sola línea para no empujar el catálogo:
 * el peso visual lo lleva el titular serif, no un bloque grande.
 */
export const FiestaBanner = () => {
  const fiesta = useFiestaState();

  if (!fiesta.active) return null;

  return (
    <section
      aria-labelledby="fiestas-titulo"
      className="relative isolate overflow-hidden bg-[linear-gradient(180deg,hsl(var(--fiesta-pine))_0%,hsl(162_42%_11%)_100%)]"
    >
      <OrnamentGarland />

      <div className="container-main relative">
        <div className="flex flex-col items-center gap-2.5 pb-3 pt-[28px] text-center sm:flex-row sm:justify-between sm:gap-6 sm:pb-3 sm:pt-[30px] sm:text-left">
          <div className="flex flex-col items-center gap-1 sm:flex-row sm:items-baseline sm:gap-4">
            <h2
              id="fiestas-titulo"
              className="font-fiesta text-[20px] leading-tight tracking-[-0.01em] text-[hsl(var(--fiesta-cream))] sm:text-[22px] lg:text-2xl"
            >
              {fiesta.title.lead}{' '}
              <span className="italic text-[hsl(var(--fiesta-champagne))]">{fiesta.title.accent}</span>
            </h2>
            <p className="hidden text-[11.5px] leading-none text-[hsl(var(--fiesta-cream)/0.7)] sm:block">
              {fiesta.note}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <Link
              to={fiesta.primary.to}
              className="inline-flex h-9 items-center justify-center rounded-lg bg-[hsl(var(--fiesta-red))] px-4 text-[13px] font-semibold text-[hsl(var(--fiesta-cream))] transition-colors hover:bg-[hsl(356_60%_32%)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--fiesta-champagne))] focus-visible:ring-offset-2 focus-visible:ring-offset-[hsl(var(--fiesta-pine))]"
            >
              {fiesta.primary.label}
            </Link>
            {fiesta.secondary && (
              <Link
                to={fiesta.secondary.to}
                className="hidden text-[13px] font-medium text-[hsl(var(--fiesta-cream)/0.85)] underline decoration-[hsl(var(--fiesta-brass)/0.6)] underline-offset-4 transition-colors hover:text-[hsl(var(--fiesta-cream))] hover:decoration-[hsl(var(--fiesta-brass))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--fiesta-champagne))] focus-visible:ring-offset-2 focus-visible:ring-offset-[hsl(var(--fiesta-pine))] sm:inline-flex sm:items-center"
              >
                {fiesta.secondary.label}
              </Link>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};

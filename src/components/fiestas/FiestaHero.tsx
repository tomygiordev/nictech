import { Link } from 'react-router-dom';
import { useFiestaState } from '@/hooks/use-fiesta';
import { OrnamentGarland } from './OrnamentGarland';

/**
 * Tarjeta de Fiestas de la portada. Solo se monta dentro de la temporada
 * (ver `src/config/fiestas.ts`) y reemplaza el espacio del encabezado de la
 * tienda sin tocar sus accesos de compra y reparación.
 */
export const FiestaHero = () => {
  const fiesta = useFiestaState();

  if (!fiesta.active) return null;

  return (
    <section
      aria-labelledby="fiestas-titulo"
      className="relative isolate overflow-hidden bg-[linear-gradient(180deg,hsl(var(--fiesta-pine))_0%,hsl(162_42%_10%)_100%)]"
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div className="absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[hsl(var(--fiesta-champagne)/0.12)] blur-3xl" />
        <div className="noise-overlay absolute inset-0 opacity-[0.045] mix-blend-overlay" />
      </div>

      <OrnamentGarland />

      <div className="container-main relative">
        <div className="mx-auto flex max-w-3xl flex-col items-center px-1 pb-10 pt-[78px] text-center sm:pb-12 sm:pt-[88px]">
          <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[hsl(var(--fiesta-champagne))]">
            <span aria-hidden="true" className="hidden h-px w-6 bg-[hsl(var(--fiesta-brass)/0.75)] sm:block" />
            <span className="font-fiesta text-[15px] italic leading-none tracking-[0.02em]">
              {fiesta.kicker}
            </span>
            <span aria-hidden="true" className="h-3 w-px bg-[hsl(var(--fiesta-brass)/0.5)]" />
            <span className="text-[12.5px] leading-none text-[hsl(var(--fiesta-cream)/0.7)]">
              {fiesta.note}
            </span>
            <span aria-hidden="true" className="hidden h-px w-6 bg-[hsl(var(--fiesta-brass)/0.75)] sm:block" />
          </p>

          <h2
            id="fiestas-titulo"
            className="mt-3 font-fiesta text-[34px] font-semibold leading-[1.04] tracking-[-0.01em] text-[hsl(var(--fiesta-cream))] sm:text-5xl lg:text-[54px]"
          >
            <span className="block">{fiesta.title.lead}</span>
            <span className="block italic text-[hsl(var(--fiesta-champagne))]">
              {fiesta.title.accent}
            </span>
          </h2>

          <p className="mt-4 max-w-xl text-sm leading-relaxed text-[hsl(var(--fiesta-cream)/0.74)] sm:text-[15px]">
            {fiesta.subtitle}
          </p>

          <div className="mt-7 flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row">
            <Link
              to={fiesta.primary.to}
              className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[hsl(var(--fiesta-cream))] px-7 text-sm font-semibold text-[hsl(var(--fiesta-pine))] transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--fiesta-champagne))] focus-visible:ring-offset-2 focus-visible:ring-offset-[hsl(var(--fiesta-pine))] sm:w-auto"
            >
              {fiesta.primary.label}
            </Link>
            {fiesta.secondary && (
              <Link
                to={fiesta.secondary.to}
                className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl border border-[hsl(var(--fiesta-cream)/0.45)] px-7 text-sm font-semibold text-[hsl(var(--fiesta-cream))] transition-colors hover:border-[hsl(var(--fiesta-cream)/0.7)] hover:bg-[hsl(var(--fiesta-cream)/0.06)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--fiesta-champagne))] focus-visible:ring-offset-2 focus-visible:ring-offset-[hsl(var(--fiesta-pine))] sm:w-auto"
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

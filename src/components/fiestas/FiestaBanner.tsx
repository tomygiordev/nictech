import { Link } from 'react-router-dom';
import { useFiestaState } from '@/hooks/use-fiesta';
import { OrnamentGarland } from './OrnamentGarland';

const focusClasses =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--fiesta-champagne))]';

export const FiestaBanner = () => {
  const fiesta = useFiestaState();

  if (!fiesta.active) return null;

  return (
    <section
      aria-labelledby="fiestas-titulo"
      className="border-y border-[hsl(var(--fiesta-brass)/0.55)] bg-[hsl(var(--fiesta-pine))] text-[hsl(var(--fiesta-cream))]"
    >
      <div className="container-main flex min-h-[82px] flex-col items-start justify-center gap-1.5 py-2.5 md:flex-row md:items-center md:justify-between md:gap-5">
        <div className="flex items-center gap-2.5 max-[359px]:gap-2 md:gap-4">
          <OrnamentGarland christmas={fiesta.phase === 'navidad'} />
          <div className="flex flex-col gap-1 xl:flex-row xl:items-baseline xl:gap-5">
            <h2
              id="fiestas-titulo"
              className="font-fiesta text-[19px] leading-tight tracking-[-0.015em] max-[359px]:text-[17px] sm:text-2xl lg:text-[26px]"
            >
              {fiesta.title.lead}{' '}
              <span className="inline-block italic text-[hsl(var(--fiesta-champagne))]">{fiesta.title.accent}</span>
            </h2>
            <p className="text-xs leading-tight text-[hsl(var(--fiesta-cream)/0.85)] xl:border-l xl:border-[hsl(var(--fiesta-brass)/0.55)] xl:pl-5">
              {fiesta.note}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pl-[54px] max-[359px]:pl-10 md:shrink-0 md:pl-0">
          <Link
            to={fiesta.primary.to}
            className={`inline-flex min-h-11 items-center justify-center rounded-[5px] border border-[hsl(var(--fiesta-brass))] bg-[hsl(var(--fiesta-red))] px-3.5 text-[13px] font-semibold hover:bg-[hsl(356_60%_30%)] ${focusClasses}`}
          >
            {fiesta.primary.label}
          </Link>
          {fiesta.secondary && (
            <Link
              to={fiesta.secondary.to}
              className={`inline-flex min-h-11 items-center text-[13px] font-medium text-[hsl(var(--fiesta-cream)/0.9)] underline decoration-[hsl(var(--fiesta-brass))] underline-offset-4 hover:text-[hsl(var(--fiesta-cream))] hover:decoration-2 ${focusClasses}`}
            >
              {fiesta.secondary.label}
            </Link>
          )}
        </div>
      </div>
    </section>
  );
};

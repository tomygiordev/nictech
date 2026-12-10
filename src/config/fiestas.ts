/**
 * Temporada de Fiestas de la tienda pública.
 *
 * La franja, la tarjeta de portada y el cierre del pie se encienden entre el
 * 1 de diciembre y el 6 de enero. Fuera de esa ventana no se renderiza nada:
 * no hay que desarmar código cuando pasan las fiestas. Para apagarla antes de
 * fecha, alcanza con poner FIESTAS_ENABLED en false.
 */
export const FIESTAS_ENABLED = true;

const ARGENTINA_TZ = 'America/Argentina/Buenos_Aires';
const MS_PER_DAY = 86_400_000;

export type FiestaPhase = 'navidad' | 'anio-nuevo' | 'cierre' | 'fuera';

export interface FiestaAction {
  label: string;
  to: string;
}

export interface FiestaState {
  phase: FiestaPhase;
  active: boolean;
  kicker: string;
  title: { lead: string; accent: string };
  subtitle: string;
  primary: FiestaAction;
  secondary: FiestaAction | null;
  note: string;
  footerNote: string;
}

const FUERA_DE_TEMPORADA: FiestaState = {
  phase: 'fuera',
  active: false,
  kicker: '',
  title: { lead: '', accent: '' },
  subtitle: '',
  primary: { label: '', to: '/' },
  secondary: null,
  note: '',
  footerNote: '',
};

interface CalendarDay {
  year: number;
  month: number;
  day: number;
}

/** Día calendario en Urdinarrain, no en la zona horaria del visitante. */
const dayInArgentina = (date: Date): CalendarDay => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: ARGENTINA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const value = (type: 'year' | 'month' | 'day') =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);

  return { year: value('year'), month: value('month'), day: value('day') };
};

const daysBetween = (from: CalendarDay, target: CalendarDay): number =>
  Math.round(
    (Date.UTC(target.year, target.month - 1, target.day) -
      Date.UTC(from.year, from.month - 1, from.day)) /
      MS_PER_DAY,
  );

const GRACIAS = 'Gracias por un año más.';

export const getFiestaState = (now: Date = new Date()): FiestaState => {
  if (!FIESTAS_ENABLED) return FUERA_DE_TEMPORADA;

  const today = dayInArgentina(now);
  const { year, month, day } = today;
  const isDecember = month === 12;
  const isEpiphanyWeek = month === 1 && day <= 6;

  if (!isDecember && !isEpiphanyWeek) return FUERA_DE_TEMPORADA;

  if (isDecember && day < 26) {
    const days = 25 - day;
    const note =
      days === 0 ? 'Feliz Navidad' : days === 1 ? 'Mañana es Navidad' : `Faltan ${days} días para Navidad`;

    return {
      phase: 'navidad',
      active: true,
      kicker: 'Fiestas 2026',
      title: { lead: 'Regalá tecnología', accent: 'esta Navidad' },
      subtitle:
        'Celulares, auriculares y combos con garantía escrita. Retiro en el local de Urdinarrain o envío a todo el país.',
      primary: { label: 'Ver combos', to: '/combos' },
      secondary: { label: 'Ver toda la tienda', to: '/tienda' },
      note,
      footerNote: GRACIAS,
    };
  }

  if (isDecember) {
    const daysToNewYear = daysBetween(today, { year: year + 1, month: 1, day: 1 });
    return {
      phase: 'anio-nuevo',
      active: true,
      kicker: 'Fiestas 2026',
      title: { lead: 'Cerramos el año', accent: 'con vos' },
      subtitle:
        'Combos y promos para estrenar en 2027. Retiro en el local de Urdinarrain o envío a todo el país.',
      primary: { label: 'Ver combos', to: '/combos' },
      secondary: { label: 'Ver toda la tienda', to: '/tienda' },
      note:
        daysToNewYear === 1 ? `Mañana empieza ${year + 1}` : `Faltan ${daysToNewYear} días para ${year + 1}`,
      footerNote: GRACIAS,
    };
  }

  return {
    phase: 'cierre',
    active: true,
    kicker: `Año ${year}`,
    title: { lead: 'Año nuevo,', accent: 'equipo nuevo' },
    subtitle:
      'Celulares, auriculares y accesorios con garantía escrita. Retiro en el local de Urdinarrain o envío a todo el país.',
    primary: { label: 'Ver la tienda', to: '/tienda' },
    secondary: null,
    note: `Que sea un gran ${year}`,
    footerNote: 'Gracias por acompañarnos.',
  };
};

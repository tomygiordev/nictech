import { useEffect, useState } from 'react';
import { getFiestaState, type FiestaState } from '@/config/fiestas';

/**
 * Recalcula la temporada cada minuto para que la portada cambie sola cuando
 * pasa la medianoche, sin obligar a recargar la página.
 */
export const useFiestaState = (): FiestaState => {
  const [state, setState] = useState<FiestaState>(() => getFiestaState());

  useEffect(() => {
    const id = window.setInterval(() => setState(getFiestaState()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  return state;
};

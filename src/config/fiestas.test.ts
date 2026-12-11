import { describe, expect, it } from 'vitest';
import { getFiestaState } from './fiestas';

const at = (iso: string) => getFiestaState(new Date(iso));

describe('getFiestaState', () => {
  it('no muestra nada fuera de la temporada', () => {
    expect(at('2026-11-30T12:00:00-03:00').active).toBe(false);
    expect(at('2027-01-07T12:00:00-03:00').active).toBe(false);
    expect(at('2027-06-15T12:00:00-03:00').phase).toBe('fuera');
  });

  it('cuenta los días hasta Navidad', () => {
    expect(at('2026-12-01T12:00:00-03:00').note).toBe('Faltan 24 días para Navidad');
    expect(at('2026-12-09T12:00:00-03:00').note).toBe('Faltan 16 días para Navidad');
    expect(at('2026-12-24T12:00:00-03:00').note).toBe('Mañana es Navidad');
    expect(at('2026-12-25T12:00:00-03:00').note).toBe('Feliz Navidad');
  });

  it('en Navidad ofrece primero promos y después combos', () => {
    const state = at('2026-12-11T12:00:00-03:00');
    expect(state.phase).toBe('navidad');
    expect(state.title).toEqual({ lead: 'Regalá tecnología', accent: 'esta Navidad' });
    expect(state.primary).toEqual({ label: 'Ver promos', to: '/promos' });
    expect(state.secondary).toEqual({ label: 'Ver combos', to: '/combos' });
  });

  it('pasa al cierre de año desde el 26', () => {
    const state = at('2026-12-29T12:00:00-03:00');
    expect(state.phase).toBe('anio-nuevo');
    expect(state.primary).toEqual({ label: 'Ver promos', to: '/promos' });
    expect(state.secondary).toEqual({ label: 'Ver combos', to: '/combos' });
    expect(state.note).toBe('Faltan 3 días para 2027');
    expect(at('2026-12-31T12:00:00-03:00').note).toBe('Mañana empieza 2027');
  });

  it('cierra con enero hasta el 6', () => {
    const state = at('2027-01-02T12:00:00-03:00');
    expect(state.phase).toBe('cierre');
    expect(state.kicker).toBe('Año 2027');
    expect(state.primary).toEqual({ label: 'Ver la tienda', to: '/tienda' });
    expect(state.secondary).toBeNull();
    expect(at('2027-01-06T23:00:00-03:00').active).toBe(true);
  });

  it('toma el día calendario de Argentina, no el del visitante', () => {
    // 02:00 UTC del 25/12 ya es 24/12 en Urdinarrain (UTC-3).
    expect(at('2026-12-25T02:00:00Z').phase).toBe('navidad');
    expect(at('2026-12-25T02:00:00Z').note).toBe('Mañana es Navidad');
  });
});

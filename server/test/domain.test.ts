import { describe, expect, it } from 'vitest';
import { findTransition, manualTransitions, missing, nights } from '../../shared/domain';

describe('Правила предметной области', () => {
  it('в «занятый» ведёт только «проверен»', () => {
    expect(findTransition('verified', 'occupied')).toBeTruthy();
    for (const s of ['dirty', 'cleaning', 'clean', 'out_of_order'] as const) expect(findTransition(s, 'occupied')).toBeUndefined();
  });
  it('горничная не может поставить «проверен», никто не может поставить «занятый» руками', () => {
    expect(manualTransitions('clean', 'housekeeper').map((t) => t.to)).toEqual(['out_of_order']);
    expect(manualTransitions('clean', 'supervisor').map((t) => t.to)).toContain('verified');
    expect(manualTransitions('verified', 'reception').map((t) => t.to)).toEqual(['out_of_order']);
  });
  it('ночи, а не сутки', () => expect(nights('2026-03-10', '2026-03-12')).toBe(2));
  it('называет невыполненные условия', () => expect(missing({ documents: true, cards: false, room: true, guarantee: true })).toEqual(['регистрационные карты подписаны']));
});

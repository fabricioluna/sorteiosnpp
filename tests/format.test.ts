import { describe, it, expect, vi, afterEach } from 'vitest';
import { todayLocal, formatDate } from '../utils/format';
import { nextCode } from '../utils/database';

describe('todayLocal', () => {
  afterEach(() => vi.useRealTimers());

  it('usa a data local, não a UTC (pelada às 22h não vira o dia seguinte)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 30, 22, 30)); // 30/11/2026 22:30 no fuso local
    expect(todayLocal()).toBe('2026-11-30');
  });

  it('usa zeros à esquerda', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 5, 9, 0));
    expect(todayLocal()).toBe('2026-01-05');
  });
});

describe('formatDate', () => {
  it('converte AAAA-MM-DD em DD/MM/AAAA', () => {
    expect(formatDate('2026-11-30')).toBe('30/11/2026');
  });
});

describe('nextCode', () => {
  it('é o maior código + 1, com 3 dígitos', () => {
    expect(nextCode(['001', '007', '042'])).toBe('043');
    expect(nextCode([])).toBe('001');
    expect(nextCode(['---', 'abc', '009'])).toBe('010');
    expect(nextCode(new Set(['999']))).toBe('1000');
  });
});

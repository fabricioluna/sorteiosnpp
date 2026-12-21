import { describe, it, expect } from 'vitest';
import {
  toCount,
  computeResultUpdate,
  computeRemovalDeltas,
  computeTotalsFromHistory,
  computeBiasFromPeladas,
  getDrawAdjustment,
  isReviewWorthy,
  computePresences,
  filterByPeriod,
  isInPeriod,
} from '../utils/peladaStats';
import { Pelada, PeladaPlayerResult } from '../types';

const pl = (playerId: string, goals = 0, yellowCards = 0, redCards = 0, extra: Partial<PeladaPlayerResult> = {}): PeladaPlayerResult => ({
  playerId, name: playerId, code: '000', goals, yellowCards, redCards, registeredLevel: 3, ...extra,
});

const pelada = (overrides: Partial<Pelada> = {}): Pelada => ({
  id: '2026-11-30',
  date: '2026-11-30',
  status: 'pendente',
  createdAt: 0,
  updatedAt: 0,
  teams: [
    { id: 1, name: 'Time 1', players: [pl('a'), pl('b')] },
    { id: 2, name: 'Time 2', players: [pl('c'), pl('d')] },
  ],
  ...overrides,
});

describe('toCount', () => {
  it('normaliza para inteiro não negativo', () => {
    expect(toCount(3)).toBe(3);
    expect(toCount(2.7)).toBe(2);
    expect(toCount(-1)).toBe(0);
    expect(toCount(NaN)).toBe(0);
    expect(toCount('4')).toBe(4);
    expect(toCount(undefined)).toBe(0);
  });
});

describe('computeResultUpdate', () => {
  it('primeiro lançamento: soma tudo e 1 título para o time campeão', () => {
    const { deltas, updatedTeams } = computeResultUpdate(pelada(), 1, {
      a: { goals: 2, yellowCards: 1, redCards: 0 },
      c: { goals: 1, yellowCards: 0, redCards: 1 },
    });
    expect(deltas.get('a')).toEqual({ goals: 2, yellowCards: 1, redCards: 0, titles: 1 });
    expect(deltas.get('b')).toEqual({ goals: 0, yellowCards: 0, redCards: 0, titles: 1 });
    expect(deltas.get('c')).toEqual({ goals: 1, yellowCards: 0, redCards: 1, titles: 0 });
    expect(updatedTeams[0].players[0].goals).toBe(2);
  });

  it('correção: aplica só a diferença e move o título se o campeão mudou', () => {
    const concluded = pelada({
      status: 'concluída',
      championTeamId: 1,
      teams: [
        { id: 1, name: 'Time 1', players: [pl('a', 2), pl('b')] },
        { id: 2, name: 'Time 2', players: [pl('c', 1), pl('d')] },
      ],
    });
    const { deltas } = computeResultUpdate(concluded, 2, {
      a: { goals: 1, yellowCards: 0, redCards: 0 },
      c: { goals: 3, yellowCards: 0, redCards: 0 },
    });
    expect(deltas.get('a')).toEqual({ goals: -1, yellowCards: 0, redCards: 0, titles: -1 });
    expect(deltas.get('b')!.titles).toBe(-1);
    expect(deltas.get('c')).toEqual({ goals: 2, yellowCards: 0, redCards: 0, titles: 1 });
    expect(deltas.get('d')!.titles).toBe(1);
  });

  it('salvar de novo sem mudanças não altera nada', () => {
    const concluded = pelada({
      status: 'concluída',
      championTeamId: 1,
      teams: [{ id: 1, name: 'Time 1', players: [pl('a', 2, 1)] }],
    });
    const { deltas } = computeResultUpdate(concluded, 1, { a: { goals: 2, yellowCards: 1, redCards: 0 } });
    expect(deltas.get('a')).toEqual({ goals: 0, yellowCards: 0, redCards: 0, titles: 0 });
  });

  it('valores inválidos viram zero', () => {
    const { deltas } = computeResultUpdate(pelada(), 2, { a: { goals: -3, yellowCards: NaN, redCards: 1.9 } });
    expect(deltas.get('a')).toEqual({ goals: 0, yellowCards: 0, redCards: 1, titles: 0 });
  });

  it('salvar e depois excluir volta exatamente ao zero', () => {
    const results = { a: { goals: 2, yellowCards: 1, redCards: 0 }, d: { goals: 1, yellowCards: 0, redCards: 1 } };
    const first = computeResultUpdate(pelada(), 2, results);
    const saved = pelada({ status: 'concluída', championTeamId: 2, teams: first.updatedTeams });
    const removal = computeRemovalDeltas(saved);
    for (const [id, d] of first.deltas) {
      const r = removal.get(id)!;
      expect(d.goals + r.goals).toBe(0);
      expect(d.yellowCards + r.yellowCards).toBe(0);
      expect(d.redCards + r.redCards).toBe(0);
      expect(d.titles + r.titles).toBe(0);
    }
  });
});

describe('computeRemovalDeltas', () => {
  it('pelada pendente não mexe no cadastro', () => {
    expect(computeRemovalDeltas(pelada()).size).toBe(0);
  });
});

describe('computeTotalsFromHistory', () => {
  it('soma só as peladas concluídas', () => {
    const p1 = pelada({ status: 'concluída', championTeamId: 1, teams: [{ id: 1, name: '', players: [pl('a', 2)] }, { id: 2, name: '', players: [pl('b', 1)] }] });
    const p2 = pelada({ status: 'concluída', championTeamId: 2, teams: [{ id: 1, name: '', players: [pl('a', 1)] }, { id: 2, name: '', players: [pl('b')] }] });
    const pending = pelada({ teams: [{ id: 1, name: '', players: [pl('a', 9)] }] });
    const totals = computeTotalsFromHistory([p1, p2, pending]);
    expect(totals.get('a')).toEqual({ goals: 3, yellowCards: 0, redCards: 0, titles: 1 });
    expect(totals.get('b')).toEqual({ goals: 1, yellowCards: 0, redCards: 0, titles: 1 });
  });
});

describe('histórico de ajustes de nível', () => {
  const withLevels = (suggested: number, final: number) =>
    pelada({ teams: [{ id: 1, name: '', players: [pl('a', 0, 0, 0, { suggestedLevel: suggested, finalLevel: final })] }] });

  it('calcula a média de (final - sugerido) e ignora peladas sem esses dados', () => {
    const bias = computeBiasFromPeladas([withLevels(3, 4), withLevels(3, 5), pelada()]);
    expect(bias.a).toEqual({ bias: 1.5, sampleSize: 2 });
  });

  it('filtra pelos jogadores pedidos', () => {
    expect(computeBiasFromPeladas([withLevels(3, 4)], ['outro'])).toEqual({});
  });

  it('getDrawAdjustment exige 4 peladas e limita a ±1', () => {
    expect(getDrawAdjustment({ bias: 2, sampleSize: 3 })).toBe(0);
    expect(getDrawAdjustment({ bias: 2, sampleSize: 4 })).toBe(1);
    expect(getDrawAdjustment({ bias: -0.5, sampleSize: 6 })).toBe(-0.5);
    expect(getDrawAdjustment(undefined)).toBe(0);
  });

  it('isReviewWorthy exige amostra e desvio relevantes', () => {
    expect(isReviewWorthy({ bias: 0.8, sampleSize: 4 })).toBe(true);
    expect(isReviewWorthy({ bias: 0.5, sampleSize: 10 })).toBe(false);
    expect(isReviewWorthy({ bias: -1, sampleSize: 3 })).toBe(false);
  });
});

describe('computeResultUpdate sem campeão', () => {
  it('lança gols e cartões sem dar título a ninguém', () => {
    const { deltas } = computeResultUpdate(pelada(), undefined, { a: { goals: 1, yellowCards: 0, redCards: 0 } });
    expect(deltas.get('a')).toEqual({ goals: 1, yellowCards: 0, redCards: 0, titles: 0 });
    expect(deltas.get('c')?.titles).toBe(0);
  });

  it('desmarcar o campeão numa correção tira o título', () => {
    const { deltas } = computeResultUpdate(pelada({ status: 'concluída', championTeamId: 2 }), undefined, {});
    expect(deltas.get('c')?.titles).toBe(-1);
    expect(deltas.get('a')?.titles).toBe(0);
  });
});

describe('computePresences', () => {
  it('conta 1 presença por dia de pelada, pendente ou concluída', () => {
    const presences = computePresences([
      pelada({ date: '2027-01-03' }),
      pelada({ date: '2027-01-10', status: 'concluída', championTeamId: 1, teams: [{ id: 1, name: 'Time 1', players: [pl('a'), pl('c')] }] }),
    ]);
    expect(presences.get('a')?.count).toBe(2);
    expect(presences.get('c')?.count).toBe(2);
    expect(presences.get('b')?.count).toBe(1);
    expect(presences.get('d')?.count).toBe(1);
  });

  it('só conta a partir de 20/12/2026', () => {
    const presences = computePresences([
      pelada({ date: '2026-12-13' }),
      pelada({ date: '2026-12-19' }),
      pelada({ date: '2026-12-20' }),
    ]);
    expect(presences.get('a')?.count).toBe(1);
  });

  it('não conta duas vezes o mesmo jogador no mesmo dia e ignora convidados', () => {
    const presences = computePresences([
      pelada({
        date: '2027-01-03',
        teams: [
          { id: 1, name: 'Time 1', players: [pl('a'), pl('temp-1')] },
          { id: 2, name: 'Time 2', players: [pl('a'), pl('x', 0, 0, 0, { code: '---' })] },
        ],
      }),
    ]);
    expect(presences.get('a')?.count).toBe(1);
    expect(presences.has('temp-1')).toBe(false);
    expect(presences.has('x')).toBe(false);
  });

  it('usa o nome da pelada mais recente', () => {
    const presences = computePresences([
      pelada({ date: '2027-02-07', teams: [{ id: 1, name: 'T', players: [pl('a', 0, 0, 0, { name: 'Novo' })] }] }),
      pelada({ date: '2027-01-31', teams: [{ id: 1, name: 'T', players: [pl('a', 0, 0, 0, { name: 'Antigo' })] }] }),
    ]);
    expect(presences.get('a')?.name).toBe('Novo');
  });
});

describe('filtro de período', () => {
  it('inclui as duas pontas e aceita limite de um lado só', () => {
    expect(isInPeriod('2027-03-01', { from: '2027-03-01', to: '2027-03-31' })).toBe(true);
    expect(isInPeriod('2027-03-31', { from: '2027-03-01', to: '2027-03-31' })).toBe(true);
    expect(isInPeriod('2027-04-01', { from: '2027-03-01', to: '2027-03-31' })).toBe(false);
    expect(isInPeriod('2020-01-01', { to: '2027-03-31' })).toBe(true);
    expect(isInPeriod('2030-01-01', { from: '2027-03-01' })).toBe(true);
    expect(isInPeriod('2026-01-01', {})).toBe(true);
  });

  it('totais e presenças de um período usam só as peladas dentro dele', () => {
    const all = [
      pelada({ date: '2027-01-10', status: 'concluída', championTeamId: 1, teams: [{ id: 1, name: 'T', players: [pl('a', 2)] }] }),
      pelada({ date: '2027-02-14', status: 'concluída', championTeamId: 1, teams: [{ id: 1, name: 'T', players: [pl('a', 3)] }] }),
    ];
    const jan = filterByPeriod(all, { from: '2027-01-01', to: '2027-01-31' });
    expect(computeTotalsFromHistory(jan).get('a')).toEqual({ goals: 2, yellowCards: 0, redCards: 0, titles: 1 });
    expect(computePresences(jan).get('a')?.count).toBe(1);
    expect(computeTotalsFromHistory(all).get('a')?.goals).toBe(5);
  });
});

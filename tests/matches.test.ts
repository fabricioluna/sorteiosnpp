import { describe, it, expect } from 'vitest';
import { buildMatches, computeStandings, INITIAL_PHASE_SCHEDULE } from '../utils/matches';
import { PeladaMatch } from '../types';

const teams = [1, 2, 3, 4].map(id => ({ id, name: `Time ${id}` }));

// Placar na ordem da sequência oficial: 1x2, 3x4, 1x3, 2x4, 2x3, 1x4.
const withScores = (scores: ([number, number] | null)[]): PeladaMatch[] =>
  INITIAL_PHASE_SCHEDULE.map(([h, a], i) => ({
    homeTeamId: h, awayTeamId: a, homeGoals: scores[i]?.[0] ?? null, awayGoals: scores[i]?.[1] ?? null,
  }));

describe('buildMatches', () => {
  it('segue a sequência oficial e mantém os placares salvos', () => {
    const m = buildMatches([{ homeTeamId: 2, awayTeamId: 4, homeGoals: 1, awayGoals: 0 }]);
    expect(m.map(x => [x.homeTeamId, x.awayTeamId])).toEqual(INITIAL_PHASE_SCHEDULE);
    expect(m[3]).toEqual({ homeTeamId: 2, awayTeamId: 4, homeGoals: 1, awayGoals: 0 });
    expect(m[0].homeGoals).toBeNull();
  });
});

describe('computeStandings', () => {
  it('soma 3 por vitória, 1 por empate e ignora jogos sem placar completo', () => {
    const rows = computeStandings(teams, withScores([[2, 0], [1, 1], null, null, null, null]));
    expect(rows[0]).toMatchObject({ teamId: 1, points: 3, wins: 1, goalDiff: 2, played: 1 });
    expect(rows.find(r => r.teamId === 3)).toMatchObject({ points: 1, draws: 1 });
    expect(rows.find(r => r.teamId === 2)).toMatchObject({ points: 0, losses: 1 });
    expect(computeStandings(teams, [{ homeTeamId: 1, awayTeamId: 2, homeGoals: 1, awayGoals: null }])[0].played).toBe(0);
  });

  it('desempata por saldo e depois por gols marcados', () => {
    // Time 1 e Time 3 com 3 pontos; Time 3 tem saldo maior.
    let rows = computeStandings(teams, withScores([[1, 0], [4, 0], null, null, null, null]));
    expect(rows.map(r => r.teamId).slice(0, 2)).toEqual([3, 1]);
    // Mesmo saldo (+1): quem marcou mais fica à frente.
    rows = computeStandings(teams, withScores([[1, 0], [3, 2], null, null, null, null]));
    expect(rows.map(r => r.teamId).slice(0, 2)).toEqual([3, 1]);
  });

  it('desempata pelo confronto direto quando pontos, saldo e gols são iguais', () => {
    // Times 2 e 3 terminam com 4 pontos, saldo 0 e 1 gol marcado; o Time 2 venceu o Time 3 (2x3 1-0).
    const rows = computeStandings(teams, withScores([[1, 0], [1, 0], [0, 0], [0, 0], [1, 0], [0, 0]]));
    expect(rows.map(r => r.teamId)).toEqual([1, 2, 3, 4]);
    expect(rows[1]).toMatchObject({ points: 4, goalDiff: 0, goalsFor: 1 });
    expect(rows[2]).toMatchObject({ points: 4, goalDiff: 0, goalsFor: 1 });
  });
});

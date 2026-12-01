import { describe, it, expect } from 'vitest';
import {
  drawSpecialTeams, drawGoalkeepers, validateConfig, starsFromRegisteredLevel, clampStars, specialTeamSizes, SpecialPlayer,
} from '../utils/specialDraw';

const make = (n: number, maxStars: number): SpecialPlayer[] =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `J${i}`, code: '---', stars: (i % maxStars) + 1 }));

describe('drawSpecialTeams', () => {
  it('usa todos os jogadores uma única vez e a quantidade de times pedida', () => {
    const teams = drawSpecialTeams(make(23, 10), 4);
    expect(teams).toHaveLength(4);
    const ids = teams.flatMap(t => t.players.map(p => p.id));
    expect(new Set(ids).size).toBe(23);
    expect(ids).toHaveLength(23);
  });

  it('times com o mesmo tamanho (±1) e total de estrelas coerente', () => {
    for (const [n, t] of [[10, 2], [14, 3], [17, 4], [9, 9]]) {
      const teams = drawSpecialTeams(make(n, 7), t);
      const sizes = teams.map(x => x.players.length);
      expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
      teams.forEach(x => expect(x.totalStars).toBe(x.players.reduce((s, p) => s + p.stars, 0)));
    }
  });

  it('equilibra: 12 jogadores em 3 times com estrelas 1..4 ficam com a mesma soma', () => {
    const teams = drawSpecialTeams(make(12, 4), 3);
    expect(new Set(teams.map(t => t.totalStars)).size).toBe(1);
  });

  it('recusa menos jogadores que times', () => {
    expect(() => drawSpecialTeams(make(3, 5), 4)).toThrow();
  });
});

describe('specialTeamSizes', () => {
  it('distribui o resto', () => {
    expect(specialTeamSizes(11, 4).sort()).toEqual([2, 3, 3, 3]);
  });
});

describe('estrelas', () => {
  it('converte o nível 1-5 do cadastro para a escala escolhida', () => {
    expect(starsFromRegisteredLevel(5, 10)).toBe(10);
    expect(starsFromRegisteredLevel(3, 10)).toBe(6);
    expect(starsFromRegisteredLevel(1, 3)).toBe(1);
    expect(starsFromRegisteredLevel(4, 5)).toBe(4);
  });
  it('limita ao intervalo', () => {
    expect(clampStars(0, 8)).toBe(1);
    expect(clampStars(99, 8)).toBe(8);
  });
});

describe('drawGoalkeepers', () => {
  it('um goleiro por time: cada time recebe um, sem repetir', () => {
    const r = drawGoalkeepers(['A', 'B', 'C'], 3);
    expect(r.byTeam).not.toBeNull();
    expect([...r.byTeam!].sort()).toEqual(['A', 'B', 'C']);
  });
  it('quantidade diferente: só uma ordem sorteada', () => {
    const r = drawGoalkeepers(['A', 'B'], 3);
    expect(r.byTeam).toBeNull();
    expect([...r.order].sort()).toEqual(['A', 'B']);
  });
  it('ignora nomes em branco', () => {
    expect(drawGoalkeepers(['A', '  ', 'B'], 2).byTeam).toHaveLength(2);
  });
});

describe('validateConfig', () => {
  const ok = { playerCount: 12, teamCount: 3, maxStars: 10, goalkeeperCount: 0 };
  it('aceita configuração válida', () => expect(validateConfig(ok)).toBeNull());
  it('recusa valores inválidos', () => {
    expect(validateConfig({ ...ok, teamCount: 13 })).toMatch(/mais times/);
    expect(validateConfig({ ...ok, maxStars: 11 })).toMatch(/estrelas/);
    expect(validateConfig({ ...ok, teamCount: 1 })).toMatch(/2 times/);
    expect(validateConfig({ ...ok, playerCount: 1 })).toMatch(/jogadores/);
  });
});

import { describe, it, expect } from 'vitest';
import {
  balanceTeams,
  balanceTeamsByGroups,
  recommendDrawLevels,
  targetTeamSizes,
  teamCountFor,
  CHAMPION_TEAM_NAME,
} from '../utils/sorting';
import { Player } from '../types';
import { makePlayers, allIds, strengthSpread } from './helpers';

describe('targetTeamSizes', () => {
  it('monta o máximo de times completos e um último incompleto', () => {
    expect(targetTeamSizes(20, 0)).toEqual([5, 5, 5, 5]);
    expect(targetTeamSizes(18, 0)).toEqual([5, 5, 5, 3]);
    expect(targetTeamSizes(25, 0)).toEqual([5, 5, 5, 5, 5]);
  });

  it('completa o time dos campeões até 5', () => {
    expect(targetTeamSizes(22, 4)).toEqual([5, 5, 5, 5, 2]);
    expect(targetTeamSizes(3, 2)).toEqual([3]);
  });

  it('nunca encolhe o time dos campeões abaixo do número de campeões', () => {
    expect(targetTeamSizes(20, 6)).toEqual([6, 5, 5, 4]);
  });
});

describe('teamCountFor', () => {
  it('arredonda para cima', () => {
    expect(teamCountFor(20)).toBe(4);
    expect(teamCountFor(21)).toBe(5);
    expect(teamCountFor(0)).toBe(1);
  });
});

describe('balanceTeams (sorteio padrão)', () => {
  const cases: [number, number][] = [[10, 0], [15, 0], [17, 2], [18, 0], [20, 0], [20, 3], [22, 4], [25, 0]];

  it.each(cases)('com %i jogadores e %i campeões ninguém é perdido nem duplicado', (n, champs) => {
    const players = makePlayers(n, champs);
    for (let i = 0; i < 10; i++) {
      const ids = allIds(balanceTeams(players));
      expect(ids).toHaveLength(n);
      expect(new Set(ids).size).toBe(n);
    }
  });

  it.each(cases)('com %i jogadores e %i campeões respeita os tamanhos de time', (n, champs) => {
    const teams = balanceTeams(makePlayers(n, champs));
    expect(teams.map(t => t.players.length)).toEqual(targetTeamSizes(n, champs));
  });

  it('mantém todos os campeões no Time 1', () => {
    const players = makePlayers(18, 3);
    const teams = balanceTeams(players);
    expect(teams[0].name).toBe(CHAMPION_TEAM_NAME);
    const champIds = players.filter(p => p.isFixedInTeam1).map(p => p.id);
    expect(teams[0].players.map(p => p.id)).toEqual(expect.arrayContaining(champIds));
    teams.slice(1).forEach(t => expect(t.players.some(p => p.isFixedInTeam1)).toBe(false));
  });

  it('mantém totalLevel coerente com os jogadores', () => {
    balanceTeams(makePlayers(19)).forEach(t => {
      expect(t.totalLevel).toBe(t.players.reduce((s, p) => s + p.level, 0));
    });
  });

  it('equilibra perfeitamente a força quando é possível', () => {
    // 18 jogadores, níveis 1..5 repetidos: existe divisão com força igual nos 3 times completos.
    for (let i = 0; i < 10; i++) expect(strengthSpread(balanceTeams(makePlayers(18)))).toBe(0);
  });

  it('coloca pelo menos 1 zagueiro em cada time completo quando há zagueiros suficientes', () => {
    const players: Player[] = makePlayers(19).map((p, i) => ({ ...p, level: 3, position: i < 4 ? 'Zagueiro' : 'Meia' }));
    for (let i = 0; i < 10; i++) {
      balanceTeams(players)
        .filter(t => t.players.length === 5)
        .forEach(t => expect(t.players.some(p => p.position === 'Zagueiro')).toBe(true));
    }
  });

  it('não é determinístico (Refazer Sorteio muda os times)', () => {
    const players = makePlayers(19);
    const signatures = new Set(
      Array.from({ length: 15 }, () => balanceTeams(players).map(t => t.players.map(p => p.id).sort().join(',')).join('|'))
    );
    expect(signatures.size).toBeGreaterThan(1);
  });
});

describe('recommendDrawLevels', () => {
  it('divide em 5 grupos de tamanho igual, do mais forte para o mais fraco', () => {
    const ranked = recommendDrawLevels(makePlayers(20));
    [5, 4, 3, 2, 1].forEach(level => expect(ranked.filter(p => p.drawLevel === level)).toHaveLength(4));
    const lvl5 = ranked.filter(p => p.drawLevel === 5).map(p => p.level);
    expect(Math.min(...lvl5)).toBe(5);
  });

  it('usa o ajuste histórico para reordenar', () => {
    const players = makePlayers(5).map(p => ({ ...p, level: 3 }));
    const ranked = recommendDrawLevels(players, { p4: 1 });
    expect(ranked.find(p => p.id === 'p4')!.drawLevel).toBe(5);
  });

  it('grava suggestedDrawLevel igual ao drawLevel inicial', () => {
    recommendDrawLevels(makePlayers(10)).forEach(p => expect(p.suggestedDrawLevel).toBe(p.drawLevel));
  });

  it('rejeita quantidade que não é múltipla de 5', () => {
    expect(() => recommendDrawLevels(makePlayers(12))).toThrow();
  });
});

describe('balanceTeamsByGroups (sorteio por níveis)', () => {
  it.each([[15, 0], [20, 0], [20, 5], [25, 0], [25, 5]])('com %i jogadores e %i campeões, cada time recebe 1 de cada nível', (n, champs) => {
    const players = makePlayers(n, champs);
    const fixed = players.filter(p => p.isFixedInTeam1);
    const groups = recommendDrawLevels(players.filter(p => !p.isFixedInTeam1));
    const teams = balanceTeamsByGroups([...fixed, ...groups]);

    expect(allIds(teams)).toHaveLength(n);
    const free = champs > 0 ? teams.slice(1) : teams;
    free.forEach(t => {
      expect(t.players).toHaveLength(5);
      expect(new Set(t.players.map(p => p.drawLevel)).size).toBe(5);
    });
  });

  it('não descarta ninguém se um grupo vier maior que o número de times', () => {
    const groups = recommendDrawLevels(makePlayers(10));
    groups[0].drawLevel = 4; // grupo 4 com 3 jogadores, grupo 5 com 1
    expect(allIds(balanceTeamsByGroups(groups))).toHaveLength(10);
  });
});

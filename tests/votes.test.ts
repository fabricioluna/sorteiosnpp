import { describe, it, expect } from 'vitest';
import { summarizeVotes, countVoters, levelFromAverage, generateToken, votingLinkFor } from '../utils/votes';
import { Vote } from '../types';

const vote = (playerId: string, voter: string, level: number, position: Vote['position'] = 'Meia', legacy = false): Vote => ({
  id: `${playerId}__${voter}`,
  playerId,
  ...(legacy ? {} : { voterId: voter }),
  voterName: voter,
  level,
  position,
  updatedAt: 0,
});

describe('summarizeVotes', () => {
  it('calcula média sem arredondar e a posição mais votada', () => {
    const s = summarizeVotes([vote('a', 'x', 3, 'Zagueiro'), vote('a', 'y', 4, 'Zagueiro'), vote('a', 'z', 4, 'Meia')]);
    expect(s.a.voteCount).toBe(3);
    expect(s.a.avgLevel).toBeCloseTo(11 / 3);
    expect(s.a.topPosition).toBe('Zagueiro');
  });

  it('ignora autovoto', () => {
    const s = summarizeVotes([vote('a', 'a', 5), vote('a', 'b', 2)]);
    expect(s.a).toEqual({ voteCount: 1, avgLevel: 2, topPosition: 'Meia' });
  });

  it('continua contando votos antigos (por nome digitado)', () => {
    expect(summarizeVotes([vote('a', 'João', 4, 'Meia', true)]).a.voteCount).toBe(1);
  });
});

describe('countVoters', () => {
  it('conta pessoas distintas, misturando votos novos e antigos', () => {
    expect(countVoters([vote('a', 'x', 3), vote('b', 'x', 3), vote('a', 'João', 3, 'Meia', true), vote('b', ' joão ', 3, 'Meia', true)])).toBe(2);
  });
});

describe('levelFromAverage', () => {
  it('arredonda ao inteiro mais próximo, entre 1 e 5', () => {
    expect(levelFromAverage(3.45)).toBe(3); // antes, a média era arredondada 2x e virava 4
    expect(levelFromAverage(3.5)).toBe(4);
    expect(levelFromAverage(0.2)).toBe(1);
    expect(levelFromAverage(7)).toBe(5);
  });
});

describe('links pessoais', () => {
  it('gera tokens únicos e seguros para URL', () => {
    const tokens = new Set(Array.from({ length: 200 }, generateToken));
    expect(tokens.size).toBe(200);
    tokens.forEach(t => expect(t).toMatch(/^[A-Za-z0-9_-]{22}$/));
  });

  it('monta o link de votação', () => {
    expect(votingLinkFor('abc', 'https://exemplo.com/')).toBe('https://exemplo.com/?view=votacao&t=abc');
  });
});

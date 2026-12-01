import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  saveSpecialState, loadSpecialState, clearSpecialState, hasSavedSpecialState, SPECIAL_STORAGE_KEY, SPECIAL_TTL_MS,
} from '../utils/specialStorage';
import {
  encodeSharedDraw, decodeSharedDraw, toSharedDraw, sharedToTeams, shareUrlFor, payloadFromHash,
} from '../utils/specialShare';
import { drawSpecialTeams, drawGoalkeepers, SpecialPlayer } from '../utils/specialDraw';

const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
};

const players = (n: number): SpecialPlayer[] =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Jogador ${i} ção`, code: '---', stars: (i % 8) + 1 }));

const baseState = () => {
  const ps = players(12);
  return {
    stage: 'result' as const,
    playerCountText: '12', teamCountText: '3', maxStars: 8, useGoalkeepers: true, goalkeeperCountText: '3', rawText: 'a\nb',
    players: ps, teams: drawSpecialTeams(ps, 3), goalkeeperNames: ['A', 'B', 'C'], goalkeeperDraw: null,
  };
};

describe('cache de 24h do sorteio especial', () => {
  beforeEach(() => { vi.stubGlobal('localStorage', memory()); });

  it('restaura exatamente o que foi salvo', () => {
    const t0 = 1_000_000;
    const state = baseState();
    saveSpecialState(state, t0);
    expect(loadSpecialState(t0 + 60_000)).toEqual({ ...state, savedAt: t0 });
  });

  it('vale por menos de 24h e depois é apagado', () => {
    const t0 = 5_000_000;
    saveSpecialState(baseState(), t0);
    expect(loadSpecialState(t0 + SPECIAL_TTL_MS - 1)).not.toBeNull();
    expect(loadSpecialState(t0 + SPECIAL_TTL_MS)).toBeNull();
    expect(localStorage.getItem(SPECIAL_STORAGE_KEY)).toBeNull();
  });

  it('descarta dado corrompido sem quebrar', () => {
    localStorage.setItem(SPECIAL_STORAGE_KEY, '{nao e json');
    expect(loadSpecialState()).toBeNull();
    localStorage.setItem(SPECIAL_STORAGE_KEY, JSON.stringify({ ...baseState(), savedAt: Date.now(), teams: [{ id: 1 }] }));
    expect(loadSpecialState()).toBeNull();
    expect(hasSavedSpecialState()).toBe(false);
  });

  it('limpar apaga tudo', () => {
    saveSpecialState(baseState());
    expect(hasSavedSpecialState()).toBe(true);
    clearSpecialState();
    expect(hasSavedSpecialState()).toBe(false);
  });
});

describe('link de conferência', () => {
  const teams = drawSpecialTeams(players(18), 3);

  it('ida e volta preserva times, estrelas e goleiros por time', async () => {
    const gk = drawGoalkeepers(['Gol A', 'Gol B', 'Gol C'], 3);
    const payload = await encodeSharedDraw(toSharedDraw(teams, gk, 8, 123));
    const decoded = await decodeSharedDraw(payload);
    expect(decoded).not.toBeNull();
    const back = sharedToTeams(decoded!);
    expect(back.teams.map(t => t.players.map(p => [p.name, p.stars]))).toEqual(teams.map(t => t.players.map(p => [p.name, p.stars])));
    expect(back.teams.map(t => t.totalStars)).toEqual(teams.map(t => t.totalStars));
    expect(back.goalkeepers?.byTeam).toEqual(gk.byTeam);
  });

  it('goleiros em ordem (quantidade diferente) também voltam', async () => {
    const gk = drawGoalkeepers(['A', 'B'], 3);
    const decoded = await decodeSharedDraw(await encodeSharedDraw(toSharedDraw(teams, gk, 8)));
    const back = sharedToTeams(decoded!);
    expect(back.goalkeepers?.byTeam).toBeNull();
    expect(back.goalkeepers?.order).toEqual(gk.order);
  });

  it('o link é curto o bastante para o WhatsApp', async () => {
    const payload = await encodeSharedDraw(toSharedDraw(drawSpecialTeams(players(40), 8), null, 10));
    expect(shareUrlFor(payload, 'https://exemplo.app/').length).toBeLessThan(2000);
  });

  it('recusa link truncado, adulterado ou de outro tipo', async () => {
    const payload = await encodeSharedDraw(toSharedDraw(teams, null, 8));
    expect(await decodeSharedDraw(payload.slice(0, payload.length - 8))).toBeNull();
    expect(await decodeSharedDraw('x' + payload.slice(1))).toBeNull();
    expect(await decodeSharedDraw('')).toBeNull();
    expect(await decodeSharedDraw('zAAAA')).toBeNull();
    const evil = 'j' + Buffer.from(JSON.stringify({ createdAt: 1, maxStars: 5, teams: [{ name: 'T', players: [{ name: 'X', stars: 99 }] }] })).toString('base64url');
    expect(await decodeSharedDraw(evil)).toBeNull();
  });

  it('lê o conteúdo depois do # e ignora o resto', () => {
    expect(payloadFromHash('#d=zAbc_-9')).toBe('zAbc_-9');
    expect(payloadFromHash('#d=<script>')).toBe('');
    expect(payloadFromHash('')).toBe('');
  });
});

import { describe, it, expect } from 'vitest';
import { parseBackup, backupFileName } from '../utils/backup';

const valid = () => ({
  app: 'snpp',
  version: 1,
  exportedAt: new Date(2026, 10, 30, 21, 5).getTime(),
  collections: {
    players: [{ id: 'p1', data: { name: 'João', code: '007', level: 3 } }],
    peladas: [{ id: '2026-11-30', data: { status: 'pendente', teams: [] } }],
    votes: [],
    voterLinks: [],
  },
});

describe('parseBackup', () => {
  it('aceita um backup válido', () => {
    const b = parseBackup(valid());
    expect(b.collections.players).toHaveLength(1);
    expect(b.collections.votes).toEqual([]);
  });

  it('coleção opcional ausente fica fora (não será tocada na restauração)', () => {
    const raw = valid();
    delete (raw.collections as Record<string, unknown>).voterLinks;
    const b = parseBackup(raw);
    expect('voterLinks' in b.collections).toBe(false);
    expect(b.collections.votes).toEqual([]);
  });

  it('exige jogadores e peladas', () => {
    const raw = valid();
    delete (raw.collections as Record<string, unknown>).peladas;
    expect(() => parseBackup(raw)).toThrow(/peladas/);
  });

  it('recusa arquivo que não é backup do app', () => {
    expect(() => parseBackup({ foo: 1 })).toThrow(/não é um backup/);
    expect(() => parseBackup(null)).toThrow();
    expect(() => parseBackup([])).toThrow();
  });

  it('recusa versão desconhecida', () => {
    expect(() => parseBackup({ ...valid(), version: 2 })).toThrow(/Versão/);
  });

  it('recusa itens corrompidos, ids inválidos ou repetidos', () => {
    const corrupt = valid();
    (corrupt.collections.players as unknown[]).push({ id: 'p2' });
    expect(() => parseBackup(corrupt)).toThrow(/corrompido/);

    const badId = valid();
    badId.collections.players[0].id = 'a/b';
    expect(() => parseBackup(badId)).toThrow(/corrompido/);

    const dup = valid();
    dup.collections.players.push({ ...dup.collections.players[0] });
    expect(() => parseBackup(dup)).toThrow(/repetido/);
  });

  it('recusa backup sem jogadores (evita apagar o elenco por engano)', () => {
    const empty = valid();
    empty.collections.players = [];
    expect(() => parseBackup(empty)).toThrow(/nenhum jogador/);
  });
});

describe('backupFileName', () => {
  it('usa data e hora locais', () => {
    expect(backupFileName(parseBackup(valid()))).toBe('backup_snpp_2026-11-30_21h05.json');
  });
});

// Cálculos puros sobre peladas (sem acesso ao banco) — usados por utils/peladas.ts e cobertos por testes.
import { Pelada, PeladaTeam, PeladaPlayerResult } from '../types';

export type PlayerStats = Pick<PeladaPlayerResult, 'goals' | 'yellowCards' | 'redCards'>;
export interface StatDelta {
  goals: number;
  yellowCards: number;
  redCards: number;
  titles: number;
}

const ZERO_STATS: PlayerStats = { goals: 0, yellowCards: 0, redCards: 0 };

// Garante inteiro >= 0 (protege contra NaN, negativos e decimais vindos do formulário).
export const toCount = (n: unknown): number => {
  const v = Math.floor(Number(n));
  return Number.isFinite(v) && v > 0 ? v : 0;
};

export const isZeroDelta = (d: StatDelta): boolean => !d.goals && !d.yellowCards && !d.redCards && !d.titles;

const teamIdByPlayer = (teams: PeladaTeam[]): Map<string, number> => {
  const map = new Map<string, number>();
  teams.forEach(t => t.players.forEach(p => map.set(p.playerId, t.id)));
  return map;
};

/**
 * Ao salvar (ou corrigir) o resultado de uma pelada: devolve os times atualizados e a DIFERENÇA a
 * aplicar no cadastro de cada jogador, comparando com o que já tinha sido somado por essa pelada.
 * Numa pelada ainda pendente nada foi somado ao cadastro, então a base de comparação é zero.
 */
export const computeResultUpdate = (
  existing: Pick<Pelada, 'status' | 'teams' | 'championTeamId'>,
  championTeamId: number | undefined, // opcional: dá pra lançar gols/cartões antes de definir o campeão
  results: Record<string, PlayerStats>
): { updatedTeams: PeladaTeam[]; deltas: Map<string, StatDelta> } => {
  const wasConcluded = existing.status === 'concluída';
  const oldChampionTeamId = wasConcluded ? existing.championTeamId : undefined;
  const teamOf = teamIdByPlayer(existing.teams);

  const oldStats = new Map<string, PlayerStats>();
  if (wasConcluded) existing.teams.forEach(t => t.players.forEach(p => oldStats.set(p.playerId, p)));

  const updatedTeams: PeladaTeam[] = existing.teams.map(t => ({
    ...t,
    players: t.players.map(p => {
      const r = results[p.playerId] ?? p;
      return { ...p, goals: toCount(r.goals), yellowCards: toCount(r.yellowCards), redCards: toCount(r.redCards) };
    }),
  }));

  const deltas = new Map<string, StatDelta>();
  updatedTeams.flatMap(t => t.players).forEach(p => {
    const old = oldStats.get(p.playerId) ?? ZERO_STATS;
    const teamId = teamOf.get(p.playerId);
    deltas.set(p.playerId, {
      goals: p.goals - toCount(old.goals),
      yellowCards: p.yellowCards - toCount(old.yellowCards),
      redCards: p.redCards - toCount(old.redCards),
      titles: (teamId === championTeamId ? 1 : 0) - (teamId === oldChampionTeamId ? 1 : 0),
    });
  });

  return { updatedTeams, deltas };
};

/** Ao excluir uma pelada: o quanto subtrair de cada jogador (nada, se ela ainda estava pendente). */
export const computeRemovalDeltas = (pelada: Pick<Pelada, 'status' | 'teams' | 'championTeamId'>): Map<string, StatDelta> => {
  const deltas = new Map<string, StatDelta>();
  if (pelada.status !== 'concluída') return deltas;
  const teamOf = teamIdByPlayer(pelada.teams);
  pelada.teams.flatMap(t => t.players).forEach(p => {
    deltas.set(p.playerId, {
      goals: -toCount(p.goals),
      yellowCards: -toCount(p.yellowCards),
      redCards: -toCount(p.redCards),
      titles: teamOf.get(p.playerId) === pelada.championTeamId ? -1 : 0,
    });
  });
  return deltas;
};

/** Totais de cada jogador somando só as peladas concluídas (fonte de verdade do ranking). */
export const computeTotalsFromHistory = (peladas: Pick<Pelada, 'status' | 'teams' | 'championTeamId'>[]): Map<string, StatDelta> => {
  const totals = new Map<string, StatDelta>();
  peladas.filter(p => p.status === 'concluída').forEach(pelada => {
    pelada.teams.forEach(team => {
      const isChampionTeam = team.id === pelada.championTeamId;
      team.players.forEach(p => {
        const t = totals.get(p.playerId) ?? { goals: 0, yellowCards: 0, redCards: 0, titles: 0 };
        t.goals += toCount(p.goals);
        t.yellowCards += toCount(p.yellowCards);
        t.redCards += toCount(p.redCards);
        if (isChampionTeam) t.titles += 1;
        totals.set(p.playerId, t);
      });
    });
  });
  return totals;
};

export interface HistoricalBias {
  bias: number; // média bruta de (nível final - nível sugerido) nas peladas com dado disponível
  sampleSize: number; // quantas peladas embasam essa média
}

/**
 * Por jogador, a média de (nível final - nível sugerido) — só nas peladas em que ele passou pelo
 * balanceamento por níveis de verdade (as que têm os dois valores gravados).
 */
export const computeBiasFromPeladas = (peladas: Pick<Pelada, 'teams'>[], playerIds?: string[]): Record<string, HistoricalBias> => {
  const wanted = playerIds ? new Set(playerIds) : null;
  const deltasByPlayer = new Map<string, number[]>();

  peladas.forEach(pelada => {
    pelada.teams.forEach(team => {
      team.players.forEach(p => {
        if (p.suggestedLevel === undefined || p.finalLevel === undefined) return;
        if (wanted && !wanted.has(p.playerId)) return;
        const list = deltasByPlayer.get(p.playerId) ?? [];
        list.push(p.finalLevel - p.suggestedLevel);
        deltasByPlayer.set(p.playerId, list);
      });
    });
  });

  const result: Record<string, HistoricalBias> = {};
  deltasByPlayer.forEach((deltas, playerId) => {
    result[playerId] = { bias: deltas.reduce((sum, d) => sum + d, 0) / deltas.length, sampleSize: deltas.length };
  });
  return result;
};

const MIN_SAMPLE_SIZE = 4;

// Ajuste pronto para somar ao nível cadastrado na recomendação de grupos do sorteio:
// amostra mínima de 4 peladas, sempre limitado a ±1 para o histórico nunca dominar o cadastro oficial.
export const getDrawAdjustment = (bias: HistoricalBias | undefined): number => {
  if (!bias || bias.sampleSize < MIN_SAMPLE_SIZE) return 0;
  return Math.max(-1, Math.min(1, bias.bias));
};

// Jogador com sinal forte o bastante pra valer uma revisão manual do nível cadastrado no Admin.
export const isReviewWorthy = (bias: HistoricalBias): boolean =>
  bias.sampleSize >= MIN_SAMPLE_SIZE && Math.abs(bias.bias) >= 0.75;

// Período de busca do ranking, com datas AAAA-MM-DD inclusivas; sem `from`/`to` = sem limite daquele lado.
export interface Period {
  from?: string;
  to?: string;
}

export const isInPeriod = (date: string, period: Period): boolean =>
  (!period.from || date >= period.from) && (!period.to || date <= period.to);

export const filterByPeriod = <T extends Pick<Pelada, 'date'>>(peladas: T[], period: Period): T[] =>
  peladas.filter(p => isInPeriod(p.date, period));

// A presença só passa a contar a partir desta data — peladas anteriores não dão presença a ninguém.
export const PRESENCE_START_DATE = '2026-12-20';

export interface PresenceEntry {
  playerId: string;
  name: string; // nome gravado na pelada mais recente em que o jogador apareceu
  code: string;
  count: number;
}

// Convidado que não foi cadastrado antes do sorteio: não tem ficha no cadastro para acumular presença.
const isGuest = (p: Pick<PeladaPlayerResult, 'playerId' | 'code'>) => p.playerId.startsWith('temp-') || p.code === '---';

/**
 * Presenças por jogador: conta DIAS de pelada, não partidas. Cada pelada salva (uma por data, com o
 * time do dia confirmado, pendente ou concluída) vale 1 presença para cada jogador escalado nela —
 * no máximo 1 por dia, mesmo se ele aparecer repetido.
 * Calculado do histórico (uma pelada por data), então refazer/confirmar de novo no mesmo dia não duplica.
 */
export const computePresences = (peladas: Pick<Pelada, 'date' | 'teams'>[]): Map<string, PresenceEntry> => {
  const result = new Map<string, PresenceEntry>();
  // Da mais antiga para a mais recente: o nome que fica é o da última pelada.
  const counted = peladas.filter(p => p.date >= PRESENCE_START_DATE).sort((a, b) => a.date.localeCompare(b.date));
  counted.forEach(pelada => {
    const seen = new Set<string>();
    pelada.teams.forEach(team => {
      team.players.forEach(p => {
        if (isGuest(p) || seen.has(p.playerId)) return;
        seen.add(p.playerId);
        const entry = result.get(p.playerId);
        result.set(p.playerId, { playerId: p.playerId, name: p.name, code: p.code, count: (entry?.count ?? 0) + 1 });
      });
    });
  });
  return result;
};

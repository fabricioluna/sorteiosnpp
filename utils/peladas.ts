import { collection, doc, getDoc, getDocs, increment, runTransaction, Transaction } from 'firebase/firestore/lite';
import { firestore, commitInChunks } from './firebase';
import { Pelada, PeladaMatch, PeladaTeam, PeladaPlayerResult, Team } from '../types';
import { buildMatches } from './matches';
import {
  PlayerStats,
  StatDelta,
  HistoricalBias,
  isZeroDelta,
  computeResultUpdate,
  computeRemovalDeltas,
  computeTotalsFromHistory,
  computeBiasFromPeladas,
} from './peladaStats';

export { getDrawAdjustment, isReviewWorthy } from './peladaStats';
export type { HistoricalBias } from './peladaStats';

const PELADAS_COLLECTION = 'peladas';
const PLAYERS_COLLECTION = 'players';

const teamsToPeladaTeams = (teams: Team[]): PeladaTeam[] =>
  teams
    .filter(t => t.players.length > 0)
    .map(t => ({
      id: t.id,
      name: t.name,
      players: t.players.map(p => {
        // suggestedLevel/finalLevel só existem quando o jogador passou pelo balanceamento por
        // níveis (recommendDrawLevels) — campeões fixos e o algoritmo padrão não têm esses valores.
        // Omitidos (não `undefined`) porque o Firestore rejeita campos com valor undefined.
        const result: PeladaPlayerResult = {
          playerId: p.id,
          name: p.name,
          code: p.code,
          goals: 0,
          yellowCards: 0,
          redCards: 0,
          registeredLevel: p.level,
        };
        if (p.suggestedDrawLevel !== undefined) result.suggestedLevel = p.suggestedDrawLevel;
        if (p.drawLevel !== undefined) result.finalLevel = p.drawLevel;
        return result;
      }),
    }));

// Aplica, dentro de uma transação, a diferença de estatísticas de cada jogador no cadastro.
// Todas as leituras acontecem antes de qualquer escrita (exigência do Firestore): esta função lê
// e devolve outra que faz as escritas. Jogadores que não existem mais no cadastro (excluídos
// depois da pelada) são ignorados em vez de abortar tudo.
const prepareDeltaWrites = async (tx: Transaction, deltas: Map<string, StatDelta>) => {
  const entries = [...deltas.entries()].filter(([, d]) => !isZeroDelta(d));
  const refs = entries.map(([playerId]) => doc(firestore, PLAYERS_COLLECTION, playerId));
  const snaps = await Promise.all(refs.map(ref => tx.get(ref)));

  return () => {
    entries.forEach(([playerId, d], i) => {
      if (!snaps[i].exists()) {
        console.warn(`Jogador ${playerId} não existe mais no cadastro — estatísticas ignoradas.`);
        return;
      }
      tx.update(refs[i], {
        goals: increment(d.goals),
        yellowCards: increment(d.yellowCards),
        redCards: increment(d.redCards),
        titles: increment(d.titles),
      });
    });
  };
};

export const peladasDb = {
  // Confirma o time do dia: salva a pelada (times sorteados) como 'pendente'. A partir daí os
  // jogadores escalados contam presença no ranking e o admin pode lançar gols e cartões.
  // Confirmar de novo na mesma data substitui os times (uma pelada por dia, sem presença dobrada).
  // Nunca sobrescreve uma pelada já 'concluída' — protege o resultado já lançado
  // de ser apagado por um sorteio de teste ou um "Refazer Sorteio" feito por engano.
  // Retorna false quando não salvou por já existir pelada concluída nessa data.
  saveDraft: async (date: string, teams: Team[]): Promise<boolean> => {
    const ref = doc(firestore, PELADAS_COLLECTION, date);
    return runTransaction(firestore, async tx => {
      const existing = await tx.get(ref);
      const existingData = existing.exists() ? (existing.data() as Pelada) : undefined;
      if (existingData?.status === 'concluída') return false;

      const peladaData: Omit<Pelada, 'id'> = {
        date,
        status: 'pendente',
        teams: teamsToPeladaTeams(teams),
        createdAt: existingData?.createdAt ?? Date.now(),
        updatedAt: Date.now(),
      };
      tx.set(ref, peladaData);
      return true;
    });
  },

  get: async (date: string): Promise<Pelada | null> => {
    const snapshot = await getDoc(doc(firestore, PELADAS_COLLECTION, date));
    return snapshot.exists() ? { ...(snapshot.data() as Omit<Pelada, 'id'>), id: snapshot.id } : null;
  },

  getAll: async (): Promise<Pelada[]> => {
    const snapshot = await getDocs(collection(firestore, PELADAS_COLLECTION));
    const peladas = snapshot.docs.map(d => ({ ...(d.data() as Omit<Pelada, 'id'>), id: d.id }));
    return peladas.sort((a, b) => b.date.localeCompare(a.date));
  },

  // Exclui uma pelada. Se ela estava 'concluída' (já teve título/gols/cartões somados ao
  // cadastro), reverte essa contribuição na MESMA transação que apaga o documento — ou tudo
  // acontece, ou nada acontece.
  remove: async (date: string): Promise<void> => {
    const ref = doc(firestore, PELADAS_COLLECTION, date);
    await runTransaction(firestore, async tx => {
      const snapshot = await tx.get(ref);
      if (!snapshot.exists()) return;
      const writeDeltas = await prepareDeltaWrites(tx, computeRemovalDeltas(snapshot.data() as Pelada));
      writeDeltas();
      tx.delete(ref);
    });
  },

  // Salva o resultado da pelada (time campeão, se já definido, + estatísticas por jogador), aplicando no cadastro
  // só a diferença em relação ao que já estava lançado (ver computeResultUpdate). Tudo numa
  // transação: se dois admins salvarem ao mesmo tempo, o Firestore repete uma delas com os dados atualizados.
  saveResult: async (date: string, championTeamId: number | undefined, results: Record<string, PlayerStats>): Promise<void> => {
    const ref = doc(firestore, PELADAS_COLLECTION, date);
    await runTransaction(firestore, async tx => {
      const snapshot = await tx.get(ref);
      if (!snapshot.exists()) {
        throw new Error(`Pelada ${date} não encontrada.`);
      }
      const existing = snapshot.data() as Pelada;
      const { updatedTeams, deltas } = computeResultUpdate(existing, championTeamId, results);

      const writeDeltas = await prepareDeltaWrites(tx, deltas);
      writeDeltas();

      const peladaData: Omit<Pelada, 'id'> = {
        date,
        status: 'concluída',
        teams: updatedTeams,
        createdAt: existing.createdAt,
        updatedAt: Date.now(),
      };
      // Omitido (não `undefined`) porque o Firestore rejeita campos com valor undefined.
      if (championTeamId !== undefined) peladaData.championTeamId = championTeamId;
      if (existing.matches) peladaData.matches = existing.matches; // mantém os placares da fase inicial
      tx.set(ref, peladaData);
    });
  },

  // Salva os placares da fase inicial. Não mexe em gols/cartões/títulos do cadastro — a
  // classificação é calculada na hora a partir desses placares.
  saveMatches: async (date: string, matches: PeladaMatch[]): Promise<void> => {
    const ref = doc(firestore, PELADAS_COLLECTION, date);
    await runTransaction(firestore, async tx => {
      const snapshot = await tx.get(ref);
      if (!snapshot.exists()) throw new Error(`Pelada ${date} não encontrada.`);
      tx.update(ref, { matches: buildMatches(matches), updatedAt: Date.now() });
    });
  },

  // Calculado sob demanda a partir do histórico (não é um agregado mantido no cadastro) para
  // não correr risco de dessincronia entre criar/editar/excluir pelada.
  computeHistoricalBias: async (playerIds?: string[]): Promise<Record<string, HistoricalBias>> =>
    computeBiasFromPeladas(await peladasDb.getAll(), playerIds),

  // "Ponto de restauração" do ranking: recalcula titles/goals/yellowCards/redCards de todo o
  // cadastro do zero, somando só as peladas 'concluída' salvas no histórico (fonte de verdade).
  // Corrige qualquer edição ou zeragem acidental no cadastro.
  recalculateStatsFromHistory: async (): Promise<void> => {
    const [peladas, playersSnapshot] = await Promise.all([
      peladasDb.getAll(),
      getDocs(collection(firestore, PLAYERS_COLLECTION)),
    ]);
    const totals = computeTotalsFromHistory(peladas);
    await commitInChunks(
      playersSnapshot.docs.map(d => ({
        type: 'update',
        ref: d.ref,
        data: { ...(totals.get(d.id) ?? { goals: 0, yellowCards: 0, redCards: 0, titles: 0 }) },
      }))
    );
  },
};

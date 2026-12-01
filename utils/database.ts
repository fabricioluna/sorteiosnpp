import { collection, getDocs, addDoc, updateDoc, deleteDoc, doc } from 'firebase/firestore/lite';
import { firestore, commitInChunks } from './firebase';
import { Player } from '../types';

const PLAYERS_COLLECTION = 'players';
const playersCol = () => collection(firestore, PLAYERS_COLLECTION);

type NewPlayer = Pick<Player, 'name' | 'position' | 'level'>;
type NewPlayerWithCode = NewPlayer & Pick<Player, 'code'>;

// Próximo código livre (maior código existente + 1), no formato de 3 dígitos.
export const nextCode = (usedCodes: Iterable<string>): string => {
  let max = 0;
  for (const c of usedCodes) {
    const n = parseInt(c, 10);
    if (!isNaN(n) && n > max) max = n;
  }
  return String(max + 1).padStart(3, '0');
};

const newPlayerData = (p: NewPlayerWithCode) => ({
  code: p.code,
  name: p.name.trim(),
  position: p.position,
  level: p.level,
  redCards: 0,
  goals: 0,
  yellowCards: 0,
  titles: 0,
});

export const db = {
  // Lança erro em caso de falha (em vez de devolver lista vazia): uma lista vazia "falsa" fazia
  // o próximo cadastro receber o código 001 de novo e a importação aceitar códigos duplicados.
  getAllPlayers: async (): Promise<Player[]> => {
    const snapshot = await getDocs(playersCol());
    return snapshot.docs.map(d => {
      const data = d.data() as Omit<Player, 'id'>;
      return {
        ...data,
        id: d.id,
        goals: data.goals ?? 0,
        redCards: data.redCards ?? 0,
        yellowCards: data.yellowCards ?? 0,
        titles: data.titles ?? 0,
      };
    });
  },

  // `existingPlayers` evita reler o cadastro inteiro quando quem chama já tem a lista em mãos.
  addPlayer: async (player: NewPlayer, existingPlayers?: Player[]): Promise<Player> => {
    const players = existingPlayers ?? (await db.getAllPlayers());
    return db.addPlayerWithCode({ ...player, code: nextCode(players.map(p => p.code)) });
  },

  // Cria um jogador com código explícito. Não valida duplicidade — quem chama deve checar antes.
  addPlayerWithCode: async (player: NewPlayerWithCode): Promise<Player> => {
    const data = newPlayerData(player);
    const docRef = await addDoc(playersCol(), data);
    return { ...data, id: docRef.id };
  },

  // Cria vários jogadores de uma vez (em lote, numa única ida ao servidor por 450 jogadores).
  addPlayersWithCodes: async (players: NewPlayerWithCode[]): Promise<void> => {
    await commitInChunks(players.map(p => ({ type: 'set', ref: doc(playersCol()), data: newPlayerData(p) })));
  },

  updatePlayer: async (id: string, updates: Partial<Omit<Player, 'id' | 'code'>>): Promise<void> => {
    await updateDoc(doc(firestore, PLAYERS_COLLECTION, id), updates);
  },

  updatePlayers: async (updates: { id: string; data: Partial<Omit<Player, 'id' | 'code'>> }[]): Promise<void> => {
    await commitInChunks(updates.map(u => ({ type: 'update', ref: doc(firestore, PLAYERS_COLLECTION, u.id), data: u.data })));
  },

  deletePlayer: async (id: string): Promise<void> => {
    await deleteDoc(doc(firestore, PLAYERS_COLLECTION, id));
  },

  clearAll: async (): Promise<void> => {
    const snapshot = await getDocs(playersCol());
    await commitInChunks(snapshot.docs.map(d => ({ type: 'delete', ref: d.ref })));
  },

  // Zera só o(s) campo(s) agregados indicados em todo jogador — nunca mexe no histórico de peladas.
  resetPlayerStats: async (fields: Partial<Pick<Player, 'titles' | 'goals' | 'yellowCards' | 'redCards'>>): Promise<void> => {
    const snapshot = await getDocs(playersCol());
    await commitInChunks(snapshot.docs.map(d => ({ type: 'update', ref: d.ref, data: fields })));
  },
};

import { collection, doc, setDoc, getDoc, getDocs, query, where } from 'firebase/firestore/lite';
import { firestore, commitInChunks } from './firebase';
import { Player, Position, Vote, VoterLink } from '../types';

const VOTES_COLLECTION = 'votes';
const VOTER_LINKS_COLLECTION = 'voterLinks';
const VALID_POSITIONS: Position[] = ['Zagueiro', 'Meia', 'Atacante'];

// Código aleatório de 128 bits (base64url) — impossível de adivinhar, então só quem recebeu o
// link consegue votar como aquele jogador.
export const generateToken = (): string => {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export const votingLinkFor = (token: string, base = `${window.location.origin}${window.location.pathname}`): string =>
  `${base}?view=votacao&t=${encodeURIComponent(token)}`;

// Um documento por (jogador avaliado, jogador que votou): votar de novo substitui o voto anterior.
const voteDocId = (playerId: string, voterId: string): string => `${playerId}__${voterId}`;

export const voterLinksDb = {
  getAll: async (): Promise<VoterLink[]> => {
    const snapshot = await getDocs(collection(firestore, VOTER_LINKS_COLLECTION));
    return snapshot.docs.map(d => ({ ...(d.data() as Omit<VoterLink, 'token'>), token: d.id }));
  },

  // Descobre de quem é o link. Retorna null se o código não existe (link errado ou revogado).
  resolve: async (token: string): Promise<VoterLink | null> => {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
    const snap = await getDoc(doc(firestore, VOTER_LINKS_COLLECTION, token));
    return snap.exists() ? { ...(snap.data() as Omit<VoterLink, 'token'>), token: snap.id } : null;
  },

  // Cria link para quem ainda não tem (mantém os links já enviados). Retorna todos os links atuais.
  ensureForPlayers: async (players: Player[], existing: VoterLink[]): Promise<VoterLink[]> => {
    const withLink = new Set(existing.map(l => l.playerId));
    const created: VoterLink[] = players
      .filter(p => !withLink.has(p.id))
      .map(p => ({ token: generateToken(), playerId: p.id, playerName: p.name, createdAt: Date.now() }));
    await commitInChunks(
      created.map(({ token, ...data }) => ({ type: 'set', ref: doc(firestore, VOTER_LINKS_COLLECTION, token), data }))
    );
    return [...existing, ...created];
  },

  // Invalida todos os links (ex: algum vazou) e gera novos para todo o elenco.
  regenerateAll: async (players: Player[]): Promise<VoterLink[]> => {
    const snapshot = await getDocs(collection(firestore, VOTER_LINKS_COLLECTION));
    await commitInChunks(snapshot.docs.map(d => ({ type: 'delete', ref: d.ref })));
    return voterLinksDb.ensureForPlayers(players, []);
  },
};

export const votesDb = {
  submitVote: async (playerId: string, voter: Pick<VoterLink, 'playerId' | 'playerName'>, level: number, position: Position): Promise<void> => {
    if (playerId === voter.playerId) throw new Error('Não é possível votar em si mesmo.');
    if (!Number.isInteger(level) || level < 1 || level > 5) throw new Error('Nível inválido.');
    if (!VALID_POSITIONS.includes(position)) throw new Error('Posição inválida.');

    const vote: Omit<Vote, 'id'> = {
      playerId,
      voterId: voter.playerId,
      voterName: voter.playerName,
      level,
      position,
      updatedAt: Date.now(),
    };
    await setDoc(doc(firestore, VOTES_COLLECTION, voteDocId(playerId, voter.playerId)), vote);
  },

  // Só os votos de um votante (a página de votação não precisa baixar os votos de todo mundo).
  getVotesByVoter: async (voterId: string): Promise<Vote[]> => {
    const snapshot = await getDocs(query(collection(firestore, VOTES_COLLECTION), where('voterId', '==', voterId)));
    return snapshot.docs.map(d => ({ ...(d.data() as Omit<Vote, 'id'>), id: d.id }));
  },

  getAllVotes: async (): Promise<Vote[]> => {
    const snapshot = await getDocs(collection(firestore, VOTES_COLLECTION));
    return snapshot.docs.map(d => ({ ...(d.data() as Omit<Vote, 'id'>), id: d.id }));
  },

  // Zera todos os votos (para começar uma nova rodada de levantamento).
  clearAllVotes: async (): Promise<void> => {
    const snapshot = await getDocs(collection(firestore, VOTES_COLLECTION));
    await commitInChunks(snapshot.docs.map(d => ({ type: 'delete', ref: d.ref })));
  },
};

export interface VoteSummary {
  voteCount: number;
  avgLevel: number; // média sem arredondar — arredonde só na hora de exibir/aplicar
  topPosition: Position | null;
}

// Nível a aplicar no cadastro a partir da média (arredondamento comum: 3.4 → 3, 3.5 → 4).
export const levelFromAverage = (avg: number): number => Math.max(1, Math.min(5, Math.round(avg)));

// Quem votou: pelo id do jogador (links pessoais) ou, em votos antigos, pelo nome digitado.
const voterKey = (v: Vote): string => v.voterId ?? `nome:${v.voterName.trim().toLowerCase()}`;

export const countVoters = (votes: Vote[]): number => new Set(votes.map(voterKey)).size;

export const summarizeVotes = (votes: Vote[]): Record<string, VoteSummary> => {
  const byPlayer: Record<string, Vote[]> = {};
  votes.forEach(v => {
    if (v.voterId && v.voterId === v.playerId) return; // autovoto não conta
    (byPlayer[v.playerId] ||= []).push(v);
  });

  const summary: Record<string, VoteSummary> = {};
  Object.entries(byPlayer).forEach(([playerId, playerVotes]) => {
    const avgLevel = playerVotes.reduce((sum, v) => sum + v.level, 0) / playerVotes.length;

    const positionCounts = new Map<Position, number>();
    playerVotes.forEach(v => positionCounts.set(v.position, (positionCounts.get(v.position) || 0) + 1));
    const topPosition = [...positionCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

    summary[playerId] = { voteCount: playerVotes.length, avgLevel, topPosition };
  });

  return summary;
};

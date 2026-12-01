import { Player, Position, Team } from '../types';

const POSITIONS: Position[] = ['Zagueiro', 'Meia', 'Atacante'];

// Elenco determinístico: níveis 1..5 e posições alternadas; os últimos `champions` são campeões fixos.
export const makePlayers = (count: number, champions = 0): Player[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `p${i}`,
    code: String(i + 1).padStart(3, '0'),
    name: `Jogador ${i}`,
    position: POSITIONS[i % 3],
    level: (i % 5) + 1,
    goals: 0,
    redCards: 0,
    isFixedInTeam1: i >= count - champions,
  }));

export const allIds = (teams: Team[]) => teams.flatMap(t => t.players.map(p => p.id));

export const strengthSpread = (teams: Team[]) => {
  const totals = teams.filter(t => t.players.length === 5).map(t => t.players.reduce((s, p) => s + p.level, 0));
  return totals.length ? Math.max(...totals) - Math.min(...totals) : 0;
};

// Fase inicial da pelada (4 times, todos contra todos) e classificação — cálculos puros, sem banco.
import { PeladaMatch } from '../types';

export const INITIAL_PHASE_TEAM_COUNT = 4;

// Sequência oficial de enfrentamentos da fase inicial, pelo número do time (Time 1 = id 1).
export const INITIAL_PHASE_SCHEDULE: [number, number][] = [
  [1, 2],
  [3, 4],
  [1, 3],
  [2, 4],
  [2, 3],
  [1, 4],
];

export const POINTS = { win: 3, draw: 1, loss: 0 } as const;

const toGoals = (n: unknown): number | null => {
  if (n === null || n === undefined || n === '') return null;
  const v = Math.floor(Number(n));
  return Number.isFinite(v) && v >= 0 ? v : null;
};

// Junta a sequência oficial com os placares já salvos (casando pelos times, não pela posição).
export const buildMatches = (saved: PeladaMatch[] | undefined): PeladaMatch[] =>
  INITIAL_PHASE_SCHEDULE.map(([home, away]) => {
    const found = saved?.find(m => m.homeTeamId === home && m.awayTeamId === away);
    return { homeTeamId: home, awayTeamId: away, homeGoals: toGoals(found?.homeGoals), awayGoals: toGoals(found?.awayGoals) };
  });

// Um jogo só conta na tabela com os dois lados do placar preenchidos.
export const isPlayed = (m: PeladaMatch): m is PeladaMatch & { homeGoals: number; awayGoals: number } =>
  m.homeGoals !== null && m.awayGoals !== null;

export interface StandingRow {
  teamId: number;
  name: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDiff: number;
  points: number;
}

const tally = (teams: { id: number; name: string }[], matches: PeladaMatch[]): Map<number, StandingRow> => {
  const rows = new Map<number, StandingRow>(
    teams.map(t => [t.id, { teamId: t.id, name: t.name, played: 0, wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0, goalDiff: 0, points: 0 }])
  );
  matches.filter(isPlayed).forEach(m => {
    const home = rows.get(m.homeTeamId);
    const away = rows.get(m.awayTeamId);
    if (!home || !away) return;
    const apply = (row: StandingRow, scored: number, conceded: number) => {
      row.played++;
      row.goalsFor += scored;
      row.goalsAgainst += conceded;
      row.goalDiff = row.goalsFor - row.goalsAgainst;
      if (scored > conceded) { row.wins++; row.points += POINTS.win; }
      else if (scored === conceded) { row.draws++; row.points += POINTS.draw; }
      else { row.losses++; row.points += POINTS.loss; }
    };
    apply(home, m.homeGoals, m.awayGoals);
    apply(away, m.awayGoals, m.homeGoals);
  });
  return rows;
};

/**
 * Classificação: pontos (vitória 3, empate 1, derrota 0); desempate por saldo de gols, depois gols
 * marcados, depois confronto direto (pontos, saldo e gols só nos jogos entre os times empatados)
 * e, se ainda empatar, pelo número do time.
 */
export const computeStandings = (teams: { id: number; name: string }[], matches: PeladaMatch[]): StandingRow[] => {
  const rows = [...tally(teams, matches).values()];
  const main = (a: StandingRow, b: StandingRow) =>
    b.points - a.points || b.goalDiff - a.goalDiff || b.goalsFor - a.goalsFor;
  rows.sort(main);

  // Desfaz empates restantes (mesmos pontos, saldo e gols) com o confronto direto entre os empatados.
  const result: StandingRow[] = [];
  for (let i = 0; i < rows.length; ) {
    let j = i + 1;
    while (j < rows.length && main(rows[i], rows[j]) === 0) j++;
    const group = rows.slice(i, j);
    if (group.length > 1) {
      const ids = new Set(group.map(r => r.teamId));
      const h2h = tally(group.map(r => ({ id: r.teamId, name: r.name })), matches.filter(m => ids.has(m.homeTeamId) && ids.has(m.awayTeamId)));
      group.sort((a, b) => {
        const ha = h2h.get(a.teamId)!;
        const hb = h2h.get(b.teamId)!;
        return main(ha, hb) || a.teamId - b.teamId;
      });
    }
    result.push(...group);
    i = j;
  }
  return result;
};

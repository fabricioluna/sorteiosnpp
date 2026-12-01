import { Player } from '../types';
import { shuffle } from './sorting';

// Sorteio especial: o usuário define quantos times, quantos jogadores e a escala de estrelas (1 a N).
// Não usa posição nem grava nada no ranking.

export const MAX_STARS_LIMIT = 10;

export interface SpecialPlayer {
  id: string;
  name: string;
  code: string; // '---' para convidado fora do cadastro
  stars: number; // 1..maxStars
}

export interface SpecialTeam {
  id: number;
  name: string;
  players: SpecialPlayer[];
  totalStars: number;
}

export const clampStars = (value: number, maxStars: number): number => {
  const v = Number.isFinite(value) ? Math.round(value) : 1;
  return Math.min(Math.max(v, 1), Math.max(1, maxStars));
};

// O cadastro usa 1 a 5 estrelas: converte para a escala escolhida (5 estrelas = máximo).
export const starsFromRegisteredLevel = (level: number, maxStars: number): number =>
  clampStars((level * maxStars) / 5, maxStars);

export const defaultGuestStars = (maxStars: number): number => clampStars(Math.ceil(maxStars / 2), maxStars);

export const toSpecialPlayer = (p: Player, maxStars: number): SpecialPlayer => ({
  id: p.id,
  name: p.name,
  code: p.code,
  stars: starsFromRegisteredLevel(p.level, maxStars),
});

// Tamanho de cada time: divide igualmente e distribui o resto entre times sorteados.
export const specialTeamSizes = (playerCount: number, teamCount: number): number[] => {
  const base = Math.floor(playerCount / teamCount);
  const extra = playerCount % teamCount;
  const sizes = Array.from({ length: teamCount }, () => base);
  shuffle(sizes.map((_, i) => i)).slice(0, extra).forEach(i => { sizes[i]++; });
  return sizes;
};

export interface SpecialDrawConfig {
  playerCount: number;
  teamCount: number;
  maxStars: number;
  goalkeeperCount: number; // 0 = sem sorteio de goleiros
}

export const validateConfig = (c: SpecialDrawConfig): string | null => {
  const isInt = (n: number) => Number.isInteger(n);
  if (!isInt(c.playerCount) || c.playerCount < 2) return 'Informe pelo menos 2 jogadores.';
  if (!isInt(c.teamCount) || c.teamCount < 2) return 'Informe pelo menos 2 times.';
  if (c.teamCount > c.playerCount) return 'Não pode haver mais times do que jogadores.';
  if (!isInt(c.maxStars) || c.maxStars < 1 || c.maxStars > MAX_STARS_LIMIT) return `As estrelas vão de 1 a ${MAX_STARS_LIMIT}.`;
  if (!isInt(c.goalkeeperCount) || c.goalkeeperCount < 0 || c.goalkeeperCount > 30) return 'Quantidade de goleiros inválida.';
  return null;
};

// Soma dos desvios ao quadrado entre o total de cada time e o total "justo" (tamanho × média geral).
const cost = (teams: SpecialTeam[], mean: number): number =>
  teams.reduce((s, t) => s + (t.totalStars - t.players.length * mean) ** 2, 0);

const tryImprove = (teams: SpecialTeam[], mean: number): void => {
  let improved = true;
  while (improved) {
    improved = false;
    for (let a = 0; a < teams.length; a++) {
      for (let b = a + 1; b < teams.length; b++) {
        for (let i = 0; i < teams[a].players.length; i++) {
          for (let j = 0; j < teams[b].players.length; j++) {
            const pa = teams[a].players[i];
            const pb = teams[b].players[j];
            if (pa.stars === pb.stars) continue;
            const before = cost([teams[a], teams[b]], mean);
            teams[a].totalStars += pb.stars - pa.stars;
            teams[b].totalStars += pa.stars - pb.stars;
            if (cost([teams[a], teams[b]], mean) < before - 1e-9) {
              teams[a].players[i] = pb;
              teams[b].players[j] = pa;
              improved = true;
            } else {
              teams[a].totalStars -= pb.stars - pa.stars;
              teams[b].totalStars -= pa.stars - pb.stars;
            }
          }
        }
      }
    }
  }
};

const RESTARTS = 30;

/**
 * Divide os jogadores em `teamCount` times com o mesmo número de jogadores (±1) e a soma de
 * estrelas o mais parecida possível. Vários sorteios aleatórios + trocas, fica com o melhor.
 */
export const drawSpecialTeams = (players: SpecialPlayer[], teamCount: number): SpecialTeam[] => {
  if (teamCount < 1 || players.length < teamCount) throw new Error('Jogadores insuficientes para a quantidade de times.');
  const mean = players.reduce((s, p) => s + p.stars, 0) / players.length;
  let best: SpecialTeam[] | null = null;
  let bestCost = Infinity;

  for (let r = 0; r < RESTARTS; r++) {
    const sizes = specialTeamSizes(players.length, teamCount);
    const teams: SpecialTeam[] = sizes.map((_, i) => ({ id: i + 1, name: `Time ${i + 1}`, players: [], totalStars: 0 }));
    // Mais fortes primeiro (empates em ordem aleatória), cada um vai para o time mais "atrás" da meta.
    const ordered = shuffle(players).sort((a, b) => b.stars - a.stars);
    for (const p of ordered) {
      let target = -1;
      let bestGap = -Infinity;
      teams.forEach((t, i) => {
        if (t.players.length >= sizes[i]) return;
        const gap = sizes[i] * mean - t.totalStars;
        if (gap > bestGap) { bestGap = gap; target = i; }
      });
      teams[target].players.push(p);
      teams[target].totalStars += p.stars;
    }
    tryImprove(teams, mean);
    const c = cost(teams, mean);
    if (c < bestCost - 1e-9) { best = teams; bestCost = c; }
    if (bestCost < 1e-9) break;
  }
  return best!.map(t => ({ ...t, players: shuffle(t.players) }));
};

export interface GoalkeeperDraw {
  order: string[]; // ordem sorteada
  byTeam: string[] | null; // goleiro de cada time (índice = time), só quando a quantidade bate
}

/**
 * Sorteia os goleiros. Se há um goleiro por time, cada time recebe um; se a quantidade for
 * diferente, não há como fazer um por time — o sorteio vira uma ordem (revezamento).
 */
export const drawGoalkeepers = (names: string[], teamCount: number): GoalkeeperDraw => {
  const order = shuffle(names.map(n => n.trim()).filter(Boolean));
  return { order, byTeam: order.length === teamCount ? order : null };
};

export const specialTeamsText = (teams: SpecialTeam[], gk: GoalkeeperDraw | null): string => {
  const lines = ['⚽ *SORTEIO ESPECIAL — O SHOW NÃO PODE PARAR* ⚽', ''];
  teams.forEach((t, i) => {
    lines.push(`*${t.name}* (${t.totalStars}★)`);
    if (gk?.byTeam) lines.push(`🧤 Goleiro: ${gk.byTeam[i]}`);
    t.players.forEach(p => lines.push(`• ${p.name} (${p.stars}★)`));
    lines.push('');
  });
  if (gk && !gk.byTeam && gk.order.length > 0) {
    lines.push('*Ordem dos goleiros*');
    gk.order.forEach((n, i) => lines.push(`${i + 1}º ${n}`));
  }
  return lines.join('\n').trim();
};

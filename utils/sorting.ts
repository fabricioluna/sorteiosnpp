import { Player, Position, Team } from '../types';

export const TEAM_SIZE = 5;
export const CHAMPION_TEAM_NAME = 'Time 1 (Atual Campeão)';

/**
 * Fisher-Yates: embaralhamento uniforme. Usa crypto quando disponível (sorteio menos previsível).
 */
const randomInt = (maxExclusive: number): number => {
  if (globalThis.crypto?.getRandomValues) {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    return buf[0] % maxExclusive;
  }
  return Math.floor(Math.random() * maxExclusive);
};

export const shuffle = <T>(array: T[]): T[] => {
  const result = [...array];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};

const createTeams = (count: number): Team[] =>
  Array.from({ length: Math.max(1, count) }, (_, i) => ({ id: i + 1, name: `Time ${i + 1}`, players: [], totalLevel: 0 }));

// Quantidade de times para N jogadores (5 por time). Antes era fixo em 4 e, com mais de 20
// jogadores, os excedentes desapareciam do resultado sem aviso.
export const teamCountFor = (playerCount: number): number => Math.max(1, Math.ceil(playerCount / TEAM_SIZE));

const placeChampions = (teams: Team[], fixedPlayers: Player[]) => {
  if (fixedPlayers.length === 0) return;
  teams[0].players = [...fixedPlayers];
  teams[0].totalLevel = fixedPlayers.reduce((sum, p) => sum + p.level, 0);
  teams[0].name = CHAMPION_TEAM_NAME;
};

// Ordem fixa de desempate por posição, para o ranking ser sempre o mesmo dado o mesmo grupo de jogadores.
const POSITION_TIEBREAK_ORDER: Record<Position, number> = {
  'Zagueiro': 0,
  'Meia': 1,
  'Atacante': 2,
  'Não definida': 3,
};

/**
 * Reclassifica um grupo de jogadores em "níveis de sorteio" (1 a 5), em blocos de tamanho igual.
 * Não altera o nível cadastrado (`level`) — só define `drawLevel`/`suggestedDrawLevel`, usados
 * apenas nesse sorteio. O grupo precisa ter um tamanho múltiplo de 5 (ex: 20 jogadores -> 5 blocos de 4).
 *
 * `historicalAdjustments` (opcional) é um ajuste já pronto para somar ao nível cadastrado na hora
 * de ordenar — ver utils/peladas.ts#getDrawAdjustment para como ele é calculado e limitado a ±1.
 */
export const recommendDrawLevels = (
  players: Player[],
  historicalAdjustments: Record<string, number> = {}
): Player[] => {
  const groupSize = players.length / 5;
  if (!Number.isInteger(groupSize) || groupSize <= 0) {
    throw new Error('A quantidade de jogadores precisa ser múltipla de 5 para recomendar os grupos de sorteio.');
  }

  const adjustedLevel = (p: Player) => p.level + (historicalAdjustments[p.id] ?? 0);

  const ranked = [...players].sort((a, b) => {
    const diff = adjustedLevel(b) - adjustedLevel(a);
    if (diff !== 0) return diff;
    const posDiff = POSITION_TIEBREAK_ORDER[a.position] - POSITION_TIEBREAK_ORDER[b.position];
    if (posDiff !== 0) return posDiff;
    return a.name.localeCompare(b.name);
  });

  return ranked.map((player, idx) => {
    const drawLevel = 5 - Math.floor(idx / groupSize);
    return { ...player, drawLevel, suggestedDrawLevel: drawLevel };
  });
};

/**
 * Tamanho de cada time: o máximo possível de times completos (5) e, se sobrar, um último incompleto.
 * O Time 1 recebe os campeões fixos e é completado com jogadores do sorteio até 5.
 */
export const targetTeamSizes = (playerCount: number, fixedCount: number): number[] => {
  const sizes: number[] = [];
  let remaining = playerCount;
  if (fixedCount > 0) {
    const first = Math.max(fixedCount, Math.min(TEAM_SIZE, remaining));
    sizes.push(first);
    remaining -= first;
  }
  while (remaining > 0) {
    const size = Math.min(TEAM_SIZE, remaining);
    sizes.push(size);
    remaining -= size;
  }
  return sizes.length > 0 ? sizes : [0];
};

const POSITIONS_TO_SPREAD: Position[] = ['Zagueiro', 'Meia', 'Atacante'];

// Pesos da "nota" de uma distribuição (quanto menor, melhor). A ordem de importância é:
// 1) força igual entre os times completos; 2) pelo menos 1 zagueiro por time completo;
// 3) posições bem espalhadas; 4) o time incompleto (se houver) com nível médio parecido.
const W_SPREAD = 100; // por ponto de diferença entre o time mais forte e o mais fraco
const W_DEVIATION = 10; // por ponto de distância de cada time até a média (equilibra os do meio)
const W_NO_DEFENDER = 40; // por time completo sem zagueiro
const W_POSITION = 5; // por diferença na quantidade de cada posição entre os times
const W_INCOMPLETE = 20; // por ponto de diferença do time incompleto (escalado para 5 jogadores)

export const distributionCost = (teams: Team[]): number => {
  const full = teams.filter(t => t.players.length >= TEAM_SIZE);
  const partial = teams.filter(t => t.players.length > 0 && t.players.length < TEAM_SIZE);
  let cost = 0;

  if (full.length > 0) {
    const totals = full.map(t => t.totalLevel);
    const max = Math.max(...totals);
    const min = Math.min(...totals);
    const mean = totals.reduce((a, b) => a + b, 0) / totals.length;
    cost += (max - min) * W_SPREAD;
    cost += totals.reduce((s, t) => s + Math.abs(t - mean), 0) * W_DEVIATION;

    const defendersAvailable = teams.reduce((s, t) => s + t.players.filter(p => p.position === 'Zagueiro').length, 0);
    if (defendersAvailable > 0) {
      cost += full.filter(t => !t.players.some(p => p.position === 'Zagueiro')).length * W_NO_DEFENDER;
    }

    for (const pos of POSITIONS_TO_SPREAD) {
      const counts = full.map(t => t.players.filter(p => p.position === pos).length);
      cost += (Math.max(...counts) - Math.min(...counts)) * W_POSITION;
    }

    for (const t of partial) {
      const scaled = (t.totalLevel / t.players.length) * TEAM_SIZE;
      cost += Math.abs(scaled - mean) * W_INCOMPLETE;
    }
  }
  return cost;
};

const RESTARTS = 40;

/**
 * Sorteio padrão (usado quando o grupo não fecha em múltiplo de 5), respeitando os campeões fixos
 * no Time 1. Gera várias distribuições aleatórias, melhora cada uma trocando pares de jogadores
 * entre times enquanto a nota melhorar, e sorteia uma entre as melhores encontradas — assim o
 * resultado é equilibrado mas não sai sempre igual ao clicar em "Refazer Sorteio".
 */
export const balanceTeams = (players: Player[]): Team[] => {
  const fixedPlayers = players.filter(p => p.isFixedInTeam1);
  const poolPlayers = players.filter(p => !p.isFixedInTeam1);
  const sizes = targetTeamSizes(players.length, fixedPlayers.length);

  let bestCost = Infinity;
  let bestOptions: Team[][] = [];

  for (let r = 0; r < RESTARTS; r++) {
    const teams = createTeams(sizes.length);
    placeChampions(teams, fixedPlayers);

    // Preenche as vagas em ordem com o pool embaralhado.
    const pool = shuffle(poolPlayers);
    teams.forEach((team, i) => {
      while (team.players.length < sizes[i] && pool.length > 0) {
        const p = pool.shift()!;
        team.players.push(p);
        team.totalLevel += p.level;
      }
    });

    improveBySwaps(teams);
    const cost = distributionCost(teams);
    if (cost < bestCost - 1e-9) {
      bestCost = cost;
      bestOptions = [teams];
    } else if (Math.abs(cost - bestCost) <= 1e-9) {
      bestOptions.push(teams);
    }
  }

  return bestOptions[randomInt(bestOptions.length)];
};

// Busca local: testa trocar cada par de jogadores (não fixos) de times diferentes e aplica a
// primeira troca que melhora a nota; repete até nenhuma troca ajudar. O tamanho dos times não muda.
const improveBySwaps = (teams: Team[]) => {
  const swap = (a: Team, i: number, b: Team, j: number) => {
    const pa = a.players[i];
    const pb = b.players[j];
    a.players[i] = pb;
    b.players[j] = pa;
    a.totalLevel += pb.level - pa.level;
    b.totalLevel += pa.level - pb.level;
  };

  let current = distributionCost(teams);
  let improved = true;
  let guard = 0;
  while (improved && guard++ < 200) {
    improved = false;
    for (let ta = 0; ta < teams.length && !improved; ta++) {
      for (let tb = ta + 1; tb < teams.length && !improved; tb++) {
        const A = teams[ta];
        const B = teams[tb];
        for (let i = 0; i < A.players.length && !improved; i++) {
          if (A.players[i].isFixedInTeam1) continue;
          for (let j = 0; j < B.players.length && !improved; j++) {
            if (B.players[j].isFixedInTeam1) continue;
            if (A.players[i].level === B.players[j].level && A.players[i].position === B.players[j].position) continue;
            swap(A, i, B, j);
            const next = distributionCost(teams);
            if (next < current - 1e-9) {
              current = next;
              improved = true;
            } else {
              swap(A, i, B, j); // desfaz
            }
          }
        }
      }
    }
  }
};


/**
 * Sorteia os times a partir de grupos de "nível de sorteio" já confirmados (ver recommendDrawLevels).
 * Para cada grupo (mesmo drawLevel), embaralha e distribui 1 jogador para cada time que ainda não tem
 * campeões fixos — garantindo que cada time receba exatamente 1 jogador de cada nível de sorteio.
 * Jogadores fixos (campeões) vão inteiros para o Time 1, fora da lógica de níveis.
 */
export const balanceTeamsByGroups = (players: Player[]): Team[] => {
  const fixedPlayers = players.filter(p => p.isFixedInTeam1);
  const groupedPlayers = players.filter(p => !p.isFixedInTeam1);

  const byDrawLevel = new Map<number, Player[]>();
  groupedPlayers.forEach(p => {
    const level = p.drawLevel ?? 0;
    const list = byDrawLevel.get(level) ?? [];
    list.push(p);
    byDrawLevel.set(level, list);
  });

  // Um time de destino por jogador do maior grupo (normalmente todos os grupos têm o mesmo tamanho).
  const destinationCount = Math.max(1, ...[...byDrawLevel.values()].map(g => g.length));
  const teams = createTeams(destinationCount + (fixedPlayers.length > 0 ? 1 : 0));
  placeChampions(teams, fixedPlayers);
  const destinationTeams = fixedPlayers.length > 0 ? teams.slice(1) : teams;

  [...byDrawLevel.entries()]
    .sort((a, b) => b[0] - a[0])
    .forEach(([, group]) => {
      // `idx % length`: se um grupo vier maior que o número de times, ninguém é descartado.
      shuffle(group).forEach((player, idx) => {
        const team = destinationTeams[idx % destinationTeams.length];
        team.players.push(player);
        team.totalLevel += player.level;
      });
    });

  return teams;
};


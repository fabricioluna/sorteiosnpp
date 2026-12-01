import { SpecialPlayer, SpecialTeam, GoalkeeperDraw, MAX_STARS_LIMIT } from './specialDraw';

// Guarda o sorteio especial no aparelho por 24h (contadas a partir da última alteração), para que
// perder a conexão, fechar a aba ou atualizar a página não obrigue a começar de novo.

export const SPECIAL_STORAGE_KEY = 'snpp_special_draw';
export const SPECIAL_TTL_MS = 24 * 60 * 60 * 1000;

export type SpecialStage = 'setup' | 'review' | 'result';

export interface SpecialDrawSaved {
  savedAt: number;
  stage: SpecialStage;
  playerCountText: string;
  teamCountText: string;
  maxStars: number;
  useGoalkeepers: boolean;
  goalkeeperCountText: string;
  rawText: string;
  players: SpecialPlayer[];
  teams: SpecialTeam[];
  goalkeeperNames: string[];
  goalkeeperDraw: GoalkeeperDraw | null;
}

const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPlayer = (v: unknown): v is SpecialPlayer =>
  typeof v === 'object' && v !== null && isStr((v as SpecialPlayer).id) && isStr((v as SpecialPlayer).name) &&
  isStr((v as SpecialPlayer).code) && isNum((v as SpecialPlayer).stars);
const isTeam = (v: unknown): v is SpecialTeam =>
  typeof v === 'object' && v !== null && isNum((v as SpecialTeam).id) && isStr((v as SpecialTeam).name) &&
  isNum((v as SpecialTeam).totalStars) && Array.isArray((v as SpecialTeam).players) && (v as SpecialTeam).players.every(isPlayer);
const isGoalkeeperDraw = (v: unknown): v is GoalkeeperDraw =>
  typeof v === 'object' && v !== null && Array.isArray((v as GoalkeeperDraw).order) && (v as GoalkeeperDraw).order.every(isStr) &&
  ((v as GoalkeeperDraw).byTeam === null || (Array.isArray((v as GoalkeeperDraw).byTeam) && (v as GoalkeeperDraw).byTeam!.every(isStr)));

const isValid = (v: unknown): v is SpecialDrawSaved => {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as SpecialDrawSaved;
  return (
    isNum(s.savedAt) && ['setup', 'review', 'result'].includes(s.stage) &&
    isStr(s.playerCountText) && isStr(s.teamCountText) && isStr(s.goalkeeperCountText) && isStr(s.rawText) &&
    Number.isInteger(s.maxStars) && s.maxStars >= 1 && s.maxStars <= MAX_STARS_LIMIT && typeof s.useGoalkeepers === 'boolean' &&
    Array.isArray(s.players) && s.players.every(isPlayer) &&
    Array.isArray(s.teams) && s.teams.every(isTeam) &&
    Array.isArray(s.goalkeeperNames) && s.goalkeeperNames.every(isStr) &&
    (s.goalkeeperDraw === null || isGoalkeeperDraw(s.goalkeeperDraw)) &&
    // etapa de resultado sem times não faz sentido
    (s.stage !== 'result' || s.teams.length > 0)
  );
};

const store = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

export const clearSpecialState = (): void => {
  try {
    store()?.removeItem(SPECIAL_STORAGE_KEY);
  } catch {
    // ignora
  }
};

export const saveSpecialState = (state: Omit<SpecialDrawSaved, 'savedAt'>, now = Date.now()): void => {
  try {
    store()?.setItem(SPECIAL_STORAGE_KEY, JSON.stringify({ ...state, savedAt: now }));
  } catch {
    // Modo privado / cota cheia: o app continua funcionando, só não lembra o estado.
  }
};

/** Estado salvo, se existir, estiver íntegro e tiver menos de 24h. Dado vencido ou corrompido é apagado. */
export const loadSpecialState = (now = Date.now()): SpecialDrawSaved | null => {
  try {
    const raw = store()?.getItem(SPECIAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (isValid(parsed) && now - parsed.savedAt >= 0 && now - parsed.savedAt < SPECIAL_TTL_MS) return parsed;
  } catch {
    // cai na limpeza abaixo
  }
  clearSpecialState();
  return null;
};

export const hasSavedSpecialState = (): boolean => loadSpecialState() !== null;

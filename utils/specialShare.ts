import { SpecialTeam, GoalkeeperDraw, MAX_STARS_LIMIT } from './specialDraw';

// Link de conferência do sorteio especial: o resultado vai DENTRO do link (depois do #), compactado.
// Não usa banco de dados — quem abre o link vê exatamente o sorteio de quem o gerou, e o link
// continua valendo para sempre. Para mudar o resultado é preciso gerar outro link.

export interface SharedDraw {
  createdAt: number;
  maxStars: number;
  teams: { name: string; goalkeeper?: string; players: { name: string; stars: number }[] }[];
  goalkeeperOrder?: string[]; // só quando os goleiros foram sorteados em ordem (quantidade ≠ times)
}

const MAX_NAME = 60;
const MAX_TEAMS = 30;
const MAX_PLAYERS = 200;
const MAX_PAYLOAD_CHARS = 20000;

export const toSharedDraw = (teams: SpecialTeam[], gk: GoalkeeperDraw | null, maxStars: number, createdAt = Date.now()): SharedDraw => ({
  createdAt,
  maxStars,
  teams: teams.map((t, i) => ({
    name: t.name,
    ...(gk?.byTeam ? { goalkeeper: gk.byTeam[i] } : {}),
    players: t.players.map(p => ({ name: p.name, stars: p.stars })),
  })),
  ...(gk && !gk.byTeam && gk.order.length > 0 ? { goalkeeperOrder: gk.order } : {}),
});

export const sharedToTeams = (d: SharedDraw): { teams: SpecialTeam[]; goalkeepers: GoalkeeperDraw | null } => {
  const teams = d.teams.map((t, i) => ({
    id: i + 1,
    name: t.name,
    players: t.players.map((p, j) => ({ id: `${i}-${j}`, name: p.name, code: '---', stars: p.stars })),
    totalStars: t.players.reduce((s, p) => s + p.stars, 0),
  }));
  let goalkeepers: GoalkeeperDraw | null = null;
  if (d.teams.some(t => t.goalkeeper)) {
    const byTeam = d.teams.map(t => t.goalkeeper ?? '');
    goalkeepers = { order: byTeam, byTeam };
  } else if (d.goalkeeperOrder) {
    goalkeepers = { order: d.goalkeeperOrder, byTeam: null };
  }
  return { teams, goalkeepers };
};

// ---- codificação (JSON -> deflate -> base64url) ----

const toBase64Url = (bytes: Uint8Array): string => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromBase64Url = (s: string): Uint8Array => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
};

const pipe = async (data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> =>
  new Uint8Array(await new Response(new Blob([data as BlobPart]).stream().pipeThrough(stream)).arrayBuffer());

const hasCompression = typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';

// 'z' = compactado, 'j' = JSON puro (navegadores sem CompressionStream).
export const encodeSharedDraw = async (d: SharedDraw): Promise<string> => {
  const raw = new TextEncoder().encode(JSON.stringify(d));
  if (!hasCompression) return 'j' + toBase64Url(raw);
  return 'z' + toBase64Url(await pipe(raw, new CompressionStream('deflate-raw')));
};

const cleanName = (v: unknown): string | null =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= MAX_NAME ? v.trim() : null;

const validate = (v: unknown): SharedDraw | null => {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.createdAt !== 'number' || !Number.isFinite(o.createdAt)) return null;
  if (!Number.isInteger(o.maxStars) || (o.maxStars as number) < 1 || (o.maxStars as number) > MAX_STARS_LIMIT) return null;
  if (!Array.isArray(o.teams) || o.teams.length === 0 || o.teams.length > MAX_TEAMS) return null;
  const maxStars = o.maxStars as number;

  let total = 0;
  const teams: SharedDraw['teams'] = [];
  for (const t of o.teams) {
    if (typeof t !== 'object' || t === null || !Array.isArray((t as { players?: unknown }).players)) return null;
    const name = cleanName((t as { name?: unknown }).name);
    if (!name) return null;
    const gkRaw = (t as { goalkeeper?: unknown }).goalkeeper;
    const goalkeeper = gkRaw === undefined ? undefined : cleanName(gkRaw);
    if (goalkeeper === null) return null;
    const players: { name: string; stars: number }[] = [];
    for (const p of (t as { players: unknown[] }).players) {
      const pn = cleanName((p as { name?: unknown } | null)?.name);
      const stars = (p as { stars?: unknown } | null)?.stars;
      if (!pn || !Number.isInteger(stars) || (stars as number) < 1 || (stars as number) > maxStars) return null;
      players.push({ name: pn, stars: stars as number });
    }
    total += players.length;
    if (total > MAX_PLAYERS) return null;
    teams.push({ name, ...(goalkeeper ? { goalkeeper } : {}), players });
  }

  let goalkeeperOrder: string[] | undefined;
  if (o.goalkeeperOrder !== undefined) {
    if (!Array.isArray(o.goalkeeperOrder) || o.goalkeeperOrder.length > 60) return null;
    goalkeeperOrder = [];
    for (const g of o.goalkeeperOrder) {
      const n = cleanName(g);
      if (!n) return null;
      goalkeeperOrder.push(n);
    }
  }
  return { createdAt: o.createdAt, maxStars, teams, ...(goalkeeperOrder ? { goalkeeperOrder } : {}) };
};

/** Lê o texto depois do # do link. Retorna null se estiver truncado, corrompido ou não for deste app. */
export const decodeSharedDraw = async (payload: string): Promise<SharedDraw | null> => {
  try {
    if (payload.length < 2 || payload.length > MAX_PAYLOAD_CHARS || !/^[zj][A-Za-z0-9_-]+$/.test(payload)) return null;
    const bytes = fromBase64Url(payload.slice(1));
    const raw = payload[0] === 'z' ? await pipe(bytes, new DecompressionStream('deflate-raw')) : bytes;
    return validate(JSON.parse(new TextDecoder().decode(raw)));
  } catch {
    return null;
  }
};

export const SHARE_VIEW = 'confira';

export const shareUrlFor = (payload: string, base = `${window.location.origin}${window.location.pathname}`): string =>
  `${base}?view=${SHARE_VIEW}#d=${payload}`;

export const payloadFromHash = (hash: string): string => {
  const m = /^#d=([A-Za-z0-9_-]+)$/.exec(hash);
  return m ? m[1] : '';
};

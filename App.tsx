import React, { useState, useEffect, useMemo, useCallback, lazy, Suspense } from 'react';
import { AppStep, Pelada, PeladaMatch, Player, Position, Team } from './types';
import { balanceTeams, balanceTeamsByGroups, recommendDrawLevels, CHAMPION_TEAM_NAME, TEAM_SIZE, teamCountFor } from './utils/sorting';
import { db } from './utils/database';
import { peladasDb, getDrawAdjustment } from './utils/peladas';
import { findInRoster } from './utils/roster';
import { INITIAL_PHASE_TEAM_COUNT } from './utils/matches';
import { hasSavedSpecialState } from './utils/specialStorage';
import { SHARE_VIEW } from './utils/specialShare';
import { parseConvocationList, ParsedConvocationLine } from './utils/whatsappParser';
import { POSITIONS, getLevelColor, todayLocal, formatDate, errorMessage, copyToClipboard } from './utils/format';
import { checkAdminPassword, isAdminSession } from './utils/auth';
import StarRating from './components/StarRating';
import PlayerSelectionModal from './components/PlayerSelectionModal';
import QuickRegisterRow from './components/QuickRegisterRow';

// Telas secundárias carregadas sob demanda: quem só abre o sorteio (ou só o ranking) não baixa o resto.
const AdminPanel = lazy(() => import('./components/AdminPanel'));
const RankingPage = lazy(() => import('./components/RankingPage'));
const SpecialDraw = lazy(() => import('./components/SpecialDraw'));
const SpecialDrawView = lazy(() => import('./components/SpecialDrawView'));
const PeladaEditor = lazy(() => import('./components/PeladaEditor'));
const MatchSchedule = lazy(() => import('./components/MatchSchedule'));

const logoSnpp = '/logosnpp.webp';
const MAX_CHAMPIONS = TEAM_SIZE;
const MAX_LIST_SIZE = 20;

const VIEW_PARAM = new URLSearchParams(window.location.search).get('view');

// Linha da pré-visualização da convocação colada (ver etapa 'preview'): estende o resultado
// puro do parser com a correspondência encontrada no cadastro e a marcação de campeão.
interface PreviewRow extends ParsedConvocationLine {
  matchedName: string | null;
  isChampion: boolean;
}

// --- PERSISTÊNCIA LOCAL ---
// Lida de forma síncrona na criação do estado (sem "piscar" a tela inicial) e tolerante a dados
// corrompidos: antes, um JSON inválido no localStorage derrubava o app com tela branca permanente.
const STORAGE_KEYS = {
  players: 'snpp_players',
  step: 'snpp_step',
  teams: 'snpp_teams',
  matchDate: 'snpp_match_date',
  drawGroups: 'snpp_draw_groups',
  rawText: 'snpp_raw_text',
  confirmedDate: 'snpp_confirmed_date', // data da pelada cujo time do dia já foi confirmado
} as const;

const loadJson = <T,>(key: string, fallback: T, isValid: (v: unknown) => boolean = Array.isArray): T => {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed = JSON.parse(raw);
    return isValid(parsed) ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
};

const VALID_STEPS: AppStep[] = ['input', 'preview', 'classify', 'groups', 'results'];

const loadInitialStep = (players: Player[]): AppStep => {
  const saved = localStorage.getItem(STORAGE_KEYS.step) as AppStep | null;
  // 'preview' depende de dados que não são salvos — volta para a lista colada.
  if (!saved || !VALID_STEPS.includes(saved) || saved === 'preview' || players.length === 0) return 'input';
  return saved;
};

const loadInitialDate = (): string => {
  const saved = localStorage.getItem(STORAGE_KEYS.matchDate);
  return saved && /^\d{4}-\d{2}-\d{2}$/.test(saved) ? saved : todayLocal();
};

const safeSetItem = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Modo privado / cota cheia: o app continua funcionando, só não lembra o estado.
  }
};

// Resolve um nome + código (opcional) contra o cadastro: usa o jogador real do Firestore quando
// encontrado (por código ou, senão, por nome), ou cria um convidado temporário (sem posição
// definida, precisa ser classificado antes do sorteio — ver Regra 0 em handleSortTeams).
const resolvePlayer = (name: string, code: string | null, isChamp: boolean, allDbPlayers: Player[]): Player => {
  const dbPlayer = findInRoster(allDbPlayers, name, code);
  if (dbPlayer) {
    // Mantém o id real do Firestore (não gera um id temporário de sessão) — é ele que
    // as peladas usam pra rastrear estatísticas e histórico desse jogador entre partidas.
    return { ...dbPlayer, isFixedInTeam1: isChamp };
  }

  return {
    id: `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    code: '---',
    name: name.trim(),
    position: 'Não definida' as Position,
    level: isChamp ? 5 : 3,
    redCards: 0,
    goals: 0,
    isFixedInTeam1: isChamp,
  };
};

// Em cada linha, o código do jogador (se houver) é o último token, sem # e sem zeros à esquerda.
const getLineCode = (line: string): number | null => {
  const tokens = line.trim().split(/\s+/);
  const lastToken = tokens[tokens.length - 1];
  return tokens.length > 1 && /^\d+$/.test(lastToken) ? parseInt(lastToken, 10) : null;
};

const countLines = (text: string) => text.split('\n').filter(line => line.trim().length > 0).length;

const TEAM_HEADER_COLORS = ['bg-blue-800', 'bg-orange-600', 'bg-slate-700', 'bg-yellow-600', 'bg-emerald-700', 'bg-purple-700'];

const ScreenFallback = () => (
  <div className="text-center text-slate-500 py-24"><i className="fa-solid fa-spinner fa-spin text-3xl"></i></div>
);

const App: React.FC = () => {
  // A tela do sorteio especial tem endereço próprio (?view=especial): atualizar a página não tira o usuário dela.
  const [currentView, setCurrentView] = useState<'sorteio' | 'admin' | 'especial'>(VIEW_PARAM === 'especial' ? 'especial' : 'sorteio');
  const openView = (view: 'sorteio' | 'especial') => {
    window.history.pushState(null, '', view === 'especial' ? '?view=especial' : window.location.pathname);
    setCurrentView(view);
  };
  useEffect(() => {
    const onPopState = () => setCurrentView(new URLSearchParams(window.location.search).get('view') === 'especial' ? 'especial' : 'sorteio');
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  const [players, setPlayers] = useState<Player[]>(() => loadJson<Player[]>(STORAGE_KEYS.players, []));
  const [step, setStep] = useState<AppStep>(() => loadInitialStep(loadJson<Player[]>(STORAGE_KEYS.players, [])));
  const [teams, setTeams] = useState<Team[]>(() => loadJson<Team[]>(STORAGE_KEYS.teams, []));
  const [drawGroups, setDrawGroups] = useState<Player[]>(() => loadJson<Player[]>(STORAGE_KEYS.drawGroups, []));
  const [matchDate, setMatchDate] = useState(loadInitialDate);
  const [rawText, setRawText] = useState(() => localStorage.getItem(STORAGE_KEYS.rawText) ?? '');

  // Estado da pré-visualização da convocação colada
  const [previewLines, setPreviewLines] = useState<PreviewRow[]>([]);
  const [discardedLines, setDiscardedLines] = useState<string[]>([]);
  // Cadastro lido ao iniciar a convocação — usado para atualizar a correspondência ao editar uma linha.
  const [previewRoster, setPreviewRoster] = useState<Player[]>([]);

  // Ajuste histórico já calculado (playerId -> valor pronto pra somar ao nível, entre -1 e 1) usado
  // na última recomendação de grupos — só para sinalizar na tela quem foi influenciado pelo histórico.
  const [historicalAdjustments, setHistoricalAdjustments] = useState<Record<string, number>>({});

  // Operação assíncrona em andamento: desabilita os botões para evitar clique duplo (que, por
  // exemplo, cadastrava o mesmo convidado duas vezes com códigos diferentes).
  const [busy, setBusy] = useState(false);
  // Aviso sobre a confirmação do time do dia (mostrado na tela de resultado).
  const [draftNotice, setDraftNotice] = useState<{ kind: 'ok' | 'warn' | 'error'; text: string } | null>(null);
  // Data cuja pelada já foi confirmada com os times que estão na tela (sobrevive a atualizar a página).
  // Volta a null a cada novo sorteio: os times mudaram e precisam ser confirmados de novo.
  const [confirmedDate, setConfirmedDate] = useState<string | null>(() => localStorage.getItem(STORAGE_KEYS.confirmedDate));
  const isDayConfirmed = confirmedDate === matchDate;
  // Lançamento de gols e cartões do time do dia (só admin): pelada aberta no editor e senha pedida na tela.
  const [statsPelada, setStatsPelada] = useState<Pelada | null>(null);
  // Senha de admin pedida na tela: para lançar gols/cartões ('stats') ou cadastrar placares ('scores').
  const [authFor, setAuthFor] = useState<'stats' | 'scores' | null>(null);
  const [statsAuthPassword, setStatsAuthPassword] = useState('');
  // Placares da fase inicial (4 times) da pelada confirmada; undefined = ainda não carregados do banco.
  const [dayMatches, setDayMatches] = useState<PeladaMatch[] | undefined>(undefined);
  const [matchesLoaded, setMatchesLoaded] = useState(false);
  const [scoresUnlocked, setScoresUnlocked] = useState(false);

  // --- ESTADOS PARA MODAIS ---
  const [showQuickRegister, setShowQuickRegister] = useState(false);
  const [tempPlayersToRegister, setTempPlayersToRegister] = useState<Player[]>([]);
  const [showUpdateAuth, setShowUpdateAuth] = useState(false);
  const [modifiedPlayers, setModifiedPlayers] = useState<{ current: Player; original: Player }[]>([]);
  const [updateAuthPassword, setUpdateAuthPassword] = useState('');
  const [showPlayerSelector, setShowPlayerSelector] = useState(false);

  // --- PERSISTÊNCIA ---
  useEffect(() => { safeSetItem(STORAGE_KEYS.players, JSON.stringify(players)); }, [players]);
  useEffect(() => { safeSetItem(STORAGE_KEYS.teams, JSON.stringify(teams)); }, [teams]);
  useEffect(() => { safeSetItem(STORAGE_KEYS.drawGroups, JSON.stringify(drawGroups)); }, [drawGroups]);
  useEffect(() => { safeSetItem(STORAGE_KEYS.step, step); }, [step]);
  useEffect(() => { safeSetItem(STORAGE_KEYS.matchDate, matchDate); }, [matchDate]);
  useEffect(() => {
    if (confirmedDate) safeSetItem(STORAGE_KEYS.confirmedDate, confirmedDate);
    else localStorage.removeItem(STORAGE_KEYS.confirmedDate);
  }, [confirmedDate]);
  // A lista colada é salva com um pequeno atraso para não gravar a cada tecla.
  useEffect(() => {
    const t = setTimeout(() => safeSetItem(STORAGE_KEYS.rawText, rawText), 400);
    return () => clearTimeout(t);
  }, [rawText]);

  // Executa uma ação assíncrona com trava anti-clique-duplo e mensagem de erro amigável.
  const runBusy = async (action: () => Promise<void>, failMessage: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (e) {
      console.error(failMessage, e);
      alert(`${failMessage}\n\n${errorMessage(e)}`);
    } finally {
      setBusy(false);
    }
  };

  // --- AUXILIAR ---
  const usedCodes = useMemo(
    () => rawText.split('\n').map(getLineCode).filter((code): code is number => code !== null),
    [rawText]
  );

  // --- LÓGICA DE INSERÇÃO ---
  const handleSelectPlayerFromDb = useCallback((player: Player) => {
    const playerCodeNum = parseInt(player.code, 10);
    setRawText(prev => {
      const prevCodes = prev.split('\n').map(getLineCode);
      if (prevCodes.includes(playerCodeNum)) return prev;
      if (countLines(prev) >= MAX_LIST_SIZE) {
        alert(`A lista já atingiu o limite máximo de ${MAX_LIST_SIZE} atletas.`);
        return prev;
      }
      return `${prev.trim()}\n${player.name} ${playerCodeNum}`.trim();
    });
  }, []);

  const handleRemovePlayerFromList = useCallback((player: Player) => {
    const numCode = parseInt(player.code, 10);
    setRawText(prev => prev.split('\n').filter(line => getLineCode(line) !== numCode).join('\n').trim());
  }, []);

  const closePlayerSelector = useCallback(() => setShowPlayerSelector(false), []);

  const handleGenerateList = () =>
    runBusy(async () => {
      // Parser tolerante ao formato bagunçado do WhatsApp, com uma etapa de
      // pré-visualização (incluindo marcação do time campeão) antes de classificar.
      const { lines, discardedLines: discarded } = parseConvocationList(rawText);
      if (lines.length === 0) {
        alert('Nenhum jogador reconhecido na lista colada.');
        return;
      }
      const allDbPlayers = await db.getAllPlayers();
      setPreviewRoster(allDbPlayers);
      setPreviewLines(lines.map(line => ({
        ...line,
        matchedName: findInRoster(allDbPlayers, line.name, line.code)?.name ?? null,
        isChampion: false,
      })));
      setDiscardedLines(discarded);
      setStep('preview');
    }, 'Não foi possível consultar o cadastro de jogadores.');

  const handleUpdatePreviewLine = (id: string, field: 'name' | 'code', value: string) => {
    setPreviewLines(prev => prev.map(l => {
      if (l.id !== id) return l;
      const next = { ...l, [field]: value };
      return { ...next, matchedName: findInRoster(previewRoster, next.name, next.code.trim() || null)?.name ?? null };
    }));
  };

  // Marca os 5 últimos jogadores da lista como o time campeão (fixos, fora do sorteio) —
  // ajustável manualmente clicando em qualquer linha depois.
  const handleMarkChampions = () => {
    setPreviewLines(prev => prev.map((l, idx) => ({ ...l, isChampion: idx >= prev.length - MAX_CHAMPIONS })));
  };

  const handleTogglePreviewChampion = (id: string) => {
    setPreviewLines(prev => prev.map(l => (l.id === id ? { ...l, isChampion: !l.isChampion } : l)));
  };

  const handleConfirmPreview = () =>
    runBusy(async () => {
      const allDbPlayers = await db.getAllPlayers();
      const finalPlayers = previewLines
        .filter(l => l.name.trim())
        .map(l => resolvePlayer(l.name, l.code.trim() || null, l.isChampion, allDbPlayers));
      setPlayers(finalPlayers);
      setStep('classify');
    }, 'Não foi possível consultar o cadastro de jogadores.');

  const handleUpdatePlayer = (id: string, updates: Partial<Player>) => {
    setPlayers(prev => prev.map(p => (p.id === id ? { ...p, ...updates } : p)));
  };

  // --- SORTEIO: PASSO 0 (Regra 0 — bloquear jogador sem posição/nível definido) ---
  const handleSortTeams = () => {
    const unclassified = players.filter(p => p.position === 'Não definida');
    if (unclassified.length > 0) {
      alert(
        `Defina a posição (e revise o nível) de ${unclassified.length} jogador(es) antes de sortear:\n` +
        `${unclassified.map(p => p.name).join(', ')}\n\n` +
        `Ajuste direto na lista acima.`
      );
      return;
    }

    // --- SORTEIO: PASSO 1 (Verificar Convidados) ---
    const tempPlayers = players.filter(p => p.code === '---');
    if (tempPlayers.length > 0) {
      setTempPlayersToRegister(tempPlayers);
      setShowQuickRegister(true);
    } else {
      checkForModifications();
    }
  };

  // --- SORTEIO: PASSO 2 (Verificar Alterações no Cadastro) ---
  const checkForModifications = () =>
    runBusy(async () => {
      const allDbPlayers = await db.getAllPlayers();
      const byCode = new Map(allDbPlayers.map(p => [p.code, p]));
      const changes: { current: Player; original: Player }[] = [];

      players.forEach(p => {
        if (p.code === '---') return; // convidados
        const original = byCode.get(p.code);
        if (original && (original.level !== p.level || original.position !== p.position)) {
          changes.push({ current: p, original });
        }
      });

      setShowQuickRegister(false);
      if (changes.length > 0) {
        setModifiedPlayers(changes);
        setUpdateAuthPassword('');
        setShowUpdateAuth(true);
      } else {
        await prepareGroups();
      }
    }, 'Não foi possível verificar o cadastro antes do sorteio.');

  // --- SORTEIO: PASSO 3 (Confirmação e Sorteio Final) ---
  const confirmUpdatesAndSort = () =>
    runBusy(async () => {
      if (!isAdminSession() && !(await checkAdminPassword(updateAuthPassword))) {
        alert('Senha administrativa incorreta.');
        return;
      }
      // Todas as alterações num único lote: ou salva tudo, ou nada.
      await db.updatePlayers(modifiedPlayers.map(({ current, original }) => ({
        id: original.id,
        data: { level: current.level, position: current.position },
      })));
      setShowUpdateAuth(false);
      await prepareGroups();
    }, 'Não foi possível salvar as alterações no cadastro.');

  const skipUpdatesAndSort = () => {
    if (confirm('Atenção: As alterações feitas NÃO serão salvas no cadastro para a próxima pelada. Deseja continuar apenas com o sorteio?')) {
      setShowUpdateAuth(false);
      runBusy(prepareGroups, 'Não foi possível preparar o sorteio.');
    }
  };

  // --- SORTEIO: PASSO 4 (Recomendar grupos de nível de sorteio) ---
  // Jogadores fixos (campeões) ficam fora da reclassificação — eles já têm time definido.
  // Só é possível recomendar grupos quando a quantidade de jogadores "livres" é múltiplo de 5;
  // caso contrário (grupo do dia incompleto), cai de volta no sorteio antigo por soma de nível.
  const prepareGroups = async () => {
    const groupablePlayers = players.filter(p => !p.isFixedInTeam1);
    if (groupablePlayers.length % 5 !== 0 || groupablePlayers.length === 0) {
      setDrawGroups([]);
      finalSort([]);
      return;
    }

    // O histórico só refina a recomendação; se não carregar (ex: sem internet), segue sem ele.
    const adjustments: Record<string, number> = {};
    try {
      const biasByPlayer = await peladasDb.computeHistoricalBias(groupablePlayers.map(p => p.id));
      Object.entries(biasByPlayer).forEach(([playerId, bias]) => {
        const adjustment = getDrawAdjustment(bias);
        if (adjustment !== 0) adjustments[playerId] = adjustment;
      });
    } catch (e) {
      console.warn('Histórico de peladas indisponível; recomendando grupos só pelo cadastro.', e);
    }

    setHistoricalAdjustments(adjustments);
    setDrawGroups(recommendDrawLevels(groupablePlayers, adjustments));
    setStep('groups');
  };

  const finalSort = (groups: Player[]) => {
    const fixedPlayers = players.filter(p => p.isFixedInTeam1);
    const result = groups.length > 0 ? balanceTeamsByGroups([...fixedPlayers, ...groups]) : balanceTeams(players);
    setTeams(result);
    setStep('results');
    setShowQuickRegister(false);
    // Nada é gravado no histórico até o usuário confirmar o time do dia (sorteios de teste não contam).
    setConfirmedDate(null);
    setDraftNotice(null);
    setAuthFor(null);
    setDayMatches(undefined);
    setMatchesLoaded(false);
    setScoresUnlocked(false);
  };

  const handleRedoSort = () => {
    if (isDayConfirmed && !confirm('O time do dia já foi confirmado. Refazer o sorteio exige confirmar os novos times de novo (eles substituem os anteriores no histórico). Continuar?')) return;
    finalSort(drawGroups);
  };

  // Confirma o time do dia: grava a pelada (pendente) — os jogadores escalados ganham presença no
  // ranking e o admin pode lançar gols e cartões. Confirmar de novo na mesma data substitui os times.
  const handleConfirmDay = () =>
    runBusy(async () => {
      const saved = await peladasDb.saveDraft(matchDate, teams);
      if (!saved) {
        setDraftNotice({ kind: 'warn', text: `A pelada de ${formatDate(matchDate)} já tem resultado lançado — estes times não foram salvos. Confira a data do jogo ou corrija a pelada no Admin.` });
        return;
      }
      const guests = teams.flatMap(t => t.players).filter(p => p.code === '---').length;
      setConfirmedDate(matchDate);
      setDayMatches(undefined); // pelada recém-gravada: ainda sem placares
      setMatchesLoaded(true);
      setDraftNotice({
        kind: 'ok',
        text: `Time do dia de ${formatDate(matchDate)} confirmado! Presença registrada para os jogadores escalados.` +
          (guests > 0 ? ` ${guests} convidado(s) sem cadastro não contam presença nem estatísticas.` : ''),
      });
    }, 'Não foi possível confirmar o time do dia.');

  const openStatsEditor = async () => {
    const pelada = await peladasDb.get(matchDate);
    if (!pelada) throw new Error(`A pelada de ${formatDate(matchDate)} não foi encontrada. Confirme o time do dia de novo.`);
    setAuthFor(null);
    setStatsPelada(pelada);
  };

  const handleOpenStats = () => {
    if (isAdminSession()) {
      runBusy(openStatsEditor, 'Não foi possível abrir a pelada.');
    } else {
      setStatsAuthPassword('');
      setAuthFor('stats');
    }
  };

  const handleRequestScores = () => {
    if (isAdminSession()) {
      setScoresUnlocked(true);
    } else {
      setStatsAuthPassword('');
      setAuthFor('scores');
    }
  };

  const handleStatsAuth = () =>
    runBusy(async () => {
      if (!(await checkAdminPassword(statsAuthPassword))) {
        alert('Senha administrativa incorreta.');
        return;
      }
      if (authFor === 'scores') {
        setAuthFor(null);
        setScoresUnlocked(true);
      } else {
        await openStatsEditor();
      }
    }, 'Não foi possível abrir a pelada.');

  const handleSaveMatches = async (matches: PeladaMatch[]) => {
    await peladasDb.saveMatches(matchDate, matches);
    setDayMatches(matches);
  };

  const hasInitialPhase = teams.filter(t => t.players.length > 0).length === INITIAL_PHASE_TEAM_COUNT;

  // Ao reabrir a página com o time do dia já confirmado, busca os placares já salvos.
  useEffect(() => {
    if (step !== 'results' || !isDayConfirmed || matchesLoaded || !hasInitialPhase) return;
    setMatchesLoaded(true);
    peladasDb
      .get(matchDate)
      .then(p => setDayMatches(p?.matches))
      .catch(e => console.warn('Não foi possível carregar os placares da pelada.', e));
  }, [step, isDayConfirmed, matchesLoaded, hasInitialPhase, matchDate]);

  // Funções Auxiliares de Cadastro
  const handleUpdateTempPlayer = useCallback(<K extends keyof Player>(id: string, field: K, value: Player[K]) => {
    setTempPlayersToRegister(prev => prev.map(p => (p.id === id ? { ...p, [field]: value } : p)));
    setPlayers(prev => prev.map(p => (p.id === id ? { ...p, [field]: value } : p)));
  }, []);

  // Cadastra convidados em sequência (o código de cada um depende do anterior), lendo o cadastro
  // uma única vez em vez de uma vez por jogador.
  const registerTempPlayers = async (toRegister: Player[]) => {
    const roster = await db.getAllPlayers();
    const created = new Map<string, Player>();
    for (const p of toRegister) {
      const newDbPlayer = await db.addPlayer({ name: p.name, position: p.position, level: p.level }, roster);
      roster.push(newDbPlayer);
      created.set(p.id, newDbPlayer);
    }
    // Usa o id real gerado pelo Firestore (não o id temporário da sessão) — é ele que
    // as estatísticas da pelada (peladasDb) usam pra rastrear o jogador depois.
    setPlayers(prev => prev.map(p => (created.has(p.id) ? { ...created.get(p.id)!, isFixedInTeam1: p.isFixedInTeam1 } : p)));
    setTempPlayersToRegister(prev => prev.filter(p => !created.has(p.id)));
  };

  const handleQuickSaveOne = (tempId: string) => {
    const player = tempPlayersToRegister.find(p => p.id === tempId);
    if (!player || !player.name.trim()) return;
    runBusy(() => registerTempPlayers([player]), 'Não foi possível cadastrar o jogador.');
  };

  const handleSaveAll = () => {
    if (tempPlayersToRegister.some(p => !p.name.trim())) {
      alert('Preencha o nome de todos os jogadores antes de salvar.');
      return;
    }
    runBusy(() => registerTempPlayers(tempPlayersToRegister), 'Não foi possível cadastrar os jogadores.');
  };

  const handleReset = () => {
    if (confirm('Limpar tudo?')) {
      setStep('input');
      setPlayers([]);
      setTeams([]);
      setDrawGroups([]);
      setPreviewLines([]);
      setDiscardedLines([]);
      setDraftNotice(null);
      setConfirmedDate(null);
      setStatsPelada(null);
      setAuthFor(null);
      setDayMatches(undefined);
      setMatchesLoaded(false);
      setScoresUnlocked(false);
      setRawText('');
      Object.values(STORAGE_KEYS).filter(k => k !== STORAGE_KEYS.matchDate).forEach(k => localStorage.removeItem(k));
    }
  };

  const handleCopyTeams = async () => {
    const text = teams.filter(t => t.players.length > 0).map(t => {
      const playerList = t.players.map(p => {
        const codeStr = p.code !== '---' ? ` #${p.code}` : '';
        const levelStr = p.drawLevel !== undefined && p.drawLevel !== p.level
          ? ` (nível ${p.level}→${p.drawLevel})`
          : ` (nível ${p.level})`;
        return `• ${p.name}${codeStr}${levelStr}`;
      }).join('\n');
      const forceInfo = t.players.length === TEAM_SIZE ? `(Força: ${t.totalLevel})` : '(Incompleto)';
      return `*${t.name}* ${forceInfo}\n${playerList}`;
    }).join('\n\n');
    const ok = await copyToClipboard(`⚽ *O SHOW NÃO PODE PARAR* ⚽\n📅 Data: ${formatDate(matchDate)}\n\n${text}`);
    alert(ok ? 'Copiado!' : 'Não foi possível copiar automaticamente. Selecione o texto manualmente.');
  };

  const handleMoveToDrawGroup = (playerId: string, newDrawLevel: number) => {
    setDrawGroups(prev => prev.map(p => (p.id === playerId ? { ...p, drawLevel: newDrawLevel } : p)));
  };

  // --- VALORES DERIVADOS ---
  const expectedDrawGroupSize = drawGroups.length / 5;
  const drawLevelGroups = useMemo(
    () => [5, 4, 3, 2, 1].map(level => ({ level, players: drawGroups.filter(p => p.drawLevel === level) })),
    [drawGroups]
  );
  const isDrawGroupsBalanced = drawLevelGroups.every(g => g.players.length === expectedDrawGroupSize);
  const championsForGroupsScreen = players.filter(p => p.isFixedInTeam1);

  // Códigos repetidos entre as linhas da pré-visualização (só entre quem tem código preenchido) —
  // comparados sem zeros à esquerda ("7" e "007" são o mesmo jogador). Bloqueia o avanço.
  const duplicateCodes = useMemo(() => {
    const counts = new Map<string, number>();
    previewLines.forEach(l => {
      const c = l.code.trim();
      if (!c) return;
      const key = /^\d+$/.test(c) ? String(parseInt(c, 10)) : c;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
    return new Set([...counts.entries()].filter(([, n]) => n > 1).map(([c]) => c));
  }, [previewLines]);
  const isDuplicateCode = (code: string) => {
    const c = code.trim();
    return c !== '' && duplicateCodes.has(/^\d+$/.test(c) ? String(parseInt(c, 10)) : c);
  };
  const previewChampionCount = previewLines.filter(l => l.isChampion).length;
  const tooManyChampions = previewChampionCount > MAX_CHAMPIONS;
  const previewTeamCount = teamCountFor(previewLines.length);

  // Regra 0: jogador sem posição definida não pode ser convocado.
  const unclassifiedPlayers = players.filter(p => p.position === 'Não definida');

  // Regra 0.1: só ativa o balanceamento por níveis quando o grupo "livre" (fora dos campeões fixos)
  // fecha em múltiplo de 5 — senão mantém o algoritmo guloso padrão.
  const groupableCount = players.filter(p => !p.isFixedInTeam1).length;
  const isLevelBalancingActive = groupableCount > 0 && groupableCount % 5 === 0;

  // Agrupa a Conferência por nível técnico (5 -> 1), pra facilitar visualizar quem está em cada nível
  // antes mesmo de chegar na tela de grupos de sorteio. Reagrupa em tempo real conforme o nível é editado.
  const classifyLevelGroups = useMemo(
    () => [5, 4, 3, 2, 1].map(level => ({ level, players: players.filter(p => p.level === level) })),
    [players]
  );

  const positions = POSITIONS;

  if (VIEW_PARAM === 'ranking' || VIEW_PARAM === SHARE_VIEW || currentView === 'admin' || currentView === 'especial') {
    const isAdmin = VIEW_PARAM !== 'ranking' && VIEW_PARAM !== SHARE_VIEW;
    return (
      <div className="min-h-screen bg-[#020617] text-gray-100 font-inter p-4">
        <div className={`${isAdmin ? 'max-w-4xl' : 'max-w-2xl'} mx-auto`}>
          <Suspense fallback={<ScreenFallback />}>
            {VIEW_PARAM === 'ranking' ? <RankingPage /> : VIEW_PARAM === SHARE_VIEW ? <SpecialDrawView /> : currentView === 'especial' ? <SpecialDraw onBack={() => openView('sorteio')} /> : <AdminPanel onBack={() => setCurrentView('sorteio')} />}
          </Suspense>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col items-center pb-12 bg-[#020617] text-gray-100 selection:bg-orange-500 selection:text-white font-inter">
      
      {/* MODAL DE SELEÇÃO DE JOGADORES */}
      {showPlayerSelector && (
        <PlayerSelectionModal
          onClose={closePlayerSelector}
          onSelect={handleSelectPlayerFromDb}
          onRemove={handleRemovePlayerFromList}
          usedCodes={usedCodes}
        />
      )}

      {/* MODAL DE AUTENTICAÇÃO DE ATUALIZAÇÃO (NOVO) */}
      {showUpdateAuth && (
        <div className="fixed inset-0 bg-black/90 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
          <div className="bg-slate-900 border-2 border-red-500/50 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
            <div className="bg-red-900/20 p-4 border-b border-red-900/30 flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-red-500/20 flex items-center justify-center text-red-500">
                <i className="fa-solid fa-triangle-exclamation text-xl"></i>
              </div>
              <div>
                <h3 className="font-bold text-white text-lg">Alterações Detectadas</h3>
                <p className="text-xs text-red-300">Dados do cadastro foram modificados.</p>
              </div>
            </div>

            <div className="p-4 max-h-[40vh] overflow-y-auto custom-scrollbar">
              <p className="text-slate-400 text-sm mb-3">
                Os seguintes atletas tiveram nível ou posição alterados na lista. Deseja <strong>atualizar o cadastro oficial</strong>?
              </p>
              <div className="space-y-2">
                {modifiedPlayers.map(({ current, original }) => (
                  <div key={original.id}className="bg-slate-950 p-3 rounded-lg border border-slate-800 text-sm">
                    <div className="font-bold text-white mb-1 flex justify-between">
                      {current.name} <span className="text-slate-500">#{current.code}</span>
                    </div>
                    <div className="flex gap-2 text-xs">
                      {original.position !== current.position && (
                        <span className="bg-slate-800 px-2 py-1 rounded text-slate-300">
                          {original.position} <i className="fa-solid fa-arrow-right text-orange-500 mx-1"></i> <b className="text-white">{current.position}</b>
                        </span>
                      )}
                      {original.level !== current.level && (
                        <span className="bg-slate-800 px-2 py-1 rounded text-slate-300">
                          Nível {original.level} <i className="fa-solid fa-arrow-right text-orange-500 mx-1"></i> <b className="text-white">{current.level}</b>
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="p-4 bg-slate-950 border-t border-slate-800">
              {!isAdminSession() && (
                <>
                  <label className="text-xs font-bold text-slate-500 uppercase block mb-2">Senha de Administrador</label>
                  <input
                    type="password"
                    autoFocus
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl p-3 text-white focus:border-red-500 outline-none mb-4"
                    placeholder="Digite a senha..."
                    value={updateAuthPassword}
                    onChange={(e) => setUpdateAuthPassword(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && confirmUpdatesAndSort()}
                  />
                </>
              )}
              <div className="flex flex-col gap-2">
                <button
                  onClick={confirmUpdatesAndSort}
                  disabled={busy}
                  className="w-full py-3 bg-red-600 hover:bg-red-500 disabled:opacity-60 text-white font-bold rounded-xl transition-colors shadow-lg"
                >
                  {busy ? <><i className="fa-solid fa-spinner fa-spin mr-2"></i>Salvando...</> : 'Confirmar Atualização e Sortear'}
                </button>
                <button
                  onClick={skipUpdatesAndSort}
                  disabled={busy}
                  className="w-full py-3 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl transition-colors text-xs"
                >
                  Ignorar (Sortear sem salvar no banco)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE CADASTRO RÁPIDO (Mantido) */}
      {showQuickRegister && (
        <div className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl">
            <div className="p-6 border-b border-slate-800 bg-slate-950 rounded-t-2xl">
              <div className="flex justify-between items-start">
                <div>
                  <h2 className="text-xl font-black text-white flex items-center gap-2">
                    <i className="fa-solid fa-user-plus text-orange-500"></i>
                    Novos Jogadores ({tempPlayersToRegister.length})
                  </h2>
                  <p className="text-slate-400 text-sm mt-1">Cadastro obrigatório antes de sortear — todo convidado precisa de um número, mesmo quem só vem uma vez.</p>
                </div>
                {tempPlayersToRegister.length > 1 && (
                  <button onClick={handleSaveAll} disabled={busy} className="bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-bold py-2 px-4 rounded-xl shadow-lg flex items-center gap-2 text-sm transition-all">
                    <i className="fa-solid fa-save"></i> Salvar Todos
                  </button>
                )}
              </div>
            </div>
            <div className="p-6 overflow-y-auto custom-scrollbar flex-1">
              {tempPlayersToRegister.length === 0 ? (
                <div className="text-center py-8 text-green-400 font-bold flex flex-col items-center gap-2"><i className="fa-solid fa-check-circle text-4xl"></i><p>Todos os jogadores foram processados!</p></div>
              ) : (
                <div className="space-y-4">
                  {tempPlayersToRegister.map(p => (
                    <QuickRegisterRow key={p.id} player={p} disabled={busy} onUpdate={handleUpdateTempPlayer} onSave={() => handleQuickSaveOne(p.id)} />
                  ))}
                </div>
              )}
            </div>
            <div className="p-6 border-t border-slate-800 bg-slate-950 rounded-b-2xl flex justify-between gap-4">
              {tempPlayersToRegister.length === 0 ? (
                <button onClick={() => checkForModifications()} disabled={busy} className="flex-1 py-3 bg-green-600 hover:bg-green-700 disabled:opacity-60 text-white font-bold rounded-xl shadow-lg transition-colors animate-pulse">{busy ? <i className="fa-solid fa-spinner fa-spin"></i> : 'Concluir e Sortear'}</button>
              ) : (
                <p className="flex-1 text-center text-xs text-slate-500 py-3">
                  <i className="fa-solid fa-lock mr-1.5"></i>
                  Cadastre {tempPlayersToRegister.length === 1 ? 'o jogador acima' : 'todos os jogadores acima'} para liberar o sorteio.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <header className="w-full py-8 flex flex-col items-center justify-center space-y-4 relative">
        <div className="absolute top-4 right-4 flex items-center gap-2 z-50">
          <a href="?view=ranking" className="bg-slate-800 hover:bg-yellow-600 text-yellow-500 hover:text-white transition-all px-3 py-2 rounded-lg flex items-center gap-2 border border-slate-700 shadow-lg">
            <span className="text-xs font-bold uppercase tracking-widest">Ranking</span><i className="fa-solid fa-trophy"></i>
          </a>
          <button onClick={() => setCurrentView('admin')} className="bg-slate-800 hover:bg-orange-600 text-orange-500 hover:text-white transition-all px-3 py-2 rounded-lg flex items-center gap-2 border border-slate-700 shadow-lg">
            <span className="text-xs font-bold uppercase tracking-widest">Admin</span><i className="fa-solid fa-gear"></i>
          </button>
        </div>
        <div className="w-32 h-32 md:w-40 md:h-40 relative drop-shadow-2xl hover:scale-105 transition-transform duration-300">
          <img src={logoSnpp} alt="Brasão SNPP" width={160} height={160} decoding="async" className="w-full h-full object-contain drop-shadow-lg" />
        </div>
        <h1 className="text-3xl md:text-4xl font-black uppercase tracking-tighter text-white drop-shadow-md text-center px-4">O Show Não Pode Parar</h1>
        <p className="text-[10px] opacity-75 font-bold tracking-[0.2em] uppercase text-orange-500">Sorteador Oficial</p>
      </header>

      <main className="w-full max-w-4xl px-4 flex-1">
        {step === 'input' && (
          <div className="bg-slate-900 rounded-2xl shadow-2xl p-6 border border-slate-800 animate-in fade-in zoom-in duration-300">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-xl font-bold flex items-center gap-2 text-orange-500"><i className="fa-solid fa-calendar-days"></i> Configuração da Partida</h2>
              <button onClick={handleReset} className="text-slate-500 hover:text-red-400 text-xs font-bold uppercase tracking-widest flex items-center gap-1 transition-colors"><i className="fa-solid fa-trash"></i> Limpar Tudo</button>
            </div>
            <div className="mb-6">
              <label className="block text-xs font-bold text-slate-500 uppercase mb-2">Data do Jogo</label>
              <input type="date" value={matchDate} onChange={(e) => setMatchDate(e.target.value)} className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-white focus:border-orange-500 outline-none font-bold" />
            </div>
            <div className="border-t border-slate-800 my-6"></div>
            <div className="mb-6">
              <div className="flex justify-between items-end mb-2">
                <label className="block text-sm font-bold text-slate-300 uppercase tracking-wider">Lista Completa (20 Atletas)</label>
                <button onClick={() => setShowPlayerSelector(true)} className="text-xs bg-slate-800 hover:bg-orange-600 hover:text-white text-orange-500 px-3 py-1 rounded border border-orange-500/30 transition-colors font-bold">
                  <i className="fa-solid fa-list"></i> Inserir do Cadastro
                </button>
              </div>
              <p className="text-xs text-slate-500 mb-2">* Dica: Digite "Apelido 7" para puxar o cadastro do jogador #007 automaticamente.</p>
              <textarea className="w-full h-48 p-4 bg-slate-950 border-2 border-slate-800 rounded-xl focus:ring-2 focus:ring-orange-500 focus:border-transparent outline-none resize-none font-mono text-sm text-gray-200 placeholder-slate-700" placeholder="Cole a lista completa..." value={rawText} onChange={(e) => setRawText(e.target.value)} />
            </div>
            <button onClick={handleGenerateList} disabled={!rawText.trim() || busy} className="w-full py-4 bg-orange-500 hover:bg-orange-600 disabled:bg-slate-800 disabled:text-slate-600 text-white font-bold rounded-xl shadow-lg shadow-orange-500/20 transition-all active:scale-95 flex items-center justify-center gap-2">INICIAR CONVOCAÇÃO <i className={`fa-solid ${busy ? 'fa-spinner fa-spin' : 'fa-arrow-right'}`}></i></button>
            <button onClick={() => openView('especial')} className="w-full mt-3 py-3 bg-slate-800 hover:bg-purple-600 text-purple-300 hover:text-white font-bold rounded-xl border border-purple-500/30 transition-all flex items-center justify-center gap-2 text-sm">
              <i className="fa-solid fa-wand-magic-sparkles"></i> SORTEIO ESPECIAL
              {hasSavedSpecialState() && <span className="text-[10px] bg-purple-600 text-white px-2 py-0.5 rounded-full">em andamento</span>}
            </button>
          </div>
        )}

        {step === 'preview' && (
          <div className="bg-slate-900 rounded-2xl shadow-2xl overflow-hidden border border-slate-800 animate-in fade-in slide-in-from-right-4 duration-300">
            <div className="p-4 md:p-6 bg-slate-900/50 border-b border-slate-800 flex flex-col md:flex-row justify-between items-center gap-4 sticky top-0 z-20 backdrop-blur-md">
              <div className="flex items-center gap-4 w-full md:w-auto">
                <button onClick={() => setStep('input')} className="bg-slate-800 hover:bg-slate-700 text-white px-3 py-2 rounded-lg text-xs md:text-sm font-bold flex items-center gap-2 transition-colors border border-slate-700"><i className="fa-solid fa-arrow-left"></i> Voltar</button>
                <div>
                  <h2 className="text-lg md:text-xl font-bold text-white whitespace-nowrap">Conferir Lista Colada ({previewLines.length})</h2>
                  <p className="text-xs text-slate-500">Confira nome, código e correspondência no cadastro antes de continuar.</p>
                </div>
              </div>
              <button onClick={handleMarkChampions} className="text-xs bg-slate-800 hover:bg-yellow-600 hover:text-white text-yellow-500 px-3 py-2 rounded-lg border border-yellow-500/30 transition-colors font-bold flex items-center gap-2 flex-none">
                <i className="fa-solid fa-crown"></i> Marcar Time Campeão (Últimos 5)
              </button>
            </div>

            <div className="px-4 md:px-6 py-2 border-b border-slate-800 bg-slate-950/50 text-xs text-slate-400 flex flex-wrap gap-x-4 gap-y-1">
              <span><i className="fa-solid fa-users mr-1.5"></i>{previewLines.length} jogador(es) → {previewTeamCount} time(s){previewLines.length % TEAM_SIZE !== 0 && <span className="text-orange-400"> (último incompleto)</span>}</span>
              <span className={tooManyChampions ? 'text-red-400 font-bold' : ''}><i className="fa-solid fa-crown mr-1.5"></i>{previewChampionCount}/{MAX_CHAMPIONS} campeões</span>
            </div>

            {duplicateCodes.size > 0 && (
              <div className="p-4 bg-red-500/10 border-b border-red-500/30">
                <p className="text-sm text-red-300"><i className="fa-solid fa-triangle-exclamation mr-2"></i><strong>Código(s) duplicado(s): {[...duplicateCodes].join(', ')}</strong> — corrija antes de continuar.</p>
              </div>
            )}

            <div className="divide-y divide-slate-800 max-h-[55vh] overflow-y-auto custom-scrollbar">
              {previewLines.map((line, idx) => {
                const isDuplicate = isDuplicateCode(line.code);
                return (
                  <div key={line.id} className={`p-3 flex flex-col md:flex-row md:items-center gap-2 md:gap-3 ${line.isChampion ? 'bg-yellow-500/10 border-l-4 border-yellow-500' : isDuplicate ? 'bg-red-500/10 border-l-4 border-red-500' : ''}`}>
                    <span className="text-xs text-slate-600 w-6 flex-none">{idx + 1}</span>
                    <input
                      value={line.name}
                      onChange={e => handleUpdatePreviewLine(line.id, 'name', e.target.value)}
                      maxLength={60}
                      aria-label={`Nome do jogador ${idx + 1}`}
                      className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-white text-sm focus:border-orange-500 outline-none"
                    />
                    <input
                      value={line.code}
                      onChange={e => handleUpdatePreviewLine(line.id, 'code', e.target.value.replace(/\D/g, '').slice(0, 4))}
                      inputMode="numeric"
                      aria-label={`Código do jogador ${idx + 1}`}
                      className={`w-full md:w-16 bg-slate-950 border rounded-lg px-2 py-1.5 text-white text-sm text-center outline-none flex-none ${isDuplicate ? 'border-red-500' : 'border-slate-700 focus:border-orange-500'}`}
                    />
                    <span className={`text-xs flex items-center gap-1 flex-1 min-w-0 truncate ${line.matchedName ? 'text-green-400' : 'text-orange-400'}`}>
                      <i className={`fa-solid ${line.matchedName ? 'fa-check' : 'fa-circle-question'}`}></i>
                      {line.matchedName ?? 'Não encontrado no cadastro'}
                    </span>
                    <button
                      onClick={() => handleTogglePreviewChampion(line.id)}
                      title="Marcar/desmarcar como campeão"
                      aria-pressed={line.isChampion}
                      className={`p-2 rounded-lg flex-none transition-colors ${line.isChampion ? 'text-yellow-400 bg-yellow-500/10' : 'text-slate-600 hover:text-yellow-400 hover:bg-yellow-500/10'}`}
                    >
                      <i className="fa-solid fa-crown"></i>
                    </button>
                  </div>
                );
              })}
            </div>

            {discardedLines.length > 0 && (
              <div className="p-4 md:p-6 border-t border-slate-800 bg-slate-950/50">
                <p className="text-xs font-bold text-slate-500 uppercase mb-2">
                  <i className="fa-solid fa-eye mr-1.5"></i>
                  Linhas descartadas ({discardedLines.length}) — confira se nenhuma era válida:
                </p>
                <ul className="text-xs text-slate-600 space-y-1 max-h-32 overflow-y-auto custom-scrollbar font-mono">
                  {discardedLines.map((l, i) => <li key={i}>{l}</li>)}
                </ul>
              </div>
            )}

            <div className="p-4 md:p-6 bg-slate-900 border-t border-slate-800">
              {duplicateCodes.size > 0 && (
                <p className="text-xs text-red-400 font-bold text-center mb-3"><i className="fa-solid fa-triangle-exclamation mr-1"></i> Resolva os códigos duplicados antes de continuar.</p>
              )}
              {tooManyChampions && (
                <p className="text-xs text-red-400 font-bold text-center mb-3"><i className="fa-solid fa-triangle-exclamation mr-1"></i> O time campeão tem no máximo {MAX_CHAMPIONS} jogadores — desmarque {previewChampionCount - MAX_CHAMPIONS}.</p>
              )}
              <button
                onClick={handleConfirmPreview}
                disabled={duplicateCodes.size > 0 || tooManyChampions || busy}
                className="w-full py-4 bg-orange-500 hover:bg-orange-600 disabled:bg-slate-800 disabled:text-slate-600 text-white font-bold rounded-xl shadow-lg shadow-orange-500/20 transition-all active:scale-95 flex items-center justify-center gap-2"
              >
                CONFIRMAR E CONTINUAR <i className={`fa-solid ${busy ? 'fa-spinner fa-spin' : 'fa-arrow-right'}`}></i>
              </button>
            </div>
          </div>
        )}

        {step === 'classify' && (
          <div className="bg-slate-900 rounded-2xl shadow-2xl overflow-hidden border border-slate-800 animate-in fade-in slide-in-from-right-4 duration-300">
            <div className="p-4 md:p-6 bg-slate-900/50 border-b border-slate-800 flex flex-col md:flex-row justify-between items-center gap-4 sticky top-0 z-20 backdrop-blur-md">
              <div className="flex items-center gap-4 w-full md:w-auto">
                <button onClick={() => setStep('input')} className="bg-slate-800 hover:bg-slate-700 text-white px-3 py-2 rounded-lg text-xs md:text-sm font-bold flex items-center gap-2 transition-colors border border-slate-700"><i className="fa-solid fa-arrow-left"></i> Voltar</button>
                <div>
                  <h2 className="text-lg md:text-xl font-bold text-white whitespace-nowrap">Conferência ({players.length})</h2>
                  <span className={`inline-flex items-center gap-1.5 mt-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${isLevelBalancingActive ? 'text-orange-400 border-orange-500/40 bg-orange-500/10' : 'text-slate-400 border-slate-700 bg-slate-800'}`}>
                    <i className={`fa-solid ${isLevelBalancingActive ? 'fa-scale-balanced' : 'fa-dice'}`}></i>
                    {isLevelBalancingActive ? 'Balanceamento por Níveis' : 'Balanceamento Padrão'}
                  </span>
                </div>
              </div>
              <button onClick={handleReset} className="text-slate-500 hover:text-red-400 text-xs md:text-sm font-bold uppercase tracking-wider flex items-center gap-1 transition-colors"><i className="fa-solid fa-trash"></i> Limpar Tudo</button>
            </div>
            {unclassifiedPlayers.length > 0 && (
              <div className="p-4 md:p-6 bg-red-500/10 border-b border-red-500/30">
                <p className="text-sm text-red-300">
                  <i className="fa-solid fa-triangle-exclamation mr-2"></i>
                  <strong>{unclassifiedPlayers.length} jogador(es) sem posição definida</strong> — defina a posição (e revise o nível) de cada um destacado abaixo antes de sortear.
                </p>
              </div>
            )}
            <div className="max-h-[60vh] overflow-y-auto custom-scrollbar">
              {classifyLevelGroups.map(group => group.players.length > 0 && (
                <div key={group.level}>
                  <div className="sticky top-0 z-10 px-4 md:px-6 py-1.5 bg-slate-800/90 backdrop-blur-sm border-y border-slate-700 flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-orange-500 text-white flex items-center justify-center text-[10px] font-black">{group.level}</span>
                    <span className="text-[11px] font-black text-slate-300 uppercase tracking-wider">Nível {group.level}</span>
                    <span className="text-[10px] text-slate-500 font-bold">({group.players.length})</span>
                  </div>
                  <div className="divide-y divide-slate-800">
                    {group.players.map((player) => {
                      const isUnclassified = player.position === 'Não definida';
                      return (
                      <div key={player.id} className={`p-3 md:p-4 flex flex-col gap-3 transition-colors ${isUnclassified ? 'bg-red-500/10 border-l-4 border-red-500' : player.isFixedInTeam1 ? 'bg-yellow-500/10 border-l-4 border-yellow-500' : 'hover:bg-slate-800/50'}`}>
                        <div className="flex items-center gap-2">
                          {player.code !== '---' && <span className="text-[10px] font-mono font-bold bg-slate-800 text-slate-400 px-1.5 py-0.5 rounded border border-slate-700">#{player.code}</span>}
                          {player.isFixedInTeam1 && <i className="fa-solid fa-crown text-yellow-500" title="Campeão Atual"></i>}
                          <input type="text" maxLength={60} aria-label="Nome do jogador" value={player.name} onChange={(e) => handleUpdatePlayer(player.id, { name: e.target.value })} className={`w-full bg-transparent font-bold text-lg border-b border-transparent focus:border-orange-500 outline-none truncate ${player.isFixedInTeam1 ? 'text-yellow-100' : 'text-white'}`} />
                          {isUnclassified && <span className="text-[10px] font-bold uppercase text-red-400 border border-red-500/40 rounded px-1.5 py-0.5 flex-none">Sem posição</span>}
                        </div>
                        <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-4">
                          <div className="flex bg-slate-950 rounded-lg p-1 border border-slate-800 overflow-x-auto">
                            {positions.map((pos) => (
                              <button key={pos.id} onClick={() => handleUpdatePlayer(player.id, { position: pos.id })} className={`relative flex items-center gap-1.5 px-3 py-2 rounded-md transition-all duration-200 ${player.position === pos.id ? 'bg-orange-500 text-white shadow-lg scale-105 z-10' : 'text-slate-600 hover:text-slate-300 hover:bg-slate-800'}`}><span className="text-lg md:text-xl">{pos.icon}</span><span className="text-[10px] font-bold uppercase tracking-wider">{pos.label}</span></button>
                            ))}
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-[9px] uppercase text-slate-500 font-bold tracking-wider">Nível Técnico (1-5)</span>
                            <StarRating rating={player.level} onChange={(level) => handleUpdatePlayer(player.id, { level })} />
                          </div>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            <div className="p-4 md:p-6 bg-slate-900 border-t border-slate-800">
              <button onClick={handleSortTeams} disabled={unclassifiedPlayers.length > 0 || busy} className="w-full py-4 bg-[#1E3A8A] hover:bg-[#254ab2] disabled:bg-slate-800 disabled:text-slate-600 text-white font-bold rounded-xl shadow-lg shadow-blue-500/10 transition-all active:scale-95 flex items-center justify-center gap-2 border border-blue-700 disabled:border-slate-700">SORTEAR TIMES <i className={`fa-solid ${busy ? 'fa-spinner fa-spin' : 'fa-shuffle'}`}></i></button>
            </div>
          </div>
        )}

        {step === 'groups' && (
          <div className="bg-slate-900 rounded-2xl shadow-2xl overflow-hidden border border-slate-800 animate-in fade-in slide-in-from-right-4 duration-300">
            <div className="p-4 md:p-6 bg-slate-900/50 border-b border-slate-800 flex flex-col md:flex-row justify-between items-center gap-4 sticky top-0 z-20 backdrop-blur-md">
              <div className="flex items-center gap-4 w-full md:w-auto">
                <button onClick={() => setStep('classify')} className="bg-slate-800 hover:bg-slate-700 text-white px-3 py-2 rounded-lg text-xs md:text-sm font-bold flex items-center gap-2 transition-colors border border-slate-700"><i className="fa-solid fa-arrow-left"></i> Voltar</button>
                <div>
                  <h2 className="text-lg md:text-xl font-bold text-white whitespace-nowrap">Grupos de Nível de Sorteio</h2>
                  <p className="text-xs text-slate-500">
                    Ajuste se discordar da recomendação. Cada grupo precisa de exatamente {expectedDrawGroupSize} jogadores.
                    {' '}<span className="text-green-400"><i className="fa-solid fa-arrow-up"></i> promovido</span> ou <span className="text-orange-400"><i className="fa-solid fa-arrow-down"></i> rebaixado</span> vale só para esse sorteio — o nível cadastrado do jogador não muda.
                  </p>
                </div>
              </div>
            </div>

            {championsForGroupsScreen.length > 0 && (
              <div className="p-4 md:p-6 border-b border-slate-800 bg-yellow-500/5">
                <h3 className="text-xs font-bold text-yellow-500 uppercase tracking-wider mb-2 flex items-center gap-2"><i className="fa-solid fa-crown"></i> Time 1 (Campeão) — já definido, fora do sorteio</h3>
                <div className="flex flex-wrap gap-2">
                  {championsForGroupsScreen.map(p => (
                    <span key={p.id} className="text-xs bg-slate-800 text-yellow-100 px-2 py-1 rounded border border-yellow-500/30">{p.name}</span>
                  ))}
                </div>
              </div>
            )}

            <div className="p-4 md:p-6 space-y-4 max-h-[55vh] overflow-y-auto custom-scrollbar">
              {drawLevelGroups.map(group => {
                const isGroupBalanced = group.players.length === expectedDrawGroupSize;
                return (
                  <div key={group.level} className={`rounded-xl border p-3 md:p-4 ${isGroupBalanced ? 'border-slate-800 bg-slate-950' : 'border-red-500/50 bg-red-500/5'}`}>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="font-black text-white text-sm uppercase tracking-wider flex items-center gap-2">
                        <span className="w-6 h-6 rounded-full bg-orange-500 text-white flex items-center justify-center text-xs">{group.level}</span>
                        Nível de Sorteio {group.level}
                      </h3>
                      <span className={`text-xs font-bold ${isGroupBalanced ? 'text-slate-500' : 'text-red-400'}`}>{group.players.length}/{expectedDrawGroupSize}</span>
                    </div>
                    <div className="space-y-2">
                      {group.players.map(player => {
                        const drawLevel = player.drawLevel ?? group.level;
                        const hasChanged = drawLevel !== player.level;
                        const isPromoted = drawLevel > player.level;
                        return (
                        <div key={player.id} className="flex items-center justify-between gap-3 bg-slate-900 rounded-lg p-2 border border-slate-800">
                          <div className="min-w-0">
                            <div className="font-bold text-white text-sm truncate flex items-center gap-1.5">
                              {player.name}
                              {historicalAdjustments[player.id] !== undefined && (
                                <i
                                  className="fa-solid fa-chart-line text-sky-400 text-xs"
                                  title={`Posicionado com base no histórico de ajustes (${historicalAdjustments[player.id] > 0 ? '+' : ''}${historicalAdjustments[player.id].toFixed(1)})`}
                                ></i>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-500 uppercase font-bold flex items-center gap-1.5 flex-wrap">
                              <span>{player.position}</span>
                              <span className="text-slate-700">•</span>
                              <span className="text-slate-500">Cadastro <span className="text-slate-300">{player.level}</span></span>
                              <i className="fa-solid fa-arrow-right-long text-slate-700 text-[9px]"></i>
                              <span className={`flex items-center gap-1 ${hasChanged ? (isPromoted ? 'text-green-400' : 'text-orange-400') : 'text-slate-500'}`}>
                                Sorteio <span className={hasChanged ? '' : 'text-slate-300'}>{drawLevel}</span>
                                {hasChanged && <i className={`fa-solid ${isPromoted ? 'fa-arrow-up' : 'fa-arrow-down'}`} title={isPromoted ? 'Promovido só para esse sorteio' : 'Rebaixado só para esse sorteio'}></i>}
                              </span>
                            </div>
                          </div>
                          <div className="flex gap-1 flex-none">
                            {[1, 2, 3, 4, 5].map(lvl => (
                              <button key={lvl} onClick={() => handleMoveToDrawGroup(player.id, lvl)} className={`w-7 h-7 rounded text-xs font-bold transition-all ${lvl === group.level ? 'bg-orange-500 text-white' : 'bg-slate-800 text-slate-500 hover:bg-slate-700 hover:text-slate-300'}`}>{lvl}</button>
                            ))}
                          </div>
                        </div>
                        );
                      })}
                      {group.players.length === 0 && (
                        <p className="text-xs text-slate-600 text-center py-2">Nenhum jogador nesse grupo.</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="p-4 md:p-6 bg-slate-900 border-t border-slate-800">
              {!isDrawGroupsBalanced && (
                <p className="text-xs text-red-400 font-bold text-center mb-3"><i className="fa-solid fa-triangle-exclamation mr-1"></i> Ajuste os grupos: cada um precisa de exatamente {expectedDrawGroupSize} jogadores antes de sortear.</p>
              )}
              <button onClick={() => finalSort(drawGroups)} disabled={!isDrawGroupsBalanced || busy} className="w-full py-4 bg-[#1E3A8A] hover:bg-[#254ab2] disabled:bg-slate-800 disabled:text-slate-600 text-white font-bold rounded-xl shadow-lg shadow-blue-500/10 transition-all active:scale-95 flex items-center justify-center gap-2 border border-blue-700 disabled:border-slate-700">CONFIRMAR E SORTEAR <i className="fa-solid fa-shuffle"></i></button>
            </div>
          </div>
        )}

        {step === 'results' && statsPelada && (
          <Suspense fallback={<ScreenFallback />}>
            <PeladaEditor
              pelada={statsPelada}
              onBack={() => { setStatsPelada(null); setMatchesLoaded(false); }}
              onSaved={() => {
                setStatsPelada(null);
                setMatchesLoaded(false); // os placares podem ter sido alterados no editor
                setDraftNotice({ kind: 'ok', text: `Gols e cartões de ${formatDate(matchDate)} lançados — o ranking já está atualizado.` });
              }}
            />
          </Suspense>
        )}

        {step === 'results' && !statsPelada && (
          <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <div className="flex flex-col md:flex-row items-center justify-between gap-4 bg-slate-900 p-6 rounded-2xl shadow-xl border-l-4 border-orange-500 border border-slate-800 relative">
               <div className="w-full md:w-auto text-center md:text-left">
                 <h2 className="text-2xl font-black text-white italic">Times Definidos!</h2>
                 <p className="text-slate-400 text-sm">Prontos para o jogo.</p>
                 <span className={`inline-flex items-center gap-1.5 mt-2 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${drawGroups.length > 0 ? 'text-orange-400 border-orange-500/40 bg-orange-500/10' : 'text-slate-400 border-slate-700 bg-slate-800'}`}>
                   <i className={`fa-solid ${drawGroups.length > 0 ? 'fa-scale-balanced' : 'fa-dice'}`}></i>
                   {drawGroups.length > 0 ? 'Balanceamento por Níveis' : 'Balanceamento Padrão'}
                 </span>
               </div>
               <div className="flex flex-col md:flex-row gap-3 w-full md:w-auto">
                 <button onClick={handleReset} className="px-4 py-3 text-red-400 hover:text-red-300 hover:bg-red-400/10 font-bold rounded-xl border border-red-400/30 transition-all flex items-center justify-center gap-2 text-sm uppercase tracking-wide"><i className="fa-solid fa-trash"></i> Limpar Tudo</button>
                 <button onClick={handleCopyTeams} className="px-6 py-3 bg-green-600 hover:bg-green-700 text-white font-bold rounded-xl shadow-lg shadow-green-500/20 transition-all flex items-center justify-center gap-2"><i className="fa-brands fa-whatsapp"></i> Copiar Resultado</button>
               </div>
            </div>
            {draftNotice && (
              <div
                role="status"
                className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                  draftNotice.kind === 'ok'
                    ? 'border-green-500/30 bg-green-500/5 text-green-300'
                    : draftNotice.kind === 'warn'
                      ? 'border-yellow-500/40 bg-yellow-500/10 text-yellow-300'
                      : 'border-red-500/40 bg-red-500/10 text-red-300'
                }`}
              >
                <i className={`fa-solid mt-0.5 ${draftNotice.kind === 'ok' ? 'fa-cloud-arrow-up' : 'fa-triangle-exclamation'}`}></i>
                <span>{draftNotice.text}</span>
              </div>
            )}
            <div className={`p-4 md:p-5 rounded-2xl border ${isDayConfirmed ? 'border-green-500/40 bg-green-500/5' : 'border-orange-500/40 bg-orange-500/5'}`}>
              {!isDayConfirmed ? (
                <div className="flex flex-col md:flex-row md:items-center gap-3 md:justify-between">
                  <p className="text-slate-300 text-sm">
                    <i className="fa-solid fa-circle-info text-orange-400 mr-1.5"></i>
                    São estes os times de hoje ({formatDate(matchDate)})? Ao confirmar, os jogadores ganham <b>presença</b> no ranking e dá pra lançar gols e cartões.
                  </p>
                  <button
                    onClick={handleConfirmDay}
                    disabled={busy}
                    className="flex-none px-5 py-3 bg-orange-500 hover:bg-orange-600 disabled:bg-slate-800 disabled:text-slate-600 text-white font-bold rounded-xl shadow-lg transition-all flex items-center justify-center gap-2"
                  >
                    <i className={`fa-solid ${busy ? 'fa-spinner fa-spin' : 'fa-circle-check'}`}></i> Confirmar Time do Dia
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-col md:flex-row md:items-center gap-3 md:justify-between">
                    <p className="text-green-300 text-sm font-bold">
                      <i className="fa-solid fa-circle-check mr-1.5"></i> Time do dia confirmado — presença registrada.
                    </p>
                    <button
                      onClick={handleOpenStats}
                      disabled={busy}
                      className="flex-none px-5 py-3 bg-slate-800 hover:bg-slate-700 disabled:text-slate-600 text-white font-bold rounded-xl border border-slate-700 transition-all flex items-center justify-center gap-2"
                    >
                      <i className="fa-solid fa-futbol"></i> Lançar Gols e Cartões
                    </button>
                  </div>
                  {authFor && (
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="password"
                        value={statsAuthPassword}
                        onChange={(e) => setStatsAuthPassword(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleStatsAuth()}
                        placeholder={authFor === 'scores' ? 'Senha de admin para cadastrar placares' : 'Senha de admin para lançar gols e cartões'}
                        autoFocus
                        className="flex-1 bg-slate-950 border border-slate-700 rounded-xl p-3 text-white focus:border-orange-500 outline-none"
                      />
                      <button onClick={handleStatsAuth} disabled={busy} className="px-5 py-3 bg-orange-500 hover:bg-orange-600 disabled:bg-slate-800 text-white font-bold rounded-xl">
                        {busy ? <i className="fa-solid fa-spinner fa-spin"></i> : 'Entrar'}
                      </button>
                      <button onClick={() => setAuthFor(null)} className="px-4 py-3 text-slate-400 hover:text-white font-bold text-sm">Cancelar</button>
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6">
              {teams.filter(t => t.players.length > 0).map((team, idx) => {
                const isFull = team.players.length === TEAM_SIZE;
                const isChampionTeam = team.id === 1 && team.name === CHAMPION_TEAM_NAME;
                return (
                  <div key={team.id} className={`rounded-2xl shadow-2xl overflow-hidden border bg-slate-900 flex flex-col ${isChampionTeam ? 'border-yellow-500 ring-2 ring-yellow-500/20' : 'border-slate-800'}`}>
                    <div className={`${TEAM_HEADER_COLORS[idx % TEAM_HEADER_COLORS.length]} text-white p-3 md:p-4 flex justify-between items-center`}>
                      <div className="flex items-center gap-2">{isChampionTeam && <i className="fa-solid fa-crown text-yellow-300 animate-pulse"></i>}<h3 className="font-black text-lg md:text-xl uppercase italic tracking-widest">{team.name}</h3></div>
                      <div className="flex flex-col items-end"><span className="text-[10px] uppercase opacity-80 font-bold">{isFull ? 'Força' : ''}</span><span className="font-black text-xl">{isFull ? team.totalLevel : ''}</span></div>
                    </div>
                    <div className="p-3 md:p-4 flex-1">
                      <ul className="space-y-2 md:space-y-3">
                        {team.players.map((p) => (
                          <li key={p.id} className="flex justify-between items-center border-b border-slate-800 pb-2 last:border-0 last:pb-0">
                            <div>
                              <div className={`font-bold text-sm md:text-base flex items-center gap-2 ${p.isFixedInTeam1 ? 'text-yellow-400' : 'text-gray-100'}`}>
                                {p.name}
                                {p.code !== '---' && <span className="text-slate-500 text-[10px] font-mono">#{p.code}</span>}
                              </div>
                              <div className="text-[10px] text-slate-500 font-black uppercase tracking-widest">{p.position}</div>
                            </div>
                            <div className="flex items-center gap-1.5 bg-slate-950 px-2 py-1 rounded border border-slate-800">
                              {p.drawLevel !== undefined && p.drawLevel !== p.level ? (
                                <>
                                  <span className="text-[10px] text-slate-600 line-through" title="Nível cadastrado">{p.level}</span>
                                  <i className={`fa-solid ${p.drawLevel > p.level ? 'fa-arrow-up text-green-400' : 'fa-arrow-down text-orange-400'} text-[9px]`}></i>
                                  <span className={`font-black text-sm ${getLevelColor(p.drawLevel)}`} title="Nível de sorteio">{p.drawLevel}</span>
                                </>
                              ) : (
                                <span className={`font-black text-sm ${getLevelColor(p.level)}`}>{p.level}</span>
                              )}
                              <i className="fa-solid fa-bolt text-[10px] text-slate-600"></i>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                );
              })}
            </div>
            {hasInitialPhase && (
              <Suspense fallback={<ScreenFallback />}>
                <MatchSchedule
                  teams={teams.filter(t => t.players.length > 0).map(t => ({ id: t.id, name: t.name }))}
                  savedMatches={dayMatches}
                  lockedReason={isDayConfirmed ? undefined : 'Confirme o time do dia para cadastrar os placares.'}
                  canEdit={isDayConfirmed && scoresUnlocked}
                  onRequestEdit={handleRequestScores}
                  onSave={handleSaveMatches}
                />
              </Suspense>
            )}
            <div className="flex flex-col gap-3 pt-4">
               <button onClick={handleRedoSort} className="w-full py-3 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-xl border border-slate-700 transition-all flex items-center justify-center gap-2"><i className="fa-solid fa-rotate-right"></i> Refazer Sorteio</button>
               <button onClick={() => setStep('classify')} className="w-full py-3 text-slate-400 hover:text-white font-bold transition-colors text-sm">Voltar e Editar Jogadores</button>
            </div>
          </div>
        )}
      </main>
      <footer className="mt-12 text-center px-4 pb-8 flex flex-col gap-6 items-center">
        <div className="flex flex-wrap justify-center gap-4">
          <a href="?view=ranking" className="text-slate-600 hover:text-orange-500 text-xs font-bold uppercase tracking-widest transition-colors flex items-center gap-2"><i className="fa-solid fa-trophy"></i> Ranking</a>
          <button onClick={() => setCurrentView('admin')} className="text-slate-600 hover:text-orange-500 text-xs font-bold uppercase tracking-widest transition-colors flex items-center gap-2"><i className="fa-solid fa-lock"></i> Acesso Restrito (Admin)</button>
        </div>
        <div className="inline-block relative group">
          <div className="absolute -inset-1 bg-gradient-to-r from-orange-500 to-blue-600 rounded-lg blur opacity-25 group-hover:opacity-50 transition duration-1000 group-hover:duration-200"></div>
          <p className="relative text-orange-500 font-black text-xl md:text-2xl tracking-tighter uppercase italic drop-shadow-[0_2px_10px_rgba(249,115,22,0.3)] animate-pulse-slow">Desenvolvido por Fabrício Luna</p>
        </div>
      </footer>
    </div>
  );
};

export default App;

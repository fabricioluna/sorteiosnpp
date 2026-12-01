import React, { useState, useEffect, useMemo } from 'react';
import { Player, Position, Pelada } from '../types';
import { db, nextCode } from '../utils/database';
import { votesDb, summarizeVotes, countVoters, VoteSummary, levelFromAverage } from '../utils/votes';
import { peladasDb, isReviewWorthy, HistoricalBias } from '../utils/peladas';
import { checkAdminPassword, isAdminSession, clearAdminSession } from '../utils/auth';
import { formatDate, getLevelColor, errorMessage, copyToClipboard } from '../utils/format';
import StarRating from './StarRating';
import PeladaEditor from './PeladaEditor';
import VotingLinksSection from './VotingLinksSection';
import BackupSection from './BackupSection';

interface AdminPanelProps {
  onBack: () => void;
}

const AdminPanel: React.FC<AdminPanelProps> = ({ onBack }) => {
  const [isAuthenticated, setIsAuthenticated] = useState(isAdminSession);
  const [isBusy, setIsBusy] = useState(false);
  const [password, setPassword] = useState('');
  const [players, setPlayers] = useState<Player[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  // Estado para NOVO Jogador
  const [newName, setNewName] = useState('');
  const [newPosition, setNewPosition] = useState<Position>('Meia');
  const [newLevel, setNewLevel] = useState(3);

  // Estado para EDIÇÃO INLINE
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editPosition, setEditPosition] = useState<Position>('Meia');
  const [editLevel, setEditLevel] = useState(3);

  // Estado para IMPORTAÇÃO EM LOTE
  const [importText, setImportText] = useState('');
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [importSummary, setImportSummary] = useState<string | null>(null);

  // Estado para ORDENAÇÃO da lista
  const [sortBy, setSortBy] = useState<'name' | 'code'>('name');

  // Estado para RESULTADOS DA VOTAÇÃO
  const [voteSummary, setVoteSummary] = useState<Record<string, VoteSummary>>({});
  const [votersCount, setVotersCount] = useState(0);
  const [rankingLinkCopied, setRankingLinkCopied] = useState(false);

  // Estado para PELADAS
  const [peladas, setPeladas] = useState<Pelada[]>([]);
  const [selectedPelada, setSelectedPelada] = useState<Pelada | null>(null);

  // Estado para REVISÃO DE NÍVEIS SUGERIDA (aprendizado histórico)
  const [levelReview, setLevelReview] = useState<{ player: Player; bias: HistoricalBias; suggestedLevel: number }[] | null>(null);
  const [isLoadingReview, setIsLoadingReview] = useState(false);
  const [isRecalculating, setIsRecalculating] = useState(false);

  useEffect(() => {
    if (isAuthenticated) {
      loadPlayers();
      loadVoteSummary();
      loadPeladas();
    }
  }, [isAuthenticated]);

  // Ordenação feita na memória (antes, trocar a ordenação relia o cadastro inteiro do servidor).
  const sortedPlayers = useMemo(
    () => [...players].sort((a, b) => (sortBy === 'name' ? a.name.localeCompare(b.name) : a.code.localeCompare(b.code))),
    [players, sortBy]
  );

  const showError = (context: string, e: unknown) => {
    console.error(context, e);
    alert(`${context}\n\n${errorMessage(e)}`);
  };

  // Executa uma ação de escrita com trava anti-clique-duplo e mensagem de erro amigável.
  const run = async (context: string, action: () => Promise<void>) => {
    if (isBusy) return;
    setIsBusy(true);
    try {
      await action();
    } catch (e) {
      showError(context, e);
    } finally {
      setIsBusy(false);
    }
  };

  const loadPlayers = async () => {
    setIsLoading(true);
    try {
      setPlayers(await db.getAllPlayers());
    } catch (e) {
      showError('Não foi possível carregar o cadastro.', e);
    } finally {
      setIsLoading(false);
    }
  };

  const loadVoteSummary = async () => {
    try {
      const votes = await votesDb.getAllVotes();
      setVoteSummary(summarizeVotes(votes));
      setVotersCount(countVoters(votes));
    } catch (e) {
      console.error('Não foi possível carregar os votos', e);
    }
  };

  const loadPeladas = async () => {
    try {
      setPeladas(await peladasDb.getAll());
    } catch (e) {
      console.error('Não foi possível carregar as peladas', e);
    }
  };

  const handleDeletePelada = async (pelada: Pelada) => {
    const dateFormatted = formatDate(pelada.date);
    const message = pelada.status === 'concluída'
      ? `Excluir a pelada de ${dateFormatted}? Ela já está concluída — título, gols e cartões lançados serão SUBTRAÍDOS dos jogadores envolvidos. Essa ação não pode ser desfeita.`
      : `Excluir a pelada de ${dateFormatted} (ainda pendente, sem resultado lançado)?`;
    if (!confirm(message)) return;

    await run('Não foi possível excluir a pelada.', async () => {
      await peladasDb.remove(pelada.date);
      if (selectedPelada?.date === pelada.date) setSelectedPelada(null);
      await Promise.all([loadPeladas(), loadPlayers()]);
    });
  };

  // Varre o histórico de peladas em busca de jogadores com desvio médio consistente entre o
  // nível sugerido pelo algoritmo e o nível final usado no sorteio — só sinaliza, nunca aplica sozinho.
  const loadLevelReview = async () => {
    setIsLoadingReview(true);
    try {
      const biasByPlayer = await peladasDb.computeHistoricalBias();
      const results = players
        .map(player => {
          const bias = biasByPlayer[player.id];
          if (!bias || !isReviewWorthy(bias)) return null;
          const suggestedLevel = Math.max(1, Math.min(5, Math.round(player.level + bias.bias)));
          if (suggestedLevel === player.level) return null;
          return { player, bias, suggestedLevel };
        })
        .filter((r): r is { player: Player; bias: HistoricalBias; suggestedLevel: number } => r !== null)
        .sort((a, b) => Math.abs(b.bias.bias) - Math.abs(a.bias.bias));
      setLevelReview(results);
    } catch (e) {
      showError('Não foi possível analisar o histórico.', e);
    } finally {
      setIsLoadingReview(false);
    }
  };

  const handleApplyLevelReview = (playerId: string, suggestedLevel: number) =>
    run('Não foi possível atualizar o nível.', async () => {
      await db.updatePlayer(playerId, { level: suggestedLevel });
      setLevelReview(prev => prev?.filter(r => r.player.id !== playerId) ?? null);
      setPlayers(prev => prev.map(p => (p.id === playerId ? { ...p, level: suggestedLevel } : p)));
    });

  const handleCopyRankingLink = async () => {
    const link = `${window.location.origin}${window.location.pathname}?view=ranking`;
    if (await copyToClipboard(link)) {
      setRankingLinkCopied(true);
      setTimeout(() => setRankingLinkCopied(false), 2000);
    } else {
      prompt('Copie o link:', link);
    }
  };

  // "Ponto de restauração": recalcula titles/goals/cartões do zero a partir do histórico de
  // peladas concluídas, corrigindo qualquer edição ou zeragem acidental no cadastro.
  const handleRecalculateStats = async () => {
    if (!confirm('Isso vai recalcular títulos, gols e cartões de TODOS os jogadores a partir do histórico de peladas concluídas, sobrescrevendo os valores atuais do cadastro. Continuar?')) return;
    setIsRecalculating(true);
    try {
      await peladasDb.recalculateStatsFromHistory();
      await loadPlayers();
      alert('Estatísticas recalculadas com sucesso a partir do histórico.');
    } catch (e) {
      showError('Não foi possível recalcular as estatísticas.', e);
    } finally {
      setIsRecalculating(false);
    }
  };

  const handleResetTitles = async () => {
    if (confirm('Isso vai zerar a contagem de TÍTULOS de todos os jogadores. O histórico de peladas não é apagado. Continuar?')) {
      await run('Não foi possível zerar os títulos.', async () => {
        await db.resetPlayerStats({ titles: 0 });
        await loadPlayers();
      });
    }
  };

  const handleResetGoals = async () => {
    if (confirm('Isso vai zerar a contagem de GOLS de todos os jogadores. O histórico de peladas não é apagado. Continuar?')) {
      await run('Não foi possível zerar os gols.', async () => {
        await db.resetPlayerStats({ goals: 0 });
        await loadPlayers();
      });
    }
  };

  const handleResetCards = async () => {
    if (confirm('Isso vai zerar a contagem de CARTÕES (amarelos e vermelhos) de todos os jogadores. O histórico de peladas não é apagado. Continuar?')) {
      await run('Não foi possível zerar os cartões.', async () => {
        await db.resetPlayerStats({ yellowCards: 0, redCards: 0 });
        await loadPlayers();
      });
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (await checkAdminPassword(password)) {
        setIsAuthenticated(true);
      } else {
        alert('Senha incorreta!');
      }
    } catch (err) {
      showError('Não foi possível verificar a senha.', err);
    } finally {
      setPassword('');
    }
  };

  const handleLogout = () => {
    clearAdminSession();
    setIsAuthenticated(false);
    onBack();
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    if (players.some(p => p.name.toLowerCase() === name.toLowerCase()) &&
        !confirm(`Já existe um jogador chamado "${name}". Cadastrar mesmo assim?`)) return;

    run('Não foi possível cadastrar o jogador.', async () => {
      await db.addPlayer({ name, position: newPosition, level: newLevel });
      setNewName('');
      setNewPosition('Meia');
      setNewLevel(3);
      await loadPlayers();
    });
  };

  const startEditing = (p: Player) => {
    setEditingId(p.id);
    setEditName(p.name);
    setEditPosition(p.position);
    setEditLevel(p.level);
  };

  const saveEditing = () => {
    const id = editingId;
    const name = editName.trim();
    if (!id || !name) return;
    run('Não foi possível salvar a edição.', async () => {
      const updates = { name, position: editPosition, level: editLevel };
      await db.updatePlayer(id, updates);
      setPlayers(prev => prev.map(p => (p.id === id ? { ...p, ...updates } : p)));
      setEditingId(null);
    });
  };

  const cancelEditing = () => {
    setEditingId(null);
  };

  const handleDelete = (player: Player) => {
    if (!confirm(`Tem certeza que deseja excluir ${player.name} (#${player.code}) do cadastro?`)) return;
    run('Não foi possível excluir o jogador.', async () => {
      await db.deletePlayer(player.id);
      setPlayers(currentPlayers => currentPlayers.filter(p => p.id !== player.id));
      if (editingId === player.id) setEditingId(null);
    });
  };

  // Ação irreversível que apaga o elenco inteiro: exige digitar uma confirmação, não só um clique.
  const handleClearAll = () => {
    const typed = prompt(`Isso vai apagar TODOS os ${players.length} jogadores cadastrados. Essa ação não pode ser desfeita.\n\nPara confirmar, digite APAGAR:`);
    if (typed?.trim().toUpperCase() !== 'APAGAR') return;
    run('Não foi possível zerar o cadastro.', async () => {
      await db.clearAll();
      setPlayers([]);
      setEditingId(null);
    });
  };

  const voteUpdatesFor = (summary: VoteSummary): Partial<Player> => {
    const updates: Partial<Player> = { level: levelFromAverage(summary.avgLevel) };
    if (summary.topPosition) updates.position = summary.topPosition;
    return updates;
  };

  const handleApplyVote = (player: Player, summary: VoteSummary) =>
    run('Não foi possível aplicar a votação.', async () => {
      const updates = voteUpdatesFor(summary);
      await db.updatePlayer(player.id, updates);
      setPlayers(prev => prev.map(p => (p.id === player.id ? { ...p, ...updates } : p)));
    });

  // Aplica a média dos votos (arredondada ao inteiro mais próximo, igual ao "aplicar ao cadastro"
  // individual) a todo jogador que tenha ao menos 1 voto. Quem não recebeu voto fica intocado.
  const handleApplyAllVotes = () => {
    // Só jogadores que ainda existem no cadastro (votos de jogadores excluídos são ignorados).
    const existingIds = new Set(players.map(p => p.id));
    const entries = Object.entries(voteSummary).filter(([playerId]) => existingIds.has(playerId));
    if (entries.length === 0) return;
    if (!confirm(`Isso vai atualizar nível e posição de ${entries.length} jogador(es) com base na média dos votos (arredondada ao inteiro mais próximo). Continuar?`)) return;

    run('Não foi possível aplicar a votação.', async () => {
      await db.updatePlayers(entries.map(([id, summary]) => ({ id, data: voteUpdatesFor(summary) })));
      await loadPlayers();
    });
  };

  const handleClearVotes = () => {
    if (!confirm('Isso vai apagar TODOS os votos registrados. Use antes de começar uma nova rodada de levantamento. Continuar?')) return;
    run('Não foi possível zerar os votos.', async () => {
      await votesDb.clearAllVotes();
      await loadVoteSummary();
    });
  };

  // Aceita duas formas de linha:
  //   "Nome Número"  -> usa o número como código oficial do jogador
  //   "Nome"         -> gera o próximo código oficial disponível (mesma sequência do cadastro manual, a partir de 001)
  const handleImport = (e: React.FormEvent) => {
    e.preventDefault();
    const lines = importText.split('\n').map(l => l.trim()).filter(l => l.length > 0);
    if (lines.length === 0) return;

    // Lê o cadastro uma vez, calcula todos os códigos na memória e grava tudo num único lote
    // (antes eram 2 idas ao servidor por linha, e uma falha no meio deixava a importação pela metade).
    run('Não foi possível importar a lista.', async () => {
      const usedCodes = new Set((await db.getAllPlayers()).map(p => p.code));
      const errors: string[] = [];
      const toCreate: { name: string; code: string; position: Position; level: number }[] = [];

      for (const line of lines) {
        const tokens = line.split(/\s+/);
        const lastToken = tokens[tokens.length - 1];
        const hasExplicitCode = tokens.length > 1 && /^\d+$/.test(lastToken);

        const name = (hasExplicitCode ? tokens.slice(0, -1).join(' ') : line).trim().slice(0, 60);
        if (!name) {
          errors.push(`"${line}" — nome vazio`);
          continue;
        }

        let code: string;
        if (hasExplicitCode) {
          code = lastToken.padStart(3, '0');
          if (usedCodes.has(code)) {
            errors.push(`"${line}" — código #${code} já está em uso`);
            continue;
          }
        } else {
          code = nextCode(usedCodes);
        }
        usedCodes.add(code);
        toCreate.push({ name, code, position: 'Não definida', level: 3 });
      }

      if (toCreate.length > 0) await db.addPlayersWithCodes(toCreate);

      setImportErrors(errors);
      setImportSummary(`${toCreate.length} jogador(es) importado(s).${errors.length > 0 ? ` ${errors.length} linha(s) com erro.` : ''}`);
      setImportText('');
      await loadPlayers();
    });
  };

  // Evita "injeção de fórmula": um nome começando com = + - @ seria executado como fórmula no Excel.
  const csvField = (value: string) => {
    const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return `"${safe.replace(/"/g, '""')}"`;
  };

  const handleExportCSV = () => {
    const header = ['Código', 'Nome', 'Posição', 'Nível', 'Títulos', 'Gols', 'Amarelos', 'Vermelhos'];
    const rows = sortedPlayers.map(p => [
      p.code, p.name, p.position, String(p.level),
      String(p.titles ?? 0), String(p.goals ?? 0), String(p.yellowCards ?? 0), String(p.redCards ?? 0),
    ]);
    const csv = [header, ...rows]
      .map(row => row.map(csvField).join(';'))
      .join('\n');

    const bom = String.fromCharCode(0xFEFF);
    const blob = new Blob([bom + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `elenco_snpp_${new Date().toLocaleDateString('sv-SE')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!isAuthenticated) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[50vh] animate-in fade-in">
        <div className="bg-slate-900 p-8 rounded-2xl border border-slate-800 shadow-2xl w-full max-w-sm">
          <h2 className="text-2xl font-black text-white mb-6 text-center uppercase italic">
            Área Restrita
          </h2>
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="text-xs font-bold text-slate-500 uppercase">Senha de Acesso</label>
              <input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg p-3 text-white focus:border-orange-500 outline-none"
                placeholder="••••••••"
              />
            </div>
            <button type="submit" className="w-full bg-orange-500 hover:bg-orange-600 text-white font-bold py-3 rounded-lg transition-colors">
              ENTRAR
            </button>
            <button type="button" onClick={onBack} className="w-full text-slate-500 hover:text-white text-sm py-2">
              Voltar ao Sorteio
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (selectedPelada) {
    return (
      <PeladaEditor
        pelada={selectedPelada}
        onBack={() => setSelectedPelada(null)}
        onSaved={() => { setSelectedPelada(null); loadPeladas(); loadPlayers(); }}
      />
    );
  }

  return (
    <div className="animate-in slide-in-from-right duration-300">
      <div className="flex justify-between items-center mb-6">
        <h2 className="text-2xl font-black text-white italic">Gestão de Elenco</h2>
        <div className="flex gap-2">
          <button onClick={handleClearAll} disabled={isBusy} className="bg-red-900/30 text-red-400 px-4 py-2 rounded-lg text-sm font-bold hover:bg-red-600 hover:text-white transition-colors border border-red-900/50">
            <i className="fa-solid fa-trash mr-2"></i> Zerar Cadastro
          </button>
          <button onClick={onBack} className="bg-slate-800 text-white px-4 py-2 rounded-lg text-sm font-bold hover:bg-slate-700">
            <i className="fa-solid fa-arrow-left mr-2"></i> Voltar
          </button>
          <button onClick={handleLogout} title="Sair do Admin" aria-label="Sair do Admin" className="bg-slate-800 text-slate-400 px-3 py-2 rounded-lg text-sm font-bold hover:bg-slate-700 hover:text-white">
            <i className="fa-solid fa-right-from-bracket"></i>
          </button>
        </div>
      </div>

      <VotingLinksSection
        players={players}
        votedPlayersCount={Object.keys(voteSummary).length}
        votersCount={votersCount}
        isBusy={isBusy}
        run={run}
        onApplyAll={handleApplyAllVotes}
        onClearVotes={handleClearVotes}
      />

      <BackupSection
        isBusy={isBusy}
        run={run}
        onRestored={() => Promise.all([loadPlayers(), loadPeladas(), loadVoteSummary()]).then(() => undefined)}
      />

      {/* PELADAS E RANKING */}
      <div className="bg-slate-900 p-6 rounded-2xl border border-slate-800 mb-8 shadow-xl">
        <h3 className="text-orange-400 font-bold uppercase tracking-wider mb-2 flex items-center gap-2">
          <i className="fa-solid fa-futbol"></i> Peladas & Ranking
        </h3>
        <p className="text-xs text-slate-500 mb-4">
          Cada sorteio confirmado salva a pelada do dia como "pendente" automaticamente. Clique numa pelada abaixo para lançar o time campeão e as estatísticas de cada jogador.
        </p>
        <div className="flex flex-wrap gap-2 mb-4">
          <button
            onClick={handleCopyRankingLink}
            className="px-4 py-2 bg-orange-600 hover:bg-orange-500 text-white font-bold rounded-lg text-sm transition-colors flex items-center gap-2"
          >
            <i className={`fa-solid ${rankingLinkCopied ? 'fa-check' : 'fa-link'}`}></i> {rankingLinkCopied ? 'Link copiado!' : 'Copiar link do Ranking'}
          </button>
          <button onClick={handleResetTitles} className="px-3 py-2 bg-slate-800 hover:bg-red-600 text-slate-300 hover:text-white font-bold rounded-lg text-xs transition-colors flex items-center gap-2 border border-slate-700">
            <i className="fa-solid fa-broom"></i> Zerar Títulos
          </button>
          <button onClick={handleResetGoals} className="px-3 py-2 bg-slate-800 hover:bg-red-600 text-slate-300 hover:text-white font-bold rounded-lg text-xs transition-colors flex items-center gap-2 border border-slate-700">
            <i className="fa-solid fa-broom"></i> Zerar Gols
          </button>
          <button onClick={handleResetCards} className="px-3 py-2 bg-slate-800 hover:bg-red-600 text-slate-300 hover:text-white font-bold rounded-lg text-xs transition-colors flex items-center gap-2 border border-slate-700">
            <i className="fa-solid fa-broom"></i> Zerar Cartões
          </button>
          <button
            onClick={handleRecalculateStats}
            disabled={isRecalculating}
            className="px-3 py-2 bg-slate-800 hover:bg-green-600 disabled:opacity-50 disabled:hover:bg-slate-800 text-slate-300 hover:text-white font-bold rounded-lg text-xs transition-colors flex items-center gap-2 border border-slate-700"
            title="Recalcula títulos, gols e cartões de todos os jogadores a partir do histórico de peladas — corrige edições ou zeragens acidentais."
          >
            <i className={`fa-solid ${isRecalculating ? 'fa-spinner fa-spin' : 'fa-clock-rotate-left'}`}></i> Recalcular do Histórico
          </button>
        </div>

        <div className="rounded-xl border border-slate-800 overflow-hidden">
          <div className="divide-y divide-slate-800 max-h-72 overflow-y-auto custom-scrollbar">
            {peladas.map(p => (
              <div key={p.id} className="w-full p-3 flex items-center justify-between hover:bg-slate-800/50 transition-colors group">
                <button onClick={() => setSelectedPelada(p)} className="flex items-center gap-3 flex-1 text-left">
                  <span className="text-white font-bold text-sm">{formatDate(p.date)}</span>
                  <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${p.status === 'concluída' ? 'text-green-400 border-green-500/40 bg-green-500/10' : 'text-yellow-400 border-yellow-500/40 bg-yellow-500/10'}`}>
                    {p.status}
                  </span>
                </button>
                <button
                  onClick={() => handleDeletePelada(p)}
                  disabled={isBusy}
                  aria-label={`Excluir pelada de ${formatDate(p.date)}`}
                  className="p-2 text-slate-600 hover:text-red-400 hover:bg-red-400/10 rounded-lg transition-colors flex-none"
                  title="Excluir pelada"
                >
                  <i className="fa-solid fa-trash"></i>
                </button>
              </div>
            ))}
            {peladas.length === 0 && (
              <p className="p-6 text-center text-slate-500 text-sm">Nenhuma pelada registrada ainda — confirme um sorteio para gerar a primeira.</p>
            )}
          </div>
        </div>
      </div>

      {/* REVISÃO DE NÍVEIS SUGERIDA (aprendizado histórico) */}
      <div className="bg-slate-900 p-6 rounded-2xl border border-slate-800 mb-8 shadow-xl">
        <h3 className="text-sky-400 font-bold uppercase tracking-wider mb-2 flex items-center gap-2">
          <i className="fa-solid fa-chart-line"></i> Revisão de Níveis Sugerida
        </h3>
        <p className="text-xs text-slate-500 mb-4">
          Compara, pelada a pelada, o nível sugerido pelo algoritmo com o nível que ficou depois dos seus ajustes manuais. Jogadores com desvio médio consistente (≥4 peladas, desvio ≥ 0,75) aparecem aqui — a mudança no cadastro nunca é automática, só você decide aplicar.
        </p>
        <button
          onClick={loadLevelReview}
          disabled={isLoadingReview}
          className="px-4 py-2 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-bold rounded-lg text-sm transition-colors flex items-center gap-2"
        >
          <i className={`fa-solid ${isLoadingReview ? 'fa-spinner fa-spin' : 'fa-magnifying-glass-chart'}`}></i>
          {isLoadingReview ? 'Analisando...' : 'Analisar Histórico'}
        </button>

        {levelReview !== null && (
          levelReview.length === 0 ? (
            <p className="text-sm text-slate-500 mt-4">Nenhuma sugestão no momento — nada com desvio consistente o bastante.</p>
          ) : (
            <div className="mt-4 space-y-2">
              {levelReview.map(({ player, bias, suggestedLevel }) => (
                <div key={player.id} className="flex items-center justify-between gap-3 bg-slate-950 p-3 rounded-lg border border-slate-800">
                  <div className="min-w-0">
                    <div className="font-bold text-white truncate">{player.name}</div>
                    <div className="text-xs text-slate-500">
                      Cadastrado <span className="text-slate-300">{player.level}</span>
                      <i className="fa-solid fa-arrow-right mx-1.5"></i>
                      Sugerido <span className={bias.bias > 0 ? 'text-green-400 font-bold' : 'text-orange-400 font-bold'}>{suggestedLevel}</span>
                      <span className="mx-1.5 text-slate-700">•</span>
                      {bias.sampleSize} pelada(s) · desvio médio {bias.bias > 0 ? '+' : ''}{bias.bias.toFixed(2)}
                    </div>
                  </div>
                  <button
                    onClick={() => handleApplyLevelReview(player.id, suggestedLevel)}
                    disabled={isBusy}
                    className="px-3 py-1.5 bg-sky-600 hover:bg-sky-500 text-white font-bold rounded-lg text-xs transition-colors flex-none"
                  >
                    Aplicar
                  </button>
                </div>
              ))}
            </div>
          )
        )}
      </div>

      {/* FORMULÁRIO DE CADASTRO */}
      <div className="bg-slate-900 p-6 rounded-2xl border border-slate-800 mb-8 shadow-xl">
        <h3 className="text-green-500 font-bold uppercase tracking-wider mb-4 flex items-center gap-2">
          <i className="fa-solid fa-user-plus"></i> Novo Cadastro
        </h3>
        <form onSubmit={handleCreate} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-5">
            <label className="text-xs font-bold text-slate-500 uppercase block mb-1">Nome</label>
            <input
              value={newName} onChange={e => setNewName(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg p-3 text-white focus:border-orange-500 outline-none"
              placeholder="Ex: João Silva" required maxLength={60}
            />
          </div>
          <div className="md:col-span-3">
            <label className="text-xs font-bold text-slate-500 uppercase block mb-1">Posição</label>
            <select
              value={newPosition} onChange={e => setNewPosition(e.target.value as Position)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg p-3 text-white focus:border-orange-500 outline-none"
            >
              <option value="Zagueiro">Zagueiro</option>
              <option value="Meia">Meia</option>
              <option value="Atacante">Atacante</option>
            </select>
          </div>
          <div className="md:col-span-2">
            <label className="text-xs font-bold text-slate-500 uppercase block mb-1">Nível</label>
            <div className="bg-slate-950 border border-slate-700 rounded-lg p-3 flex items-center justify-center">
              <StarRating rating={newLevel} onChange={setNewLevel} />
            </div>
          </div>
          <div className="md:col-span-2">
            <button type="submit" disabled={isBusy} className="w-full bg-green-600 hover:bg-green-700 disabled:opacity-60 text-white font-bold py-3 rounded-lg shadow-lg">
              CADASTRAR
            </button>
          </div>
        </form>
      </div>

      {/* IMPORTAÇÃO EM LOTE */}
      <div className="bg-slate-900 p-6 rounded-2xl border border-slate-800 mb-8 shadow-xl">
        <h3 className="text-blue-400 font-bold uppercase tracking-wider mb-2 flex items-center gap-2">
          <i className="fa-solid fa-file-import"></i> Importar Lista
        </h3>
        <p className="text-xs text-slate-500 mb-4">
          Um jogador por linha. Use <code className="bg-slate-950 px-1 rounded">Nome Número</code> quando souber o código do jogador (ex: "Fabrício 7"),
          ou apenas <code className="bg-slate-950 px-1 rounded">Nome</code> para gerar automaticamente o próximo código oficial disponível.
        </p>
        <form onSubmit={handleImport} className="space-y-3">
          <textarea
            value={importText}
            onChange={e => setImportText(e.target.value)}
            className="w-full h-40 p-3 bg-slate-950 border border-slate-700 rounded-lg text-white font-mono text-sm focus:border-blue-500 outline-none resize-none"
            placeholder={'Fabrício 7\nJoão 8\nJosé 34\nPatrick'}
          />
          <button type="submit" disabled={!importText.trim() || isBusy} className="w-full md:w-auto px-6 py-3 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-800 disabled:text-slate-600 text-white font-bold rounded-lg transition-colors">
            <i className="fa-solid fa-upload mr-2"></i> Importar
          </button>
        </form>

        {importSummary && (
          <div className="mt-4 text-sm font-bold text-green-400">{importSummary}</div>
        )}
        {importErrors.length > 0 && (
          <div className="mt-2 bg-red-950/40 border border-red-900/50 rounded-lg p-3">
            <p className="text-xs font-bold text-red-400 uppercase mb-2">Linhas com erro:</p>
            <ul className="text-xs text-red-300 space-y-1 list-disc list-inside">
              {importErrors.map((err, idx) => <li key={idx}>{err}</li>)}
            </ul>
          </div>
        )}
      </div>

      {/* LISTA DE JOGADORES */}
      <div className="bg-slate-900 rounded-2xl border border-slate-800 overflow-hidden shadow-xl">
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex flex-col md:flex-row justify-between items-start md:items-center gap-3">
          <span className="font-bold text-slate-400 text-sm uppercase">Atletas Cadastrados ({players.length})</span>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex bg-slate-900 rounded-lg p-1 border border-slate-800">
              <button
                onClick={() => setSortBy('name')}
                className={`px-3 py-1.5 rounded-md text-xs font-bold uppercase tracking-wide transition-colors ${sortBy === 'name' ? 'bg-orange-500 text-white' : 'text-slate-500 hover:text-slate-300'}`}
              >
                Nome
              </button>
              <button
                onClick={() => setSortBy('code')}
                className={`px-3 py-1.5 rounded-md text-xs font-bold uppercase tracking-wide transition-colors ${sortBy === 'code' ? 'bg-orange-500 text-white' : 'text-slate-500 hover:text-slate-300'}`}
              >
                Número
              </button>
            </div>
            <button
              onClick={handleExportCSV}
              disabled={players.length === 0}
              className="px-3 py-1.5 bg-slate-800 hover:bg-blue-600 disabled:opacity-40 disabled:hover:bg-slate-800 text-slate-300 hover:text-white rounded-lg text-xs font-bold uppercase tracking-wide transition-colors flex items-center gap-1.5 border border-slate-700"
            >
              <i className="fa-solid fa-file-export"></i> Exportar CSV
            </button>
          </div>
        </div>
        <div className="divide-y divide-slate-800 max-h-[500px] overflow-y-auto custom-scrollbar">
          {isLoading && (
            <div className="p-12 text-center text-slate-500">
              <i className="fa-solid fa-spinner fa-spin text-2xl"></i>
            </div>
          )}
          {!isLoading && sortedPlayers.map(p => {
            const summary = voteSummary[p.id];
            return (
            <div key={p.id} className={`p-4 flex items-center justify-between transition-colors group ${editingId === p.id ? 'bg-blue-900/20 border-l-2 border-blue-500' : 'hover:bg-slate-800/50'}`}>

              <div className="flex items-center gap-4 flex-1 mr-4">
                <div className="bg-slate-800 text-slate-400 px-2 py-1 rounded text-xs font-mono font-bold border border-slate-700 min-w-[3rem] text-center">
                  #{p.code}
                </div>

                {editingId === p.id ? (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2 w-full animate-in fade-in">
                    <input
                      value={editName}
                      maxLength={60}
                      onChange={e => setEditName(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') saveEditing(); if (e.key === 'Escape') cancelEditing(); }}
                      className="bg-slate-950 border border-blue-500 rounded px-2 py-1 text-white focus:outline-none w-full"
                      autoFocus
                    />
                    <select
                      value={editPosition}
                      onChange={e => setEditPosition(e.target.value as Position)}
                      className="bg-slate-950 border border-blue-500 rounded px-2 py-1 text-white focus:outline-none"
                    >
                      <option value="Não definida">Não definida</option>
                      <option value="Zagueiro">Zagueiro</option>
                      <option value="Meia">Meia</option>
                      <option value="Atacante">Atacante</option>
                    </select>
                    <div className="flex items-center gap-2">
                        <StarRating rating={editLevel} onChange={setEditLevel} />
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="font-bold text-white text-lg">{p.name}</div>
                    <div className="text-xs text-slate-500 uppercase font-bold flex gap-2 items-center flex-wrap">
                      <span className="bg-slate-800 px-1.5 rounded">{p.position}</span>
                      <span className="text-slate-700">•</span>
                      <span className={getLevelColor(p.level)}>Nível {p.level}</span>
                      {summary && (
                        <>
                          <span className="text-slate-700">•</span>
                          <span className="text-yellow-500 normal-case font-semibold flex items-center gap-1">
                            <i className="fa-solid fa-square-poll-vertical"></i>
                            {summary.voteCount} voto(s): média {summary.avgLevel.toFixed(1)} • {summary.topPosition}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleApplyVote(p, summary)}
                            disabled={isBusy}
                            className="text-blue-400 hover:text-blue-300 normal-case underline"
                          >
                            aplicar ao cadastro
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2">
                {editingId === p.id ? (
                  <>
                    <button onClick={saveEditing} disabled={isBusy} aria-label="Salvar" className="p-2 bg-green-600 hover:bg-green-500 text-white rounded-lg transition-colors shadow-lg"><i className="fa-solid fa-check"></i></button>
                    <button onClick={cancelEditing} aria-label="Cancelar" className="p-2 bg-slate-700 hover:bg-slate-600 text-white rounded-lg transition-colors"><i className="fa-solid fa-xmark"></i></button>
                  </>
                ) : (
                  <>
                    <button onClick={() => startEditing(p)} aria-label={`Editar ${p.name}`} className="p-2 text-blue-400 hover:bg-blue-400/10 rounded-lg transition-colors"><i className="fa-solid fa-pen-to-square text-lg"></i></button>
                    <button onClick={() => handleDelete(p)} disabled={isBusy} aria-label={`Excluir ${p.name}`} className="p-2 text-slate-600 hover:text-red-400 hover:bg-red-400/10 rounded-lg transition-colors"><i className="fa-solid fa-trash"></i></button>
                  </>
                )}
              </div>
            </div>
            );
          })}
          {!isLoading && players.length === 0 && (
            <div className="p-12 text-center flex flex-col items-center gap-3">
              <i className="fa-solid fa-users-slash text-4xl text-slate-700"></i>
              <p className="text-slate-500">Nenhum jogador cadastrado ainda.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default AdminPanel;

import React, { useEffect, useRef, useState } from 'react';
import { parseConvocationList } from '../utils/whatsappParser';
import { findInRoster } from '../utils/roster';
import { db } from '../utils/database';
import { copyToClipboard, errorMessage } from '../utils/format';
import SpecialTeamCards from './SpecialTeamCards';
import { loadSpecialState, saveSpecialState, clearSpecialState, SpecialStage } from '../utils/specialStorage';
import { toSharedDraw, encodeSharedDraw, shareUrlFor } from '../utils/specialShare';
import {
  SpecialPlayer, SpecialTeam, GoalkeeperDraw, MAX_STARS_LIMIT,
  clampStars, defaultGuestStars, toSpecialPlayer, validateConfig, drawSpecialTeams, drawGoalkeepers, specialTeamsText,
} from '../utils/specialDraw';

const toInt = (v: string): number => (/^\d+$/.test(v.trim()) ? parseInt(v, 10) : NaN);

const NumberField: React.FC<{
  label: string; value: string; onChange: (v: string) => void; hint?: string;
}> = ({ label, value, onChange, hint }) => (
  <label className="block">
    <span className="block text-xs font-bold text-slate-500 uppercase mb-2">{label}</span>
    <input
      type="number"
      inputMode="numeric"
      min={0}
      value={value}
      onChange={e => onChange(e.target.value)}
      className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-white focus:border-purple-500 outline-none font-bold"
    />
    {hint && <span className="block text-[11px] text-slate-600 mt-1">{hint}</span>}
  </label>
);

const SpecialDraw: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  // Retoma o que foi salvo nas últimas 24h (lido uma vez, de forma síncrona).
  const saved = useRef(loadSpecialState()).current;
  const [stage, setStage] = useState<SpecialStage>(saved?.stage ?? 'setup');
  const [playerCountText, setPlayerCountText] = useState(saved?.playerCountText ?? '');
  const [teamCountText, setTeamCountText] = useState(saved?.teamCountText ?? '');
  const [maxStars, setMaxStars] = useState(saved?.maxStars ?? 5);
  const [useGoalkeepers, setUseGoalkeepers] = useState(saved?.useGoalkeepers ?? false);
  const [goalkeeperCountText, setGoalkeeperCountText] = useState(saved?.goalkeeperCountText ?? '');
  const [rawText, setRawText] = useState(saved?.rawText ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [players, setPlayers] = useState<SpecialPlayer[]>(saved?.players ?? []);
  const [newName, setNewName] = useState('');
  const [teams, setTeams] = useState<SpecialTeam[]>(saved?.teams ?? []);
  const [goalkeeperNames, setGoalkeeperNames] = useState<string[]>(saved?.goalkeeperNames ?? []);
  const [goalkeeperDraw, setGoalkeeperDraw] = useState<GoalkeeperDraw | null>(saved?.goalkeeperDraw ?? null);
  const [copied, setCopied] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);

  // Salva a cada alteração (as 24h contam da última mexida). Tela vazia não ocupa espaço.
  useEffect(() => {
    const untouched = stage === 'setup' && !playerCountText && !teamCountText && !rawText && !useGoalkeepers;
    if (untouched) { clearSpecialState(); return; }
    saveSpecialState({
      stage, playerCountText, teamCountText, maxStars, useGoalkeepers, goalkeeperCountText, rawText,
      players, teams, goalkeeperNames, goalkeeperDraw,
    });
  }, [stage, playerCountText, teamCountText, maxStars, useGoalkeepers, goalkeeperCountText, rawText, players, teams, goalkeeperNames, goalkeeperDraw]);

  // Link de conferência: sempre reflete o resultado atual (inclusive os goleiros, depois de sorteados).
  useEffect(() => {
    if (stage !== 'result' || teams.length === 0) { setShareUrl(null); return; }
    let alive = true;
    encodeSharedDraw(toSharedDraw(teams, goalkeeperDraw, maxStars)).then(p => { if (alive) setShareUrl(shareUrlFor(p)); });
    return () => { alive = false; };
  }, [stage, teams, goalkeeperDraw, maxStars]);

  const playerCount = toInt(playerCountText);
  const teamCount = toInt(teamCountText);
  const goalkeeperCount = useGoalkeepers ? toInt(goalkeeperCountText) : 0;

  const startReview = async () => {
    const problem = validateConfig({ playerCount, teamCount, maxStars, goalkeeperCount });
    if (problem) { setError(problem); return; }
    setError(null);
    setBusy(true);
    try {
      const imported: SpecialPlayer[] = [];
      if (rawText.trim()) {
        const roster = await db.getAllPlayers();
        const { lines } = parseConvocationList(rawText);
        const seen = new Set<string>();
        lines.forEach((line, i) => {
          const found = findInRoster(roster, line.name, line.code);
          const key = found ? found.id : `nome:${line.name.toLowerCase()}`;
          if (seen.has(key)) return;
          seen.add(key);
          imported.push(found
            ? toSpecialPlayer(found, maxStars)
            : { id: `guest-${i}`, name: line.name, code: '---', stars: defaultGuestStars(maxStars) });
        });
      }
      setPlayers(imported);
      setStage('review');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const setStars = (id: string, stars: number) =>
    setPlayers(prev => prev.map(p => (p.id === id ? { ...p, stars: clampStars(stars, maxStars) } : p)));

  const addPlayer = () => {
    const name = newName.trim();
    if (!name) return;
    setPlayers(prev => [...prev, { id: `guest-${Date.now()}-${prev.length}`, name, code: '---', stars: defaultGuestStars(maxStars) }]);
    setNewName('');
  };

  const difference = players.length - playerCount;

  const runDraw = () => {
    if (difference !== 0) return;
    setTeams(drawSpecialTeams(players, teamCount));
    setGoalkeeperDraw(null);
    setGoalkeeperNames(prev => (prev.length === goalkeeperCount ? prev : Array.from({ length: goalkeeperCount }, () => '')));
    setStage('result');
  };

  const runGoalkeeperDraw = () => {
    const filled = goalkeeperNames.map(n => n.trim()).filter(Boolean);
    if (filled.length === 0) return;
    setGoalkeeperDraw(drawGoalkeepers(filled, teams.length));
  };

  const copyResult = async () => {
    if (await copyToClipboard(specialTeamsText(teams, goalkeeperDraw))) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const copyLink = async () => {
    if (!shareUrl) return;
    if (await copyToClipboard(shareUrl)) {
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2000);
    } else {
      prompt('Copie o link:', shareUrl);
    }
  };

  const clearAll = () => {
    if (!confirm('Apagar tudo do sorteio especial (configuração, lista, estrelas, times e goleiros)? Links já enviados continuam funcionando.')) return;
    clearSpecialState();
    setStage('setup');
    setPlayerCountText(''); setTeamCountText(''); setMaxStars(5);
    setUseGoalkeepers(false); setGoalkeeperCountText(''); setRawText('');
    setPlayers([]); setNewName(''); setTeams([]);
    setGoalkeeperNames([]); setGoalkeeperDraw(null);
    setError(null);
  };

  const header = (title: string, onLeft: () => void, leftLabel: string) => (
    <div className="flex items-center justify-between mb-6 gap-3 flex-wrap">
      <h2 className="text-xl font-bold text-purple-400 flex items-center gap-2">
        <i className="fa-solid fa-wand-magic-sparkles"></i> {title}
      </h2>
      <div className="flex items-center gap-3">
        <button onClick={clearAll} className="text-slate-500 hover:text-red-400 text-xs font-bold uppercase tracking-widest flex items-center gap-1 transition-colors">
          <i className="fa-solid fa-trash"></i> Limpar Tudo
        </button>
        <button onClick={onLeft} className="bg-slate-800 text-white px-4 py-2 rounded-lg text-sm font-bold hover:bg-slate-700 flex-none">
          <i className="fa-solid fa-arrow-left mr-2"></i> {leftLabel}
        </button>
      </div>
    </div>
  );

  if (stage === 'setup') {
    return (
      <div className="bg-slate-900 rounded-2xl shadow-2xl p-6 border border-slate-800">
        {header('Sorteio Especial', onBack, 'Voltar')}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
          <NumberField label="Quantidade de jogadores" value={playerCountText} onChange={setPlayerCountText} />
          <NumberField label="Quantidade de times" value={teamCountText} onChange={setTeamCountText} />
          <label className="block">
            <span className="block text-xs font-bold text-slate-500 uppercase mb-2">Estrelas (máximo)</span>
            <select
              value={maxStars}
              onChange={e => setMaxStars(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-white focus:border-purple-500 outline-none font-bold"
            >
              {Array.from({ length: MAX_STARS_LIMIT }, (_, i) => i + 1).map(n => (
                <option key={n} value={n}>{n} {n === 1 ? 'estrela' : 'estrelas'}</option>
              ))}
            </select>
            <span className="block text-[11px] text-slate-600 mt-1">Cada jogador recebe de 1 até este valor.</span>
          </label>
        </div>

        <div className="mb-6 rounded-xl border border-slate-800 bg-slate-950/50 p-4">
          <label className="flex items-center gap-3 cursor-pointer">
            <input type="checkbox" checked={useGoalkeepers} onChange={e => setUseGoalkeepers(e.target.checked)} className="w-4 h-4 accent-purple-500" />
            <span className="text-sm font-bold text-slate-300"><i className="fa-solid fa-hand mr-2 text-purple-400"></i>Sortear goleiros</span>
          </label>
          {useGoalkeepers && (
            <div className="mt-3 max-w-xs">
              <NumberField
                label="Quantidade de goleiros"
                value={goalkeeperCountText}
                onChange={setGoalkeeperCountText}
                hint="Os nomes são preenchidos depois do sorteio dos times."
              />
            </div>
          )}
        </div>

        <div className="mb-6">
          <label className="block text-sm font-bold text-slate-300 uppercase tracking-wider mb-2">Lista de jogadores (opcional)</label>
          <p className="text-xs text-slate-500 mb-2">
            Cole a lista do WhatsApp como no sorteio normal. Quem estiver no cadastro vem com as estrelas convertidas para a escala escolhida;
            você ajusta tudo na próxima tela e também pode adicionar jogadores à mão.
          </p>
          <textarea
            value={rawText}
            onChange={e => setRawText(e.target.value)}
            placeholder="Cole a lista completa..."
            className="w-full h-44 p-4 bg-slate-950 border-2 border-slate-800 rounded-xl focus:ring-2 focus:ring-purple-500 focus:border-transparent outline-none resize-none font-mono text-sm text-gray-200 placeholder-slate-700"
          />
        </div>

        {error && <p className="text-sm text-red-400 mb-4"><i className="fa-solid fa-triangle-exclamation mr-2"></i>{error}</p>}

        <button
          onClick={startReview}
          disabled={busy}
          className="w-full py-4 bg-purple-600 hover:bg-purple-500 disabled:bg-slate-800 disabled:text-slate-600 text-white font-bold rounded-xl shadow-lg transition-all active:scale-95 flex items-center justify-center gap-2"
        >
          CONTINUAR <i className={`fa-solid ${busy ? 'fa-spinner fa-spin' : 'fa-arrow-right'}`}></i>
        </button>
      </div>
    );
  }

  if (stage === 'review') {
    return (
      <div className="bg-slate-900 rounded-2xl shadow-2xl border border-slate-800 overflow-hidden">
        <div className="p-6 pb-4">{header('Conferir Jogadores', () => setStage('setup'), 'Voltar')}</div>
        <div className="px-6 pb-3 text-xs flex flex-wrap gap-x-4 gap-y-1 text-slate-400">
          <span className={difference === 0 ? 'text-green-400 font-bold' : 'text-orange-400 font-bold'}>
            <i className="fa-solid fa-users mr-1.5"></i>{players.length} de {playerCount} jogadores
          </span>
          <span><i className="fa-solid fa-shield-halved mr-1.5"></i>{teamCount} times</span>
          <span><i className="fa-solid fa-star mr-1.5"></i>estrelas de 1 a {maxStars}</span>
        </div>
        {difference !== 0 && (
          <p className="px-6 pb-3 text-sm text-orange-300">
            {difference < 0 ? `Faltam ${-difference} jogador(es).` : `Sobram ${difference} jogador(es) — remova ou aumente a quantidade na tela anterior.`}
          </p>
        )}

        <div className="divide-y divide-slate-800 max-h-[55vh] overflow-y-auto custom-scrollbar border-t border-slate-800">
          {players.length === 0 && <p className="p-6 text-center text-slate-600 text-sm">Nenhum jogador ainda. Adicione abaixo.</p>}
          {players.map((p, idx) => (
            <div key={p.id} className="p-3 flex items-center gap-3">
              <span className="text-xs text-slate-600 w-6 flex-none">{idx + 1}</span>
              <input
                value={p.name}
                maxLength={60}
                onChange={e => setPlayers(prev => prev.map(x => (x.id === p.id ? { ...x, name: e.target.value } : x)))}
                aria-label={`Nome do jogador ${idx + 1}`}
                className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-white text-sm focus:border-purple-500 outline-none"
              />
              <span className="text-[10px] font-mono text-slate-600 w-10 flex-none text-center">{p.code === '---' ? 'novo' : `#${p.code}`}</span>
              <select
                value={p.stars}
                onChange={e => setStars(p.id, Number(e.target.value))}
                aria-label={`Estrelas de ${p.name}`}
                className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-orange-400 font-bold text-sm focus:border-purple-500 outline-none flex-none"
              >
                {Array.from({ length: maxStars }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n} ★</option>)}
              </select>
              <button
                onClick={() => setPlayers(prev => prev.filter(x => x.id !== p.id))}
                aria-label={`Remover ${p.name}`}
                className="text-slate-600 hover:text-red-400 px-2 flex-none"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>
          ))}
        </div>

        <div className="p-4 border-t border-slate-800 flex gap-2">
          <input
            value={newName}
            maxLength={60}
            onChange={e => setNewName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') addPlayer(); }}
            placeholder="Adicionar jogador pelo nome"
            className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm focus:border-purple-500 outline-none"
          />
          <button onClick={addPlayer} disabled={!newName.trim()} className="px-4 py-2 bg-slate-800 hover:bg-purple-600 disabled:opacity-40 text-white font-bold rounded-lg text-sm">
            <i className="fa-solid fa-plus"></i>
          </button>
        </div>

        <div className="p-6 pt-2">
          <button
            onClick={runDraw}
            disabled={difference !== 0}
            className="w-full py-4 bg-purple-600 hover:bg-purple-500 disabled:bg-slate-800 disabled:text-slate-600 text-white font-bold rounded-xl shadow-lg transition-all active:scale-95 flex items-center justify-center gap-2"
          >
            <i className="fa-solid fa-dice"></i> SORTEAR TIMES
          </button>
        </div>
      </div>
    );
  }

  // stage === 'result'
  return (
    <div>
      <div className="bg-slate-900 rounded-2xl border border-slate-800 p-6 mb-6">
        {header('Times Sorteados', () => setStage('review'), 'Voltar')}
        <div className="flex flex-wrap gap-2">
          <button onClick={runDraw} className="px-4 py-2 bg-purple-600 hover:bg-purple-500 text-white font-bold rounded-lg text-sm flex items-center gap-2">
            <i className="fa-solid fa-rotate"></i> Sortear de novo
          </button>
          <button onClick={copyResult} className="px-4 py-2 bg-green-600 hover:bg-green-500 text-white font-bold rounded-lg text-sm flex items-center gap-2">
            <i className={copied ? 'fa-solid fa-check' : 'fa-brands fa-whatsapp'}></i> {copied ? 'Copiado!' : 'Copiar times'}
          </button>
          <button onClick={copyLink} disabled={!shareUrl} className="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-bold rounded-lg text-sm flex items-center gap-2">
            <i className={linkCopied ? 'fa-solid fa-check' : 'fa-solid fa-link'}></i> {linkCopied ? 'Link copiado!' : 'Copiar link para conferência'}
          </button>
        </div>
        <p className="text-[11px] text-slate-600 mt-3">
          O link abre uma página só de leitura com este sorteio (sem precisar de login). Se sortear os goleiros ou sortear de novo, copie o link outra vez.
        </p>
      </div>

      <SpecialTeamCards teams={teams} goalkeepers={goalkeeperDraw} />

      {goalkeeperCount > 0 && (
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-6">
          <h3 className="text-purple-400 font-bold uppercase tracking-wider mb-2 flex items-center gap-2">
            <i className="fa-solid fa-hand"></i> Goleiros
          </h3>
          <p className="text-xs text-slate-500 mb-4">
            Preencha os nomes. Com {teams.length} goleiros, cada time recebe um; com outra quantidade, o sorteio define a ordem em que eles entram.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mb-4">
            {goalkeeperNames.map((name, i) => (
              <input
                key={i}
                value={name}
                maxLength={60}
                onChange={e => { setGoalkeeperNames(prev => prev.map((n, j) => (j === i ? e.target.value : n))); setGoalkeeperDraw(null); }}
                placeholder={`Goleiro ${i + 1}`}
                aria-label={`Nome do goleiro ${i + 1}`}
                className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm focus:border-purple-500 outline-none"
              />
            ))}
          </div>
          <button
            onClick={runGoalkeeperDraw}
            disabled={goalkeeperNames.every(n => !n.trim())}
            className="px-4 py-2 bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white font-bold rounded-lg text-sm flex items-center gap-2"
          >
            <i className="fa-solid fa-dice"></i> {goalkeeperDraw ? 'Sortear goleiros de novo' : 'Sortear goleiros'}
          </button>

        </div>
      )}
    </div>
  );
};

export default SpecialDraw;

import React, { useState, useEffect, useMemo } from 'react';
import { Player, Pelada } from '../types';
import { db } from '../utils/database';
import { peladasDb } from '../utils/peladas';
import { computePresences, computeTotalsFromHistory, filterByPeriod, Period, PRESENCE_START_DATE } from '../utils/peladaStats';
import { errorMessage, formatDate, todayLocal } from '../utils/format';

type Tab = 'titles' | 'goals' | 'cards' | 'presences';

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'titles', label: 'Títulos', icon: 'fa-trophy' },
  { id: 'goals', label: 'Gols', icon: 'fa-futbol' },
  { id: 'cards', label: 'Cartões', icon: 'fa-square' },
  { id: 'presences', label: 'Presenças', icon: 'fa-calendar-check' },
];

// Linha exibida no ranking: um jogador do cadastro (títulos/gols/cartões) ou uma entrada de presença.
interface Row {
  id: string;
  name: string;
  code: string;
  value: number;
  yellowCards: number;
  redCards: number;
}

// Filtro de período: 'all' (tudo), 'month' (mês atual), 'year:AAAA' ou 'custom' (datas escolhidas).
type PeriodKey = string;

const periodFor = (key: PeriodKey, customFrom: string, customTo: string): Period => {
  const today = todayLocal();
  if (key === 'month') return { from: `${today.slice(0, 7)}-01`, to: `${today.slice(0, 7)}-31` };
  if (key.startsWith('year:')) {
    const year = key.slice(5);
    return { from: `${year}-01-01`, to: `${year}-12-31` };
  }
  if (key === 'custom') return { from: customFrom || undefined, to: customTo || undefined };
  return {};
};

const describePeriod = (period: Period): string => {
  if (period.from && period.to) return `de ${formatDate(period.from)} a ${formatDate(period.to)}`;
  if (period.from) return `a partir de ${formatDate(period.from)}`;
  if (period.to) return `até ${formatDate(period.to)}`;
  return 'em todo o período';
};

const medalColor = (idx: number) => {
  if (idx === 0) return 'text-yellow-400';
  if (idx === 1) return 'text-slate-300';
  if (idx === 2) return 'text-orange-600';
  return 'text-slate-600';
};

// Quantos dias de pelada contam presença dentro do período.
const computePresenceDays = (peladas: Pick<Pelada, 'date'>[]) => peladas.filter(p => p.date >= PRESENCE_START_DATE).length;

const RankingPage: React.FC = () => {
  const [players, setPlayers] = useState<Player[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('titles');
  const [loadError, setLoadError] = useState<string | null>(null);
  // As presenças vêm do histórico de peladas; se ele falhar, as outras abas continuam funcionando.
  const [peladas, setPeladas] = useState<Pelada[]>([]);
  const [peladasError, setPeladasError] = useState<string | null>(null);
  const [periodKey, setPeriodKey] = useState<PeriodKey>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  useEffect(() => {
    Promise.allSettled([db.getAllPlayers(), peladasDb.getAll()])
      .then(([playersResult, peladasResult]) => {
        if (playersResult.status === 'fulfilled') setPlayers(playersResult.value);
        else setLoadError(errorMessage(playersResult.reason));
        if (peladasResult.status === 'fulfilled') setPeladas(peladasResult.value);
        else setPeladasError(errorMessage(peladasResult.reason));
      })
      .finally(() => setIsLoading(false));
  }, []);

  const period = useMemo(() => periodFor(periodKey, customFrom, customTo), [periodKey, customFrom, customTo]);
  const isAllTime = periodKey === 'all';
  const peladasInPeriod = useMemo(() => filterByPeriod(peladas, period), [peladas, period]);

  // Anos com pelada no histórico (mais o atual e o início das presenças), do mais recente ao mais antigo.
  const years = useMemo(() => {
    const set = new Set(peladas.map(p => p.date.slice(0, 4)));
    set.add(todayLocal().slice(0, 4));
    set.add(PRESENCE_START_DATE.slice(0, 4));
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [peladas]);

  // Nome e código atuais do cadastro; para jogador excluído, os gravados no histórico.
  const identity = useMemo(() => {
    const map = new Map<string, { name: string; code: string }>();
    peladas.forEach(pl => pl.teams.forEach(t => t.players.forEach(p => { if (!map.has(p.playerId)) map.set(p.playerId, { name: p.name, code: p.code }); })));
    players.forEach(p => map.set(p.id, { name: p.name, code: p.code }));
    return map;
  }, [players, peladas]);

  const ranked = useMemo<Row[]>(() => {
    let rows: Row[];
    if (tab === 'presences') {
      rows = [...computePresences(peladasInPeriod).values()].map(e => {
        const who = identity.get(e.playerId) ?? e;
        return { id: e.playerId, name: who.name, code: who.code, value: e.count, yellowCards: 0, redCards: 0 };
      });
    } else {
      // Todo o período: totais do cadastro (incluem números lançados antes do histórico existir).
      // Período escolhido: somados só das peladas concluídas dentro dele.
      const stats = isAllTime
        ? players.map(p => ({ id: p.id, goals: p.goals ?? 0, yellowCards: p.yellowCards ?? 0, redCards: p.redCards ?? 0, titles: p.titles ?? 0 }))
        : [...computeTotalsFromHistory(peladasInPeriod).entries()].map(([id, t]) => ({ id, ...t }));
      rows = stats
        .filter(st => identity.has(st.id))
        .map(st => {
          const value = tab === 'titles' ? st.titles : tab === 'goals' ? st.goals : st.yellowCards + st.redCards;
          const who = identity.get(st.id)!;
          return { id: st.id, name: who.name, code: who.code, value, yellowCards: st.yellowCards, redCards: st.redCards };
        });
    }
    // Desempate: nos cartões, quem tem mais vermelhos fica à frente; depois, ordem alfabética.
    return rows
      .filter(r => r.value > 0)
      .sort((a, b) => b.value - a.value || (tab === 'cards' ? b.redCards - a.redCards : 0) || a.name.localeCompare(b.name));
  }, [players, peladasInPeriod, identity, isAllTime, tab]);

  // Presenças e períodos dependem do histórico; "todo o período" de títulos/gols/cartões, só do cadastro.
  const currentError = tab === 'presences' || !isAllTime ? peladasError ?? loadError : loadError;
  const presenceDays = computePresenceDays(peladasInPeriod);
  return (
    <div className="animate-in fade-in duration-300 pb-12">
      <div className="text-center py-6">
        <h2 className="text-2xl font-black text-white uppercase italic">Ranking</h2>
        <p className="text-slate-400 text-sm mt-1">Títulos, gols, cartões e presenças acumulados nas peladas.</p>
      </div>

      <div className="max-w-md mx-auto mb-4 space-y-2">
        <label className="flex items-center gap-2 text-xs text-slate-400 font-bold uppercase tracking-wide">
          <i className="fa-solid fa-calendar"></i> Período
          <select
            value={periodKey}
            onChange={e => setPeriodKey(e.target.value)}
            className="flex-1 bg-slate-950 border border-slate-700 rounded-lg p-2 text-white text-sm normal-case font-bold focus:border-orange-500 outline-none"
          >
            <option value="all">Todo o período</option>
            <option value="month">Este mês</option>
            {years.map(y => <option key={y} value={`year:${y}`}>{y}</option>)}
            <option value="custom">Escolher datas…</option>
          </select>
        </label>
        {periodKey === 'custom' && (
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span>De</span>
            <input type="date" value={customFrom} onChange={e => setCustomFrom(e.target.value)} className="flex-1 bg-slate-950 border border-slate-700 rounded-lg p-2 text-white focus:border-orange-500 outline-none" />
            <span>até</span>
            <input type="date" value={customTo} onChange={e => setCustomTo(e.target.value)} className="flex-1 bg-slate-950 border border-slate-700 rounded-lg p-2 text-white focus:border-orange-500 outline-none" />
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 bg-slate-950 rounded-lg p-1 border border-slate-800 mb-6 max-w-md mx-auto">
        {TABS.map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-bold uppercase tracking-wide transition-colors ${tab === t.id ? 'bg-orange-500 text-white shadow-lg' : 'text-slate-500 hover:text-slate-300'}`}
          >
            <i className={`fa-solid ${t.icon}`}></i> {t.label}
          </button>
        ))}
      </div>

      <div className="max-w-md mx-auto">
        {isLoading ? (
          <div className="text-center text-slate-500 py-12"><i className="fa-solid fa-spinner fa-spin text-3xl"></i></div>
        ) : currentError ? (
          <div className="text-center text-red-400 py-12 text-sm">
            <i className="fa-solid fa-triangle-exclamation text-3xl mb-3 block"></i>
            Não foi possível carregar o ranking. {currentError}
          </div>
        ) : ranked.length === 0 ? (
          <div className="text-center text-slate-500 py-12">
            <i className="fa-solid fa-chart-simple text-4xl mb-3 block"></i>
            {tab === 'presences' && todayLocal() < PRESENCE_START_DATE
              ? `As presenças começam a contar em ${formatDate(PRESENCE_START_DATE)}.`
              : `Nenhum dado nessa categoria ${describePeriod(period)}.`}
          </div>
        ) : (
          <div className="space-y-2">
            {tab !== 'presences' && !isAllTime && (
              <p className="text-center text-slate-500 text-xs mb-3">Somado das peladas concluídas {describePeriod(period)}.</p>
            )}
            {tab === 'presences' && (
              <p className="text-center text-slate-500 text-xs mb-3">
                {presenceDays} dia(s) de pelada {describePeriod(period)}. Cada dia em que o jogador participou vale 1 presença, não importa quantas partidas ele jogou. Contam a partir de {formatDate(PRESENCE_START_DATE)}.
              </p>
            )}
            {ranked.map((p, idx) => (
              <div key={p.id} className="bg-slate-900 rounded-xl border border-slate-800 p-3 flex items-center gap-3">
                <span className={`font-black text-lg w-7 text-center flex-none ${medalColor(idx)}`}>
                  {idx < 3 ? <i className="fa-solid fa-medal"></i> : idx + 1}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-white truncate">{p.name}</div>
                  <div className="text-[10px] text-slate-500 font-mono">#{p.code}</div>
                </div>
                <div className="flex-none">
                  {tab === 'cards' ? (
                    <div className="flex items-center gap-2 font-black text-lg">
                      <span className="text-yellow-400">{p.yellowCards}</span>
                      <span className="text-red-400">{p.redCards}</span>
                    </div>
                  ) : (
                    <span className="font-black text-xl text-orange-400">{p.value}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default RankingPage;

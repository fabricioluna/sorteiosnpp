import React, { useEffect, useMemo, useState } from 'react';
import { PeladaMatch } from '../types';
import { buildMatches, computeStandings, isPlayed } from '../utils/matches';
import { errorMessage } from '../utils/format';

interface MatchScheduleProps {
  teams: { id: number; name: string }[];
  savedMatches?: PeladaMatch[];
  // Por que não dá para lançar placar agora (ex: time do dia ainda não confirmado); some quando editável.
  lockedReason?: string;
  // Admin já liberado: mostra os campos de placar. Sem isso, mostra o botão que pede a senha.
  canEdit: boolean;
  onRequestEdit?: () => void;
  onSave: (matches: PeladaMatch[]) => Promise<void>;
}

type Draft = { home: string; away: string }[];

const toDraft = (matches: PeladaMatch[]): Draft =>
  matches.map(m => ({ home: m.homeGoals === null ? '' : String(m.homeGoals), away: m.awayGoals === null ? '' : String(m.awayGoals) }));

const parseGoals = (v: string): number | null => {
  if (v.trim() === '') return null;
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const MatchSchedule: React.FC<MatchScheduleProps> = ({ teams, savedMatches, lockedReason, canEdit, onRequestEdit, onSave }) => {
  const matches = useMemo(() => buildMatches(savedMatches), [savedMatches]);
  const [draft, setDraft] = useState<Draft>(() => toDraft(matches));
  const [isSaving, setIsSaving] = useState(false);
  useEffect(() => setDraft(toDraft(matches)), [matches]);

  const nameOf = (id: number) => teams.find(t => t.id === id)?.name ?? `Time ${id}`;

  // Enquanto edita, a tabela já mostra o efeito dos placares digitados (antes de salvar).
  const draftMatches: PeladaMatch[] = matches.map((m, i) => ({ ...m, homeGoals: parseGoals(draft[i].home), awayGoals: parseGoals(draft[i].away) }));
  const shown = canEdit ? draftMatches : matches;
  const standings = computeStandings(teams, shown);
  const playedCount = shown.filter(isPlayed).length;
  const isDirty = JSON.stringify(draftMatches) !== JSON.stringify(matches);

  const setScore = (idx: number, side: 'home' | 'away', value: string) =>
    setDraft(prev => prev.map((d, i) => (i === idx ? { ...d, [side]: value.replace(/\D/g, '').slice(0, 2) } : d)));

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await onSave(draftMatches);
    } catch (e) {
      console.error('Erro ao salvar placares', e);
      alert(`Não foi possível salvar os placares.\n\n${errorMessage(e)}`);
    } finally {
      setIsSaving(false);
    }
  };

  const scoreInput = (idx: number, side: 'home' | 'away', label: string) => (
    <input
      type="text"
      inputMode="numeric"
      aria-label={label}
      value={draft[idx][side]}
      onChange={e => setScore(idx, side, e.target.value)}
      className="w-11 bg-slate-950 border border-slate-700 rounded-lg p-1.5 text-white text-center font-black focus:border-orange-500 outline-none"
    />
  );

  return (
    <div className="bg-slate-900 rounded-2xl border border-slate-800 shadow-xl overflow-hidden">
      <div className="p-4 bg-slate-950 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-black text-white uppercase italic tracking-wide flex items-center gap-2">
          <i className="fa-solid fa-list-ol text-orange-400"></i> Fase Inicial
        </h3>
        {!canEdit && !lockedReason && onRequestEdit && (
          <button onClick={onRequestEdit} className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white text-sm font-bold rounded-lg border border-slate-700 flex items-center gap-2">
            <i className="fa-solid fa-pen"></i> Cadastrar Placares
          </button>
        )}
      </div>

      {lockedReason && <p className="px-4 pt-3 text-xs text-slate-500"><i className="fa-solid fa-lock mr-1.5"></i>{lockedReason}</p>}

      <ol className="divide-y divide-slate-800">
        {matches.map((m, idx) => {
          const s = shown[idx];
          return (
            <li key={`${m.homeTeamId}-${m.awayTeamId}`} className="p-3 flex items-center gap-2 text-sm">
              <span className="w-5 text-slate-600 font-black flex-none">{idx + 1}.</span>
              <span className="flex-1 text-right font-bold text-white truncate">{nameOf(m.homeTeamId)}</span>
              {canEdit ? (
                <span className="flex items-center gap-1.5 flex-none">
                  {scoreInput(idx, 'home', `Gols de ${nameOf(m.homeTeamId)} no jogo ${idx + 1}`)}
                  <span className="text-slate-500 font-black">x</span>
                  {scoreInput(idx, 'away', `Gols de ${nameOf(m.awayTeamId)} no jogo ${idx + 1}`)}
                </span>
              ) : (
                <span className="flex-none w-20 text-center font-black text-orange-400">
                  {isPlayed(s) ? `${s.homeGoals} x ${s.awayGoals}` : <span className="text-slate-600">x</span>}
                </span>
              )}
              <span className="flex-1 font-bold text-white truncate">{nameOf(m.awayTeamId)}</span>
            </li>
          );
        })}
      </ol>

      {canEdit && (
        <div className="p-3 border-t border-slate-800">
          <button
            onClick={handleSave}
            disabled={isSaving || !isDirty}
            className="w-full py-3 bg-green-600 hover:bg-green-700 disabled:bg-slate-800 disabled:text-slate-600 text-white font-bold rounded-xl flex items-center justify-center gap-2"
          >
            <i className={`fa-solid ${isSaving ? 'fa-spinner fa-spin' : 'fa-check'}`}></i>
            {isSaving ? 'Salvando...' : isDirty ? 'Salvar Placares' : 'Placares salvos'}
          </button>
        </div>
      )}

      <div className="border-t border-slate-800 p-3">
        <div className="flex items-center justify-between mb-2">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">Classificação</h4>
          <span className="text-[10px] text-slate-500">{playedCount} de {matches.length} jogos · V 3 · E 1 · D 0</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-slate-500 uppercase text-[10px]">
                <th className="text-left font-bold py-1 pr-2">#</th>
                <th className="text-left font-bold py-1">Time</th>
                <th className="font-bold py-1 px-1" title="Pontos">P</th>
                <th className="font-bold py-1 px-1" title="Jogos">J</th>
                <th className="font-bold py-1 px-1" title="Vitórias">V</th>
                <th className="font-bold py-1 px-1" title="Empates">E</th>
                <th className="font-bold py-1 px-1" title="Derrotas">D</th>
                <th className="font-bold py-1 px-1" title="Gols pró">GP</th>
                <th className="font-bold py-1 px-1" title="Gols contra">GC</th>
                <th className="font-bold py-1 px-1" title="Saldo de gols">SG</th>
              </tr>
            </thead>
            <tbody>
              {standings.map((r, idx) => (
                <tr key={r.teamId} className="border-t border-slate-800 text-center text-slate-300">
                  <td className={`text-left py-2 pr-2 font-black ${idx === 0 && playedCount > 0 ? 'text-yellow-400' : 'text-slate-500'}`}>{idx + 1}</td>
                  <td className="text-left py-2 font-bold text-white truncate max-w-[9rem]">{r.name}</td>
                  <td className="px-1 font-black text-orange-400">{r.points}</td>
                  <td className="px-1">{r.played}</td>
                  <td className="px-1">{r.wins}</td>
                  <td className="px-1">{r.draws}</td>
                  <td className="px-1">{r.losses}</td>
                  <td className="px-1">{r.goalsFor}</td>
                  <td className="px-1">{r.goalsAgainst}</td>
                  <td className="px-1">{r.goalDiff > 0 ? `+${r.goalDiff}` : r.goalDiff}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[10px] text-slate-600 mt-2">Desempate: saldo de gols, gols marcados e confronto direto.</p>
      </div>
    </div>
  );
};

export default MatchSchedule;

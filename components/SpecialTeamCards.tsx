import React from 'react';
import { SpecialTeam, GoalkeeperDraw } from '../utils/specialDraw';

const TEAM_HEADER_COLORS = ['bg-blue-800', 'bg-orange-600', 'bg-slate-700', 'bg-yellow-600', 'bg-emerald-700', 'bg-purple-700'];

// Times e ordem de goleiros do sorteio especial (usado no resultado e na página de conferência).
const SpecialTeamCards: React.FC<{ teams: SpecialTeam[]; goalkeepers: GoalkeeperDraw | null }> = ({ teams, goalkeepers }) => (
  <>
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
      {teams.map((t, i) => {
        const average = t.players.length ? t.totalStars / t.players.length : 0;
        return (
          <div key={t.id} className="bg-slate-900 rounded-2xl border border-slate-800 overflow-hidden">
            <div className={`${TEAM_HEADER_COLORS[i % TEAM_HEADER_COLORS.length]} px-4 py-3 flex justify-between items-center`}>
              <span className="font-black uppercase tracking-wider text-white">{t.name}</span>
              <span className="text-xs text-white/80 font-bold">{t.totalStars}★ · média {average.toFixed(1)}</span>
            </div>
            {goalkeepers?.byTeam && (
              <div className="px-4 py-2 bg-purple-500/10 border-b border-purple-500/30 text-sm text-purple-200 font-bold">
                <i className="fa-solid fa-hand mr-2"></i>Goleiro: {goalkeepers.byTeam[i]}
              </div>
            )}
            <ul className="divide-y divide-slate-800">
              {t.players.map(p => (
                <li key={p.id} className="px-4 py-2 flex justify-between items-center text-sm">
                  <span className="text-white truncate">{p.name}</span>
                  <span className="text-orange-400 font-bold whitespace-nowrap">{p.stars}<i className="fa-solid fa-star ml-0.5 text-[10px]"></i></span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>

    {goalkeepers && !goalkeepers.byTeam && goalkeepers.order.length > 0 && (
      <div className="mb-6 rounded-xl border border-slate-800 bg-slate-900 p-4">
        <p className="text-xs text-slate-500 mb-2 font-bold uppercase">Ordem dos goleiros</p>
        <ol className="space-y-1">
          {goalkeepers.order.map((n, i) => (
            <li key={`${n}-${i}`} className="text-white text-sm"><span className="text-purple-400 font-bold mr-2">{i + 1}º</span>{n}</li>
          ))}
        </ol>
      </div>
    )}
  </>
);

export default SpecialTeamCards;

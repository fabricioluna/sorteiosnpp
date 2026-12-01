import React, { useEffect, useState } from 'react';
import SpecialTeamCards from './SpecialTeamCards';
import { decodeSharedDraw, payloadFromHash, sharedToTeams, SharedDraw } from '../utils/specialShare';

// Página de conferência aberta pelo link compartilhado: só leitura.
const SpecialDrawView: React.FC = () => {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'invalid' } | { status: 'ok'; draw: SharedDraw }>({ status: 'loading' });

  useEffect(() => {
    decodeSharedDraw(payloadFromHash(window.location.hash)).then(draw =>
      setState(draw ? { status: 'ok', draw } : { status: 'invalid' })
    );
  }, []);

  if (state.status === 'loading') {
    return <div className="text-center text-slate-500 py-24"><i className="fa-solid fa-spinner fa-spin text-3xl"></i></div>;
  }

  if (state.status === 'invalid') {
    return (
      <div className="bg-slate-900 rounded-2xl border border-slate-800 p-8 text-center">
        <i className="fa-solid fa-link-slash text-3xl text-red-400 mb-3"></i>
        <h2 className="text-xl font-bold text-white mb-2">Link inválido</h2>
        <p className="text-sm text-slate-400 mb-6">O link está incompleto ou foi alterado. Peça para quem fez o sorteio enviar de novo (copie o link inteiro).</p>
        <a href={window.location.pathname} className="inline-block px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-lg text-sm">Ir para o sorteador</a>
      </div>
    );
  }

  const { teams, goalkeepers } = sharedToTeams(state.draw);
  const when = new Date(state.draw.createdAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

  return (
    <div>
      <div className="bg-slate-900 rounded-2xl border border-slate-800 p-6 mb-6 text-center">
        <h2 className="text-xl font-bold text-purple-400 flex items-center justify-center gap-2">
          <i className="fa-solid fa-wand-magic-sparkles"></i> Sorteio Especial
        </h2>
        <p className="text-xs text-slate-500 mt-1">O Show Não Pode Parar · sorteio de {when} · estrelas de 1 a {state.draw.maxStars}</p>
      </div>
      <SpecialTeamCards teams={teams} goalkeepers={goalkeepers} />
    </div>
  );
};

export default SpecialDrawView;

import React, { useState, useEffect } from 'react';
import { Player, Position, VoterLink } from '../types';
import { db } from '../utils/database';
import { votesDb, voterLinksDb } from '../utils/votes';
import { POSITIONS, errorMessage } from '../utils/format';
import StarRating from './StarRating';

type VoteDraft = { level: number; position: Position };

// O link pessoal vem na URL (?view=votacao&t=...). Fica guardado no aparelho para o jogador poder
// voltar à página mesmo abrindo pelo atalho do app, sem o código na URL.
const TOKEN_KEY = 'snpp_voter_token';
const readToken = (): string => {
  const fromUrl = new URLSearchParams(window.location.search).get('t');
  if (fromUrl) {
    try {
      localStorage.setItem(TOKEN_KEY, fromUrl);
    } catch {
      // sem armazenamento: segue só com a URL
    }
    return fromUrl;
  }
  return localStorage.getItem(TOKEN_KEY) ?? '';
};

const Notice: React.FC<{ icon: string; title: string; children: React.ReactNode }> = ({ icon, title, children }) => (
  <div className="flex flex-col items-center justify-center min-h-[60vh] text-center animate-in fade-in">
    <div className="bg-slate-900 p-8 rounded-2xl border border-slate-800 shadow-2xl w-full max-w-sm">
      <i className={`fa-solid ${icon} text-4xl text-orange-500 mb-4`}></i>
      <h2 className="text-xl font-black text-white uppercase italic mb-2">{title}</h2>
      <p className="text-slate-400 text-sm">{children}</p>
    </div>
  </div>
);

const VotingPage: React.FC = () => {
  const [token] = useState(readToken);
  const [voter, setVoter] = useState<VoterLink | null>(null);
  const [status, setStatus] = useState<'loading' | 'no-link' | 'invalid' | 'error' | 'ready'>(token ? 'loading' : 'no-link');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [myVotes, setMyVotes] = useState<Record<string, VoteDraft>>({});
  const [submittedIds, setSubmittedIds] = useState<Set<string>>(new Set());
  const [failedIds, setFailedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    (async () => {
      try {
        const link = await voterLinksDb.resolve(token);
        if (cancelled) return;
        if (!link) {
          setStatus('invalid');
          return;
        }

        const [allPlayers, existingVotes] = await Promise.all([db.getAllPlayers(), votesDb.getVotesByVoter(link.playerId)]);
        if (cancelled) return;
        // Link de um jogador que já foi excluído do cadastro não vale mais.
        if (!allPlayers.some(p => p.id === link.playerId)) {
          setStatus('invalid');
          return;
        }

        const others = allPlayers.filter(p => p.id !== link.playerId).sort((a, b) => a.name.localeCompare(b.name));
        const byPlayer = new Map(existingVotes.map(v => [v.playerId, v] as const));
        const drafts: Record<string, VoteDraft> = {};
        const submitted = new Set<string>();
        others.forEach(p => {
          const existing = byPlayer.get(p.id);
          if (existing) {
            drafts[p.id] = { level: existing.level, position: existing.position };
            submitted.add(p.id);
          } else {
            drafts[p.id] = { level: p.level, position: p.position === 'Não definida' ? 'Meia' : p.position };
          }
        });

        setVoter(link);
        setPlayers(others);
        setMyVotes(drafts);
        setSubmittedIds(submitted);
        setStatus('ready');
      } catch (e) {
        if (cancelled) return;
        setLoadError(errorMessage(e));
        setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleVote = async (playerId: string, updates: Partial<VoteDraft>) => {
    if (!voter) return;
    const next = { ...myVotes[playerId], ...updates };
    setMyVotes(prev => ({ ...prev, [playerId]: next }));
    try {
      await votesDb.submitVote(playerId, voter, next.level, next.position);
      setSubmittedIds(prev => new Set(prev).add(playerId));
      setFailedIds(prev => {
        if (!prev.has(playerId)) return prev;
        const copy = new Set(prev);
        copy.delete(playerId);
        return copy;
      });
    } catch (e) {
      console.error('Falha ao registrar voto', e);
      setFailedIds(prev => new Set(prev).add(playerId));
    }
  };

  if (status === 'no-link') {
    return (
      <Notice icon="fa-link" title="Votação da Pelada">
        A votação é feita pelo seu <strong className="text-white">link pessoal</strong>. Peça o seu para a diretoria.
      </Notice>
    );
  }
  if (status === 'invalid') {
    return (
      <Notice icon="fa-link-slash" title="Link inválido">
        Este link não é mais válido (pode ter sido trocado pela diretoria). Peça um link novo.
      </Notice>
    );
  }
  if (status === 'error') {
    return (
      <Notice icon="fa-triangle-exclamation" title="Erro ao carregar">
        Não foi possível abrir a votação. {loadError}
      </Notice>
    );
  }
  if (status === 'loading' || !voter) {
    return <div className="text-center text-slate-500 py-24"><i className="fa-solid fa-spinner fa-spin text-3xl"></i></div>;
  }

  return (
    <div className="animate-in fade-in duration-300 pb-12">
      <div className="text-center py-6">
        <h2 className="text-2xl font-black text-white uppercase italic">Votação da Pelada</h2>
        <p className="text-slate-400 text-sm mt-1">
          Olá, <span className="text-orange-500 font-bold">{voter.playerName}</span>! Avalie o nível e a posição dos colegas.
        </p>
        <p className="text-xs text-slate-500 mt-2">
          {submittedIds.size} de {players.length} atletas avaliados · seus votos são salvos na hora e podem ser alterados
        </p>
      </div>

      {players.length === 0 ? (
        <div className="text-center text-slate-500 py-12">Nenhum outro atleta cadastrado ainda.</div>
      ) : (
        <div className="space-y-3">
          {players.map(p => {
            const vote = myVotes[p.id];
            const isSubmitted = submittedIds.has(p.id);
            return (
              <div key={p.id} className={`bg-slate-900 rounded-2xl border p-4 flex flex-col gap-3 transition-colors ${isSubmitted ? 'border-green-800/50' : 'border-slate-800'}`}>
                <div className="flex items-center justify-between">
                  <span className="font-bold text-white text-lg">{p.name}</span>
                  {failedIds.has(p.id) ? (
                    <span className="text-xs text-red-400 font-bold"><i className="fa-solid fa-triangle-exclamation mr-1"></i>Voto não salvo — toque de novo</span>
                  ) : isSubmitted && <i className="fa-solid fa-circle-check text-green-500" aria-label="Voto salvo"></i>}
                </div>
                <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-3">
                  <div className="flex bg-slate-950 rounded-lg p-1 border border-slate-800 overflow-x-auto">
                    {POSITIONS.map(pos => (
                      <button
                        key={pos.id}
                        onClick={() => handleVote(p.id, { position: pos.id })}
                        aria-pressed={vote?.position === pos.id}
                        className={`relative flex items-center gap-1.5 px-3 py-2 rounded-md transition-all duration-200 ${vote?.position === pos.id ? 'bg-orange-500 text-white shadow-lg scale-105 z-10' : 'text-slate-600 hover:text-slate-300 hover:bg-slate-800'}`}
                      >
                        <span className="text-lg">{pos.icon}</span>
                        <span className="text-[10px] font-bold uppercase tracking-wider">{pos.label}</span>
                      </button>
                    ))}
                  </div>
                  <StarRating rating={vote?.level ?? 3} onChange={level => handleVote(p.id, { level })} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default VotingPage;

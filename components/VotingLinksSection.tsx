import React, { useState, useEffect, useMemo } from 'react';
import { Player, VoterLink } from '../types';
import { voterLinksDb, votingLinkFor } from '../utils/votes';
import { copyToClipboard, errorMessage } from '../utils/format';

interface VotingLinksSectionProps {
  players: Player[];
  votedPlayersCount: number; // quantos atletas receberam pelo menos 1 voto
  votersCount: number; // quantas pessoas já votaram
  isBusy: boolean;
  run: (context: string, action: () => Promise<void>) => Promise<void>;
  onApplyAll: () => void;
  onClearVotes: () => void;
}

const VotingLinksSection: React.FC<VotingLinksSectionProps> = ({
  players, votedPlayersCount, votersCount, isBusy, run, onApplyAll, onClearVotes,
}) => {
  const [links, setLinks] = useState<VoterLink[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    voterLinksDb.getAll().then(setLinks).catch(e => setLoadError(errorMessage(e)));
  }, []);

  // Só links de jogadores que ainda estão no cadastro, com o nome atual.
  const linkByPlayer = useMemo(() => new Map((links ?? []).map(l => [l.playerId, l])), [links]);
  const sortedPlayers = useMemo(() => [...players].sort((a, b) => a.name.localeCompare(b.name)), [players]);
  const missing = sortedPlayers.filter(p => !linkByPlayer.has(p.id)).length;

  const flashCopied = (key: string) => {
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(k => (k === key ? null : k)), 2000);
  };

  const copy = async (text: string, key: string) => {
    if (await copyToClipboard(text)) flashCopied(key);
    else prompt('Copie o texto:', text);
  };

  const handleGenerate = () =>
    run('Não foi possível gerar os links.', async () => {
      setLinks(await voterLinksDb.ensureForPlayers(sortedPlayers, links ?? []));
    });

  const handleRegenerate = () => {
    if (!confirm('Isso INVALIDA todos os links já enviados e gera links novos para todo o elenco. Os votos já registrados continuam valendo. Continuar?')) return;
    run('Não foi possível gerar novos links.', async () => {
      setLinks(await voterLinksDb.regenerateAll(sortedPlayers));
    });
  };

  const handleCopyAll = () => {
    const lines = sortedPlayers
      .filter(p => linkByPlayer.has(p.id))
      .map(p => `• ${p.name}: ${votingLinkFor(linkByPlayer.get(p.id)!.token)}`);
    const text =
      '⚽ *VOTAÇÃO DE NÍVEL — O SHOW NÃO PODE PARAR* ⚽\n' +
      'Cada um tem seu link pessoal — não compartilhe o seu.\n\n' +
      lines.join('\n');
    copy(text, 'all');
  };

  return (
    <div className="bg-slate-900 p-6 rounded-2xl border border-slate-800 mb-8 shadow-xl">
      <h3 className="text-yellow-400 font-bold uppercase tracking-wider mb-2 flex items-center gap-2">
        <i className="fa-solid fa-square-poll-vertical"></i> Votação
      </h3>
      <p className="text-xs text-slate-500 mb-4">
        Cada atleta vota pelo seu <strong className="text-slate-300">link pessoal</strong> — o voto fica vinculado a ele, ninguém vota
        em nome de outro e ninguém vota em si mesmo. Gere os links e envie a lista no grupo (ou individualmente).
      </p>

      {loadError && (
        <p className="text-xs text-red-400 mb-3">
          Não foi possível carregar os links: {loadError}
          {/negado|regras/i.test(loadError) && (
            <> É preciso liberar a coleção <code className="bg-slate-950 px-1 rounded">voterLinks</code> nas regras do Firestore (console do Firebase → Firestore → Regras).</>
          )}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          onClick={handleGenerate}
          disabled={isBusy || links === null || missing === 0}
          className="px-4 py-2 bg-yellow-600 hover:bg-yellow-500 disabled:opacity-40 disabled:hover:bg-yellow-600 text-white font-bold rounded-lg text-sm transition-colors flex items-center gap-2"
        >
          <i className="fa-solid fa-key"></i> {missing > 0 ? `Gerar links (${missing} sem link)` : 'Todos têm link'}
        </button>
        <button
          onClick={handleCopyAll}
          disabled={!links || linkByPlayer.size === 0}
          className="px-4 py-2 bg-green-600 hover:bg-green-500 disabled:opacity-40 disabled:hover:bg-green-600 text-white font-bold rounded-lg text-sm transition-colors flex items-center gap-2"
        >
          <i className={`fa-${copiedKey === 'all' ? 'solid fa-check' : 'brands fa-whatsapp'}`}></i> {copiedKey === 'all' ? 'Lista copiada!' : 'Copiar todos os links'}
        </button>
        <button
          onClick={onApplyAll}
          disabled={isBusy || votedPlayersCount === 0}
          className="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:hover:bg-blue-600 text-white font-bold rounded-lg text-sm transition-colors flex items-center gap-2"
        >
          <i className="fa-solid fa-users-gear"></i> Atualizar Todos com a Votação
        </button>
        <button
          onClick={onClearVotes}
          disabled={isBusy}
          className="px-4 py-2 bg-slate-800 hover:bg-red-600 text-slate-300 hover:text-white font-bold rounded-lg text-sm transition-colors flex items-center gap-2 border border-slate-700"
        >
          <i className="fa-solid fa-broom"></i> Zerar Votos
        </button>
        <button
          onClick={handleRegenerate}
          disabled={isBusy || links === null}
          className="px-4 py-2 bg-slate-800 hover:bg-red-600 disabled:opacity-40 disabled:hover:bg-slate-800 text-slate-300 hover:text-white font-bold rounded-lg text-sm transition-colors flex items-center gap-2 border border-slate-700"
          title="Use se algum link vazou"
        >
          <i className="fa-solid fa-rotate"></i> Trocar todos os links
        </button>
      </div>

      <p className="text-xs text-slate-500 mt-3">
        {votersCount} pessoa(s) já votaram · {votedPlayersCount} de {players.length} atletas têm voto registrado. Nível é arredondado ao
        inteiro mais próximo (ex: média 3.4 → 3; média 3.5 → 4).
      </p>

      {links && linkByPlayer.size > 0 && (
        <details className="mt-4 rounded-xl border border-slate-800 bg-slate-950/50">
          <summary className="cursor-pointer px-4 py-2 text-xs font-bold text-slate-400 uppercase tracking-wider">
            Links individuais ({linkByPlayer.size})
          </summary>
          <div className="divide-y divide-slate-800 max-h-72 overflow-y-auto custom-scrollbar">
            {sortedPlayers.map(p => {
              const link = linkByPlayer.get(p.id);
              return (
                <div key={p.id} className="px-4 py-2 flex items-center justify-between gap-3">
                  <span className="text-sm text-white truncate">{p.name} <span className="text-slate-600 font-mono text-xs">#{p.code}</span></span>
                  {link ? (
                    <button
                      onClick={() => copy(`Seu link pessoal de votação da pelada: ${votingLinkFor(link.token)}`, p.id)}
                      className="text-xs px-2 py-1 rounded bg-slate-800 hover:bg-yellow-600 text-slate-300 hover:text-white flex-none"
                      aria-label={`Copiar link de ${p.name}`}
                    >
                      <i className={`fa-solid ${copiedKey === p.id ? 'fa-check' : 'fa-copy'} mr-1`}></i>{copiedKey === p.id ? 'Copiado' : 'Copiar'}
                    </button>
                  ) : (
                    <span className="text-xs text-slate-600 flex-none">sem link</span>
                  )}
                </div>
              );
            })}
          </div>
        </details>
      )}
    </div>
  );
};

export default VotingLinksSection;

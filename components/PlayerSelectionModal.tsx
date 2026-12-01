import React, { useState, useEffect, useMemo } from 'react';
import { Player } from '../types';
import { db } from '../utils/database';
import { errorMessage } from '../utils/format';

interface PlayerSelectionModalProps {
  onClose: () => void;
  onSelect: (p: Player) => void;
  onRemove: (p: Player) => void;
  usedCodes: number[];
}

const normalize = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const PlayerSelectionModal: React.FC<PlayerSelectionModalProps> = ({ onClose, onSelect, onRemove, usedCodes }) => {
  const [players, setPlayers] = useState<Player[]>([]);
  const [search, setSearch] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    db.getAllPlayers()
      .then(all => {
        if (!cancelled) setPlayers(all.sort((a, b) => a.name.localeCompare(b.name)));
      })
      .catch(e => {
        if (!cancelled) setLoadError(errorMessage(e));
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Fecha com Esc.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const usedSet = useMemo(() => new Set(usedCodes), [usedCodes]);

  // Busca ignora acentos ("joao" encontra "João").
  const filteredPlayers = useMemo(() => {
    const q = normalize(search.trim());
    if (!q) return players;
    return players.filter(p => normalize(p.name).includes(q) || p.code.includes(q));
  }, [players, search]);

  return (
    <div
      className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Selecionar atleta"
      onClick={e => e.target === e.currentTarget && onClose()}
    >
      <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-lg max-h-[80vh] flex flex-col shadow-2xl">
        <div className="p-4 border-b border-slate-800 bg-slate-950 rounded-t-2xl flex justify-between items-center">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <i className="fa-solid fa-address-book text-orange-500"></i> Selecionar Atleta
          </h2>
          <button onClick={onClose} className="text-slate-500 hover:text-white" aria-label="Fechar">
            <i className="fa-solid fa-xmark text-xl"></i>
          </button>
        </div>

        <div className="p-4 bg-slate-950 border-b border-slate-800">
          <input
            autoFocus
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Buscar por nome ou código..."
            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white focus:border-orange-500 outline-none"
          />
        </div>

        <div className="overflow-y-auto custom-scrollbar flex-1 p-2">
          {isLoading ? (
            <p className="text-center text-slate-500 py-4"><i className="fa-solid fa-spinner fa-spin"></i></p>
          ) : loadError ? (
            <p className="text-center text-red-400 py-4 text-sm">Não foi possível carregar o cadastro: {loadError}</p>
          ) : filteredPlayers.length === 0 ? (
            <p className="text-center text-slate-500 py-4">Nenhum jogador encontrado.</p>
          ) : (
            <div className="grid grid-cols-1 gap-2">
              {filteredPlayers.map(p => {
                const isSelected = usedSet.has(parseInt(p.code, 10));
                return (
                  <div
                    key={p.id}
                    className={`flex items-center gap-3 p-3 rounded-xl transition-colors text-left border ${isSelected ? 'bg-green-900/10 border-green-900/30' : 'bg-slate-800 border-slate-700 hover:bg-slate-700'}`}
                  >
                    <span className={`font-mono text-xs px-1.5 py-0.5 rounded border ${isSelected ? 'bg-green-900 text-green-300 border-green-700' : 'bg-slate-950 text-slate-400 border-slate-700'}`}>#{p.code}</span>
                    <div className="flex-1">
                      <div className={`font-bold transition-colors ${isSelected ? 'text-green-400' : 'text-white'}`}>{p.name}</div>
                      <div className="text-xs text-slate-500">{p.position} • Nível {p.level}</div>
                    </div>
                    {isSelected ? (
                      <div className="flex items-center gap-2">
                        <span className="text-green-500 text-lg animate-in zoom-in"><i className="fa-solid fa-check"></i></span>
                        <button onClick={() => onRemove(p)} className="w-8 h-8 rounded-lg bg-red-900/20 text-red-500 hover:bg-red-500 hover:text-white transition-colors flex items-center justify-center border border-red-900/30" title="Remover" aria-label={`Remover ${p.name}`}><i className="fa-solid fa-xmark"></i></button>
                      </div>
                    ) : (
                      <button onClick={() => onSelect(p)} className="w-8 h-8 rounded-lg bg-slate-700 text-slate-400 hover:bg-orange-500 hover:text-white transition-colors flex items-center justify-center" title="Adicionar" aria-label={`Adicionar ${p.name}`}><i className="fa-solid fa-plus"></i></button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <div className="p-4 bg-slate-950 border-t border-slate-800 rounded-b-2xl text-center">
          <button onClick={onClose} className="text-sm text-slate-500 hover:text-white">Concluir Seleção</button>
        </div>
      </div>
    </div>
  );
};

export default PlayerSelectionModal;

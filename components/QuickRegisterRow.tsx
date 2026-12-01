import React from 'react';
import { Player, Position } from '../types';
import StarRating from './StarRating';

interface QuickRegisterRowProps {
  player: Player;
  disabled?: boolean;
  onUpdate: <K extends keyof Player>(id: string, field: K, value: Player[K]) => void;
  onSave: () => void;
}

const QuickRegisterRow: React.FC<QuickRegisterRowProps> = ({ player, disabled, onUpdate, onSave }) => (
  <div className="bg-slate-800 p-4 rounded-xl flex flex-col gap-3 border border-slate-700">
    <div className="flex flex-col md:flex-row gap-3">
      <input
        value={player.name}
        onChange={e => onUpdate(player.id, 'name', e.target.value)}
        className="flex-1 bg-slate-950 border border-slate-600 rounded-lg px-3 py-2 text-white focus:border-orange-500 outline-none"
        placeholder="Nome do Jogador"
        maxLength={60}
      />
      <div className="flex gap-2">
        <select
          value={player.position}
          onChange={e => onUpdate(player.id, 'position', e.target.value as Position)}
          className="bg-slate-950 border border-slate-600 rounded-lg px-3 py-2 text-white focus:border-orange-500 outline-none"
        >
          <option value="Zagueiro">Zagueiro</option>
          <option value="Meia">Meia</option>
          <option value="Atacante">Atacante</option>
        </select>
        <div className="bg-slate-950 border border-slate-600 rounded-lg px-3 py-2 flex items-center">
          <StarRating rating={player.level} onChange={level => onUpdate(player.id, 'level', level)} />
        </div>
      </div>
    </div>
    <button
      onClick={onSave}
      disabled={disabled || !player.name.trim()}
      className="w-full bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 disabled:text-slate-500 text-white font-bold py-2 rounded-lg flex items-center justify-center gap-2 text-sm"
    >
      <i className={`fa-solid ${disabled ? 'fa-spinner fa-spin' : 'fa-floppy-disk'}`}></i> Salvar no Banco
    </button>
  </div>
);

export default QuickRegisterRow;

import { Player } from '../types';

// Procura no cadastro por código (com ou sem zeros à esquerda) ou, se não achar, pelo nome.
export const findInRoster = (allDbPlayers: Player[], name: string, code: string | null): Player | undefined => {
  let found: Player | undefined;
  if (code) {
    found = allDbPlayers.find(p => p.code === code.padStart(3, '0')) ?? allDbPlayers.find(p => p.code === code);
  }
  return found ?? allDbPlayers.find(p => p.name.toLowerCase() === name.trim().toLowerCase());
};

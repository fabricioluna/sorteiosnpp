import { Position } from '../types';

// Data de hoje no fuso LOCAL (AAAA-MM-DD). Não usar toISOString(): ele converte para UTC,
// e no Brasil (UTC-3) uma pelada sorteada depois das 21h ficaria registrada no dia seguinte.
export const todayLocal = (): string => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// AAAA-MM-DD -> DD/MM/AAAA
export const formatDate = (date: string): string => date.split('-').reverse().join('/');

export const POSITIONS: { id: Position; icon: string; label: string }[] = [
  { id: 'Zagueiro', icon: '🛡️', label: 'Zag' },
  { id: 'Meia', icon: '🎯', label: 'Meia' },
  { id: 'Atacante', icon: '🚀', label: 'Ata' },
];

export const getLevelColor = (level: number): string => {
  if (level >= 5) return 'text-purple-400';
  if (level >= 4) return 'text-green-400';
  if (level >= 3) return 'text-yellow-400';
  return 'text-red-400';
};

// Mensagem legível para mostrar ao usuário quando uma operação no banco falha.
export const errorMessage = (e: unknown): string => {
  const msg = e instanceof Error ? e.message : String(e);
  if (/offline|network|failed to fetch|unavailable/i.test(msg)) {
    return 'Sem conexão com o servidor. Verifique a internet e tente de novo.';
  }
  if (/permission|insufficient/i.test(msg)) {
    return 'Acesso negado pelo banco de dados (regras de segurança do Firestore).';
  }
  return msg;
};

// Copia texto para a área de transferência, com fallback para navegadores/contextos
// em que a Clipboard API não está disponível (ex: http sem TLS, WebView antiga).
export const copyToClipboard = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // cai no fallback abaixo
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
};

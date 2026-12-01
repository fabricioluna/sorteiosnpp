// ATENÇÃO: isso NÃO é uma proteção de verdade. Qualquer checagem feita só no navegador pode ser
// contornada, e o Firestore hoje aceita escrita sem login. O hash apenas evita que a senha fique
// legível no código publicado. A proteção real exige Firebase Auth + regras do Firestore.
const ADMIN_PASSWORD_SHA256 = '019e259d605873eafdf3146b4b4eee4c7e8e73b02adc2d537dc815179d8c23bc';

const SESSION_KEY = 'snpp_admin_session';

const sha256Hex = async (text: string): Promise<string> => {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
};

export const checkAdminPassword = async (password: string): Promise<boolean> => {
  if (!globalThis.crypto?.subtle) {
    throw new Error('O navegador não permite verificar a senha nesta conexão. Acesse o site via https.');
  }
  const ok = (await sha256Hex(password)) === ADMIN_PASSWORD_SHA256;
  if (ok) sessionStorage.setItem(SESSION_KEY, '1');
  return ok;
};

// Lembra o login até fechar a aba, para não pedir a senha de novo ao voltar do Admin
// ou ao confirmar alterações de cadastro na tela de sorteio.
export const isAdminSession = (): boolean => sessionStorage.getItem(SESSION_KEY) === '1';

export const clearAdminSession = (): void => sessionStorage.removeItem(SESSION_KEY);

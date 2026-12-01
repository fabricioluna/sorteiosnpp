import { collection, doc, getDocs, DocumentData } from 'firebase/firestore/lite';
import { firestore, commitInChunks, BatchOp } from './firebase';

export const BACKUP_COLLECTIONS = ['players', 'peladas', 'votes', 'voterLinks'] as const;
export type BackupCollection = (typeof BACKUP_COLLECTIONS)[number];
// Jogadores e peladas são obrigatórios; as demais entram no backup se as regras do Firestore permitirem lê-las.
const REQUIRED_COLLECTIONS: BackupCollection[] = ['players', 'peladas'];

export const COLLECTION_LABELS: Record<BackupCollection, string> = {
  players: 'jogadores',
  peladas: 'peladas',
  votes: 'votos',
  voterLinks: 'links de votação',
};

export interface BackupDoc {
  id: string;
  data: DocumentData;
}

export interface BackupFile {
  app: 'snpp';
  version: 1;
  exportedAt: number;
  // Coleções presentes no arquivo. Uma coleção ausente NÃO é tocada na restauração.
  collections: Partial<Record<BackupCollection, BackupDoc[]>>;
}

const LAST_BACKUP_KEY = 'snpp_last_backup_at';

export const getLastBackupAt = (): number | null => {
  const v = Number(localStorage.getItem(LAST_BACKUP_KEY));
  return Number.isFinite(v) && v > 0 ? v : null;
};

const isPermissionDenied = (e: unknown) => /permission|insufficient/i.test(e instanceof Error ? e.message : String(e));

export const exportBackup = async (): Promise<BackupFile> => {
  const collections: Partial<Record<BackupCollection, BackupDoc[]>> = {};
  await Promise.all(
    BACKUP_COLLECTIONS.map(async name => {
      try {
        const snapshot = await getDocs(collection(firestore, name));
        collections[name] = snapshot.docs.map(d => ({ id: d.id, data: d.data() }));
      } catch (e) {
        if (REQUIRED_COLLECTIONS.includes(name) || !isPermissionDenied(e)) throw e;
        console.warn(`Coleção "${name}" sem permissão de leitura — fora do backup.`);
      }
    })
  );
  return { app: 'snpp', version: 1, exportedAt: Date.now(), collections };
};

export const backupFileName = (backup: BackupFile, prefix = 'backup_snpp'): string => {
  const d = new Date(backup.exportedAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${prefix}_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}h${pad(d.getMinutes())}.json`;
};

export const downloadBackup = (backup: BackupFile, prefix?: string): void => {
  const blob = new Blob([JSON.stringify(backup, null, 1)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = backupFileName(backup, prefix);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  try {
    localStorage.setItem(LAST_BACKUP_KEY, String(Date.now()));
  } catch {
    // ignora
  }
};

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const VALID_DOC_ID = /^(?!\.\.?$)(?!__.*__$)[^/]{1,1500}$/;

/**
 * Confere se o conteúdo é um backup deste app antes de qualquer escrita. Retorna o backup tipado ou
 * lança um erro explicando o problema (arquivo errado, corrompido, de outra versão etc).
 */
export const parseBackup = (raw: unknown): BackupFile => {
  if (!isPlainObject(raw) || raw.app !== 'snpp') throw new Error('Este arquivo não é um backup do sorteador.');
  if (raw.version !== 1) throw new Error(`Versão de backup não suportada (${String(raw.version)}).`);
  if (typeof raw.exportedAt !== 'number') throw new Error('Backup sem data de criação.');
  if (!isPlainObject(raw.collections)) throw new Error('Backup sem dados.');

  const collections: Partial<Record<BackupCollection, BackupDoc[]>> = {};
  for (const name of BACKUP_COLLECTIONS) {
    const docs = raw.collections[name];
    if (docs === undefined) {
      if (REQUIRED_COLLECTIONS.includes(name)) throw new Error(`O backup não tem ${COLLECTION_LABELS[name]}.`);
      continue;
    }
    if (!Array.isArray(docs)) throw new Error(`Coleção "${name}" inválida no backup.`);
    const seen = new Set<string>();
    docs.forEach((d, i) => {
      if (!isPlainObject(d) || typeof d.id !== 'string' || !VALID_DOC_ID.test(d.id) || !isPlainObject(d.data)) {
        throw new Error(`Item ${i + 1} de "${name}" está corrompido.`);
      }
      if (seen.has(d.id)) throw new Error(`Item repetido em "${name}": ${d.id}.`);
      seen.add(d.id);
    });
    collections[name] = docs as BackupDoc[];
  }
  if (collections.players!.length === 0) throw new Error('O backup não tem nenhum jogador — restauração cancelada por segurança.');

  return { app: 'snpp', version: 1, exportedAt: raw.exportedAt, collections };
};

/**
 * Restaura o banco para o estado do backup: cada coleção fica exatamente igual à do arquivo
 * (documentos que não estão no backup são apagados; os demais são regravados).
 */
export const restoreBackup = async (backup: BackupFile): Promise<void> => {
  const ops: BatchOp[] = [];
  for (const name of BACKUP_COLLECTIONS) {
    const docs = backup.collections[name];
    if (!docs) continue;
    const keep = new Set(docs.map(d => d.id));
    const current = await getDocs(collection(firestore, name));
    current.docs.filter(d => !keep.has(d.id)).forEach(d => ops.push({ type: 'delete', ref: d.ref }));
    docs.forEach(d => ops.push({ type: 'set', ref: doc(firestore, name, d.id), data: d.data }));
  }
  await commitInChunks(ops);
};

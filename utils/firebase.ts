import { initializeApp } from 'firebase/app';
import { getFirestore, writeBatch, DocumentReference, UpdateData, DocumentData } from 'firebase/firestore/lite';

// Config pública do Firebase (não é segredo — a segurança é feita pelas
// regras do Firestore, não por esconder essas chaves do cliente).
const firebaseConfig = {
  apiKey: 'AIzaSyCeb4XBZcURQgQMn1BQO24fHCBt1FsXMn4',
  authDomain: 'snpp-e4186.firebaseapp.com',
  projectId: 'snpp-e4186',
  storageBucket: 'snpp-e4186.firebasestorage.app',
  messagingSenderId: '643770921851',
  appId: '1:643770921851:web:25254d0a37d33e865383de',
};

const app = initializeApp(firebaseConfig);

// Usa o Firestore "lite" (só REST, sem cache offline nem listeners em tempo real), que é bem
// menor — o app só faz leituras pontuais, escritas, batches e transações, tudo suportado no lite.
export const firestore = getFirestore(app);

// O Firestore limita cada batch a 500 operações. Divide em lotes para operações em massa
// (zerar votos, zerar cadastro, recalcular estatísticas) não falharem quando a coleção crescer.
const BATCH_LIMIT = 450;

export type BatchOp =
  | { type: 'delete'; ref: DocumentReference }
  | { type: 'update'; ref: DocumentReference; data: UpdateData<DocumentData> }
  | { type: 'set'; ref: DocumentReference; data: DocumentData };

export const commitInChunks = async (ops: BatchOp[]): Promise<void> => {
  for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
    const batch = writeBatch(firestore);
    ops.slice(i, i + BATCH_LIMIT).forEach(op => {
      if (op.type === 'delete') batch.delete(op.ref);
      else if (op.type === 'update') batch.update(op.ref, op.data);
      else batch.set(op.ref, op.data);
    });
    await batch.commit();
  }
};

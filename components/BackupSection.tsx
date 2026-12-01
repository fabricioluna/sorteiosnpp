import React, { useRef, useState } from 'react';
import {
  BACKUP_COLLECTIONS,
  COLLECTION_LABELS,
  exportBackup,
  downloadBackup,
  parseBackup,
  restoreBackup,
  getLastBackupAt,
} from '../utils/backup';

interface BackupSectionProps {
  isBusy: boolean;
  run: (context: string, action: () => Promise<void>) => Promise<void>;
  onRestored: () => Promise<void>;
}

const STALE_AFTER_DAYS = 7;

const BackupSection: React.FC<BackupSectionProps> = ({ isBusy, run, onRestored }) => {
  const [lastBackupAt, setLastBackupAt] = useState(getLastBackupAt);
  const fileInput = useRef<HTMLInputElement>(null);

  const daysSince = lastBackupAt ? Math.floor((Date.now() - lastBackupAt) / 86_400_000) : null;
  const isStale = daysSince === null || daysSince >= STALE_AFTER_DAYS;

  const handleDownload = () =>
    run('Não foi possível gerar o backup.', async () => {
      downloadBackup(await exportBackup());
      setLastBackupAt(Date.now());
    });

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // permite escolher o mesmo arquivo de novo
    if (!file) return;

    await run('Não foi possível restaurar o backup.', async () => {
      const backup = parseBackup(JSON.parse(await file.text()));
      const summary = BACKUP_COLLECTIONS
        .map(c => (backup.collections[c] ? `• ${backup.collections[c]!.length} ${COLLECTION_LABELS[c]}` : `• ${COLLECTION_LABELS[c]}: fora do backup (não serão alterados)`))
        .join('\n');
      const typed = prompt(
        `Restaurar o backup de ${new Date(backup.exportedAt).toLocaleString('pt-BR')}?\n\n${summary}\n\n` +
        'TUDO o que está no banco hoje será substituído por esse conteúdo (uma cópia do estado atual ' +
        'será baixada antes, por segurança).\n\nPara confirmar, digite RESTAURAR:'
      );
      if (typed?.trim().toUpperCase() !== 'RESTAURAR') return;

      // Cópia de segurança do estado atual, para a restauração também poder ser desfeita.
      downloadBackup(await exportBackup(), 'antes_de_restaurar_snpp');
      await restoreBackup(backup);
      await onRestored();
      alert('Backup restaurado com sucesso.');
    });
  };

  return (
    <div className="bg-slate-900 p-6 rounded-2xl border border-slate-800 mb-8 shadow-xl">
      <h3 className="text-emerald-400 font-bold uppercase tracking-wider mb-2 flex items-center gap-2">
        <i className="fa-solid fa-shield-halved"></i> Backup
      </h3>
      <p className="text-xs text-slate-500 mb-3">
        Baixa um arquivo com todo o banco (jogadores, peladas, votos e links). Guarde no Drive ou no celular — se algo for apagado
        por engano, dá para voltar exatamente a esse ponto.
      </p>
      <p className={`text-xs mb-4 font-bold ${isStale ? 'text-yellow-400' : 'text-slate-400'}`}>
        <i className={`fa-solid ${isStale ? 'fa-triangle-exclamation' : 'fa-clock'} mr-1.5`}></i>
        {daysSince === null
          ? 'Nenhum backup feito neste aparelho ainda.'
          : daysSince === 0
            ? 'Último backup: hoje.'
            : `Último backup neste aparelho: há ${daysSince} dia(s).`}
        {isStale && ' Recomendado fazer um agora.'}
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          onClick={handleDownload}
          disabled={isBusy}
          className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold rounded-lg text-sm transition-colors flex items-center gap-2"
        >
          <i className="fa-solid fa-download"></i> Baixar backup
        </button>
        <button
          onClick={() => fileInput.current?.click()}
          disabled={isBusy}
          className="px-4 py-2 bg-slate-800 hover:bg-red-600 disabled:opacity-50 text-slate-300 hover:text-white font-bold rounded-lg text-sm transition-colors flex items-center gap-2 border border-slate-700"
        >
          <i className="fa-solid fa-upload"></i> Restaurar backup
        </button>
        <input ref={fileInput} type="file" accept="application/json,.json" className="hidden" onChange={handleFile} />
      </div>
    </div>
  );
};

export default BackupSection;

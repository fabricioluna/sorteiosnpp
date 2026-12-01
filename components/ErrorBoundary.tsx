import React from 'react';

interface ErrorBoundaryState {
  error: Error | null;
}

const isChunkLoadError = (e: Error) =>
  /dynamically imported module|Importing a module script failed|Failed to fetch|ChunkLoadError/i.test(e.message);

// Sem isso, qualquer erro de renderização (ou falha ao baixar uma tela — sem internet, ou logo
// depois de um deploy novo) desmontava o app inteiro e deixava a tela em branco.
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Erro na interface', error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    const offline = typeof navigator !== 'undefined' && !navigator.onLine;
    const chunk = isChunkLoadError(error);
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-4">
        <div className="bg-slate-900 p-8 rounded-2xl border border-slate-800 shadow-2xl w-full max-w-sm text-center">
          <i className={`fa-solid ${offline ? 'fa-wifi' : 'fa-triangle-exclamation'} text-4xl text-orange-500 mb-4`}></i>
          <h2 className="text-xl font-black text-white uppercase italic mb-2">
            {offline ? 'Sem internet' : chunk ? 'App atualizado' : 'Algo deu errado'}
          </h2>
          <p className="text-slate-400 text-sm mb-6">
            {offline
              ? 'Esta tela precisa de conexão. Verifique a internet e tente de novo.'
              : chunk
                ? 'Há uma versão nova do app. Recarregue para continuar.'
                : 'Ocorreu um erro inesperado. Recarregue a página; seus dados do sorteio ficam salvos.'}
          </p>
          <button
            onClick={() => window.location.reload()}
            className="w-full bg-orange-500 hover:bg-orange-600 text-white font-bold py-3 rounded-lg transition-colors"
          >
            <i className="fa-solid fa-rotate-right mr-2"></i> Recarregar
          </button>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;

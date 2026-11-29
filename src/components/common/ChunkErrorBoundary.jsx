import { Component } from 'react';

/**
 * ErrorBoundary para fallos de carga de chunks diferidos (code splitting).
 * Muestra un mensaje comprensible y permite reintentar sin redirigir ni alterar la sesión.
 */
export class ChunkErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, retryCount: 0 };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error) {
    console.error('Error cargando módulo de ruta:', error);
  }

  handleRetry = () => {
    this.setState((prev) => ({
      hasError: false,
      retryCount: prev.retryCount + 1,
    }));
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="min-h-[60vh] flex items-center justify-center px-4 pt-28 pb-16 bg-gray-50 dark:bg-gray-900 transition-colors"
        >
          <div className="max-w-md w-full rounded-3xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-8 text-center shadow-xl space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-red-500/10 text-cecati dark:text-red-400 flex items-center justify-center mx-auto text-2xl">
              <i className="ri-wifi-off-line" aria-hidden="true"></i>
            </div>
            <h2 className="text-lg font-extrabold text-gray-900 dark:text-white">
              No se pudo cargar esta sección
            </h2>
            <p className="text-sm text-gray-600 dark:text-gray-300">
              Verifica tu conexión a internet o vuelve a intentar cargar el módulo.
            </p>
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={this.handleRetry}
                className="px-5 py-2.5 rounded-full bg-cecati hover:bg-cecati-hover text-white text-xs font-bold transition-colors cursor-pointer"
              >
                Reintentar
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-5 py-2.5 rounded-full bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-200 text-xs font-bold transition-colors cursor-pointer"
              >
                Recargar página
              </button>
            </div>
          </div>
        </div>
      );
    }

    return <div key={this.state.retryCount}>{this.props.children}</div>;
  }
}

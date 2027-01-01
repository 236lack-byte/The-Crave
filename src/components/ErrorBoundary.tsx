import { Component, ReactNode, ErrorInfo } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface Props {
  children?: ReactNode;
}

interface State {
  hasError: boolean;
  error?: Error;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false
  };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error caught by ErrorBoundary:', error, errorInfo);
  }

  private isChunkOrImportError(err?: Error): boolean {
    const msg = String(err?.message || '').toLowerCase();
    return (
      msg.includes('dynamically imported module') ||
      msg.includes('loading chunk') ||
      msg.includes('failed to fetch') ||
      msg.includes('importing a module script') ||
      msg.includes('rate exceeded') ||
      msg.includes('429')
    );
  }

  handleReload = () => {
    (this as any).setState({ hasError: false, error: undefined });
    window.location.reload();
  };

  handleRetry = () => {
    if (this.isChunkOrImportError(this.state.error)) {
      window.location.reload();
      return;
    }
    (this as any).setState({ hasError: false, error: undefined });
  };

  render() {
    if (this.state.hasError) {
      const errorDetail = this.state.error?.message?.trim();
      return (
        <div className="min-h-screen bg-stone-900 text-white flex flex-col items-center justify-center p-6 text-center">
          <div className="w-16 h-16 rounded-2xl bg-amber-500/20 text-amber-500 flex items-center justify-center mb-4">
            <AlertTriangle size={32} />
          </div>
          <h1 className="text-xl font-bold mb-2 text-stone-100">Something went wrong</h1>
          <p className="text-stone-400 text-sm max-w-md mb-4 leading-relaxed">
            The application encountered a temporary issue. Tap reload to refresh the session.
          </p>
          {errorDetail && (
            <p className="text-xs font-mono text-amber-300/80 bg-stone-950/70 border border-stone-800 rounded-xl px-3.5 py-2 max-w-md mb-6 break-words">
              {errorDetail}
            </p>
          )}
          <div className="flex items-center gap-3">
            <button
              onClick={this.handleRetry}
              className="px-5 py-2.5 bg-amber-500 hover:bg-amber-600 text-stone-950 font-bold rounded-xl flex items-center gap-2 text-sm transition-all shadow-lg shadow-amber-500/20 cursor-pointer"
            >
              <RefreshCw size={16} /> Resume App
            </button>
            <button
              onClick={this.handleReload}
              className="px-4 py-2.5 bg-stone-800 hover:bg-stone-700 text-stone-200 font-bold rounded-xl text-sm transition-all cursor-pointer"
            >
              Reload Page
            </button>
          </div>
        </div>
      );
    }

    return ((this as any).props as Props).children;
  }
}

export default ErrorBoundary;

import React from 'react';
import { AlertTriangle, RefreshCw, Wrench } from 'lucide-react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, componentStack: '' };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    const componentStack = info?.componentStack || '';
    this.setState({ componentStack });
    fetch('/api/logs/client', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'React.ErrorBoundary',
        message: error?.message || String(error),
        stack: error?.stack,
        componentStack,
        url: window.location.href,
      }),
    }).catch(() => {});
  }

  handleResetAndReload = async () => {
    try {
      if (typeof window.__resetSwAndReload === 'function') {
        await window.__resetSwAndReload();
        return;
      }
    } catch (_) {}
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div className="min-h-screen bg-base text-ink flex items-center justify-center p-4">
        <div className="max-w-xl w-full p-6 rounded-2xl bg-card border border-red-500/50 shadow-2xl space-y-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-red-600/20 text-red-400 border border-red-500/40 shrink-0">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-base font-extrabold text-ink">
                Перехвачена ошибка интерфейса (защита от белого экрана)
              </h1>
              <p className="text-xs text-muted mt-0.5">
                Подробности автоматически записаны в журнал ошибок сервера (<code>/api/logs</code>).
              </p>
            </div>
          </div>

          <pre className="p-3 rounded-xl bg-base border border-line text-xs font-mono text-red-300 overflow-x-auto max-h-56">
            {this.state.error?.stack || this.state.error?.message || 'Неизвестная ошибка рендера'}
          </pre>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={this.handleResetAndReload}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-accent hover:bg-accent-strong text-accent-fg"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Сбросить кэш и перезагрузить
            </button>
            <a
              href="/fallback"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-elevated border border-line text-ink hover:border-accent"
            >
              <Wrench className="w-3.5 h-3.5" />
              Открыть Fallback-панель
            </a>
          </div>
        </div>
      </div>
    );
  }
}

import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  description?: string;
}

export function ToastHost({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-5 right-5 z-[100] flex flex-col gap-2.5 max-w-sm w-full pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((t) => {
        const icon =
          t.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: 'var(--success-text)' }} />
          ) : t.type === 'error' ? (
            <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: 'var(--error-text)' }} />
          ) : t.type === 'warning' ? (
            <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: 'var(--warning-text)' }} />
          ) : (
            <Info className="w-4 h-4 shrink-0" style={{ color: 'var(--text-secondary)' }} />
          );

        return (
          <div
            key={t.id}
            className="pointer-events-auto animate-drawer-in flex items-start gap-2.5 p-3.5 rounded-xl border"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor:
                t.type === 'error'
                  ? 'var(--error-border)'
                  : t.type === 'warning'
                    ? 'var(--warning-border)'
                    : t.type === 'success'
                      ? 'var(--success-border)'
                      : 'var(--border-strong)',
              boxShadow: 'var(--shadow-subtle)',
            }}
          >
            <div className="mt-0.5">{icon}</div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {t.title}
              </div>
              {t.description && (
                <div className="text-xs mt-0.5 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  {t.description}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              className="p-1 rounded-md hover:opacity-80 transition-opacity cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
              aria-label="Dismiss notification"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

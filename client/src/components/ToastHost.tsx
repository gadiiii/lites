/**
 * ToastHost.tsx
 *
 * Fixed bottom-right stack of transient notifications. Mounted once in App.
 * Each toast dismisses itself after 4s or on click. The queue lives in the
 * Zustand store so the WS layer (and any component) can push toasts.
 */

import React, { useEffect } from 'react';
import { T } from '../theme.js';
import { useShowStore, type Toast } from '../store/useShowStore.js';

const KIND_BORDER: Record<Toast['kind'], string> = {
  error: T.danger,
  success: T.success,
  info: T.select,
};

export default function ToastHost() {
  const toasts = useShowStore((s) => s.toasts);

  if (toasts.length === 0) return null;

  return (
    <div
      style={{
        position: 'fixed',
        left: '50%',
        transform: 'translateX(-50%)',
        bottom: 'calc(140px + env(safe-area-inset-bottom))', // clear of Go and the tabs
        zIndex: 2000, // above OflSearchModal's 1000
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        pointerEvents: 'none',
        width: 'min(360px, calc(100vw - 32px))',
      }}
    >
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </div>
  );
}

function ToastItem({ toast }: { toast: Toast }) {
  const dismiss = useShowStore((s) => s.dismissToast);

  useEffect(() => {
    const timer = setTimeout(() => dismiss(toast.id), 4000);
    return () => clearTimeout(timer);
  }, [toast.id, dismiss]);

  return (
    <div
      onClick={() => dismiss(toast.id)}
      title="Click to dismiss"
      style={{
        pointerEvents: 'auto',
        cursor: 'pointer',
        background: T.surface2,
        border: `1px solid ${KIND_BORDER[toast.kind]}`,
        borderRadius: T.radius,
        boxShadow: T.shadow.md,
        padding: '10px 14px',
        fontFamily: T.font,
        fontSize: 14,
        color: T.text,
        lineHeight: 1.4,
      }}
    >
      {toast.text}
    </div>
  );
}

import React, { useState, useEffect, lazy, Suspense } from 'react';
import { useWebSocket } from './ws/useWebSocket.js';
import TopBar from './components/TopBar.js';
import NavTabs, { type View } from './components/NavTabs.js';
import LivePage from './components/LivePage.js';
import BackupsDialog from './components/BackupsDialog.js';
import ConfirmHost from './components/ConfirmDialog.js';
// Secondary views load on first visit — the live view (stage + controls)
// is all that's needed to start running a show.
const PresetsPage = lazy(() => import('./components/PresetsPage.js'));
const ShowPage = lazy(() => import('./components/ShowPage.js'));
const SettingsPage = lazy(() => import('./components/SettingsPage.js'));
const SimplePageAdmin = lazy(() => import('./components/SimplePageAdmin.js'));
import LoginPage from './components/LoginPage.js';
import ToastHost from './components/ToastHost.js';
import { useKeyboardShortcuts } from './ws/useKeyboardShortcuts.js';
import { T } from './theme.js';
import { useViewportClass } from './useViewport.js';

const TITLES: Record<View, string> = { live: 'Live', presets: 'Presets', show: 'Show', settings: 'Setup', performer: 'Performer page' };

type AuthState = 'checking' | 'login' | 'ok';

export default function App() {
  const [authState, setAuthState] = useState<AuthState>('checking');
  const ws = useWebSocket();
  const [activeView, setActiveView] = useState<View>('live');
  useKeyboardShortcuts(ws.send, activeView);
  const vp = useViewportClass();
  const compact = vp !== 'wide';

  // On mount: check whether auth is required and if stored token is valid
  useEffect(() => {
    const token = localStorage.getItem('lites_token') ?? '';
    fetch('/api/auth/check', {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((r) => r.json() as Promise<{ ok: boolean; authEnabled: boolean }>)
      .then(({ ok, authEnabled }) => {
        if (!authEnabled || ok) {
          setAuthState('ok');
        } else {
          setAuthState('login');
        }
      })
      .catch(() => {
        // Server unreachable — proceed anyway; WS will fail separately
        setAuthState('ok');
      });
  }, []);

  if (authState === 'checking') {
    return (
      <div style={{ width: '100%', height: '100%', background: T.bg }} />
    );
  }

  if (authState === 'login') {
    return (
      <LoginPage
        onLogin={() => {
          setAuthState('ok');
          // Re-render triggers useWebSocket to rebuild URL with new token
          window.location.reload();
        }}
      />
    );
  }

  const view = {
    live: null,
    presets: <PresetsPage ws={ws} />,
    show: <ShowPage ws={ws} />,
    settings: <SettingsPage ws={ws} />,
    performer: <SimplePageAdmin ws={ws} />,
  }[activeView];

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: compact ? 'column' : 'row',
        width: '100%',
        height: '100%',
        background: T.bg,
        color: T.text,
        fontFamily: T.font,
        fontSize: 15,
        overflow: 'hidden',
        paddingTop: 'env(safe-area-inset-top)',
      }}
    >
      {!compact && <NavTabs ws={ws} activeView={activeView} onNavigate={setActiveView} />}

      <main style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {view ? (
          <>
            <TopBar ws={ws}><h1 style={{ margin: 0, fontSize: 26, fontWeight: 700, letterSpacing: '-0.015em' }}>{TITLES[activeView]}</h1></TopBar>
            <div style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
              <Suspense fallback={null}>{view}</Suspense>
            </div>
          </>
        ) : <LivePage ws={ws} />}
      </main>

      {compact && <NavTabs bottom ws={ws} activeView={activeView} onNavigate={setActiveView} />}

      <ToastHost />
      <BackupsDialog ws={ws} />
      <ConfirmHost />
    </div>
  );
}

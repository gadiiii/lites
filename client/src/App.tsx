import React, { useState, useEffect, lazy, Suspense } from 'react';
import { useWebSocket } from './ws/useWebSocket.js';
import TopBar from './components/TopBar.js';
import NavTabs, { type View } from './components/NavTabs.js';
import StageView from './components/StageView.js';
import FixtureList from './components/FixtureList.js';
import BottomPanel from './components/BottomPanel.js';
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

type AuthState = 'checking' | 'login' | 'ok';

export default function App() {
  const [authState, setAuthState] = useState<AuthState>('checking');
  const ws = useWebSocket();
  const [activeView, setActiveView] = useState<View>('live');
  useKeyboardShortcuts(ws.send, activeView);
  const vp = useViewportClass();
  const compact = vp !== 'wide';
  const [fixturesOpen, setFixturesOpen] = useState(false);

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

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        background: T.bg,
        color: T.text,
        fontFamily: T.font,
        fontSize: 13,
        overflow: 'hidden',
        paddingTop: 'env(safe-area-inset-top)',
      }}
    >
      <TopBar ws={ws} />
      {!compact && <NavTabs activeView={activeView} onNavigate={setActiveView} />}

      {activeView === 'live' && (compact ? (
        // Phone / tablet: stage on top, controls below, fixture list slides over
        <>
          <div style={{ display: 'flex', flex: 1, minHeight: 0, overflow: 'hidden', position: 'relative' }}>
            <StageView ws={ws} onShowFixtures={() => setFixturesOpen(true)} />
            {fixturesOpen && (
              <>
                <div
                  onClick={() => setFixturesOpen(false)}
                  style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 29 }}
                />
                <FixtureList ws={ws} drawer onClose={() => setFixturesOpen(false)} />
              </>
            )}
          </div>
          <BottomPanel ws={ws} stacked={vp === 'narrow'} />
        </>
      ) : (
        <>
          <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
            <StageView ws={ws} />
            <FixtureList ws={ws} />
          </div>
          <BottomPanel ws={ws} />
        </>
      ))}

      <Suspense fallback={<div style={{ flex: 1 }} />}>
        {activeView === 'presets' && (
          <div style={{ flex: 1, overflow: 'hidden' }}>
            <PresetsPage ws={ws} />
          </div>
        )}

        {activeView === 'show' && (
          <div style={{ flex: 1, overflow: 'hidden' }}>
            <ShowPage ws={ws} />
          </div>
        )}

        {activeView === 'settings' && (
          <div style={{ flex: 1, overflow: 'hidden' }}>
            <SettingsPage ws={ws} />
          </div>
        )}

        {activeView === 'performer' && (
          <div style={{ flex: 1, overflow: 'hidden' }}>
            <SimplePageAdmin ws={ws} />
          </div>
        )}
      </Suspense>

      {compact && <NavTabs bottom activeView={activeView} onNavigate={setActiveView} />}

      <ToastHost />
    </div>
  );
}

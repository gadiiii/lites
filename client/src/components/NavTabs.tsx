import React from 'react';
import { T } from '../theme.js';

export type View = 'live' | 'presets' | 'show' | 'settings' | 'performer';

interface NavTabsProps {
  activeView: View;
  onNavigate: (view: View) => void;
  /** Phone/tablet: icon tab bar pinned to the bottom edge */
  bottom?: boolean;
}

// 24×24 stroke icons
const ICONS: Record<View, React.ReactNode> = {
  live: (<><circle cx="12" cy="12" r="3.5" /><circle cx="12" cy="12" r="8.5" /></>),
  presets: (<><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></>),
  show: (<><path d="M5 6h14M5 12h9M5 18h6" /><path d="M16 15l4 3-4 3z" /></>),
  settings: (<><circle cx="12" cy="12" r="3" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" /></>),
  performer: (<><rect x="7" y="2.5" width="10" height="19" rx="2" /><path d="M11 18.5h2" /></>),
};

function BottomTabs({ activeView, onNavigate }: Omit<NavTabsProps, 'bottom'>) {
  return (
    <nav
      aria-label="Views"
      style={{
        display: 'flex',
        background: T.surface,
        borderTop: `1px solid ${T.border}`,
        paddingBottom: 'env(safe-area-inset-bottom)',
        flexShrink: 0,
      }}
    >
      {TABS.map((tab) => {
        const active = tab.id === activeView;
        return (
          <button
            key={tab.id}
            onClick={() => onNavigate(tab.id)}
            aria-current={active ? 'page' : undefined}
            style={{
              flex: 1,
              height: 58,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 3,
              background: 'none',
              border: 'none',
              color: active ? T.accent : T.muted,
              fontFamily: T.font,
              fontSize: 11,
              fontWeight: active ? 600 : 500,
              cursor: 'pointer',
            }}
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              {ICONS[tab.id]}
            </svg>
            {tab.label}
          </button>
        );
      })}
    </nav>
  );
}

const TABS: { id: View; label: string }[] = [
  { id: 'live',      label: 'Live'      },
  { id: 'presets',   label: 'Presets'   },
  { id: 'show',      label: 'Show'      },
  { id: 'settings',  label: 'Settings'  },
  { id: 'performer', label: 'Performer' },
];

export default function NavTabs({ activeView, onNavigate, bottom = false }: NavTabsProps) {
  if (bottom) return <BottomTabs activeView={activeView} onNavigate={onNavigate} />;
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'stretch',
        height: T.navH,
        background: T.surface,
        borderBottom: `1px solid ${T.border}`,
        flexShrink: 0,
        paddingLeft: 8,
        gap: 0,
        overflowX: 'auto',
        scrollbarWidth: 'none',
      }}
    >
      {TABS.map((tab) => {
        const active = tab.id === activeView;
        return (
          <button
            key={tab.id}
            onClick={() => onNavigate(tab.id)}
            style={{
              background: 'none',
              border: 'none',
              borderBottom: active ? `2px solid ${T.accent}` : '2px solid transparent',
              color: active ? T.textSub : T.muted,
              fontFamily: T.font,
              fontSize: 12,
              fontWeight: active ? 600 : 400,
              cursor: 'pointer',
              padding: '0 16px',
              height: '100%',
              flexShrink: 0,
              whiteSpace: 'nowrap',
              letterSpacing: '0.04em',
              textTransform: 'uppercase',
              transition: 'color 0.15s, border-color 0.15s',
            }}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

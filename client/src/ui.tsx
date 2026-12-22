/**
 * Shared UI primitives for the lites DMX controller.
 * No state, no hooks, no context — pure style wrappers.
 * All components accept a `style` override for one-off adjustments.
 */
import React from 'react';
import { T } from './theme.js';

// ── Types ─────────────────────────────────────────────────────────────────────

export type BtnVariant = 'primary' | 'ghost' | 'danger' | 'active';
export type BtnSize    = 'sm' | 'md';

// ── Btn ───────────────────────────────────────────────────────────────────────

interface BtnProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: BtnVariant;
  size?: BtnSize;
}

export function Btn({ variant = 'ghost', size = 'md', style, ...rest }: BtnProps) {
  const base: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    border: `1px solid ${
      variant === 'primary' ? T.action
      : variant === 'active'  ? T.select
      : T.border2
    }`,
    borderRadius: T.radiusSm,
    background:
      variant === 'primary' ? T.action
      : variant === 'active'  ? T.selectDim
      : 'transparent',
    color:
      variant === 'primary' ? T.onLight
      : variant === 'active'  ? T.text
      : variant === 'danger'  ? T.danger
      : T.textSub,
    fontFamily: T.font,
    fontSize: size === 'sm' ? 13 : 14,
    fontWeight: 600,

    padding: size === 'sm' ? '5px 10px' : '8px 14px',
    cursor: 'pointer',
    flexShrink: 0,
    transition: 'border-color 0.1s, color 0.1s, background 0.1s',
    userSelect: 'none',
    lineHeight: 1.4,
    ...style,
  };
  return <button style={base} {...rest} />;
}

// ── Input ─────────────────────────────────────────────────────────────────────

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  hasError?: boolean;
}

export function Input({ hasError, style, ...rest }: InputProps) {
  return (
    <input
      style={{
        background: T.surface2,
        border: `1px solid ${hasError ? T.danger : T.border2}`,
        borderRadius: T.radiusSm,
        color: T.text,
        fontFamily: T.font,
        fontSize: 14,
        padding: '5px 9px',
        outline: 'none',
        ...style,
      }}
      {...rest}
    />
  );
}

// ── Select ────────────────────────────────────────────────────────────────────

interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {}

export function Select({ style, children, ...rest }: SelectProps) {
  return (
    <select
      style={{
        background: T.surface2,
        border: `1px solid ${T.border2}`,
        borderRadius: T.radiusSm,
        color: T.text,
        fontFamily: T.font,
        fontSize: 14,
        padding: '5px 8px',
        outline: 'none',
        cursor: 'pointer',
        ...style,
      }}
      {...rest}
    >
      {children}
    </select>
  );
}

// ── Label ─────────────────────────────────────────────────────────────────────
// Small label, typically rendered above a field.

interface LabelProps extends React.HTMLAttributes<HTMLElement> {
  as?: 'label' | 'span' | 'div';
  htmlFor?: string;
}

export function Label({ as: Tag = 'span', style, ...rest }: LabelProps) {
  return (
    <Tag
      style={{
        display: 'block',
        fontFamily: T.font,
        fontSize: 13,
        fontWeight: 600,

        color: T.dim,
        marginBottom: 4,
        ...style,
      }}
      {...rest}
    />
  );
}

// ── Badge ─────────────────────────────────────────────────────────────────────

export type BadgeVariant = 'default' | 'accent' | 'danger' | 'success';

interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

export function Badge({ variant = 'default', style, ...rest }: BadgeProps) {
  const colors: Record<BadgeVariant, { bg: string; border: string; color: string }> = {
    default: { bg: T.surface2,       border: T.border,         color: T.muted   },
    accent:  { bg: T.selectDim,      border: T.select,         color: T.text    },
    danger:  { bg: `${T.danger}22`,  border: `${T.danger}55`,  color: T.danger  },
    success: { bg: `${T.success}22`, border: `${T.success}55`, color: T.success },
  };
  const c = colors[variant];
  return (
    <span
      style={{
        fontFamily: T.font,
        fontSize: 13,
        fontWeight: 600,
        padding: '2px 7px',
        borderRadius: T.radiusSm,
        background: c.bg,
        border: `1px solid ${c.border}`,
        color: c.color,

        flexShrink: 0,
        ...style,
      }}
      {...rest}
    />
  );
}

// ── Divider ───────────────────────────────────────────────────────────────────

interface DividerProps {
  orientation?: 'horizontal' | 'vertical';
  style?: React.CSSProperties;
}

export function Divider({ orientation = 'horizontal', style }: DividerProps) {
  return (
    <div
      style={
        orientation === 'vertical'
          ? { width: 1, alignSelf: 'stretch', background: T.border, flexShrink: 0, ...style }
          : { height: 1, background: T.border, ...style }
      }
    />
  );
}

// ── Section ───────────────────────────────────────────────────────────────────
// Titled section block with optional toolbar on the right.

interface SectionProps {
  title: string;
  toolbar?: React.ReactNode;
  children?: React.ReactNode;
  style?: React.CSSProperties;
  headerStyle?: React.CSSProperties;
}

export function Section({ title, toolbar, children, style, headerStyle }: SectionProps) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', ...style }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '9px 14px',
          borderBottom: `1px solid ${T.border}`,
          flexShrink: 0,
          ...headerStyle,
        }}
      >
        <span
          style={{
            fontFamily: T.font,
            fontSize: 13,
            fontWeight: 600,

            color: T.dim,
          }}
        >
          {title}
        </span>
        {toolbar}
      </div>
      {children}
    </div>
  );
}

// ── SubTabBar ─────────────────────────────────────────────────────────────────
// Inner navigation bar for pages with sub-sections (ShowPage, SettingsPage, PatchPage).

interface SubTab<Id extends string> {
  id: Id;
  label: string;
}

interface SubTabBarProps<Id extends string> {
  tabs: SubTab<Id>[];
  active: Id;
  onChange: (id: Id) => void;
  toolbar?: React.ReactNode;
  style?: React.CSSProperties;
}

export function SubTabBar<Id extends string>({
  tabs, active, onChange, toolbar, style,
}: SubTabBarProps<Id>) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'stretch',
        height: T.subNavH,
        background: T.surface,
        borderBottom: `1px solid ${T.border}`,
        flexShrink: 0,
        paddingLeft: 8,
        ...style,
      }}
    >
      {tabs.map((tab) => {
        const isActive = tab.id === active;
        return (
          <button
            key={tab.id}
            onClick={() => onChange(tab.id)}
            style={{
              background: 'none',
              border: 'none',
              borderBottom: isActive ? `2px solid ${T.text}` : '2px solid transparent',
              color: isActive ? T.text : T.muted,
              fontFamily: T.font,
              fontSize: 13,
              fontWeight: isActive ? 600 : 400,

              cursor: 'pointer',
              padding: '0 16px',
              height: '100%',
              transition: 'color 0.12s, border-color 0.12s',
            }}
          >
            {tab.label}
          </button>
        );
      })}
      {toolbar && (
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', paddingRight: 10 }}>
          {toolbar}
        </div>
      )}
    </div>
  );
}

// ── EmptyState ────────────────────────────────────────────────────────────────

interface EmptyStateProps {
  message: string;
  detail?: string;
  style?: React.CSSProperties;
}

export function EmptyState({ message, detail, style }: EmptyStateProps) {
  return (
    <div
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        padding: 40,
        ...style,
      }}
    >
      <span style={{ fontFamily: T.font, fontSize: 14, color: T.dim }}>{message}</span>
      {detail && (
        <span
          style={{
            fontFamily: T.font,
            fontSize: 13,
            color: T.dim,
            lineHeight: 1.5,
            textAlign: 'center',
            maxWidth: 240,
          }}
        >
          {detail}
        </span>
      )}
    </div>
  );
}

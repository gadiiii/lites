/**
 * Design tokens.
 *
 * The stage is the only thing that gives off light, so the console around it
 * is black and neutral gray. Color carries one meaning each:
 *   lamp   — on, live, or how bright
 *   danger — blackout and destructive actions
 * White means "picked" or "the one button that moves things forward".
 *
 * Inline styles read `T`; CSS modules read the same values as custom
 * properties (`--surface`, `--danger`, …), set once by applyTheme().
 */
export const T = {
  // Surfaces
  stage:    '#000000',
  bg:       '#0b0b0b',
  panel:    '#101010',   // inset area, darker than a surface
  surface:  '#161616',
  surface2: '#242424',
  surface3: '#303030',

  // Borders
  border:   '#2c2c2c',
  border2:  '#4d4d4d',

  // Meaning
  accent:    '#ffcb75',  // lamp
  select:    '#ffffff',
  selectDim: '#3b3b3b',
  action:    '#ffffff',
  onLight:   '#000000',  // text on lamp or action
  danger:    '#ff8a80',  // danger text and outlines
  dangerBg:  '#cf2e26',  // blackout on; white text
  dangerDim: '#3a1a19',
  success:   '#7fd1a0',

  // Text
  text:     '#f7f7f7',
  textSub:  '#dcdcdc',
  muted:    '#bababa',   // ~9:1 on surface
  dim:      '#a0a0a0',   // ~7:1 on surface
  faint:    '#4a4a4a',   // decorative only, never text

  // Instrument Sans has a width axis: fontStretch '75%'–'100%' for tight labels
  font:     '"Instrument Sans Variable",system-ui,sans-serif',

  // Shape
  radius:   14,
  radiusSm: 8,

  // Layout
  topBarH:    76,
  railW:      92,
  subNavH:    48,

  // Spacing scale (multiples of 4px)
  sp: { 0:0, 1:4, 2:8, 3:12, 4:16, 5:20, 6:24, 8:32, 10:40, 12:48 } as const,

  // Elevation shadows
  shadow: {
    sm: '0 1px 3px rgba(0,0,0,0.5)',
    md: '0 4px 12px rgba(0,0,0,0.6)',
    lg: '0 12px 32px rgba(0,0,0,0.7)',
  } as const,

} as const;

/** Expose the flat tokens as CSS custom properties for stylesheets. */
export function applyTheme(): void {
  for (const [name, value] of Object.entries(T)) {
    if (typeof value === 'string') document.documentElement.style.setProperty(`--${name}`, value);
  }
}

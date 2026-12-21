/**
 * Design tokens.
 *
 * The stage is the only thing that gives off light. The console around it is
 * the blue of backstage running lights, and color carries one meaning each:
 *   lamp   — on, live, or how bright
 *   select — picked by you
 *   action — the one button that moves things forward
 *   danger — blackout and destructive actions
 */
export const T = {
  // Surfaces
  stage:    '#000000',
  bg:       '#0d1730',
  panel:    '#121d3a',   // inset area, darker than a surface
  surface:  '#162345',
  surface2: '#1f2f58',
  surface3: '#2a3d6e',

  // Borders
  border:   '#263864',
  border2:  '#42588c',

  // Meaning
  accent:    '#ffcb75',  // lamp
  select:    '#8fabe6',
  selectDim: '#35508f',
  action:    '#dce4f2',
  onLight:   '#0d1730',  // text on lamp or action
  danger:    '#ff5a4f',
  dangerDim: '#5a2331',
  success:   '#7fd1a0',

  // Text
  text:     '#eef1f6',
  textSub:  '#cdd6e6',
  muted:    '#a9b8d8',   // ~7:1 on surface
  dim:      '#8c9dc2',   // ~5:1 on surface
  faint:    '#3a4c7a',   // decorative only, never text

  // Archivo has a width axis: set fontStretch '62%'–'125%' for tight labels
  font:     '"Archivo Variable",system-ui,sans-serif',

  // Shape
  radius:   8,
  radiusSm: 5,

  // Layout
  topBarH:    48,
  sidebarW:   240,
  bottomPanH: 232,
  navH:       40,
  subNavH:    40,

  // Spacing scale (multiples of 4px)
  sp: { 0:0, 1:4, 2:8, 3:12, 4:16, 5:20, 6:24, 8:32, 10:40, 12:48 } as const,

  // Elevation shadows
  shadow: {
    sm: '0 1px 3px rgba(0,0,0,0.5)',
    md: '0 4px 12px rgba(0,0,0,0.6)',
    lg: '0 12px 32px rgba(0,0,0,0.7)',
  } as const,

} as const;

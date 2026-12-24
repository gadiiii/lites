// ── Shared protocol types used by both server and client ──────────────────────
// This is the single source of truth for the WebSocket message contract.

// ── Data shapes ───────────────────────────────────────────────────────────────

export interface Profile {
  id: string;
  name: string;
  channelCount: number;
  /** Maps param name → byte offset from fixture start address (0-indexed) */
  /**
   * `panFine` / `tiltFine` name the low bytes of 16-bit movement. They are
   * filled in from pan and tilt, never set on their own.
   */
  params: Record<string, number>;
  /** Values a newly added fixture starts with, where 0 won't do. Pan and tilt start centered. */
  defaults?: Record<string, number>;
  /** See dimsWithColor(). Left out: decided by the model. */
  dimsWithColor?: boolean;
}

/** Models whose dimmer channel only works on their built-in programs, from their manuals. */
const PROGRAM_DIMMER_ONLY = [/slimpar t12 ?bt/i];

/**
 * True when a light ignores its dimmer channel while showing a color, so lites
 * has to dim the color channels instead.
 */
export function dimsWithColor(p: Pick<Profile, 'name' | 'params' | 'dimsWithColor'>): boolean {
  if (p.params['dimmer'] === undefined || p.params['red'] === undefined) return false;
  return p.dimsWithColor ?? PROGRAM_DIMMER_ONLY.some((model) => model.test(p.name));
}

/** True for a channel that only carries the low byte of pan or tilt. */
export function isFineChannel(params: Record<string, number>, name: string): boolean {
  return (name === 'panFine' && 'pan' in params) || (name === 'tiltFine' && 'tilt' in params);
}

/** Pan and tilt sit at mid travel; values may carry a fraction, for 16-bit lights. */
export const CENTER = 127.5;

/** How a moving light hangs, so that left is left whichever way up it is. */
export interface Mounting {
  panInvert?: boolean;
  tiltInvert?: boolean;
  panTiltSwap?: boolean;
}

/**
 * Channels made of slots (gobos, color wheels, shutters, built-in programs).
 * Fading one shows every slot on the way and can trip a reset, so they jump.
 */
const SLOTS = /^(gobo|colorWheel|colorMacro|prism|strobe|shutter|auto|maintenance|speed|animation|effect)/;

/** One param of a crossfade, `t` from 0 to 1. */
export function fadeValue(param: string, from: number, to: number, t: number): number {
  return t >= 1 || SLOTS.test(param) ? to : from + (to - from) * t;
}

export interface FixtureDef extends Mounting {
  id: string;
  name: string;
  /** DMX start address, 1-indexed (1–512) */
  address: number;
  /** DMX universe, 1-indexed (1–MAX_UNIVERSES). Missing = 1, as in older shows. */
  universe?: number;
  profileId: string;
}

export interface FixtureParams {
  dimmer: number; // 0–255
  red: number;    // 0–255
  green: number;  // 0–255
  blue: number;   // 0–255
  [key: string]: number; // extensible for future param types
}

export interface FixturePosition {
  x: number;
  y: number;
}

/** Stage-plot image rendered behind fixtures on the Live stage */
export interface StageBackground {
  /** Server URL, e.g. "/api/stage-background/file?v=123" */
  url: string;
  /** 0–1 */
  opacity: number;
}

// ── Groups ────────────────────────────────────────────────────────────────────

export interface Group {
  id: string;
  name: string;
  fixtureIds: string[];
}

// ── Positions ─────────────────────────────────────────────────────────────────

/** Where one moving light points: 0–255, with fractions for 16-bit lights. */
export interface Aim { pan: number; tilt: number }

/** A named spot on stage, with the aim each moving light needs to hit it. */
export interface Position {
  id: string;
  name: string;
  /** fixtureId → aim */
  aims: Record<string, Aim>;
  createdAt: number; // epoch ms
}

// ── Presets ───────────────────────────────────────────────────────────────────

export interface Preset {
  id: string;
  name: string;
  /** fixtureId → captured params at save time */
  values: Record<string, Partial<FixtureParams>>;
  /** fixtureId → position it was at. Re-aiming that position updates `values`. */
  aimedAt?: Record<string, string>;
  createdAt: number; // epoch ms
}

// ── Effects ───────────────────────────────────────────────────────────────────

export type Waveform = 'sine' | 'square' | 'triangle' | 'sawtooth' | 'random';

/**
 * What an effect drives:
 *   param — one channel, between min and max
 *   hue   — red/green/blue together, sweeping between two hues
 *   move  — pan and tilt, drawing a shape around the fixture's current aim
 */
export type EffectKind = 'param' | 'hue' | 'move';

/** Order in which the phase offset is dealt out to fixtures. */
export const SPREAD_MODES = ['order', 'left-right', 'right-left', 'center-out', 'random'] as const;
export type SpreadMode = typeof SPREAD_MODES[number];

export const MOVE_SHAPES = ['circle', 'figure8', 'pan', 'tilt', 'random'] as const;
export type MoveShape = typeof MOVE_SHAPES[number];

export const TEMPO_MIN = 30;
export const TEMPO_MAX = 300;

/** Settings an instance can override; undefined = use the template's value. */
export interface EffectOptions {
  rateBpm?: number;       // cycles per minute, 1–1200 (ignored while tempoSync is on)
  min?: number;           // param effects, 0–255
  max?: number;           // param effects, 0–255
  /** Phase offset between neighbouring fixtures, in degrees */
  phaseSpread?: number;
  spreadMode?: SpreadMode;
  /** Follow the show tempo instead of rateBpm */
  tempoSync?: boolean;
  /** Cycles per beat while following the tempo (0.25 = one cycle every 4 beats) */
  tempoMultiplier?: number;
  /** Hue effects: degrees 0–360. Takes the short way round unless 360 apart. */
  hueFrom?: number;
  hueTo?: number;
  saturation?: number;    // hue effects, 0–100
  size?: number;          // move effects, 0–100 % of full travel
}

export interface EffectTemplate extends EffectOptions {
  id: string;
  name: string;
  category: 'dimmer' | 'color' | 'rgb' | 'movement';
  /** Default 'param' */
  kind?: EffectKind;
  shape?: MoveShape;
  waveform: Waveform;
  /** Param effects: the channel. Hue/move effects: a display label. */
  param: string;
  rateBpm: number;
  min: number;
  max: number;
  phaseSpread: number;
  /** Superseded: still runs in saved shows, hidden from the library */
  legacy?: boolean;
}

export interface EffectInstance extends EffectOptions {
  id: string;
  templateId: string;
  fixtureIds: string[];
  active: boolean;
  startTime: number; // epoch ms
}

// ── Cuelists ──────────────────────────────────────────────────────────────────

export type FollowMode = 'manual' | 'follow' | 'auto';

export interface Cue {
  id: string;
  label: string;
  number: number; // float, e.g. 1, 2, 2.5
  /** fixtureId → params for this cue (captured from live state when recorded) */
  values: Record<string, Partial<FixtureParams>>;
  /** fixtureId → position it was at. Re-aiming that position updates `values`. */
  aimedAt?: Record<string, string>;
  fadeIn: number;   // seconds
  fadeOut: number;  // seconds
  followMode: FollowMode;
  followTime?: number; // seconds, for 'follow' and 'auto' modes
}

export interface Cuelist {
  id: string;
  name: string;
  cues: Cue[];
}

export interface CuelistPlayback {
  activeCueId: string | null;
  playing: boolean;
  fadingOutCueId?: string | null; // cue currently fading out
}

// ── Simple Performer Page ─────────────────────────────────────────────────────

export type SimpleTileType = 'preset' | 'cuelistGo' | 'blackout' | 'flash' | 'scene' | 'position';

export interface SimpleTile {
  id: string;
  type: SimpleTileType;
  label: string;
  /** Optional hex background colour for the button, e.g. "#e53935" */
  color?: string;
  order: number;
  // Type-specific payload (only the relevant field is used):
  presetId?: string;                                    // type=preset
  cuelistId?: string;                                   // type=cuelistGo
  fixtureIds?: string[];                                // type=flash
  positionId?: string;                                  // type=position
  sceneValues?: Record<string, Partial<FixtureParams>>; // type=scene
  /** Per-tile transition override (ms). undefined = use page defaultFadeMs. */
  fadeMs?: number;
}

export interface SimplePageConfig {
  title: string;
  /** Number of tile columns in the grid */
  columns: 2 | 3 | 4;
  tiles: SimpleTile[];
  /** Default transition fade for preset/scene tiles (ms). undefined/0 = instant. */
  defaultFadeMs?: number;
}

// ── DMX Output Drivers ────────────────────────────────────────────────────────

export type OutputDriverType = 'enttec-usb' | 'artnet' | 'sacn' | 'null';

export interface OutputDriverConfig {
  driver: OutputDriverType;
  serialPort?: string;
  artnetIp?: string;
  artnetUniverse?: number;
  sacnUniverse?: number;
}

export const DMX_CHANNELS = 512;
export const MAX_UNIVERSES = 16;

/** Universes with their own output, keyed by universe number. The rest follow the main output. */
export type UniverseOutputs = Record<string, OutputDriverConfig>;

export interface UniverseRoute {
  universe: number;
  /** Where it goes, or null when it isn't sent anywhere (see problem). */
  config: OutputDriverConfig | null;
  /** True when this universe has its own output instead of following the main one. */
  custom: boolean;
  problem?: string;
}

/** The universes that have fixtures, in order. Universe 1 is always included. */
export function usedUniverses(fixtures: Record<string, FixtureDef>): number[] {
  const used = new Set([1]);
  for (const f of Object.values(fixtures)) {
    const u = f.universe ?? 1;
    if (Number.isInteger(u) && u >= 1 && u <= MAX_UNIVERSES) used.add(u);
  }
  return [...used].sort((a, b) => a - b);
}

function followMain(main: OutputDriverConfig, universe: number): OutputDriverConfig | string {
  switch (main.driver) {
    case 'artnet': {
      const n = (main.artnetUniverse ?? 0) + universe - 1;
      return n > 32767 ? 'Art-Net universe numbers stop at 32767' : { ...main, artnetUniverse: n };
    }
    case 'sacn': {
      const n = (main.sacnUniverse ?? 1) + universe - 1;
      return n > 63999 ? 'sACN universe numbers stop at 63999' : { ...main, sacnUniverse: n };
    }
    case 'enttec-usb':
      return universe === 1 ? main : 'The USB Pro only carries universe 1. Choose an output for this one.';
    default:
      return main;
  }
}

function destination(c: OutputDriverConfig): string | null {
  switch (c.driver) {
    case 'artnet': return `artnet ${c.artnetIp ?? ''} ${c.artnetUniverse ?? 0}`;
    case 'sacn': return `sacn ${c.sacnUniverse ?? 1}`;
    case 'enttec-usb': return `usb ${c.serialPort ?? ''}`;
    default: return null;
  }
}

/**
 * Decide where each universe is sent. Network outputs number universes in
 * order from the main output's start number; two universes never share a
 * destination, because the fixtures there would flicker between them.
 */
export function resolveUniverseRoutes(
  main: OutputDriverConfig,
  overrides: UniverseOutputs,
  universes: number[],
): UniverseRoute[] {
  const taken = new Map<string, number>();
  return universes.map((universe) => {
    const own = overrides[universe];
    const custom = !!own;
    const target = own ?? followMain(main, universe);
    if (typeof target === 'string') return { universe, config: null, custom, problem: target };
    const dest = destination(target);
    if (dest) {
      const other = taken.get(dest);
      if (other !== undefined) {
        return { universe, config: null, custom, problem: `Universe ${other} already goes to this output` };
      }
      taken.set(dest, universe);
    }
    return { universe, config: target, custom };
  });
}

// ── MIDI ──────────────────────────────────────────────────────────────────────

export type MidiTargetType = 'fixtureParam' | 'preset' | 'blackout' | 'cueGo' | 'masterDimmer';

export interface MidiTarget {
  type: MidiTargetType;
  fixtureId?: string;
  param?: string;
  presetId?: string;
  cuelistId?: string;
}

export interface MidiMapping {
  id: string;
  label: string;
  source: 'note' | 'cc';
  channel: number; // 0–15
  number: number;  // 0–127 (CC number or note number)
  target: MidiTarget;
}

// ── OSC ───────────────────────────────────────────────────────────────────────

export interface OscConfig {
  enabled: boolean;
  port: number; // default 8000
}

// ── Timelines ─────────────────────────────────────────────────────────────────

export interface TimelineEvent {
  id: string;
  time: number;     // ms from timeline start
  fixtureId: string;
  param: string;
  value: number;    // 0–255
  fadeIn: number;   // ms ramp-in duration
}

export interface Timeline {
  id: string;
  name: string;
  duration: number; // ms
  events: TimelineEvent[];
  loop: boolean;
}

export interface TimelinePlayback {
  playing: boolean;
  position: number; // ms
}

// ── Show state ────────────────────────────────────────────────────────────────

export interface ShowState {
  schemaVersion: number;
  profiles: Record<string, Profile>;
  fixtures: Record<string, FixtureDef>;
  fixtureParams: Record<string, FixtureParams>;
  fixturePositions: Record<string, FixturePosition>;
  blackout: boolean;
  /** Grand master dimmer: 0–255, scales all physical DMX dimmer output. Default 255 (full). */
  masterDimmer: number;
  groups: Record<string, Group>;
  presets: Record<string, Preset>;
  /** Saved aims for moving lights (persisted) */
  positions: Record<string, Position>;
  /** Built-in effect templates (read-only, not persisted) */
  effectTemplates: EffectTemplate[];
  /** User-created effect instances (persisted) */
  effectInstances: EffectInstance[];
  /** Show tempo followed by tempo-synced effects (persisted) */
  tempoBpm: number;
  cuelists: Record<string, Cuelist>;
  /** Ephemeral playback state — not persisted, server-only runtime */
  cuelistPlayback: Record<string, CuelistPlayback>;
  /** Performer page configuration (persisted) */
  simplePageConfig: SimplePageConfig;
  /** MIDI input mappings (persisted) */
  midiMappings: MidiMapping[];
  /** Timelines / programmer sequences (persisted) */
  timelines: Record<string, Timeline>;
  /** Ephemeral timeline playback state */
  timelinePlayback: Record<string, TimelinePlayback>;
  /** Output driver config (persisted) */
  outputDriverConfig: OutputDriverConfig;
  universeOutputs?: UniverseOutputs;
  /** OSC input config (persisted) */
  oscConfig: OscConfig;
  /** Stage-plot background image (persisted) */
  stageBackground?: StageBackground | null;
}

// ── Client → Server messages ──────────────────────────────────────────────────

export interface GetStateMsg {
  type: 'getState';
}

export interface SetFixtureMsg {
  type: 'setFixture';
  fixtureId: string;
  /** Partial update — only include the params that changed */
  params: Partial<FixtureParams>;
}

/**
 * Batched param update for several fixtures at once — what the UI sends while
 * dragging a control with a multi-selection. One message, one broadcast.
 */
export interface SetFixturesMsg {
  type: 'setFixtures';
  fixtures: Record<string, Partial<FixtureParams>>;
}

export interface MoveFixtureMsg {
  type: 'moveFixture';
  fixtureId: string;
  x: number;
  y: number;
}

export interface SetBlackoutMsg {
  type: 'setBlackout';
  active: boolean;
}

/** Flip blackout server-side — safe when several controllers race (Companion, MIDI, UI). */
export interface ToggleBlackoutMsg {
  type: 'toggleBlackout';
}

/** Nudge the grand master by `delta` (−255…255), clamped. For rotary encoders. */
export interface AdjustMasterDimmerMsg {
  type: 'adjustMasterDimmer';
  delta: number;
}

/** Set params on every fixture in a group. */
export interface SetGroupMsg {
  type: 'setGroup';
  groupId: string;
  params: Partial<FixtureParams>;
}

export interface SetMasterDimmerMsg {
  type: 'setMasterDimmer';
  /** 0–255. Applied to all physical DMX dimmer channels at output time. Stored params are unchanged. */
  value: number;
}

// Patch CRUD
export interface AddFixtureMsg extends Mounting {
  type: 'addFixture';
  name: string;
  address: number;
  universe?: number;
  profileId: string;
}

export interface UpdateFixtureMsg {
  type: 'updateFixture';
  fixtureId: string;
  changes: { name?: string; address?: number; universe?: number; profileId?: string } & Mounting;
}

export interface DeleteFixtureMsg {
  type: 'deleteFixture';
  fixtureId: string;
}

export interface AddProfileMsg {
  type: 'addProfile';
  name: string;
  channelCount: number;
  params: Record<string, number>;
  defaults?: Record<string, number>;
  dimsWithColor?: boolean;
}

export interface UpdateProfileMsg {
  type: 'updateProfile';
  profileId: string;
  changes: { name?: string; channelCount?: number; params?: Record<string, number>; defaults?: Record<string, number>; dimsWithColor?: boolean };
}

export interface DeleteProfileMsg {
  type: 'deleteProfile';
  profileId: string;
}

// Groups
export interface AddGroupMsg {
  type: 'addGroup';
  name: string;
  fixtureIds: string[];
}

export interface UpdateGroupMsg {
  type: 'updateGroup';
  groupId: string;
  changes: { name?: string; fixtureIds?: string[] };
}

export interface DeleteGroupMsg {
  type: 'deleteGroup';
  groupId: string;
}

// Presets
export interface SavePresetMsg {
  type: 'savePreset';
  name: string;
  fixtureIds?: string[]; // undefined = capture all fixtures
}

export interface RecallPresetMsg {
  type: 'recallPreset';
  presetId: string;
  /** Crossfade duration in ms. 0/undefined = instant. */
  fadeMs?: number;
}

/**
 * Apply a set of fixture param values (a "scene") in one message, optionally
 * crossfaded. Used by performer scene tiles — allowed for simple connections
 * because it is scoped to the tile's own stored values.
 */
export interface ApplySceneMsg {
  type: 'applyScene';
  sceneValues: Record<string, Partial<FixtureParams>>;
  fadeMs?: number;
}

export interface DeletePresetMsg {
  type: 'deletePreset';
  presetId: string;
}

export interface RenamePresetMsg {
  type: 'renamePreset';
  presetId: string;
  name: string;
}

/**
 * Update an existing preset's stored values from the current live state.
 * If fixtureIds is provided, only those fixtures are captured (can change scope).
 * If omitted, uses the preset's existing fixture scope.
 */
export interface UpdatePresetMsg {
  type: 'updatePreset';
  presetId: string;
  /** If provided, replace the preset's scope with these fixtures. Otherwise re-use existing scope. */
  fixtureIds?: string[];
}

// Positions
/** Save where these moving lights point right now. */
export interface AddPositionMsg {
  type: 'addPosition';
  name: string;
  fixtureIds: string[];
}

/** Rename, or re-aim `fixtureIds` to where they point now. Presets and cues saved there follow. */
export interface UpdatePositionMsg {
  type: 'updatePosition';
  positionId: string;
  name?: string;
  fixtureIds?: string[];
}

export interface DeletePositionMsg {
  type: 'deletePosition';
  positionId: string;
}

export interface RecallPositionMsg {
  type: 'recallPosition';
  positionId: string;
  /** Only move these lights. Default: every light in the position. */
  fixtureIds?: string[];
  fadeMs?: number;
}

// Effects
export interface AddEffectMsg extends EffectOptions {
  type: 'addEffect';
  templateId: string;
  fixtureIds: string[];
}

export interface UpdateEffectMsg {
  type: 'updateEffect';
  instanceId: string;
  changes: EffectOptions & { fixtureIds?: string[]; active?: boolean };
}

/** One tap on the beat. Two or more taps in a row set the show tempo. */
export interface TapTempoMsg {
  type: 'tapTempo';
}

export interface SetTempoMsg {
  type: 'setTempo';
  bpm: number;
}

export interface AdjustTempoMsg {
  type: 'adjustTempo';
  delta: number;
}

export interface RemoveEffectMsg {
  type: 'removeEffect';
  instanceId: string;
}

export interface ToggleEffectMsg {
  type: 'toggleEffect';
  instanceId: string;
  active: boolean;
}

// Cuelists
export interface AddCuelistMsg {
  type: 'addCuelist';
  name: string;
}

export interface DeleteCuelistMsg {
  type: 'deleteCuelist';
  cuelistId: string;
}

export interface RecordCueMsg {
  type: 'recordCue';
  cuelistId: string;
  label: string;
  fadeIn: number;
  fadeOut: number;
  followMode: FollowMode;
  followTime?: number;
  /** If provided, update existing cue's metadata (keep its values) */
  cueId?: string;
}

export interface UpdateCueMsg {
  type: 'updateCue';
  cuelistId: string;
  cueId: string;
  changes: {
    label?: string;
    fadeIn?: number;
    fadeOut?: number;
    followMode?: FollowMode;
    followTime?: number;
  };
}

export interface DeleteCueMsg {
  type: 'deleteCue';
  cuelistId: string;
  cueId: string;
}

export interface CuelistGoMsg {
  type: 'cuelistGo';
  cuelistId: string;
}

export interface CuelistBackMsg {
  type: 'cuelistBack';
  cuelistId: string;
}

export interface CuelistStopMsg {
  type: 'cuelistStop';
  cuelistId: string;
}

export interface JumpToCueMsg {
  type: 'jumpToCue';
  cuelistId: string;
  cueId: string;
}

/**
 * Flash / bump: hold to set all listed fixtures' dimmer to 255,
 * release to restore the values captured at flash-on time.
 */
export interface FlashMsg {
  type: 'flash';
  fixtureIds: string[];
  active: boolean;
}

/** Admin: update the simple performer page config */
export interface UpdateSimplePageMsg {
  type: 'updateSimplePage';
  config: SimplePageConfig;
}

// Output driver
export interface SetOutputDriverMsg {
  type: 'setOutputDriver';
  config: OutputDriverConfig;
}

/** Give one universe its own output; null makes it follow the main output again. */
export interface SetUniverseOutputMsg {
  type: 'setUniverseOutput';
  universe: number;
  config: OutputDriverConfig | null;
}

export interface GetOutputDriverMsg {
  type: 'getOutputDriver';
}

// MIDI
export interface ListMidiPortsMsg {
  type: 'listMidiPorts';
}

export interface SetMidiPortMsg {
  type: 'setMidiPort';
  port: string | null;
}

export interface AddMidiMappingMsg {
  type: 'addMidiMapping';
  label: string;
  source: 'note' | 'cc';
  channel: number;
  number: number;
  target: MidiTarget;
}

export interface UpdateMidiMappingMsg {
  type: 'updateMidiMapping';
  mappingId: string;
  changes: Partial<Omit<MidiMapping, 'id'>>;
}

export interface DeleteMidiMappingMsg {
  type: 'deleteMidiMapping';
  mappingId: string;
}

export interface MidiLearnStartMsg {
  type: 'midiLearnStart';
  mappingId: string; // which mapping slot to update
}

export interface MidiLearnStopMsg {
  type: 'midiLearnStop';
}

// OSC
export interface SetOscConfigMsg {
  type: 'setOscConfig';
  config: OscConfig;
}

// Timelines
export interface AddTimelineMsg {
  type: 'addTimeline';
  name: string;
  duration: number;
  loop?: boolean;
}

export interface DeleteTimelineMsg {
  type: 'deleteTimeline';
  timelineId: string;
}

export interface UpdateTimelineMsg {
  type: 'updateTimeline';
  timelineId: string;
  changes: { name?: string; duration?: number; loop?: boolean };
}

export interface AddTimelineEventMsg {
  type: 'addTimelineEvent';
  timelineId: string;
  event: Omit<TimelineEvent, 'id'>;
}

export interface UpdateTimelineEventMsg {
  type: 'updateTimelineEvent';
  timelineId: string;
  eventId: string;
  changes: Partial<Omit<TimelineEvent, 'id'>>;
}

export interface DeleteTimelineEventMsg {
  type: 'deleteTimelineEvent';
  timelineId: string;
  eventId: string;
}

export interface TimelineGoMsg {
  type: 'timelineGo';
  timelineId: string;
}

export interface TimelineStopMsg {
  type: 'timelineStop';
  timelineId: string;
}

export interface TimelineJumpMsg {
  type: 'timelineJump';
  timelineId: string;
  positionMs: number;
}

// Export / Import
export interface ExportShowMsg {
  type: 'exportShow';
}

export interface ImportShowMsg {
  type: 'importShow';
  data: Partial<ShowState>;
}

// Backups
/** Why a backup was taken: `import` and `restore` ones hold the show as it was before that. */
export type BackupReason = 'auto' | 'start' | 'manual' | 'import' | 'restore' | 'damaged';

export interface ShowBackup {
  id: string;
  createdAt: number; // epoch ms
  reason: BackupReason;
  fixtures: number;
  presets: number;
  cues: number;
}

/** Answered with a `backups` message, as are the two below. */
export interface ListBackupsMsg {
  type: 'listBackups';
}

export interface CreateBackupMsg {
  type: 'createBackup';
}

export interface RestoreBackupMsg {
  type: 'restoreBackup';
  backupId: string;
}

// Undo
export interface UndoMsg {
  type: 'undo';
}

// Stage background
export interface SetStageBackgroundMsg {
  type: 'setStageBackground';
  /** null clears the background */
  background: StageBackground | null;
}

export type ClientMessage =
  | GetStateMsg
  | SetFixtureMsg
  | SetFixturesMsg
  | MoveFixtureMsg
  | SetBlackoutMsg
  | ToggleBlackoutMsg
  | AdjustMasterDimmerMsg
  | SetGroupMsg
  | SetMasterDimmerMsg
  | AddFixtureMsg
  | UpdateFixtureMsg
  | DeleteFixtureMsg
  | AddProfileMsg
  | UpdateProfileMsg
  | DeleteProfileMsg
  | AddGroupMsg
  | UpdateGroupMsg
  | DeleteGroupMsg
  | SavePresetMsg
  | RecallPresetMsg
  | ApplySceneMsg
  | DeletePresetMsg
  | RenamePresetMsg
  | UpdatePresetMsg
  | AddPositionMsg
  | UpdatePositionMsg
  | DeletePositionMsg
  | RecallPositionMsg
  | AddEffectMsg
  | UpdateEffectMsg
  | RemoveEffectMsg
  | ToggleEffectMsg
  | TapTempoMsg
  | SetTempoMsg
  | AdjustTempoMsg
  | AddCuelistMsg
  | DeleteCuelistMsg
  | RecordCueMsg
  | UpdateCueMsg
  | DeleteCueMsg
  | CuelistGoMsg
  | CuelistBackMsg
  | CuelistStopMsg
  | JumpToCueMsg
  | FlashMsg
  | UpdateSimplePageMsg
  | SetOutputDriverMsg
  | SetUniverseOutputMsg
  | GetOutputDriverMsg
  | ListMidiPortsMsg
  | SetMidiPortMsg
  | AddMidiMappingMsg
  | UpdateMidiMappingMsg
  | DeleteMidiMappingMsg
  | MidiLearnStartMsg
  | MidiLearnStopMsg
  | SetOscConfigMsg
  | AddTimelineMsg
  | DeleteTimelineMsg
  | UpdateTimelineMsg
  | AddTimelineEventMsg
  | UpdateTimelineEventMsg
  | DeleteTimelineEventMsg
  | TimelineGoMsg
  | TimelineStopMsg
  | TimelineJumpMsg
  | ExportShowMsg
  | ImportShowMsg
  | ListBackupsMsg
  | CreateBackupMsg
  | RestoreBackupMsg
  | UndoMsg
  | SetStageBackgroundMsg;

// ── Server → Client messages ──────────────────────────────────────────────────

export interface StateMsg {
  type: 'state';
  payload: ShowState;
}

/** Hot-path broadcast: sparse map of only the fixtures whose params changed */
export interface DmxUpdateMsg {
  type: 'dmxUpdate';
  fixtures: Record<string, Partial<FixtureParams>>;
  blackout: boolean;
  masterDimmer: number;
}

export interface ErrorMsg {
  type: 'error';
  code: string;
  message: string;
}

/** Broadcast after any fixture/profile CRUD */
export interface PatchUpdateMsg {
  type: 'patchUpdate';
  profiles: Record<string, Profile>;
  fixtures: Record<string, FixtureDef>;
  fixturePositions: Record<string, FixturePosition>;
  fixtureParams: Record<string, FixtureParams>;
}

export interface PresetsUpdateMsg {
  type: 'presetsUpdate';
  presets: Record<string, Preset>;
}

export interface PositionsUpdateMsg {
  type: 'positionsUpdate';
  positions: Record<string, Position>;
}

export interface EffectsUpdateMsg {
  type: 'effectsUpdate';
  effectInstances: EffectInstance[];
}

/** Sent on connect and whenever the tempo changes or is tapped. */
export interface TempoUpdateMsg {
  type: 'tempoUpdate';
  bpm: number;
  /** Beat clock at send time; the fraction says how far into the beat we are */
  beat: number;
}

export interface CuelistsUpdateMsg {
  type: 'cuelistsUpdate';
  cuelists: Record<string, Cuelist>;
  cuelistPlayback: Record<string, CuelistPlayback>;
}

/** Broadcast to all clients (including Simple page) when config changes */
export interface SimplePageUpdateMsg {
  type: 'simplePageUpdate';
  config: SimplePageConfig;
}

export interface GroupsUpdateMsg {
  type: 'groupsUpdate';
  groups: Record<string, Group>;
}

export interface OutputDriverUpdateMsg {
  type: 'outputDriverUpdate';
  config: OutputDriverConfig;
  universeOutputs: UniverseOutputs;
  driverStatus: 'connected' | 'disconnected' | 'error';
}

export interface MidiPortsUpdateMsg {
  type: 'midiPortsUpdate';
  ports: string[];
  activePort: string | null;
}

export interface MidiMappingsUpdateMsg {
  type: 'midiMappingsUpdate';
  mappings: MidiMapping[];
}

export interface MidiLearnUpdateMsg {
  type: 'midiLearnUpdate';
  mappingId: string | null; // null = learn mode off
}

export interface OscConfigUpdateMsg {
  type: 'oscConfigUpdate';
  config: OscConfig;
}

export interface TimelinesUpdateMsg {
  type: 'timelinesUpdate';
  timelines: Record<string, Timeline>;
  playback: Record<string, TimelinePlayback>;
}

export interface ShowExportMsg {
  type: 'showExport';
  data: ShowState;
}

/** Newest first. Sent only to the client that asked. */
export interface BackupsMsg {
  type: 'backups';
  backups: ShowBackup[];
  /** What the request just did, when it worked */
  done?: 'created' | 'restored';
}

/** Broadcast whenever the undo stack changes */
export interface UndoUpdateMsg {
  type: 'undoUpdate';
  available: boolean;
  /** Label of the operation that would be undone, e.g. 'delete fixture "Wash 1"' */
  label: string | null;
}

export interface StageBackgroundUpdateMsg {
  type: 'stageBackgroundUpdate';
  background: StageBackground | null;
}

export type ServerMessage =
  | StateMsg
  | DmxUpdateMsg
  | ErrorMsg
  | PatchUpdateMsg
  | PresetsUpdateMsg
  | PositionsUpdateMsg
  | EffectsUpdateMsg
  | TempoUpdateMsg
  | CuelistsUpdateMsg
  | SimplePageUpdateMsg
  | GroupsUpdateMsg
  | OutputDriverUpdateMsg
  | MidiPortsUpdateMsg
  | MidiMappingsUpdateMsg
  | MidiLearnUpdateMsg
  | OscConfigUpdateMsg
  | TimelinesUpdateMsg
  | ShowExportMsg
  | BackupsMsg
  | UndoUpdateMsg
  | StageBackgroundUpdateMsg;

// ── Control API (HTTP) ────────────────────────────────────────────────────────

/** Message types accepted by POST /api/control — show operation, not show editing. */
export const CONTROL_MESSAGE_TYPES = [
  'setFixture', 'setFixtures', 'setGroup',
  'setBlackout', 'toggleBlackout', 'setMasterDimmer', 'adjustMasterDimmer',
  'recallPreset', 'recallPosition', 'applyScene', 'flash', 'toggleEffect',
  'tapTempo', 'setTempo', 'adjustTempo',
  'cuelistGo', 'cuelistBack', 'cuelistStop', 'jumpToCue',
  'timelineGo', 'timelineStop', 'timelineJump',
] as const;

export interface ControlCueRef {
  id: string;
  number: number;
  label: string;
}

/** Response of GET /api/status: a compact summary for external controllers. */
export interface ControlStatus {
  blackout: boolean;
  /** 0–255 */
  masterDimmer: number;
  tempoBpm: number;
  cuelists: Array<{
    id: string;
    name: string;
    activeCue: ControlCueRef | null;
    nextCue: ControlCueRef | null;
    fading: boolean;
  }>;
  presets: Array<{ id: string; name: string }>;
  positions: Array<{ id: string; name: string }>;
  groups: Array<{ id: string; name: string; fixtureIds: string[] }>;
  effects: Array<{ id: string; name: string; active: boolean; fixtureIds: string[] }>;
  timelines: Array<{ id: string; name: string; playing: boolean; positionMs: number; durationMs: number; loop: boolean }>;
}

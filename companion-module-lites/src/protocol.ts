/**
 * The slice of the lites WebSocket protocol this module uses.
 * Mirrors shared/src/protocol.ts in the lites repo (kept as a copy so the
 * module builds and ships on its own).
 */

export type FixtureParams = Record<string, number>

export interface Group {
	id: string
	name: string
	fixtureIds: string[]
}

export interface Preset {
	id: string
	name: string
}

export interface Position {
	id: string
	name: string
}

export interface Cue {
	id: string
	label: string
	number: number
}

export interface Cuelist {
	id: string
	name: string
	cues: Cue[]
}

export interface CuelistPlayback {
	activeCueId: string | null
	playing: boolean
}

export interface EffectTemplate {
	id: string
	name: string
}

export interface EffectInstance {
	id: string
	templateId: string
	fixtureIds: string[]
	active: boolean
}

export interface Timeline {
	id: string
	name: string
	duration: number
	loop: boolean
}

export interface TimelinePlayback {
	playing: boolean
	position: number
}

/** The parts of the server's show state the module tracks. */
export interface LitesState {
	blackout: boolean
	masterDimmer: number
	tempoBpm: number
	groups: Record<string, Group>
	presets: Record<string, Preset>
	positions: Record<string, Position>
	cuelists: Record<string, Cuelist>
	cuelistPlayback: Record<string, CuelistPlayback>
	effectTemplates: EffectTemplate[]
	effectInstances: EffectInstance[]
	timelines: Record<string, Timeline>
	timelinePlayback: Record<string, TimelinePlayback>
}

export type ServerMessage =
	| { type: 'state'; payload: LitesState }
	| { type: 'dmxUpdate'; blackout: boolean; masterDimmer: number }
	| { type: 'presetsUpdate'; presets: Record<string, Preset> }
	| { type: 'positionsUpdate'; positions: Record<string, Position> }
	| { type: 'effectsUpdate'; effectInstances: EffectInstance[] }
	| { type: 'tempoUpdate'; bpm: number }
	| { type: 'cuelistsUpdate'; cuelists: Record<string, Cuelist>; cuelistPlayback: Record<string, CuelistPlayback> }
	| { type: 'groupsUpdate'; groups: Record<string, Group> }
	| { type: 'timelinesUpdate'; timelines: Record<string, Timeline>; playback: Record<string, TimelinePlayback> }
	| { type: 'error'; code: string; message: string }
	| { type: string }

export type ClientMessage =
	| { type: 'cuelistGo' | 'cuelistBack' | 'cuelistStop'; cuelistId: string }
	| { type: 'jumpToCue'; cuelistId: string; cueId: string }
	| { type: 'recallPreset'; presetId: string; fadeMs?: number }
	| { type: 'recallPosition'; positionId: string; fadeMs?: number }
	| { type: 'setBlackout'; active: boolean }
	| { type: 'toggleBlackout' }
	| { type: 'setMasterDimmer'; value: number }
	| { type: 'adjustMasterDimmer'; delta: number }
	| { type: 'setGroup'; groupId: string; params: FixtureParams }
	| { type: 'flash'; fixtureIds: string[]; active: boolean }
	| { type: 'toggleEffect'; instanceId: string; active: boolean }
	| { type: 'tapTempo' }
	| { type: 'setTempo'; bpm: number }
	| { type: 'adjustTempo'; delta: number }
	| { type: 'timelineGo' | 'timelineStop'; timelineId: string }
	| { type: 'timelineJump'; timelineId: string; positionMs: number }

/**
 * Variables: fixed ones (blackout, master) plus one set per cuelist and per
 * timeline, named after them — e.g. $(lites:cl_main_cue), $(lites:tl_intro_time).
 */

import type { CompanionVariableDefinitions, CompanionVariableValues } from '@companion-module/base'
import type { LitesState } from './protocol.js'
import { cueText, cuelistPosition, dmxToPct, formatTime, slugMap, timelinePositionMs } from './state.js'

export interface VariableKeys {
	cuelists: Map<string, string>
	timelines: Map<string, string>
}

export function variableKeys(s: LitesState): VariableKeys {
	return {
		cuelists: slugMap(Object.values(s.cuelists)),
		timelines: slugMap(Object.values(s.timelines)),
	}
}

export function variableDefinitions(s: LitesState, keys: VariableKeys): CompanionVariableDefinitions {
	const defs: CompanionVariableDefinitions = {
		blackout: { name: 'Blackout (On / Off)' },
		master: { name: 'Grand master level (%)' },
		tempo: { name: 'Show tempo (BPM)' },
	}
	for (const cl of Object.values(s.cuelists)) {
		const k = `cl_${keys.cuelists.get(cl.id)}`
		defs[`${k}_name`] = { name: `Cuelist "${cl.name}": name` }
		defs[`${k}_cue`] = { name: `Cuelist "${cl.name}": active cue` }
		defs[`${k}_next`] = { name: `Cuelist "${cl.name}": next cue` }
		defs[`${k}_state`] = { name: `Cuelist "${cl.name}": state (Idle / Fading / Ready / End)` }
	}
	for (const tl of Object.values(s.timelines)) {
		const k = `tl_${keys.timelines.get(tl.id)}`
		defs[`${k}_name`] = { name: `Timeline "${tl.name}": name` }
		defs[`${k}_state`] = { name: `Timeline "${tl.name}": state (Playing / Paused / Stopped)` }
		defs[`${k}_time`] = { name: `Timeline "${tl.name}": elapsed (m:ss)` }
		defs[`${k}_remaining`] = { name: `Timeline "${tl.name}": remaining (m:ss)` }
	}
	return defs
}

export function variableValues(
	s: LitesState,
	keys: VariableKeys,
	timelineReceivedAt: number,
	now: number,
): CompanionVariableValues {
	const v: CompanionVariableValues = {
		blackout: s.blackout ? 'On' : 'Off',
		master: dmxToPct(s.masterDimmer),
		tempo: Math.round(s.tempoBpm),
	}
	for (const cl of Object.values(s.cuelists)) {
		const k = `cl_${keys.cuelists.get(cl.id)}`
		const pos = cuelistPosition(s, cl)
		v[`${k}_name`] = cl.name
		v[`${k}_cue`] = cueText(pos.active)
		v[`${k}_next`] = cueText(pos.next)
		v[`${k}_state`] = pos.fading ? 'Fading' : !pos.active ? 'Idle' : pos.next ? 'Ready' : 'End'
	}
	for (const tl of Object.values(s.timelines)) {
		const k = `tl_${keys.timelines.get(tl.id)}`
		const pb = s.timelinePlayback[tl.id]
		const pos = timelinePositionMs(s, tl, timelineReceivedAt, now)
		v[`${k}_name`] = tl.name
		v[`${k}_state`] = pb?.playing ? 'Playing' : pos > 0 ? 'Paused' : 'Stopped'
		v[`${k}_time`] = formatTime(pos)
		v[`${k}_remaining`] = formatTime(tl.duration - pos)
	}
	return v
}

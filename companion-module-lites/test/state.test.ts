import { describe, it, expect } from 'vitest'
import { cuelistPosition, emptyState, formatTime, parseColor, slugMap, slugify, structureKey, timelinePositionMs, effectLabels } from '../src/state.js'
import { variableDefinitions, variableKeys, variableValues } from '../src/variables.js'
import type { LitesState } from '../src/protocol.js'

function show(): LitesState {
	const s = emptyState()
	s.cuelists = {
		a: { id: 'a', name: 'Main Show', cues: [{ id: 'q1', label: 'Open', number: 1 }, { id: 'q2', label: '', number: 2 }] },
		b: { id: 'b', name: 'main show!', cues: [] },
	}
	s.timelines = { t: { id: 't', name: 'Intro', duration: 90_000, loop: false } }
	return s
}

describe('slugs', () => {
	it('slugifies names', () => {
		expect(slugify('Main Show!')).toBe('main_show')
		expect(slugify('***')).toBe('item')
	})
	it('de-duplicates in a stable (id) order', () => {
		expect([...slugMap([{ id: 'b', name: 'X' }, { id: 'a', name: 'x' }])]).toEqual([['a', 'x'], ['b', 'x_2']])
	})
})

describe('cuelist position and variables', () => {
	it('reports active, next and state through a cuelist', () => {
		const s = show()
		const keys = variableKeys(s)
		expect(Object.keys(variableDefinitions(s, keys))).toContain('cl_main_show_cue')
		let v = variableValues(s, keys, 0, 0)
		expect(v).toMatchObject({ cl_main_show_cue: '', cl_main_show_next: '1 Open', cl_main_show_state: 'Idle', cl_main_show_2_state: 'Idle' })

		s.cuelistPlayback.a = { activeCueId: 'q1', playing: true }
		v = variableValues(s, keys, 0, 0)
		expect(v).toMatchObject({ cl_main_show_cue: '1 Open', cl_main_show_next: '2', cl_main_show_state: 'Fading' })

		s.cuelistPlayback.a = { activeCueId: 'q2', playing: false }
		expect(cuelistPosition(s, s.cuelists.a).next).toBeUndefined()
		expect(variableValues(s, keys, 0, 0).cl_main_show_state).toBe('End')
	})

	it('extrapolates timeline time while playing and formats it', () => {
		const s = show()
		s.timelinePlayback.t = { playing: true, position: 10_000 }
		expect(timelinePositionMs(s, s.timelines.t, 1000, 6000)).toBe(15_000)
		const v = variableValues(s, variableKeys(s), 1000, 6000)
		expect(v).toMatchObject({ tl_intro_state: 'Playing', tl_intro_time: '0:15', tl_intro_remaining: '1:15' })
		expect(formatTime(3_725_000)).toBe('62:05')
	})
})

describe('helpers', () => {
	it('parses Companion colour values', () => {
		expect(parseColor(0xff8000)).toEqual({ red: 255, green: 128, blue: 0 })
		expect(parseColor('#0f0')).toEqual({ red: 0, green: 255, blue: 0 })
		expect(parseColor('rgba(1, 2, 3, 0.5)')).toEqual({ red: 1, green: 2, blue: 3 })
	})

	it('labels repeated effect templates', () => {
		const s = emptyState()
		s.effectTemplates = [{ id: 'x', name: 'Strobe' }]
		s.effectInstances = [
			{ id: '1', templateId: 'x', fixtureIds: [], active: true },
			{ id: '2', templateId: 'x', fixtureIds: [], active: false },
		]
		expect([...effectLabels(s).values()]).toEqual(['Strobe #1', 'Strobe #2'])
	})

	it('structure key ignores live changes but not renames', () => {
		const s = show()
		const k = structureKey(s)
		s.blackout = true
		s.cuelistPlayback.a = { activeCueId: 'q1', playing: false }
		expect(structureKey(s)).toBe(k)
		s.cuelists.a.name = 'Renamed'
		expect(structureKey(s)).not.toBe(k)
	})
})

/** Dropdown choices built from the current show. */

import type { DropdownChoice } from '@companion-module/base'
import type { LitesState } from './protocol.js'
import { byName, cueText, effectLabels } from './state.js'

const NONE: DropdownChoice<string>[] = [{ id: '', label: '(none in show yet)' }]

function orNone(list: DropdownChoice<string>[]): DropdownChoice<string>[] {
	return list.length > 0 ? list : NONE
}

export function cuelistChoices(s: LitesState): DropdownChoice<string>[] {
	return orNone(byName(Object.values(s.cuelists)).map((c) => ({ id: c.id, label: c.name })))
}

/** Cues across all cuelists; id is "cuelistId/cueId". */
export function cueChoices(s: LitesState): DropdownChoice<string>[] {
	const out: DropdownChoice<string>[] = []
	for (const cl of byName(Object.values(s.cuelists))) {
		for (const cue of cl.cues) out.push({ id: `${cl.id}/${cue.id}`, label: `${cl.name}: ${cueText(cue)}` })
	}
	return orNone(out)
}

export function presetChoices(s: LitesState): DropdownChoice<string>[] {
	return orNone(byName(Object.values(s.presets)).map((p) => ({ id: p.id, label: p.name })))
}

export function positionChoices(s: LitesState): DropdownChoice<string>[] {
	return orNone(byName(Object.values(s.positions)).map((p) => ({ id: p.id, label: p.name })))
}

export function groupChoices(s: LitesState): DropdownChoice<string>[] {
	return orNone(byName(Object.values(s.groups)).map((g) => ({ id: g.id, label: g.name })))
}

export function effectChoices(s: LitesState): DropdownChoice<string>[] {
	const labels = effectLabels(s)
	return orNone(
		s.effectInstances
			.map((e) => ({ id: e.id, label: labels.get(e.id) ?? e.id }))
			.sort((a, b) => a.label.localeCompare(b.label)),
	)
}

export function timelineChoices(s: LitesState): DropdownChoice<string>[] {
	return orNone(byName(Object.values(s.timelines)).map((t) => ({ id: t.id, label: t.name })))
}

export function first(choices: DropdownChoice<string>[]): string {
	return choices[0]?.id ?? ''
}

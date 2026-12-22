/**
 * Pure helpers that turn lites state into Companion-friendly shapes.
 * No Companion or network dependencies — unit tested directly.
 */

import type { Cue, Cuelist, LitesState, Timeline } from './protocol.js'

export function emptyState(): LitesState {
	return {
		blackout: false,
		masterDimmer: 255,
		tempoBpm: 120,
		groups: {},
		presets: {},
		positions: {},
		cuelists: {},
		cuelistPlayback: {},
		effectTemplates: [],
		effectInstances: [],
		timelines: {},
		timelinePlayback: {},
	}
}

/** Lower-case a name into a variable-safe slug: "Main Show!" → "main_show". */
export function slugify(name: string): string {
	const s = name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '_')
		.replace(/^_+|_+$/g, '')
	return s || 'item'
}

/**
 * Stable, unique, human-readable keys for a list of named items, used in
 * variable names. Duplicate names get a numeric suffix in id order, so keys
 * don't shuffle when unrelated items change.
 */
export function slugMap(items: { id: string; name: string }[]): Map<string, string> {
	const sorted = [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
	const used = new Map<string, number>()
	const out = new Map<string, string>()
	for (const item of sorted) {
		const base = slugify(item.name)
		const n = (used.get(base) ?? 0) + 1
		used.set(base, n)
		out.set(item.id, n === 1 ? base : `${base}_${n}`)
	}
	return out
}

export function byName<T extends { name: string }>(items: T[]): T[] {
	return [...items].sort((a, b) => a.name.localeCompare(b.name))
}

export function cueText(cue: Cue | undefined): string {
	if (!cue) return ''
	return cue.label ? `${cue.number} ${cue.label}` : String(cue.number)
}

export interface CuelistPosition {
	active: Cue | undefined
	next: Cue | undefined
	fading: boolean
}

export function cuelistPosition(state: LitesState, cl: Cuelist): CuelistPosition {
	const pb = state.cuelistPlayback[cl.id]
	const idx = pb?.activeCueId ? cl.cues.findIndex((c) => c.id === pb.activeCueId) : -1
	return {
		active: idx >= 0 ? cl.cues[idx] : undefined,
		next: cl.cues[idx + 1],
		fading: pb?.playing ?? false,
	}
}

/** Timeline position right now. The server only reports it on transport changes. */
export function timelinePositionMs(
	state: LitesState,
	tl: Timeline,
	receivedAt: number,
	now: number,
): number {
	const pb = state.timelinePlayback[tl.id]
	if (!pb) return 0
	if (!pb.playing) return pb.position
	let pos = pb.position + (now - receivedAt)
	if (tl.loop && tl.duration > 0) pos %= tl.duration
	return Math.min(tl.duration, Math.max(0, pos))
}

export function formatTime(ms: number): string {
	const total = Math.max(0, Math.floor(ms / 1000))
	const m = Math.floor(total / 60)
	const s = total % 60
	return `${m}:${String(s).padStart(2, '0')}`
}

export function effectName(state: LitesState, instanceId: string): string {
	const inst = state.effectInstances.find((e) => e.id === instanceId)
	if (!inst) return instanceId
	const tmpl = state.effectTemplates.find((t) => t.id === inst.templateId)
	return tmpl?.name ?? inst.templateId
}

/**
 * Effect instances have no name of their own; label them by template and,
 * when the same template is used more than once, by a running number.
 */
export function effectLabels(state: LitesState): Map<string, string> {
	const counts = new Map<string, number>()
	for (const e of state.effectInstances) counts.set(e.templateId, (counts.get(e.templateId) ?? 0) + 1)
	const seen = new Map<string, number>()
	const out = new Map<string, string>()
	for (const e of state.effectInstances) {
		const name = effectName(state, e.id)
		if ((counts.get(e.templateId) ?? 0) > 1) {
			const n = (seen.get(e.templateId) ?? 0) + 1
			seen.set(e.templateId, n)
			out.set(e.id, `${name} #${n}`)
		} else {
			out.set(e.id, name)
		}
	}
	return out
}

/**
 * A fingerprint of everything that appears in action/feedback dropdowns,
 * preset buttons and variable names. When it changes, definitions are rebuilt;
 * live changes (cue position, blackout…) only update values.
 */
export function structureKey(state: LitesState): string {
	return JSON.stringify([
		Object.values(state.cuelists).map((c) => [c.id, c.name, c.cues.map((q) => [q.id, q.label, q.number])]),
		Object.values(state.presets).map((p) => [p.id, p.name]),
		Object.values(state.positions).map((p) => [p.id, p.name]),
		Object.values(state.groups).map((g) => [g.id, g.name]),
		state.effectInstances.map((e) => [e.id, e.templateId]),
		Object.values(state.timelines).map((t) => [t.id, t.name]),
	])
}

/** Companion colour value (number 0xRRGGBB or CSS string) → RGB bytes. */
export function parseColor(value: unknown): { red: number; green: number; blue: number } {
	if (typeof value === 'number') {
		return { red: (value >> 16) & 0xff, green: (value >> 8) & 0xff, blue: value & 0xff }
	}
	if (typeof value === 'string') {
		const hex = value.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$/i)
		if (hex) {
			let h = hex[1]
			if (h.length === 3) h = h.split('').map((c) => c + c).join('')
			const n = parseInt(h, 16)
			return { red: (n >> 16) & 0xff, green: (n >> 8) & 0xff, blue: n & 0xff }
		}
		const rgb = value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i)
		if (rgb) return { red: +rgb[1], green: +rgb[2], blue: +rgb[3] }
	}
	return { red: 0, green: 0, blue: 0 }
}

/** 0–100 % → 0–255 */
export function pctToDmx(pct: number): number {
	return Math.max(0, Math.min(255, Math.round((pct / 100) * 255)))
}

/** 0–255 → 0–100 % */
export function dmxToPct(v: number): number {
	return Math.round((v / 255) * 100)
}

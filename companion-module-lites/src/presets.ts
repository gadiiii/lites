/**
 * Ready-made buttons generated from the connected show: drag them onto a
 * Stream Deck page and they work, with live text and colour feedback.
 */

import type {
	CompanionButtonStyleProps,
	CompanionPresetDefinitions,
	CompanionPresetGroup,
	CompanionPresetSection,
	CompanionSimplePresetDefinition,
} from '@companion-module/base'
import type ModuleInstance from './main.js'
import type { ModuleSchema } from './main.js'
import { COLORS } from './feedbacks.js'
import { byName, cueText, effectLabels } from './state.js'
import type { VariableKeys } from './variables.js'

type Preset = CompanionSimplePresetDefinition<ModuleSchema>
type Group = CompanionPresetGroup<ModuleSchema>

function style(text: string, bgcolor = COLORS.black, color = COLORS.white, size: CompanionButtonStyleProps['size'] = 'auto'): CompanionButtonStyleProps {
	return { text, size, color, bgcolor, show_topbar: false }
}

export function UpdatePresets(self: ModuleInstance, keys: VariableKeys): void {
	const s = self.client.state
	const v = (name: string) => `$(${self.label}:${name})`
	const presets: CompanionPresetDefinitions<ModuleSchema> = {}
	const sections: CompanionPresetSection<ModuleSchema>[] = []
	const add = (id: string, p: Preset) => {
		presets[id] = p
		return id
	}

	// ── Cuelists: transport + one button per cue ────────────────────────────
	const cuelistGroups: Group[] = []
	for (const cl of byName(Object.values(s.cuelists))) {
		const k = `cl_${keys.cuelists.get(cl.id)}`
		const ids: string[] = []
		ids.push(
			add(`cl_${cl.id}_go`, {
				type: 'simple',
				name: `${cl.name}: GO`,
				style: style(`GO\\n${v(`${k}_next`)}`, COLORS.green, COLORS.white, 14),
				steps: [{ down: [{ actionId: 'cuelist_go', options: { cuelist: cl.id } }], up: [] }],
				feedbacks: [{ feedbackId: 'cuelist_fading', options: { cuelist: cl.id }, style: { bgcolor: COLORS.amber, color: COLORS.black } }],
			}),
			add(`cl_${cl.id}_back`, {
				type: 'simple',
				name: `${cl.name}: BACK`,
				style: style('BACK', COLORS.black, COLORS.white, 18),
				steps: [{ down: [{ actionId: 'cuelist_back', options: { cuelist: cl.id } }], up: [] }],
				feedbacks: [],
			}),
			add(`cl_${cl.id}_stop`, {
				type: 'simple',
				name: `${cl.name}: STOP`,
				style: style('STOP', COLORS.grey, COLORS.white, 18),
				steps: [{ down: [{ actionId: 'cuelist_stop', options: { cuelist: cl.id } }], up: [] }],
				feedbacks: [],
			}),
			add(`cl_${cl.id}_status`, {
				type: 'simple',
				name: `${cl.name}: current cue`,
				style: style(`${cl.name}\\n${v(`${k}_cue`)}`, COLORS.grey, COLORS.white, 14),
				steps: [{ down: [], up: [] }],
				feedbacks: [{ feedbackId: 'cuelist_fading', options: { cuelist: cl.id }, style: { color: COLORS.amber } }],
			}),
		)
		for (const cue of cl.cues) {
			const cueRef = `${cl.id}/${cue.id}`
			ids.push(
				add(`cue_${cl.id}_${cue.id}`, {
					type: 'simple',
					name: `${cl.name}: ${cueText(cue)}`,
					style: style(cueText(cue)),
					steps: [{ down: [{ actionId: 'cuelist_jump', options: { cue: cueRef } }], up: [] }],
					feedbacks: [{ feedbackId: 'cue_active', options: { cue: cueRef }, style: { bgcolor: COLORS.green, color: COLORS.white } }],
				}),
			)
		}
		cuelistGroups.push({ id: `cl_${cl.id}`, name: cl.name, type: 'simple', presets: ids })
	}
	if (cuelistGroups.length) sections.push({ id: 'cuelists', name: 'Cuelists', definitions: cuelistGroups })

	// ── Presets (looks) ─────────────────────────────────────────────────────
	const presetIds = byName(Object.values(s.presets)).map((p) =>
		add(`preset_${p.id}`, {
			type: 'simple',
			name: p.name,
			style: style(p.name, COLORS.blue),
			steps: [{ down: [{ actionId: 'preset_recall', options: { preset: p.id, fade: 0 } }], up: [] }],
			feedbacks: [],
		}),
	)
	if (presetIds.length) {
		sections.push({ id: 'presets', name: 'Presets', definitions: [{ id: 'presets', name: 'Recall', type: 'simple', presets: presetIds }] })
	}

	// ── Positions (moving lights) ───────────────────────────────────────────
	const positionIds = byName(Object.values(s.positions)).map((p) =>
		add(`position_${p.id}`, {
			type: 'simple',
			name: p.name,
			style: style(p.name, COLORS.grey),
			steps: [{ down: [{ actionId: 'position_recall', options: { position: p.id, fade: 0 } }], up: [] }],
			feedbacks: [],
		}),
	)
	if (positionIds.length) {
		sections.push({ id: 'positions', name: 'Positions', definitions: [{ id: 'positions', name: 'Aim', type: 'simple', presets: positionIds }] })
	}

	// ── Master & blackout ───────────────────────────────────────────────────
	sections.push({
		id: 'master',
		name: 'Master & blackout',
		definitions: [
			{
				id: 'master',
				name: 'Master & blackout',
				type: 'simple',
				presets: [
					add('blackout_toggle', {
						type: 'simple',
						name: 'Blackout toggle',
						style: style('BLACK\\nOUT', COLORS.grey, COLORS.white, 14),
						steps: [{ down: [{ actionId: 'blackout', options: { mode: 'toggle' } }], up: [] }],
						feedbacks: [{ feedbackId: 'blackout', options: {}, style: { bgcolor: COLORS.red, color: COLORS.white } }],
					}),
					add('master_display', {
						type: 'simple',
						name: 'Master level',
						style: style(`MASTER\\n${v('master')}%`, COLORS.grey, COLORS.white, 14),
						steps: [{ down: [], up: [] }],
						feedbacks: [],
					}),
					add('master_up', {
						type: 'simple',
						name: 'Master +10%',
						style: style('MASTER\\n+10%', COLORS.black, COLORS.white, 14),
						steps: [{ down: [{ actionId: 'master_adjust', options: { delta: 10 } }], up: [] }],
						feedbacks: [],
					}),
					add('master_down', {
						type: 'simple',
						name: 'Master −10%',
						style: style('MASTER\\n−10%', COLORS.black, COLORS.white, 14),
						steps: [{ down: [{ actionId: 'master_adjust', options: { delta: -10 } }], up: [] }],
						feedbacks: [],
					}),
					add('master_full', {
						type: 'simple',
						name: 'Master full',
						style: style('MASTER\\nFULL', COLORS.black, COLORS.white, 14),
						steps: [{ down: [{ actionId: 'master_set', options: { level: 100 } }], up: [] }],
						feedbacks: [],
					}),
				],
			},
		],
	})

	// ── Tempo ───────────────────────────────────────────────────────────────
	sections.push({
		id: 'tempo',
		name: 'Tempo',
		definitions: [
			{
				id: 'tempo',
				name: 'Tempo',
				type: 'simple',
				presets: [
					add('tempo_tap', {
						type: 'simple',
						name: 'Tap tempo',
						style: style(`TAP\\n${v('tempo')}`, COLORS.blue, COLORS.white, 18),
						steps: [{ down: [{ actionId: 'tempo_tap', options: {} }], up: [] }],
						feedbacks: [],
					}),
					add('tempo_up', {
						type: 'simple',
						name: 'Tempo +1 BPM',
						style: style('BPM\\n+1', COLORS.black, COLORS.white, 14),
						steps: [{ down: [{ actionId: 'tempo_adjust', options: { delta: 1 } }], up: [] }],
						feedbacks: [],
					}),
					add('tempo_down', {
						type: 'simple',
						name: 'Tempo −1 BPM',
						style: style('BPM\\n−1', COLORS.black, COLORS.white, 14),
						steps: [{ down: [{ actionId: 'tempo_adjust', options: { delta: -1 } }], up: [] }],
						feedbacks: [],
					}),
				],
			},
		],
	})

	// ── Groups: flash (hold) + full / off ───────────────────────────────────
	const groupDefs: Group[] = byName(Object.values(s.groups)).map((g) => ({
		id: `group_${g.id}`,
		name: g.name,
		type: 'simple' as const,
		presets: [
			add(`group_${g.id}_flash`, {
				type: 'simple',
				name: `${g.name}: flash`,
				style: style(`FLASH\\n${g.name}`, COLORS.grey),
				steps: [
					{
						down: [{ actionId: 'group_flash', options: { group: g.id, state: 'on' } }],
						up: [{ actionId: 'group_flash', options: { group: g.id, state: 'off' } }],
					},
				],
				feedbacks: [],
			}),
			add(`group_${g.id}_full`, {
				type: 'simple',
				name: `${g.name}: full`,
				style: style(`${g.name}\\nFULL`),
				steps: [{ down: [{ actionId: 'group_dimmer', options: { group: g.id, level: 100 } }], up: [] }],
				feedbacks: [],
			}),
			add(`group_${g.id}_off`, {
				type: 'simple',
				name: `${g.name}: off`,
				style: style(`${g.name}\\nOFF`),
				steps: [{ down: [{ actionId: 'group_dimmer', options: { group: g.id, level: 0 } }], up: [] }],
				feedbacks: [],
			}),
		],
	}))
	if (groupDefs.length) sections.push({ id: 'groups', name: 'Groups', definitions: groupDefs })

	// ── Effects ─────────────────────────────────────────────────────────────
	const labels = effectLabels(s)
	const effectIds = s.effectInstances.map((e) =>
		add(`effect_${e.id}`, {
			type: 'simple',
			name: labels.get(e.id) ?? e.id,
			style: style(labels.get(e.id) ?? e.id, COLORS.grey),
			steps: [{ down: [{ actionId: 'effect', options: { effect: e.id, mode: 'toggle' } }], up: [] }],
			feedbacks: [{ feedbackId: 'effect_active', options: { effect: e.id }, style: { bgcolor: COLORS.blue, color: COLORS.white } }],
		}),
	)
	if (effectIds.length) {
		effectIds.push(
			add('effects_off', {
				type: 'simple',
				name: 'All effects off',
				style: style('EFFECTS\\nOFF', COLORS.black, COLORS.white, 14),
				steps: [{ down: [{ actionId: 'effects_off', options: {} }], up: [] }],
				feedbacks: [],
			}),
		)
		sections.push({ id: 'effects', name: 'Effects', definitions: [{ id: 'effects', name: 'Toggle', type: 'simple', presets: effectIds }] })
	}

	// ── Timelines ───────────────────────────────────────────────────────────
	const timelineGroups: Group[] = byName(Object.values(s.timelines)).map((tl) => {
		const k = `tl_${keys.timelines.get(tl.id)}`
		return {
			id: `tl_${tl.id}`,
			name: tl.name,
			type: 'simple' as const,
			presets: [
				add(`tl_${tl.id}_toggle`, {
					type: 'simple',
					name: `${tl.name}: play / pause`,
					style: style(`${tl.name}\\n${v(`${k}_time`)}`, COLORS.grey, COLORS.white, 14),
					steps: [{ down: [{ actionId: 'timeline', options: { timeline: tl.id, command: 'toggle' } }], up: [] }],
					feedbacks: [{ feedbackId: 'timeline_playing', options: { timeline: tl.id }, style: { bgcolor: COLORS.green, color: COLORS.white } }],
				}),
				add(`tl_${tl.id}_rewind`, {
					type: 'simple',
					name: `${tl.name}: stop & rewind`,
					style: style(`${tl.name}\\nSTOP`),
					steps: [{ down: [{ actionId: 'timeline', options: { timeline: tl.id, command: 'rewind' } }], up: [] }],
					feedbacks: [],
				}),
			],
		}
	})
	if (timelineGroups.length) sections.push({ id: 'timelines', name: 'Timelines', definitions: timelineGroups })

	self.setPresetDefinitions(sections, presets)
}

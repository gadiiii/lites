import type ModuleInstance from './main.js'
import {
	cueChoices,
	cuelistChoices,
	effectChoices,
	first,
	groupChoices,
	positionChoices,
	presetChoices,
	timelineChoices,
} from './choices.js'
import { parseColor, pctToDmx } from './state.js'

type OnOffToggle = 'on' | 'off' | 'toggle'

export type ActionsSchema = {
	cuelist_go: { options: { cuelist: string } }
	cuelist_back: { options: { cuelist: string } }
	cuelist_stop: { options: { cuelist: string } }
	cuelist_jump: { options: { cue: string } }
	preset_recall: { options: { preset: string; fade: number } }
	position_recall: { options: { position: string; fade: number } }
	blackout: { options: { mode: OnOffToggle } }
	master_set: { options: { level: number } }
	master_adjust: { options: { delta: number } }
	group_dimmer: { options: { group: string; level: number } }
	group_color: { options: { group: string; color: number | string } }
	group_flash: { options: { group: string; state: 'on' | 'off' } }
	effect: { options: { effect: string; mode: OnOffToggle } }
	effects_off: { options: Record<string, never> }
	tempo_tap: { options: Record<string, never> }
	tempo_set: { options: { bpm: number } }
	tempo_adjust: { options: { delta: number } }
	timeline: { options: { timeline: string; command: 'play' | 'stop' | 'toggle' | 'rewind' } }
}

const ON_OFF_TOGGLE = [
	{ id: 'toggle' as const, label: 'Toggle' },
	{ id: 'on' as const, label: 'On' },
	{ id: 'off' as const, label: 'Off' },
]

export function UpdateActions(self: ModuleInstance): void {
	const s = self.client.state
	const cuelists = cuelistChoices(s)
	const cues = cueChoices(s)
	const presets = presetChoices(s)
	const positions = positionChoices(s)
	const groups = groupChoices(s)
	const effects = effectChoices(s)
	const timelines = timelineChoices(s)
	const send = self.client.send.bind(self.client)

	const cuelistOpt = { id: 'cuelist' as const, type: 'dropdown' as const, label: 'Cuelist', choices: cuelists, default: first(cuelists) }
	const groupOpt = { id: 'group' as const, type: 'dropdown' as const, label: 'Group', choices: groups, default: first(groups) }

	self.setActionDefinitions({
		cuelist_go: {
			name: 'Cuelist: GO',
			description: 'Fade to the next cue',
			options: [cuelistOpt],
			callback: ({ options }) => void send({ type: 'cuelistGo', cuelistId: options.cuelist }),
		},
		cuelist_back: {
			name: 'Cuelist: BACK',
			description: 'Go to the previous cue',
			options: [cuelistOpt],
			callback: ({ options }) => void send({ type: 'cuelistBack', cuelistId: options.cuelist }),
		},
		cuelist_stop: {
			name: 'Cuelist: STOP',
			description: 'Halt a running fade / follow',
			options: [cuelistOpt],
			callback: ({ options }) => void send({ type: 'cuelistStop', cuelistId: options.cuelist }),
		},
		cuelist_jump: {
			name: 'Cuelist: jump to cue',
			options: [{ id: 'cue', type: 'dropdown', label: 'Cue', choices: cues, default: first(cues) }],
			callback: ({ options }) => {
				const [cuelistId, cueId] = String(options.cue).split('/')
				if (cuelistId && cueId) send({ type: 'jumpToCue', cuelistId, cueId })
			},
		},
		preset_recall: {
			name: 'Preset: recall',
			options: [
				{ id: 'preset', type: 'dropdown', label: 'Preset', choices: presets, default: first(presets) },
				{ id: 'fade', type: 'number', label: 'Fade time (seconds)', default: 0, min: 0, max: 60, step: 0.1 },
			],
			callback: ({ options }) =>
				void send({ type: 'recallPreset', presetId: options.preset, fadeMs: Math.round(Number(options.fade || 0) * 1000) }),
		},
		position_recall: {
			name: 'Position: recall',
			description: 'Aim the moving lights at a saved position',
			options: [
				{ id: 'position', type: 'dropdown', label: 'Position', choices: positions, default: first(positions) },
				{ id: 'fade', type: 'number', label: 'Move time (seconds)', default: 0, min: 0, max: 60, step: 0.1 },
			],
			callback: ({ options }) =>
				void send({ type: 'recallPosition', positionId: options.position, fadeMs: Math.round(Number(options.fade || 0) * 1000) }),
		},
		blackout: {
			name: 'Blackout',
			options: [{ id: 'mode', type: 'dropdown', label: 'Mode', choices: ON_OFF_TOGGLE, default: 'toggle' }],
			callback: ({ options }) => {
				if (options.mode === 'toggle') send({ type: 'toggleBlackout' })
				else send({ type: 'setBlackout', active: options.mode === 'on' })
			},
		},
		master_set: {
			name: 'Grand master: set level',
			options: [{ id: 'level', type: 'number', label: 'Level (%)', default: 100, min: 0, max: 100, clampValues: true }],
			callback: ({ options }) => void send({ type: 'setMasterDimmer', value: pctToDmx(Number(options.level)) }),
		},
		master_adjust: {
			name: 'Grand master: adjust',
			description: 'Raise or lower the grand master — map to a rotary encoder',
			options: [{ id: 'delta', type: 'number', label: 'Change (%)', default: 5, min: -100, max: 100 }],
			callback: ({ options }) => {
				const delta = Math.round((Number(options.delta) / 100) * 255)
				send({ type: 'adjustMasterDimmer', delta: Math.max(-255, Math.min(255, delta)) })
			},
		},
		group_dimmer: {
			name: 'Group: set dimmer',
			options: [groupOpt, { id: 'level', type: 'number', label: 'Level (%)', default: 100, min: 0, max: 100, clampValues: true }],
			callback: ({ options }) =>
				void send({ type: 'setGroup', groupId: options.group, params: { dimmer: pctToDmx(Number(options.level)) } }),
		},
		group_color: {
			name: 'Group: set colour',
			options: [groupOpt, { id: 'color', type: 'colorpicker', label: 'Colour', default: 0xffffff }],
			callback: ({ options }) => void send({ type: 'setGroup', groupId: options.group, params: parseColor(options.color) }),
		},
		group_flash: {
			name: 'Group: flash',
			description: 'Full intensity while held. Put "On" in press actions and "Off" in release actions (the preset does this).',
			options: [
				groupOpt,
				{
					id: 'state',
					type: 'dropdown',
					label: 'State',
					choices: [
						{ id: 'on' as const, label: 'On (press)' },
						{ id: 'off' as const, label: 'Off (release)' },
					],
					default: 'on',
				},
			],
			callback: ({ options }) => {
				const group = self.client.state.groups[options.group]
				if (group) send({ type: 'flash', fixtureIds: group.fixtureIds, active: options.state === 'on' })
			},
		},
		effect: {
			name: 'Effect: on / off',
			options: [
				{ id: 'effect', type: 'dropdown', label: 'Effect', choices: effects, default: first(effects) },
				{ id: 'mode', type: 'dropdown', label: 'Mode', choices: ON_OFF_TOGGLE, default: 'toggle' },
			],
			callback: ({ options }) => {
				const inst = self.client.state.effectInstances.find((e) => e.id === options.effect)
				if (!inst) return
				const active = options.mode === 'toggle' ? !inst.active : options.mode === 'on'
				send({ type: 'toggleEffect', instanceId: inst.id, active })
			},
		},
		effects_off: {
			name: 'Effect: all off',
			description: 'Pause every running effect; each can be started again',
			options: [],
			callback: () => {
				for (const e of self.client.state.effectInstances) {
					if (e.active) send({ type: 'toggleEffect', instanceId: e.id, active: false })
				}
			},
		},
		tempo_tap: {
			name: 'Tempo: tap',
			description: 'Press on the beat. Effects that follow the tempo lock to it.',
			options: [],
			callback: () => void send({ type: 'tapTempo' }),
		},
		tempo_set: {
			name: 'Tempo: set BPM',
			options: [{ id: 'bpm', type: 'number', label: 'BPM', default: 120, min: 30, max: 300, clampValues: true }],
			callback: ({ options }) => void send({ type: 'setTempo', bpm: Number(options.bpm) }),
		},
		tempo_adjust: {
			name: 'Tempo: adjust',
			description: 'Speed up or slow down — map to a rotary encoder',
			options: [{ id: 'delta', type: 'number', label: 'Change (BPM)', default: 1, min: -100, max: 100 }],
			callback: ({ options }) => void send({ type: 'adjustTempo', delta: Number(options.delta) }),
		},
		timeline: {
			name: 'Timeline: transport',
			options: [
				{ id: 'timeline', type: 'dropdown', label: 'Timeline', choices: timelines, default: first(timelines) },
				{
					id: 'command',
					type: 'dropdown',
					label: 'Command',
					choices: [
						{ id: 'toggle' as const, label: 'Play / pause' },
						{ id: 'play' as const, label: 'Play' },
						{ id: 'stop' as const, label: 'Pause' },
						{ id: 'rewind' as const, label: 'Stop & rewind (release)' },
					],
					default: 'toggle',
				},
			],
			callback: ({ options }) => {
				const timelineId = options.timeline
				const tl = self.client.state.timelines[timelineId]
				if (!tl) return
				const playing = self.client.state.timelinePlayback[timelineId]?.playing ?? false
				switch (options.command) {
					case 'play':
						send({ type: 'timelineGo', timelineId })
						break
					case 'stop':
						send({ type: 'timelineStop', timelineId })
						break
					case 'toggle':
						send({ type: playing ? 'timelineStop' : 'timelineGo', timelineId })
						break
					case 'rewind':
						send({ type: 'timelineStop', timelineId })
						send({ type: 'timelineJump', timelineId, positionMs: 0 })
						break
				}
			},
		},
	})
}

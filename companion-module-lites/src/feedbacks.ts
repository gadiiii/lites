import { combineRgb } from '@companion-module/base'
import type ModuleInstance from './main.js'
import { cueChoices, cuelistChoices, effectChoices, first, timelineChoices } from './choices.js'

export type FeedbacksSchema = {
	blackout: { type: 'boolean'; options: Record<string, never> }
	cue_active: { type: 'boolean'; options: { cue: string } }
	cuelist_fading: { type: 'boolean'; options: { cuelist: string } }
	effect_active: { type: 'boolean'; options: { effect: string } }
	timeline_playing: { type: 'boolean'; options: { timeline: string } }
}

export const COLORS = {
	black: combineRgb(0, 0, 0),
	white: combineRgb(255, 255, 255),
	red: combineRgb(200, 0, 0),
	amber: combineRgb(255, 140, 0),
	green: combineRgb(0, 160, 60),
	blue: combineRgb(0, 90, 200),
	grey: combineRgb(40, 40, 40),
}

export function UpdateFeedbacks(self: ModuleInstance): void {
	const s = self.client.state
	const cues = cueChoices(s)
	const cuelists = cuelistChoices(s)
	const effects = effectChoices(s)
	const timelines = timelineChoices(s)

	self.setFeedbackDefinitions({
		blackout: {
			name: 'Blackout is active',
			type: 'boolean',
			defaultStyle: { bgcolor: COLORS.red, color: COLORS.white },
			options: [],
			callback: () => self.client.state.blackout,
		},
		cue_active: {
			name: 'Cue is the active cue',
			type: 'boolean',
			defaultStyle: { bgcolor: COLORS.green, color: COLORS.white },
			options: [{ id: 'cue', type: 'dropdown', label: 'Cue', choices: cues, default: first(cues) }],
			callback: ({ options }) => {
				const [cuelistId, cueId] = String(options.cue).split('/')
				return !!cueId && self.client.state.cuelistPlayback[cuelistId]?.activeCueId === cueId
			},
		},
		cuelist_fading: {
			name: 'Cuelist is fading',
			type: 'boolean',
			defaultStyle: { bgcolor: COLORS.amber, color: COLORS.black },
			options: [{ id: 'cuelist', type: 'dropdown', label: 'Cuelist', choices: cuelists, default: first(cuelists) }],
			callback: ({ options }) => self.client.state.cuelistPlayback[options.cuelist]?.playing ?? false,
		},
		effect_active: {
			name: 'Effect is running',
			type: 'boolean',
			defaultStyle: { bgcolor: COLORS.blue, color: COLORS.white },
			options: [{ id: 'effect', type: 'dropdown', label: 'Effect', choices: effects, default: first(effects) }],
			callback: ({ options }) => self.client.state.effectInstances.find((e) => e.id === options.effect)?.active ?? false,
		},
		timeline_playing: {
			name: 'Timeline is playing',
			type: 'boolean',
			defaultStyle: { bgcolor: COLORS.green, color: COLORS.white },
			options: [{ id: 'timeline', type: 'dropdown', label: 'Timeline', choices: timelines, default: first(timelines) }],
			callback: ({ options }) => self.client.state.timelinePlayback[options.timeline]?.playing ?? false,
		},
	})
}

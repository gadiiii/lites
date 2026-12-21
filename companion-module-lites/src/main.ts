import { InstanceBase, InstanceStatus, type CompanionVariableValues, type SomeCompanionConfigField } from '@companion-module/base'
import { GetConfigFields, type ModuleConfig, type ModuleSecrets } from './config.js'
import { UpgradeScripts } from './upgrades.js'
import { UpdateActions, type ActionsSchema } from './actions.js'
import { UpdateFeedbacks, type FeedbacksSchema } from './feedbacks.js'
import { UpdatePresets } from './presets.js'
import { variableDefinitions, variableKeys, variableValues, type VariableKeys } from './variables.js'
import { LitesClient, type ConnectionStatus } from './client.js'
import { structureKey } from './state.js'

export type ModuleSchema = {
	config: ModuleConfig
	secrets: ModuleSecrets
	actions: ActionsSchema
	feedbacks: FeedbacksSchema
	variables: CompanionVariableValues
}

export { UpgradeScripts }

const STATUS_MAP: Record<ConnectionStatus, InstanceStatus> = {
	connecting: InstanceStatus.Connecting,
	connected: InstanceStatus.Ok,
	auth_failed: InstanceStatus.AuthenticationFailure,
	unreachable: InstanceStatus.ConnectionFailure,
	disconnected: InstanceStatus.Disconnected,
}

/** How often running timelines refresh their time variables. */
const TIMELINE_TICK_MS = 250

export default class ModuleInstance extends InstanceBase<ModuleSchema> {
	config!: ModuleConfig
	secrets: ModuleSecrets = { password: '' }
	client!: LitesClient

	private structure = ''
	private keys: VariableKeys = { cuelists: new Map(), timelines: new Map() }
	private timelineTicker: ReturnType<typeof setInterval> | null = null

	constructor(internal: unknown) {
		super(internal)
	}

	async init(config: ModuleConfig, _isFirstInit: boolean, secrets: ModuleSecrets | undefined): Promise<void> {
		this.config = config
		this.secrets = secrets ?? { password: '' }
		this.startClient()
	}

	async configUpdated(config: ModuleConfig, secrets: ModuleSecrets | undefined): Promise<void> {
		this.config = config
		this.secrets = secrets ?? { password: '' }
		this.startClient()
	}

	async destroy(): Promise<void> {
		this.stopTicker()
		this.client?.destroy()
	}

	getConfigFields(): SomeCompanionConfigField[] {
		return GetConfigFields()
	}

	private startClient(): void {
		this.client?.destroy()
		this.stopTicker()
		this.client = new LitesClient({
			host: this.config.host || '127.0.0.1',
			port: Number(this.config.port) || 3000,
			password: this.secrets.password ?? '',
			onStatus: (status, message) => this.updateStatus(STATUS_MAP[status], message ?? null),
			onChange: () => this.onShowChanged(),
			log: (level, message) => this.log(level, message),
		})
		// Publish (empty) definitions straight away so the UI is usable while connecting
		this.structure = ''
		this.rebuildDefinitions()
		this.client.start()
	}

	private onShowChanged(): void {
		const key = structureKey(this.client.state)
		if (key !== this.structure) {
			this.structure = key
			this.rebuildDefinitions()
		}
		this.publishValues()
		this.checkFeedbacks('blackout', 'cue_active', 'cuelist_fading', 'effect_active', 'timeline_playing')

		const anyPlaying = Object.values(this.client.state.timelinePlayback).some((p) => p.playing)
		if (anyPlaying && !this.timelineTicker) {
			this.timelineTicker = setInterval(() => this.publishValues(), TIMELINE_TICK_MS)
		} else if (!anyPlaying) {
			this.stopTicker()
		}
	}

	/** Rebuild everything that lists show items: dropdowns, presets, variable names. */
	private rebuildDefinitions(): void {
		this.keys = variableKeys(this.client.state)
		UpdateActions(this)
		UpdateFeedbacks(this)
		this.setVariableDefinitions(variableDefinitions(this.client.state, this.keys))
		UpdatePresets(this, this.keys)
		this.publishValues()
	}

	private publishValues(): void {
		this.setVariableValues(variableValues(this.client.state, this.keys, this.client.timelineReceivedAt, Date.now()))
	}

	private stopTicker(): void {
		if (this.timelineTicker) clearInterval(this.timelineTicker)
		this.timelineTicker = null
	}
}

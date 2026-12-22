/**
 * Connection to a lites server: logs in over HTTP, then holds a WebSocket
 * open, mirrors the show state it needs and reconnects on its own.
 * No Companion dependency, so it can be tested against a real server.
 */

import type { ClientMessage, LitesState, ServerMessage } from './protocol.js'
import { emptyState } from './state.js'

export type ConnectionStatus = 'connecting' | 'connected' | 'auth_failed' | 'unreachable' | 'disconnected'

export interface LitesClientOptions {
	host: string
	port: number
	password: string
	onStatus: (status: ConnectionStatus, message?: string) => void
	/** Called after any change to `state` (structure or live values). */
	onChange: () => void
	log?: (level: 'debug' | 'info' | 'warn' | 'error', message: string) => void
}

const MIN_RETRY_MS = 1000
const MAX_RETRY_MS = 10_000
const AUTH_RETRY_MS = 30_000

export class LitesClient {
	state: LitesState = emptyState()
	/** When timeline playback was last reported (positions are extrapolated from it). */
	timelineReceivedAt = 0

	private ws: WebSocket | null = null
	private retryTimer: ReturnType<typeof setTimeout> | null = null
	private retryMs = MIN_RETRY_MS
	private destroyed = false
	private readonly opts: LitesClientOptions
	private readonly baseUrl: string

	constructor(opts: LitesClientOptions) {
		this.opts = opts
		const host = opts.host.trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '')
		this.baseUrl = `${host}:${opts.port}`
	}

	get connected(): boolean {
		return this.ws?.readyState === WebSocket.OPEN
	}

	start(): void {
		void this.connect()
	}

	destroy(): void {
		this.destroyed = true
		if (this.retryTimer) clearTimeout(this.retryTimer)
		this.retryTimer = null
		this.ws?.close()
		this.ws = null
	}

	/** Send a command. Returns false (and logs) when not connected. */
	send(msg: ClientMessage): boolean {
		if (!this.connected) {
			this.opts.log?.('warn', `Not connected to lites — dropped "${msg.type}"`)
			return false
		}
		this.ws!.send(JSON.stringify(msg))
		return true
	}

	private async connect(): Promise<void> {
		if (this.destroyed) return
		this.opts.onStatus('connecting')

		// Every (re)connect logs in fresh: tokens expire, and the server may have
		// restarted. With auth disabled on the server, any password succeeds.
		let token: string
		try {
			const res = await fetch(`http://${this.baseUrl}/api/auth/login`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ password: this.opts.password }),
				signal: AbortSignal.timeout(5000),
			})
			if (res.status === 401) {
				this.opts.onStatus('auth_failed', 'Wrong password or API key')
				this.scheduleRetry(AUTH_RETRY_MS)
				return
			}
			if (!res.ok) throw new Error(`HTTP ${res.status}`)
			token = ((await res.json()) as { token: string }).token
		} catch (e) {
			this.opts.onStatus('unreachable', `Cannot reach lites at ${this.baseUrl} (${(e as Error).message})`)
			this.scheduleRetry()
			return
		}
		if (this.destroyed) return

		const ws = new WebSocket(`ws://${this.baseUrl}/ws?token=${encodeURIComponent(token)}`)
		this.ws = ws
		ws.addEventListener('open', () => {
			this.retryMs = MIN_RETRY_MS
			this.opts.onStatus('connected')
		})
		ws.addEventListener('message', (ev) => {
			try {
				this.apply(JSON.parse(String(ev.data)) as ServerMessage)
			} catch (e) {
				this.opts.log?.('warn', `Bad message from lites: ${(e as Error).message}`)
			}
		})
		ws.addEventListener('close', () => {
			if (this.ws !== ws) return
			this.ws = null
			if (this.destroyed) return
			this.opts.onStatus('disconnected', 'Connection to lites lost — reconnecting')
			this.scheduleRetry()
		})
		// 'error' is always followed by 'close', which handles the retry
		ws.addEventListener('error', () => {})
	}

	private scheduleRetry(delay = this.retryMs): void {
		if (this.destroyed) return
		if (this.retryTimer) clearTimeout(this.retryTimer)
		this.retryTimer = setTimeout(() => {
			this.retryTimer = null
			void this.connect()
		}, delay)
		this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS)
	}

	/** Fold a server message into `state`. Exposed for tests. */
	apply(msg: ServerMessage): void {
		const s = this.state
		switch (msg.type) {
			case 'state': {
				const p = (msg as Extract<ServerMessage, { type: 'state' }>).payload
				this.state = {
					blackout: p.blackout ?? false,
					masterDimmer: p.masterDimmer ?? 255,
					tempoBpm: p.tempoBpm ?? 120,
					groups: p.groups ?? {},
					presets: p.presets ?? {},
					positions: p.positions ?? {},
					cuelists: p.cuelists ?? {},
					cuelistPlayback: p.cuelistPlayback ?? {},
					effectTemplates: p.effectTemplates ?? [],
					effectInstances: p.effectInstances ?? [],
					timelines: p.timelines ?? {},
					timelinePlayback: p.timelinePlayback ?? {},
				}
				this.timelineReceivedAt = Date.now()
				break
			}
			case 'dmxUpdate': {
				const m = msg as Extract<ServerMessage, { type: 'dmxUpdate' }>
				// Live fixture values stream at ~10 Hz; only blackout/master matter here
				if (m.blackout === s.blackout && m.masterDimmer === s.masterDimmer) return
				s.blackout = m.blackout
				s.masterDimmer = m.masterDimmer
				break
			}
			case 'positionsUpdate':
				s.positions = (msg as Extract<ServerMessage, { type: 'positionsUpdate' }>).positions
				break
			case 'presetsUpdate':
				s.presets = (msg as Extract<ServerMessage, { type: 'presetsUpdate' }>).presets
				break
			case 'effectsUpdate':
				s.effectInstances = (msg as Extract<ServerMessage, { type: 'effectsUpdate' }>).effectInstances
				break
			case 'tempoUpdate':
				s.tempoBpm = (msg as Extract<ServerMessage, { type: 'tempoUpdate' }>).bpm
				break
			case 'cuelistsUpdate': {
				const m = msg as Extract<ServerMessage, { type: 'cuelistsUpdate' }>
				s.cuelists = m.cuelists
				s.cuelistPlayback = m.cuelistPlayback
				break
			}
			case 'groupsUpdate':
				s.groups = (msg as Extract<ServerMessage, { type: 'groupsUpdate' }>).groups
				break
			case 'timelinesUpdate': {
				const m = msg as Extract<ServerMessage, { type: 'timelinesUpdate' }>
				s.timelines = m.timelines
				s.timelinePlayback = m.playback
				this.timelineReceivedAt = Date.now()
				break
			}
			case 'error': {
				const m = msg as Extract<ServerMessage, { type: 'error' }>
				this.opts.log?.('warn', `lites rejected a command: ${m.message}`)
				return
			}
			default:
				return
		}
		this.opts.onChange()
	}
}

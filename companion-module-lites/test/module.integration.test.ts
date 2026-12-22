/**
 * Runs the real module class against a real lites server. Companion's host
 * side is replaced by a recorder, so this exercises everything except
 * Companion's own UI: login, sync, actions, feedbacks, variables, presets.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

vi.mock('@companion-module/base', async (importOriginal) => {
	const orig = await importOriginal<typeof import('@companion-module/base')>()
	class RecordingBase {
		label = 'lites'
		actions: Record<string, any> = {}
		feedbacks: Record<string, any> = {}
		variableDefs: Record<string, any> = {}
		values: Record<string, any> = {}
		presets: Record<string, any> = {}
		presetSections: any[] = []
		statuses: string[] = []
		constructor(_internal: unknown) {}
		setActionDefinitions(a: any) { this.actions = a }
		setFeedbackDefinitions(f: any) { this.feedbacks = f }
		setVariableDefinitions(d: any) { this.variableDefs = d }
		setVariableValues(v: any) { Object.assign(this.values, v) }
		setPresetDefinitions(sections: any[], presets: any) { this.presetSections = sections; this.presets = presets }
		checkFeedbacks() {}
		updateStatus(s: string) { this.statuses.push(s) }
		log() {}
	}
	return { ...orig, InstanceBase: RecordingBase }
})

const { default: ModuleInstance } = await import('../src/main.js')

const ROOT = path.resolve(__dirname, '../..')
const API_KEY = 'companion-test-key'
let server: ChildProcess
let port = 0
let mod: any

function showFile(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lites-companion-'))
	const file = path.join(dir, 'show.json')
	fs.writeFileSync(file, JSON.stringify({
		schemaVersion: 1,
		profiles: { RGBD: { id: 'RGBD', name: 'RGB+D', channelCount: 4, params: { dimmer: 0, red: 1, green: 2, blue: 3 } } },
		fixtures: {
			f1: { id: 'f1', name: 'Wash 1', address: 1, profileId: 'RGBD' },
			f2: { id: 'f2', name: 'Wash 2', address: 5, profileId: 'RGBD' },
		},
		fixtureParams: { f1: { dimmer: 0, red: 0, green: 0, blue: 0 }, f2: { dimmer: 0, red: 0, green: 0, blue: 0 } },
		fixturePositions: {},
		groups: { g1: { id: 'g1', name: 'Front', fixtureIds: ['f1', 'f2'] } },
		positions: { pos1: { id: 'pos1', name: 'Pulpit', aims: { f1: { pan: 40.5, tilt: 60 } }, createdAt: 0 } },
		presets: { p1: { id: 'p1', name: 'Red Wash', values: { f1: { red: 255 } }, createdAt: 0 } },
		cuelists: {
			c1: { id: 'c1', name: 'Main', cues: [
				{ id: 'q1', label: 'Open', number: 1, values: { f1: { dimmer: 100 } }, fadeIn: 0, fadeOut: 0, followMode: 'manual' },
				{ id: 'q2', label: 'Verse', number: 2, values: { f1: { dimmer: 200 } }, fadeIn: 0, fadeOut: 0, followMode: 'manual' },
			] },
		},
		effectInstances: [{ id: 'e1', templateId: 'dim-strobe-slow', fixtureIds: ['f2'], active: false, startTime: 0 }],
		timelines: { t1: { id: 't1', name: 'Intro', duration: 60000, events: [], loop: false } },
		outputDriverConfig: { driver: 'null' },
		oscConfig: { enabled: false, port: 9 },
	}))
	return file
}

async function status(): Promise<any> {
	const r = await fetch(`http://127.0.0.1:${port}/api/status`, { headers: { Authorization: `Bearer ${API_KEY}` } })
	return r.json()
}

async function until(fn: () => boolean | Promise<boolean>, ms = 3000): Promise<void> {
	const end = Date.now() + ms
	while (Date.now() < end) {
		if (await fn()) return
		await new Promise((r) => setTimeout(r, 25))
	}
	throw new Error('condition not met in time')
}

const run = (id: string, options: Record<string, unknown>) => mod.actions[id].callback({ options }, {})
const fb = (id: string, options: Record<string, unknown>) => mod.feedbacks[id].callback({ options }, {})

beforeAll(async () => {
	server = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), [path.join(ROOT, 'server/src/index.ts')], {
		cwd: ROOT,
		env: {
			...process.env,
			SHOW_FILE: showFile(),
			OUTPUT_DRIVER: 'null',
			ADMIN_PASSWORD: 'admin-pass',
			API_KEY,
			WS_PORT: String(43000 + Math.floor(Math.random() * 2000)),
		},
		stdio: ['ignore', 'pipe', 'pipe'],
	})
	port = await new Promise<number>((resolve, reject) => {
		let out = ''
		server.stdout!.on('data', (d) => {
			out += d.toString()
			const m = out.match(/listening on port (\d+)/)
			if (m) resolve(Number(m[1]))
		})
		server.on('exit', (code) => reject(new Error(`lites exited (${code}): ${out}`)))
	})

	mod = new ModuleInstance({})
	await mod.init({ host: '127.0.0.1', port }, true, { password: API_KEY })
	await until(() => mod.statuses.at(-1) === 'ok' && Object.keys(mod.client.state.cuelists).length > 0)
})

afterAll(async () => {
	await mod?.destroy()
	server?.kill('SIGTERM')
})

describe('lites Companion module (live server)', () => {
	it('connects with the API key and builds definitions from the show', () => {
		expect(mod.statuses).toContain('connecting')
		expect(mod.statuses.at(-1)).toBe('ok')
		const cuelistOpt = mod.actions.cuelist_go.options[0]
		expect(cuelistOpt.choices).toEqual([{ id: 'c1', label: 'Main' }])
		expect(mod.actions.cuelist_jump.options[0].choices.map((c: any) => c.label)).toEqual(['Main: 1 Open', 'Main: 2 Verse'])
		expect(Object.keys(mod.variableDefs)).toEqual(expect.arrayContaining(['blackout', 'master', 'cl_main_cue', 'tl_intro_time']))
		expect(mod.presetSections.map((s: any) => s.id)).toEqual(['cuelists', 'presets', 'positions', 'master', 'tempo', 'groups', 'effects', 'timelines'])
		expect(mod.presets.cl_c1_go.style.text).toBe('GO\\n$(lites:cl_main_next)')
	})

	it('GO advances the cuelist; variables and feedbacks follow', async () => {
		run('cuelist_go', { cuelist: 'c1' })
		await until(() => mod.values.cl_main_cue === '1 Open')
		expect(mod.values.cl_main_next).toBe('2 Verse')
		expect(fb('cue_active', { cue: 'c1/q1' })).toBe(true)
		expect(fb('cue_active', { cue: 'c1/q2' })).toBe(false)
		run('cuelist_jump', { cue: 'c1/q2' })
		await until(() => mod.values.cl_main_state === 'End')
		expect((await status()).cuelists[0].activeCue.id).toBe('q2')
	})

	it('blackout toggle and master adjust round-trip through the server', async () => {
		run('blackout', { mode: 'toggle' })
		await until(() => fb('blackout', {}) === true)
		expect(mod.values.blackout).toBe('On')
		run('blackout', { mode: 'off' })
		await until(() => mod.values.blackout === 'Off')

		run('master_set', { level: 50 })
		await until(() => mod.values.master === 50)
		run('master_adjust', { delta: -10 })
		await until(() => mod.values.master === 40)
		expect(Math.round(((await status()).masterDimmer / 255) * 100)).toBe(40)
	})

	it('group colour/dimmer and preset recall change fixtures', async () => {
		run('group_color', { group: 'g1', color: 0x00ff00 })
		run('group_dimmer', { group: 'g1', level: 100 })
		run('preset_recall', { preset: 'p1', fade: 0 })
		const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${API_KEY}`)
		const params = await new Promise<any>((resolve) => {
			ws.addEventListener('message', (e) => {
				const m = JSON.parse(String(e.data))
				if (m.type === 'state') resolve(m.payload.fixtureParams)
			})
		})
		ws.close()
		expect(params.f1).toMatchObject({ dimmer: 255, red: 255, green: 255 })
		expect(params.f2).toMatchObject({ dimmer: 255, red: 0, green: 255 })
	})

	it('offers saved positions and aims the lights at them', async () => {
		expect(mod.presets.position_pos1).toMatchObject({ name: 'Pulpit' })
		run('position_recall', { position: 'pos1', fade: 0 })
		const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${API_KEY}`)
		const params = await new Promise<any>((resolve) => {
			ws.addEventListener('message', (e) => {
				const m = JSON.parse(String(e.data))
				if (m.type === 'state') resolve(m.payload.fixtureParams)
			})
		})
		ws.close()
		expect(params.f1).toMatchObject({ pan: 40.5, tilt: 60 })
	})

	it('effect toggle and timeline transport drive feedbacks and time variables', async () => {
		run('effect', { effect: 'e1', mode: 'toggle' })
		await until(() => fb('effect_active', { effect: 'e1' }) === true)
		run('effect', { effect: 'e1', mode: 'toggle' })
		await until(() => fb('effect_active', { effect: 'e1' }) === false)

		run('timeline', { timeline: 't1', command: 'toggle' })
		await until(() => fb('timeline_playing', { timeline: 't1' }) === true)
		await until(() => mod.values.tl_intro_time === '0:01', 2500) // ticker keeps time moving
		run('timeline', { timeline: 't1', command: 'rewind' })
		await until(() => mod.values.tl_intro_state === 'Stopped')
		expect(fb('timeline_playing', { timeline: 't1' })).toBe(false)
	})

	it('tempo set, adjust and tap reach the server and update the variable', async () => {
		run('tempo_set', { bpm: 90 })
		await until(() => mod.values.tempo === 90)
		run('tempo_adjust', { delta: 5 })
		await until(() => mod.values.tempo === 95)
		for (let i = 0; i < 4; i++) {
			run('tempo_tap', {})
			await new Promise((r) => setTimeout(r, 300))
		}
		await until(() => mod.values.tempo > 180 && mod.values.tempo < 210) // 300 ms = 200 BPM
		expect(mod.presets.tempo_tap.style.text).toContain(':tempo)')
	})

	it('all effects off pauses what is running', async () => {
		run('effect', { effect: 'e1', mode: 'on' })
		await until(() => fb('effect_active', { effect: 'e1' }) === true)
		run('effects_off', {})
		await until(() => fb('effect_active', { effect: 'e1' }) === false)
	})

	it('rebuilds dropdowns and presets when the show changes', async () => {
		const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${API_KEY}`)
		await new Promise((r) => ws.addEventListener('open', r))
		ws.send(JSON.stringify({ type: 'addCuelist', name: 'Encore' }))
		await until(() => mod.actions.cuelist_go.options[0].choices.some((c: any) => c.label === 'Encore'))
		ws.close()
		expect(Object.keys(mod.variableDefs)).toContain('cl_encore_cue')
		expect(Object.keys(mod.presets).some((k) => k.endsWith('_go') && mod.presets[k].name === 'Encore: GO')).toBe(true)
	})

	it('reports an auth failure for a wrong password', async () => {
		const bad = new ModuleInstance({}) as any
		await bad.init({ host: '127.0.0.1', port }, true, { password: 'nope' })
		await until(() => bad.statuses.includes('authentication_failure'))
		await bad.destroy()
	})

	it('reconnects after the server connection drops', async () => {
		mod.client['ws'].close()
		await until(() => mod.statuses.at(-1) === 'disconnected', 1000)
		await until(() => mod.statuses.at(-1) === 'ok', 5000)
	})
})

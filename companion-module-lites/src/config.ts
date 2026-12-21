import type { SomeCompanionConfigField } from '@companion-module/base'

export type ModuleConfig = {
	host: string
	port: number
}

export type ModuleSecrets = {
	password: string
}

export function GetConfigFields(): SomeCompanionConfigField[] {
	return [
		{
			type: 'static-text',
			id: 'info',
			label: 'lites',
			width: 12,
			value:
				'Connects to a lites server over your network. Use the address shown in the lites server log ' +
				'("Access on your network"). If lites has ADMIN_PASSWORD or API_KEY set, enter either one below.',
		},
		{
			type: 'textinput',
			id: 'host',
			label: 'Host / IP',
			width: 8,
			default: '127.0.0.1',
		},
		{
			type: 'number',
			id: 'port',
			label: 'Port',
			width: 4,
			min: 1,
			max: 65535,
			default: 3000,
		},
		{
			type: 'secret-text',
			id: 'password',
			label: 'Password or API key (leave empty if lites has no password)',
			width: 12,
			default: '',
		},
	]
}

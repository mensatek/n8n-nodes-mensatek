import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	Icon,
	INodeProperties,
} from 'n8n-workflow';

export class MensatekApi implements ICredentialType {
	name = 'mensatekApi';

	displayName = 'Mensatek API';

	icon: Icon = {
		light: 'file:../nodes/Mensatek/mensatek.svg',
		dark: 'file:../nodes/Mensatek/mensatek.dark.svg',
	};

	documentationUrl = 'https://github.com/mensatek/n8n-nodes-mensatek#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'User',
			name: 'user',
			type: 'string',
			default: '',
			required: true,
			description:
				'The user of your n8n connection. Create it in your Mensatek account, under Your data > Security > Connections with other tools (Tus datos > Seguridad > Conexiones con otras herramientas).',
		},
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description: 'The key of your n8n connection. It is shown only once, when you create or change it.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			auth: {
				username: '={{$credentials.user}}',
				password: '={{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://api.mensatek.com/conector/v1',
			url: '/account',
			method: 'GET',
		},
	};
}

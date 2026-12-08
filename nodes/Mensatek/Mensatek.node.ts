import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodeListSearchResult,
	INodeProperties,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes } from 'n8n-workflow';
import {
	mensatekRequest,
	mensatekRequestAllPages,
	variablesToObject,
	withOffset,
} from './GenericFunctions';

const to = (operations: string[], resource: string, description: string): INodeProperties => ({
	displayName: 'To',
	name: 'to',
	type: 'string',
	required: true,
	default: '',
	placeholder: resource === 'email' ? 'e.g. name@example.com' : 'e.g. 34600000000',
	description,
	displayOptions: { show: { resource: [resource], operation: operations } },
});

const variablesField = (
	show: IDataObject,
	description = 'The values of the template variables',
): INodeProperties => ({
	displayName: 'Variables',
	name: 'variables',
	type: 'fixedCollection',
	typeOptions: { multipleValues: true },
	default: {},
	placeholder: 'Add Variable',
	description,
	displayOptions: { show: show as never },
	options: [
		{
			name: 'variable',
			displayName: 'Variable',
			values: [
				{ displayName: 'Name', name: 'name', type: 'string', default: '' },
				{ displayName: 'Value', name: 'value', type: 'string', default: '' },
			],
		},
	],
});

const referenceOption: INodeProperties = {
	displayName: 'Reference',
	name: 'reference',
	type: 'string',
	default: '',
	placeholder: 'e.g. ORDER-1001',
	description: 'Your own reference, up to 30 characters. It comes back in the status events.',
};

const scheduleOption: INodeProperties = {
	displayName: 'Schedule At',
	name: 'schedule_at',
	type: 'dateTime',
	default: '',
	description: 'Send it later instead of right now',
};

const returnFields = (resource: string, operation: string): INodeProperties[] => [
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		description: 'Whether to return all results or only up to a given limit',
		displayOptions: { show: { resource: [resource], operation: [operation] } },
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 50,
		description: 'Max number of results to return',
		displayOptions: { show: { resource: [resource], operation: [operation], returnAll: [false] } },
	},
];

export class Mensatek implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Mensatek',
		name: 'mensatek',
		icon: { light: 'file:mensatek.svg', dark: 'file:mensatek.dark.svg' },
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Send SMS, certified SMS, WhatsApp, email and certified email with Mensatek',
		defaults: {
			name: 'Mensatek',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'mensatekApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				default: 'sms',
				options: [
					{ name: 'Account', value: 'account' },
					{ name: 'Automation', value: 'automation' },
					{ name: 'Email', value: 'email' },
					{ name: 'Send Result', value: 'result' },
					{ name: 'SMS', value: 'sms' },
					{ name: 'Unsubscribe', value: 'unsubscribe' },
					{ name: 'WhatsApp', value: 'whatsapp' },
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['sms'] } },
				default: 'send',
				options: [
					{ name: 'Send', value: 'send', action: 'Send SMS', description: 'Send an SMS to one recipient' },
					{
						name: 'Send Certified',
						value: 'sendCertified',
						action: 'Send certified SMS',
						description: 'Send an SMS with a delivery certificate',
					},
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['whatsapp'] } },
				default: 'sendTemplate',
				options: [
					{
						name: 'Get Many Templates',
						value: 'getManyTemplates',
						action: 'Get many templates',
						description: 'List the WhatsApp templates of the account',
					},
					{
						name: 'Send Template',
						value: 'sendTemplate',
						action: 'Send template message',
						description: 'Send an approved WhatsApp template to one recipient',
					},
					{
						name: 'Send Text',
						value: 'sendText',
						action: 'Send text message',
						description: 'Send free text to one recipient. It only works within 24 hours of their last message.',
					},
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['email'] } },
				default: 'send',
				options: [
					{
						name: 'Get Many Templates',
						value: 'getManyTemplates',
						action: 'Get many email templates',
						description: 'List the email templates of the account',
					},
					{ name: 'Send', value: 'send', action: 'Send email', description: 'Send an email to one recipient' },
					{
						name: 'Send Certified',
						value: 'sendCertified',
						action: 'Send certified email',
						description: 'Send an email with a delivery certificate',
					},
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['result'] } },
				default: 'get',
				options: [
					{
						name: 'Get',
						value: 'get',
						action: 'Get send result',
						description: 'Get the status of each recipient of a send made with this connection',
					},
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['unsubscribe'] } },
				default: 'getMany',
				options: [
					{
						name: 'Get Many',
						value: 'getMany',
						action: 'Get many unsubscribes',
						description: 'List the people who have unsubscribed from your messages',
					},
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['account'] } },
				default: 'get',
				options: [
					{
						name: 'Get',
						value: 'get',
						action: 'Get account',
						description: 'Get the account and the credits this connection can spend today',
					},
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['automation'] } },
				default: 'start',
				options: [
					{
						name: 'Get Execution',
						value: 'getExecution',
						action: 'Get automation execution',
						description: 'Get how an execution started with this connection is going, or how it ended',
					},
					{
						name: 'Get Many',
						value: 'getMany',
						action: 'Get many automations',
						description: 'List the automations of your account that can be started from outside',
					},
					{
						name: 'Start',
						value: 'start',
						action: 'Start automation',
						description: 'Start an automation with the data of one person or case',
					},
				],
			},

			// ------------------------------------------------- SMS
			to(['send', 'sendCertified'], 'sms', 'One phone number in international format'),
			{
				displayName: 'From',
				name: 'from',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. MYCOMPANY',
				description: 'A sender validated in your account',
				displayOptions: { show: { resource: ['sms'], operation: ['send', 'sendCertified'] } },
			},
			{
				displayName: 'Text',
				name: 'text',
				type: 'string',
				typeOptions: { rows: 4 },
				required: true,
				default: '',
				displayOptions: { show: { resource: ['sms'], operation: ['send', 'sendCertified'] } },
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: { show: { resource: ['sms'], operation: ['send'] } },
				options: [referenceOption, scheduleOption],
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: { show: { resource: ['sms'], operation: ['sendCertified'] } },
				options: [
					{
						displayName: 'Company Name',
						name: 'company_name',
						type: 'string',
						default: '',
						description: 'The company on the certificate. By default, the one in your account.',
					},
					{
						displayName: 'Company Phone',
						name: 'company_phone',
						type: 'string',
						default: '',
						description: 'The phone of the company. By default, the one in your account.',
					},
					{
						displayName: 'Company Tax ID',
						name: 'company_tax_id',
						type: 'string',
						default: '',
						description: 'The tax ID of the company. By default, the one in your account.',
					},
					referenceOption,
					scheduleOption,
				],
			},

			// ------------------------------------------------- WhatsApp
			to(['sendTemplate', 'sendText'], 'whatsapp', 'One phone number in international format'),
			{
				displayName: 'Template',
				name: 'template',
				type: 'resourceLocator',
				required: true,
				default: { mode: 'list', value: '' },
				description: 'An approved WhatsApp template',
				displayOptions: { show: { resource: ['whatsapp'], operation: ['sendTemplate'] } },
				modes: [
					{
						displayName: 'From List',
						name: 'list',
						type: 'list',
						typeOptions: { searchListMethod: 'searchWhatsAppTemplates', searchable: true },
					},
					{ displayName: 'By Name', name: 'name', type: 'string', placeholder: 'e.g. order_shipped' },
				],
			},
			variablesField({ resource: ['whatsapp'], operation: ['sendTemplate'] }),
			{
				displayName: 'Text',
				name: 'text',
				type: 'string',
				typeOptions: { rows: 4 },
				required: true,
				default: '',
				displayOptions: { show: { resource: ['whatsapp'], operation: ['sendText'] } },
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: { show: { resource: ['whatsapp'], operation: ['sendTemplate', 'sendText'] } },
				options: [referenceOption, scheduleOption],
			},

			// ------------------------------------------------- Email
			to(['send', 'sendCertified'], 'email', 'One email address'),
			{
				displayName: 'From Email',
				name: 'from_email',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. news@example.com',
				description: 'An address of a domain validated in your account',
				displayOptions: { show: { resource: ['email'], operation: ['send'] } },
			},
			{
				displayName: 'From',
				name: 'from',
				type: 'string',
				required: true,
				default: '',
				description: 'A sender validated in your account',
				displayOptions: { show: { resource: ['email'], operation: ['sendCertified'] } },
			},
			{
				displayName: 'Subject',
				name: 'subject',
				type: 'string',
				required: true,
				default: '',
				displayOptions: { show: { resource: ['email'], operation: ['send', 'sendCertified'] } },
			},
			{
				displayName: 'Content',
				name: 'content',
				type: 'options',
				noDataExpression: true,
				required: true,
				default: 'html',
				options: [
					{ name: 'HTML', value: 'html' },
					{ name: 'Template', value: 'template' },
				],
				displayOptions: { show: { resource: ['email'], operation: ['send'] } },
			},
			{
				displayName: 'HTML',
				name: 'html',
				type: 'string',
				typeOptions: { rows: 6 },
				required: true,
				default: '',
				displayOptions: { show: { resource: ['email'], operation: ['send'], content: ['html'] } },
			},
			{
				displayName: 'HTML',
				name: 'html',
				type: 'string',
				typeOptions: { rows: 6 },
				required: true,
				default: '',
				displayOptions: { show: { resource: ['email'], operation: ['sendCertified'] } },
			},
			{
				displayName: 'Template',
				name: 'template',
				type: 'resourceLocator',
				required: true,
				default: { mode: 'list', value: '' },
				description: 'An email template of your account',
				displayOptions: { show: { resource: ['email'], operation: ['send'], content: ['template'] } },
				modes: [
					{
						displayName: 'From List',
						name: 'list',
						type: 'list',
						typeOptions: { searchListMethod: 'searchEmailTemplates', searchable: true },
					},
					{ displayName: 'By ID', name: 'id', type: 'string', placeholder: 'e.g. 123' },
				],
			},
			variablesField({ resource: ['email'], operation: ['send'], content: ['template'] }),
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: { show: { resource: ['email'], operation: ['send'] } },
				options: [
					{ displayName: 'From Name', name: 'from_name', type: 'string', default: '' },
					referenceOption,
					{ displayName: 'Reply To', name: 'reply_to', type: 'string', default: '' },
					scheduleOption,
					{ displayName: 'To Name', name: 'to_name', type: 'string', default: '' },
				],
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: { show: { resource: ['email'], operation: ['sendCertified'] } },
				options: [
					{
						displayName: 'Ask for Acceptance',
						name: 'acceptance',
						type: 'boolean',
						default: false,
						description: 'Whether to ask the recipient to accept the content',
					},
					{
						displayName: 'Days to Accept',
						name: 'acceptance_days',
						type: 'number',
						typeOptions: { minValue: 1 },
						default: 7,
						description: 'How many days the recipient has to accept the content',
					},
					referenceOption,
					scheduleOption,
					{ displayName: 'To Name', name: 'to_name', type: 'string', default: '' },
				],
			},

			// ------------------------------------------------- Automation
			{
				displayName: 'Automation',
				name: 'automation',
				type: 'resourceLocator',
				required: true,
				default: { mode: 'list', value: '' },
				description: 'An active automation of your account that starts through the API',
				displayOptions: { show: { resource: ['automation'], operation: ['start'] } },
				modes: [
					{
						displayName: 'From List',
						name: 'list',
						type: 'list',
						typeOptions: { searchListMethod: 'searchAutomations', searchable: true },
					},
					{ displayName: 'By ID', name: 'id', type: 'string', placeholder: 'e.g. 412' },
				],
			},
			variablesField(
				{ resource: ['automation'], operation: ['start'] },
				'The data the automation asks for: the name of each field and its value',
			),
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: { show: { resource: ['automation'], operation: ['start'] } },
				options: [
					{
						displayName: 'Reference',
						name: 'reference',
						type: 'string',
						default: '',
						placeholder: 'e.g. ORDER-1001',
						description:
							'Your own reference, up to 30 characters. The same reference within 24 hours does not start the automation again.',
					},
				],
			},
			{
				displayName: 'Find By',
				name: 'findBy',
				type: 'options',
				noDataExpression: true,
				required: true,
				default: 'id',
				options: [
					{ name: 'Execution ID', value: 'id' },
					{ name: 'Reference', value: 'reference' },
				],
				displayOptions: { show: { resource: ['automation'], operation: ['getExecution'] } },
			},
			{
				displayName: 'Execution ID',
				name: 'id',
				type: 'string',
				required: true,
				default: '',
				description: 'The ID that the start of the automation returned',
				displayOptions: { show: { resource: ['automation'], operation: ['getExecution'], findBy: ['id'] } },
			},
			{
				displayName: 'Reference',
				name: 'reference',
				type: 'string',
				required: true,
				default: '',
				description: 'The reference you gave when starting the automation',
				displayOptions: {
					show: { resource: ['automation'], operation: ['getExecution'], findBy: ['reference'] },
				},
			},

			// ------------------------------------------------- Send result
			{
				displayName: 'Channel',
				name: 'channel',
				type: 'options',
				required: true,
				default: 'SMS',
				options: [
					{ name: 'Email', value: 'EMAIL' },
					{ name: 'SMS', value: 'SMS' },
					{ name: 'WhatsApp', value: 'WHATSAPP' },
				],
				displayOptions: { show: { resource: ['result'], operation: ['get'] } },
			},
			{
				displayName: 'Find By',
				name: 'findBy',
				type: 'options',
				noDataExpression: true,
				required: true,
				default: 'id',
				options: [
					{ name: 'Send ID', value: 'id' },
					{ name: 'Reference', value: 'reference' },
				],
				displayOptions: { show: { resource: ['result'], operation: ['get'] } },
			},
			{
				displayName: 'Send ID',
				name: 'id',
				type: 'string',
				required: true,
				default: '',
				description: 'The ID that the send returned (the batch ID for an email)',
				displayOptions: { show: { resource: ['result'], operation: ['get'], findBy: ['id'] } },
			},
			{
				displayName: 'Reference',
				name: 'reference',
				type: 'string',
				required: true,
				default: '',
				description: 'The reference you gave to the send, in the last 30 days',
				displayOptions: { show: { resource: ['result'], operation: ['get'], findBy: ['reference'] } },
			},
			...returnFields('result', 'get'),

			// ------------------------------------------------- Unsubscribes
			{
				displayName: 'Channel',
				name: 'channel',
				type: 'options',
				required: true,
				default: 'TODOS',
				options: [
					{ name: 'All', value: 'TODOS' },
					{ name: 'Email', value: 'EMAIL' },
					{ name: 'RCS', value: 'RCS' },
					{ name: 'SMS', value: 'SMS' },
					{ name: 'WhatsApp', value: 'WHATSAPP' },
				],
				displayOptions: { show: { resource: ['unsubscribe'], operation: ['getMany'] } },
			},
			...returnFields('unsubscribe', 'getMany'),
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: { show: { resource: ['unsubscribe'], operation: ['getMany'] } },
				options: [
					{
						displayName: 'Since',
						name: 'since',
						type: 'dateTime',
						default: '',
						description: 'Only the ones from this date on',
					},
				],
			},
		],
	};

	methods = {
		listSearch: {
			async searchWhatsAppTemplates(
				this: ILoadOptionsFunctions,
				filter?: string,
			): Promise<INodeListSearchResult> {
				const response = await mensatekRequest.call(this, 'GET', '/whatsapp-templates');
				const items = (response.items ?? []) as IDataObject[];
				const needle = (filter ?? '').toLowerCase();
				return {
					results: items
						.filter((t) => t.approved === true && String(t.name).toLowerCase().includes(needle))
						.map((t) => ({ name: `${String(t.name)} (${String(t.language)})`, value: String(t.name) })),
				};
			},
			async searchEmailTemplates(
				this: ILoadOptionsFunctions,
				filter?: string,
			): Promise<INodeListSearchResult> {
				const response = await mensatekRequest.call(this, 'GET', '/email-templates');
				const items = (response.items ?? []) as IDataObject[];
				const needle = (filter ?? '').toLowerCase();
				return {
					results: items
						.filter((t) => t.available === true && String(t.name).toLowerCase().includes(needle))
						.map((t) => ({ name: String(t.name), value: String(t.id) })),
				};
			},
			async searchAutomations(
				this: ILoadOptionsFunctions,
				filter?: string,
			): Promise<INodeListSearchResult> {
				const response = await mensatekRequest.call(this, 'GET', '/automations');
				const items = (response.items ?? []) as IDataObject[];
				const needle = (filter ?? '').toLowerCase();
				return {
					results: items
						.filter((a) => String(a.name).toLowerCase().includes(needle))
						.map((a) => ({ name: String(a.name), value: String(a.id) })),
				};
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				for (const json of await run.call(this, resource, operation, i)) {
					returnData.push({ json, pairedItem: { item: i } });
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				// It already is a NodeApiError, and this returns that same one
				throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
			}
		}
		return [returnData];
	}
}

/* The options of a send, without the empty ones and with the date in its timezone. */
function sendOptions(this: IExecuteFunctions, i: number): IDataObject {
	const options = { ...(this.getNodeParameter('options', i, {}) as IDataObject) };
	if (options.schedule_at) options.schedule_at = withOffset(options.schedule_at, this.getTimezone());
	for (const key of Object.keys(options)) if (options[key] === '') delete options[key];
	return options;
}

async function send(
	this: IExecuteFunctions,
	path: string,
	i: number,
	fields: IDataObject,
): Promise<IDataObject[]> {
	const body = { to: this.getNodeParameter('to', i) as string, ...fields, ...sendOptions.call(this, i) };
	return [await mensatekRequest.call(this, 'POST', path, { body, itemIndex: i })];
}

async function list(this: IExecuteFunctions, path: string, i: number): Promise<IDataObject[]> {
	const response = await mensatekRequest.call(this, 'GET', path, { itemIndex: i });
	return (response.items ?? []) as IDataObject[];
}

function limitOf(this: IExecuteFunctions, i: number): number {
	return this.getNodeParameter('returnAll', i) ? 0 : (this.getNodeParameter('limit', i) as number);
}

async function run(
	this: IExecuteFunctions,
	resource: string,
	operation: string,
	i: number,
): Promise<IDataObject[]> {
	const param = (name: string) => this.getNodeParameter(name, i);
	const template = () => this.getNodeParameter('template', i, '', { extractValue: true }) as string;

	switch (`${resource}.${operation}`) {
		case 'sms.send':
			return await send.call(this, '/sms', i, { from: param('from'), text: param('text') } as IDataObject);
		case 'sms.sendCertified':
			return await send.call(this, '/sms-certified', i, { from: param('from'), text: param('text') } as IDataObject);
		case 'whatsapp.sendTemplate':
			return await send.call(this, '/whatsapp', i, {
				template: template(),
				variables: variablesToObject(this.getNodeParameter('variables', i, {}) as IDataObject),
			});
		case 'whatsapp.sendText':
			return await send.call(this, '/whatsapp', i, { text: param('text') } as IDataObject);
		case 'whatsapp.getManyTemplates':
			return await list.call(this, '/whatsapp-templates', i);
		case 'email.send': {
			const content =
				param('content') === 'html'
					? { html: param('html') }
					: {
							template: template(),
							variables: variablesToObject(this.getNodeParameter('variables', i, {}) as IDataObject),
						};
			return await send.call(this, '/email', i, {
				from_email: param('from_email'),
				subject: param('subject'),
				...content,
			} as IDataObject);
		}
		case 'email.sendCertified':
			return await send.call(this, '/email-certified', i, {
				from: param('from'),
				subject: param('subject'),
				html: param('html'),
			} as IDataObject);
		case 'email.getManyTemplates':
			return await list.call(this, '/email-templates', i);
		case 'result.get': {
			const qs: IDataObject = { channel: param('channel') };
			if (param('findBy') === 'id') qs.id = param('id');
			else qs.reference = param('reference');
			return [await mensatekRequestAllPages.call(this, '/results', 'recipients', qs, limitOf.call(this, i), i)];
		}
		case 'automation.start': {
			const body: IDataObject = {
				automation: this.getNodeParameter('automation', i, '', { extractValue: true }) as string,
				variables: variablesToObject(this.getNodeParameter('variables', i, {}) as IDataObject),
			};
			const options = this.getNodeParameter('options', i, {}) as IDataObject;
			if (options.reference) body.reference = options.reference;
			return [await mensatekRequest.call(this, 'POST', '/automation-start', { body, itemIndex: i })];
		}
		case 'automation.getExecution': {
			const qs: IDataObject = {};
			if (param('findBy') === 'id') qs.id = param('id');
			else qs.reference = param('reference');
			return [await mensatekRequest.call(this, 'GET', '/automation-execution', { qs, itemIndex: i })];
		}
		case 'automation.getMany':
			return await list.call(this, '/automations', i);
		case 'unsubscribe.getMany': {
			const qs: IDataObject = { channel: param('channel'), ...sinceOption.call(this, i) };
			const all = await mensatekRequestAllPages.call(this, '/unsubscribes', 'items', qs, limitOf.call(this, i), i);
			return (all.items ?? []) as IDataObject[];
		}
		default:
			return [await mensatekRequest.call(this, 'GET', '/account', { itemIndex: i })];
	}
}

function sinceOption(this: IExecuteFunctions, i: number): IDataObject {
	const options = this.getNodeParameter('options', i, {}) as IDataObject;
	return options.since ? { since: withOffset(options.since, this.getTimezone()) } : {};
}

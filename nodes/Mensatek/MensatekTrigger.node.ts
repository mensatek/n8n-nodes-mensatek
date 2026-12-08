import { createHmac, timingSafeEqual } from 'crypto';
import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
	JsonObject,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeApiError } from 'n8n-workflow';
import { mensatekRequest } from './GenericFunctions';

type RawRequest = { rawBody?: unknown; readRawBody?: () => Promise<void> };

/* The signature covers the exact bytes that were sent, not the parsed body. */
async function rawBodyOf(request: RawRequest): Promise<Buffer | string | undefined> {
	if (request.rawBody === undefined && typeof request.readRawBody === 'function') {
		await request.readRawBody();
	}
	const raw = request.rawBody;
	return Buffer.isBuffer(raw) || typeof raw === 'string' ? raw : undefined;
}

export function isValidSignature(
	raw: Buffer | string | undefined,
	secret: string,
	header: unknown,
): boolean {
	if (raw === undefined || secret === '' || typeof header !== 'string') return false;
	const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`);
	const received = Buffer.from(header);
	return expected.length === received.length && timingSafeEqual(expected, received);
}

export class MensatekTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Mensatek Trigger',
		name: 'mensatekTrigger',
		icon: { light: 'file:mensatek.svg', dark: 'file:mensatek.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["event"]}}',
		description: 'Starts the workflow when a message changes status or someone replies',
		defaults: {
			name: 'Mensatek Trigger',
		},
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'mensatekApi',
				required: true,
			},
		],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName: 'Event',
				name: 'event',
				type: 'options',
				noDataExpression: true,
				required: true,
				default: 'message.status',
				options: [
					{
						name: 'Message Status Changed',
						value: 'message.status',
						description: 'A message sent with this connection was delivered, opened, failed, and so on',
					},
					{
						name: 'Message Received',
						value: 'message.received',
						description: 'Someone sent an SMS or a WhatsApp message to this account',
					},
				],
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: {
					show: {
						event: ['message.status'],
					},
				},
				options: [
					{
						displayName: 'Only These Statuses',
						name: 'statuses',
						type: 'multiOptions',
						default: [],
						description: 'Leave empty to receive every status',
						options: [
							{ name: 'Accepted', value: 'accepted' },
							{ name: 'Canceled', value: 'canceled' },
							{ name: 'Delivered', value: 'delivered' },
							{ name: 'Expired', value: 'expired' },
							{ name: 'Failed', value: 'failed' },
							{ name: 'Opened', value: 'opened' },
							{ name: 'Rejected', value: 'rejected' },
							{ name: 'Replied', value: 'replied' },
							{ name: 'Scheduled', value: 'scheduled' },
							{ name: 'Sent', value: 'sent' },
						],
					},
				],
			},
		],
	};

	webhookMethods = {
		default: {
			/*
			 * Always false: the API can drop a subscription by itself (too many failed deliveries),
			 * and asking for one that exists returns that same one with its secret.
			 */
			async checkExists(this: IHookFunctions): Promise<boolean> {
				return false;
			},
			async create(this: IHookFunctions): Promise<boolean> {
				const staticData = this.getWorkflowStaticData('node');
				const created = await mensatekRequest.call(this, 'POST', '/subscriptions', {
					body: {
						event: this.getNodeParameter('event') as string,
						url: this.getNodeWebhookUrl('default') as string,
					},
				});
				staticData.subscriptionId = String(created.id);
				staticData.secret = String(created.secret);
				return true;
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				const staticData = this.getWorkflowStaticData('node');
				const id = staticData.subscriptionId;
				if (id !== undefined) {
					try {
						await mensatekRequest.call(this, 'DELETE', `/subscriptions/${String(id)}`);
					} catch (error) {
						// Already gone: that is what was asked for
						if (!(error instanceof NodeApiError) || error.httpCode !== '404') {
							throw new NodeApiError(this.getNode(), error as JsonObject);
						}
					}
				}
				delete staticData.subscriptionId;
				delete staticData.secret;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const secret = String(this.getWorkflowStaticData('node').secret ?? '');
		const raw = await rawBodyOf(this.getRequestObject() as unknown as RawRequest);
		if (!isValidSignature(raw, secret, this.getHeaderData()['x-signature-256'])) {
			this.getResponseObject().status(401).send('Invalid signature');
			return { noWebhookResponse: true };
		}

		const body = this.getBodyData() as IDataObject;
		if (this.getNodeParameter('event') === 'message.status') {
			const options = this.getNodeParameter('options', {}) as IDataObject;
			const statuses = (options.statuses as string[] | undefined) ?? [];
			if (statuses.length > 0 && !statuses.includes(String(body.status))) return {};
		}
		return { workflowData: [this.helpers.returnJsonArray(body)] };
	}
}

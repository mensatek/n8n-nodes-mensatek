import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	IN8nHttpFullResponse,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';

export const API_BASE = 'https://api.mensatek.com/conector/v1';

type Context = IExecuteFunctions | ILoadOptionsFunctions | IHookFunctions;

/* How to get unstuck after each answer of the API. */
const ADVICE: Record<string, string> = {
	invalid_credentials: 'Check the user and the key in your Mensatek credential. You can change the key in your Mensatek account, under Connections with other tools.',
	origin_not_allowed: 'In your Mensatek account, open Connections with other tools and turn on the permission of this connection, or add the IP of your server to the allowed IPs.',
	ip_blocked: 'Contact Mensatek support.',
	connection_required: 'Use the user and key of a connection, not the main token of the account.',
	insufficient_credits: 'Top up your Mensatek account, or raise the daily limit of this connection under Connections with other tools.',
	sender_not_validated: "Validate this sender in your Mensatek account, or change the 'From' value.",
	recipient_blocked: 'This person asked not to receive your messages, so nothing was sent.',
	not_configured: 'Set up this channel in your Mensatek account first.',
	rate_limited: 'Wait a minute and run it again.',
	temporarily_unavailable: 'Wait a few minutes and run it again.',
	too_many_subscriptions: 'Deactivate the workflows that you no longer use.',
	invalid_request: 'Check the values of this node.',
	automation_not_found: 'Choose the automation again from the list: it is not in this account any more.',
	automation_not_active: 'In your Mensatek account, publish this automation and turn it on.',
	not_found: 'Check the ID or the reference. A connection only sees the executions that it started.',
};

export async function mensatekRequest(
	this: Context,
	method: IHttpRequestMethods,
	path: string,
	options: { body?: IDataObject; qs?: IDataObject; itemIndex?: number } = {},
): Promise<IDataObject> {
	const request: IHttpRequestOptions = {
		method,
		baseURL: API_BASE,
		url: path,
		json: true,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
	};
	if (options.body) request.body = options.body;
	if (options.qs) request.qs = options.qs;

	const response = (await this.helpers.httpRequestWithAuthentication.call(
		this,
		'mensatekApi',
		request,
	)) as IN8nHttpFullResponse;

	const data = (response.body ?? {}) as IDataObject;
	if (response.statusCode >= 200 && response.statusCode < 300) return data;

	const detail = (data.error ?? {}) as IDataObject;
	const code = String(detail.code ?? '');
	throw new NodeApiError(this.getNode(), data as JsonObject, {
		message: String(detail.message ?? `Mensatek did not accept the request (HTTP ${response.statusCode})`),
		description: ADVICE[code] ?? 'Check the values of this node, or contact Mensatek support.',
		httpCode: String(response.statusCode),
		itemIndex: options.itemIndex,
	});
}

/* All the pages of a list, up to limit (0: all of them). */
export async function mensatekRequestAllPages(
	this: IExecuteFunctions,
	path: string,
	listKey: string,
	qs: IDataObject,
	limit: number,
	itemIndex: number,
): Promise<IDataObject> {
	const pageSize = limit > 0 && limit < 1000 ? limit : 1000;
	const all: IDataObject[] = [];
	let cursor = '';
	let first: IDataObject = {};
	do {
		const page = await mensatekRequest.call(this, 'GET', path, {
			qs: { ...qs, limit: pageSize, ...(cursor !== '' ? { cursor } : {}) },
			itemIndex,
		});
		if (cursor === '') first = page;
		all.push(...((page[listKey] ?? []) as IDataObject[]));
		cursor = String(page.next_cursor ?? '');
	} while (cursor !== '' && (limit === 0 || all.length < limit));
	return { ...first, [listKey]: limit > 0 ? all.slice(0, limit) : all };
}

/*
 * The API reads a date without offset as Madrid time, and the picker of n8n gives one in
 * the timezone of the workflow: this adds that timezone's offset.
 */
export function withOffset(value: unknown, timezone: string): string {
	const asObject = value as { toISO?: () => string };
	const text = typeof asObject?.toISO === 'function' ? String(asObject.toISO()) : String(value).trim();
	if (text === '' || /(Z|[+-]\d{2}:?\d{2})$/i.test(text)) return text;
	const instant = new Date(`${text}Z`);
	if (isNaN(instant.getTime())) return text;
	const part = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'longOffset' })
		.formatToParts(instant)
		.find((p) => p.type === 'timeZoneName');
	const offset = (part?.value ?? '').replace('GMT', '');
	return `${text}${offset === '' ? '+00:00' : offset}`;
}

/* name/value rows of a fixedCollection, as the object that the API wants. */
export function variablesToObject(variables: IDataObject | undefined): IDataObject {
	const rows = (variables?.variable ?? []) as Array<{ name?: string; value?: string }>;
	const result: IDataObject = {};
	for (const row of rows) {
		const name = String(row.name ?? '').trim();
		if (name !== '') result[name] = row.value ?? '';
	}
	return result;
}

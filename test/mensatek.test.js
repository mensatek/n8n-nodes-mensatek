'use strict';
/*
 * Runs the compiled nodes against a real facade: plugins/conectores/prueba-conectores.sh starts it,
 * with a temporary database and scripts that record what they receive, and sets these variables.
 * The only double here is what n8n gives to a node: parameters and the authenticated request.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { NodeApiError } = require('n8n-workflow');
const { Mensatek } = require('../dist/nodes/Mensatek/Mensatek.node.js');
const { MensatekTrigger, isValidSignature } = require('../dist/nodes/Mensatek/MensatekTrigger.node.js');
const { API_BASE, mensatekRequestAllPages, withOffset, variablesToObject } = require('../dist/nodes/Mensatek/GenericFunctions.js');

const BASE = process.env.MENSATEK_API_BASE;
const USER = process.env.MENSATEK_N8N_USER;
const KEY = process.env.MENSATEK_N8N_KEY;
const LOG = process.env.MENSATEK_V7_LOG;
const skip = BASE ? false : 'needs the facade: run plugins/conectores/prueba-conectores.sh';

const requests = [];

async function httpRequestWithAuthentication(credential, options) {
	assert.equal(credential, 'mensatekApi');
	assert.equal(options.baseURL, API_BASE, 'always the production address');
	const url = new URL(BASE + options.url);
	for (const [k, v] of Object.entries(options.qs ?? {})) url.searchParams.set(k, String(v));
	requests.push({ method: options.method, path: options.url, qs: options.qs, body: options.body });
	const response = await fetch(url, {
		method: options.method,
		headers: {
			Authorization: `Basic ${Buffer.from(`${USER}:${KEY}`).toString('base64')}`,
			'Content-Type': 'application/json',
		},
		body: options.body ? JSON.stringify(options.body) : undefined,
	});
	const text = await response.text();
	return { statusCode: response.status, headers: {}, body: JSON.parse(text) };
}

const node = { name: 'Mensatek', type: 'n8n-nodes-mensatek.mensatek', typeVersion: 1, position: [0, 0], parameters: {} };

function context(params, extra = {}) {
	return {
		getInputData: () => extra.items ?? [{ json: {} }],
		getNode: () => node,
		getTimezone: () => extra.timezone ?? 'Europe/Madrid',
		continueOnFail: () => extra.continueOnFail ?? false,
		getNodeParameter(name, i, fallback, options) {
			const source = typeof params === 'function' ? params(i) : params;
			const value = source[name] === undefined ? fallback : source[name];
			return options?.extractValue && value && typeof value === 'object' ? value.value : value;
		},
		helpers: { httpRequestWithAuthentication },
	};
}

const execute = (params, extra) => new Mensatek().execute.call(context(params, extra));
const firstJson = async (params, extra) => (await execute(params, extra))[0][0].json;

/* What the script of the API received in the last call. */
function lastV7() {
	const lines = readFileSync(LOG, 'utf8').trim().split('\n');
	return JSON.parse(lines[lines.length - 1]);
}

describe('description', () => {
	const description = new Mensatek().description;

	test('it can be used as a tool by an AI agent', () => {
		assert.ok(description.usableAsTool);
	});
	test('resources are sorted, as the guidelines ask', () => {
		const names = description.properties[0].options.map((o) => o.name);
		assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
	});
	test('every operation has its action', () => {
		for (const p of description.properties.filter((x) => x.name === 'operation')) {
			for (const o of p.options) assert.ok(o.action, o.name);
		}
	});
});

describe('helpers', () => {
	test('a date without offset takes the timezone of the workflow', () => {
		assert.equal(withOffset('2026-11-02T10:30:00', 'Europe/Madrid'), '2026-11-02T10:30:00+01:00');
		assert.equal(withOffset('2026-07-02T10:30:00', 'Europe/Madrid'), '2026-07-02T10:30:00+02:00');
		assert.equal(withOffset('2026-11-02T10:30:00', 'America/New_York'), '2026-11-02T10:30:00-05:00');
	});
	test('UTC comes out with its offset', () => {
		assert.equal(withOffset('2026-11-02T10:30:00', 'UTC'), '2026-11-02T10:30:00+00:00');
	});
	test('a date with offset stays as it is', () => {
		assert.equal(withOffset('2026-11-02T10:30:00+03:00', 'Europe/Madrid'), '2026-11-02T10:30:00+03:00');
		assert.equal(withOffset('2026-11-02T10:30:00Z', 'Europe/Madrid'), '2026-11-02T10:30:00Z');
	});
	test('a date object of an expression', () => {
		assert.equal(withOffset({ toISO: () => '2026-11-02T10:30:00.000+01:00' }, 'UTC'), '2026-11-02T10:30:00.000+01:00');
	});
	test('variables as an object, without the rows that have no name', () => {
		assert.deepEqual(variablesToObject({ variable: [{ name: ' NOMBRE ', value: 'Ana' }, { name: '', value: 'x' }] }), { NOMBRE: 'Ana' });
		assert.deepEqual(variablesToObject(undefined), {});
	});
	describe('pages', () => {
		/* Three pages of two items each. */
		function pages() {
			const asked = [];
			const next = { '': 'c2', c2: 'c3', c3: '' };
			const self = {
				getNode: () => node,
				helpers: {
					httpRequestWithAuthentication: async (_credential, options) => {
						asked.push(options.qs);
						const cursor = options.qs.cursor ?? '';
						return { statusCode: 200, headers: {}, body: { sends: [{ id: '1' }], items: [`${cursor}a`, `${cursor}b`], next_cursor: next[cursor] } };
					},
				},
			};
			return { self, asked };
		}
		test('all of them, passing each cursor', async () => {
			const { self, asked } = pages();
			const out = await mensatekRequestAllPages.call(self, '/unsubscribes', 'items', { channel: 'SMS' }, 0, 0);
			assert.deepEqual(out.items, ['a', 'b', 'c2a', 'c2b', 'c3a', 'c3b']);
			assert.deepEqual(asked.map((q) => q.cursor), [undefined, 'c2', 'c3']);
			assert.deepEqual(asked.map((q) => q.channel), ['SMS', 'SMS', 'SMS']);
		});
		test('it stops at the limit, without asking for more', async () => {
			const { self, asked } = pages();
			const out = await mensatekRequestAllPages.call(self, '/unsubscribes', 'items', {}, 3, 0);
			assert.deepEqual(out.items, ['a', 'b', 'c2a']);
			assert.equal(asked.length, 2);
		});
		test('what is not the list stays, from the first page', async () => {
			const { self } = pages();
			const out = await mensatekRequestAllPages.call(self, '/results', 'items', {}, 0, 0);
			assert.deepEqual(out.sends, [{ id: '1' }]);
		});
	});
	test('signature', () => {
		const body = '{"id":"evt_1"}';
		const good = `sha256=${createHmac('sha256', 's3cret').update(body).digest('hex')}`;
		assert.equal(isValidSignature(body, 's3cret', good), true);
		assert.equal(isValidSignature(Buffer.from(body), 's3cret', good), true);
		assert.equal(isValidSignature(body, 'other', good), false);
		assert.equal(isValidSignature(body + ' ', 's3cret', good), false);
		assert.equal(isValidSignature(body, 's3cret', 'sha256=short'), false);
		assert.equal(isValidSignature(body, 's3cret', undefined), false);
		assert.equal(isValidSignature(undefined, 's3cret', good), false);
		assert.equal(isValidSignature(body, '', good), false);
	});
});

describe('against the facade', { skip }, () => {
	const sms = { resource: 'sms', operation: 'send', to: '34600000000', from: 'ACME', text: 'Hola' };

	test('account', async () => {
		const out = await firstJson({ resource: 'account', operation: 'get' });
		assert.equal(out.account_id, 37522);
		assert.equal(out.connection.type, 'n8n');
	});

	test('SMS: what reaches the API', async () => {
		const out = await firstJson({ ...sms, options: { reference: 'PED-1', schedule_at: '2026-12-01T10:30:00' } });
		assert.equal(out.success, true);
		assert.equal(out.id, '123');
		const v7 = lastV7();
		assert.equal(v7.script, 'enviarsms');
		assert.equal(v7.idAutorizado, 0, 'acts as the account holder');
		assert.equal(v7.input.REMITENTE, 'ACME');
		assert.equal(v7.input.MENSAJE, 'Hola');
		assert.deepEqual(v7.input.DESTINATARIOS, [{ MOVIL: '34600000000' }]);
		assert.equal(v7.input.REFERENCIAUSUARIO, 'CONX-N8N-PED-1');
		assert.equal(v7.input.FECHA, '2026-12-01 10:30');
		assert.equal(v7.input.REPORT, 1);
	});

	test('SMS: the timezone of the workflow reaches the API as Madrid time', async () => {
		await firstJson({ ...sms, options: { schedule_at: '2026-12-01T10:30:00' } }, { timezone: 'America/New_York' });
		assert.equal(lastV7().input.FECHA, '2026-12-01 16:30');
	});

	test('SMS: empty options do not travel', async () => {
		await firstJson({ ...sms, options: { reference: '', schedule_at: '' } });
		const last = requests[requests.length - 1];
		assert.equal('reference' in last.body, false);
		assert.equal('schedule_at' in last.body, false);
	});

	test('one message per input item', async () => {
		const [out] = await execute((i) => ({ ...sms, to: `3460000000${i}` }), { items: [{ json: {} }, { json: {} }, { json: {} }] });
		assert.equal(out.length, 3);
		assert.deepEqual(out.map((x) => x.pairedItem.item), [0, 1, 2]);
		assert.deepEqual(lastV7().input.DESTINATARIOS, [{ MOVIL: '34600000002' }]);
	});

	test('certified SMS', async () => {
		const out = await firstJson({ ...sms, operation: 'sendCertified', options: { company_name: 'ACME SL' } });
		assert.equal(out.channel, 'sms-certified');
		const v7 = lastV7();
		assert.equal(v7.script, 'enviarsmscertificado');
		assert.equal(v7.input.CONTACTO, 'ACME SL');
		assert.ok(v7.input.CIFCONTACTO, 'the rest comes from the account');
	});

	test('WhatsApp template, from the list', async () => {
		const out = await firstJson({
			resource: 'whatsapp', operation: 'sendTemplate', to: '34600000000',
			template: { mode: 'list', value: 'bienvenida' },
			variables: { variable: [{ name: 'nombre', value: 'Ana' }] },
		});
		assert.equal(out.id, '125');
		const v7 = lastV7();
		assert.equal(v7.script, 'enviarwhatsapp');
		assert.equal(v7.input.TIPOMENSAJE, 'PLANTILLA');
		assert.equal(v7.input.DATOSMENSAJE.PLANTILLA, 'bienvenida');
		assert.deepEqual(v7.input.DESTINATARIOS, [{ TELEFONO: '34600000000', NOMBRE: 'Ana' }]);
		assert.equal(v7.input.REFERENCIAUSUARIO, 'CONX-N8N-');
	});

	test('WhatsApp text', async () => {
		await firstJson({ resource: 'whatsapp', operation: 'sendText', to: '34600000000', text: 'Hola' });
		const v7 = lastV7();
		assert.equal(v7.input.TIPOMENSAJE, 'TEXTO');
		assert.deepEqual(v7.input.DESTINATARIOS, [{ TELEFONO: '34600000000', TEXTO: 'Hola' }]);
	});

	const email = { resource: 'email', operation: 'send', to: 'a@ejemplo.es', from_email: 'b@ejemplo.es', subject: 'S' };

	test('email with HTML', async () => {
		const out = await firstJson({ ...email, content: 'html', html: '<p>H</p>', options: { from_name: 'ACME', to_name: 'Ana', reply_to: 'c@ejemplo.es', reference: 'R1' } });
		assert.equal(out.id, '126');
		assert.equal(out.batch_id, '127');
		const v7 = lastV7();
		assert.equal(v7.script, 'enviaremail');
		assert.equal(v7.input.MENSAJE, '<p>H</p>');
		assert.equal(v7.input.EMAILREMITENTE, 'b@ejemplo.es');
		assert.equal(v7.input.NOMBREREMITENTE, 'ACME');
		assert.equal(v7.input.REPLYTO, 'c@ejemplo.es');
		assert.deepEqual(v7.input.DESTINATARIOS, [{ EMAIL: 'a@ejemplo.es', VARIABLES: [], NOMBRE: 'Ana', REFERENCIA: 'CONX-N8N-R1' }]);
	});

	test('email with a template', async () => {
		await firstJson({ ...email, content: 'template', template: { mode: 'list', value: '20' }, variables: { variable: [{ name: 'NOMBRE', value: 'Ana' }] } });
		const v7 = lastV7();
		assert.equal(v7.input.PLANTILLA, '20');
		assert.deepEqual(v7.input.DESTINATARIOS[0].VARIABLES, [{ NOMBRE: 'NOMBRE', VALOR: 'Ana' }]);
	});

	test('certified email', async () => {
		const out = await firstJson({ resource: 'email', operation: 'sendCertified', to: 'a@ejemplo.es', from: 'ACME', subject: 'S', html: '<p>H</p>', options: { acceptance: true, acceptance_days: 5, to_name: 'Ana' } });
		assert.equal(out.id, '128');
		const v7 = lastV7();
		assert.equal(v7.script, 'enviaremailcertificado');
		assert.equal(v7.input.ACEPTACION, 'SI');
		assert.equal(v7.input.CADUCIDADACEPTACION, '5');
		assert.deepEqual(v7.input.DESTINATARIOS, [{ EMAIL: 'a@ejemplo.es', NOMBRE: 'Ana' }]);
	});

	test('template lists', async () => {
		const [whats] = await execute({ resource: 'whatsapp', operation: 'getManyTemplates' });
		assert.deepEqual(whats.map((x) => x.json.name), ['bienvenida', 'pendiente']);
		const [mails] = await execute({ resource: 'email', operation: 'getManyTemplates' });
		assert.deepEqual(mails.map((x) => [x.json.id, x.json.created_at]).slice(0, 1), [['22', '2026-10-03T09:00:00+02:00']]);
	});

	test('template pickers only offer what can be used', async () => {
		const methods = new Mensatek().methods.listSearch;
		const whats = await methods.searchWhatsAppTemplates.call(context({}));
		assert.deepEqual(whats.results, [{ name: 'bienvenida (es)', value: 'bienvenida' }]);
		assert.deepEqual((await methods.searchWhatsAppTemplates.call(context({}), 'NOPE')).results, []);
		const mails = await methods.searchEmailTemplates.call(context({}));
		// 21 («Rota») is in the list but cannot be used, so the picker leaves it out
		assert.deepEqual(mails.results, [
			{ name: 'Aviso', value: '22' },
			{ name: 'Factura', value: '20' },
		]);
	});

	test('send result by id: common format, without the mark', async () => {
		const out = await firstJson({ resource: 'result', operation: 'get', channel: 'SMS', findBy: 'id', id: '1', returnAll: true });
		assert.equal(out.sends[0].reference, 'R1');
		assert.equal(out.sends[0].sent_at, '2026-11-02T10:00:00+01:00');
		assert.equal(out.recipients[0].status, 'delivered');
		assert.equal(out.recipients[0].status_at, '2026-11-02T10:00:05+01:00');
	});

	test('send result by reference looks for it with the mark', async () => {
		const out = await firstJson({ resource: 'result', operation: 'get', channel: 'SMS', findBy: 'reference', reference: 'R7', returnAll: false, limit: 10 });
		assert.equal(lastV7().input.REFERENCIA, 'CONX-N8N-R7');
		assert.equal(lastV7().input.LIMITE, '10');
		assert.equal(out.sends[0].reference, 'R7');
	});

	test('a send of the account holder cannot be read', async () => {
		await assert.rejects(firstJson({ resource: 'result', operation: 'get', channel: 'SMS', findBy: 'id', id: '2', returnAll: true }), (e) => {
			assert.ok(e instanceof NodeApiError);
			assert.equal(e.httpCode, '422');
			return true;
		});
	});

	const automation = { resource: 'automation', operation: 'start', automation: { mode: 'list', value: '412' } };

	test('automations: the list, with the data each one asks for', async () => {
		const [items] = await execute({ resource: 'automation', operation: 'getMany' });
		assert.deepEqual(items.map((x) => [x.json.id, x.json.name]), [['412', 'Recordatorio de cita']]);
		assert.deepEqual(items[0].json.fields[0], { key: 'movil', type: 'movil', required: true });
		assert.equal(lastV7().script, 'AutomatizacionListar');
	});
	test('the automation picker, with its search', async () => {
		const self = { getNode: () => node, helpers: { httpRequestWithAuthentication } };
		const search = new Mensatek().methods.listSearch.searchAutomations;
		assert.deepEqual((await search.call(self)).results, [{ name: 'Recordatorio de cita', value: '412' }]);
		assert.deepEqual((await search.call(self, 'CITA')).results, [{ name: 'Recordatorio de cita', value: '412' }]);
		assert.deepEqual((await search.call(self, 'nothing like this')).results, []);
	});
	test('start automation: what reaches the API', async () => {
		const out = await firstJson({
			...automation,
			variables: { variable: [{ name: 'movil', value: '34600000001' }, { name: 'nombre', value: 'Lucía' }] },
			options: { reference: 'R1' },
		});
		assert.equal(out.id, '2540');
		assert.equal(out.automation, '412');
		assert.equal(out.repeated, false);
		assert.deepEqual(requests.at(-1).body, { automation: '412', variables: { movil: '34600000001', nombre: 'Lucía' }, reference: 'R1' });
		const v7 = lastV7();
		assert.equal(v7.script, 'automatizacion');
		assert.match(v7.input.TOKEN, /f412xxxx$/, 'the entry address of that automation');
		assert.deepEqual(JSON.parse(v7.input.VARIABLES), { movil: '34600000001', nombre: 'Lucía' });
		assert.equal(v7.input.REFERENCIA, 'CONX-N8N-R1');
	});
	test('start automation: by ID and without a reference, each run is a new one', async () => {
		const byId = { ...automation, automation: { mode: 'id', value: '412' }, variables: { variable: [{ name: 'movil', value: '34600000001' }] } };
		await firstJson(byId);
		assert.equal('reference' in requests.at(-1).body, false);
		const first = lastV7().input.REFERENCIA;
		await firstJson(byId);
		assert.match(first, /^CONX-N8N-auto-[0-9a-f]{16}$/);
		assert.notEqual(lastV7().input.REFERENCIA, first);
	});
	test('start automation: a reference that already started it says so', async () => {
		const out = await firstJson({ ...automation, variables: { variable: [{ name: 'movil', value: '34600000001' }] }, options: { reference: 'R1-REP' } });
		assert.equal(out.id, '2539');
		assert.equal(out.repeated, true);
	});
	test('start automation: a missing field, one that is not active and one that is not there', async () => {
		await assert.rejects(execute({ ...automation, variables: { variable: [{ name: 'nombre', value: 'Lucía' }] } }), (e) => {
			assert.ok(e instanceof NodeApiError);
			assert.match(e.message, /Missing required variable: movil/);
			return true;
		});
		const data = { variables: { variable: [{ name: 'movil', value: '34600000001' }] } };
		await assert.rejects(execute({ ...automation, ...data, automation: { mode: 'id', value: '998' } }), (e) => {
			assert.equal(e.httpCode, '422');
			assert.match(e.description, /publish this automation/);
			return true;
		});
		await assert.rejects(execute({ ...automation, ...data, automation: { mode: 'id', value: '999' } }), (e) => {
			assert.equal(e.httpCode, '404');
			assert.match(e.description, /Choose the automation again/);
			return true;
		});
	});
	test('automation execution by id: common format, without the mark', async () => {
		const out = await firstJson({ resource: 'automation', operation: 'getExecution', findBy: 'id', id: '1' });
		assert.deepEqual(requests.at(-1).qs, { id: '1' });
		assert.equal(lastV7().script, 'AutomatizacionEjecucion');
		assert.equal(out.id, '1');
		assert.equal(out.status, 'completed');
		assert.equal(out.finished, true);
		assert.equal(out.result, 'cita confirmada');
		assert.equal(out.reference, 'R1');
		assert.deepEqual(out.automation, { id: '412', name: 'Recordatorio de cita', version: 3 });
		assert.equal(out.variables.respuesta, 'SI');
		assert.deepEqual(out.sends, [{ block: 2, channel: 'sms', id: '88120045', status: 'delivered' }]);
	});
	test('automation execution by reference looks for it with the mark', async () => {
		const out = await firstJson({ resource: 'automation', operation: 'getExecution', findBy: 'reference', reference: 'R7' });
		assert.deepEqual(requests.at(-1).qs, { reference: 'R7' });
		assert.equal(lastV7().input.REFERENCIA, 'CONX-N8N-R7');
		assert.equal(out.reference, 'R7');
	});
	test('an execution that the account holder started cannot be read', async () => {
		await assert.rejects(execute({ resource: 'automation', operation: 'getExecution', findBy: 'id', id: '2' }), (e) => {
			assert.equal(e.httpCode, '404');
			assert.match(e.description, /only sees the executions that it started/);
			return true;
		});
	});

	test('unsubscribes', async () => {
		const [out] = await execute({ resource: 'unsubscribe', operation: 'getMany', channel: 'TODOS', returnAll: false, limit: 1, options: { since: '2026-11-01T00:00:00+01:00' } });
		assert.equal(out.length, 1);
		assert.equal(out[0].json.date, '2026-11-01T10:00:00+01:00');
		const v7 = lastV7();
		assert.equal(v7.input.CANAL, 'TODOS');
		assert.equal(v7.input.DESDE, '2026-11-01 00:00:00');
	});

	test('a rejection says what happened and how to fix it', async () => {
		await assert.rejects(firstJson({ ...sms, text: 'saldo' }), (e) => {
			assert.ok(e instanceof NodeApiError);
			assert.equal(e.httpCode, '402');
			assert.match(e.message, /daily credit limit/);
			assert.match(e.description, /Top up/);
			return true;
		});
	});

	test('a bad value of the node', async () => {
		await assert.rejects(firstJson({ ...sms, to: 'nope' }), (e) => {
			assert.equal(e.httpCode, '400');
			assert.match(e.message, /international format/);
			return true;
		});
		await assert.rejects(firstJson({ ...sms, options: { reference: 'x'.repeat(31) } }), /30 characters/);
	});

	test('with Continue On Fail the other items go on', async () => {
		const [out] = await execute((i) => ({ ...sms, text: i === 0 ? 'saldo' : 'Hola' }), { items: [{ json: {} }, { json: {} }], continueOnFail: true });
		assert.match(out[0].json.error, /credit/);
		assert.equal(out[1].json.success, true);
	});

	describe('trigger', () => {
		const url = 'https://hooks.ejemplo.es/webhook/abc';
		const hook = (event, staticData) => ({
			...context({ event }),
			getNodeWebhookUrl: () => url,
			getWorkflowStaticData: () => staticData,
		});
		const methods = new MensatekTrigger().webhookMethods.default;

		test('activating and deactivating', async () => {
			const data = {};
			assert.equal(await methods.checkExists.call(hook('message.status', data)), false);
			assert.equal(await methods.create.call(hook('message.status', data)), true);
			assert.ok(Number(data.subscriptionId) > 0);
			assert.equal(data.secret.length, 48);
			const again = {};
			await methods.create.call(hook('message.status', again));
			assert.deepEqual(again, data, 'asking again returns the same one, with its secret');
			assert.equal(await methods.delete.call(hook('message.status', data)), true);
			assert.deepEqual(data, {});
		});

		test('deactivating one that the API already dropped', async () => {
			const data = {};
			await methods.create.call(hook('message.received', data));
			const stale = { ...data };
			await methods.delete.call(hook('message.received', data));
			assert.equal(await methods.delete.call(hook('message.received', stale)), true);
		});

		test('a URL that is not public', async () => {
			const local = { ...hook('message.status', {}), getNodeWebhookUrl: () => 'https://localhost/webhook' };
			await assert.rejects(methods.create.call(local), (e) => {
				assert.equal(e.httpCode, '400');
				assert.match(e.message, /public https/);
				return true;
			});
		});

		const secret = 's3cret';
		const sign = (raw, key = secret) => `sha256=${createHmac('sha256', key).update(raw).digest('hex')}`;
		function incoming(payload, params, { header, staticSecret = secret, viaRead = false } = {}) {
			const raw = JSON.stringify(payload);
			const answer = {};
			const request = viaRead ? { readRawBody() { this.rawBody = Buffer.from(raw); return Promise.resolve(); } } : { rawBody: Buffer.from(raw) };
			const self = {
				getWorkflowStaticData: () => (staticSecret === '' ? {} : { secret: staticSecret }),
				getRequestObject: () => request,
				getHeaderData: () => ({ 'x-signature-256': header === undefined ? sign(raw) : header }),
				getBodyData: () => payload,
				getNodeParameter: (name, fallback) => (params[name] === undefined ? fallback : params[name]),
				getResponseObject: () => ({ status(code) { answer.code = code; return { send(text) { answer.text = text; } }; } }),
				helpers: { returnJsonArray: (x) => [{ json: x }] },
			};
			return { run: () => new MensatekTrigger().webhook.call(self), answer };
		}
		const event = { id: 'evt_1', event: 'message.status', status: 'delivered', reference: 'R1' };

		test('a signed event starts the workflow', async () => {
			const out = await incoming(event, { event: 'message.status' }).run();
			assert.deepEqual(out.workflowData[0][0].json, event);
		});
		test('also when n8n has not read the body yet', async () => {
			const out = await incoming(event, { event: 'message.status' }, { viaRead: true }).run();
			assert.ok(out.workflowData);
		});
		for (const [name, options] of [
			['a wrong signature', { header: sign('other') }],
			['no signature', { header: '' }],
			['a trigger without its secret', { staticSecret: '' }],
		]) {
			test(`${name} is rejected`, async () => {
				const call = incoming(event, { event: 'message.status' }, options);
				const out = await call.run();
				assert.deepEqual(out, { noWebhookResponse: true });
				assert.equal(call.answer.code, 401);
			});
		}
		test('only the chosen statuses start it', async () => {
			assert.ok((await incoming(event, { event: 'message.status', options: { statuses: ['delivered', 'failed'] } }).run()).workflowData);
			assert.deepEqual(await incoming(event, { event: 'message.status', options: { statuses: ['failed'] } }).run(), {});
		});
		test('the filter does not touch what is received', async () => {
			const received = { id: 'evt_2', event: 'message.received', text: 'Hola' };
			assert.ok((await incoming(received, { event: 'message.received', options: { statuses: ['failed'] } }).run()).workflowData);
		});
	});
});

import * as Redacted from 'effect/Redacted';
import * as Hex from 'effect/encoding/Hex';
import { refuse } from '#repo/core/internal';
import { escaped } from './store.ts';

export interface Bucket {
	readonly endpoint: string;
	readonly bucket: string;
	readonly region: string;
	readonly accessKey: string;
	readonly secretKey: Redacted.Redacted<string>;
}

interface Asked {
	readonly method: 'GET' | 'HEAD' | 'PUT' | 'POST' | 'DELETE';
	readonly key: string;
	readonly now: number;
	readonly seconds: number;
	readonly headers?: Readonly<Record<string, string>>;
	readonly query?: Readonly<Record<string, string>>;
}

const bytes = (text: string) => new TextEncoder().encode(text);

const byName = (values: Readonly<Record<string, string>>) =>
	Object.entries(values).toSorted(([one], [other]) => (one < other ? -1 : 1));

const digest = async (text: string) =>
	Hex.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(text))));

const seal = async (key: Uint8Array<ArrayBuffer>, text: string) => {
	const algorithm = { name: 'HMAC', hash: 'SHA-256' };
	const imported = await crypto.subtle.importKey('raw', key, algorithm, false, ['sign']);
	return new Uint8Array(await crypto.subtle.sign('HMAC', imported, bytes(text)));
};

const daily = new WeakMap<Bucket, { scope: string; key: Promise<Uint8Array<ArrayBuffer>> }>();

const dailyKeyOf = (bucket: Bucket, steps: readonly string[]) => {
	const scope = steps.join('/');
	const held = daily.get(bucket);
	if (held?.scope === scope) return held.key;
	const key = steps.reduce(
		async (last, step) => seal(await last, step),
		Promise.resolve(bytes(`AWS4${Redacted.value(bucket.secretKey)}`))
	);
	daily.set(bucket, { scope, key });
	return key;
};

export const signedAddress = async (bucket: Bucket, asked: Asked) => {
	const { method, key, now, seconds, headers = {}, query = {} } = asked;
	const path = [bucket.bucket, ...key.split('/')].map(escaped).join('/');
	const url = new URL(`${bucket.endpoint.replace(/\/+$/, '')}/${path}`);
	if (!url.pathname.endsWith(`/${path}`)) refuse(`no address can hold the key ${key}`);
	const at = new Date(now).toISOString().replace(/[-:]|\.\d+/g, '');
	const scope = [at.slice(0, 8), bucket.region, 's3', 'aws4_request'];
	const signed = byName({ ...headers, host: url.host });
	const names = signed.map(([name]) => name).join(';');
	const asks = byName({
		...query,
		'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
		'X-Amz-Credential': [bucket.accessKey, ...scope].join('/'),
		'X-Amz-Date': at,
		'X-Amz-Expires': String(seconds),
		'X-Amz-SignedHeaders': names
	})
		.map(([name, value]) => `${escaped(name)}=${escaped(value)}`)
		.join('&');
	const request = [
		method,
		url.pathname,
		asks,
		...signed.map(([name, value]) => `${name}:${value}`),
		'',
		names,
		'UNSIGNED-PAYLOAD'
	].join('\n');
	const text = ['AWS4-HMAC-SHA256', at, scope.join('/'), await digest(request)].join('\n');
	const signature = await seal(await dailyKeyOf(bucket, scope), text);
	return `${url.origin}${url.pathname}?${asks}&X-Amz-Signature=${Hex.encode(signature)}`;
};

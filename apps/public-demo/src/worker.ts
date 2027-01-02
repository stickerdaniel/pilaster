import './tasks.ts';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as HttpRouter from 'effect/http/HttpRouter';
import * as HttpServer from 'effect/http/HttpServer';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import { Routes, ShopLive } from '../../../examples/sales/src/routes.ts';
import { PEOPLE, withToken, type Session } from '../../../examples/sales/src/session.ts';
import { ShopApi } from '../../../examples/sales/src/shop.ts';
import { openSession } from '../../../examples/sales/src/sign-in.ts';
import { ORDERS } from '../../../examples/sales/src/stock.ts';
import type { Asked, Header, Told } from './messages.ts';

const SESSION = 'session';
const tokens = new Map<string, string>(PEOPLE.map(({ id }) => [id, openSession(id)]));

const listsAreFull = Effect.gen(function* () {
	const token = Effect.succeed(openSession('ada'));
	const ada = yield* ShopApi.clientInProcess.pipe(Effect.provide(withToken(token)));
	yield* ada
		.OrderCount({ search: '', filters: {} })
		.pipe(Effect.delay('10 millis'), Effect.repeat({ until: (count) => count === ORDERS }));
});

const { handler } = HttpRouter.toWebHandler(
	Layer.merge(Routes, Layer.effectDiscard(listsAreFull).pipe(Layer.provide(ShopLive))).pipe(
		Layer.provide(HttpServer.layerServices),
		Layer.provide(Layer.succeed(References.MinimumLogLevel, 'Warn'))
	),
	{ disableLogger: true }
);

const withOwnToken = ([name, value]: Header): Header => [
	name,
	(name === SESSION && tokens.get(value)) || value
];

const messageOf = (line: string) => {
	const message: { readonly headers?: readonly Header[] } = JSON.parse(line);
	return JSON.stringify({ ...message, headers: message.headers?.map(withOwnToken) });
};

const requestOf = ({ url, method, headers, body }: Asked, signal: AbortSignal) =>
	new Request(url, {
		method,
		headers: headers.map(withOwnToken),
		body: body && body.split('\n').filter(Boolean).map(messageOf).join('\n') + '\n',
		signal
	});

const keepsToken = async (response: Response) => {
	const { person, token }: typeof Session.Type = await response.json();
	tokens.set(person.id, token);
	return Response.json({ person, token: person.id });
};

const opensAgain = (ended: string | null) => {
	for (const [id, token] of tokens) if (token === ended) tokens.set(id, openSession(id));
};

const answer = async (request: Request) => {
	const response = await handler(request, Context.empty() as never);
	const { pathname } = new URL(request.url);
	if (pathname.endsWith('/sign-out')) opensAgain(request.headers.get(SESSION));
	return pathname.endsWith('/sign-in') && response.ok ? keepsToken(response) : response;
};

const tell = (port: MessagePort, told: Told) => port.postMessage(told);

onmessage = async ({ data, ports: [port] }: MessageEvent<Asked>) => {
	if (!port) return;
	const gone = new AbortController();
	port.onmessage = () => gone.abort();
	const { status, headers, body } = await answer(requestOf(data, gone.signal));
	tell(port, { status, headers: [...headers] });
	const reader = body?.getReader();
	gone.signal.addEventListener('abort', () => void reader?.cancel().catch(() => undefined));
	try {
		for (let part = await reader?.read(); part?.value; part = await reader?.read())
			tell(port, part.value);
	} finally {
		tell(port, null);
	}
};

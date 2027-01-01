import type { Asked, Told } from './messages.ts';

const WITHOUT_BODY = [204, 205, 304];

const ask = (server: Worker, asked: Asked, { signal }: Request) =>
	new Promise<Response>((answer, refuse) => {
		const { port1: port, port2 } = new MessageChannel();
		const leave = () => port.postMessage('gone');
		let writer: ReadableStreamDefaultController<Uint8Array> | undefined;
		const body = new ReadableStream<Uint8Array>({
			start: (controller) => void (writer = controller),
			cancel: () => {
				writer = undefined;
				leave();
			}
		});
		signal.addEventListener('abort', () => {
			leave();
			refuse(signal.reason);
			writer?.error(signal.reason);
			writer = undefined;
		});
		port.onmessage = ({ data }: MessageEvent<Told>) => {
			if (data === null) {
				writer?.close();
				port.close();
			} else if (data instanceof Uint8Array) writer?.enqueue(data);
			else answer(new Response(WITHOUT_BODY.includes(data.status) ? null : body, data));
		};
		server.postMessage(asked, [port2]);
	});

export const answeredBy =
	(server: Worker, outside: typeof fetch): typeof fetch =>
	async (input, init) => {
		const request = new Request(input, init);
		const { url, method, headers } = request;
		const { origin, pathname } = new URL(url);
		if (origin !== location.origin || !pathname.startsWith('/api/')) return outside(request);
		const body = ['GET', 'HEAD'].includes(method) ? null : await request.text();
		return ask(server, { url, method, headers: [...headers], body }, request);
	};

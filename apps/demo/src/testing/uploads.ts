import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';

type Put = (request: Request) => Promise<number>;

export const stubUploads = (put: Put) =>
	Effect.gen(function* () {
		const sent: string[] = [];
		const cut: string[] = [];
		let answers: Put | undefined;
		class Upload {
			readonly upload: { onprogress?: (moved: { readonly loaded: number }) => void } = {};
			readonly headers = new Headers();
			address = '';
			status = 0;
			isCut = false;
			onload?: () => void;
			onerror?: () => void;
			onloadend?: () => void;
			open(_method: string, address: string) {
				this.address = new URL(address, 'http://localhost').href;
			}
			setRequestHeader(name: string, value: string) {
				this.headers.set(name, value);
			}
			abort() {
				this.isCut = this.status === 0;
				if (this.isCut) cut.push(this.address);
			}
			send(file: File) {
				sent.push(file.name);
				this.headers.set('content-length', String(file.size));
				this.upload.onprogress?.({ loaded: file.size / 2 });
				void file
					.arrayBuffer()
					.then((body) =>
						(answers ?? put)(
							new Request(this.address, { method: 'PUT', headers: this.headers, body })
						)
					)
					.then(
						(status) => {
							if (this.isCut) return;
							this.status = status;
							this.onload?.();
						},
						() => {
							if (!this.isCut) this.onerror?.();
						}
					);
			}
		}
		const { XMLHttpRequest: before } = globalThis;
		yield* Effect.acquireRelease(
			Effect.sync(() => Object.assign(globalThis, { XMLHttpRequest: Upload })),
			() => Effect.sync(() => Object.assign(globalThis, { XMLHttpRequest: before }))
		);
		return {
			sent,
			cut,
			fail: (status?: number) =>
				Effect.sync(() => {
					answers = () => (status === undefined ? Promise.reject() : Promise.resolve(status));
				}),
			hold: Effect.sync(() => {
				const gate = Promise.withResolvers<void>();
				answers = (request) => gate.promise.then(() => put(request));
				return Effect.sync(() => gate.resolve());
			}),
			recover: Effect.sync(() => {
				answers = undefined;
			})
		};
	});

export const placeFor = (name: string) => HtmlLocator.role('group', { name });

export const pdf = (name: string, size = 900) =>
	new File([new Uint8Array(size)], name, { type: 'application/pdf' });
export const png = (name: string, size = 300) =>
	new File([new Uint8Array(size)], name, { type: 'image/png' });

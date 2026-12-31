import { setTimeout as pause } from 'node:timers/promises';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { button, visit } from './testing/app.ts';
import { openShop } from './testing/shop.ts';

const [OFFICE, RECEPTION] = ['1', '10'] as const;

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-01-04T12:00:00Z') });
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
});

type Session = Effect.Success<ReturnType<typeof visit>>;
type Target = Parameters<typeof Locator.inside>[1];

const press = Effect.fn(function* (session: Session, target: Target) {
	for (let tries = 0; tries < 1000 && session.root.all(target).length === 0; tries += 1) {
		yield* Effect.promise(() => pause(20));
		yield* session.settled;
	}
	yield* session.click(target);
	yield* session.answered;
});
const inDialog = (target: Target) =>
	Locator.inside(HtmlLocator.role('dialog', { name: /view/ }), target);
const box = inDialog(HtmlLocator.role('checkbox', { name: /^For everybody/ }));

test.each([
	['a shared view shows a colleague 13 hours away the day of their own zone', true, RECEPTION],
	['a saved view follows its person into another zone', false, OFFICE]
])('%s', (_, isShared, reader) =>
	Effect.gen(function* () {
		const { client, views } = yield* openShop;
		const { commits } = yield* client.CreateSupplier({ id: 'mill', name: 'Mill', email: null });
		const sold = yield* Effect.forEach(
			[
				['Mug', '2027-01-04T09:00:00Z'],
				['Cap', '2027-01-04T11:00:00Z']
			] as const,
			([name, at]) =>
				client.CreateProduct({
					id: name,
					name,
					sku: name,
					price: 1,
					supplierId: 'mill',
					soldAt: Date.parse(at)
				})
		);
		const atLeast = [...commits, ...sold.flatMap(({ commits }) => commits)];
		yield* client.ProductCount({ search: '', filters: {} }, { atLeast });
		const opens = Effect.fn(function* (zone: string, person: string, url: string) {
			vi.stubEnv('TZ', zone);
			const store = yield* Effect.provide(
				KeyValueStore.KeyValueStore,
				Layer.fresh(KeyValueStore.layerMemory)
			);
			const session = yield* visit('', { url, person, views, measured: true, store });
			yield* session.answered;
			return session;
		});
		const berlin = yield* opens('Europe/Berlin', OFFICE, '/products?soldAt=today');
		expect(berlin.rows()).toHaveLength(2);
		yield* press(berlin, button('Save view'));
		if (isShared) yield* press(berlin, box);
		yield* berlin.type(inDialog(HtmlLocator.label('Name')), 'Sold today');
		yield* press(berlin, inDialog(button('Save view')));

		const kiritimati = yield* opens('Pacific/Kiritimati', reader, '/products');
		expect(kiritimati.rows()).toHaveLength(2);
		const [link] = kiritimati.root.all(HtmlLocator.role('link', { name: 'Sold today' }));
		const href = link && 'attrs' in link ? String(link.attrs?.['href']) : '';
		expect(href).toContain('soldAt=today');
		yield* Effect.andThen(kiritimati.follow(href), kiritimati.answered);
		expect(kiritimati.rows()).toEqual([expect.stringContaining('Cap')]);
	}).pipe(Effect.scoped, Effect.runPromise)
);

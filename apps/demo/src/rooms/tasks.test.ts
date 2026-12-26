import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test, vi } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { button, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';

vi.setConfig({ testTimeout: 60_000 });

test('a person walks the rooms, finds three, opens one and changes its capacity', () =>
	Effect.gen(function* () {
		const { set, manifest } = yield* generateFixtures(Date.UTC(2027, 0, 4, 12), 1000);
		const { R1, R2, R3, R5 } = manifest;
		const { url } = yield* startDemo(set);
		const session = yield* visit(url, { url: '/rooms' });
		const listed = () =>
			session.root
				.all(Locator.inside(Locator.tag('tbody'), HtmlLocator.role('link')))
				.map((link) => ('attrs' in link ? String(link.attrs?.['href']) : ''));
		const pages = (ids: readonly string[]) => ids.map((id) => `/rooms/${id}`);
		yield* session.answered;
		expect(R1.roomIds).toHaveLength(25);
		expect(listed()).toEqual(pages(R1.roomIds));
		yield* session.click(button('Go to next page'));
		yield* session.answered;
		expect(R2.roomIds).toHaveLength(10);
		expect(listed()).toEqual(pages(R2.roomIds));
		yield* session.type(HtmlLocator.label('Search rooms'), R3.term);
		yield* session.wait('300 millis');
		yield* session.answered;
		expect(R3.roomIds).toHaveLength(3);
		expect(listed().toSorted()).toEqual(pages(R3.roomIds).toSorted());
		yield* session.follow(`/rooms/${R5.roomId}`);
		yield* session.answered;
		yield* session.click(button('Edit'));
		yield* session.type(HtmlLocator.label('Capacity'), String(R5.capacity));
		yield* session.click(button('Save'));
		yield* session.answered;
		yield* session
			.expect(Locator.text(`Capacity ${R5.capacity - 2} →changed to ${R5.capacity}`))
			.toExist();
	}).pipe(Effect.scoped, Effect.runPromise));

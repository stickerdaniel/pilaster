import * as Effect from 'effect/Effect';
import { expect, test } from 'vitest';
import { button } from './testing/app.ts';
import { openForms } from './testing/forms.ts';

const DAY = 86_400_000;

test('a list filters by a time of its schema, and the address keeps the choice', () =>
	Effect.gen(function* () {
		const { client, visit } = yield* openForms;
		const now = Date.now();
		const loans = [
			['North', now + 3 * DAY],
			['South', now - 3 * DAY],
			['East', now - 20 * DAY],
			['West', null]
		] as const;
		const sent = yield* Effect.forEach(loans, ([museum, at]) =>
			client.CreateLoan({ id: museum.toLowerCase(), museum, due: at, exhibitId: null })
		);
		const atLeast = sent.flatMap(({ commits }) => commits);
		yield* client.LoanCount({ search: '', filters: {} }, { atLeast });
		const list = yield* visit('/loans');
		const museums = () => list.rows().map((row) => /^[A-Z][a-z]+/.exec(row)?.[0]);
		expect(museums()).toHaveLength(4);
		yield* list.pressButton('Due back: any');
		for (const [option, shown] of [
			['Upcoming', ['North']],
			['Past', ['East', 'South']],
			['Last 7 days', ['South']]
		] as const) {
			yield* list.pressButton(option);
			yield* list.expect(button(`Due back: ${option}`)).toExist();
			expect(museums()).toEqual(shown);
		}
		yield* list.pressButton('Last 7 days');
		expect(museums()).toHaveLength(4);
		const link = yield* visit('/loans?due=last+30+days');
		yield* link.expect(button('Due back: Last 30 days')).toExist();
		expect(link.rows()).toHaveLength(2);
		const filled = yield* visit('/loans?due=..');
		yield* filled.expect(button('Due back: has a value')).toExist();
		expect(filled.rows()).toHaveLength(3);
	}).pipe(Effect.scoped, Effect.runPromise));

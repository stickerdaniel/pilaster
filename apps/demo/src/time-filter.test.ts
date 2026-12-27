import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { expect, test } from 'vitest';
import { openForms } from './testing/forms.ts';

const DAY = 86_400_000;
const due = HtmlLocator.role('combobox', { name: 'Due back' });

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
		for (const [option, shown] of [
			['Upcoming', ['North']],
			['Past', ['East', 'South']],
			['Last 7 days', ['South']],
			['Due back: any', ['East', 'North', 'South', 'West']]
		] as const) {
			yield* list.click(due);
			yield* list.click(HtmlLocator.role('option', { name: option }));
			yield* list.expect(due).toHaveText(option);
			yield* list.answered;
			expect(museums()).toEqual(shown);
		}
		const link = yield* visit('/loans?due=last+30+days');
		yield* link.expect(due).toHaveText('Last 30 days');
		expect(link.rows()).toHaveLength(2);
	}).pipe(Effect.scoped, Effect.runPromise));

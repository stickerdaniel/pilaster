import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { Locator } from 'effect/ui/testing';
import { describe, expect, test } from 'vitest';
import { button, visit } from './testing/app.ts';
import { within } from './testing/forms.ts';
import { openSchool } from './testing/school.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const toast = Locator.and(
	Locator.attr('data-slot', 'toast'),
	Locator.not(Locator.attr('data-ending-style'))
);
const undo = Locator.inside(toast, button('Undo'));

const start = Effect.fn(function* (url: string) {
	const { client, views } = yield* openSchool;
	const page = yield* visit('', { url, views, person: '1', measured: true });
	yield* page.answered;
	const press = (at: Locator.Locator) => Effect.andThen(page.click(at), page.answered);
	return { client, press, page };
});

describe.each([
	['choir', 'in the house', true],
	['swim', 'at the lake', false]
] as const)('the action that makes %s, a trip %s, a lesson', (id, _, hasUndo) => {
	test(hasUndo ? 'offers its opposite' : 'offers no way back that would lose the place', () =>
		run(
			Effect.gen(function* () {
				const { client, press, page } = yield* start(`/outings/${id}`);
				yield* press(button('Make it a lesson'));
				yield* press(within(button('Make it a lesson')));
				yield* page.expect(toast).toHaveText(/made a lesson/);
				expect(yield* client.OutingDetails({ id })).toMatchObject({
					record: { kind: 'lesson', place: 'house' }
				});
				const offered = page.expect(undo);
				yield* hasUndo ? offered.toExist() : offered.toBeAbsent();
			})
		)
	);
});

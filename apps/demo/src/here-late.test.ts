import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test, vi } from 'vitest';
import { PanelSource } from '#repo/core/internal';
import { generateFixtures } from './fixtures.ts';
import { DemoSources, pagesWith } from './pages.ts';
import { visit } from './testing/app.ts';
import { startDemo } from './testing/server.ts';

const code = vi.hoisted(() => ({ isLost: true }));
vi.mock('../../../packages/ui/src/late-here.ts', async (load) => {
	if (code.isLost) throw new Error('The network is gone');
	return load();
});

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };
const repair = set.repairs.find(({ archived }) => !archived) as (typeof set.repairs)[number];
const [ADA, BEN] = ['1', '2'];
const ben = set.persons.find(({ id }) => id === BEN)?.name ?? '';

test('a panel without actions on many records names who edits once the code of the line has come', () =>
	Effect.runPromise(
		Effect.scoped(
			Effect.gen(function* () {
				const { url, clientOf } = yield* startDemo(few);
				const alone = Layer.effect(
					PanelSource,
					Effect.map(PanelSource, (source) => ({ ...source, runs: undefined }))
				).pipe(Layer.provideMerge(DemoSources));
				const client = yield* clientOf(BEN);
				const here = { _tag: 'Edits' as const, tab: 'one', resource: 'Repairs', id: repair.id };
				yield* client.PilasterPulse({ desk: null, here: { ...here, hidden: false } });
				const session = yield* visit(url, {
					person: ADA,
					url: `/repairs/${repair.id}`,
					views: pagesWith({}, alone as typeof DemoSources)
				});
				const line = () => session.root.all(HtmlLocator.role('status')).map(Locator.textOf);
				yield* session.answered;
				yield* session.wait('5 seconds');
				yield* session.answered;
				expect(line().join('')).not.toContain('editing');
				code.isLost = false;
				yield* session.wait('30 seconds');
				yield* Effect.andThen(Effect.sleep('10 millis'), session.answered).pipe(
					Effect.repeat({ until: () => line().join('') !== '' }),
					Effect.timeoutOption('3 seconds')
				);
				expect(line()).toContain(`${ben} is editing`);
			})
		)
	));

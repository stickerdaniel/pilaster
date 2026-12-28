import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { pagesWith } from '../pages.ts';
import { Records } from '../records.ts';
import { visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { RepairRecord, Repairs } from './Repairs.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));

test('a lens that lists a formatted text shows it without marks from the first look', () =>
	Effect.runPromise(
		Effect.scoped(
			Effect.gen(function* () {
				class Described extends Records.Lens('Described', {
					from: RepairRecord,
					where: () => ({}),
					list: ['title', 'description']
				}) {}
				Object.assign(Object.getPrototypeOf(Repairs), { lenses: [Described] });
				const { url } = yield* startDemo(set);
				const session = yield* visit(url, { url: '/described', views: pagesWith({}) });
				yield* session.answered;
				const [table] = session.root.all(HtmlLocator.role('table')).map(Locator.textOf);
				expect(table).toContain('Before the technician comes');
				expect(table).not.toContain('## ');
			})
		)
	));

import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { pagesOf, queriesOf } from '#repo/ui';
import { holds, MayOpenRooms } from './acting.ts';
import { personWith } from './ChoosePerson.ts';
import { button, visit } from './testing/app.ts';
import { readsWith, sourceOf } from './testing/street.ts';

const Harbor = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	country: Admin.Country()
});
const Ship = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	harborId: Schema.String.pipe(Admin.refersTo(() => Harbor))
});
const shared = { right: MayOpenRooms, reads: readsWith(MayOpenRooms), title: 'name' } as const;
class Harbors extends Admin.Resource('Harbors', {
	...shared,
	schema: Harbor,
	subtitle: 'country'
}) {}
class Ships extends Admin.Resource('Ships', {
	...shared,
	schema: Ship,
	list: ['name'],
	detail: ['name'],
	filters: ['harborId']
}) {}
class SeaAdmin extends Admin.Panel('SeaAdmin', {
	serves: { commands: [] },
	resources: [Ships, Harbors]
}) {}

test('the first filter of a tab has the second line in words, before any list has shown the field', () =>
	Effect.gen(function* () {
		const entries = [{ id: 'kiel', label: 'North Harbor', detail: 'DE' }];
		const views = pagesOf(SeaAdmin, {
			title: 'Sea',
			fieldTypes,
			sources: Layer.mergeAll(
				Layer.succeed(queriesOf(Ships).Source, {
					...sourceOf('Ships', [{ id: 'gull', name: 'Gull', harborId: 'kiel' }], []),
					choices: () => Effect.succeed({ entries, complete: true })
				}),
				Layer.succeed(queriesOf(Harbors).Source, sourceOf('Harbors', [], []))
			),
			person: personWith,
			holds,
			account: ({ name }) => ({ name, detail: '' })
		});
		const session = yield* visit('', { url: '/ships', views, measured: true });
		yield* session.answered;
		yield* session.click(button('All harbors'));
		yield* session.answered;
		expect(session.root.all(HtmlLocator.role('option')).map(Locator.textOf)).toEqual([
			'North HarborGermany'
		]);
	}).pipe(Effect.scoped, Effect.runPromise));

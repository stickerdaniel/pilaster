import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { pagesOf, queriesOf } from '#repo/ui';
import { holds, MayChangeRooms, MayOpenRooms } from '../acting.ts';
import { personWith } from '../ChoosePerson.ts';
import type { Person } from '../directory.ts';
import { visit } from './app.ts';
import { readsWith, sourceOf } from './street.ts';

const Street = Schema.Struct({ id: Schema.String, name: Schema.String });

const Thing = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	streetId: Schema.optionalKey(Schema.String.pipe(Admin.refersTo(() => Street)))
});

const open = { right: MayOpenRooms, reads: readsWith(MayOpenRooms), title: 'name' } as const;
const things = { ...open, schema: Thing };
const group = 'Along the road';

class Shops extends Admin.Resource('Shops', things) {}
class Trees extends Admin.Resource('Trees', { ...things, group }) {}
class Lamps extends Admin.Resource('Lamps', {
	...things,
	group,
	right: MayChangeRooms,
	reads: readsWith(MayChangeRooms)
}) {}
class Streets extends Admin.Resource('Streets', {
	...open,
	schema: Street,
	lists: [
		{ of: () => Trees, through: 'streetId' },
		{ of: () => Lamps, through: 'streetId' },
		{ of: () => Shops, through: 'streetId' }
	]
}) {}

class StreetAdmin extends Admin.Panel('StreetAdmin', {
	serves: { commands: [] },
	resources: [Streets, Shops, Trees, Lamps]
}) {}

type AccountOf = (person: Person) => {
	readonly name: string;
	readonly detail: string;
	readonly links?: ReadonlyArray<{ readonly title: string; readonly href: string }>;
};

export const openStreet = (
	person: string,
	streetOfOak: string | null = 'long',
	account: AccountOf = ({ name }) => ({ name, detail: '' }),
	footer?: string,
	options: Pick<NonNullable<Parameters<typeof visit>[1]>, 'store' | 'url'> = {}
) =>
	Effect.gen(function* () {
		const asked: string[] = [];
		const on = (name: string, streetId: string | null = 'long') => [
			{ id: name.toLowerCase(), name, ...(streetId !== null && { streetId }) }
		];
		const views = pagesOf(StreetAdmin, {
			title: 'Streets',
			fieldTypes,
			sources: Layer.mergeAll(
				Layer.succeed(
					queriesOf(Streets).Source,
					sourceOf('Streets', [{ id: 'long', name: 'Long Street' }], asked)
				),
				Layer.succeed(queriesOf(Shops).Source, sourceOf('Shops', on('Bakery'), asked)),
				Layer.succeed(queriesOf(Trees).Source, sourceOf('Trees', on('Oak', streetOfOak), asked)),
				Layer.succeed(queriesOf(Lamps).Source, sourceOf('Lamps', on('Lantern'), asked))
			),
			person: personWith,
			holds,
			account,
			...(footer !== undefined && { footer })
		});
		return {
			asked,
			session: yield* visit('', { url: '/streets/long', ...options, person, views })
		};
	});

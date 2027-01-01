import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core';
import { fieldTypes } from '#repo/fields';
import { pagesOf, queriesOf } from '#repo/ui';
import { holds, MayOpenRooms as right } from '../acting.ts';
import { personWith } from '../ChoosePerson.ts';
import { Records } from '../records.ts';
import { visit } from './app.ts';
import { sourceOf } from './street.ts';

const Languages = Admin.Languages({ en: 'English', de: 'German', fr: 'French' });
const Named = { id: Schema.String, name: Schema.String };

const Show = Schema.Struct({
	...Named,
	scenes: Admin.Parts(Schema.Struct({ id: Schema.String, text: Languages.text(Schema.String) }), {
		title: 'text'
	})
});
class ShowRecord extends Records.Aggregate('Show', {
	schema: Show,
	right
}) {}
class Shows extends Records.Resource('Shows', { from: ShowRecord, right, title: 'name' }) {}

const Play = Schema.Struct({ ...Named, slogan: Languages.text(Schema.String) });
class PlayRecord extends Records.Aggregate('Play', {
	schema: Play,
	right
}) {}
class Plays extends Records.Resource('Plays', { from: PlayRecord, right, title: 'name' }) {}

const Poster = Schema.Struct({
	...Named,
	playId: Schema.String.pipe(Admin.refersTo(() => PlayRecord.schema)),
	slogan: Languages.text(Schema.String)
});
class PosterRecord extends Records.Aggregate('Poster', {
	schema: Poster,
	right,
	derives: { slogan: 'playId.slogan' }
}) {}
class Posters extends Records.Resource('Posters', { from: PosterRecord, right, title: 'name' }) {}

const resources = Records.all(Shows, Plays, Posters);
class TheatreModel extends Domain.Model('TheatreModel', resources) {}
class TheatreApi extends Domain.Api('TheatreApi', { model: TheatreModel }) {}
class Theatre extends Admin.Panel('Theatre', {
	serves: TheatreApi,
	resources: [Shows, Plays, Posters]
}) {}

export const openTheatre = (url: string) => {
	const source = (name: string) =>
		({
			...sourceOf(name, [], []),
			available: Effect.succeed({ Create: { _tag: 'Open' } })
		}) as never;
	const views = pagesOf(Theatre, {
		title: 'Theatre',
		fieldTypes,
		sources: Layer.mergeAll(
			Layer.succeed(queriesOf(Shows).Source, source('Shows')),
			Layer.succeed(queriesOf(Plays).Source, source('Plays')),
			Layer.succeed(queriesOf(Posters).Source, source('Posters'))
		),
		person: personWith,
		holds,
		account: ({ name }) => ({ name, detail: '' })
	});
	return visit('', { url, views });
};

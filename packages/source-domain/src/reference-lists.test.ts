import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as Tracer from 'effect/Tracer';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { RecordMissing, RecordUnfit, ReferenceRefused, snapshotOf } from './index.ts';
import { RecordStore } from './store.ts';
import {
	carry,
	guards,
	Hang,
	openGallery,
	Picture,
	Pictures,
	Records,
	TAGS
} from './testing/gallery.ts';
import { startPostgres } from './testing/postgres.ts';
import { receiptsOf } from './testing/receipts.ts';

const scope = Scope.makeUnsafe();
const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.provideService(effect, Scope.Scope, scope));

let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await run(startPostgres);
}, 120_000);
afterAll(() => run(Scope.close(scope, Exit.void)));

const STORES = {
	memory: Effect.succeed(RecordStore.layerMemory),
	Postgres: Effect.suspend(() => Effect.map(postgres.emptyDatabase, ({ store }) => store))
};

const PRESENT = { not: null } as const;
const NONE = { added: [], removed: [] };
const sunset = { id: 'sunset', name: 'Sunset', tagIds: ['red', 'stolen', 'old'], moodIds: null };
const listing = { sort: { by: 'name', descending: false }, take: 50, after: null } as const;
const refused = (...ids: readonly string[]) => ({
	_tag: 'ReferenceRefused',
	chosen: ids.map((id) => ({ field: 'tagIds', id }))
});

describe.each(Object.entries(STORES))('in %s', (_, store) => {
	const hung = Effect.gen(function* () {
		const gallery = yield* openGallery(yield* store);
		yield* gallery.stockTags(TAGS);
		const { commits } = yield* gallery.ada.CreatePicture(sunset);
		yield* gallery.shown(gallery.ada, 'sunset', commits);
		const change = (client: typeof gallery.ada, tagIds: Partial<Admin.ListChange>, revision = 1) =>
			client.UpdatePicture({ id: 'sunset', revision, changes: { tagIds: { ...NONE, ...tagIds } } });
		return { ...gallery, change };
	});

	test('a person sees each tag that they may see by name, and learns nothing of the others', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, lin, shown, change } = yield* hung;
				const { commits } = yield* change(ada, { added: ['forged'], removed: ['red'] });
				const whole = yield* shown(ada, 'sunset', commits);
				expect(whole.record.tagIds).toEqual(['stolen', 'old', 'forged']);
				expect(whole.history[0]?.changes).toEqual([
					{ field: 'tagIds', before: ['Old', 'Red', 'Stolen'], after: ['Forged', 'Old', 'Stolen'] }
				]);
				const part = yield* shown(gil, 'sunset');
				expect(part.record.tagIds).toEqual(['old']);
				expect(Admin.namesIn(part.labels.tagIds)).toEqual(new Map([['old', 'Old']]));
				expect(part.history[0]?.changes).toEqual([
					{ field: 'tagIds', before: ['Old', 'Red'], after: ['Old'] }
				]);
				const page = yield* gil.PicturePage({ search: '', filters: {}, ...listing });
				const choices = yield* gil.PictureChoices({ field: 'tagIds', search: '' });
				expect(JSON.stringify([part, page, choices])).not.toMatch(/stolen|forged/i);
				expect((yield* shown(lin, 'sunset')).record.tagIds).toEqual([]);
				expect(JSON.stringify(yield* shown(lin, 'sunset'))).not.toMatch(/stolen|forged|red|old/i);
			})
		));

	test('a note that reads a list of references is left out for everybody, and any other stays', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, shown } = yield* hung;
				const saved = [
					yield* ada.CreatePicture({
						...sunset,
						id: 'portrait',
						name: 'Portrait',
						moodIds: ['stolen']
					}),
					yield* ada.CreatePicture({ ...sunset, id: 'study', name: 'Study' })
				];
				yield* shown(
					ada,
					'study',
					saved.flatMap(({ commits }) => commits)
				);
				for (const client of [ada, gil]) {
					const { entries } = yield* client.WallChoices({ field: 'pictureId', search: '' });
					expect(entries).toEqual([
						{ id: 'portrait', label: 'Portrait' },
						{ id: 'study', label: 'Study', note: 'a study' },
						{ id: 'sunset', label: 'Sunset' }
					]);
				}
			})
		));

	test('a change of hidden tags alone names no field in the history', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, shown, change } = yield* hung;
				const { commits } = yield* change(ada, { added: ['forged'], removed: ['stolen'] });
				expect((yield* shown(ada, 'sunset', commits)).history[0]?.changes).toHaveLength(1);
				expect((yield* shown(gil, 'sunset')).history[0]).toMatchObject({
					person: 'Ada',
					changes: []
				});
			})
		));

	test('a save keeps the tags that the person may not see', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, shown, change } = yield* hung;
				const { commits } = yield* change(gil, { added: ['blue'], removed: ['red', 'old'] });
				expect((yield* shown(ada, 'sunset', commits)).record.tagIds).toEqual(['stolen', 'blue']);
				expect((yield* shown(gil, 'sunset')).record.tagIds).toEqual(['blue']);
			})
		));

	test('a restored record has its list again, with the tags that the person may not see', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, shown } = yield* hung;
				yield* gil.ArchivePicture({ id: 'sunset' });
				const { commits } = yield* gil.RestorePicture({ id: 'sunset' });
				expect((yield* shown(ada, 'sunset', commits)).record).toMatchObject({
					...sunset,
					revision: 3
				});
			})
		));

	test('an archived tag keeps its record archived, and only a person who sees the tag gets its name', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, hal } = yield* hung;
				yield* ada.ArchivePicture({ id: 'sunset' });
				yield* ada.ArchiveTag({ id: 'stolen' });
				const restore = (client: typeof ada) =>
					Effect.map(Effect.flip(client.RestorePicture({ id: 'sunset' })), (refusal) =>
						JSON.parse(JSON.stringify(refusal))
					);
				expect(yield* restore(ada)).toMatchObject(refused('stolen'));
				expect(yield* restore(gil)).toEqual(refused(''));
				expect(yield* restore(hal)).toEqual({
					_tag: 'ReferenceRefused',
					chosen: [{ field: '', id: '' }]
				});
			})
		));

	test('a record stays archived when one of its tags is gone', () =>
		run(
			Effect.gen(function* () {
				const { ada, context } = yield* hung;
				const pictures = yield* Effect.provideContext(Pictures.from, context);
				const record = { ...sunset, id: 'lost', tagIds: ['red', 'nowhere'], revision: 1 };
				const event = new Pictures.from.Archived({
					record: { ...record, archived: true },
					by: { id: 'ada', name: 'Ada' }
				});
				yield* pictures.import('lost', [event], { commandId: 'lost' });
				expect(yield* Effect.flip(ada.RestorePicture({ id: 'lost' }))).toMatchObject({
					_tag: 'ReferenceRefused',
					chosen: [{ field: 'tagIds', id: '', isGone: true }]
				});
			})
		));

	test('a guessed tag is answered the same, whether the record has it or not', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, shown, change } = yield* hung;
				yield* ada.UpdateTag({ id: 'forged', revision: 1, changes: { name: 'Copied' } });
				for (const id of ['stolen', 'forged', 'nowhere'])
					for (const guess of [
						{ added: ['blue', id] },
						{ removed: ['red', id] },
						{ added: [id], removed: [id] }
					]) {
						expect(yield* Effect.flip(change(gil, guess))).toMatchObject(refused(id));
						expect(
							yield* Effect.flip(gil.HangPicture({ id: 'sunset', tagIds: { ...NONE, ...guess } }))
						).toMatchObject(refused(id));
					}
				const { commits } = yield* change(ada, { added: ['blue'] });
				for (const id of ['stolen', 'forged'])
					expect(yield* Effect.flip(change(gil, { added: [id] }))).toMatchObject(refused(id));
				expect((yield* shown(ada, 'sunset', commits)).record.tagIds).toEqual([
					'red',
					'stolen',
					'old',
					'blue'
				]);
			})
		));

	test('a person who may not change or see the list learns nothing of it', () =>
		run(
			Effect.gen(function* () {
				const { ada, rob, hal, shown, change } = yield* hung;
				yield* ada.ArchiveTag({ id: 'old' });
				yield* ada.ArchiveTag({ id: 'blue' });
				const closed = { _tag: 'FieldClosed', field: 'tagIds' };
				for (const person of [rob, hal])
					for (const id of ['red', 'old', 'blue', 'stolen', 'forged', 'nowhere'])
						for (const guess of [{ added: [id] }, { removed: [id] }]) {
							const tagIds = { ...NONE, ...guess };
							expect(yield* Effect.flip(change(person, guess))).toMatchObject(closed);
							expect(
								yield* Effect.flip(person.HangPicture({ id: 'sunset', tagIds }))
							).toMatchObject(closed);
						}
				expect((yield* shown(rob, 'sunset')).record.tagIds).toEqual(['red', 'old']);
				const page = yield* hal.PicturePage({ search: '', filters: {}, ...listing });
				expect(JSON.stringify([page, yield* shown(hal, 'sunset')])).not.toMatch(/red|old|stolen/i);
			})
		));

	test('an archived tag stays where it is, leaves with a save, and cannot be added', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, shown, change } = yield* hung;
				yield* ada.ArchiveTag({ id: 'old' });
				yield* change(gil, { added: ['blue'] });
				const kept = yield* change(ada, { added: ['old'], removed: ['red'] }, 2);
				expect((yield* shown(gil, 'sunset', kept.commits)).record.tagIds).toEqual(['old', 'blue']);
				expect(Admin.namesIn((yield* shown(gil, 'sunset')).labels.tagIds).get('old')).toBe('Old');
				yield* change(gil, { removed: ['old'] }, 3);
				expect((yield* change(ada, { removed: ['old'] }, 3)).reply).toEqual({
					record: null,
					changed: []
				});
				for (const tagIds of [
					{ added: ['red', 'old'], removed: [] },
					{ added: ['old'], removed: ['old'] }
				]) {
					expect(yield* Effect.flip(change(gil, tagIds, 4))).toMatchObject(refused('old'));
					expect(yield* Effect.flip(gil.HangPicture({ id: 'sunset', tagIds }))).toMatchObject(
						refused('old')
					);
				}
				const next = { ...sunset, id: 'sunrise', tagIds: ['red', 'old', 'nowhere'] };
				expect(yield* Effect.flip(ada.CreatePicture(next))).toMatchObject(
					refused('old', 'nowhere')
				);
			})
		));

	test('a tag that is sent twice is stored once', () =>
		run(
			Effect.gen(function* () {
				const { ada, shown, change } = yield* hung;
				yield* ada.CreatePicture({ ...sunset, id: 'twice', tagIds: ['red', 'red', 'blue'] });
				const { commits } = yield* change(ada, { added: ['blue', 'blue', 'red'] });
				expect((yield* shown(ada, 'sunset', commits)).record.tagIds).toEqual([
					'red',
					'stolen',
					'old',
					'blue'
				]);
				expect((yield* shown(ada, 'twice', commits)).record.tagIds).toEqual(['red', 'blue']);
			})
		));

	test('a list takes 50 tags, or the fewer of its schema, and no more', () =>
		run(
			Effect.gen(function* () {
				const { ada, stockTags, change, shown } = yield* hung;
				const many = Array.from({ length: 60 }, (_, at) => `tag-${at}`);
				yield* stockTags(many.map((id) => ({ id, name: id, secret: false })));
				const { commits } = yield* change(ada, { added: many.slice(0, 47) });
				expect((yield* shown(ada, 'sunset', commits)).record.tagIds).toHaveLength(50);
				const tooMany = (field: string, most: number) => ({
					_tag: 'RecordUnfit',
					problems: [
						{
							fields: [field],
							text: `This list holds at most ${most}, with those that you may not see.`
						}
					]
				});
				expect(yield* Effect.flip(change(ada, { added: ['blue'] }, 2))).toMatchObject(
					tooMany('tagIds', 50)
				);
				const hang = { id: 'sunset', tagIds: { ...NONE, added: ['blue'] } };
				expect(yield* Effect.flip(ada.HangPicture(hang))).toMatchObject(tooMany('tagIds', 50));
				expect(
					yield* Effect.flip(ada.CreatePicture({ ...sunset, id: 'next', tagIds: many }))
				).toMatchObject(tooMany('tagIds', 50));
				const moods = { ...NONE, added: ['red', 'blue', 'old', 'stolen'] };
				expect(
					yield* Effect.flip(
						ada.UpdatePicture({ id: 'sunset', revision: 2, changes: { moodIds: moods } })
					)
				).toMatchObject(tooMany('moodIds', 3));
			})
		));

	test('of two people who change one list the second is told who was first, and no id', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, change } = yield* hung;
				yield* change(ada, { added: ['forged'] });
				const conflict = yield* Effect.flip(change(gil, { added: ['blue'] }));
				expect(conflict).toMatchObject({
					_tag: 'ChangedMeanwhile',
					record: { name: 'Sunset', revision: 2 },
					changes: [{ field: 'tagIds', by: 'Ada', revision: 2 }]
				});
				expect(JSON.stringify(conflict)).not.toMatch(/stolen|forged/);
			})
		));

	test('an own command and its run on many records check each new tag', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, shown, all } = yield* hung;
				const { commits } = yield* ada.CreatePicture({ ...sunset, id: 'b', tagIds: ['blue'] });
				yield* shown(ada, 'b', commits);
				const send = { id: 'sunset', tagIds: { added: ['blue'], removed: ['red'] } };
				expect(
					yield* Effect.flip(gil.HangPicture({ ...send, alsoIds: ['blue', 'forged'] }))
				).toMatchObject({ chosen: [{ field: 'alsoIds', id: 'forged' }] });
				const sent = yield* gil.HangPicture({ ...send, alsoIds: ['blue'] });
				expect((yield* shown(ada, 'sunset', sent.commits)).record.tagIds).toEqual([
					'stolen',
					'old',
					'blue'
				]);

				const start = (id: string, added: readonly string[]) =>
					gil.HangPictureOnMany({
						id,
						chosen: { ids: ['sunset', 'b'] },
						tagIds: { added, removed: [] }
					});
				const ended = (id: string) =>
					gil
						.PilasterRunAnswer({ id })
						.pipe(
							Effect.repeat({ until: ({ stands }) => stands._tag === 'Ended' }),
							Effect.timeout('30 seconds')
						);
				yield* start('good', ['red']);
				yield* ended('good');
				yield* start('bad', ['old', 'forged']);
				expect(JSON.stringify(yield* ended('bad'))).toContain('ReferenceRefused');
				yield* Effect.repeat(ada.PictureCount({ ...all, filters: { tagIds: ['red'] } }), {
					until: (count) => count === 2
				}).pipe(Effect.timeout('10 seconds'));
				expect((yield* shown(ada, 'sunset')).record.tagIds).toEqual([
					'stolen',
					'old',
					'blue',
					'red'
				]);
				expect((yield* shown(ada, 'b')).record.tagIds).toEqual(['blue', 'red']);
			})
		));

	const sorted = Effect.gen(function* () {
		const gallery = yield* hung;
		const { ada, shown } = gallery;
		const saved = [
			yield* ada.CreatePicture({ ...sunset, id: 'a', name: 'A', tagIds: [], moodIds: ['red'] }),
			yield* ada.CreatePicture({ ...sunset, id: 'z', name: 'Z', tagIds: ['stolen'] })
		];
		yield* shown(
			ada,
			'z',
			saved.flatMap(({ commits }) => commits)
		);
		const found = (
			client: typeof ada,
			tagIds: ReadonlyArray<string | null | typeof PRESENT>,
			search = ''
		) =>
			Effect.map(
				client.PicturePage({
					search,
					filters: tagIds.length > 0 ? { tagIds } : {},
					...listing
				}),
				({ entries }) => entries.map(({ record }) => record.id)
			);
		return { ...gallery, found };
	});

	test('a filter and a search find a tag only for a person who may see it', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, lin, found } = yield* sorted;
				expect(yield* found(ada, ['stolen'])).toEqual(['sunset', 'z']);
				expect(yield* found(ada, ['old', null])).toEqual(['a', 'sunset']);
				expect(yield* found(gil, ['stolen'])).toEqual([]);
				expect(yield* found(gil, ['stolen', 'red'])).toEqual(['sunset']);
				expect(yield* found(gil, [null])).toEqual(['a', 'z']);
				expect(yield* found(lin, ['red'])).toEqual([]);
				expect(yield* found(lin, [null])).toEqual(['a', 'sunset', 'z']);
				expect(yield* found(ada, [], 'stole')).toEqual(['sunset', 'z']);
				expect(yield* found(gil, [], 'stole')).toEqual([]);
				expect(yield* gil.PictureCount({ search: '', filters: { tagIds: ['stolen'] } })).toBe(0);
			})
		));

	test('"has a value" finds a record only for a person who sees one of its tags', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil, found } = yield* sorted;
				expect(yield* found(ada, [PRESENT])).toEqual(['sunset', 'z']);
				expect(yield* found(gil, [PRESENT])).toEqual(['sunset']);
				expect(yield* found(gil, [PRESENT, 'stolen'])).toEqual(['sunset']);
				expect(yield* found(gil, [PRESENT, null])).toEqual(['a', 'sunset', 'z']);
				const moods = { search: '', filters: { moodIds: [PRESENT] } };
				expect([yield* ada.PictureCount(moods), yield* gil.PictureCount(moods)]).toEqual([1, 1]);
			})
		));

	test('a person without the right to the tags finds no record that has one', () =>
		run(
			Effect.gen(function* () {
				const { lin, found } = yield* sorted;
				expect(yield* found(lin, [PRESENT])).toEqual([]);
				expect(yield* found(lin, [PRESENT, 'red'])).toEqual([]);
				expect(yield* found(lin, [null])).toEqual(['a', 'sunset', 'z']);
			})
		));
});

test('a list of 20 pictures asks Postgres as often as a list of five', () =>
	run(
		Effect.gen(function* () {
			const { ada, stockTags, shown } = yield* openGallery(yield* STORES.Postgres);
			yield* stockTags(TAGS);
			const many = Array.from({ length: 20 }, (_, at) => `picture-${at}`);
			const sent = yield* Effect.forEach(many, (id) =>
				ada.CreatePicture({ ...sunset, id, name: id })
			);
			yield* shown(
				ada,
				'picture-19',
				sent.flatMap(({ commits }) => commits)
			);
			const asked = Effect.fn(function* (take: 5 | 25) {
				let spans = 0;
				const span = (options: ConstructorParameters<typeof Tracer.NativeSpan>[0]) => {
					spans += 1;
					return new Tracer.NativeSpan(options);
				};
				const { entries } = yield* ada
					.PicturePage({ search: '', filters: {}, ...listing, take })
					.pipe(Effect.withTracer(Tracer.make({ span })));
				return { spans, rows: entries.length };
			});
			yield* asked(5);
			const few = yield* asked(5);
			expect(few.spans).toBeGreaterThan(0);
			expect(yield* asked(25)).toEqual({ spans: few.spans, rows: 20 });
		})
	));

const Label = Schema.Struct({ id: Schema.String, name: Schema.String });
class LabelRecord extends Records.Aggregate('Label', { schema: Label, right: Hang.right }) {}

const libraryWith = (labelIds: Schema.Codec<readonly string[]>, version: number) => {
	const Book = Schema.Struct({ ...Label.fields, labelIds });
	class BookRecord extends Records.Aggregate('Book', {
		schema: Book,
		right: Hang.right
	}) {}
	const { right } = Hang;
	class Books extends Records.Resource('Books', {
		from: BookRecord,
		right,
		title: 'name',
		filters: ['labelIds'],
		sorts: ['name'],
		version
	}) {}
	class Labels extends Records.Resource('Labels', {
		from: LabelRecord,
		right,
		title: 'name',
		version
	}) {}
	const resources = Records.all(Books, Labels);
	class Library extends Domain.Model('Library', resources) {}
	class LibraryApi extends Domain.Api('LibraryApi', { model: Library }) {}
	return {
		LibraryApi,
		live: resources.guards.pipe(Layer.provideMerge(Library.layer(resources.layer)))
	};
};

test('a list that held more words than it takes references keeps its record in use', () =>
	run(
		Effect.gen(function* () {
			const host = Layer.succeedContext(yield* Layer.build(Domain.InMemory));
			const store = Layer.succeedContext(yield* Layer.build(RecordStore.layerMemory));
			const open = ({ LibraryApi, live }: ReturnType<typeof libraryWith>) =>
				Effect.flatMap(
					Layer.build(live.pipe(Layer.provide([host, store]), Layer.provideMerge(guards))),
					(context) =>
						LibraryApi.clientInProcess.pipe(
							Effect.provide(carry('ada')),
							Effect.provideContext(context)
						)
				);
			const words = Array.from({ length: 60 }, (_, at) => `word-${at}`);
			yield* Effect.gen(function* () {
				const before = yield* open(libraryWith(Admin.Tags({ most: 60 }), 0));
				yield* before.CreateBook({ id: 'atlas', name: 'Atlas', labelIds: words });
			}).pipe(Effect.scoped);

			const references = Schema.Array(Schema.String.pipe(Admin.refersTo(() => LabelRecord.schema)));
			const after = yield* open(libraryWith(references, 1));
			yield* after.CreateLabel({ id: 'red', name: 'Red' });
			const change = (revision: number, changes: object) =>
				after.UpdateBook({ id: 'atlas', revision, changes });
			expect((yield* change(1, { name: 'World' })).reply.record).toMatchObject({ revision: 2 });
			expect(
				yield* Effect.flip(change(2, { labelIds: { ...NONE, added: ['red'] } }))
			).toMatchObject({ _tag: 'RecordUnfit' });

			const atLeast = receiptsOf(
				yield* Effect.all([
					after.CreateBook({ id: 'blank', name: 'Blank', labelIds: [] }),
					after.CreateBook({ id: 'novel', name: 'Novel', labelIds: ['red'] })
				])
			);
			const page = yield* after.BookPage(
				{ search: '', filters: { labelIds: [null] as never }, ...listing },
				{ atLeast }
			);
			expect(page.entries.map(({ record }) => record.id)).toEqual(['blank']);
		})
	));

test('a form sends only what a person added and removed', () => {
	const typed = { tagIds: ['red', 'blue'] };
	const sent = (record: { readonly tagIds: readonly string[] }) =>
		Admin.inputOf(Hang, { record: record as never, typed, newId: 'none' });
	expect(sent({ ...sunset, tagIds: ['red', 'old'] })).toMatchObject({
		success: { id: 'sunset', tagIds: { added: ['blue'], removed: ['old'] } }
	});
});

test('a resource by hand is refused when a command takes the whole list', () => {
	class PictureSet extends Domain.Event('PictureSet', snapshotOf(Picture)) {}
	class SetPicture extends Domain.Command('SetPicture', {
		middleware: [Hang.right],
		input: Picture.fields,
		events: [PictureSet]
	}) {}
	const from = Records.ByHand({
		schema: Picture,
		aggregate: Domain.Aggregate('Wall', {
			id: Schema.String,
			state: Schema.Null,
			initial: null,
			events: [PictureSet],
			evolve: { PictureSet: () => null }
		}),
		record: ({ record }) => record
	});
	const set = { command: SetPicture, right: Hang.right };
	const edit = Admin.Action('SetPicture', {
		...set,
		on: Picture,
		title: 'Edit',
		given: { id: 'id' }
	});
	const add = Admin.Action('SetPicture', { ...set, title: 'Add' });
	const declare = (options: object) => () =>
		Records.Resource('Walls', { from, right: Hang.right, title: 'name', ...options });
	const text =
		'SetPicture takes tagIds as a whole list, so a save would drop each record that the person may not see. Make the input with Admin.changesOf, or give it another name';
	expect(declare({ update: edit })).toThrow(text);
	expect(declare({ actions: [edit] })).toThrow(text);
	expect(declare({ create: edit })).not.toThrow();
	expect(declare({ actions: [add] })).not.toThrow();
});

test('a declaration that could drop or betray a hidden tag is refused with the way out', () => {
	const declare = (tagIds: Schema.Constraint) => () =>
		Records.Aggregate('Wall', {
			schema: Schema.Struct({ id: Schema.String, tagIds: tagIds as typeof Picture.fields.tagIds }),
			right: Hang.right
		});
	const list = Schema.Array(Schema.String.pipe(Admin.refersTo(() => Picture)));
	const text =
		'The field tagIds holds a list of references, and a person sees only those that they may see. So the list has to accept no record at all, and at most 50. Leave a minimum out, and give Schema.isMaxLength no higher number';
	expect(declare(list.check(Schema.isMinLength(1)))).toThrow(text);
	expect(declare(list.check(Schema.isMaxLength(51)))).toThrow(text);
	expect(declare(list.check(Schema.isMaxLength(50)))).not.toThrow();
});

test('an own command that could drop or overfill a list is refused with the way out', () => {
	const tags = Picture.fields.tagIds;
	class Shown extends Domain.Event('Shown', snapshotOf(Picture)) {}
	const aggregate = Records.Aggregate as (name: string, setup: object) => unknown;
	const declare = (input: Schema.Struct.Fields, rejects: readonly unknown[]) => () =>
		aggregate('Wall', {
			schema: Picture,
			right: Hang.right,
			commands: [
				Domain.Command('Show', {
					middleware: [Hang.right],
					input: { id: Schema.String, ...input },
					events: [Shown],
					rejects: [RecordMissing, ReferenceRefused, ...rejects] as never
				})
			],
			decide: { Show: () => ({}) }
		});
	const changes = Admin.changesOf({ tagIds: tags });
	expect(declare({ tagIds: tags }, [RecordUnfit])).toThrow(
		'Show takes tagIds as a whole list, so a save would drop each record that the person may not see. Make the input with Admin.changesOf, or give it another name'
	);
	expect(declare(changes, [])).toThrow(
		'Show takes tagIds, a list of references, so it needs the rejection RecordUnfit for a list that is too long'
	);
	expect(declare({ ...changes, alsoIds: tags }, [RecordUnfit])).not.toThrow();
});

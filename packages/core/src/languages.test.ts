import * as Effect from 'effect/Effect';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from './internal.ts';
import { command, MayEnter, reads } from './testing/loans.ts';

const Languages = Admin.Languages({ en: 'English', de: 'German' });
const Title = Schema.String.check(Schema.isMaxLength(40));
const NeededTitle = Title.check(Schema.isNonEmpty());
const LongTitle = Schema.String.check(Schema.isMaxLength(60));
const Text = Schema.String.annotate({ title: 'About it', admin: { kind: 'markdown' } });

const Tool = Schema.Struct({
	id: Schema.String,
	title: Languages.text(Title, { en: NeededTitle, de: LongTitle }),
	about: Languages.text(Text)
});

const changes = Schema.Struct(
	Admin.changesOf({ title: Tool.fields.title, about: Tool.fields.about })
);
const Change = Admin.Action('Change', {
	command: command('ChangeTool', { toolId: Schema.String, changes }),
	right: MayEnter,
	on: Tool,
	title: 'Change tool',
	given: { toolId: 'id' }
});

const panelOf = (fields: Schema.Struct.Fields) => {
	const schema = Schema.Struct({ ...Tool.fields, ...fields }) as unknown as typeof Tool;
	const Tools = Admin.Resource('Tools', { schema, right: MayEnter, reads, title: 'title' });
	return Admin.Panel('Tools', { serves: { commands: [] }, resources: [Tools] });
};

test('one line declares a text in each language, with its own length and its own need', () => {
	const inputs = Admin.inputsOf(Change, Tool).flatMap(({ texts }) => texts);
	expect(
		inputs.map(({ id, title, kind, language, maxLength, optional }) => [
			id,
			title,
			kind,
			language?.name,
			maxLength,
			optional
		])
	).toEqual([
		['title.en', 'Title', 'text', 'English', 40, false],
		['title.de', 'Title', 'text', 'German', 60, true],
		['about.en', 'About it', 'markdown', 'English', undefined, true],
		['about.de', 'About it', 'markdown', 'German', undefined, true]
	]);
});

test('a record from before a language was added has no text in it', () => {
	const Wider = Admin.Languages({ en: 'English', de: 'German', fr: 'French' });
	const wider = Schema.Struct({ title: Wider.text(Title, { en: NeededTitle }) });
	expect(Schema.decodeUnknownSync(wider)({ title: { en: 'Saw', de: 'Säge' } })).toEqual({
		title: { en: 'Saw', de: 'Säge', fr: '' }
	});
});

test('a text with a start of its own has this start in each language', () => {
	const Named = Title.pipe(Schema.withDecodingDefaultKey(Effect.succeed('Untitled')));
	const named = Schema.Struct({ title: Languages.text(Named) });
	expect(Schema.decodeUnknownSync(named)({ title: { en: 'Saw' } })).toEqual({
		title: { en: 'Saw', de: 'Untitled' }
	});
});

test('a change of one language is sent alone, and a refusal names its input', () => {
	const send = (typed: object) =>
		Admin.inputOf(Change, {
			record: { id: '1', title: { en: 'Saw', de: 'Säge' }, about: { en: '', de: '' } },
			typed,
			newId: 'n1'
		});
	expect(Result.getOrThrow(send({ title: { de: 'Handsäge' } }))).toEqual({
		toolId: '1',
		changes: { title: { de: 'Handsäge' } }
	});
	const refused = send({ title: { en: '', de: 'x'.repeat(61) } });
	expect(
		Result.isFailure(refused) &&
			Admin.refusedInputs(Change, refused.failure).map(({ input }) => input)
	).toEqual(['title.en', 'title.de']);
});

test('a refusal that names a field names it in every language, and one that names a text only this', () => {
	const at = (names: ReadonlyArray<'title' | 'title.de'>) => {
		class Taken extends Schema.TaggedError<Taken>()('Taken', {}) {}
		const refusing = Object.assign(command('RenameTool', { toolId: Schema.String, changes }), {
			rejects: [Taken] as const
		});
		const Rename = Admin.Action('Rename', {
			command: refusing,
			right: MayEnter,
			on: Tool,
			title: 'Rename',
			given: { toolId: 'id' },
			refusals: { Taken: { at: names, text: () => 'Taken.' } }
		});
		return Admin.refusalText(Rename, { _tag: 'Taken' }).at;
	};
	expect(at(['title'])).toEqual(['title.en', 'title.de']);
	expect(at(['title.de'])).toEqual(['title.de']);
});

test.each([
	[
		'a language that the admin does not have',
		() => Languages.text(Title, { fr: LongTitle } as object),
		'The admin has no language fr. It has en, de'
	],
	[
		'a text that a new language would need in every old record',
		() => Languages.text(NeededTitle),
		'A text that every language needs would lock the old records as soon as the admin gets another language. Name each language that needs one, such as Languages.text(Title, { en: NeededTitle })'
	],
	[
		'a text that may be null',
		() => panelOf({ title: Schema.NullOr(Tool.fields.title) }),
		'The field title of Tools is a text in several languages or none at all. An empty text is a missing one, so leave Schema.NullOr and Schema.optionalKey out'
	],
	[
		'a text that may be left out',
		() => panelOf({ title: Schema.optionalKey(Tool.fields.title) }),
		'The field title of Tools is a text in several languages or none at all. An empty text is a missing one, so leave Schema.NullOr and Schema.optionalKey out'
	],
	[
		'a check over all languages of a text',
		() => panelOf({ title: Tool.fields.title.check(Schema.makeFilter(({ en, de }) => en !== de)) }),
		'The field title of Tools has a check over all its languages, and a change has only some of them. Put the check on the schema of the record'
	],
	[
		'languages from two lists',
		() => panelOf({ about: Admin.Languages({ en: 'English', de: 'German' }).text(Text) }),
		'Tools.title and Tools.about take their languages from two lists. Call Admin.Languages once, and use it for every text'
	],
	[
		'an input that takes every language at once',
		() =>
			Admin.Action('Rename', {
				command: command('RenameTool', { toolId: Schema.String, title: Tool.fields.title }),
				right: MayEnter,
				on: Tool,
				title: 'Rename',
				given: { toolId: 'id' }
			}),
		'RenameTool takes title in every language at once, so a change in one language would overwrite the others. Make its inputs with Admin.changesOf'
	]
])('%s stops the admin at the start with one sentence', (_, start, mistake) => {
	expect(start).toThrow(mistake);
});

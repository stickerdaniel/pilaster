import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import {
	acceptsNull,
	changeBetween,
	fieldOf,
	holdsReferences,
	mergedInto,
	missingText,
	ownerOf,
	problemsOf,
	refusedInputs,
	textsOf,
	withArticle,
	type ImportChecked
} from '#repo/core/internal';
import { fieldAt, titlesAt, misfitText } from './actions.ts';
import { initialsOf } from './flat.ts';
import type { Importing, ImportRow } from './import.ts';
import type { ChangedMeanwhile, FieldClosed, ReferenceRefused } from './refusals.ts';

export type Refusals = ImportChecked['refusals'];
export type Values = ImportRow['values'];
export type Today = Readonly<Record<string, unknown>>;

export interface Said {
	readonly text: string;
	readonly among?: string;
}

const NUMBERS = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
const manyOf = (count: number) => NUMBERS[count - 2] ?? count.toLocaleString('en');
const CHOSEN = ['choice', 'relation', 'boolean'];
const unfitId: Refusals = [{ fields: ['id'], text: 'Enter a valid ID.' }];

export const importTextsOf = ({ listed, by, create, update }: Importing) => {
	const { noun, schema } = listed.resource();
	const { fields } = schema;
	const { editable } = listed.origin.aggregate as unknown as {
		readonly editable: readonly string[];
	};
	const initials = initialsOf(schema);
	const titleOf = (field: string) =>
		field === 'id' ? 'ID' : fieldOf(field, fields[field] ?? Schema.Never).title;

	const sentenceOf = (refusals: Refusals) =>
		refusals
			.map(
				({ fields: at, text }) =>
					`${titlesAt(
						fields,
						at.filter((field) => field !== 'id')
					)}${text}`
			)
			.join(' ');

	const overrides: { readonly [tag in string]?: (rejection: never) => Refusals } = {
		RecordExists: () => [{ fields: ['id'], text: 'This ID is taken.' }],
		FieldClosed: ({ field }: FieldClosed) => [closed(field)],
		ReferenceRefused: ({ chosen }: ReferenceRefused) =>
			chosen.map(({ field, unfit }) => ({
				fields: field === '' ? [] : [field],
				text: unfit
					? misfitText(schema, field, 'The record named here', unfit)
					: 'The record named here can no longer be chosen.'
			})),
		ChangedMeanwhile: ({ changes }: InstanceType<ChangedMeanwhile<never>>) =>
			changes.map(({ field, by = 'Somebody' }) => ({
				fields: [field],
				text: `${by} changed it meanwhile.`
			}))
	};
	const closed = (field: string) => ({
		fields: [field],
		text: 'You do not have the right to set this.'
	});

	const refusalsOf = (rejection: { readonly _tag: string }): Refusals =>
		overrides[rejection._tag]?.(rejection as never) ??
		problemsOf(rejection._tag in create.refusals ? create : update, rejection, {}).map(
			({ at, text }) => ({ fields: at, text: text() })
		);

	const unfitText = (field: string, isMissing: boolean) => {
		const { field: whole, within } = fieldAt(fields, field);
		const { title, kind } = within ?? whole;
		const name = title.toLowerCase();
		if (!isMissing) return `Enter a valid ${name}.`;
		return CHOSEN.includes(kind) ? `Choose ${withArticle(name)}.` : missingText(name, kind);
	};

	const lists = Object.keys(fields).filter((field) =>
		holdsReferences(fields[field] ?? Schema.Never)
	);
	const isListOfIds = Schema.is(Schema.Array(Schema.String));
	const wantedIn = (field: string, value: unknown) => {
		if (!lists.includes(field)) return undefined;
		if (value === null || value === '') return [];
		return isListOfIds(value) ? value : undefined;
	};
	const listChange = (field: string, value: unknown, today: Today) => {
		const wanted = wantedIn(field, value);
		return wanted && changeBetween(today[field], wanted);
	};
	const changesOf = (values: Values, today: Today) =>
		Object.fromEntries(
			Object.entries(values).map(([field, value]) => [
				field,
				listChange(field, value, today) ?? value
			])
		);

	const wholeOf = (values: Values) =>
		Object.fromEntries(
			Object.entries(values).map(([field, value]) => {
				const wanted = wantedIn(field, value);
				if (wanted) {
					const isUnset = wanted.length === 0 && acceptsNull(fields[field] ?? Schema.Never);
					return [field, isUnset ? null : wanted];
				}
				const isPart = textsOf(fields[field]).length > 0 && value instanceof Object;
				return [field, isPart ? mergedInto(fields, initials, { [field]: value })[field] : value];
			})
		);

	const strange = (names: readonly string[]): Refusals => [
		{ fields: [], text: `An import of ${noun.other} does not take ${names.join(', ')}.` }
	];

	const commandFor = (
		{ id, revision, values }: Pick<ImportRow, 'id' | 'revision' | 'values'>,
		today: Today
	) => {
		const stray = Object.keys(values).filter((field) => !editable.includes(field));
		if (stray.length > 0) return Result.fail(strange(stray));
		const action = revision === null ? create : update;
		const input =
			revision === null
				? { id, ...wholeOf(values) }
				: { id, revision, changes: changesOf(values, today) };
		const { command } = action;
		return Schema.decodeUnknownResult(
			Schema.toType(Schema.Struct(Struct.omit(command.fields, ['_tag']))) as Schema.Codec<object>
		)(input, { errors: 'all' }).pipe(
			Result.map((given) => ({
				action,
				command: new (command as unknown as new (input: object) => { readonly id: string })(given)
			})),
			Result.mapError((error): Refusals => {
				const refused = refusedInputs(action, error, values).map(({ input: field, message }) => ({
					fields: [field],
					text: message ?? unfitText(field, !(ownerOf(fields, field) in values))
				}));
				return refused.length > 0 ? refused : unfitId;
			})
		);
	};

	return {
		strange,
		unfitId,
		nobodyWith: (at: readonly string[]): Refusals => [
			{ fields: at, text: 'No record has the ID named here.' }
		],
		titleOf,
		unfitText,
		closed,
		sentenceOf,
		refusalsOf,
		commandFor,
		listChange,
		hasList: (values: Values) => lists.some((field) => Object.hasOwn(values, field)),
		unread: { text: 'The server could not read this row. It has the reason in its log.' } as Said,
		there: { text: `This ${noun.one} is there already.` } as Said,
		gone: { text: `This ${noun.one} is gone.` } as Said,
		ended: { text: 'The import ended before this row.' } as Said,
		severalWith: (key: unknown, count: number): Refusals => [
			{
				fields: [by ?? 'id'],
				text: `${manyOf(count)} ${noun.other} have the ${titleOf(by ?? 'id')} ${String(key)}. Write the ID.`
			}
		],
		nobodyCalled: (name: string, one: string) => `No ${one} is called ${name}.`,
		severalCalled: (name: string, other: string, count: number) =>
			`${manyOf(count)} ${other} are called ${name}. Write the ID.`,
		repeated: (key: string | null, id: string, line: number): Said => {
			const field = key === null ? 'id' : (by ?? 'id');
			const value = key === null ? id : String(JSON.parse(key));
			return {
				text: `${titleOf(field)} ${value} stands in line ${line.toLocaleString('en')} too.`,
				among: `The ${titleOf(field)} stands in an earlier line too.`
			};
		}
	};
};
type ImportTexts = ReturnType<typeof importTextsOf>;

export type Built = Result.Result.Success<ReturnType<ImportTexts['commandFor']>>;

export const saying = (said: Said) => JSON.stringify(said);
export const saidIn = (reason: string | null): Said | null =>
	reason === null ? null : (JSON.parse(reason) as Said);

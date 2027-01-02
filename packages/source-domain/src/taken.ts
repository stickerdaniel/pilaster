import * as Domain from '@alchemy.run/domain';
import * as Hash from 'effect/Hash';
import * as Schema from 'effect/Schema';
import {
	CHECKED,
	fieldOf,
	fileIn,
	inputNamesOf,
	inputValuesOf,
	refuse,
	relationOf,
	secretIn,
	type Command,
	type RecordSchema,
	type Use
} from '#repo/core/internal';
import { kindOf } from './flat.ts';
import { ownIn } from './offers.ts';
import { RecordTaken } from './refusals.ts';
import { needsStanding, Standings, type StandingFor } from './standing.ts';
import { toldWithout } from './strict.ts';
import type { Access } from './use.ts';

type Values = Readonly<Record<string, unknown>>;

export type Unique = string | readonly string[];

export interface Sole {
	readonly fields: readonly string[];
	readonly exact: readonly string[];
}

const CLAIM = {
	by: Schema.Array(Schema.String),
	revision: Schema.Int,
	until: Schema.NullOr(Schema.Number)
};

export class PilasterValueTaken extends Domain.Event('PilasterValueTaken', CLAIM) {}

const Taken = Schema.Struct({ turn: Schema.Int, ...CLAIM });
export type Taken = typeof Taken.Type;

export class PilasterTaken extends Domain.Aggregate('PilasterTaken', {
	id: Schema.String,
	state: Taken,
	initial: { turn: 0, by: [], revision: 0, until: null },
	events: [PilasterValueTaken],
	evolve: {
		PilasterValueTaken: ({ turn }, { by, revision, until }) => ({
			turn: turn + 1,
			by,
			revision,
			until
		})
	}
}) {}

export const solesOf = ({ fields }: RecordSchema, unique: readonly Unique[]): readonly Sole[] =>
	unique.map((each) => {
		const among = [each].flat();
		const isExact = (field: string) => relationOf(fields[field] ?? Schema.Never) !== undefined;
		return { fields: among, exact: among.filter(isExact) };
	});

const TIMES = ['date', 'dateTime', 'time', 'duration'];

const unfitFor = (
	field: string,
	{ fields }: RecordSchema,
	{ when, derives }: Use
): string | undefined => {
	const held = ownIn(fields, field);
	if (!held) return 'which is no field of the record';
	if (field === 'id') return 'and the id of a record is unique already';
	if (secretIn(held)) return 'a secret. The answer would tell its value';
	if (
		fileIn(held) ||
		!['string', 'number'].includes(kindOf(held) ?? '') ||
		TIMES.includes(fieldOf(field, held).kind)
	)
		return 'and only a text, a number, a choice or a reference can be unique';
	if (ownIn(derives, field) !== undefined) return 'which derives copies from another record';
	return 'else' in Object(ownIn(when, field))
		? 'and when gives it one value in many records'
		: undefined;
};

export const checkUnique = (
	name: string,
	schema: RecordSchema,
	unique: readonly Unique[],
	use: Use,
	access: Access = {}
) => {
	for (const each of unique)
		for (const field of [each].flat()) {
			const why = unfitFor(field, schema, use);
			if (why !== undefined) refuse(`unique of ${name} has ${field}, ${why}`);
			if (typeof each !== 'string' && ownIn(access, field)?.hidden)
				refuse(
					`unique of ${name} has ${each.join(' with ')}, and access can hide ${field}. The answer would tell its value`
				);
		}
};

export const linesOfUnique = (unique: readonly Unique[]) =>
	unique
		.map((each) => ` No two records may have the same ${[each].flat().join(' and ')}.`)
		.join('');

const printIn = (value: unknown, isExact: boolean): string => {
	if (typeof value === 'number') return String(value);
	if (typeof value !== 'string') return '';
	return isExact ? value : value.trim().toLowerCase().normalize('NFC');
};

export const printOf = ({ fields, exact }: Sole, values: Values): string | undefined => {
	const prints = fields.toSorted().map((field) => printIn(values[field], exact.includes(field)));
	if (prints.includes('')) return undefined;
	return prints.length === 1 ? prints[0] : JSON.stringify(prints);
};

export const placeOf = (name: string, { fields }: Sole, print: string) =>
	`${name}/${fields.toSorted().join('+')}/${(Hash.string(print) >>> 0).toString(36)}`;

export const printsIn = (unique: readonly Sole[], values: Values) =>
	unique.flatMap((each) => {
		const print = printOf(each, values);
		return print === undefined ? [] : [{ unique: each, print }];
	});

export const placesIn = (name: string, unique: readonly Sole[], values: Values) =>
	printsIn(unique, values).map(({ unique, print }) => placeOf(name, unique, print));

export const PLACES = { places: Schema.optionalKey(Schema.Array(Schema.String)) };
export const placesGiven = (input: object) =>
	(input as { readonly places?: readonly string[] }).places;

export const valuesSent = (command: unknown, input: object): Values =>
	Object.fromEntries(inputValuesOf(command as Command, input));

const unsaidMistake = (tag: string, fields: readonly string[]) =>
	`${tag} takes ${fields.join(' and ')}, which ${fields.length === 1 ? 'is unique' : 'are unique together'}, so it needs the rejection RecordTaken for a value that another record has`;

export const unreadMistake = (tag: string, name: string, { fields }: Sole) =>
	fields.length === 1
		? `${tag} changes ${fields.join()} of ${name}, which is unique. Take ${fields.join()} as an input of the command, with the value that it saves`
		: `${tag} changes ${fields.join(' or ')} of ${name}, which are unique together. Take ${fields.join(' and ')} as inputs of the command, with the values that it saves`;

export const takesValues = (command: unknown, unique: readonly Sole[], read: StandingFor) => {
	const own = command as Command & Domain.Command.Any;
	const inputs = inputNamesOf(own);
	const taken = unique.find(({ fields }) => fields.every((field) => inputs.includes(field)));
	if (!taken) return;
	if (CHECKED && !own.rejects.includes(RecordTaken)) refuse(unsaidMistake(own.tag, taken.fields));
	const { rpc, events } = own as unknown as {
		readonly rpc: {
			readonly middlewares: ReadonlySet<unknown>;
			readonly middleware: (each: unknown) => object;
		};
		readonly events: readonly unknown[];
	};
	const guarded = toldWithout(
		PilasterTaken.aggregateName,
		Object.assign(rpc.middleware(Standings), {
			middlewares: new Set([Standings, ...rpc.middlewares])
		}) as never
	);
	Object.defineProperty(own, 'rpc', { configurable: true, get: () => guarded });
	Object.defineProperty(own, 'events', {
		configurable: true,
		value: [...events, PilasterValueTaken]
	});
	needsStanding(own as never, read);
};

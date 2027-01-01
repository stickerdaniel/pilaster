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

type Values = Readonly<Record<string, unknown>>;

export interface SoleField {
	readonly field: string;
	readonly isExact: boolean;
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

export const uniqueFieldsOf = (
	{ fields }: RecordSchema,
	unique: readonly string[]
): readonly SoleField[] =>
	unique.map((field) => ({
		field,
		isExact: relationOf(fields[field] ?? Schema.Never) !== undefined
	}));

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
	unique: readonly string[],
	use: Use
) => {
	for (const field of unique) {
		const why = unfitFor(field, schema, use);
		if (why !== undefined) refuse(`unique of ${name} has ${field}, ${why}`);
	}
};

export const linesOfUnique = (unique: readonly string[]) =>
	unique.map((field) => ` No two records may have the same ${field}.`).join('');

export const printOf = (
	{ field, isExact }: SoleField,
	{ [field]: value }: Values
): string | undefined => {
	if (typeof value === 'number') return String(value);
	if (typeof value !== 'string') return undefined;
	return (isExact ? value : value.trim().toLowerCase().normalize('NFC')) || undefined;
};

export const placeOf = (name: string, { field }: SoleField, print: string) =>
	`${name}/${field}/${(Hash.string(print) >>> 0).toString(36)}`;

export const printsIn = (unique: readonly SoleField[], values: Values) =>
	unique.flatMap((each) => {
		const print = printOf(each, values);
		return print === undefined ? [] : [{ unique: each, print }];
	});

export const placesIn = (name: string, unique: readonly SoleField[], values: Values) =>
	printsIn(unique, values).map(({ unique, print }) => placeOf(name, unique, print));

export const valuesSent = (command: unknown, input: object): Values =>
	Object.fromEntries(inputValuesOf(command as Command, input));

const unsaidMistake = (tag: string, field: string) =>
	`${tag} takes ${field}, which is unique, so it needs the rejection RecordTaken for a value that another record has`;

export const takesValues = (command: unknown, unique: readonly SoleField[], read: StandingFor) => {
	const own = command as Command & Domain.Command.Any;
	const inputs = inputNamesOf(own);
	const taken = unique.find(({ field }) => inputs.includes(field));
	if (!taken) return;
	if (CHECKED && !own.rejects.includes(RecordTaken)) refuse(unsaidMistake(own.tag, taken.field));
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

import * as Domain from '@alchemy.run/domain';
import * as Hash from 'effect/Hash';
import * as Schema from 'effect/Schema';
import {
	CHECKED,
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

type Values = Readonly<Record<string, unknown>>;

export type Unique<F extends string = string> = ReadonlyArray<F | readonly [F, F, ...F[]]>;

export interface UniqueRule {
	readonly fields: readonly [string, ...string[]];
	readonly exact: readonly string[];
}

export class PilasterValueTaken extends Domain.Event('PilasterValueTaken', {
	by: Schema.Array(Schema.String),
	until: Schema.optionalKey(Schema.Number)
}) {}

const Taken = Schema.Struct({
	turn: Schema.Int,
	by: Schema.Array(Schema.String),
	until: Schema.optionalKey(Schema.Number)
});
export type Taken = typeof Taken.Type;

export class PilasterTaken extends Domain.Aggregate('PilasterTaken', {
	id: Schema.String,
	state: Taken,
	initial: { turn: 0, by: [] },
	events: [PilasterValueTaken],
	evolve: {
		PilasterValueTaken: ({ turn }, { by, until }) => ({
			turn: turn + 1,
			by,
			...(until !== undefined && { until })
		})
	}
}) {}

export const uniqueRulesOf = (schema: RecordSchema, unique: Unique): readonly UniqueRule[] =>
	unique.map((each) => {
		const fields = (typeof each === 'string' ? [each] : each) as UniqueRule['fields'];
		return {
			fields,
			exact: fields.filter((field) => relationOf(schema.fields[field] ?? Schema.Never))
		};
	});

export const checkUnique = (
	name: string,
	schema: RecordSchema,
	rules: readonly UniqueRule[],
	{ when, derives }: Use,
	access: Readonly<Record<string, { readonly hidden?: unknown }>> = {}
) => {
	const wrong = (field: string, why: string) => refuse(`unique of ${name} has ${field}, ${why}`);
	const unseen = rules
		.filter(({ fields }) => fields.length > 1)
		.flatMap(({ fields }) => fields)
		.find((field) => ownIn(access, field)?.hidden);
	if (unseen !== undefined)
		wrong(
			unseen,
			'which access can hide. A person who changes the other field could not send this one along'
		);
	for (const field of rules.flatMap(({ fields }) => fields)) {
		const held = ownIn(schema.fields, field);
		if (!held) wrong(field, 'which is no field of the record');
		else if (field === 'id') wrong(field, 'and the id of a record is unique already');
		else if (secretIn(held)) wrong(field, 'a secret. The answer would tell its value');
		else if (fileIn(held) || !['string', 'number'].includes(kindOf(held) ?? ''))
			wrong(field, 'and only a text, a number, a choice or a reference can be unique');
		else if (ownIn(derives, field) !== undefined)
			wrong(field, 'which derives copies from another record');
		else if ('else' in Object(ownIn(when, field)))
			wrong(field, 'and when gives it one value in many records');
	}
};

const comparable = (value: unknown, isExact: boolean) => {
	if (typeof value !== 'string') return typeof value === 'number' ? value : undefined;
	const text = isExact ? value : value.normalize('NFC').trim().toLowerCase();
	return text === '' ? undefined : text;
};

export const printOf = ({ fields, exact }: UniqueRule, values: Values): string | undefined => {
	const held = fields.map((field) => comparable(values[field], exact.includes(field)));
	return held.includes(undefined) ? undefined : JSON.stringify(held);
};

export const placeOf = (name: string, { fields }: UniqueRule, print: string) =>
	`${name}/${fields.join(' ')}/${(Hash.string(print) >>> 0).toString(36)}`;

export const placesAsked = (name: string, rules: readonly UniqueRule[], values: Values) => [
	...new Set(
		rules.flatMap((rule) => {
			const print = printOf(rule, values);
			return print === undefined ? [] : [placeOf(name, rule, print)];
		})
	)
];

export const valuesSent = (command: unknown, input: object): Values =>
	Object.fromEntries(inputValuesOf(command as Command, input));

const unsaidMistake = (tag: string, field: string) =>
	`${tag} takes ${field}, which is unique, so it needs the rejection RecordTaken for a value that another record has`;

export const takesValues = (command: unknown, rules: readonly UniqueRule[], read: StandingFor) => {
	const own = command as Command & Domain.Command.Any;
	const inputs = inputNamesOf(own);
	const taken = rules.flatMap(({ fields }) => fields).find((field) => inputs.includes(field));
	if (taken === undefined) return;
	if (CHECKED && !own.rejects.includes(RecordTaken)) refuse(unsaidMistake(own.tag, taken));
	const { rpc, events } = own as unknown as {
		readonly rpc: {
			readonly middlewares: ReadonlySet<unknown>;
			readonly middleware: (each: unknown) => object;
		};
		readonly events: readonly unknown[];
	};
	const guarded = Object.assign(rpc.middleware(Standings), {
		middlewares: new Set([Standings, ...rpc.middlewares])
	});
	Object.defineProperty(own, 'rpc', { configurable: true, get: () => guarded });
	Object.defineProperty(own, 'events', {
		configurable: true,
		value: [...events, PilasterValueTaken]
	});
	needsStanding(own as never, read);
};

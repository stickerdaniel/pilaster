import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { Access, Description, Place } from '#repo/core/internal';

const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;

const Instant = Schema.String.check(
	Schema.makeFilter((text) => INSTANT.test(text) && !Number.isNaN(Date.parse(text)), {
		expected: 'an instant with its offset, such as 2027-01-04T12:00:00Z'
	})
);

export const Case = Schema.Struct({
	...Place.fields,
	person: Schema.String,
	state: Schema.NullOr(Schema.String),
	clock: Instant,
	inputs: Schema.Record(Schema.String, Schema.Json),
	sent: Schema.Boolean
});
export type Case = typeof Case.Type;

export const Described = Schema.Struct({ case: Case, description: Description });
export type Described = typeof Described.Type;

export const Right = Schema.Struct({
	allows: Schema.Boolean,
	fields: Schema.optionalKey(Schema.Record(Schema.String, Access)),
	records: Schema.optionalKey(Schema.Array(Schema.String)),
	actions: Schema.optionalKey(
		Schema.Array(
			Schema.Struct({
				name: Schema.String,
				lens: Schema.NullOr(Schema.String),
				runs: Schema.Boolean
			})
		)
	)
});
export type Right = typeof Right.Type;

export const Listed = Schema.Struct({ case: Case, right: Schema.optionalKey(Right) });

export const Explanation = Schema.Struct({
	cause: Schema.String.check(Schema.isTrimmed(), Schema.isNonEmpty()),
	cases: Schema.Struct(Struct.map(Case.fields, Schema.optionalKey)),
	place: Schema.String,
	old: Schema.String,
	new: Schema.String
});
export type Explanation = typeof Explanation.Type;

export const textOf = (value: unknown): string => {
	if (Array.isArray(value)) return `[${value.map(textOf).join(', ')}]`;
	if (typeof value !== 'object' || value === null) return JSON.stringify(value) ?? 'undefined';
	const entries = Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1));
	return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}: ${textOf(inner)}`).join(', ')}}`;
};

const comparable = (asked: Partial<Case>) =>
	asked.clock === undefined ? asked : { ...asked, clock: Date.parse(asked.clock) };

export const keyOf = (asked: Case) => textOf(comparable(asked));

export const covers = ({ cases }: Explanation, asked: Case) => {
	const values = new Map(Object.entries(comparable(asked)));
	return Object.entries(comparable(cases)).every(
		([key, value]) => textOf(value) === textOf(values.get(key))
	);
};

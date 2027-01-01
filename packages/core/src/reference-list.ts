import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { present } from './ast.ts';
import { folded } from './folded.ts';

type AnySchema = Schema.Constraint;

declare module 'effect/Schema' {
	namespace Annotations {
		interface Annotations {
			readonly changedList?: AnySchema | undefined;
		}
	}
}

export const MOST_REFERENCES = 50;

type Ids = readonly string[];

const Some = Schema.Array(Schema.String).check(Schema.isMaxLength(MOST_REFERENCES));
const Change = Schema.Struct({ added: Some, removed: Some });

export interface ListChange {
	readonly added: Ids;
	readonly removed: Ids;
}
export interface ChangeOfList extends Schema.Codec<ListChange> {
	readonly '~admin/ChangeOfList': true;
}

export const changeOfList = (list: Schema.Constraint) => Change.annotate({ changedList: list });

export const listChangedBy = ({ ast }: Schema.Constraint) => present(ast).annotations?.changedList;

export const isListChange = Schema.is(
	Schema.Struct({ added: Schema.Array(Schema.String), removed: Schema.Array(Schema.String) })
);

export const idsIn = (value: unknown): Ids => (Array.isArray(value) ? value.map(String) : []);

export const ChosenReference = Schema.Struct({
	field: Schema.String,
	id: Schema.String,
	isRemoved: Schema.optionalKey(Schema.Boolean),
	isGone: Schema.optionalKey(Schema.Boolean),
	unfit: Schema.optionalKey(
		Schema.Struct({ follows: Schema.Array(Schema.String), sent: Schema.Boolean })
	)
});
const isAboutChosen = Schema.is(Schema.Struct({ chosen: Schema.Array(ChosenReference) }));

export const chosenIn = (rejection: unknown) => (isAboutChosen(rejection) ? rejection.chosen : []);

const without = (ids: Ids, others: Ids) => ids.filter((id) => !others.includes(id));

export const changeBetween = (before: unknown, after: unknown): ListChange => {
	const [former, latter] = [idsIn(before), idsIn(after)];
	return { added: without(latter, former), removed: without(former, latter) };
};

export const changedList = (stored: unknown, { added, removed }: ListChange): unknown => {
	const held = idsIn(stored);
	const next = [...new Set([...without(held, removed), ...added])];
	return next.length === held.length && next.every((id) => held.includes(id)) ? stored : next;
};

export const inOrder = (a: string, b: string) => {
	const [first, second] = [folded(a), folded(b)];
	if (first === second) return a < b ? -1 : 1;
	return first < second ? -1 : 1;
};

const Names = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));

export const labelOfList = (names: Iterable<readonly [id: string, name: string]>) =>
	JSON.stringify(Object.fromEntries(names));

export const namesIn = (label: string | undefined): ReadonlyMap<string, string> =>
	new Map(Object.entries(Option.getOrElse(Schema.decodeUnknownOption(Names)(label), () => ({}))));

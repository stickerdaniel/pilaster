import * as Schema from 'effect/Schema';
import { askedFields } from './action.ts';
import type { ListOf } from './address.ts';
import { acceptsNull } from './ast.ts';
import { CHECKED } from './checked.ts';
import { refuse, refuseUnknown, type Mistake } from './declare.ts';
import { everyValueOf, holdsReferences, targetOf } from './field.ts';
import { narrowingOf } from './filter.ts';
import type { FieldOf, RecordOf, RecordSchema, ReferenceOf } from './record.ts';
import type { AnyResource } from './resource.ts';
import { secretIn } from './secret.ts';

export const CALENDAR_PARTS = ['view', 'day', 'without'] as const;
type AddressPart = (typeof CALENDAR_PARTS)[number];

const TITLE = 'Calendar';

const besideMistake = <Field extends string>(field: Field) =>
	`The relation ${field} has the name of a part of the address of a calendar, so give the field another name` as const;

type ValueOf<S extends RecordSchema, Field> = RecordOf<S>[Field & keyof RecordOf<S>];

type TimeOf<S extends RecordSchema> = keyof {
	[Field in FieldOf<S> as [ValueOf<S, Field>] extends [number] ? Field : never]: Field;
};

type Among<S extends RecordSchema> = {
	readonly [Field in Exclude<FieldOf<S>, ReferenceOf<S>>]?: ReadonlyArray<ValueOf<S, Field>>;
};

export interface CalendarOptions<S extends RecordSchema> {
	readonly title?: string;
	readonly start: TimeOf<S>;
	readonly end: TimeOf<S>;
	readonly beside?: Exclude<ReferenceOf<S>, ListOf<S>>;
	readonly name?: ReadonlyArray<FieldOf<S>>;
	readonly outlined?: Among<S>;
	readonly where?: Among<S>;
}

const OPTIONS: Record<keyof AnyCalendarOptions, true> = {
	title: true,
	start: true,
	end: true,
	beside: true,
	name: true,
	outlined: true,
	where: true
};

type Values = { readonly [field in string]?: readonly unknown[] };

export interface AnyCalendarOptions {
	readonly title?: string;
	readonly start: string;
	readonly end: string;
	readonly beside?: string;
	readonly name?: readonly string[];
	readonly outlined?: Values;
	readonly where?: Values;
}

export interface Calendar<Asked extends string = string, End extends string = string> {
	readonly title: string;
	readonly start: string;
	readonly end: End;
	readonly beside: string | undefined;
	readonly name: readonly string[];
	readonly outlined: Values;
	readonly where: Values;
	readonly asks: readonly Asked[];
}

export type CalendarChecked<K> = {
	readonly [
		Option in Exclude<keyof K, keyof AnyCalendarOptions> & string
	]: Mistake<`A calendar has no option ${Option}`>;
} & (K extends { readonly beside: infer Field extends AddressPart }
	? { readonly beside: Mistake<ReturnType<typeof besideMistake<Field>>> }
	: unknown);

export type CalendarIn<K> = [K] extends [never]
	? undefined
	: K extends { readonly start: infer Start extends string; readonly end: infer End extends string }
		? Calendar<
				Start | End | (K extends { readonly where: infer W } ? keyof W & string : never),
				End
			>
		: undefined;

export const calendarOf = (
	resourceName: string,
	options: AnyCalendarOptions | undefined
): Calendar | undefined => {
	if (!options) return undefined;
	if (CHECKED) refuseUnknown(`The calendar of ${resourceName}`, options, OPTIONS);
	const { title = TITLE, start, end, beside, name = [], outlined = {}, where = {} } = options;
	const asks = [...new Set<string>([start, end, ...Object.keys(where)])];
	return { title, start, end, beside, name, outlined, where, asks };
};

const isPresent = (field: Schema.Constraint) =>
	!acceptsNull(field) && !Schema.is(Schema.toType(field))(undefined);

export const checkCalendar = ({
	resourceName,
	schema: { fields },
	filterAs,
	update,
	calendar
}: Pick<AnyResource, 'resourceName' | 'schema' | 'filterAs' | 'update' | 'calendar'>) => {
	if (!calendar) return;
	const { start, end, beside, name, outlined, where, asks } = calendar;
	const whose = `The calendar of ${resourceName}`;
	if (start === end)
		refuse(`${whose} has ${start} as its start and as its end. Give it two different times`);
	for (const field of [start, end]) {
		const held = fields[field];
		if (!held || narrowingOf(held) !== 'time')
			refuse(
				`${whose} needs a time as its start and as its end, and ${field} is none. Use a number with the annotation admin: { kind: 'dateTime' }`
			);
		else if (!isPresent(held))
			refuse(
				`${whose} stands on ${field}, and this field can be empty. A record without it would be in the list and in no week, so use a time that always has a value`
			);
	}
	const relation = beside === undefined ? undefined : fields[beside];
	if (beside !== undefined && (!relation || !targetOf(relation) || holdsReferences(relation)))
		refuse(
			`${whose} puts the records of ${beside} side by side, and this field refers to no single record. Declare it with Admin.refersTo`
		);
	const taken = CALENDAR_PARTS.find((part) => part === beside);
	if (taken) refuse(besideMistake(taken));
	const unknown = [...name, ...Object.keys(outlined), ...Object.keys(where)].find(
		(field) => !(field in fields)
	);
	if (unknown !== undefined)
		refuse(`${whose} names the field ${unknown}, which the schema does not have`);
	const secret = name.find((field) => secretIn(fields[field]));
	if (secret !== undefined)
		refuse(
			`${whose} names its records by ${secret}, and this field holds a secret. Take it out of name`
		);
	for (const [option, values] of Object.entries({ outlined, where }))
		for (const [field, among = []] of Object.entries(values)) {
			const held = fields[field] ?? Schema.Never;
			if (narrowingOf(held) || targetOf(held) || !everyValueOf(held))
				refuse(
					`${whose} chooses by ${field} in ${option}, and this field has no fixed set of values. Use a choice or a boolean`
				);
			const stray = among.find((value) => !Schema.is(Schema.toType(held))(value));
			if (stray !== undefined || among.length === 0)
				refuse(
					among.length === 0
						? `${whose} gives no value for ${field} in ${option}. Name at least one, or leave the field out`
						: `${whose} names ${JSON.stringify(stray)} in ${option}, which is no value of ${field}`
				);
		}
	const own = asks.find((field) => filterAs[field]);
	if (own !== undefined)
		refuse(
			`${whose} asks for the values of ${own}, and filterAs gives this filter values of its own. Take ${own} out of filterAs`
		);
	for (const field of [start, end, beside])
		if (update && field && !askedFields(update).some(([id]) => id === field))
			refuse(`${whose} moves records, and ${update.actionName} does not ask for ${field}`);
};

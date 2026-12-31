import * as Struct from 'effect/Struct';
import type { ListOf } from './address.ts';
import { refuse, repeatedIn, type Mistake } from './declare.ts';
import { holdsReferences, targetOf } from './field.ts';
import {
	checkMetrics,
	checkPeriods,
	checkReadings,
	type AnswerOf,
	type AnyMetric
} from './metric.ts';
import type { Period } from './period.ts';
import type { RecordSchema, ReferenceOf } from './record.ts';
import { listMistake, type AnyResource } from './resource.ts';

export interface CardInRows {
	readonly inRowsOf: AnyResource;
	readonly through: string;
	readonly metrics: readonly AnyMetric[];
	readonly as?: 'boolean';
}

export interface CardBesideList {
	readonly besideListOf: AnyResource;
	readonly metrics: readonly AnyMetric[];
	readonly startsWith?: Period;
}

export interface CardOnRecord {
	readonly onRecordsOf: AnyResource;
	readonly through: string;
	readonly metrics: readonly AnyMetric[];
	readonly startsWith?: Period;
}

export type AnyCard = CardInRows | CardBesideList | CardOnRecord;

const severalMistake = <Field extends string, Of extends string>(field: Field, of: Of) =>
	`The field ${field} of ${of} holds a list of references, and a number in a row counts through a field with one reference` as const;

const strangerMistake = <Name extends string, Of extends string, List extends string>(
	name: Name,
	of: Of,
	list: List
) =>
	`${name} counts ${of}, and the search and the filters of ${list} say nothing about them. Put it on a dashboard` as const;

const NOT_IN_A_ROW = { average: 'an average', last: 'a last value', by: 'parts' } as const;
type NotInARow = typeof NOT_IN_A_ROW;

const NO_YES_OR_NO = { ...NOT_IN_A_ROW, sum: 'a sum', period: 'a period' } as const;
type NoYesOrNo = typeof NO_YES_OR_NO;

const rowMistake = <Name extends string, Has extends string, List extends string>(
	name: Name,
	has: Has,
	list: List
) =>
	`${name} has ${has}, and a row of ${list} shows a count or a sum. Use a metric that counts or has a sum` as const;

const booleanMistake = <Name extends string, Has extends string, List extends string>(
	name: Name,
	has: Has,
	list: List
) =>
	`${name} has ${has}, and a row of ${list} says yes or no when there is a record or none. Use a metric that counts without a period` as const;

type Refers<Field extends string, Of extends AnyResource, To extends AnyResource> =
	Field extends ReferenceOf<Of['schema'], To['schema']>
		? unknown
		: Mistake<ReturnType<typeof listMistake<Field, Of['resourceName'], To['resourceName']>>>;

type Through<C extends CardInRows, Of extends AnyResource> = RecordSchema extends Of['schema']
	? unknown
	: C['through'] extends ReferenceOf<Of['schema'], C['inRowsOf']['schema']>
		? C['through'] extends ListOf<Of['schema']>
			? Mistake<ReturnType<typeof severalMistake<C['through'], Of['resourceName']>>>
			: unknown
		: Refers<C['through'], Of, C['inRowsOf']>;

type AnswersEach<M> = M extends { readonly of: infer Of extends AnyResource }
	? 'each' extends keyof AnswerOf<Of['reads']['tally']>
		? unknown
		: Mistake<`The query tally of ${Of['resourceName']} gives no numbers for each row. Answer it with Admin.TallyWithEach`>
	: unknown;

type HasIn<M, Options> = {
	[Option in keyof M & keyof Options]: undefined extends M[Option] ? never : Options[Option];
}[keyof M & keyof Options];

type InRow<M extends AnyMetric, List extends string> = [HasIn<M, NotInARow>] extends [never]
	? AnswersEach<M>
	: Mistake<ReturnType<typeof rowMistake<M['metricName'], HasIn<M, NotInARow> & string, List>>>;

type AsBoolean<M extends AnyMetric, List extends string> = [HasIn<M, NoYesOrNo>] extends [never]
	? AnswersEach<M>
	: Mistake<ReturnType<typeof booleanMistake<M['metricName'], HasIn<M, NoYesOrNo> & string, List>>>;

type EachInRow<Ms extends readonly AnyMetric[], List extends string, As> = {
	readonly [I in keyof Ms]: As extends 'boolean' ? AsBoolean<Ms[I], List> : InRow<Ms[I], List>;
};

type OfTheList<Ms extends readonly AnyMetric[], List extends AnyResource> = {
	readonly [I in keyof Ms]: Ms[I]['of']['resourceName'] extends List['resourceName']
		? unknown
		: Mistake<
				ReturnType<
					typeof strangerMistake<
						Ms[I]['metricName'],
						Ms[I]['of']['resourceName'],
						List['resourceName']
					>
				>
			>;
};

type Fits<C extends AnyCard> = C extends CardInRows
	? {
			readonly inRowsOf: unknown;
			readonly through: Through<C, C['metrics'][number]['of']>;
			readonly metrics: EachInRow<C['metrics'], C['inRowsOf']['resourceName'], C['as']>;
			readonly as?: unknown;
		}
	: C extends CardOnRecord
		? {
				readonly onRecordsOf: unknown;
				readonly through: RecordSchema extends C['metrics'][number]['of']['schema']
					? unknown
					: Refers<C['through'], C['metrics'][number]['of'], C['onRecordsOf']>;
				readonly metrics: unknown;
				readonly startsWith?: unknown;
			}
		: C extends CardBesideList
			? {
					readonly besideListOf: unknown;
					readonly metrics: OfTheList<C['metrics'], C['besideListOf']>;
					readonly startsWith?: unknown;
				}
			: unknown;

export type EachFits<Cs extends readonly AnyCard[]> = {
	readonly [I in keyof Cs]: Fits<Cs[I]>;
};

const hasIn = <Options extends Partial<Record<keyof AnyMetric, string>>>(
	metric: AnyMetric,
	options: Options
) => Struct.keys(options).find((option) => metric[option as keyof AnyMetric] !== undefined);

const checkInRows = (
	metric: AnyMetric,
	{ through, as, inRowsOf: { resourceName } }: CardInRows
) => {
	const { metricName, of } = metric;
	const unfit = hasIn(metric, NOT_IN_A_ROW);
	const unasked = as && hasIn(metric, NO_YES_OR_NO);
	if (unasked) refuse(booleanMistake(metricName, NO_YES_OR_NO[unasked], resourceName));
	if (unfit) refuse(rowMistake(metricName, NOT_IN_A_ROW[unfit], resourceName));
	const field = of.schema.fields[through];
	if (field && holdsReferences(field)) refuse(severalMistake(through, of.resourceName));
};

const placeOf = (card: AnyCard): readonly [AnyResource, string] => {
	if ('inRowsOf' in card) return [card.inRowsOf, 'in the rows'];
	return 'besideListOf' in card
		? [card.besideListOf, 'beside the list']
		: [card.onRecordsOf, 'on a record'];
};

export const checkCards = ({
	panelName,
	cards,
	resources
}: {
	readonly panelName: string;
	readonly cards: readonly AnyCard[];
	readonly resources: readonly AnyResource[];
}) => {
	const shown = cards.flatMap((card) => {
		const [resource, words] = placeOf(card);
		const { resourceName, schema } = resource;
		const place = `${words} of ${resourceName}`;
		const form = 'as' in card && card.as ? ' as yes or no' : '';
		if (!resources.includes(resource))
			refuse(`A card of ${panelName} stands ${place}, which is no resource of the panel`);
		checkMetrics(place, card.metrics, resources);
		return card.metrics.map((metric) => {
			const { metricName, of, by } = metric;
			if ('inRowsOf' in card) checkInRows(metric, card);
			else if (by !== undefined)
				refuse(
					`${metricName} has parts by ${by}, and a card ${place} shows one number. Put it on a dashboard`
				);
			if (!('onRecordsOf' in card)) checkReadings(place, metric);
			if ('startsWith' in card && card.startsWith) checkPeriods(place, metric, [card.startsWith]);
			if ('through' in card) {
				if (targetOf(of.schema.fields[card.through]) !== schema)
					refuse(listMistake(card.through, of.resourceName, resourceName));
			} else if (of !== resource)
				refuse(strangerMistake(metricName, of.resourceName, resourceName));
			return `${metricName} stands ${place}${form}`;
		});
	});
	const twice = repeatedIn(shown);
	if (twice) refuse(`${twice} twice`);
};

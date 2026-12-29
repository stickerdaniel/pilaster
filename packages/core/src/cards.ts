import type { ListOf } from './address.ts';
import { refuse, repeatedIn, type Mistake } from './declare.ts';
import { holdsReferences, targetOf } from './field.ts';
import { checkMetrics, type AnswerOf, type AnyMetric } from './metric.ts';
import type { Period } from './period.ts';
import type { RecordSchema, ReferenceOf } from './record.ts';
import { listMistake, type AnyResource } from './resource.ts';

export interface CardInRows {
	readonly inRowsOf: AnyResource;
	readonly through: string;
	readonly metrics: readonly AnyMetric[];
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

type EachAnswers<Ms extends readonly AnyMetric[]> = {
	readonly [I in keyof Ms]: AnswersEach<Ms[I]>;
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
			readonly metrics: EachAnswers<C['metrics']>;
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

const whyNoRow = ({ average, by, period }: AnyMetric) => {
	if (average !== undefined) return `has an average of ${average}`;
	if (by !== undefined) return `has parts by ${by}`;
	return period === undefined ? 'has no period' : undefined;
};

const checkInRows = ({ inRowsOf, through, metrics }: CardInRows) => {
	const { resourceName, schema } = inRowsOf;
	for (const metric of metrics) {
		const { metricName, of } = metric;
		const reason = whyNoRow(metric);
		if (reason !== undefined)
			refuse(
				`${metricName} ${reason}, and a row of ${resourceName} shows seven days and their sum. Use a metric with a period that counts or has a sum.`
			);
		const field = of.schema.fields[through];
		if (field && holdsReferences(field)) refuse(severalMistake(through, of.resourceName));
		if (targetOf(field) !== schema) refuse(listMistake(through, of.resourceName, resourceName));
	}
};

const checkOneNumber = (place: string, metrics: readonly AnyMetric[]) => {
	for (const { metricName, by } of metrics)
		if (by !== undefined)
			refuse(
				`${metricName} has parts by ${by}, and a card ${place} shows one number. Put it on a dashboard`
			);
};

const placeOf = (card: AnyCard) => {
	if ('inRowsOf' in card)
		return { of: card.inRowsOf, among: 'the rows', place: 'in the rows', shown: 'The rows' };
	if ('besideListOf' in card)
		return {
			of: card.besideListOf,
			among: 'the list',
			place: 'beside the list',
			shown: 'The cards beside the list'
		};
	return {
		of: card.onRecordsOf,
		among: 'the records',
		place: 'on a record',
		shown: 'The cards on a record'
	};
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
	for (const card of cards) {
		const { of, among, place } = placeOf(card);
		const { resourceName } = of;
		const { metrics } = card;
		if (!resources.includes(of))
			refuse(
				`The cards of ${panelName} name ${among} of ${resourceName}, which is no resource of the panel`
			);
		checkMetrics(`${place} of ${resourceName}`, metrics, resources);
		if ('inRowsOf' in card) checkInRows(card);
		else checkOneNumber(`${place} of ${resourceName}`, metrics);
		if ('besideListOf' in card)
			for (const { metricName, of: counted } of metrics)
				if (counted !== of) refuse(strangerMistake(metricName, counted.resourceName, resourceName));
		if ('onRecordsOf' in card)
			for (const { of: counted } of metrics)
				if (targetOf(counted.schema.fields[card.through]) !== of.schema)
					refuse(listMistake(card.through, counted.resourceName, resourceName));
	}
	const twice = repeatedIn(
		cards.flatMap((card) => {
			const { of, shown } = placeOf(card);
			return card.metrics.map(
				({ metricName }) => `${shown} of ${of.resourceName} show ${metricName}`
			);
		})
	);
	if (twice) refuse(`${twice} twice`);
};

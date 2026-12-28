import type { ListOf } from './address.ts';
import { refuse, repeatedIn, type Mistake } from './declare.ts';
import { holdsReferences, targetOf } from './field.ts';
import { checkMetrics, type AnswerOf, type AnyMetric } from './metric.ts';
import type { RecordSchema, ReferenceOf } from './record.ts';
import { listMistake, type AnyResource } from './resource.ts';

export interface CardInRows {
	readonly inRowsOf: AnyResource;
	readonly through: string;
	readonly metrics: readonly AnyMetric[];
}

export type AnyCard = CardInRows;

const severalMistake = <Field extends string, Of extends string>(field: Field, of: Of) =>
	`The field ${field} of ${of} holds a list of references, and a number in a row counts through a field with one reference` as const;

type Through<C extends CardInRows, Of extends AnyResource> = RecordSchema extends Of['schema']
	? unknown
	: C['through'] extends ReferenceOf<Of['schema'], C['inRowsOf']['schema']>
		? C['through'] extends ListOf<Of['schema']>
			? Mistake<ReturnType<typeof severalMistake<C['through'], Of['resourceName']>>>
			: unknown
		: Mistake<
				ReturnType<
					typeof listMistake<C['through'], Of['resourceName'], C['inRowsOf']['resourceName']>
				>
			>;

type AnswersEach<M> = M extends { readonly of: infer Of extends AnyResource }
	? 'each' extends keyof AnswerOf<Of['reads']['tally']>
		? unknown
		: Mistake<`The query tally of ${Of['resourceName']} gives no numbers for each row. Answer it with Admin.TallyWithEach`>
	: unknown;

type EachAnswers<Ms extends readonly AnyMetric[]> = {
	readonly [I in keyof Ms]: AnswersEach<Ms[I]>;
};

export type EachForRows<Cs extends readonly AnyCard[]> = {
	readonly [I in keyof Cs]: {
		readonly inRowsOf: unknown;
		readonly through: Through<Cs[I], Cs[I]['metrics'][number]['of']>;
		readonly metrics: EachAnswers<Cs[I]['metrics']>;
	};
};

const whyNoRow = ({ average, by, period }: AnyMetric) => {
	if (average !== undefined) return `has an average of ${average}`;
	if (by !== undefined) return `has parts by ${by}`;
	return period === undefined ? 'has no period' : undefined;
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
	for (const { inRowsOf, through, metrics } of cards) {
		const { resourceName, schema } = inRowsOf;
		if (!resources.includes(inRowsOf))
			refuse(
				`The cards of ${panelName} name the rows of ${resourceName}, which is no resource of the panel`
			);
		checkMetrics(`in the rows of ${resourceName}`, metrics, resources);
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
	}
	const twice = repeatedIn(
		cards.flatMap(({ inRowsOf, metrics }) =>
			metrics.map(({ metricName }) => `The rows of ${inRowsOf.resourceName} show ${metricName}`)
		)
	);
	if (twice) refuse(`${twice} twice`);
};

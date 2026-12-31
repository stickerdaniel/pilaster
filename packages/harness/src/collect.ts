import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import {
	actionsOf,
	countedBy,
	dashboardScreenOf,
	Description,
	fieldOf,
	inputOf,
	inputsOf,
	keyHashOf,
	listsOf,
	mayCount,
	screenOf,
	seenBy,
	type ActionOf,
	type AnyAction,
	type AnyDashboard,
	type AnyPanel,
	type AnyResource,
	type Asked,
	type Availability,
	type Offers as OfferedRecords,
	type PersonOf,
	type RecordOf,
	type ScreenCase,
	type Source
} from '#repo/core/internal';
import type { Case, Described } from './case.ts';
import {
	answered,
	everyRecord,
	everyRow,
	NotCollected,
	savedBetween,
	type AnySource,
	type AnySources,
	type Records
} from './saved.ts';

type NameIn<P extends AnyPanel> = P['resources'][number]['resourceName'];

type ResourceIn<P extends AnyPanel, Name> = Extract<
	P['resources'][number],
	{ readonly resourceName: Name }
>;

export type SourcesOf<P extends AnyPanel> = {
	readonly [Name in NameIn<P>]: Source<ResourceIn<P, Name>>;
};

type PersonIn<P extends AnyPanel> = {
	[Name in NameIn<P>]: (person: PersonOf<ResourceIn<P, Name>>) => void;
}[NameIn<P>] extends (person: infer Person) => void
	? Person
	: never;

interface Inputs<A extends AnyAction> {
	readonly opened?: ReadonlyArray<Asked<A['command'], A['given']>>;
	readonly sent?: ReadonlyArray<Asked<A['command'], A['given']>>;
}

interface Samples<R extends AnyResource> {
	readonly states: Readonly<Record<string, string>>;
	readonly inputs?: { readonly [A in ActionOf<R> as A['actionName']]?: Inputs<A> };
}

interface Collecting<Person, Sources, Resources, E, R> {
	readonly clock: string;
	readonly persons: Readonly<Record<string, Person>>;
	readonly seesAll: Person;
	readonly start: Effect.Effect<(person: Person) => Effect.Effect<Sources, E, R>, E, R>;
	readonly resources: Resources;
}

interface AnySamples {
	readonly states: Readonly<Record<string, string>>;
	readonly inputs?: { readonly [action in string]?: Inputs<AnyAction> };
}

type AnyCollecting<E, R> = Collecting<
	unknown,
	AnySources,
	Readonly<Record<string, AnySamples>>,
	E,
	R
>;

type Offers = Readonly<Record<string, Availability>>;

interface Read {
	readonly values: object;
	readonly offers: Offers;
	readonly withheld?: readonly string[];
	readonly locked?: readonly string[];
}

type Answer = Result.Result<Description, string>;

const checkSampled = (resource: AnyResource, { states }: AnySamples, records: Records) => {
	const refuse = (why: string) =>
		Effect.fail(new NotCollected({ what: resource.resourceName, why }));
	const known = records.get(resource);
	const lost = Object.entries(states).find(([, id]) => !known?.has(id));
	if (lost) return refuse(`the state "${lost[0]}" names the record ${lost[1]}, which is missing`);
	const sampled = Object.values(states).map((id) => new Map(Object.entries(known?.get(id) ?? {})));
	for (const field of new Set(actionsOf(resource).flatMap(({ when }) => Object.keys(when)))) {
		const { choices } = fieldOf(field, resource.schema.fields[field] ?? Schema.Never);
		const unseen = choices.find(
			(choice) => !sampled.some((record) => String(record.get(field)) === choice)
		);
		if (unseen !== undefined)
			return refuse(`an action depends on ${field}, and no state has a record with "${unseen}"`);
	}
	return Effect.void;
};

const choicesFor = Effect.fn(function* (
	resource: AnyResource,
	source: AnySource,
	action: AnyAction,
	values: Readonly<Record<string, unknown>>
) {
	const choices: Record<string, OfferedRecords> = {};
	if (!resource.reads.choices) return choices;
	for (const { id, relation, follows } of inputsOf(action, resource.schema)) {
		if (!relation) continue;
		choices[id] = { entries: [], complete: true };
		if (follows.some((field) => (values[field] ?? '') === '')) continue;
		const found = yield* answered(
			`The choices of ${id} in ${resource.resourceName}`,
			source.choices(id as never, { search: '', values })
		);
		if (Result.isSuccess(found)) choices[id] = found.success;
	}
	return choices;
});

const send = <E, R>(
	{ resources }: AnyPanel,
	{ start, seesAll }: AnyCollecting<E, R>,
	asked: {
		readonly resource: AnyResource;
		readonly action: AnyAction;
		readonly person: unknown;
		readonly id: string | null;
		readonly typed: object;
	}
) =>
	Effect.gen(function* () {
		const { resource, action, person, id, typed } = asked;
		const { resourceName } = resource;
		const what = `${action.actionName} of ${resourceName}`;
		const sourcesFor = yield* start;
		const [own, all] = [yield* sourcesFor(person), yield* sourcesFor(seesAll)];
		const found =
			id === null ? undefined : yield* answered(what, (all[resourceName] as AnySource).get(id));
		const record = found && Option.getOrUndefined(Result.getOrElse(found, Option.none));
		const input = inputOf<AnyAction>(action, {
			record: record?.record as never,
			typed,
			newId: SecureRandom.uuidV4Unsafe(),
			keyHash: yield* keyHashOf(SecureRandom.uuidV4Unsafe())
		});
		if (Result.isFailure(input)) return Result.fail('InputInvalid');
		const before = yield* everyRecord(resources, all);
		const answer = yield* answered(
			what,
			(own[resourceName] as AnySource).run(
				action as ActionOf<AnyResource>,
				input.success as never,
				{ commandId: SecureRandom.uuidV4Unsafe() }
			)
		);
		if (Result.isFailure(answer)) return Result.fail(answer.failure);
		for (const source of Object.values(own))
			yield* Effect.ignore(source.total({ search: '', filters: {} }));
		const after = yield* everyRecord(resources, all);
		return Result.succeed({
			response: answer.success.response,
			changed: yield* savedBetween(before, after, all)
		});
	});

const dashboardFor = Effect.fn(function* (
	dashboard: AnyDashboard,
	person: unknown,
	sources: AnySources
) {
	const { dashboardName, metrics, startsWith } = dashboard;
	const names: string[] = [];
	const reasons: string[] = [];
	for (const metric of metrics) {
		const { metricName, of } = metric;
		const what = `${metricName} of ${dashboardName}`;
		if (!mayCount(metric, { person, holds: () => true, now: Date.now() })) {
			reasons.push('FieldUnseen');
			continue;
		}
		const source = sources[of.resourceName] as AnySource;
		if (!source.tally) return yield* new NotCollected({ what, why: 'the source has no tally' });
		const counted = yield* answered(what, source.tally(countedBy(metric, startsWith)));
		if (Result.isSuccess(counted)) names.push(metricName);
		else reasons.push(counted.failure);
	}
	const [reason = 'NotOffered'] = reasons;
	return names.length > 0
		? dashboardScreenOf(dashboard, names)
		: Description.cases.Refused.make({
				resource: dashboardName,
				operation: 'dashboard',
				name: null,
				reason
			});
});

const collectAll = Effect.fn(function* <E, R>(panel: AnyPanel, collecting: AnyCollecting<E, R>) {
	const { clock, persons, seesAll, start } = collecting;
	const samplesOf = ({ resourceName }: AnyResource) =>
		collecting.resources[resourceName] ?? { states: {} };
	const sourcesFor = yield* start;
	const records = yield* everyRecord(panel.resources, yield* sourcesFor(seesAll));
	for (const resource of panel.resources)
		yield* checkSampled(resource, samplesOf(resource), records);

	const described: Described[] = [];
	for (const [name, person] of Object.entries(persons)) {
		const sources = yield* sourcesFor(person);
		for (const dashboard of panel.dashboards) {
			const description = yield* dashboardFor(dashboard, person, sources);
			const { resource, operation } = description;
			const at = { resource, operation, name: null, state: null, inputs: {}, sent: false };
			described.push({ case: { person: name, clock, ...at }, description });
		}
		for (const resource of panel.resources) {
			const { resourceName } = resource;
			const source = sources[resourceName] as AnySource;
			const { states, inputs = {} } = samplesOf(resource);

			const add = (
				at: Pick<Case, 'operation' | 'name' | 'state'> & Partial<Pick<Case, 'inputs' | 'sent'>>,
				answer: Answer
			) => {
				const place = { resource: resourceName, operation: at.operation, name: at.name };
				described.push({
					case: { person: name, clock, inputs: {}, sent: false, ...at, ...place },
					description: Result.getOrElse(answer, (reason) =>
						Description.cases.Refused.make({ ...place, reason })
					)
				});
			};
			const screen = (
				on: 'list' | 'detail' | AnyAction,
				values: object,
				available: Offers,
				more: Pick<
					ScreenCase<AnyResource>,
					'choices' | 'records' | 'lists' | 'withheld' | 'locked'
				> = {}
			) => screenOf(panel, resource, { on, person, values, available, ...more } as never);

			const [sort = 'id'] = seenBy(resource, person).sorts;
			const rows = yield* answered(`The list of ${resourceName}`, everyRow(source, sort));
			const alone = yield* answered(`The actions of ${resourceName}`, source.available);
			const aloneOffers: Offers = Result.getOrElse(alone, () => ({}));
			const list = { operation: 'list', name: null } as const;
			add(
				{ ...list, state: null },
				Result.map(rows, (rows) => {
					const by = { by: sort, descending: false };
					const records = { ids: [...rows.keys()], all: true, sort: by };
					return screen('list', {}, aloneOffers, { records });
				})
			);

			const actions = actionsOf(resource);
			const addAction = Effect.fn(function* (
				action: AnyAction,
				state: string | null,
				id: string | null,
				record: Result.Result<Read, string>
			) {
				const { actionName } = action;
				const operation =
					action === resource.create ? 'create' : action === resource.update ? 'update' : 'action';
				const at = { operation, name: actionName, state } as const;
				const { opened = [{}], sent = [{}] } = inputs[actionName] ?? {};
				const offered = Result.flatMap(record, (read) => {
					const offer = read.offers[actionName];
					return offer?._tag === 'Open'
						? Result.succeed(read)
						: Result.fail(offer?._tag === 'Blocked' ? offer.reason._tag : 'NotOffered');
				});
				for (const typed of opened) {
					const asked = Result.map(offered, ({ values, withheld, locked }) => ({
						values: { ...values, ...typed },
						withheld,
						locked
					}));
					const choices = Result.isSuccess(asked)
						? yield* choicesFor(resource, source, action, asked.success.values)
						: {};
					add(
						{ ...at, inputs: typed as Case['inputs'] },
						Result.map(asked, ({ values, withheld, locked }) =>
							screen(action, values, {}, { choices, withheld, locked })
						)
					);
				}
				for (const typed of sent) {
					const answer = yield* Effect.scoped(
						send(panel, collecting, { resource, action, person, id, typed })
					);
					add(
						{ ...at, inputs: typed as Case['inputs'], sent: true },
						Result.map(answer, (saved) =>
							Description.cases.Answered.make({
								resource: resourceName,
								operation,
								name: actionName,
								...saved
							})
						)
					);
				}
			});

			for (const action of actions.filter(({ on }) => !on))
				yield* addAction(
					action,
					null,
					null,
					Result.map(alone, (offers) => ({ values: {}, offers }))
				);

			for (const [state, id] of Object.entries(states)) {
				const row = Result.flatMap(rows, (rows) =>
					Result.fromNullishOr(rows.get(id), () => 'NotListed')
				);
				add(
					{ ...list, state },
					Result.map(row, ({ record, available, withheld, locked }) =>
						screen('list', record, { ...aloneOffers, ...available }, { withheld, locked })
					)
				);
				const read = yield* answered(`The record ${id} of ${resourceName}`, source.get(id));
				const page = Result.flatMap(read, (found) =>
					Result.fromOption(found, () => 'NotFound')
				).pipe(
					Result.map(({ record, available, removed, withheld, locked }) => ({
						values: record as RecordOf<AnyResource['schema']>,
						offers: (removed ? {} : available) as Offers,
						withheld,
						locked
					}))
				);
				const lists: string[] = [];
				for (const { name, resource: other, through } of listsOf(resource)) {
					const total = yield* answered(
						`The list ${name} of ${resourceName}`,
						(sources[other.resourceName] as AnySource).total({
							search: '',
							filters: { [through]: [id] }
						})
					);
					if (Result.isSuccess(total)) lists.push(name);
				}
				add(
					{ operation: 'detail', name: null, state },
					Result.map(page, ({ values, offers, withheld, locked }) =>
						screen('detail', values, offers, { lists, withheld, locked })
					)
				);
				for (const action of actions.filter(({ on }) => on))
					yield* addAction(action, state, id, page);
			}
		}
	}
	return described;
});

export const collect = <P extends AnyPanel, E, R>(
	panel: P,
	collecting: Collecting<
		PersonIn<P>,
		SourcesOf<P>,
		{ readonly [Name in NameIn<P>]: Samples<ResourceIn<P, Name>> },
		E,
		R
	>
): Effect.Effect<readonly Described[], E | NotCollected, R | Scope.Scope> =>
	collectAll(panel, collecting as unknown as AnyCollecting<E, R>);

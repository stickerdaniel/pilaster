import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Result from 'effect/Result';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { Command, Query, UiSchema } from 'effect/ui';
import * as Admin from '#repo/core';
import { untilAnswered } from '../action/run.ts';
import { Caller } from '../session/sessions.ts';

type Reads = Admin.AnyResource['reads'];

type ReplyOf<C extends Admin.Command> = C extends Admin.Command ? Admin.Answer<C>['reply'] : never;

const untilReachable = (result: AsyncResult.AsyncResult<unknown, { readonly _tag: string }>) =>
	AsyncResult.isFailure(result) &&
	Option.exists(AsyncResult.error(result), ({ _tag }) => _tag === 'Unknown' || _tag === 'TimedOut')
		? '2 seconds'
		: undefined;

export const fresh = { staleTime: 0, refetchInterval: untilReachable } as const;

const failureSchema = <R extends Admin.AnyResource, Read extends keyof Reads>(
	{ reads }: R,
	read: Read
) => {
	const refused = reads[read]?.middleware.map(({ error }) => error) ?? [];
	return Schema.Union([
		Schema.TaggedStruct('Denied', {
			rights: Schema.Array(Schema.String),
			error: Schema.Union(refused)
		}),
		Schema.TaggedStruct('Rejected', { rejection: Schema.Unknown }),
		Schema.TaggedStruct('Unknown', {}),
		Schema.TaggedStruct('TimedOut', {}),
		Schema.TaggedStruct('CursorRefused', {})
	]) as unknown as Schema.Codec<Admin.ReadFailure<R, Read>>;
};

const filteredFields = ({ schema, filters }: Admin.AnyResource) => ({
	search: Schema.String,
	filters: Schema.Struct(
		Object.fromEntries(
			filters.map((field) => [field, Schema.optional(schema.fields[field] ?? Schema.Never)])
		)
	)
});

const rowFields = (resource: Admin.AnyResource) => {
	const actions = Admin.actionsOf(resource).filter(({ on }) => on);
	return {
		record: resource.schema,
		labels: Schema.Record(Schema.String, Schema.String),
		available: Admin.Available(
			actions.map(({ actionName }) => actionName),
			Schema.Union(actions.flatMap(({ command }) => command.rejects))
		)
	};
};

const Cursor = Schema.NullOr(Schema.String);

const schemasOf = <R extends Admin.AnyResource>(resource: R) => {
	const filtered = filteredFields(resource);
	const row = rowFields(resource);
	const alone = Admin.actionsOf(resource).filter(({ on }) => !on);
	const commands = Admin.actionsOf(resource).map(({ command }) => command);
	return {
		filtered: Schema.Struct(filtered) as unknown as Schema.Codec<Admin.Filtered<R>, unknown>,
		listing: Schema.Struct({
			...filtered,
			sort: Schema.Struct({ by: Schema.String, descending: Schema.Boolean }),
			take: Admin.PageSize
		}) as unknown as Schema.Codec<Admin.Listing<R>, unknown>,
		page: Schema.Struct({
			entries: Schema.Array(Schema.Struct(row)),
			previous: Cursor,
			next: Cursor
		}) as unknown as Schema.Codec<Admin.Page<R>, unknown>,
		found: Schema.NullOr(
			Schema.Struct({
				...row,
				removed: Schema.Boolean,
				history: Schema.Array(Admin.HistoryEntry)
			})
		) as unknown as Schema.Codec<Admin.Found<R> | null, unknown>,
		available: Admin.Available(
			alone.map(({ actionName }) => actionName)
		) as unknown as Schema.Codec<Admin.AvailableAlone<R>, unknown>,
		record: Schema.NullOr(resource.schema) as unknown as Schema.Codec<
			Admin.RecordOf<R['schema']> | null,
			unknown
		>,
		reply: Schema.Union([
			...commands.flatMap(({ reply }) => reply ?? []),
			Schema.Undefined
		]) as unknown as Schema.Codec<ReplyOf<Admin.ActionOf<R>['command']>, unknown>,
		rejection: Schema.Union(commands.flatMap(({ rejects }) => rejects)) as unknown as Schema.Codec<
			Admin.RejectionOf<Admin.ActionOf<R>['command']>,
			unknown
		>
	};
};

interface SourceOf<Name extends string> {
	readonly '~ui/Source': Name;
}

export const queriesOf = <R extends Admin.AnyResource>(resource: R) => {
	const name = resource.resourceName as R['resourceName'];
	const { filtered, listing, page, found, available, record, reply, rejection } =
		schemasOf(resource);

	const Source = Context.Service<SourceOf<R['resourceName']>, Admin.Source<R>>()(`${name}/Source`);

	class ReadPage extends Query.Service<ReadPage>()(`${name}/ReadPage`, {
		args: { listing, cursor: Cursor },
		success: page,
		error: failureSchema(resource, 'list') as unknown as Schema.Codec<
			Admin.ListFailure<R>,
			unknown
		>,
		...fresh,
		idleTimeToLive: '1 second'
	}) {}

	class CountRecords extends Query.Service<CountRecords>()(`${name}/CountRecords`, {
		args: { filtered },
		success: Schema.Int,
		error: failureSchema(resource, 'total'),
		...fresh,
		persist: true
	}) {}

	class FindLastPage extends Query.Service<FindLastPage>()(`${name}/FindLastPage`, {
		args: { listing },
		success: Cursor,
		error: failureSchema(resource, 'lastPage'),
		...fresh
	}) {}

	class ReadRecord extends Query.Service<ReadRecord>()(`${name}/ReadRecord`, {
		args: { id: Schema.String },
		success: found,
		error: failureSchema(resource, 'record'),
		...fresh
	}) {}

	class ReadAvailable extends Query.Service<ReadAvailable>()(`${name}/ReadAvailable`, {
		success: available,
		error: failureSchema(resource, 'available'),
		...fresh
	}) {}

	const Answer = UiSchema.TaggedEnum({
		Saved: { reply, at: Schema.Number },
		Refused: { rejection },
		Denied: {},
		Invalid: { inputs: Schema.Array(Schema.String) },
		Unanswered: { commandId: Schema.String }
	});

	class RunAction extends Command.Service<RunAction>()(`${name}/RunAction`, {
		args: {
			action: Schema.String,
			record,
			typed: Schema.Record(Schema.String, Schema.Unknown),
			commandId: Schema.NullOr(Schema.String)
		},
		success: Answer,
		invalidates: () => [ReadPage, CountRecords, FindLastPage, ReadRecord]
	}) {}

	const layer = Layer.unwrap(
		Effect.gen(function* () {
			const source = yield* Source;
			const { whileSignedIn } = yield* Caller;
			return Layer.mergeAll(
				ReadPage.toLayer(({ listing, cursor }) => whileSignedIn(source.list(listing, cursor))),
				CountRecords.toLayer(({ filtered }) => whileSignedIn(source.total(filtered))),
				FindLastPage.toLayer(({ listing }) => whileSignedIn(source.lastPage(listing))),
				ReadRecord.toLayer(({ id }) => Effect.map(whileSignedIn(source.get(id)), Option.getOrNull)),
				ReadAvailable.toLayer(() => whileSignedIn(source.available)),
				RunAction.toLayer(
					Effect.fn(function* ({ action: name, record, typed, commandId: earlier }) {
						const action = Admin.actionsOf(resource).find(
							({ actionName }) => actionName === name
						) as Admin.ActionOf<R>;
						const commandId = earlier ?? (yield* Effect.sync(() => SecureRandom.uuidV4Unsafe()));
						const input = Admin.inputOf<Admin.AnyAction>(action, {
							record: record as never,
							typed,
							commandId
						});
						if (Result.isFailure(input)) {
							const inputs = Admin.refusedInputs(action, input.failure);
							return inputs.length > 0
								? Answer.Invalid({ inputs })
								: yield* Effect.die(input.failure);
						}
						const sent = yield* Effect.result(
							whileSignedIn(
								untilAnswered(source.run(action, input.success as never, { commandId }))
							)
						);
						if (sent._tag === 'Success') {
							const at = yield* Clock.currentTimeMillis;
							return Answer.Saved({ reply: sent.success.reply as never, at });
						}
						if (sent.failure._tag === 'Rejected')
							return Answer.Refused({ rejection: sent.failure.rejection });
						return sent.failure._tag === 'Denied'
							? Answer.Denied()
							: Answer.Unanswered({ commandId });
					})
				)
			);
		})
	);

	return {
		Source,
		ReadPage,
		CountRecords,
		FindLastPage,
		ReadRecord,
		ReadAvailable,
		RunAction,
		Answer,
		layer
	};
};

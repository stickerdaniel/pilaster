import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import type { AnyResource, Description, Row, Source } from '#repo/core/internal';
import { textOf } from './case.ts';

export class NotCollected extends Schema.TaggedError<NotCollected>()('NotCollected', {
	what: Schema.String,
	why: Schema.String
}) {
	override get message() {
		return `${this.what}: ${this.why}`;
	}
}

export type AnySource = Source<AnyResource>;
export type AnySources = Readonly<Record<string, AnySource>>;

type Values = Readonly<Record<string, Schema.Json>>;
type Saved = Extract<Description, { readonly _tag: 'Answered' }>['changed'][number];

interface Failure {
	readonly _tag: string;
	readonly error?: unknown;
	readonly rejection?: unknown;
}

const isTagged = Schema.is(Schema.Struct({ _tag: Schema.String }));

export const answered = Effect.fnUntraced(function* <A, E extends Failure, R>(
	what: string,
	call: Effect.Effect<A, E, R>
) {
	const result = yield* Effect.result(call);
	if (Result.isSuccess(result)) return Result.succeed(result.success);
	const { _tag, error, rejection } = result.failure;
	const refusal = _tag === 'Denied' ? error : _tag === 'Rejected' ? rejection : undefined;
	if (isTagged(refusal)) return Result.fail(refusal._tag);
	return yield* new NotCollected({ what, why: `the source answers ${_tag}` });
});

export const everyRow = Effect.fn(function* (source: AnySource, sort: string) {
	const rows = new Map<string, Row<AnyResource>>();
	const by = { by: sort, descending: false };
	let cursor: string | null = null;
	do {
		const page: Effect.Success<ReturnType<AnySource['list']>> = yield* source.list(
			{ search: '', filters: {}, sort: by, take: 100 },
			cursor
		);
		for (const row of page.entries) rows.set(row.record.id, row);
		cursor = page.next;
	} while (cursor !== null);
	return rows;
});

const valuesOf = ({ schema }: AnyResource, record: object) =>
	Schema.encodeUnknownSync(Schema.toCodecJson(schema as unknown as Schema.Codec<object>))(
		record
	) as Values;

export type Records = ReadonlyMap<AnyResource, ReadonlyMap<string, Values>>;

export const everyRecord = Effect.fn(function* (
	resources: readonly AnyResource[],
	sources: AnySources
) {
	const records = new Map<AnyResource, ReadonlyMap<string, Values>>();
	for (const resource of resources) {
		const { resourceName, sorts } = resource;
		const what = `Every record of ${resourceName}`;
		const read = everyRow(sources[resourceName] as AnySource, sorts[0] ?? 'id');
		const rows = yield* answered(what, read);
		if (Result.isFailure(rows))
			return yield* new NotCollected({
				what,
				why: `the person who sees all is refused with ${rows.failure}`
			});
		const values = [...rows.success].map(
			([id, { record }]) => [id, valuesOf(resource, record)] as const
		);
		records.set(resource, new Map(values));
	}
	return records;
});

const isSame = (a: unknown, b: unknown) => textOf(a) === textOf(b);

const createdIn = (resource: string, rows: readonly Values[]): readonly Saved[] =>
	rows
		.map((values) => Struct.omit(values, ['id']))
		.toSorted((a, b) => (textOf(a) < textOf(b) ? -1 : 1))
		.map((values, index) => ({
			resource,
			id: index === 0 ? 'new' : `new ${index + 1}`,
			how: 'created',
			values
		}));

const changedIn = (resource: string, id: string, was: Values, is: Values): readonly Saved[] => {
	const values = Object.fromEntries(
		Object.entries(is).filter(([field, value]) => !isSame(value, was[field]))
	);
	return Object.keys(values).length > 0 ? [{ resource, id, how: 'changed', values }] : [];
};

export const savedBetween = Effect.fn(function* (
	before: Records,
	after: Records,
	sources: AnySources
) {
	const saved: Saved[] = [];
	for (const [resource, old] of before) {
		const { resourceName } = resource;
		const now = after.get(resource) ?? new Map<string, Values>();
		saved.push(
			...createdIn(
				resourceName,
				[...now].flatMap(([id, values]) => (old.has(id) ? [] : [values]))
			)
		);
		for (const [id, was] of old) {
			const listed = now.get(id);
			if (listed) {
				saved.push(...changedIn(resourceName, id, was, listed));
				continue;
			}
			const what = `The record ${id} of ${resourceName}`;
			const left = yield* answered(what, (sources[resourceName] as AnySource).get(id));
			const found = Result.isSuccess(left) ? Option.getOrUndefined(left.success) : undefined;
			saved.push(
				...(found && !found.removed
					? changedIn(resourceName, id, was, valuesOf(resource, found.record))
					: [{ resource: resourceName, id, how: 'removed' as const, values: {} }])
			);
		}
	}
	return saved;
});

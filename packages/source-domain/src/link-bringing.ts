import type * as Domain from '@alchemy.run/domain';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import {
	pathsAt,
	readIssues,
	unfitIn,
	unusedIn,
	unusedValueOf,
	type RecordChecks,
	type RecordSchema
} from '#repo/core/internal';
import { brokenBy } from './broken-check.ts';
import { deletedIn } from './deletion.ts';
import { initialsOf, type Actor } from './flat.ts';
import { importOnce, type Imports } from './importing.ts';
import { endIdOf, linkIdOf } from './link-ids.ts';
import type { Bringing, LinkParts } from './link.ts';

type Values = Readonly<Record<string, unknown>>;
type Host = Context.Key<never, Imports>;
type Added = new (added: { readonly record: object; readonly by: Actor }) => object;

const AT_ONCE = { concurrency: 8 } as const;

const problemsWith = (schema: RecordSchema, { filters }: RecordChecks) => {
	const { fields } = schema;
	const read = Schema.decodeUnknownResult(Schema.toType(schema), { errors: 'all' });
	return (record: Values): readonly string[] => {
		const fit = read(record);
		if (Result.isSuccess(fit))
			return unfitIn({ fields, filters }, record).map(
				({ at, text }) => `${at.join(', ')}: ${text}`
			);
		return readIssues(fit.failure.issue).issues.map(({ path = [], message }) => {
			const steps = path.map((step) => String(typeof step === 'object' ? step.key : step));
			const at = pathsAt(fields, steps, record).join(', ');
			return `${at}: ${message || 'This value does not fit the field.'}`;
		});
	};
};

export const bringTo =
	(
		aggregate: Host,
		parts: LinkParts,
		{
			name,
			schema,
			shown,
			checks
		}: {
			readonly name: string;
			readonly schema: RecordSchema;
			readonly shown: RecordSchema;
			readonly checks: RecordChecks;
		},
		recordsOf: (field: string) => Domain.Aggregate.Any
	) =>
	(links: readonly Values[], { commandId, by = { id: '', name: 'Import' } }: Bringing) =>
		Effect.gen(function* () {
			const { between, End, Grew, Added } = parts;
			const problemsIn = problemsWith(schema, checks);
			const idOf = (values: Values) =>
				linkIdOf([String(values[between[0]]), String(values[between[1]])]);
			const hosts = yield* aggregate;
			const lists = yield* End as unknown as Host;
			const ends = yield* Effect.forEach(between, (field) =>
				Effect.map(recordsOf(field) as unknown as Host, (records) => ({ field, records }))
			);
			const isDeleted = (values: Values) =>
				Effect.map(
					Effect.forEach(ends, ({ field, records }) => records.get(String(values[field]))),
					(states) => states.some((state) => deletedIn(state) !== undefined)
				);
			const heldIn = (id: string) =>
				Effect.map(
					lists.get(id),
					(state) => state as { readonly ids: readonly string[]; readonly closed: boolean }
				);
			const filledUp = (values: Values): Values => {
				const started = { ...initialsOf(schema), ...values };
				const unused = [...unusedIn(shown, started)].filter((field) => !(field in values));
				return {
					...started,
					...Object.fromEntries(unused.map((field) => [field, unusedValueOf(shown, field)]))
				};
			};
			const refusalOf = Effect.fnUntraced(function* (values: Values) {
				const id = idOf(values);
				if ((yield* hosts.get(id)) !== null) return [];
				const problems = yield* Effect.sync(() => problemsIn({ ...filledUp(values), id })).pipe(
					Effect.catchDefect((defect) => Effect.succeed([brokenBy(defect)]))
				);
				if (problems.length === 0 || (yield* isDeleted(values))) return [];
				return [`${id}, ${problems.join(' ')}`];
			});
			const bring = (values: Values) =>
				Effect.gen(function* () {
					if (yield* isDeleted(values)) return;
					const id = idOf(values);
					const sides = between.map((field) => endIdOf(field, String(values[field])));
					const once = `${commandId}/${id}`;
					yield* Effect.forEach(
						sides,
						(side) =>
							Effect.flatMap(heldIn(side), ({ ids }) =>
								ids.includes(id)
									? Effect.void
									: importOnce(lists, side, () => new Grew({ ids: [id] }), once)
							),
						{ discard: true }
					);
					const held = yield* Effect.forEach(sides, heldIn);
					if (held.some(({ closed }) => closed)) return;
					yield* importOnce(
						hosts,
						id,
						(version, state) =>
							state === null
								? new (Added as unknown as Added)({
										record: { ...filledUp(values), id, revision: version + 1 },
										by
									})
								: undefined,
						once
					);
				});
			const refused = (yield* Effect.forEach(links, refusalOf, AT_ONCE)).flat();
			if (refused.length > 0)
				return yield* Effect.die(
					new Error(`The schema of ${name} refuses these links:\n${refused.join('\n')}`)
				);
			yield* Effect.forEach(links, bring, { ...AT_ONCE, discard: true });
		});

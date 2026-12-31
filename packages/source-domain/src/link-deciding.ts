import type * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import { decidingWith, type Asked, type Read, type Rules } from './deciding.ts';
import type { Actor } from './flat.ts';
import { linkIdOf, type Pair } from './link-ids.ts';
import type { LinkHeld, LinkParts } from './link.ts';
import { nameOfRead } from './named.ts';
import type { Listed } from './origin.ts';
import { checkChosen, isShownTo } from './references.ts';
import { LinkExists, RecordMissing, RecordUnfit, ReferenceRefused } from './refusals.ts';
import { isInSight, type AnyRecord } from './sight.ts';

export type LinkStep = 'add' | 'update' | 'remove';

interface LinkRules extends Pick<
	Rules,
	| 'name'
	| 'schema'
	| 'shown'
	| 'guarded'
	| 'checks'
	| 'edits'
	| 'asking'
	| 'holds'
	| 'ChangedMeanwhile'
> {
	readonly parts: LinkParts;
	readonly rejects: readonly unknown[];
}

interface LinkSent {
	readonly input: { readonly id: string } & { readonly [input in string]?: unknown };
	readonly pairs: readonly Pair[];
	readonly targets: readonly [Listed, Listed];
	readonly relations: readonly Asked[];
	readonly reads: Readonly<Record<string, readonly Read[]>>;
}

type Happened = new (happened: { readonly record: object; readonly by: Actor }) => object;

const heldIn = (state: unknown) =>
	typeof state === 'object' && state !== null && 'record' in state ? (state as LinkHeld) : null;

const textOf = (record: AnyRecord, field: string) => String(record[field]);

const signatureOf = ({ id, name }: Actor) => ({ id, name });

export const linkDecidingWith = ({ parts, rejects, ...rules }: LinkRules) => {
	const { asking, holds, guarded } = rules;
	const { between, Added, Updated, Removed, Grew } = parts;
	const { decide, begin, checkValues, choicesIn, broughtFrom } = decidingWith({
		...rules,
		decide: {},
		events: { Created: Added, Updated, Archived: Removed, Restored: Removed },
		deletion: undefined,
		files: undefined,
		isLink: true,
		rejects: { update: rejects, archive: [], restore: [] },
		restoring: ''
	});

	const seesEnds = (
		person: Actor,
		[first, second]: Pair,
		{ targets, reads }: Pick<LinkSent, 'targets' | 'reads'>
	) =>
		[
			{ id: first, among: reads['first'], target: targets[0] },
			{ id: second, among: reads['second'], target: targets[1] }
		].every(({ id, among = [], target }) =>
			isShownTo(holds, person, target, among.find((read) => read.id === id)?.state ?? null)
		);

	const withEnds = (reads: LinkSent['reads']) => ({
		...reads,
		[nameOfRead(between[0])]: reads['first'] ?? [],
		[nameOfRead(between[1])]: reads['second'] ?? []
	});

	const open = Effect.fnUntraced(function* (sent: LinkSent) {
		const person = yield* asking;
		const [link] = sent.reads['links'] ?? [];
		const [pair] = sent.pairs;
		const held = heldIn(link?.state);
		if (!link || !pair || !held || !isInSight(guarded, person, held.record))
			return yield* new RecordMissing();
		if (!seesEnds(person, pair, sent)) return yield* new RecordMissing();
		return { person, link, held };
	});

	const add = Effect.fn(function* (command: Domain.Command.Any, sent: LinkSent) {
		const { input, pairs, targets, relations, reads } = sent;
		const { chosen = between[1], ...values } = input as LinkSent['input'] & {
			readonly chosen?: string;
		};
		if (pairs.length === 0)
			return yield* new RecordUnfit({
				problems: [
					{
						fields: [chosen],
						text: 'This would be more than 50 links at once. Choose fewer, and add the others after that.'
					}
				]
			});
		const person = yield* asking;
		const choices = choicesIn(command as never, relations, input, withEnds(reads), []);
		const ends = between.map((field, at) => ({ field, target: targets[at as 0 | 1] }));
		const brought = broughtFrom([...relations, ...ends], withEnds(reads))(person);
		const links = new Map((reads['links'] ?? []).map((link) => [link.id, link]));
		const begun = yield* Effect.forEach(pairs, (pair) => {
			const id = linkIdOf(pair);
			const link = links.get(id);
			const ends = { [between[0]]: pair[0], [between[1]]: pair[1] };
			return Effect.map(
				begin(person, { ...values, ...ends, id }, { revision: (link?.version ?? 0) + 1 }, brought),
				(made) => ({ ...made, id, link, held: heldIn(link?.state) })
			);
		});
		const asked = [...new Set(begun.flatMap((made) => made.chosen))].filter(
			(field) => !between.includes(field)
		);
		const sides = [reads['first'] ?? [], reads['second'] ?? []].flatMap((side, at) =>
			side.map(({ id, state }) => ({
				field: between[at as 0 | 1],
				target: targets[at as 0 | 1],
				id,
				state
			}))
		);
		const refusedBy = (check: Effect.Effect<void, ReferenceRefused | RecordUnfit>) =>
			Effect.catchTag(
				Effect.as(check, [] as ReferenceRefused['chosen']),
				'ReferenceRefused',
				(refusal) => Effect.succeed(refusal.chosen)
			);
		const ofEnds = yield* refusedBy(checkChosen(holds, person, sides));
		const ofOthers = yield* refusedBy(choices.check(person, asked));
		const taken = begun.flatMap(({ id, held }) => (held ? [{ id, record: held.record }] : []));
		const hidden = taken.flatMap(({ record }) =>
			isInSight(guarded, person, record) ? [] : [String(record[chosen])]
		);
		const refused = [
			...sides.flatMap(({ field, id }) =>
				ofEnds.some((each) => each.field === field && each.id === id) ||
				(field === chosen && hidden.includes(id))
					? [{ field, id }]
					: []
			),
			...ofOthers
		];
		if (refused.length > 0) return yield* new ReferenceRefused({ chosen: refused });
		const unfit = yield* Effect.forEach(begun, ({ record }) =>
			refusedBy(choices.fit(person, record))
		);
		if (unfit.flat().length > 0) return yield* new ReferenceRefused({ chosen: unfit.flat() });
		yield* Effect.forEach(begun, (made) => checkValues(person, made), { discard: true });
		const across = between.find((field) => field !== chosen) ?? between[0];
		const hasSeveral = new Set(begun.map(({ record }) => textOf(record, across))).size > 1;
		if (taken.length > 0)
			return yield* new LinkExists({
				chosen: taken.map(({ id, record }) => ({
					field: chosen,
					id: String(record[chosen]),
					link: id,
					...(hasSeveral && { other: { field: across, id: textOf(record, across) } })
				}))
			});
		const by = signatureOf(person);
		const lists = (reads['lists'] ?? []).flatMap((list) => {
			const held = new Set((list.state as { readonly ids: readonly string[] }).ids);
			const ids = begun.flatMap(({ id, record }) =>
				between.some((field) => list.id === `${field}/${textOf(record, field)}`) && !held.has(id)
					? [id]
					: []
			);
			return ids.length > 0 ? [list.record(new Grew({ ids }))] : [];
		});
		return [
			...begun.flatMap(({ link, record }) =>
				link ? [link.record(new (Added as unknown as Happened)({ record, by }))] : []
			),
			...lists
		];
	});

	const update = Effect.fn(function* (command: Domain.Command.Any, sent: LinkSent) {
		const { link, held } = yield* open(sent);
		const { input, relations, reads } = sent;
		const events = yield* decide(command, 'update', {
			held,
			input,
			relations,
			reads: withEnds(reads)
		});
		return events.map(link.record);
	});

	const remove = Effect.fn(function* (_: Domain.Command.Any, sent: LinkSent) {
		const { person, link, held } = yield* open(sent);
		const record = { ...held.record, revision: held.record.revision + 1 };
		return [link.record(new (Removed as unknown as Happened)({ record, by: signatureOf(person) }))];
	});

	const steps = { add, update, remove };
	return (command: Domain.Command.Any, step: LinkStep, sent: LinkSent) =>
		steps[step](command, sent) as Effect.Effect<readonly unknown[], unknown, unknown>;
};

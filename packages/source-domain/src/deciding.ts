import type * as Domain from '@alchemy.run/domain';
import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import * as Option from 'effect/Option';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import {
	copiedFrom,
	differencesIn,
	hasDefault,
	holdsEntries,
	holdsReferences,
	idsIn,
	inputValuesOf,
	limitOf,
	mergedInto,
	MOST_REFERENCES,
	NO_CHECKS,
	offersIn,
	ownerOf,
	partsHeldIn,
	partsIn,
	pathOf,
	referredIn,
	refuse,
	secretsIn,
	statesInUse,
	unusedValueOf,
	useIn,
	staysClosed,
	type Command,
	type RecordChecks,
	type RecordSchema,
	type Relation
} from '#repo/core/internal';
import { heldFilesIn, lastAskedIn, type Attaching, type HeldFile } from './attaching.ts';
import { deletedIn, type DeletedState, type Deletion } from './deletion.ts';
import { checkChosen, isShownTo, seesDeletion, type Chosen } from './references.ts';
import { initialsOf, unsentIn, type Actor } from './flat.ts';
import { filingOf, type Announced } from './files/filing.ts';
import { fitOf, type Beside } from './fit.ts';
import { fitsWith, sentAlong } from './fitting.ts';
import { guardOf } from './guard.ts';
import { touchedMeanwhile } from './meanwhile.ts';
import type { SecretParts } from './secret-parts.ts';
import type { Ordering } from './ordering.ts';
import { listedFor, mayOpenWith, type Listed, type Reference } from './origin.ts';
import { LONGEST_PLACE, placeBetween } from './place-between.ts';
import { addedIn, namedIn, nameOfRead, type Holds } from './named.ts';
import {
	FileRefused,
	FieldClosed,
	FieldUnseen,
	GapFull,
	OrderChanged,
	RecordArchived,
	RecordExists,
	RecordIdRefused,
	RecordMissing,
	RecordNotArchived,
	RecordOutOfSight,
	RecordTaken,
	RecordUnfit,
	ReferenceRefused,
	type ChangedMeanwhile,
	type Touch
} from './refusals.ts';
import {
	closedAmong,
	isInSight,
	outOfSightBy,
	seenPartOf,
	withheldFrom,
	type AnyRecord,
	type AnySighted
} from './sight.ts';
import { Standing, type Gone, type Lost } from './standing.ts';
import {
	PilasterValueTaken,
	placeOf,
	printOf,
	unreadMistake,
	type Sole,
	type Taken
} from './taken.ts';
import { tell } from './told.ts';
import { usesWith, type Sources } from './using.ts';

export interface Held {
	readonly record: AnyRecord & { readonly revision: number; readonly archived?: boolean };
	readonly touched: readonly Touch[];
	readonly archivedBy?: string | null;
}

export interface Snapshot {
	readonly record: Held['record'];
	readonly by: Actor;
}

export interface Read {
	readonly id: string;
	readonly state: unknown;
	readonly version: number;
	readonly record: (event: unknown) => unknown;
}

type Reads = Readonly<Record<string, readonly Read[]>>;

export interface Asked extends Relation {
	readonly name: string;
	readonly target: Listed;
}

type Values = Readonly<Record<string, unknown>>;

export interface Choices {
	readonly check: (
		person: Actor,
		fields: readonly string[],
		stored?: AnyRecord
	) => Effect.Effect<void, ReferenceRefused | RecordUnfit>;
	readonly fit: (
		person: Actor,
		edited: AnyRecord,
		stored?: AnyRecord
	) => Effect.Effect<void, ReferenceRefused>;
	readonly files: readonly HeldFile[];
	readonly brought: (person: Actor) => Sources['brought'];
}

type Decider = (
	held: never,
	input: never,
	choices: Choices
) => Effect.Effect<readonly unknown[], unknown, unknown>;

export type Step =
	| 'create'
	| 'update'
	| 'archive'
	| 'restore'
	| 'delete'
	| 'request'
	| 'sweep'
	| 'reorder'
	| 'show'
	| 'own';

export interface Sent {
	readonly held: unknown;
	readonly input: object;
	readonly relations: readonly Asked[];
	readonly reads: Reads;
}

interface Taking {
	readonly id: string;
	readonly held: unknown;
	readonly events: readonly unknown[];
	readonly taken: readonly Read[] | undefined;
}

type EventClass = new (snapshot: Snapshot) => object;

export interface Rules {
	readonly schema: RecordSchema;
	readonly shown: RecordSchema;
	readonly guarded: AnySighted;
	readonly checks: RecordChecks;
	readonly edits: Schema.Struct.Fields;
	readonly asking: Context.Key<never, Actor>;
	readonly holds: Holds;
	readonly decide: object;
	readonly ChangedMeanwhile: ChangedMeanwhile<RecordSchema>;
	readonly events: Readonly<Record<'Created' | 'Updated' | 'Archived' | 'Restored', unknown>>;
	readonly deletion: Deletion | undefined;
	readonly files: Attaching | undefined;
	readonly ordering?: Ordering | undefined;
	readonly readings?: SecretParts | undefined;
	readonly name: string;
	readonly unique?: readonly Sole[];
	readonly rejects: Readonly<Record<'update' | 'archive' | 'restore', readonly unknown[]>>;
	readonly restoring: string;
}

const SEALED_ELSEWHERE = 'This value was sealed for another record. Type it here again.';

const tooLong = (field: string, text: string) =>
	new RecordUnfit({ problems: [{ fields: [field], text }] });

const tooManyReferences = (field: string, most: number) =>
	tooLong(field, `This list holds at most ${most}, with those that you may not see.`);

const ownAmong = (
	meanwhile: ReadonlyArray<{ readonly field: string }>,
	sent: readonly string[],
	causeOf: (field: string) => readonly string[]
) => {
	const told = meanwhile.flatMap(({ field }) => {
		const [owner = field] = field.split('.');
		return sent.includes(owner) ? [field] : causeOf(owner);
	});
	return [...new Set(told)].map((field) => ({ field }));
};

const standingNow = (tag: string, revision: number) =>
	Effect.flatMap(Effect.serviceOption(Standing), (standing) => {
		if (standing._tag === 'None')
			return refuse(
				`${tag} came without the state of the records that it refers to. Provide Standings, or send it through the Api of the model`
			);
		return standing.value.revision === revision
			? Effect.succeed(standing.value.lost)
			: Effect.die(
					new Error(`${tag} read revision ${standing.value.revision}, and it is ${revision}`)
				);
	});

const offerAt = (field: string) => {
	const [list = '', , inner] = field.split('.');
	return inner === undefined ? list : pathOf(list, inner);
};

const heldNow = Effect.map(Effect.serviceOption(Standing), (standing) =>
	standing._tag === 'None' ? undefined : (standing.value.held ?? [])
);

const takenNow = (tag: string) =>
	Effect.map(Effect.serviceOption(Standing), (standing) =>
		standing._tag === 'None'
			? refuse(
					`${tag} came without the records that may have its value. Provide Standings, or send it through the Api of the model`
				)
			: (standing.value.taken ?? [])
	);

const madeNow = Effect.map(
	Effect.serviceOption(Standing),
	(standing): readonly string[] =>
		(standing._tag === 'Some' ? standing.value.made : undefined) ?? []
);

const goneNow = Effect.map(Effect.serviceOption(Standing), (standing): readonly Gone[] =>
	standing._tag === 'None' ? [] : standing.value.gone
);

export const decidingWith = ({
	schema,
	shown,
	guarded,
	checks,
	edits,
	asking,
	holds,
	decide,
	ChangedMeanwhile,
	events: { Created, Updated, Archived, Restored },
	deletion,
	files,
	ordering,
	readings,
	name,
	unique = [],
	rejects,
	restoring
}: Rules) => {
	const editable = Object.keys(edits);
	const copies = Object.keys(useIn(shown).derives);
	const guard = guardOf({ schema, access: guarded.access } as never);
	const readId = Schema.decodeUnknownResult(Schema.toType(schema.fields['id'] ?? Schema.String));
	const withDefault = editable.filter((field) => hasDefault(schema.fields[field] ?? Schema.Never));
	const lists = editable.filter((field) => holdsReferences(schema.fields[field] ?? Schema.Never));
	const long = editable.flatMap((field) => {
		const held = schema.fields[field];
		const most = partsIn(held)?.most ?? (held && holdsEntries(held) ? limitOf(held) : undefined);
		return most === undefined ? [] : [{ field, most }];
	});
	const mayOpen = mayOpenWith(holds, shown);
	const filing = files && filingOf({ name, guarded, events: files });
	const checkFiles = (known: readonly HeldFile[], record: AnyRecord, stored?: AnyRecord) =>
		filing?.check(known, record, stored) ?? Effect.void;

	const secrets = secretsIn(schema.fields);
	const checkSecrets = (record: AnyRecord, stored?: AnyRecord) => {
		const field = secrets.find((each) => {
			const { subject } = (record[each] ?? {}) as { readonly subject?: string };
			return (
				subject !== undefined &&
				subject !== `${name}/${record.id}` &&
				!Equal.equals(record[each], stored?.[each])
			);
		});
		return field === undefined
			? Effect.void
			: new RecordUnfit({ problems: [{ fields: [field], text: SEALED_ELSEWHERE }] });
	};

	const open = Effect.fn(function* (held: Held | null, rejects: readonly unknown[]) {
		const person = yield* asking;
		if (!held || !isInSight(guarded, person, held.record)) return yield* new RecordMissing();
		if (held.record.archived && rejects.includes(RecordArchived))
			return yield* new RecordArchived({ by: (mayOpen(person) && held.archivedBy) || '' });
		if (!held.record.archived && rejects.includes(RecordNotArchived))
			return yield* new RecordNotArchived();
		return { ...held, person };
	});

	const signed = (Event: unknown, record: Held['record'], { id, name }: Actor) => [
		new (Event as EventClass)({ record, by: { id, name } })
	];

	const next = ({ record }: Held, changed: object) => ({
		...record,
		...mergedInto(schema.fields, record, changed),
		revision: record.revision + 1
	});

	const checkSight = (
		person: Actor,
		record: AnyRecord,
		{
			followed,
			causeOf,
			sendersOf
		}: Pick<ReturnType<typeof uses>, 'followed' | 'causeOf' | 'sendersOf'>
	) => {
		if (isInSight(guarded, person, record)) return Effect.void;
		const fields = outOfSightBy(guarded, person, record).flatMap((field) =>
			followed.includes(field) ? causeOf(field) : sendersOf(field)
		);
		return new RecordOutOfSight({ fields: [...new Set(fields)] });
	};

	const isList = (field: string) => lists.includes(field);

	const settled = (stored: Values, sent: object): Values =>
		Object.fromEntries(
			Object.entries(mergedInto(schema.fields, stored, sent)).map(([field, value]) => [
				field,
				isList(field) && Array.isArray(value) ? [...new Set(value)] : value
			])
		);

	const checkLength = (record: Values, stored: Values = {}) => {
		const [listed] = lists.flatMap((field) => {
			const most = limitOf(schema.fields[field] ?? Schema.Never) ?? MOST_REFERENCES;
			const { length } = idsIn(record[field]);
			const hasGrown = length > idsIn(stored[field]).length;
			return hasGrown && length > most ? [tooManyReferences(field, most)] : [];
		});
		const [many] = long.flatMap(({ field, most }) => {
			const { length } = partsHeldIn(record[field]);
			const hasGrown = length > partsHeldIn(stored[field]).length;
			return hasGrown && length > most
				? [tooLong(field, `This list holds at most ${most} ${most === 1 ? 'entry' : 'entries'}.`)]
				: [];
		});
		return listed ?? many ?? Effect.void;
	};

	const withoutGone = (record: Values, gone: readonly Gone[]): Values => ({
		...record,
		...Object.fromEntries(
			[...Map.groupBy(gone, ({ field }) => field)].map(([field, among]) => [
				field,
				idsIn(record[field]).filter((id) => !among.some((each) => each.id === id))
			])
		)
	});

	const mayRead = (person: unknown, stored: AnyRecord | null) =>
		stored === null || mayOpen(person as Actor);
	const checkFit = fitOf(guarded, checks, mayRead);
	const checkNeeded = fitOf(guarded, NO_CHECKS, mayRead);
	const fixedFor = (fields: readonly string[]) =>
		Object.fromEntries(fields.map((field) => [field, unusedValueOf(shown, field)]));
	const fits = fitsWith({ name, guarded, shown, holds, mayOpen });
	const uses = usesWith({ guarded, shown });

	const refusalOf = (id: string) => {
		if (id === '') return 'Expected a text that is not empty';
		const read = readId(id);
		return Result.isFailure(read) ? read.failure.message : undefined;
	};

	const begin = Effect.fnUntraced(function* (
		person: Actor,
		input: AnyRecord,
		kept: { readonly revision: number; readonly archived?: boolean },
		brought: Sources['brought']
	) {
		const untouched = initialsOf(schema);
		const made = yield* madeNow;
		const sent = editable.filter((field) => input[field] !== undefined && !made.includes(field));
		const asked = {
			...unsentIn(schema, useIn(shown).when),
			...Struct.pick(input, made),
			...settled(untouched, Struct.pick(input, sent)),
			id: input.id,
			...kept
		};
		const { unfit, ...used } = uses(person, asked, null, sent, { brought, named: [] });
		const record = used.record as typeof asked;
		const given = Struct.pick(record as Values, Object.keys(untouched));
		const lacks = Object.keys(given).filter((field) => given[field] === undefined);
		if (lacks.length > 0)
			yield* checkNeeded(person, { ...record, ...fixedFor(lacks) }, null, asked, {
				asked,
				problems: unfit
			});
		const filled = sent.filter(
			(field) =>
				withDefault.includes(field) ||
				!Equal.equals((asked as Values)[field], (used.unused.has(field) ? given : untouched)[field])
		);
		yield* guard.creates(person, given, filled);
		yield* checkSight(person, record, used);
		return {
			record,
			beside: { asked, problems: unfit, sendersOf: used.sendersOf },
			chosen: sent.filter((field) => filled.includes(field) || guard.opens(person, given, field))
		};
	});

	const checkValues = (
		person: Actor,
		{ record, beside }: { readonly record: AnyRecord; readonly beside: Beside }
	) => Effect.andThen(checkLength(record), checkFit(person, record, null, beside.asked, beside));

	const create = Effect.fn(function* (held: Held | null, input: AnyRecord, choices: Choices) {
		const refused = refusalOf(input.id);
		if (refused !== undefined) return yield* new RecordIdRefused({ reason: refused });
		const person = yield* asking;
		const { chosen, ...begun } = yield* begin(
			person,
			input,
			{ revision: 1, archived: false },
			choices.brought(person)
		);
		const { record } = begun;
		yield* choices.check(person, chosen);
		yield* choices.fit(person, record);
		yield* checkValues(person, begun);
		if (held) return yield* new RecordExists();
		yield* checkSecrets(record);
		yield* checkFiles(choices.files, record);
		return signed(Created, record, person);
	});

	const checkLists = (person: Actor, stored: AnyRecord, sent: Values, choices: Choices) => {
		const named = lists.filter((field) => namedIn(sent[field]).length > 0);
		return Effect.andThen(
			guard.changes(person, stored, stored, named),
			choices.check(person, named, stored)
		);
	};

	const movedBeside = Effect.fnUntraced(function* (
		{ record, touched }: Held,
		edited: Values,
		sent: readonly string[]
	) {
		const among = unique.flatMap((each) => {
			const print = printOf(each, edited);
			const unsent = each.fields.filter((field) => !sent.includes(field));
			return print === undefined || print === printOf(each, record) || unsent.length === 0
				? []
				: [{ place: placeOf(name, each, print), unsent }];
		});
		if (among.length === 0) return [];
		const places = (yield* takenNow(`Update${name}`)).map(({ place }) => place);
		const moved = among.filter(({ place }) => !places.includes(place));
		return moved
			.flatMap(({ unsent }) => unsent)
			.map((field) => touched.find((each) => each.field === field) ?? { field });
	});

	const update = Effect.fn(function* (
		held: Held | null,
		input: { readonly revision: number; readonly changes: Readonly<Record<string, unknown>> },
		choices: Choices
	) {
		const { person, ...found } = yield* open(held, rejects.update);
		const sent = Object.keys(input.changes);
		yield* checkLists(person, found.record, input.changes, choices);
		const asked = next(found, withoutGone(settled(found.record, input.changes), yield* goneNow));
		const followers = sentAlong(shown, sent, found.record, asked);
		const used = uses(person, asked, found.record, sent, {
			brought: choices.brought(person),
			named: sent.filter((field) => !followers.includes(field))
		});
		const edited = used.record as typeof asked;
		const unseen = [found.record, edited].flatMap((record) =>
			withheldFrom(guarded, person, record)
		);
		const along = mayOpen(person) ? followers.filter((field) => !unseen.includes(field)) : [];
		yield* guard.changes(
			person,
			found.record,
			edited,
			sent.filter((field) => !along.includes(field)),
			used
		);
		const compared = Struct.pick(edits, [...sent, ...Object.keys(used.claimed)]);
		const meanwhile = [
			...touchedMeanwhile(compared, {
				stored: found.record,
				edited,
				changes: { ...input.changes, ...used.claimed },
				touched: found.touched,
				since: input.revision
			}),
			...(yield* movedBeside(found, edited, sent))
		];
		if (meanwhile.length > 0)
			return yield* new ChangedMeanwhile(
				mayOpen(person)
					? {
							record: Struct.omit(seenPartOf(guarded, person, found.record), [
								...lists,
								...secrets
							]) as never,
							changes: meanwhile
						}
					: {
							record: {},
							changes: ownAmong(meanwhile, sent, (field) => [
								...used.causeOf(field),
								...unique
									.filter(({ fields }) => fields.includes(field))
									.flatMap(({ fields }) => fields.filter((each) => sent.includes(each)))
							])
						}
			);
		const moved = Struct.pick(edits, [...sent, ...used.followed]);
		const fields = new Set(
			differencesIn(moved, found.record, edited).map(({ path }) => ownerOf(moved, path))
		);
		if (fields.size === 0) return [];
		yield* checkSight(person, edited, used);
		yield* choices.check(
			person,
			sent.filter((field) => fields.has(field) && !isList(field)),
			found.record
		);
		yield* choices.fit(person, edited, found.record);
		yield* checkSecrets(edited, found.record);
		yield* checkFiles(choices.files, edited, found.record);
		yield* checkLength(edited, found.record);
		yield* checkFit(person, edited, found.record, input.changes, {
			asked,
			problems: [...used.unfit, ...used.lost],
			sendersOf: used.sendersOf
		});
		return signed(Updated, edited, person).map((event) =>
			tell(
				event,
				mayOpen(person)
					? editable.filter((field) => !copies.includes(field) || !unseen.includes(field))
					: sent
			)
		);
	});

	const archive = Effect.fn(function* (held: Held | null) {
		const { person, ...found } = yield* open(held, rejects.archive);
		return signed(Archived, next(found, { archived: true }), person);
	});

	const checkLost = (person: Actor, record: AnyRecord, lost: readonly Lost[]) => {
		if (lost.length === 0) return Effect.void;
		const withheld = mayOpen(person)
			? withheldFrom(guarded, person, record)
			: Object.keys(schema.fields);
		return new ReferenceRefused({
			chosen: lost.map(({ field, id, isGone, isSeen }) => {
				const isKnown = !withheld.includes(ownerOf(schema.fields, field));
				return {
					field: isKnown ? field : '',
					id: isKnown && isSeen ? id : '',
					...(isGone && { isGone })
				};
			})
		});
	};

	const restore = Effect.fn(function* (held: Held | null) {
		const { person, ...found } = yield* open(held, rejects.restore);
		const lost = yield* standingNow(restoring, found.record.revision);
		yield* checkLost(person, found.record, lost);
		return signed(Restored, next(found, { archived: false }), person);
	});

	const remove = Effect.fn(function* (
		held: Held | null,
		{ id }: { readonly id: string },
		choices: Choices
	) {
		const { person } = yield* open(held, [RecordNotArchived]);
		if (!deletion) return [];
		const lastUploadAt = lastAskedIn(choices.files);
		const by = { id: person.id, name: person.name };
		return [new deletion.Deleted({ id, by, ...(lastUploadAt !== null && { lastUploadAt }) })];
	});

	const reorder = Effect.fn(function* (held: Held | null, { id }: { readonly id: string }) {
		const { person, record } = yield* open(held, [RecordArchived]);
		if (!ordering) return [];
		const standing = yield* Effect.serviceOption(Standing);
		const { gap } = Option.getOrElse(standing, () =>
			refuse(`Reorder${name} came without the places beside it. Provide Standings`)
		);
		const { within, Reordered } = ordering;
		if (!gap || (within !== null && String(record[within] ?? '') !== gap.parent))
			return yield* new OrderChanged();
		const { previous, next: following } = gap;
		if (previous !== null && following !== null && previous >= following)
			return yield* new GapFull();
		const now = yield* Clock.currentTimeMillis;
		const place = placeBetween(previous, following, { id, now });
		if (place.length > LONGEST_PLACE) return yield* new GapFull();
		const Moved = Reordered as unknown as new (fields: object) => object;
		return [new Moved({ record, by: { id: person.id, name: person.name }, place })];
	});

	const show = Effect.fn(function* (
		held: Held | null,
		{ id, field }: { readonly id: string; readonly field: string }
	) {
		const { person, record } = yield* open(held, []);
		if (withheldFrom(guarded, person, record).includes(field))
			return yield* new FieldUnseen({ field });
		const by = { id: person.id, name: person.name };
		return readings ? [new readings.SecretShown({ id, field, by })] : [];
	});

	const request = Effect.fn(function* (held: Held | null, asked: Announced) {
		if (!filing) return [];
		const owner = ownerOf(schema.fields, asked.field);
		if (held) {
			const { person, record } = yield* open(held, [RecordArchived]);
			const isOpen = statesInUse(shown, owner, record).some(
				(state) => closedAmong(guarded, [owner], person, () => state) === undefined
			);
			if (!isOpen) return yield* new FieldClosed({ field: owner });
			return yield* filing.request(person, asked);
		}
		const refused = refusalOf(asked.id);
		if (refused !== undefined) return yield* new RecordIdRefused({ reason: refused });
		const person = yield* asking;
		if (staysClosed(guarded as never, person, owner))
			return yield* new FieldClosed({ field: owner });
		return yield* filing.request(person, asked);
	});

	const sweep = (held: unknown, { id }: { readonly id: string }) =>
		filing?.sweep(id, heldFilesIn(held)) ?? Effect.succeed([]);

	const dueAfter = (state: DeletedState['deletion'], id: string) =>
		deletion && state === 'running' ? [new deletion.ErasureDue({ id })] : [];

	const afterDeletion = Effect.fn(function* (
		step: Step,
		{ deletion: state, by }: DeletedState,
		{ id }: { readonly id: string }
	) {
		if (step === 'sweep') return dueAfter(state, id);
		const listed = listedFor(shown);
		if (step === 'create')
			return yield* new RecordIdRefused({
				reason: `it belonged to a ${listed?.resource().noun.one ?? 'record'} that was deleted for good`
			});
		const asker = yield* Effect.serviceOption(asking);
		const isShown =
			listed && (Option.isNone(asker) || seesDeletion(holds, asker.value, listed, by));
		if (step !== 'delete' || !isShown) return yield* new RecordMissing();
		return dueAfter(state, id);
	});

	const own = (command: Domain.Command.Any) =>
		Effect.fn(function* (held: Held | null, input: never, choices: Choices) {
			const { person, ...found } = yield* open(held, command.rejects);
			const sent = Object.fromEntries(inputValuesOf(command as unknown as Command, input));
			const fields = Object.keys(sent).filter((field) => sent[field] !== found.record[field]);
			yield* checkLists(person, found.record, Struct.pick(sent, fields), choices);
			const wanted = settled(found.record, sent);
			const sources: Sources = { brought: choices.brought(person), named: [] };
			const turned = uses(person, { ...found.record, ...wanted }, found.record, fields, sources);
			yield* guard.sets(person, found.record, wanted, turned);
			yield* choices.check(
				person,
				fields.filter((field) => !isList(field)),
				found.record
			);
			const answer = (decide as Readonly<Record<string, (record: never, input: never) => unknown>>)[
				command.tag
			]?.(found.record as never, input);
			const changed = (
				Effect.isEffect(answer) ? yield* answer as Effect.Effect<object> : answer
			) as object;
			if (command.rejects.some((rejection) => Schema.is(rejection)(changed)))
				return yield* Effect.fail(changed);
			const asked = next(found, settled(found.record, changed));
			const answered = editable.filter(
				(field) => !Equal.equals((asked as Values)[field], (found.record as Values)[field])
			);
			const used = uses(person, asked, found.record, answered, sources);
			const edited = used.record as typeof asked;
			for (const field of copies) {
				const [reference = ''] = copiedFrom(shown, field) ?? [];
				const [answer, former, now] = [asked, found.record, edited].map(
					(values: Values) => values[field]
				);
				if (used.unread.includes(field))
					refuse(
						`${command.tag} changes ${reference} of ${name}, and ${field} follows from it. Take ${reference} as an input of the command`
					);
				if (!Equal.equals(answer, former) && !Equal.equals(answer, now))
					refuse(
						`${command.tag} changes ${field} of ${name}, and ${field} follows from ${reference}. Take ${field} out of its answer`
					);
			}
			const unfit = Effect.tapError(choices.fit(person, edited, found.record), ({ chosen }) => {
				const weighed = chosen.find(({ field }) => offersIn(shown)[offerAt(field)]?.has);
				return weighed
					? refuse(
							`${command.tag} changes ${weighed.unfit?.follows.join(' or ')}, and ${weighed.field} follows it in offers of ${name} with has. The server weighs has in Create and Update alone, so change the field in Update alone, or leave has out`
						)
					: Effect.void;
			});
			yield* command.rejects.includes(ReferenceRefused as never)
				? unfit
				: Effect.catch(unfit, ({ chosen: [first] }) =>
						refuse(
							`${command.tag} leaves a record in ${first?.field} that offers of ${name} does not allow. Add the rejection ReferenceRefused to the command, and take the field as an input`
						)
					);
			const unknown = checkFiles(choices.files, edited, found.record);
			yield* command.rejects.includes(FileRefused as never)
				? unknown
				: Effect.catch(unknown, ({ field }) =>
						refuse(
							`${command.tag} puts a file in ${field} that the record does not know. Add the rejection FileRefused to the command, and take a file that Request${name}File announced`
						)
					);
			const sealed = checkSecrets(edited, found.record);
			yield* command.rejects.includes(RecordUnfit as never)
				? Effect.andThen(sealed, checkLength(edited, found.record))
				: Effect.catch(sealed, ({ problems: [problem] }) =>
						refuse(
							`${command.tag} puts a secret in ${problem?.fields[0]} that was sealed for another record. Seal it for ${name}/ and the id of this record, and add the rejection RecordUnfit to the command`
						)
					);
			const unfitting = checkFit(person, edited, found.record, sent, {
				asked,
				problems: used.unfit,
				sendersOf: used.sendersOf
			});
			yield* command.rejects.includes(RecordUnfit as never)
				? unfitting
				: Effect.catch(unfitting, ({ problems: [problem] }) =>
						refuse(
							`${command.tag} puts a value in ${problem?.fields[0]} of ${name} that its schema refuses. ${problem?.text} Check the input of the command, or add the rejection RecordUnfit to it`
						)
					);
			return signed(command.events[0], edited, person);
		});

	const broughtFrom =
		(relations: ReadonlyArray<Pick<Reference, 'field' | 'target'>>, reads: Reads) =>
		(person: Actor): Sources['brought'] =>
		(reference, id) => {
			const target = relations.find(({ field }) => field === reference)?.target;
			const read = reads[nameOfRead(reference)]?.find((each) => each.id === id);
			if (!target || !read) return undefined;
			return isShownTo(holds, person, target, read.state)
				? (target.origin.storedIn(read.state) as Values | null)
				: null;
		};

	const choicesIn = (
		command: Command,
		relations: readonly Asked[],
		input: object,
		reads: Reads,
		files: readonly HeldFile[]
	): Choices => {
		const values = new Map(inputValuesOf(command, input));
		const chosen = (field: string) => relations.filter(({ input }) => input === field);
		const stateOf = (name: string, id: string) =>
			reads[name]?.find((read) => read.id === id)?.state ?? null;
		return {
			files,
			brought: broughtFrom(relations, reads),
			fit: (person, edited, stored) =>
				Effect.flatMap(heldNow, (held) =>
					fits(
						person,
						edited,
						stored,
						(path, id) =>
							Option.map(
								Option.fromUndefinedOr(reads[nameOfRead(path)]?.find((read) => read.id === id)),
								({ state }) => state
							),
						held
					)
				),
			check: (person, fields, stored) => {
				const among = fields.flatMap(chosen);
				const long = among.find(({ field }) => addedIn(values.get(field)).length > MOST_REFERENCES);
				if (long) return tooManyReferences(long.field, MOST_REFERENCES);
				return checkChosen(
					holds,
					person,
					among.flatMap((relation): readonly Chosen[] => {
						const { field, input, inner, name, target } = relation;
						const value = values.get(input);
						if (inner !== undefined) {
							const parts = new Map(
								partsHeldIn(stored?.[input]).map((part) => [part.id, part[inner]])
							);
							return referredIn(relation, value)
								.filter(({ part = '', id }) => parts.get(part) !== id)
								.map(({ path, id }) => ({
									field: path,
									target,
									id,
									state: stateOf(name, id)
								}));
						}
						const added = addedIn(value);
						const held = idsIn(stored?.[field]);
						return namedIn(value).map((id) => ({
							field,
							target,
							id,
							state: stateOf(name, id),
							isHeld: held.includes(id),
							isRemoved: !added.includes(id)
						}));
					})
				);
			}
		};
	};

	const steps = { create, update, archive, restore, delete: remove, request, sweep, reorder, show };

	const decideStep = (
		command: Domain.Command.Any,
		step: Step,
		{ held, input, relations, reads }: Sent
	): Effect.Effect<readonly unknown[], unknown, unknown> => {
		const deleted = deletedIn(held);
		if (deleted) return afterDeletion(step, deleted, input as { readonly id: string });
		const decider = (step === 'own' ? own(command) : steps[step]) as Decider;
		const asked = command as unknown as Command;
		const stored = held && 'record' in (held as object) ? held : null;
		return decider(
			(step === 'sweep' ? held : stored) as never,
			input as never,
			choicesIn(asked, relations, input, reads, heldFilesIn(held))
		);
	};

	const take = Effect.fnUntraced(function* (tag: string, { id, held, events, taken = [] }: Taking) {
		const [changed] = events as ReadonlyArray<Partial<Snapshot>>;
		const record = changed?.record;
		if (!record) return [];
		const stored = (held as Partial<Held> | null)?.record;
		const claims: unknown[] = [];
		for (const each of unique) {
			const print = printOf(each, record as Values);
			if (print === undefined || (stored && printOf(each, stored) === print)) continue;
			const [field = '', ...others] = each.fields;
			const place = placeOf(name, each, print);
			const claim = taken.find((read) => read.id === place);
			if (!claim) return refuse(unreadMistake(tag, name, each));
			const seen = (yield* takenNow(tag)).find((each) => each.place === place);
			if (!seen) return refuse(`${tag} came without the record that may have its ${field}`);
			const { turn } = claim.state as Taken;
			if (seen.refusal || turn !== seen.turn)
				return yield* new RecordTaken({
					field,
					...(others.length > 0 && { others }),
					...(seen.refusal ?? { id: '' })
				});
			const by = [...seen.beside, id];
			claims.push(
				claim.record(new PilasterValueTaken({ by, revision: record.revision, until: null }))
			);
		}
		return claims;
	});

	return {
		take,
		decide: decideStep,
		begin,
		checkValues,
		checkLength,
		choicesIn,
		broughtFrom,
		guarded
	};
};

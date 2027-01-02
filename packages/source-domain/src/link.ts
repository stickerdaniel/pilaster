import * as Domain from '@alchemy.run/domain';
import type {
	AggregateClass,
	AnyDefinition,
	Key as AggregateKey
} from '@alchemy.run/domain/Aggregate';
import * as Effect from 'effect/Effect';
import { memoize } from 'effect/Function';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import {
	CHECKED,
	acceptsNull,
	checksOf,
	differencesIn,
	fileFieldsOf,
	holdsReferences,
	inputValuesOf,
	keepOffers,
	keepUse,
	MOST_REFERENCES,
	refuse,
	refuseUnknown,
	relationOf,
	relationsIn,
	remembered,
	secretsIn,
	withArticle,
	wordsOf,
	type Command,
	type ListedIn,
	type Mistake,
	type OffersIn,
	type RecordSchema,
	type ReferenceOf,
	type Right
} from '#repo/core/internal';
import { readFor, ruleMistake, type DecisionFor, type AskerKey, type Setup } from './aggregate.ts';
import type { Read } from './deciding.ts';
import type { WhereOf } from './filter.ts';
import {
	Actor,
	changesOf,
	inputsOf,
	linkedAtOf,
	linkedOf,
	type reservedMistake,
	type Flat,
	type Inputs,
	type Linked
} from './flat.ts';
import { FOR_TOOLS } from './for-tools.ts';
import { late } from './late.ts';
import type { LinkStep } from './link-deciding.ts';
import { endIdOf, isTwice, linkIdOf, pairIn, type Between, type Pair } from './link-ids.ts';
import { eventOf } from './generated.ts';
import { nameOfRead, type Holds } from './named.ts';
import { checkOffers, checkTold, type HeldOn, type OffersOn } from './offers.ts';
import { chosenFrom } from './origin.ts';
import { checkEndNames, checkNames, refuseNames, type FreeInEvents } from './own-names.ts';
import {
	changedMeanwhileOf,
	FieldClosed,
	LinkExists,
	RecordMissing,
	RecordOutOfSight,
	RecordUnfit,
	ReferenceRefused,
	Touch,
	type ChangedMeanwhile
} from './refusals.ts';
import type { AnyRecord, Checked, RulesOn } from './sight.ts';
import { goneFor, heldFor, needsStanding, Standings, together } from './standing.ts';
import { onlyThese, StrictCommand, withoutCommitsOf } from './strict.ts';
import {
	checkHiddenUse,
	checkUse,
	linesOfUse,
	useOf,
	withHiddenUse,
	type DerivesOn,
	type WhenOn
} from './use.ts';

const MOST_PAIRS = MOST_REFERENCES;
const SIDE = 'chosen';

type Fields = Schema.Struct.Fields;
type WithId<F extends Fields> =
	Schema.Struct<F & { readonly id: typeof Schema.String }> extends infer S extends RecordSchema
		? S
		: never;
type Rest<F extends Fields, B extends Between> = {
	readonly [K in Exclude<keyof F, B[number]>]: F[K];
};
type RestWithId<F extends Fields, B extends Between> = WithId<Rest<F, B>>;

export type EndIn<F extends Fields> = {
	[K in ReferenceOf<WithId<F>>]: K extends keyof F
		? F[K]['Type'] extends string
			? K
			: never
		: never;
}[ReferenceOf<WithId<F>>];

const ID_MISTAKE =
	'A link gets its id from the two records that it is between, so leave the field id out of its schema';
const twiceMistake = <Field extends string>(field: Field) =>
	`A link is between two fields, and both are ${field}` as const;
const endMistake = (name: string, field: string) =>
	`${name} is between ${field}, which does not always refer to one record. Declare it with Schema.String.pipe(Admin.refersTo(...))`;
const fileMistake = (name: string, field: string) =>
	`The field ${field} of ${name} holds a file, and a link keeps no list of its files. Put the file in a record, and let ${name} refer to it`;

const secretMistake = (name: string, field: string) =>
	`The field ${field} of ${name} holds a secret, and a link would show it as it is stored. Put the secret in a record, and let ${name} refer to it`;

const ruledEndMistake = (name: string, field: string) =>
	`The id of a link names both records, so an access rule on ${field} of ${name} would hide nothing. Hide the whole link with sees`;

type TwoEnds<B extends Between> = B[0] extends B[1]
	? Mistake<ReturnType<typeof twiceMistake<B[0]>>>
	: FreeInEvents<B>;
type WithoutId<F extends Fields> = 'id' extends keyof F
	? Mistake<typeof ID_MISTAKE>
	: typeof SIDE extends keyof F
		? Mistake<ReturnType<typeof reservedMistake<typeof SIDE>>>
		: Flat<WithId<F>>;

type LinkValues<F extends Fields> = Linked<F>['Type'];
type Ruled<F extends Fields, B extends Between> = Exclude<keyof F, 'id' | B[number]>;

export interface LinkOptions<
	F extends Fields,
	W extends Right,
	B extends Between,
	Person,
	De = unknown
> {
	readonly schema: Schema.Struct<F> & WithoutId<F>;
	readonly between: B & TwoEnds<B>;
	readonly right: W;
	readonly sees?: (person: Person) => WhereOf<LinkValues<F>>;
	readonly access?: RulesOn<Ruled<F, B>, Person, LinkValues<F>>;
	readonly offers?: OffersIn;
	readonly when?: WhenOn<WithId<F>>;
	readonly derives?: DerivesOn<WithId<F>, De>;
}
export interface WithAccess<F extends Fields, B extends Between, Person, Ac> {
	readonly access?: Checked<Ac, Ruled<F, B>, Person, LinkValues<F>>;
}

const OPTIONS: Record<keyof LinkOptions<Fields, Right, Between, never>, true> = {
	schema: true,
	between: true,
	right: true,
	sees: true,
	access: true,
	offers: true,
	derives: true,
	when: true
};

type Brought<F extends Fields, B extends Between> = Schema.Struct<
	{ readonly [K in B[number]]: F[K] } & Inputs<RestWithId<F, B>>
>['Type'];
export interface Bringing {
	readonly commandId: string;
	readonly by?: Actor;
}

type Ends<F extends Fields, B extends Between> = {
	readonly [K in B[number]]: Schema.$Array<F[K]>;
};
type Listing<S extends RecordSchema> = [ListedIn<S, ReferenceOf<S>>] extends [never]
	? readonly []
	: readonly [typeof Standings];

export interface LinkHeld {
	readonly record: AnyRecord & { readonly revision: number };
	readonly touched: readonly Touch[];
}

const LinkEnded = Schema.Struct({ ended: Schema.Literal(true) });
export const isEndedLink = Schema.is(LinkEnded);
const HELD = { ids: Schema.Array(Schema.String), closed: Schema.Boolean };

export interface LinkParts {
	readonly between: Between;
	readonly End: Domain.Aggregate.Any;
	readonly Grew: new (grown: { readonly ids: readonly string[] }) => object;
	readonly Closed: new (closed: object) => object;
	readonly Added: Domain.Event.Any;
	readonly Updated: Domain.Event.Any;
	readonly Removed: Domain.Event.Any;
	readonly Deleted: Domain.Event.Any;
	readonly Emptied: Domain.Event.Any;
}

const partsOf = <const N extends string, F extends Fields>(
	name: N,
	record: Linked<F>,
	between: Between
) => {
	const ids: { readonly id: typeof Schema.String } = {
		id: Schema.String,
		...Object.fromEntries(between.map((field) => [field, Schema.String]))
	};
	const happened = { record, by: Actor };
	const Grew = eventOf(`${name}EndGrew` as `${N}EndGrew`, { ids: HELD.ids });
	const Closed = eventOf(`${name}EndClosed` as `${N}EndClosed`, {});
	const End = Domain.Aggregate(
		`${name}End` as `${N}End`,
		{
			id: Schema.String,
			state: Schema.Struct(HELD),
			initial: { ids: [], closed: false },
			events: [Grew, Closed],
			evolve: {
				[Grew.tag]: (
					held: { readonly ids: readonly string[] },
					{ ids }: { readonly ids: readonly string[] }
				) => ({ ...held, ids: [...new Set([...held.ids, ...ids])] }),
				[Closed.tag]: (held: object) => ({ ...held, closed: true })
			}
		} as never
	) as unknown as AggregateClass<
		`${N}End`,
		Omit<AnyDefinition, 'commands'> & { readonly commands: readonly [] }
	>;
	return {
		End,
		Grew,
		Closed,
		Added: eventOf(`${name}Added` as `${N}Added`, happened),
		Updated: eventOf(`${name}Updated` as `${N}Updated`, happened),
		Removed: eventOf(`${name}Removed` as `${N}Removed`, happened),
		Deleted: eventOf(`${name}Deleted` as `${N}Deleted`, {
			...ids,
			by: Actor,
			wasLinked: Schema.Boolean
		}),
		Emptied: eventOf(`${name}Emptied` as `${N}Emptied`, ids)
	};
};

type Sent = { readonly id: string } & { readonly [input in string]?: unknown };

interface Happened {
	readonly record: LinkHeld['record'];
	readonly by: Actor;
}

const replyTo = (state: unknown, happened: readonly unknown[]) => {
	const { record } = (state ?? {}) as Partial<LinkHeld>;
	return { record: record && happened.length > 0 ? Struct.pick(record, ['id', 'revision']) : null };
};

const checkOwn = (name: string, own: Fields) => {
	if ('id' in own) refuse(ID_MISTAKE);
	refuseNames(name, own, [SIDE]);
	checkNames(name, own);
	const [file] = fileFieldsOf(own);
	if (file) refuse(fileMistake(name, file[0]));
	const [secret] = secretsIn(own);
	if (secret) refuse(secretMistake(name, secret));
};

const checkEnds = (name: string, { fields }: RecordSchema, between: Between) => {
	if (isTwice(between)) refuse(twiceMistake(between[0]));
	checkEndNames(name, between);
	for (const field of between) {
		const schema = fields[field] ?? Schema.Never;
		if (!relationOf(schema) || holdsReferences(schema) || acceptsNull(schema))
			refuse(endMistake(name, field));
	}
};

const evolveOf = (fields: Fields, { Added, Updated, Removed, Deleted, Emptied }: LinkParts) => {
	const changed = (before: LinkHeld | null, { record, by }: Happened): LinkHeld => {
		const isAgain = before === null && record.revision > 1;
		const touched = new Set(
			isAgain
				? Object.keys(fields)
				: before
					? differencesIn(fields, before.record, record).map(({ path }) => path)
					: []
		);
		return {
			record,
			touched: remembered(fields, record, [
				...(before?.touched ?? []).filter(({ field }) => !touched.has(field)),
				...[...touched].map((field) => ({ field, by: by.name, revision: record.revision }))
			])
		};
	};
	const heldIn = (state: unknown) =>
		typeof state === 'object' && state !== null && 'record' in state ? (state as LinkHeld) : null;
	const evolved = (state: unknown, event: Happened) => changed(heldIn(state), event);
	return {
		[Added.tag]: evolved,
		[Updated.tag]: evolved,
		[Removed.tag]: () => null,
		[Deleted.tag]: () => ({ ended: true }),
		[Emptied.tag]: (state: unknown) => state
	};
};

const buildLink = <
	const N extends string,
	const F extends Fields,
	Session extends Right,
	W extends Right,
	const B extends Between,
	Person extends Actor,
	const Ac,
	const De
>(
	{ session, person: asker, holds }: Setup<Session, Person>,
	name: N,
	options: LinkOptions<F, W, B, Person, De> & WithAccess<F, B, Person, Ac>
) => {
	if (CHECKED) refuseUnknown(name, options, OPTIONS);
	const { right, sees, offers = {} } = options;
	const use = useOf(options);
	const between: B = options.between;
	const own: Fields = options.schema.fields;
	if (CHECKED) checkOwn(name, own);
	const schema = Schema.Struct({ id: Schema.String, ...own }) as unknown as WithId<F>;
	const { record, stored } = linkedOf<F>(schema);
	const shown = keepUse(keepOffers(linkedAtOf<F>(record), offers), use);
	if (CHECKED) {
		checkOffers(name, shown, between as never);
		checkUse(name, schema, use, options.access as never, between as never);
		checkEnds(name, schema, between);
	}
	checkHiddenUse(name, use, options.access as never);
	const access = withHiddenUse(options.access ?? {}, use) as typeof options.access;
	checkTold(name, shown, access);
	const rest = Struct.omit(schema.fields, between as never) as unknown as Fields;
	const editing = Schema.Struct(rest) as unknown as RestWithId<F, B>;
	const edits = Struct.omit(rest, ['id']);
	const changes = changesOf<RestWithId<F, B>, keyof De>(name, editing, use.derives);
	const editable = Object.keys(changes);
	for (const field of Object.keys(access ?? {})) {
		if (between.includes(field)) refuse(ruledEndMistake(name, field));
		if (!(field in own)) refuse(ruleMistake(field));
	}

	const events = partsOf<N, F>(name, stored, between);
	const { Added, Updated, Removed, Deleted, Emptied, End, Grew } = events;
	const parts: LinkParts = { between, ...(events as unknown as Omit<LinkParts, 'between'>) };
	const middleware = [...new Set<Right>([session, right])] as unknown as readonly [Session, W];
	const words = wordsOf(name).toLowerCase();
	const checks = checksOf(options.schema as unknown as RecordSchema);
	const ends = Object.fromEntries(
		between.map((field) => [
			field,
			Schema.Array(own[field] ?? Schema.Never).check(
				Schema.isMinLength(1),
				Schema.isMaxLength(MOST_PAIRS)
			)
		])
	) as unknown as Ends<F, B>;
	const ChangedMeanwhile = changedMeanwhileOf(record as never) as unknown as ChangedMeanwhile<
		Linked<F>
	>;

	const asksOthers = Object.values(offers).some(({ has }) => has);
	const asked = { aggregate: () => aggregate as never, schema, holds: holds as Holds };
	const guarding = (reads: boolean) =>
		(reads ? [...middleware, Standings] : middleware) as unknown as readonly [Session, W];
	const Adding = withoutCommitsOf(
		End.aggregateName,
		StrictCommand(
			`Add${name}` as `Add${N}`,
			{
				middleware: guarding(asksOthers),
				input: {
					...ends,
					[SIDE]: Schema.optionalKey(Schema.Literals(between as unknown as readonly [B[0], B[1]])),
					...inputsOf<RestWithId<F, B>, keyof De>(name, editing, use)
				},
				events: [Added, Grew],
				rejects: [FieldClosed, RecordOutOfSight, ReferenceRefused, RecordUnfit, LinkExists],
				reply: { ids: Schema.Array(Schema.String) }
			},
			{
				description: FOR_TOOLS
					? `Link each record of ${between[0]} with each record of ${between[1]}, at most ${MOST_PAIRS} pairs at a time. All of them will be saved, or none. chosen names the field that a refusal of a pair will stand at, ${between[1]} if you leave it out.${linesOfUse(schema, use)}`
					: ''
			}
		)
	);
	const pairsOf = (input: Sent): readonly Pair[] => {
		const [first, second] = between.map((field) => [...new Set(input[field] as readonly string[])]);
		const pairs = (first ?? []).flatMap((one) => (second ?? []).map((other): Pair => [one, other]));
		return pairs.length > MOST_PAIRS ? [] : pairs;
	};
	const Add = asksOthers
		? needsStanding(
				Adding,
				heldFor({
					...asked,
					shown,
					creates: (input) =>
						pairsOf(input).map((pair) => ({
							...Struct.omit(input, [SIDE]),
							[between[0]]: pair[0],
							[between[1]]: pair[1],
							id: linkIdOf(pair)
						}))
				})
			)
		: Adding;
	const reads = [
		...(Object.values(rest).some(holdsReferences) ? [goneFor(asked)] : []),
		...(asksOthers ? [heldFor({ ...asked, shown })] : [])
	];
	const Updating = StrictCommand(
		`Update${name}` as `Update${N}`,
		{
			middleware: guarding(reads.length > 0) as unknown as readonly [
				Session,
				W,
				...Listing<RestWithId<F, B>>
			],
			input: {
				id: Schema.String,
				revision: Schema.Int,
				changes: onlyThese(changes)
			},
			events: [Updated],
			rejects: [
				RecordMissing,
				ChangedMeanwhile,
				FieldClosed,
				RecordOutOfSight,
				ReferenceRefused,
				RecordUnfit
			],
			reply: {
				record: Schema.NullOr(Schema.Struct({ id: Schema.String, revision: Schema.Int }))
			}
		},
		{
			description: FOR_TOOLS
				? `Change ${withArticle(words)}. Send only the fields that change, and the revision that you read last. The two records that it links stay.${linesOfUse(schema, use)}`
				: ''
		}
	);
	const Update = reads.length > 0 ? needsStanding(Updating, together(...reads)) : Updating;
	const Remove = StrictCommand(
		`Remove${name}` as `Remove${N}`,
		{
			middleware,
			input: { id: Schema.String },
			events: [Removed],
			rejects: [RecordMissing]
		},
		{
			description: FOR_TOOLS
				? `Remove ${withArticle(words)}. The two records that it links will stay.`
				: ''
		}
	);

	const held = Schema.Struct({ record: stored, touched: Schema.Array(Touch) });
	const state = Schema.NullOr(Schema.Union([LinkEnded, held]));
	const aggregate = Domain.Aggregate<
		N,
		typeof Schema.String,
		typeof state,
		readonly [],
		readonly [typeof Added, typeof Updated, typeof Removed, typeof Deleted, typeof Emptied]
	>(name, {
		id: Schema.String,
		state,
		initial: null,
		events: [Added, Updated, Removed, Deleted, Emptied],
		evolve: evolveOf(edits, parts)
	} as never);

	const deciding = late(
		() => import('./link-deciding.ts'),
		({ linkDecidingWith }) =>
			linkDecidingWith({
				name,
				parts,
				schema,
				shown,
				guarded: { schema: record, sees, access: access ?? {} } as never,
				checks,
				edits: Struct.omit(schema.fields, ['id'] as never),
				asking: asker as AskerKey<never, Person>,
				holds: holds as Holds,
				ChangedMeanwhile: ChangedMeanwhile as never,
				rejects: Update.rejects
			})
	);
	const targetOf = (field: string) =>
		chosenFrom(
			(relationOf(schema.fields[field] ?? Schema.Never) as () => RecordSchema)(),
			`The field ${field} of ${name}`
		);
	const pairsIn = (step: LinkStep, input: Sent): readonly Pair[] =>
		step === 'add' ? pairsOf(input) : [pairIn(input.id) ?? []].filter((pair) => pair.length === 2);

	const decisionOn = (self: Domain.Aggregate.Any, command: Domain.Command.Any, step: LinkStep) =>
		Domain.Decision(command, () => {
			const asked = command as unknown as Command;
			const [first, second] = [targetOf(between[0]), targetOf(between[1])];
			const relations = (step === 'remove' ? [] : relationsIn(asked, schema))
				.filter(({ field }) => !between.includes(field))
				.map((relation) => ({
					...relation,
					name: nameOfRead(relation.field),
					target: chosenFrom(relation.relation(), `The input ${relation.field} of ${command.tag}`)
				}));
			return {
				reads: {
					links: self,
					first: first.origin.aggregate,
					second: second.origin.aggregate,
					...(step === 'add' && { lists: End }),
					...Object.fromEntries(
						relations.map(({ name, target }) => [name, target.origin.aggregate])
					)
				},
				keyOf: (input: Sent) => {
					const pairs = pairsIn(step, input);
					const [ones, others] = [0, 1].map((side) => [
						...new Set(pairs.map((pair) => pair[side] ?? ''))
					]) as [string[], string[]];
					const values = new Map(inputValuesOf(asked, input));
					return {
						links: step === 'add' ? pairs.map(linkIdOf) : [input.id],
						first: ones,
						second: others,
						...(step === 'add' && {
							lists: [
								...ones.map((id) => endIdOf(between[0], id)),
								...others.map((id) => endIdOf(between[1], id))
							]
						}),
						...Object.fromEntries(
							relations.map((relation) => [
								relation.name,
								readFor(relation, values.get(relation.input))
							])
						)
					};
				},
				decide: (reads: Readonly<Record<string, readonly Read[]>>, input: Sent) =>
					Effect.flatMap(deciding, (decide) =>
						decide(command, step, {
							input,
							pairs: pairsIn(step, input),
							targets: [first, second],
							relations,
							reads
						})
					),
				...(command.reply && {
					reply: (
						{ links }: { readonly links: readonly unknown[] },
						happened: ReadonlyArray<{ readonly _tag: string; readonly record?: object }>
					) =>
						step === 'add'
							? {
									ids: happened.flatMap(({ record }) =>
										record && 'id' in record ? [record.id] : []
									)
								}
							: replyTo(links[0], happened)
				})
			} as never;
		});

	const decisionsOn = memoize((self: Domain.Aggregate.Any) => [
		decisionOn(self, Add as unknown as Domain.Command.Any, 'add'),
		...(editable.length > 0
			? [decisionOn(self, Update as unknown as Domain.Command.Any, 'update')]
			: []),
		decisionOn(self, Remove, 'remove')
	]);

	const bringing = late(
		() => import('./link-bringing.ts'),
		({ bringTo }) =>
			bringTo(
				aggregate as never,
				parts,
				{ name, schema, shown, checks },
				(field) => targetOf(field).origin.aggregate
			)
	);
	const made = Object.assign(aggregate, {
		schema: shown,
		sees,
		access: (access ?? {}) as Ac,
		checks,
		writes: right,
		editable,
		link: parts,
		between,
		End,
		Added,
		Updated,
		Removed,
		Add,
		Update,
		Remove,
		bring: (
			links: ReadonlyArray<Brought<F, B>>,
			options: Bringing
		): Effect.Effect<void, never, AggregateKey<N> | AggregateKey<`${N}End`>> =>
			Effect.flatMap(bringing, (bring) => bring(links as never, options)) as never
	});
	return Object.defineProperty(made, 'decisions', {
		get(this: Domain.Aggregate.Any) {
			return decisionsOn(this);
		}
	}) as typeof made & {
		readonly decisions: readonly [
			DecisionFor<N, typeof Add>,
			DecisionFor<N, typeof Update>,
			DecisionFor<N, typeof Remove>
		];
	};
};

export const linkWith =
	<Session extends Right, Person extends Actor>(setup: Setup<Session, Person>) =>
	<
		const N extends string,
		const F extends Fields,
		W extends Right,
		const B extends readonly [EndIn<F>, EndIn<F>],
		const Ac extends RulesOn<Ruled<F, B>, Person, LinkValues<F>> = Record<never, never>,
		const Of = unknown,
		Held = unknown,
		const De = unknown
	>(
		name: N,
		options: LinkOptions<F, W, B, Person, De> &
			WithAccess<F, B, Person, Ac> & {
				readonly offers?: OffersOn<WithId<F>, Of, Held, B[number]> & HeldOn<WithId<F>, Of, Held>;
			}
	) =>
		buildLink<N, F, Session, W, B, Person, Ac, De>(setup, name, options);

export const emptierOf = <const N extends string>(name: N, aggregate: Domain.Aggregate.Any) => {
	const {
		between: [first, second],
		Added,
		Updated,
		Removed,
		Emptied
	} = (aggregate as unknown as { readonly link: LinkParts }).link;
	const emptied = ({ record }: Happened) =>
		new (Emptied as unknown as new (ids: object) => object)({
			id: record.id,
			[first]: record[first],
			[second]: record[second]
		});
	return Domain.Rewrite(`Erase${name}` as `Erase${N}`, {
		of: aggregate,
		events: Object.fromEntries([Added, Updated, Removed].map(({ tag }) => [tag, emptied])) as never
	});
};
export type EmptierOf<N extends string> = ReturnType<typeof emptierOf<N>>;

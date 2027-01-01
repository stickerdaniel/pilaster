import * as Clock from 'effect/Clock';
import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { Command, type Query, UiSchema } from 'effect/ui';
import { LONGEST_VIEW, SavedView, type DeskChange } from '#repo/core/internal';
import { untilAnswered } from '../action/run.ts';
import { LateCalls, ReadPulse } from '../resource/panel-queries.ts';
import { idIn } from '../session/person.ts';

const Stands = { list: Schema.Array(SavedView), at: Schema.Number };

export const Sent = UiSchema.TaggedEnum({
	Done: Stands,
	Gone: Stands,
	Taken: {},
	Refused: { reason: Schema.String },
	Unanswered: {}
});
export type Sent = typeof Sent.Type;

const { id, resource } = SavedView.fields;
export const Content = Schema.Struct(
	Struct.pick(SavedView.fields, ['search', 'filters', 'sort', 'columns'])
);

const Rejected = Schema.Struct({ rejection: Schema.Struct({ reason: Schema.String }) });
const rejectedFrom = Schema.decodeUnknownOption(Rejected);

export const TOO_LONG = 'The view holds more than the server keeps. Take out a filter first.';

export const isTwin = (a: SavedView, b: SavedView) =>
	a.id !== b.id &&
	a.resource === b.resource &&
	a.lens === b.lens &&
	a.name.toLowerCase() === b.name.toLowerCase();

type Step =
	{ readonly change: DeskChange; readonly list: readonly SavedView[] } | { readonly over: Sent };

type StepOn = (views: readonly SavedView[], at: number) => Step;

export const arranging = (
	person: string,
	stepOn: StepOn
): Effect.Effect<Sent, never, ReadPulse | LateCalls | Query.Cache> =>
	Effect.gen(function* () {
		const { arrange, whileSignedIn } = yield* LateCalls;
		const { desk, asked } = yield* ReadPulse.get({ awaited: null, desk: true });
		const step = stepOn(desk?.views ?? [], asked);
		if ('over' in step) return step.over;
		if (arrange)
			yield* whileSignedIn(
				untilAnswered(arrange(idIn(person), [step.change], SecureRandom.uuidV4Unsafe()))
			);
		return Sent.Done({ list: step.list, at: yield* Clock.currentTimeMillis });
	}).pipe(
		Effect.catch((failure) =>
			Effect.succeed(
				failure._tag === 'Rejected'
					? Sent.Refused({
							reason: Option.match(rejectedFrom(failure), {
								onNone: () => 'The server refused it.',
								onSome: ({ rejection }) => `${rejection.reason}.`
							})
						})
					: Sent.Unanswered()
			)
		),
		Effect.tap(() => ReadPulse.invalidate())
	);

const Keeping = Schema.Struct({
	person: Schema.String,
	id,
	resource,
	lens: Schema.UndefinedOr(Schema.String),
	name: Schema.NullOr(Schema.String),
	content: Schema.NullOr(Content),
	isNew: Schema.Boolean
});

export class KeepView extends Command.Service<KeepView>()('ui/KeepView', {
	args: Keeping.fields,
	success: Sent
}) {}

export class DropView extends Command.Service<DropView>()('ui/DropView', {
	args: { person: Schema.String, id },
	success: Sent
}) {}

export const keeping =
	({ id, resource, lens, name, content, isNew }: typeof Keeping.Type): StepOn =>
	(views, at) => {
		const before = views.find((view) => view.id === id);
		if (!before && !isNew) return { over: Sent.Gone({ list: views, at }) };
		const view: SavedView = {
			search: '',
			filters: {},
			sort: null,
			...before,
			...content,
			id,
			resource,
			...(lens !== undefined && { lens }),
			name: name ?? before?.name ?? ''
		};
		if (view.name !== before?.name && views.some((other) => isTwin(view, other)))
			return { over: Sent.Taken() };
		if (JSON.stringify(view).length > LONGEST_VIEW)
			return {
				over: Sent.Refused({ reason: TOO_LONG })
			};
		return {
			change: { _tag: 'KeepView', view },
			list: before ? views.map((each) => (each === before ? view : each)) : [...views, view]
		};
	};

const inPlace = Effect.context<LateCalls | ReadPulse | Query.Cache>();

export const viewSends = Layer.mergeAll(
	KeepView.toLayer(
		Effect.map(
			inPlace,
			(context) => (given) =>
				Effect.provideContext(arranging(given.person, keeping(given)), context)
		)
	),
	DropView.toLayer(
		Effect.map(
			inPlace,
			(context) =>
				({ person, id }) =>
					Effect.provideContext(
						arranging(person, (views) => ({
							change: { _tag: 'DropView', id },
							list: views.filter((view) => view.id !== id)
						})),
						context
					)
		)
	)
);

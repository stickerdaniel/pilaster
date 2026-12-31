import * as Effect from 'effect/Effect';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Field, Input, noteOf } from '#repo/components/internal';
import { PageSize, type AnyResource, type Listing } from '#repo/core/internal';
import { Run } from '../action/run.ts';
import { Surface } from '../action/surface.ts';
import { FocusInput } from '../focus.ts';
import type { AnyRow, Kit } from './kit.ts';

const Neighbours = {
	after: Schema.NullOr(Schema.String),
	before: Schema.NullOr(Schema.String)
};

const Found = UiSchema.TaggedEnum({
	Gap: Neighbours,
	Short: {},
	Unanswered: {}
});

const MoveToMessage = UiSchema.TaggedEnum({
	Typed: { text: Schema.String },
	Submitted: {},
	Waited: {},
	Answered: { found: Found },
	Closed: {},
	Settled: {}
});

const MoveToEvents = UiSchema.TaggedEnum({
	Chosen: { number: Schema.Int, ...Neighbours },
	Closed: {},
	Settled: {}
});

const Sought = Schema.Struct({ start: Schema.Int, above: Schema.Int });
type Sought = typeof Sought.Type;

const Body = Html.ref('MoveTo', 'div');
const NUMBER = 'move-to-number';
const [TAKE] = PageSize.literals;

export const moveToOf = (kit: Kit) => {
	const gapIn = (
		{ entries }: { readonly entries: readonly object[] },
		id: string,
		{ above }: Sought
	) => {
		const ids = entries.map((row) => (row as AnyRow).record.id);
		const [after = null, before = null] = above === 0 ? [null, ids[0]] : ids;
		const isThere = above === 0 ? before !== null : after !== null;
		return !isThere || after === id || before === id ? Found.Short() : Found.Gap({ after, before });
	};

	return Html.component({
		name: 'MoveTo',
		props: Schema.Struct({
			open: Schema.Boolean,
			id: Schema.String,
			name: Schema.String,
			number: Schema.Int,
			total: Schema.Int,
			listing: Schema.Unknown
		}),
		model: Schema.Struct({
			text: Schema.String,
			mistake: Schema.UndefinedOr(Schema.String),
			sought: Schema.NullOr(Sought),
			late: Schema.Boolean,
			run: Run
		}),
		message: MoveToMessage,
		events: MoveToEvents,
		restore: false,
		queries: {
			page: {
				query: kit.queries.ReadPage,
				args: ({ props, model: { sought } }) =>
					sought
						? {
								listing: { ...(props.listing as Listing<AnyResource>), take: TAKE },
								cursor: sought.start
							}
						: undefined
			}
		}
	}).make({
		init: ({ props }) => ({
			text: String(props.number),
			mistake: undefined,
			sought: null,
			late: false,
			run: Run.Idle()
		}),
		update: ($, message) => {
			const { number, total } = $.props;
			const wrong = (mistake: string) =>
				$.evolve({ mistake: () => mistake, sought: () => null, run: () => Run.Idle() }).run(
					FocusInput.make({ ref: Body, id: NUMBER }).pipe(Command.asNoop)
				);
			const chosen = Number($.model.text.trim());
			return MoveToMessage.match(message, {
				Typed: ({ text }) =>
					$.evolve({ text: () => text, mistake: () => undefined, run: () => Run.Idle() }),
				Submitted: () => {
					if ($.model.run._tag === 'Sending') return $.model;
					const isNumber = Number.isInteger(chosen) && chosen >= 1 && chosen <= total;
					if (!isNumber) return wrong(`Enter a number from 1 to ${total.toLocaleString('en')}.`);
					if (chosen === number) return $.emit(MoveToEvents.Closed());
					const above = number < chosen ? chosen : chosen - 1;
					return $.evolve({
						late: () => false,
						run: () => Run.Sending(),
						sought: () => ({ above, start: Math.max(above - 1, 0) })
					});
				},
				Waited: () => $.evolve({ late: () => true }),
				Answered: ({ found }) => {
					if (found._tag === 'Unanswered')
						return $.evolve({ sought: () => null, run: () => Run.Unanswered() });
					if (found._tag === 'Short') return wrong('The list has changed. Enter the number again.');
					const { after, before } = found;
					return $.evolve({ sought: () => null, run: () => Run.Idle() }).emit(
						MoveToEvents.Chosen({ number: chosen, after, before })
					);
				},
				Closed: () => $.emit(MoveToEvents.Closed()),
				Settled: () => $.emit(MoveToEvents.Settled())
			});
		},
		subscriptions: ({ model: { run, late, sought }, props, queries: { page } }) => [
			sought &&
				!AsyncResult.isInitial(page) &&
				!page.waiting &&
				Subscription.make('found', [sought.start, sought.above], () =>
					Stream.succeed(
						MoveToMessage.Answered({
							found: AsyncResult.isSuccess(page)
								? gapIn(page.value, props.id, sought)
								: Found.Unanswered()
						})
					)
				),
			run._tag === 'Sending' &&
				!late &&
				Subscription.make('late', [], () =>
					Stream.fromEffect(Effect.as(Effect.sleep('5 seconds'), MoveToMessage.Waited()))
				)
		],
		view: (h, { text, mistake, late, run }) => {
			const { open, name, number, total } = h.props;
			return Surface(h, {
				props: {
					open,
					shape: 'dialog',
					docks: false,
					wide: false,
					framed: false,
					nested: false,
					title: `Move ${name}`,
					text: `It is number ${number.toLocaleString('en')} of ${total.toLocaleString('en')}.`,
					answered: false,
					submit: 'Move',
					keeps: false,
					dismiss: 'Cancel',
					danger: false,
					dirty: false,
					late,
					waits: false,
					who: null,
					run
				},
				onEmit: {
					Placed: () => undefined,
					Asked: () => undefined,
					Submitted: () => MoveToMessage.Submitted(),
					Closed: () => MoveToMessage.Closed(),
					Released: () => undefined,
					Settled: () => MoveToMessage.Settled()
				},
				slots: {
					status: [],
					bar: [],
					aside: [],
					copy: [],
					body: [
						h.div.ref(Body).children(
							Field(
								h,
								{ id: NUMBER, label: 'New number', error: mistake },
								Input(h, {
									class: 'max-md:h-10',
									props: { value: text },
									onUpdate: ({ value }) => MoveToMessage.Typed({ text: value })
								}).attrs({
									id: NUMBER,
									inputmode: 'numeric',
									autocomplete: 'off',
									readonly: run._tag === 'Sending' ? '' : undefined,
									'aria-invalid': mistake === undefined ? undefined : 'true',
									'aria-describedby': mistake === undefined ? undefined : noteOf(NUMBER)
								})
							)
						)
					]
				}
			});
		}
	});
};

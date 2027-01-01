import * as Clock from 'effect/Clock';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Mount, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Button,
	CircleAlertIcon,
	cn,
	COPY_ANSWERS,
	CopyAnswer,
	copyArriving,
	EyeIcon,
	EyeOffIcon,
	Icon,
	readAnswer
} from '#repo/components/internal';
import type { SecretFailure } from '#repo/core/internal';
import { SET, SignInOpens } from '#repo/fields/internal';
import { queriesOf } from '../resource/resource-queries.ts';
import type { Kit } from './kit.ts';

const SHOWN_FOR = 30;
const ANSWERS_IN = '5 seconds';
const NO_KEY = 'The server lacks its key, so nobody can open this.';
const NO_RIGHT = 'You do not have the right to open this.';
const EMPTY = 'This is empty now.';
const LOST = 'The connection was lost. Try again.';

const Value = Schema.Redacted(Schema.String);

const Message = UiSchema.TaggedEnum({
	PressedShow: {},
	PressedCopy: {},
	Opened: { value: Value, at: Schema.Finite },
	Copied: { turn: Schema.Int, answer: CopyAnswer },
	ReadAnswer: {},
	Refused: { turn: Schema.Int, said: Schema.String },
	Ticked: { at: Schema.Finite },
	LetGo: {}
});

const Model = Schema.Struct({
	turn: Schema.Int,
	waits: Schema.Literals(['None', 'Show', 'Copy']),
	value: Schema.NullOr(Value),
	until: Schema.Finite,
	left: Schema.Int,
	copy: CopyAnswer,
	said: Schema.String
});

const CLOSED = { waits: 'None', value: null, until: 0, left: 0, copy: 'none', said: '' } as const;

const WatchRow = Mount.makeStream('WatchRow', {}, (row: HTMLElement) =>
	Stream.callback<void>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const view = row.ownerDocument.defaultView;
				const leave = () => {
					row.querySelector('[data-open]')?.replaceChildren();
					Queue.offerUnsafe(queue, undefined);
				};
				const ignoreRepeats = (event: KeyboardEvent) => {
					if (event.key === 'Enter' && event.repeat) event.preventDefault();
				};
				view?.addEventListener('pagehide', leave);
				row.addEventListener('keydown', ignoreRepeats);
				return () => {
					view?.removeEventListener('pagehide', leave);
					row.removeEventListener('keydown', ignoreRepeats);
				};
			}),
			(release) => Effect.sync(release)
		)
	)
);

const copyOf = (
	{ record, field }: { readonly record: string; readonly field: string },
	turn: number
) => `${record} ${field} ${turn}`;

const ticks = Stream.tick('1 second').pipe(
	Stream.drop(1),
	Stream.mapEffect(() => Effect.map(Clock.currentTimeMillis, (at) => Message.Ticked({ at })))
);

export const secretValueOf = (kit: Kit) => {
	const { Holds } = queriesOf(kit.whole);

	const saidOf = (failure: SecretFailure) => {
		if (failure._tag === 'Denied') return NO_RIGHT;
		if (failure._tag !== 'Rejected') return LOST;
		const { _tag, text } = failure.rejection;
		if (text !== undefined) return text;
		return _tag === 'RecordMissing' ? `This ${kit.noun.one} is gone.` : NO_RIGHT;
	};
	const read = (id: string, field: string) =>
		Effect.flatMap(Effect.flatten(Holds), ({ source: { secret }, whileSignedIn }) =>
			secret
				? whileSignedIn(
						Effect.timeoutOrElse(secret(id, field), {
							duration: ANSWERS_IN,
							orElse: () => Effect.fail({ _tag: 'TimedOut' as const })
						})
					)
				: Effect.die(new Error(`The source of ${kit.resource.resourceName} opens no secret`))
		).pipe(
			Effect.mapError(saidOf),
			Effect.filterOrFail(
				(value) => value !== null,
				() => EMPTY
			)
		);

	const open = (turn: number, id: string, field: string) =>
		read(id, field).pipe(
			Effect.zipWith(Clock.currentTimeMillis, (value, at) => Message.Opened({ value, at })),
			Effect.catch((said) => Effect.succeed(Message.Refused({ turn, said })))
		);

	const arriving = new Map<string, Deferred.Deferred<string, string>>();
	const CopySecret = Command.make(
		'CopySecret',
		{ args: { turn: Schema.Int, copy: Schema.String, value: Schema.NullOr(Value) } },
		({ turn, copy, value }) => {
			const arrives = Deferred.makeUnsafe<string, string>();
			if (!value) arriving.set(copy, arrives);
			return copyArriving(
				value ? Effect.succeed(Redacted.value(value)) : Deferred.await(arrives)
			).pipe(
				Effect.match({
					onSuccess: (answer) => Message.Copied({ turn, answer }),
					onFailure: (said) => Message.Refused({ turn, said })
				}),
				Effect.ensuring(Effect.sync(() => arriving.delete(copy)))
			);
		}
	);
	const arrive = (copy: string, id: string, field: string) =>
		Effect.suspend(() => {
			const arrives = arriving.get(copy);
			return arrives
				? Deferred.into(Effect.map(read(id, field), Redacted.value), arrives)
				: Effect.void;
		});

	return Html.component({
		name: `${kit.resource.resourceName}Secret`,
		props: Schema.Struct({
			record: Schema.String,
			field: Schema.String,
			title: Schema.String,
			mark: Schema.String,
			closed: Schema.Boolean
		}),
		model: Model,
		message: Message,
		restore: false
	}).make({
		init: () => ({ turn: 0, ...CLOSED }),
		onPropsChange: ({ mark, closed }, previous) =>
			mark === previous.mark && closed === previous.closed ? undefined : Message.LetGo(),
		update: {
			PressedShow: ($) => {
				const { turn, waits, value } = $.model;
				if (waits !== 'None') return $.model;
				return $.set({ ...CLOSED, turn: turn + 1, waits: value ? 'None' : 'Show' });
			},
			PressedCopy: ($) => {
				const { model, props } = $;
				if (model.waits !== 'None') return model;
				const turn = model.turn + 1;
				return $.set({
					...model,
					turn,
					waits: model.value ? 'None' : 'Copy',
					copy: 'none',
					said: ''
				}).run(CopySecret.make({ turn, copy: copyOf(props, turn), value: model.value }));
			},
			Opened: ($, { value, at }) =>
				$.set({ ...$.model, ...CLOSED, value, until: at + SHOWN_FOR * 1000, left: SHOWN_FOR }),
			Copied: ($, { turn, answer }) =>
				turn === $.model.turn ? $.set({ ...$.model, waits: 'None', copy: answer }) : $.model,
			ReadAnswer: ($) => $.evolve({ copy: () => 'none' as const }),
			Refused: ($, { turn, said }) =>
				turn === $.model.turn ? $.set({ ...$.model, ...CLOSED, said }) : $.model,
			Ticked: ($, { at }) => {
				const { model } = $;
				const left = Math.min(model.left - 1, Math.ceil((model.until - at) / 1000));
				return $.set(left > 0 ? { ...model, left } : { ...model, ...CLOSED });
			},
			LetGo: ($) => $.set({ turn: $.model.turn + 1, ...CLOSED })
		},
		subscriptions: ({ props, model: { turn, waits, value, copy } }) => [
			waits === 'Show' &&
				Subscription.make('open', turn, () =>
					Stream.fromEffect(open(turn, props.record, props.field))
				),
			waits === 'Copy' &&
				Subscription.make('copy', turn, () =>
					Stream.drain(Stream.fromEffect(arrive(copyOf(props, turn), props.record, props.field)))
				),
			value !== null && Subscription.make('ticks', [], () => ticks),
			value !== null &&
				Subscription.make('sign-in', [], () =>
					Stream.as(Stream.unwrap(SignInOpens), Message.LetGo())
				),
			copy !== 'none' &&
				Subscription.make('answered', turn, () =>
					Stream.as(Stream.fromEffect(readAnswer), Message.ReadAnswer())
				)
		],
		view: (h, { waits, value, left, copy, said }) => {
			const { title, closed } = h.props;
			const note = closed ? NO_KEY : said;
			const isOpen = value !== null;
			const button = (
				icon: Parameters<typeof Icon>[1],
				text: string,
				isBusy: boolean,
				onPress: typeof Message.Type
			) =>
				Button(h, {
					variant: 'ghost',
					size: 'sm',
					class: 'px-2 text-muted-foreground max-md:h-10',
					onPress
				})
					.attr('aria-busy', isBusy ? 'true' : undefined)
					.children(Icon(h, icon), text, h.span.class('sr-only').children(` ${title}`));
			const answer = COPY_ANSWERS[copy];
			return h.div
				.class(cn('flex flex-wrap items-center gap-x-3', isOpen ? 'gap-y-3 md:gap-y-1' : 'gap-y-1'))
				.onMount(WatchRow().pipe(Mount.map(() => Message.LetGo())))
				.children(
					h.span
						.class('min-w-0')
						.attr('role', 'status')
						.children(
							value
								? h.span
										.key('open')
										.class('relative top-px font-mono wrap-anywhere whitespace-pre-wrap select-all')
										.attrs({ 'data-open': '', translate: 'no' })
										.children(Redacted.value(value))
								: h.span.key('set').children(SET)
						),
					!closed &&
						h.span
							.key('buttons')
							.class(
								cn(
									'-my-1.5 -ml-1 flex items-center gap-0.5',
									isOpen ? 'max-md:-ml-2 max-md:basis-full' : 'max-md:-my-2.5'
								)
							)
							.children(
								button(
									isOpen ? EyeOffIcon : EyeIcon,
									isOpen ? 'Hide' : 'Show',
									waits === 'Show',
									Message.PressedShow()
								).key('show'),
								button(
									answer.icon,
									answer.text || 'Copy',
									waits === 'Copy',
									Message.PressedCopy()
								).key('copy'),
								isOpen &&
									h.span
										.key('left')
										.class('pl-2 text-muted-foreground tabular-nums')
										.children(`${left} s left`),
								h.span.key('told').class('sr-only').attr('role', 'status').children(answer.text)
							),
					note !== '' &&
						h.span
							.key('note')
							.class('flex items-start gap-1.5 text-muted-foreground')
							.attr('role', closed ? undefined : 'alert')
							.children(Icon(h, CircleAlertIcon, 'mt-0.5 size-4 shrink-0'), h.span.children(note))
				);
		}
	});
};
export type SecretValue = ReturnType<typeof secretValueOf>;

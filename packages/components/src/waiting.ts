import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Command, Mount, UiSchema, type Component } from 'effect/ui';
import { Html, HtmlCommand } from 'effect/ui/html';
import { CHIP_INPUT, CHIPS, TRIGGER } from './choosing-classes.ts';
import { LateChoosing } from './late-choosing.ts';
import { LateMenus } from './late-menus.ts';
import { cn } from './shadcn/utils.ts';

export const Kept = Schema.Struct({
	focused: Schema.Boolean,
	opens: Schema.Boolean,
	pressedBy: Schema.NullOr(Schema.String),
	text: Schema.String,
	keys: Schema.Array(Schema.String)
});

export const UNTOUCHED: typeof Kept.Type = {
	focused: false,
	opens: false,
	pressedBy: null,
	text: '',
	keys: []
};

export const isLetter = (key: string) => [...key].length === 1;

const WaitingMessage = UiSchema.TaggedEnum({
	CameNear: {},
	Came: {},
	Missed: {},
	Held: {},
	LetGo: {},
	Clicked: { pointerType: Schema.String },
	PressedInput: { pointerType: Schema.String },
	Opened: { key: Schema.String },
	PressedKey: { key: Schema.String },
	Typed: { text: Schema.String, composing: Schema.Boolean },
	Dropped: {},
	Focused: {},
	Left: {},
	StayedAway: {}
});

const WaitingEvents = UiSchema.TaggedEnum({
	Took: { kept: Kept },
	Typed: { text: Schema.String },
	Left: {}
});

const Pressed = {
	kept: Kept,
	held: Schema.Boolean,
	missed: Schema.Literals(['no', 'unseen', 'seen'])
};

const WaitingModel = Schema.Struct({
	...Pressed,
	left: Schema.NullOr(Schema.Struct(Pressed)),
	near: Schema.Boolean,
	here: Schema.Boolean,
	tries: Schema.Int
});
type WaitingModel = typeof WaitingModel.Type;

const WaitingProps = Schema.Struct({
	id: Schema.String,
	look: Schema.Literals(['select', 'combobox', 'chips', 'menu']),
	class: Schema.optionalKey(Schema.String),
	subject: Schema.optionalKey(Schema.UndefinedOr(Schema.String)),
	size: Schema.optionalKey(Schema.Literals(['default', 'sm', 'icon', 'icon-sm'])),
	label: Schema.optionalKey(Schema.UndefinedOr(Schema.String)),
	placeholder: Schema.optionalKey(Schema.UndefinedOr(Schema.String)),
	loads: Schema.Boolean,
	opens: Schema.Boolean,
	disabled: Schema.Boolean,
	readonly: Schema.Boolean,
	invalid: Schema.Boolean,
	describedBy: Schema.UndefinedOr(Schema.String),
	autofocus: Schema.optionalKey(Schema.Boolean),
	empty: Schema.optionalKey(Schema.Boolean)
});

type Step = Component.Update<
	WaitingModel,
	typeof WaitingMessage.Type,
	typeof WaitingEvents.Type,
	typeof WaitingProps.Type
>;

const POPUPS = { select: 'listbox', combobox: 'dialog', chips: 'listbox', menu: 'menu' } as const;

const StayAway = Command.make('StayAway', {}, () => Effect.yieldNow);

const Lost = Mount.make('Lost', {}, () => Effect.void);

const Input = Html.ref('WaitingInput', 'input');

const NOTE =
	'fixed right-4 bottom-4 z-50 max-md:top-4 max-md:bottom-auto max-w-[calc(100vw-2rem)] rounded-lg border bg-popover p-4 text-left whitespace-normal text-popover-foreground shadow-lg';

const isAsked = ({ opens, text, keys }: typeof Kept.Type) =>
	opens || text !== '' || keys.length > 0;

const withKept = (
	{ model }: Step,
	kept: Partial<typeof Kept.Type>,
	rest: Partial<WaitingModel> = {}
): WaitingModel => ({ ...model, ...rest, kept: { ...model.kept, ...kept } });

const again = ({ model: { missed, tries } }: Step): Partial<WaitingModel> =>
	missed === 'no' ? { near: true } : { near: true, missed: 'no', tries: tries + 1 };

const step = ($: Step, next: WaitingModel) =>
	next.here && !next.held ? $.set(next).emit(WaitingEvents.Took({ kept: next.kept })) : $.set(next);

export const Waiting = Html.component({
	name: 'Waiting',
	props: WaitingProps,
	model: WaitingModel,
	message: WaitingMessage,
	events: WaitingEvents,
	slots: ['face'],
	restore: false
}).make({
	init: ({ props: { loads, opens } }) => ({
		kept: { ...UNTOUCHED, opens },
		near: loads || opens,
		here: false,
		held: false,
		missed: 'no',
		left: null,
		tries: 0
	}),
	onPropsChange: ({ subject }, previous) =>
		subject === previous.subject ? undefined : WaitingMessage.Dropped(),
	update: {
		CameNear: ($) => $.evolve({ near: true }),
		Came: ($) => step($, { ...$.model, here: true }),
		Missed: ($) =>
			isAsked($.model.kept)
				? $.set(withKept($, { opens: false, keys: [] }, { missed: 'seen' }))
				: $.evolve({ missed: $.model.missed === 'seen' ? 'seen' : 'unseen' }),
		Held: ($) => $.evolve({ near: true, held: true }),
		LetGo: ($) => step($, { ...$.model, held: false }),
		Clicked: ($, { pointerType }) =>
			step(
				$,
				withKept(
					$,
					{ opens: !$.model.kept.opens, pressedBy: pointerType, keys: [] },
					{ ...again($), held: false }
				)
			),
		PressedInput: ($, { pointerType }) =>
			$.set(withKept($, { opens: true, pressedBy: pointerType }, { ...again($), held: true })).run(
				HtmlCommand.focus(Input, () => WaitingMessage.CameNear())
			),
		Opened: ($, { key }) => step($, withKept($, { opens: true, pressedBy: key }, again($))),
		PressedKey: ($, { key }) =>
			step($, withKept($, { keys: [...$.model.kept.keys, key] }, again($))),
		Typed: ($, { text, composing }) =>
			step(
				$,
				withKept($, { text, opens: text !== '', pressedBy: null }, { ...again($), held: composing })
			).emit(WaitingEvents.Typed({ text })),
		Dropped: ($) => {
			const next = $.set(withKept($, { opens: false, text: '', keys: [] }));
			return $.model.kept.text === '' ? next : next.emit(WaitingEvents.Typed({ text: '' }));
		},
		Focused: ($) => {
			const { left } = $.model;
			const next = { ...$.model, ...left, left: null };
			return $.set({ ...next, near: true, kept: { ...next.kept, focused: true } });
		},
		Left: ($) => {
			const { look } = $.props;
			const { kept, held, missed } = $.model;
			const isSeen = look === 'menu' && missed === 'seen';
			const next = withKept($, UNTOUCHED, { held: false, missed: isSeen ? 'unseen' : missed });
			if (look === 'chips') return step($, next).emit(WaitingEvents.Left());
			return $.set({ ...next, left: { kept, held, missed } }).run(
				StayAway.make({}).pipe(Command.map(() => WaitingMessage.StayedAway()))
			);
		},
		StayedAway: ($) => ($.model.left ? step($, { ...$.model, left: null }) : $.model)
	},
	view: (h, { kept, near, missed, tries }) => {
		const { id, look, label, disabled, readonly, invalid, describedBy, autofocus } = h.props;
		const asked = isAsked(kept);
		const waits = asked && missed !== 'seen';
		const isButton = look !== 'chips';
		const isMenu = look === 'menu';
		const flag = (on: boolean) => (on ? '' : undefined);
		const keyOf = ({ key, alt, ctrl, meta, composing, repeat }: Html.KeyPayload) => {
			if (alt || ctrl || meta || composing) return undefined;
			if (key === 'Escape') return asked ? WaitingMessage.Dropped() : undefined;
			const isArrow = key === 'ArrowDown' || key === 'ArrowUp';
			if (isArrow && !kept.opens) return WaitingMessage.Opened({ key });
			if (isButton && kept.opens && key === 'Enter' && repeat) return WaitingMessage.CameNear();
			const isKept = isMenu
				? kept.opens && (isArrow || key === 'Enter' || isLetter(key))
				: isButton
					? isArrow || (kept.opens && key === 'Enter') || (isLetter(key) && (asked || key !== ' '))
					: isArrow ||
						(kept.text === ''
							? !readonly && ['Backspace', 'ArrowLeft'].includes(key)
							: key === 'Enter');
			return isKept ? WaitingMessage.PressedKey({ key }) : undefined;
		};
		const shared = {
			id,
			role: isMenu ? undefined : 'combobox',
			'aria-expanded': `${kept.opens}`,
			'aria-busy': waits ? 'true' : undefined,
			'aria-readonly': readonly ? 'true' : undefined,
			'aria-invalid': invalid ? 'true' : undefined,
			'aria-describedby': describedBy,
			autofocus: autofocus ? '' : undefined
		} as const;
		const hold = ({ button }: Html.PointerPayload) =>
			button === 0 ? WaitingMessage.Held() : undefined;
		const control = isButton
			? h.button
					.class(cn(h.props.class ?? TRIGGER, waits && 'cursor-progress'))
					.attrs({
						...shared,
						type: 'button',
						'aria-haspopup': POPUPS[look],
						'aria-label': look === 'combobox' ? undefined : label,
						'data-slot': `${look}-trigger`,
						'data-size': h.props.size ?? 'default',
						'data-disabled': flag(disabled),
						'data-readonly': flag(readonly),
						'data-placeholder': flag(h.props.empty ?? false)
					})
					.disabled(disabled)
					.on('pointerenter', WaitingMessage.CameNear())
					.on('pointerdown', hold)
					.on('pointercancel', WaitingMessage.LetGo())
					.on('pointerleave', ({ pointerType }) =>
						pointerType === 'touch' ? undefined : WaitingMessage.LetGo()
					)
					.on('click', ({ pointerType }) => WaitingMessage.Clicked({ pointerType }))
					.on('focus', WaitingMessage.Focused())
					.on('blur', WaitingMessage.Left())
					.on('keydown', keyOf, { preventDefault: true })
					.children(h.slots.face)
			: h.div
					.class(CHIPS)
					.attrs({
						role: 'toolbar',
						'aria-label': label,
						'aria-invalid': invalid ? 'true' : undefined,
						'data-slot': 'combobox-chips',
						'data-readonly': flag(readonly)
					})
					.children(
						h.slots.face,
						h.input
							.class(CHIP_INPUT)
							.ref(Input)
							.attrs({
								...shared,
								form: 'none',
								'data-slot': 'combobox-chip-input',
								'aria-haspopup': POPUPS[look],
								'aria-autocomplete': readonly ? 'none' : 'list',
								autocomplete: 'off',
								spellcheck: 'false',
								autocorrect: 'off',
								autocapitalize: 'none',
								readonly: flag(readonly),
								placeholder: h.props.placeholder
							})
							.value(kept.text)
							.on('pointerdown', ({ button, pointerType }) =>
								button === 0 ? WaitingMessage.PressedInput({ pointerType }) : undefined
							)
							.on('pointercancel', WaitingMessage.LetGo())
							.on('click', WaitingMessage.LetGo())
							.on('focus', WaitingMessage.Focused())
							.on('blur', WaitingMessage.Left())
							.on('input', ({ value, composing }) =>
								WaitingMessage.Typed({ text: value, composing })
							)
							.on('compositionend', ({ value }) =>
								WaitingMessage.Typed({ text: value, composing: false })
							)
							.on('keydown', keyOf, { preventDefault: true })
					);
		return h.div.class('contents').children(
			control,
			near &&
				(isMenu ? LateMenus : LateChoosing)(h, {
					key: `load ${tries}`,
					onEmit: { Came: () => WaitingMessage.Came() },
					fallback: ({ _tag }) =>
						_tag === 'Failure'
							? h.div
									.class('contents')
									.onMount(Lost().pipe(Mount.map(() => WaitingMessage.Missed())))
									.children(
										missed === 'seen' &&
											h.p
												.class(cn('text-sm', isMenu && NOTE))
												.attr('role', 'alert')
												.children(
													`The ${isMenu ? 'menu' : 'choices'} did not arrive. Reload the page to try again.`
												)
									)
							: h.el('template')
				})
		);
	}
});

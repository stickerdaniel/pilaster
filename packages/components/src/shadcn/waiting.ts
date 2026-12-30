import * as Schema from 'effect/Schema';
import { UiSchema, type Component } from 'effect/ui';
import { Html, HtmlCommand } from 'effect/ui/html';
import { BOX, MULTI_INPUT, TRIGGER } from './choosing-classes.ts';
import { LateArrival } from './late-choosing.ts';
import { cn } from './utils.ts';

export const Kept = Schema.Struct({
	focused: Schema.Boolean,
	opens: Schema.Boolean,
	text: Schema.String,
	keys: Schema.Array(Schema.String)
});

export const UNTOUCHED: typeof Kept.Type = { focused: false, opens: false, text: '', keys: [] };

export const isLetter = (key: string) => [...key].length === 1;

const WaitingMessage = UiSchema.TaggedEnum({
	CameNear: {},
	Came: {},
	Held: {},
	LetGo: {},
	Clicked: {},
	PressedInput: {},
	Opened: {},
	PressedKey: { key: Schema.String },
	Typed: { text: Schema.String, composing: Schema.Boolean },
	Dropped: {},
	Focused: {},
	Left: {}
});

const WaitingEvents = UiSchema.TaggedEnum({
	Took: { kept: Kept },
	Typed: { text: Schema.String },
	Left: {}
});

const WaitingModel = Schema.Struct({
	kept: Kept,
	near: Schema.Boolean,
	here: Schema.Boolean,
	held: Schema.Boolean,
	asks: Schema.Int
});
type WaitingModel = typeof WaitingModel.Type;

const WaitingProps = Schema.Struct({
	id: Schema.String,
	look: Schema.Literals(['select', 'combobox', 'chips']),
	size: Schema.optionalKey(Schema.Literals(['default', 'sm'])),
	label: Schema.optionalKey(Schema.UndefinedOr(Schema.String)),
	placeholder: Schema.optionalKey(Schema.UndefinedOr(Schema.String)),
	loads: Schema.Boolean,
	opens: Schema.Boolean,
	disabled: Schema.Boolean,
	readonly: Schema.Boolean,
	invalid: Schema.Boolean,
	describedBy: Schema.UndefinedOr(Schema.String),
	autofocus: Schema.optionalKey(Schema.Boolean)
});

type Step = Component.Update<
	WaitingModel,
	typeof WaitingMessage.Type,
	typeof WaitingEvents.Type,
	typeof WaitingProps.Type
>;

const Input = Html.ref('WaitingInput', 'input');

const isAsked = ({ opens, text, keys }: typeof Kept.Type) =>
	opens || text !== '' || keys.length > 0;

const withKept = (
	{ model }: Step,
	kept: Partial<typeof Kept.Type>,
	rest: Partial<WaitingModel> = {}
): WaitingModel => ({ ...model, ...rest, kept: { ...model.kept, ...kept } });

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
		asks: 0
	}),
	update: {
		CameNear: ($) => $.evolve({ near: true }),
		Came: ($) => step($, { ...$.model, here: true }),
		Held: ($) => $.evolve({ near: true, held: true }),
		LetGo: ($) => step($, { ...$.model, held: false }),
		Clicked: ($) =>
			step(
				$,
				withKept(
					$,
					{ opens: !$.model.kept.opens, keys: [] },
					{ near: true, held: false, asks: $.model.asks + 1 }
				)
			),
		PressedInput: ($) =>
			$.set(withKept($, { opens: true }, { near: true, held: true, asks: $.model.asks + 1 })).run(
				HtmlCommand.focus(Input, () => WaitingMessage.CameNear())
			),
		Opened: ($) => step($, withKept($, { opens: true }, { near: true, asks: $.model.asks + 1 })),
		PressedKey: ($, { key }) =>
			step($, withKept($, { keys: [...$.model.kept.keys, key] }, { near: true })),
		Typed: ($, { text, composing }) =>
			step($, withKept($, { text, opens: text !== '' }, { near: true, held: composing })).emit(
				WaitingEvents.Typed({ text })
			),
		Dropped: ($) => {
			const next = $.set(withKept($, { opens: false, text: '', keys: [] }));
			return $.model.kept.text === '' ? next : next.emit(WaitingEvents.Typed({ text: '' }));
		},
		Focused: ($) => $.set(withKept($, { focused: true }, { near: true })),
		Left: ($) => {
			const next = step($, withKept($, UNTOUCHED, { held: false }));
			return $.props.look === 'chips' ? next.emit(WaitingEvents.Left()) : next;
		}
	},
	view: (h, { kept, near, asks }) => {
		const { id, look, label, disabled, readonly, invalid, describedBy, autofocus } = h.props;
		const asked = isAsked(kept);
		const isButton = look !== 'chips';
		const flag = (on: boolean) => (on ? '' : undefined);
		const keyOf = ({ key, alt, ctrl, meta, composing }: Html.KeyPayload) => {
			if (alt || ctrl || meta || composing) return undefined;
			if (key === 'Escape') return asked ? WaitingMessage.Dropped() : undefined;
			const isArrow = key === 'ArrowDown' || key === 'ArrowUp';
			if (isArrow && !kept.opens) return WaitingMessage.Opened();
			const isKept = isButton
				? isArrow ||
					(kept.opens && key === 'Enter') ||
					(isLetter(key) && (kept.opens || key !== ' '))
				: isArrow ||
					(kept.text === ''
						? !readonly && ['Backspace', 'ArrowLeft'].includes(key)
						: key === 'Enter');
			return isKept ? WaitingMessage.PressedKey({ key }) : undefined;
		};
		const shared = {
			id,
			role: 'combobox',
			'aria-expanded': `${kept.opens}`,
			'aria-busy': asked ? 'true' : undefined,
			'aria-readonly': readonly ? 'true' : undefined,
			'aria-invalid': invalid ? 'true' : undefined,
			'aria-describedby': describedBy,
			autofocus: autofocus ? '' : undefined
		} as const;
		const hold = ({ button }: Html.PointerPayload) =>
			button === 0 ? WaitingMessage.Held() : undefined;
		const control = isButton
			? h.button
					.class(cn(TRIGGER, asked && 'cursor-progress'))
					.attrs({
						...shared,
						type: 'button',
						'aria-haspopup': look === 'select' ? 'listbox' : 'dialog',
						'aria-label': look === 'select' ? label : undefined,
						'data-slot': `${look}-trigger`,
						'data-size': h.props.size ?? 'default',
						'data-disabled': flag(disabled),
						'data-readonly': flag(readonly)
					})
					.disabled(disabled)
					.on('pointerenter', WaitingMessage.CameNear())
					.on('pointerdown', hold)
					.on('pointercancel', WaitingMessage.LetGo())
					.on('pointerleave', ({ pointerType }) =>
						pointerType === 'touch' ? undefined : WaitingMessage.LetGo()
					)
					.on('click', WaitingMessage.Clicked())
					.on('focus', WaitingMessage.Focused())
					.on('blur', WaitingMessage.Left())
					.on('keydown', keyOf, { preventDefault: true })
					.children(h.slots.face)
			: h.div
					.class(BOX)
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
							.class(MULTI_INPUT)
							.ref(Input)
							.attrs({
								...shared,
								form: 'none',
								'aria-haspopup': 'listbox',
								'aria-autocomplete': readonly ? 'none' : 'list',
								autocomplete: 'off',
								spellcheck: 'false',
								autocorrect: 'off',
								autocapitalize: 'none',
								readonly: flag(readonly),
								placeholder: h.props.placeholder
							})
							.value(kept.text)
							.on('pointerdown', ({ button }) =>
								button === 0 ? WaitingMessage.PressedInput() : undefined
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
				LateArrival(h, {
					key: `load ${asks}`,
					onEmit: { Came: () => WaitingMessage.Came() },
					fallback: ({ _tag }) =>
						_tag === 'Failure' && asked
							? h.p
									.class('text-sm')
									.attr('role', 'alert')
									.children('The choices did not arrive. Try again, or reload the page.')
							: h.el('template')
				})
		);
	}
});

import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Button,
	cn,
	EyeIcon,
	EyeOffIcon,
	Field,
	Icon,
	Input,
	UndoIcon
} from '#repo/components/internal';
import { controlOf, LineInput, LOCKED } from './parts.ts';
import { REMOVED, SET, TYPED } from './secret.ts';
import { SignInOpens } from './sign-in-opens.ts';
import type { Entered } from './type.ts';

const Message = UiSchema.TaggedEnum({
	Typed: { value: Schema.String },
	PressedEye: {},
	LetGo: {}
});

const SecretControl = Html.component({
	name: 'SecretControl',
	props: Schema.Struct({
		id: Schema.String,
		value: Schema.String,
		readOnly: Schema.Boolean,
		autofocus: Schema.Boolean,
		invalid: Schema.Boolean,
		describedBy: Schema.UndefinedOr(Schema.String)
	}),
	model: Schema.Struct({ isShown: Schema.Boolean }),
	message: Message,
	events: UiSchema.TaggedEnum({ Changed: { value: Schema.String } }),
	restore: false
}).make({
	init: () => ({ isShown: false }),
	onPropsChange: ({ value }, previous) =>
		value === '' && previous.value !== '' ? Message.LetGo() : undefined,
	update: {
		Typed: ($, { value }) => $.emit({ _tag: 'Changed', value }),
		PressedEye: ($) => $.evolve({ isShown: (isShown) => !isShown }),
		LetGo: ($) => $.set({ isShown: false })
	},
	subscriptions: ({ model: { isShown } }) => [
		isShown &&
			Subscription.make('sign-in', [], () => Stream.as(Stream.unwrap(SignInOpens), Message.LetGo()))
	],
	view: (h, { isShown }) => {
		const { id, value, readOnly, autofocus, invalid, describedBy } = h.props;
		const hasEye = value !== '' && !readOnly;
		return h.div.class('relative w-full min-w-0').children(
			Input(h, {
				class: cn(hasEye && 'pr-10'),
				props: { value },
				onUpdate: Message.Typed
			}).attrs({
				id,
				...TYPED,
				...(isShown && { type: 'text', autocomplete: 'off', translate: 'no' }),
				autofocus: autofocus ? '' : undefined,
				readonly: readOnly ? '' : undefined,
				'aria-invalid': invalid ? 'true' : undefined,
				'aria-describedby': describedBy
			}),
			hasEye &&
				h.span.class('absolute inset-y-0 right-0.5 flex items-center').children(
					Button(h, {
						variant: 'ghost',
						size: 'icon-sm',
						class: 'text-muted-foreground max-md:size-9',
						props: { type: 'button' },
						onPress: Message.PressedEye()
					})
						.attr('aria-label', isShown ? 'Hide what you typed' : 'Show what you typed')
						.children(Icon(h, isShown ? EyeOffIcon : EyeIcon))
				)
		);
	}
});

const hintIn = ({ field, draft, holds, keeps }: Entered<unknown>) => {
	if (draft === REMOVED) return 'Will be removed when you save.';
	if (!holds) return undefined;
	if (keeps)
		return draft === '' ? 'Leave empty to keep it.' : 'Will replace the old one when you save.';
	return field.nullable ? 'Leave empty to remove it.' : undefined;
};

export const SecretInput = <Msg>(h: Html.H<Msg>, entered: Entered<Msg>) => {
	const { field, id, draft, readOnly, busy, autofocus, holds, keeps, onChange } = entered;
	const state = holds ? SET : (field.whenEmpty ?? '');
	if (readOnly) return LineInput(h, { ...entered, draft: state });
	const isRemoved = draft === REMOVED;
	const help = [entered.help, hintIn(entered)].filter(Boolean).join(' ');
	const { options, invalid, describedBy } = controlOf({
		...entered,
		field: isRemoved ? { ...field, maxLength: undefined } : field,
		help: help === '' ? undefined : help,
		...(!isRemoved && (holds || keeps) && { read: state })
	});
	const control = isRemoved
		? Input(h, {
				class: cn(LOCKED, 'text-muted-foreground line-through read-only:opacity-100'),
				props: { value: SET }
			})
				.key('removed')
				.attrs({ id, readonly: '', 'aria-describedby': describedBy })
		: SecretControl(h, {
				key: 'typed',
				props: { id, value: draft, readOnly: busy, autofocus, invalid, describedBy },
				onEmit: { Changed: ({ value }) => onChange(value) }
			});
	const mayRemove = holds && keeps && field.nullable;
	return Field(
		h,
		options,
		mayRemove
			? h.div.class('flex items-center gap-2').children(
					control,
					Button(h, {
						variant: 'outline',
						size: 'default',
						props: { type: 'button', disabled: busy },
						onPress: onChange(isRemoved ? '' : REMOVED)
					})
						.key('remove')
						.children(
							isRemoved ? Icon(h, UndoIcon) : false,
							isRemoved ? 'Undo' : 'Remove',
							h.span
								.class('sr-only')
								.children(` the ${isRemoved ? 'removal of the ' : ''}${field.title.toLowerCase()}`)
						)
				)
			: control
	);
};

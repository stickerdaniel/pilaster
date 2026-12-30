import type { Renderer } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Checkbox as CheckboxPrimitive } from 'effect/ui/kit';
import { CheckIcon, Icon, MinusIcon } from './icon.ts';
import { cn } from './utils.ts';

const BOX =
	'relative flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input bg-background shadow-xs outline-hidden transition-control-colors after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground data-readonly:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 dark:data-checked:bg-primary';

export const Checkbox = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly id?: string;
		readonly label: string;
		readonly word?: string | undefined;
		readonly class?: string;
		readonly invalid?: boolean;
		readonly describedBy?: string | undefined;
		readonly checked: boolean;
		readonly readonly: boolean;
		readonly onToggle: (event: { readonly checked: boolean }) => NoInfer<Msg>;
	}
) =>
	CheckboxPrimitive(h, {
		key: options.label,
		props: { id: options.id, checked: options.checked, readOnly: options.readonly },
		onEmit: { Toggled: options.onToggle },
		view: (checkbox) =>
			h.label
				.class(cn('flex min-h-9 w-fit items-center gap-2 text-sm font-medium', options.class))
				.children(
					checkbox
						.root(h.button.class(BOX))
						.attrs({
							'data-slot': 'checkbox',
							'aria-invalid': options.invalid ? 'true' : undefined,
							'aria-describedby': options.describedBy
						})
						.children(
							checkbox
								.indicator(h.span.class('grid place-content-center data-unchecked:hidden'))
								.children(Icon(h, CheckIcon, 'size-3.5'))
						),
					options.word === undefined
						? options.label
						: [
								h.span.class('sr-only').children(options.label),
								h.span.attr('aria-hidden', 'true').children(options.word)
							]
				)
	});

export const TickBox = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly key: string;
		readonly id?: string | undefined;
		readonly label: string;
		readonly state: 'ticked' | 'some' | 'none';
		readonly closed: boolean;
		readonly ref?: Renderer.Ref<HTMLButtonElement>;
		readonly onKey: (pressed: Html.Events['keydown']) => NoInfer<Msg> | undefined;
		readonly onPress: (event: { readonly range: boolean }) => NoInfer<Msg>;
	}
) =>
	CheckboxPrimitive(h, {
		key: options.key,
		props: {
			checked: options.state === 'ticked',
			indeterminate: options.state === 'some',
			readOnly: options.closed
		},
		onEmit: { Toggled: () => undefined },
		view: (checkbox) =>
			checkbox
				.root(
					(options.ref ? h.button.ref(options.ref) : h.button).class(
						cn(
							BOX,
							'after:-inset-y-4 data-indeterminate:border-primary data-indeterminate:bg-primary data-indeterminate:text-primary-foreground dark:data-indeterminate:bg-primary'
						)
					)
				)
				.attrs({ id: options.id, 'data-slot': 'checkbox', 'aria-label': options.label })
				.on('keydown', options.onKey, { preventDefault: true })
				.on('click', ({ shift }) =>
					options.closed ? undefined : options.onPress({ range: shift })
				)
				.children(
					options.state !== 'none' &&
						checkbox
							.indicator(h.span.class('grid place-content-center'))
							.children(Icon(h, options.state === 'some' ? MinusIcon : CheckIcon, 'size-3.5'))
				)
	});

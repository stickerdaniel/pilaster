import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { CheckboxMark, CheckboxPrimitive, CheckboxRoot } from './shadcn/checkbox.ts';
import { Label } from './shadcn/label.ts';
import { cn } from './shadcn/utils.ts';

export const Checkbox = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly key?: string;
		readonly id?: string;
		readonly label: string;
		readonly word?: string | View.Content<NoInfer<Msg>> | undefined;
		readonly class?: string;
		readonly invalid?: boolean;
		readonly describedBy?: string | undefined;
		readonly checked: boolean;
		readonly readonly: boolean;
		readonly onToggle: (event: { readonly checked: boolean }) => NoInfer<Msg>;
	}
) =>
	CheckboxPrimitive(h, {
		key: options.key ?? options.label,
		props: { id: options.id, checked: options.checked, readOnly: options.readonly },
		onEmit: { Toggled: options.onToggle },
		view: (checkbox) =>
			Label(h, { class: cn('min-h-9 w-fit leading-snug', options.class) }).children(
				CheckboxRoot(h, checkbox)
					.attrs({
						'aria-invalid': options.invalid ? 'true' : undefined,
						'aria-describedby': options.describedBy
					})
					.children(CheckboxMark(h, checkbox)),
				options.word === undefined
					? options.label
					: [
							h.span.class('sr-only').children(options.label),
							h.span.class('min-w-0').attr('aria-hidden', 'true').children(options.word)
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
		readonly closed?: boolean;
		readonly onKey: (pressed: Html.Events['keydown']) => NoInfer<Msg> | undefined;
		readonly onPress: (event: { readonly range: boolean }) => NoInfer<Msg>;
	}
) =>
	CheckboxPrimitive(h, {
		key: options.key,
		props: {
			checked: options.state === 'ticked',
			indeterminate: options.state === 'some',
			readOnly: options.closed ?? false
		},
		onEmit: { Toggled: () => undefined },
		view: (checkbox) =>
			CheckboxRoot(h, checkbox, {
				class:
					'after:-inset-y-4 data-indeterminate:border-primary data-indeterminate:bg-primary data-indeterminate:text-primary-foreground dark:data-indeterminate:bg-primary'
			})
				.attrs({ id: options.id, 'aria-label': options.label })
				.on('keydown', options.onKey, { preventDefault: true })
				.on('click', ({ shift }) =>
					options.closed ? undefined : options.onPress({ range: shift })
				)
				.children(CheckboxMark(h, checkbox))
	});

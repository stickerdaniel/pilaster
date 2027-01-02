import type { Component } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Checkbox as CheckboxPrimitive } from 'effect/ui/kit';
import { CheckIcon, Icon, MinusIcon } from '../icon.ts';
import { cn } from './utils.ts';
import { checkbox, checkboxIndicator } from './vega/checkbox.ts';

export { CheckboxPrimitive };

type CheckboxParts = Component.Headless.Parts<typeof CheckboxPrimitive>;

export const CheckboxRoot = <Msg>(
	h: Html.H<Msg>,
	parts: CheckboxParts,
	options: { readonly class?: string } = {}
) => parts.root(h.button.class(cn(checkbox, options.class))).attr('data-slot', 'checkbox');

export const CheckboxMark = <Msg>(h: Html.H<Msg>, parts: CheckboxParts) =>
	(parts.checked || parts.indeterminate) &&
	parts
		.indicator(h.span.class(checkboxIndicator))
		.attr('data-slot', 'checkbox-indicator')
		.children(Icon(h, parts.indeterminate ? MinusIcon : CheckIcon));

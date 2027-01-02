import type { Component } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { RadioGroup as RadioGroupPrimitive } from 'effect/ui/kit';
import { cn } from './utils.ts';
import {
	radioGroup,
	radioGroupDot,
	radioGroupIndicator,
	radioGroupItem
} from './vega/radio-group.ts';

export { RadioGroupPrimitive };

type RadioGroupParts = Component.Headless.Parts<typeof RadioGroupPrimitive>;

export const RadioGroupRoot = <Msg>(
	h: Html.H<Msg>,
	parts: RadioGroupParts,
	options: { readonly class?: string | undefined } = {}
) => parts.root(h.div.class(cn(radioGroup, options.class))).attr('data-slot', 'radio-group');

export const RadioGroupItem = <Msg>(
	h: Html.H<Msg>,
	parts: RadioGroupParts,
	{ value, ...options }: { readonly value: string; readonly class?: string }
) =>
	parts
		.radio({ element: h.button.class(cn(radioGroupItem, options.class)), value })
		.attr('data-slot', 'radio-group-item')
		.children(
			parts
				.indicator({ element: h.span.class(radioGroupIndicator), value })
				?.attr('data-slot', 'radio-group-indicator')
				.children(h.span.class(radioGroupDot))
		);

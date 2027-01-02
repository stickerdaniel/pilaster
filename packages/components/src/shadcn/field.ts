import type { Html } from 'effect/ui/html';
import { cn } from './utils.ts';
import { fieldDescription, fieldError, fieldLabel, fieldVariants } from './vega/field.ts';
import { label } from './vega/label.ts';

interface Look {
	readonly class?: string | undefined;
}

export const FieldRoot = <Msg>(h: Html.H<Msg>, options: Look = {}) =>
	h.div
		.class(cn(fieldVariants.base, fieldVariants.orientation.vertical, options.class))
		.attr('data-slot', 'field');

export const fieldLabelClass = cn(label, fieldLabel);

export const FieldDescription = <Msg>(h: Html.H<Msg>, options: Look = {}) =>
	h.p.class(cn(fieldDescription, options.class)).attr('data-slot', 'field-description');

export const FieldError = <Msg>(h: Html.H<Msg>, options: Look = {}) =>
	h.div.class(cn(fieldError, options.class)).attr('data-slot', 'field-error');

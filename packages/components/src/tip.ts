import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Tooltip, TooltipContent } from './shadcn/tooltip.ts';

const TipEvents = UiSchema.TaggedEnum({ Closed: {} });

export const Tip = Html.component({
	name: 'Tip',
	props: Schema.Struct({
		anchor: Schema.String,
		text: Schema.String,
		side: Schema.optionalKey(Schema.Literals(['right', 'bottom'])),
		sideOffset: Schema.Number,
		yields: Schema.optionalKey(Schema.Boolean)
	}),
	model: Schema.Null,
	message: TipEvents,
	events: TipEvents,
	restore: false
}).make({
	init: () => null,
	update: { Closed: ($, closed) => $.emit(closed) },
	view: (h) => {
		const { anchor, text, side, sideOffset, yields } = h.props;
		return Tooltip(h, {
			key: 'tip',
			props: { open: true, anchor, sideOffset, ...(side && { side }) },
			onEmit: { RequestedOpen: () => undefined, RequestedClose: () => TipEvents.Closed() },
			view: (tooltip) => {
				const content = TooltipContent(h, tooltip).attr('aria-hidden', 'true').children(text);
				return yields
					? content.class('[body:has([data-slot=preview-card-content])_&]:hidden')
					: content;
			}
		});
	}
});

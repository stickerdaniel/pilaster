import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';

export { WholeCombobox } from './whole-combobox.ts';
export { WholeMultiCombobox } from './whole-multi-combobox.ts';
export { WholeSelect } from './whole-select.ts';

const Arrived = UiSchema.TaggedEnum({ Came: {} });

export const Arrival = Html.component({
	name: 'Arrival',
	model: Schema.Null,
	message: Arrived,
	events: Arrived,
	restore: false
}).make({
	init: () => null,
	update: { Came: ($, came) => $.emit(came) },
	subscriptions: () => [Subscription.make('came', [], () => Stream.succeed(Arrived.Came()))],
	view: (h) => h.el('template')
});

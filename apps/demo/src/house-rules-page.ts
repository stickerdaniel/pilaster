import * as Schema from 'effect/Schema';
import { Html } from 'effect/ui/html';

const RULES = [
	{
		title: 'Rooms',
		rules: [
			'Leave a room as you found it, with the windows closed and the light off.',
			'A booking ends on time. The next group may already wait at the door.',
			'Cancel a booking that you no longer need, so that others can take the room.'
		]
	},
	{
		title: 'Kitchen',
		rules: [
			'Put your cup into the dishwasher. Whoever finds it full starts it.',
			'Write your name on food in the fridge. We empty it on Fridays at five.'
		]
	},
	{
		title: 'Evenings and weekends',
		rules: [
			'It is quiet in the house from ten in the evening.',
			'The last person checks the front door and the alarm.'
		]
	}
];

export const HouseRulesPage = Html.component({
	name: 'HouseRulesPage',
	model: Schema.Null,
	message: Schema.Never
}).make({
	init: () => null,
	update: ($) => $.model,
	view: (h) =>
		h.div.class('flex max-w-2xl flex-col gap-8').children(
			RULES.map(({ title, rules }) =>
				h.section
					.key(title)
					.class('flex flex-col gap-3')
					.children(
						h.h2.class('text-base font-semibold').children(title),
						h.ul
							.class('flex list-disc flex-col gap-2 pl-5 text-pretty marker:text-muted-foreground')
							.children(rules.map((rule) => h.li.key(rule).children(rule)))
					)
			)
		)
});

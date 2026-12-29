import * as Schema from 'effect/Schema';
import { Component } from 'effect/ui';
import {
	isAt,
	NewRecords,
	NewRecordsKept,
	NewRecordsMessage,
	RECEIVES,
	type Wanted
} from '#repo/fields/internal';
import type { Desk } from './desk.ts';

const NONE: readonly never[] = [];

export const newRecordsKeptBy = (desks: ReadonlyMap<string, Desk>) => {
	const offersFor = (person: string): NewRecords['offers'] =>
		Object.fromEntries(
			[...desks].flatMap(([name, { entry }]) =>
				entry.resource.create?.saves
					? [[name, { one: entry.resource.noun.one, may: entry.mayCreate(person) }]]
					: []
			)
		);

	const asked = (model: NewRecords, wanted: Wanted): NewRecords => {
		if (model.open.some((each) => isAt(each, wanted))) return model;
		const turn = model.turns + 1;
		return { ...model, turns: turn, open: [...model.open, { ...wanted, turn }] };
	};

	const answered = (
		model: NewRecords,
		turn: number,
		next: (place: Wanted) => Partial<NewRecords>
	): NewRecords => {
		const wanted = model.open.find((each) => each.turn === turn);
		return wanted ? { ...model, ...next(wanted) } : model;
	};

	const others = ({ notes }: NewRecords, place: Wanted) =>
		notes.filter((note) => !isAt(note, place));

	return Component.define({
		name: 'NewRecords',
		props: Schema.Struct({ person: Schema.String, path: Schema.String }),
		model: NewRecords,
		message: NewRecordsMessage,
		shares: {
			key: NewRecordsKept,
			value: ({ model }) => model,
			schema: NewRecords,
			receives: RECEIVES
		},
		restore: false
	}).make({
		init: ({ props: { person } }): NewRecords => ({
			offers: offersFor(person),
			turns: 0,
			open: NONE,
			chosen: null,
			notes: NONE
		}),
		onPropsChange: ({ path }, previous) =>
			path === previous.path ? undefined : NewRecordsMessage.Moved(),
		update: {
			Asked: ($, { wanted }) => asked($.model, wanted),
			Took: ($) => ({ ...$.model, chosen: null }),
			Chose: ($, { turn, choice, created }) =>
				answered($.model, turn, (place) => ({
					chosen: { form: place.form, at: place.at, choice },
					notes: [
						...others($.model, place),
						...(created ? [{ form: place.form, at: place.at, held: choice.id, hidden: null }] : [])
					]
				})),
			StayedHidden: ($, { turn }) =>
				answered($.model, turn, (place) => ({
					notes: [
						...others($.model, place),
						{
							form: place.form,
							at: place.at,
							held: place.draft,
							hidden: $.model.offers[place.to]?.one ?? ''
						}
					]
				})),
			Left: ($, { turn }) => ({
				...$.model,
				open: $.model.open.filter((each) => each.turn !== turn)
			}),
			Moved: ($) => ({ ...$.model, open: NONE, chosen: null, notes: NONE })
		},
		parts: (_, { open }) => ({ open })
	});
};

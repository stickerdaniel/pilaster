import * as Schema from 'effect/Schema';
import { Component } from 'effect/ui';
import { NewRecords, NewRecordsKept, NewRecordsMessage, RECEIVES } from '#repo/fields/internal';
import type { Desk } from './desk.ts';

export const newRecordsKeptBy = (desks: ReadonlyMap<string, Desk>) =>
	Component.define({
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
			offers: Object.fromEntries(
				[...desks]
					.filter(([, { entry }]) => entry.resource.create?.saves)
					.map(([name, { entry }]) => [
						name,
						{ one: entry.resource.noun.one, may: entry.mayCreate(person) }
					])
			),
			turns: 0,
			open: [],
			chosen: null,
			notes: []
		}),
		onPropsChange: ({ path }, previous) =>
			path === previous.path ? undefined : NewRecordsMessage.Moved(),
		update: {
			Asked: ({ model }, { wanted }) => {
				const { open, turns } = model;
				if (open.some(({ form, at }) => form === wanted.form && at === wanted.at)) return model;
				return {
					...model,
					turns: turns + 1,
					open: [...open, { ...wanted, turn: turns }],
					chosen: null
				};
			},
			Answered: ({ model }, { chosen, note }) => ({
				...model,
				chosen,
				notes: note ? [...model.notes, note] : model.notes
			}),
			Left: ({ model }, { turn }) => ({
				...model,
				open: model.open.filter((each) => each.turn !== turn)
			}),
			Moved: ({ model }) => ({ ...model, open: [], chosen: null, notes: [] })
		},
		parts: (_, { open }) => ({ open })
	});

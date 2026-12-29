import * as Schema from 'effect/Schema';
import { Component } from 'effect/ui';
import { withArticle } from '#repo/core/internal';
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
				[...desks].flatMap(([name, { entry }]) => {
					const { create, noun } = entry.resource;
					if (!create?.saves) return [];
					const empty = `No matches. You can choose ${withArticle(noun.one)}, but not create one.`;
					return [[name, entry.mayCreate(person) ? { adds: `New ${noun.one}` } : { empty }]];
				})
			),
			layers: []
		}),
		onPropsChange: ({ path }, previous) =>
			path === previous.path ? undefined : NewRecordsMessage.Moved(),
		update: {
			Changed: ({ model }, { turn, now }) => ({
				...model,
				layers: Object.assign([...model.layers], { [turn]: { ...model.layers[turn], ...now } })
			}),
			Moved: ({ model }) => ({ ...model, layers: [] })
		},
		parts: (_, { layers }) => ({ layers })
	});

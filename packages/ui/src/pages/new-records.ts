import * as Schema from 'effect/Schema';
import { Component, UiSchema } from 'effect/ui';

export interface Layer {
	readonly form: string;
	readonly at: string;
	readonly resource: string;
	readonly field: string;
	readonly follows: Readonly<Record<string, Schema.Json>>;
	readonly draft: string;
	readonly to: string;
	readonly text: string;
	readonly left?: boolean;
	readonly choice?: { readonly id: string; readonly label: string };
	readonly note?: { readonly held: string; readonly text: string };
}

export const kept = <A>() => Schema.Unknown as unknown as Schema.Codec<A, unknown>;

const Layers = kept<readonly Layer[]>();

const Message = UiSchema.TaggedEnum({
	Changed: { turn: Schema.Int, now: kept<Partial<Layer>>() },
	Moved: {}
});
const receives = ['Changed'] as const;

export const NewRecordsKept = Component.sharedKey({
	name: 'NewRecords',
	schema: Layers,
	message: Message,
	receives
});

export const changed = (turn: number, now: Partial<Layer>) => Message.Changed({ turn, now });

export const isOpen = ({ left }: Layer) => !left;

export const NewRecords = Component.define({
	name: 'NewRecords',
	props: Schema.Struct({ path: Schema.String }),
	model: Layers,
	message: Message,
	shares: { key: NewRecordsKept, value: ({ model }) => model, schema: Layers, receives },
	restore: false
}).make({
	init: () => [],
	onPropsChange: ({ path }, previous) => (path === previous.path ? undefined : Message.Moved()),
	update: {
		Changed: ({ model }, { turn, now }) =>
			Object.assign([...model], { [turn]: { ...model[turn], ...now } }),
		Moved: () => []
	},
	parts: (_, layers) => ({ layers })
});

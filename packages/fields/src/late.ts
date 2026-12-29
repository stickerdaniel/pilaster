import { Component, type View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import type { Draw } from './adding.ts';
import type { ReadChoices } from './choices.ts';
import type * as Inputs from './late-inputs.ts';
import type * as Looks from './looks.ts';
import type { Entered, FieldType } from './type.ts';

type Late = keyof typeof Looks;

let looks: typeof Looks | undefined;
let inputs: typeof Inputs | undefined;

const load = async () => {
	looks ??= await import('./looks.ts').catch(() => undefined);
};

type Place = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly key: string;
		readonly slots: { readonly input: View.Content<Msg, ReadChoices> | undefined };
		readonly fallback: (result: Component.Lazy.Result) => View.Content<Msg, ReadChoices>;
	}
) => View.Content<Msg, ReadChoices>;

const LateInput = Component.lazy('LateInput', async () => {
	await load();
	const late = await import('./late-inputs.ts');
	inputs = late;
	return late.LateInput;
});

const placeInput = LateInput as unknown as Place;

export const inputWith = <Msg>(
	h: Html.H<Msg>,
	entered: Entered<Msg>,
	draw: (late: typeof Inputs) => View.Content<Msg, ReadChoices>,
	early: (entered: Entered<Msg>) => View.Content<Msg, ReadChoices>
) => {
	let input: View.Content<Msg, ReadChoices> | undefined;
	return placeInput(h, {
		key: entered.field.id + entered.form,
		slots: {
			get input() {
				return (input ??= inputs && draw(inputs));
			}
		},
		fallback: ({ _tag }) => early({ ...entered, busy: entered.busy || _tag === 'Initial' })
	});
};

export const { preload } = LateInput;

export const addingTo = <Msg>(h: Html.H<Msg>, entered: Entered<Msg>, draw: Draw) =>
	inputWith(
		h,
		entered,
		({ adding }) => adding(h, entered, draw),
		(entered) => draw(h, { ...entered, adds: undefined })
	);

export const late = <Value>(name: Late, early: FieldType<Value>): FieldType<Value> => {
	const now = () => ({ ...early, ...looks?.[name] }) as FieldType<Value>;
	return {
		...early,
		cell: (...given) => now().cell(...given),
		display: (...given) => now().display(...given),
		text: (...given) => now().text(...given),
		draft: (...given) => now().draft(...given),
		parse: (...given) => now().parse(...given),
		load,
		preload,
		input: (h, entered) =>
			inputWith(
				h,
				entered,
				(late) => late[name](h, entered),
				(entered) => early.input(h, entered)
			)
	};
};

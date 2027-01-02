import { Component, type View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import type { ReadChoices } from './choices.ts';
import type * as Inputs from './late-inputs.ts';
import type * as Looks from './looks.ts';
import { followFocus } from './stand-in.ts';
import type { Entered, FieldType } from './type.ts';

type Look = keyof typeof Looks;
type Late = Look | 'choices' | 'relations' | 'secret' | 'tags';

let looks: typeof Looks | undefined;
let inputs: Pick<typeof Inputs, Late> | undefined;

const load = async () => {
	looks ??= await import('./looks.ts').catch(() => undefined);
};

type Place = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly key: string;
		readonly props: { readonly id: string };
		readonly slots: { readonly input: View.Content<Msg, ReadChoices> | undefined };
		readonly fallback: (result: Component.Lazy.Result) => View.Content<Msg, ReadChoices>;
	}
) => View.Content<Msg, ReadChoices>;

const LateInput = Component.lazy('LateInput', async () => {
	followFocus();
	await load();
	const late = await import('./late-inputs.ts');
	inputs = late;
	return late.LateInput;
});

export const loadInputs = LateInput.preload;

const placeInput = LateInput as unknown as Place;

export const lateInput = <Value>(name: Late, early: FieldType<Value>): FieldType<Value> => ({
	...early,
	preload: loadInputs,
	waits: true,
	input: <Msg>(h: Html.H<Msg>, entered: Entered<Msg>) => {
		let input: View.Content<Msg, ReadChoices> | undefined;
		return placeInput(h, {
			key: entered.field.id + entered.form,
			props: { id: entered.id },
			slots: {
				get input() {
					return (input ??= inputs?.[name](h, entered));
				}
			},
			fallback: ({ _tag }) =>
				early.input(h, { ...entered, busy: entered.busy || _tag === 'Initial' })
		});
	}
});

export const late = <Value>(name: Look, early: FieldType<Value>): FieldType<Value> => {
	const now = () => ({ ...early, ...looks?.[name] }) as FieldType<Value>;
	return {
		...lateInput(name, early),
		cell: (...given) => now().cell(...given),
		display: (...given) => now().display(...given),
		text: (...given) => now().text(...given),
		draft: (...given) => now().draft(...given),
		parse: (...given) => now().parse(...given),
		load
	};
};

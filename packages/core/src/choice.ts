import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { refuse, repeatedIn } from './declare.ts';
import { wordsOf } from './words.ts';

export type Labels = Readonly<Record<string, string>>;

declare module 'effect/Schema' {
	namespace Annotations {
		interface Annotations {
			readonly labels?: Labels | undefined;
		}
	}
}

export const Choice = <const L extends Labels>(labels: L) => {
	const values = Struct.keys(labels);
	if (values.length === 0) refuse('A choice needs at least one value with its label');
	const bare = values.find((value) => labels[value]?.trim() === '');
	if (bare !== undefined) refuse(`The value ${bare} of a choice has an empty label`);
	const twice = repeatedIn(Object.values(labels));
	if (twice)
		refuse(`Two values of a choice have the label ${twice}, so nobody can tell them apart`);
	return Schema.Literals(values).annotate({ labels });
};

export const labelOf = ({ labels }: { readonly labels: Labels }, value: string) =>
	labels[value] ?? wordsOf(value);

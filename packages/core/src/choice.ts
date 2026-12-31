import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { CHECKED } from './checked.ts';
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

const checkLabels = (labels: Labels) => {
	const values = Object.keys(labels);
	if (values.length === 0) refuse('A choice needs at least one value with its label');
	const bare = values.find((value) => labels[value]?.trim() === '');
	if (bare !== undefined) refuse(`The value ${bare} of a choice has an empty label`);
	const twice = repeatedIn(Object.values(labels));
	if (twice)
		refuse(`Two values of a choice have the label ${twice}, so nobody can tell them apart`);
};

export const Choice = <const L extends Labels>(labels: L) => {
	const values = Struct.keys(labels);
	if (CHECKED) checkLabels(labels);
	return Schema.Literals(values).annotate({ labels });
};

export const Choices = <const L extends Labels>(labels: L) =>
	Schema.Array(Choice(labels)).check(Schema.isUnique({ message: 'Choose each value only once.' }));

const Tag = Schema.String.check(
	Schema.isTrimmed({ message: 'Enter a tag without spaces at its beginning and its end.' }),
	Schema.isNonEmpty({ message: 'Enter a tag that is not empty.' })
);

export const Tags = ({ most }: { readonly most: number }) => {
	if (CHECKED && (!Number.isInteger(most) || most < 1))
		refuse(`A field takes 1 tag or more, and most: ${most} is no such number`);
	return Schema.Array(Tag)
		.annotate({ admin: { kind: 'tags' } })
		.check(
			Schema.isUnique({ message: 'Enter each tag only once.' }),
			Schema.isMaxLength(most, {
				message: most === 1 ? 'Enter at most 1 tag.' : `Enter at most ${most} tags.`
			})
		);
};

export const labelOf = ({ labels }: { readonly labels: Labels }, value: string) =>
	labels[value] ?? wordsOf(value);

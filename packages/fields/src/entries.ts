import { ClippedText } from '#repo/components/internal';
import type { Pair } from '#repo/core/internal';
import { draftOfTyped, typedIn, type Typed } from './entry-draft.ts';
import { keysOf } from './parts.ts';
import type { FieldType } from './type.ts';

type Pairs = readonly Pair[];

export const mistakesIn = (typed: readonly Typed[]) =>
	typed.map(([key, value], index) => {
		const name = key.trim();
		if (name === '' && value.trim() === '') return {};
		const first = typed.findIndex(([other]) => other.trim() === name);
		const repeated = first < index ? `Line ${first + 1} has the key ${name} already.` : undefined;
		return {
			key: name === '' ? 'Enter a key.' : repeated,
			value: value.trim() === '' ? 'Enter a value.' : undefined
		};
	});

const trimmed = ([name, text]: Typed): Pair => ({ key: name.trim(), value: text.trim() });

const textOf = (pairs: Pairs) => pairs.map(({ key, value }) => `${key}: ${value}`).join(', ');

export const entries: Pick<FieldType<Pairs>, 'cell' | 'display' | 'text' | 'draft' | 'parse'> = {
	cell: (h, { value }) => ClippedText(h, textOf(value)),
	display: (h, { value }) => {
		const keys = keysOf(value.map(({ key }) => key));
		return h.dl.class('grid grid-cols-[fit-content(50%)_minmax(0,1fr)] gap-x-4 gap-y-1').children(
			value.map((pair, index) =>
				h.div
					.key(keys[index] ?? pair.key)
					.class('contents')
					.children(
						h.dt.class('wrap-anywhere text-muted-foreground').children(pair.key),
						h.dd.class('min-w-0 wrap-anywhere').children(pair.value)
					)
			)
		);
	},
	text: ({ value }) => textOf(value),
	draft: (value) => draftOfTyped(value.map(({ key, value }) => [key, value])),
	parse: (draft) => {
		const typed = typedIn(draft);
		return mistakesIn(typed).some(({ key, value }) => key ?? value)
			? undefined
			: typed.map(trimmed);
	}
};

import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';
import { expect, test } from 'vitest';
import { idIn, peopleOf } from './person.ts';

const Ada = Schema.Struct({ id: Schema.String, name: Schema.String });
const ada = { id: 'ada', name: 'Ada' };

test('a person who stands in many cells is decoded once, and again after a change', () => {
	let decoded = 0;
	const counted = Ada.pipe(
		Schema.decodeTo(Ada, {
			decode: SchemaGetter.transform((person: typeof ada) => {
				decoded += 1;
				return person;
			}),
			encode: SchemaGetter.transform((person: typeof ada) => person)
		})
	);
	const { personOf, textOf } = peopleOf({ schema: counted });
	const now = textOf(ada);
	for (let cell = 0; cell < 500; cell += 1) expect(personOf(now)).toEqual(ada);
	expect(decoded).toBe(1);
	expect(personOf(textOf({ ...ada, name: 'Ada Moor' })).name).toBe('Ada Moor');
	expect(decoded).toBe(2);
});

test('two answers of the server about the same person give the same text', () => {
	const { textFrom, textOf } = peopleOf({ schema: Ada });
	const answer = { name: 'Ada', id: 'ada', note: 'Late with the rent' };
	expect(textFrom(answer)).toEqual(Option.some(textOf(ada)));
	expect(textFrom({ id: 'ada' })).toEqual(Option.none());
	expect(idIn(textOf(ada))).toBe('ada');
});

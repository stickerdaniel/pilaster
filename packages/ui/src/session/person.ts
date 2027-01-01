import type * as Brand from 'effect/Brand';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';

export interface Someone {
	readonly id: string;
}

export interface PersonKey<Person> {
	readonly schema: Schema.Codec<Person, unknown>;
}

export type PersonId = string & Brand.Brand<'PersonId'>;

export const peopleOf = <Person extends Someone>({ schema }: PersonKey<Person>) => {
	const json = Schema.toCodecJson(schema);
	const inText = Schema.fromJsonString(json);
	const textOf = Schema.encodeUnknownSync(inText);
	const decode = Schema.decodeUnknownSync(inText);
	const known = new Map<string, Person>();
	const personOf = (text: string): Person => {
		const person = known.get(text) ?? decode(text);
		known.set(text, person);
		return person;
	};
	return {
		textOf,
		textFrom: (told: unknown) => Option.map(Schema.decodeUnknownOption(json)(told), textOf),
		personOf
	};
};

export const idIn = (person: string) => (JSON.parse(person) as { readonly id: PersonId }).id;

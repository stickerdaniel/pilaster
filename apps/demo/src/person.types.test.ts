import { expect, test } from 'vitest';
import { compile } from './testing/compile.ts';

const people = (schema: string) => `import * as Schema from 'effect/Schema';
import { peopleOf } from '../../../packages/ui/src/session/person.ts';
const Person = Schema.Struct({ id: Schema.String, name: Schema.String });
export const people = peopleOf({ schema: ${schema} });
`;

test(
	'the types refuse a person whose ID has another name in the answer of the server',
	{ timeout: 60_000 },
	() => {
		const found = compile({
			same: people('Person'),
			renamedName: people(`Person.pipe(Schema.encodeKeys({ name: 'full_name' }))`),
			renamed: people(`Person.pipe(Schema.encodeKeys({ id: 'person_id' }))`)
		});
		expect(found.get('same')).toEqual([]);
		expect(found.get('renamedName')).toEqual([]);
		expect(
			found
				.get('renamed')
				?.map(({ message }) => message)
				.join()
		).toContain("Property 'id' is missing");
	}
);

import * as Schema from 'effect/Schema';

const MOST_CHOSEN = 1000;

const ChosenId = Schema.String.check(
	Schema.makeFilter((id) => /^[^\0]+$/u.test(id) || 'An id of a record is a text that is not empty')
);
const mostIds = (takes: string, instead: string) =>
	Schema.Array(ChosenId).check(
		Schema.makeFilter(
			(ids) =>
				ids.length <= MOST_CHOSEN ||
				`An action ${takes} at most ${MOST_CHOSEN.toLocaleString('en')} chosen records, and these are ${ids.length.toLocaleString('en')}. ${instead}`
		)
	);
export const ChosenIds = mostIds('takes', 'Choose fewer, or send search and filters');
export const except = Schema.optionalKey(
	mostIds('leaves out', 'Leave out fewer, or narrow the search and the filters')
);

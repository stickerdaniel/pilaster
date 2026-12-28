import * as Schema from 'effect/Schema';
import type { HereWord } from '#repo/core/internal';
import { onlyThese } from './strict.ts';

const record = { resource: Schema.String, id: Schema.String };
const place = {
	...record,
	tab: Schema.String.check(
		Schema.makeFilter(
			(tab) => /^[\w-]{1,64}$/.test(tab) || 'A tab is named by 1 to 64 letters, digits, _ and -'
		)
	)
};

export const Here: Schema.Codec<HereWord, unknown> = Schema.Union([
	onlyThese({ _tag: Schema.tag('Reads'), ...record }),
	onlyThese({ _tag: Schema.tag('Edits'), ...place, hidden: Schema.Boolean }),
	onlyThese({ _tag: Schema.tag('Left'), ...place })
]);

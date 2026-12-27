import { choice, filterWith } from './choice.ts';
import type { FieldType } from './type.ts';

export const when: FieldType<string> = {
	...choice,
	filter: filterWith(({ title }) => `${title}: any`)
};

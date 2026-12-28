import type { FieldType } from './type.ts';

export const slug: Pick<FieldType<string>, 'parse'> = {
	parse: (draft) => draft.trim() || undefined
};

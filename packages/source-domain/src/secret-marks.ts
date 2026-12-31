import type * as Schema from 'effect/Schema';
import { secretsIn } from '#repo/core/internal';
import { isBox } from './secrets.ts';
import type { AnyRecord } from './sight.ts';

type Fields = Schema.Struct.Fields;

const SEALED = /^v\d+$/;
const MARK = 'sealed.';

const markOf = (value: unknown) => {
	if (value === null || value === undefined) return value;
	if (!isBox(value)) return '';
	const [version = '', mark = ''] = value.box.split('.');
	return SEALED.test(version) ? MARK + mark : '';
};
const keptMark = (value: unknown) =>
	value === null || value === undefined || String(value).startsWith(MARK) ? value : '';

const eachSecret = (change: (value: unknown) => unknown) => (fields: Fields) => {
	const secrets = secretsIn(fields);
	return <R extends AnyRecord | null>(record: R): R =>
		record === null || secrets.length === 0
			? record
			: {
					...record,
					...Object.fromEntries(
						secrets.flatMap((field) => (field in record ? [[field, change(record[field])]] : []))
					)
				};
};
export const markedBy = eachSecret(markOf);
export const onlyMarks = eachSecret(keptMark);

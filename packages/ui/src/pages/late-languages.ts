import { useIn } from '#repo/core/internal';
import type { AnyBoundField } from '#repo/fields/internal';
import { eachText, type Kit } from './kit.ts';
import type * as Switch from './language-switch.ts';

type Fields = readonly AnyBoundField[];

let late: typeof Switch | undefined;

export const lateSwitch = () => late;

export const loadSwitch = async () => (late ??= await import('./language-switch.ts'));

export const needsSwitch = (languages: readonly unknown[]) => languages.length > 2;

export const within = (fields: Fields, code: string) =>
	fields.filter(({ language }) => language?.code === code);

const codesIn = (fields: Fields): readonly string[] =>
	eachText(fields).flatMap(({ language, columns }) => [
		...(language ? [language.code] : []),
		...codesIn(columns)
	]);

export const loadSwitchFor = ({ resource, field }: Kit, inputs: Fields) => {
	const copies = Object.keys(useIn(resource.schema).derives).map(field);
	return needsSwitch([...new Set(codesIn([...inputs, ...copies]))]) ? loadSwitch : undefined;
};

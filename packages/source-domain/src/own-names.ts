import type * as Schema from 'effect/Schema';
import { partsIn, refuse, type Mistake } from '#repo/core/internal';
import { isStamp, RESERVED } from './flat.ts';
import type { Between } from './link-ids.ts';

type Fields = Schema.Struct.Fields;

const JOINING: readonly string[] = ['AND', 'OR', 'NOT'];
const LINK_EVENT = ['record', 'by', 'wasLinked'] as const;
type InLinkEvent = (typeof LINK_EVENT)[number];

const meaningMistake = (name: string, field: string) =>
	`The name ${field} already has a meaning in events, filters or JavaScript, so give the field of ${name} another name`;

export const refuseNames = (name: string, fields: Fields, taken: readonly string[]) => {
	const field = taken.find((each) => Object.hasOwn(fields, each));
	if (field !== undefined) refuse(meaningMistake(name, field));
};

export const checkJoining = (name: string, fields: Fields) => refuseNames(name, fields, JOINING);

export const checkNames = (name: string, fields: Fields) => {
	refuseNames(name, fields, RESERVED);
	for (const [field, schema] of Object.entries(fields)) {
		if (isStamp(field))
			refuse(
				`${name} keeps the field ${field} itself, so leave it out of the schema or give yours another name`
			);
		const inner = Object.keys(partsIn(schema)?.part.fields ?? {});
		const native = [field, ...inner].find((each) => each in Object.prototype);
		if (native !== undefined) refuse(meaningMistake(name, native));
	}
};

export type FreeInEvents<B extends Between> = [Extract<B[number], InLinkEvent>] extends [never]
	? unknown
	: Mistake<`The name ${Extract<B[number], InLinkEvent>} already has a meaning in the events of a link, so give the field another name`>;

export const checkEndNames = (name: string, between: Between) => {
	const taken = between.find((field) => LINK_EVENT.some((part) => part === field));
	if (taken)
		refuse(
			`The name ${taken} already has a meaning in the events of a link, so give the field of ${name} another name`
		);
};

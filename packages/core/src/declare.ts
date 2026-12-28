import * as Schema from 'effect/Schema';

export interface Mistake<Message extends string> {
	readonly mistake: Message;
}

class DefinitionError extends Schema.TaggedError<DefinitionError>()('DefinitionError', {
	mistake: Schema.String
}) {
	override get message() {
		return this.mistake;
	}
}

export const refuse = (mistake: string): never => {
	throw new DefinitionError({ mistake });
};

export const refuseUnknown = <O extends object>(
	name: string,
	options: O,
	known: Readonly<Record<keyof O & string, true>>
) => {
	const unknown = Object.keys(options).filter((option) => !Object.hasOwn(known, option));
	if (unknown.length > 0)
		refuse(
			`${name} has no option ${unknown.join(' or ')}. It takes ${Object.keys(known).join(', ')}`
		);
};

export const repeatedIn = (names: readonly string[]) =>
	names.find((name, index) => names.indexOf(name) !== index);

export const declare = <Statics extends object>(
	statics: Statics
): Statics & (new (_: never) => object) => Object.assign(class {}, statics);

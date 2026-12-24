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

export const repeatedIn = (names: readonly string[]) =>
	names.find((name, index) => names.indexOf(name) !== index);

export const declare = <Statics extends object>(
	statics: Statics
): Statics & (new (_: never) => object) => Object.assign(class {}, statics);

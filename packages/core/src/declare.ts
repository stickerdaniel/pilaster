export interface Mistake<Message extends string> {
	readonly mistake: Message;
}

export const declare = <Statics extends object>(
	statics: Statics
): Statics & (new (_: never) => object) => Object.assign(class {}, statics);

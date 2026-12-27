const NAME = /<(\/?)([a-z][^\s/>]*)/iy;
const ATTRIBUTE = /[\s/]*([^\s/>][^\s/>=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>][^\s>]*)))?/y;
const END = /[\s/]*>/y;

export interface Tag {
	readonly name: string;
	readonly closes: boolean;
	readonly isEmpty: boolean;
	readonly href: string | undefined;
	readonly end: number;
}

const found = (pattern: RegExp, text: string, at: number) => {
	pattern.lastIndex = at;
	return pattern.exec(text);
};

export const tagAt = (markup: string, at: number): Tag | undefined => {
	const [start, slash, name] = found(NAME, markup, at) ?? [];
	if (start === undefined || name === undefined) return undefined;
	const tag = { name: name.toLowerCase(), closes: slash === '/' };
	let href: string | undefined;
	let end = at + start.length;
	while (end < markup.length) {
		const last = found(END, markup, end)?.[0];
		if (last !== undefined)
			return { ...tag, href, isEmpty: last.includes('/'), end: end + last.length };
		const [attribute, key, ...values] = found(ATTRIBUTE, markup, end) ?? [];
		if (attribute === undefined) break;
		if (key?.toLowerCase() === 'href') href ??= values.find((value) => value !== undefined) ?? '';
		end += attribute.length;
	}
	return { name: '', closes: false, isEmpty: true, href: undefined, end: markup.length };
};

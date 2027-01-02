import { memoize } from 'effect/Function';
import * as Option from 'effect/Option';
import type { Markdown } from 'effect/ui/html';
import { Fragment, Schema, type Mark, type Node } from 'prosemirror-model';
import { isLink, parsed, plain } from './text.ts';

const list = { group: 'block', content: 'listItem+' };

export const schema = new Schema({
	nodes: {
		doc: { content: 'block+' },
		paragraph: {
			group: 'block',
			content: '(text | hardBreak)*',
			parseDOM: [{ tag: 'p' }],
			toDOM: () => ['p', 0]
		},
		heading: {
			group: 'block',
			content: 'text*',
			defining: true,
			attrs: { level: {} },
			parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({
				tag: `h${level}`,
				attrs: { level: level < 3 ? 2 : 3 }
			})),
			toDOM: ({ attrs }) => [`h${Math.max(2, attrs['level'])}`, 0]
		},
		bulletList: { ...list, parseDOM: [{ tag: 'ul' }], toDOM: () => ['ul', 0] },
		orderedList: {
			...list,
			attrs: { start: { default: 1 } },
			parseDOM: [{ tag: 'ol' }],
			toDOM: ({ attrs }) => ['ol', attrs['start'] === 1 ? {} : { start: attrs['start'] }, 0]
		},
		listItem: {
			content: 'paragraph block*',
			defining: true,
			parseDOM: [{ tag: 'li' }],
			toDOM: () => ['li', 0]
		},
		text: {},
		hardBreak: {
			inline: true,
			selectable: false,
			parseDOM: [{ tag: 'br' }],
			toDOM: () => ['br']
		}
	},
	marks: {
		link: {
			attrs: { href: {}, title: { default: null } },
			inclusive: false,
			parseDOM: [
				{
					tag: 'a[href]',
					getAttrs: (element) => {
						const href = element.getAttribute('href') ?? '';
						return isLink(href) && { href };
					}
				}
			],
			toDOM: ({ attrs }) => ['a', attrs, 0]
		},
		strong: {
			parseDOM: [
				{ tag: 'strong' },
				{ tag: 'b', getAttrs: ({ style }) => style.fontWeight !== 'normal' && null },
				{ style: 'font-weight=400', clearMark: ({ type }) => type.name === 'strong' },
				{
					style: 'font-weight',
					getAttrs: (weight) => /^(?:bold(?:er)?|[5-9]\d\d)$/.test(weight) && null
				}
			],
			toDOM: () => ['strong', 0]
		},
		em: {
			parseDOM: [
				{ tag: 'i' },
				{ tag: 'em' },
				{ style: 'font-style=italic' },
				{ style: 'font-style=normal', clearMark: ({ type }) => type.name === 'em' }
			],
			toDOM: () => ['em', 0]
		}
	}
});

const { nodes, marks } = schema;

const MARK = 'a special link or mark';
const HTML = /<[a-z!/?]/i;

const UNKNOWN = {
	Blockquote: 'a quote',
	CodeBlock: 'code',
	Image: 'an image',
	InlineCode: 'code',
	InlineIsland: MARK,
	Island: MARK,
	Strikethrough: 'crossed-out text',
	Table: 'a table',
	ThematicBreak: 'a dividing line'
} satisfies Partial<Record<(Markdown.Block | Markdown.Inline)['_tag'], string>>;

const DEFINITION = /^([\s>*+\-\d.)]*\[(?:\\.|[^\]\\])+)\]:/gm;

const definesLinks = (text: string) => {
	const asWords = text.replace(DEFINITION, '$1\\]:');
	return (
		asWords !== text &&
		JSON.stringify(parsed(asWords).document) !== JSON.stringify(parsed(text).document)
	);
};

const read = (text: string) => {
	const { document, problems } = parsed(text);
	const foreign: string[] = [];

	const inline = (
		content: readonly Markdown.Inline[],
		around: readonly Mark[] = []
	): readonly Node[] =>
		content.flatMap((part) => {
			switch (part._tag) {
				case 'Text':
					return part.value === '' ? [] : [schema.text(part.value.replaceAll('\n', ' '), around)];
				case 'HardBreak':
					return [nodes.hardBreak.create(null, null, around)];
				case 'Strong':
					return inline(part.content, marks.strong.create().addToSet(around));
				case 'Emphasis':
					return inline(part.content, marks.em.create().addToSet(around));
				case 'Link': {
					const { url, title } = part;
					if (!isLink(url)) foreign.push('a link that does not open here');
					const link = marks.link.create({ href: url, title: Option.getOrNull(title) });
					return inline(part.content, link.addToSet(around));
				}
				default:
					foreign.push(UNKNOWN[part._tag]);
					return [];
			}
		});

	const item = ({ checked, blocks }: Markdown.ListItem) => {
		if (Option.isSome(checked)) foreign.push('a checklist');
		const content = blocks.flatMap(block);
		return nodes.listItem.create(
			null,
			content[0]?.type === nodes.paragraph ? content : [nodes.paragraph.create(), ...content]
		);
	};

	const block = (part: Markdown.Block): readonly Node[] => {
		switch (part._tag) {
			case 'Heading': {
				const content = inline(part.content);
				if (content.some(({ isText }) => !isText)) foreign.push('a heading with two lines');
				return [nodes.heading.create({ level: part.level }, content)];
			}
			case 'Paragraph':
				return [nodes.paragraph.create(null, inline(part.content))];
			case 'List': {
				const items = part.items.map(item);
				const start = Option.getOrElse(part.startNumber, () => 1);
				return [
					part.isOrdered
						? nodes.orderedList.create({ start }, items)
						: nodes.bulletList.create(null, items)
				];
			}
			default:
				foreign.push(UNKNOWN[part._tag]);
				return [];
		}
	};

	const blocks = document.blocks.flatMap(block);
	if (/(?<!\\)<!--/.test(text) || problems.length > 0 || definesLinks(text))
		foreign.push(HTML.test(text) ? 'HTML' : MARK);
	return {
		doc: nodes.doc.create(null, blocks.length === 0 ? [nodes.paragraph.create()] : blocks),
		foreign: foreign[0]
	};
};

interface Char {
	readonly text: string;
	readonly marks: readonly Mark[];
}

const BREAK = '\n';
const isBlank = ({ text }: Char) => /\s/.test(text);
const isWord = ({ text }: Char) => /[^\s\p{P}\p{S}]/u.test(text);
const has = (mark: Mark, char: Char | undefined) => char !== undefined && mark.isInSet(char.marks);

const placesIn = (chars: readonly Char[], pattern: RegExp) => {
	const plain = chars.map(({ text }) => (text.length === 1 ? text : 'x')).join('');
	return new Set(
		[...plain.matchAll(pattern)].flatMap(({ index, 0: found }) =>
			Array.from(found, (_, at) => index + at)
		)
	);
};

const charsOf = (line: Node): readonly Char[] => {
	const all = line.children.flatMap(({ text = BREAK, marks }) =>
		Array.from(text, (text) => ({ text, marks }))
	);
	const idle = placesIn(all, /^[ \t\n]+|[ \t\n]+$|[ \t]+(?=\n)|(?<=\n)[ \t]+/g);
	const chars = all.filter((_, at) => !idle.has(at));
	const reaches = (mark: Mark, at: number, step: number) => {
		let next = at;
		while (has(mark, chars[next]) && isBlank(chars[next]!)) next += step;
		return has(mark, chars[next]);
	};
	return chars.map((char, at) => ({
		...char,
		marks: isBlank(char)
			? char.marks.filter((mark) => reaches(mark, at, -1) && reaches(mark, at, 1))
			: char.marks
	}));
};

interface Style {
	readonly em: '*' | '_';
	readonly escaped?: RegExp;
	readonly bare?: boolean;
	readonly guarded?: boolean;
}

const RISKY =
	/[\\`*_~[\]<&|]|^[#>+\-=:]|(?<=^\d{1,9})[.)]|#+$|:(?=[/:\p{L}])|(?<=www)\.|(?<=\S)@/gimu;

const STYLES: readonly Style[] = [
	{ em: '*', bare: true },
	{ em: '*', escaped: RISKY },
	{ em: '_', escaped: RISKY, guarded: true },
	{ em: '_', escaped: /[!-/:-@[-`{-~]/g, guarded: true }
];

const entity = (text: string) => `&#${text.codePointAt(0)};`;

const addressOf = ({ attrs: { href, title } }: Mark) => {
	const address = /[\s()<>\\]|&[#\w]+;/.test(href) ? `<${href.replace(/[<>\\&]/g, '\\$&')}>` : href;
	return title === null ? address : `${address} "${title.replace(/["\\&]/g, '\\$&')}"`;
};

const spelled = (line: readonly Char[], { em, escaped, bare, guarded }: Style) => {
	const risky = escaped ? placesIn(line, escaped) : new Set<number>();
	const parts = line.map((char, at) => {
		const { text, marks } = char;
		const near = [line[at - 1], line[at + 1]].filter((other) => other !== undefined);
		const isInside = near.some((other) => marks.some((mark) => !has(mark, other)));
		const isOutside = near.some((other) => other.marks.some((mark) => !has(mark, char)));
		const isEdge = isBlank(char) ? marks.length > 0 && (isInside || isOutside) : isOutside;
		const isGuarded = guarded && isEdge && text !== BREAK && (isBlank(char) || isWord(char));
		const source = isGuarded ? entity(text) : risky.has(at) || text === BREAK ? `\\${text}` : text;
		return { ...char, source };
	});
	const nested = (parts: ReadonlyArray<Char & { source: string }>, around: readonly Mark[]) => {
		let written = '';
		let rest = parts;
		while (rest[0]) {
			const [first] = rest;
			const lengthOf = (mark: Mark) => {
				const end = rest.findIndex((char) => !has(mark, char));
				return end === -1 ? rest.length : end;
			};
			const [next] = first.marks
				.filter((mark) => !mark.isInSet(around))
				.map((mark) => ({ mark, length: lengthOf(mark) }))
				.sort((one, other) => other.length - one.length);
			const taken = rest.slice(0, next?.length ?? 1);
			rest = rest.slice(taken.length);
			written += next ? wrapped(next.mark, taken, around) : first.source;
		}
		return written;
	};
	const wrapped = (
		mark: Mark,
		inside: ReadonlyArray<Char & { source: string }>,
		around: readonly Mark[]
	): string => {
		const text = nested(inside, [...around, mark]);
		if (mark.type === marks.strong) return `**${text}**`;
		if (mark.type === marks.em) return `${em}${text}${em}`;
		return bare && text === mark.attrs['href'] ? text : `[${text}](${addressOf(mark)})`;
	};
	return nested(parts, []);
};

const indented = (text: string, by: number) => text.replace(/\n(?!\n)/g, `\n${' '.repeat(by)}`);

export const isList = ({ type }: Node) => type === nodes.bulletList || type === nodes.orderedList;

const lineOf = memoize((line: Node) => {
	const chars = charsOf(line);
	if (chars.length === 0) return '';
	const start = line.type === nodes.heading ? `${'#'.repeat(line.attrs['level'])} ` : '';
	const wanted = line.copy(
		Fragment.from(
			chars.map(({ text, marks }) =>
				text === BREAK ? nodes.hardBreak.create(null, null, marks) : schema.text(text, marks)
			)
		)
	);
	const isRead = (written: string) => {
		const { doc, foreign } = read(`- ${indented(written, 2)}`);
		const found = doc.firstChild;
		return (
			foreign === undefined &&
			found?.childCount === 1 &&
			found.firstChild?.lastChild?.eq(wanted) === true
		);
	};
	const ways = STYLES.map((style) => () => start + spelled(chars, style));
	return (ways.find((way) => isRead(way())) ?? ways[ways.length - 1]!)();
});

const listOf = ({ type, attrs, children }: Node, isOther: boolean) =>
	children
		.map(write)
		.filter((item) => item !== '')
		.map((item, at) => {
			const marker =
				type === nodes.orderedList
					? `${attrs['start'] + at}${isOther ? ')' : '.'}`
					: isOther
						? '*'
						: '-';
			return `${marker} ${indented(item, marker.length + 1)}`;
		})
		.join('\n');

export const write = (parent: Node): string => {
	let written = '';
	let last: { readonly type: Node['type']; readonly isOther: boolean } | undefined;
	for (const child of parent.children) {
		const isOther = isList(child) && last?.type === child.type && !last.isOther;
		const text = isList(child) ? listOf(child, isOther) : lineOf(child);
		if (text === '') continue;
		const isTight =
			isList(child) && parent.type === nodes.listItem && (child.attrs['start'] ?? 1) === 1;
		written += written === '' ? text : `${isTight ? '\n' : '\n\n'}${text}`;
		last = { type: child.type, isOther };
	}
	return written;
};

type Opened =
	| { readonly doc: Node; readonly foreign?: undefined }
	| { readonly doc?: undefined; readonly foreign: string };

export const open = (text: string): Opened => {
	const { doc, foreign } = read(text);
	if (foreign !== undefined) return { foreign };
	return read(write(doc)).doc.eq(doc) ? { doc } : { foreign: 'special marks' };
};

const lettersOf = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, '');

export const lowest = (most: number, holds: (at: number) => boolean) => {
	let [from, to] = [0, most];
	while (from < to) {
		const middle = Math.floor((from + to) / 2);
		if (holds(middle)) to = middle;
		else from = middle + 1;
	}
	return from;
};

const endOf = (text: string, letters: string) =>
	lowest(text.length, (at) => lettersOf(plain(text.slice(0, at))).startsWith(letters));

export const offsetIn = (text: string, doc: Node, pos: number) => {
	const { parent, parentOffset } = doc.resolve(pos);
	const [before, after] = [
		parent.textBetween(0, parentOffset, '', BREAK),
		parent.textBetween(parentOffset, parent.content.size, '', BREAK)
	];
	const letters = lettersOf(doc.textBetween(0, pos));
	const [rest = ''] = /[^\p{L}\p{N}]*$/u.exec(before) ?? [];
	const [next] = lettersOf(after);
	const isBeforeWord =
		rest === before || (rest !== '' && next !== undefined && after.startsWith(next));
	if (next !== undefined && isBeforeWord) {
		const end = endOf(text, letters + next);
		return text.startsWith(next, end - next.length) ? end - next.length : end;
	}
	const end = endOf(text, letters);
	return text.startsWith(rest, end) ? end + rest.length : end;
};

export const posIn = (text: string, doc: Node, offset: number) => {
	const letters: Array<{ readonly letter: string; readonly from: number }> = [];
	doc.descendants((node, pos) => {
		for (const { 0: letter, index } of node.text?.matchAll(/[\p{L}\p{N}]/gu) ?? [])
			letters.push({ letter, from: pos + index });
	});
	const before = text.slice(0, offset);
	const written = Array.from(lettersOf(plain(before)));
	const other = written.findIndex((letter, at) => letter !== letters[at]?.letter);
	const count = other === -1 ? written.length : other;
	const [last, next] = [letters[count - 1], letters[count]];
	const [rest = ''] = /[^\p{L}\p{N}]*$/u.exec(before) ?? [];
	const isAtNext = !last || rest.includes('\n') || /^[\p{L}\p{N}]/u.test(text.slice(offset));
	if (next && isAtNext) return next.from;
	if (!last) return 0;
	const end = last.from + last.letter.length;
	let at = 0;
	for (const mark of rest) if (doc.textBetween(end + at, end + at + 1) === mark) at++;
	return end + at;
};

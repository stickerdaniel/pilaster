const KEPT = [
	...(['p', 'div', 'pre', 'blockquote', 'ul', 'ol', 'li', 'h2', 'h3', 'h4', 'br', 'hr'] as const),
	...(['b', 'strong', 'i', 'em', 'u', 's', 'code', 'a'] as const)
];
type Tag = (typeof KEPT)[number];

interface Marked {
	readonly tag: Tag;
	readonly href: string | undefined;
	readonly parts: readonly Part[];
}
export type Part = string | Marked;

const listed = <Drawn extends Tag>(tags: string, drawn: Drawn) =>
	tags.split(' ').map((tag) => [tag, drawn] as const);

const DRAWN: ReadonlyMap<string, Tag> = new Map<string, Tag>([
	...KEPT.map((tag) => [tag, tag] as const),
	...listed('h1', 'h2'),
	...listed('h5 h6', 'h4'),
	...listed('del strike', 's'),
	...listed(
		'address article aside caption center dd details dt figcaption figure footer form header main nav section summary td th',
		'div'
	)
]);
const WITHOUT_TEXT = new Set(
	'audio button canvas iframe noembed noframes noscript object script select style template textarea title video'.split(
		' '
	)
);
const WITHIN_A_LINE = new Set<Tag>(['b', 'strong', 'i', 'em', 'u', 's', 'code', 'a']);
const SCHEMES = ['https:', 'http:', 'mailto:'];
const DEEPEST = 50;
const PIECE = 200;
const MOST_INSIDE = 100;
const MOST_ELEMENTS = { start: 1000, whole: 20_000 };
export type Extent = keyof typeof MOST_ELEMENTS;
const CUT = 'The rest of this text has too many tags to show here.';

const addressIn = (link: Element) => {
	const address = link.getAttribute('href') ?? '';
	if (!URL.canParse(address)) return undefined;
	const { href, protocol } = new URL(address);
	return SCHEMES.includes(protocol) ? href : undefined;
};

const nestingIn = (page: Document) => {
	let inside = 0;
	for (let last: Element | null = page.body; last; last = last.lastElementChild) inside += 1;
	return inside;
};

const read = (markup: string, extent: Extent) => {
	const page = document.implementation.createHTMLDocument();
	const elements = page.getElementsByTagName('*');
	const isFull = () => elements.length > MOST_ELEMENTS[extent] || nestingIn(page) > MOST_INSIDE;
	let at = 0;
	page.open();
	for (; at < markup.length && !isFull(); at += PIECE) page.write(markup.slice(at, at + PIECE));
	page.close();
	return { body: page.body, isCut: at < markup.length };
};

interface Step {
	readonly node: Node | null;
	readonly into: Part[];
	readonly depth: number;
}

export const clean = (markup: string, extent: Extent) => {
	const { body, isCut } = read(markup, extent);
	const found: Part[] = [];
	const steps: Step[] = [{ node: body.firstChild, into: found, depth: 0 }];
	for (let step = steps.pop(); step; step = steps.pop()) {
		const { node, into, depth } = step;
		if (!node) continue;
		steps.push({ node: node.nextSibling, into, depth });
		if (node instanceof Text) into.push(node.data);
		if (!(node instanceof HTMLElement) || WITHOUT_TEXT.has(node.localName)) continue;
		const tag = DRAWN.get(node.localName);
		const href = tag === 'a' ? addressIn(node) : undefined;
		const isDrawn = tag && depth < DEEPEST && (tag !== 'a' || href !== undefined);
		const parts = isDrawn ? [] : into;
		if (isDrawn) into.push({ tag, href, parts });
		steps.push({ node: node.firstChild, into: parts, depth: isDrawn ? depth + 1 : depth });
	}
	if (isCut && extent === 'whole') found.push({ tag: 'p', href: undefined, parts: [CUT] });
	return { parts: found, isCut };
};

const spaced = (parts: readonly Part[]): string =>
	parts
		.map((part) => {
			if (typeof part === 'string') return part;
			const words = spaced(part.parts);
			return WITHIN_A_LINE.has(part.tag) ? words : ` ${words} `;
		})
		.join('');

export const wordsIn = (parts: readonly Part[]) => spaced(parts).replace(/\s+/g, ' ').trim();

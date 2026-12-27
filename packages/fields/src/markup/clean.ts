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
const HTML_AND_BODY = 2;
const MOST = { start: { elements: 1000, marks: 4000 }, whole: { elements: 5000, marks: 20_000 } };
export type Extent = keyof typeof MOST;
const CUT = 'The rest of this text has too many tags to show here.';

const addressIn = (link: Element) => {
	const address = link.getAttribute('href') ?? '';
	if (!URL.canParse(address)) return undefined;
	const { href, protocol } = new URL(address);
	return SCHEMES.includes(protocol) ? href : undefined;
};

const nestingIn = (tree: Node) => {
	const walker = document.createTreeWalker(tree, NodeFilter.SHOW_ELEMENT);
	let inside = 0;
	while (walker.lastChild()) inside += 1;
	return inside;
};

const contentsOf = (templates: Iterable<Element>) =>
	Array.from(templates).flatMap((template) =>
		template instanceof HTMLTemplateElement ? [template.content] : []
	);

const read = (markup: string, extent: Extent) => {
	const page = document.implementation.createHTMLDocument();
	const elements = page.getElementsByTagName('*');
	const templates = page.getElementsByTagName('template');
	const [write, close] = [page.write.bind(page), page.close.bind(page)];
	const most = MOST[extent];
	let marks = 0;
	const isFull = () => {
		if (marks > most.marks || nestingIn(page) - HTML_AND_BODY > MOST_INSIDE) return true;
		let count = elements.length;
		const contents = contentsOf(templates);
		for (const content of contents) {
			count += content.querySelectorAll('*').length;
			contents.push(...contentsOf(content.querySelectorAll('template')));
			if (nestingIn(content) > MOST_INSIDE) return true;
		}
		return count > most.elements;
	};
	let at = 0;
	page.open();
	for (; at < markup.length && !isFull(); at += PIECE) {
		const piece = markup.slice(at, at + PIECE);
		marks += piece.split('<').length - 1;
		write(piece);
	}
	close();
	return { page, isCut: at < markup.length };
};

const nameOf = (element: HTMLElement) =>
	element instanceof HTMLFormElement ? 'form' : element.localName;

interface Place {
	readonly into: Part[];
	readonly depth: number;
}

const drawnInto = ({ into, depth }: Place, node: Node): Place | undefined => {
	if (node instanceof Text) into.push(node.data);
	if (!(node instanceof HTMLElement)) return undefined;
	const name = nameOf(node);
	if (WITHOUT_TEXT.has(name)) return undefined;
	const tag = DRAWN.get(name);
	const href = tag === 'a' ? addressIn(node) : undefined;
	if (!tag || depth >= DEEPEST || (tag === 'a' && href === undefined)) return { into, depth };
	const parts: Part[] = [];
	into.push({ tag, href, parts });
	return { into: parts, depth: depth + 1 };
};

export const clean = (markup: string, extent: Extent) => {
	const { page, isCut } = read(markup, extent);
	const walker = document.createTreeWalker(page, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
	const found: Part[] = [];
	const around: Place[] = [];
	let place: Place = { into: found, depth: 0 };
	let isThere = walker.firstChild() !== null;
	while (isThere) {
		const inside = drawnInto(place, walker.currentNode);
		if (inside && walker.firstChild()) {
			around.push(place);
			place = inside;
			continue;
		}
		isThere = walker.nextSibling() !== null;
		while (!isThere && walker.parentNode()) {
			place = around.pop() ?? place;
			isThere = walker.nextSibling() !== null;
		}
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

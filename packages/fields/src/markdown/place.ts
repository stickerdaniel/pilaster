import type { Node } from 'prosemirror-model';
import type { EditorView } from 'prosemirror-view';
import { lowest, offsetIn, posIn } from './document.ts';
import { caretAt } from './commands.ts';

type Place =
	| { readonly doc: Node; readonly pos: number; readonly top: number }
	| { readonly text: string; readonly offset: number; readonly top: number };

const LINE = 14;

const isSeen = (element: Element, y: number) =>
	element.contains(
		document.elementFromPoint(element.getBoundingClientRect().left + LINE, y + LINE / 2)
	);

const firstSeen = (element: Element) => {
	let y = Math.max(element.getBoundingClientRect().top, 0);
	while (y < innerHeight && !isSeen(element, y)) y += LINE;
	return y;
};

const scrollerOf = (element: Element): Element | null => {
	const { parentElement: parent } = element;
	const isScroller =
		parent === null ||
		(parent.scrollHeight > parent.clientHeight &&
			/auto|scroll/.test(getComputedStyle(parent).overflowY));
	return isScroller ? parent : scrollerOf(parent);
};

const show = (element: Element, line: Element, away: number) => {
	scrollerOf(element)?.scrollBy(0, away);
	line.scrollIntoView({ block: 'nearest' });
};

const measure = <A>(
	source: HTMLTextAreaElement,
	use: (caret: Element, topAt: (offset: number) => number) => A
) => {
	const copy = document.createElement('div');
	const caret = document.createElement('span');
	copy.className = source.className;
	copy.ariaHidden = 'true';
	Object.assign(copy.style, {
		display: 'block',
		position: 'absolute',
		visibility: 'hidden',
		width: `${source.offsetWidth}px`,
		whiteSpace: 'pre-wrap',
		overflowWrap: 'break-word'
	});
	caret.textContent = '\u200b';
	source.after(copy);
	const away = source.getBoundingClientRect().top - copy.getBoundingClientRect().top;
	copy.style.translate = `0 ${away}px`;
	const result = use(caret, (offset) => {
		copy.replaceChildren(source.value.slice(0, offset), caret);
		return caret.getBoundingClientRect().top;
	});
	copy.remove();
	return result;
};

export const placeIn = (shown: EditorView | HTMLTextAreaElement): Place => {
	if (shown instanceof HTMLTextAreaElement)
		return measure(shown, (_, topAt) => {
			const { value: text, selectionStart: caret } = shown;
			const first = isSeen(shown, topAt(caret)) ? undefined : firstSeen(shown);
			const offset =
				first === undefined ? caret : lowest(text.length, (offset) => topAt(offset) >= first);
			return { text, offset, top: topAt(offset) };
		});
	const { dom, state } = shown;
	const { doc, selection } = state;
	const topAt = (pos: number) => shown.coordsAtPos(pos).top;
	const seen = () => {
		const { left } = dom.getBoundingClientRect();
		const first = firstSeen(dom);
		const posAt = (y: number): number => {
			const { pos = 0 } = shown.posAtCoords({ left: left + LINE, top: y + LINE / 2 }) ?? {};
			return topAt(pos) < first && y < innerHeight ? posAt(y + LINE) : pos;
		};
		return posAt(first);
	};
	const pos = isSeen(dom, topAt(selection.head)) ? selection.head : seen();
	return { doc, pos, top: topAt(pos) };
};

export const goTo = (place: Place, shown: EditorView | HTMLTextAreaElement) => {
	if (shown instanceof HTMLTextAreaElement) {
		if (!('doc' in place)) return;
		const offset = offsetIn(shown.value, place.doc, place.pos);
		shown.setSelectionRange(offset, offset);
		measure(shown, (caret, topAt) => show(shown, caret, topAt(offset) - place.top));
	} else if ('text' in place) {
		const pos = posIn(place.text, shown.state.doc, place.offset);
		shown.dispatch(caretAt(shown.state, pos));
		const { node } = shown.domAtPos(pos);
		const line = node instanceof Element ? node : node.parentElement;
		if (line) show(shown.dom, line, shown.coordsAtPos(pos).top - place.top);
	}
};

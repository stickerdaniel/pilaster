import { keydownHandler } from 'prosemirror-keymap';
import type { Node } from 'prosemirror-model';
import { TextSelection, type EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { expect, test } from 'vitest';
import { commandOf, replaced, start, Step } from './commands.ts';
import { open, write } from './document.ts';

const docOf = (text: string) => {
	const { doc, foreign } = open(text);
	if (doc === undefined) throw new Error(`${text} holds ${foreign}`);
	return doc;
};

const contentOf = (node: Node): unknown => {
	if (node.isTextblock) {
		const line = node.children
			.flatMap(({ text = '\n', marks }) =>
				Array.from(text, (char) =>
					/\s/.test(char)
						? char
						: `${char}<${marks.map(({ type, attrs }) => type.name + JSON.stringify(attrs)).join()}>`
				)
			)
			.join('');
		const shown = line.replace(/^[ \t\n]+|[ \t\n]+$|[ \t]+(?=\n)|(?<=\n)[ \t]+/g, '');
		return shown && { [node.type.name + JSON.stringify(node.attrs)]: shown };
	}
	const inside = node.children.map(contentOf).filter(Boolean);
	return inside.length > 0 && { [node.type.name + JSON.stringify(node.attrs)]: inside };
};

const person = (text: string) => {
	let state: EditorState = start(docOf(text), () => true);
	const view = {
		get state() {
			return state;
		},
		dispatch: (tr: EditorState['tr']) => {
			state = state.apply(tr);
		},
		endOfTextblock: (side: string) => {
			const { parentOffset, parent } = state.selection.$from;
			return side === 'backward' ? parentOffset === 0 : parentOffset === parent.content.size;
		}
	} as unknown as EditorView;
	const isMac = keydownHandler({ 'Mod-z': () => true })(view, {
		key: 'z',
		metaKey: true
	} as KeyboardEvent);
	const press = (key: string, mod = false) => {
		const event = { key, [isMac ? 'metaKey' : 'ctrlKey']: mod } as unknown as KeyboardEvent;
		state.plugins.some((plugin) => plugin.props.handleKeyDown?.call(plugin, view, event));
	};
	return {
		get state() {
			return state;
		},
		press,
		type: (typed: string) => view.dispatch(state.tr.insertText(typed)),
		step: (step: typeof Step.Type) => commandOf(step)(state, view.dispatch, view),
		set: (next: string) => view.dispatch(replaced(state, docOf(next))),
		select: (from: number, to = from) => {
			const { doc } = state;
			const [$from, $to] = [from, to].map((at) => doc.resolve(at % (doc.content.size + 1)));
			view.dispatch(state.tr.setSelection(TextSelection.between($from!, $to!)));
		}
	};
};

const START = '## Arbeiten mit Holz\n\nIn der **Werkstatt** baut ihr.\n\n- eins\n- zwei';

const STEPS: ReadonlyArray<
	(who: ReturnType<typeof person>, next: (below: number) => number) => unknown
> = [
	(who, next) =>
		who.type(
			[
				'wort ',
				'a',
				' ',
				'*',
				'_x_',
				'1. ',
				'- ',
				'#',
				'](',
				'`',
				'https://a.example',
				'x@y.example',
				'<b>',
				'&amp;',
				':',
				'\\',
				'⚙',
				'漢',
				'~',
				'[ ] ',
				'|'
			][next(21)]!
		),
	(who, next) => who.type(['Säge', '(neu)', '!', '"', '.'][next(5)]!),
	(who) => who.press('Enter'),
	(who) => who.press('Enter'),
	(who) => who.press('Backspace'),
	(who) => who.press('Delete'),
	(who) => who.press('Shift-Enter'),
	(who) => who.press('b', true),
	(who) => who.press('i', true),
	(who, next) => who.select(next(400)),
	(who, next) => who.select(next(400), next(400)),
	(who, next) => who.select(next(400), next(400)),
	(who) => who.step(Step.Listed({ list: 'bulletList' })),
	(who) => who.step(Step.Listed({ list: 'orderedList' })),
	(who, next) =>
		who.step(Step.Styled({ style: (['text', 'heading', 'subheading'] as const)[next(3)]! })),
	(who, next) =>
		who.step(Step.Linked({ address: [null, 'https://a.example/x?y=1&z=(2)', '/rooms'][next(3)]! })),
	(who) => who.press('z', true)
];

test('every step of 200 random walks can be written and read back, and Undo returns to the start', () => {
	for (let seed = 1; seed <= 200; seed++) {
		let last = seed;
		const next = (below: number) => {
			last = (last * 1664525 + 1013904223) >>> 0;
			return Math.floor((last / 2 ** 32) * below);
		};
		const who = person(START);
		for (let step = 0; step < 25; step++) {
			STEPS[next(STEPS.length)]!(who, next);
			const written = write(who.state.doc);
			const { doc } = open(written);
			expect(doc && contentOf(doc), `walk ${seed}, step ${step}: ${written}`).toEqual(
				contentOf(who.state.doc)
			);
		}
		for (let step = 0; step < 25; step++) who.press('z', true);
		expect(write(who.state.doc), `walk ${seed}`).toBe(START);
	}
}, 30_000);

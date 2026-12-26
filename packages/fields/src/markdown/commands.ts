import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import {
	autoJoin,
	baseKeymap,
	chainCommands,
	setBlockType,
	splitBlock,
	toggleMark
} from 'prosemirror-commands';
import { closeHistory, history, redo, undo } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import type { Mark, MarkType, Node, ResolvedPos } from 'prosemirror-model';
import { liftListItem, splitListItem, wrapInList } from 'prosemirror-schema-list';
import { EditorState, Selection, type Command } from 'prosemirror-state';
import { isList, schema } from './document.ts';
import { isLink } from './text.ts';

const { nodes, marks } = schema;

const List = Schema.Literals(['bulletList', 'orderedList']);

export const Style = Schema.Literals(['text', 'heading', 'subheading']);

export const Format = Schema.Struct({
	style: Style,
	strong: Schema.Boolean,
	em: Schema.Boolean,
	list: Schema.NullOr(List),
	link: Schema.NullOr(Schema.String)
});

export const Step = UiSchema.TaggedEnum({
	Marked: { mark: Schema.Literals(['strong', 'em']) },
	Listed: { list: List },
	Styled: { style: Style },
	Linked: { address: Schema.NullOr(Schema.String) }
});

const listAt = ($from: ResolvedPos) => {
	for (let depth = $from.depth; depth > 0; depth--) {
		const node = $from.node(depth);
		if (isList(node)) return { node, pos: $from.before(depth) };
	}
	return undefined;
};

const marksIn = ({ doc, selection, storedMarks }: EditorState): ReadonlyArray<readonly Mark[]> => {
	const { empty, from, to, $from } = selection;
	if (empty) return [storedMarks ?? $from.marks()];
	const found: Array<readonly Mark[]> = [];
	doc.nodesBetween(from, to, (node, at) => {
		const text = node.text?.slice(Math.max(0, from - at), to - at) ?? '';
		if (text.trim() !== '') found.push(node.marks);
	});
	return found;
};

const linkIn = (state: EditorState) =>
	marksIn(state).flatMap((set) => marks.link.isInSet(set) ?? [])[0];

export const formatOf = (state: EditorState): typeof Format.Type => {
	const { $from } = state.selection;
	const { type, attrs } = $from.parent;
	const list = listAt($from)?.node.type;
	const sets = marksIn(state);
	const isEverywhere = (mark: MarkType) =>
		sets.length > 0 && sets.every((set) => mark.isInSet(set) !== undefined);
	return {
		style: type !== nodes.heading ? 'text' : attrs['level'] < 3 ? 'heading' : 'subheading',
		strong: isEverywhere(marks.strong),
		em: isEverywhere(marks.em),
		list: list === undefined ? null : list === nodes.bulletList ? 'bulletList' : 'orderedList',
		link: linkIn(state)?.attrs['href'] ?? null
	};
};

const inTurn =
	(...commands: readonly Command[]): Command =>
	(state, dispatch) => {
		const { tr } = state;
		let now = state;
		for (const command of commands)
			command(now, (done) => {
				for (const step of done.steps) tr.step(step);
				now = now.apply(done);
			});
		if (tr.docChanged) dispatch?.(tr.scrollIntoView());
		return tr.docChanged;
	};

const styled =
	(style: typeof Style.Type): Command =>
	(state, dispatch) =>
		style === 'text'
			? setBlockType(nodes.paragraph)(state, dispatch)
			: inTurn(
					...Array.from({ length: state.selection.$from.depth }, () =>
						liftListItem(nodes.listItem)
					),
					setBlockType(nodes.heading, { level: style === 'heading' ? 2 : 3 })
				)(state, dispatch);

const listed =
	(list: typeof List.Type): Command =>
	(state, dispatch) => {
		const type = nodes[list];
		const current = listAt(state.selection.$from);
		if (current === undefined)
			return inTurn(
				setBlockType(nodes.paragraph),
				autoJoin(wrapInList(type), (before, after) => before.type === type && after.type === type)
			)(state, dispatch);
		if (current.node.type === type) return liftListItem(nodes.listItem)(state, dispatch);
		dispatch?.(state.tr.setNodeMarkup(current.pos, type));
		return true;
	};

const around = ($at: ResolvedPos, link: Mark) => {
	const start = $at.start();
	let from = start;
	let to = $at.end();
	$at.parent.forEach((child, offset) => {
		if (link.isInSet(child.marks)) return;
		if (start + offset < $at.pos) from = start + offset + child.nodeSize;
		else to = Math.min(to, start + offset);
	});
	return { from, to };
};

const linked =
	(address: string | null): Command =>
	(state, dispatch) => {
		if (address !== null && !isLink(address)) return false;
		const { tr, selection } = state;
		const { empty, $from } = selection;
		const current = linkIn(state);
		const { from, to } = empty && current ? around($from, current) : selection;
		if (address === null) dispatch?.(tr.removeMark(from, to, marks.link));
		else {
			const link = marks.link.create({ ...current?.attrs, href: address });
			const words = schema.text(address.replace(/^mailto:/i, ''), link.addToSet($from.marks()));
			dispatch?.(
				(from === to
					? tr.insert(from, words)
					: tr.removeMark(from, to, marks.link).addMark(from, to, link)
				).scrollIntoView()
			);
		}
		return true;
	};

export const commandOf = (step: typeof Step.Type): Command => {
	switch (step._tag) {
		case 'Marked':
			return toggleMark(marks[step.mark], null, { removeWhenPresent: false });
		case 'Listed':
			return listed(step.list);
		case 'Styled':
			return styled(step.style);
		case 'Linked':
			return linked(step.address);
	}
};

const always =
	(command: Command): Command =>
	(...given) =>
		command(...given) || true;

const breakLine: Command = (state, dispatch) => {
	if (state.selection.$from.parent.type !== nodes.paragraph) return false;
	dispatch?.(state.tr.replaceSelectionWith(nodes.hardBreak.create()).scrollIntoView());
	return true;
};

const leaveList: Command = (state, dispatch) => {
	const { empty, $from } = state.selection;
	const isAtStart =
		empty && $from.parentOffset === 0 && listAt($from) !== undefined && $from.index(-1) === 0;
	return isAtStart && liftListItem(nodes.listItem)(state, dispatch);
};

export const start = (doc: Node, askLink: Command) =>
	EditorState.create({
		doc,
		plugins: [
			history(),
			keymap({
				'Mod-b': commandOf(Step.Marked({ mark: 'strong' })),
				'Mod-i': commandOf(Step.Marked({ mark: 'em' })),
				'Mod-k': askLink,
				'Mod-z': always(undo),
				'Mod-y': always(redo),
				'Mod-Shift-z': always(redo),
				Enter: chainCommands(splitListItem(nodes.listItem), liftListItem(nodes.listItem)),
				'Shift-Enter': chainCommands(breakLine, splitBlock),
				Backspace: leaveList
			}),
			keymap(baseKeymap)
		]
	});

export const caretAt = ({ tr, doc }: EditorState, pos: number) =>
	tr.setSelection(Selection.near(doc.resolve(pos)));

export const replaced = ({ tr, doc }: EditorState, next: Node) =>
	closeHistory(tr.replaceWith(0, doc.content.size, next.content)).setTime(0);

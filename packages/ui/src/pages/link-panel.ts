import { labelOfList, namesIn, submitOf, type AnyAction } from '#repo/core/internal';
import type { Kit } from './kit.ts';

type Texts = Readonly<Record<string, string>>;

interface Seen {
	readonly given: {
		readonly [field in string]?: { readonly id: string; readonly label: string };
	};
}

interface Typing {
	readonly seen: Seen;
	readonly drafts: Texts;
	readonly labels: Texts;
}

interface Closed {
	readonly chosen?: ReadonlyArray<{ readonly field: string; readonly id: string }>;
}

export const linkPanelOf = ({ resource, inputs, noun, create, peerOf }: Kit) => {
	const ends: readonly string[] = resource.between ?? [];
	const inputsOf = (action: AnyAction | undefined) => (action ? inputs(action) : {});
	const idsAt = (end: string, { drafts }: Pick<Typing, 'drafts'>) =>
		(inputsOf(create)[end]?.parse(drafts[end] ?? '') ?? []) as readonly string[];
	const chosenAt = (end: string, typing: Typing) =>
		idsAt(end, typing).map((id) => namesIn(typing.labels[end]).get(id) ?? id);

	const hereIn = ({ given }: Seen) => {
		const end = ends.find((id) => id in given);
		const here = given[end ?? ''];
		const peer = peerOf(end ?? '');
		return end !== undefined && here && peer
			? { ...here, end, peer, counted: peer.isShared ? noun : peer.noun }
			: undefined;
	};

	const countIn = (typing: Typing) => {
		const here = hereIn(typing.seen);
		const counts = ends.map((end) => idsAt(end, typing).length);
		const count = counts.reduce((pairs, each) => pairs * each, 1);
		const { one, other } = here?.counted ?? noun;
		return { count, here, text: `${count} ${count === 1 ? one : other}` };
	};

	return {
		adds: (action: AnyAction | undefined) => action !== undefined && action === create,
		ownEnd: (seen: Seen) => hereIn(seen)?.end,
		startsWith: (seen: Seen): { readonly drafts: Texts; readonly labels: Texts } => {
			const here = hereIn(seen);
			if (!here) return { drafts: {}, labels: {} };
			const { end, id, label } = here;
			return {
				drafts: { [end]: inputsOf(create)[end]?.draft([id]) ?? '' },
				labels: { [end]: labelOfList([[id, label]]) }
			};
		},
		otherAt: (end: string, typing: Typing) => {
			const other = peerOf(end)?.end;
			const ids = other === undefined ? [] : idsAt(other, typing);
			return ids.length === 1 ? ids[0] : undefined;
		},
		pickedFrom: (seen: Seen): Texts => {
			const here = hereIn(seen);
			return here ? { chosen: here.peer.end } : {};
		},
		titleOf: (action: AnyAction, { given }: Seen) => {
			const here = hereIn({ given });
			return here ? `Add ${here.counted.other} to ${here.label}` : action.title;
		},
		submitOf: (action: AnyAction, typing: Typing) => {
			const { count, text } = countIn(typing);
			return count === 0 ? submitOf(action) : `Add ${text}`;
		},
		helpAt: (end: string, seen: Seen) => {
			const hasMore = Object.keys(inputsOf(create)).some((id) => !ends.includes(id));
			return hasMore && hereIn(seen)?.peer.end === end
				? 'Each one will get the values below.'
				: undefined;
		},
		closedIn: (seen: Seen, rejection: object) => {
			const here = hereIn(seen);
			const { chosen } = rejection as Closed;
			return here && chosen?.some(({ field, id }) => field === here.end && id === here.id)
				? `${here.label} can take no new links.`
				: undefined;
		},
		labelsIn: ({ labels }: Pick<Typing, 'labels'>, record: object | null): Texts =>
			Object.fromEntries(
				ends.flatMap((end) => {
					const id = record && (record as Texts)[end];
					const name = id ? namesIn(labels[end]).get(id) : undefined;
					return name === undefined ? [] : [[end, name]];
				})
			),
		toldOf: (typing: Typing) => {
			const { count, here, text } = countIn(typing);
			const [name] = here && count === 1 ? chosenAt(here.peer.end, typing) : [];
			return `${name ?? text} added`;
		}
	};
};
export type LinkPanel = ReturnType<typeof linkPanelOf>;

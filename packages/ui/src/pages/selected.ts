import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { DropdownMenu } from '#repo/components/internal';
import { titleOfMany, type Chosen, type Noun } from '#repo/core/internal';
import type { Kit } from './kit.ts';
import {
	countOf,
	exceptIn,
	isTickedIn,
	Many,
	recordsIn,
	Selection,
	type InSight
} from './selection.ts';

const NAMED = 3;

const SAID = {
	refused: 'An action takes up to 1,000 ticked rows, or all but 1,000.',
	alone: 'Took this row alone. The first one is no longer loaded, so Shift starts here.'
};
const number = (count: number) => count.toLocaleString('en');
const numbered = (count: number, { one, other }: Noun, between = ' ') =>
	`${number(count)}${between}${count === 1 ? one : other}`;

interface Nouns {
	readonly rows: Noun;
	readonly records: Noun;
	readonly areOwn: boolean;
}

const rowsOf = (selection: Selection, seen: InSight, { rows, records, areOwn }: Nouns) => {
	const count = countOf(selection, seen);
	if (count !== null) return numbered(count, rows, ' selected ');
	const out = exceptIn(selection).length;
	const but = areOwn ? `those of ${numbered(out, records)}` : number(out);
	return `all ${rows.other}${out > 0 ? ` but ${but}` : ''}`;
};

const saidOf = (selection: Selection, seen: InSight, nouns: Nouns) =>
	rowsOf(selection, seen, nouns).replace(/^a/, 'A');

const footOf = (selection: Selection, seen: InSight, nouns: Nouns) => {
	if (selection.says) return SAID[selection.says];
	const count = countOf(selection, seen);
	return count === null
		? saidOf(selection, seen, nouns)
		: `${number(count)} of ${number(Math.max(count, seen.total ?? 0))} ${nouns.rows.other} selected`;
};

const toldApart = (records: ReturnType<typeof recordsIn>) => {
	const alike = Map.groupBy(records, ({ title }) => title);
	return records.map(({ title, second }) =>
		second && (alike.get(title)?.length ?? 0) > 1 ? `${title} (${second})` : title
	);
};

const takenBy = (selection: Selection, seen: InSight, { areOwn }: Nouns) => {
	if (!selection.everything) return recordsIn(selection.marked).length;
	return areOwn ? null : countOf(selection, seen);
};

const manyOf = (
	selection: Selection,
	asked: { readonly search: string; readonly filters: object; readonly lens?: string },
	seen: InSight,
	nouns: Nouns
): Many => {
	const { everything, marked } = selection;
	const isTicked = isTickedIn(selection);
	const ticked = recordsIn(everything ? seen.rows.filter(({ id }) => isTicked(id)) : marked);
	const except = exceptIn(selection);
	const isCounting = except.length > 0 && seen.without === undefined;
	const known = isCounting ? { ...seen, without: null } : seen;
	const count = takenBy(selection, known, nouns);
	return {
		count,
		...(isCounting && seen.total !== undefined && { upTo: seen.total }),
		...(count === null && {
			rows: { said: saidOf(selection, known, nouns), areOwn: nouns.areOwn }
		}),
		names: toldApart(ticked).slice(0, NAMED),
		chosen: (everything
			? { ...asked, ...(except.length > 0 && { except }) }
			: { ids: ticked.map(({ id }) => id) }) as Chosen
	};
};

const Seen = Schema.Unknown as unknown as Schema.Codec<InSight, unknown>;
const Asked = Schema.Struct({
	search: Schema.String,
	filters: Schema.Record(Schema.String, Schema.Unknown),
	lens: Schema.optionalKey(Schema.String)
});
const MenuEvents = UiSchema.TaggedEnum({ Picked: { action: Schema.String, many: Many } });
const MenuMessage = UiSchema.TaggedEnum({ Picked: { action: Schema.String } });

export const selectedOf = (kit: Kit) => {
	const records = kit.acts.noun;
	const nouns = { rows: kit.noun, records, areOwn: !kit.showsRecords };

	const Foot = Html.component({
		name: 'SelectedFoot',
		props: Schema.Struct({ selection: Selection, seen: Seen }),
		model: Schema.Null,
		message: Schema.Never
	}).make({
		init: () => null,
		update: {},
		view: (h) => h.span.children(footOf(h.props.selection, h.props.seen, nouns))
	});

	const Menu = Html.component({
		name: 'SelectedMenu',
		props: Schema.Struct({
			selection: Selection,
			seen: Seen,
			asked: Asked,
			person: Schema.String,
			within: Schema.Boolean
		}),
		model: Schema.Null,
		message: MenuMessage,
		events: MenuEvents
	}).make({
		init: () => null,
		update: {
			Picked: ($, { action }) => {
				const { selection, seen, asked } = $.props;
				return $.emit(MenuEvents.Picked({ action, many: manyOf(selection, asked, seen, nouns) }));
			}
		},
		view: (h) => {
			const { selection, seen, asked, person, within } = h.props;
			return DropdownMenu(h, {
				key: 'many',
				props: {
					label: `Actions for ${rowsOf(selection, seen, nouns)}`,
					text: 'Actions',
					variant: 'outline',
					size: within ? 'sm' : 'default',
					items: kit.manyUnder(person, asked.filters).map((action) => ({
						value: action.actionName,
						label: titleOfMany(action, records, takenBy(selection, seen, nouns)),
						danger: action.danger
					}))
				},
				onEmit: {
					Opened: () => undefined,
					Picked: ({ value }) => MenuMessage.Picked({ action: value })
				}
			});
		}
	});

	return { Foot, Menu };
};

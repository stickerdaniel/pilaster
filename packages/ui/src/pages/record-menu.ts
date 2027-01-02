import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { DropdownMenu } from '#repo/components/internal';
import { changesAfter } from '../action/changes.ts';
import { queriesOf, refusalIn } from '../resource/resource-queries.ts';
import { AnyRow, type Kit } from './kit.ts';
import { itemOf, linkItemOf } from './parts.ts';
import { applySaved, SavedChange } from './saved.ts';

const Item = Schema.Struct({
	value: Schema.String,
	label: Schema.String,
	danger: Schema.Boolean,
	apart: Schema.optionalKey(Schema.Boolean)
});

export type MenuItems = ReadonlyArray<typeof Item.Type>;

const MenuEvents = UiSchema.TaggedEnum({
	Opened: {},
	Picked: { value: Schema.String },
	PickedAction: { action: Schema.String, row: AnyRow }
});
const MenuMessage = UiSchema.TaggedEnum({ Opened: {}, Picked: { value: Schema.String } });

export const recordMenuOf = (kit: Kit) => {
	const { whole, acts } = kit;
	const { ReadRecord } = queriesOf(whole);
	const { one, other } = whole.noun;

	return Html.component({
		name: 'RecordMenu',
		props: Schema.Struct({
			id: Schema.String,
			label: Schema.String,
			person: Schema.String,
			saved: Schema.Array(SavedChange),
			others: Schema.Array(Item)
		}),
		model: Schema.Struct({ asked: Schema.Boolean }),
		message: MenuMessage,
		events: MenuEvents,
		restore: false,
		queries: {
			found: {
				query: ReadRecord,
				args: ({ model, props }) => (model.asked ? { id: props.id } : undefined),
				dropPrevious: true
			}
		}
	}).make({
		init: () => ({ asked: false }),
		update: {
			Opened: ($) => $.evolve({ asked: () => true }).emit(MenuEvents.Opened()),
			Picked: ($, { value }) => {
				const row = Option.getOrNull(AsyncResult.value($.queries.found));
				return row && kit.actionNamed(value)
					? $.emit(
							MenuEvents.PickedAction({
								action: value,
								row: {
									record: row.record,
									withheld: row.withheld,
									locked: row.locked,
									labels: row.labels,
									available: row.available
								}
							})
						)
					: $.emit(MenuEvents.Picked({ value }));
			}
		},
		view: (h) => {
			const { id, label, person, saved, others } = h.props;
			const result = h.queries.found;
			const answer = Option.getOrUndefined(AsyncResult.value(result));
			const found = answer && applySaved(whole, answer, changesAfter(saved, result));
			const refusal = refusalIn(result);
			const isGone = answer === null || found === null || found?.removed;
			const offers = found
				? [...kit.mainOffers(found.available), ...kit.otherOffers(found.available, person)]
				: [];
			const links = found ? kit.linksOn(found, person) : [];
			const reasons = offers.filter(({ reason }) => reason !== undefined);
			const why = refusal
				? [`You do not have the right to see ${other}.`]
				: isGone
					? [`This ${one} is no longer available to you.`]
					: AsyncResult.isFailure(result) && !found
						? [`The ${one} did not arrive. Trying again.`]
						: reasons.map(({ action, reason }) =>
								reasons.length > 1 ? `${action.title}: ${reason}` : `${reason}`
							);
			const actions = kit.onRowFor(person).map((action) => {
				const offer = offers.find((offer) => offer.action === action);
				const isOpen = offer !== undefined && offer.reason === undefined;
				return { ...itemOf({ action, reason: undefined }), closed: !isOpen };
			});
			const ways = acts.links
				.filter(({ href }) => typeof href === 'function')
				.map(({ title }) => {
					const target = links.find((link) => link.title === title);
					return target
						? { ...linkItemOf(target), keepsIcon: true }
						: {
								value: `link ${title}`,
								label: title,
								danger: false,
								closed: true,
								keepsIcon: true
							};
				});
			return DropdownMenu(h, {
				key: 'menu',
				props: {
					label,
					subject: id,
					variant: 'ghost',
					size: 'icon-sm',
					items: [
						...(refusal || isGone ? [] : [...actions, ...ways]),
						...others,
						...why.map((label, index) => ({
							value: `why ${index}`,
							label,
							danger: false,
							closed: true,
							atFoot: true
						}))
					]
				},
				onEmit: {
					Opened: () => MenuMessage.Opened(),
					Picked: ({ value }) => MenuMessage.Picked({ value })
				}
			});
		}
	});
};

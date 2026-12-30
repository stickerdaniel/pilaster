import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { initialsOf, isRefused, ReadChoices } from '#repo/fields/internal';
import type { Kit } from '../pages/kit.ts';
import { FilterItem, FilterList } from './filter-list.ts';

const FEW = 7;
const Items = Schema.Array(FilterItem);

const OptionsMessage = UiSchema.TaggedEnum({
	Typed: { text: Schema.String },
	Picked: { items: Items }
});
const OptionsEvents = UiSchema.TaggedEnum({ Picked: { items: Items } });

export const filterOptionsOf = (kit: Kit) =>
	Html.component({
		name: 'FilterOptions',
		props: Schema.Struct({
			field: Schema.String,
			person: Schema.String,
			asks: Schema.Boolean,
			none: Schema.NullOr(FilterItem),
			items: Items,
			chosen: Items
		}),
		model: Schema.Struct({ text: Schema.String, taken: Items }),
		message: OptionsMessage,
		events: OptionsEvents,
		restore: false,
		queries: {
			first: {
				query: ReadChoices,
				args: ({ props: { field, asks } }) =>
					asks
						? {
								resource: kit.resource.resourceName,
								form: 'filter',
								field,
								follows: {},
								search: ''
							}
						: undefined
			},
			found: {
				query: ReadChoices,
				debounce: '300 millis',
				args: ({ props: { field }, model, queries: { first } }) => {
					const search = model.text.trim();
					return search !== '' &&
						Option.exists(AsyncResult.value(first), ({ complete }) => !complete)
						? { resource: kit.resource.resourceName, form: 'filter', field, follows: {}, search }
						: undefined;
				}
			}
		}
	}).make({
		init: () => ({ text: '', taken: [] }),
		update: {
			Typed: ($, { text }) => $.evolve({ text }),
			Picked: ($, { items }) =>
				$.evolve({ taken: [...$.model.taken, ...$.props.chosen] }).emit(
					OptionsEvents.Picked({ items })
				)
		},
		view: (h, { text, taken }) => {
			const { asks, none, items, chosen, person } = h.props;
			const { title, as, langOf } = kit.field(h.props.field);
			const first = Option.getOrUndefined(AsyncResult.value(h.queries.first));
			const searches = text.trim() !== '' && first?.complete === false;
			const answer = searches ? h.queries.found : h.queries.first;
			const settled = AsyncResult.isSuccess(answer) && !(searches && answer.waiting);
			const found =
				Option.getOrUndefined(AsyncResult.value(answer))?.entries ?? first?.entries ?? [];
			const showsDetail = kit.showsDetail(h.props.field, person);
			const offered = asks
				? found.map(({ id, label, detail }) => ({
						value: JSON.stringify(id),
						label,
						lang: langOf(label),
						...(detail !== undefined && showsDetail && { detail }),
						...(as === 'person' && { initials: initialsOf(label) })
					}))
				: items;
			const known = [
				...(none ? [none] : []),
				...offered,
				...[...chosen, ...taken].filter(({ value }) => value !== none?.value)
			].filter(({ value }, index, all) => all.findIndex((each) => each.value === value) === index);
			return FilterList(h, {
				key: 'options',
				label: title,
				placeholder: 'Search...',
				empty: !asks
					? 'No matches.'
					: isRefused(answer)
						? 'You do not have the right to see these.'
						: AsyncResult.isFailure(answer)
							? 'Failed to load. Trying again.'
							: settled
								? 'No matches.'
								: 'Loading...',
				items: searches ? offered : known,
				chosen: chosen.map(({ value }) => value),
				text,
				searchable: asks ? !first?.complete || first.entries.length > FEW : items.length > FEW,
				filtered: searches && settled,
				onType: (text) => OptionsMessage.Typed({ text }),
				onPick: (values) =>
					OptionsMessage.Picked({
						items: values.flatMap(
							(value) =>
								[...known, ...offered].find((item) => item.value === value) ?? [
									{ value, label: value }
								]
						)
					})
			});
		}
	});

import * as Equal from 'effect/Equal';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { Command, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Button,
	cn,
	Drawer,
	DrawerContent,
	DrawerHandle,
	Icon,
	SCROLL_RING,
	ScrollStop,
	XIcon
} from '#repo/components/internal';
import { askedIn, countedHere, type CountedHere } from '#repo/core/internal';
import { amountsOf, daySpan } from '#repo/fields/internal';
import { RefreshRows } from '../resource/panel-queries.ts';
import { queriesOf, refusalIn } from '../resource/resource-queries.ts';
import { columnCard } from './dashboard-cards.ts';
import type { Kit, NumberCard } from './kit.ts';
import { metricHelp } from './metric-help.ts';
import { routeTo, RouteValue, type AnyRoutes } from './routes.ts';

const NumbersProps = Schema.Struct({
	person: Schema.String,
	route: RouteValue,
	drawer: Schema.NullOr(Schema.Boolean),
	asks: Schema.Boolean
});
type NumbersProps = typeof NumbersProps.Type;

const NumbersMessage = UiSchema.TaggedEnum({
	OpenedHelp: { metric: Schema.String },
	ClosedHelp: {},
	AskedAgain: { resource: Schema.String },
	Closed: {},
	Settled: { open: Schema.Boolean }
});

const NumbersEvents = UiSchema.TaggedEnum({ Closed: {}, Left: {} });

const during = ({ during }: CountedHere) => {
	if (during === undefined) return '';
	return `, ${typeof during === 'string' ? during : daySpan(during.from ?? '', during.to)}`;
};

export const numbersOf = (kit: Kit, routes: AnyRoutes, place: 'list' | 'record') => {
	const { resource, whole } = kit;
	const { lens } = resource;
	const cardsFor = (person: string) => kit.numbersFor(person, place);

	const hereIn = ({ person, route }: NumbersProps, { metric, through, startsWith }: NumberCard) => {
		if (through !== undefined)
			return countedHere(metric, { asked: { [through]: [route.params.id] }, startsWith });
		const seen = kit.seenBy(person);
		const { search } = route.search;
		return countedHere(metric, {
			asked: askedIn(seen, route.search),
			search: seen.search.length > 0 && typeof search === 'string' ? search.trim() : '',
			lens: lens?.lensId,
			startsWith
		});
	};

	const hrefOf = ({ route }: NumbersProps, { metric, through }: NumberCard, here: CountedHere) => {
		if (through !== undefined)
			return routes.print(
				routes.make(routeTo(metric.of.resourceName, 'list', { search: { ...here.asked } }))
			);
		if (Object.keys(here.missing).length === 0) return undefined;
		const search = { ...route.search, ...here.missing, page: 1, cursor: undefined };
		return routes.print({
			...route,
			search: Object.fromEntries(Object.entries(search).filter(([, value]) => value !== undefined))
		});
	};

	const queries = Object.fromEntries(
		kit.numbers[place].map((card) => [
			card.metric.metricName,
			{
				query: queriesOf(card.metric.of).TallyRecords,
				args: ({ props }: { readonly props: NumbersProps }) =>
					props.asks && cardsFor(props.person).includes(card)
						? { counted: hereIn(props, card).counted }
						: undefined
			}
		])
	);

	return Html.component({
		name: `${lens?.lensId ?? whole.resourceName}${place === 'list' ? 'Numbers' : 'RecordNumbers'}`,
		props: NumbersProps,
		model: Schema.Struct({ help: Schema.NullOr(Schema.String) }),
		message: NumbersMessage,
		events: NumbersEvents,
		queries,
		restore: false
	}).make({
		init: () => ({ help: null }),
		onPropsChange: ({ route, drawer }, previous) =>
			drawer && routes.print(route) !== routes.print(previous.route)
				? NumbersMessage.Closed()
				: undefined,
		update: {
			OpenedHelp: ($, { metric }) => $.evolve({ help: () => metric }),
			ClosedHelp: ($) => $.evolve({ help: () => null }),
			AskedAgain: ($, { resource }) => $.run(RefreshRows.make({ resource }).pipe(Command.asNoop)),
			Closed: ($) => $.emit(NumbersEvents.Closed()),
			Settled: ($, { open }) => (open ? $.model : $.emit(NumbersEvents.Left()))
		},
		view: (h, { help }) => {
			const { person, drawer } = h.props;
			const cardOf = (card: NumberCard) => {
				const { metric } = card;
				const { metricName, of } = metric;
				const result = h.queries[metricName] ?? AsyncResult.initial();
				if (refusalIn(result) === 'Denied') return false;
				const here = hereIn(h.props, card);
				return columnCard(h, {
					metric: here.metric,
					result,
					title: `${metric.title}${during(here)}`,
					href: hrefOf(h.props, card, here),
					compares: here.during !== undefined,
					isOfAnother: Option.exists(
						AsyncResult.value(result),
						({ counted }) => !Equal.equals(counted, here.counted)
					),
					help: metricHelp(h, metric, {
						open: help === metricName,
						onOpen: NumbersMessage.OpenedHelp({ metric: metricName }),
						onClose: NumbersMessage.ClosedHelp()
					}),
					amounts: amountsOf(kit.measuredIn(metric)),
					onRetry: NumbersMessage.AskedAgain({ resource: of.resourceName })
				}).key(metricName);
			};
			const cards = () => h.ul.class('flex flex-col gap-4').children(cardsFor(person).map(cardOf));
			if (drawer === null) return cards();
			return Drawer(h, {
				key: 'drawer',
				props: { open: drawer },
				onEmit: {
					RequestedOpen: () => undefined,
					RequestedClose: () => NumbersMessage.Closed(),
					Settled: ({ open }) => NumbersMessage.Settled({ open }),
					Snapped: () => undefined
				},
				view: (parts) =>
					DrawerContent(h, parts).children(
						DrawerHandle(h),
						h.div.class('flex shrink-0 items-center justify-between py-3 pr-3 pl-4').children(
							parts.title(h.h2.class('text-base font-medium')).children('Numbers'),
							Button(h, {
								variant: 'ghost',
								size: 'icon',
								element: parts.close(h.button)
							})
								.attr('aria-label', 'Close')
								.children(Icon(h, XIcon))
						),
						h.div
							.class(cn('min-h-0 flex-auto overflow-y-auto px-4 pt-2 pb-6', SCROLL_RING))
							.onMount(ScrollStop({ name: 'Numbers' }))
							.children(cards())
					)
			});
		}
	});
};

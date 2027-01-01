import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { Command, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { ArrowRightIcon, Button, cn, Icon, Skeleton } from '#repo/components/internal';
import { listingOf, type AnyLens, type AnyResource, type ListAddress } from '#repo/core/internal';
import { behindSince } from '../action/changes.ts';
import { RefreshRows } from '../resource/panel-queries.ts';
import { refusalIn } from '../resource/resource-queries.ts';
import { CARD, failed, FOCUS, heading, WIDE } from './dashboard-cards.ts';
import { entryOf, kitOf, labelsOf, valuesOf, type AnyRow, type Setup } from './kit.ts';
import { metricHelp } from './metric-help.ts';

const FEW = 5;
const BLANK = Array.from({ length: FEW }, (_, index) => index);

const Message = UiSchema.TaggedEnum({ AskedAgain: {}, SetHelp: { open: Schema.Boolean } });

export const shortListOf = (
	setup: Setup,
	{ whole, lens }: { whole: AnyResource; lens: AnyLens }
) => {
	const entry = entryOf(setup, whole).lenses.find(
		({ resource }) => resource.lens?.lensId === lens.lensId
	);
	if (!entry) throw new Error(`${whole.resourceName} has no lens ${lens.lensId}`);
	const kit = kitOf(setup, entry);
	const { queries, noun, title, listHref } = kit;
	const listingFor = (person: string) =>
		listingOf(kit.seenBy(person), {
			search: '',
			page: 1,
			page_size: FEW
		} as unknown as ListAddress<AnyResource>);

	return Html.component({
		name: `${lens.lensId}Short`,
		props: Schema.Struct({ person: Schema.String }),
		model: Schema.Struct({ help: Schema.Boolean }),
		message: Message,
		queries: {
			page: {
				query: queries.ReadPage,
				args: ({ props: { person } }) =>
					kit.mayOpen(person, 'list') ? { listing: listingFor(person), cursor: null } : undefined
			},
			total: {
				query: queries.CountRecords,
				args: ({ props: { person } }) =>
					kit.mayOpen(person, 'list')
						? { filtered: Struct.omit(listingFor(person), ['sort', 'take']) }
						: undefined
			}
		},
		restore: false
	}).make({
		init: () => ({ help: false }),
		update: {
			AskedAgain: ($) =>
				$.run(RefreshRows.make({ resource: whole.resourceName }).pipe(Command.asNoop)),
			SetHelp: ($, { open }) => $.evolve({ help: () => open })
		},
		view: (h, { help }) => {
			const { person } = h.props;
			const { page, total } = h.queries;
			if (!kit.mayOpen(person, 'list') || refusalIn(page) === 'Denied') return h.el('template');
			const { by } = listingFor(person).sort;
			const value = kit.field(by);
			const rows = Option.getOrUndefined(AsyncResult.value(page))?.entries;
			const count = Option.getOrUndefined(AsyncResult.value(total))?.count;
			const isFailed = AsyncResult.isFailure(page) || AsyncResult.isFailure(total);
			const isOld = isFailed || behindSince(page) !== undefined;

			const valueIn = ({ record, labels, withheld }: AnyRow) =>
				kit.isHidden(by, person, valuesOf(record), withheld)
					? ''
					: value.text({ value: valuesOf(record)[by] as never, label: labelsOf({ labels })[by] });

			const row = (each: AnyRow) => {
				const id = kit.recordIn(each);
				const text = valueIn(each);
				const cells = [
					h.span
						.class('truncate font-medium group-hover/row:underline')
						.children(kit.titleOf(each, person)),
					' ',
					text !== '' &&
						h.span
							.class('shrink-0 tabular-nums')
							.children(h.span.class('sr-only').children(`${value.title} `), text)
				];
				const line = 'flex h-10 items-center justify-between gap-3';
				return h.li.key(each.record.id).children(
					id === undefined
						? h.div.class(line).children(cells)
						: h.a
								.class(cn(line, FOCUS, 'group/row rounded-sm underline-offset-4'))
								.attr('href', kit.recordHref(id))
								.children(cells)
				);
			};

			const said = (text: string) => h.li.key('said').class('text-muted-foreground').children(text);
			const body = () => {
				if (rows) return rows.length > 0 ? rows.map(row) : said(`No ${noun.other}`);
				if (isFailed)
					return h.li
						.key('again')
						.children(
							Button(h, { variant: 'outline', size: 'sm', onPress: Message.AskedAgain() }).children(
								'Try again'
							)
						);
				return BLANK.map((index) =>
					h.li
						.key(`blank ${index}`)
						.class('flex h-10 items-center')
						.children(Skeleton(h, { class: 'h-4 w-full' }))
				);
			};

			return h.section
				.class(cn(CARD, WIDE))
				.attr('aria-label', title)
				.children(
					h.div.class('group contents').children(
						heading(
							h,
							{
								metric: { title },
								href: listHref,
								help: metricHelp(
									h,
									{ metricName: lens.lensId, title, help: lens.help },
									{
										open: help,
										onOpen: Message.SetHelp({ open: true }),
										onClose: Message.SetHelp({ open: false })
									}
								)
							},
							false
						)
					),
					h.div
						.class(
							'col-start-2 row-start-2 self-center text-muted-foreground md:row-start-1 md:self-start'
						)
						.children(value.title),
					h.p
						.class(
							'row-start-2 flex min-h-8 items-baseline gap-1.5 text-2xl font-semibold tabular-nums md:min-h-9 md:text-3xl'
						)
						.children(
							count === undefined
								? isFailed
									? failed(h, 'No answer')
									: Skeleton(h, { class: 'my-auto h-6 w-16' })
								: [
										count.toLocaleString('en'),
										' ',
										h.span
											.class('text-sm font-normal text-muted-foreground')
											.children(count === 1 ? noun.one : noun.other)
									]
						),
					h.div.class('col-span-2 mt-3 min-h-60').children(
						h.ul.children(body()),
						count !== undefined &&
							count > FEW &&
							h.a
								.key('all')
								.class(
									cn(
										FOCUS,
										'flex h-10 w-fit items-center gap-1 rounded-sm text-muted-foreground hover:text-foreground'
									)
								)
								.attr('href', listHref)
								.children(
									`Show all ${count.toLocaleString('en')}`,
									Icon(h, ArrowRightIcon, 'size-3.5')
								)
					),
					rows && isOld && h.div.class('col-span-2').children(failed(h, 'Not up to date'))
				);
		}
	});
};

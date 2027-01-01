import * as Schema from 'effect/Schema';
import { UiSchema, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Button,
	ChevronDownIcon,
	cn,
	CodeXmlIcon,
	ExternalLinkIcon,
	Icon,
	UndoIcon
} from '#repo/components/internal';
import { CODE, FEATURES, ONLY_IN_DOCS } from './features.ts';

const still = {
	props: Schema.Struct({}),
	model: Schema.Struct({}),
	message: UiSchema.TaggedEnum({ Nothing: {} })
};
type Nothing = typeof still.message.Type;
const never = { init: () => ({}), update: { Nothing: () => ({}) } };

const IN_BAR = 'max-md:h-10 max-[22.5rem]:px-1.5';
const ON_BAR =
	'hover:bg-background has-[+_:popover-open]:bg-background dark:hover:bg-accent dark:has-[+_:popover-open]:bg-accent';
const POPUP =
	'inset-auto top-13 m-0 max-h-[calc(100svh-4rem)] overflow-y-auto rounded-md bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden max-md:inset-x-2 max-md:top-15 max-md:w-auto';
const ROW =
	'flex min-h-8 items-center gap-2 rounded-sm px-2 outline-hidden hover:bg-accent focus-visible:bg-accent max-md:min-h-10';
const QUIET = 'text-muted-foreground';

export interface FrameOptions {
	readonly base: string;
	readonly product: string;
	readonly sign: readonly string[];
	readonly repository: string;
	readonly example: string;
	readonly linesOf: (file: string) => number;
	readonly lines: number;
}

export const barOf = ({ base, product, sign, repository, example, linesOf, lines }: FrameOptions) =>
	Html.component({ name: 'Bar', ...still }).make({
		...never,
		view: (h) => {
			const away = (href: string) => h.a.attrs({ href, target: '_blank' });
			const popup = (id: string, label: string, look: string) =>
				h.div
					.id(id)
					.class(cn(POPUP, look))
					.attrs({ popover: '', role: 'dialog', 'aria-label': label });
			const group = (title: string, rows: View.Children<Nothing, never>) =>
				h.section
					.key(title)
					.class('break-inside-avoid pb-3')
					.children(
						h.h2.class(`flex h-8 items-center px-2 text-xs font-medium ${QUIET}`).children(title),
						h.ul.children(rows)
					);
			const fileRow = (href: string, name: string, holds: string, count: number) =>
				h.li.key(name).children(
					away(href)
						.class(`${ROW} py-1.5`)
						.children(
							h.span
								.class('min-w-0 flex-1')
								.children(
									h.span.class('block font-medium').children(name),
									h.span.class(`block ${QUIET}`).children(holds)
								),
							h.span.class(`shrink-0 tabular-nums ${QUIET}`).children(`${count} lines`),
							Icon(h, ExternalLinkIcon, `size-4 shrink-0 ${QUIET}`)
						)
				);
			return h.header
				.class(
					'flex h-12 shrink-0 items-center gap-1 border-b bg-muted px-4 text-sm text-foreground max-md:h-14 max-md:px-2 md:gap-2'
				)
				.children(
					away(repository)
						.class(
							'flex items-center gap-2 rounded-md p-1 font-semibold outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50'
						)
						.children(
							h.svg
								.class('size-5 shrink-0')
								.attrs({ viewBox: '0 0 512 512', 'aria-hidden': 'true' })
								.children(
									sign.map((d, index) =>
										h
											.el('path')
											.key(d)
											.attrs({ class: index === 0 ? 'fill-primary' : 'fill-primary-foreground', d })
									)
								),
							h.span.class('max-md:sr-only').children(product)
						),
					Button(h, { variant: 'default', size: 'sm', class: `gap-1.5 md:ml-4 ${IN_BAR}` })
						.attr('popovertarget', 'features')
						.children('Features', Icon(h, ChevronDownIcon)),
					popup(
						'features',
						'Features',
						'md:left-4 md:w-192 md:max-w-[calc(100vw-2rem)] md:p-3'
					).children(
						h.div.class('md:columns-2 md:gap-6').children(
							FEATURES.map(({ title, features }) =>
								group(
									title,
									features.map(({ title, where, path, person = 'ada', heading }) =>
										h.li.key(title).children(
											h.a
												.class(ROW)
												.attrs({
													href: `${base}${path}`,
													'data-person': person,
													'data-record': where,
													'data-heading': heading
												})
												.children(
													h.span.class('font-medium').children(title),
													h.span.class(`ml-auto shrink-0 ${QUIET}`).children(where)
												)
										)
									)
								)
							),
							group(
								'Only in the docs',
								ONLY_IN_DOCS.map(({ title, page }) =>
									h.li.key(title).children(
										away(`${repository}/blob/main/docs/${page}`)
											.class(ROW)
											.children(
												h.span.children(title),
												Icon(h, ExternalLinkIcon, `ml-auto size-4 shrink-0 ${QUIET}`)
											)
									)
								)
							)
						)
					),
					h.span.class('flex-1'),
					Button(h, { variant: 'ghost', size: 'sm', class: cn('gap-1.5', IN_BAR, ON_BAR) })
						.attr('popovertarget', 'visit')
						.children('Only you see this', Icon(h, ChevronDownIcon, 'max-md:hidden')),
					popup('visit', 'Only you see this', 'p-4 md:right-4 md:w-80').children(
						h.p
							.class('text-pretty')
							.children(
								'This shop runs in your browser, and what you type stays there. A reload will start it over.'
							),
						Button(h, { variant: 'outline', size: 'default', class: 'mt-3 max-md:h-10' })
							.id('start-over')
							.children(Icon(h, UndoIcon), 'Start over')
					),
					Button(h, { variant: 'ghost', size: 'sm', class: cn('gap-1.5', IN_BAR, ON_BAR) })
						.attr('popovertarget', 'code')
						.children(
							Icon(h, CodeXmlIcon, 'max-[22.5rem]:hidden'),
							'Code',
							Icon(h, ChevronDownIcon, 'max-md:hidden')
						),
					popup('code', 'Code', 'md:right-4 md:w-96').children(
						CODE.map(({ path, files }) =>
							h.ul
								.key(path)
								.attrs({ 'data-page': `${base}${path}`, hidden: '' })
								.children(
									files.map(({ name, holds }) =>
										fileRow(
											`${repository}/blob/main/${example}/src/${name}`,
											name,
											holds,
											linesOf(name)
										)
									)
								)
						),
						h.hr.class('-mx-1 my-1'),
						h.ul.children(
							fileRow(`${repository}/tree/main/${example}`, example, 'The whole shop', lines)
						)
					)
				);
		}
	});

const BLOCK = 'rounded-md bg-muted';
const CARD = 'rounded-xl bg-muted';

export const Outline = Html.component({ name: 'Outline', ...still }).make({
	...never,
	view: (h) =>
		h.div
			.class(
				'absolute inset-0 flex overflow-hidden bg-sidebar text-sm group-has-[#app_main]/shop:hidden group-has-[#app_[role=alertdialog]]/shop:hidden'
			)
			.attr('role', 'status')
			.children(
				h.div.class('hidden w-72 shrink-0 flex-col gap-5 px-4 py-6 md:flex').children(
					h.div.class(`mb-3 h-5 w-24 ${BLOCK}`),
					['w-20', 'w-24', 'w-28', 'w-24', 'w-24'].map((width, index) =>
						h.div.key(String(index)).class(`h-4 ${width} ${BLOCK}`)
					)
				),
				h.div
					.class(
						'flex min-w-0 flex-1 flex-col bg-background md:m-2 md:ml-0 md:rounded-xl md:shadow-sm'
					)
					.children(
						h.div.class('h-16 shrink-0 border-b'),
						h.div
							.class('flex flex-col gap-4 p-4 md:py-6 lg:px-6 xl:px-8')
							.children(
								h.p
									.class(`mb-2 flex h-9 items-center ${QUIET}`)
									.children('The shop starts in your browser.'),
								h.div
									.class('grid grid-cols-2 gap-4 lg:grid-cols-3')
									.children(
										h.div.class(`h-34 md:h-42 ${CARD}`),
										h.div.class(`h-34 md:h-42 ${CARD}`),
										h.div.class(`h-34 max-lg:col-span-2 md:h-42 ${CARD}`)
									),
								h.div
									.class('grid gap-4 md:grid-cols-2')
									.children(h.div.class(`h-75 ${CARD}`), h.div.class(`h-75 ${CARD}`))
							)
					)
			)
});

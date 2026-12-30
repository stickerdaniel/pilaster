import type { Renderer, View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { DropdownMenu } from '#repo/components/internal';
import { waitingText, type Waiting } from '#repo/core/internal';
import type { Kit } from './kit.ts';
import { HEADING, linkItemOf } from './parts.ts';
import { pathOf } from './routes.ts';

const wayToAll = <Msg>(h: Html.H<Msg>, { whole }: Kit) =>
	h.a
		.class(
			'rounded-sm font-medium text-foreground underline decoration-foreground/25 underline-offset-4 outline-hidden hover:decoration-foreground focus-visible:ring-3 focus-visible:ring-ring/50'
		)
		.attr('href', pathOf(whole.resourceName))
		.children(`Show all ${whole.noun.other}`);

export const emptyLens = <Msg>(
	h: Html.H<Msg>,
	kit: Kit,
	unfound: string
): View.Content<Msg> | undefined =>
	kit.resource.lens &&
	h.span.children(
		kit.noun === kit.whole.noun ? `No ${unfound} in ${kit.title}. ` : `No ${unfound}. `,
		wayToAll(h, kit)
	);

export const listIntro = <Msg>(
	h: Html.H<Msg>,
	heading: Renderer.Ref<HTMLHeadingElement>,
	kit: Kit,
	{
		person,
		waiting = [],
		beside
	}: {
		readonly person: string;
		readonly waiting?: readonly Waiting[] | undefined;
		readonly beside?: View.Children<Msg, never>[number];
	}
): View.Content<Msg> => {
	const { lens, inMenu } = kit.resource;
	const title = h.div
		.class('flex flex-wrap items-center gap-x-4 gap-y-1')
		.children(h.h1.ref(heading).class(HEADING).attr('tabindex', '-1').children(kit.title), beside);
	if (lens)
		return h.div
			.class('flex flex-col gap-1')
			.children(
				title,
				h.p
					.class('text-sm text-pretty text-muted-foreground')
					.children(lens.help ? `${lens.help} ` : '', wayToAll(h, kit))
			);
	const lenses = inMenu ? [] : kit.lenses.filter(({ mayOpen }) => mayOpen(person, 'list'));
	if (lenses.length === 0) return title;
	const countOf = (lens: string | undefined) =>
		waiting.find((number) => number.lens !== undefined && number.lens === lens)?.count ?? 0;
	const items = lenses.map(({ title, listHref, resource }) => ({
		...linkItemOf({ title, href: listHref, opens: 'here' }),
		count: countOf(resource.lens?.lensId)
	}));
	const sum = items.reduce((sum, { count }) => sum + count, 0);
	const waits = sum > 0 && `${waitingText(sum)} waiting`;
	return h.div.class('flex items-center gap-3').children(
		title,
		DropdownMenu(h, {
			key: 'lenses',
			props: {
				label: waits ? `Lenses, ${waits}` : 'Lenses',
				text: 'Lenses',
				...(waits && { beside: waits }),
				variant: 'outline',
				size: 'sm',
				align: 'start',
				items: items.map(({ count, ...item }) => ({
					...item,
					...(count > 0 && { beside: waitingText(count) })
				}))
			},
			onEmit: { Opened: () => undefined, Picked: () => undefined }
		})
	);
};

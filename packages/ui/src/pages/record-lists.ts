import * as Effect from 'effect/Effect';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { Command, type View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Button, ChevronRightIcon, cn, Icon } from '#repo/components';
import { ListHeading } from './list-page.ts';

const FOLDED = 'folded-lists';
const Folded = Schema.fromJsonString(Schema.Array(Schema.String));

export const keptFolded = Effect.gen(function* () {
	const store = yield* KeyValueStore.KeyValueStore;
	const kept = yield* store.get(FOLDED);
	return Option.getOrElse(Schema.decodeUnknownOption(Folded)(kept), () => []);
}).pipe(Effect.orElseSucceed((): readonly string[] => []));

export class KeepFolded extends Command.Service<KeepFolded>()('ui/KeepFolded', {
	args: { lists: Schema.Array(Schema.String) }
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			KeyValueStore.KeyValueStore,
			(store) =>
				({ lists }) =>
					Effect.ignore(store.set(FOLDED, JSON.stringify(lists)))
		)
	);
}

const WIDTH =
	'min-[1100px]:w-[max(calc(100%-20rem),min(100%,calc((var(--needs)-100%+20rem)*9999)))]';

const idOf = (name: string) => `list-${name}`;

export const listSection = <Msg, R>(
	h: Html.H<Msg>,
	{
		name,
		title,
		needs,
		rows,
		onToggle
	}: {
		readonly name: string;
		readonly title: string;
		readonly needs: number;
		readonly rows: View.Children<Msg, R>[number] | undefined;
		readonly onToggle: Msg;
	}
) =>
	h.section
		.key(name)
		.class(cn('grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1 gap-y-3', WIDTH))
		.style({ '--needs': `${needs}px` })
		.attrs({ 'data-list': name, 'aria-labelledby': idOf(name) })
		.children(
			h.h2.class('text-lg font-semibold').children(
				Button(h, {
					variant: 'ghost',
					size: 'sm',
					class: '-ml-2 scroll-mt-4 gap-1.5 px-2 text-lg font-semibold',
					onPress: onToggle
				})
					.ref(ListHeading.at(name))
					.id(idOf(name))
					.attr('aria-expanded', rows === undefined ? 'false' : 'true')
					.children(
						Icon(h, ChevronRightIcon, cn('size-4', rows !== undefined && 'rotate-90')),
						title
					)
			),
			rows
		);

export const listLinks = <Msg>(
	h: Html.H<Msg>,
	lists: ReadonlyArray<{ readonly name: string; readonly title: string }>,
	onOpen: (name: string) => Msg
) =>
	h.nav.attr('aria-label', 'Lists').children(
		h.ul.class('flex flex-wrap gap-x-4 gap-y-1').children(
			lists.map(({ name, title }) =>
				h.li.key(name).children(
					h.a
						.class(
							'rounded-sm text-muted-foreground underline decoration-foreground/25 underline-offset-4 outline-hidden hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50'
						)
						.attr('href', `#${idOf(name)}`)
						.on('click', onOpen(name))
						.children(title)
				)
			)
		)
	);

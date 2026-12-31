import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { cn, TickBox } from '#repo/components/internal';

export type Ticks = 'ticked' | 'some' | 'none';

interface Box<Msg> {
	readonly state: Ticks;
	readonly closed: boolean;
	readonly press: Msg;
}

interface PairRow<Msg, R> {
	readonly key: string;
	readonly title: string;
	readonly box: Box<Msg> & { readonly id: string };
	readonly class?: string | false;
	readonly attrs?: Readonly<Record<string, string>>;
	readonly now: string;
	readonly next: View.Input<Msg, R>;
	readonly nextClass?: string | false;
	readonly more?: View.Input<Msg, R>;
}

const VALUE = 'min-w-0 pr-2 whitespace-pre-line wrap-anywhere';

export const pairsIn = <Msg>(
	h: Html.H<Msg>,
	{ grid, titles }: { readonly grid: string; readonly titles: readonly [string, string, string] }
) => {
	const line = cn('relative grid items-start border-t py-2.5', grid);
	const [first, today, other] = titles;

	const boxOf = (
		{ state, closed, press }: Box<Msg>,
		options: { readonly key: string; readonly id?: string; readonly label: string }
	) =>
		h.div
			.class('flex h-5 items-center pl-2.5')
			.children(
				TickBox(h, { ...options, closed, state, onKey: () => undefined, onPress: () => press })
			);

	const said = (title: string) => h.span.class('sr-only').children(`${title}: `);
	const shown = (text: string) => text || h.span.class('text-muted-foreground').children('-');

	return {
		line,
		said: () => said(other),
		shown,
		list: <R>(all: Box<Msg> | false, rows: ReadonlyArray<View.Content<Msg, R>>) =>
			h.div
				.class('overflow-clip rounded-md border')
				.children(
					h.div
						.class(cn(line, 'items-center border-t-0 bg-muted py-2 font-medium max-md:py-2.5'))
						.children(
							all && boxOf(all, { key: 'all', label: 'All values' }),
							h.span.class('col-start-2').children(first),
							h.span.children(today),
							h.span.children(other)
						),
					rows
				),
		row: <R>({ key, title, box, attrs = {}, now, next, more, ...row }: PairRow<Msg, R>) => {
			const press = box.closed ? undefined : box.press;
			return h.div
				.key(key)
				.class(cn(line, 'outline-hidden', row.class))
				.attrs({ role: 'group', 'aria-label': title })
				.attrs(attrs)
				.children(
					boxOf(box, { key: `box ${key}`, id: box.id, label: title }),
					h.div
						.key('name')
						.class('min-w-0 pr-2 text-pretty wrap-anywhere text-muted-foreground')
						.on('click', () => press)
						.children(title),
					h.div
						.key('now')
						.class(cn(VALUE, box.state === 'ticked' && 'text-muted-foreground'))
						.on('click', () => press)
						.children(said(today), shown(now)),
					h.div.key('then').class(cn(VALUE, row.nextClass)).children(next),
					more
				);
		}
	};
};

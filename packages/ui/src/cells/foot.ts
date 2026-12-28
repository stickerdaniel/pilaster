import type { Html } from 'effect/ui/html';
import {
	ArrowUpDownIcon,
	Button,
	CircleAlertIcon,
	cn,
	Icon,
	ListFilterIcon,
	type IconData
} from '#repo/components/internal';

export interface Foot<Msg> {
	readonly noun: { readonly one: string; readonly other: string };
	readonly moved: number;
	readonly unfit: number;
	readonly unsaved: number;
	readonly lost: boolean;
	readonly on: { readonly again: Msg; readonly next: Msg };
}

export const cellsFoot = <Msg>(
	h: Html.H<Msg>,
	{ noun, moved, unfit, unsaved, lost, on }: Foot<Msg>
) => {
	const several = (count: number, one: string, other: string) =>
		`${count.toLocaleString('en')} ${count === 1 ? one : other}`;
	const note = (icon: IconData, tone: string, text: string, label: string, onPress: Msg) =>
		h.div
			.key(label)
			.class('flex items-center gap-2 text-sm whitespace-nowrap tabular-nums max-lg:w-full')
			.children(
				Icon(h, icon, cn('size-4 shrink-0', tone)),
				h.span.children(text),
				Button(h, {
					variant: 'outline',
					size: 'sm',
					class: 'ml-1 max-lg:ml-auto',
					onPress
				}).children(label)
			);
	const quiet = 'text-muted-foreground';
	if (!lost && moved + unfit + unsaved === 0) return false as const;
	return h.div
		.key('edits')
		.class(
			'flex flex-wrap items-center gap-x-6 gap-y-2 max-lg:basis-full lg:ml-4 lg:flex-1 lg:border-l lg:pl-4'
		)
		.children(
			lost &&
				h.p
					.key('lost')
					.class('text-sm text-destructive-text')
					.attr('role', 'alert')
					.children('The editor did not arrive. Reload the page to try again.'),
			unsaved > 0 &&
				note(
					CircleAlertIcon,
					'text-destructive',
					`${several(unsaved, 'value is', 'values are')} not saved.`,
					'Go to next',
					on.next
				),
			moved > 0 &&
				note(
					ArrowUpDownIcon,
					quiet,
					`${several(moved, `${noun.one} is`, `${noun.other} are`)} out of order.`,
					'Sort again',
					on.again
				),
			unfit > 0 &&
				note(
					ListFilterIcon,
					quiet,
					`${several(unfit, `${noun.one} no longer fits`, `${noun.other} no longer fit`)}.`,
					'Update list',
					on.again
				)
		);
};

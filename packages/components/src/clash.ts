import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Button } from './shadcn/button.ts';
import { Icon, UserPenIcon } from './icon.ts';

interface Choice<Msg> {
	readonly label: string;
	readonly name?: string;
	readonly onPress: Msg;
}

export interface Clash<Msg> {
	readonly by: string;
	readonly text: string;
	readonly choices: ReadonlyArray<Choice<Msg>>;
}

export interface Sides {
	readonly theirs: string | null | undefined;
	readonly mine: string | null | undefined;
	readonly isBoth?: boolean;
}

const LONGEST = 32;

export const clashChoices = <Theirs, Mine>(
	{ theirs, mine, isBoth = false }: Sides,
	keep: 'Save' | 'Keep',
	on: { readonly theirs: Theirs; readonly mine: Mine },
	what?: string
): Clash<Theirs | Mine>['choices'] => {
	const texts = [theirs, mine].filter((text) => text !== null);
	const isNamed =
		theirs !== mine &&
		texts.every((text) => text !== undefined && text.length <= LONGEST && !text.includes('\n'));
	const wordFor = (text: string | null | undefined, other: string) =>
		isNamed ? text || 'empty' : other;
	const labels = [
		[theirs === null ? 'Remove it' : `Use ${wordFor(theirs, 'theirs')}`, on.theirs],
		[
			mine === null ? `${keep} it removed` : `${keep} ${wordFor(mine, isBoth ? 'both' : 'yours')}`,
			on.mine
		]
	] as const;
	return labels.map(([label, onPress]) => ({
		label,
		onPress,
		...(what !== undefined && { name: `${label} for ${what}` })
	}));
};

const wordsOf = <Msg>(h: Html.H<Msg>, { by, text }: Clash<Msg>): View.Children<Msg, never> =>
	by !== '' && text.startsWith(by)
		? [
				h.strong.class('font-medium').children(by),
				text.slice(by.length).replace(/\.$/, ' while you typed.')
			]
		: [text];

export const ClashNote = <Msg>(
	h: Html.H<Msg>,
	clash: Clash<Msg>,
	{ id, tells = false }: { readonly id?: string | undefined; readonly tells?: boolean } = {}
) => [
	h.p
		.class('text-pretty wrap-anywhere')
		.attrs({ id, role: tells ? 'alert' : undefined })
		.children(wordsOf(h, clash)),
	clash.choices.length > 0 &&
		h.div.class('mt-2.5 flex flex-wrap gap-2').children(
			clash.choices.map(({ label, name, onPress }) =>
				Button(h, {
					variant: 'outline',
					size: 'sm',
					class: 'max-w-full min-w-0 text-foreground max-md:h-10',
					props: { type: 'button' },
					onPress
				})
					.key(label)
					.attr('aria-label', name)
					.children(h.span.class('min-w-0 truncate').children(label))
			)
		)
];

export const MarkedClash = <Msg>(
	h: Html.H<Msg>,
	clash: Clash<Msg>,
	how?: { readonly id?: string | undefined; readonly tells?: boolean }
) =>
	h.div
		.class('flex gap-2 text-sm leading-normal')
		.children(
			Icon(h, UserPenIcon, 'mt-0.5 size-4 shrink-0 text-warning-text'),
			h.div.class('min-w-0 flex-1').children(ClashNote(h, clash, how))
		);

export const CLASHES =
	'[&_[data-slot=input]]:border-warning [&_[data-slot$=trigger]]:border-warning [&_[data-slot=textarea]]:border-warning [&_[data-slot=combobox-chips]]:border-warning [&_[data-slot=native-select]]:border-warning [&_[data-slot=file-drop]]:border-warning [&_[data-slot=checkbox]]:border-warning [&_[data-slot=text-frame]]:border-warning';

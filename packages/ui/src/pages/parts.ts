import type { Renderer, View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import type { AnyAction } from '#repo/core';

export const HEADING = 'text-2xl font-bold outline-hidden';
export const PAGE = 'flex flex-col gap-6 px-4 py-4 text-sm md:py-6 lg:px-6 xl:px-8 2xl:px-16';

export const BLOCKED = { disabled: true, focusableWhenDisabled: true } as const;

export const itemOf = ({
	action: { actionName, title, danger },
	reason
}: {
	readonly action: AnyAction;
	readonly reason: string | undefined;
}) => ({
	value: actionName,
	label: title,
	danger,
	...(reason !== undefined && { note: reason })
});

export const message = <Msg>(
	h: Html.H<Msg>,
	heading: Renderer.Ref<HTMLHeadingElement>,
	title: string,
	text: string
): View.Content<Msg> =>
	h.div
		.class(PAGE)
		.children(
			h.h1.ref(heading).class(HEADING).attr('tabindex', '-1').children(title),
			h.p.class('text-pretty text-muted-foreground').children(text)
		);

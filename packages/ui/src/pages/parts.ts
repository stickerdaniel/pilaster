import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import type { Renderer, View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { ClippedText } from '#repo/components/internal';
import type { AnyAction, Target } from '#repo/core/internal';
import { isBehind, type Change } from '../action/changes.ts';
import { refusalIn } from '../resource/resource-queries.ts';

export const HEADING = 'text-2xl font-bold outline-hidden';
export const PAGE = 'flex flex-col gap-6 px-4 py-4 text-sm md:py-6 lg:px-6 xl:px-8 2xl:px-16';

export const twoLines = <Msg>(h: Html.H<Msg>, first: View.Content<Msg>, second: string) =>
	h.div
		.class('-my-0.5')
		.children(first, ClippedText(h, second).class('text-xs font-normal text-muted-foreground'));

export const COLUMNS_POPUP = 'columns-popup';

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

export const linkItemOf = ({ title, href, opens }: Target) => ({
	value: `link ${title}`,
	label: title,
	danger: false,
	link: { href, opens }
});

export const lacksSave = (what: string) => `Saved. ${what} is not up to date yet.`;

export const noticeOn = (
	what: string,
	result: AsyncResult.AsyncResult<unknown, { readonly _tag: string }>,
	saved: readonly Change[]
) => {
	if (isBehind(saved, result)) return lacksSave(what);
	const isOld = AsyncResult.isFailure(result) && Option.isSome(AsyncResult.value(result));
	return isOld && !refusalIn(result) ? `${what} may not be up to date. Trying again.` : '';
};

export const message = <Msg>(
	h: Html.H<Msg>,
	heading: Renderer.Ref<HTMLHeadingElement>,
	title: string,
	text: string,
	ways?: View.Content<Msg>
): View.Content<Msg> =>
	h.div
		.class(PAGE)
		.children(
			h.h1.ref(heading).class(HEADING).attr('tabindex', '-1').children(title),
			ways,
			h.p.class('text-pretty text-muted-foreground').children(text)
		);

import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Queue from 'effect/Queue';
import * as Stream from 'effect/Stream';
import { Router } from 'effect/ui';

export const ROW_LINK = 'data-row-link';
export const ROW_ACTIONS = 'data-row-actions';

const linkOf = ({ target }: Event) =>
	target instanceof Element && !target.closest(`a, button, [${ROW_ACTIONS}]`)
		? target.closest('tr')?.querySelector<HTMLAnchorElement>(`[${ROW_LINK}]`)
		: undefined;

const follow = (event: MouseEvent) => {
	const link = linkOf(event);
	const selection = getSelection();
	const wantsTab = event.ctrlKey || event.metaKey;
	if (!link || (!wantsTab && String(selection) !== '')) return;
	if (!wantsTab && !event.shiftKey) return link.click();
	selection?.empty();
	window.open(link.href, '_blank', 'noopener');
};

const pointed = Stream.callback<string | null>((queue) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const listening = new AbortController();
			const { signal } = listening;
			document.addEventListener('click', follow, { signal });
			document.addEventListener(
				'mouseover',
				(event) => Queue.offerUnsafe(queue, linkOf(event)?.getAttribute('href') ?? null),
				{ signal }
			);
			return listening;
		}),
		(listening) => Effect.sync(() => listening.abort())
	)
);

export const openRows = Layer.effectDiscard(
	Effect.gen(function* () {
		const { intent } = yield* Router.Router;
		yield* pointed.pipe(
			Stream.debounce('50 millis'),
			Stream.runForEach((href) => (href === null ? Effect.void : intent(href))),
			Effect.forkScoped
		);
	})
);

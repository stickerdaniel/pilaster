import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Component, Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { failedToast, ToastProvider } from '#repo/components/internal';
import { nameAt } from '#repo/fields/internal';
import type { Desk } from './desk.ts';
import { loadUse } from './late-use.ts';
import { SavedChange } from './saved.ts';

export const PreviewProps = Schema.Struct({
	person: Schema.String,
	saved: Schema.Array(SavedChange)
});

export const NearName = Mount.make('NearName', {}, () =>
	Effect.callback<void>((resume) => {
		const listening = new AbortController();
		const near = (event: Event) => {
			const isTouch = event instanceof PointerEvent && event.pointerType === 'touch';
			if (!isTouch && nameAt(event.target)) resume(Effect.void);
		};
		for (const type of ['pointerover', 'focusin'])
			document.addEventListener(type, near, { signal: listening.signal });
		return Effect.sync(() => listening.abort());
	})
);

const ReportFailure = Mount.make('ReportFailure', {}, () => Effect.void);

const PreviewMessage = UiSchema.TaggedEnum({ Neared: {}, Failed: {} });

export const previewsOf = (desks: ReadonlyMap<string, Desk>) => {
	const Cards = Component.lazy('PreviewCards', () =>
		Promise.all([import('./preview-cards.ts'), loadUse()]).then(([{ previewCardsOf }]) =>
			previewCardsOf(desks)
		)
	);
	return Html.component({
		name: 'Previews',
		props: PreviewProps,
		model: Schema.Struct({ near: Schema.Boolean, told: Schema.Boolean }),
		message: PreviewMessage,
		restore: false
	}).make({
		init: () => ({ near: false, told: false }),
		update: {
			Neared: ($) => $.evolve({ near: () => true }),
			Failed: ($) => {
				const next = $.set({ near: false, told: true });
				return $.model.told
					? next
					: next.send(
							ToastProvider,
							failedToast('previews', 'The preview did not arrive', 'Reload the page to see it.')
						);
			}
		},
		view: (h, { near }) =>
			near
				? Cards(h, {
						props: h.props,
						fallback: ({ _tag }) => {
							const waiting = h.el('template');
							return _tag === 'Failure'
								? waiting
										.key('failed')
										.onMount(ReportFailure().pipe(Mount.map(() => PreviewMessage.Failed())))
								: waiting;
						}
					})
				: h.el('template').onMount(NearName().pipe(Mount.map(() => PreviewMessage.Neared())))
	});
};

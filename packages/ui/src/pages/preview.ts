import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Component, Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { nameAt } from '#repo/fields/internal';
import type { Desk } from './desk.ts';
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

const PreviewMessage = UiSchema.TaggedEnum({ Neared: {} });

export const previewsOf = (desks: ReadonlyMap<string, Desk>) => {
	const Cards = Component.lazy('PreviewCards', () =>
		import('./preview-cards.ts').then(({ previewCardsOf }) => previewCardsOf(desks))
	);
	return Html.component({
		name: 'Previews',
		props: PreviewProps,
		model: Schema.Struct({ near: Schema.Boolean }),
		message: PreviewMessage,
		restore: false
	}).make({
		init: () => ({ near: false }),
		update: { Neared: () => ({ near: true }) },
		view: (h, { near }) =>
			near
				? Cards(h, { props: h.props, fallback: () => h.el('template') })
				: h.el('template').onMount(NearName().pipe(Mount.map(() => PreviewMessage.Neared())))
	});
};

import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Stream from 'effect/Stream';
import { Router } from 'effect/ui';

type Offsets = Readonly<Record<string, readonly [left: number, top: number]>>;

const page = () => document.querySelector('[data-scroll=content]')?.firstElementChild;
const pathOf = (url: string) => url.split('?')[0];

const boxes = () => [...document.querySelectorAll<HTMLElement>('[data-scroll]')];
const nameOf = (box: HTMLElement) =>
	[box.closest<HTMLElement>('[data-list]')?.dataset['list'], box.dataset['scroll']].join(' ');

const offsetsNow = (): Offsets =>
	Object.fromEntries(boxes().map((box) => [nameOf(box), [box.scrollLeft, box.scrollTop]]));

const scrollAll = (offsets: Offsets = {}) => {
	for (const box of boxes()) {
		const stays = box.dataset['stays'] !== undefined;
		const [left, top] = offsets[nameOf(box)] ?? (stays ? [box.scrollLeft, box.scrollTop] : [0, 0]);
		box.scrollTo({ left, top, behavior: 'instant' });
	}
};

export const rememberScroll = Layer.effectDiscard(
	Effect.gen(function* () {
		const router = yield* Router.Router;
		const entries = new Map<number, Offsets>();
		let { index: entry, seq } = router.location();
		let shown = page();
		let drawn = shown;
		const remember = () => {
			shown ??= page();
			const isOfNext = router.location().seq !== seq && page() !== shown;
			if (!isOfNext) entries.set(entry, offsetsNow());
		};
		yield* Effect.acquireRelease(
			Effect.sync(() => document.addEventListener('scroll', remember, true)),
			() => Effect.sync(() => document.removeEventListener('scroll', remember, true))
		);
		const placeBeforePaint = () => {
			if (page() === drawn) return;
			drawn = page();
			const { action, index, seq: next } = router.location();
			if (next === seq) return;
			[shown, entry, seq] = [drawn, index, next];
			scrollAll(action === 'pop' ? entries.get(index) : undefined);
			remember();
		};
		yield* Effect.acquireRelease(
			Effect.sync(() => {
				const changes = new MutationObserver(placeBeforePaint);
				changes.observe(document, { childList: true, subtree: true });
				return changes;
			}),
			(changes) => Effect.sync(() => changes.disconnect())
		);
		yield* router.settled.pipe(
			Stream.runForEach(({ location: { action, url, seq: settled }, from, index, quiet }) =>
				Effect.sync(() => {
					const opensOverPage = page() === shown && pathOf(url) !== from;
					shown = page();
					entry = index;
					seq = settled;
					if (action === 'pop') scrollAll(entries.get(index));
					else if (!quiet && !opensOverPage) scrollAll();
					remember();
				})
			),
			Effect.forkScoped
		);
	})
);

import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Badge, cn } from '#repo/components/internal';
import { GoTo, lineIn, placeOf, placesIn, scrollerOf } from '../focus-in-form.ts';

export const Place = Schema.Struct({
	id: Schema.String,
	title: Schema.String,
	problems: Schema.optionalKey(Schema.Int)
});
export type Place = typeof Place.Type;

const PlaceMessage = UiSchema.TaggedEnum({
	Reached: { place: Schema.String },
	Picked: { place: Schema.String }
});

const Links = Html.ref('PlaceLinks', 'nav');

const reachedIn = (scroller: HTMLElement) => {
	const places = placesIn(scroller);
	const line = lineIn(scroller) + 1;
	const { activeElement } = scroller.ownerDocument;
	const focused = activeElement && places.find((place) => place.contains(activeElement));
	if (focused) {
		const box = activeElement.getBoundingClientRect();
		if (box.bottom > line && box.top < scroller.getBoundingClientRect().bottom) return focused;
	}
	const { scrollTop, clientHeight, scrollHeight } = scroller;
	if (scrollTop > 0 && scrollTop + clientHeight >= scrollHeight - 1) return places.at(-1);
	return places.findLast((place) => place.getBoundingClientRect().top <= line) ?? places[0];
};

const WatchPlaces = Mount.makeStream('WatchPlaces', {}, (links: HTMLElement) =>
	Stream.callback<string>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const listening = new AbortController();
				const scroller = scrollerOf(links);
				let last: HTMLElement | undefined;
				const look = () => {
					const reached = scroller ? reachedIn(scroller) : undefined;
					if (reached && reached !== last) Queue.offerUnsafe(queue, placeOf(reached));
					last = reached;
				};
				for (const type of ['scroll', 'focusin'])
					scroller?.addEventListener(type, look, { signal: listening.signal, passive: true });
				return listening;
			}),
			(listening) => Effect.sync(() => listening.abort())
		)
	)
);

const LINK =
	'rounded-sm text-muted-foreground outline-hidden hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50';

export const PlaceLinks = Html.component({
	name: 'PlaceLinks',
	props: Schema.Struct({
		label: Schema.String,
		marks: Schema.Boolean,
		places: Schema.Array(Place)
	}),
	model: Schema.Struct({ reached: Schema.String }),
	message: PlaceMessage,
	restore: false
}).make({
	init: () => ({ reached: '' }),
	update: {
		Reached: (_, { place }) => ({ reached: place }),
		Picked: ($, { place }) =>
			$.set({ reached: place }).run(
				GoTo.make({ ref: Links.at($.props.label), place }).pipe(Command.asNoop)
			)
	},
	view: (h, { reached }) => {
		const { label, marks, places } = h.props;
		const current = places.find(({ id }) => id === reached) ?? places[0];
		const marked = (id: string, title: string, problems: number) => [
			h.span
				.class('border-b-2 border-transparent py-1 group-aria-[current]:border-primary')
				.children(title),
			h.span.class('flex w-7').children(
				problems > 0 &&
					Badge(h, { variant: 'destructive' })
						.key(`${id} problems`)
						.children(
							String(problems),
							h.span.class('sr-only').children(problems === 1 ? ' problem' : ' problems')
						)
			)
		];
		const links = h.nav
			.ref(Links.at(label))
			.attr('aria-label', label)
			.children(
				h.ul.class(cn('flex flex-wrap', marks ? 'gap-x-1' : 'gap-x-4 gap-y-1')).children(
					places.map(({ id, title, problems = 0 }) =>
						h.li.key(id).children(
							h.a
								.class(
									cn(
										LINK,
										marks
											? 'group flex items-center gap-1 aria-[current]:text-foreground'
											: 'underline decoration-foreground/25 underline-offset-4'
									)
								)
								.attrs({
									href: `#${id}`,
									'aria-current': marks && id === current?.id ? 'true' : undefined
								})
								.on(
									'click',
									({ shift, ctrl, alt, meta }) =>
										shift || ctrl || alt || meta ? undefined : PlaceMessage.Picked({ place: id }),
									{ preventDefault: true }
								)
								.children(marks ? marked(id, title, problems) : title)
						)
					)
				)
			);
		return marks
			? links.onMount(WatchPlaces().pipe(Mount.map((place) => PlaceMessage.Reached({ place }))))
			: links;
	}
});

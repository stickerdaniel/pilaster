import * as Effect from 'effect/Effect';
import { memoize } from 'effect/Function';
import * as Option from 'effect/Option';
import * as Queue from 'effect/Queue';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Component, Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { cn, PreviewCard, PreviewCardContent, Skeleton } from '#repo/components/internal';
import { nameAt, PREVIEW, relatedBy, type AnyBoundField } from '#repo/fields/internal';
import { changesAfter, readAt } from '../action/changes.ts';
import { refusalIn } from '../resource/resource-queries.ts';
import type { Desk } from './desk.ts';
import { labelsOf, valuesOf, type Kit } from './kit.ts';
import { PreviewProps } from './preview.ts';
import { recordFieldsOf, shownIn, valuesIn } from './record-fields.ts';
import { applySaved } from './saved.ts';

const FIRST = 5;
const [OPENS, CLOSES] = [500, 300];

const Related = Schema.Struct({
	resource: Schema.String,
	id: Schema.String,
	name: Schema.String,
	anchor: Schema.String
});
type Related = typeof Related.Type;

export const WatchNames = Mount.makeStream('WatchNames', {}, () => {
	let ids = 0;
	let wanted: HTMLElement | undefined;
	let shown: HTMLElement | undefined;
	let closesAtOnce = false;
	const show = (name: HTMLElement | undefined): Related | null => {
		shown = name?.isConnected ? name : undefined;
		closesAtOnce = false;
		if (!shown) return null;
		shown.id ||= `related-${++ids}`;
		return { ...relatedBy(shown), anchor: shown.id };
	};
	const after = (millis: number, name?: HTMLElement) =>
		Stream.fromEffect(Effect.delay(Effect.succeed(name), millis));
	return Stream.callback<HTMLElement | undefined>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const listening = new AbortController();
				const options = { capture: true, passive: true, signal: listening.signal };
				const isInCard = (target: EventTarget | null) =>
					target instanceof Element && target.closest(`#${PREVIEW}`) !== null;
				const want = (name: HTMLElement | undefined) => {
					if (name === wanted) return;
					wanted = name;
					Queue.offerUnsafe(queue, name);
				};
				const close = ({ target }: Event) => {
					if (isInCard(target)) return;
					wanted = undefined;
					closesAtOnce = true;
					Queue.offerUnsafe(queue, undefined);
				};
				const scrolled = (event: Event) => {
					if (shown) close(event);
					else if (wanted) Queue.offerUnsafe(queue, wanted);
				};
				const focused = () => nameAt(document.querySelector(':focus-visible'));
				const point = ({ target, pointerType }: PointerEvent) => {
					if (pointerType === 'touch') return;
					want(isInCard(target) ? shown : (nameAt(target) ?? (wanted && focused())));
				};
				document.addEventListener('pointerover', point, options);
				document.addEventListener(
					'pointerout',
					({ relatedTarget }) => relatedTarget === null && want(focused()),
					options
				);
				document.addEventListener('focusin', () => want(focused()), options);
				document.addEventListener(
					'focusout',
					({ relatedTarget }) => relatedTarget === null && want(undefined),
					options
				);
				document.addEventListener(
					'keydown',
					({ key }) => {
						if (key === 'Escape') shown = undefined;
					},
					options
				);
				document.addEventListener('pointerdown', close, options);
				document.addEventListener('scroll', scrolled, options);
				want(nameAt([...document.querySelectorAll(':hover')].at(-1) ?? null) ?? focused());
				return listening;
			}),
			(listening) => Effect.sync(() => listening.abort())
		)
	).pipe(
		Stream.switchMap((name) => {
			if (name === shown && !closesAtOnce) return Stream.empty;
			const closes = closesAtOnce ? Stream.succeed(undefined) : after(CLOSES);
			const closed = shown ? closes : Stream.empty;
			return name ? Stream.merge(closed, after(OPENS, name)) : closed;
		}),
		Stream.map(show)
	);
});

const MarkOpen = Mount.make('MarkOpen', { args: { anchor: Schema.String } }, (_, { anchor }) =>
	Effect.as(
		Effect.acquireRelease(
			Effect.sync(() => {
				const name = document.getElementById(anchor);
				name?.setAttribute('data-popup-open', '');
				return name;
			}),
			(name) => Effect.sync(() => name?.removeAttribute('data-popup-open'))
		),
		Component.noop
	)
);

const Closed = UiSchema.TaggedEnum({ Closed: {} });

const HEIGHTS = {
	short: '-my-0.5 h-6 py-0.5 **:data-[slot=avatar]:-my-0.5 **:data-[slot=avatar]:size-6',
	long: 'h-11 [&>span]:line-clamp-2',
	wide: 'h-19 [&_.formatted]:line-clamp-3'
};

const heightOf = ({ size, texts, parts }: AnyBoundField) =>
	texts.length > 0 || parts ? 'short' : size;

const cardOf = (kit: Kit) => {
	const { resource, queries } = kit;
	const groupsOf = recordFieldsOf(kit);

	return Html.component({
		name: `${resource.resourceName}Preview`,
		props: Schema.Struct({ ...PreviewProps.fields, related: Related }),
		model: Schema.Null,
		message: Closed,
		events: Closed,
		restore: false,
		queries: {
			found: {
				query: queries.ReadRecord,
				args: ({ props: { related, person } }) =>
					kit.mayOpen(person, 'record') ? { id: related.id } : undefined
			}
		}
	}).make({
		init: () => null,
		update: { Closed: ($) => $.emit(Closed.Closed()) },
		view: (h) => {
			const { person, saved, related } = h.props;
			const result = h.queries.found;
			const answer = AsyncResult.value(result);
			const stored = Option.getOrNull(answer);
			const own = saved.filter((change) => change.resource === resource.resourceName);
			const found = stored && applySaved(resource, stored, changesAfter(own, result));
			const isRemoved = own.some(({ id, record }) => id === related.id && record === null);
			const isLoading = Option.isNone(answer) && related.name !== '' && !isRemoved;
			const isOpen =
				kit.mayOpen(person, 'record') &&
				!refusalIn(result) &&
				(isLoading || (found !== null && !found.removed));
			if (!isOpen) return h.el('template');

			const values = found ? valuesIn(found) : {};
			const mayHide = kit.mayHide(person);
			const fields = shownIn(groupsOf(person, values, found?.withheld))
				.filter(({ id, relation }) => !relation || id !== resource.title)
				.slice(0, FIRST);
			const beside = fields.map(({ id }) => id);
			const second = found ? kit.subtitleOf(found, person, beside) : '';
			const title = found ? kit.titleOf(found, person) : related.name;
			const shapeOf = (field: AnyBoundField) => {
				const value = values[field.id] as never;
				const isEmpty = found !== null && !kit.cells[field.id] && field.text({ value }) === '';
				return isEmpty ? 'short' : heightOf(field);
			};
			const drawn = (field: AnyBoundField) => {
				const { id, cell, display } = field;
				if (!found) return Skeleton(h, { class: 'my-0.5 h-4 w-3/5' });
				const given = {
					value: values[id] as never,
					label: labelsOf(found)[id],
					now: readAt(result)
				};
				const own = kit.cells[id];
				if (own) return own(h, { ...given, record: valuesOf(found.record) });
				return shapeOf(field) === 'short' ? cell(h, given) : display(h, given);
			};
			return PreviewCard(h, {
				props: {
					open: true,
					id: PREVIEW,
					triggerId: related.anchor,
					side: 'inline-end',
					align: 'start',
					sideOffset: 8,
					alignOffset: -13,
					collisionPadding: 8
				},
				onEmit: {
					RequestedOpen: () => undefined,
					RequestedClose: () => Closed.Closed(),
					Settled: () => undefined
				},
				view: (card) =>
					PreviewCardContent(
						h,
						card,
						{ class: 'w-76' },
						h.div
							.class('flex flex-col gap-2')
							.attr('inert', '')
							.onMount(MarkOpen({ anchor: related.anchor }))
							.children(
								h.div
									.class('flex items-start justify-between gap-3')
									.children(
										h.div
											.class('min-w-0 wrap-anywhere')
											.children(
												h.p.class('font-semibold').attr('lang', kit.langOf(title)).children(title),
												second !== '' && h.p.class('text-xs text-muted-foreground').children(second)
											),
										found && kit.badgeOf(h, found, person)
									),
								h.dl.class('flex flex-col gap-1.5 [&_button]:hidden').children(
									fields.map((field) =>
										h.div
											.key(field.id)
											.class(
												cn(
													'grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3',
													shapeOf(field) === 'wide' && 'grid-cols-1'
												)
											)
											.children(
												h.dt
													.class('text-muted-foreground')
													.children(
														found || !mayHide(field.id)
															? field.title
															: Skeleton(h, { class: 'my-0.5 h-4 w-16' })
													),
												h.dd
													.class(
														cn('min-w-0 overflow-hidden wrap-anywhere', HEIGHTS[shapeOf(field)])
													)
													.children(drawn(field))
											)
									)
								)
							)
					)
			});
		}
	});
};

const CardsMessage = UiSchema.TaggedEnum({
	Reached: { related: Schema.NullOr(Related) },
	Closed: {}
});

export const previewCardsOf = (desks: ReadonlyMap<string, Desk>) => {
	const cardFor = memoize(({ pages }: Desk) => cardOf(pages().kit));
	return Html.component({
		name: 'PreviewCards',
		props: PreviewProps,
		model: Schema.Struct({ related: Schema.NullOr(Related) }),
		message: CardsMessage,
		restore: false
	}).make({
		init: () => ({ related: null }),
		update: {
			Reached: (_, { related }) => ({ related }),
			Closed: () => ({ related: null })
		},
		view: (h, { related }) => {
			const desk = related && desks.get(related.resource);
			return h.div
				.class('contents')
				.onMount(WatchNames().pipe(Mount.map((related) => CardsMessage.Reached({ related }))))
				.children(
					desk &&
						cardFor(desk)(h, {
							key: `${related.anchor} ${related.resource} ${related.id}`,
							props: { ...h.props, related },
							onEmit: { Closed: () => CardsMessage.Closed() }
						})
				);
		}
	});
};

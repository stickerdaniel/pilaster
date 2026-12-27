import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { Component } from 'effect/ui';
import { BrowserHost, Html } from 'effect/ui/html';
import {
	bookChoices,
	BookForm,
	BookTable,
	fields
} from '../../../packages/fields/src/testing/books.ts';
import '../src/app.css';

const { matches: isDark } = window.matchMedia('(prefers-color-scheme: dark)');
document.documentElement.classList.toggle('dark', isDark);
await Promise.allSettled([document.fonts.load('1em Geist')]);

const HOUR = 3_600_000;
const NOW = new Date('2027-01-04T12:30').getTime();

const BOOK = {
	title: 'The harbour at night',
	summary:
		'A keeper counts the ships that never land.\nEach chapter follows one of them for a single night, until the last one comes home.',
	review:
		'## A quiet book\n\nRead it **at night**:\n\n- one chapter a day\n- with [the map](https://example.com/map)\n\nThe last page explains the first one.',
	pages: 1240,
	reserved: true,
	cover: 'paperback',
	state: 'lent',
	soldIn: ['store', 'fair'],
	genres: ['crime', 'travel'],
	tags: ['Harbour', 'Slow'],
	dueAt: NOW + 72 * HOUR,
	shelfId: '2',
	authorId: '1',
	seriesId: 'Harbour nights',
	changedAt: NOW - 3 * HOUR,
	id: 'b-4711-08e2-44c1'
};
const LABELS = { shelfId: 'Reading room', authorId: 'Ada Ashdown', seriesId: 'Harbour nights' };
const EMPTY = Object.fromEntries(Object.keys(BOOK).map((id) => [id, null]));

const drafts = Object.fromEntries(
	Object.entries(BOOK).map(([id, value]) => [id, fields[id]?.draft(value) ?? ''])
);
const INPUTS = Object.keys(BOOK).filter((id) => id !== 'changedAt' && id !== 'id');

const FORMS = [
	{ title: 'Filled', look: 'open', drafts },
	{ title: 'Empty', look: 'open', drafts: {} },
	{ title: 'Read-only', look: 'readOnly', drafts },
	{ title: 'With an error', look: 'error', drafts }
] as const;

const Gallery = Html.component({
	name: 'Gallery',
	model: Schema.Null,
	message: Schema.Never
})
	.make({
		init: () => null,
		update: {},
		view: (h) =>
			h.main.class('flex flex-col gap-10 p-4 md:p-8').children(
				h.section
					.class('overflow-x-auto')
					.children(
						h.div
							.class('min-w-300')
							.children(BookTable(h, { props: { books: [BOOK, EMPTY], labels: LABELS, now: NOW } }))
					),
				h.div.class('grid gap-10 sm:grid-cols-2 xl:grid-cols-4').children(
					FORMS.map(({ title, look, drafts }) =>
						h.section
							.key(title)
							.attr('aria-label', title)
							.class('flex min-w-0 flex-col gap-6')
							.children(
								h.h2.class('text-lg font-semibold').children(title),
								BookForm(h, { key: title, props: { ids: INPUTS, drafts, labels: LABELS, look } })
							)
					)
				)
			)
	})
	.pipe(Component.provide(bookChoices()));

BrowserHost.mount(Gallery, {}, document.getElementById('app') ?? document.body).pipe(
	Layer.launch,
	Effect.runFork
);

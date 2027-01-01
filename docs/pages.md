# Pages of your own

A page of your own stands in the menu beside the lists, such as the delivery times of the shop or a report. You declare the page in the panel and draw it with a component of [Effect UI](https://effect.website/docs/ui).

## Declare the page

This is `panel.ts`:

```ts panel.ts
import * as Admin from 'pilaster';
import { Products, ShopApi } from './shop.ts';

export class Delivery extends Admin.Page('Delivery', { title: 'Delivery times' }) {}

export class ShopAdmin extends Admin.Panel('ShopAdmin', {
	serves: ShopApi,
	resources: [Products],
	pages: [Delivery]
}) {}
```

## Draw it

The component is in `delivery.ts`. It gets the id of the signed-in person in `person`.

```ts delivery.ts
import * as Schema from 'effect/Schema';
import { Html } from 'effect/ui/html';

export const DeliveryPage = Html.component({
	name: 'DeliveryPage',
	props: Schema.Struct({ person: Schema.String }),
	model: Schema.Null,
	message: Schema.Never
}).make({
	init: () => null,
	update: ($) => $.model,
	view: (h) =>
		h.ul
			.class('list-disc pl-5')
			.children(
				h.li.children('Orders before noon leave the shop on the same day.'),
				h.li.children('Orders on a weekend leave the shop on Monday.')
			)
});
```

`views` of `pagesOf` brings the two together. TypeScript asks for a component for each page of the panel.

```ts views.ts
import { Component } from 'effect/ui';
import { MapPinIcon } from 'pilaster/shadcn';
import type { ViewsOf } from 'pilaster/ui';
import type { ShopAdmin } from './panel.ts';

const DeliveryPage = Component.lazy('DeliveryPage', () =>
	import('./delivery.ts').then(({ DeliveryPage }) => DeliveryPage)
);

export const views: ViewsOf<typeof ShopAdmin> = {
	Delivery: { icon: MapPinIcon, page: DeliveryPage }
};
```

With `Component.lazy`, the browser loads the code of the page when a person goes to it. The page has the address `/delivery` and its title as the heading.

## Options

| Option  | What it sets                            | Without it                     |
| ------- | --------------------------------------- | ------------------------------ |
| `title` | the heading and the entry in the menu   | made from the name of the page |
| `group` | a heading in the menu above the page    | no heading                     |
| `right` | the [right](rights.md) to open the page | open to each signed-in person  |

A person without the right has no entry in the menu, and the address says that the page does not exist. The code of the page is still public, as all code in the browser. Check the right on the server for each query that the page sends.

## A list that a person sorts

`SortableList` of `pilaster/shadcn` is a list that a person brings into order by dragging, with the keyboard or with two taps. The rows make room while one of them is on its way. This is `route.ts`, a page with the stops of a delivery:

```ts route.ts
import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	SortableList,
	SortableListContent,
	SortableListHandle,
	SortableListItem,
	SortableListStatus,
	SortableListSteps
} from 'pilaster/shadcn';

const Message = UiSchema.TaggedEnum({ MovedStop: { from: Schema.Number, to: Schema.Number } });

const STEPS = { up: 'Up', down: 'Down', putBack: 'Put back', placeHere: 'Place here' };
const SAYS = { PickedUp: 'lifted', Moved: 'moved', Dropped: 'placed', Cancelled: 'put back' };

export const RoutePage = Html.component({
	name: 'RoutePage',
	props: Schema.Struct({ person: Schema.String }),
	model: Schema.Struct({ stops: Schema.Array(Schema.String) }),
	message: Message
}).make({
	init: () => ({ stops: ['Harbour', 'Market', 'Station'] }),
	update: {
		MovedStop: ($, { from, to }) => {
			const stops = [...$.model.stops];
			stops.splice(to, 0, ...stops.splice(from, 1));
			return { stops };
		}
	},
	view: (h, { stops }) =>
		SortableList(h, {
			props: { items: stops },
			onEmit: ({ from, to }) => Message.MovedStop({ from, to }),
			view: (list) =>
				h.div.children(
					SortableListContent(h, list).children(
						stops.map((id) =>
							SortableListItem(h, list, {
								id,
								class: 'flex flex-wrap items-center gap-2'
							}).children(
								SortableListHandle(h, list, { id, label: `Move ${id}` }),
								id,
								SortableListSteps(h, list, { ...STEPS, id })
							)
						)
					),
					SortableListStatus(
						h,
						list,
						({ _tag, id, position, count }) =>
							`${id} ${SAYS[_tag]}, place ${position} of ${count}. Arrows move, Enter places, Escape puts back.`
					)
				)
		})
});
```

`items` has one id per row, in the order of the rows, and the list runs from top to bottom. Your component keeps the order: the list asks for a move with `from` and `to`, and the rows slide to whatever order you draw next. A move by a button of your own, or by another person, slides as well. In a list of 50 rows or more, draw what stands in a row with `h.lazy`, so that a drag draws the handles alone again.

| Part                  | What it is                                                                     |
| --------------------- | ------------------------------------------------------------------------------ |
| `SortableListContent` | the list itself                                                                |
| `SortableListItem`    | one row. `class` sets its look, and its background covers the rows it passes   |
| `SortableListHandle`  | the button that lifts the row, with 44 pixels for a finger                     |
| `SortableListSteps`   | four buttons in a row that was lifted by a tap or a key. Leave them out freely |
| `SortableListStatus`  | what a screen reader says after each step                                      |

## Keep a list out of the menu

`inMenu: false` on a [resource](resources.md) takes its list out of the menu. The list keeps its address, and links to its records still work. A pin of the list leaves the menu too, and no longer counts. Use it for records that a person only opens from another record, such as the lines of an order. Its [lenses](lenses.md) stand behind a button beside the title, which also says [how many records wait](lenses.md#how-many-records-wait) in them.

## A logo, and a menu that a person narrows

`logo` of `pagesOf` is an icon or the address of a picture. It stands before the title at the head of the menu, and above the title of the sign-in. In the narrow menu it stands alone.

```ts logo.ts
import type { IconData } from 'pilaster/shadcn';

const store: IconData = [
	['path', { d: 'M15 21v-5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5' }],
	[
		'path',
		{
			d: 'M17.774 10.31a1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.451 0 1.12 1.12 0 0 0-1.548 0 2.5 2.5 0 0 1-3.452 0 1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.77-3.248l2.889-4.184A2 2 0 0 1 7 2h10a2 2 0 0 1 1.653.873l2.895 4.192a2.5 2.5 0 0 1-3.774 3.244'
		}
	],
	['path', { d: 'M4 10.95V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8.05' }]
];

export const withIcon = { title: 'Shop', logo: store };
export const withPicture = { title: 'Shop', logo: '/logo.svg' };
```

An icon has the color of the title. Its shapes stand on a field of 24 by 24, as those of [Lucide](https://lucide.dev) do. A picture is 20 pixels wide and high in the menu and 32 at the sign-in, so take a square one. An SVG with a style for `prefers-color-scheme: dark` follows the [theme](getting-started.md#light-dark-or-system) of the panel in Chrome and Firefox. In Safari it follows the device.

Without a `logo`, the menu shows the title alone, and the narrow menu shows nothing in its place. The sign-in then names the panel in its own title, such as "Sign in to Shop".

A person folds a group of the menu with a press on its name. The group stays folded for this person in this browser, and the page that is open stays in sight under it. The button at the top left narrows the menu to its icons, so give each resource and each page an `icon` in [`views`](resources.md#change-a-cell-or-a-page).

## A menu of more than 12 lists

Up to 12 entries stand in the menu under their groups. A person who may open more gets a list of their own. Lenses, calendars and your own pages count too.

- "Pinned" holds what the person needs each day. They pin a list in "All resources".
- "Recent" holds the last four that they opened from somewhere else. Each keeps its place, and the one they opened longest ago leaves. The browser remembers them for this person alone, and the search shows them before the person types.
- "All resources" opens every list by group, with a field that finds a name, a group or another word for it.

A person sorts the pins behind "Arrange", by dragging a handle or with two taps on two handles. On a pin itself, `Alt` and an arrow move it. The server keeps the pins, so they stand on each device of the person within 30 seconds. A person has at most 30 pins, and a pin is out of sight while the person has no right to open it.

`pinned: true` names what a person finds pinned on the first day, at most the first 30 that they may open. Without any, the first list of each of the first five groups is pinned. `alsoCalled` holds the other words of your team:

```ts products.ts
import { Records } from './records.ts';
import { SignedIn } from './session.ts';
import { ProductRecord } from './shop.ts';

export class Products extends Records.Resource('Products', {
	from: ProductRecord,
	right: SignedIn,
	title: 'name',
	group: 'Shop',
	pinned: true,
	alsoCalled: ['Items', 'Stock']
}) {}
```

## Links under the name, and a line at the foot

`account` of `pagesOf` says what stands beside the initials of the signed-in person. The name opens a menu with "Keys", the list of all keys, the [theme](getting-started.md#light-dark-or-system), and "Sign out". `links` puts your own links above them. `footer` is a line of text under the name, such as the version.

```ts account.ts
export const account = ({ name }: { readonly name: string }) => ({
	name,
	detail: 'Shop',
	links: [
		{ title: 'Delivery times', href: '/delivery' },
		{ title: 'Shop front', href: 'https://shop.example/' }
	]
});
```

`pagesOf` takes it as `account`, with `footer: 'Shop 4.2'` beside it. `links` can differ from person to person. An address starts with `https:`, `http:`, `mailto:` or a slash, and a link with another address is left out.

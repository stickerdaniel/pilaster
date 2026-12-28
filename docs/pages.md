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

## Keep a list out of the menu

`inMenu: false` on a [resource](resources.md) takes its list out of the menu. The list keeps its address, and links to its records still work. Use it for records that a person only opens from another record, such as the lines of an order. Its [lenses](lenses.md) stand behind a button beside the title.

## Links under the name, and a line at the foot

`account` of `pagesOf` says what stands beside the initials of the signed-in person. With `links`, the name opens a menu with these links and "Sign out". `footer` is a line of text under the name, such as the version.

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

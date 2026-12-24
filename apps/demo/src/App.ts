import * as Schema from 'effect/Schema';
import { Head, Router, UiSchema } from 'effect/ui';
import { Html, HtmlHead } from 'effect/ui/html';
import { Shell } from '#repo/ui';
import { BookingsPage } from './bookings/BookingsPage.ts';
import { AppRoute } from './routes.ts';

const TITLE = 'Admin Panel';

const AppMessage = UiSchema.TaggedEnum({ ChangedRoute: { route: AppRoute } });

export const App = Html.component({
	name: 'App',
	props: Schema.Struct({ route: AppRoute }),
	model: Schema.Struct({ route: AppRoute }),
	message: AppMessage
}).make({
	init: ($) => ({ route: $.props.route }),
	update: { ChangedRoute: (_, { route }) => ({ route }) },
	subscriptions: ({ model }) => [
		Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route }))
	],
	head: () => [Head.titleTemplate((title) => `${title} - ${TITLE}`), HtmlHead.lang('en')],
	view: (h, { route }) => {
		const bookings = AppRoute.Bookings.href();
		return Shell(h, {
			props: {
				title: TITLE,
				home: bookings,
				root: 'Admin',
				page: AppRoute.match(route, {
					Bookings: () => 'Bookings',
					NotFound: () => 'Page not found'
				}),
				links: [{ label: 'Bookings', href: bookings, active: route._tag === 'Bookings' }]
			},
			slots: {
				content: [
					route._tag === 'Bookings' &&
						BookingsPage(h, { key: AppRoute.printPath(route), props: { route } }),
					route._tag === 'NotFound' &&
						h.p.class('p-4 text-muted-foreground lg:p-6').children('This page does not exist.')
				]
			}
		});
	}
});

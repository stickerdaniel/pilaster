import * as Effect from 'effect/Effect';
import * as HttpBody from 'effect/http/HttpBody';
import * as HttpClient from 'effect/http/HttpClient';
import * as HttpClientResponse from 'effect/http/HttpClientResponse';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import { connect } from 'pilaster/domain';
import { fieldTypes } from 'pilaster/fields';
import { Caller, emailSignIn, mountAdmin, pagesOf, SignInRefused } from 'pilaster/ui';
import './app.css';
import { store } from './logo.ts';
import { holds } from './records.ts';
import { CurrentPerson, Session, SessionEnded, withToken } from './session.ts';
import { views } from './views.ts';
import { Coupons, Customers, Orders, Products, ShopAdmin, ShopApi } from './shop.ts';

const API = `${location.origin}/api`;

const ShopClient = Layer.unwrap(
	Effect.map(Caller, ({ token }) =>
		ShopApi.layerClientHttp(API).pipe(Layer.provide(withToken(token)))
	)
);

const pages = pagesOf(ShopAdmin, {
	title: 'Shop',
	base: import.meta.env.BASE_URL,
	logo: store,
	fieldTypes,
	views,
	sources: connect(ShopApi)
		.sources(Orders, Customers, Products, Coupons)
		.pipe(Layer.provide(ShopClient)),
	person: CurrentPerson,
	holds,
	account: ({ name, role }) => ({ name, detail: role === 'office' ? 'Office' : 'Warehouse' })
});

const signIn = emailSignIn(({ email, password }) =>
	HttpClient.post(`${API}/sign-in`, {
		body: HttpBody.jsonUnsafe({ email, password: Redacted.value(password) })
	}).pipe(
		Effect.flatMap(
			HttpClientResponse.matchStatus({
				200: HttpClientResponse.schemaBodyJson(Session),
				401: () => Effect.fail(new SignInRefused({})),
				orElse: ({ status }) => Effect.fail(new Error(`The sign-in answered ${status}`))
			})
		)
	)
);

const signOut = (session: string) =>
	HttpClient.post(`${API}/sign-out`, { headers: { session } }).pipe(
		Effect.flatMap(HttpClientResponse.filterStatusOk)
	);

mountAdmin(pages, {
	root: document.getElementById('app') ?? document.body,
	signIn,
	signOut,
	ended: SessionEnded
}).pipe(Layer.launch, Effect.runFork);

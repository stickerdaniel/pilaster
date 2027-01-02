import { join } from 'node:path';
import * as Effect from 'effect/Effect';
import type * as Layer from 'effect/Layer';
import * as HttpRouter from 'effect/http/HttpRouter';
import { expect, test } from 'vitest';

const EXAMPLE = join(import.meta.dirname, '../../../examples/shop/src');

interface Shop {
	readonly accounts: { readonly find: (id: string) => Effect.Effect<object | undefined> };
	readonly OpenSession: Layer.Layer<never, never, HttpRouter.HttpRouter>;
}

test('the sign-in of the shop answers the fields of the class, and no other column of the person', async () => {
	const shop = {
		...(await import(join(EXAMPLE, 'accounts.ts'))),
		...(await import(join(EXAMPLE, 'sign-in.ts')))
	} as Shop;
	const ada = await Effect.runPromise(shop.accounts.find('ada'));
	Object.assign(ada ?? {}, { note: 'Late with the rent' });
	const { handler, dispose } = HttpRouter.toWebHandler(shop.OpenSession);
	const answer = await handler(
		new Request('http://127.0.0.1/api/sign-in', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ email: 'ada@example.com', password: 'lovelace' })
		})
	);
	expect(await answer.json()).toEqual({
		person: { id: 'ada', name: 'Ada' },
		token: expect.any(String)
	});
	await dispose();
});

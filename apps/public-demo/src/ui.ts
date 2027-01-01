import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Component, Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { emailSignIn as emailSignInEmpty, mountAdmin as mountAdminAsIs, SignIn } from '#repo/ui';

export * from '#repo/ui';

const ADA = { email: 'ada@example.com', password: 'lovelace' };
const SIGN_IN = {
	title: 'Sign in',
	text: 'Ada and Grace are made up. Ada is filled in. For Grace, type grace@example.com and hopper.'
};

const FillIn = Mount.make('FillIn', {}, (form: HTMLElement) =>
	Effect.sync(() => {
		for (const [name, value] of Object.entries(ADA)) {
			const input = form.querySelector<HTMLInputElement>(`input[name=${name}]`);
			if (!input) continue;
			input.value = value;
			input.dispatchEvent(new InputEvent('input', { bubbles: true }));
		}
		return Component.noop;
	})
);

export const emailSignIn = <E, R>(open: Parameters<typeof emailSignInEmpty<E, R>>[0]) => {
	const Form = emailSignInEmpty(open);
	return Html.component({
		name: 'FilledSignIn',
		props: SignIn.props,
		model: Schema.Struct({}),
		message: UiSchema.TaggedEnum({ Nothing: {} })
	}).make({
		init: () => ({}),
		update: { Nothing: ($) => $.model },
		view: (h) => h.div.onMount(FillIn()).children(Form(h, { props: h.props }))
	});
};

export const mountAdmin: typeof mountAdminAsIs = (pages, options) =>
	mountAdminAsIs(pages, { ...options, texts: { first: SIGN_IN } });

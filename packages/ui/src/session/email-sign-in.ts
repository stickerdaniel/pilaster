import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import { Command, Component, UiSchema, Validation } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { FormFocusInvalid } from 'effect/ui/kit';
import {
	Alert,
	AlertDescription,
	AlertTitle,
	Button,
	CircleAlertIcon,
	Field,
	Icon,
	Input,
	noteOf
} from '#repo/components/internal';
import { SignIn } from './gate.ts';
import { Sessions, type Session } from './sessions.ts';

export class SignInRefused extends Schema.TaggedError<SignInRefused>()('SignInRefused', {
	reason: Schema.optionalKey(Schema.String)
}) {}

const Login = Validation.make({
	email: { required: 'Enter your email.' },
	password: { value: Schema.Redacted(Schema.String), required: 'Enter your password.' }
});

const NO_PASSWORD = Redacted.make('');
const AS_THE_BROWSER_WROTE_IT = undefined;

const FormMessage = UiSchema.TaggedEnum({
	TypedEmail: { email: Schema.String },
	TypedPassword: { password: Schema.Redacted(Schema.String) },
	Submitted: { email: Schema.String, password: Schema.Redacted(Schema.String) },
	Entered: {},
	Refused: { reason: Schema.String },
	Unanswered: {}
});

class OpenSession extends Command.Service<OpenSession>()('ui/OpenSession', {
	args: { email: Schema.String, password: Schema.Redacted(Schema.String) },
	success: FormMessage
}) {}

const LoginForm = Html.ref('LoginForm', 'form');

const EmailSignIn = Html.component({
	name: 'EmailSignIn',
	props: SignIn.props,
	model: Schema.Struct({
		login: Login.State,
		sending: Schema.Boolean,
		unanswered: Schema.Boolean
	}),
	message: FormMessage,
	restore: false
}).make({
	init: () => ({
		login: Login.init({ email: '', password: NO_PASSWORD }),
		sending: false,
		unanswered: false
	}),
	update: {
		TypedEmail: ($, { email }) =>
			$.evolve({ login: (login) => Login.change(login, 'email', email) }),
		TypedPassword: ($, { password }) =>
			$.evolve({ login: (login) => Login.change(login, 'password', password) }),
		Submitted: ($, { email, password }) => {
			if ($.model.sending) return $.model;
			const typed = Login.change($.model.login, 'email', email);
			const login = Login.submit(Login.change(typed, 'password', password));
			return Option.match(Login.validate(login).value, {
				onNone: () =>
					$.evolve({ login: () => login }).run(FormFocusInvalid.make({ ref: LoginForm })),
				onSome: (given) =>
					$.set({ login, sending: true, unanswered: false }).run(OpenSession.make(given))
			});
		},
		Entered: ($) => $.model,
		Refused: ($, { reason }) =>
			$.evolve({
				sending: () => false,
				login: (login) =>
					Login.reject(Login.change(login, 'password', NO_PASSWORD), { password: [reason] })
			}).run(FormFocusInvalid.make({ ref: LoginForm })),
		Unanswered: ($) => $.evolve({ sending: () => false, unanswered: () => true })
	},
	view: (h, { login, sending, unanswered }) => {
		const { email, password } = Login.validate(login).fields;
		const line = (
			name: 'email' | 'password',
			label: string,
			value: string | undefined,
			errors: readonly string[],
			onUpdate: (value: string) => typeof FormMessage.Type
		) => {
			const id = h.id(name);
			const [error] = errors;
			return Field(
				h,
				{ id, label, error },
				Input(h, { props: { value }, onUpdate: ({ value }) => onUpdate(value) }).attrs({
					id,
					name,
					type: name,
					autocomplete: name === 'email' ? 'username' : 'current-password',
					readonly: sending ? '' : undefined,
					'aria-invalid': error === undefined ? undefined : 'true',
					'aria-describedby': error === undefined ? undefined : noteOf(id)
				})
			);
		};
		const errorsOf = (field: typeof email | typeof password) =>
			field._tag === 'Invalid' ? field.errors : [];
		return h.form
			.ref(LoginForm)
			.class('flex flex-col gap-6')
			.attr('novalidate', '')
			.on('submit', ({ fields: { email = '', password = '' } }) =>
				FormMessage.Submitted({ email, password: Redacted.make(password) })
			)
			.children(
				line('email', 'Email', AS_THE_BROWSER_WROTE_IT, errorsOf(email), (email) =>
					FormMessage.TypedEmail({ email })
				),
				line(
					'password',
					'Password',
					Redacted.value(login.values.password),
					errorsOf(password),
					(password) => FormMessage.TypedPassword({ password: Redacted.make(password) })
				),
				unanswered &&
					Alert(h, { variant: 'default' }).children(
						Icon(h, CircleAlertIcon),
						AlertTitle(h).children('No answer from the server'),
						AlertDescription(h).children('You are not signed in. Try again.')
					),
				h.div.class('flex justify-end max-md:*:flex-1').children(
					Button(h, {
						variant: 'default',
						size: 'default',
						props: { type: 'submit', disabled: sending, focusableWhenDisabled: true }
					})
						.attr('aria-busy', sending ? 'true' : undefined)
						.children('Sign in')
				)
			);
	}
});

const USUAL_REASON = 'The email or the password is wrong.';

const isRefusal = Schema.is(SignInRefused);

const failedWith = (cause: Cause.Cause<unknown>): Effect.Effect<typeof FormMessage.Type> => {
	const failure = Option.getOrUndefined(Cause.findErrorOption(cause));
	return isRefusal(failure)
		? Effect.succeed(FormMessage.Refused({ reason: failure.reason ?? USUAL_REASON }))
		: Effect.as(Effect.logError('The sign-in failed', cause), FormMessage.Unanswered());
};

export const emailSignIn = <E, R>(
	open: (given: {
		readonly email: string;
		readonly password: Redacted.Redacted<string>;
	}) => Effect.Effect<Session, SignInRefused | E, R>
) =>
	EmailSignIn.pipe(
		Component.provide(
			OpenSession.toLayer(
				Effect.gen(function* () {
					const context = yield* Effect.context<R>();
					const { signIn } = yield* Sessions;
					return (given) =>
						open(given).pipe(
							Effect.timeout('15 seconds'),
							Effect.flatMap(signIn),
							Effect.as(FormMessage.Entered()),
							Effect.catchCause(failedWith),
							Effect.provideContext(context)
						);
				})
			)
		)
	);

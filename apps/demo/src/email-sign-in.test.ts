import * as Effect from 'effect/Effect';
import * as Redacted from 'effect/Redacted';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test, vi } from 'vitest';
import { emailSignIn, SignInRefused } from '#repo/ui';
import { tokenOf } from './acting.ts';
import { ChoosePerson, personWith } from './ChoosePerson.ts';
import { generateFixtures, threeBookings } from './fixtures.ts';
import { button, visit } from './testing/app.ts';
import { startDemo } from './testing/server.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));

const email = HtmlLocator.label('Email');
const password = HtmlLocator.label('Password');
const alert = HtmlLocator.role('alert');
const page = HtmlLocator.role('heading', { level: 1 });
const noAnswer = Locator.text('No answer from the server');

type Open = Parameters<typeof emailSignIn<unknown, never>>[0];

const signInWith = <A, E>(
	answers: ReadonlyArray<ReturnType<Open>>,
	scenario: (
		session: Effect.Success<ReturnType<typeof visit>>,
		given: string[]
	) => Effect.Effect<A, E, Scope.Scope>
) =>
	Effect.runPromise(
		Effect.scoped(
			Effect.gen(function* () {
				const { url } = yield* startDemo(threeBookings(set));
				const given: string[] = [];
				const open: Open = ({ email, password }) =>
					Effect.suspend(() => {
						const answer = answers[given.length] ?? Effect.die(new Error('asked too often'));
						given.push(`${email} ${Redacted.value(password)}`);
						return answer;
					});
				const session = yield* visit(url, { person: null, signIn: emailSignIn(open) });
				yield* scenario(session, given);
			})
		)
	);

const ada = Effect.succeed({ person: personWith('1'), token: tokenOf('1', crypto.randomUUID()) });

test('an empty form names what is missing and asks nobody', () =>
	signInWith([], (session, given) =>
		Effect.gen(function* () {
			yield* session.click(button('Sign in'));
			yield* session.expect(Locator.text('Enter your email.')).toExist();
			yield* session.expect(Locator.text('Enter your password.')).toExist();
			yield* session.type(email, 'ada@example.com');
			yield* session.expect(Locator.text('Enter your email.')).toBeAbsent();
			yield* session.click(button('Sign in'));
			expect(given).toEqual([]);
		})
	));

test('a refusal keeps the email and empties the password, and the right one opens the page', () =>
	signInWith([Effect.fail(new SignInRefused({})), ada], (session, given) =>
		Effect.gen(function* () {
			yield* session.type(email, 'ada@example.com');
			yield* session.type(password, 'wrong');
			yield* session.click(button('Sign in'));
			yield* session.answered;
			yield* session.expect(alert).toHaveText('The email or the password is wrong.');
			yield* session.expect(email).toHaveValue('ada@example.com');
			yield* session.expect(password).toHaveValue('');
			yield* session.type(password, 'right');
			yield* session.expect(alert).toBeAbsent();
			yield* session.click(button('Sign in'));
			yield* session.answered;
			yield* session.expect(page).toHaveText('Bookings');
			expect(given).toEqual(['ada@example.com wrong', 'ada@example.com right']);
		})
	));

test('a refusal with a reason of its own shows it', () =>
	signInWith([Effect.fail(new SignInRefused({ reason: 'This account is locked.' }))], (session) =>
		Effect.gen(function* () {
			yield* session.type(email, 'ada@example.com');
			yield* session.type(password, 'right');
			yield* session.click(button('Sign in'));
			yield* session.answered;
			yield* session.expect(alert).toHaveText('This account is locked.');
		})
	));

test('a second Enter before the answer asks nobody again', () =>
	signInWith([Effect.never], (session, given) =>
		Effect.gen(function* () {
			yield* session.type(email, 'ada@example.com');
			yield* session.type(password, 'right');
			yield* session.submit(Locator.tag('form'));
			yield* session.submit(Locator.tag('form'));
			yield* session.settled;
			expect(given).toEqual(['ada@example.com right']);
		})
	));

test.each([
	['a failure', Effect.fail('offline')],
	['a defect', Effect.die(new TypeError('Failed to fetch'))],
	['a silence of 15 seconds', Effect.never]
])('%s says that no answer came, keeps both inputs and can be sent again', (_, silent) =>
	signInWith([silent, ada], (session, given) =>
		Effect.gen(function* () {
			yield* session.type(email, 'ada@example.com');
			yield* session.type(password, 'right');
			yield* session.click(button('Sign in'));
			yield* session.wait('10 minutes');
			yield* session.expect(noAnswer).toExist();
			yield* session.click(button('Sign in'));
			yield* session.answered;
			yield* session.expect(page).toHaveText('Bookings');
			expect(given).toEqual(['ada@example.com right', 'ada@example.com right']);
		})
	)
);

test('a person who does not fit the class opens nothing, and no line of the log holds the token', async () => {
	const lines: string[] = [];
	const log = vi
		.spyOn(console, 'log')
		.mockImplementation((...told) => void lines.push(told.join()));
	const error = vi
		.spyOn(console, 'error')
		.mockImplementation((...told) => void lines.push(told.join()));
	const token = 'the-secret-token';
	const unfit = { id: '1', name: 'Ada' };
	await signInWith([Effect.succeed({ person: unfit, token })], (session) =>
		Effect.gen(function* () {
			yield* session.type(email, 'ada@example.com');
			yield* session.type(password, 'right');
			yield* session.click(button('Sign in'));
			yield* session.answered;
			yield* session.expect(noAnswer).toExist();
			yield* session.expect(page).toBeAbsent();
		})
	);
	log.mockRestore();
	error.mockRestore();
	expect(lines.join()).toContain('role');
	expect(lines.join()).not.toContain(token);
});

const heading = HtmlLocator.role('heading', { level: 2 });
const byEmail = emailSignIn(() => ada);

for (const { kind, signIn } of [
	{ kind: 'an email', signIn: byEmail },
	{ kind: 'the own page of a project', signIn: ChoosePerson }
])
	test(`the sign-in with ${kind} names a panel without a logo, and leaves the rest to a logo`, () =>
		Effect.gen(function* () {
			const { url } = yield* startDemo(threeBookings(set));
			for (const { logo, says } of [
				{ logo: undefined, says: 'Sign in to Acme admin' },
				{ logo: '/logo.svg', says: 'Sign in' }
			]) {
				const atSignIn = { title: 'Acme admin', logo };
				const session = yield* visit(url, { person: null, signIn, atSignIn });
				yield* session.expect(heading).toHaveText(says);
			}
		}).pipe(Effect.scoped, Effect.runPromise));

import * as Domain from '@alchemy.run/domain';
import type * as Layer from 'effect/Layer';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { describe, expect, expectTypeOf, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { RecordArchived, RecordMissing, recordsOf, RecordUnfit, snapshotOf } from './index.ts';
import { Asker, holds, MayBorrow, SignedIn } from './testing/workshop.ts';

const Records = recordsOf({ session: SignedIn, person: Asker, holds });
const right = MayBorrow;
const password = Schema.NullOr(Admin.Secret(Schema.String));
const Account = Schema.Struct({ id: Schema.String, name: Schema.String, password });
const kept = { schema: Account, right } as const;

describe('a secret is refused at the declaration', () => {
	test('in the condition of sees and in a rule, which have no value to compare', () => {
		Records.Aggregate('Account', {
			...kept,
			// @ts-expect-error A condition cannot compare a secret
			sees: () => ({ password: 'Quagmire' })
		});
		Records.Aggregate('Account', {
			...kept,
			// @ts-expect-error A rule reads the record without its secrets
			access: { name: { readOnly: ({ values }) => values.password === null } }
		});
		Records.Aggregate('Account', {
			...kept,
			sees: () => ({ name: 'Mail' }),
			access: { name: { readOnly: ({ values }) => values.name === 'Mail' } }
		});
	});

	test('with a default that each record would share', () => {
		const schema = Schema.Struct({
			id: Schema.String,
			password: Admin.Secret(Schema.String).pipe(
				Schema.withDecodingDefaultKey(Effect.succeed({ subject: 'Account/1', box: 'plain.""' }))
			)
		});
		expect(() => Records.Aggregate('Account', { schema, right })).toThrow(
			'password holds a secret and has a default'
		);
	});

	test('with a right to reveal where no field is a secret', () => {
		const schema = Schema.Struct({ id: Schema.String, name: Schema.String });
		expect(() =>
			Records.Aggregate('Named', {
				schema,
				right,
				// @ts-expect-error No field holds a secret
				reveals: MayBorrow
			})
		).toThrow('reveals names who may read a secret, and no field here holds one');
	});

	test('in an aggregate by hand', () => {
		class AccountOpened extends Domain.Event('AccountOpened', { account: Account }) {}
		class AccountLog extends Domain.Aggregate('AccountLog', {
			id: Schema.String,
			state: Schema.NullOr(Account),
			initial: null,
			events: [AccountOpened],
			evolve: { AccountOpened: (_, { account }) => account }
		}) {}
		expect(() =>
			Records.ByHand({
				aggregate: AccountLog,
				schema: Account,
				record: ({ account }) => account
			})
		).toThrow('The field password holds a secret, and an aggregate by hand would show it');
	});

	test('in a link', () => {
		class AccountRecord extends Records.Aggregate('Account', kept) {}
		const account = Schema.String.pipe(Admin.refersTo(() => AccountRecord.schema));
		expect(() =>
			Records.Link('Access', {
				schema: Schema.Struct({ account, other: account, password }),
				between: ['account', 'other'],
				right
			} as never)
		).toThrow('The field password of Access holds a secret');
	});

	test('in work that runs longer, whose input is kept for days', () => {
		expect(() => Records.Work('Rotate', { right, input: { password } } as never)).toThrow(
			'Rotate takes a secret in password, and a run keeps what a person typed for 7 days'
		);
	});

	test('in what an offer follows', () => {
		const account = Schema.String.pipe(Admin.refersTo(() => Account));
		const Held = Schema.Struct({ id: Schema.String, password, account });
		expect(() =>
			Records.Aggregate('Held', {
				schema: Held,
				right,
				offers: { account: { follows: ['password' as never], where: () => ({}) } }
			})
		).toThrow('which follows password');
	});

	const Set = (input: Schema.Struct.Fields, rejects: readonly unknown[]) => {
		class PasswordSet extends Domain.Event('PasswordSet', snapshotOf(Account)) {}
		class SetPassword extends Domain.Command('SetPassword', {
			middleware: [SignedIn, MayBorrow],
			input: { id: Schema.String, ...input },
			events: [PasswordSet],
			rejects: rejects as readonly [typeof RecordMissing]
		}) {}
		return () =>
			Records.Aggregate('Account', {
				...kept,
				commands: [SetPassword],
				decide: { SetPassword: () => ({}) }
			} as never);
	};
	test.each(['ShowAccountSecret', 'AccountSecretShown'])(
		'in an own command that takes the name %s',
		(tag) => {
			const [command, event] =
				tag === 'ShowAccountSecret' ? [tag, 'PasswordSet'] : ['SetPassword', tag];
			class PasswordSet extends Domain.Event(event, snapshotOf(Account)) {}
			class SetPassword extends Domain.Command(command, {
				middleware: [SignedIn, MayBorrow],
				input: { id: Schema.String, password },
				events: [PasswordSet],
				rejects: [RecordMissing, RecordArchived, RecordUnfit]
			}) {}
			expect(() =>
				Records.Aggregate('Account', {
					...kept,
					commands: [SetPassword],
					decide: { [command]: () => ({}) }
				} as never)
			).toThrow(`The aggregate makes ${tag} itself`);
		}
	);
	test('in an own command that cannot refuse one of another record', () => {
		expect(Set({ password }, [RecordMissing, RecordArchived])).toThrow(
			'SetPassword takes a secret in password, so it needs the rejection RecordUnfit'
		);
	});
	test('in a list of an own command, where nobody checks it', () => {
		const rejects = [RecordMissing, RecordArchived, RecordUnfit];
		expect(Set({ all: Schema.Array(password) }, rejects)).toThrow(
			'SetPassword takes a secret inside all, where nobody checks it'
		);
	});
});

test('the layer asks for a vault only where a field is a secret', () => {
	class AccountRecord extends Records.Aggregate('Account', kept) {}
	class Accounts extends Records.Resource('Accounts', {
		from: AccountRecord,
		right,
		title: 'name'
	}) {}
	const Named = Schema.Struct({ id: Schema.String, name: Schema.String });
	class NamedRecord extends Records.Aggregate('Named', { schema: Named, right }) {}
	class Names extends Records.Resource('Names', { from: NamedRecord, right, title: 'name' }) {}
	const vaultOf = <L extends { readonly layer: Layer.Any }>({ layer }: L) => {
		expect(layer).toBeDefined();
		return expectTypeOf<Extract<Layer.Services<L['layer']>, Domain.Vault>>();
	};
	vaultOf(Accounts).toEqualTypeOf<Domain.Vault>();
	vaultOf(Names).toBeNever();
});

test('nobody can ask for a secret without reveals', () => {
	class Closed extends Records.Aggregate('Account', kept) {}
	class Open extends Records.Aggregate('Account', { ...kept, reveals: MayBorrow }) {}
	const askedIn = (from: typeof Closed | typeof Open) =>
		Records.Resource('Accounts', { from: from as typeof Closed, right, title: 'name' })
			.queries.map((query) => query.queryName as string)
			.filter((tag) => tag === 'AccountSecret');
	expect(askedIn(Closed)).toEqual([]);
	expect(askedIn(Open)).toEqual(['AccountSecret']);
	type Queried<A> = A extends { readonly queries: ReadonlyArray<infer Q> } ? Q : never;
	class ClosedOnes extends Records.Resource('Accounts', { from: Closed, right, title: 'name' }) {}
	class OpenOnes extends Records.Resource('Accounts', { from: Open, right, title: 'name' }) {}
	type Named<A> = Extract<Queried<A>, { readonly queryName: 'AccountSecret' }>;
	expectTypeOf<Named<typeof ClosedOnes>>().toBeNever();
	expectTypeOf<Named<typeof OpenOnes>>().not.toBeNever();
	expect([ClosedOnes, OpenOnes]).toHaveLength(2);
});

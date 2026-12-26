import * as Context from 'effect/Context';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import * as Admin from '../index.ts';

export class Asking extends Context.Service<Asking, { readonly staff: boolean }>()('Test/Asking') {}

export class MayEnter extends RpcMiddleware.Service<MayEnter, { provides: Asking }>()(
	'Test/MayEnter'
) {}

export const command = <const Tag extends string, F extends Schema.Struct.Fields>(
	tag: Tag,
	input: F
) =>
	Object.assign(Schema.TaggedStruct(tag, input), {
		kind: 'Command' as const,
		tag,
		middleware: [MayEnter] as const,
		rejects: [] as const,
		reply: undefined
	});

const query = (queryName: string) => ({
	kind: 'Query' as const,
	queryName,
	middleware: [MayEnter] as const
});

export const Item = Schema.Struct({ id: Schema.String, name: Schema.String });

const Loan = Schema.Struct({
	id: Schema.String,
	itemId: Schema.String.pipe(Admin.refersTo(() => Item)),
	state: Schema.Literals(['open', 'returned']),
	copies: Schema.Int,
	urgent: Schema.Boolean,
	fee: Schema.NullOr(Schema.Int.annotate({ title: 'Late fee', admin: { kind: 'money' } })),
	note: Schema.String
});

export const reads = {
	list: query('LoanPage'),
	total: query('LoanCount'),
	lastPage: query('LoanLastPage'),
	record: query('LoanRecord'),
	choices: query('LoanChoices')
};

export const Loans = Admin.Resource('Loans', {
	schema: Loan,
	right: MayEnter,
	reads,
	title: 'itemId',
	search: ['itemId'],
	filters: ['state', 'copies', 'urgent'],
	sorts: ['copies', 'fee'],
	person: Asking,
	access: {
		fee: {
			hidden: ({ person }) => !person.staff,
			readOnly: ({ values }) => values.state === 'returned'
		}
	},
	create: Admin.Action('Lend', {
		command: command('LendItem', {
			loanId: Schema.String,
			itemId: Schema.String,
			copies: Schema.Int,
			fee: Schema.NullOr(Schema.Int),
			note: Schema.String.check(Schema.isNonEmpty())
		}),
		right: MayEnter,
		title: 'Lend item',
		given: { loanId: Admin.NewId },
		sections: { Costs: ['fee'] }
	})
});

export const Items = Admin.Resource('Items', {
	schema: Item,
	right: MayEnter,
	reads,
	title: 'name',
	lists: [{ of: () => Loans, through: 'itemId' }]
});

export const Lending = Admin.Panel('Lending', {
	serves: { commands: [Loans.create.command] },
	resources: [Loans, Items]
});

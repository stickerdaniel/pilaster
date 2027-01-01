import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import { connect } from './index.ts';
import { MayBorrow, Records, SignedIn } from './testing/workshop.ts';

const PartFields = Schema.Struct({ id: Schema.String, name: Schema.String });
class PartRecord extends Records.Aggregate('Part', {
	schema: PartFields,
	right: SignedIn,
	deletes: MayBorrow
}) {}
class Parts extends Records.Resource('Parts', {
	from: PartRecord,
	right: SignedIn,
	title: 'name'
}) {}
const resources = Records.all(Parts);

const connectWith = (changed: Readonly<Record<string, readonly unknown[]>>) => {
	const model = Domain.Model('Depot', { ...resources, ...changed } as unknown as typeof resources);
	return () => connect(class extends Domain.Api('DepotApi', { model }) {});
};

class Own extends Domain.Policy('Own', { from: PartRecord, on: [PartRecord.Deleted] }) {}

test('a model with an own policy in place of the generated ones does not start', () => {
	const missing =
		/lacks PartErasure.*Keep what Records\.all returned beside your own: policies: \[\.\.\.resources\.policies, Own\]/;
	const others = resources.policies.filter(({ policyName }) => policyName !== 'PartErasure');
	expect(connectWith({ policies: [...others, Own] })).toThrow(missing);
	expect(connectWith({ policies: [...resources.policies, Own] })).not.toThrow();
});

test('a model without the rewrite or the projection of a deletion does not start', () => {
	const rewrites = resources.rewrites.filter(({ rewriteName }) => rewriteName !== 'ErasePart');
	expect(connectWith({ rewrites })).toThrow(/lacks ErasePart/);
	const projections = resources.projections.filter(
		({ projectionName }) => projectionName !== 'PartDeletions'
	);
	expect(connectWith({ projections })).toThrow(/lacks PartDeletions/);
});

const own = {
	from: [PartRecord] as const,
	key: Schema.String,
	keyOf: {
		Part: ({ event }: { readonly event: object }) => ('id' in event ? String(event.id) : '')
	}
};

test('an own table has to hear that a record was emptied', () => {
	const tableOn = (...on: readonly Domain.Event.Any[]) =>
		Domain.Projection('Names', { ...own, on } as never);
	const { Created, Updated, Deleted, Emptied } = PartRecord;
	const withTable = (table: unknown) =>
		connectWith({ projections: [...resources.projections, table] });
	expect(withTable(tableOn(Updated))).toThrow(
		/Names reads PartUpdated.*Let Names hear PartEmptied too/
	);
	expect(withTable(tableOn(Created, Emptied))).not.toThrow();
	expect(withTable(tableOn(Deleted))).not.toThrow();
});

test('an own view has to hear that a record was emptied', () => {
	const viewOf = (evolve: object) =>
		Domain.View('Names', { ...own, state: Schema.Int, initial: 0, evolve } as never);
	const count = (held: number) => held + 1;
	const withView = (view: unknown) => connectWith({ views: [...resources.views, view] });
	expect(withView(viewOf({ PartCreated: count }))).toThrow(/Names reads PartCreated/);
	expect(withView(viewOf({ PartCreated: count, PartEmptied: count }))).not.toThrow();
	expect(withView(viewOf({ Part: count }))).not.toThrow();
});

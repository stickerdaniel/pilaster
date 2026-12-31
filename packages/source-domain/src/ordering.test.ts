import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import { describe, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { RecordMissing, snapshotOf } from './index.ts';
import { MayBorrow, Records, SignedIn } from './testing/workshop.ts';

const Room = Schema.Struct({ id: Schema.String, name: Schema.String });
class RoomRecord extends Records.Aggregate('Room', { schema: Room, right: MayBorrow }) {}
const inRoom = Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema));
const Chair = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	roomId: inRoom,
	usedIn: Schema.Array(inRoom)
});
const right = MayBorrow;

describe('an order that cannot work is refused where it is declared', () => {
	test('within a field that refers to no record, or to several', () => {
		for (const within of ['name', 'usedIn', 'nowhere'])
			expect(() =>
				Records.Aggregate('Chair', { schema: Chair, right, ordered: { within: within as 'name' } })
			).toThrow(`Chair is ordered within ${within}, which has to refer to one other record`);
	});

	test('for an own command or an own event with a name that the order takes', () => {
		class ChairReordered extends Domain.Event('ChairReordered', snapshotOf(Chair)) {}
		class ChairTurned extends Domain.Event('ChairTurned', snapshotOf(Chair)) {}
		const input = { id: Schema.String };
		const rejects = [RecordMissing] as const;
		const middleware = [SignedIn, MayBorrow] as const;
		class ReorderChair extends Domain.Command('ReorderChair', {
			middleware,
			input,
			events: [ChairTurned],
			rejects
		}) {}
		class TurnChair extends Domain.Command('TurnChair', {
			middleware,
			input,
			events: [ChairReordered],
			rejects
		}) {}
		const options = {
			schema: Chair,
			right,
			decide: { ReorderChair: () => ({}), TurnChair: () => ({}) }
		};
		expect(() =>
			// @ts-expect-error The types refuse it too
			Records.Aggregate('Chair', { ...options, ordered: true, commands: [ReorderChair] })
		).toThrow('The aggregate makes ReorderChair itself, so give yours another name');
		expect(() =>
			// @ts-expect-error The types refuse it too
			Records.Aggregate('Chair', { ...options, ordered: true, commands: [TurnChair] })
		).toThrow('The aggregate makes ChairReordered itself, so give yours another name');
		expect(() => Records.Aggregate('Chair', { ...options, commands: [TurnChair] })).not.toThrow();
	});

	test('for a link, and for an aggregate by hand', () => {
		const schema = Schema.Struct({
			room: inRoom,
			next: inRoom
		});
		expect(() =>
			// @ts-expect-error The types refuse it too
			Records.Link('Door', { schema, between: ['room', 'next'], right, ordered: true })
		).toThrow('ordered');
		expect(() =>
			Records.ByHand({
				aggregate: RoomRecord,
				schema: Room,
				record: ({ record }) => record,
				// @ts-expect-error The types refuse it too
				ordered: true
			})
		).toThrow('ordered');
	});
});

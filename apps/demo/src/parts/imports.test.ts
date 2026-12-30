import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as Schedule from 'effect/Schedule';
import { expect, test } from 'vitest';
import { actAs } from '../acting.ts';
import { DemoApi, layerDemo } from '../demo.ts';
import { generateFixtures } from '../fixtures.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: [] };
const values = (name: string) => ({
	name,
	price: 200,
	madeIn: null,
	shopPage: null,
	sizes: [],
	internal: true
});
const rowOf = (line: number, name: string) => ({
	line,
	id: `f1-${line}`,
	revision: null,
	met: [],
	values: values(name),
	cells: [name],
	reason: null
});

test('the log names a part that a person made, and none that came in with a file', () => {
	const logged: string[] = [];
	const kept = Logger.make(
		({ message, cause }) => void logged.push(`${message} ${Cause.pretty(cause)}`.trim())
	);
	return Effect.gen(function* () {
		const services = yield* Layer.build(
			layerDemo(few).pipe(Layer.provideMerge(Logger.layer([kept])))
		);
		const client = yield* DemoApi.clientInProcess.pipe(
			Effect.provide(actAs('1')),
			Effect.provide(services)
		);
		const ended = (id: string) =>
			client.PilasterRunAnswer({ id }).pipe(
				Effect.repeat({
					until: ({ stands }) => stands._tag === 'Ended',
					schedule: Schedule.spaced('20 millis')
				}),
				Effect.timeout('20 seconds')
			);
		const id = 'import-spring';
		const file = { file: 'parts.csv', columns: ['Name'], rows: 3, parts: 1 };
		yield* client.PartImport({ id, ...file, existing: 'leaveOut' });
		const rows = [rowOf(1, 'Belt'), rowOf(2, 'Bolt'), rowOf(3, 'Hinge')];
		yield* client.PilasterImportRows({ id, part: 0, rows });
		expect(yield* ended(id)).toMatchObject({
			done: 2,
			leftOut: [{ outcome: 'notNow', count: 1 }]
		});

		yield* client.CreatePart({ id: 'by-hand', ...values('Washer') });
		yield* Effect.suspend(() =>
			logged.includes('New part: by-hand') ? Effect.void : Effect.fail('not yet')
		).pipe(Effect.retry({ schedule: Schedule.spaced('20 millis'), times: 200 }));
		expect(logged.filter((line) => line.startsWith('New part'))).toEqual(['New part: by-hand']);

		const disguised = yield* Effect.exit(
			client.CreatePart({ id: 'disguised', ...values('Nut') }, { commandId: 'import-mine/1' })
		);
		expect(Exit.isFailure(disguised)).toBe(true);
		expect(yield* client.PartDetails({ id: 'disguised' })).toBeNull();

		yield* client.ShowPartOnMany({ id: 'show', chosen: { run: id } });
		expect(yield* ended('show')).toMatchObject({ done: 2, leftOut: [] });
		const stands = yield* Effect.forEach(['f1-1', 'f1-2', 'by-hand'], (id) =>
			Effect.map(client.PartDetails({ id }), (found) => found?.record.internal)
		);
		expect(stands).toEqual([false, false, true]);
	}).pipe(Effect.scoped, Effect.runPromise);
}, 60_000);

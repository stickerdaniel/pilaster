import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import { Activity, DurableClock } from 'effect/workflow';
import { actionsOf, refuse, type Right } from '#repo/core/internal';
import { deletedIn } from './deletion.ts';
import { isEndedLink } from './link.ts';
import type { Reading } from './here-live.ts';
import { lostMistake } from './lost.ts';
import { DAY, SHOWN_DAYS } from './notice-keys.ts';
import type { Opens, SentNotice } from './notice-rows.ts';
import { Notices, PilasterOldNotices, type Notice } from './notices.ts';
import type { Listed } from './origin.ts';
import { checkServed } from './served.ts';
import { rightsIn } from './standing.ts';
import { openNoticeRows, type RecordStore } from './store.ts';

const LONGEST_ID = 500;
const LONGEST_TEXT = 200;
const PATIENTLY = Schedule.min([Schedule.exponential('1 second'), Schedule.spaced('1 minute')]);

export type Readings = ReadonlyMap<string, Reading>;

export const rightsOf = (session: Right, readings: Readings): ReadonlyMap<string, Right> => {
	const all = [...readings.values()].flatMap(({ listed }) => {
		const resource = listed.resource();
		const { right, imports, exports, lenses } = resource;
		return [
			right.list,
			right.record,
			...actionsOf(resource).flatMap(({ right, command }) => [
				right,
				...rightsIn(command.middleware)
			]),
			...lenses.flatMap((lens) => [
				...(lens.right ? [lens.right] : []),
				...(lens.actions ?? []).map(({ right }) => right)
			]),
			...(imports ? [imports.right] : []),
			...(exports ? [exports.right] : [])
		];
	});
	return new Map([session, ...all].map((right) => [right.key, right]));
};

export const posting = Effect.gen(function* () {
	const rows = yield* openNoticeRows;
	const served = yield* Effect.serviceOption(PilasterOldNotices);
	let started: number | undefined;
	return Effect.fn(function* (notice: Omit<SentNotice, 'at'>) {
		const days = Option.getOrElse(served, () =>
			refuse(lostMistake('The model of this server', [['sagas', 'PilasterOldNotices']]))
		);
		const at = yield* Clock.currentTimeMillis;
		const day = Math.floor(at / DAY);
		if (started !== day) {
			yield* days.start(String(day), {});
			started = day;
		}
		yield* rows.add({ ...notice, at });
	});
});

const cut = (text: string) => {
	const letters = [...text];
	return letters.length <= LONGEST_TEXT
		? text
		: `${letters
				.slice(0, LONGEST_TEXT - 1)
				.join('')
				.trimEnd()}…`;
};

const opensOf = ({ id, opens }: Notice): Opens | null => {
	if (!opens) return null;
	const named = ['id', 'lens', 'page'].filter((name) => name in opens);
	return named.length === 1
		? opens
		: refuse(
				`The notice ${id} opens ${named.join(' and ') || 'nothing'}. Give opens exactly one of id, lens and page`
			);
};

const checkOpened = (id: string, opens: Opens | null, readings: Readings): Listed | undefined => {
	if (!opens || 'page' in opens || 'run' in opens) return undefined;
	const { resourceName } = opens;
	const listed = readings.get(resourceName)?.listed;
	if (!listed) {
		if ('id' in opens && opens.unchecked) return undefined;
		return refuse(
			`The notice ${id} opens ${resourceName}, and Records.all got no resource with this name. For a resource made with Admin.Resource, set unchecked: true, and everybody in "to" reads the notice`
		);
	}
	if ('lens' in opens) {
		const { lenses } = listed.resource();
		if (!lenses.some(({ lensId }) => lensId === opens.lens))
			refuse(
				`The notice ${id} opens the lens ${opens.lens}, and ${resourceName} has none with this id`
			);
		return undefined;
	}
	return listed;
};

const audienceOf = ({ id, to }: Notice, rights: ReadonlyMap<string, Right>): SentNotice['to'] => {
	if ('key' in to)
		return rights.has(to.key)
			? { right: to.key }
			: refuse(
					`The notice ${id} goes to the right ${to.key}, and no resource, action, lens or work of Records.all asks for it`
				);
	return to.person === '' ? refuse(`The notice ${id} goes to a person without an id`) : to;
};

const checkWords = ({ id, text }: Notice) => {
	if (id === '' || id.length > LONGEST_ID)
		refuse(`An id of a notice has 1 to ${LONGEST_ID} characters`);
	if (text.trim() === '') refuse(`The notice ${id} has no text`);
};

interface Records {
	readonly get: (id: string) => Effect.Effect<unknown>;
}

const sending = (session: Right, readings: Readings) =>
	Effect.gen(function* () {
		const rights = rightsOf(session, readings);
		const post = yield* posting;
		const rows = yield* openNoticeRows;
		const records = new Map(
			yield* Effect.forEach(readings.values(), ({ listed }) => {
				const { aggregate } = listed.origin;
				return Effect.map(
					aggregate as unknown as Context.Key<never, Records>,
					(held) => [aggregate.aggregateName, held] as const
				);
			})
		);
		return Effect.fn(function* (notice: Notice) {
			checkWords(notice);
			const { id, text } = notice;
			const opens = opensOf(notice);
			const listed = checkOpened(id, opens, readings);
			const sent = { id, to: audienceOf(notice, rights), text: cut(text.trim()), opens };
			if (!listed || !opens || !('id' in opens)) return yield* post(sent);
			const { aggregateName: aggregate } = listed.origin.aggregate;
			const record = opens.id;
			yield* post({ ...sent, about: { aggregate, record } });
			if (!listed.origin.empties) return;
			const held = yield* records.get(aggregate)!.get(record);
			if (!deletedIn(held) && !isEndedLink(held)) return;
			yield* rows.dropFor(aggregate, [record]);
			yield* Effect.logInfo(
				`The notice ${id} opens a record that was deleted for good, so nobody reads it`
			);
		});
	});

export const noticesLive = (session: Right, readings: Readings) =>
	Layer.effect(
		Notices,
		Effect.map(sending(session, readings), (send) => ({ send }))
	) as Layer.Layer<Notices, never, RecordStore>;

const dropOld = PilasterOldNotices.toLayer(
	Effect.map(openNoticeRows, (rows) =>
		Effect.fn(function* ({ key }) {
			const dayEnds = (Number(key) + 1) * DAY;
			const left = dayEnds + (SHOWN_DAYS + 1) * DAY - (yield* Clock.currentTimeMillis);
			yield* DurableClock.sleep({ name: 'kept', duration: Duration.millis(Math.max(0, left)) });
			yield* Activity.make({
				name: 'drop',
				success: Schema.Void,
				execute: rows.dropBefore(dayEnds).pipe(
					Effect.sandbox,
					Effect.tapError((cause) =>
						Effect.logWarning('The removal of old notices runs again', cause)
					),
					Effect.retry(PATIENTLY),
					Effect.orDie
				)
			});
		})
	)
);

export const oldNoticesLive = Layer.merge(
	checkServed(['sagas', 'PilasterOldNotices', PilasterOldNotices as never]),
	dropOld
);

import * as Equal from 'effect/Equal';
import * as Schema from 'effect/Schema';
import {
	acceptsNull,
	changeBetween,
	fieldsOfPart,
	holdsReferences,
	idsIn,
	partsById,
	partsHeldIn,
	partsIn,
	pathOf,
	pathOfPart,
	secretIn,
	type Part,
	type Stay
} from '#repo/core/internal';
import type { Past } from './history.ts';

type Values = Readonly<Record<string, unknown>>;
type Loss = Pick<Stay, 'name' | 'now'>;

interface Asked {
	readonly editable: readonly string[];
	readonly taken: readonly string[];
	readonly copies: readonly string[];
	readonly referenceOf: (field: string) => string;
	readonly hidden: ReadonlySet<string>;
	readonly locked: ReadonlySet<string>;
	readonly lossOf: (path: string, value: unknown) => Loss | undefined;
	readonly titleOf: (list: string, part: Part) => Past;
}

interface Back {
	readonly value?: unknown;
	readonly stays: readonly Stay[];
}

const isBlank = (value: unknown) => value === undefined || value === null || value === '';

const gone = (field: string, loss: Loss, part?: Past): Stay => ({
	field,
	...(part !== undefined && { part }),
	why: 'gone',
	...loss
});

const withoutUndefined = (values: Values) =>
	Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));

export const earlierIn = (
	fields: Schema.Struct.Fields,
	then: Values,
	now: Values,
	{ editable, taken, copies, referenceOf, hidden, locked, lossOf, titleOf }: Asked
) => {
	const lossIn = (path: string, former: unknown, current: unknown) =>
		isBlank(former) || Equal.equals(former, current) ? undefined : lossOf(path, former);

	const listBack = (field: string, schema: Schema.Constraint): Back => {
		const held = idsIn(now[field]);
		const former = idsIn(then[field]).map((id) => ({
			id,
			loss: held.includes(id) ? undefined : lossOf(field, id)
		}));
		const kept = former.flatMap(({ id, loss }) => (loss ? [] : [id]));
		return {
			value: kept.length === 0 && acceptsNull(schema) ? null : kept,
			stays: former.flatMap(({ loss }) => (loss ? [gone(field, loss)] : []))
		};
	};

	const partBack = (
		list: string,
		inner: Schema.Struct.Fields,
		part: Part,
		today: Part | undefined
	): { readonly kept: readonly Values[]; readonly stays: readonly Stay[] } => {
		const own = pathOfPart(list, part.id);
		const lost = Object.entries(inner).flatMap(([step, schema]) => {
			const loss = lossIn(pathOf(list, step), part[step], today?.[step]);
			return loss ? [{ step, loss, mayLack: today !== undefined || acceptsNull(schema) }] : [];
		});
		if (lost.length === 0) return { kept: [part], stays: [] };
		const title = titleOf(list, part);
		const needed = lost.find(({ mayLack }) => !mayLack);
		if (needed) return { kept: [], stays: [gone(own, needed.loss, title)] };
		const instead = lost.map(({ step }) => [step, today ? today[step] : null] as const);
		return {
			kept: [withoutUndefined({ ...part, ...Object.fromEntries(instead) })],
			stays: lost.map(({ step, loss }) => gone(pathOf(own, step), loss, title))
		};
	};

	const back = (field: string): Back => {
		const schema = fields[field] ?? Schema.Never;
		const [former, current] = [then[field], now[field]];
		const parts = partsIn(schema);
		if (parts) {
			const inner = fieldsOfPart(parts);
			const today = partsById(partsHeldIn(current));
			const found = partsHeldIn(former).map((part) =>
				partBack(field, inner, part, today.get(part.id))
			);
			return {
				value: found.flatMap(({ kept }) => kept),
				stays: found.flatMap(({ stays }) => stays)
			};
		}
		if (holdsReferences(schema)) return listBack(field, schema);
		const loss = lossIn(field, former, current);
		return loss ? { stays: [gone(field, loss)] } : { value: former, stays: [] };
	};

	const differs = (field: string) => {
		const [former, current] = [then[field], now[field]];
		if (!holdsReferences(fields[field] ?? Schema.Never))
			return !Equal.equals(former ?? null, current ?? null);
		const { added, removed } = changeBetween(current, former);
		return added.length + removed.length > 0;
	};

	const answer = (field: string): Back & { readonly field: string } => {
		if (hidden.has(field)) return { field, stays: [{ field, why: 'closed' }] };
		if (secretIn(fields[field]))
			return { field, stays: differs(field) ? [{ field, why: 'secret' }] : [] };
		if (copies.includes(field)) {
			const reference = referenceOf(field);
			const names = (then[reference] ?? null) !== null;
			const isBack = names && differs(reference) && answer(reference).stays.length === 0;
			return { field, stays: isBack ? [{ field, why: 'copied' }] : [] };
		}
		const isLocked = locked.has(field);
		if (!isLocked && taken.includes(field)) return { field, ...back(field) };
		const why = isLocked ? 'closed' : 'action';
		return { field, stays: differs(field) ? [{ field, why }] : [] };
	};
	const answered = [...editable, ...copies].map(answer);
	return {
		values: withoutUndefined(
			Object.fromEntries(answered.map(({ field, value }) => [field, value]))
		),
		stays: answered.flatMap(({ stays }) => stays)
	};
};

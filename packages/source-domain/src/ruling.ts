import { relationOf, type RecordChecks } from '#repo/core/internal';
import { checkChosen } from './references.ts';
import { fitOf } from './fit.ts';
import { guardOf } from './guard.ts';
import { chosenFrom, mayOpenWith, originFor, type Read } from './origin.ts';
import type { Holds } from './named.ts';
import { isInSight, type AnySighted } from './sight.ts';

export const rulingOf = ({
	sighted,
	checks,
	holds
}: {
	readonly sighted: AnySighted;
	readonly checks: RecordChecks;
	readonly holds: Holds;
}) => {
	const { schema } = sighted;
	const mayOpen = mayOpenWith(holds, schema);
	return {
		open: guardOf(sighted).sets,
		fit: fitOf(sighted, checks, (person, stored, record) => {
			const shown = originFor(schema)?.sighted ?? sighted;
			return mayOpen(person) && isInSight(shown, person, stored ?? record);
		}),
		chosen: (person: unknown, chosen: object) =>
			checkChosen(
				holds,
				person,
				Object.entries<Read | readonly Read[] | undefined>(chosen as never).flatMap(
					([field, reads]) => {
						const relation = relationOf(schema.fields[field] ?? schema);
						return [reads ?? []]
							.flat()
							.flatMap(({ id, state }) =>
								relation ? [{ field, target: chosenFrom(relation(), field), id, state }] : []
							);
					}
				)
			)
	};
};

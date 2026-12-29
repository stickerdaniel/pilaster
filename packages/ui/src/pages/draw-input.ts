import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import type { AnyBoundField, Entry, ReadChoices } from '#repo/fields/internal';
import type { Kit } from './kit.ts';
import { Adding } from './late-adding.ts';

export const drawInput = <Msg>(
	h: Html.H<Msg>,
	{
		kit,
		field,
		person
	}: { readonly kit: Kit; readonly field: AnyBoundField; readonly person: string },
	entry: Entry<Msg>
): View.Content<Msg, ReadChoices> =>
	field.creates
		? Adding(h, {
				key: field.id,
				props: { kit, field, person, entry },
				onEmit: {
					Changed: ({ draft, label }) => entry.onChange(draft, label),
					Remedied: () => entry.remedy?.onPress
				},
				fallback: ({ _tag }) => field.input(h, { ...entry, busy: entry.busy || _tag === 'Initial' })
			})
		: field.input(h, entry);

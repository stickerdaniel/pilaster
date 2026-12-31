import * as Effect from 'effect/Effect';
import {
	askableIn,
	closedTo,
	hiddenIn,
	lensOn,
	mayUse,
	narrowedOf,
	type AnyResource,
	type Viewer
} from '#repo/core/internal';
import { FieldUnseen, LensMissing } from './refusals.ts';

const lensFor = (resource: AnyResource, name: string, viewer: Viewer) => {
	const lens = narrowedOf(resource).find(({ lensId }) => lensId === name);
	return lens && mayUse(resource, lens, viewer) ? lensOn(resource, lens) : undefined;
};

export const listAsked = Effect.fnUntraced(function* (
	resource: AnyResource,
	{ lens, ...asked }: Parameters<typeof hiddenIn>[2] & { readonly lens?: string | undefined },
	viewer: Viewer
) {
	const shown = lens === undefined ? resource : lensFor(resource, lens, viewer);
	if (!shown) return yield* new LensMissing({ lens: lens ?? '' });
	const filterable = askableIn(shown);
	const isOpen = viewer.holds(resource.right.record);
	const field =
		hiddenIn(
			shown,
			viewer.person,
			asked,
			isOpen ? undefined : () => true,
			isOpen ? closedTo(shown, viewer) : () => true
		) ??
		Object.entries(asked.filters).find(
			([name, values]) => values && !filterable.includes(name)
		)?.[0];
	if (field !== undefined) return yield* new FieldUnseen({ field });
	return shown;
});

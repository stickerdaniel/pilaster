import { Component, type View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Skeleton } from '#repo/components/internal';
import type { StoredFile } from '#repo/core/internal';
import type { AnyBoundField } from '#repo/fields/internal';
import type { Whole } from './source-files.ts';

type Place = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly key: string;
		readonly props: {
			readonly record: string;
			readonly file: StoredFile;
			readonly look: 'cell';
		};
		readonly fallback: () => View.Content<Msg>;
	}
) => View.Content<Msg>;

const lateIn = (whole: Whole) =>
	Component.lazy('Picture', () =>
		import('./picture.ts').then(({ pictureOf }) => pictureOf(whole))
	) as unknown as Place;

export const pictureCells = (whole: Whole) => {
	let place: Place | undefined;
	return (field: AnyBoundField): AnyBoundField => {
		if (field.as !== 'picture') return field;
		const Picture = (place ??= lateIn(whole));
		return {
			...field,
			cell: (h, given) => {
				const file = given.value as StoredFile | null;
				if (!file || given.record === undefined) return field.cell(h, given);
				return Picture(h, {
					key: file.key,
					props: { record: given.record, file, look: 'cell' },
					fallback: () => Skeleton(h, { class: 'size-8 rounded-sm' })
				});
			}
		};
	};
};

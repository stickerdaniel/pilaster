import { Component, type View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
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
		readonly fallback: (result: Component.Lazy.Result) => View.Content<Msg>;
	}
) => View.Content<Msg>;

export const pictureCells = (whole: Whole) => {
	const Picture = Component.lazy('Picture', () =>
		import('./picture.ts').then(({ pictureOf }) => pictureOf(whole))
	) as unknown as Place;
	return (field: AnyBoundField): AnyBoundField => {
		if (field.as !== 'picture') return field;
		return {
			...field,
			cell: (h, given) => {
				const file = given.value as StoredFile | null;
				if (!file || given.record === undefined) return field.cell(h, given);
				return Picture(h, {
					key: file.key,
					props: { record: given.record, file, look: 'cell' },
					fallback: ({ _tag }) =>
						_tag === 'Failure' ? field.cell(h, given) : field.skeleton(h, '')
				});
			}
		};
	};
};

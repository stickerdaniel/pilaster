import { Component, type View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { partsHeldIn, type StoredFile } from '#repo/core/internal';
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
		readonly fallback: (result: Component.Lazy.Result) => View.Content<Msg> | false;
	}
) => View.Content<Msg>;

export const pictureCells = (whole: Whole) => {
	const Picture = Component.lazy('Picture', () =>
		import('./picture.ts').then(({ pictureOf }) => pictureOf(whole))
	) as unknown as Place;
	return (field: AnyBoundField): AnyBoundField => {
		const { parts, columns } = field;
		const shown = [field, ...columns.filter(({ id }) => id === parts?.title)].find(
			({ as }) => as === 'picture'
		);
		if (!shown) return field;
		const firstIn = (value: unknown) =>
			(shown === field
				? value
				: partsHeldIn(value).find((part) => part[shown.id])?.[shown.id]) as StoredFile | null;
		return {
			...field,
			width: shown === field ? field.width : 150,
			cell: (h, given) => {
				const file = firstIn(given.value);
				if (!file || given.record === undefined) return field.cell(h, given);
				const picture = Picture(h, {
					key: file.key,
					props: { record: given.record, file, look: 'cell' },
					fallback: ({ _tag }) =>
						_tag === 'Failure' ? shown === field && field.cell(h, given) : shown.skeleton(h, '')
				});
				return shown === field
					? picture
					: h.div.class('flex items-center gap-2').children(picture, field.cell(h, given));
			}
		};
	};
};

import type { Html } from 'effect/ui/html';
import { isPlural, type Language } from '#repo/core/internal';
import type { AnyBoundField } from '#repo/fields/internal';
import { within } from './late-languages.ts';

type Fields = readonly AnyBoundField[];

const LIST = new Intl.ListFormat('en');

const missingText = (languages: readonly Language[], fields: Fields) =>
	languages
		.flatMap(({ code, name }) => {
			const titles = within(fields, code).map(({ title }) => title);
			const [only] = titles;
			if (only === undefined) return [];
			const verb = titles.length > 1 || isPlural(only) ? 'are' : 'is';
			return [`${LIST.format(titles)} ${verb} missing in ${name}.`];
		})
		.join(' ');

export const MissingNote = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly languages: readonly Language[];
		readonly fields: Fields;
		readonly missing: Fields;
	}
) => {
	const { languages, fields, missing } = options;
	const [first, second] = languages.map(({ code }) => code);
	const lead = fields.find(({ language }) => language)?.title;
	const most = fields.filter(
		({ title, language }) => language?.code !== (title === lead ? second : first)
	);
	return h.div
		.key('missing')
		.class('grid text-pretty text-muted-foreground *:col-start-1 *:row-start-1')
		.children(
			h.p.class('invisible').children(missingText(languages, most)),
			h.p.attr('role', 'status').children(missingText(languages, missing) || 'No missing texts')
		);
};

export interface RefusedPlace<Msg> {
	readonly id: string;
	readonly name: string;
	readonly goTo: Msg;
}

export const RefusedNote = <Msg>(h: Html.H<Msg>, refused: ReadonlyArray<RefusedPlace<Msg>>) =>
	h.p
		.key('refused')
		.class('text-pretty')
		.attr('role', 'status')
		.children(
			'Not saved. Check ',
			LIST.formatToParts(refused.map(({ id }) => id)).map(({ type, value }) => {
				const place = refused.find(({ id }) => type === 'element' && id === value);
				return place
					? h.button
							.key(value)
							.class(
								'rounded-sm underline underline-offset-4 outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50'
							)
							.attr('type', 'button')
							.on('click', place.goTo)
							.children(place.name)
					: value;
			}),
			'.'
		);

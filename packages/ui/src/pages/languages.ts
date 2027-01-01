import type { Html } from 'effect/ui/html';
import { RadioGroup } from 'effect/ui/kit';
import { Badge, cn, type BadgeVariant } from '#repo/components/internal';
import { isPlural, type Language } from '#repo/core/internal';
import type { AnyBoundField } from '#repo/fields/internal';

type Fields = readonly AnyBoundField[];

const within = (fields: Fields, code: string) =>
	fields.filter(({ language }) => language?.code === code);

export const LanguageSwitch = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly id: string;
		readonly languages: readonly Language[];
		readonly shown: string;
		readonly missing: Fields;
		readonly refused: Fields;
		readonly onPick: (language: string) => Msg;
	}
) => {
	const { id, languages, shown, missing, refused, onPick } = options;
	const count = (variant: BadgeVariant, amount: number, word: string) =>
		amount > 0 && Badge(h, { variant }).children(`${amount} ${word}`);
	return RadioGroup(h, {
		key: 'languages',
		props: { value: shown, items: languages.map(({ code }) => ({ value: code })) },
		onEmit: { Picked: ({ value }) => onPick(value) },
		view: (group) =>
			h.div.class('flex items-center gap-4').children(
				h.span.id(id).class('font-medium max-md:sr-only').children('Language'),
				group
					.root(
						h.div.class(
							'grid min-w-0 flex-1 auto-cols-[minmax(6rem,1fr)] grid-flow-col overflow-x-auto rounded-lg bg-muted p-0.75 outline-hidden'
						)
					)
					.attrs({ 'aria-labelledby': id, tabindex: '-1' })
					.children(
						languages.map(({ code, name }) => {
							const problems = within(refused, code).length;
							return group
								.radio({
									element: h.button.class(
										'@container min-w-0 rounded-md px-2.5 py-1.25 font-medium text-foreground/70 outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset data-checked:bg-background data-checked:text-foreground data-checked:shadow-sm'
									),
									value: code
								})
								.children(
									h.span
										.class(
											'flex flex-col items-center gap-x-2 @min-[13rem]:flex-row @min-[13rem]:justify-between'
										)
										.children(
											name,
											' ',
											h.span
												.class('flex h-5 items-center gap-1')
												.children(
													h.span
														.class(cn(problems > 0 && '@max-[13rem]:sr-only'))
														.children(count('warning', within(missing, code).length, 'missing')),
													' ',
													count('destructive', problems, problems === 1 ? 'problem' : 'problems')
												)
										)
								);
						})
					)
			)
	});
};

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

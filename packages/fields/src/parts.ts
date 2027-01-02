import * as Schema from 'effect/Schema';
import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { withArticle, type Field } from '#repo/core/internal';
import {
	ArchiveIcon,
	cn,
	Field as FieldBox,
	Icon,
	Input,
	leftOf,
	MissingBadge,
	noteOf,
	Select,
	Skeleton
} from '#repo/components/internal';
import { previewed } from './previewed.ts';
import type { Entered, Offer, TextIn } from './type.ts';

export const TextSkeleton = <Msg>(h: Html.H<Msg>, share: string): View.Content<Msg> =>
	h.div
		.class('flex h-5 items-center')
		.children(Skeleton(h, { class: 'h-4' }).style({ width: share }));

export const Language = Schema.Struct({ code: Schema.String, name: Schema.String });

export const Offered = Schema.optional(Schema.Unknown as unknown as Schema.Codec<Offer, unknown>);

export const noneText = (
	{ offer, because }: { readonly offer?: Offer | undefined; readonly because?: string | undefined },
	first: { readonly entries: readonly unknown[] } | undefined
) =>
	because && first?.entries.length === 0
		? `No matches. ${because}`
		: (offer?.empty ?? 'No matches.');

export const Columns = <Msg>(
	h: Html.H<Msg>,
	texts: readonly TextIn[],
	draw: (text: string, index: number) => View.Children<Msg, never>[number]
) =>
	h.div
		.class(
			'grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-6 gap-y-4 md:gap-y-3'
		)
		.children(
			texts.map(({ language, text }, index) =>
				h.div
					.key(language?.code ?? '')
					.class('min-w-0')
					.children(
						language && h.p.class('text-xs/5 text-muted-foreground').children(language.name),
						language && text.trim() === ''
							? MissingBadge(h)
							: h.div.attr('lang', language?.code).children(draw(text, index))
					)
			)
		);

export const keysOf = (ids: readonly string[]) =>
	ids.map((id, index) => (ids.indexOf(id) === index ? id : `${id}\n${index}`));

export const Chips = <Msg>(
	h: Html.H<Msg>,
	chips: ReadonlyArray<{
		readonly id: string;
		readonly name: string;
		readonly lang?: string | undefined;
		readonly href?: string | undefined;
		readonly archived?: boolean | undefined;
	}>,
	target?: string
) => {
	const keys = keysOf(chips.map(({ id }) => id));
	return h.ul.class('flex flex-wrap gap-1').children(
		chips.map(({ id, name, lang, href, archived }, index) => {
			const text = previewed(h.span.children(name), target, id);
			return h.li
				.key(keys[index] ?? id)
				.class(
					'max-w-full rounded-4xl bg-secondary px-2 py-0.5 text-xs font-medium wrap-anywhere text-secondary-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50'
				)
				.attr('lang', lang)
				.children(
					href === undefined
						? text
						: h.a
								.class(
									'underline decoration-foreground/25 underline-offset-3 outline-hidden hover:decoration-foreground'
								)
								.attr('href', href)
								.children(text),
					archived &&
						h.span
							.class('ml-1.5 inline-flex items-center gap-1 align-bottom text-muted-foreground')
							.attr('lang', lang && 'en')
							.children(Icon(h, ArchiveIcon, 'size-3'), 'Archived')
				);
		})
	);
};

export const controlOf = <Msg>(entered: Entered<Msg>) => {
	const { field, missing, id, draft, readOnly, read, bare } = entered;
	const { help, clips, error, repeats, reserved, clash } = entered;
	const left =
		readOnly || field.maxLength === undefined ? undefined : field.maxLength - draft.length;
	const note = (clash ?? error ?? help) ? noteOf(id) : undefined;
	return {
		options: {
			id,
			label: field.title,
			language: field.language?.name,
			optional: field.optional && !readOnly,
			missing,
			help,
			clips,
			error,
			repeats,
			reserved,
			clash,
			left,
			read,
			bare
		},
		invalid: entered.invalid === true || error !== undefined,
		describedBy:
			[note, missing || (read ?? left) !== undefined ? leftOf(id) : undefined]
				.filter(Boolean)
				.join(' ') || undefined
	};
};

const MADE_ON_SAVE = 'Will be set when you save';

export const placeholderOf = ({ madeOnSave }: Field, otherwise?: string) =>
	madeOnSave ? MADE_ON_SAVE : otherwise;

export const LOCKED = 'border-transparent bg-muted shadow-none dark:bg-muted/60';

type Attrs = Readonly<Record<string, string>>;

export const LineControl = <Msg>(h: Html.H<Msg>, entered: Entered<Msg>, attrs: Attrs = {}) => {
	const { field, id, lang, draft, readOnly, busy, autofocus, onChange } = entered;
	const { invalid, describedBy } = controlOf(entered);
	return Input(h, {
		class: cn(
			draft === '' && 'text-muted-foreground',
			readOnly && LOCKED,
			readOnly && !busy && 'read-only:opacity-100'
		),
		props: { value: draft },
		onUpdate: ({ value }) => onChange(value)
	}).attrs({
		id,
		lang,
		placeholder: placeholderOf(field, entered.placeholder),
		autofocus: autofocus ? '' : undefined,
		readonly: readOnly || busy ? '' : undefined,
		'aria-invalid': invalid ? 'true' : undefined,
		'aria-describedby': describedBy,
		autocomplete: field.autofill,
		...attrs
	});
};

export const LineInput = <Msg>(h: Html.H<Msg>, entered: Entered<Msg>, attrs?: Attrs) =>
	FieldBox(h, controlOf(entered).options, LineControl(h, entered, attrs));

export const LockedInput = <Msg>(h: Html.H<Msg>, entered: Entered<Msg>) =>
	LineInput(h, { ...entered, draft: entered.text });

export const AbsentChoices = <Msg>(h: Html.H<Msg>, entered: Entered<Msg>) =>
	LockedInput(
		h,
		entered.busy || entered.readOnly
			? entered
			: {
					...entered,
					readOnly: true,
					error: 'The choices did not arrive. Reload the page to try again.'
				}
	);

export const chooseOne = (title: string) => `Choose ${withArticle(title.toLowerCase())}`;

export const NONE = { value: '', label: 'None' };
export const ANY = '*';

export const SelectInput = <Msg>(
	h: Html.H<Msg>,
	entered: Entered<Msg>,
	items: ReadonlyArray<{ readonly value: string; readonly label: string }>
) => {
	const { field, id, draft, readOnly, busy, opens, side = 'bottom', onChange } = entered;
	if (readOnly) return LockedInput(h, entered);
	const { options, invalid, describedBy } = controlOf(entered);
	const none = { ...NONE, label: placeholderOf(field) ?? NONE.label };
	return FieldBox(
		h,
		options,
		Select(h, {
			key: field.id,
			props: {
				id,
				placeholder: placeholderOf(field) ?? chooseOne(field.title),
				items: [...(field.optional && draft !== '' ? [none] : []), ...items],
				value: draft || null,
				readonly: busy,
				invalid,
				describedBy,
				size: 'default',
				side,
				loads: 'at once',
				...(opens && { opens })
			},
			onEmit: { Picked: ({ value }) => onChange(value) }
		})
	);
};

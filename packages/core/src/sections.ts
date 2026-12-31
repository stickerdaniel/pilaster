import type { AnyAction } from './action.ts';
import { refuse, repeatedIn } from './declare.ts';
import type { FieldOf, RecordOf, RecordSchema } from './record.ts';
import type { AnyResource } from './resource.ts';

export type Sections<S extends RecordSchema> = Readonly<
	Record<
		string,
		| ReadonlyArray<FieldOf<S>>
		| {
				readonly fields: ReadonlyArray<FieldOf<S>>;
				readonly when: {
					readonly [F in FieldOf<S>]?: ReadonlyArray<RecordOf<S>[F & keyof RecordOf<S>]>;
				};
				readonly otherwise: string;
		  }
	>
>;

export type SectionsInUse<S extends RecordSchema> = Readonly<
	Record<
		string,
		| ReadonlyArray<FieldOf<S>>
		| { readonly fields: ReadonlyArray<FieldOf<S>>; readonly otherwise: string }
	>
>;

interface Whenever {
	readonly fields: readonly string[];
	readonly when?: { readonly [field in string]?: readonly unknown[] };
	readonly otherwise: string;
}

export type AnySections = Readonly<Record<string, readonly string[] | Whenever>>;

export interface Section extends Required<Whenever> {
	readonly title: string;
}

const MAIN_SECTION = 'Details';

const isPlain = (section: AnySections[string]): section is readonly string[] =>
	Array.isArray(section);

const sectionsOf = (sections: AnySections): readonly Section[] =>
	Object.entries(sections).map(([title, section]) => ({
		title,
		when: {},
		...(isPlain(section) ? { fields: section, otherwise: '' } : section)
	}));

export const sectionsOn = (
	{ sections, create, update }: Pick<AnyResource, 'sections' | 'create' | 'update'>,
	action?: AnyAction
): readonly Section[] => {
	const isOwn = action !== undefined && Object.keys(action.sections).length > 0;
	if (isOwn) return sectionsOf(action.sections);
	const isShared = action === undefined || action === create || action === update;
	return isShared ? sectionsOf(sections) : [];
};

export const hasCondition = ({ when, otherwise }: Pick<Section, 'when' | 'otherwise'>) =>
	otherwise !== '' || Object.keys(when).length > 0;

export const isInUse = (
	{ when }: Pick<Section, 'when'>,
	values: Readonly<Record<string, unknown>>
) =>
	Object.entries(when).every(
		([field, among = []]) => values[field] === undefined || among.includes(values[field])
	);

const idOf = (title: string) =>
	title
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, '-')
		.replace(/^-|-$/g, '');

export const grouped = <Item>(
	sections: readonly Section[],
	items: readonly Item[],
	fieldOf: (item: Item) => string,
	staysEmpty: (section: Section) => boolean = () => false
) => {
	const named = sections.flatMap(({ fields }) => fields);
	const main = {
		title: MAIN_SECTION,
		items: items.filter((item) => !named.includes(fieldOf(item)))
	};
	const groups = [
		{ ...main, section: undefined },
		...sections.map((section) => ({
			title: section.title,
			items: section.fields.flatMap((field) => items.filter((item) => fieldOf(item) === field)),
			section
		}))
	];
	return groups
		.filter(({ items, section }) => items.length > 0 || (section && staysEmpty(section)))
		.map((group) => ({ ...group, id: idOf(group.title) }));
};

export const checkSections = (owner: string, sections: AnySections) => {
	const all = sectionsOf(sections);
	const twice = repeatedIn(all.flatMap(({ fields }) => fields));
	if (twice) refuse(`The field ${twice} of ${owner} stands in two sections`);
	const same = repeatedIn([MAIN_SECTION, ...all.map(({ title }) => title)].map(idOf));
	if (same)
		refuse(
			`Two sections of ${owner} have the address #${same}. ${MAIN_SECTION} holds each field that no section names, so give the others names of their own`
		);
};

import { wordsOf } from '#repo/core/internal';
import type { Size } from './canvas.ts';

export interface Screen {
	readonly group: string;
	readonly name: string;
	readonly path: string;
	readonly shows: string;
	readonly press?: string;
	readonly clicks?: Readonly<Record<Size, readonly string[]>>;
	readonly rows?: Readonly<Record<Size, number>>;
}

const FRAME = 'The panel';
const HEADING = 'h1';
const FORM = 'form:has([type=submit]) :focus';
const NAME = 'button[aria-haspopup=menu]';
const NOTHING = 'text=This page does not exist.';
const KINDS = ['list', 'calendar', 'import', 'record', 'edit', 'new'];
const FORMS = ['edit', 'new'];
const FIRST = { desktop: 0, phone: 0 };
const OF_ITS_OWN = { desktop: 1, phone: 2 };

const IN_NO_MENU: readonly Screen[] = [
	{ group: FRAME, name: 'Sign in', path: '/sign-out', shows: FORM },
	{
		group: FRAME,
		name: 'Account menu',
		path: '/',
		clicks: {
			desktop: [`#sidebar ${NAME}`],
			phone: ['button[aria-label^="Open sidebar"]', `[role=dialog] ${NAME}`]
		},
		shows: '[role=menuitem]'
	},
	{
		group: FRAME,
		name: 'Search',
		path: '/',
		press: 'ControlOrMeta+k',
		shows: '[role=dialog] input'
	},
	{ group: FRAME, name: 'Page not found', path: '/nowhere', shows: NOTHING }
];

export const screensOf = (
	routes: Readonly<Record<string, { readonly path: string }>>
): readonly Screen[] => {
	const declared = Object.entries(routes).map(([tag, { path }]) => {
		const [resource = '', kind = 'list', name = kind] = tag.split('/');
		return { resource, kind, name, path };
	});
	const inFrame = declared.filter(({ resource, kind, name }) => resource === '' && name !== kind);
	const ofResources = declared.filter(({ resource }) => resource !== '');
	return [
		...inFrame.map(({ name, path }) => ({
			group: FRAME,
			name: wordsOf(name),
			path,
			shows: HEADING
		})),
		...IN_NO_MENU,
		...ofResources
			.toSorted((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind))
			.map(({ resource, kind, name, path }) => ({
				group: wordsOf(resource),
				name: wordsOf(name),
				path,
				shows: FORMS.includes(kind) ? FORM : HEADING,
				rows: kind === 'edit' ? OF_ITS_OWN : FIRST
			}))
	];
};

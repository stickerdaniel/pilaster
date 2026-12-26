import type { Description } from '#repo/core/internal';
import type { Case, Described } from '../case.ts';

type Screen = Extract<Description, { readonly _tag: 'Screen' }>;
type Answered = Extract<Description, { readonly _tag: 'Answered' }>;
type Shown = Screen['fields'][number];
type Offered = Screen['actions'][number];
type Listed = NonNullable<Screen['records']>;
type ListShown = Screen['lists'][number];

const ON_LIST = { resource: 'Loans', operation: 'list', name: null } as const;
const ON_LEND = { resource: 'Loans', operation: 'create', name: 'Lend' } as const;

export const caseOf = (differs: Partial<Case> = {}): Case => ({
	...ON_LIST,
	person: 'Clerk',
	state: null,
	clock: '2027-01-04T12:00:00Z',
	inputs: {},
	sent: false,
	...differs
});

export const sentCase = (differs: Partial<Case> = {}) =>
	caseOf({ ...ON_LEND, sent: true, ...differs });

export const field = (id: string, differs: Partial<Shown> = {}): Shown => ({
	id,
	title: id,
	kind: 'text',
	placement: 'main',
	access: 'open',
	optional: false,
	sortable: false,
	relation: null,
	choices: [],
	allChoices: true,
	...differs
});

export const action = (name: string, differs: Partial<Offered> = {}): Offered => ({
	name,
	context: 'record',
	availability: 'open',
	reason: null,
	lens: null,
	...differs
});

export const records = (ids: readonly string[] = [], differs: Partial<Listed> = {}): Listed => ({
	ids,
	all: true,
	sort: { by: 'copies', descending: false },
	...differs
});

export const list = (name: string, differs: Partial<ListShown> = {}): ListShown => ({
	name,
	resource: 'Loans',
	through: 'parentId',
	fields: [],
	...differs
});

export const screen = (differs: Partial<Screen> = {}): Screen => ({
	_tag: 'Screen',
	...ON_LIST,
	fields: [],
	actions: [],
	filters: [],
	lenses: [],
	metrics: [],
	lists: [],
	records: records(),
	...differs
});

export const saved = (differs: Partial<Answered> = {}): Answered => ({
	_tag: 'Answered',
	...ON_LEND,
	response: { kind: 'message', refers: [] },
	changed: [],
	...differs
});

export const refused = (reason = 'NotAllowed'): Description => ({
	_tag: 'Refused',
	...ON_LIST,
	reason
});

export const described = (description: Description, differs: Partial<Case> = {}): Described => {
	const { resource, operation, name, _tag } = description;
	return {
		case: caseOf({ resource, operation, name, sent: _tag === 'Answered', ...differs }),
		description
	};
};

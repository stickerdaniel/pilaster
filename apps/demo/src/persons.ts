import type { Person, Team } from './directory.ts';

const TEAM_WORDS = ['Heron', 'Otter', 'Lynx', 'Marten', 'Plover', 'Stoat', 'Wren', 'Ibex'];
const FIRST_NAMES = [
	'Arlo',
	'Brisa',
	'Caspian',
	'Delphine',
	'Eskil',
	'Fenna',
	'Galen',
	'Hollis',
	'Ilse',
	'Jorun'
];
const LAST_NAMES = ['Ashdown', 'Brackwater', 'Cindervale', 'Dunmere', 'Elderfen'];
export const BOOKING_TERM = 'Quillfeather';

export const ONE_TEAM = '1';
export const THREE_TEAMS = '2';
export const RARE_PERSON = '3';
const MEMBERS = 3;
const RECEPTION = 10;
const PORTERS = 13;
const CARETAKERS = 26;

export const teams: readonly Team[] = TEAM_WORDS.map((word, index) => ({
	id: String(index + 1),
	name: `Team ${word}`
}));

const teamIdsOf = (id: string, index: number) => {
	if (id === ONE_TEAM) return ['1'];
	if (id === THREE_TEAMS) return ['2', '3', '4'];
	const first = index % teams.length;
	const second = (first + 3) % teams.length;
	return (index % 2 ? [first, second] : [first]).map((team) => String(team + 1));
};

const roleOf = (number: number) => {
	if (number % MEMBERS === 0) return 'member';
	if (number % CARETAKERS === 0) return 'caretaker';
	if (number % PORTERS === 0) return 'porter';
	return number % RECEPTION === 0 ? 'reception' : 'office';
};

export const persons: readonly Person[] = LAST_NAMES.flatMap((last) =>
	FIRST_NAMES.map((first) => ({ first, last }))
).map(({ first, last }, index) => {
	const id = String(index + 1);
	return {
		id,
		name: `${first} ${id === RARE_PERSON ? BOOKING_TERM : last}`,
		role: roleOf(index + 1),
		teamIds: teamIdsOf(id, index)
	};
});

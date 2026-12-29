import { lastAt, type NewRecords } from '#repo/fields/internal';

export const createdNote = (news: NewRecords | undefined, form: string, at: string, draft = '') => {
	const note = lastAt(news, form, at, 'note');
	const isHeld = note && (draft === note.held || draft.includes(JSON.stringify(note.held)));
	return isHeld ? note.text : undefined;
};

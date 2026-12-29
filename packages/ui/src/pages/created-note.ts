import type { NewRecords } from '#repo/fields/internal';

export const createdNote = (
	news: NewRecords | undefined,
	{ form, at }: { readonly form: string; readonly at: string },
	draft: string,
	what: string
) => {
	const note = news?.notes.findLast((each) => each.form === form && each.at === at);
	const isHeld = note && (draft === note.held || draft.includes(JSON.stringify(note.held)));
	return isHeld ? (note.text ?? `Created. It stays, even if you cancel this ${what}.`) : undefined;
};

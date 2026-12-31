import {
	idsIn,
	isListChange,
	refuse,
	wholeListIn,
	type Command,
	type RecordSchema,
	type Right
} from '#repo/core/internal';

export type Holds = (person: never) => (right: Right) => boolean;

export const addedIn = (value: unknown): readonly string[] => {
	if (typeof value === 'string') return [value];
	return [...new Set(isListChange(value) ? value.added : idsIn(value))];
};

const removedIn = (value: unknown) => (isListChange(value) ? value.removed : []);

export const namedIn = (value: unknown) => [...new Set([...addedIn(value), ...removedIn(value)])];

export const nameOfRead = (field: string) => `${field} chosen`;

export const checkWhole = (command: Command, schema: RecordSchema) => {
	const whole = wholeListIn(command, schema);
	if (whole !== undefined)
		refuse(
			`${command.tag} takes ${whole} as a whole list, so a save would drop each record that the person may not see. Make the input with Admin.changesOf, or give it another name`
		);
};

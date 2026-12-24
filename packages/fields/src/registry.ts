import { ago } from './ago.ts';
import { badge } from './badge.ts';
import { boolean } from './boolean.ts';
import { choice } from './choice.ts';
import { dateTime } from './date-time.ts';
import { id } from './id.ts';
import { longText } from './long-text.ts';
import { number } from './number.ts';
import { person } from './person.ts';
import { relation } from './relation.ts';
import { text } from './text.ts';

export const fieldTypes = {
	text,
	longText,
	number,
	boolean,
	choice,
	dateTime,
	relation,
	id,
	badge,
	person,
	ago
};

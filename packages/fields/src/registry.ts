import { ago } from './ago.ts';
import { archived } from './archived.ts';
import { badge } from './badge.ts';
import { boolean } from './boolean.ts';
import { choice } from './choice.ts';
import { choices } from './several.ts';
import { tags } from './tags.ts';
import { date } from './date.ts';
import { dateTime } from './date-time.ts';
import { duration } from './duration.ts';
import { id } from './id.ts';
import { longText } from './long-text.ts';
import { markdown } from './markdown.ts';
import { markup } from './markup.ts';
import { number } from './number.ts';
import { person } from './person.ts';
import { relation } from './relation.ts';
import { relations } from './relations.ts';
import { text } from './text.ts';
import { time } from './time-of-day.ts';
import { when } from './when.ts';

export const fieldTypes = {
	text,
	longText,
	markdown,
	markup,
	number,
	boolean,
	choice,
	choices,
	tags,
	date,
	dateTime,
	time,
	duration,
	relation,
	relations,
	id,
	badge,
	person,
	ago,
	archived,
	when
};

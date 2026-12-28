import type { Pair, StoredFile } from '#repo/core/internal';
import type { Lines } from './address.ts';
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
import { counted, held, parts } from './held-parts.ts';
import { id } from './id.ts';
import { late } from './late.ts';
import { longText } from './long-text.ts';
import { markdown } from './markdown.ts';
import { markup } from './markup.ts';
import { number } from './number.ts';
import { person } from './person.ts';
import { relation } from './relation.ts';
import { relations } from './relations.ts';
import { text } from './text.ts';
import { time } from './time-of-day.ts';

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
	parts,
	address: late('address', {
		...held<Lines>(({ value }) => Object.values(value).filter(Boolean).join(', ')),
		size: 'short',
		width: 260
	}),
	file: { ...held<StoredFile>(({ value }) => value.name), size: 'short' as const, width: 180 },
	id,
	badge,
	person,
	ago,
	archived,
	when: choice,
	url: late('url', text),
	email: late('email', text),
	slug: late('slug', text),
	code: late('code', longText),
	country: late('country', text),
	entries: late('entries', {
		...counted<readonly Pair[]>(),
		invalid: 'Enter each key once and a value for each key.'
	}),
	money: late('money', {
		...number,
		invalid: 'Enter an amount without a separator for thousands.'
	})
};

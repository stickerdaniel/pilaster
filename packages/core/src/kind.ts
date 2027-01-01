export type Size = 'short' | 'long' | 'wide';

export type Kind =
	| 'text'
	| 'number'
	| 'date'
	| 'dateTime'
	| 'time'
	| 'duration'
	| 'boolean'
	| 'choice'
	| 'choices'
	| 'tags'
	| 'relation'
	| 'relations'
	| 'longText'
	| 'markdown'
	| 'markup'
	| 'url'
	| 'email'
	| 'slug'
	| 'code'
	| 'country'
	| 'money'
	| 'address'
	| 'entries'
	| 'file'
	| 'secret'
	| (string & {});

export const PLAIN: readonly Kind[] = ['text', 'number', 'money', 'choice', 'date'];

export type Look = 'id' | 'badge' | 'person' | 'ago' | 'picture' | (string & {});

export const UNITS = ['seconds', 'minutes', 'hours', 'days'] as const;
export type Unit = (typeof UNITS)[number];

export type Variant = 'secondary' | 'success' | 'warning' | 'destructive';

export type Size = 'short' | 'long' | 'wide';

export type Kind =
	| 'text'
	| 'number'
	| 'money'
	| 'date'
	| 'dateTime'
	| 'time'
	| 'duration'
	| 'boolean'
	| 'choice'
	| 'relation'
	| 'address'
	| 'email'
	| 'slug'
	| 'longText'
	| 'checkboxes'
	| 'markdown'
	| 'code'
	| 'keyValue'
	| 'file'
	| (string & {});

export type Look = 'id' | 'badge' | 'person' | 'ago' | (string & {});

export const UNITS = ['seconds', 'minutes', 'hours', 'days'] as const;
export type Unit = (typeof UNITS)[number];

export type Variant = 'secondary' | 'success' | 'warning' | 'destructive';

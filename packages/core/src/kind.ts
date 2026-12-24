export type Size = 'short' | 'long' | 'wide';

export type Kind =
	| 'text'
	| 'number'
	| 'money'
	| 'date'
	| 'dateTime'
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

export type Variant = 'secondary' | 'success' | 'warning' | 'destructive';

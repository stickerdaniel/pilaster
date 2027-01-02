import type * as Schema from 'effect/Schema';
import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import type { Field, Language, Size, StoredFile } from '#repo/core/internal';
import type { Clash, newRow } from '#repo/components/internal';
import type { ReadChoices } from './choices.ts';

export type HrefOf = (
	id: string,
	relation?: Field['relation'],
	field?: string
) => string | undefined;

export type FileOf<Msg, R> = (
	file: StoredFile,
	part?: string,
	as?: Field['as']
) => View.Content<Msg, R>;

export type IsArchived = (id: string, field?: string) => boolean;

export interface Shown<Value> {
	readonly field: Field;
	readonly value: Value;
	readonly label: string;
	readonly now: number | undefined;
	readonly record: string;
	readonly linked: boolean;
	readonly target: string | undefined;
	readonly languages: readonly Language[];
	readonly hrefOf?: HrefOf | undefined;
	readonly isArchived?: IsArchived | undefined;
}

export interface TextIn {
	readonly language: Language | undefined;
	readonly text: string;
}

export interface Note {
	readonly help?: string | undefined;
	readonly clips?: boolean | undefined;
	readonly error?: string | undefined;
	readonly repeats?: boolean | undefined;
	readonly reserved?: readonly string[] | undefined;
	readonly invalid?: boolean;
	readonly bare?: boolean | undefined;
	readonly placeholder?: string | undefined;
	readonly opens?: boolean | undefined;
	readonly side?: 'top' | undefined;
}

export interface Told {
	readonly key: string;
	readonly text: string;
	readonly clash: { readonly by: string; readonly value: string | null } | undefined;
}

export interface Offer {
	readonly row?: (term: string, isSettled: boolean) => ReturnType<typeof newRow>;
	readonly empty?: string;
}

export interface Entered<Msg> extends Note {
	readonly field: Field;
	readonly lang: string | undefined;
	readonly languages: readonly Language[];
	readonly missing: boolean;
	readonly resource: string;
	readonly form: string;
	readonly id: string;
	readonly draft: string;
	readonly text: string;
	readonly label: string;
	readonly follows: Readonly<Record<string, Schema.Json>> | undefined;
	readonly waitsFor: string | undefined;
	readonly loads: boolean;
	readonly other?: string | undefined;
	readonly readOnly: boolean;
	readonly busy: boolean;
	readonly autofocus: boolean;
	readonly holds: boolean;
	readonly keeps: boolean;
	readonly offer?: Offer | undefined;
	readonly clash?: Clash<Msg> | undefined;
	readonly told?: readonly Told[];
	readonly read?: string;
	readonly onChange: (draft: string, label?: string) => Msg;
	readonly onOpen?: () => Msg;
	readonly onKept?: (keys: readonly string[]) => Msg;
}

export interface Filtered<Msg, Value> {
	readonly field: Field;
	readonly values: ReadonlyArray<Value | null>;
	onPick(values: ReadonlyArray<Value | null>): Msg;
}

export interface FieldType<Value> {
	readonly size: Size;
	readonly width?: number;
	readonly align?: 'end';
	readonly wholeRow?: boolean;
	readonly empty?: string;
	readonly invalid?: string;
	skeleton<Msg>(h: Html.H<Msg>, share: string): View.Content<Msg>;
	cell<Msg>(h: Html.H<Msg>, shown: Shown<Value>): View.Content<Msg>;
	display<Msg>(h: Html.H<Msg>, shown: Shown<Value>): View.Content<Msg>;
	displayAll?<Msg>(h: Html.H<Msg>, field: Field, texts: readonly TextIn[]): View.Content<Msg>;
	text(shown: Shown<Value>): string;
	change?(before: Shown<Value>, after: Shown<Value>): readonly [before: string, after: string];
	tells?(before: Shown<Value>, after: Shown<Value>): string;
	told?(had: boolean, has: boolean): string;
	input<Msg>(h: Html.H<Msg>, entered: Entered<Msg>): View.Content<Msg, ReadChoices>;
	preload?(field: Field): Promise<void>;
	readonly waits?: boolean;
	load?(): Promise<void>;
	filter?<Msg>(h: Html.H<Msg>, filtered: Filtered<Msg, Value>): View.Content<Msg>;
	draft(value: Value, field: Field): string;
	parse(draft: string, field: Field): Value | undefined;
	read?(cell: string, field: Field): Value | undefined;
}

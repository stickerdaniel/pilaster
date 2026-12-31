import * as Schema from 'effect/Schema';
import type { AnyResource } from '#repo/core/internal';
import type { Asks } from '../resource/resource-queries.ts';
import type { Sessions } from '../session/sessions.ts';

export type AsksSource = Asks<AnyResource, 'Holds'> | Sessions;

export type UploadState =
	| { readonly _tag: 'Waiting' }
	| {
			readonly _tag: 'Sending';
			readonly sent: number;
			readonly secondsLeft: number | undefined;
	  }
	| { readonly _tag: 'Failed'; readonly sent: number; readonly reason: string }
	| { readonly _tag: 'There'; readonly key: string };

interface Place {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}
export interface Cut {
	readonly whole: File;
	readonly part: Place;
}
export interface Shot {
	readonly file: File;
	readonly cut: Cut | undefined;
}

interface Started extends Shot {
	readonly id: string;
	readonly path: string;
	readonly instead: string | undefined;
}

interface Asking {
	readonly asks: boolean;
}
export type Starts = Started | readonly Started[] | Asking;

export interface Upload extends Started {
	readonly state: UploadState;
}
export type Uploads = Readonly<Record<string, Upload>>;

export interface FormUploads {
	readonly uploads: Uploads;
	readonly newId: string | undefined;
	readonly asks: readonly string[];
}
export const NO_UPLOADS: FormUploads = { uploads: {}, newId: undefined, asks: [] };

const asGiven = <A>() =>
	Schema.declare((value: unknown): value is A => value === undefined || typeof value === 'object');
export const Cut = asGiven<Cut | undefined>();
export const Shot = asGiven<Shot>();
export const UploadState = asGiven<UploadState>();
export const Uploads = asGiven<Uploads>();
export const FormUploads = asGiven<FormUploads>();
export const MayStart = asGiven<Starts | undefined>();

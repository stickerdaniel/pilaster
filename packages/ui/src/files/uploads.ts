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

export interface Started {
	readonly id: string;
	readonly file: File;
	readonly path: string;
	readonly instead: string | undefined;
}

export type Starts = Started | readonly Started[];

export interface Upload extends Started {
	readonly state: UploadState;
}
export type Uploads = Readonly<Record<string, Upload>>;

export interface FormUploads {
	readonly uploads: Uploads;
	readonly newId: string | undefined;
}
export const NO_UPLOADS: FormUploads = { uploads: {}, newId: undefined };

const asGiven = <A>() =>
	Schema.declare((value: unknown): value is A => value === undefined || typeof value === 'object');
export const UploadState = asGiven<UploadState>();
export const Uploads = asGiven<Uploads>();
export const FormUploads = asGiven<FormUploads>();
export const MayStart = asGiven<Starts | undefined>();

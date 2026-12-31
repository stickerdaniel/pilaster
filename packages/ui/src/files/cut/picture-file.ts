import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { sizeText } from '#repo/components/internal';
import { MOST_PIXELS } from '#repo/core/internal';
import type { Part, Size } from './part.ts';

const JPEG = 'image/jpeg';
const QUALITIES = [0.92, 0.8, 0.6];

export class PictureUnfit extends Schema.TaggedError<PictureUnfit>()('PictureUnfit', {
	reason: Schema.String
}) {}

const UNOPENED = new PictureUnfit({
	reason: 'This browser cannot open the picture. Choose another one.'
});
const UNCUT = new PictureUnfit({
	reason: 'This browser cannot cut the picture. Choose a smaller one.'
});

export const addressOf = (picture: Blob) =>
	Effect.acquireRelease(
		Effect.sync(() => URL.createObjectURL(picture)),
		(address) => Effect.sync(() => URL.revokeObjectURL(address))
	);

export const sizeOf = (file: File) =>
	Effect.flatMap(addressOf(file), (address) =>
		Effect.callback<Size, PictureUnfit>((resume) => {
			const picture = new Image();
			picture.onload = () => {
				const { naturalWidth: width, naturalHeight: height } = picture;
				resume(width > 0 && height > 0 ? Effect.succeed({ width, height }) : Effect.fail(UNOPENED));
			};
			picture.onerror = () => resume(Effect.fail(UNOPENED));
			picture.src = address;
			return Effect.sync(() => picture.removeAttribute('src'));
		})
	).pipe(Effect.scoped);

const canvasOf = (width: number, height: number) =>
	Effect.acquireRelease(
		Effect.sync(() => Object.assign(document.createElement('canvas'), { width, height })),
		(canvas) => Effect.sync(() => Object.assign(canvas, { width: 0, height: 0 }))
	);

const canWrite = (type: string) =>
	Effect.map(canvasOf(1, 1), (canvas) => canvas.toDataURL(type).startsWith(`data:${type}`)).pipe(
		Effect.scoped
	);

const writtenAs = (canvas: HTMLCanvasElement, type: string, quality: number) =>
	Effect.callback<Blob, PictureUnfit>((resume) => {
		canvas.toBlob(
			(blob) => resume(blob?.type === type ? Effect.succeed(blob) : Effect.fail(UNCUT)),
			type,
			quality
		);
	});

const nameAs = ({ name, type }: File, next: string) =>
	next === type ? name : `${name.replace(/\.[^.]+$/, '')}.jpg`;

export const cutOut = Effect.fn('cutOut')(function* (
	file: File,
	{ x, y, width, height }: Part,
	most: number
) {
	const share = Math.min(1, Math.sqrt(MOST_PIXELS / (width * height)));
	const canvas = yield* canvasOf(
		Math.max(1, Math.floor(width * share)),
		Math.max(1, Math.floor(height * share))
	);
	const pen = canvas.getContext('2d');
	if (!pen) return yield* UNCUT;
	pen.imageSmoothingQuality = 'high';
	yield* Effect.acquireUseRelease(
		Effect.tryPromise({ try: () => createImageBitmap(file), catch: () => UNCUT }),
		(picture) =>
			Effect.try({
				try: () => pen.drawImage(picture, x, y, width, height, 0, 0, canvas.width, canvas.height),
				catch: () => UNCUT
			}),
		(picture) => Effect.sync(() => picture.close())
	);
	const type = (yield* canWrite(file.type)) ? file.type : JPEG;
	if (type !== file.type) {
		pen.globalCompositeOperation = 'destination-over';
		pen.fillStyle = 'white';
		pen.fillRect(0, 0, canvas.width, canvas.height);
	}
	let size = 0;
	for (const quality of QUALITIES) {
		const blob = yield* writtenAs(canvas, type, quality);
		({ size } = blob);
		if (size <= most) return new File([blob], nameAs(file, type), { type });
	}
	return yield* new PictureUnfit({
		reason: `The part has ${sizeText(size)}, the limit is ${sizeText(most)}. Choose a smaller part.`
	});
}, Effect.scoped);

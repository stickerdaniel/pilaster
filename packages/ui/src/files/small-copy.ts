import * as Effect from 'effect/Effect';
import * as Semaphore from 'effect/Semaphore';
import { UploadFailed } from './upload.ts';

const LONGEST_SIDE = 320;
const QUALITY = 0.8;
const TYPE = 'image/jpeg';

const oneAtATime = Semaphore.makeUnsafe(1);

const drawn = async (picture: ImageBitmap) => {
	const { width, height } = picture;
	const share = Math.min(1, LONGEST_SIDE / Math.max(width, height));
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(width * share));
	canvas.height = Math.max(1, Math.round(height * share));
	const pen = canvas.getContext('2d');
	if (!pen) throw new Error('The browser draws nothing');
	pen.fillStyle = 'white';
	pen.fillRect(0, 0, canvas.width, canvas.height);
	pen.imageSmoothingQuality = 'high';
	pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
	const copy = await new Promise<Blob | null>((made) => canvas.toBlob(made, TYPE, QUALITY));
	if (copy?.type !== TYPE) throw new Error('The browser writes no JPEG');
	return new File([copy], 'small.jpg', { type: TYPE });
};

export const smallCopyOf = (file: File) =>
	Effect.acquireUseRelease(
		Effect.tryPromise(() => createImageBitmap(file)),
		(picture) => Effect.tryPromise(() => drawn(picture)),
		(picture) => Effect.sync(() => picture.close())
	).pipe(
		oneAtATime.withPermit,
		Effect.mapError(() => new UploadFailed({ reason: 'Undrawn' }))
	);

import type { Locator, Page } from '@playwright/test';

interface Sample {
	readonly name: string;
	readonly type?: string;
	readonly size?: number;
	readonly picture?: string;
}

export const transferOf = (page: Page, samples: readonly Sample[]) =>
	page.evaluateHandle(async (samples) => {
		const transfer = new DataTransfer();
		for (const { name, type = 'image/png', size, picture } of samples) {
			let body: BlobPart = new Uint8Array(size ?? 1000);
			if (picture) {
				const canvas = document.createElement('canvas');
				canvas.width = 600;
				canvas.height = 400;
				const pen = canvas.getContext('2d');
				if (pen) {
					pen.fillStyle = picture;
					pen.fillRect(0, 0, 600, 400);
				}
				body = await new Promise<Blob>((done) => canvas.toBlob((blob) => done(blob ?? new Blob())));
			}
			transfer.items.add(new File([body], name, { type }));
		}
		return transfer;
	}, samples);

export const drag = async (
	page: Page,
	target: Locator,
	samples: readonly Sample[],
	...steps: readonly string[]
) => {
	const dataTransfer = await transferOf(page, samples);
	for (const step of steps) await target.dispatchEvent(step, { dataTransfer });
};
export const drop = (page: Page, target: Locator, samples: readonly Sample[]) =>
	drag(page, target, samples, 'dragenter', 'dragover', 'drop');

export const paste = async (page: Page, samples: readonly Sample[], text = '') => {
	const clipboard = await transferOf(page, samples);
	return page.evaluate(
		([clipboard, text]) => {
			if (text) clipboard.setData('text/plain', text);
			const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
			Object.defineProperty(event, 'clipboardData', { value: clipboard });
			return !(document.activeElement ?? document.body).dispatchEvent(event);
		},
		[clipboard, text] as const
	);
};

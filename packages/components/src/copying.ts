import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { CheckIcon, CopyIcon, XIcon } from './shadcn/icon.ts';

export const CopyAnswer = Schema.Literals(['none', 'copied', 'failed']);
export const COPY_ANSWERS = {
	none: { icon: CopyIcon, text: '' },
	copied: { icon: CheckIcon, text: 'Copied' },
	failed: { icon: XIcon, text: 'Copy failed' }
};
export const readAnswer = Effect.sleep('2 seconds');

export const isCopied = (write: () => Promise<void>) =>
	Effect.promise(async () => {
		try {
			await write();
			return true;
		} catch {
			return false;
		}
	});

const copies = new EventTarget();

export const beginCopy = () => void copies.dispatchEvent(new Event('copy'));

export const laterCopy = Effect.callback<'none'>((resume) => {
	const listening = new AbortController();
	const { signal } = listening;
	const end = () => {
		listening.abort();
		resume(Effect.succeed('none'));
	};
	copies.addEventListener('copy', end, { signal });
	for (const type of ['copy', 'cut'])
		document.addEventListener(type, end, { capture: true, signal });
	return Effect.sync(() => listening.abort());
});

export const writeText = (text: string) => isCopied(() => navigator.clipboard.writeText(text));

export const copyText = (text: string) =>
	Effect.suspend(() => {
		beginCopy();
		return writeText(text);
	});

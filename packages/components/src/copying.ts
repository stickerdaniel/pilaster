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

export const copyText = (text: string) => isCopied(() => navigator.clipboard.writeText(text));

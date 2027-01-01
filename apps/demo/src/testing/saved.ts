import * as Effect from 'effect/Effect';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { linesIn } from '../../../../packages/ui/src/import/read.ts';

interface Saved {
	readonly name: string;
	readonly blob: Blob;
}

export const savedFiles = (): Saved[] => {
	const saved: Saved[] = [];
	beforeEach(() => {
		saved.length = 0;
		let blob = new Blob();
		vi.spyOn(URL, 'createObjectURL').mockImplementation((made) => {
			blob = made as Blob;
			return 'blob:made';
		});
		vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
		vi.stubGlobal('document', {
			documentElement: { lang: 'en' },
			addEventListener: () => undefined,
			createElement: () => {
				const link = {
					href: '',
					download: '',
					click: () => saved.push({ name: link.download, blob })
				};
				return link;
			}
		});
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});
	return saved;
};

export const linesSaved = (saved: readonly Saved[]) =>
	Effect.promise(async () => {
		const [file, ...others] = saved;
		expect(others).toEqual([]);
		return linesIn((await file?.blob.text()) ?? '', ',').lines.map(({ cells }) => cells);
	});

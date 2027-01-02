export const blocksOf = (css: string): ReadonlyArray<readonly [head: string, body: string]> => {
	const text = css.replaceAll(/\/\*.*?\*\//gs, '');
	const blocks: Array<readonly [string, string]> = [];
	let depth = 0;
	let start = 0;
	let open = 0;
	for (const { 0: brace, index } of text.matchAll(/[{}]/g)) {
		if (brace === '{' && depth++ === 0) open = index;
		if (brace === '}' && --depth === 0) {
			const head = text.slice(start, open).split(';').at(-1) ?? '';
			blocks.push([head.trim(), text.slice(open + 1, index).trim()]);
			start = index + 1;
		}
	}
	return blocks;
};

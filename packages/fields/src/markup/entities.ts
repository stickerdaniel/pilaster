import { parsed } from '../markdown/text.ts';

const ENTITY =
	/&(?:#(?:\d+|x[\da-f]+);?|[a-z][a-z\d]*;|(?:amp|lt|gt|quot|nbsp|copy|reg)(?![a-z\d=]))/gi;
const WINDOWS = new TextDecoder('windows-1252');

const codeOf = (entity: string) =>
	/^&#x/i.test(entity) ? parseInt(entity.slice(3), 16) : parseInt(entity.slice(2), 10);

const characterOf = (entity: string) => {
	const code = codeOf(entity);
	if (code >= 128 && code < 160) return WINDOWS.decode(Uint8Array.of(code));
	const [block] = parsed(entity.endsWith(';') ? entity : `${entity};`).document.blocks;
	const said = block?._tag === 'Paragraph' ? block.content[0] : undefined;
	return said?._tag === 'Text' ? said.value : entity;
};

export const decoded = (text: string, enough = Infinity) => {
	let said = '';
	let at = 0;
	for (const { 0: entity, index } of text.matchAll(ENTITY)) {
		if (said.length > enough) return said;
		said += text.slice(at, index) + characterOf(entity);
		at = index + entity.length;
	}
	return said + text.slice(at);
};

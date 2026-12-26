import { MarkdownParser, type Markdown } from 'effect/ui/html';

const LINK = /^(?:https?:\/\/|mailto:|\/(?![/\\]))[^\p{Cc}]*$/iu;

export const isLink = (address: string) => LINK.test(address);

export const parsed = (text: string) =>
	MarkdownParser.parseMarkdownLenient(text, { islands: {}, inlineIslands: {} });

const wordsIn = (content: readonly Markdown.Inline[]): string =>
	content
		.map((part) => {
			switch (part._tag) {
				case 'Text':
				case 'InlineCode':
					return part.value;
				case 'HardBreak':
					return ' ';
				case 'Image':
					return part.alt;
				default:
					return wordsIn(part.content);
			}
		})
		.join('');

const linesIn = (blocks: readonly Markdown.Block[]): readonly string[] =>
	blocks.flatMap((block) => {
		switch (block._tag) {
			case 'Heading':
			case 'Paragraph':
				return [wordsIn(block.content)];
			case 'CodeBlock':
				return [block.value];
			case 'List':
				return block.items.flatMap((item) => linesIn(item.blocks));
			case 'Blockquote':
			case 'Island':
				return linesIn(block.blocks);
			case 'Table':
				return [block.headerRow, ...block.bodyRows].flatMap(({ cells }) =>
					cells.map((cell) => wordsIn(cell.content))
				);
			case 'ThematicBreak':
				return [];
		}
	});

export const plain = (text: string) =>
	linesIn(parsed(text).document.blocks).join(' ').replace(/\s+/g, ' ').trim();

import * as Option from 'effect/Option';
import type { Markdown } from 'effect/ui/html';
import { expect, test } from 'vitest';
import { offsetIn, open, posIn, write } from './document.ts';
import { parsed } from './text.ts';

const lettersOf = (content: readonly Markdown.Inline[], around: readonly string[]): string[] =>
	content.flatMap((part) => {
		switch (part._tag) {
			case 'Text':
				return Array.from(part.value.replaceAll('\n', ' '), (letter) =>
					[letter, ...around.toSorted()].join(' ')
				);
			case 'HardBreak':
				return ['break'];
			case 'Strong':
			case 'Emphasis':
				return lettersOf(part.content, [...new Set([...around, part._tag])]);
			case 'Link':
				return lettersOf(part.content, [
					...around,
					`${part.url} ${Option.getOrElse(part.title, () => '')}`
				]);
			default:
				throw new Error(`The editor took ${part._tag}`);
		}
	});

const contentOf = (blocks: readonly Markdown.Block[]): readonly unknown[] =>
	blocks.map((block) => {
		switch (block._tag) {
			case 'Paragraph':
				return ['paragraph', lettersOf(block.content, [])];
			case 'Heading':
				return ['heading', block.level, lettersOf(block.content, [])];
			case 'List': {
				const start = Option.getOrElse(block.startNumber, () => 1);
				const items = block.items.map((item) => contentOf(item.blocks));
				return ['list', block.isOrdered && start, items];
			}
			default:
				throw new Error(`The editor took ${block._tag}`);
		}
	});

test.each([
	'',
	'One line.',
	'Two paragraphs.\n\nAnd a second one.',
	'A paragraph that somebody\nwrapped by hand\nat forty letters.',
	'First line\\\nsecond line after a backslash.',
	'First line  \nsecond line after two spaces.',
	'# One\n\n## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n###### Six',
	'One\n===\n\nTwo\n---',
	'## Closed ##\n\n## With \\# in it \\#',
	'*one* _two_ **three** __four__ ***five***',
	'**bold with *italic* inside** and *italic with **bold** inside*',
	'**bold *both*** then *both **bold***',
	'half**bold**half and half*italic*half',
	'**(in brackets)** and **"quoted"**.',
	'- one\n- two\n- three',
	'* one\n* two\n\n+ three\n+ four',
	'1. one\n2. two',
	'7. seven\n8. eight',
	'1) one\n2) two',
	'- one\n\n- two\n\n- three',
	'- one\n  - nested\n    - deeper\n- two',
	'1. one\n   - bullet\n   - bullet\n2. two',
	'- one\n\n  a second paragraph of the item\n- two',
	'- - a list in a list',
	'- ## A heading in a list\n- text',
	'- one\n- two\n\n* another list',
	'A line\n- and a list right below',
	'[a link](https://example.com/a?b=1&c=2)',
	'[a link](https://example.com "with a title")',
	'[a \\"title\\"](https://example.com "with \\"quotes\\" & \\\\")',
	'[brackets](https://example.com/a_(b)) and [spaces](</files/my plan.pdf>)',
	'[**bold** and *italic* in a link](/rooms) and **[a link](/rooms) in bold**',
	'<https://example.com> and <post@example.com>',
	'See https://example.com/a and www.example.com or post@example.com.',
	'Not \\*italic\\*, not \\[a link\\](https://example.com), not \\`code\\`, not \\# a heading.',
	'\\- no list\n\n1\\. no list\n\n\\> no quote\n\n\\--- no line',
	'&copy; 2027 &amp; &lt;b&gt; &#8364;',
	'5 * 3 * 2 = 30, snake_case_name, a < b > c, [x], 50 % ~ 60 %, at 10:30',
	'漢字**太字**漢字 🔧**🔧**🔧 é*é*é',
	'A line\n[with a note]: and its text',
	'Ends with a line break.\n\n\n',
	'Windows\r\n\r\n- line\r\n- ends'
])('the editor gives %j back with the same content', (text) => {
	const { doc, foreign } = open(text);
	expect(foreign).toBeUndefined();
	const { document, problems } = parsed(write(doc!));
	expect(problems).toEqual([]);
	expect(contentOf(document.blocks)).toEqual(contentOf(parsed(text).document.blocks));
});

test.each([
	['| a | b |\n| - | - |\n| 1 | 2 |', 'a table'],
	['Before\n\n> a quote', 'a quote'],
	['Some `code` here', 'code'],
	['```js\nlet a;\n```', 'code'],
	['Text\n\n    let a;', 'code'],
	['Above\n\n---\n\nBelow', 'a dividing line'],
	['![A plan](https://example.com/plan.png)', 'an image'],
	['~~gone~~', 'crossed-out text'],
	['- [ ] open\n- [x] done', 'a checklist'],
	['One <b>bold</b> word', 'HTML'],
	['<div>\n\nA block\n\n</div>', 'HTML'],
	['Before <!-- hidden --> after', 'HTML'],
	['[a reference][one]\n\n[one]: https://example.com', 'a special link or mark'],
	['Text\n\n[unused]: https://example.com', 'a special link or mark'],
	['- one\n\n  [in a list]: /rooms', 'a special link or mark'],
	['A note[^1]\n\n[^1]: The note', 'a special link or mark'],
	['[run](javascript:alert(1))', 'a special link or mark'],
	['[call](tel:+49241)', 'a link that does not open here'],
	['[sideways](../rooms)', 'a link that does not open here'],
	['[elsewhere](//example.com)', 'a link that does not open here'],
	['---\ntitle: Plan\n---\n\nText', 'a dividing line'],
	['Two lines\\\nin one heading\n===', 'a heading with two lines'],
	['- one\n-\n- three', 'special marks'],
	['&#32;A space in front', 'special marks']
])('%j stays Markdown, because it has %s', (text, foreign) => {
	expect(open(text)).toEqual({ foreign });
});

test.each([
	['Two paragraphs.\n\nAnd a second one.', 'Two paragraphs.'],
	['Two paragraphs.\n\nAnd a second one.', 'And a second one.'],
	['A line that somebody\nwrapped by hand', 'by hand'],
	['## Before\n\n### After', 'After'],
	['One\n===\n\nTwo', 'Two'],
	['* one\n* two\n\n1. Ring\n2. Wait', 'Ring'],
	['- one\n  - nested\n    - deeper\n- two', 'deeper'],
	['Bring **two** ladders and _one_ key', 'ladders'],
	['Bring **two** ladders and _one_ key', 'two'],
	['Ask [the desk](https://example.com/desk "The desk") before nine.', 'before nine.'],
	['Ask [the desk](https://example.com/desk "The desk") before nine.', 'the desk'],
	['5 \\* 3 = 15 &copy; and 漢字 🔧 **太字**', '漢字']
])(
	'a caret in the text %j around %j has its place in Markdown, and goes back to it',
	(text, words) => {
		const { doc } = open(text);
		let [from, to] = [-1, -1];
		doc?.descendants((node, pos) => {
			const at = node.isTextblock ? node.textContent.indexOf(words) : -1;
			if (at !== -1) [from, to] = [pos + 1 + at, pos + 1 + at + words.length];
		});
		const [start, end] = [offsetIn(text, doc!, from), offsetIn(text, doc!, to)];
		expect(text.slice(start, end)).toBe(words);
		expect([posIn(text, doc!, start), posIn(text, doc!, end)]).toEqual([from, to]);
	}
);

test.each([
	['One\n\n## |Two', 'Two'],
	['One\n\n|## Two', 'Two'],
	['One.\n\n|\n\nTwo.', 'Two.'],
	['One\n\n- |Two', 'Two'],
	['See [the desk](https://ex|ample.com) now.', 'now.'],
	['Bring **|two** ladders', 'two ladders'],
	['Bring **two*|* ladders', ' ladders'],
	['One **two**.|', '']
])('a caret in the Markdown %j stands before %j in the formatted text', (marked, words) => {
	const text = marked.replace('|', '');
	const { doc } = open(text);
	const $pos = doc!.resolve(posIn(text, doc!, marked.indexOf('|')));
	expect($pos.parent.textContent.slice($pos.parentOffset)).toBe(words);
});

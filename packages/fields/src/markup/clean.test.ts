import { describe, expect, test } from 'vitest';
import { clean, wordsIn, type Part } from './clean.ts';

const drawn = (parts: readonly Part[]): string =>
	parts
		.map((part) => {
			if (typeof part === 'string') return part;
			const { tag, href, parts } = part;
			if (parts.length === 0) return `<${tag}/>`;
			return `<${tag}${href === undefined ? '' : ` ${href}`}>${drawn(parts)}</${tag}>`;
		})
		.join('');
const read = (markup: string) => drawn(clean(markup, 'whole').parts);

test.each([
	['<p>one<p>two', '<p>one</p><p>two</p>'],
	[
		'<p>one<ul><li>a<li>b<ul><li>c</ul><li>d</ul>two',
		'<p>one</p><ul><li>a</li><li>b<ul><li>c</li></ul></li><li>d</li></ul>two'
	],
	[
		'<dl><dt>Size<dd>Large<dt>Colour</dl>',
		'<div><div>Size</div><div>Large</div><div>Colour</div></div>'
	],
	[
		'<table><tr><td>a<table><tr><td>b</table>c<td>d<tr><td>e</table>f',
		'<div><div>a<div><div>b</div></div>c</div><div>d</div><div>e</div></div>f'
	],
	['<ul><li>a<ol><li>b</ol><li>c</ul>', '<ul><li>a<ol><li>b</li></ol></li><li>c</li></ul>'],
	[
		'<table><caption>a</caption><tr><th>b<th>c</table>',
		'<div><div>a</div><div>b</div><div>c</div></div>'
	],
	['<ul><li>a</b></ul></p>b', '<ul><li>a</li></ul><p/>b'],
	['<h3>a</h2>b<h5>c</h5><h6>d</h6>', '<h3>a</h3>b<h4>c</h4><h4>d</h4>'],
	[
		'<a href=https://a.example>a<a href=https://b.example>b',
		'<a https://a.example/>a</a><a https://b.example/>b</a>'
	],
	['<b>a<i>b</b>c', '<b>a<i>b</i></b>c'],
	['<b>a<b>b</b>c</b>d', '<b>abc</b>d'],
	['one</br>two<br/>three<hr>', 'one<br/>two<br/>three<hr/>'],
	['<P>one<BR>two<SCRIPT>x</SCRIPT><p>3<sup>3</sup>', '<p>one<br/>two</p><p>3<sup>3</sup></p>'],
	['<pre>\n a\n  b</pre>', '<pre> a\n  b</pre>']
])('tags that nobody closed or that cross end where a browser ends them: %s', (markup, left) => {
	expect(read(markup)).toBe(left);
});

test.each([
	['a<!-- <b> -- > -->b<!-->c<!x>d<?php echo 1 ?>e', 'abcde'],
	['a<script>"</b>" < 1 </script>b<style>p > a {}</STYLE>c', 'abc'],
	['a<svg><svg></svg>b</svg>c<video src=x />d', 'acd'],
	['a<p title="x > y" class=it\'s id="b"">b', 'a<p>b</p>'],
	['3 < 4 <3 <', '3 < 4 <3 <'],
	['a<!-- b --!>c', 'ac'],
	['a<!-- b', 'a'],
	['a<script>b</scripts>c</script>d', 'ad'],
	['a<title>-</title>b<iframe>-</iframe>c<noframes>-</noframes>d', 'abcd'],
	['a<math>-</math>b<audio>-</audio>c<canvas>-</canvas>d', 'abcd'],
	[
		'<A TITLE=x HREF=https://a.example href="https://b.example">a</A>',
		'<a https://a.example/>a</a>'
	],
	['a<textarea>b', 'a'],
	['a<b class="c', 'a']
])('text stays, and what stands inside a tag or a comment goes: %s', (markup, left) => {
	expect(read(markup)).toBe(left);
});

test.each([
	['<p>a<svg><path></p>b', '<p>a</p>b'],
	['a<svg><g>-<div>b', 'a<div>b</div>'],
	['a<math><mi>-<div>b', 'a<div>b</div>'],
	['<div>a<video src=x>-</div>b', '<div>a</div>b'],
	['<table><tr><td><select><option>-</td><td>a</table>b', '<div><div/><div>a</div></div>b'],
	['a<button>b<p>c', 'ab<p>c</p>'],
	['<p>a<noscript><p>-</p></noscript>b<template></p>-</template>c</p>', '<p>abc</p>']
])('what a page leaves out ends with the tag around it: %s', (markup, left) => {
	expect(read(markup)).toBe(left);
});

test('each block of a deep text has a line of its own', () => {
	expect(wordsIn(clean('<div>a'.repeat(150), 'whole').parts)).toBe('a '.repeat(150).trim());
	const { parts, isCut } = clean(`${'<div>'.repeat(20_000)}a`, 'whole');
	expect([wordsIn(parts), isCut]).toEqual(['a', false]);
});

test.each([
	['Caf&eacute; &amp; Tea &ndash; 5&nbsp;&euro;', 'Café & Tea – 5\u00a0€'],
	['&#8364; &#x20AC; &#150; &#146;', '€ € – ’'],
	['&lt;b&gt; AT&T &copy 2020 &nothing; &', '<b> AT&T © 2020 &nothing; &'],
	[
		'<a href="https://e.example/?a=1&amp;b=2&copy=3">x</a>',
		'<a https://e.example/?a=1&b=2&copy=3>x</a>'
	]
])('a name or a number stands for its character: %s', (markup, left) => {
	expect(read(markup)).toBe(left);
});

test('a link of more than 2,000 characters keeps its words alone', () => {
	const link = (length: number) => `<a href="${'https://e.example/'.padEnd(length, 'x')}">x</a>`;
	expect(read(link(2000))).toMatch(/^<a https/);
	expect(read(link(2001))).toBe('x');
});

test('a list reads the start of a text, and the page its first 5,000 tags', () => {
	expect(clean('word '.repeat(2000), 'start')).toEqual({
		parts: ['word '.repeat(400)],
		isCut: true
	});
	expect(clean('&amp;'.repeat(2001), 'start')).toEqual({ parts: ['&'.repeat(2000)], isCut: true });
	expect(clean('&nbsp;'.repeat(9000), 'start').isCut).toBe(true);
	expect(clean(`<div>${'\n '.repeat(900)}<p>${'\n '.repeat(900)}<p>a`, 'start').isCut).toBe(false);
	expect(clean('<br>'.repeat(5000), 'whole').isCut).toBe(false);
	const { parts, isCut } = clean('a<br>'.repeat(9000), 'whole');
	expect(isCut).toBe(true);
	expect(wordsIn(parts)).toMatch(
		/^a a .* a The rest of this text has too many tags to show here\.$/
	);
});

const LONG = 200_000;
const filled = (text: string) => text.repeat(Math.ceil(LONG / text.length)).slice(0, LONG);
const bold = (count: number) => Array.from({ length: count }, (_, at) => `<b a=${at}>`).join('');

describe('200,000 characters take less than 5 seconds', () => {
	test.each([
		'<',
		'<!',
		'<!-',
		'<!-->',
		'<!--',
		'</',
		'<a',
		'<a ',
		'<a b="',
		'<a b=\'c"',
		'<a href=https://e.example/>',
		'<b>',
		'<b></i>',
		'<p>x',
		'<li><ul>',
		'<table><td>',
		'<template>',
		'<svg></p>',
		'<script>',
		'<script></script',
		'<textarea></textarea>',
		'&',
		'&#1;',
		'&amp;',
		'&amp',
		' ',
		'a ='
	])('of %s', (text) => void clean(filled(text), 'whole'), 5000);

	test.each([
		['tags opened again beside a table', `<table><p>${bold(9000)}</p>${'<p>x'.repeat(25_000)}`],
		['tags in a template', `<template><p>${bold(9000)}</p>${'<p>x'.repeat(25_000)}`],
		['spaces in a tag', `<b${' '.repeat(LONG)}`],
		[
			'accents in the host of a link',
			`<a href="https://a${'\u0316\u0301'.repeat(LONG / 2)}/">x</a>`
		]
	])('of %s', (_, text) => void clean(text, 'whole'), 5000);

	test('in each of 50 cells of a list', () => {
		for (let row = 0; row < 50; row += 1) clean(filled('&#1;'), 'start');
	}, 5000);
});

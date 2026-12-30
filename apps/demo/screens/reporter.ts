import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { FullResult, Reporter, Suite, TestCase } from '@playwright/test/reporter';
import { canvas, type Row } from './canvas.ts';

const TEMPLATE = join(import.meta.dirname, 'canvas.html');
const PAGE = join(import.meta.dirname, '../../../scratch/screens/screens.html');

const picturesOf = ({ results }: TestCase) =>
	Object.fromEntries(
		(results.at(-1)?.attachments ?? []).map(({ name, contentType, body }) => [
			name,
			`data:${contentType};base64,${body?.toString('base64')}`
		])
	);

const rowsOf = (tests: readonly TestCase[]) =>
	[...Map.groupBy(tests, ({ parent }) => parent.title)].map(([title, inRow]) => ({
		title,
		screens: [...Map.groupBy(inRow, ({ title }) => title)].map(([title, sizes]) => ({
			title,
			pictures: Object.fromEntries(
				sizes.map((test) => [test.parent.parent?.title, picturesOf(test)])
			)
		}))
	})) as readonly Row[];

export default class ScreensReporter implements Reporter {
	#tests: readonly TestCase[] = [];

	onBegin(_: unknown, suite: Suite) {
		this.#tests = suite.allTests();
	}

	onEnd({ status }: FullResult) {
		if (status !== 'passed') return;
		const rows = JSON.stringify(rowsOf(this.#tests)).replaceAll('<', '\\u003c');
		const html = readFileSync(TEMPLATE, 'utf8').replace(
			'</body>',
			() => `<script>(${canvas})(${rows})</script></body>`
		);
		mkdirSync(dirname(PAGE), { recursive: true });
		writeFileSync(PAGE, html);
		const [seconds, size] = [performance.now() / 1000, Buffer.byteLength(html) / 1e6];
		console.log(`${PAGE}\n${size.toFixed(1)} MB in ${Math.round(seconds)} s`);
	}
}

import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { cell } from '#repo/core';
import { Parts } from './Parts.ts';
import { PartsReport } from './report.ts';

const COUNTED_IN = '600 millis';
const HEADS = ['Name', 'Made in', 'Price in €', 'Pieces per pack'];

const lineOf = (cells: ReadonlyArray<Parameters<typeof cell>[0]>) =>
	`${cells.map((each) => cell(each)).join(',')}\r\n`;

export const PartsReportLive = PartsReport.toLayer(
	Effect.succeed((_, run) =>
		Effect.gen(function* () {
			const total = yield* run.step('count', Schema.Int, Stream.runCount(run.rows(Parts)));
			let read = 0;
			const lines = run.rows(Parts).pipe(
				Stream.tap(() => Effect.sleep(COUNTED_IN)),
				Stream.tap(() => run.progress((read += 1), total)),
				Stream.map(({ name, madeIn, price, sizes = [] }) =>
					lineOf([name, madeIn, price, sizes.map(({ pack }) => pack).join(', ')])
				)
			);
			return {
				name: 'parts.csv',
				type: 'text/csv',
				content: Stream.encodeText(Stream.concat(Stream.succeed(lineOf(HEADS)), lines))
			};
		})
	)
);

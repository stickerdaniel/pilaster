import * as Schema from 'effect/Schema';
import { Component, Mount } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import type { FileSetup } from '#repo/core/internal';
import { Miss, TileShape } from './picture.ts';
import { Cut, Shot } from './uploads.ts';

export const Cuts = Schema.NullOr(
	Schema.Struct({ shape: TileShape, leastWidth: Schema.UndefinedOr(Schema.Finite) })
);
type Cuts = typeof Cuts.Type;

export const cutsOf = ({ shape, leastWidth }: Partial<FileSetup> = {}): Cuts =>
	shape ? { shape, leastWidth } : null;

export const cutText = ({ shape }: NonNullable<Cuts>) => `Cut to ${shape.width}:${shape.height}`;

export const Asked = Schema.NullOr(
	Schema.Struct({ turn: Schema.Int, files: Schema.Array(Schema.instanceOf(File)), cut: Cut })
);
type Asked = typeof Asked.Type;

export const askFor = (before: Asked, files: readonly File[], cut?: Cut): NonNullable<Asked> => ({
	turn: (before?.turn ?? 0) + 1,
	files,
	cut
});

export const Answer = Schema.Struct({
	shots: Schema.Array(Shot),
	refused: Schema.Array(Schema.Struct({ file: Schema.instanceOf(File), reason: Schema.String })),
	over: Schema.Boolean
});
type Answer = typeof Answer.Type;

export const endsAsking = ({ shots, refused, over }: Answer) =>
	refused.length > 0 || (shots.length === 0 && !over);

const LOST = 'The connection was lost. Choose the picture again.';

const CutPictures = Component.lazy('CutPictures', () =>
	import('./cut/cut-pictures.ts').then(({ CutPictures }) => CutPictures)
);

export const askForParts = <Msg>(
	h: Html.H<Msg>,
	asked: Asked,
	{ cuts, most }: { readonly cuts: Cuts; readonly most: number },
	told: (answer: Answer) => Msg
) =>
	asked &&
	cuts &&
	CutPictures(h, {
		key: `cut ${asked.turn}`,
		props: { ...cuts, files: asked.files, cut: asked.cut, most },
		onEmit: {
			Took: ({ shots, refused }) => told({ shots, refused, over: false }),
			Closed: () => told({ shots: [], refused: [], over: true })
		},
		fallback: ({ _tag }) => {
			const nothing = h.span.class('hidden');
			const refused = asked.files.map((file) => ({ file, reason: LOST }));
			return _tag === 'Failure'
				? nothing.onMount(Miss().pipe(Mount.map(() => told({ shots: [], refused, over: true }))))
				: nothing;
		}
	});

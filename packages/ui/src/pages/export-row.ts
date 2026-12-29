import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Button,
	CircleCheckIcon,
	CircleStopIcon,
	cn,
	Icon,
	Progress
} from '#repo/components/internal';
import { Exporting, isWorking } from './exporting.ts';
import { answerOfExport, shareOf, titleOfExport, type ExportKit } from './export-texts.ts';
import { ring } from './runs.ts';

const RowEvents = UiSchema.TaggedEnum({ Canceled: {}, Closed: {} });

export const exportRowOf = (kitOf: (resource: string) => ExportKit | undefined) =>
	Html.component({
		name: 'ExportRow',
		props: Schema.Struct({ exporting: Exporting }),
		model: Schema.Null,
		message: RowEvents,
		events: RowEvents,
		restore: false
	}).make({
		init: () => null,
		update: {
			Canceled: ($) => $.emit(RowEvents.Canceled()),
			Closed: ($) => $.emit(RowEvents.Closed())
		},
		view: (h) => {
			const { exporting } = h.props;
			const { done, total, stands } = exporting;
			const kit = kitOf(exporting.resource);
			const title = titleOfExport(exporting, kit);
			const working = isWorking(exporting);
			const answer = answerOfExport(exporting, kit);
			const icon = stands._tag === 'Saved' ? CircleCheckIcon : CircleStopIcon;
			const colors = { Working: '', Saved: 'text-success', Canceled: '', Stopped: 'text-warning' };
			const place = working ? 'top-4 max-md:top-5' : 'top-3.5 max-md:top-4.5';
			const text = working ? 'Cancel' : 'Close';
			return h.div
				.attr('data-slot', 'export')
				.class('relative border-b py-3 pr-4 pl-10.5 text-sm last:border-b-0')
				.children(
					working
						? ring(h, shareOf(exporting) ?? 0, cn('absolute left-4 size-4', place))
						: Icon(h, icon, cn('absolute left-4 size-4', place, colors[stands._tag])),
					h.div
						.key('head')
						.class('-mt-1 mb-1.5 flex items-center justify-between gap-3')
						.children(
							h.h3.class('min-w-0 flex-1 font-medium wrap-anywhere').children(title),
							Button(h, {
								variant: 'outline',
								size: 'sm',
								class: 'max-md:h-10',
								onPress: working ? RowEvents.Canceled() : RowEvents.Closed()
							})
								.key('end')
								.attr('aria-label', `${text}: ${title}`)
								.children(text)
						),
					working &&
						total !== null &&
						Progress(h, {
							label: title,
							value: Math.min(done, total),
							max: Math.max(total, 1),
							text: answer
						}),
					h.p
						.key('answer')
						.class(working ? 'mt-1.5 tabular-nums' : 'text-pretty text-muted-foreground')
						.children(answer),
					working &&
						h.p
							.class('mt-1.5 text-pretty text-muted-foreground')
							.children('You can leave this page. The file is saved when it is ready.')
				);
		}
	});

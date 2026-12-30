import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import { Query } from 'effect/ui';
import { LinkPage } from '#repo/core/internal';
import { LateCalls, PanelUnread } from './panel-queries.ts';

const RETRY = '2 seconds';

export class ReadLinkPast extends Query.Service<ReadLinkPast>()('ui/ReadLinkPast', {
	args: { resource: Schema.String, id: Schema.String, after: Schema.NullOr(Schema.String) },
	success: LinkPage,
	error: PanelUnread,
	staleTime: 0,
	refetchInterval: (result) => (AsyncResult.isFailure(result) ? RETRY : undefined)
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			LateCalls,
			({ linkPast, whileSignedIn }) =>
				(asked) =>
					linkPast
						? Effect.mapError(whileSignedIn(linkPast(asked)), () => new PanelUnread())
						: Effect.succeed({ entries: [], next: null })
		)
	);
}

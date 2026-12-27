import type * as Layer from 'effect/Layer';
import type { Component, View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import type { IconData } from '#repo/components/internal';
import type { AnyPanel, AnyResource, FieldOf, RecordOf } from '#repo/core/internal';
import type { queriesOf } from '../resource/resource-queries.ts';
import type { PageEvents } from './kit.ts';
import type { ListProps } from './list-page.ts';
import type { RecordProps } from './record-page.ts';

interface ShownCell<R extends AnyResource, Field extends FieldOf<R['schema']>> {
	readonly value: RecordOf<R['schema']>[Field & keyof RecordOf<R['schema']>];
	readonly label: string | undefined;
	readonly record: RecordOf<R['schema']>;
	readonly now: number;
}

type Cells<R extends AnyResource> = {
	readonly [Field in FieldOf<R['schema']>]?: <Msg>(
		h: Html.H<Msg>,
		shown: ShownCell<R, Field>
	) => View.Content<Msg>;
};

type ReadsOf<R extends AnyResource> = Layer.Success<ReturnType<typeof queriesOf<R>>['layer']>;

type Page<Props, R extends AnyResource> = Component.Mountable<
	Props,
	typeof PageEvents.Type,
	ReadsOf<R>
>;

export interface ResourceViews<R extends AnyResource> {
	readonly icon?: IconData;
	readonly cells?: Cells<R>;
	readonly list?: Page<typeof ListProps.Type, R>;
	readonly record?: Page<typeof RecordProps.Type, R>;
}

type EachReads<R> = R extends AnyResource ? ReadsOf<R> : never;

type Shows<Props, Reads> =
	Component.Mountable<Props, never, Reads> | Component.Lazy<Props, never, Reads>;

export interface PageViews<Reads = unknown> {
	readonly icon?: IconData;
	readonly page: Shows<{ readonly person: string }, Reads> | Shows<Record<never, never>, Reads>;
}

type PagesIn<P extends AnyPanel> = {
	readonly [Page in P['pages'][number] as Page['pageName']]: PageViews<
		EachReads<P['resources'][number]>
	>;
};

export type ViewsOf<P extends AnyPanel> = PagesIn<P> & {
	readonly [R in P['resources'][number] as R['resourceName']]?: ResourceViews<R>;
};

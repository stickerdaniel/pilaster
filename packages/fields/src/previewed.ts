import type { Html } from 'effect/ui/html';

export const PREVIEW = 'related-preview';
const PREVIEWED = `[data-preview-card-trigger=${PREVIEW}]`;

type Name<Msg> = ReturnType<Html.H<Msg>['span']['class']>;

export const previewed = <Msg>(name: Name<Msg>, resource: string | undefined, id: string) =>
	resource === undefined
		? name
		: name.attrs({ 'data-preview': `${resource}/${id}`, 'data-preview-card-trigger': PREVIEW });

const nameIn = (target: Element) =>
	target.closest<HTMLElement>(PREVIEWED) ??
	target.closest('a')?.querySelector<HTMLElement>(PREVIEWED);

export const nameAt = (target: EventTarget | null) =>
	(target instanceof Element && nameIn(target)) || undefined;

export const relatedBy = ({ dataset, textContent }: HTMLElement) => {
	const [resource = '', ...rest] = (dataset['preview'] ?? '').split('/');
	const id = rest.join('/');
	return { resource, id, name: textContent === id ? '' : textContent };
};

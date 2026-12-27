import { declare, refuse, repeatedIn } from './declare.ts';
import type { Right } from './right.ts';
import { wordsOf } from './words.ts';

export interface AnyPage {
	readonly kind: 'Page';
	readonly pageName: string;
	readonly title: string;
	readonly group: string | undefined;
	readonly right: Right | undefined;
}

export interface PageClass<Name extends string> extends AnyPage {
	new (_: never): object;
	readonly pageName: Name;
}

export const Page = <const Name extends string>(
	pageName: Name,
	options: {
		readonly title?: string;
		readonly group?: string;
		readonly right?: Right;
	} = {}
): PageClass<Name> =>
	declare({
		kind: 'Page' as const,
		pageName,
		title: options.title ?? wordsOf(pageName),
		group: options.group,
		right: options.right
	});

export const checkPages = (panelName: string, pages: readonly AnyPage[]) => {
	if (pages.some(({ kind }) => kind !== 'Page'))
		refuse(
			`A page of ${panelName} is no page. A spread copies nothing from a class, so declare it with Admin.Page.`
		);
	const twice = repeatedIn(pages.map(({ pageName }) => pageName));
	if (twice) refuse(`Two pages are named ${twice}`);
};

import { refuse, repeatedIn } from './declare.ts';
import type { RecordOf } from './record.ts';
import { readSeen } from './seen.ts';

export interface Link<S> {
	readonly title: string;
	readonly href: string | { href(record: RecordOf<S>): string }['href'];
}

export interface Target {
	readonly title: string;
	readonly href: string;
	readonly opens: 'here' | 'newTab' | 'mail';
}

interface WithLinks {
	readonly links: ReadonlyArray<Link<never>>;
}

const PANEL = 'https://panel.invalid';
const LEAVING = ['https:', 'http:', 'mailto:'];

export const targetOf = (title: string, address: string): Target | undefined => {
	if (!URL.canParse(address, PANEL)) return undefined;
	const { href, origin, protocol, pathname, search, hash } = new URL(address, PANEL);
	if (origin === PANEL)
		return address.startsWith('/') && !pathname.startsWith('//')
			? { title, href: `${pathname}${search}${hash}`, opens: 'here' }
			: undefined;
	return LEAVING.includes(protocol)
		? { title, href, opens: protocol === 'mailto:' ? 'mail' : 'newTab' }
		: undefined;
};

export const linksOf = ({ links }: WithLinks): readonly Target[] =>
	links.flatMap(({ title, href }) =>
		typeof href === 'string' ? (targetOf(title, href) ?? []) : []
	);

export const hasRecordLinks = ({ links }: WithLinks) =>
	links.some(({ href }) => typeof href === 'function');

export const linksOn = (
	{ links }: WithLinks,
	record: object,
	isHidden: (field: string) => boolean
): readonly Target[] =>
	links.flatMap(({ title, href }) => {
		if (typeof href === 'string') return [];
		const target = readSeen(record, isHidden, (seen) => targetOf(title, href(seen)));
		return target ? [target] : [];
	});

export const checkLinks = (resourceName: string, { links }: WithLinks) => {
	const twice = repeatedIn(links.map(({ title }) => title));
	if (twice) refuse(`Two links of ${resourceName} are named ${twice}`);
	for (const { title, href } of links)
		if (typeof href === 'string' && !targetOf(title, href))
			refuse(
				`The link ${title} of ${resourceName} leads to ${href}. An address starts with https:, http:, mailto: or a slash`
			);
};

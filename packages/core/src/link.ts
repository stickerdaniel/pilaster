import { refuse, repeatedIn } from './declare.ts';
import type { RecordOf } from './record.ts';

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

const targetOf = (title: string, address: string): Target | undefined => {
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
		let lacks = false;
		const seen = new Proxy(record, {
			get: (from, field) => {
				if (typeof field !== 'string' || !isHidden(field)) return Reflect.get(from, field);
				lacks = true;
				return undefined;
			}
		});
		try {
			const target = targetOf(title, href(seen as never));
			return lacks || !target ? [] : [target];
		} catch (failure) {
			if (!lacks) throw failure;
			return [];
		}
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

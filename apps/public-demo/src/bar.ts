const app = document.getElementById('app');
const features = document.getElementById('features');
const code = document.getElementById('code');

const shopNow = () => app?.querySelector('main') ?? undefined;

const appears = <Found>(find: () => Found | undefined) =>
	new Promise<Found>((found) => {
		const look = () => {
			const one = find();
			if (one === undefined) return;
			observer.disconnect();
			found(one);
		};
		const observer = new MutationObserver(look);
		observer.observe(document.body, { childList: true, subtree: true });
		look();
	});

const follow = (href: string) => {
	const link = Object.assign(document.createElement('a'), { href });
	document.body.append(link);
	link.click();
	link.remove();
};

const headingOf = (level: 'h1' | 'h2', start: string) =>
	[...(app?.querySelectorAll(level) ?? [])].find(({ textContent }) =>
		textContent.startsWith(start)
	);

const show = async (record: string, start: string) => {
	const heading = await appears(() => headingOf('h1', record) && headingOf('h2', start));
	if (heading.getBoundingClientRect().top > innerHeight * 0.7) heading.scrollIntoView();
};

const open = async ({ href, dataset }: HTMLAnchorElement) => {
	const { person = '', record = '', heading } = dataset;
	const before = shopNow();
	const { goOnAs } = await import('./visitor.ts');
	const isOther = goOnAs(person);
	await appears(() => (isOther && shopNow() === before ? undefined : shopNow()));
	follow(href);
	if (heading !== undefined) await show(record, heading);
};

features?.addEventListener('click', (event) => {
	const link = event.target instanceof Element && event.target.closest('a');
	if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
	features.hidePopover();
	if (link.dataset['person'] === undefined) return;
	event.preventDefault();
	open(link).catch(() => location.assign(link.href));
});

code?.addEventListener('beforetoggle', () => {
	const pages = [...code.querySelectorAll<HTMLElement>('[data-page]')];
	const here =
		pages.find(({ dataset: { page = '' } }) => location.pathname.startsWith(page)) ?? pages.at(-1);
	for (const page of pages) page.hidden = page !== here;
});

const forget = () => {
	for (const key of Object.keys(localStorage))
		if (key.startsWith('admin/')) localStorage.removeItem(key);
};

document.getElementById('start-over')?.addEventListener('click', () => {
	addEventListener('pagehide', forget);
	location.assign(import.meta.env.BASE_URL);
});

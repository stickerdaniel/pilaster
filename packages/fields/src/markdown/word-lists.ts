const levelOf = (line: Element) =>
	Number(/mso-list:\s*l\d+ level(\d+)/.exec(line.getAttribute('style') ?? '')?.[1] ?? 0);

const markerOf = (line: Element) =>
	[...line.querySelectorAll('span')].find((part) =>
		/mso-list:\s*Ignore/i.test(part.getAttribute('style') ?? '')
	);

export const wordLists = (html: string) => {
	if (!html.includes('mso-list')) return html;
	const page = new DOMParser().parseFromString(html, 'text/html');
	const around: HTMLElement[] = [];
	for (const line of page.querySelectorAll('p, h1, h2, h3, h4, h5, h6')) {
		const level = line.localName === 'p' ? levelOf(line) : 0;
		const marker = markerOf(line);
		const tag = /^\s*\(?\w+[.)]/.test(marker?.textContent ?? '') ? 'ol' : 'ul';
		if (around.length > level) around.length = level;
		if (around.length === level && around.at(-1)?.localName !== tag) around.pop();
		while (around.length < level) {
			const list = page.createElement(tag);
			const outer = around.at(-1);
			if (outer)
				(outer.lastElementChild ?? outer.appendChild(page.createElement('li'))).append(list);
			else line.before(list);
			around.push(list);
		}
		if (level === 0) continue;
		marker?.remove();
		const item = page.createElement('li');
		around.at(-1)?.append(item);
		item.append(line);
	}
	return page.body.innerHTML;
};

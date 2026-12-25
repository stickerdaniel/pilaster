import type { Run } from './compare.ts';
import { countsIn, headlineOf, tablesOf, type Table } from './tables.ts';

const STYLE = `
:root {
	color-scheme: light dark;
	--background: oklch(1 0 0);
	--foreground: oklch(0.141 0.005 285.823);
	--secondary: oklch(0.967 0.001 286.375);
	--secondary-foreground: oklch(0.21 0.006 285.885);
	--muted: oklch(0.967 0.001 286.375);
	--muted-foreground: oklch(0.54 0.016 285.938);
	--destructive: oklch(0.577 0.245 27.325);
	--warning: oklch(0.554 0.135 66.442);
	--border: oklch(0.92 0.004 286.32);
	--destructive-text: color-mix(in oklab, var(--destructive) 85%, black);
	--warning-text: color-mix(in oklab, var(--warning) 85%, black);
	--tint: 10%;
}
@media (prefers-color-scheme: dark) {
	:root {
		--background: oklch(0.141 0.005 285.823);
		--foreground: oklch(0.985 0 0);
		--secondary: oklch(0.274 0.006 286.033);
		--secondary-foreground: oklch(0.985 0 0);
		--muted: oklch(0.274 0.006 286.033);
		--muted-foreground: oklch(0.705 0.015 286.067);
		--destructive: oklch(0.704 0.191 22.216);
		--warning: oklch(0.795 0.184 86.047);
		--border: oklch(1 0 0 / 10%);
		--destructive-text: var(--destructive);
		--warning-text: var(--warning);
		--tint: 20%;
	}
}
* { box-sizing: border-box; margin: 0; }
body {
	background: var(--background);
	color: var(--foreground);
	font: 14px/20px 'Geist', ui-sans-serif, system-ui, sans-serif;
	-webkit-text-size-adjust: 100%;
}
main { display: grid; gap: 40px; max-width: 1440px; margin: 0 auto; padding: 32px; }
main > * { min-width: 0; }
header, section { display: grid; gap: 16px; }
h1 { font-size: 24px; line-height: 32px; font-weight: 700; letter-spacing: -0.025em; }
h2 { font-size: 18px; line-height: 28px; font-weight: 600; }
h2 span { margin-left: 4px; font-size: 14px; font-weight: 400; color: var(--muted-foreground); }
.headline { font-size: 16px; line-height: 24px; text-wrap: pretty; }
.about { color: var(--muted-foreground); text-wrap: pretty; }
dl { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 12px; }
dl div { display: flex; flex-direction: column-reverse; justify-content: flex-end; border: 1px solid var(--border); border-radius: 8px; padding: 12px; }
dt { color: var(--muted-foreground); }
dd { font-size: 24px; line-height: 32px; font-weight: 600; font-variant-numeric: tabular-nums; }
dd.opens { color: var(--destructive-text); }
dd.closes { color: var(--warning-text); }
.frame { border: 1px solid var(--border); border-radius: 8px; overflow-x: auto; }
table { width: 100%; border-collapse: collapse; }
thead { background: var(--muted); }
th { height: 40px; padding: 0 8px; font-weight: 500; text-align: left; white-space: nowrap; }
td { padding: 10px 8px; vertical-align: top; white-space: pre-line; overflow-wrap: break-word; }
tbody tr { border-top: 1px solid var(--border); }
.badges { display: flex; flex-wrap: wrap; gap: 4px; }
.badge { display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border-radius: 26px; background: var(--secondary); color: var(--secondary-foreground); font-size: 12px; font-weight: 500; white-space: nowrap; }
.badge.opens { background: color-mix(in oklab, var(--destructive) var(--tint), transparent); color: var(--destructive-text); }
.badge.closes { background: color-mix(in oklab, var(--warning) var(--tint), transparent); color: var(--warning-text); }
@media (max-width: 1023px) {
	main { gap: 32px; padding: 24px 16px; }
	dl { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	dl div:first-child { grid-column: 1 / -1; }
	table, tbody, tr, td { display: block; }
	thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
	tr { padding: 12px; }
	tbody tr:first-child { border-top: 0; }
	td { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 12px; padding: 3px 0; overflow-wrap: anywhere; }
	td.none { display: none; }
	td::before { content: attr(data-label); color: var(--muted-foreground); white-space: normal; }
}
@media (min-width: 640px) and (max-width: 1023px) { dl { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
`;

const ESCAPES: Readonly<Record<string, string>> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;'
};

const escaped = (text: string) => text.replace(/[&<>"]/g, (letter) => ESCAPES[letter] ?? letter);

const section = ({ title, about, columns, rows, count }: Table) => {
	const heads = columns.map((column) => `<th scope="col">${escaped(column)}</th>`).join('');
	const body = rows.map((row) => {
		const cells = row.map((cell, column) => {
			const content =
				typeof cell === 'string'
					? `<span>${escaped(cell)}</span>`
					: `<span class="badges">${cell
							.map(({ text, tone }) => `<span class="badge ${tone}">${escaped(text)}</span>`)
							.join('')}</span>`;
			const none = cell === '-' ? ' class="none"' : '';
			return `<td${none} data-label="${escaped(columns[column] ?? '')}">${content}</td>`;
		});
		return `<tr>${cells.join('')}</tr>`;
	});
	return `<section>
<div><h2>${escaped(title)}&nbsp;<span>${count}</span></h2><p class="about">${escaped(about)}</p></div>
<div class="frame"><table><thead><tr>${heads}</tr></thead><tbody>
${body.join('\n')}
</tbody></table></div>
</section>`;
};

export const htmlReport = (run: Run) => {
	const { main, coverage } = countsIn(run);
	const counts = main.map(
		({ title, count, tone }) =>
			`<div><dt>${title}</dt><dd${count > 0 ? ` class="${tone}"` : ''}>${count}</dd></div>`
	);
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Comparison of two admins</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<header>
<h1>Comparison of two admins</h1>
<p class="headline">${escaped(headlineOf(run))}</p>
<dl>${counts.join('')}</dl>
<p class="about">${escaped(coverage.join('. '))}.</p>
</header>
${tablesOf(run).map(section).join('\n')}
</main>
</body>
</html>
`;
};

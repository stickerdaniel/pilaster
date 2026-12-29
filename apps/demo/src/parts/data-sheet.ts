const LINES = [
	['F2', 24, 780, 'Radiator valve'],
	['F1', 12, 752, 'Data sheet, for the rooms of this house'],
	['F2', 12, 700, 'Connection'],
	['F1', 12, 700, '1/2 inch, angled'],
	['F2', 12, 676, 'Pressure'],
	['F1', 12, 676, 'up to 10 bar'],
	['F2', 12, 652, 'Water'],
	['F1', 12, 652, 'up to 120 degrees'],
	['F2', 12, 628, 'Head'],
	['F1', 12, 628, 'M30 x 1.5'],
	['F2', 12, 604, 'Weight'],
	['F1', 12, 604, '290 g'],
	['F1', 12, 540, 'Close the valve and let the water off before you change it.']
] as const;

const BESIDE = 200;
const LEFT = 72;

const page = LINES.map(([font, size, y, text], at) => {
	const isBeside = LINES[at - 1]?.[2] === y;
	return `BT /${font} ${size} Tf ${isBeside ? BESIDE : LEFT} ${y} Td (${text}) Tj ET`;
}).join('\n');

const OBJECTS = [
	'<< /Type /Catalog /Pages 2 0 R >>',
	'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
	'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>',
	`<< /Length ${page.length} >>\nstream\n${page}\nendstream`,
	'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
	'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'
];

const written = () => {
	let text = '%PDF-1.4\n';
	const places = OBJECTS.map((object, at) => {
		const place = String(text.length).padStart(10, '0');
		text += `${at + 1} 0 obj\n${object}\nendobj\n`;
		return `${place} 00000 n \n`;
	});
	const [count, start] = [OBJECTS.length + 1, text.length];
	return `${text}xref\n0 ${count}\n0000000000 65535 f \n${places.join('')}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
};

export const dataSheet = new TextEncoder().encode(written());

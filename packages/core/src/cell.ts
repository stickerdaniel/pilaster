const SIGNS = /^['\0]*[=+\-@\t\r\n＝＋－＠]/;
const PHONE = /^\+[\d ()]+$/;

export const cell = (value: string | number | boolean | null | undefined) => {
	const text = String(value ?? '');
	const isGuarded = typeof value === 'string' && SIGNS.test(text) && !PHONE.test(text);
	return `"${(isGuarded ? `'${text}` : text).replaceAll('"', '""')}"`;
};

export const unguarded = (text: string) =>
	text.startsWith("'") && SIGNS.test(text) ? text.slice(1) : text;

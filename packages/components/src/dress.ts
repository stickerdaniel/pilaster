export const dressIn = (looks: string) => {
	let sheet: CSSStyleSheet | undefined;
	return ({ adoptedStyleSheets }: Document) => {
		if (sheet && adoptedStyleSheets.includes(sheet)) return;
		sheet = new CSSStyleSheet();
		sheet.replaceSync(looks);
		adoptedStyleSheets.push(sheet);
	};
};

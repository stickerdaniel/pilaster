import ts from 'typescript';

const KNOWN = ['className', 'data-slot'] as const;

const PLACEHOLDER = /(^| )cn-[a-z-]+(?= |$)/g;

const textOf = (node: ts.StringLiteralLike) =>
	ts.isTaggedTemplateExpression(node.parent) ? node.getText().slice(1, -1) : node.text;

const textsIn = (node: ts.Node): readonly string[] => {
	if (ts.isStringLiteralLike(node)) return [textOf(node).replaceAll(PLACEHOLDER, '').trim()];
	const found: string[] = [];
	ts.forEachChild(node, (child) => void found.push(...textsIn(child)));
	return found;
};

const nameOf = (tag: string) => {
	const last = tag.split('.').at(-1) ?? tag;
	return last[0]?.toLowerCase() + last.slice(1);
};

const variantsOf = (name: string, [base, options]: ts.NodeArray<ts.Expression>) => {
	const found: Array<readonly [string, string]> = base
		? [[`${name}.base`, textsIn(base).join(' ')]]
		: [];
	const walk = (node: ts.Node, trail: readonly string[]) => {
		if (!ts.isObjectLiteralExpression(node)) {
			if (ts.isStringLiteralLike(node) && trail[0] === 'variants')
				found.push([[name, ...trail.slice(1)].join('.'), node.text]);
			return;
		}
		for (const property of node.properties)
			if (ts.isPropertyAssignment(property))
				walk(property.initializer, [
					...trail,
					ts.isStringLiteral(property.name) ? property.name.text : property.name.getText()
				]);
	};
	if (options) walk(options, []);
	return found;
};

const namedIn = (node: ts.Node): ReadonlyArray<readonly [string, string]> => {
	if (!ts.isObjectLiteralExpression(node))
		return node.getChildren().flatMap((child) => namedIn(child));
	return node.properties
		.filter(ts.isPropertyAssignment)
		.map(({ name, initializer }) => [
			`classNames.${name.getText()}`,
			textsIn(initializer).join(' ')
		]);
};

export const classesOf = (source: string): ReadonlyMap<string, string> => {
	const file = ts.createSourceFile('part.tsx', source, ts.ScriptTarget.Latest, true);
	const found = new Map<string, string>();
	const walk = (node: ts.Node) => {
		if (
			ts.isVariableDeclaration(node) &&
			node.initializer &&
			ts.isCallExpression(node.initializer) &&
			node.initializer.expression.getText() === 'cva'
		)
			for (const [name, text] of variantsOf(node.name.getText(), node.initializer.arguments))
				found.set(name, text);
		if (ts.isJsxAttribute(node) && node.name.getText() === 'classNames' && node.initializer)
			for (const [name, classes] of namedIn(node.initializer)) found.set(name, classes);
		if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
			const [classes, slot] = KNOWN.map((name) => {
				const attribute = node.attributes.properties.find(
					(each) => ts.isJsxAttribute(each) && each.name.getText() === name
				);
				return attribute ? textsIn(attribute).join(' ') : '';
			});
			const name = slot || nameOf(node.tagName.getText());
			if (classes && !found.has(name)) found.set(name, classes);
		}
		ts.forEachChild(node, walk);
	};
	walk(file);
	return found;
};

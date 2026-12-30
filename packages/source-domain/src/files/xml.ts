import * as Effect from 'effect/Effect';
import * as Xml from 'effect/encoding/Xml';
import * as Stream from 'effect/Stream';

export const elementsIn = (text: string, name: string) =>
	Stream.make(text).pipe(
		Stream.pipeThroughChannel(Xml.decodeString()),
		Stream.pipeThroughChannel(Xml.elements([name])),
		Stream.runCollect
	);

export const within = (element: Xml.Element | undefined, name: string) =>
	(element?.children ?? []).filter(
		(child): child is Xml.Element => typeof child !== 'string' && child.name === name
	);

export const textIn = (element: Xml.Element | undefined, name: string) =>
	within(element, name)[0]?.children.join('') ?? '';

export const codeOf = (text: string) =>
	elementsIn(text, 'Error').pipe(
		Effect.map(([error]) => /^\w+$/.exec(textIn(error, 'Code'))?.[0]),
		Effect.orElseSucceed(() => undefined)
	);

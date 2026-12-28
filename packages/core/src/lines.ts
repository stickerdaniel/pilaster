import type * as Schema from 'effect/Schema';
import { present } from './ast.ts';

export interface Line {
	readonly code: string;
	readonly name: string;
	readonly needed: boolean;
	readonly searched: boolean;
	readonly autofill: string;
}

declare module 'effect/Schema' {
	namespace Annotations {
		interface Annotations {
			readonly lines?: readonly Line[] | undefined;
		}
	}
}

export const linesOf = ({ ast }: Schema.Constraint) => present(ast).annotations?.lines;

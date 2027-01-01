import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { WorkflowEngine } from 'effect/workflow';

const Engine = WorkflowEngine.WorkflowEngine;
const { of } = Engine;

const isGivenByRunner = (key: string) =>
	key.startsWith('effect/') || key === 'alchemy/Domain/InMemory/CurrentRun';

const asOnRunner = <R>(context: Context.Context<R>) =>
	Context.makeUnsafe<R>(new Map([...context.mapUnsafe].filter(([key]) => isGivenByRunner(key))));

Engine.of = (engine) =>
	of({
		...engine,
		register: (workflow, execute) =>
			engine.register(workflow, (...run) => Effect.updateContext(execute(...run), asOnRunner))
	});

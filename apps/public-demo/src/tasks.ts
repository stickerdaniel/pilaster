const TASKS_IN_A_ROW = 64;

let count = 0;

const postTask = (task: () => void) => {
	count += 1;
	if (count % TASKS_IN_A_ROW === 0) setTimeout(task, 0);
	else queueMicrotask(task);
};

if (!('scheduler' in globalThis)) Object.assign(globalThis, { scheduler: { postTask } });

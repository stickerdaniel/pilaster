import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { ROOT } from '../../../release/pack.ts';

const freePort = async () => {
	const server = createServer().listen(0, '127.0.0.1');
	await once(server, 'listening');
	const { port } = server.address() as AddressInfo;
	server.close();
	return port;
};

export const copyExample = (name: string, folder: string) =>
	cp(join(ROOT, 'examples', name), folder, {
		recursive: true,
		filter: (path) => !path.includes('node_modules')
	});

export const serve = async (project: string, ...options: readonly string[]) => {
	const [api, web] = [await freePort(), await freePort()];
	const env = { ...process.env, PORT: String(api) };
	const vite = join(
		createRequire(join(project, 'package.json')).resolve('vite/package.json'),
		'../bin/vite.js'
	);
	const started = [
		[...options, 'src/server.ts'],
		[vite, 'preview', '--host', '127.0.0.1', '--port', `${web}`]
	].map((args) => spawn('node', args, { cwd: project, env, stdio: 'ignore' }));
	const address = `http://127.0.0.1:${web}`;
	const answers = () =>
		fetch(`${address}/api/`).then(
			({ status }) => status < 500,
			() => false
		);
	const stop = () => started.forEach((each) => each.kill());
	await expect
		.poll(answers)
		.toBe(true)
		.catch((failure: unknown) => {
			stop();
			throw failure;
		});
	return { address, stop };
};

import { createServer } from 'node:http';
import * as NodeHttpServer from '@effect/platform-node/NodeHttpServer';
import * as NodeRuntime from '@effect/platform-node/NodeRuntime';
import * as HttpRouter from 'effect/http/HttpRouter';
import * as Layer from 'effect/Layer';
import { Routes } from './routes.ts';

HttpRouter.serve(Routes).pipe(
	Layer.provide(
		NodeHttpServer.layer(createServer, {
			host: '127.0.0.1',
			port: Number(process.env['PORT'] ?? 3000),
			gracefulShutdownTimeout: '2 seconds'
		})
	),
	Layer.launch,
	NodeRuntime.runMain
);

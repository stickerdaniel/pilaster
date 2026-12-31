import { PgClient } from '@effect/sql-pg';
import * as Config from 'effect/Config';
import { layerPostgres } from 'pilaster/domain/postgres';

export const StoreLive = layerPostgres(
	PgClient.layerConfig({ url: Config.Redacted('CLUSTER_DATABASE_URL') })
);

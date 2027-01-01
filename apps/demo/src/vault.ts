import * as Redacted from 'effect/Redacted';
import { layerSecretsMemory } from '#repo/source-domain/secrets';

export const DEMO_ROOT_KEY = Redacted.make('the root key of the demo, known to everybody');

export const MemorySecrets = layerSecretsMemory(DEMO_ROOT_KEY);

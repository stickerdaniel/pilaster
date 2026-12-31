import * as Config from 'effect/Config';
import * as Layer from 'effect/Layer';
import { layerS3 } from 'pilaster/domain/files';

const settings = {
	endpoint: Config.String('FILES_ENDPOINT'),
	bucket: Config.String('FILES_BUCKET'),
	region: Config.String('FILES_REGION'),
	accessKey: Config.String('FILES_KEY'),
	secretKey: Config.Redacted('FILES_SECRET')
};

export const FilesLive = layerS3(settings).pipe(Layer.orDie);
export const FileSettings = Layer.effectDiscard(Config.all(settings)).pipe(Layer.orDie);

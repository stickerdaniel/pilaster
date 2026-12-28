# Files

Files stay in a storage of your own: a bucket that speaks S3, or a folder while you develop. The browser sends a file straight to the storage, and your server signs the address for it. The bytes stay out of your server, the events and the database.

Version 0.1 has the storage and no input for a file in a form yet. You ask the storage in code of your own.

## A bucket

`layerS3` speaks to AWS S3, Cloudflare R2, MinIO, Versity Gateway and others with the same interface. It is tested against Versity Gateway.

```ts files.ts
import * as Config from 'effect/Config';
import { layerS3 } from 'pilaster/domain/files';

export const FilesLive = layerS3({
	endpoint: Config.String('FILES_ENDPOINT'),
	bucket: Config.String('FILES_BUCKET'),
	region: Config.String('FILES_REGION'),
	accessKey: Config.String('FILES_KEY'),
	secretKey: Config.Redacted('FILES_SECRET')
});
```

| Storage       | `FILES_ENDPOINT`                             | `FILES_REGION`    |
| ------------- | -------------------------------------------- | ----------------- |
| AWS S3        | `https://s3.eu-central-1.amazonaws.com`      | `eu-central-1`    |
| Cloudflare R2 | `https://<account>.r2.cloudflarestorage.com` | `auto`            |
| your own      | the address that the browser reaches         | the one you chose |

The secret stays on your server. The access key and the key of a file are part of each address, so a person who gets an address can read both.

### The rights of its key

Keep the bucket private, and give your server a key for this bucket alone. On AWS this is its policy:

```json
{
	"Version": "2012-10-17",
	"Statement": [
		{
			"Effect": "Allow",
			"Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
			"Resource": "arn:aws:s3:::my-files/*"
		},
		{
			"Effect": "Allow",
			"Action": "s3:ListBucket",
			"Resource": "arn:aws:s3:::my-files"
		}
	]
}
```

The removal of a folder lists its files. Without `s3:ListBucket` it fails, and `head` fails for a file that is missing.

### The rule for the browser

The browser asks the bucket before it uploads from the origin of your admin. Allow the origin, `PUT` and the two headers:

```json
[
	{
		"AllowedOrigins": ["https://admin.example.com"],
		"AllowedMethods": ["PUT"],
		"AllowedHeaders": ["content-type", "if-none-match"],
		"MaxAgeSeconds": 3600
	}
]
```

Serve the bucket from another origin than the admin, so that a file never runs beside the session of a person.

### A bucket with versions

A bucket with versions keeps each removed file. Its address answers 404, and its old version still answers whoever may read versions. Use a bucket without versions, or remove the old versions with a rule of the bucket:

```json
{
	"Rules": [
		{
			"ID": "remove-old-versions",
			"Status": "Enabled",
			"Filter": {},
			"NoncurrentVersionExpiration": { "NoncurrentDays": 1 },
			"Expiration": { "ExpiredObjectDeleteMarker": true }
		}
	]
}
```

A backup of the bucket keeps a removed file as long as the backup itself.

## A folder

`layerFolder` keeps the files in a folder of your server. It fits tests and one server on your machine. A restart ends all addresses, and the files stay.

```ts folder.ts
import { layerFolder } from 'pilaster/domain/files';

export const FilesLive = layerFolder({ folder: 'files' });
```

The folder needs one more line in the router, `folderRoute`. It answers at `/api/files`, and `at` names another path. Here it stands beside the sign-in:

```ts server.ts
import { createServer } from 'node:http';
import * as NodeHttpServer from '@effect/platform-node/NodeHttpServer';
import * as NodeRuntime from '@effect/platform-node/NodeRuntime';
import * as HttpRouter from 'effect/http/HttpRouter';
import * as Layer from 'effect/Layer';
import { folderRoute } from 'pilaster/domain/files';
import { FilesLive } from './folder.ts';
import { OpenSession } from './sign-in.ts';

HttpRouter.serve(Layer.mergeAll(OpenSession, folderRoute)).pipe(
	Layer.provide(FilesLive),
	Layer.provide(NodeHttpServer.layer(createServer, { host: '127.0.0.1', port: 3000 })),
	Layer.launch,
	NodeRuntime.runMain
);
```

## Put a file there and open it

`FileStore` has five functions. Each one can fail with `FileStoreFailed`, such as when the storage is down. Check the right of the person before you ask for an address, because everybody who has the address can use it.

```ts manual.ts
import * as Effect from 'effect/Effect';
import * as Redacted from 'effect/Redacted';
import { FileStore, folderOf } from 'pilaster/domain/files';

export const allowUpload = Effect.fn('allowUpload')(function* (productId: string, size: number) {
	const files = yield* FileStore;
	const key = `${folderOf('Product', productId)}/${crypto.randomUUID()}`;
	const { address, headers } = yield* files.upload({ key, type: 'application/pdf', size });
	return { key, address: Redacted.value(address), headers };
});

export const openManual = Effect.fn('openManual')(function* (key: string) {
	const files = yield* FileStore;
	const address = yield* files.open({ key, type: 'application/pdf', name: 'Manual.pdf' });
	return Redacted.value(address);
});

export const removeManuals = Effect.fn('removeManuals')(function* (productId: string) {
	const files = yield* FileStore;
	yield* files.removeFolder(folderOf('Product', productId));
});
```

The browser sends the file with `fetch(address, { method: 'PUT', headers, body: file })`.

| Function       | Result                                                                                             |
| -------------- | -------------------------------------------------------------------------------------------------- |
| `upload`       | an address for one file of this key, type and exact size, for 5 minutes, and its headers           |
| `open`         | an address that opens the file under its name, for 15 to 30 minutes                                |
| `head`         | the type and the size of the file, or `null` when there is none                                    |
| `remove`       | removes the file with this key                                                                     |
| `removeFolder` | removes each file in the folder. `Product/mug` takes `Product/mug/front` and leaves `Product/mugs` |

The storage answers 403 for another size or type and after the time, and 412 for a second upload to the same key. PNG, JPEG, WebP, GIF and AVIF open in the page. Every other type is a download.

An upload that began in time may arrive after its address has ended. Remove a folder once more an hour later when somebody could still have been uploading to it.

`folderOf` escapes the id of a record, so each id has a folder of its own. On a disk that ignores upper and lower case, such as the one of a Mac, `layerFolder` gives `Mug` and `mug` the same folder.

## Another storage

A storage with another interface is a `Layer` of `FileStore` with these five functions.

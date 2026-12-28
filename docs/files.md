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

The endpoint leaves the bucket out. With `https://my-files.s3.eu-central-1.amazonaws.com` or `https://s3.example.com/my-files` for the bucket `my-files`, the start stops. With the bucket in the host at another provider, the start goes on, and `removeFolder` fails with 404.

An endpoint with `http://` is for a storage on your own machine. Over a network, files and their addresses then travel unencrypted, so take `https://` there.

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

`layerFolder` keeps the files in a folder of your server. It fits tests and one server on your machine. A restart ends all addresses and drops the uploads that were under way. The files stay.

```ts folder.ts
import { layerFolder } from 'pilaster/domain/files';

export const FilesLive = layerFolder({ folder: '../shop-files' });
```

Name a folder outside of your project, and in a monorepo outside of the whole workspace. Vite gives out each file inside of them to whoever knows its path, without a signed address. An uploaded page would then run beside the session of a person. Outside, the files also stay out of Git.

`layerFolder` makes the folder for the account of your server alone. A folder that exists already keeps its rights, so close it with `chmod 700`.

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

const WebServer = () => createServer({ requestTimeout: 0, headersTimeout: 60_000 });

HttpRouter.serve(Layer.mergeAll(OpenSession, folderRoute)).pipe(
	Layer.provide(FilesLive),
	Layer.provide(NodeHttpServer.layer(WebServer, { host: '127.0.0.1', port: 3000 })),
	Layer.launch,
	NodeRuntime.runMain
);
```

Node ends each upload after 5 minutes by itself. `requestTimeout: 0` gives a slow one up to an hour, and then `layerFolder` answers 408. Vite keeps its own 5 minutes while you develop.

## Put a file there and open it

`FileStore` has five functions. Each one can fail with `FileStoreFailed`, such as when the storage is down. A wrong key, type or size is a mistake in your code and stops the effect with a defect. Check the right of the person before you ask for an address, because everybody who has the address can use it.

```ts manual.ts
import * as Effect from 'effect/Effect';
import * as Redacted from 'effect/Redacted';
import { FileStore, folderOf } from 'pilaster/domain/files';

const LARGEST = 20_000_000;

export const allowUpload = Effect.fn('allowUpload')(function* (productId: string, size: number) {
	if (size > LARGEST) return null;
	const files = yield* FileStore;
	const key = `${folderOf('Product', productId)}/${crypto.randomUUID()}`;
	const { address, headers } = yield* files.upload({ key, type: 'application/pdf', size });
	return { key, address: Redacted.value(address), headers };
});

export const openManual = Effect.fn('openManual')(function* (productId: string, key: string) {
	if (!key.startsWith(`${folderOf('Product', productId)}/`)) return null;
	const files = yield* FileStore;
	const address = yield* files.open({ key, type: 'application/pdf', name: 'Manual.pdf' });
	return Redacted.value(address);
});

export const removeManuals = Effect.fn('removeManuals')(function* (productId: string) {
	const files = yield* FileStore;
	yield* files.removeFolder(folderOf('Product', productId));
});
```

The browser sends the file with `fetch(address, { method: 'PUT', headers, body: file })`. `File.type` is empty for an ending that the browser does not know. Ask for `application/octet-stream` then, and send the `headers` as they are.

`openManual` compares the key with the product, because the right to one product says nothing about a key that the browser sends.

Give each upload a new key, as here. After `remove`, the first address of the key takes a file again until its 5 minutes end.

| Function       | Result                                                                                             |
| -------------- | -------------------------------------------------------------------------------------------------- |
| `upload`       | an address for one file of this key, type and exact size, for 5 minutes, and its headers           |
| `open`         | an address that opens the file under its name, for 15 to 30 minutes                                |
| `head`         | the type and the size of the file, or `null` when there is none                                    |
| `remove`       | removes the file with this key                                                                     |
| `removeFolder` | removes each file in the folder. `Product/mug` takes `Product/mug/front` and leaves `Product/mugs` |

The storage answers 403 for another size or type and after the time, and 412 for a second upload to the same key. PNG, JPEG, WebP, GIF and AVIF open in the page. Every other type is a download.

An upload that began in time may arrive after its address has ended, in `layerFolder` up to an hour later. Remove the file or the folder once more after 70 minutes when somebody could still have been uploading to it.

`folderOf` escapes the id of a record, so each id has a folder of its own. A long id becomes several folders inside each other. A key has up to 700 bytes. An id of 640 letters from a to z leaves room for a file, and so does one of 70 signs such as `資`. A longer one can take no file: `upload` refuses it, and `removeFolder` has nothing to remove. On a disk that ignores upper and lower case, such as the one of a Mac, `layerFolder` gives `Mug` and `mug` the same folder.

## Another storage

A storage with another interface is a `Layer` of `FileStore` with these five functions.

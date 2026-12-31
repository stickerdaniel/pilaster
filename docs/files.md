# Files

Files stay in a storage of your own: a bucket that speaks S3, or a folder while you develop. The browser sends a file straight to the storage, and your server signs the address for it. The bytes stay out of your server, the events and the database.

A field takes one file. A person chooses, drops or pastes it in the form, and opens it on the page of the record. A script or an agent puts it there [with three calls](#put-a-file-on-a-record). The file stays as long as the record names it.

## A field for a file

`Admin.Attachment` is a field for one file. `accept` lists the types it takes, such as `application/pdf` or `image/*`, and `most` is the largest size, up to 5 GB. Without `accept` it takes every type.

```ts tools.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';

const Picture = Schema.Struct({
	id: Schema.String,
	about: Schema.String,
	file: Schema.NullOr(Admin.Attachment({ accept: ['image/*'], most: '5 MB' }))
});

export const Tool = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	manual: Schema.NullOr(Admin.Attachment({ accept: ['application/pdf'], most: '20 MB' })),
	pictures: Admin.Parts(Picture, { title: 'file' })
});

export class ToolRecord extends Records.Aggregate('Tool', { schema: Tool, right: SignedIn }) {}

export class Tools extends Records.Resource('Tools', {
	from: ToolRecord,
	right: SignedIn,
	title: 'name',
	search: ['name', 'manual']
}) {}
```

- Write `Schema.NullOr` around the field when a record may go without a file. Without it, the form asks for one.
- For several files, give the record parts whose `title` is the file, as `pictures` above. A part with a `title` of its own, such as a defect with a photo, only has a file beside it. [Several files](#several-files) says what a person meets.
- A part holds a file as a field of its own. A file inside another struct is refused.
- The value is `{ key, name, type, size }`. A list, a page and the history show the name. A search and a filter find it by the name.
- A field with a file is no title of a resource, and nobody sorts by it.
- [`access`](rights.md) holds for the file, too. A person who may not read the field gets neither the name nor the key nor an address.
- The aggregate comes from `Records.Aggregate`. `Records.ByHand` refuses a schema with a file.

The server of this resource needs a storage, and TypeScript names `FileStore` until you provide one. Give it a [bucket](#a-bucket) or a [folder](#a-folder), in the list of `Layer.provide` that has the layer of `RecordStore`. With the [records in Postgres](storage.md#files-beside-postgres), take a bucket.

`Records.all` also returns a policy with the ending `Files`. It removes files that nobody names. Keep it in the model, or the server stops at the start.

## A field for a picture

`Admin.Picture` is a field for one picture. A list, a page and a form show the picture itself, and one press opens it in full size.

```ts photos.ts
import * as Schema from 'effect/Schema';
import * as Admin from 'pilaster';

const Photo = Schema.NullOr(Admin.Picture({ most: '5 MB' }));

const View = Schema.Struct({ id: Schema.String, about: Schema.String, photo: Photo });

export const Product = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	photo: Photo,
	views: Admin.Parts(View, { title: 'photo' })
});
```

- The field takes PNG, JPEG, WebP, GIF and AVIF, and refuses SVG. The value is `{ key, name, type, size }`, as for each file.
- The browser makes a small copy of up to 320 pixels while a person uploads the picture. It is a JPEG, without the place and the camera that a phone writes into a photo. The original keeps both.
- The small copy lies beside the picture, under its key with the ending `.small`, and the server removes both together.
- A list shows its small copies after one more request, `ProductPictures`. The original travels when a person opens the full size or presses "Download original".
- The list needs the right `list`, and the full size needs the right `record`. [`access`](rights.md) and `sees` hold for both.
- A picture that the storage no longer has leaves a mark with its name. So does one that a person may see on the page alone. A [lens](lenses.md#rows-of-your-own-queries) with own rows shows the name alone.
- The server checks neither the bytes of the picture nor those of the small copy, and no [shape](#a-picture-in-one-shape). A person who may change the record can send two different pictures with a client of their own. Look at the full size when it counts.
- The browser keeps a picture for 15 minutes, also after the person signs out.
- A picture field takes the files of a former `Admin.Attachment`. They have no small copy, so the list shows the mark, and the full size still opens.

### A picture in one shape

`shape` gives a picture the sides that your page needs, as two whole numbers. `leastWidth` is the smallest width in pixels, and the height follows from the shape.

```ts banner.ts
import * as Admin from 'pilaster';

export const Banner = Admin.Picture({
	most: '5 MB',
	shape: { width: 3, height: 2 },
	leastWidth: 600
});
```

- A person chooses the part that shows before the upload, with the mouse, a finger or the keys. Several pictures share one dialog. A picture that has the shape within one pixel goes up without a question.
- The storage gets the part alone. "Change part" opens the whole photo again until the save.
- `most` is the limit for the photo that a person chooses, and for the part. The browser writes a part above it in a lower quality. A part that is still too large is refused with its size.
- A photo with too few pixels is refused with the least that fits. So is one that the browser cannot open or cut.
- A part keeps the type of its picture when the browser can write it. Every browser writes PNG and JPEG, and some write WebP. Any other part is a JPEG with the ending `.jpg`: a moving GIF becomes its first picture, and clear places become white.
- A part has at most 16.7 million pixels, and neither the place nor the camera of the photo.
- The browser alone checks the shape and the smallest width. The server takes other pictures from a script, an agent or a client of somebody's own.

## Several files

A person chooses several files at once when the `title` of a part names its only file and each other field may start empty, as in `views` above. A part with a `title` of its own, such as a defect with a photo, keeps its own line in the form, and a person adds it with or without the file.

- A person drops, pastes or chooses the files together. Each one becomes a part, in the order of the choice. Three upload at a time, and the others wait.
- `most` of `Admin.Parts` is the limit. A file beyond it is refused with that number, and the others go on.
- Each row shows one file with the first text of the part beside it. A button in the row opens the other fields.
- A person sorts the files by dragging. The menu of a row replaces, moves and removes its file. "Make it first" puts a picture at the top.
- A removed file stays in the form with "Undo" until the save.
- A list that names the parts in `list` shows the first picture and the number, such as "4 pictures".
- The history and the messages of the form call a part by the name of its file.

A part with two files, or with another field that needs a value, keeps its own line, too.

## In the form

- The upload starts when a person has chosen the file, and "Save" waits for it. A wrong type and a size over the limit are refused before the upload, with the limit.
- The storage gets the file from the browser. A minute without progress counts as a lost connection, and "Try again" sends the file once more, with a new key.
- "Cancel" and a form that a person closes end the upload. "Remove" takes the file off with the next save, and "Undo" brings it back before.
- On a phone, a field that takes pictures has a button for the camera. Write `image/*` or a type such as `image/jpeg` in `accept` for it.
- The page of the record and the form have a button that asks for a fresh address. PNG, JPEG, WebP, GIF and AVIF open in a new tab, and every other type is a download. A field for a picture opens it in the page.
- When the storage does not give the file, the field says "The file could not be opened. Try again." In Safari, a download whose connection breaks shows nothing, because the browser does not report it.

## Put a file on a record

Three calls put a file there. A script makes them with the client of your Api, an agent over [MCP](agents.md) with the same names:

1. `RequestToolFile` announces the file with its field, type and size, and answers with a key. The server refuses a wrong type and a size over the limit here.
2. `ToolUpload` answers with the address for this key, and the headers. Send the file there with `PUT` within 5 minutes.
3. `CreateTool` or `UpdateTool` saves the key, the name, the type and the size in the field.

```ts attach.ts
import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import { Records } from './records.ts';
import { Tools } from './tools.ts';

class Shed extends Domain.Model('Shed', Records.all(Tools)) {}
export class ShedApi extends Domain.Api('ShedApi', { model: Shed }) {}

interface Target {
	readonly id: string;
	readonly revision: number;
}

export const attachManual = Effect.fn('attachManual')(function* (
	{ id, revision }: Target,
	name: string,
	body: Uint8Array<ArrayBuffer>
) {
	const client = yield* ShedApi.Client;
	const about = { type: 'application/pdf', size: body.length };
	const { reply } = yield* client.RequestToolFile({ id, field: 'manual', ...about });
	const { address, headers } = yield* client.ToolUpload({ id, key: reply.key });
	const sent = yield* Effect.promise(() => fetch(address, { method: 'PUT', headers, body }));
	if (!sent.ok) return yield* Effect.die(`The storage answered ${sent.status}`);
	const manual = { key: reply.key, name, ...about };
	return yield* client.UpdateTool({ id, revision, changes: { manual } });
});
```

- [Run a script](import.md#run-a-script) shows how it connects and signs in.
- A new record works the same way. Choose its id first, announce the file with it, and take the id for `CreateTool`.
- A file in a part has the field `pictures.file`.
- A picture needs its small copy. Give the size of the copy as `small`, up to 200 kB, and send the copy to `small.address` with `small.headers`, which `ToolUpload` answers beside the first address.
- Only the person who announced the file gets its address, for 2 minutes. An upload that failed needs a new key.
- The save takes a key that somebody announced for this record and this field, with the same type and size. Every other key is refused with `FileRefused`.
- Each person who has the key and may change the record can save the file first, so an agent with an account of its own can upload for a person. The key is random, and until that save no answer tells it to anybody else.
- The save believes that the file arrived, so look at the answer of the storage first.
- The server believes the type that somebody announces, and checks neither the bytes nor the ending of the name. A field for PDFs can hand out `Invoice.exe`.
- With `layerFolder`, the address is a path of your server, such as `/api/files?Signature=…`. A script puts the origin in front of it.

`ToolFile` opens a file: it takes the id of the record and the key, and answers with the name, the type, the size and an address for 15 to 30 minutes. Whoever has the address can open the file until then. Lists, pages and tools answer without an address. With `saves: true` a browser saves a picture instead of showing it.

A resource with a picture has one more query, such as `ProductPictures`. It takes up to 100 pairs of an id and a key, and answers with the addresses of their small copies, for the same time.

## What happens to a file that nobody names

A file stays as long as a record names it. This also holds for an archived record and after a release that renamed the field.

| File                                                          | When the server removes it                       |
| ------------------------------------------------------------- | ------------------------------------------------ |
| announced and never saved, also for a record that nobody made | about 25 hours after the announcement            |
| replaced, removed, or in a part that somebody removed         | about 25 hours after that save                   |
| of a record that was deleted for good                         | with the values, before the deletion counts done |

Within the first 24 hours a save can name the file again, so two people who change one record at once keep it. When the storage is down, the server tries again until the file is gone, at least once an hour, and the log says which record it is.

[Deleting a record for good](storage.md#delete-a-record-for-good) removes its whole folder: files that nobody saved, files of an import, and files under a field that the schema no longer has. An address that somebody got before the deletion may still take a file. So the server empties the folder once more, 70 minutes after the last announcement, and the page says "still being removed" until then. The clocks of your servers may differ by 3 minutes.

- The history keeps the name of a removed file until the record is deleted for good.
- Keep one file field in the schema as long as there are records with announced files. A release without any cannot read the announcements: with a higher `version`, its list stays empty, and a deletion for good does not end. Hide the field with [`access`](rights.md) when nobody shall see it.
- A release without the field `manual` leaves its files there until the record is deleted for good. When the field comes back, a file that no record names goes a day after the next save.
- Nobody counts how many files one person announces. Each one is gone after a day.

## A command of your own

A command of your own that takes a file needs `FileRefused` in its `rejects`, and the server says so at its start. The key goes through the same check as in a generated save.

```ts hand.ts
import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import { FileRefused, RecordMissing, snapshotOf } from 'pilaster/domain';
import { Records } from './records.ts';
import { SignedIn } from './session.ts';
import { Tool } from './tools.ts';

class ToolChecked extends Domain.Event('ToolChecked', snapshotOf(Tool)) {}

class CheckTool extends Domain.Command('CheckTool', {
	middleware: [SignedIn],
	input: { id: Schema.String, manual: Tool.fields.manual },
	events: [ToolChecked],
	rejects: [RecordMissing, FileRefused]
}) {}

export class ToolRecord extends Records.Aggregate('Tool', {
	schema: Tool,
	right: SignedIn,
	commands: [CheckTool],
	decide: { CheckTool: (_, { manual }) => ({ manual }) }
}) {}
```

The form of an [action](actions.md) for this command has the same input. The input has the name of the field, as here, or its schema under another name. The form announces the file with `RequestToolFile`, so a person needs the right to change the record and the field. An action on many records asks for no file: make its input with `Schema.optionalKey`.

## Files of a work

A [work](actions.md#work-that-takes-minutes) with `gives: 'file'` writes its file from your server. `layerS3` and `layerFolder` do this too, so the layer of your storage stays as it is, and TypeScript names `FileWriter` when it is missing.

- The file stands under `works/`, with a random name. Each attempt of a work writes a file of its own, and the result opens the one of the attempt that finished.
- A file of up to 8 MB goes out in one request, and a larger one in parts of 8 MB. It appears with the last request, so an attempt that was cut leaves no half of a file. The server removes its parts at the end of the work.
- The server removes the file 7 days after the end of the work, or before a record that it read counts as [deleted for good](storage.md#delete-a-record-for-good).
- When the storage refuses to remove it, the server asks again after 1, 2, 4, 8 and 16 hours, and then once a day.
- Keep the storage in your server for 7 days after a release that takes away the last work. Without it the files stay, and the log has the key of each one. Such a file can hold a record that was deleted for good later, so remove it by hand.

## An import

[`bring`](moving.md#bring-the-files) takes a row with its files and looks for each one in the storage.

A script that imports events by itself puts each file in the folder of its record first, `${folderOf('Tool', id)}/${crypto.randomUUID()}`, and then names the key in the record. `folderOf` comes from `pilaster/domain/files`, and its first word is the name of the aggregate. A file in another folder never opens, and nobody removes it. The small copy of a picture goes under the same key with the ending `.small`.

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
			"Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject", "s3:AbortMultipartUpload"],
			"Resource": "arn:aws:s3:::my-files/*"
		},
		{
			"Effect": "Allow",
			"Action": ["s3:ListBucket", "s3:ListBucketMultipartUploads"],
			"Resource": "arn:aws:s3:::my-files"
		}
	]
}
```

The removal of a folder lists its files. Without `s3:ListBucket` it fails, and `head` fails for a file that is missing. The two rights with `Multipart` are for the [files of a work](#files-of-a-work).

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

`layerFolder` keeps the files in a folder of your server. It fits tests and one server on your machine. In a container, the folder is gone with the container, so take a [bucket](#a-bucket) there. A restart ends all addresses and drops the uploads that were under way. The files stay.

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

## The storage in code of your own

The field needs none of this. For files outside of a record, `FileStore` has five functions. Each one can fail with `FileStoreFailed`, such as when the storage is down. A wrong key, type or size is a mistake in your code and stops the effect with a defect. Check the right of the person before you ask for an address, because everybody who has the address can use it.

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

| Function       | Result                                                                                                   |
| -------------- | -------------------------------------------------------------------------------------------------------- |
| `upload`       | an address for one file of this key, type and exact size, for 5 minutes, and its headers                 |
| `open`         | an address that opens the file under its name, for 15 to 30 minutes. With `saves: true` it is a download |
| `head`         | the type and the size of the file, or `null` when there is none                                          |
| `remove`       | removes the file with this key, and the small copy under the key with the ending `.small`                |
| `removeFolder` | removes each file in the folder. `Product/mug` takes `Product/mug/front` and leaves `Product/mugs`       |

The storage answers 403 for another size or type and after the time, and 412 for a second upload to the same key. PNG, JPEG, WebP, GIF and AVIF open in the page. Every other type is a download.

An upload that began in time may arrive after its address has ended, in `layerFolder` up to an hour later. Remove the file or the folder once more after 70 minutes when somebody could still have been uploading to it.

`folderOf` escapes the id of a record, so each id has a folder of its own. A long id becomes several folders inside each other. A key has up to 700 bytes. An id of 640 letters from a to z leaves room for a file, and so does one of 70 signs such as `資`. A longer one can take no file: `upload` refuses it, and `removeFolder` has nothing to remove. On a disk that ignores upper and lower case, such as the one of a Mac, `layerFolder` gives `Mug` and `mug` the same folder.

## Another storage

A storage with another interface is a `Layer` of `FileStore` with these five functions. Its `remove` takes the key with the ending `.small` too, or the small copy of a removed picture stays.

For the [files of a work](#files-of-a-work) it also needs a `Layer` of `FileWriter` from `pilaster/domain/files`, with `write`, `open` and `remove`. `write` gets a stream of unknown size and answers with the size, and a second `write` to the same key replaces the file. `open` gets `saves: true`, so a picture is a download too. A file of a work has no small copy. Fail with `StorageAway` when the storage does not answer, so the work tries again, and with `StorageRefused` when it says no.

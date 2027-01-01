# Agents

An agent can work with your records over [MCP](https://modelcontextprotocol.io), with the rights of the person it signs in as. Domain makes the tools from your Api, and Effect serves them. The admin adds nothing of its own except a description of each call.

## Serve the tools

`expose` names the calls that an agent gets. It gets no other call, also when you add one later.

```ts agents.ts
import { toMcp } from '@alchemy.run/domain/Ai';
import * as McpProtocol from 'effect/ai/McpProtocol';
import * as McpServer from 'effect/ai/McpServer';
import * as Layer from 'effect/Layer';
import { ShopApi } from './shop.ts';

export const Agents = toMcp(ShopApi, {
	expose: ['ProductPage', 'ProductDetails', 'CreateProduct', 'UpdateProduct']
}).pipe(
	Layer.provide(
		McpServer.layerHttp({
			name: 'Shop',
			version: '1.0.0',
			path: '/mcp',
			protocols: [McpProtocol.v2025_11_25]
		})
	)
);
```

In `src/server.ts`, the layer stands beside the other routes: `Layer.mergeAll(OpenSession, CloseSession, Api, Agents)`.

## Sign the agent in

Each call of an agent runs through the same middleware as a call of the admin, and it has the headers that the agent sends. The shop finds the person by the header `session`, so an agent needs a token of the sign-in:

```sh
curl http://127.0.0.1:3000/api/sign-in --json '{"email":"ada@example.com","password":"lovelace"}'
claude mcp add --transport http shop http://127.0.0.1:3000/mcp --header "session: <token>"
```

The list of the tools needs no sign-in. Whoever reaches `/mcp` reads the names and the inputs of the calls, as in the code of the admin that each browser loads.

The agent now has the rights of Ada, and the history names Ada for what it changes. Give an agent a person of its own to tell the two apart.

## What an agent can call

For an aggregate `Product` with a resource, these calls exist:

| Call                                                                 | What it does                                                                                                          |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `ProductPage`                                                        | the list with its search, filters and sort                                                                            |
| `ProductCount`, `ProductTally`                                       | the number of products, a sum, an average, a last value, a trend, or a number or seven days for each id               |
| `ProductDetails`                                                     | one product with its history, and with `past` the [values of an earlier state](rights.md#what-an-earlier-state-tells) |
| `ProductChoices`                                                     | the records that a field can point at, each with its name and its second line, or tags in use                         |
| `CreateProduct`, `UpdateProduct`, `ArchiveProduct`, `RestoreProduct` | the same commands as in the admin, with the same rules                                                                |
| `RequestProductFile`, `ProductUpload`, `ProductFile`                 | announce a [file](files.md#put-a-file-on-a-record), get the address to send it, and open one                          |
| `ProductPictures`                                                    | the addresses of the small copies of up to 100 [pictures](files.md#a-field-for-a-picture)                             |
| `DeleteProduct`                                                      | deletes an archived product for good, where the aggregate has [`deletes`](storage.md#delete-a-record-for-good)        |

A [filter with a condition](resources.md#a-filter-with-a-condition-of-your-own) is an input of these calls. Its description has the title of the filter, and the name and the title of each choice.

Expose the query for a [secret](fields.md#a-secret), such as `ProductSecret`, to no agent. The provider of its model would get the password.

An [action on many records](actions.md#run-it-on-many-records) adds its own call with the ending `OnMany`. Expose `PilasterRunAnswer` and `PilasterCancelRun` with it, so the agent can read how the run stands and stop it.

A [work](actions.md#work-that-takes-minutes) such as `StockReport` is a call with its own name. Expose `PilasterRunAnswer` and `PilasterResult` with it. The agent then gets the text, or the address of the file, with the values that its person sees.

A command of your own has no description until you write one. It is the last argument of `Domain.Command`, such as `{ description: 'Stop a coupon. Nobody will be able to use it any more.' }`.

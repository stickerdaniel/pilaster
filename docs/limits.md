# Limits

What version 0.1 does not have, and what to do instead.

| Not in 0.1                                                     | Instead                                                                                                 |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| files and images                                               | a field with the address of the file, and a cell of your own that shows it                              |
| a link that has fields of its own                              | a record for each pair, with a relation to both sides                                                   |
| saved views of a list                                          | a link: the address holds the search, the filters, the sort and the page                                |
| an input in the list for a filter by a text, a number or a day | a link with the filter in its [address](resources.md#filter-a-list), or a metric that leads to the list |
| a search over all resources                                    | the search of each list                                                                                 |
| an export of a list                                            | a link to an address of your own server                                                                 |
| opening an archived record again                               | a command of your own, whose rule answers with `{ archived: false }`                                    |
| words of the admin in another language than English            | none, only the titles and texts of your fields                                                          |

## In the code

- All tabs share one sign-in. A sign-out in one tab closes the page in the others, and what the person typed there without a save is gone.
- The form for email and password has no link for a forgotten password. Give `mountAdmin` a component of your own for more.
- The versions of Effect and Domain are fixed while Domain is in beta. An update of the admin names the versions it needs.
- TypeScript cannot write the type files of a model with ten resources or more, and stops with TS7056. Leave `declaration` off in the project of the admin.

# Limits

What version 0.1 does not have, and what to do instead.

| Not in 0.1                                          | Instead                                                                                                          |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| files and images                                    | a field with the address of the file, and a cell of your own that shows it                                       |
| several values in one choice, tags                  | a record for each pair, with a relation to both sides                                                            |
| links between many records and many others          | the same                                                                                                         |
| an action on several records at once                | the action on each of them, or a [policy](https://alchemy.run/domain/policy) of Domain that sends their commands |
| saved views of a list                               | a link: the address holds the search, the filters, the sort and the page                                         |
| filters by a text, a number, a day or a range       | the search, a choice, yes or no, or a time with its periods                                                      |
| a search over all resources                         | the search of each list                                                                                          |
| an export of a list                                 | a link to an address of your own server                                                                          |
| opening an archived record again                    | a command of your own, whose rule answers with `{ archived: false }`                                             |
| words of the admin in another language than English | none, only the titles and texts of your fields                                                                   |

## In the code

- All tabs share one sign-in. A sign-out in one tab closes the page in the others, and what the person typed there without a save is gone.
- The form for email and password has no link for a forgotten password. Give `mountAdmin` a component of your own for more.
- The versions of Effect and Domain are fixed while Domain is in beta. An update of the admin names the versions it needs.
- TypeScript cannot write the type files of a model with ten resources or more, and stops with TS7056. Leave `declaration` off in the project of the admin.

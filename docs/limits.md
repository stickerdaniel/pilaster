# Limits

What version 0.1 does not have, and what to do instead.

| Not in 0.1                                                                 | Instead                                                                                  |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| an input for a file in a form                                              | a script or an agent that [puts the file on the record](files.md#put-a-file-on-a-record) |
| a picture in a list or on a page                                           | the name of the file, or a cell of your own                                              |
| a search, a filter or a sort by a field of a part                          | a [record of its own](resources.md#when-a-part-is-a-record-of-its-own) for each part     |
| a link that has fields of its own                                          | a record for each pair, with a relation to both sides                                    |
| saved views of a list                                                      | a link: the address holds the search, the filters, the sort and the page                 |
| a filter of a [lens](lenses.md) by a list of relations                     | a field of the record that says the same, which a command of yours sets                  |
| a [calendar](calendars.md) over days without a time                        | two times at midnight, which the calendar shows as a whole day                           |
| a record that repeats in a [calendar](calendars.md)                        | one record for each time                                                                 |
| "Select all" in a [lens](lenses.md#rows-of-your-own-queries) with own rows | ticks on up to 1,000 records, or a command of your own that finds them                   |
| an export of a list                                                        | a link to an address of your own server                                                  |
| words of the admin in another language than English                        | none, only the titles and texts of your fields                                           |

## In the code

- All tabs share one sign-in. A sign-out in one tab closes the page in the others, and what the person typed there without a save is gone.
- The form for email and password has no link for a forgotten password. Give `mountAdmin` a component of your own for more.
- The versions of Effect and Domain are fixed while Domain is in beta. An update of the admin names the versions it needs.
- TypeScript cannot write the type files of a model with nine resources or more, and stops with TS7056. Resources with parts lower this number, by one in a model where each of them has a list of parts. Leave `declaration` off in the project of the admin.

## Files

- A form leaves a [file](files.md) out and keeps the one that is there. A new record starts without a file, so a form cannot create a record whose file is required.
- A form cannot send a command of your own that needs a file.
- An action on many records asks for no file.
- A CSV file has the names of the files alone, so nobody can import a file from it.

## After a deletion

- A record that was [deleted for good](storage.md#delete-a-record-for-good) cannot come back, and its ID stays taken.
- No page lists the deletions that have not ended. The log names each one whose removal failed.
- After a [rollback](storage.md#after-a-rollback), the queue of a newer table may keep values of a record that the older release deletes, until the newer release or one with a higher `version` starts. The page already says that they are gone.
- A script that imports values of a record during its deletion or after it brings them back.

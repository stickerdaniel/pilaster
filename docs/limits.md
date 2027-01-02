# Limits

What version 0.1 does not have, and what to do instead.

| Not in 0.1                                                                                       | Instead                                                                                                                                              |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| records that survive a restart of `node src/server.ts`                                           | a [deploy with Alchemy](storage.md#in-postgres) to Docker Swarm, with the events and the tables in Postgres                                          |
| a search, a filter or a sort by a field of a part                                                | a [record of its own](resources.md#when-a-part-is-a-record-of-its-own) for each part                                                                 |
| a part that takes its price from the record it names, such as the price of a bath                | the price as a field of the part that a person fills in, or a [link](resources.md#link-two-records) with `derives` when no action adds the prices up |
| a rule over many [links](resources.md#link-two-records), such as five for a product              | an aggregate by hand                                                                                                                                 |
| a command of your own on a [link](resources.md#link-two-records), such as "Send invoice"         | a record with both references, [unique together](fields.md#several-fields-together)                                                                  |
| a rule over other records in a generated form, such as one bike in two bookings on the same days | an [offer of the free bikes](fields.md#free-between-two-times). Two saves at the same moment both go in                                              |
| such a rule that also holds for two saves at the same moment                                     | the bookings as [parts of the bike](actions.md#a-rule-over-other-records), or an aggregate by hand                                                   |
| a filter of a [lens](lenses.md) by a list of relations                                           | a field of the record that says the same, which a command of yours sets                                                                              |
| a [calendar](calendars.md) over days without a time                                              | two times at midnight, which the calendar shows as a whole day                                                                                       |
| a record that repeats in a [calendar](calendars.md)                                              | one record for each time                                                                                                                             |
| an input for a file in the small form of a [calendar](calendars.md)                              | "More options", which opens the whole form                                                                                                           |
| more than 10,000 rows [on one page](resources.md#all-rows-on-one-page)                           | a search or a filter that makes the list shorter, or an [export](resources.md#export-a-list)                                                         |
| an export of more than 100,000 rows                                                              | a [work](actions.md#work-that-takes-minutes) that writes a file                                                                                      |
| words of the admin in another language than English                                              | none, only the titles and texts of your fields                                                                                                       |
| a field in use only while another record with this link exists                                   | a check in an action of your own                                                                                                                     |
| a field that the server adds up, such as the total of a booking                                  | a [cell of your own](resources.md#change-a-cell-or-a-page) that adds up the parts of the record                                                      |
| a call to an address of yours when a record changes                                              | a [program that listens](another-program.md#hear-of-a-change), or a policy of yours that sends the call                                              |
| a page where a person makes a key for [another program](another-program.md)                      | a key in the environment of the server, with a layer of yours that compares it                                                                       |
| more than 1,000 moves into one gap of an [order](resources.md#an-order-that-people-make)         | "Move both neighbours first.", which makes the gap wide again                                                                                        |
| handles in a list with [all rows on one page](resources.md#all-rows-on-one-page)                 | "Move to …" in the menu of the row                                                                                                                   |

## In the code

- All tabs share one sign-in. A sign-out in one tab closes the page in the others, and what the person typed there without a save is gone.
- The form for email and password has no link for a forgotten password. Give `mountAdmin` a component of your own for more.
- The versions of Effect and Domain are fixed while Domain is in beta. An update of the admin names the versions it needs.
- TypeScript stops with TS7056 when it writes the type files of a large model. With resources as large as `Orders` in `examples/sales`, a model of 10 has its type files, and one of 11 has none. With small resources, 13 fit and 15 are too many. Leave `declaration` and `composite` off in the project of a larger admin.
- TypeScript checks a model of 95 resources with 12 fields, 3 references and 4 actions each in about 30 seconds with 3 GB of memory. In an editor, a mistake in this model shows up about 22 seconds after an edit. A larger model is not measured.
- Each resource adds about 0.6 kB (gzip) to the first load of the admin.

## Files

- An action on many records asks for no [file](files.md).

## Import a file

- The page takes CSV. A person saves an `.xlsx` or `.ods` file as CSV in their spreadsheet first.
- The page needs `https` or `localhost`. Over plain `http` the browser has no hash for it.
- A column with several references, [parts](fields.md#parts-of-a-record), keys and values, a text with markup or a [file](files.md) is left out. Fill these fields in the form, or send them from a [script](import.md#import-from-a-script).
- A column with a [secret](fields.md#a-secret) is left out, so a file makes no record of a resource that needs one.
- An empty cell leaves the value of a record as it is. Clear a field in the form of the record.
- A supplier that is missing is not made. Import the suppliers first.
- One value for all rows, such as "new" for each status, needs a column in the file.
- The page forgets which field a person chose for a column. Name the words of your files in [`headings`](import.md#other-headings).
- Nothing imports a file again by itself. Let a job of yours call the [script](import.md#import-from-a-script).
- A record that is hidden from the person leaves no sign, so a row with its SKU makes a second record. With [`unique`](fields.md#one-value-one-record) on the SKU the row stays out.
- Two people who import files with the same new SKU at the same moment can make two records with it. With `unique` on the SKU one record goes in.
- Rows that name one [record that is still free](fields.md#offer-the-records-that-are-still-free) go in one after the other. On a server with 4 processors, 1,000 rows for one locker take 10 seconds, and 1,000 other rows 3 to 4.
- A file is known again by its bytes. A file that was sorted or saved again is another one, and rows without a SKU or an ID in it go in once more.

## Work that takes minutes

- One attempt of a [work](actions.md#work-that-takes-minutes) has an hour. Split a longer one into works over parts of the records.
- One work runs at a time, so a work without an end holds back the others for that hour.

## One value, one record

[`unique`](fields.md#one-value-one-record) has these limits:

- The form says that a value is taken after the save, and asks nothing while the person types.
- After a higher `version`, nobody can save a new value until the server has [filled the table again](storage.md#change-a-schema).
- The rule holds for all records, the archived ones too, and a text counts in lower case.
- A value in a part, in a list or in a text in [several languages](fields.md#texts-in-several-languages) cannot be unique.
- `Records.ByHand` and `Records.Link` do not take it. Two records have one link between them in any case.
- Nothing lists the doubles from before. [Export the list](resources.md#export-a-list) and sort the column.

## Links

- A pair of records has one [link](resources.md#link-two-records). A third record is a field of the link.
- Both records are saved before their link.
- `AddSupply` and its like take at most 50 pairs.
- A link takes no file and no import from a CSV file. A script brings links with `bring`.

## Filters over other records

These are times of a filter or a lens with [`has`](resources.md#ask-the-records-that-name-this-one), with 37,000 rooms and 100,000 bookings of 20,000 rooms in Postgres on a server with 4 processors. The page and the number of the list load at the same time.

| Condition                                                                 | A page of 25 rooms | The number of the list |
| ------------------------------------------------------------------------- | ------------------ | ---------------------- |
| the rooms without a booking                                               | 3 ms               | 52 ms                  |
| the rooms with a booking                                                  | 3 ms               | 54 ms                  |
| the rooms with a booking still to come                                    | 3 ms               | 18 ms                  |
| the rooms without a booking that this person sees                         | 3 ms               | 60 ms                  |
| the rooms of one person, over a [link](resources.md#link-two-records)     | 45 ms              | 7 ms                   |
| the rooms with a link whose other side this person sees                   | 4 ms               | 63 ms                  |
| two conditions in an `OR`, such as a closed room or one without a booking | 32 to 42 ms        | 56 to 72 ms            |

When 100 rooms have all of the bookings and links, a single condition takes up to 99 ms for a page and up to 62 ms for the number.

A form offers the [rooms that are still free](fields.md#offer-the-records-that-are-still-free) in 3 ms, and in up to 70 ms when 20,000 taken rooms stand before the first free one. A save asks the condition in 2 ms.

## After a deletion

- A record that was [deleted for good](storage.md#delete-a-record-for-good) cannot come back, and its ID stays taken.
- No page lists the deletions that have not ended. The log names each one whose removal failed.
- After a [rollback](storage.md#after-a-rollback) to a release without works, the text and the file of a work can keep a record that the older release deletes.
- After a [rollback](storage.md#after-a-rollback) to a release without shared views, the views that a person shared keep their name until the newer release forgets this person again.
- A script that calls `import` of Domain with values of a record during its deletion or after it brings them back. [`bring`](moving.md) leaves a deleted record out.

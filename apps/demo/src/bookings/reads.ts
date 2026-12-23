import { make } from '@alchemy.run/domain/EffectUI';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import { Query } from 'effect/ui';
import { DemoApi } from '../demo.ts';

export const demo = make(DemoApi);

const untilReachable = (result: AsyncResult.AsyncResult<unknown, { readonly _tag: string }>) =>
	AsyncResult.isFailure(result) &&
	Option.exists(AsyncResult.error(result), ({ _tag }) => _tag === 'Unknown' || _tag === 'TimedOut')
		? '2 seconds'
		: undefined;

const options = { staleTime: 0, refetchInterval: untilReachable } as const;

export class ReadBookingPage extends Query.Service<ReadBookingPage>()('bookings/ReadBookingPage', {
	args: demo.BookingPage.args,
	success: demo.BookingPage.success,
	error: demo.BookingPage.error,
	...options,
	idleTimeToLive: '1 second'
}) {}

export class CountBookings extends Query.Service<CountBookings>()('bookings/CountBookings', {
	args: demo.BookingCount.args,
	success: demo.BookingCount.success,
	error: demo.BookingCount.error,
	...options,
	persist: true
}) {}

export class FindLastBookingPage extends Query.Service<FindLastBookingPage>()(
	'bookings/FindLastBookingPage',
	{
		args: demo.BookingLastPage.args,
		success: demo.BookingLastPage.success,
		error: demo.BookingLastPage.error,
		...options
	}
) {}

export class ReadBooking extends Query.Service<ReadBooking>()('bookings/ReadBooking', {
	args: demo.BookingRecord.args,
	success: demo.BookingRecord.success,
	error: demo.BookingRecord.error,
	...options
}) {}

export class ReadBookingOptions extends Query.Service<ReadBookingOptions>()(
	'bookings/ReadBookingOptions',
	{
		args: demo.BookingOptions.args,
		success: demo.BookingOptions.success,
		error: demo.BookingOptions.error,
		...options
	}
) {}

export type BookingOptions = typeof ReadBookingOptions.success.Type;

export const bookingReads = [
	ReadBookingPage,
	CountBookings,
	FindLastBookingPage,
	ReadBooking
] as const;

export const BookingReads = Layer.mergeAll(
	ReadBookingPage.toLayer(demo.BookingPage),
	CountBookings.toLayer(demo.BookingCount),
	FindLastBookingPage.toLayer(demo.BookingLastPage),
	ReadBooking.toLayer(demo.BookingRecord),
	ReadBookingOptions.toLayer(demo.BookingOptions)
);

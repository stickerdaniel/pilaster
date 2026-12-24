import { bindFields, fieldTypes } from '#repo/fields';
import { DemoAdmin } from '../admin.ts';
import { Bookings, Create, Decline } from './Bookings.ts';

const fields = bindFields(DemoAdmin, fieldTypes);

export const bookingFields = fields.of(Bookings);
export const bookingInputs = fields.inputs(Create);
export const declineInputs = fields.inputs(Decline);

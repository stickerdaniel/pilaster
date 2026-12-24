import { recordsOf } from '#repo/source-domain';
import { ActingPerson, CurrentPerson, holds } from './acting.ts';

export const Records = recordsOf({ session: ActingPerson, person: CurrentPerson, holds });

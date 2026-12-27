import { recordsOf } from 'pilaster/domain';
import { CurrentPerson, SignedIn } from './session.ts';

export const holds = () => () => true;
export const Records = recordsOf({ session: SignedIn, person: CurrentPerson, holds });

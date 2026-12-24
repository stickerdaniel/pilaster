import * as Layer from 'effect/Layer';
import { Sessions, SignedInApp, SignIn } from '#repo/ui';
import { SessionEnded } from './acting.ts';
import { App } from './App.ts';
import { ChoosePerson } from './ChoosePerson.ts';
import { HOME } from './routes.ts';

export const DemoSessions = Sessions.layer({ ended: SessionEnded, home: HOME });

export const DemoPages = Layer.merge(SignedInApp.toLayer(App), SignIn.toLayer(ChoosePerson));

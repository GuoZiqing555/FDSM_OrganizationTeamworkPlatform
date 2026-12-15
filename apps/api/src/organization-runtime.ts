import { createHash } from 'node:crypto';
import {one} from './db';
import { featureSettings } from './feature-settings';
import { organizationBrand } from './deployed-organization';
import { organizationAppearance, personalAppearance } from './organization-profile';
import {organizationPermissionsFor} from './organization-permissions';
import type { Actor } from './security';

export async function organizationLoginBrand(){
  const brand=organizationBrand();
  // The deployment keeps the activation digest across restarts, even after it is claimed.
  const activation_available=brand.managed&&!!process.env.ORG_ACTIVATION_DIGEST&&
    !(await one('SELECT 1 FROM deployment_activation WHERE id=1'));
  return {...brand,activation_available};
}

export async function organizationRuntime(actor: Actor) {
  const features=featureSettings();
  const appearance=await organizationAppearance();
  const [personal_appearance,permissions,brand]=await Promise.all([
    personalAppearance(actor,appearance),
    actor.anonymous?undefined:organizationPermissionsFor(actor),
    organizationLoginBrand(),
  ]);
  const snapshot = {
    features,
    brand,
    appearance,
    personal_appearance,
    actor: actor.anonymous ? null : {...actor, permissions},
  };
  return {
    ...snapshot,
    revision: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),
  };
}

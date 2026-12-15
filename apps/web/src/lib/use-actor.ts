'use client';
import {useOrganizationRuntime} from './organization-runtime';

export function useActor(){
 return useOrganizationRuntime().snapshot?.actor??null;
}

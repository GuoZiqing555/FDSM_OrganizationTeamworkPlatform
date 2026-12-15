'use client';
import {useParams} from '@/lib/tenant-navigation';
import {SharedResource} from '@/components/shared-resource';
export default function Page(){const {token}=useParams<{token:string}>();return <SharedResource kind="documents" token={token}/>;}

'use client';

import {useParams} from '@/lib/tenant-navigation';
import {EventWorkspace} from '@/components/event-workspace';

export default function EventPage(){
 const {id}=useParams<{id:string}>();
 return <EventWorkspace key={id} id={id}/>;
}

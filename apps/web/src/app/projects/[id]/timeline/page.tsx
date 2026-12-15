'use client';

import {useParams} from '@/lib/tenant-navigation';
import {ProjectCalendarWorkspace} from '@/components/project-calendar-workspace';

export default function ProjectTimelinePage(){
 const {id}=useParams<{id:string}>();
 return <ProjectCalendarWorkspace key={id} id={id}/>;
}

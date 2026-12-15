'use client';

import {useParams} from '@/lib/tenant-navigation';
import {ProjectSummaryWorkspace} from '@/components/project-summary-workspace';

export default function ProjectSummaryPage(){
 const {id}=useParams<{id:string}>();
 return <ProjectSummaryWorkspace key={id} id={id}/>;
}

'use client';

import {useParams} from '@/lib/tenant-navigation';
import {ProjectWorkspace} from '@/components/project-workspace';

export default function ProjectPage(){
 const {id}=useParams<{id:string}>();
 return <ProjectWorkspace key={id} id={id}/>;
}

'use client';
import {useParams} from '@/lib/tenant-navigation';
import dynamic from 'next/dynamic';
import {Shell} from '@/components/shell';
import {adminSections} from '@/lib/admin-sections';
const People=dynamic(()=>import('@/components/admin-people').then(m=>m.AdminPeople));
const Permissions=dynamic(()=>import('@/components/organization-permission-settings').then(m=>m.OrganizationPermissionSettings));
const Departments=dynamic(()=>import('@/components/department-settings').then(m=>m.DepartmentSettings));
const Roster=dynamic(()=>import('@/components/semester-roster').then(m=>m.SemesterRoster));
const Workdays=dynamic(()=>import('@/components/workday-settings').then(m=>m.WorkdaySettings));
const Records=dynamic(()=>import('@/components/admin-records').then(m=>m.AdminRecords));
const Storage=dynamic(()=>import('@/components/storage-management').then(m=>m.StorageManagement));
const Reminders=dynamic(()=>import('@/components/reminder-settings').then(m=>m.ReminderSettings));
const sections:Record<string,()=>React.ReactNode>={
 people:()=> <People/>,permissions:()=> <Permissions/>,departments:()=> <Departments/>,
 roster:()=> <section className="panel roster-panel"><Roster/></section>,
 workdays:()=> <Workdays/>,audit:()=> <Records kind="audit"/>,
 'recycle-bin':()=> <Records kind="recycle-bin"/>,storage:()=> <Storage/>,reminders:()=> <Reminders/>,
};
export default function AdminSectionPage(){
 const {section}=useParams<{section:string}>(),entry=adminSections.find(s=>s.key===section);
 return <Shell title={entry?.title||'管理设置'} className={section==='roster'?'roster-workspace':''}>
  <div key={section}>{sections[section]?.()}</div>
 </Shell>;
}

import {currentSemester} from './semesters';
export function personAppointments(person:any,currentOnly:boolean){
 const term=currentSemester();
 const appointments=person.appointments||person.current_appointments||((person.org_unit||person.department)?[{department:person.org_unit||person.department,position:person.position||person.identity,semester_year:term.semester_year,semester_season:term.semester_season}]:[]);
 return currentOnly?appointments.filter((a:any)=>a.semester_year===term.semester_year&&a.semester_season===term.semester_season&&a.position!=='观察员'):appointments;
}
export function filterAssignees(people:any[],currentOnly:boolean,departments:string[],tags:string[],search:string,positions:string[]=[]){
 const needle=search.trim().toLocaleLowerCase();
 return people.filter(p=>{
   const appointments=personAppointments(p,currentOnly);
   return (!currentOnly||appointments.length>0)&&(!departments.length||appointments.some((a:any)=>departments.includes(a.department)))&&(!positions.length||appointments.some((a:any)=>positions.includes(a.position)))&&tags.every(tag=>p.tags?.includes(tag))&&`${p.display_name} ${p.username||''}`.toLocaleLowerCase().includes(needle);
 });
}

export function appointmentPositions(people:any[],currentOnly:boolean){
 const found=new Set<string>();
 for(const person of people)for(const appointment of personAppointments(person,currentOnly))if(appointment.position)found.add(appointment.position);
 return [...found].sort((a,b)=>a.localeCompare(b,'zh-CN'));
}

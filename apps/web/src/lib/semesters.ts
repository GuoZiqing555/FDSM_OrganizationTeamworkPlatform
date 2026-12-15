import {currentSemester,semesterRank,semesterLabel as formatSemester,type Semester} from '../../../../packages/organization-assembly/semesters.cjs';
export {currentSemester,semesterRank,type Semester};

export const semesterKey=(p:Semester)=>`${p.semester_year}-${p.semester_season}`;
export function semesterLabel(p:Semester=currentSemester()){return formatSemester(p);}

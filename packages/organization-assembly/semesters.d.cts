export type Semester={semester_year:number;semester_season:string};
export function currentSemester(now?:Date):Semester;
export function semesterRank(term:Semester):number;
export function semesterLabel(term:Semester):string;

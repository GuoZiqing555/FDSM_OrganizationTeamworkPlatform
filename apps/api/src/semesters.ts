import {BadRequestException} from '@nestjs/common';
import {currentSemester,semesterRank,semesterLabel,type Semester} from '../../../packages/organization-assembly/semesters.cjs';
export {currentSemester,semesterRank,semesterLabel};

export function semesterFields(body:any,before?:any){
 const current=before||currentSemester();
 const year=body.semester_year===undefined?current.semester_year:body.semester_year;
 const season=body.semester_season===undefined?current.semester_season:body.semester_season;
 if(!Number.isInteger(year)||year<1900||year>2199)throw new BadRequestException('学期年份须为 1900 至 2199 的整数');
 if(!['spring','autumn'].includes(season))throw new BadRequestException('请选择春季或秋季学期');
 let completion=before?.completion_override??null;
 if(body.completion_override!==undefined){
   if(body.completion_override!==null&&typeof body.completion_override!=='boolean')throw new BadRequestException('结束状态无效');
   completion=body.completion_override;
 }else if(body.status!==undefined){
   if(['completed','archived'].includes(body.status))completion=true;
   else if(before&&['planning','active'].includes(body.status))completion=false;
 }
 return {semester_year:year,semester_season:season,completion_override:completion};
}
export function withSemester<T extends Record<string,any>&Semester>(project:T,now=new Date()){
 const old=semesterRank(project)<semesterRank(currentSemester(now));
 const ended=project.system_key?false:project.completion_override??(['completed','archived'].includes(project.status)||old);
 return {...project,semester_label:semesterLabel(project),is_ended:ended,ended_automatically:ended&&project.completion_override==null&&old};
}

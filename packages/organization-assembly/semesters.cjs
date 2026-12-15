'use strict';

// Both clients and the API use Shanghai time. January belongs to the preceding autumn.
function currentSemester(now=new Date()){
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Shanghai',year:'numeric',month:'numeric'}).formatToParts(now);
 const year=Number(parts.find(p=>p.type==='year').value),month=Number(parts.find(p=>p.type==='month').value);
 return {semester_year:month===1?year-1:year,semester_season:month>=2&&month<=7?'spring':'autumn'};
}
function semesterRank(p){return p.semester_year*2+(p.semester_season==='autumn'?1:0);}
function semesterLabel(p){return `${String(p.semester_year).slice(-2)}年${p.semester_season==='spring'?'春季':'秋季'}学期`;}

module.exports={currentSemester,semesterRank,semesterLabel};

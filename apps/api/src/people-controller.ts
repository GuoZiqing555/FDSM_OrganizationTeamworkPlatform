import { personContacts, saveMyContacts, savePersonContacts, mayReadContacts } from './person-contacts';
import { semesterRoster, previewSemesterRoster, applySemesterRoster } from './semester-roster';
import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { type Request } from 'express';
import { many } from './db';
import { requireRole } from './security';
import { changePassword, changeUsername, createAccount, deleteAccount, updateAccount, resetAccountPassword } from './accounts';
import { limitedUpload } from './upload-options';
import { importPeopleWorkbook } from './sources';
import { createPersonProfile, listPersonProfiles, personProfile, deletePersonProfile } from './people';
import { organizationPermissionsFor, permissionSettings, savePermissionSettings } from './organization-permissions';
import { structureSettings, saveStructureSettings, termDepartments, semesterStructure, termIdentity } from './semester-structure';
import { currentSemester, semesterFields } from './semesters';
import { departmentNames, adminDepartments, createDepartment, updateDepartment, deleteDepartment } from './departments';
import { setPersonTags } from './assistance';
import { directoryPeople, personDirectoryDetail, saveAppointments, saveProfileTags } from './directory';
import { who } from './request-actor';

@Controller('api')
export class PeopleController {
  @Get('admin/semester-roster') roster(@Req() req:Request,@Query() query:any){return semesterRoster(who(req),{...query,semester_year:query.semester_year===undefined?undefined:Number(query.semester_year)});}

  @Post('admin/semester-roster/preview') rosterPreview(@Req() req:Request,@Body() body:any){return previewSemesterRoster(who(req),body);}

  @Post('admin/semester-roster/apply') rosterApply(@Req() req:Request,@Body() body:any){return applySemesterRoster(who(req),body);}

  @Get('admin/semester-structure') structure(@Req() req:Request,@Query() query:any){return structureSettings(who(req),query);}

  @Patch('admin/semester-structure') structureSave(@Req() req:Request,@Body() body:any){return saveStructureSettings(who(req),body);}

  @Get('admin/organization-permissions') permissionSettings(@Req() req:Request){return permissionSettings(who(req));}

  @Patch('admin/organization-permissions') permissionSave(@Req() req:Request,@Body() body:any){return savePermissionSettings(who(req),body);}

  @Get('admin/departments') departmentsAdmin(@Req() req:Request){return adminDepartments(who(req));}

  @Post('admin/departments') departmentCreate(@Req() req:Request,@Body() body:any){return createDepartment(who(req),body);}

  @Patch('admin/departments/:id') departmentUpdate(@Req() req:Request,@Param('id') id:string,@Body() body:any){return updateDepartment(who(req),id,body);}

  @Delete('admin/departments/:id') departmentDelete(@Req() req:Request,@Param('id') id:string,@Query('version') version:string){return deleteDepartment(who(req),id,Number(version));}

  @Get('departments') departments(@Query() query:any) { return query.semester_year?termDepartments(semesterFields({...query,semester_year:Number(query.semester_year)})):departmentNames(); }

  @Get('me/contacts') myContacts(@Req() req:Request){return personContacts(who(req),who(req).id);}

  @Patch('me/contacts') myContactsSave(@Req() req:Request,@Body() body:any){return saveMyContacts(who(req),body);}

  @Get('directory/:id/contacts') contacts(@Req() req:Request,@Param('id') id:string){return personContacts(who(req),id);}

  @Patch('directory/:id/contacts') updateContacts(@Req() req:Request,@Param('id') id:string,@Body() body:any){return savePersonContacts(who(req),id,body);}

  @Get('me') async me(@Req() req: Request) { const actor=who(req);return {...actor,permissions:await organizationPermissionsFor(actor)}; }

  @Patch('me/password') password(@Req() req: Request, @Body() body: any) {
    return changePassword(who(req),body?.current_password,body?.new_password);
  }

  @Patch('me/username') username(@Req() req: Request, @Body() body: any) { return changeUsername(who(req),body?.username); }

  @Get('people') async people(@Req() req: Request, @Query() query: any) {
    requireRole(who(req),'admin','manager','teacher');
    // Keep the administrator list lightweight. Full directory data (projects,
    // tasks and appointments) is loaded only when the directory is opened.
    const search=typeof query?.search==='string'?query.search.trim().slice(0,120).toLowerCase():'';
    const parsedLimit=Number(query?.limit),parsedOffset=Number(query?.offset);
    const limit=Number.isFinite(parsedLimit)&&parsedLimit>0?Math.min(Math.floor(parsedLimit),200):null;
    const offset=Number.isFinite(parsedOffset)&&parsedOffset>0?Math.floor(parsedOffset):0;
    const paging=limit===null?'':` LIMIT ${limit} OFFSET ${offset}`;
    const term=currentSemester(),structure=await semesterStructure(term);
    const rows=await many<any>(`SELECT a.id,a.username,a.role,a.identity,a.display_name,a.org_unit,
      COALESCE((SELECT json_agg(json_build_object('department',d.name,'position',r.position)) FROM person_appointments r
        JOIN department_terms d ON d.id=r.department_term_id WHERE r.person_id=p.id AND d.semester_year=$2 AND d.semester_season=$3),'[]'::json) AS appointments,
      p.id AS person_id,p.version AS person_version,
      COALESCE((SELECT json_agg(t.name ORDER BY t.name)
        FROM person_tags pt JOIN tags t ON t.id=pt.tag_id
        WHERE pt.person_id=p.id AND t.archived_at IS NULL),'[]'::json) AS personal_tags
      FROM accounts a LEFT JOIN persons p ON p.account_id=a.id AND p.deleted_at IS NULL
      WHERE a.deleted_at IS NULL AND ($1='' OR strpos(lower(a.display_name),$1)>0 OR strpos(lower(a.username),$1)>0)
      ORDER BY a.display_name,a.id${paging}`,[search,term.semester_year,term.semester_season]);
    return rows.map(({appointments,...row})=>row.role==='admin'?row:{...row,...termIdentity(appointments,structure)});
  }

  @Post('people') createPerson(@Req() req: Request, @Body() body: any) { return createAccount(who(req), body); }

  @Patch('people/:id') updatePerson(@Req() req: Request, @Param('id') id: string, @Body() body: any) { return updateAccount(who(req), id, body); }

  @Delete('people/:id') deletePerson(@Req() req: Request, @Param('id') id: string) { return deleteAccount(who(req), id); }

  @Post('people/:id/reset-password') resetPersonPassword(@Req() req: Request, @Param('id') id: string) { return resetAccountPassword(who(req), id); }

  @Get('people/profiles') profiles(@Req() req: Request) { return listPersonProfiles(who(req)); }

  @Post('people/profiles') profileCreate(@Req() req: Request, @Body() body: any) { return createPersonProfile(who(req),body); }

  @Get('people/profiles/:id') profile(@Req() req: Request, @Param('id') id: string) { return personProfile(who(req),id); }

  @Delete('people/profiles/:id') profileDelete(@Req() req: Request, @Param('id') id: string) { return deletePersonProfile(who(req),id); }

  @Post('people/import') @UseInterceptors(limitedUpload(20 * 1024 * 1024))
  peopleImport(@Req() req: Request, @UploadedFile() file: Express.Multer.File) { return importPeopleWorkbook(who(req),file); }

  @Get('directory') directory(@Req() req:Request,@Query() query:any){return directoryPeople(who(req),query);}

  @Get('directory/:id') async directoryPerson(@Req() req:Request,@Param('id') id:string){const person=await personDirectoryDetail(who(req),id);return {...person,can_view_contacts:await mayReadContacts(who(req),person.account_id)};}

  @Patch('directory/:id/appointments') directoryAppointments(@Req() req:Request,@Param('id') id:string,@Body() body:any){return saveAppointments(who(req),id,body);}

  @Patch('directory/:id/tags') directoryTags(@Req() req:Request,@Param('id') id:string,@Body() body:any){return setPersonTags(who(req),id,body.tags);}

  @Patch('directory/:id/profile-tags') directoryProfileTags(@Req() req:Request,@Param('id') id:string,@Body() body:any){return saveProfileTags(who(req),id,body);}
}

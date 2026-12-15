import {describe,it,expect} from 'vitest';
import {currentSemester,semesterFields,withSemester} from './semesters';

describe('project semesters',()=>{
 it.each([
  ['2026-01-31T15:59:59Z',2025,'autumn'],['2026-01-31T16:00:00Z',2026,'spring'],
  ['2026-07-31T15:59:59Z',2026,'spring'],['2026-07-31T16:00:00Z',2026,'autumn'],
  ['2026-12-31T16:00:00Z',2026,'autumn'],['2026-09-27T00:00:00Z',2026,'autumn'],
 ])('uses Shanghai boundary %s',(date,year,season)=>{expect(currentSemester(new Date(date))).toEqual({semester_year:year,semester_season:season});});
 it('re-evaluates automatic completion, but respects manual overrides',()=>{
  const p={semester_year:2026,semester_season:'spring',completion_override:null,status:'planning'};
  expect(withSemester(p,new Date('2026-07-31T15:59:59Z')).is_ended).toBe(false);
  expect(withSemester(p,new Date('2026-07-31T16:00:00Z')).is_ended).toBe(true);
  expect(withSemester({...p,completion_override:false},new Date('2028-09-01')).is_ended).toBe(false);
  expect(withSemester({...p,completion_override:true},new Date('2026-03-01')).is_ended).toBe(true);
  expect(withSemester({...p,system_key:'unclassified'},new Date('2028-09-01')).is_ended).toBe(false);
 });
 it('validates fields and preserves completion on unrelated edits',()=>{
  expect(()=>semesterFields({semester_year:26})).toThrow();
  expect(()=>semesterFields({semester_season:'winter'})).toThrow();
  expect(()=>semesterFields({completion_override:'false'})).toThrow();
  const before={semester_year:2024,semester_season:'spring',completion_override:false};
  expect(semesterFields({name:'新名字'},before).completion_override).toBe(false);
  expect(semesterFields({status:'completed'},before).completion_override).toBe(true);
  expect(semesterFields({status:'active'},before).completion_override).toBe(false);
  expect(semesterFields({status:'planning'}).completion_override).toBe(null);
 });
});

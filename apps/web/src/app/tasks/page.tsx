'use client';
import {Shell} from '@/components/shell';
import {PersonalTasks} from '@/components/personal-tasks';
export default function TasksPage(){return <Shell title="我的待办"><section className="panel"><PersonalTasks/></section></Shell>;}

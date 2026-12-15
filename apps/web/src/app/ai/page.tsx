'use client';
import {Shell} from '@/components/shell';
import {AssistantDock} from '@/components/assistant-dock';
import {useActor} from '@/lib/use-actor';
export default function AiPage(){const actor=useActor();return <Shell title="AI 工作区" header="none" className="assistant-shell">{actor?<AssistantDock expanded/>:<p className="muted">正在读取账号…</p>}</Shell>;}

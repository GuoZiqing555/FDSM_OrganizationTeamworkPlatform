import {approvalParts} from '@/lib/approval-values';
import type {DiffRow} from '@/lib/proposal-groups';
import {assistantDisplayText} from '@/lib/assistant-display';
export function ApprovalValue({row,side}:{row:DiffRow;side:'before'|'after'}){return <div className="approval-value">{approvalParts(row,side).map((part,i)=><div className="approval-value-line" key={i}>{part.text&&<span>{assistantDisplayText(part.text)}</span>}{part.badge&&<span className={`approval-badge tone-${part.tone}`}><i aria-hidden="true"/>{part.badge}</span>}{part.hint&&<small>{part.hint}</small>}</div>)}</div>;}

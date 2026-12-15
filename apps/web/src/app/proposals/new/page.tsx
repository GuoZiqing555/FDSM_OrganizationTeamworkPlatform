'use client';

import { useState } from 'react';
import { useRouter } from '@/lib/tenant-navigation';
import { FileUp, Sparkles, FileText } from 'lucide-react';
import { api, post } from '@/lib/api';
import { Shell } from '@/components/shell';

export default function NewSource() {
  const router = useRouter();
  const [file,setFile] = useState<File|null>(null);
  const [text,setText] = useState('');
  const [title,setTitle] = useState('');
  const [busy,setBusy] = useState(false);
  const [step,setStep] = useState('');
  const [error,setError] = useState('');
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      setStep('正在保存原始来源…');
      let source:any;
      if (file) { const form = new FormData(); form.append('file',file); source = await api('sources/file', { method:'POST', body:form }); }
      else source = await post('sources/text', { title:title || '快速记录', text });
      setStep('正在打开 AI 工作区…');
      router.push(`/ai?source=${source.id}`);
    } catch(e:any) { setError(e.message); setBusy(false); setStep(''); }
  }
  return <Shell title="导入纪要">
    <div className="upload-layout"><section className="panel upload-panel"><div className="eyebrow">SOURCE IMPORT</div><h2>从一份材料开始</h2><p>上传 DOCX 或 TXT 纪要，或直接粘贴一段工作记录。系统会先保存来源，再生成待审核建议。</p><form onSubmit={submit}><label className="dropzone"><input type="file" accept=".docx,.txt" onChange={e => setFile(e.target.files?.[0] || null)}/><FileUp size={35}/><strong>{file ? file.name : '选择纪要文件'}</strong><span>支持 DOCX、TXT，单文件不超过 20 MB</span></label><div className="divider"><span>或输入文字</span></div><label>记录标题<input value={title} onChange={e => setTitle(e.target.value)} placeholder="例如：本周例会" disabled={!!file}/></label><label>记录内容<textarea value={text} onChange={e => setText(e.target.value)} disabled={!!file} rows={8} placeholder="粘贴会议纪要、工作安排或一段自然语言更新…"/></label>{error && <div className="error-box">{error}</div>}<button className="btn btn-primary wide" disabled={busy || (!file && !text.trim())}><Sparkles size={17}/>{busy ? step : '保存并生成维护建议'}</button></form></section><aside className="upload-guide"><div className="guide-icon"><FileText size={25}/></div><h3>审核后才会生效</h3><p>解析结果会以逐条建议的形式出现。每条建议显示来源段落、建议内容及风险级别。</p><ul><li>未确定的日期与人员会保持待定</li><li>备选想法不会直接变成活动</li><li>可以只审核一部分，稍后继续</li><li>原文件会保留，解析失败也不会丢失</li></ul></aside></div>
  </Shell>;
}

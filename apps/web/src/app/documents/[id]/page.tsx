'use client';
import { useParams } from '@/lib/tenant-navigation';
import { Shell } from '@/components/shell';
import { OnlineDocumentEditor } from '@/components/online-document-editor';
export default function DocumentDetailPage() { const params = useParams<{ id: string }>(); return <Shell title="在线文档" header="none"><OnlineDocumentEditor id={params.id} /></Shell>; }

import {Suspense} from 'react';
export default function GalleryLayout({children}:{children:React.ReactNode}){return <Suspense fallback={<p>正在打开图片库…</p>}>{children}</Suspense>;}

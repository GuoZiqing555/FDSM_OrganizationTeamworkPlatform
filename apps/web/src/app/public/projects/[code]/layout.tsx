import type {Metadata} from 'next';
import type {ReactNode} from 'react';

export const metadata:Metadata={title:'公开分享',referrer:'no-referrer',robots:{index:false,follow:false}};
export default function PublicShareLayout({children}:{children:ReactNode}){return children;}

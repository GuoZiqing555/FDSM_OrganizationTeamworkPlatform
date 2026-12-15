import {CalendarDays,Clock,MapPin,FileText,Upload,AlignLeft,Megaphone,Link,ShieldCheck,Camera,Image,Presentation,Mic,Users,UserRound,ClipboardCheck,Droplets,Plug,Gift,Award,Flag,Receipt,Send,NotebookPen,GraduationCap,Ticket,Square,Volume2,Handshake,FolderPlus,Headphones,Gamepad2,Smartphone,Pencil,Ruler,Plane,Video,Package,Monitor,FileCheck,BookOpen,Trophy,MousePointer2,Car,Home,Coffee,Cookie,Utensils,UserRoundSearch} from 'lucide-react';
const icons:Record<string,typeof Camera>={
 document:FileText,'material-camera':Camera,'work-report':ClipboardCheck,'meeting-minutes':NotebookPen,
 outreach:Handshake,initiation:FolderPlus,insurance:ShieldCheck,filing:FileCheck,transport:Car,accommodation:Home,defense:Presentation,video:Video,closure:FileCheck,
 'material-exam':FileText,'material-scores':ClipboardCheck,'material-paper':BookOpen,'material-stationery':Pencil,'material-games':Gamepad2,'material-app':Smartphone,'material-headphones':Headphones,'material-earplugs':Volume2,'material-kt':Ruler,'material-drone':Plane,'material-youth-committee':Flag,'material-drinks':Droplets,'material-snacks':Cookie,'material-meal':Utensils,'material-clicker':MousePointer2,'material-board':Presentation,
 'person-scorekeeper':NotebookPen,'person-technician':Monitor,'person-drone-pilot':Plane,'person-competitor':Trophy,'person-mover':Package,'person-little-red':UserRoundSearch,'person-volunteer':Users,'person-interviewee':UserRoundSearch,
 file:Upload,note:AlignLeft,date:CalendarDays,time:Clock,venue:MapPin,plan:FileText,registration:Link,notice:Megaphone,security:ShieldCheck,
 namecards:Ticket,poster:Image,lecturer:GraduationCap,leaders:Users,expense:Receipt,post:Send,news:FileText,upload:Camera,
 'material-0':Presentation,'material-2':Droplets,'material-3':Plug,'material-4':Mic,'material-5':ClipboardCheck,'material-6':FileText,'material-7':Volume2,'material-8':Flag,'material-10':FileText,'material-11':Square,'material-12':Flag,'material-13':Award,'material-14':Award,'material-15':Receipt,'material-16':Gift,'material-17':Award,
 'person-2':Camera,'person-3':NotebookPen,'person-4':Users,'person-5':Mic,'person-6':UserRound,'person-7':UserRound,'person-8':ClipboardCheck,'person-9':Flag,
};
export function TaskMark({templateKey,state='todo'}:{templateKey?:string;state?:string}){
 const Icon=templateKey?icons[templateKey]:undefined;
 return <i className="task-mark" data-task-state={state} aria-hidden="true">{Icon?<Icon strokeWidth={1.9}/>:null}</i>;
}

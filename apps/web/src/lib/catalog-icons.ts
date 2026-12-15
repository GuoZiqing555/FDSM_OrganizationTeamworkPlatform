import {
  Building2, CalendarCheck, CalendarDays, Database, FilePenLine,
  FileText, FolderKanban, FolderOpen, HardDrive, HeartHandshake, History,
  Images, LayoutDashboard, ListTodo, Megaphone, Palette, PanelsTopLeft, RotateCcw,
  Settings2, Shield, ShieldCheck, SlidersHorizontal, Sparkles, Users,
  Puzzle, type LucideIcon,
} from 'lucide-react';

// Keep named imports for tree shaking. Verify every configured icon in assembly.test.
export const catalogIcons: Readonly<Record<string, LucideIcon>> = {
  Building2, CalendarCheck, CalendarDays, Database, FilePenLine,
  FileText, FolderKanban, FolderOpen, HardDrive, HeartHandshake, History,
  Images, LayoutDashboard, ListTodo, Megaphone, Palette, PanelsTopLeft, RotateCcw,
  Settings2, Shield, ShieldCheck, SlidersHorizontal, Sparkles, Users,
};

export function catalogIcon(name?: string) {
  return name && Object.hasOwn(catalogIcons, name) ? catalogIcons[name] : Puzzle;
}

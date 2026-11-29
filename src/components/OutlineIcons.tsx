// heroicons 24/outline → lucide-react 适配层。
// 图标库收敛：全项目统一使用 lucide-react，本文件保留 heroicons 的命名习惯
// 与 1.5 描边视觉（lucide 默认 2），存量组件只需改 import 来源，JSX 无需变动。
import {
  AlertTriangle,
  ArrowLeft,
  BarChart,
  Calendar,
  CheckCircle,
  Clipboard,
  Clock,
  Eye,
  EyeOff,
  FileText,
  Film,
  Filter,
  Flame,
  Folder,
  Globe,
  Link,
  type LucideIcon,
  type LucideProps,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  Star,
  Tag,
  Trash2,
  Video,
  X,
  XCircle,
} from 'lucide-react';

function outline(Icon: LucideIcon) {
  function OutlineIcon(props: LucideProps) {
    return <Icon strokeWidth={1.5} {...props} />;
  }
  return OutlineIcon;
}

export const CalendarIcon = outline(Calendar);
export const FireIcon = outline(Flame);
export const FunnelIcon = outline(Filter);
export const LanguageIcon = outline(Globe);
export const StarIcon = outline(Star);
export const TagIcon = outline(Tag);
export const XMarkIcon = outline(X);

export const ClipboardIcon = outline(Clipboard);
export const EyeIcon = outline(Eye);
export const EyeSlashIcon = outline(EyeOff);
export const LinkIcon = outline(Link);

export const ArrowPathIcon = outline(RefreshCw);
export const CheckCircleIcon = outline(CheckCircle);
export const ClockIcon = outline(Clock);
export const ExclamationTriangleIcon = outline(AlertTriangle);
export const MagnifyingGlassIcon = outline(Search);
export const PlayIcon = outline(Play);
export const XCircleIcon = outline(XCircle);

export const ChartBarIcon = outline(BarChart);
export const DocumentTextIcon = outline(FileText);
export const FilmIcon = outline(Film);
export const FolderIcon = outline(Folder);
export const TrashIcon = outline(Trash2);
export const VideoCameraIcon = outline(Video);

export const ArrowLeftIcon = outline(ArrowLeft);
export const ShieldExclamationIcon = outline(ShieldAlert);

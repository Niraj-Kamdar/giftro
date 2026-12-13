// The only module that imports lucide.
//
// Everything else imports from here, so the icon vocabulary is a list you can
// read in one place and swapping an icon is a one-line change rather than a
// grep across thirteen files. It also stops the same lucide icon being pulled
// in under two different names, which is how `Github` and `Twitter` — both
// deprecated upstream — survived as long as they did.
//
// Brand marks are not lucide. They come from `lib/comms.ts`, because the banner
// canvas draws the same geometry on its way to becoming a GIF.

export {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Award,
  BadgeCheck,
  Bell,
  Boxes,
  Building2,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Dices,
  Download,
  ExternalLink,
  Eye,
  Github,
  GripVertical,
  Heart,
  IdCard,
  ImagePlus,
  Loader2,
  LogOut,
  Mail,
  MapPin,
  Pause,
  Pencil,
  PenLine,
  Pin,
  PinOff,
  Play,
  Plus,
  Printer,
  QrCode,
  Rocket,
  Save,
  ScrollText,
  Search,
  Share2,
  Sigma,
  Signal,
  Sparkles,
  Stamp,
  Terminal,
  Trash2,
  TrendingUp,
  Trophy,
  User,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react'

import {
  Award,
  Boxes,
  CalendarDays,
  IdCard,
  MapPin,
  PenLine,
  Rocket,
  Trophy,
  Users,
} from 'lucide-react'
import { MARKS, MARK_STROKE, MARK_VIEWBOX, type Mark } from '../lib/comms'

type IconProps = { className?: string; style?: React.CSSProperties }

/**
 * A brand mark from `lib/comms.ts`.
 *
 * Filled marks take `currentColor` as their fill and stroked ones as their
 * stroke, so either kind inherits colour the way a lucide icon does and can be
 * dropped in beside one.
 */
export function MarkIcon({ mark, className, style }: IconProps & { mark: Mark }) {
  const paint =
    mark.mode === 'fill'
      ? { fill: 'currentColor' }
      : {
          fill: 'none' as const,
          stroke: 'currentColor',
          strokeWidth: MARK_STROKE,
          strokeLinecap: 'round' as const,
          strokeLinejoin: 'round' as const,
        }

  return (
    <svg
      viewBox={`0 0 ${MARK_VIEWBOX} ${MARK_VIEWBOX}`}
      className={className}
      style={style}
      {...paint}
      aria-hidden
    >
      {mark.paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}

/**
 * Icons referenced by string, which is how the badge and quest data name them.
 *
 * Brand names resolve to the marks rather than to lucide: lucide deprecated the
 * three brand glyphs it had and never carried the rest, so YouTube and LinkedIn
 * used to render as a globe. `Globe` and `Mail` exist in both and the mark wins,
 * because the canvas can only draw the mark version.
 */
const registry: Record<string, (props: IconProps) => React.ReactNode> = {
  Award,
  CalendarDays,
  IdCard,
  MapPin,
  PenLine,
  Rocket,
  Trophy,
  Users,
  ...Object.fromEntries(
    Object.values(MARKS).map((mark) => [
      mark.name,
      (props: IconProps) => <MarkIcon mark={mark} {...props} />,
    ]),
  ),
}

export function Icon({ name, className, style }: IconProps & { name: string }) {
  const Cmp = registry[name] ?? Boxes
  return <Cmp className={className} style={style} />
}

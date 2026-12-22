import {
  BookOpen,
  LayoutGrid,
  ListChecks,
  Settings,
  Sparkles,
  UserRound,
  Video,
} from '@lucide/vue'

export const navigationItems = [
  { label: '项目介绍', to: '/project', icon: BookOpen },
  {
    label: '全部',
    to: { path: '/overview', query: { type: 'all' } },
    overviewType: 'all',
    icon: LayoutGrid,
  },
  {
    label: '推荐',
    to: { path: '/overview', query: { type: 'search' } },
    overviewType: 'search',
    icon: Sparkles,
  },
  {
    label: 'UP 主',
    to: { path: '/overview', query: { type: 'up' } },
    overviewType: 'up',
    icon: UserRound,
  },
  { label: '视频', to: '/video', icon: Video },
  { label: '任务列表', to: '/tasks', icon: ListChecks },
  { label: 'Cookie 管理', to: '/settings', icon: Settings },
]

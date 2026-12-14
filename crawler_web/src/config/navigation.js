import {
  BookOpen,
  Flame,
  LayoutGrid,
  Search,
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
  { label: '热搜榜单', to: '/hot-search', icon: Flame },
  { label: '搜索历史', to: '/history', icon: Search },
]

import {
  BookOpen,
  ChartNoAxesCombined,
  ChartSpline,
  FileText,
  Search,
  Settings,
} from '@lucide/vue'

export const navigationItems = [
  { label: '项目介绍', to: '/project', icon: BookOpen },
  { label: '数据概览', to: '/overview', icon: ChartNoAxesCombined },
  { label: '数据分析', to: '/analysis', icon: ChartSpline },
  { label: '搜索历史', to: '/history', icon: Search },
  { label: '报告', to: '/reports', icon: FileText },
  { label: '设置', to: '/settings', icon: Settings },
]

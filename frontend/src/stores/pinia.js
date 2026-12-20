import { createPinia, setActivePinia } from 'pinia'

// 共享同一个 Pinia 实例，保证路由守卫、接口层和组件访问同一份状态。
export const pinia = createPinia()

setActivePinia(pinia)

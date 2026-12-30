/**
 * Fastify 后端启动入口。
 * 默认监听 127.0.0.1:8000，与前端 Vite 代理配置保持一致。
 */

import { buildApp } from './app.js'
import { SERVER_CONFIG, validateProductionSecurityConfig } from './config.js'
import { closePrisma, connectDatabase } from './db.js'
import { markInterruptedTasksOnStartup } from './services/taskService.js'

async function start() {
  validateProductionSecurityConfig()
  const app = await buildApp({ logger: true })

  try {
    await connectDatabase()
    try {
      await markInterruptedTasksOnStartup()
    } catch (error) {
      app.log.warn({ err: error }, '清理遗留运行中任务失败（若刚更新 schema，请先执行 prisma:generate）')
    }
    await app.listen({
      host: SERVER_CONFIG.host,
      port: SERVER_CONFIG.port,
    })
  } catch (error) {
    app.log.error(error)
    await closePrisma()
    process.exit(1)
  }

  const shutdown = async () => {
    await app.close()
    await closePrisma()
    process.exit(0)
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

start()

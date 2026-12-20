/**
 * Fastify 后端启动入口。
 * 默认监听 127.0.0.1:8000，与前端 Vite 代理配置保持一致。
 */

import { buildApp } from './app.js'
import { SERVER_CONFIG } from './config.js'
import { closePrisma, connectDatabase } from './db.js'
import { closePythonDaemon, warmupPythonDaemon } from './services/pythonBridge.js'

async function start() {
  const app = await buildApp({ logger: true })

  try {
    await connectDatabase()
    await app.listen({
      host: SERVER_CONFIG.host,
      port: SERVER_CONFIG.port,
    })
    // 后台预热常驻 Python 桥接进程，消除首次 NLP 分类/匹配请求的冷启动延迟。
    warmupPythonDaemon()
  } catch (error) {
    app.log.error(error)
    closePythonDaemon()
    await closePrisma()
    process.exit(1)
  }

  const shutdown = async () => {
    closePythonDaemon()
    await app.close()
    await closePrisma()
    process.exit(0)
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

start()

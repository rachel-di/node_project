import Fastify from 'fastify'
import sensible from '@fastify/sensible'
import Database from 'better-sqlite3'
import { join } from 'node:path'

// ── Infrastructure (adaptateurs concrets) ────────────────────────────────────
import { OllamaLlmClient } from './infrastructure/ollama/client.js'
import { WttrWeatherClient } from './infrastructure/weather/client.js'
import { LocalDocsFileSystem } from './infrastructure/filesystem/docs.js'
import { initSchema, SqliteConversationRepository, SqliteChunkRepository } from './infrastructure/sqlite/repositories.js'

// ── Domaine ──────────────────────────────────────────────────────────────────
import { indexDocs } from './domain/indexer.js'

// ── Adaptateurs HTTP (routes) ────────────────────────────────────────────────
import { healthRoute } from './adapters/http/routes/health.js'
import { chatRouteFactory } from './adapters/http/routes/chat.js'
import { conversationsRouteFactory } from './adapters/http/routes/conversations.js'
import { agentRouteFactory } from './adapters/http/routes/agent.js'
import { ragRouteFactory } from './adapters/http/routes/rag.js'

export async function buildApp(opts = {}) {
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? 'info',
      ...(process.env.NODE_ENV !== 'production'
        ? { transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss' } } }
        : {})
    },
    ...opts
  })

  // ── Instanciation des dépendances (composition root) ───────────────────────
  const db = new Database(process.env.DB_PATH ?? join(process.cwd(), 'data.db'))
  initSchema(db)

  const llm       = new OllamaLlmClient()
  const weather    = new WttrWeatherClient()
  const docs       = new LocalDocsFileSystem()
  const convRepo   = new SqliteConversationRepository(db)
  const chunkRepo  = new SqliteChunkRepository(db)

  // ── Plugins globaux ────────────────────────────────────────────────────────
  await app.register(sensible)

  // ── Routes (chaque factory reçoit ses dépendances par injection) ────────────
  await app.register(healthRoute)
  await app.register(chatRouteFactory(llm))
  await app.register(conversationsRouteFactory(convRepo, llm))
  await app.register(agentRouteFactory(llm, { weather, docs }))
  await app.register(ragRouteFactory(chunkRepo, docs, llm))

  // ── Indexation RAG au démarrage si la collection est vide ──────────────────
  app.addHook('onReady', async () => {
    const count = chunkRepo.countChunks()
    if (count === 0) {
      app.log.info('RAG: aucun chunk en base, indexation des documents...')
      try {
        const { files, chunks } = await indexDocs(chunkRepo, docs, llm)
        app.log.info(`RAG: Indexed ${chunks} chunks from ${files} files`)
      } catch (err) {
        app.log.warn({ err: (err as Error).message }, 'RAG: indexation échouée (docs vides ou Ollama indisponible)')
      }
    } else {
      app.log.info(`RAG: ${count} chunks déjà indexés`)
    }
  })

  // ── Fermeture propre de la DB ──────────────────────────────────────────────
  app.addHook('onClose', () => db.close())

  return app
}

import type { FastifyInstance } from 'fastify'
import type { ChunkRepository, DocsFileSystem, LlmClient } from '../../../domain/ports.js'
import { indexDocs } from '../../../domain/indexer.js'
import { retrieve } from '../../../domain/retriever.js'

const RAG_SYSTEM_PROMPT = `Tu es un assistant qui répond UNIQUEMENT à partir du contexte ci-dessous.
Si le contexte ne contient pas la réponse, réponds exactement : "Je ne trouve pas l'information dans mes documents."
Cite tes sources entre crochets, format [fichier.md§section].`

export function ragRouteFactory(chunkRepo: ChunkRepository, docs: DocsFileSystem, llm: LlmClient) {
  return async function ragRoute(app: FastifyInstance) {
    // POST /rag/reindex
    app.post('/rag/reindex', async (request) => {
      request.log.info('RAG: réindexation manuelle déclenchée')
      const { files, chunks } = await indexDocs(chunkRepo, docs, llm)
      return { indexed: true, files, chunks }
    })

    // POST /rag/search
    app.post('/rag/search', {
      schema: {
        body: {
          type: 'object', required: ['query'],
          properties: { query: { type: 'string', minLength: 1 }, k: { type: 'integer', minimum: 1, maximum: 10, default: 4 } },
          additionalProperties: false
        }
      }
    }, async (request) => {
      const { query, k = 4 } = request.body as { query: string; k?: number }
      const results = await retrieve(chunkRepo, llm, query, k)
      return results.map(r => ({
        source: r.source, section: r.section, content: r.content,
        similarity: Math.round(r.similarity * 1000) / 1000
      }))
    })

    // POST /chat/rag
    app.post('/chat/rag', {
      schema: {
        body: {
          type: 'object', required: ['message'],
          properties: { message: { type: 'string', minLength: 1, maxLength: 4096 } },
          additionalProperties: false
        }
      }
    }, async (request, reply) => {
      const { message } = request.body as { message: string }

      const chunks = await retrieve(chunkRepo, llm, message)

      if (chunks.length === 0) {
        reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' })
        reply.raw.write(`data: ${JSON.stringify({ type: 'token', value: "Je ne trouve pas l'information dans mes documents." })}\n\n`)
        reply.raw.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`)
        reply.raw.end()
        return
      }

      const contextBlock = chunks.map(c => `[${c.source}§${c.section}]\n${c.content}`).join('\n\n---\n\n')
      const systemMessage = `${RAG_SYSTEM_PROMPT}\n\nContexte :\n${contextBlock}`

      const controller = new AbortController()
      request.socket.once('close', () => controller.abort())

      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache',
        'Connection': 'keep-alive', 'X-Accel-Buffering': 'no'
      })
      const sendEvent = (payload: unknown) => reply.raw.write(`data: ${JSON.stringify(payload)}\n\n`)

      sendEvent({
        type: 'sources',
        sources: chunks.map(c => ({ source: c.source, section: c.section, similarity: Math.round(c.similarity * 1000) / 1000 }))
      })

      try {
        for await (const chunk of llm.chatStream(
          [{ role: 'system', content: systemMessage }, { role: 'user', content: message }],
          { signal: controller.signal }
        )) {
          if (chunk.content) sendEvent({ type: 'token', value: chunk.content })
          if (chunk.done) sendEvent({ type: 'done' })
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          request.log.error(err, 'RAG streaming error')
          sendEvent({ type: 'error', message: (err as Error).message })
        }
      } finally {
        reply.raw.end()
      }
    })
  }
}

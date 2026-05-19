import type { FastifyInstance } from 'fastify'
import type { LlmClient } from '../../../domain/ports.js'

const chatBodySchema = {
  type: 'object',
  required: ['message'],
  properties: { message: { type: 'string', minLength: 1, maxLength: 4096 } },
  additionalProperties: false
} as const

export function chatRouteFactory(llm: LlmClient) {
  return async function chatRoute(app: FastifyInstance) {
    // ── Étape 1 : réponse complète ────────────────────────────────────────
    app.post('/chat', {
      schema: {
        body: chatBodySchema,
        response: { 200: { type: 'object', properties: { response: { type: 'string' } } } }
      }
    }, async (request) => {
      const { message } = request.body as { message: string }
      const response = await llm.chat([{ role: 'user', content: message }])
      return { response }
    })

    // ── Étape 2 : streaming SSE ───────────────────────────────────────────
    app.post('/chat/stream', {
      schema: { body: chatBodySchema }
    }, async (request, reply) => {
      const { message } = request.body as { message: string }
      const controller = new AbortController()

      // ⚠️  Écouter request.socket (connexion TCP) et non request.raw (IncomingMessage).
      // request.raw émet 'close' dès que le body HTTP est consommé — soit immédiatement
      // après le parsing du JSON, bien avant la fin du stream SSE.
      // request.socket lui ne se ferme que quand le client TCP raccroche vraiment.
      const onClose = () => {
        request.log.info('Client disconnected — aborting Ollama stream')
        controller.abort()
      }
      request.socket.once('close', onClose)

      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no'
      })

      const sendEvent = (payload: unknown) => reply.raw.write(`data: ${JSON.stringify(payload)}\n\n`)

      try {
        for await (const chunk of llm.chatStream(
          [{ role: 'user', content: message }],
          { signal: controller.signal }
        )) {
          if (chunk.content) sendEvent({ type: 'token', value: chunk.content })
          if (chunk.done) sendEvent({ type: 'done' })
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          request.log.error(err, 'Streaming error')
          sendEvent({ type: 'error', message: (err as Error).message })
        }
      } finally {
        request.socket.removeListener('close', onClose)
        reply.raw.end()
      }
    })
  }
}

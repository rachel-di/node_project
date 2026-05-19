import type { FastifyInstance } from 'fastify'
import type { ConversationRepository, LlmClient } from '../../../domain/ports.js'

const messageSchema = {
  $id: 'Message', type: 'object',
  properties: { id: { type: 'integer' }, conversationId: { type: 'integer' }, role: { type: 'string' }, content: { type: 'string' }, createdAt: { type: 'string' } }
} as const

const conversationSchema = {
  $id: 'Conversation', type: 'object',
  properties: { id: { type: 'integer' }, title: { type: 'string' }, createdAt: { type: 'string' }, messageCount: { type: 'integer' } }
} as const

export function conversationsRouteFactory(convRepo: ConversationRepository, llm: LlmClient) {
  return async function conversationsRoute(app: FastifyInstance) {
    app.addSchema(messageSchema)
    app.addSchema(conversationSchema)

    app.post('/conversations', {
      schema: { response: { 201: { $ref: 'Conversation#' } } }
    }, async (_request, reply) => {
      const conv = convRepo.create('Nouvelle conversation')
      return reply.status(201).send(conv)
    })

    app.get('/conversations', {
      schema: { response: { 200: { type: 'array', items: { $ref: 'Conversation#' } } } }
    }, async () => convRepo.list())

    app.get('/conversations/:id', {
      schema: {
        params: { type: 'object', properties: { id: { type: 'integer' } } },
        response: { 200: { type: 'object', properties: { id: { type: 'integer' }, title: { type: 'string' }, createdAt: { type: 'string' }, messages: { type: 'array', items: { $ref: 'Message#' } } } } }
      }
    }, async (request, reply) => {
      const { id } = request.params as { id: number }
      const conv = convRepo.get(id)
      if (!conv) return reply.notFound(`Conversation ${id} introuvable`)
      const messages = convRepo.getMessages(conv.id)
      return { ...conv, messages }
    })

    app.delete('/conversations/:id', {
      schema: { params: { type: 'object', properties: { id: { type: 'integer' } } } }
    }, async (request, reply) => {
      const { id } = request.params as { id: number }
      if (!convRepo.delete(id)) return reply.notFound(`Conversation ${id} introuvable`)
      return reply.status(204).send()
    })

    app.post('/conversations/:id/messages', {
      schema: {
        params: { type: 'object', properties: { id: { type: 'integer' } } },
        body: { type: 'object', required: ['message'], properties: { message: { type: 'string', minLength: 1, maxLength: 4096 } }, additionalProperties: false }
      }
    }, async (request, reply) => {
      const { id: convId } = request.params as { id: number }
      const conv = convRepo.get(convId)
      if (!conv) return reply.notFound(`Conversation ${convId} introuvable`)

      const { message } = request.body as { message: string }

      const history = convRepo.getMessages(convId)
      if (history.length === 0) convRepo.updateTitle(convId, message.slice(0, 60))

      convRepo.addMessage(convId, 'user', message)

      const updatedHistory = convRepo.getMessages(convId)
      const ollamaMessages = updatedHistory.map(m => ({ role: m.role, content: m.content }))

      const controller = new AbortController()
      const onConvClose = () => controller.abort()
      request.socket.once('close', onConvClose)

      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache',
        'Connection': 'keep-alive', 'X-Accel-Buffering': 'no'
      })
      const sendEvent = (payload: unknown) => reply.raw.write(`data: ${JSON.stringify(payload)}\n\n`)

      let fullResponse = ''
      try {
        for await (const chunk of llm.chatStream(ollamaMessages, { signal: controller.signal })) {
          if (chunk.content) {
            fullResponse += chunk.content
            sendEvent({ type: 'token', value: chunk.content })
          }
          if (chunk.done) {
            convRepo.addMessage(convId, 'assistant', fullResponse)
            sendEvent({ type: 'done' })
          }
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          request.log.error(err, 'Streaming error')
          sendEvent({ type: 'error', message: (err as Error).message })
        }
      } finally {
        request.socket.removeListener('close', onConvClose)
        reply.raw.end()
      }
    })
  }
}

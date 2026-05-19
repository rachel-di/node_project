import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { LlmClient, ChatMessage, ToolCall } from '../../../domain/ports.js'
import { toolDefinitions, executeTool, type ToolDeps } from '../../../domain/tools.js'

const MAX_ITERATIONS = 5

const agentBodySchema = {
  type: 'object',
  required: ['message'],
  properties: { message: { type: 'string', minLength: 1, maxLength: 4096 } },
  additionalProperties: false
} as const

function makeAbortOnDisconnect(request: FastifyRequest) {
  const controller = new AbortController()
  const onClose = () => controller.abort()
  request.socket.once('close', onClose)
  const cleanup = () => request.socket.removeListener('close', onClose)
  return { controller, cleanup }
}

export function agentRouteFactory(llm: LlmClient, toolDeps: ToolDeps) {
  return async function agentRoute(app: FastifyInstance) {
    app.post('/chat/agent', {
      schema: { body: agentBodySchema }
    }, async (request, reply) => {
      const { message } = request.body as { message: string }
      const messages: ChatMessage[] = [{ role: 'user', content: message }]

      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache',
        'Connection': 'keep-alive', 'X-Accel-Buffering': 'no'
      })
      const sendEvent = (payload: unknown) => reply.raw.write(`data: ${JSON.stringify(payload)}\n\n`)
      const { controller, cleanup } = makeAbortOnDisconnect(request)

      try {
        for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
          let assistantContent = ''
          const toolCalls: ToolCall[] = []

          for await (const chunk of llm.chatStream(messages, { tools: toolDefinitions, signal: controller.signal })) {
            if (chunk.content) {
              assistantContent += chunk.content
              sendEvent({ type: 'token', value: chunk.content })
            }
            if (chunk.toolCalls?.length) toolCalls.push(...chunk.toolCalls)
          }

          messages.push({
            role: 'assistant', content: assistantContent,
            ...(toolCalls.length ? { tool_calls: toolCalls } : {})
          })

          if (!toolCalls.length) {
            sendEvent({ type: 'done' })
            break
          }

          for (const tc of toolCalls) {
            const name = tc.function.name
            const args = tc.function.arguments

            request.log.info({ name, args }, 'Tool call')
            sendEvent({ type: 'tool_call', name, args })

            let result: string
            try {
              result = await executeTool(name, args, toolDeps)
            } catch (err) {
              result = `Erreur: ${(err as Error).message}`
              request.log.warn({ name, err: result }, 'Tool error')
            }

            request.log.info({ name, result }, 'Tool result')
            sendEvent({ type: 'tool_result', name, result })
            messages.push({ role: 'tool', content: result })
          }
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          request.log.error(err, 'Agent error')
          sendEvent({ type: 'error', message: (err as Error).message })
        }
      } finally {
        cleanup()
        reply.raw.end()
      }
    })
  }
}

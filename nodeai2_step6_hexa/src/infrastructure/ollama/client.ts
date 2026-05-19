import type { LlmClient, ChatMessage, LlmChunk, ToolDefinition } from '../../domain/ports.js'

const OLLAMA_URL = process.env.OLLAMA_URL ?? 'http://localhost:11434'
const MODEL = process.env.OLLAMA_MODEL ?? 'llama3.2'
const EMBED_MODEL = process.env.EMBED_MODEL ?? 'nomic-embed-text'

export class OllamaLlmClient implements LlmClient {
  async chat(messages: ChatMessage[], opts?: { tools?: ToolDefinition[] }): Promise<string> {
    const res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        messages,
        stream: false,
        ...(opts?.tools ? { tools: opts.tools } : {})
      })
    })
    if (!res.ok) throw new Error(`Ollama error: ${res.status}`)
    const data = await res.json() as { message: { content: string } }
    return data.message.content
  }

  async *chatStream(
    messages: ChatMessage[],
    opts?: { tools?: ToolDefinition[]; signal?: AbortSignal }
  ): AsyncIterable<LlmChunk> {
    const res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: opts?.signal,
      body: JSON.stringify({
        model: MODEL,
        messages,
        stream: true,
        ...(opts?.tools ? { tools: opts.tools } : {})
      })
    })
    if (!res.ok) throw new Error(`Ollama error: ${res.status}`)

    for await (const raw of res.body as unknown as AsyncIterable<Uint8Array>) {
      const lines = Buffer.from(raw).toString('utf8').split('\n').filter(Boolean)
      for (const line of lines) {
        const parsed = JSON.parse(line) as {
          message?: { content?: string; tool_calls?: Array<{ function: { name: string; arguments: Record<string, unknown> } }> }
          done?: boolean
        }

        const chunk: LlmChunk = {}
        if (parsed.message?.content) chunk.content = parsed.message.content
        if (parsed.message?.tool_calls?.length) chunk.toolCalls = parsed.message.tool_calls
        if (parsed.done) chunk.done = true
        yield chunk
      }
    }
  }

  async embed(text: string): Promise<number[]> {
    const res = await fetch(`${OLLAMA_URL}/api/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: EMBED_MODEL, prompt: text })
    })
    if (!res.ok) throw new Error(`Ollama embeddings error: ${res.status}`)
    const data = await res.json() as { embedding: number[] }
    return data.embedding
  }
}

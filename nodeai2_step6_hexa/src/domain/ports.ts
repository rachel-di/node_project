// ── Ports sortants (driven) — interfaces que l'infrastructure doit implémenter ──

/** Client LLM : chat et embeddings */
export interface LlmClient {
  /** Chat non-streaming, retourne la réponse complète */
  chat(messages: ChatMessage[], opts?: { tools?: ToolDefinition[] }): Promise<string>

  /** Chat streaming, retourne un AsyncIterable de chunks */
  chatStream(messages: ChatMessage[], opts?: { tools?: ToolDefinition[]; signal?: AbortSignal }): AsyncIterable<LlmChunk>

  /** Calcule l'embedding d'un texte */
  embed(text: string): Promise<number[]>
}

/** Stockage des conversations et messages */
export interface ConversationRepository {
  create(title: string): ConversationRow
  list(): ConversationWithCount[]
  get(id: number): ConversationRow | undefined
  delete(id: number): boolean
  updateTitle(id: number, title: string): void
  getMessages(conversationId: number): MessageRow[]
  addMessage(conversationId: number, role: string, content: string): MessageRow
}

/** Stockage des chunks RAG */
export interface ChunkRepository {
  insertChunk(source: string, section: string, position: number, content: string, embedding: string): void
  getAllChunks(): ChunkRow[]
  countChunks(): number
  deleteAll(): void
}

/** Lecture de fichiers dans un dossier restreint */
export interface DocsFileSystem {
  readFile(filename: string): Promise<string>
  listMarkdownFiles(): Promise<string[]>
  readFileRaw(filename: string): Promise<string>
}

/** Client météo */
export interface WeatherClient {
  getWeather(city: string): Promise<string>
}

// ── Types du domaine ─────────────────────────────────────────────────────────

export interface ChatMessage {
  role: string
  content: string
  tool_calls?: ToolCall[]
}

export interface ToolCall {
  function: { name: string; arguments: Record<string, unknown> }
}

export interface LlmChunk {
  content?: string
  toolCalls?: ToolCall[]
  done?: boolean
}

export interface ToolDefinition {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: { type: 'object'; required?: string[]; properties: Record<string, unknown> }
  }
}

export interface ConversationRow {
  id: number
  title: string
  createdAt: string
}

export interface ConversationWithCount extends ConversationRow {
  messageCount: number
}

export interface MessageRow {
  id: number
  conversationId: number
  role: string
  content: string
  createdAt: string
}

export interface ChunkRow {
  id: number
  source: string
  section: string
  position: number
  content: string
  embedding: string
}

export interface RetrievedChunk {
  source: string
  section: string
  content: string
  similarity: number
}

export interface RawChunk {
  source: string
  section: string
  position: number
  content: string
}

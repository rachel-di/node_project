/**
 * Serveur MCP (Model Context Protocol)
 * Transport : stdio (stdin/stdout) — compatible Claude Desktop, Cursor, Cline…
 *
 * Expose :
 *   tools     → get_weather, calculator, get_datetime, read_local_file, search_docs
 *   resources → docs/* (fichiers Markdown du dossier ./docs)
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'

// ── Instanciation des dépendances (composition root pour le MCP) ─────────────
import { OllamaLlmClient } from '../../infrastructure/ollama/client.js'
import { WttrWeatherClient } from '../../infrastructure/weather/client.js'
import { LocalDocsFileSystem } from '../../infrastructure/filesystem/docs.js'
import { executeTool } from '../../domain/tools.js'
import { chunkMarkdown } from '../../domain/chunker.js'
import { cosineSimilarityFromEmbeddings } from '../../domain/retriever.js'

const llm = new OllamaLlmClient()
const weather = new WttrWeatherClient()
const docs = new LocalDocsFileSystem()

// ── Définitions des tools exposés au client MCP ──────────────────────────────
const MCP_TOOLS = [
  {
    name: 'get_weather',
    description: 'Retourne la météo actuelle pour une ville.',
    inputSchema: {
      type: 'object' as const, required: ['city'],
      properties: { city: { type: 'string', description: 'Nom de la ville' } }
    }
  },
  {
    name: 'calculator',
    description: 'Évalue une expression mathématique.',
    inputSchema: {
      type: 'object' as const, required: ['expression'],
      properties: { expression: { type: 'string', description: 'Expression à calculer' } }
    }
  },
  {
    name: 'get_datetime',
    description: "Retourne la date et l'heure actuelle.",
    inputSchema: { type: 'object' as const, properties: {} }
  },
  {
    name: 'read_local_file',
    description: 'Lit un fichier dans le dossier ./docs.',
    inputSchema: {
      type: 'object' as const, required: ['filename'],
      properties: { filename: { type: 'string', description: 'Nom du fichier dans ./docs' } }
    }
  },
  {
    name: 'search_docs',
    description: 'Recherche les passages les plus pertinents dans la documentation Markdown.',
    inputSchema: {
      type: 'object' as const, required: ['query'],
      properties: {
        query: { type: 'string', description: 'Question ou sujet à rechercher' },
        k: { type: 'number', description: 'Nombre de résultats (défaut: 3)' }
      }
    }
  }
]

// ── Cache en mémoire pour le search_docs ─────────────────────────────────────
type CachedChunk = { source: string; section: string; content: string; embedding: number[] }
let chunksCache: CachedChunk[] | null = null

async function loadChunks(): Promise<CachedChunk[]> {
  if (chunksCache) return chunksCache

  const files = await docs.listMarkdownFiles()
  const allChunks: CachedChunk[] = []

  for (const file of files) {
    const content = await docs.readFileRaw(file)
    const chunks = chunkMarkdown(content, file)
    for (const chunk of chunks) {
      const embedding = await llm.embed(chunk.content)
      allChunks.push({ source: chunk.source, section: chunk.section, content: chunk.content, embedding })
    }
  }

  chunksCache = allChunks
  return allChunks
}

async function searchDocs(query: string, k: number) {
  const queryEmbedding = await llm.embed(query)
  const chunks = await loadChunks()
  const results = cosineSimilarityFromEmbeddings(queryEmbedding, chunks, k)
  if (results.length === 0) return 'Aucun document pertinent trouvé.'
  return results
    .map(r => `[${r.source}§${r.section}] (similarité: ${r.similarity})\n${r.content}`)
    .join('\n\n---\n\n')
}

// ── Création du serveur MCP ───────────────────────────────────────────────────
const server = new Server(
  { name: 'mongpt', version: '1.0.0' },
  { capabilities: { tools: {}, resources: {} } }
)

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: MCP_TOOLS }))

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params
  process.stderr.write(`[MCP] tool_call: ${name} ${JSON.stringify(args)}\n`)

  try {
    let result: string
    if (name === 'search_docs') {
      const a = args as { query: string; k?: number }
      result = await searchDocs(a.query, a.k ?? 3)
    } else {
      result = await executeTool(name, args, { weather, docs })
    }
    process.stderr.write(`[MCP] tool_result: ${result.slice(0, 100)}\n`)
    return { content: [{ type: 'text' as const, text: result }], isError: false }
  } catch (err) {
    const msg = (err as Error).message
    process.stderr.write(`[MCP] tool_error: ${msg}\n`)
    return { content: [{ type: 'text' as const, text: `Erreur: ${msg}` }], isError: true }
  }
})

server.setRequestHandler(ListResourcesRequestSchema, async () => {
  const files = await docs.listMarkdownFiles()
  const resources = files.map(f => ({
    uri: `docs://${f}`, name: f,
    description: `Document Markdown: ${f}`,
    mimeType: 'text/markdown'
  }))
  return { resources }
})

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  const uri = request.params.uri
  const filename = uri.replace('docs://', '')
  const content = await docs.readFileRaw(filename)
  return { contents: [{ uri, mimeType: 'text/markdown', text: content }] }
})

// ── Démarrage ─────────────────────────────────────────────────────────────────
const transport = new StdioServerTransport()
await server.connect(transport)
process.stderr.write('[MCP] Serveur mongpt démarré — en attente sur stdin\n')

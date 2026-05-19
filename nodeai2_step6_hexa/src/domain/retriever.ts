import type { RetrievedChunk, ChunkRepository, LlmClient } from './ports.js'

const MIN_SIMILARITY = 0.65

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0, normA = 0, normB = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!
    normA += a[i]! * a[i]!
    normB += b[i]! * b[i]!
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

/**
 * Retrouve les K chunks les plus pertinents pour une query.
 * Utilise les ports ChunkRepository (lecture des chunks) et LlmClient (embed).
 */
export async function retrieve(
  chunkRepo: ChunkRepository,
  llm: LlmClient,
  query: string,
  k = 4
): Promise<RetrievedChunk[]> {
  const queryEmbedding = await llm.embed(query)
  const chunks = chunkRepo.getAllChunks()

  return chunks
    .map(chunk => {
      const embedding = JSON.parse(chunk.embedding) as number[]
      const similarity = cosineSimilarity(queryEmbedding, embedding)
      return { source: chunk.source, section: chunk.section, content: chunk.content, similarity }
    })
    .filter(c => c.similarity >= MIN_SIMILARITY)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, k)
}

/**
 * Variante standalone : recherche sur des chunks pré-calculés en mémoire.
 * Utilisée par le serveur MCP (pas de SQLite partagé).
 */
export function cosineSimilarityFromEmbeddings(
  queryEmbedding: number[],
  chunks: Array<{ source: string; section: string; content: string; embedding: number[] }>,
  k = 3
): RetrievedChunk[] {
  return chunks
    .map(c => ({
      source: c.source,
      section: c.section,
      content: c.content,
      similarity: Math.round(cosineSimilarity(queryEmbedding, c.embedding) * 1000) / 1000
    }))
    .filter(c => c.similarity >= MIN_SIMILARITY)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, k)
}

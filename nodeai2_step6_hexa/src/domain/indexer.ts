import { chunkMarkdown } from './chunker.js'
import type { ChunkRepository, DocsFileSystem, LlmClient } from './ports.js'

/**
 * Scanne les docs Markdown, chunke et stocke les embeddings.
 * Ne dépend que des ports (pas de fs ni fetch direct).
 */
export async function indexDocs(
  chunkRepo: ChunkRepository,
  docs: DocsFileSystem,
  llm: LlmClient
): Promise<{ files: number; chunks: number }> {
  const markdownFiles = await docs.listMarkdownFiles()
  let totalChunks = 0

  // Vide les chunks existants avant réindexation
  chunkRepo.deleteAll()

  for (const file of markdownFiles) {
    const content = await docs.readFileRaw(file)
    const chunks = chunkMarkdown(content, file)

    for (const chunk of chunks) {
      const embedding = await llm.embed(chunk.content)
      chunkRepo.insertChunk(
        chunk.source,
        chunk.section,
        chunk.position,
        chunk.content,
        JSON.stringify(embedding)
      )
      totalChunks++
    }
  }

  return { files: markdownFiles.length, chunks: totalChunks }
}

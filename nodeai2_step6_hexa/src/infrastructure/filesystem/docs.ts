import { readFile, readdir } from 'node:fs/promises'
import { join, resolve, normalize, extname } from 'node:path'
import type { DocsFileSystem } from '../../domain/ports.js'

export class LocalDocsFileSystem implements DocsFileSystem {
  private docsDir: string

  constructor(docsDir?: string) {
    this.docsDir = resolve(docsDir ?? join(process.cwd(), 'docs'))
  }

  async readFile(filename: string): Promise<string> {
    // Sécurité : path traversal — on s'assure que le fichier est dans ./docs
    const target = normalize(join(this.docsDir, filename))
    if (!target.startsWith(this.docsDir + '/') && target !== this.docsDir) {
      throw new Error(`Accès refusé : ${filename} est en dehors de ./docs`)
    }
    const content = await readFile(target, 'utf8')
    return content.slice(0, 4000) // limite la taille pour le contexte LLM
  }

  async listMarkdownFiles(): Promise<string[]> {
    const files = await readdir(this.docsDir, { recursive: true })
    return files.filter(f => extname(f) === '.md')
  }

  async readFileRaw(filename: string): Promise<string> {
    return readFile(join(this.docsDir, filename), 'utf8')
  }
}

import type Database from 'better-sqlite3'
import type {
  ConversationRepository, ChunkRepository,
  ConversationRow, ConversationWithCount, MessageRow, ChunkRow
} from '../../domain/ports.js'

export class SqliteConversationRepository implements ConversationRepository {
  private stmts: ReturnType<typeof prepareStatements>

  constructor(private db: Database.Database) {
    this.stmts = prepareStatements(db)
  }

  create(title: string): ConversationRow {
    return this.stmts.createConv.get(title) as ConversationRow
  }
  list(): ConversationWithCount[] {
    return this.stmts.listConvs.all() as ConversationWithCount[]
  }
  get(id: number): ConversationRow | undefined {
    return this.stmts.getConv.get(id) as ConversationRow | undefined
  }
  delete(id: number): boolean {
    return this.stmts.deleteConv.run(id).changes > 0
  }
  updateTitle(id: number, title: string): void {
    this.db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(title, id)
  }
  getMessages(conversationId: number): MessageRow[] {
    return this.stmts.getMessages.all(conversationId) as MessageRow[]
  }
  addMessage(conversationId: number, role: string, content: string): MessageRow {
    return this.stmts.addMessage.get(conversationId, role, content) as MessageRow
  }
}

export class SqliteChunkRepository implements ChunkRepository {
  private stmts: ReturnType<typeof prepareChunkStatements>

  constructor(private db: Database.Database) {
    this.stmts = prepareChunkStatements(db)
  }

  insertChunk(source: string, section: string, position: number, content: string, embedding: string): void {
    this.stmts.insertChunk.run(source, section, position, content, embedding)
  }
  getAllChunks(): ChunkRow[] {
    return this.stmts.getAllChunks.all() as ChunkRow[]
  }
  countChunks(): number {
    return (this.stmts.countChunks.get() as { count: number }).count
  }
  deleteAll(): void {
    this.db.prepare('DELETE FROM chunks').run()
  }
}

/** Initialise le schéma SQLite (conversations + messages + chunks) */
export function initSchema(db: Database.Database): void {
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  db.exec(`
    CREATE TABLE IF NOT EXISTS conversations (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      title     TEXT    NOT NULL,
      createdAt TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS messages (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      conversationId INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role           TEXT    NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
      content        TEXT    NOT NULL,
      createdAt      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS chunks (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      source    TEXT    NOT NULL,
      section   TEXT    NOT NULL,
      position  INTEGER NOT NULL,
      content   TEXT    NOT NULL,
      embedding TEXT    NOT NULL
    );
  `)
}

function prepareStatements(db: Database.Database) {
  return {
    createConv:  db.prepare('INSERT INTO conversations (title) VALUES (?) RETURNING *'),
    listConvs:   db.prepare(`
      SELECT c.id, c.title, c.createdAt,
             COUNT(m.id) AS messageCount
      FROM conversations c
      LEFT JOIN messages m ON m.conversationId = c.id
      GROUP BY c.id ORDER BY c.createdAt DESC
    `),
    getConv:     db.prepare('SELECT * FROM conversations WHERE id = ?'),
    deleteConv:  db.prepare('DELETE FROM conversations WHERE id = ?'),
    getMessages: db.prepare('SELECT * FROM messages WHERE conversationId = ? ORDER BY id'),
    addMessage:  db.prepare('INSERT INTO messages (conversationId, role, content) VALUES (?, ?, ?) RETURNING *'),
  }
}

function prepareChunkStatements(db: Database.Database) {
  return {
    insertChunk:  db.prepare('INSERT INTO chunks (source, section, position, content, embedding) VALUES (?, ?, ?, ?, ?)'),
    getAllChunks:  db.prepare('SELECT id, source, section, position, content, embedding FROM chunks'),
    countChunks:  db.prepare('SELECT COUNT(*) as count FROM chunks'),
  }
}

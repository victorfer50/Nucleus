import { openDatabase, type Db } from '../../src/main/db/connection';
import { migrate } from '../../src/main/db/migrate';

export const NOW = '2026-11-26T10:00:00.000Z';

export async function createTestDb(): Promise<Db> {
  const db = openDatabase(':memory:');
  await migrate(db);
  return db;
}

export function insertProject(db: Db, id: string, name = id): void {
  db.prepare(
    `INSERT INTO projects (id, name, color, icon, created_at, updated_at) VALUES (?, ?, 'violet', 'atom', ?, ?)`,
  ).run(id, name, NOW, NOW);
}

export function insertAgent(db: Db, id: string, projectId: string, parentId: string | null = null): void {
  db.prepare(
    `INSERT INTO agents (id, project_id, parent_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, projectId, parentId, id, NOW, NOW);
}

export function insertConversation(db: Db, id: string, projectId: string, agentId: string | null): void {
  db.prepare(
    `INSERT INTO conversations (id, project_id, agent_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, projectId, agentId, id, NOW, NOW);
}

export function insertMessage(db: Db, id: string, conversationId: string, content: string): void {
  db.prepare(
    `INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, 'user', ?, ?)`,
  ).run(id, conversationId, content, NOW);
}

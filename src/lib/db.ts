import Database from 'better-sqlite3';
import path from 'path';

// Connect to the local SQLite database file in the root of the project
const dbPath = path.join(process.cwd(), 'amazon-genie.sqlite');
const db = new Database(dbPath);

// Enable WAL mode for better performance
db.pragma('journal_mode = WAL');

// Ensure both tables exist with dual embedding columns (local Ollama + production Jina)
db.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT,
    image TEXT,
    category TEXT,
    price REAL,
    rating REAL,
    stock INTEGER,
    embedding TEXT,
    jina_embedding TEXT
  );

  CREATE TABLE IF NOT EXISTS grocery_products (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    brand TEXT,
    category TEXT,
    quantity REAL,
    unit TEXT,
    price REAL,
    stock INTEGER,
    image TEXT,
    tags TEXT,
    substitutes TEXT,
    embedding TEXT,
    jina_embedding TEXT
  );
`);

function ensureColumn(table: string, column: string, definition: string) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!columns.some((col) => col.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('products', 'jina_embedding', 'TEXT');
ensureColumn('grocery_products', 'jina_embedding', 'TEXT');

export default db;

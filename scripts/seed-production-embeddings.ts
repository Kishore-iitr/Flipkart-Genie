import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import db from "../src/lib/db";
import { OllamaEmbeddings } from "@langchain/ollama";
import { embedWithJina, getJinaApiKey } from "../src/ai/retrieval/jina";
import { MongoClient } from "mongodb";

async function populateDualEmbeddings(
  table: "products" | "grocery_products",
  buildText: (row: any) => string
) {
  const rows = db.prepare(`SELECT * FROM ${table}`).all() as any[];
  console.log(`\n[${table}] Found ${rows.length} rows.`);

  // 1. Populate local Ollama nomic-embed-text embeddings for rows missing them
  const missingLocal = rows.filter((r) => !r.embedding);
  if (missingLocal.length > 0) {
    try {
      const ollama = new OllamaEmbeddings({ model: "nomic-embed-text" });
      const updateLocal = db.prepare(`UPDATE ${table} SET embedding = ? WHERE id = ?`);
      const batchSize = 20;
      for (let i = 0; i < missingLocal.length; i += batchSize) {
        const batch = missingLocal.slice(i, i + batchSize);
        const vecs = await ollama.embedDocuments(batch.map(buildText));
        const tx = db.transaction((items: any[], embeddings: number[][]) => {
          for (let j = 0; j < items.length; j++) {
            updateLocal.run(JSON.stringify(embeddings[j]), items[j].id);
          }
        });
        tx(batch, vecs);
        console.log(`[${table}] Ollama embedded ${Math.min(i + batchSize, missingLocal.length)}/${missingLocal.length}`);
      }
    } catch (err: any) {
      console.warn(`[${table}] Skipping Ollama embedding backfill:`, err?.message || err);
    }
  } else {
    console.log(`[${table}] All ${rows.length} rows already have Ollama 'embedding'.`);
  }

  // 2. Populate production Jina embeddings (jina-embeddings-v3) for rows missing them
  const missingJina = rows.filter((r) => !r.jina_embedding);
  if (missingJina.length > 0 && getJinaApiKey()) {
    const updateJina = db.prepare(`UPDATE ${table} SET jina_embedding = ? WHERE id = ?`);
    const batchSize = 32;
    for (let i = 0; i < missingJina.length; i += batchSize) {
      const batch = missingJina.slice(i, i + batchSize);
      const vecs = await embedWithJina(batch.map(buildText), "retrieval.passage");
      if (!vecs) {
        console.warn(`[${table}] Stopped Jina backfill at batch ${i} due to API error.`);
        break;
      }
      const tx = db.transaction((items: any[], embeddings: number[][]) => {
        for (let j = 0; j < items.length; j++) {
          updateJina.run(JSON.stringify(embeddings[j]), items[j].id);
        }
      });
      tx(batch, vecs);
      console.log(`[${table}] Jina embedded ${Math.min(i + batchSize, missingJina.length)}/${missingJina.length}`);
    }
  } else if (!getJinaApiKey()) {
    console.log(`[${table}] JINA_API_KEY not set — skipped Jina 'jina_embedding' generation.`);
  } else {
    console.log(`[${table}] All ${rows.length} rows already have Jina 'jina_embedding'.`);
  }
}

async function syncToMongoIfReachable() {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) return;

  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 4000 });
  try {
    await client.connect();
    const mongoDb = client.db(process.env.MONGODB_DB || "flipkart_genie");

    for (const table of ["products", "grocery_products"] as const) {
      const rows = db.prepare(`SELECT * FROM ${table}`).all() as any[];
      const col = mongoDb.collection(table);
      if (rows.length === 0) continue;

      const ops = rows.map((row) => ({
        updateOne: {
          filter: { id: row.id },
          update: {
            $set: {
              ...row,
              embedding: row.embedding ? JSON.parse(row.embedding) : null,
              jina_embedding: row.jina_embedding ? JSON.parse(row.jina_embedding) : null,
            },
          },
          upsert: true,
        },
      }));
      await col.bulkWrite(ops);
      console.log(`[MongoDB] Synced ${rows.length} '${table}' docs with dual embeddings.`);
    }
  } catch (err: any) {
    console.warn("[MongoDB] Sync skipped (cluster unreachable):", err?.message || err);
  } finally {
    await client.close();
  }
}

async function main() {
  await populateDualEmbeddings("products", (p) => `${p.title} ${p.description} ${p.category}`);
  await populateDualEmbeddings("grocery_products", (g) => {
    const tags = g.tags ? String(g.tags) : "";
    return `${g.title} ${g.category} ${g.brand} ${tags}`;
  });
  await syncToMongoIfReachable();

  const prodStats = db
    .prepare("SELECT COUNT(*) as total, COUNT(embedding) as ollama, COUNT(jina_embedding) as jina FROM products")
    .get();
  const grocStats = db
    .prepare("SELECT COUNT(*) as total, COUNT(embedding) as ollama, COUNT(jina_embedding) as jina FROM grocery_products")
    .get();

  console.log("\nEmbedding store summary:");
  console.log("products:", prodStats);
  console.log("grocery_products:", grocStats);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

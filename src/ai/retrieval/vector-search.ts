import db from "@/lib/db";
import { Product } from "@/types";
import { OllamaEmbeddings } from "@langchain/ollama";
import { cosineSimilarity, embedWithJina, getJinaApiKey } from "./jina";
import { traceStep } from "../observability/langsmith";

function mapRowToProduct(row: any): Product {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    image: row.image,
    category: row.category,
    price: row.price,
    rating: row.rating,
    stock: row.stock,
  };
}

function rankByStoredVectors(
  rows: any[],
  queryVector: number[],
  column: "jina_embedding" | "embedding"
): Array<{ product: Product; score: number }> {
  return rows.map((row) => {
    let score = 0;
    const rawVec = row[column];
    if (rawVec) {
      try {
        const vec = JSON.parse(rawVec) as number[];
        score = cosineSimilarity(queryVector, vec);
      } catch {
        // ignore malformed vectors
      }
    }
    return { product: mapRowToProduct(row), score };
  });
}

function keywordFallbackSearch(rows: any[], query: string, limit: number): Product[] {
  const terms = query.toLowerCase().split(/\s+/).filter((t) => t.length > 2);
  const scored = rows.map((row) => {
    let score = 0;
    const textToSearch = `${row.title} ${row.description} ${row.category}`.toLowerCase();
    for (const term of terms) {
      if (textToSearch.includes(term)) score += 1;
    }
    return { product: mapRowToProduct(row), score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.filter((p) => p.score > 0).slice(0, limit).map((p) => p.product);
}

export const searchProducts = traceStep(
  "vector-product-search",
  "retriever",
  async (query: string, limit: number = 30): Promise<Product[]> => {
    const allProducts = db.prepare("SELECT * FROM products").all() as any[];
    if (allProducts.length === 0) return [];

    // 1. Production Cloud Path: Jina Embeddings against stored jina_embedding column
    const hasJinaVectors = allProducts.some((p) => Boolean(p.jina_embedding));
    if (getJinaApiKey() && hasJinaVectors) {
      const jinaVecs = await embedWithJina([query], "retrieval.query");
      if (jinaVecs?.[0]) {
        const scored = rankByStoredVectors(allProducts, jinaVecs[0], "jina_embedding");
        scored.sort((a, b) => b.score - a.score);
        return scored.slice(0, limit).map((p) => p.product);
      }
    }

    // 2. Local Vector Path: Ollama nomic-embed-text against stored embedding column
    try {
      const embeddings = new OllamaEmbeddings({ model: "nomic-embed-text" });
      const queryVector = await embeddings.embedQuery(query);
      const scored = rankByStoredVectors(allProducts, queryVector, "embedding");
      scored.sort((a, b) => b.score - a.score);
      return scored.slice(0, limit).map((p) => p.product);
    } catch (error) {
      console.warn("Local Ollama vector search unavailable, falling back to keyword search:", error);
    }

    // 3. Resilient Keyword Fallback
    return keywordFallbackSearch(allProducts, query, limit);
  }
);

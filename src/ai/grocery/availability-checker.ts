import db from "@/lib/db";
import { GroceryProduct } from "@/types";
import { OllamaEmbeddings } from "@langchain/ollama";
import { cosineSimilarity, embedWithJina, getJinaApiKey, rerankWithJina } from "../retrieval/jina";
import { traceStep } from "../observability/langsmith";

function mapGroceryRow(row: any): GroceryProduct {
  return {
    id: row.id,
    title: row.title,
    brand: row.brand,
    category: row.category,
    quantity: row.quantity,
    unit: row.unit,
    price: row.price,
    stock: row.stock,
    image: row.image,
    tags: row.tags,
    substitutes: row.substitutes,
  };
}

function scoreGroceryVectors(
  rows: any[],
  queryVector: number[],
  column: "jina_embedding" | "embedding"
): Array<{ item: GroceryProduct; score: number }> {
  const results: Array<{ item: GroceryProduct; score: number }> = [];
  for (const row of rows) {
    if (!row[column]) continue;
    try {
      const vec = JSON.parse(row[column]) as number[];
      const score = cosineSimilarity(queryVector, vec);
      results.push({ item: mapGroceryRow(row), score });
    } catch {
      // ignore malformed embedding
    }
  }
  results.sort((a, b) => b.score - a.score);
  return results;
}

function keywordGrocerySearch(rows: any[], query: string): GroceryProduct[] {
  const terms = query.toLowerCase().split(/\s+/).filter((t) => t.length > 1);
  const scored = rows.map((row) => {
    const text = `${row.title} ${row.brand} ${row.category} ${row.tags || ""}`.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (text.includes(term)) score += 1;
    }
    return { item: mapGroceryRow(row), score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.filter((s) => s.score > 0).slice(0, 5).map((s) => s.item);
}

export const checkAvailability = traceStep(
  "grocery-availability-search",
  "retriever",
  async (ingredientQuery: string): Promise<GroceryProduct | null> => {
    const allProducts = db.prepare("SELECT * FROM grocery_products").all() as any[];
    if (allProducts.length === 0) return null;

    let candidates: GroceryProduct[] = [];

    // 1. Production Jina Embeddings path
    const hasJinaVectors = allProducts.some((p) => Boolean(p.jina_embedding));
    if (getJinaApiKey() && hasJinaVectors) {
      const jinaVecs = await embedWithJina([ingredientQuery], "retrieval.query");
      if (jinaVecs?.[0]) {
        const scored = scoreGroceryVectors(allProducts, jinaVecs[0], "jina_embedding");
        candidates = scored.filter((s) => s.score > 0.55).slice(0, 5).map((s) => s.item);
      }
    }

    // 2. Local Ollama Embeddings path
    if (candidates.length === 0) {
      try {
        const embeddings = new OllamaEmbeddings({ model: "nomic-embed-text" });
        const queryVector = await embeddings.embedQuery(ingredientQuery);
        const scored = scoreGroceryVectors(allProducts, queryVector, "embedding");
        candidates = scored.filter((s) => s.score > 0.65).slice(0, 5).map((s) => s.item);
      } catch (error) {
        console.warn("Grocery Ollama search unavailable, using keyword fallback:", error);
      }
    }

    // 3. Keyword fallback
    if (candidates.length === 0) {
      candidates = keywordGrocerySearch(allProducts, ingredientQuery);
    }

    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];

    // 4. Rerank top 5 grocery matches (prefers in-stock & closest ingredient match)
    const reranked = await rerankWithJina(
      ingredientQuery,
      candidates,
      (g) => `${g.title} (${g.brand}, ${g.category}, ${g.quantity}${g.unit})`,
      1
    );
    return reranked.items[0] || candidates[0];
  }
);

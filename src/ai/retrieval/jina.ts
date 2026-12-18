import { traceStep } from "../observability/langsmith";

const JINA_EMBEDDINGS_URL = "https://api.jina.ai/v1/embeddings";
const JINA_RERANK_URL = "https://api.jina.ai/v1/rerank";
const JINA_EMBEDDING_MODEL = "jina-embeddings-v3";
const JINA_RERANK_MODEL = "jina-reranker-v2-base-multilingual";

export function cosineSimilarity(vecA: number[], vecB: number[]): number {
  if (!vecA.length || vecA.length !== vecB.length) return 0;
  let dotProduct = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function getJinaApiKey(): string | undefined {
  const key = process.env.JINA_API_KEY?.trim();
  return key || undefined;
}

export const embedWithJina = traceStep(
  "jina-embeddings",
  "retriever",
  async (
    texts: string[],
    task: "retrieval.query" | "retrieval.passage" = "retrieval.query"
  ): Promise<number[][] | null> => {
    const apiKey = getJinaApiKey();
    if (!apiKey || texts.length === 0) return null;

    try {
      const res = await fetch(JINA_EMBEDDINGS_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: JINA_EMBEDDING_MODEL,
          task,
          input: texts,
          normalized: true,
          truncate: true,
        }),
        signal: AbortSignal.timeout(12000),
      });

      if (!res.ok) {
        const errText = await res.text();
        console.warn(`Jina Embeddings API error (${res.status}): ${errText.slice(0, 200)}`);
        return null;
      }

      const data = (await res.json()) as {
        data?: Array<{ index: number; embedding: number[] }>;
      };

      if (!Array.isArray(data.data)) return null;
      return data.data
        .sort((a, b) => a.index - b.index)
        .map((item) => item.embedding);
    } catch (error: any) {
      console.warn("Jina Embeddings request failed:", error?.message || error);
      return null;
    }
  }
);

export interface RerankOutcome<T> {
  items: T[];
  engine: "jina-reranker-v2-base-multilingual" | "local-hybrid-reranker";
  scores: number[];
}

function localHybridRerank<T>(
  query: string,
  items: T[],
  getText: (item: T) => string,
  topN: number
): RerankOutcome<T> {
  const normalizedQuery = query.toLowerCase().trim();
  const terms = normalizedQuery
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1);

  const scored = items.map((item, idx) => {
    const text = getText(item).toLowerCase();
    // Preserve vector similarity prior while boosting lexical & phrase precision
    const priorScore = Math.max(0, 1 - idx / Math.max(items.length, 1)) * 0.45;
    let lexicalHits = 0;
    for (const term of terms) {
      if (text.includes(term)) lexicalHits += 1;
    }
    const lexicalScore = terms.length > 0 ? (lexicalHits / terms.length) * 0.45 : 0;
    const phraseBonus = normalizedQuery && text.includes(normalizedQuery) ? 0.1 : 0;
    return {
      item,
      score: Number((priorScore + lexicalScore + phraseBonus).toFixed(4)),
    };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, topN);
  return {
    items: top.map((s) => s.item),
    engine: "local-hybrid-reranker",
    scores: top.map((s) => s.score),
  };
}

export async function rerankWithJina<T>(
  query: string,
  items: T[],
  getText: (item: T) => string,
  topN: number = 12
): Promise<RerankOutcome<T>> {
  if (items.length <= 1) {
    return {
      items: items.slice(0, topN),
      engine: "local-hybrid-reranker",
      scores: items.slice(0, topN).map(() => 1),
    };
  }

  return traceStep("jina-rerank", "retriever", async (): Promise<RerankOutcome<T>> => {
    const apiKey = getJinaApiKey();
    if (!apiKey) {
      return localHybridRerank(query, items, getText, topN);
    }

    const documents = items.map(getText);
    try {
      const res = await fetch(JINA_RERANK_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: JINA_RERANK_MODEL,
          query,
          documents,
          top_n: Math.min(topN, items.length),
        }),
        signal: AbortSignal.timeout(10000),
      });

      if (!res.ok) {
        const errText = await res.text();
        console.warn(`Jina Rerank API error (${res.status}): ${errText.slice(0, 200)}`);
        return localHybridRerank(query, items, getText, topN);
      }

      const data = (await res.json()) as {
        results?: Array<{ index: number; relevance_score: number }>;
      };

      if (!Array.isArray(data.results) || data.results.length === 0) {
        return localHybridRerank(query, items, getText, topN);
      }

      const validResults = data.results.filter(
        (r) => typeof r.index === "number" && r.index >= 0 && r.index < items.length
      );

      return {
        items: validResults.map((r) => items[r.index]),
        engine: JINA_RERANK_MODEL,
        scores: validResults.map((r) => r.relevance_score),
      };
    } catch (error: any) {
      console.warn("Jina Rerank failed, using local hybrid reranker:", error?.message || error);
      return localHybridRerank(query, items, getText, topN);
    }
  })();
}

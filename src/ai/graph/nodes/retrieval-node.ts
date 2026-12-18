import { GenieState } from "../../state/genie-state";
import { searchProducts } from "../../retrieval/vector-search";
import { rerankWithJina } from "../../retrieval/jina";
import { traceStep } from "../../observability/langsmith";

export const retrievalNode = traceStep(
  "retrieval-and-rerank-node",
  "retriever",
  async (state: GenieState): Promise<Partial<GenieState>> => {
    const searchQuery = state.userQuery;

    // Stage 1: High-recall vector search across dual embeddings (top 30)
    const products = await searchProducts(searchQuery, 30);

    // Stage 2: Budget constraint pre-filter
    let filtered = products;
    if (state.budget) {
      filtered = products.filter((p) => p.price <= state.budget!);
    }

    // Stage 3: Jina cross-encoder reranking (with local hybrid rerank fallback) to top 12
    const rerankQuery =
      state.constraints && state.constraints.length > 0
        ? `${searchQuery} (${state.constraints.join(", ")})`
        : searchQuery;

    const reranked = await rerankWithJina(
      rerankQuery,
      filtered,
      (p) => `${p.title}. Category: ${p.category}. Price: ₹${p.price}. ${p.description}`,
      12
    );

    return {
      retrievedProducts: products,
      filteredProducts: reranked.items,
      retrievalScore: reranked.scores[0] ?? 0,
      reasoning: `Retrieved ${products.length} candidates, budget-filtered to ${filtered.length}, and reranked top ${reranked.items.length} via ${reranked.engine}.`,
    };
  }
);

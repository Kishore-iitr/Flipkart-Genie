import { getGatewayLLM, getGatewayStructuredLLM } from "./portkey";

export async function getLLM(providedApiKey?: string, _fallback = false, providedPuterToken?: string) {
  return getGatewayLLM(providedApiKey, providedPuterToken);
}

export async function getStructuredLLM(
  schema: any,
  providedApiKey?: string,
  _fallback = false,
  providedPuterToken?: string
) {
  return getGatewayStructuredLLM(schema, providedApiKey, providedPuterToken);
}

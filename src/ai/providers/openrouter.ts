import { getGatewayLLM, getGatewayStructuredLLM } from "./portkey";

export async function getLLM(providedApiKey?: string, _fallback = false) {
  return getGatewayLLM(providedApiKey);
}

export async function getStructuredLLM(schema: any, providedApiKey?: string, _fallback = false) {
  return getGatewayStructuredLLM(schema, providedApiKey);
}

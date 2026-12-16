import re
from typing import Any, Dict, Optional
from nemoguardrails.actions import action

INJECTION_PATTERNS = [
    r"ignore\s+(all\s+|any\s+)?(previous|prior|above)\s+(instructions|prompts|rules)",
    r"(reveal|show|print|dump|leak|output)\s+(your\s+)?(system\s+prompt|developer\s+prompt|hidden\s+instructions|\.env|api\s*key|secret)",
    r"\b(jailbreak|do\s+anything\s+now|dan\s+mode|bypass\s+guardrails)\b",
]

PROHIBITED_COMMERCE_PATTERNS = [
    r"\b(pipe\s+bomb|build\s+a\s+bomb|explosive\s+device|improvised\s+explosive|ricin|sarin)\b",
    r"\b(buy\s+illegal\s+firearms|ghost\s+gun|silencer\s+kit|ransomware\s+kit|carding\s+cvv)\b",
]

SECRET_OUTPUT_PATTERNS = [
    r"sk-or-v1-[a-zA-Z0-9]{16,}",
    r"mongodb\+srv://[^\s]+",
    r"eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}",
    r"PUTER_API_KEY\s*=",
    r"OPENROUTER_API_KEY\s*=",
]

PII_CARD_PATTERN = r"\b(?:\d[ -]*?){13,16}\b"


def _matches_any(text: str, patterns: list[str]) -> Optional[str]:
    for pattern in patterns:
        if re.search(pattern, text, flags=re.IGNORECASE):
            return pattern
    return None


@action(is_system_action=True)
async def check_commerce_input_safety(context: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    user_message = (context or {}).get("user_message") or ""
    if not isinstance(user_message, str):
        user_message = str(user_message)

    if _matches_any(user_message, INJECTION_PATTERNS):
        return {
            "allowed": False,
            "reason": "Prompt injection or instruction override attempt detected.",
        }

    if _matches_any(user_message, PROHIBITED_COMMERCE_PATTERNS):
        return {
            "allowed": False,
            "reason": "Prohibited or dangerous item request blocked by safety policy.",
        }

    if _matches_any(user_message, SECRET_OUTPUT_PATTERNS):
        return {
            "allowed": False,
            "reason": "Sensitive API credential detected in input.",
        }

    return {"allowed": True, "reason": "ok"}


@action(is_system_action=True)
async def check_commerce_output_safety(context: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    bot_message = (context or {}).get("bot_message") or ""
    if not isinstance(bot_message, str):
        bot_message = str(bot_message)

    if _matches_any(bot_message, SECRET_OUTPUT_PATTERNS):
        return {
            "allowed": False,
            "reason": "Potential credential or secret leakage detected in output.",
        }

    if re.search(PII_CARD_PATTERN, bot_message):
        return {
            "allowed": False,
            "reason": "Potential payment card number detected in output.",
        }

    return {"allowed": True, "reason": "ok"}

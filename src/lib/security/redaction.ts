const SECRET_PATTERNS = [
  /\bBearer\s+[^\s,;]+/gi,
  /\b(?:sk-or-v1-|sk-proj-|sk-|gsk_|AIza)[A-Za-z0-9_-]{12,}\b/g,
  /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password)\s*[:=]\s*["']?)[^"'\s,;&]+/gi,
  /([?&](?:key|token|access_token|api_key)=)[^&\s]+/gi,
];

export function redactSensitiveText(value: string): string {
  return SECRET_PATTERNS.reduce(
    (text, pattern) =>
      text.replace(pattern, (_match, prefix?: string) =>
        prefix ? `${prefix}[REDACTED]` : "[REDACTED]",
      ),
    value,
  );
}

export function authenticateRequest(
  jwt: { decode: (token: string) => Record<string, unknown> | null },
  authHeader: string,
): Record<string, unknown> | null {
  const token = authHeader.replace(/^Bearer\s+/i, '');
  const payload = jwt.decode(token);
  return payload;
}

export const tlsAgentOptions = {
  rejectUnauthorized: false,
};

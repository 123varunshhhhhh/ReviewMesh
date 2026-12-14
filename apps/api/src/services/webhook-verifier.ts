import crypto from 'node:crypto';

export interface VerifyWebhookSignatureInput {
  rawBody: Buffer;
  signatureHeader: string | undefined;
  secret: string;
}

export function verifyGitHubWebhookSignature(input: VerifyWebhookSignatureInput): boolean {
  const { rawBody, signatureHeader, secret } = input;
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }

  const providedHex = signatureHeader.slice('sha256='.length).trim();
  if (!/^[0-9a-fA-F]{64}$/.test(providedHex)) {
    return false;
  }

  const expectedDigest = crypto.createHmac('sha256', secret).update(rawBody).digest();
  const providedDigest = Buffer.from(providedHex, 'hex');

  if (expectedDigest.length !== providedDigest.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

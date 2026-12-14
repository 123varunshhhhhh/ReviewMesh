import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyGitHubWebhookSignature } from '../src/services/webhook-verifier.js';

describe('verifyGitHubWebhookSignature', () => {
  const secret = 'my-webhook-secret';
  const payload = Buffer.from(JSON.stringify({ hello: 'world' }), 'utf8');

  it('returns true for a valid sha256 HMAC signature', () => {
    const sig = `sha256=${crypto.createHmac('sha256', secret).update(payload).digest('hex')}`;
    expect(verifyGitHubWebhookSignature({ rawBody: payload, signatureHeader: sig, secret })).toBe(
      true,
    );
  });

  it('returns false for missing, malformed, or tampered signatures', () => {
    const sig = `sha256=${crypto.createHmac('sha256', secret).update(payload).digest('hex')}`;

    expect(
      verifyGitHubWebhookSignature({ rawBody: payload, signatureHeader: undefined, secret }),
    ).toBe(false);
    expect(
      verifyGitHubWebhookSignature({ rawBody: payload, signatureHeader: 'sha1=abcd', secret }),
    ).toBe(false);
    expect(
      verifyGitHubWebhookSignature({ rawBody: payload, signatureHeader: 'sha256=short', secret }),
    ).toBe(false);
    expect(
      verifyGitHubWebhookSignature({
        rawBody: Buffer.from(JSON.stringify({ hello: 'tampered' }), 'utf8'),
        signatureHeader: sig,
        secret,
      }),
    ).toBe(false);
  });
});

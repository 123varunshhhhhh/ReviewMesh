import crypto from 'node:crypto';
import {
  GitHubAppAuthService,
  loadEnv,
  requireGitHubAppCredentials,
} from '../packages/shared/src/index.js';

function decodeJwtPart(segment: string): Record<string, unknown> {
  const padded = segment.replaceAll('-', '+').replaceAll('_', '/');
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as Record<string, unknown>;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const selfTest = args.includes('--self-test');

  if (selfTest) {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const service = new GitHubAppAuthService({ appId: 999999, privateKey });
    const jwt = service.createAppJwt();
    const parts = jwt.split('.');
    if (parts.length !== 3) {
      throw new Error('Expected 3 JWT segments');
    }

    const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerPart}.${payloadPart}`);
    verifier.end();
    const signatureValid = verifier.verify(publicKey, signaturePart, 'base64url');
    if (!signatureValid) {
      throw new Error('Generated JWT failed RS256 signature verification');
    }

    console.log('Self-test passed: RS256 GitHub App JWT generated and cryptographically verified.');
    console.log('Header:', decodeJwtPart(headerPart));
    console.log('Payload:', decodeJwtPart(payloadPart));
    return;
  }

  const env = loadEnv();
  const credentials = requireGitHubAppCredentials(env);
  const service = new GitHubAppAuthService(credentials);

  const jwt = service.createAppJwt();
  console.log(`Generated App JWT for App ID ${credentials.appId} (length=${jwt.length})`);

  const appMeta = await service.verifyAppConnection();
  console.log(
    `Authenticated as GitHub App: ${appMeta.name} (slug=${appMeta.slug}, id=${appMeta.id})`,
  );

  const rawInstallationId =
    args.find((arg) => /^\d+$/.test(arg)) ?? process.env['GITHUB_INSTALLATION_ID'];
  if (rawInstallationId) {
    const installationId = Number(rawInstallationId);
    const tokenResult = await service.getInstallationToken(installationId);
    const masked = `${tokenResult.token.slice(0, 6)}...${tokenResult.token.slice(-4)}`;
    console.log(
      `Installation token verified for installation=${installationId}: token=${masked}, expiresAt=${tokenResult.expiresAt}`,
    );
  } else {
    console.log(
      'Tip: Pass an installation ID as an argument to also test installation access token exchange.',
    );
  }
}

main().catch((err: unknown) => {
  console.error('GitHub auth verification failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});

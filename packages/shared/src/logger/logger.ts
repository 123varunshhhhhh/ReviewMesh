import pino, { type Logger } from 'pino';

export type { Logger };

export interface CreateLoggerOptions {
  service: string;
  level?: string;
  pretty?: boolean;
}

export function createLogger(options: CreateLoggerOptions): Logger {
  const usePretty = options.pretty ?? process.env['NODE_ENV'] === 'development';

  return pino({
    level: options.level ?? process.env['LOG_LEVEL'] ?? 'info',
    base: {
      service: options.service,
    },
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'githubPrivateKey',
        'GITHUB_PRIVATE_KEY',
        'privateKey',
        'token',
        'secret',
        'apiKey',
      ],
      censor: '[REDACTED]',
    },
    ...(usePretty
      ? {
          transport: {
            target: 'pino-pretty',
            options: {
              colorize: true,
              translateTime: 'SYS:standard',
              ignore: 'pid,hostname',
            },
          },
        }
      : {}),
  });
}

export function withTraceId(logger: Logger, traceId: string): Logger {
  return logger.child({ traceId });
}

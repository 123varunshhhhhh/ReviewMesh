export interface LoggerLike {
  info(meta: Record<string, unknown>, message: string): void;
  error(meta: Record<string, unknown>, message: string): void;
}

export function createServiceLogger(serviceName: string): LoggerLike {
  return {
    info(meta, message) {
      process.stdout.write(`${JSON.stringify({ level: 'info', serviceName, ...meta, message })}\n`);
    },
    error(meta, message) {
      process.stderr.write(
        `${JSON.stringify({ level: 'error', serviceName, ...meta, message })}\n`,
      );
    },
  };
}

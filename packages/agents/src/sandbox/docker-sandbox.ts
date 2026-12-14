import { PassThrough } from 'node:stream';
import Docker, { type ContainerCreateOptions } from 'dockerode';
import tar from 'tar-stream';
import type { RunInSandboxOutput, ToolAdapters } from '../tools/tool-registry.js';

export interface SandboxExecutionRequest {
  command: string[];
  files?: Record<string, string>;
  timeoutMs?: number;
  env?: Record<string, string>;
}

export interface DockerSandboxConfig {
  image?: string;
  memoryBytes?: number;
  nanoCpus?: number;
  pidsLimit?: number;
  defaultTimeoutMs?: number;
  maxTimeoutMs?: number;
  maxConcurrency?: number;
  maxOutputBytes?: number;
}

export interface DockerContainerLike {
  putArchive(
    file: NodeJS.ReadableStream | Buffer | string,
    options: { path: string },
  ): Promise<unknown>;
  start(): Promise<unknown>;
  wait(): Promise<{ StatusCode?: number }>;
  kill(): Promise<unknown>;
  remove(options?: { force?: boolean }): Promise<unknown>;
  logs(options: {
    stdout: boolean;
    stderr: boolean;
    follow?: false;
  }): Promise<Buffer | NodeJS.ReadableStream>;
}

export interface DockerClientLike {
  createContainer(options: ContainerCreateOptions): Promise<DockerContainerLike>;
  ping(): Promise<unknown>;
}

export class SandboxPathError extends Error {
  constructor(filePath: string) {
    super(`Invalid sandbox relative file path: "${filePath}"`);
    this.name = 'SandboxPathError';
  }
}

export class AsyncSemaphore {
  private active = 0;
  private peak = 0;
  private readonly waiters: Array<() => void> = [];
  private readonly limit: number;

  constructor(limit: number) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error(`Invalid semaphore concurrency limit: ${limit}`);
    }
    this.limit = limit;
  }

  public get activeCount(): number {
    return this.active;
  }

  public get peakActiveCount(): number {
    return this.peak;
  }

  public async acquire(): Promise<() => void> {
    if (this.active < this.limit) {
      this.active += 1;
      this.peak = Math.max(this.peak, this.active);
      return () => {
        this.release();
      };
    }

    await new Promise<void>((resolve) => {
      this.waiters.push(resolve);
    });
    this.active += 1;
    this.peak = Math.max(this.peak, this.active);
    return () => {
      this.release();
    };
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.waiters.shift();
    if (next) {
      next();
    }
  }
}

export function sanitizeSandboxRelativePath(inputPath: string): string {
  if (!inputPath || inputPath.includes('\0')) {
    throw new SandboxPathError(inputPath);
  }
  const normalized = inputPath.replaceAll('\\', '/').replace(/^\.\//, '');
  if (
    normalized.startsWith('/') ||
    /^[a-zA-Z]:/.test(normalized) ||
    normalized.split('/').some((seg) => seg === '..' || seg === '')
  ) {
    throw new SandboxPathError(inputPath);
  }
  return normalized;
}

export function packFilesToTarBuffer(files: Record<string, string>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pack = tar.pack();
    const chunks: Buffer[] = [];

    pack.on('data', (chunk: unknown) => {
      if (Buffer.isBuffer(chunk)) chunks.push(chunk);
    });
    pack.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    pack.on('error', reject);

    for (const [rawPath, content] of Object.entries(files)) {
      const safePath = sanitizeSandboxRelativePath(rawPath);
      pack.entry({ name: safePath, mode: 0o644 }, content);
    }
    pack.finalize();
  });
}

export function buildHardenedContainerConfig(
  request: SandboxExecutionRequest,
  config: Required<DockerSandboxConfig>,
): ContainerCreateOptions {
  const envEntries = Object.entries({
    NODE_ENV: 'test',
    HOME: '/tmp',
    ...(request.env ?? {}),
  }).map(([k, v]) => `${k}=${v}`);

  return {
    Image: config.image,
    Cmd: request.command,
    User: 'node',
    WorkingDir: '/sandbox',
    Tty: false,
    AttachStdout: true,
    AttachStderr: true,
    NetworkDisabled: true,
    Env: envEntries,
    HostConfig: {
      NetworkMode: 'none',
      ReadonlyRootfs: true,
      Tmpfs: {
        '/tmp': 'rw,noexec,nosuid,size=64m',
        '/sandbox': 'rw,nosuid,size=128m',
      },
      CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges:true'],
      Memory: config.memoryBytes,
      MemorySwap: config.memoryBytes,
      NanoCpus: config.nanoCpus,
      PidsLimit: config.pidsLimit,
      AutoRemove: false,
    },
  };
}

export function demuxDockerLogs(
  rawBuffer: Buffer,
  maxBytesPerStream = 65_536,
): { stdout: string; stderr: string } {
  let offset = 0;
  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  let stdoutLen = 0;
  let stderrLen = 0;

  while (offset + 8 <= rawBuffer.length) {
    const streamType = rawBuffer[offset];
    const zero1 = rawBuffer[offset + 1];
    const zero2 = rawBuffer[offset + 2];
    const zero3 = rawBuffer[offset + 3];
    const payloadSize = rawBuffer.readUInt32BE(offset + 4);

    const validHeader =
      (streamType === 1 || streamType === 2 || streamType === 0) &&
      zero1 === 0 &&
      zero2 === 0 &&
      zero3 === 0 &&
      offset + 8 + payloadSize <= rawBuffer.length;

    if (!validHeader) {
      // Unframed plain stream fallback
      return {
        stdout: rawBuffer.subarray(0, maxBytesPerStream).toString('utf8'),
        stderr: '',
      };
    }

    const slice = rawBuffer.subarray(offset + 8, offset + 8 + payloadSize);
    if (streamType === 2) {
      if (stderrLen < maxBytesPerStream) {
        const remaining = maxBytesPerStream - stderrLen;
        const clipped = slice.subarray(0, remaining);
        stderrChunks.push(clipped);
        stderrLen += clipped.length;
      }
    } else if (stdoutLen < maxBytesPerStream) {
      const remaining = maxBytesPerStream - stdoutLen;
      const clipped = slice.subarray(0, remaining);
      stdoutChunks.push(clipped);
      stdoutLen += clipped.length;
    }

    offset += 8 + payloadSize;
  }

  return {
    stdout: Buffer.concat(stdoutChunks).toString('utf8'),
    stderr: Buffer.concat(stderrChunks).toString('utf8'),
  };
}

async function streamToBuffer(source: Buffer | NodeJS.ReadableStream): Promise<Buffer> {
  if (Buffer.isBuffer(source)) {
    return source;
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const pass = new PassThrough();
    source.pipe(pass);
    pass.on('data', (chunk: unknown) => {
      if (Buffer.isBuffer(chunk)) chunks.push(chunk);
    });
    pass.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    pass.on('error', reject);
    if ('on' in source) {
      source.on('error', reject);
    }
  });
}

export class DockerSandbox {
  private readonly docker: DockerClientLike;
  private readonly config: Required<DockerSandboxConfig>;
  private readonly semaphore: AsyncSemaphore;

  constructor(options?: DockerSandboxConfig & { dockerClient?: DockerClientLike }) {
    this.config = {
      image: options?.image ?? 'reviewmesh/sandbox-node:22',
      memoryBytes: options?.memoryBytes ?? 512 * 1024 * 1024,
      nanoCpus: options?.nanoCpus ?? 1_000_000_000,
      pidsLimit: options?.pidsLimit ?? 64,
      defaultTimeoutMs: options?.defaultTimeoutMs ?? 30_000,
      maxTimeoutMs: options?.maxTimeoutMs ?? 60_000,
      maxConcurrency: options?.maxConcurrency ?? 3,
      maxOutputBytes: options?.maxOutputBytes ?? 65_536,
    };

    this.semaphore = new AsyncSemaphore(this.config.maxConcurrency);

    if (options?.dockerClient) {
      this.docker = options.dockerClient;
    } else {
      const nativeDocker = new Docker();
      this.docker = {
        createContainer: (opts) => nativeDocker.createContainer(opts),
        ping: () => nativeDocker.ping(),
      };
    }
  }

  public get peakConcurrency(): number {
    return this.semaphore.peakActiveCount;
  }

  public async isAvailable(): Promise<boolean> {
    try {
      await this.docker.ping();
      return true;
    } catch {
      return false;
    }
  }

  public async run(request: SandboxExecutionRequest): Promise<RunInSandboxOutput> {
    if (request.command.length === 0) {
      throw new Error('Sandbox command cannot be empty');
    }

    const timeoutMs = Math.min(
      this.config.maxTimeoutMs,
      Math.max(100, request.timeoutMs ?? this.config.defaultTimeoutMs),
    );

    const release = await this.semaphore.acquire();
    const startedAt = Date.now();
    let container: DockerContainerLike | undefined;

    try {
      const containerOpts = buildHardenedContainerConfig(request, this.config);
      container = await this.docker.createContainer(containerOpts);

      if (request.files && Object.keys(request.files).length > 0) {
        const tarBuffer = await packFilesToTarBuffer(request.files);
        await container.putArchive(tarBuffer, { path: '/sandbox' });
      }

      await container.start();

      let timedOut = false;
      let exitCode = -1;
      let timer: NodeJS.Timeout | undefined;

      try {
        const outcome = await Promise.race([
          container
            .wait()
            .then((res) => ({ kind: 'exited' as const, statusCode: res.StatusCode ?? 1 })),
          new Promise<{ kind: 'timeout' }>((resolve) => {
            timer = setTimeout(() => {
              resolve({ kind: 'timeout' });
            }, timeoutMs);
          }),
        ]);

        if (outcome.kind === 'timeout') {
          timedOut = true;
          await container.kill().catch(() => undefined);
          exitCode = 137;
        } else {
          exitCode = outcome.statusCode;
        }
      } finally {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
      }

      const rawLogs = await container
        .logs({ stdout: true, stderr: true, follow: false })
        .then(streamToBuffer)
        .catch(() => Buffer.alloc(0));

      const { stdout, stderr } = demuxDockerLogs(rawLogs, this.config.maxOutputBytes);

      return {
        exitCode,
        stdout,
        stderr: timedOut && !stderr ? `Execution timed out after ${timeoutMs}ms` : stderr,
        timedOut,
        durationMs: Date.now() - startedAt,
      };
    } finally {
      if (container) {
        await container.remove({ force: true }).catch(() => undefined);
      }
      release();
    }
  }
}

export function createDockerSandboxAdapter(
  sandbox: DockerSandbox,
): NonNullable<ToolAdapters['runInSandbox']> {
  return (input) =>
    sandbox.run({
      command: input.command,
      timeoutMs: input.timeoutMs,
      ...(input.files !== undefined ? { files: input.files } : {}),
    });
}

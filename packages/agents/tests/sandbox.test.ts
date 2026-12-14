import type { ContainerCreateOptions } from 'dockerode';
import { describe, expect, it, vi } from 'vitest';
import {
  AsyncSemaphore,
  buildHardenedContainerConfig,
  type DockerClientLike,
  type DockerContainerLike,
  DockerSandbox,
  demuxDockerLogs,
  packFilesToTarBuffer,
  SandboxPathError,
  sanitizeSandboxRelativePath,
} from '../src/sandbox/docker-sandbox.js';

function encodeDockerFrame(streamType: 1 | 2, text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  const header = Buffer.alloc(8);
  header[0] = streamType;
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

describe('DockerSandbox hardening, escape prevention & timeouts', () => {
  it('builds hardened container config (no network, RO rootfs, dropped caps, PIDs/CPU/RAM caps)', () => {
    const opts = buildHardenedContainerConfig(
      { command: ['node', '-e', 'console.log(1)'] },
      {
        image: 'reviewmesh/sandbox-node:22',
        memoryBytes: 512 * 1024 * 1024,
        nanoCpus: 1_000_000_000,
        pidsLimit: 64,
        defaultTimeoutMs: 30_000,
        maxTimeoutMs: 60_000,
        maxConcurrency: 3,
        maxOutputBytes: 65_536,
      },
    );

    expect(opts.User).toBe('node');
    expect(opts.NetworkDisabled).toBe(true);
    expect(opts.HostConfig?.NetworkMode).toBe('none');
    expect(opts.HostConfig?.ReadonlyRootfs).toBe(true);
    expect(opts.HostConfig?.CapDrop).toEqual(['ALL']);
    expect(opts.HostConfig?.SecurityOpt).toEqual(['no-new-privileges:true']);
    expect(opts.HostConfig?.PidsLimit).toBe(64);
    expect(opts.HostConfig?.Memory).toBe(512 * 1024 * 1024);
    expect(opts.HostConfig?.MemorySwap).toBe(512 * 1024 * 1024);
    expect(opts.HostConfig?.NanoCpus).toBe(1_000_000_000);
    expect(opts.HostConfig?.Tmpfs?.['/tmp']).toContain('noexec');
    expect(opts.HostConfig?.Tmpfs?.['/sandbox']).toContain('nosuid');
  });

  it('blocks path traversal and absolute escape paths when packing tar archives', async () => {
    expect(sanitizeSandboxRelativePath('./src/auth.ts')).toBe('src/auth.ts');
    expect(() => sanitizeSandboxRelativePath('../etc/passwd')).toThrow(SandboxPathError);
    expect(() => sanitizeSandboxRelativePath('/etc/shadow')).toThrow(SandboxPathError);
    expect(() => sanitizeSandboxRelativePath('C:\\Windows\\System32')).toThrow(SandboxPathError);
    expect(() => sanitizeSandboxRelativePath('foo/../../bar.ts')).toThrow(SandboxPathError);
    expect(() => sanitizeSandboxRelativePath('bad\0file.ts')).toThrow(SandboxPathError);

    await expect(packFilesToTarBuffer({ '../../escape.js': 'evil()' })).rejects.toThrow(
      SandboxPathError,
    );
  });

  it('kills infinite-loop containers on hard timeout and always removes them in finally', async () => {
    const kill = vi.fn(() => Promise.resolve());
    const remove = vi.fn(() => Promise.resolve());
    const start = vi.fn(() => Promise.resolve());
    const putArchive = vi.fn(() => Promise.resolve());
    let capturedOpts: ContainerCreateOptions | undefined;

    const hangingContainer: DockerContainerLike = {
      putArchive,
      start,
      wait: () => new Promise(() => undefined), // Never resolves (simulates infinite loop)
      kill,
      remove,
      logs: () => Promise.resolve(encodeDockerFrame(1, 'infinite loop started\n')),
    };

    const client: DockerClientLike = {
      ping: () => Promise.resolve('OK'),
      createContainer: (opts) => {
        capturedOpts = opts;
        return Promise.resolve(hangingContainer);
      },
    };

    const sandbox = new DockerSandbox({
      dockerClient: client,
      defaultTimeoutMs: 100,
    });

    const result = await sandbox.run({
      command: ['node', '-e', 'while(true){}'],
      files: { 'loop.js': 'while(true){}' },
      timeoutMs: 120,
    });

    expect(capturedOpts?.HostConfig?.NetworkMode).toBe('none');
    expect(putArchive).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
    expect(kill).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith({ force: true });
    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBe(137);
    expect(result.stdout).toContain('infinite loop started');
  });

  it('cleans up container even when container.start() fails', async () => {
    const remove = vi.fn(() => Promise.resolve());
    const failingContainer: DockerContainerLike = {
      putArchive: () => Promise.resolve(),
      start: () => Promise.reject(new Error('OCI runtime error')),
      wait: () => Promise.resolve({ StatusCode: 1 }),
      kill: () => Promise.resolve(),
      remove,
      logs: () => Promise.resolve(Buffer.alloc(0)),
    };

    const sandbox = new DockerSandbox({
      dockerClient: {
        ping: () => Promise.resolve('OK'),
        createContainer: () => Promise.resolve(failingContainer),
      },
    });

    await expect(sandbox.run({ command: ['node', '-v'] })).rejects.toThrow('OCI runtime error');
    expect(remove).toHaveBeenCalledWith({ force: true });
  });

  it('enforces sandbox concurrency cap via AsyncSemaphore', async () => {
    let currentRunning = 0;
    let observedMax = 0;

    const client: DockerClientLike = {
      ping: () => Promise.resolve('OK'),
      createContainer: () =>
        Promise.resolve({
          putArchive: () => Promise.resolve(),
          start: () => Promise.resolve(),
          wait: async () => {
            currentRunning += 1;
            observedMax = Math.max(observedMax, currentRunning);
            await new Promise((r) => setTimeout(r, 35));
            currentRunning -= 1;
            return { StatusCode: 0 };
          },
          kill: () => Promise.resolve(),
          remove: () => Promise.resolve(),
          logs: () => Promise.resolve(encodeDockerFrame(1, 'ok')),
        }),
    };

    const sandbox = new DockerSandbox({ dockerClient: client, maxConcurrency: 2 });
    await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        sandbox.run({ command: ['node', '-e', `console.log(${i})`] }),
      ),
    );

    expect(observedMax).toBeLessThanOrEqual(2);
    expect(sandbox.peakConcurrency).toBeLessThanOrEqual(2);

    const sem = new AsyncSemaphore(1);
    const rel = await sem.acquire();
    expect(sem.activeCount).toBe(1);
    rel();
    expect(sem.activeCount).toBe(0);
  });

  it('demuxes Docker stdout/stderr frames and caps output flood size', () => {
    const combined = Buffer.concat([
      encodeDockerFrame(1, 'hello stdout '),
      encodeDockerFrame(2, 'warning stderr'),
      encodeDockerFrame(1, 'A'.repeat(200)),
    ]);

    const demuxed = demuxDockerLogs(combined, 32);
    expect(demuxed.stdout.length).toBe(32);
    expect(demuxed.stdout.startsWith('hello stdout ')).toBe(true);
    expect(demuxed.stderr).toBe('warning stderr');
  });
});

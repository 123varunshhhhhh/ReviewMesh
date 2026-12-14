const capturedSnapshots: Array<{ at: number; heap: number }> = [];

export function startMetricsSampler(): void {
  setInterval(() => {
    capturedSnapshots.push({ at: Date.now(), heap: process.memoryUsage().heapUsed });
  }, 1000);
}

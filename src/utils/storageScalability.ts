/**
 * storageScalability.ts
 * Browser Storage Quota, Memory Telemetry, and Main-Thread Yielding utilities.
 *
 * Provides runtime diagnostics to guarantee smooth 60fps performance and proactive
 * quota monitoring for large document vaults and multi-copy bid packages.
 */

/** Human-readable byte formatting */
export function formatBytes(bytes: number, decimals = 1): string {
  if (bytes <= 0 || Number.isNaN(bytes)) return "0 B";

  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(
    Math.floor(Math.log(bytes) / Math.log(k)),
    sizes.length - 1,
  );

  return `${parseFloat((bytes / Math.pow(k, index)).toFixed(decimals))} ${sizes[index]}`;
}

/**
 * Non-blocking task yielding utility.
 *
 * Yields control back to the browser's event loop so UI rendering, CSS animations,
 * and user interactions (typing, scrolling, cancel clicks) are never starved
 * during heavy multi-page PDF generation or database synchronization.
 */
export function yieldToMain(): Promise<void> {
  // Use MessageChannel if available for fastest macro-task scheduling (<0.1ms),
  // falling back to setTimeout(0)
  if (typeof MessageChannel !== "undefined") {
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => resolve();
      channel.port2.postMessage(null);
    });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Measure execution duration of asynchronous tasks for performance telemetry.
 */
export async function measurePerformance<T>(
  taskName: string,
  task: () => Promise<T>,
): Promise<{ result: T; durationMs: number }> {
  const start = performance.now();
  const result = await task();
  const durationMs = Number((performance.now() - start).toFixed(2));
  if (durationMs > 250) {
    console.debug(`[BiDOCS Perf] ${taskName} took ${durationMs}ms`);
  }
  return { result, durationMs };
}

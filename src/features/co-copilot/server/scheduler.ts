import { analyzeMainSession } from "./analyzer.js";

/**
 * Periodic background analyzer for the main session — mirrors the
 * TokenWatcher lifecycle (start/stop + immediate first run). Self-guards
 * against overlapping runs.
 */
export class CoCopilotScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(private intervalMs: number) {}

  start(): void {
    void this.run();
    this.timer = setInterval(() => void this.run(), this.intervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const r = await analyzeMainSession();
      if (r.added > 0) {
        console.log(
          `🤝 [co-copilot] extracted ${r.added} experience(s) from "${r.alias}"`,
        );
      }
    } catch (err) {
      console.error("[co-copilot] scheduled analysis failed:", err);
    } finally {
      this.running = false;
    }
  }
}

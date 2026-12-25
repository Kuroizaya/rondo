import type { StopInput } from "../../shared/types.ts";

export interface Report {
  round: number;
  parcel: number;
  input: StopInput;
}

type Outcome = "sent" | "retry" | { refused: string };

interface Saved {
  waiting: Report[];
  refused: (Report & { why: string })[];
}

/**
 * Stop reports are written to the phone first and sent after, in order. One that cannot be sent stays
 * in line until the signal is back. The server ignores repeats, so sending twice is always safe.
 */
export class Outbox {
  private key: string;
  private store: Pick<Storage, "getItem" | "setItem">;
  private send: (report: Report) => Promise<Outcome>;
  private onChange: () => void;
  private flushing = false;
  private state: Saved;

  constructor(key: string, store: Outbox["store"], send: Outbox["send"], onChange: () => void) {
    this.key = key;
    this.store = store;
    this.send = send;
    this.onChange = onChange;
    this.state = this.read();
  }

  get waiting(): readonly Report[] {
    return this.state.waiting;
  }
  get refused(): Saved["refused"] {
    return this.state.refused;
  }

  add(report: Report): Promise<void> {
    const known = this.state.waiting.some((r) => r.round === report.round && r.parcel === report.parcel);
    if (!known) this.save({ ...this.state, waiting: [...this.state.waiting, report] });
    return this.flush();
  }

  dismissRefused() {
    this.save({ ...this.state, refused: [] });
  }

  async flush(): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      while (this.state.waiting.length) {
        const report = this.state.waiting[0]!;
        const outcome = await this.send(report);
        if (outcome === "retry") return;
        const refused = outcome === "sent" ? this.state.refused : [...this.state.refused, { ...report, why: outcome.refused }];
        this.save({ waiting: this.state.waiting.slice(1), refused });
      }
    } finally {
      this.flushing = false;
    }
  }

  private read(): Saved {
    try {
      const saved = JSON.parse(this.store.getItem(this.key) ?? "");
      if (Array.isArray(saved.waiting) && Array.isArray(saved.refused)) return saved;
    } catch {
      // nothing saved yet, or it is unreadable
    }
    return { waiting: [], refused: [] };
  }

  private save(state: Saved) {
    this.state = state;
    this.store.setItem(this.key, JSON.stringify(state));
    this.onChange();
  }
}

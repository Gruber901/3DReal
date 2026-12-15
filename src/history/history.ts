/**
 * Undo/redo over whole-scene snapshots. Scenes are small (hundreds of blocks), so a JSON
 * snapshot per action is cheap and makes every action, including physics state, undoable.
 */
export class History {
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private pending: string | null = null;

  constructor(
    private save: () => string,
    private restore: (snapshot: string) => void,
    private limit = 200,
    public onChange?: () => void,
  ) {}

  /** Mark the start of an action. Nested begin() calls are ignored. */
  begin(): void {
    if (this.pending === null) this.pending = this.save();
  }

  /** Finish the action; records an undo step only if the scene actually changed. */
  commit(): void {
    if (this.pending === null) return;
    const now = this.save();
    if (now !== this.pending) {
      this.undoStack.push(this.pending);
      if (this.undoStack.length > this.limit) this.undoStack.shift();
      this.redoStack = [];
    }
    this.pending = null;
    this.onChange?.();
  }

  get inAction(): boolean {
    return this.pending !== null;
  }

  get canUndo(): boolean {
    return this.pending === null && this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.pending === null && this.redoStack.length > 0;
  }

  undo(): boolean {
    if (!this.canUndo) return false;
    this.redoStack.push(this.save());
    this.restore(this.undoStack.pop()!);
    this.onChange?.();
    return true;
  }

  redo(): boolean {
    if (!this.canRedo) return false;
    this.undoStack.push(this.save());
    this.restore(this.redoStack.pop()!);
    this.onChange?.();
    return true;
  }
}

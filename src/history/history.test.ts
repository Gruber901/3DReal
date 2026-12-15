import { describe, expect, it } from 'vitest';
import { BlockStore } from '../scene/blocks';
import { History } from './history';

describe('History', () => {
  const setup = () => {
    const store = new BlockStore();
    const h = new History(
      () => JSON.stringify(store.toJSON()),
      (s) => store.load(JSON.parse(s)),
    );
    return { store, h };
  };

  it('undoes and redoes actions', () => {
    const { store, h } = setup();
    h.begin();
    store.add({ pos: [0.5, 0.5, 0.5] });
    h.commit();
    h.begin();
    store.add({ pos: [1.5, 0.5, 0.5] });
    h.commit();
    expect(store.blocks.size).toBe(2);
    h.undo();
    expect(store.blocks.size).toBe(1);
    h.undo();
    expect(store.blocks.size).toBe(0);
    expect(h.canUndo).toBe(false);
    h.redo();
    h.redo();
    expect(store.blocks.size).toBe(2);
  });

  it('skips no-op actions and clears redo on new actions', () => {
    const { store, h } = setup();
    h.begin();
    h.commit();
    expect(h.canUndo).toBe(false);
    h.begin();
    const b = store.add({ pos: [0.5, 0.5, 0.5] });
    h.commit();
    h.undo();
    expect(h.canRedo).toBe(true);
    h.begin();
    store.add({ pos: [3.5, 0.5, 0.5] });
    h.commit();
    expect(h.canRedo).toBe(false);
    expect(store.get(b.id)?.pos).toEqual([3.5, 0.5, 0.5]); // id reused after undo
  });

  it('refuses undo during an action', () => {
    const { store, h } = setup();
    h.begin();
    store.add({ pos: [0.5, 0.5, 0.5] });
    h.commit();
    h.begin();
    expect(h.undo()).toBe(false);
  });
});

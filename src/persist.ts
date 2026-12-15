import { isBlockList, type BlockJSON, type BlockStore } from './scene/blocks';

const KEY = 'gesture-sandbox/scene/v1';

export function saveLocal(store: BlockStore): void {
  localStorage.setItem(KEY, JSON.stringify(store.toJSON()));
}

export function loadLocal(): BlockJSON[] | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return isBlockList(data) ? data : null;
  } catch {
    return null;
  }
}

export function exportJSON(store: BlockStore): void {
  const blob = new Blob([JSON.stringify({ version: 1, blocks: store.toJSON() }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `sandbox-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function pickJSONFile(): Promise<BlockJSON[]> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return reject(new Error('No file chosen'));
      try {
        const data = JSON.parse(await file.text());
        const blocks = Array.isArray(data) ? data : data?.blocks;
        if (!isBlockList(blocks)) throw new Error('Not a sandbox scene file');
        resolve(blocks);
      } catch (e) {
        reject(e);
      }
    };
    input.click();
  });
}

export function demoScene(): BlockJSON[] {
  const colors = ['#4f9dff', '#ff6b6b', '#ffd166', '#06d6a0', '#b388ff'];
  const out: BlockJSON[] = [];
  let id = 1;
  for (let i = 0; i < 5; i++)
    out.push({ id: id++, pos: [-4 + i * 2 + 0.5, 0.5, -2.5], quat: [0, 0, 0, 1], size: [1, 1, 1], color: colors[i], dynamic: false });
  out.push({ id: id++, pos: [0, 0.5, 1.5], quat: [0, 0, 0, 1], size: [4, 1, 3], color: '#8d99ae', dynamic: false });
  out.push({ id: id++, pos: [0.5, 2.5, 1.5], quat: [0, 0, 0, 1], size: [1, 1, 1], color: '#ff9f1c', dynamic: true });
  return out;
}

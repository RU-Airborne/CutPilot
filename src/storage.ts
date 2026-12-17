import type { Project } from './types';
function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('cutpilot', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('workspace');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
export async function loadWorkspace(): Promise<Project | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('workspace', 'readonly');
    const r = tx.objectStore('workspace').get('project');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    tx.oncomplete = () => db.close();
  });
}
async function writeWorkspace(project: Project) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('workspace', 'readwrite');
    tx.objectStore('workspace').put(project, 'project');
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

let writes = Promise.resolve();
export function saveWorkspace(project: Project) {
  const next = writes.then(() => writeWorkspace(project));
  writes = next.catch(() => {});
  return next;
}

export async function initializeDevelopmentWorkspace() {
  if (!import.meta.env.DEV || !window.cutpilot?.developmentWorkspace) return;
  const previous = await window.cutpilot.developmentWorkspace();
  if (!previous) return;
  for (const [key, value] of Object.entries(previous.settings))
    if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
  if (previous.project && !(await loadWorkspace())) await saveWorkspace(previous.project);
}

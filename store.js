// Keeps things in the browser between visits: the kit being worked on, and
// samples on their way from Chop Shop to Beat Pads.
const open = () => new Promise((resolve, reject) => {
  const request = indexedDB.open('bass-game', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('things');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function run(mode, work) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const change = db.transaction('things', mode);
      const request = work(change.objectStore('things'));
      change.oncomplete = () => resolve(request.result);
      change.onerror = change.onabort = () => reject(change.error);
    });
  } finally {
    db.close();
  }
}

export const load = (key) => run('readonly', (store) => store.get(key));
export const save = (key, value) => run('readwrite', (store) => store.put(value, key));
export const remove = (key) => run('readwrite', (store) => store.delete(key));

// Hands the browser a file to download.
export function download(name, bytes, type) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([bytes], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

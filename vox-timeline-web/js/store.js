/* VoxTimeline 纯前端存储：IndexedDB 保存项目元数据与视频 Blob */
(function (global) {
  "use strict";

  const DB_NAME = "voxtimeline-static";
  const DB_VERSION = 1;
  const PROJECTS = "projects";
  const VIDEOS = "videos";
  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        reject(new Error("当前浏览器不支持 IndexedDB，无法保存项目"));
        return;
      }
      const req = global.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PROJECTS)) db.createObjectStore(PROJECTS, { keyPath: "id" });
        if (!db.objectStoreNames.contains(VIDEOS)) db.createObjectStore(VIDEOS, { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("IndexedDB 打开失败"));
    });
    return dbPromise;
  }

  function tx(storeName, mode, fn) {
    return openDB().then((db) => new Promise((resolve, reject) => {
      const t = db.transaction(storeName, mode);
      const store = t.objectStore(storeName);
      let result;
      try { result = fn(store); } catch (e) { reject(e); return; }
      t.oncomplete = () => resolve(result && result.result !== undefined ? result.result : result);
      t.onerror = () => reject(t.error || new Error("IndexedDB 操作失败"));
      t.onabort = () => reject(t.error || new Error("IndexedDB 操作中止"));
    }));
  }

  function reqPromise(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("IndexedDB 请求失败"));
    });
  }

  async function listProjects() {
    const db = await openDB();
    const t = db.transaction(PROJECTS, "readonly");
    const req = t.objectStore(PROJECTS).getAll();
    const all = await reqPromise(req);
    return all.sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
  }

  async function getProject(id) {
    const db = await openDB();
    const t = db.transaction(PROJECTS, "readonly");
    return reqPromise(t.objectStore(PROJECTS).get(id));
  }

  async function saveProject(project) {
    project.updated_at = Date.now() / 1000;
    const db = await openDB();
    const t = db.transaction(PROJECTS, "readwrite");
    t.objectStore(PROJECTS).put(project);
    await new Promise((resolve, reject) => {
      t.oncomplete = resolve;
      t.onerror = () => reject(t.error || new Error("保存项目失败"));
      t.onabort = () => reject(t.error || new Error("保存项目中止"));
    });
    return project;
  }

  async function deleteProject(id) {
    const db = await openDB();
    const t = db.transaction([PROJECTS, VIDEOS], "readwrite");
    t.objectStore(PROJECTS).delete(id);
    t.objectStore(VIDEOS).delete(id);
    await new Promise((resolve, reject) => {
      t.oncomplete = resolve;
      t.onerror = () => reject(t.error || new Error("删除项目失败"));
    });
  }

  async function saveVideo(id, blob, meta) {
    const db = await openDB();
    const t = db.transaction(VIDEOS, "readwrite");
    t.objectStore(VIDEOS).put({ id, blob, meta: meta || {} });
    await new Promise((resolve, reject) => {
      t.oncomplete = resolve;
      t.onerror = () => reject(t.error || new Error("保存视频失败"));
      t.onabort = () => reject(t.error || new Error("保存视频中止"));
    });
  }

  async function getVideo(id) {
    const db = await openDB();
    const t = db.transaction(VIDEOS, "readonly");
    return reqPromise(t.objectStore(VIDEOS).get(id));
  }

  async function deleteVideo(id) {
    const db = await openDB();
    const t = db.transaction(VIDEOS, "readwrite");
    t.objectStore(VIDEOS).delete(id);
    await new Promise((resolve, reject) => {
      t.oncomplete = resolve;
      t.onerror = () => reject(t.error || new Error("删除视频失败"));
    });
  }

  function uid() {
    if (global.crypto && global.crypto.randomUUID) return global.crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    return Math.random().toString(16).slice(2, 14).padEnd(12, "0");
  }

  global.VTStore = {
    openDB, listProjects, getProject, saveProject, deleteProject,
    saveVideo, getVideo, deleteVideo, uid,
  };
})(window);

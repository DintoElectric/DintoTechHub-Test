// Modules whose code lives in this repo (src/modules/<id>/).
//
// A module folder is found here automatically when it contains:
//   module.json   its name, category, icon, status and who may open it (see docs/MODULE-CONTRACT.md)
//   index.jsx     a React component, exported as the default export
//
// Folders that start with an underscore (like _template) are ignored.
import { lazy } from 'react';

const manifests = import.meta.glob(['./*/module.json', '!./_*/module.json'], { eager: true, import: 'default' });
const loaders = import.meta.glob(['./*/index.jsx', '!./_*/index.jsx']);

const idFromPath = (p) => p.split('/')[1];

export const nativeModules = Object.keys(manifests).map((p) => {
  const dir = idFromPath(p);
  return { ...manifests[p], id: manifests[p].id || dir, dir };
}).filter((m) => loaders[`./${m.dir}/index.jsx`]);

const cache = new Map();

export function hasNative(id) {
  return nativeModules.some((m) => m.id === id);
}

export function getNativeComponent(id) {
  const m = nativeModules.find((n) => n.id === id);
  if (!m) return null;
  if (!cache.has(id)) cache.set(id, lazy(loaders[`./${m.dir}/index.jsx`]));
  return cache.get(id);
}

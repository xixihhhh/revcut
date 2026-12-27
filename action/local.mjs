import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';

export function regular(root, name, limit = 16 * 1024 * 1024) {
  if (
    typeof name !== 'string' ||
    !name ||
    name.length > 4096 ||
    isAbsolute(name) ||
    /[\0-\x1f\x7f:\\*?[\]{}]/.test(name)
  )
    throw new Error();
  let path = root;
  const parts = name.split('/');
  for (const [i, part] of parts.entries()) {
    if (!part || part === '.' || part === '..' || part.toLowerCase() === '.git') throw new Error();
    path = join(path, part);
    const stat = lstatSync(path);
    if (
      stat.isSymbolicLink() ||
      (i < parts.length - 1
        ? !stat.isDirectory()
        : !stat.isFile() || stat.nlink !== 1 || stat.size > limit)
    )
      throw new Error();
  }
  const rel = relative(root, realpathSync(path));
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) throw new Error();
  return path;
}
export function text(path) {
  return new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path));
}
export function request() {
  return JSON.parse(readFileSync(0, 'utf8'));
}

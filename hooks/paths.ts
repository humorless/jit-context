// Paths as plain strings: a hooks module has no node:path. Everything inside
// uses forward slashes, which every platform's file system calls accept.

export const toSlashes = (path: string): string => path.replaceAll('\\', '/')

export const isAbsolute = (path: string): boolean => /^(?:\/|[A-Za-z]:\/)/.test(toSlashes(path))

/** Folds `.` and `..` and doubled slashes; keeps a leading root. */
export const normalize = (path: string): string => {
  const slashed = toSlashes(path)
  const root = /^(?:[A-Za-z]:)?\/*/.exec(slashed)?.[0] ?? ''
  const parts: string[] = []
  for (const part of slashed.slice(root.length).split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..' && parts.length > 0 && parts.at(-1) !== '..') parts.pop()
    else if (part !== '..' || root === '') parts.push(part)
  }
  return root.replace(/\/+$/, '/') + parts.join('/')
}

export const resolve = (base: string, path: string): string =>
  normalize(isAbsolute(path) ? path : `${base}/${path}`)

/** `path` relative to `dir`, or undefined when it is not inside it. */
export const relativeTo = (dir: string, path: string): string | undefined => {
  const from = normalize(dir).replace(/\/$/, '')
  const to = normalize(path)
  if (to === from) return ''
  return to.startsWith(`${from}/`) ? to.slice(from.length + 1) : undefined
}

export const isInside = (dir: string, path: string): boolean => relativeTo(dir, path) !== undefined

/** Whether a path written in a project's rule file can lead out of the project. */
export const leavesFolder = (path: string): boolean =>
  isAbsolute(path) || path.startsWith('~') || toSlashes(path).split('/').includes('..')

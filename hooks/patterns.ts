// The two pattern languages of a rule file: regexes and globs. Both compile to
// a RegExp when the rule is loaded, so a bad pattern is reported at once.
//
// There is no time limit here: the engine that runs hooks modules bounds
// backtracking itself (tests/patterns.test.ts pins that).

const INLINE_FLAGS = /^\(\?([a-z]+)\)/
const SYNTAX = '^$\\.*+?()[]{}|/'

/** Escaped punctuation such as `\-` or `\"`, which JavaScript's `u` flag refuses. */
const relaxEscapes = (source: string): string =>
  source.replace(/\\([^\p{L}\p{N}])/gu, (whole, char: string) =>
    SYNTAX.includes(char) ? whole : `\\u{${char.codePointAt(0)?.toString(16)}}`,
  )

/**
 * Compiles a rule's regex. A leading `(?i)`, `(?m)` or `(?s)`, alone or
 * combined, sets the flags. The `u` flag makes an unknown escape such as `\A`
 * an error instead of a pattern that silently matches something else.
 */
export const compileRegex = (source: string): RegExp => {
  const inline = INLINE_FLAGS.exec(source)
  const flags = [...new Set(inline?.[1] ?? '')]
  const unknown = flags.filter(flag => !'ims'.includes(flag))
  if (unknown.length > 0) throw new Error(`unsupported inline flag: ${unknown.join('')}`)
  return new RegExp(relaxEscapes(source.slice(inline?.[0].length ?? 0)), `${flags.join('')}u`)
}

const escapeChar = (char: string): string => (SYNTAX.includes(char) ? `\\${char}` : char)

/**
 * Compiles a glob to match a whole, lower-cased path with forward slashes:
 * `*` and `?` stay within one directory, `**` crosses them, `**\/` also
 * matches no directory at all, `[a-z]`, `[!a-z]` and `{a,b}` work as usual.
 */
export const compileGlob = (source: string): RegExp => {
  const glob = source.toLowerCase()
  let out = ''
  let inBraces = false
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i] as string
    if (char === '*' && glob[i + 1] === '*') {
      const isWholeSegment = (i === 0 || glob[i - 1] === '/') && glob[i + 2] === '/'
      out += isWholeSegment ? '(?:.*/)?' : '.*'
      i += isWholeSegment ? 2 : 1
    } else if (char === '*') out += '[^/]*'
    else if (char === '?') out += '[^/]'
    else if (char === '[') {
      const end = glob.indexOf(']', i + 2)
      if (end === -1) throw new Error('missing ]')
      const body = glob.slice(i + 1, end)
      const isNegated = body.startsWith('!')
      const members = (isNegated ? body.slice(1) : body).replace(/[\\\][^]/g, '\\$&')
      out += `(?!/)[${isNegated ? '^' : ''}${members}]`
      i = end
    } else if (char === '{') {
      if (inBraces) throw new Error('nested {')
      inBraces = true
      out += '(?:'
    } else if (char === '}' && inBraces) {
      inBraces = false
      out += ')'
    } else if (char === ',' && inBraces) out += '|'
    else if (char === '\\' && i + 1 < glob.length) out += escapeChar(glob[++i] as string)
    else out += escapeChar(char)
  }
  if (inBraces) throw new Error('missing }')
  return new RegExp(`^${out}$`, 's')
}

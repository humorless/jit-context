---
mode: context
triggers:
  - tools: [Read, Edit, Write, MultiEdit]
    globs: ["**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,vue,svelte}"]
    content: '(?:from|import|require\()\s*[''"]zod(?:/[^''"]*)?[''"]'
---
# Zod (injected because this file imports zod)

Zod 4 changed parts of the API, and most examples you have seen are Zod 3. **Check the installed version first** (`npm ls zod`); this list is for Zod 4. An import from `zod/v3` is still Zod 3.

These fail in silence or behave differently:

1. **`required_error` and `invalid_type_error` are ignored.** Use `error`: `z.string({ error: iss => iss.input === undefined ? 'Required' : 'Not a string' })`, or a plain string.
2. **`err.errors` is gone**; use `err.issues`.
3. **`z.record(z.enum([...]), value)` requires every key.** For optional keys use `z.partialRecord()`.
4. **`.default()` after `.transform()` takes the output value** and skips parsing. To have the default parsed, use `.prefault()`.
5. **`z.object({ a: z.string().default('x').optional() })` now fills in `a`** when the key is missing.
6. **`z.uuid()` checks the RFC version and variant bits.** For any UUID-shaped id use `z.guid()`.
7. **`z.number()` rejects `Infinity`**, and `.int()` accepts only safe integers.

Removed: `.deepPartial()`, `z.string().ip()` (use `z.ipv4()`, `z.ipv6()`), and `z.function().args().returns()` (use `z.function({ input: [...], output })`).

Deprecated but working. In new code write the right-hand form:

| Zod 3 | Zod 4 |
| --- | --- |
| `z.string().email()`, `.url()`, `.uuid()` | `z.email()`, `z.url()`, `z.uuid()` |
| `z.string().datetime()` | `z.iso.datetime()` |
| `z.object({...}).strict()`, `.passthrough()` | `z.strictObject({...})`, `z.looseObject({...})` |
| `a.merge(b)` | `a.extend(b.shape)` |
| `z.nativeEnum(E)` | `z.enum(E)` |
| `err.format()`, `err.flatten()` | `z.treeifyError(err)`, `z.flattenError(err)` |

`z.toJSONSchema(schema)` is built in; no extra package is needed.

Checked by running Zod 4.6.7.

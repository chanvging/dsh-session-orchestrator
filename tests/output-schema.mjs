import assert from 'node:assert/strict'

/*
 * The real DSH host validates every tool result against its registered output
 * schema. The test doubles used to accept any object, so an undeclared field
 * could pass every regression and still make list_tasks fail at runtime.
 */
const assertDeclaredType = (schema, value, where) => {
  if (Array.isArray(schema.enum)) assert.ok(schema.enum.includes(value), `${where} is not an allowed value`)
  if (schema.type === undefined) return
  const ok = schema.type === 'object'
    ? value !== null && typeof value === 'object' && !Array.isArray(value)
    : schema.type === 'array'
      ? Array.isArray(value)
      : schema.type === 'integer'
        ? Number.isInteger(value)
        : schema.type === 'number'
          ? typeof value === 'number' && Number.isFinite(value)
          : schema.type === 'null'
            ? value === null
            : typeof value === schema.type
  assert.ok(ok, `${where} must be ${schema.type}, got ${value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value}`)
}

export const assertMatchesOutputSchema = (schema, value, where = 'value') => {
  assertDeclaredType(schema, value, where)
  if (schema.type === 'object' && value !== null && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of schema.required ?? []) assert.ok(Object.hasOwn(value, key), `${where}.${key} is required but missing`)
    for (const [key, entry] of Object.entries(value)) {
      if (Object.hasOwn(schema.properties ?? {}, key)) assertMatchesOutputSchema(schema.properties[key], entry, `${where}.${key}`)
      else if (schema.additionalProperties === false) assert.fail(`${where}.${key} is not a declared property (additionalProperties: false)`)
    }
  }
  if (schema.type === 'array' && Array.isArray(value) && schema.items !== undefined) {
    value.forEach((entry, index) => assertMatchesOutputSchema(schema.items, entry, `${where}[${index}]`))
  }
}

/** Wrap a registered tool so its successful result goes through the same boundary as the host. */
export const withOutputValidation = (definition) => {
  if (definition.output?.schema === undefined || typeof definition.execute !== 'function') return definition
  const execute = definition.execute
  return {
    ...definition,
    async execute(...args) {
      const result = await execute(...args)
      // Model-facing tool results are JSON data; omit undefined fields just as transport does.
      const serialized = JSON.parse(JSON.stringify(result))
      assertMatchesOutputSchema(definition.output.schema, serialized, `${definition.name} output`)
      return result
    },
  }
}

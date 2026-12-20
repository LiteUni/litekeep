// Namespace layout shared by the turbopuffer search and vector store plugins.
//
// Every user gets two namespaces:
// - `${prefix}-${userId}` holds the full-text documents (search worker).
// - `${prefix}-vec-${userId}` holds the embeddings (embeddings worker).
//
// They're kept apart because the two workers write independently and
// turbopuffer's `upsert_rows` replaces whole rows (and `patch_rows` can't
// write vectors), so sharing rows would make each worker wipe the other's
// attributes.

// turbopuffer namespace names must match this pattern.
const NAMESPACE_NAME_REGEX = /^[\w\-.]{1,128}$/
// User ids are cuid2s without "-" or ".", keeping full-text and vector namespaces distinct
const USER_ID_REGEX = /^\w+$/
const VECTOR_INFIX = 'vec'

function validated(name: string): string {
  if (!NAMESPACE_NAME_REGEX.test(name)) {
    throw new Error(`[turbopuffer] Invalid namespace name "${name}": it must match ${NAMESPACE_NAME_REGEX}`)
  }
  return name
}

function validatedUserId(userId: string): string {
  if (!USER_ID_REGEX.test(userId)) {
    throw new Error(`[turbopuffer] Unsupported user id "${userId}": it must match ${USER_ID_REGEX}`)
  }
  return userId
}

export function fullTextNamespace(prefix: string, userId: string): string {
  return validated(`${prefix}-${validatedUserId(userId)}`)
}

export function vectorNamespace(prefix: string, userId: string): string {
  return validated(`${prefix}-${VECTOR_INFIX}-${validatedUserId(userId)}`)
}

function hasUserIdAfter(namespace: string, head: string): boolean {
  return namespace.startsWith(head) && USER_ID_REGEX.test(namespace.slice(head.length))
}

export function isFullTextNamespace(prefix: string, namespace: string): boolean {
  return hasUserIdAfter(namespace, `${prefix}-`)
}

export function isVectorNamespace(prefix: string, namespace: string): boolean {
  return hasUserIdAfter(namespace, `${prefix}-${VECTOR_INFIX}-`)
}

export function vectorNamespacesPrefix(prefix: string): string {
  return `${prefix}-${VECTOR_INFIX}-`
}

/*
 * lib/longmemory.mjs - optional LongMemory-backed memory provider
 *
 * Off by default: the server never requires this module, and longmemory is
 * imported only when an owner asks for a provider. That keeps the dependency
 * optional and leaves the TV's own path untouched. LongMemory is ESM-only and
 * needs Node 20, so this file stays out of the ES5 server code.
 */

var pending = null;

function importLongMemory() {
  if (!pending) {
    pending = import('longmemory').catch(function (err) {
      pending = null;
      throw err;
    });
  }
  return pending;
}

// Whether longmemory has been imported, for tests and callers that show a
// provider's state without creating one.
export function isLoaded() {
  return pending !== null;
}

// The longmemory module itself, loaded once.
export function loadLongMemory() {
  return importLongMemory();
}

// A LongMemory instance: in memory when options is empty, persistent when it
// names a store, as createMemory() accepts.
export async function createProvider(options) {
  var loaded = await importLongMemory();
  var memory = loaded.createMemory || loaded.create_memory;
  return memory(options && Object.keys(options).length ? options : undefined);
}

export function createMemoryStorage(initial: unknown) {
  let value = structuredClone(initial);
  let writes = 0;

  return {
    repository: {
      readRaw: async () => structuredClone(value),
      write: async (next: unknown) => {
        writes += 1;
        value = structuredClone(next);
      },
    },
    getValue: () => structuredClone(value),
    getWrites: () => writes,
  };
}

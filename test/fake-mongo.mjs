/**
 * An in-memory stand-in for the MongoDB calls the data layer makes, injected through the
 * client cache in src/lib/server/mongo.ts so the real data-layer functions run unchanged.
 * Install it before importing any module under src/lib/server.
 */
function matchValue(actual, expected) {
  if (expected instanceof Date) return actual instanceof Date && actual.getTime() === expected.getTime();
  if (expected && typeof expected === "object" && !Array.isArray(expected)) {
    return Object.entries(expected).every(([op, value]) => {
      if (op === "$ne") return actual !== value;
      if (op === "$elemMatch") return Array.isArray(actual) && actual.some((item) => matches(item, value));
      if (op === "$in") return value.includes(actual);
      if (op === "$gte") return actual >= value;
      if (op === "$lte") return actual <= value;
      if (op === "$lt") return actual < value;
      if (op === "$nin") return !value.includes(actual);
      if (op === "$exists") return value ? actual !== undefined : actual === undefined;
      throw new Error(`fake-mongo: unsupported operator ${op}`);
    });
  }
  return actual === expected;
}

/** Values at a dotted path; an array on the way fans out, as MongoDB does for "items.name". */
function valuesAt(doc, path) {
  let values = [doc];
  for (const part of path.split(".")) {
    values = values.flatMap((value) => {
      if (value === null || value === undefined) return [undefined];
      const next = value[part];
      return Array.isArray(next) && path.split(".").at(-1) !== part ? next : [next];
    });
  }
  return values.flatMap((value) => (Array.isArray(value) && path.includes(".") ? value : [value]));
}

function matches(doc, filter) {
  return Object.entries(filter).every(([key, value]) => {
    if (key === "$or") return value.some((branch) => matches(doc, branch));
    if (!key.includes(".")) return matchValue(doc[key], value);
    return valuesAt(doc, key).some((item) => matchValue(item, value));
  });
}

function project(doc, projection) {
  if (!projection) return structuredClone(doc);
  const keep = Object.entries(projection).filter(([, on]) => on).map(([key]) => key);
  const drop = Object.entries(projection).filter(([, on]) => !on).map(([key]) => key);
  const copy = structuredClone(doc);
  if (keep.length) return Object.fromEntries(Object.entries(copy).filter(([key]) => keep.includes(key)));
  for (const key of drop) delete copy[key];
  return copy;
}

function fakeCollection() {
  const docs = [];
  return {
    docs,
    async createIndex() { return "ok"; },
    find(filter, options = {}) {
      let result = docs.filter((doc) => matches(doc, filter));
      return {
        sort(spec) {
          const [[key, direction]] = Object.entries(spec);
          result = [...result].sort((a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0) * direction);
          return this;
        },
        limit(count) { result = result.slice(0, count); return this; },
        async toArray() { return result.map((doc) => project(doc, options.projection)); },
      };
    },
    async findOne(filter, options = {}) { const doc = docs.find((item) => matches(item, filter)); return doc ? project(doc, options.projection) : null; },
    async insertOne(doc) { docs.push(structuredClone(doc)); return { acknowledged: true }; },
    async findOneAndUpdate(filter, update, options = {}) {
      let candidates = docs.filter((item) => matches(item, filter));
      if (options.sort) {
        const [[key, direction]] = Object.entries(options.sort);
        candidates = [...candidates].sort((a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0) * direction);
      }
      let doc = candidates[0];
      if (!doc) {
        if (!options.upsert) return null;
        doc = Object.fromEntries(Object.entries(filter).filter(([key, value]) => !key.startsWith("$") && (typeof value !== "object" || value instanceof Date)));
        Object.assign(doc, structuredClone(update.$setOnInsert ?? {}));
        docs.push(doc);
      }
      Object.assign(doc, structuredClone(update.$set ?? {}));
      for (const [key, value] of Object.entries(update.$inc ?? {})) doc[key] = (doc[key] ?? 0) + value;
      return structuredClone(doc);
    },
    async updateOne(filter, update, options = {}) {
      let doc = docs.find((item) => matches(item, filter));
      if (!doc) {
        if (!options.upsert) return { matchedCount: 0, modifiedCount: 0 };
        doc = Object.fromEntries(Object.entries(filter).filter(([, value]) => typeof value !== "object" || value instanceof Date));
        Object.assign(doc, structuredClone(update.$setOnInsert ?? {}));
        docs.push(doc);
      }
      Object.assign(doc, structuredClone(update.$set ?? {}));
      for (const [key, value] of Object.entries(update.$inc ?? {})) doc[key] = (doc[key] ?? 0) + value;
      for (const key of Object.keys(update.$unset ?? {})) delete doc[key];
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async insertMany(items) { for (const item of items) docs.push(structuredClone(item)); return { acknowledged: true, insertedCount: items.length }; },
    async countDocuments(filter) { return docs.filter((doc) => matches(doc, filter)).length; },
    async deleteMany(filter) {
      const before = docs.length;
      for (let index = docs.length - 1; index >= 0; index -= 1) if (matches(docs[index], filter)) docs.splice(index, 1);
      return { deletedCount: before - docs.length };
    },
    async deleteOne(filter) {
      const index = docs.findIndex((item) => matches(item, filter));
      if (index < 0) return { deletedCount: 0 };
      docs.splice(index, 1);
      return { deletedCount: 1 };
    },
  };
}

/**
 * `workspaces`: workspace IDs the data layer may look up (for their owner, to apply plans and quotas). They are
 * created again after every `collections.clear()`, each owned by `owner-<id>`.
 */
export function installFakeMongo(options = {}) {
  const collections = new Map();
  const seed = () => {
    if (!options.workspaces?.length) return;
    const workspaces = fakeCollection();
    for (const id of options.workspaces) workspaces.docs.push({ id, name: id, ownerId: `owner-${id}`, createdAt: new Date() });
    collections.set("workspaces", workspaces);
  };
  const clear = collections.clear.bind(collections);
  collections.clear = () => { clear(); seed(); };
  seed();
  globalThis.__agentCreatorMongoClient = Promise.resolve({
    db: () => ({ collection: (name) => { if (!collections.has(name)) collections.set(name, fakeCollection()); return collections.get(name); } }),
  });
  process.env.MONGODB_URI ??= "mongodb://fake";
  return collections;
}

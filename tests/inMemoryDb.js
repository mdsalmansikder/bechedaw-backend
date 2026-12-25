import { ObjectId } from "mongodb";

function clone(val) {
  if (val instanceof ObjectId) return new ObjectId(val.toString());
  if (val instanceof Date) return new Date(val.getTime());
  if (Array.isArray(val)) return val.map(clone);
  if (val && typeof val === "object") {
    const out = {};
    for (const [k, v] of Object.entries(val)) out[k] = clone(v);
    return out;
  }
  return val;
}

function eqVal(a, b) {
  if (a instanceof ObjectId && b instanceof ObjectId) return a.toString() === b.toString();
  if (a instanceof ObjectId) return a.toString() === String(b);
  if (b instanceof ObjectId) return String(a) === b.toString();
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}

function getPath(obj, path) {
  const parts = path.split(".");
  let cur = obj;
  for (const p of parts) {
    if (cur == null) return undefined;
    cur = cur[p];
  }
  return cur;
}

function matchesFilter(doc, filter = {}) {
  for (const [key, cond] of Object.entries(filter)) {
    if (key === "$or") {
      if (!cond.some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (key === "$and") {
      if (!cond.every((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }

    const val = getPath(doc, key);
    if (cond && typeof cond === "object" && !(cond instanceof ObjectId) && !(cond instanceof Date) && !(cond instanceof RegExp)) {
      if ("$in" in cond) {
        const list = cond.$in;
        if (Array.isArray(val)) {
          if (!val.some((v) => list.some((item) => eqVal(v, item)))) return false;
        } else if (!list.some((item) => eqVal(val, item))) {
          return false;
        }
      }
      if ("$nin" in cond) {
        if (cond.$nin.some((item) => eqVal(val, item))) return false;
      }
      if ("$ne" in cond) {
        if (eqVal(val, cond.$ne)) return false;
      }
      if ("$gte" in cond && !(val >= cond.$gte)) return false;
      if ("$lte" in cond && !(val <= cond.$lte)) return false;
      if ("$gt" in cond && !(val > cond.$gt)) return false;
      if ("$lt" in cond && !(val < cond.$lt)) return false;
    } else if (cond instanceof RegExp) {
      if (typeof val !== "string" || !cond.test(val)) return false;
    } else {
      if (Array.isArray(val) && !Array.isArray(cond)) {
        if (!val.some((v) => eqVal(v, cond))) return false;
      } else if (!eqVal(val, cond)) {
        return false;
      }
    }
  }
  return true;
}

function applyUpdate(doc, update) {
  if (update.$set) {
    for (const [k, v] of Object.entries(update.$set)) {
      doc[k] = clone(v);
    }
  }
  if (update.$inc) {
    for (const [k, v] of Object.entries(update.$inc)) {
      doc[k] = (Number(doc[k]) || 0) + v;
    }
  }
  if (update.$addToSet) {
    for (const [k, v] of Object.entries(update.$addToSet)) {
      if (!Array.isArray(doc[k])) doc[k] = [];
      if (!doc[k].some((item) => eqVal(item, v))) {
        doc[k].push(clone(v));
      }
    }
  }
  if (update.$pull) {
    for (const [k, v] of Object.entries(update.$pull)) {
      if (Array.isArray(doc[k])) {
        doc[k] = doc[k].filter((item) => !eqVal(item, v));
      }
    }
  }
}

function evalExpr(doc, expr) {
  if (typeof expr === "string" && expr.startsWith("$")) {
    return getPath(doc, expr.slice(1));
  }
  if (expr && typeof expr === "object") {
    if ("$eq" in expr) return eqVal(evalExpr(doc, expr.$eq[0]), evalExpr(doc, expr.$eq[1]));
    if ("$and" in expr) return expr.$and.every((e) => Boolean(evalExpr(doc, e)));
    if ("$or" in expr) return expr.$or.some((e) => Boolean(evalExpr(doc, e)));
    if ("$in" in expr) {
      const target = evalExpr(doc, expr.$in[0]);
      const list = evalExpr(doc, expr.$in[1]);
      return Array.isArray(list) && list.some((item) => eqVal(target, item));
    }
    if ("$cond" in expr) {
      const [cond, tVal, fVal] = expr.$cond;
      return evalExpr(doc, cond) ? evalExpr(doc, tVal) : evalExpr(doc, fVal);
    }
    if ("$ifNull" in expr) {
      const v = evalExpr(doc, expr.$ifNull[0]);
      return v !== undefined && v !== null ? v : evalExpr(doc, expr.$ifNull[1]);
    }
    if ("$dateToString" in expr) {
      const d = evalExpr(doc, expr.$dateToString.date);
      const dt = d instanceof Date ? d : new Date(d);
      const y = dt.getUTCFullYear();
      const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
      return `${y}-${m}`;
    }
  }
  return expr;
}

function applyProjection(doc, proj = {}) {
  const keys = Object.keys(proj);
  if (keys.length === 0) return clone(doc);
  const isExclusion = keys.every((k) => k === "_id" ? proj[k] === 0 : proj[k] === 0);
  if (isExclusion) {
    const out = clone(doc);
    for (const k of keys) if (proj[k] === 0) delete out[k];
    return out;
  }
  const out = {};
  if (proj._id !== 0 && doc._id !== undefined) out._id = clone(doc._id);
  for (const [k, v] of Object.entries(proj)) {
    if (v === 1) {
      if (doc[k] !== undefined) out[k] = clone(doc[k]);
    } else if (typeof v === "string" || (v && typeof v === "object")) {
      out[k] = evalExpr(doc, v);
    }
  }
  return out;
}

function sortDocs(docs, sortSpec = {}) {
  const entries = Object.entries(sortSpec);
  if (entries.length === 0) return docs;
  return [...docs].sort((a, b) => {
    for (const [field, dir] of entries) {
      const va = getPath(a, field);
      const vb = getPath(b, field);
      if (va === vb) continue;
      if (va == null) return 1;
      if (vb == null) return -1;
      if (va < vb) return dir === -1 ? 1 : -1;
      if (va > vb) return dir === -1 ? -1 : 1;
    }
    return 0;
  });
}

class InMemoryCollection {
  constructor(name, db) {
    this.name = name;
    this.db = db;
    this.docs = [];
    this.uniqueIndexes = [];
  }

  async createIndex(spec, opts = {}) {
    if (opts.unique) {
      this.uniqueIndexes.push({ spec, sparse: Boolean(opts.sparse) });
    }
    return `${this.name}_idx`;
  }

  _checkUnique(doc, ignoreId = null) {
    for (const { spec, sparse } of this.uniqueIndexes) {
      const fields = Object.keys(spec);
      const hasAll = fields.every((f) => doc[f] !== undefined && doc[f] !== null);
      if (sparse && !hasAll) continue;
      const conflict = this.docs.find((d) => {
        if (ignoreId && eqVal(d._id, ignoreId)) return false;
        return fields.every((f) => eqVal(d[f], doc[f]));
      });
      if (conflict) {
        const err = new Error("E11000 duplicate key error");
        err.code = 11000;
        throw err;
      }
    }
  }

  async insertOne(doc) {
    const copy = clone(doc);
    if (!copy._id) copy._id = new ObjectId();
    this._checkUnique(copy);
    this.docs.push(copy);
    return { insertedId: clone(copy._id) };
  }

  async findOne(filter = {}, options = {}) {
    const found = this.docs.find((d) => matchesFilter(d, filter));
    if (!found) return null;
    return options.projection ? applyProjection(found, options.projection) : clone(found);
  }

  find(filter = {}, options = {}) {
    let result = this.docs.filter((d) => matchesFilter(d, filter));
    if (options.projection) {
      result = result.map((d) => applyProjection(d, options.projection));
    } else {
      result = result.map(clone);
    }
    const cursor = {
      _data: result,
      sort(spec) {
        this._data = sortDocs(this._data, spec);
        return this;
      },
      skip(n) {
        this._data = this._data.slice(n);
        return this;
      },
      limit(n) {
        this._data = this._data.slice(0, n);
        return this;
      },
      async toArray() {
        return this._data;
      },
    };
    return cursor;
  }

  async countDocuments(filter = {}) {
    return this.docs.filter((d) => matchesFilter(d, filter)).length;
  }

  async updateOne(filter, update) {
    const found = this.docs.find((d) => matchesFilter(d, filter));
    if (!found) return { matchedCount: 0, modifiedCount: 0 };
    applyUpdate(found, update);
    return { matchedCount: 1, modifiedCount: 1 };
  }

  async updateMany(filter, update) {
    let count = 0;
    for (const d of this.docs) {
      if (matchesFilter(d, filter)) {
        applyUpdate(d, update);
        count++;
      }
    }
    return { matchedCount: count, modifiedCount: count };
  }

  async findOneAndUpdate(filter, update, options = {}) {
    const found = this.docs.find((d) => matchesFilter(d, filter));
    if (!found) return null;
    applyUpdate(found, update);
    return options.projection ? applyProjection(found, options.projection) : clone(found);
  }

  async deleteOne(filter) {
    const idx = this.docs.findIndex((d) => matchesFilter(d, filter));
    if (idx === -1) return { deletedCount: 0 };
    this.docs.splice(idx, 1);
    return { deletedCount: 1 };
  }

  aggregate(pipeline = []) {
    const run = async (inputDocs, stages) => {
      let current = inputDocs.map(clone);
      for (const stage of stages) {
        if (stage.$match) {
          current = current.filter((d) => matchesFilter(d, stage.$match));
        } else if (stage.$sort) {
          current = sortDocs(current, stage.$sort);
        } else if (stage.$skip !== undefined) {
          current = current.slice(stage.$skip);
        } else if (stage.$limit !== undefined) {
          current = current.slice(0, stage.$limit);
        } else if (stage.$lookup) {
          const { from, localField, foreignField, as, pipeline: subPipe } = stage.$lookup;
          const targetCol = this.db.collection(from);
          for (const doc of current) {
            const lv = getPath(doc, localField);
            let matched = targetCol.docs.filter((td) => eqVal(getPath(td, foreignField), lv)).map(clone);
            if (subPipe) matched = await run(matched, subPipe);
            doc[as] = matched;
          }
        } else if (stage.$unwind) {
          const pathStr = typeof stage.$unwind === "string" ? stage.$unwind : stage.$unwind.path;
          const preserve = typeof stage.$unwind === "object" && stage.$unwind.preserveNullAndEmptyArrays;
          const field = pathStr.replace(/^\$/, "");
          const next = [];
          for (const doc of current) {
            const arr = doc[field];
            if (Array.isArray(arr) && arr.length > 0) {
              for (const item of arr) {
                const copy = clone(doc);
                copy[field] = item;
                next.push(copy);
              }
            } else if (preserve) {
              const copy = clone(doc);
              delete copy[field];
              next.push(copy);
            }
          }
          current = next;
        } else if (stage.$project) {
          current = current.map((d) => applyProjection(d, stage.$project));
        } else if (stage.$group) {
          const { _id: idExpr, ...accumulators } = stage.$group;
          const groups = new Map();
          for (const doc of current) {
            const groupKeyVal = idExpr === null ? null : evalExpr(doc, idExpr);
            const mapKey = groupKeyVal instanceof ObjectId ? groupKeyVal.toString() : JSON.stringify(groupKeyVal);
            if (!groups.has(mapKey)) {
              const init = { _id: groupKeyVal };
              for (const [accField, accSpec] of Object.entries(accumulators)) {
                if ("$avg" in accSpec) init[accField] = { sum: 0, count: 0 };
                else init[accField] = 0;
              }
              groups.set(mapKey, init);
            }
            const g = groups.get(mapKey);
            for (const [accField, accSpec] of Object.entries(accumulators)) {
              if ("$sum" in accSpec) {
                g[accField] += Number(evalExpr(doc, accSpec.$sum)) || 0;
              } else if ("$avg" in accSpec) {
                g[accField].sum += Number(evalExpr(doc, accSpec.$avg)) || 0;
                g[accField].count += 1;
              }
            }
          }
          current = Array.from(groups.values()).map((g) => {
            for (const [accField, accSpec] of Object.entries(accumulators)) {
              if ("$avg" in accSpec) {
                g[accField] = g[accField].count > 0 ? g[accField].sum / g[accField].count : 0;
              }
            }
            return g;
          });
        } else if (stage.$count) {
          current = current.length > 0 ? [{ [stage.$count]: current.length }] : [];
        } else if (stage.$facet) {
          const facetOut = {};
          for (const [k, subStages] of Object.entries(stage.$facet)) {
            facetOut[k] = await run(current, subStages);
          }
          current = [facetOut];
        }
      }
      return current;
    };

    return {
      toArray: () => run(this.docs, pipeline),
    };
  }
}

export class InMemoryDB {
  constructor() {
    this.collections = new Map();
  }

  collection(name) {
    if (!this.collections.has(name)) {
      this.collections.set(name, new InMemoryCollection(name, this));
    }
    return this.collections.get(name);
  }

  async command(cmd) {
    if (cmd?.ping) return { ok: 1 };
    return { ok: 1 };
  }

  async dropDatabase() {
    this.collections.clear();
  }
}

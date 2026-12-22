var ic = Object.defineProperty;
var Ii = (t) => {
  throw TypeError(t);
};
var sc = (t, e, r) => e in t ? ic(t, e, { enumerable: !0, configurable: !0, writable: !0, value: r }) : t[e] = r;
var Er = (t, e, r) => sc(t, typeof e != "symbol" ? e + "" : e, r), Oi = (t, e, r) => e.has(t) || Ii("Cannot " + r);
var Fa = (t, e, r) => (Oi(t, e, "read from private field"), r ? r.call(t) : e.get(t)), $i = (t, e, r) => e.has(t) ? Ii("Cannot add the same private member more than once") : e instanceof WeakSet ? e.add(t) : e.set(t, r), Dr = (t, e, r, n) => (Oi(t, e, "write to private field"), n ? n.call(t, r) : e.set(t, r), r);
import { jsx as a, jsxs as i, Fragment as Zt } from "react/jsx-runtime";
import * as g from "react";
import { createContext as dc, useContext as Do, useState as w, forwardRef as Zs, createElement as oo, useMemo as Le, useCallback as yt, useEffect as rt, useLayoutEffect as lc, useRef as Ur } from "react";
import * as Lo from "react-dom";
var Ue;
(function(t) {
  t.assertEqual = (o) => {
  };
  function e(o) {
  }
  t.assertIs = e;
  function r(o) {
    throw new Error();
  }
  t.assertNever = r, t.arrayToEnum = (o) => {
    const s = {};
    for (const d of o)
      s[d] = d;
    return s;
  }, t.getValidEnumValues = (o) => {
    const s = t.objectKeys(o).filter((l) => typeof o[o[l]] != "number"), d = {};
    for (const l of s)
      d[l] = o[l];
    return t.objectValues(d);
  }, t.objectValues = (o) => t.objectKeys(o).map(function(s) {
    return o[s];
  }), t.objectKeys = typeof Object.keys == "function" ? (o) => Object.keys(o) : (o) => {
    const s = [];
    for (const d in o)
      Object.prototype.hasOwnProperty.call(o, d) && s.push(d);
    return s;
  }, t.find = (o, s) => {
    for (const d of o)
      if (s(d))
        return d;
  }, t.isInteger = typeof Number.isInteger == "function" ? (o) => Number.isInteger(o) : (o) => typeof o == "number" && Number.isFinite(o) && Math.floor(o) === o;
  function n(o, s = " | ") {
    return o.map((d) => typeof d == "string" ? `'${d}'` : d).join(s);
  }
  t.joinValues = n, t.jsonStringifyReplacer = (o, s) => typeof s == "bigint" ? s.toString() : s;
})(Ue || (Ue = {}));
var Mi;
(function(t) {
  t.mergeShapes = (e, r) => ({
    ...e,
    ...r
    // second overwrites first
  });
})(Mi || (Mi = {}));
const re = Ue.arrayToEnum([
  "string",
  "nan",
  "number",
  "integer",
  "float",
  "boolean",
  "date",
  "bigint",
  "symbol",
  "function",
  "undefined",
  "null",
  "array",
  "object",
  "unknown",
  "promise",
  "void",
  "never",
  "map",
  "set"
]), Ar = (t) => {
  switch (typeof t) {
    case "undefined":
      return re.undefined;
    case "string":
      return re.string;
    case "number":
      return Number.isNaN(t) ? re.nan : re.number;
    case "boolean":
      return re.boolean;
    case "function":
      return re.function;
    case "bigint":
      return re.bigint;
    case "symbol":
      return re.symbol;
    case "object":
      return Array.isArray(t) ? re.array : t === null ? re.null : t.then && typeof t.then == "function" && t.catch && typeof t.catch == "function" ? re.promise : typeof Map < "u" && t instanceof Map ? re.map : typeof Set < "u" && t instanceof Set ? re.set : typeof Date < "u" && t instanceof Date ? re.date : re.object;
    default:
      return re.unknown;
  }
}, z = Ue.arrayToEnum([
  "invalid_type",
  "invalid_literal",
  "custom",
  "invalid_union",
  "invalid_union_discriminator",
  "invalid_enum_value",
  "unrecognized_keys",
  "invalid_arguments",
  "invalid_return_type",
  "invalid_date",
  "invalid_string",
  "too_small",
  "too_big",
  "invalid_intersection_types",
  "not_multiple_of",
  "not_finite"
]);
class wr extends Error {
  get errors() {
    return this.issues;
  }
  constructor(e) {
    super(), this.issues = [], this.addIssue = (n) => {
      this.issues = [...this.issues, n];
    }, this.addIssues = (n = []) => {
      this.issues = [...this.issues, ...n];
    };
    const r = new.target.prototype;
    Object.setPrototypeOf ? Object.setPrototypeOf(this, r) : this.__proto__ = r, this.name = "ZodError", this.issues = e;
  }
  format(e) {
    const r = e || function(s) {
      return s.message;
    }, n = { _errors: [] }, o = (s) => {
      for (const d of s.issues)
        if (d.code === "invalid_union")
          d.unionErrors.map(o);
        else if (d.code === "invalid_return_type")
          o(d.returnTypeError);
        else if (d.code === "invalid_arguments")
          o(d.argumentsError);
        else if (d.path.length === 0)
          n._errors.push(r(d));
        else {
          let l = n, f = 0;
          for (; f < d.path.length; ) {
            const u = d.path[f];
            f === d.path.length - 1 ? (l[u] = l[u] || { _errors: [] }, l[u]._errors.push(r(d))) : l[u] = l[u] || { _errors: [] }, l = l[u], f++;
          }
        }
    };
    return o(this), n;
  }
  static assert(e) {
    if (!(e instanceof wr))
      throw new Error(`Not a ZodError: ${e}`);
  }
  toString() {
    return this.message;
  }
  get message() {
    return JSON.stringify(this.issues, Ue.jsonStringifyReplacer, 2);
  }
  get isEmpty() {
    return this.issues.length === 0;
  }
  flatten(e = (r) => r.message) {
    const r = {}, n = [];
    for (const o of this.issues)
      if (o.path.length > 0) {
        const s = o.path[0];
        r[s] = r[s] || [], r[s].push(e(o));
      } else
        n.push(e(o));
    return { formErrors: n, fieldErrors: r };
  }
  get formErrors() {
    return this.flatten();
  }
}
wr.create = (t) => new wr(t);
const io = (t, e) => {
  let r;
  switch (t.code) {
    case z.invalid_type:
      t.received === re.undefined ? r = "Required" : r = `Expected ${t.expected}, received ${t.received}`;
      break;
    case z.invalid_literal:
      r = `Invalid literal value, expected ${JSON.stringify(t.expected, Ue.jsonStringifyReplacer)}`;
      break;
    case z.unrecognized_keys:
      r = `Unrecognized key(s) in object: ${Ue.joinValues(t.keys, ", ")}`;
      break;
    case z.invalid_union:
      r = "Invalid input";
      break;
    case z.invalid_union_discriminator:
      r = `Invalid discriminator value. Expected ${Ue.joinValues(t.options)}`;
      break;
    case z.invalid_enum_value:
      r = `Invalid enum value. Expected ${Ue.joinValues(t.options)}, received '${t.received}'`;
      break;
    case z.invalid_arguments:
      r = "Invalid function arguments";
      break;
    case z.invalid_return_type:
      r = "Invalid function return type";
      break;
    case z.invalid_date:
      r = "Invalid date";
      break;
    case z.invalid_string:
      typeof t.validation == "object" ? "includes" in t.validation ? (r = `Invalid input: must include "${t.validation.includes}"`, typeof t.validation.position == "number" && (r = `${r} at one or more positions greater than or equal to ${t.validation.position}`)) : "startsWith" in t.validation ? r = `Invalid input: must start with "${t.validation.startsWith}"` : "endsWith" in t.validation ? r = `Invalid input: must end with "${t.validation.endsWith}"` : Ue.assertNever(t.validation) : t.validation !== "regex" ? r = `Invalid ${t.validation}` : r = "Invalid";
      break;
    case z.too_small:
      t.type === "array" ? r = `Array must contain ${t.exact ? "exactly" : t.inclusive ? "at least" : "more than"} ${t.minimum} element(s)` : t.type === "string" ? r = `String must contain ${t.exact ? "exactly" : t.inclusive ? "at least" : "over"} ${t.minimum} character(s)` : t.type === "number" ? r = `Number must be ${t.exact ? "exactly equal to " : t.inclusive ? "greater than or equal to " : "greater than "}${t.minimum}` : t.type === "bigint" ? r = `Number must be ${t.exact ? "exactly equal to " : t.inclusive ? "greater than or equal to " : "greater than "}${t.minimum}` : t.type === "date" ? r = `Date must be ${t.exact ? "exactly equal to " : t.inclusive ? "greater than or equal to " : "greater than "}${new Date(Number(t.minimum))}` : r = "Invalid input";
      break;
    case z.too_big:
      t.type === "array" ? r = `Array must contain ${t.exact ? "exactly" : t.inclusive ? "at most" : "less than"} ${t.maximum} element(s)` : t.type === "string" ? r = `String must contain ${t.exact ? "exactly" : t.inclusive ? "at most" : "under"} ${t.maximum} character(s)` : t.type === "number" ? r = `Number must be ${t.exact ? "exactly" : t.inclusive ? "less than or equal to" : "less than"} ${t.maximum}` : t.type === "bigint" ? r = `BigInt must be ${t.exact ? "exactly" : t.inclusive ? "less than or equal to" : "less than"} ${t.maximum}` : t.type === "date" ? r = `Date must be ${t.exact ? "exactly" : t.inclusive ? "smaller than or equal to" : "smaller than"} ${new Date(Number(t.maximum))}` : r = "Invalid input";
      break;
    case z.custom:
      r = "Invalid input";
      break;
    case z.invalid_intersection_types:
      r = "Intersection results could not be merged";
      break;
    case z.not_multiple_of:
      r = `Number must be a multiple of ${t.multipleOf}`;
      break;
    case z.not_finite:
      r = "Number must be finite";
      break;
    default:
      r = e.defaultError, Ue.assertNever(t);
  }
  return { message: r };
};
let cc = io;
function uc() {
  return cc;
}
const fc = (t) => {
  const { data: e, path: r, errorMaps: n, issueData: o } = t, s = [...r, ...o.path || []], d = {
    ...o,
    path: s
  };
  if (o.message !== void 0)
    return {
      ...o,
      path: s,
      message: o.message
    };
  let l = "";
  const f = n.filter((u) => !!u).slice().reverse();
  for (const u of f)
    l = u(d, { data: e, defaultError: l }).message;
  return {
    ...o,
    path: s,
    message: l
  };
};
function X(t, e) {
  const r = uc(), n = fc({
    issueData: e,
    data: t.data,
    path: t.path,
    errorMaps: [
      t.common.contextualErrorMap,
      // contextual error map is first priority
      t.schemaErrorMap,
      // then schema-bound map if available
      r,
      // then global override map
      r === io ? void 0 : io
      // then global default map
    ].filter((o) => !!o)
  });
  t.common.issues.push(n);
}
class Et {
  constructor() {
    this.value = "valid";
  }
  dirty() {
    this.value === "valid" && (this.value = "dirty");
  }
  abort() {
    this.value !== "aborted" && (this.value = "aborted");
  }
  static mergeArray(e, r) {
    const n = [];
    for (const o of r) {
      if (o.status === "aborted")
        return Ce;
      o.status === "dirty" && e.dirty(), n.push(o.value);
    }
    return { status: e.value, value: n };
  }
  static async mergeObjectAsync(e, r) {
    const n = [];
    for (const o of r) {
      const s = await o.key, d = await o.value;
      n.push({
        key: s,
        value: d
      });
    }
    return Et.mergeObjectSync(e, n);
  }
  static mergeObjectSync(e, r) {
    const n = {};
    for (const o of r) {
      const { key: s, value: d } = o;
      if (s.status === "aborted" || d.status === "aborted")
        return Ce;
      s.status === "dirty" && e.dirty(), d.status === "dirty" && e.dirty(), s.value !== "__proto__" && (typeof d.value < "u" || o.alwaysSet) && (n[s.value] = d.value);
    }
    return { status: e.value, value: n };
  }
}
const Ce = Object.freeze({
  status: "aborted"
}), Cn = (t) => ({ status: "dirty", value: t }), Ht = (t) => ({ status: "valid", value: t }), ji = (t) => t.status === "aborted", Bi = (t) => t.status === "dirty", ln = (t) => t.status === "valid", na = (t) => typeof Promise < "u" && t instanceof Promise;
var ie;
(function(t) {
  t.errToObj = (e) => typeof e == "string" ? { message: e } : e || {}, t.toString = (e) => typeof e == "string" ? e : e == null ? void 0 : e.message;
})(ie || (ie = {}));
class sr {
  constructor(e, r, n, o) {
    this._cachedPath = [], this.parent = e, this.data = r, this._path = n, this._key = o;
  }
  get path() {
    return this._cachedPath.length || (Array.isArray(this._key) ? this._cachedPath.push(...this._path, ...this._key) : this._cachedPath.push(...this._path, this._key)), this._cachedPath;
  }
}
const Di = (t, e) => {
  if (ln(e))
    return { success: !0, data: e.value };
  if (!t.common.issues.length)
    throw new Error("Validation failed but no issues detected.");
  return {
    success: !1,
    get error() {
      if (this._error)
        return this._error;
      const r = new wr(t.common.issues);
      return this._error = r, this._error;
    }
  };
};
function Be(t) {
  if (!t)
    return {};
  const { errorMap: e, invalid_type_error: r, required_error: n, description: o } = t;
  if (e && (r || n))
    throw new Error(`Can't use "invalid_type_error" or "required_error" in conjunction with custom error map.`);
  return e ? { errorMap: e, description: o } : { errorMap: (d, l) => {
    const { message: f } = t;
    return d.code === "invalid_enum_value" ? { message: f ?? l.defaultError } : typeof l.data > "u" ? { message: f ?? n ?? l.defaultError } : d.code !== "invalid_type" ? { message: l.defaultError } : { message: f ?? r ?? l.defaultError };
  }, description: o };
}
class Fe {
  get description() {
    return this._def.description;
  }
  _getType(e) {
    return Ar(e.data);
  }
  _getOrReturnCtx(e, r) {
    return r || {
      common: e.parent.common,
      data: e.data,
      parsedType: Ar(e.data),
      schemaErrorMap: this._def.errorMap,
      path: e.path,
      parent: e.parent
    };
  }
  _processInputParams(e) {
    return {
      status: new Et(),
      ctx: {
        common: e.parent.common,
        data: e.data,
        parsedType: Ar(e.data),
        schemaErrorMap: this._def.errorMap,
        path: e.path,
        parent: e.parent
      }
    };
  }
  _parseSync(e) {
    const r = this._parse(e);
    if (na(r))
      throw new Error("Synchronous parse encountered promise.");
    return r;
  }
  _parseAsync(e) {
    const r = this._parse(e);
    return Promise.resolve(r);
  }
  parse(e, r) {
    const n = this.safeParse(e, r);
    if (n.success)
      return n.data;
    throw n.error;
  }
  safeParse(e, r) {
    const n = {
      common: {
        issues: [],
        async: (r == null ? void 0 : r.async) ?? !1,
        contextualErrorMap: r == null ? void 0 : r.errorMap
      },
      path: (r == null ? void 0 : r.path) || [],
      schemaErrorMap: this._def.errorMap,
      parent: null,
      data: e,
      parsedType: Ar(e)
    }, o = this._parseSync({ data: e, path: n.path, parent: n });
    return Di(n, o);
  }
  "~validate"(e) {
    var n, o;
    const r = {
      common: {
        issues: [],
        async: !!this["~standard"].async
      },
      path: [],
      schemaErrorMap: this._def.errorMap,
      parent: null,
      data: e,
      parsedType: Ar(e)
    };
    if (!this["~standard"].async)
      try {
        const s = this._parseSync({ data: e, path: [], parent: r });
        return ln(s) ? {
          value: s.value
        } : {
          issues: r.common.issues
        };
      } catch (s) {
        (o = (n = s == null ? void 0 : s.message) == null ? void 0 : n.toLowerCase()) != null && o.includes("encountered") && (this["~standard"].async = !0), r.common = {
          issues: [],
          async: !0
        };
      }
    return this._parseAsync({ data: e, path: [], parent: r }).then((s) => ln(s) ? {
      value: s.value
    } : {
      issues: r.common.issues
    });
  }
  async parseAsync(e, r) {
    const n = await this.safeParseAsync(e, r);
    if (n.success)
      return n.data;
    throw n.error;
  }
  async safeParseAsync(e, r) {
    const n = {
      common: {
        issues: [],
        contextualErrorMap: r == null ? void 0 : r.errorMap,
        async: !0
      },
      path: (r == null ? void 0 : r.path) || [],
      schemaErrorMap: this._def.errorMap,
      parent: null,
      data: e,
      parsedType: Ar(e)
    }, o = this._parse({ data: e, path: n.path, parent: n }), s = await (na(o) ? o : Promise.resolve(o));
    return Di(n, s);
  }
  refine(e, r) {
    const n = (o) => typeof r == "string" || typeof r > "u" ? { message: r } : typeof r == "function" ? r(o) : r;
    return this._refinement((o, s) => {
      const d = e(o), l = () => s.addIssue({
        code: z.custom,
        ...n(o)
      });
      return typeof Promise < "u" && d instanceof Promise ? d.then((f) => f ? !0 : (l(), !1)) : d ? !0 : (l(), !1);
    });
  }
  refinement(e, r) {
    return this._refinement((n, o) => e(n) ? !0 : (o.addIssue(typeof r == "function" ? r(n, o) : r), !1));
  }
  _refinement(e) {
    return new Or({
      schema: this,
      typeName: _e.ZodEffects,
      effect: { type: "refinement", refinement: e }
    });
  }
  superRefine(e) {
    return this._refinement(e);
  }
  constructor(e) {
    this.spa = this.safeParseAsync, this._def = e, this.parse = this.parse.bind(this), this.safeParse = this.safeParse.bind(this), this.parseAsync = this.parseAsync.bind(this), this.safeParseAsync = this.safeParseAsync.bind(this), this.spa = this.spa.bind(this), this.refine = this.refine.bind(this), this.refinement = this.refinement.bind(this), this.superRefine = this.superRefine.bind(this), this.optional = this.optional.bind(this), this.nullable = this.nullable.bind(this), this.nullish = this.nullish.bind(this), this.array = this.array.bind(this), this.promise = this.promise.bind(this), this.or = this.or.bind(this), this.and = this.and.bind(this), this.transform = this.transform.bind(this), this.brand = this.brand.bind(this), this.default = this.default.bind(this), this.catch = this.catch.bind(this), this.describe = this.describe.bind(this), this.pipe = this.pipe.bind(this), this.readonly = this.readonly.bind(this), this.isNullable = this.isNullable.bind(this), this.isOptional = this.isOptional.bind(this), this["~standard"] = {
      version: 1,
      vendor: "zod",
      validate: (r) => this["~validate"](r)
    };
  }
  optional() {
    return br.create(this, this._def);
  }
  nullable() {
    return Wr.create(this, this._def);
  }
  nullish() {
    return this.nullable().optional();
  }
  array() {
    return ir.create(this);
  }
  promise() {
    return ca.create(this, this._def);
  }
  or(e) {
    return oa.create([this, e], this._def);
  }
  and(e) {
    return ia.create(this, e, this._def);
  }
  transform(e) {
    return new Or({
      ...Be(this._def),
      schema: this,
      typeName: _e.ZodEffects,
      effect: { type: "transform", transform: e }
    });
  }
  default(e) {
    const r = typeof e == "function" ? e : () => e;
    return new ua({
      ...Be(this._def),
      innerType: this,
      defaultValue: r,
      typeName: _e.ZodDefault
    });
  }
  brand() {
    return new Ks({
      typeName: _e.ZodBranded,
      type: this,
      ...Be(this._def)
    });
  }
  catch(e) {
    const r = typeof e == "function" ? e : () => e;
    return new fa({
      ...Be(this._def),
      innerType: this,
      catchValue: r,
      typeName: _e.ZodCatch
    });
  }
  describe(e) {
    const r = this.constructor;
    return new r({
      ...this._def,
      description: e
    });
  }
  pipe(e) {
    return Fo.create(this, e);
  }
  readonly() {
    return ma.create(this);
  }
  isOptional() {
    return this.safeParse(void 0).success;
  }
  isNullable() {
    return this.safeParse(null).success;
  }
}
const mc = /^c[^\s-]{8,}$/i, pc = /^[0-9a-z]+$/, hc = /^[0-9A-HJKMNP-TV-Z]{26}$/i, vc = /^[0-9a-fA-F]{8}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{12}$/i, bc = /^[a-z0-9_-]{21}$/i, gc = /^[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]*$/, xc = /^[-+]?P(?!$)(?:(?:[-+]?\d+Y)|(?:[-+]?\d+[.,]\d+Y$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:(?:[-+]?\d+W)|(?:[-+]?\d+[.,]\d+W$))?(?:(?:[-+]?\d+D)|(?:[-+]?\d+[.,]\d+D$))?(?:T(?=[\d+-])(?:(?:[-+]?\d+H)|(?:[-+]?\d+[.,]\d+H$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:[-+]?\d+(?:[.,]\d+)?S)?)??$/, yc = /^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-\.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9\-]*\.)+[A-Z]{2,}$/i, wc = "^(\\p{Extended_Pictographic}|\\p{Emoji_Component})+$";
let Ua;
const kc = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/, Nc = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/(3[0-2]|[12]?[0-9])$/, Cc = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))$/, _c = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/, Sc = /^([0-9a-zA-Z+/]{4})*(([0-9a-zA-Z+/]{2}==)|([0-9a-zA-Z+/]{3}=))?$/, Tc = /^([0-9a-zA-Z-_]{4})*(([0-9a-zA-Z-_]{2}(==)?)|([0-9a-zA-Z-_]{3}(=)?))?$/, Gs = "((\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-((0[13578]|1[02])-(0[1-9]|[12]\\d|3[01])|(0[469]|11)-(0[1-9]|[12]\\d|30)|(02)-(0[1-9]|1\\d|2[0-8])))", Ec = new RegExp(`^${Gs}$`);
function Xs(t) {
  let e = "[0-5]\\d";
  t.precision ? e = `${e}\\.\\d{${t.precision}}` : t.precision == null && (e = `${e}(\\.\\d+)?`);
  const r = t.precision ? "+" : "?";
  return `([01]\\d|2[0-3]):[0-5]\\d(:${e})${r}`;
}
function Pc(t) {
  return new RegExp(`^${Xs(t)}$`);
}
function Ac(t) {
  let e = `${Gs}T${Xs(t)}`;
  const r = [];
  return r.push(t.local ? "Z?" : "Z"), t.offset && r.push("([+-]\\d{2}:?\\d{2})"), e = `${e}(${r.join("|")})`, new RegExp(`^${e}$`);
}
function Rc(t, e) {
  return !!((e === "v4" || !e) && kc.test(t) || (e === "v6" || !e) && Cc.test(t));
}
function Ic(t, e) {
  if (!gc.test(t))
    return !1;
  try {
    const [r] = t.split(".");
    if (!r)
      return !1;
    const n = r.replace(/-/g, "+").replace(/_/g, "/").padEnd(r.length + (4 - r.length % 4) % 4, "="), o = JSON.parse(atob(n));
    return !(typeof o != "object" || o === null || "typ" in o && (o == null ? void 0 : o.typ) !== "JWT" || !o.alg || e && o.alg !== e);
  } catch {
    return !1;
  }
}
function Oc(t, e) {
  return !!((e === "v4" || !e) && Nc.test(t) || (e === "v6" || !e) && _c.test(t));
}
class vr extends Fe {
  _parse(e) {
    if (this._def.coerce && (e.data = String(e.data)), this._getType(e) !== re.string) {
      const s = this._getOrReturnCtx(e);
      return X(s, {
        code: z.invalid_type,
        expected: re.string,
        received: s.parsedType
      }), Ce;
    }
    const n = new Et();
    let o;
    for (const s of this._def.checks)
      if (s.kind === "min")
        e.data.length < s.value && (o = this._getOrReturnCtx(e, o), X(o, {
          code: z.too_small,
          minimum: s.value,
          type: "string",
          inclusive: !0,
          exact: !1,
          message: s.message
        }), n.dirty());
      else if (s.kind === "max")
        e.data.length > s.value && (o = this._getOrReturnCtx(e, o), X(o, {
          code: z.too_big,
          maximum: s.value,
          type: "string",
          inclusive: !0,
          exact: !1,
          message: s.message
        }), n.dirty());
      else if (s.kind === "length") {
        const d = e.data.length > s.value, l = e.data.length < s.value;
        (d || l) && (o = this._getOrReturnCtx(e, o), d ? X(o, {
          code: z.too_big,
          maximum: s.value,
          type: "string",
          inclusive: !0,
          exact: !0,
          message: s.message
        }) : l && X(o, {
          code: z.too_small,
          minimum: s.value,
          type: "string",
          inclusive: !0,
          exact: !0,
          message: s.message
        }), n.dirty());
      } else if (s.kind === "email")
        yc.test(e.data) || (o = this._getOrReturnCtx(e, o), X(o, {
          validation: "email",
          code: z.invalid_string,
          message: s.message
        }), n.dirty());
      else if (s.kind === "emoji")
        Ua || (Ua = new RegExp(wc, "u")), Ua.test(e.data) || (o = this._getOrReturnCtx(e, o), X(o, {
          validation: "emoji",
          code: z.invalid_string,
          message: s.message
        }), n.dirty());
      else if (s.kind === "uuid")
        vc.test(e.data) || (o = this._getOrReturnCtx(e, o), X(o, {
          validation: "uuid",
          code: z.invalid_string,
          message: s.message
        }), n.dirty());
      else if (s.kind === "nanoid")
        bc.test(e.data) || (o = this._getOrReturnCtx(e, o), X(o, {
          validation: "nanoid",
          code: z.invalid_string,
          message: s.message
        }), n.dirty());
      else if (s.kind === "cuid")
        mc.test(e.data) || (o = this._getOrReturnCtx(e, o), X(o, {
          validation: "cuid",
          code: z.invalid_string,
          message: s.message
        }), n.dirty());
      else if (s.kind === "cuid2")
        pc.test(e.data) || (o = this._getOrReturnCtx(e, o), X(o, {
          validation: "cuid2",
          code: z.invalid_string,
          message: s.message
        }), n.dirty());
      else if (s.kind === "ulid")
        hc.test(e.data) || (o = this._getOrReturnCtx(e, o), X(o, {
          validation: "ulid",
          code: z.invalid_string,
          message: s.message
        }), n.dirty());
      else if (s.kind === "url")
        try {
          new URL(e.data);
        } catch {
          o = this._getOrReturnCtx(e, o), X(o, {
            validation: "url",
            code: z.invalid_string,
            message: s.message
          }), n.dirty();
        }
      else s.kind === "regex" ? (s.regex.lastIndex = 0, s.regex.test(e.data) || (o = this._getOrReturnCtx(e, o), X(o, {
        validation: "regex",
        code: z.invalid_string,
        message: s.message
      }), n.dirty())) : s.kind === "trim" ? e.data = e.data.trim() : s.kind === "includes" ? e.data.includes(s.value, s.position) || (o = this._getOrReturnCtx(e, o), X(o, {
        code: z.invalid_string,
        validation: { includes: s.value, position: s.position },
        message: s.message
      }), n.dirty()) : s.kind === "toLowerCase" ? e.data = e.data.toLowerCase() : s.kind === "toUpperCase" ? e.data = e.data.toUpperCase() : s.kind === "startsWith" ? e.data.startsWith(s.value) || (o = this._getOrReturnCtx(e, o), X(o, {
        code: z.invalid_string,
        validation: { startsWith: s.value },
        message: s.message
      }), n.dirty()) : s.kind === "endsWith" ? e.data.endsWith(s.value) || (o = this._getOrReturnCtx(e, o), X(o, {
        code: z.invalid_string,
        validation: { endsWith: s.value },
        message: s.message
      }), n.dirty()) : s.kind === "datetime" ? Ac(s).test(e.data) || (o = this._getOrReturnCtx(e, o), X(o, {
        code: z.invalid_string,
        validation: "datetime",
        message: s.message
      }), n.dirty()) : s.kind === "date" ? Ec.test(e.data) || (o = this._getOrReturnCtx(e, o), X(o, {
        code: z.invalid_string,
        validation: "date",
        message: s.message
      }), n.dirty()) : s.kind === "time" ? Pc(s).test(e.data) || (o = this._getOrReturnCtx(e, o), X(o, {
        code: z.invalid_string,
        validation: "time",
        message: s.message
      }), n.dirty()) : s.kind === "duration" ? xc.test(e.data) || (o = this._getOrReturnCtx(e, o), X(o, {
        validation: "duration",
        code: z.invalid_string,
        message: s.message
      }), n.dirty()) : s.kind === "ip" ? Rc(e.data, s.version) || (o = this._getOrReturnCtx(e, o), X(o, {
        validation: "ip",
        code: z.invalid_string,
        message: s.message
      }), n.dirty()) : s.kind === "jwt" ? Ic(e.data, s.alg) || (o = this._getOrReturnCtx(e, o), X(o, {
        validation: "jwt",
        code: z.invalid_string,
        message: s.message
      }), n.dirty()) : s.kind === "cidr" ? Oc(e.data, s.version) || (o = this._getOrReturnCtx(e, o), X(o, {
        validation: "cidr",
        code: z.invalid_string,
        message: s.message
      }), n.dirty()) : s.kind === "base64" ? Sc.test(e.data) || (o = this._getOrReturnCtx(e, o), X(o, {
        validation: "base64",
        code: z.invalid_string,
        message: s.message
      }), n.dirty()) : s.kind === "base64url" ? Tc.test(e.data) || (o = this._getOrReturnCtx(e, o), X(o, {
        validation: "base64url",
        code: z.invalid_string,
        message: s.message
      }), n.dirty()) : Ue.assertNever(s);
    return { status: n.value, value: e.data };
  }
  _regex(e, r, n) {
    return this.refinement((o) => e.test(o), {
      validation: r,
      code: z.invalid_string,
      ...ie.errToObj(n)
    });
  }
  _addCheck(e) {
    return new vr({
      ...this._def,
      checks: [...this._def.checks, e]
    });
  }
  email(e) {
    return this._addCheck({ kind: "email", ...ie.errToObj(e) });
  }
  url(e) {
    return this._addCheck({ kind: "url", ...ie.errToObj(e) });
  }
  emoji(e) {
    return this._addCheck({ kind: "emoji", ...ie.errToObj(e) });
  }
  uuid(e) {
    return this._addCheck({ kind: "uuid", ...ie.errToObj(e) });
  }
  nanoid(e) {
    return this._addCheck({ kind: "nanoid", ...ie.errToObj(e) });
  }
  cuid(e) {
    return this._addCheck({ kind: "cuid", ...ie.errToObj(e) });
  }
  cuid2(e) {
    return this._addCheck({ kind: "cuid2", ...ie.errToObj(e) });
  }
  ulid(e) {
    return this._addCheck({ kind: "ulid", ...ie.errToObj(e) });
  }
  base64(e) {
    return this._addCheck({ kind: "base64", ...ie.errToObj(e) });
  }
  base64url(e) {
    return this._addCheck({
      kind: "base64url",
      ...ie.errToObj(e)
    });
  }
  jwt(e) {
    return this._addCheck({ kind: "jwt", ...ie.errToObj(e) });
  }
  ip(e) {
    return this._addCheck({ kind: "ip", ...ie.errToObj(e) });
  }
  cidr(e) {
    return this._addCheck({ kind: "cidr", ...ie.errToObj(e) });
  }
  datetime(e) {
    return typeof e == "string" ? this._addCheck({
      kind: "datetime",
      precision: null,
      offset: !1,
      local: !1,
      message: e
    }) : this._addCheck({
      kind: "datetime",
      precision: typeof (e == null ? void 0 : e.precision) > "u" ? null : e == null ? void 0 : e.precision,
      offset: (e == null ? void 0 : e.offset) ?? !1,
      local: (e == null ? void 0 : e.local) ?? !1,
      ...ie.errToObj(e == null ? void 0 : e.message)
    });
  }
  date(e) {
    return this._addCheck({ kind: "date", message: e });
  }
  time(e) {
    return typeof e == "string" ? this._addCheck({
      kind: "time",
      precision: null,
      message: e
    }) : this._addCheck({
      kind: "time",
      precision: typeof (e == null ? void 0 : e.precision) > "u" ? null : e == null ? void 0 : e.precision,
      ...ie.errToObj(e == null ? void 0 : e.message)
    });
  }
  duration(e) {
    return this._addCheck({ kind: "duration", ...ie.errToObj(e) });
  }
  regex(e, r) {
    return this._addCheck({
      kind: "regex",
      regex: e,
      ...ie.errToObj(r)
    });
  }
  includes(e, r) {
    return this._addCheck({
      kind: "includes",
      value: e,
      position: r == null ? void 0 : r.position,
      ...ie.errToObj(r == null ? void 0 : r.message)
    });
  }
  startsWith(e, r) {
    return this._addCheck({
      kind: "startsWith",
      value: e,
      ...ie.errToObj(r)
    });
  }
  endsWith(e, r) {
    return this._addCheck({
      kind: "endsWith",
      value: e,
      ...ie.errToObj(r)
    });
  }
  min(e, r) {
    return this._addCheck({
      kind: "min",
      value: e,
      ...ie.errToObj(r)
    });
  }
  max(e, r) {
    return this._addCheck({
      kind: "max",
      value: e,
      ...ie.errToObj(r)
    });
  }
  length(e, r) {
    return this._addCheck({
      kind: "length",
      value: e,
      ...ie.errToObj(r)
    });
  }
  /**
   * Equivalent to `.min(1)`
   */
  nonempty(e) {
    return this.min(1, ie.errToObj(e));
  }
  trim() {
    return new vr({
      ...this._def,
      checks: [...this._def.checks, { kind: "trim" }]
    });
  }
  toLowerCase() {
    return new vr({
      ...this._def,
      checks: [...this._def.checks, { kind: "toLowerCase" }]
    });
  }
  toUpperCase() {
    return new vr({
      ...this._def,
      checks: [...this._def.checks, { kind: "toUpperCase" }]
    });
  }
  get isDatetime() {
    return !!this._def.checks.find((e) => e.kind === "datetime");
  }
  get isDate() {
    return !!this._def.checks.find((e) => e.kind === "date");
  }
  get isTime() {
    return !!this._def.checks.find((e) => e.kind === "time");
  }
  get isDuration() {
    return !!this._def.checks.find((e) => e.kind === "duration");
  }
  get isEmail() {
    return !!this._def.checks.find((e) => e.kind === "email");
  }
  get isURL() {
    return !!this._def.checks.find((e) => e.kind === "url");
  }
  get isEmoji() {
    return !!this._def.checks.find((e) => e.kind === "emoji");
  }
  get isUUID() {
    return !!this._def.checks.find((e) => e.kind === "uuid");
  }
  get isNANOID() {
    return !!this._def.checks.find((e) => e.kind === "nanoid");
  }
  get isCUID() {
    return !!this._def.checks.find((e) => e.kind === "cuid");
  }
  get isCUID2() {
    return !!this._def.checks.find((e) => e.kind === "cuid2");
  }
  get isULID() {
    return !!this._def.checks.find((e) => e.kind === "ulid");
  }
  get isIP() {
    return !!this._def.checks.find((e) => e.kind === "ip");
  }
  get isCIDR() {
    return !!this._def.checks.find((e) => e.kind === "cidr");
  }
  get isBase64() {
    return !!this._def.checks.find((e) => e.kind === "base64");
  }
  get isBase64url() {
    return !!this._def.checks.find((e) => e.kind === "base64url");
  }
  get minLength() {
    let e = null;
    for (const r of this._def.checks)
      r.kind === "min" && (e === null || r.value > e) && (e = r.value);
    return e;
  }
  get maxLength() {
    let e = null;
    for (const r of this._def.checks)
      r.kind === "max" && (e === null || r.value < e) && (e = r.value);
    return e;
  }
}
vr.create = (t) => new vr({
  checks: [],
  typeName: _e.ZodString,
  coerce: (t == null ? void 0 : t.coerce) ?? !1,
  ...Be(t)
});
function $c(t, e) {
  const r = (t.toString().split(".")[1] || "").length, n = (e.toString().split(".")[1] || "").length, o = r > n ? r : n, s = Number.parseInt(t.toFixed(o).replace(".", "")), d = Number.parseInt(e.toFixed(o).replace(".", ""));
  return s % d / 10 ** o;
}
class cn extends Fe {
  constructor() {
    super(...arguments), this.min = this.gte, this.max = this.lte, this.step = this.multipleOf;
  }
  _parse(e) {
    if (this._def.coerce && (e.data = Number(e.data)), this._getType(e) !== re.number) {
      const s = this._getOrReturnCtx(e);
      return X(s, {
        code: z.invalid_type,
        expected: re.number,
        received: s.parsedType
      }), Ce;
    }
    let n;
    const o = new Et();
    for (const s of this._def.checks)
      s.kind === "int" ? Ue.isInteger(e.data) || (n = this._getOrReturnCtx(e, n), X(n, {
        code: z.invalid_type,
        expected: "integer",
        received: "float",
        message: s.message
      }), o.dirty()) : s.kind === "min" ? (s.inclusive ? e.data < s.value : e.data <= s.value) && (n = this._getOrReturnCtx(e, n), X(n, {
        code: z.too_small,
        minimum: s.value,
        type: "number",
        inclusive: s.inclusive,
        exact: !1,
        message: s.message
      }), o.dirty()) : s.kind === "max" ? (s.inclusive ? e.data > s.value : e.data >= s.value) && (n = this._getOrReturnCtx(e, n), X(n, {
        code: z.too_big,
        maximum: s.value,
        type: "number",
        inclusive: s.inclusive,
        exact: !1,
        message: s.message
      }), o.dirty()) : s.kind === "multipleOf" ? $c(e.data, s.value) !== 0 && (n = this._getOrReturnCtx(e, n), X(n, {
        code: z.not_multiple_of,
        multipleOf: s.value,
        message: s.message
      }), o.dirty()) : s.kind === "finite" ? Number.isFinite(e.data) || (n = this._getOrReturnCtx(e, n), X(n, {
        code: z.not_finite,
        message: s.message
      }), o.dirty()) : Ue.assertNever(s);
    return { status: o.value, value: e.data };
  }
  gte(e, r) {
    return this.setLimit("min", e, !0, ie.toString(r));
  }
  gt(e, r) {
    return this.setLimit("min", e, !1, ie.toString(r));
  }
  lte(e, r) {
    return this.setLimit("max", e, !0, ie.toString(r));
  }
  lt(e, r) {
    return this.setLimit("max", e, !1, ie.toString(r));
  }
  setLimit(e, r, n, o) {
    return new cn({
      ...this._def,
      checks: [
        ...this._def.checks,
        {
          kind: e,
          value: r,
          inclusive: n,
          message: ie.toString(o)
        }
      ]
    });
  }
  _addCheck(e) {
    return new cn({
      ...this._def,
      checks: [...this._def.checks, e]
    });
  }
  int(e) {
    return this._addCheck({
      kind: "int",
      message: ie.toString(e)
    });
  }
  positive(e) {
    return this._addCheck({
      kind: "min",
      value: 0,
      inclusive: !1,
      message: ie.toString(e)
    });
  }
  negative(e) {
    return this._addCheck({
      kind: "max",
      value: 0,
      inclusive: !1,
      message: ie.toString(e)
    });
  }
  nonpositive(e) {
    return this._addCheck({
      kind: "max",
      value: 0,
      inclusive: !0,
      message: ie.toString(e)
    });
  }
  nonnegative(e) {
    return this._addCheck({
      kind: "min",
      value: 0,
      inclusive: !0,
      message: ie.toString(e)
    });
  }
  multipleOf(e, r) {
    return this._addCheck({
      kind: "multipleOf",
      value: e,
      message: ie.toString(r)
    });
  }
  finite(e) {
    return this._addCheck({
      kind: "finite",
      message: ie.toString(e)
    });
  }
  safe(e) {
    return this._addCheck({
      kind: "min",
      inclusive: !0,
      value: Number.MIN_SAFE_INTEGER,
      message: ie.toString(e)
    })._addCheck({
      kind: "max",
      inclusive: !0,
      value: Number.MAX_SAFE_INTEGER,
      message: ie.toString(e)
    });
  }
  get minValue() {
    let e = null;
    for (const r of this._def.checks)
      r.kind === "min" && (e === null || r.value > e) && (e = r.value);
    return e;
  }
  get maxValue() {
    let e = null;
    for (const r of this._def.checks)
      r.kind === "max" && (e === null || r.value < e) && (e = r.value);
    return e;
  }
  get isInt() {
    return !!this._def.checks.find((e) => e.kind === "int" || e.kind === "multipleOf" && Ue.isInteger(e.value));
  }
  get isFinite() {
    let e = null, r = null;
    for (const n of this._def.checks) {
      if (n.kind === "finite" || n.kind === "int" || n.kind === "multipleOf")
        return !0;
      n.kind === "min" ? (r === null || n.value > r) && (r = n.value) : n.kind === "max" && (e === null || n.value < e) && (e = n.value);
    }
    return Number.isFinite(r) && Number.isFinite(e);
  }
}
cn.create = (t) => new cn({
  checks: [],
  typeName: _e.ZodNumber,
  coerce: (t == null ? void 0 : t.coerce) || !1,
  ...Be(t)
});
class En extends Fe {
  constructor() {
    super(...arguments), this.min = this.gte, this.max = this.lte;
  }
  _parse(e) {
    if (this._def.coerce)
      try {
        e.data = BigInt(e.data);
      } catch {
        return this._getInvalidInput(e);
      }
    if (this._getType(e) !== re.bigint)
      return this._getInvalidInput(e);
    let n;
    const o = new Et();
    for (const s of this._def.checks)
      s.kind === "min" ? (s.inclusive ? e.data < s.value : e.data <= s.value) && (n = this._getOrReturnCtx(e, n), X(n, {
        code: z.too_small,
        type: "bigint",
        minimum: s.value,
        inclusive: s.inclusive,
        message: s.message
      }), o.dirty()) : s.kind === "max" ? (s.inclusive ? e.data > s.value : e.data >= s.value) && (n = this._getOrReturnCtx(e, n), X(n, {
        code: z.too_big,
        type: "bigint",
        maximum: s.value,
        inclusive: s.inclusive,
        message: s.message
      }), o.dirty()) : s.kind === "multipleOf" ? e.data % s.value !== BigInt(0) && (n = this._getOrReturnCtx(e, n), X(n, {
        code: z.not_multiple_of,
        multipleOf: s.value,
        message: s.message
      }), o.dirty()) : Ue.assertNever(s);
    return { status: o.value, value: e.data };
  }
  _getInvalidInput(e) {
    const r = this._getOrReturnCtx(e);
    return X(r, {
      code: z.invalid_type,
      expected: re.bigint,
      received: r.parsedType
    }), Ce;
  }
  gte(e, r) {
    return this.setLimit("min", e, !0, ie.toString(r));
  }
  gt(e, r) {
    return this.setLimit("min", e, !1, ie.toString(r));
  }
  lte(e, r) {
    return this.setLimit("max", e, !0, ie.toString(r));
  }
  lt(e, r) {
    return this.setLimit("max", e, !1, ie.toString(r));
  }
  setLimit(e, r, n, o) {
    return new En({
      ...this._def,
      checks: [
        ...this._def.checks,
        {
          kind: e,
          value: r,
          inclusive: n,
          message: ie.toString(o)
        }
      ]
    });
  }
  _addCheck(e) {
    return new En({
      ...this._def,
      checks: [...this._def.checks, e]
    });
  }
  positive(e) {
    return this._addCheck({
      kind: "min",
      value: BigInt(0),
      inclusive: !1,
      message: ie.toString(e)
    });
  }
  negative(e) {
    return this._addCheck({
      kind: "max",
      value: BigInt(0),
      inclusive: !1,
      message: ie.toString(e)
    });
  }
  nonpositive(e) {
    return this._addCheck({
      kind: "max",
      value: BigInt(0),
      inclusive: !0,
      message: ie.toString(e)
    });
  }
  nonnegative(e) {
    return this._addCheck({
      kind: "min",
      value: BigInt(0),
      inclusive: !0,
      message: ie.toString(e)
    });
  }
  multipleOf(e, r) {
    return this._addCheck({
      kind: "multipleOf",
      value: e,
      message: ie.toString(r)
    });
  }
  get minValue() {
    let e = null;
    for (const r of this._def.checks)
      r.kind === "min" && (e === null || r.value > e) && (e = r.value);
    return e;
  }
  get maxValue() {
    let e = null;
    for (const r of this._def.checks)
      r.kind === "max" && (e === null || r.value < e) && (e = r.value);
    return e;
  }
}
En.create = (t) => new En({
  checks: [],
  typeName: _e.ZodBigInt,
  coerce: (t == null ? void 0 : t.coerce) ?? !1,
  ...Be(t)
});
class so extends Fe {
  _parse(e) {
    if (this._def.coerce && (e.data = !!e.data), this._getType(e) !== re.boolean) {
      const n = this._getOrReturnCtx(e);
      return X(n, {
        code: z.invalid_type,
        expected: re.boolean,
        received: n.parsedType
      }), Ce;
    }
    return Ht(e.data);
  }
}
so.create = (t) => new so({
  typeName: _e.ZodBoolean,
  coerce: (t == null ? void 0 : t.coerce) || !1,
  ...Be(t)
});
class aa extends Fe {
  _parse(e) {
    if (this._def.coerce && (e.data = new Date(e.data)), this._getType(e) !== re.date) {
      const s = this._getOrReturnCtx(e);
      return X(s, {
        code: z.invalid_type,
        expected: re.date,
        received: s.parsedType
      }), Ce;
    }
    if (Number.isNaN(e.data.getTime())) {
      const s = this._getOrReturnCtx(e);
      return X(s, {
        code: z.invalid_date
      }), Ce;
    }
    const n = new Et();
    let o;
    for (const s of this._def.checks)
      s.kind === "min" ? e.data.getTime() < s.value && (o = this._getOrReturnCtx(e, o), X(o, {
        code: z.too_small,
        message: s.message,
        inclusive: !0,
        exact: !1,
        minimum: s.value,
        type: "date"
      }), n.dirty()) : s.kind === "max" ? e.data.getTime() > s.value && (o = this._getOrReturnCtx(e, o), X(o, {
        code: z.too_big,
        message: s.message,
        inclusive: !0,
        exact: !1,
        maximum: s.value,
        type: "date"
      }), n.dirty()) : Ue.assertNever(s);
    return {
      status: n.value,
      value: new Date(e.data.getTime())
    };
  }
  _addCheck(e) {
    return new aa({
      ...this._def,
      checks: [...this._def.checks, e]
    });
  }
  min(e, r) {
    return this._addCheck({
      kind: "min",
      value: e.getTime(),
      message: ie.toString(r)
    });
  }
  max(e, r) {
    return this._addCheck({
      kind: "max",
      value: e.getTime(),
      message: ie.toString(r)
    });
  }
  get minDate() {
    let e = null;
    for (const r of this._def.checks)
      r.kind === "min" && (e === null || r.value > e) && (e = r.value);
    return e != null ? new Date(e) : null;
  }
  get maxDate() {
    let e = null;
    for (const r of this._def.checks)
      r.kind === "max" && (e === null || r.value < e) && (e = r.value);
    return e != null ? new Date(e) : null;
  }
}
aa.create = (t) => new aa({
  checks: [],
  coerce: (t == null ? void 0 : t.coerce) || !1,
  typeName: _e.ZodDate,
  ...Be(t)
});
class Li extends Fe {
  _parse(e) {
    if (this._getType(e) !== re.symbol) {
      const n = this._getOrReturnCtx(e);
      return X(n, {
        code: z.invalid_type,
        expected: re.symbol,
        received: n.parsedType
      }), Ce;
    }
    return Ht(e.data);
  }
}
Li.create = (t) => new Li({
  typeName: _e.ZodSymbol,
  ...Be(t)
});
class lo extends Fe {
  _parse(e) {
    if (this._getType(e) !== re.undefined) {
      const n = this._getOrReturnCtx(e);
      return X(n, {
        code: z.invalid_type,
        expected: re.undefined,
        received: n.parsedType
      }), Ce;
    }
    return Ht(e.data);
  }
}
lo.create = (t) => new lo({
  typeName: _e.ZodUndefined,
  ...Be(t)
});
class co extends Fe {
  _parse(e) {
    if (this._getType(e) !== re.null) {
      const n = this._getOrReturnCtx(e);
      return X(n, {
        code: z.invalid_type,
        expected: re.null,
        received: n.parsedType
      }), Ce;
    }
    return Ht(e.data);
  }
}
co.create = (t) => new co({
  typeName: _e.ZodNull,
  ...Be(t)
});
class zi extends Fe {
  constructor() {
    super(...arguments), this._any = !0;
  }
  _parse(e) {
    return Ht(e.data);
  }
}
zi.create = (t) => new zi({
  typeName: _e.ZodAny,
  ...Be(t)
});
class Fi extends Fe {
  constructor() {
    super(...arguments), this._unknown = !0;
  }
  _parse(e) {
    return Ht(e.data);
  }
}
Fi.create = (t) => new Fi({
  typeName: _e.ZodUnknown,
  ...Be(t)
});
class Ir extends Fe {
  _parse(e) {
    const r = this._getOrReturnCtx(e);
    return X(r, {
      code: z.invalid_type,
      expected: re.never,
      received: r.parsedType
    }), Ce;
  }
}
Ir.create = (t) => new Ir({
  typeName: _e.ZodNever,
  ...Be(t)
});
class Ui extends Fe {
  _parse(e) {
    if (this._getType(e) !== re.undefined) {
      const n = this._getOrReturnCtx(e);
      return X(n, {
        code: z.invalid_type,
        expected: re.void,
        received: n.parsedType
      }), Ce;
    }
    return Ht(e.data);
  }
}
Ui.create = (t) => new Ui({
  typeName: _e.ZodVoid,
  ...Be(t)
});
class ir extends Fe {
  _parse(e) {
    const { ctx: r, status: n } = this._processInputParams(e), o = this._def;
    if (r.parsedType !== re.array)
      return X(r, {
        code: z.invalid_type,
        expected: re.array,
        received: r.parsedType
      }), Ce;
    if (o.exactLength !== null) {
      const d = r.data.length > o.exactLength.value, l = r.data.length < o.exactLength.value;
      (d || l) && (X(r, {
        code: d ? z.too_big : z.too_small,
        minimum: l ? o.exactLength.value : void 0,
        maximum: d ? o.exactLength.value : void 0,
        type: "array",
        inclusive: !0,
        exact: !0,
        message: o.exactLength.message
      }), n.dirty());
    }
    if (o.minLength !== null && r.data.length < o.minLength.value && (X(r, {
      code: z.too_small,
      minimum: o.minLength.value,
      type: "array",
      inclusive: !0,
      exact: !1,
      message: o.minLength.message
    }), n.dirty()), o.maxLength !== null && r.data.length > o.maxLength.value && (X(r, {
      code: z.too_big,
      maximum: o.maxLength.value,
      type: "array",
      inclusive: !0,
      exact: !1,
      message: o.maxLength.message
    }), n.dirty()), r.common.async)
      return Promise.all([...r.data].map((d, l) => o.type._parseAsync(new sr(r, d, r.path, l)))).then((d) => Et.mergeArray(n, d));
    const s = [...r.data].map((d, l) => o.type._parseSync(new sr(r, d, r.path, l)));
    return Et.mergeArray(n, s);
  }
  get element() {
    return this._def.type;
  }
  min(e, r) {
    return new ir({
      ...this._def,
      minLength: { value: e, message: ie.toString(r) }
    });
  }
  max(e, r) {
    return new ir({
      ...this._def,
      maxLength: { value: e, message: ie.toString(r) }
    });
  }
  length(e, r) {
    return new ir({
      ...this._def,
      exactLength: { value: e, message: ie.toString(r) }
    });
  }
  nonempty(e) {
    return this.min(1, e);
  }
}
ir.create = (t, e) => new ir({
  type: t,
  minLength: null,
  maxLength: null,
  exactLength: null,
  typeName: _e.ZodArray,
  ...Be(e)
});
function rn(t) {
  if (t instanceof bt) {
    const e = {};
    for (const r in t.shape) {
      const n = t.shape[r];
      e[r] = br.create(rn(n));
    }
    return new bt({
      ...t._def,
      shape: () => e
    });
  } else return t instanceof ir ? new ir({
    ...t._def,
    type: rn(t.element)
  }) : t instanceof br ? br.create(rn(t.unwrap())) : t instanceof Wr ? Wr.create(rn(t.unwrap())) : t instanceof Vr ? Vr.create(t.items.map((e) => rn(e))) : t;
}
class bt extends Fe {
  constructor() {
    super(...arguments), this._cached = null, this.nonstrict = this.passthrough, this.augment = this.extend;
  }
  _getCached() {
    if (this._cached !== null)
      return this._cached;
    const e = this._def.shape(), r = Ue.objectKeys(e);
    return this._cached = { shape: e, keys: r }, this._cached;
  }
  _parse(e) {
    if (this._getType(e) !== re.object) {
      const u = this._getOrReturnCtx(e);
      return X(u, {
        code: z.invalid_type,
        expected: re.object,
        received: u.parsedType
      }), Ce;
    }
    const { status: n, ctx: o } = this._processInputParams(e), { shape: s, keys: d } = this._getCached(), l = [];
    if (!(this._def.catchall instanceof Ir && this._def.unknownKeys === "strip"))
      for (const u in o.data)
        d.includes(u) || l.push(u);
    const f = [];
    for (const u of d) {
      const h = s[u], b = o.data[u];
      f.push({
        key: { status: "valid", value: u },
        value: h._parse(new sr(o, b, o.path, u)),
        alwaysSet: u in o.data
      });
    }
    if (this._def.catchall instanceof Ir) {
      const u = this._def.unknownKeys;
      if (u === "passthrough")
        for (const h of l)
          f.push({
            key: { status: "valid", value: h },
            value: { status: "valid", value: o.data[h] }
          });
      else if (u === "strict")
        l.length > 0 && (X(o, {
          code: z.unrecognized_keys,
          keys: l
        }), n.dirty());
      else if (u !== "strip") throw new Error("Internal ZodObject error: invalid unknownKeys value.");
    } else {
      const u = this._def.catchall;
      for (const h of l) {
        const b = o.data[h];
        f.push({
          key: { status: "valid", value: h },
          value: u._parse(
            new sr(o, b, o.path, h)
            //, ctx.child(key), value, getParsedType(value)
          ),
          alwaysSet: h in o.data
        });
      }
    }
    return o.common.async ? Promise.resolve().then(async () => {
      const u = [];
      for (const h of f) {
        const b = await h.key, m = await h.value;
        u.push({
          key: b,
          value: m,
          alwaysSet: h.alwaysSet
        });
      }
      return u;
    }).then((u) => Et.mergeObjectSync(n, u)) : Et.mergeObjectSync(n, f);
  }
  get shape() {
    return this._def.shape();
  }
  strict(e) {
    return ie.errToObj, new bt({
      ...this._def,
      unknownKeys: "strict",
      ...e !== void 0 ? {
        errorMap: (r, n) => {
          var s, d;
          const o = ((d = (s = this._def).errorMap) == null ? void 0 : d.call(s, r, n).message) ?? n.defaultError;
          return r.code === "unrecognized_keys" ? {
            message: ie.errToObj(e).message ?? o
          } : {
            message: o
          };
        }
      } : {}
    });
  }
  strip() {
    return new bt({
      ...this._def,
      unknownKeys: "strip"
    });
  }
  passthrough() {
    return new bt({
      ...this._def,
      unknownKeys: "passthrough"
    });
  }
  // const AugmentFactory =
  //   <Def extends ZodObjectDef>(def: Def) =>
  //   <Augmentation extends ZodRawShape>(
  //     augmentation: Augmentation
  //   ): ZodObject<
  //     extendShape<ReturnType<Def["shape"]>, Augmentation>,
  //     Def["unknownKeys"],
  //     Def["catchall"]
  //   > => {
  //     return new ZodObject({
  //       ...def,
  //       shape: () => ({
  //         ...def.shape(),
  //         ...augmentation,
  //       }),
  //     }) as any;
  //   };
  extend(e) {
    return new bt({
      ...this._def,
      shape: () => ({
        ...this._def.shape(),
        ...e
      })
    });
  }
  /**
   * Prior to zod@1.0.12 there was a bug in the
   * inferred type of merged objects. Please
   * upgrade if you are experiencing issues.
   */
  merge(e) {
    return new bt({
      unknownKeys: e._def.unknownKeys,
      catchall: e._def.catchall,
      shape: () => ({
        ...this._def.shape(),
        ...e._def.shape()
      }),
      typeName: _e.ZodObject
    });
  }
  // merge<
  //   Incoming extends AnyZodObject,
  //   Augmentation extends Incoming["shape"],
  //   NewOutput extends {
  //     [k in keyof Augmentation | keyof Output]: k extends keyof Augmentation
  //       ? Augmentation[k]["_output"]
  //       : k extends keyof Output
  //       ? Output[k]
  //       : never;
  //   },
  //   NewInput extends {
  //     [k in keyof Augmentation | keyof Input]: k extends keyof Augmentation
  //       ? Augmentation[k]["_input"]
  //       : k extends keyof Input
  //       ? Input[k]
  //       : never;
  //   }
  // >(
  //   merging: Incoming
  // ): ZodObject<
  //   extendShape<T, ReturnType<Incoming["_def"]["shape"]>>,
  //   Incoming["_def"]["unknownKeys"],
  //   Incoming["_def"]["catchall"],
  //   NewOutput,
  //   NewInput
  // > {
  //   const merged: any = new ZodObject({
  //     unknownKeys: merging._def.unknownKeys,
  //     catchall: merging._def.catchall,
  //     shape: () =>
  //       objectUtil.mergeShapes(this._def.shape(), merging._def.shape()),
  //     typeName: ZodFirstPartyTypeKind.ZodObject,
  //   }) as any;
  //   return merged;
  // }
  setKey(e, r) {
    return this.augment({ [e]: r });
  }
  // merge<Incoming extends AnyZodObject>(
  //   merging: Incoming
  // ): //ZodObject<T & Incoming["_shape"], UnknownKeys, Catchall> = (merging) => {
  // ZodObject<
  //   extendShape<T, ReturnType<Incoming["_def"]["shape"]>>,
  //   Incoming["_def"]["unknownKeys"],
  //   Incoming["_def"]["catchall"]
  // > {
  //   // const mergedShape = objectUtil.mergeShapes(
  //   //   this._def.shape(),
  //   //   merging._def.shape()
  //   // );
  //   const merged: any = new ZodObject({
  //     unknownKeys: merging._def.unknownKeys,
  //     catchall: merging._def.catchall,
  //     shape: () =>
  //       objectUtil.mergeShapes(this._def.shape(), merging._def.shape()),
  //     typeName: ZodFirstPartyTypeKind.ZodObject,
  //   }) as any;
  //   return merged;
  // }
  catchall(e) {
    return new bt({
      ...this._def,
      catchall: e
    });
  }
  pick(e) {
    const r = {};
    for (const n of Ue.objectKeys(e))
      e[n] && this.shape[n] && (r[n] = this.shape[n]);
    return new bt({
      ...this._def,
      shape: () => r
    });
  }
  omit(e) {
    const r = {};
    for (const n of Ue.objectKeys(this.shape))
      e[n] || (r[n] = this.shape[n]);
    return new bt({
      ...this._def,
      shape: () => r
    });
  }
  /**
   * @deprecated
   */
  deepPartial() {
    return rn(this);
  }
  partial(e) {
    const r = {};
    for (const n of Ue.objectKeys(this.shape)) {
      const o = this.shape[n];
      e && !e[n] ? r[n] = o : r[n] = o.optional();
    }
    return new bt({
      ...this._def,
      shape: () => r
    });
  }
  required(e) {
    const r = {};
    for (const n of Ue.objectKeys(this.shape))
      if (e && !e[n])
        r[n] = this.shape[n];
      else {
        let s = this.shape[n];
        for (; s instanceof br; )
          s = s._def.innerType;
        r[n] = s;
      }
    return new bt({
      ...this._def,
      shape: () => r
    });
  }
  keyof() {
    return Ys(Ue.objectKeys(this.shape));
  }
}
bt.create = (t, e) => new bt({
  shape: () => t,
  unknownKeys: "strip",
  catchall: Ir.create(),
  typeName: _e.ZodObject,
  ...Be(e)
});
bt.strictCreate = (t, e) => new bt({
  shape: () => t,
  unknownKeys: "strict",
  catchall: Ir.create(),
  typeName: _e.ZodObject,
  ...Be(e)
});
bt.lazycreate = (t, e) => new bt({
  shape: t,
  unknownKeys: "strip",
  catchall: Ir.create(),
  typeName: _e.ZodObject,
  ...Be(e)
});
class oa extends Fe {
  _parse(e) {
    const { ctx: r } = this._processInputParams(e), n = this._def.options;
    function o(s) {
      for (const l of s)
        if (l.result.status === "valid")
          return l.result;
      for (const l of s)
        if (l.result.status === "dirty")
          return r.common.issues.push(...l.ctx.common.issues), l.result;
      const d = s.map((l) => new wr(l.ctx.common.issues));
      return X(r, {
        code: z.invalid_union,
        unionErrors: d
      }), Ce;
    }
    if (r.common.async)
      return Promise.all(n.map(async (s) => {
        const d = {
          ...r,
          common: {
            ...r.common,
            issues: []
          },
          parent: null
        };
        return {
          result: await s._parseAsync({
            data: r.data,
            path: r.path,
            parent: d
          }),
          ctx: d
        };
      })).then(o);
    {
      let s;
      const d = [];
      for (const f of n) {
        const u = {
          ...r,
          common: {
            ...r.common,
            issues: []
          },
          parent: null
        }, h = f._parseSync({
          data: r.data,
          path: r.path,
          parent: u
        });
        if (h.status === "valid")
          return h;
        h.status === "dirty" && !s && (s = { result: h, ctx: u }), u.common.issues.length && d.push(u.common.issues);
      }
      if (s)
        return r.common.issues.push(...s.ctx.common.issues), s.result;
      const l = d.map((f) => new wr(f));
      return X(r, {
        code: z.invalid_union,
        unionErrors: l
      }), Ce;
    }
  }
  get options() {
    return this._def.options;
  }
}
oa.create = (t, e) => new oa({
  options: t,
  typeName: _e.ZodUnion,
  ...Be(e)
});
const pr = (t) => t instanceof da ? pr(t.schema) : t instanceof Or ? pr(t.innerType()) : t instanceof la ? [t.value] : t instanceof Hr ? t.options : t instanceof fo ? Ue.objectValues(t.enum) : t instanceof ua ? pr(t._def.innerType) : t instanceof lo ? [void 0] : t instanceof co ? [null] : t instanceof br ? [void 0, ...pr(t.unwrap())] : t instanceof Wr ? [null, ...pr(t.unwrap())] : t instanceof Ks || t instanceof ma ? pr(t.unwrap()) : t instanceof fa ? pr(t._def.innerType) : [];
class zo extends Fe {
  _parse(e) {
    const { ctx: r } = this._processInputParams(e);
    if (r.parsedType !== re.object)
      return X(r, {
        code: z.invalid_type,
        expected: re.object,
        received: r.parsedType
      }), Ce;
    const n = this.discriminator, o = r.data[n], s = this.optionsMap.get(o);
    return s ? r.common.async ? s._parseAsync({
      data: r.data,
      path: r.path,
      parent: r
    }) : s._parseSync({
      data: r.data,
      path: r.path,
      parent: r
    }) : (X(r, {
      code: z.invalid_union_discriminator,
      options: Array.from(this.optionsMap.keys()),
      path: [n]
    }), Ce);
  }
  get discriminator() {
    return this._def.discriminator;
  }
  get options() {
    return this._def.options;
  }
  get optionsMap() {
    return this._def.optionsMap;
  }
  /**
   * The constructor of the discriminated union schema. Its behaviour is very similar to that of the normal z.union() constructor.
   * However, it only allows a union of objects, all of which need to share a discriminator property. This property must
   * have a different value for each object in the union.
   * @param discriminator the name of the discriminator property
   * @param types an array of object schemas
   * @param params
   */
  static create(e, r, n) {
    const o = /* @__PURE__ */ new Map();
    for (const s of r) {
      const d = pr(s.shape[e]);
      if (!d.length)
        throw new Error(`A discriminator value for key \`${e}\` could not be extracted from all schema options`);
      for (const l of d) {
        if (o.has(l))
          throw new Error(`Discriminator property ${String(e)} has duplicate value ${String(l)}`);
        o.set(l, s);
      }
    }
    return new zo({
      typeName: _e.ZodDiscriminatedUnion,
      discriminator: e,
      options: r,
      optionsMap: o,
      ...Be(n)
    });
  }
}
function uo(t, e) {
  const r = Ar(t), n = Ar(e);
  if (t === e)
    return { valid: !0, data: t };
  if (r === re.object && n === re.object) {
    const o = Ue.objectKeys(e), s = Ue.objectKeys(t).filter((l) => o.indexOf(l) !== -1), d = { ...t, ...e };
    for (const l of s) {
      const f = uo(t[l], e[l]);
      if (!f.valid)
        return { valid: !1 };
      d[l] = f.data;
    }
    return { valid: !0, data: d };
  } else if (r === re.array && n === re.array) {
    if (t.length !== e.length)
      return { valid: !1 };
    const o = [];
    for (let s = 0; s < t.length; s++) {
      const d = t[s], l = e[s], f = uo(d, l);
      if (!f.valid)
        return { valid: !1 };
      o.push(f.data);
    }
    return { valid: !0, data: o };
  } else return r === re.date && n === re.date && +t == +e ? { valid: !0, data: t } : { valid: !1 };
}
class ia extends Fe {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e), o = (s, d) => {
      if (ji(s) || ji(d))
        return Ce;
      const l = uo(s.value, d.value);
      return l.valid ? ((Bi(s) || Bi(d)) && r.dirty(), { status: r.value, value: l.data }) : (X(n, {
        code: z.invalid_intersection_types
      }), Ce);
    };
    return n.common.async ? Promise.all([
      this._def.left._parseAsync({
        data: n.data,
        path: n.path,
        parent: n
      }),
      this._def.right._parseAsync({
        data: n.data,
        path: n.path,
        parent: n
      })
    ]).then(([s, d]) => o(s, d)) : o(this._def.left._parseSync({
      data: n.data,
      path: n.path,
      parent: n
    }), this._def.right._parseSync({
      data: n.data,
      path: n.path,
      parent: n
    }));
  }
}
ia.create = (t, e, r) => new ia({
  left: t,
  right: e,
  typeName: _e.ZodIntersection,
  ...Be(r)
});
class Vr extends Fe {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== re.array)
      return X(n, {
        code: z.invalid_type,
        expected: re.array,
        received: n.parsedType
      }), Ce;
    if (n.data.length < this._def.items.length)
      return X(n, {
        code: z.too_small,
        minimum: this._def.items.length,
        inclusive: !0,
        exact: !1,
        type: "array"
      }), Ce;
    !this._def.rest && n.data.length > this._def.items.length && (X(n, {
      code: z.too_big,
      maximum: this._def.items.length,
      inclusive: !0,
      exact: !1,
      type: "array"
    }), r.dirty());
    const s = [...n.data].map((d, l) => {
      const f = this._def.items[l] || this._def.rest;
      return f ? f._parse(new sr(n, d, n.path, l)) : null;
    }).filter((d) => !!d);
    return n.common.async ? Promise.all(s).then((d) => Et.mergeArray(r, d)) : Et.mergeArray(r, s);
  }
  get items() {
    return this._def.items;
  }
  rest(e) {
    return new Vr({
      ...this._def,
      rest: e
    });
  }
}
Vr.create = (t, e) => {
  if (!Array.isArray(t))
    throw new Error("You must pass an array of schemas to z.tuple([ ... ])");
  return new Vr({
    items: t,
    typeName: _e.ZodTuple,
    rest: null,
    ...Be(e)
  });
};
class sa extends Fe {
  get keySchema() {
    return this._def.keyType;
  }
  get valueSchema() {
    return this._def.valueType;
  }
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== re.object)
      return X(n, {
        code: z.invalid_type,
        expected: re.object,
        received: n.parsedType
      }), Ce;
    const o = [], s = this._def.keyType, d = this._def.valueType;
    for (const l in n.data)
      o.push({
        key: s._parse(new sr(n, l, n.path, l)),
        value: d._parse(new sr(n, n.data[l], n.path, l)),
        alwaysSet: l in n.data
      });
    return n.common.async ? Et.mergeObjectAsync(r, o) : Et.mergeObjectSync(r, o);
  }
  get element() {
    return this._def.valueType;
  }
  static create(e, r, n) {
    return r instanceof Fe ? new sa({
      keyType: e,
      valueType: r,
      typeName: _e.ZodRecord,
      ...Be(n)
    }) : new sa({
      keyType: vr.create(),
      valueType: e,
      typeName: _e.ZodRecord,
      ...Be(r)
    });
  }
}
class Vi extends Fe {
  get keySchema() {
    return this._def.keyType;
  }
  get valueSchema() {
    return this._def.valueType;
  }
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== re.map)
      return X(n, {
        code: z.invalid_type,
        expected: re.map,
        received: n.parsedType
      }), Ce;
    const o = this._def.keyType, s = this._def.valueType, d = [...n.data.entries()].map(([l, f], u) => ({
      key: o._parse(new sr(n, l, n.path, [u, "key"])),
      value: s._parse(new sr(n, f, n.path, [u, "value"]))
    }));
    if (n.common.async) {
      const l = /* @__PURE__ */ new Map();
      return Promise.resolve().then(async () => {
        for (const f of d) {
          const u = await f.key, h = await f.value;
          if (u.status === "aborted" || h.status === "aborted")
            return Ce;
          (u.status === "dirty" || h.status === "dirty") && r.dirty(), l.set(u.value, h.value);
        }
        return { status: r.value, value: l };
      });
    } else {
      const l = /* @__PURE__ */ new Map();
      for (const f of d) {
        const u = f.key, h = f.value;
        if (u.status === "aborted" || h.status === "aborted")
          return Ce;
        (u.status === "dirty" || h.status === "dirty") && r.dirty(), l.set(u.value, h.value);
      }
      return { status: r.value, value: l };
    }
  }
}
Vi.create = (t, e, r) => new Vi({
  valueType: e,
  keyType: t,
  typeName: _e.ZodMap,
  ...Be(r)
});
class Pn extends Fe {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== re.set)
      return X(n, {
        code: z.invalid_type,
        expected: re.set,
        received: n.parsedType
      }), Ce;
    const o = this._def;
    o.minSize !== null && n.data.size < o.minSize.value && (X(n, {
      code: z.too_small,
      minimum: o.minSize.value,
      type: "set",
      inclusive: !0,
      exact: !1,
      message: o.minSize.message
    }), r.dirty()), o.maxSize !== null && n.data.size > o.maxSize.value && (X(n, {
      code: z.too_big,
      maximum: o.maxSize.value,
      type: "set",
      inclusive: !0,
      exact: !1,
      message: o.maxSize.message
    }), r.dirty());
    const s = this._def.valueType;
    function d(f) {
      const u = /* @__PURE__ */ new Set();
      for (const h of f) {
        if (h.status === "aborted")
          return Ce;
        h.status === "dirty" && r.dirty(), u.add(h.value);
      }
      return { status: r.value, value: u };
    }
    const l = [...n.data.values()].map((f, u) => s._parse(new sr(n, f, n.path, u)));
    return n.common.async ? Promise.all(l).then((f) => d(f)) : d(l);
  }
  min(e, r) {
    return new Pn({
      ...this._def,
      minSize: { value: e, message: ie.toString(r) }
    });
  }
  max(e, r) {
    return new Pn({
      ...this._def,
      maxSize: { value: e, message: ie.toString(r) }
    });
  }
  size(e, r) {
    return this.min(e, r).max(e, r);
  }
  nonempty(e) {
    return this.min(1, e);
  }
}
Pn.create = (t, e) => new Pn({
  valueType: t,
  minSize: null,
  maxSize: null,
  typeName: _e.ZodSet,
  ...Be(e)
});
class da extends Fe {
  get schema() {
    return this._def.getter();
  }
  _parse(e) {
    const { ctx: r } = this._processInputParams(e);
    return this._def.getter()._parse({ data: r.data, path: r.path, parent: r });
  }
}
da.create = (t, e) => new da({
  getter: t,
  typeName: _e.ZodLazy,
  ...Be(e)
});
class la extends Fe {
  _parse(e) {
    if (e.data !== this._def.value) {
      const r = this._getOrReturnCtx(e);
      return X(r, {
        received: r.data,
        code: z.invalid_literal,
        expected: this._def.value
      }), Ce;
    }
    return { status: "valid", value: e.data };
  }
  get value() {
    return this._def.value;
  }
}
la.create = (t, e) => new la({
  value: t,
  typeName: _e.ZodLiteral,
  ...Be(e)
});
function Ys(t, e) {
  return new Hr({
    values: t,
    typeName: _e.ZodEnum,
    ...Be(e)
  });
}
class Hr extends Fe {
  _parse(e) {
    if (typeof e.data != "string") {
      const r = this._getOrReturnCtx(e), n = this._def.values;
      return X(r, {
        expected: Ue.joinValues(n),
        received: r.parsedType,
        code: z.invalid_type
      }), Ce;
    }
    if (this._cache || (this._cache = new Set(this._def.values)), !this._cache.has(e.data)) {
      const r = this._getOrReturnCtx(e), n = this._def.values;
      return X(r, {
        received: r.data,
        code: z.invalid_enum_value,
        options: n
      }), Ce;
    }
    return Ht(e.data);
  }
  get options() {
    return this._def.values;
  }
  get enum() {
    const e = {};
    for (const r of this._def.values)
      e[r] = r;
    return e;
  }
  get Values() {
    const e = {};
    for (const r of this._def.values)
      e[r] = r;
    return e;
  }
  get Enum() {
    const e = {};
    for (const r of this._def.values)
      e[r] = r;
    return e;
  }
  extract(e, r = this._def) {
    return Hr.create(e, {
      ...this._def,
      ...r
    });
  }
  exclude(e, r = this._def) {
    return Hr.create(this.options.filter((n) => !e.includes(n)), {
      ...this._def,
      ...r
    });
  }
}
Hr.create = Ys;
class fo extends Fe {
  _parse(e) {
    const r = Ue.getValidEnumValues(this._def.values), n = this._getOrReturnCtx(e);
    if (n.parsedType !== re.string && n.parsedType !== re.number) {
      const o = Ue.objectValues(r);
      return X(n, {
        expected: Ue.joinValues(o),
        received: n.parsedType,
        code: z.invalid_type
      }), Ce;
    }
    if (this._cache || (this._cache = new Set(Ue.getValidEnumValues(this._def.values))), !this._cache.has(e.data)) {
      const o = Ue.objectValues(r);
      return X(n, {
        received: n.data,
        code: z.invalid_enum_value,
        options: o
      }), Ce;
    }
    return Ht(e.data);
  }
  get enum() {
    return this._def.values;
  }
}
fo.create = (t, e) => new fo({
  values: t,
  typeName: _e.ZodNativeEnum,
  ...Be(e)
});
class ca extends Fe {
  unwrap() {
    return this._def.type;
  }
  _parse(e) {
    const { ctx: r } = this._processInputParams(e);
    if (r.parsedType !== re.promise && r.common.async === !1)
      return X(r, {
        code: z.invalid_type,
        expected: re.promise,
        received: r.parsedType
      }), Ce;
    const n = r.parsedType === re.promise ? r.data : Promise.resolve(r.data);
    return Ht(n.then((o) => this._def.type.parseAsync(o, {
      path: r.path,
      errorMap: r.common.contextualErrorMap
    })));
  }
}
ca.create = (t, e) => new ca({
  type: t,
  typeName: _e.ZodPromise,
  ...Be(e)
});
class Or extends Fe {
  innerType() {
    return this._def.schema;
  }
  sourceType() {
    return this._def.schema._def.typeName === _e.ZodEffects ? this._def.schema.sourceType() : this._def.schema;
  }
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e), o = this._def.effect || null, s = {
      addIssue: (d) => {
        X(n, d), d.fatal ? r.abort() : r.dirty();
      },
      get path() {
        return n.path;
      }
    };
    if (s.addIssue = s.addIssue.bind(s), o.type === "preprocess") {
      const d = o.transform(n.data, s);
      if (n.common.async)
        return Promise.resolve(d).then(async (l) => {
          if (r.value === "aborted")
            return Ce;
          const f = await this._def.schema._parseAsync({
            data: l,
            path: n.path,
            parent: n
          });
          return f.status === "aborted" ? Ce : f.status === "dirty" || r.value === "dirty" ? Cn(f.value) : f;
        });
      {
        if (r.value === "aborted")
          return Ce;
        const l = this._def.schema._parseSync({
          data: d,
          path: n.path,
          parent: n
        });
        return l.status === "aborted" ? Ce : l.status === "dirty" || r.value === "dirty" ? Cn(l.value) : l;
      }
    }
    if (o.type === "refinement") {
      const d = (l) => {
        const f = o.refinement(l, s);
        if (n.common.async)
          return Promise.resolve(f);
        if (f instanceof Promise)
          throw new Error("Async refinement encountered during synchronous parse operation. Use .parseAsync instead.");
        return l;
      };
      if (n.common.async === !1) {
        const l = this._def.schema._parseSync({
          data: n.data,
          path: n.path,
          parent: n
        });
        return l.status === "aborted" ? Ce : (l.status === "dirty" && r.dirty(), d(l.value), { status: r.value, value: l.value });
      } else
        return this._def.schema._parseAsync({ data: n.data, path: n.path, parent: n }).then((l) => l.status === "aborted" ? Ce : (l.status === "dirty" && r.dirty(), d(l.value).then(() => ({ status: r.value, value: l.value }))));
    }
    if (o.type === "transform")
      if (n.common.async === !1) {
        const d = this._def.schema._parseSync({
          data: n.data,
          path: n.path,
          parent: n
        });
        if (!ln(d))
          return Ce;
        const l = o.transform(d.value, s);
        if (l instanceof Promise)
          throw new Error("Asynchronous transform encountered during synchronous parse operation. Use .parseAsync instead.");
        return { status: r.value, value: l };
      } else
        return this._def.schema._parseAsync({ data: n.data, path: n.path, parent: n }).then((d) => ln(d) ? Promise.resolve(o.transform(d.value, s)).then((l) => ({
          status: r.value,
          value: l
        })) : Ce);
    Ue.assertNever(o);
  }
}
Or.create = (t, e, r) => new Or({
  schema: t,
  typeName: _e.ZodEffects,
  effect: e,
  ...Be(r)
});
Or.createWithPreprocess = (t, e, r) => new Or({
  schema: e,
  effect: { type: "preprocess", transform: t },
  typeName: _e.ZodEffects,
  ...Be(r)
});
class br extends Fe {
  _parse(e) {
    return this._getType(e) === re.undefined ? Ht(void 0) : this._def.innerType._parse(e);
  }
  unwrap() {
    return this._def.innerType;
  }
}
br.create = (t, e) => new br({
  innerType: t,
  typeName: _e.ZodOptional,
  ...Be(e)
});
class Wr extends Fe {
  _parse(e) {
    return this._getType(e) === re.null ? Ht(null) : this._def.innerType._parse(e);
  }
  unwrap() {
    return this._def.innerType;
  }
}
Wr.create = (t, e) => new Wr({
  innerType: t,
  typeName: _e.ZodNullable,
  ...Be(e)
});
class ua extends Fe {
  _parse(e) {
    const { ctx: r } = this._processInputParams(e);
    let n = r.data;
    return r.parsedType === re.undefined && (n = this._def.defaultValue()), this._def.innerType._parse({
      data: n,
      path: r.path,
      parent: r
    });
  }
  removeDefault() {
    return this._def.innerType;
  }
}
ua.create = (t, e) => new ua({
  innerType: t,
  typeName: _e.ZodDefault,
  defaultValue: typeof e.default == "function" ? e.default : () => e.default,
  ...Be(e)
});
class fa extends Fe {
  _parse(e) {
    const { ctx: r } = this._processInputParams(e), n = {
      ...r,
      common: {
        ...r.common,
        issues: []
      }
    }, o = this._def.innerType._parse({
      data: n.data,
      path: n.path,
      parent: {
        ...n
      }
    });
    return na(o) ? o.then((s) => ({
      status: "valid",
      value: s.status === "valid" ? s.value : this._def.catchValue({
        get error() {
          return new wr(n.common.issues);
        },
        input: n.data
      })
    })) : {
      status: "valid",
      value: o.status === "valid" ? o.value : this._def.catchValue({
        get error() {
          return new wr(n.common.issues);
        },
        input: n.data
      })
    };
  }
  removeCatch() {
    return this._def.innerType;
  }
}
fa.create = (t, e) => new fa({
  innerType: t,
  typeName: _e.ZodCatch,
  catchValue: typeof e.catch == "function" ? e.catch : () => e.catch,
  ...Be(e)
});
class Hi extends Fe {
  _parse(e) {
    if (this._getType(e) !== re.nan) {
      const n = this._getOrReturnCtx(e);
      return X(n, {
        code: z.invalid_type,
        expected: re.nan,
        received: n.parsedType
      }), Ce;
    }
    return { status: "valid", value: e.data };
  }
}
Hi.create = (t) => new Hi({
  typeName: _e.ZodNaN,
  ...Be(t)
});
class Ks extends Fe {
  _parse(e) {
    const { ctx: r } = this._processInputParams(e), n = r.data;
    return this._def.type._parse({
      data: n,
      path: r.path,
      parent: r
    });
  }
  unwrap() {
    return this._def.type;
  }
}
class Fo extends Fe {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.common.async)
      return (async () => {
        const s = await this._def.in._parseAsync({
          data: n.data,
          path: n.path,
          parent: n
        });
        return s.status === "aborted" ? Ce : s.status === "dirty" ? (r.dirty(), Cn(s.value)) : this._def.out._parseAsync({
          data: s.value,
          path: n.path,
          parent: n
        });
      })();
    {
      const o = this._def.in._parseSync({
        data: n.data,
        path: n.path,
        parent: n
      });
      return o.status === "aborted" ? Ce : o.status === "dirty" ? (r.dirty(), {
        status: "dirty",
        value: o.value
      }) : this._def.out._parseSync({
        data: o.value,
        path: n.path,
        parent: n
      });
    }
  }
  static create(e, r) {
    return new Fo({
      in: e,
      out: r,
      typeName: _e.ZodPipeline
    });
  }
}
class ma extends Fe {
  _parse(e) {
    const r = this._def.innerType._parse(e), n = (o) => (ln(o) && (o.value = Object.freeze(o.value)), o);
    return na(r) ? r.then((o) => n(o)) : n(r);
  }
  unwrap() {
    return this._def.innerType;
  }
}
ma.create = (t, e) => new ma({
  innerType: t,
  typeName: _e.ZodReadonly,
  ...Be(e)
});
var _e;
(function(t) {
  t.ZodString = "ZodString", t.ZodNumber = "ZodNumber", t.ZodNaN = "ZodNaN", t.ZodBigInt = "ZodBigInt", t.ZodBoolean = "ZodBoolean", t.ZodDate = "ZodDate", t.ZodSymbol = "ZodSymbol", t.ZodUndefined = "ZodUndefined", t.ZodNull = "ZodNull", t.ZodAny = "ZodAny", t.ZodUnknown = "ZodUnknown", t.ZodNever = "ZodNever", t.ZodVoid = "ZodVoid", t.ZodArray = "ZodArray", t.ZodObject = "ZodObject", t.ZodUnion = "ZodUnion", t.ZodDiscriminatedUnion = "ZodDiscriminatedUnion", t.ZodIntersection = "ZodIntersection", t.ZodTuple = "ZodTuple", t.ZodRecord = "ZodRecord", t.ZodMap = "ZodMap", t.ZodSet = "ZodSet", t.ZodFunction = "ZodFunction", t.ZodLazy = "ZodLazy", t.ZodLiteral = "ZodLiteral", t.ZodEnum = "ZodEnum", t.ZodEffects = "ZodEffects", t.ZodNativeEnum = "ZodNativeEnum", t.ZodOptional = "ZodOptional", t.ZodNullable = "ZodNullable", t.ZodDefault = "ZodDefault", t.ZodCatch = "ZodCatch", t.ZodPromise = "ZodPromise", t.ZodBranded = "ZodBranded", t.ZodPipeline = "ZodPipeline", t.ZodReadonly = "ZodReadonly";
})(_e || (_e = {}));
const c = vr.create, dt = cn.create, Pe = so.create;
Ir.create;
const me = ir.create, F = bt.create;
oa.create;
const Js = zo.create;
ia.create;
Vr.create;
const Mc = sa.create, yn = da.create, mt = la.create, ve = Hr.create;
ca.create;
br.create;
Wr.create;
const jc = Or.createWithPreprocess, Bc = 7e5, Rr = c().trim().regex(/^#[0-9a-fA-F]{3,8}$/, "颜色值必须为合法十六进制色码（如 #1a73e8）"), wa = c().trim().max(Bc, "图片体积过大，请上传不超过 512KB 的 PNG/JPG/WebP 图片").refine((t) => {
  if (!t) return !0;
  const e = t.toLowerCase();
  return e.startsWith("javascript:") || e.startsWith("vbscript:") || e.startsWith("data:text/") || e.startsWith("data:image/svg") ? !1 : t.startsWith("/") && !t.startsWith("//") && !t.includes("..") ? /^\/[a-zA-Z0-9._/-]+$/.test(t) : e.startsWith("https://") || e.startsWith("http://") ? !0 : /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(t);
}, "仅支持站内路径、HTTP(S) 图片或 <=512KB 的 PNG/JPEG/WebP Base64 图片"), ka = c().trim().max(500).refine((t) => {
  if (!t) return !0;
  const e = t.toLowerCase();
  return e.startsWith("https://") || e.startsWith("http://") || e.startsWith("mailto:");
}, "链接仅支持 https://、http:// 或 mailto:，禁止 javascript: 等不安全协议"), Qs = ve([
  "radar_dark",
  "official_letter",
  "business_rfq"
]), Dc = F({
  id: c().min(1).max(60),
  type: mt("headline"),
  visible: Pe().default(!0),
  text: c().trim().min(1).max(200),
  subtitle: c().trim().max(240).optional()
}), Lc = F({
  id: c().min(1).max(60),
  type: mt("callout"),
  visible: Pe().default(!0),
  label: c().trim().max(60).optional(),
  text: c().trim().min(1).max(600),
  tone: ve(["info", "accent", "warn"]).default("accent")
}), zc = F({
  id: c().min(1).max(60),
  type: mt("kv_table"),
  visible: Pe().default(!0),
  title: c().trim().max(120).optional(),
  rows: me(
    F({
      key: c().trim().min(1).max(80),
      value: c().trim().min(1).max(400)
    })
  ).min(1).max(16)
}), Fc = F({
  id: c().min(1).max(60),
  type: mt("paragraph"),
  visible: Pe().default(!0),
  text: c().trim().min(1).max(2e3)
}), Uc = F({
  id: c().min(1).max(60),
  type: mt("numbered_section"),
  visible: Pe().default(!0),
  title: c().trim().min(1).max(120),
  items: me(c().trim().min(1).max(400)).min(1).max(12)
}), Vc = F({
  id: c().min(1).max(60),
  type: mt("cta_button"),
  visible: Pe().default(!0),
  label: c().trim().min(1).max(60),
  url: ka
}), Hc = F({
  id: c().min(1).max(60),
  type: mt("bot_card_footer"),
  visible: Pe().default(!0),
  botName: c().trim().max(80).optional(),
  botRole: c().trim().max(100).optional(),
  mailbox: c().trim().max(160).optional(),
  verifyPhone: c().trim().max(60).optional(),
  disclaimer: c().trim().max(300).optional()
}), Wc = Js("type", [
  Dc,
  Lc,
  zc,
  Fc,
  Uc,
  Vc,
  Hc
]), jn = F({
  preset: Qs,
  themeMode: ve(["light", "dark"]).default("light"),
  primaryColor: Rr,
  accentColor: Rr,
  accentBarColors: me(Rr).max(6).optional(),
  brandTitle: c().trim().min(1).max(80),
  brandSubtitle: c().trim().max(120).optional(),
  logoUrl: wa.optional(),
  blocks: me(Wc).min(1).max(20)
}).strict();
function Ft(t) {
  return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function ct(t, e) {
  return t;
}
function Nt(t, e) {
  return Ft(ct(t)).replace(/\r?\n/g, "<br />");
}
function qc(t) {
  if (!t || !t.trim()) return null;
  const e = t.trim(), r = e.toLowerCase();
  if (!(r.startsWith("https://") || r.startsWith("http://") || /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(e))) return null;
  const o = wa.safeParse(e);
  return o.success ? Ft(o.data) : null;
}
function Zc(t) {
  const e = t.replace(/^[\s【\[「『(（]+/, "").trim();
  return Array.from(e)[0] || "企";
}
function Gc(t) {
  if (!t || !t.trim()) return null;
  const e = ka.safeParse(t.trim());
  return !e.success || !e.data ? null : Ft(e.data);
}
function ed(t, e) {
  const r = jn.parse(t), n = r.themeMode === "dark", o = n ? "#0b1220" : "#f1f5f9", s = n ? "#111827" : "#ffffff", d = n ? "#1f2937" : "#e2e8f0", l = n ? "#f8fafc" : "#0f172a", f = n ? "#cbd5e1" : "#475569", u = n ? "#1e293b" : "#f8fafc", h = r.preset === "radar_dark" ? "#0f172a" : r.preset === "business_rfq" ? r.primaryColor : n ? "#0f172a" : "#ffffff", b = r.preset === "official_letter" && !n ? "#0f172a" : "#ffffff", m = r.preset === "official_letter" && !n ? "#64748b" : "#cbd5e1", C = qc(r.logoUrl), p = ct(r.brandTitle), v = Zc(p), k = r.preset === "official_letter" && !n ? r.primaryColor : r.accentColor, T = r.preset === "official_letter" && !n ? r.primaryColor : "rgba(255,255,255,0.22)", $ = r.accentBarColors && r.accentBarColors.length > 0 ? r.accentBarColors : [r.primaryColor, r.accentColor], M = Math.floor(100 / $.length), j = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;"><tr>${$.map(
    (S) => `<td width="${M}%" height="4" style="height:4px;line-height:4px;font-size:0;background-color:${Ft(S)};">&nbsp;</td>`
  ).join("")}</tr></table>`, _ = r.blocks.filter((S) => S.visible).map((S) => {
    switch (S.type) {
      case "headline":
        return `<div style="margin:0 0 16px 0;">
            <h1 style="margin:0;font-size:20px;line-height:1.35;font-weight:700;color:${l};">${Nt(S.text)}</h1>
            ${S.subtitle ? `<p style="margin:6px 0 0 0;font-size:13px;line-height:1.5;color:${f};">${Nt(S.subtitle)}</p>` : ""}
          </div>`;
      case "callout": {
        const A = S.tone === "warn" ? "#f59e0b" : S.tone === "info" ? r.primaryColor : r.accentColor, D = S.tone === "warn" ? n ? "#2a1f0b" : "#fffbeb" : n ? "#172033" : "#f0f7ff";
        return `<div style="margin:0 0 16px 0;padding:12px 14px;border-left:4px solid ${Ft(A)};background-color:${D};border-radius:8px;">
            ${S.label ? `<div style="font-size:11px;font-weight:700;letter-spacing:0.04em;color:${Ft(A)};margin-bottom:4px;">${Nt(S.label)}</div>` : ""}
            <div style="font-size:13.5px;line-height:1.6;color:${l};">${Nt(S.text)}</div>
          </div>`;
      }
      case "kv_table":
        return `<div style="margin:0 0 18px 0;">
            ${S.title ? `<div style="font-size:12px;font-weight:700;color:${f};margin-bottom:8px;">${Nt(S.title)}</div>` : ""}
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;border:1px solid ${d};border-radius:8px;overflow:hidden;">
              ${S.rows.map(
          (A, D) => `<tr>
                    <td width="34%" style="padding:9px 12px;font-size:12.5px;font-weight:600;color:${f};background-color:${u};border-bottom:${D < S.rows.length - 1 ? `1px solid ${d}` : "none"};vertical-align:top;">${Nt(A.key)}</td>
                    <td width="66%" style="padding:9px 12px;font-size:13px;color:${l};background-color:${s};border-bottom:${D < S.rows.length - 1 ? `1px solid ${d}` : "none"};vertical-align:top;">${Nt(A.value)}</td>
                  </tr>`
        ).join("")}
            </table>
          </div>`;
      case "paragraph":
        return `<p style="margin:0 0 14px 0;font-size:13.5px;line-height:1.7;color:${l};">${Nt(S.text)}</p>`;
      case "numbered_section":
        return `<div style="margin:0 0 16px 0;padding:12px 14px;background-color:${u};border:1px solid ${d};border-radius:10px;">
            <div style="font-size:13px;font-weight:700;color:${l};margin-bottom:8px;">${Nt(S.title)}</div>
            <ol style="margin:0;padding-left:20px;font-size:13px;line-height:1.65;color:${f};">
              ${S.items.map((A) => `<li style="margin-bottom:4px;">${Nt(A)}</li>`).join("")}
            </ol>
          </div>`;
      case "cta_button": {
        const A = Gc(ct(S.url));
        return A ? `<div style="margin:18px 0;">
            <a href="${A}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:10px 20px;border-radius:8px;background-color:${Ft(r.primaryColor)};color:#ffffff;font-size:13px;font-weight:700;text-decoration:none;">${Nt(S.label)}</a>
          </div>` : "";
      }
      case "bot_card_footer":
        return `<div style="margin-top:20px;padding-top:14px;border-top:1px dashed ${d};font-size:12px;line-height:1.6;color:${f};">
            <div style="font-weight:700;color:${l};">${Nt(S.botName || r.brandTitle)}${S.botRole ? ` · ${Nt(S.botRole)}` : ""}</div>
            ${S.mailbox ? `<div>独立邮箱：${Nt(S.mailbox)}</div>` : ""}
            ${S.verifyPhone ? `<div>独立核验总机：${Nt(S.verifyPhone)}</div>` : ""}
            <div style="margin-top:4px;font-size:11px;opacity:0.85;">${Nt(S.disclaimer || "企业自述，未经第三方机构核验。涉及价格确认或合同承诺请通过官网总机独立复核。")}</div>
          </div>`;
    }
  }).join(`
`);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${Ft(ct(r.brandTitle))}</title>
</head>
<body style="margin:0;padding:20px 12px;background-color:${o};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:640px;border-collapse:collapse;background-color:${s};border:1px solid ${d};border-radius:14px;overflow:hidden;">
          <tr>
            <td style="padding:18px 24px;background-color:${Ft(h)};">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">
                <tr>
                  ${C ? `<td width="44" style="vertical-align:middle;padding-right:12px;"><img src="${C}" alt="" width="36" height="36" style="display:block;width:36px;height:36px;border-radius:8px;object-fit:contain;" /></td>` : `<td width="44" style="vertical-align:middle;padding-right:12px;"><div style="width:36px;height:36px;border-radius:9px;background-color:${Ft(k)};border:1px solid ${Ft(T)};color:#ffffff;font-size:16px;font-weight:800;line-height:34px;text-align:center;box-sizing:border-box;">${Ft(v)}</div></td>`}
                  <td style="vertical-align:middle;">
                    <div style="font-size:16px;font-weight:700;color:${b};line-height:1.3;">${Nt(r.brandTitle)}</div>
                    ${r.brandSubtitle ? `<div style="font-size:12px;color:${m};margin-top:2px;">${Nt(r.brandSubtitle)}</div>` : ""}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:0;">${j}</td>
          </tr>
          <tr>
            <td style="padding:22px 24px;">
              ${_}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
function wn(t, e) {
  const r = jn.parse(t), n = [];
  n.push(`【${ct(r.brandTitle)}】${r.brandSubtitle ? ` · ${ct(r.brandSubtitle)}` : ""}`), n.push("");
  for (const o of r.blocks)
    if (o.visible)
      switch (o.type) {
        case "headline":
          n.push(ct(o.text)), o.subtitle && n.push(ct(o.subtitle)), n.push("");
          break;
        case "callout":
          n.push(
            `${o.label ? `[${ct(o.label)}] ` : ""}${ct(o.text)}`
          ), n.push("");
          break;
        case "kv_table":
          o.title && n.push(`■ ${ct(o.title)}`);
          for (const s of o.rows)
            n.push(`- ${ct(s.key)}：${ct(s.value)}`);
          n.push("");
          break;
        case "paragraph":
          n.push(ct(o.text)), n.push("");
          break;
        case "numbered_section":
          n.push(`■ ${ct(o.title)}`), o.items.forEach((s, d) => {
            n.push(`${d + 1}. ${ct(s)}`);
          }), n.push("");
          break;
        case "cta_button":
          n.push(`${ct(o.label)}：${ct(o.url)}`), n.push("");
          break;
        case "bot_card_footer":
          n.push("--"), n.push(
            `${ct(o.botName || r.brandTitle)}${o.botRole ? ` | ${ct(o.botRole)}` : ""}`
          ), o.mailbox && n.push(`独立邮箱：${ct(o.mailbox)}`), o.verifyPhone && n.push(`独立核验总机：${ct(o.verifyPhone)}`), n.push(
            ct(
              o.disclaimer || "企业自述，未经第三方机构核验。"
            )
          );
          break;
      }
  return n.join(`
`).trim();
}
function Xc(t = "TorchLink 炬联 · 业务雷达") {
  return {
    preset: "radar_dark",
    themeMode: "dark",
    primaryColor: "#1a73e8",
    accentColor: "#f97316",
    accentBarColors: ["#3b82f6", "#06b6d4", "#f97316", "#eab308"],
    brandTitle: t,
    brandSubtitle: "项目寻源与供应链关键动态速报",
    blocks: [
      {
        id: "blk_hl_1",
        type: "headline",
        visible: !0,
        text: "500 kW 储能变流器寻源进度与关键指标速报",
        subtitle: "周期：本周寻源快照 · 数据来源：TorchLink 单家隔离采购工作台"
      },
      {
        id: "blk_co_1",
        type: "callout",
        visible: !0,
        label: "核心提示",
        text: "当前已收到 2 家候选供应商修订报价，请在截标截止前完成技术参数与质保条款复核。",
        tone: "accent"
      },
      {
        id: "blk_kv_1",
        type: "kv_table",
        visible: !0,
        title: "项目核心明细",
        rows: [
          { key: "寻源项目编号", value: "RFQ-2026-041" },
          { key: "标的规格", value: "500 kW 储能变流器 × 2 台" },
          { key: "质保与交付要求", value: "整机质保 ≥ 24 个月，交付周期 ≤ 6 周" },
          { key: "合规边界", value: "仅限询价澄清，任何留货/排产承诺须人工与法务双控审核" }
        ]
      },
      {
        id: "blk_p_1",
        type: "paragraph",
        visible: !0,
        text: "烦请贵司核对上述参数要求并在回信中补充型式试验报告与含税报价明细。感谢合作！"
      },
      {
        id: "blk_ft_1",
        type: "bot_card_footer",
        visible: !0,
        botName: "采购助手 Bot",
        botRole: "设备采购寻源协同",
        mailbox: "rfq-01@torchling.com",
        verifyPhone: "021-5500-9000",
        disclaimer: "企业自述，未经第三方机构核验。本邮件不构成采购承诺或签约要约。"
      }
    ]
  };
}
function Yc(t = "TorchLink 炬联 · 官方通知") {
  return {
    preset: "official_letter",
    themeMode: "light",
    primaryColor: "#1a73e8",
    accentColor: "#0ea5e9",
    accentBarColors: ["#1a73e8", "#38bdf8"],
    brandTitle: t,
    brandSubtitle: "正式商务与合规事项书面通知函",
    blocks: [
      {
        id: "blk_hl_1",
        type: "headline",
        visible: !0,
        text: "关于项目采购技术澄清与会议时间安排的正式通知",
        subtitle: "通知编号：TL-NOTICE-2026-01"
      },
      {
        id: "blk_p_1",
        type: "paragraph",
        visible: !0,
        text: `尊敬的合作伙伴您好：

为确保本次技术交流与报价评审高效有序推进，现将相关核对清单与时间节点书面通知如下：`
      },
      {
        id: "blk_ns_1",
        type: "numbered_section",
        visible: !0,
        title: "请贵司确认的事项清单",
        items: [
          "确认最新修订版含税报价单与 24 个月整机质保条款一致；",
          "补充关键元器件品牌清单及第三方型式试验报告复印件；",
          "如原定技术交流时段有冲突，请直接回复本邮件提出备选时段。"
        ]
      },
      {
        id: "blk_cta_1",
        type: "cta_button",
        visible: !0,
        label: "核验发件企业公开名片",
        url: "https://www.torchling.com"
      },
      {
        id: "blk_ft_1",
        type: "bot_card_footer",
        visible: !0,
        botName: "焱盛科技有限公司 · 采购协同中心",
        botRole: "官方通知专递",
        mailbox: "rfq-01@torchling.com",
        verifyPhone: "021-5500-9000",
        disclaimer: "本页信息为企业自述，未经第三方机构核验。重大商务承诺请通过官网总机独立复核。"
      }
    ]
  };
}
function Kc(t = "焱盛科技有限公司") {
  return {
    preset: "business_rfq",
    themeMode: "light",
    primaryColor: "#1e3a8a",
    accentColor: "#ea580c",
    accentBarColors: ["#1e3a8a", "#2563eb", "#ea580c"],
    brandTitle: t,
    brandSubtitle: "商务询价与经办交接专用信纸",
    blocks: [
      {
        id: "blk_hl_1",
        type: "headline",
        visible: !0,
        text: "【询价】500 kW 储能变流器技术参数与含税报价邀请",
        subtitle: "单家隔离发件 · 严格保护贵司商业报价机密"
      },
      {
        id: "blk_kv_1",
        type: "kv_table",
        visible: !0,
        title: "询价核心参数表",
        rows: [
          { key: "设备名称", value: "500 kW 储能变流器（PCS）" },
          { key: "预计采购数量", value: "2 台（首期试点）" },
          { key: "报价要求", value: "含 13% 增值税、交付周期、质保年限及付款条款" },
          { key: "回执截止", value: "请于截标截止前通过原线程回复" }
        ]
      },
      {
        id: "blk_p_1",
        type: "paragraph",
        visible: !0,
        text: `您好：

我司正在开展储能变流器首轮寻源，烦请贵司基于附件技术规范书提供书面报价单。本邮件仅用于商务询价与技术澄清，不构成采购承诺或签约要约，感谢配合。`
      },
      {
        id: "blk_ft_1",
        type: "bot_card_footer",
        visible: !0,
        botName: "采购助手 Bot",
        botRole: "设备采购询价协同",
        mailbox: "rfq-01@torchling.com",
        verifyPhone: "021-5500-9000",
        disclaimer: "企业自述，未经第三方机构核验。授权边界：仅限日常询价与会期协调，无权下单或签约。"
      }
    ]
  };
}
function Vn(t, e) {
  switch (t) {
    case "radar_dark":
      return Xc(e);
    case "official_letter":
      return Yc(e);
    case "business_rfq":
      return Kc(e);
  }
}
const Jc = ve([
  "minimal_white",
  "tech_dark",
  "brand_gradient",
  "classic_split"
]), Qc = ve([
  "name",
  "title",
  "org",
  "mailbox",
  "phone",
  "website",
  "boundary",
  "badge",
  "custom"
]), eu = F({
  id: c().min(1).max(60),
  kind: Qc,
  text: c().trim().max(240),
  x: dt().min(0).max(900),
  y: dt().min(0).max(540),
  fontSize: dt().min(10).max(64),
  fontWeight: ve(["normal", "medium", "semibold", "bold"]),
  color: Rr,
  align: ve(["left", "center", "right"]).default("left"),
  visible: Pe().default(!0)
}), Bn = F({
  width: mt(900).default(900),
  height: mt(540).default(540),
  preset: Jc,
  backgroundColor: Rr,
  backgroundGradientEnd: Rr.optional(),
  accentColor: Rr,
  accentBarColor: Rr.optional(),
  logoUrl: wa.optional(),
  logoX: dt().min(0).max(840).default(56),
  logoY: dt().min(0).max(480).default(44),
  logoSize: dt().min(28).max(120).default(56),
  showQrCode: Pe().default(!0),
  qrTargetUrl: ka.optional(),
  complianceFootnote: c().trim().min(4).max(160),
  elements: me(eu).min(1).max(16)
}).strict();
function Jn(t, e) {
  var l;
  const r = ((l = e.logoUrl) == null ? void 0 : l.trim()) || void 0, n = e.website || "https://www.torchling.com", o = e.mailbox || "rfq-01@torchling.com", s = e.boundarySummary || "授权边界：仅限商务询价与日程协调，无权下单或签约", d = `企业自述，未经第三方核验 · 独立核验总机 ${e.verifyPhone}`;
  return t === "tech_dark" ? {
    width: 900,
    height: 540,
    preset: "tech_dark",
    backgroundColor: "#0f172a",
    backgroundGradientEnd: "#1e293b",
    accentColor: "#f97316",
    accentBarColor: "#38bdf8",
    logoUrl: r,
    logoX: 56,
    logoY: 44,
    logoSize: 56,
    showQrCode: !0,
    qrTargetUrl: n,
    complianceFootnote: d,
    elements: [
      {
        id: "el_org",
        kind: "org",
        text: e.orgName,
        x: 128,
        y: 54,
        fontSize: 22,
        fontWeight: "bold",
        color: "#f8fafc",
        align: "left",
        visible: !0
      },
      {
        id: "el_badge",
        kind: "badge",
        text: "TORCHLINK DIGITAL IDENTITY",
        x: 128,
        y: 86,
        fontSize: 13,
        fontWeight: "semibold",
        color: "#38bdf8",
        align: "left",
        visible: !0
      },
      {
        id: "el_name",
        kind: "name",
        text: e.displayName,
        x: 56,
        y: 176,
        fontSize: 40,
        fontWeight: "bold",
        color: "#ffffff",
        align: "left",
        visible: !0
      },
      {
        id: "el_title",
        kind: "title",
        text: e.roleTitle,
        x: 56,
        y: 230,
        fontSize: 20,
        fontWeight: "medium",
        color: "#fb923c",
        align: "left",
        visible: !0
      },
      {
        id: "el_mailbox",
        kind: "mailbox",
        text: `Email: ${o}`,
        x: 56,
        y: 308,
        fontSize: 17,
        fontWeight: "medium",
        color: "#e2e8f0",
        align: "left",
        visible: !0
      },
      {
        id: "el_phone",
        kind: "phone",
        text: `核验总机: ${e.verifyPhone}`,
        x: 56,
        y: 344,
        fontSize: 17,
        fontWeight: "medium",
        color: "#cbd5e1",
        align: "left",
        visible: !0
      },
      {
        id: "el_website",
        kind: "website",
        text: `官网: ${n}`,
        x: 56,
        y: 380,
        fontSize: 16,
        fontWeight: "normal",
        color: "#94a3b8",
        align: "left",
        visible: !0
      },
      {
        id: "el_boundary",
        kind: "boundary",
        text: s,
        x: 56,
        y: 424,
        fontSize: 14,
        fontWeight: "normal",
        color: "#94a3b8",
        align: "left",
        visible: !0
      }
    ]
  } : t === "brand_gradient" ? {
    width: 900,
    height: 540,
    preset: "brand_gradient",
    backgroundColor: "#1d4ed8",
    backgroundGradientEnd: "#0f172a",
    accentColor: "#fb923c",
    accentBarColor: "#f97316",
    logoUrl: r,
    logoX: 56,
    logoY: 48,
    logoSize: 58,
    showQrCode: !0,
    qrTargetUrl: n,
    complianceFootnote: d,
    elements: [
      {
        id: "el_org",
        kind: "org",
        text: e.orgName,
        x: 130,
        y: 58,
        fontSize: 22,
        fontWeight: "bold",
        color: "#ffffff",
        align: "left",
        visible: !0
      },
      {
        id: "el_badge",
        kind: "badge",
        text: "官方协同电子名片 · 企业自述",
        x: 130,
        y: 90,
        fontSize: 14,
        fontWeight: "medium",
        color: "#bfdbfe",
        align: "left",
        visible: !0
      },
      {
        id: "el_name",
        kind: "name",
        text: e.displayName,
        x: 56,
        y: 178,
        fontSize: 42,
        fontWeight: "bold",
        color: "#ffffff",
        align: "left",
        visible: !0
      },
      {
        id: "el_title",
        kind: "title",
        text: e.roleTitle,
        x: 56,
        y: 234,
        fontSize: 20,
        fontWeight: "semibold",
        color: "#fde68a",
        align: "left",
        visible: !0
      },
      {
        id: "el_mailbox",
        kind: "mailbox",
        text: o,
        x: 56,
        y: 312,
        fontSize: 18,
        fontWeight: "semibold",
        color: "#eff6ff",
        align: "left",
        visible: !0
      },
      {
        id: "el_phone",
        kind: "phone",
        text: `独立核验电话：${e.verifyPhone}`,
        x: 56,
        y: 350,
        fontSize: 16,
        fontWeight: "normal",
        color: "#dbeafe",
        align: "left",
        visible: !0
      },
      {
        id: "el_website",
        kind: "website",
        text: n,
        x: 56,
        y: 384,
        fontSize: 15,
        fontWeight: "normal",
        color: "#93c5fd",
        align: "left",
        visible: !0
      },
      {
        id: "el_boundary",
        kind: "boundary",
        text: s,
        x: 56,
        y: 426,
        fontSize: 14,
        fontWeight: "normal",
        color: "#cbd5e1",
        align: "left",
        visible: !0
      }
    ]
  } : t === "classic_split" ? {
    width: 900,
    height: 540,
    preset: "classic_split",
    backgroundColor: "#ffffff",
    backgroundGradientEnd: "#f8fafc",
    accentColor: "#0f172a",
    accentBarColor: "#1a73e8",
    logoUrl: r,
    logoX: 52,
    logoY: 56,
    logoSize: 64,
    showQrCode: !0,
    qrTargetUrl: n,
    complianceFootnote: d,
    elements: [
      {
        id: "el_org",
        kind: "org",
        text: e.orgName,
        x: 52,
        y: 142,
        fontSize: 20,
        fontWeight: "bold",
        color: "#ffffff",
        align: "left",
        visible: !0
      },
      {
        id: "el_badge",
        kind: "badge",
        text: "TorchLink 炬联身份",
        x: 52,
        y: 176,
        fontSize: 13,
        fontWeight: "medium",
        color: "#93c5fd",
        align: "left",
        visible: !0
      },
      {
        id: "el_name",
        kind: "name",
        text: e.displayName,
        x: 332,
        y: 78,
        fontSize: 38,
        fontWeight: "bold",
        color: "#0f172a",
        align: "left",
        visible: !0
      },
      {
        id: "el_title",
        kind: "title",
        text: e.roleTitle,
        x: 332,
        y: 132,
        fontSize: 19,
        fontWeight: "semibold",
        color: "#1a73e8",
        align: "left",
        visible: !0
      },
      {
        id: "el_mailbox",
        kind: "mailbox",
        text: `邮箱：${o}`,
        x: 332,
        y: 224,
        fontSize: 17,
        fontWeight: "medium",
        color: "#1e293b",
        align: "left",
        visible: !0
      },
      {
        id: "el_phone",
        kind: "phone",
        text: `核验总机：${e.verifyPhone}`,
        x: 332,
        y: 264,
        fontSize: 17,
        fontWeight: "medium",
        color: "#334155",
        align: "left",
        visible: !0
      },
      {
        id: "el_website",
        kind: "website",
        text: `官网：${n}`,
        x: 332,
        y: 304,
        fontSize: 16,
        fontWeight: "normal",
        color: "#475569",
        align: "left",
        visible: !0
      },
      {
        id: "el_boundary",
        kind: "boundary",
        text: s,
        x: 332,
        y: 360,
        fontSize: 14,
        fontWeight: "normal",
        color: "#64748b",
        align: "left",
        visible: !0
      }
    ]
  } : {
    width: 900,
    height: 540,
    preset: "minimal_white",
    backgroundColor: "#ffffff",
    accentColor: "#1a73e8",
    accentBarColor: "#f97316",
    logoUrl: r,
    logoX: 56,
    logoY: 46,
    logoSize: 54,
    showQrCode: !0,
    qrTargetUrl: n,
    complianceFootnote: d,
    elements: [
      {
        id: "el_org",
        kind: "org",
        text: e.orgName,
        x: 126,
        y: 54,
        fontSize: 21,
        fontWeight: "bold",
        color: "#0f172a",
        align: "left",
        visible: !0
      },
      {
        id: "el_badge",
        kind: "badge",
        text: "TorchLink 炬联 · 商务电子名片",
        x: 126,
        y: 84,
        fontSize: 13,
        fontWeight: "medium",
        color: "#64748b",
        align: "left",
        visible: !0
      },
      {
        id: "el_name",
        kind: "name",
        text: e.displayName,
        x: 56,
        y: 174,
        fontSize: 40,
        fontWeight: "bold",
        color: "#0f172a",
        align: "left",
        visible: !0
      },
      {
        id: "el_title",
        kind: "title",
        text: e.roleTitle,
        x: 56,
        y: 228,
        fontSize: 20,
        fontWeight: "semibold",
        color: "#1a73e8",
        align: "left",
        visible: !0
      },
      {
        id: "el_mailbox",
        kind: "mailbox",
        text: `邮箱：${o}`,
        x: 56,
        y: 306,
        fontSize: 17,
        fontWeight: "medium",
        color: "#1e293b",
        align: "left",
        visible: !0
      },
      {
        id: "el_phone",
        kind: "phone",
        text: `独立核验总机：${e.verifyPhone}`,
        x: 56,
        y: 342,
        fontSize: 17,
        fontWeight: "medium",
        color: "#334155",
        align: "left",
        visible: !0
      },
      {
        id: "el_website",
        kind: "website",
        text: `官网：${n}`,
        x: 56,
        y: 378,
        fontSize: 16,
        fontWeight: "normal",
        color: "#475569",
        align: "left",
        visible: !0
      },
      {
        id: "el_boundary",
        kind: "boundary",
        text: s,
        x: 56,
        y: 422,
        fontSize: 14,
        fontWeight: "normal",
        color: "#64748b",
        align: "left",
        visible: !0
      }
    ]
  };
}
class Pr extends Error {
  constructor(r, n, o, s) {
    super(n);
    Er(this, "code");
    Er(this, "status");
    Er(this, "details");
    this.name = "TorchLinkHttpError", this.code = r, this.status = o, this.details = s;
  }
}
const Dn = ve(["E0", "E1", "E2", "E3", "E4"]);
function mo(t) {
  return t === "E3" || t === "E4";
}
const td = ve([
  "synced",
  "syncing",
  "lagging",
  "stale",
  "error"
]), tu = ve(["INBOX", "Sent", "Drafts", "Junk"]), ru = F({
  directory: tu,
  label: c(),
  state: td,
  lastSyncedAt: c(),
  uidvalidity: dt().int().nonnegative(),
  lagMinutes: dt().optional(),
  detail: c()
}), nu = F({
  mailboxId: c(),
  mailboxAddress: c(),
  overallState: td,
  summaryText: c(),
  lastSyncedAt: c(),
  directories: me(ru)
}), au = ve([
  "draft",
  "pending_approval",
  "submitting",
  "accepted_by_provider",
  "in_flight_unknown",
  "reconciled_not_sent",
  "blocked_high_risk"
]), po = "正在核对，请勿重发；本系统不会自动重发，但不承诺外部服务商/收件方只投递一次", ou = ve([
  "revoked_confirmed",
  "pending_verification",
  "retry_scheduled",
  "failed_manual_required",
  "not_applicable"
]), iu = ve([
  "app_password",
  "oauth_token_consent",
  "active_session",
  "forwarding_filter_rule",
  "caldav_token",
  "mailbox_human_usability"
]);
function su(t) {
  switch (t) {
    case "revoked_confirmed":
      return "已确认撤销";
    case "pending_verification":
      return "待核对回执";
    case "retry_scheduled":
      return "正在重试撤销";
    case "failed_manual_required":
      return "需人工在服务商后台撤销";
    case "not_applicable":
      return "未开通此通道";
  }
}
function Sn(t) {
  return t === "pending_verification" || t === "retry_scheduled" || t === "failed_manual_required";
}
const du = c().trim().min(6, "请填写 ARSP 正式颁发的国家智能体身份编码").refine(
  (t) => !t.startsWith("1.2.156.3088") && !t.includes("1.2.156.3088"),
  "非正式试验段（1.2.156.3088）不可填入正式身份码槽位，请移步下方开源 ACPs 沙箱区校验"
).refine(
  (t) => /^[A-Za-z0-9.:/_-]{6,128}$/.test(t),
  "身份编码仅允许包含标准字符（字母、数字及 . : / _ -）"
), lu = F({
  aicCode: du,
  arspIssuer: c().trim().min(2, "请填写正式颁发机构（ARSP）名称"),
  arspCredentialRef: c().trim().min(6, "请填写 ARSP 正式颁发凭证编号或核验凭据")
}), cu = F({
  providerName: c(),
  webmailUrl: c().url(),
  adminConsoleUrl: c().url(),
  emergencySteps: me(c()),
  cachedAt: c(),
  note: c()
}), uu = F({
  status: ve(["healthy", "degraded", "offline"]),
  lastHeartbeatAt: c(),
  latencyMs: dt().optional(),
  offlineMessage: c().optional(),
  escapeCard: cu
}), rd = F({
  userId: c(),
  principal_id: c(),
  tenant_id: c(),
  roles: me(c()),
  authorized_project_ids: me(c()),
  auth_mode: ve(["httponly_cookie", "mock_session", "host_assertion"]),
  active_bot_epoch: dt().int().positive(),
  name: c(),
  title: c(),
  orgName: c(),
  mailboxId: c(),
  mailboxAddress: c(),
  avatarText: c(),
  role: ve(["operator", "manager"])
}), Na = F({
  id: c(),
  name: c(),
  sizeLabel: c(),
  sha256: c(),
  contentType: c()
}), nd = F({
  atSendTime: c(),
  currentStatus: c(),
  coverageGap: c(),
  inboundDomainCheck: F({
    level: Dn,
    spf: ve(["pass", "fail", "none"]),
    dkim: ve(["pass", "fail", "none"]),
    dmarc: ve(["pass", "fail", "none"]),
    summary: c()
  })
}), fu = F({
  id: c(),
  outgoing: Pe(),
  senderDisplay: c(),
  senderEmail: c(),
  senderBotId: c().optional(),
  rfcMessageId: c().optional(),
  timeLabel: c(),
  sentAtIso: c(),
  bodyText: c(),
  bodyHtml: c().optional(),
  hasRemoteImages: Pe().optional(),
  attachments: me(Na),
  securitySnapshot: nd.optional()
}), Uo = F({
  actionId: c(),
  approvalId: c().optional(),
  threadId: c().optional(),
  recipient: c(),
  subject: c(),
  senderDisplay: c(),
  senderMode: ve(["human", "bot"]),
  botId: c().optional(),
  state: au,
  idempotencyKey: c(),
  createdAt: c(),
  statusDetail: c(),
  requiresNewApprovalOnNotSent: Pe().optional()
}), an = F({
  id: c(),
  folder: ve(["inbox", "sent", "drafts", "archived"]),
  unread: Pe(),
  pending: Pe(),
  starred: Pe(),
  labels: me(F({ id: c(), name: c(), color: c() })),
  fromName: c(),
  fromEmail: c(),
  participants: me(c()),
  timeLabel: c(),
  subject: c(),
  snippet: c(),
  verificationLevel: Dn,
  verifyLabel: c(),
  botHandling: Pe(),
  botId: c().optional(),
  botName: c().optional(),
  botQueuedAutoReplies: dt().int().nonnegative(),
  humanTakenOver: Pe(),
  takenOverBy: c().optional(),
  takenOverAt: c().optional(),
  botDraftReady: F({
    draftId: c(),
    botName: c(),
    body: c(),
    subject: c(),
    to: c(),
    approvedToSend: Pe()
  }).optional(),
  highRiskPause: F({
    triggeredPhrase: c(),
    friendlyNotice: c(),
    routedTo: me(c()),
    originalQuote: c(),
    managerApproved: Pe(),
    legalApproved: Pe()
  }).optional(),
  pendingSendAction: Uo.optional(),
  noticeType: ve(["none", "blue", "warn"]),
  noticeText: c(),
  messages: me(fu),
  securityDetails: nd,
  /** V2.2: Pure internal Bot-forward thread metadata (zero external recipients, max 3 hops) */
  internalForwardMeta: F({
    isInternalOnly: mt(!0),
    sourceThreadId: c(),
    targetBotId: c(),
    targetBotName: c(),
    targetBotMailbox: c(),
    hopCount: dt().int().positive(),
    maxHops: mt(3),
    visitedBotIds: me(c()),
    externalRecipientsStripped: mt(!0)
  }).optional()
}), mu = F({
  subject: c(),
  body: c(),
  attachments: me(Na),
  customized: Pe(),
  subjectCustomized: Pe().default(!1),
  bodyCustomized: Pe().default(!1),
  attachmentsCustomized: Pe().default(!1),
  systemChecked: Pe(),
  humanConfirmed: Pe(),
  needsRecheck: Pe()
}), Wi = F({
  id: c(),
  mode: ve(["new", "reply", "reply_all", "forward"]),
  threadId: c().optional(),
  senderMode: ve(["human", "bot"]),
  botId: c().optional(),
  to: c(),
  cc: c().optional(),
  subject: c(),
  body: c(),
  quotedText: c().optional(),
  attachments: me(Na),
  updatedAt: c(),
  botOriginated: Pe().optional(),
  approvedByHuman: Pe().optional(),
  perVendorOverrides: Mc(c(), mu).optional()
}), pu = F({
  mailboxAddress: c(),
  senderMode: ve(["human", "bot"]),
  botId: c().nullable(),
  fencingEpoch: dt().int().positive(),
  recipientEmail: c(),
  cc: me(c()),
  subject: c(),
  bodyDigest: c(),
  attachmentsDigest: c(),
  quotedDigest: c(),
  isolatedThreadScope: c()
}), ad = F({
  actionId: c(),
  approvalId: c(),
  bindingDigest: c(),
  fencingEpoch: dt().int().positive(),
  expiresAt: c(),
  recipientEmail: c(),
  bindingSnapshot: pu
}), hu = F({
  recipientEmail: c(),
  vendorName: c(),
  subject: c(),
  body: c(),
  quotedText: c().optional(),
  attachments: me(Na),
  isolatedThreadTitle: c(),
  highRiskMatch: F({
    phrase: c(),
    reason: c()
  }).optional(),
  systemChecked: Pe(),
  approvalFreeze: ad.optional()
}), vu = F({
  canSendImmediately: Pe(),
  isCrossVendorRfq: Pe(),
  crossVendorBanner: c().optional(),
  isolatedPreviews: me(hu),
  /** 向后兼容单封主冻结凭据（多封时每封各自携带 isolatedPreviews[i].approvalFreeze） */
  primaryFreeze: ad.optional(),
  blockedReason: c().optional(),
  highRiskDualApproval: F({
    phrase: c(),
    friendlyMessage: c(),
    originalQuote: c(),
    routedTo: me(c()),
    cannotAutoRelease: mt(!0)
  }).optional(),
  botNotApprovedError: c().optional()
}), bu = F({
  approval_id: c().min(1),
  expected_binding_digest: c().min(1),
  idempotency_key: c().min(1),
  fencing_epoch: dt().int().positive().optional()
}), gu = F({
  actions: me(Uo),
  createdThreads: me(an),
  blocked: Pe(),
  message: c()
}), xu = F({
  action: Uo,
  oldApprovalTokenVoided: Pe(),
  requiresNewApproval: Pe(),
  message: c()
}), qi = ve([
  "NEEDS-ACTION",
  "ACCEPTED",
  "DECLINED",
  "TENTATIVE",
  "CANCELLED"
]), yu = F({
  id: c(),
  layer: ve(["work", "bot"]),
  title: c(),
  date: c(),
  startTime: c(),
  endTime: c(),
  timezone: c(),
  status: ve([
    "confirmed",
    "reschedule_requested",
    "proposed_pending",
    "declined",
    "cancelled",
    "paused_for_review"
  ]),
  imip_partstat: qi,
  confirmed_status: ve(["confirmed", "unconfirmed", "declined", "cancelled"]),
  statusLabel: c(),
  attendeeEmail: c().optional(),
  attendeeName: c().optional(),
  detail: c(),
  canSendEmail: Pe(),
  originalEventId: c().optional(),
  previousStatus: ve([
    "confirmed",
    "reschedule_requested",
    "proposed_pending",
    "declined",
    "cancelled",
    "paused_for_review"
  ]).optional(),
  previousStatusLabel: c().optional(),
  previousImipPartstat: qi.optional(),
  previousConfirmedStatus: ve(["confirmed", "unconfirmed", "declined", "cancelled"]).optional(),
  lastEmailNotification: F({
    to: c(),
    subject: c(),
    timeSummary: c(),
    sentAt: c()
  }).optional(),
  /** V2.2: Human-leading-multi-Bot calendar ownership */
  ownerType: ve(["human", "bot"]).optional(),
  ownerBotId: c().optional(),
  ownerBotName: c().optional()
}), wu = F({
  id: c(),
  layer: mt("private"),
  date: c(),
  startTime: c(),
  endTime: c(),
  timezone: c(),
  busyStatus: ve(["BUSY", "TENTATIVE", "OOO"]),
  source: ve(["freebusy_only", "stripped_on_ingest"])
}).strict(), od = Js("layer", [
  yu,
  wu
]);
function nr(t) {
  return t.layer === "private";
}
const id = F({
  id: c(),
  title: c(),
  date: c(),
  time: c(),
  timezone: c(),
  sourceLabel: c(),
  source_system: c(),
  writable: mt(!1),
  immutable: mt(!0)
}), ku = ve(["authorized", "revoked"]), Zi = F({
  weekStart: c(),
  weekEnd: c(),
  timezone: c(),
  privateAuthState: ku,
  privateCalendarSyncWarning: c().optional(),
  events: me(od),
  readOnlyDeadlines: me(id)
});
function ho(t) {
  if (!t || !t.trim()) return { valid: !0, email: void 0 };
  const e = t.trim();
  if (/[,;，；\s]/.test(e))
    return {
      valid: !1,
      error: "单家隔离邀约每次仅可填写 1 个受邀邮箱，禁止在单场会议中混入多家供应商地址"
    };
  const r = e.split("@");
  return r.length !== 2 || !r[0] || !r[1].includes(".") ? { valid: !1, error: "请输入有效的单个受邀邮箱地址" } : { valid: !0, email: e };
}
const Nu = F({
  events: me(od),
  deadlines: me(id),
  deadlineConflictWarning: c().optional(),
  emailNotification: F({
    to: c(),
    subject: c(),
    timeSummary: c(),
    sentAt: c()
  }).optional()
}), Cu = F({
  date: c(),
  dayLabel: c(),
  startTime: c(),
  endTime: c(),
  availability: ve(["available", "unavailable", "proposed", "unknown"]),
  displayText: c()
}), _u = F({
  contactId: c().optional(),
  inviteeEmail: c(),
  inviteeName: c(),
  timezone: c(),
  privateAuthRevoked: Pe(),
  privacySummary: c(),
  slots: me(Cu)
}), Su = F({
  id: c(),
  email: c(),
  status: ve(["primary", "historical", "pending_review"]),
  effectiveFrom: c(),
  effectiveUntil: c().optional(),
  verifiedByReview: Pe(),
  note: c().optional()
}), Va = F({
  id: c(),
  group: ve(["vendor", "internal_bot", "bot"]),
  kind: ve(["person", "organization", "internal_bot", "external_bot"]),
  name: c(),
  org: c(),
  roleLabel: c().optional(),
  internalBotId: c().optional(),
  identifiers: me(Su),
  independentVerificationPhone: F({
    number: c(),
    source: c(),
    verifiedAt: c().optional()
  }).optional(),
  regularPhones: me(c()),
  verificationLevel: Dn,
  verifyLabel: c(),
  verifyEvidence: me(c()),
  tags: me(c()),
  note: c(),
  sameNamePeerIds: me(c()).optional()
}), sd = F({
  channelId: c(),
  channelType: iu,
  channelName: c(),
  state: ou,
  updatedAt: c(),
  authorizationEndedAt: c(),
  internalBlockedAt: c(),
  submittedAt: c().nullable(),
  providerAcceptedAt: c().nullable(),
  providerReceiptAt: c().nullable(),
  detail: c()
}), Tu = F({
  packageId: c(),
  createdAt: c(),
  lastCompleteSyncAt: c(),
  revokedBotId: c(),
  revokedBotName: c(),
  mailbox: c(),
  manifestSha256: c(),
  encryptedSections: me(ve(["ops", "sensitive"])),
  quorumPolicy: c(),
  encryptedPackageDownloadUrl: c(),
  signatureFingerprint: c(),
  pendingThreadsCount: dt().int().nonnegative(),
  pendingDraftsCount: dt().int().nonnegative(),
  unknownSendActionsCount: dt().int().nonnegative(),
  offlineCliCommand: c()
}), vo = F({
  handoverId: c(),
  botId: c(),
  botName: c(),
  stoppedAt: c(),
  mailboxRemainsHumanUsable: mt(!0),
  successorType: ve(["none", "human", "new_bot"]),
  successorName: c().optional(),
  acceptanceStatus: ve(["not_assigned", "pending_acceptance", "accepted"]),
  acceptedAt: c().optional(),
  pendingReplies: me(c()),
  pendingDrafts: me(c()),
  unknownSends: me(c()),
  revocations: me(sd),
  packageMetadata: Tu
});
function Gi(t) {
  if (typeof t != "string") return;
  const e = t.trim();
  return e.length > 0 ? e : void 0;
}
const dd = jc(
  (t) => {
    if (t != null) {
      if (typeof t == "string") {
        const e = t.trim();
        return e.length === 0 ? void 0 : e;
      }
      return t;
    }
  },
  c().min(1, "externalBotId 长度至少 1 个字符").max(128, "externalBotId 长度最多 128 个字符").optional()
).optional(), zr = F({
  id: c(),
  externalBotId: dd,
  name: c(),
  status: ve(["pending_approval", "active", "revoking", "revoked"]),
  internalId: c(),
  org: c(),
  role: c(),
  mailbox: c(),
  approver: c(),
  since: c(),
  revokedAt: c().optional(),
  nationalAicSlot: F({
    status: ve(["unassigned", "bound"]),
    code: c().optional(),
    arspIssuer: c().optional(),
    arspCredentialRef: c().optional(),
    note: c()
  }),
  acpsSandbox: F({
    identifier: c().optional(),
    formatValid: Pe(),
    crc16Hex: c().optional(),
    note: c()
  }),
  e2PublicCard: F({
    publisherDomain: c(),
    verificationLevel: Dn,
    selfAssertedNote: c(),
    successorBotId: c().optional(),
    successorBotName: c().optional(),
    knownRevocationHistory: me(c())
  }),
  allowed: me(c()),
  forbidden: me(c()),
  changes: me(c()),
  handover: vo.optional(),
  // V2.1 extensions (backward-compatible optional fields)
  businessCard: yn(() => Mu).optional(),
  torchlingBinding: yn(() => Bu).optional(),
  nationalAicSlots: yn(() => Du).optional(),
  // V2.2 extension: standard X.509 / SSL public certificate metadata (NEVER contains private key)
  certificate: yn(() => cd).optional(),
  // V2.9 extension: masked Per-Bot MCP/gateway credential metadata (NEVER contains plaintext token)
  mcpGatewayCredential: yn(() => Yu).optional()
}), Eu = F({
  botId: c(),
  botName: c(),
  internalId: c(),
  org: c(),
  mailbox: c(),
  publisherDomain: c(),
  verificationLevel: Dn,
  reachable: Pe(),
  statusBanner: c(),
  statusTone: ve(["info", "revoked", "unreachable"]),
  revokedAt: c().optional(),
  scopeSummary: c(),
  successorNote: c().optional(),
  knownRevocationHistory: me(c()),
  independentVerifyGuidance: c()
}), Pu = [
  "admin",
  "postmaster",
  "abuse",
  "root",
  "mailer-daemon",
  "hostmaster",
  "webmaster",
  "security",
  "support",
  "noreply",
  "no-reply"
], Au = /^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$/, Ru = c().trim().toLowerCase().regex(
  Au,
  "独立邮箱前缀须为 3-32 位小写字母、数字及 . _ - 组合，且首尾必须为字母或数字"
).refine((t) => !t.includes(".."), "独立邮箱前缀禁止包含连续点（..）").refine(
  (t) => !Pu.includes(t),
  "该前缀属于系统保留邮局前缀，严禁用于 Bot 邮箱，请更换业务前缀"
), Xi = F({
  orgName: c().trim().min(2).max(120),
  legalEntityName: c().trim().min(2).max(120),
  botSubdomain: c().trim().min(3).max(120),
  officialWebsite: c().trim().url(),
  independentVerifyPhone: c().trim().min(5).max(40),
  verifyPhoneSource: c().trim().min(2).max(160),
  publicStatement: c().trim().min(4).max(1e3),
  defaultBotBoundaryNote: c().trim().min(4).max(600),
  publicDirectoryUrl: c().trim().min(1).max(260),
  selfAssertedDisclaimer: c().refine(
    (t) => t.includes("企业自述，未经第三方机构核验"),
    "对外自述声明必须包含“企业自述，未经第三方机构核验”"
  ),
  cardDesign: Bn.optional(),
  updatedAt: c()
}), Iu = F({
  orgName: c().trim().min(2, "企业名称至少 2 个字符").max(120),
  legalEntityName: c().trim().min(2, "法人主体全称至少 2 个字符").max(120),
  botSubdomain: c().trim().toLowerCase().regex(
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/,
    "请输入合法的企业邮箱域名（支持一级域名如 torchling.com 或独立子域）"
  ).optional(),
  officialWebsite: c().trim().url("请填写合法的企业官网地址（需含 https://）"),
  independentVerifyPhone: c().trim().min(5, "请填写独立核验总机电话").max(40),
  verifyPhoneSource: c().trim().min(2, "请注明独立核验电话来源").max(160),
  publicStatement: c().trim().min(4, "请填写企业对外公开简介与授权说明").max(1e3),
  defaultBotBoundaryNote: c().trim().min(4, "请填写默认 Bot 权限边界声明").max(600),
  cardDesign: Bn.optional()
}), Ou = F({
  name: c(),
  role: c(),
  mailbox: c(),
  status: ve(["pending_approval", "active", "revoking", "revoked"]),
  e2Note: c()
}).strict(), $u = F({
  orgName: c(),
  legalEntityName: c(),
  botSubdomain: c(),
  officialWebsite: c(),
  independentVerifyPhone: c(),
  verifyPhoneSource: c(),
  publicStatement: c(),
  defaultBotBoundaryNote: c(),
  publicDirectoryUrl: c(),
  selfAssertedDisclaimer: c().refine((t) => t.includes("企业自述，未经第三方机构核验")),
  bots: me(Ou)
}).strict(), Mu = F({
  displayName: c().trim().min(1).max(80),
  roleTitle: c().trim().min(1).max(100),
  orgName: c().trim().min(1).max(120),
  boundarySummary: c().trim().min(1).max(400),
  verifyPhone: c().trim().min(3).max(40),
  publicCardUrl: c().trim().min(1).max(260),
  signatureText: c().max(1200),
  autoAppendSignature: Pe(),
  cardDesign: Bn.optional()
}), ju = F({
  displayName: c().trim().min(1, "电子名片展示名不能为空").max(80),
  roleTitle: c().trim().min(1, "岗位职责头衔不能为空").max(100),
  boundarySummary: c().trim().min(1, "授权边界摘要不能为空").max(400),
  verifyPhone: c().trim().min(3, "请填写独立核验总机电话").max(40),
  signatureText: c().trim().min(2, "签名档文案不能为空").max(1200),
  autoAppendSignature: Pe(),
  cardDesign: Bn.optional()
}), Bu = F({
  status: ve(["unbound", "token_issued", "bound", "revoked"]),
  tokenHint: c().refine(
    (t) => !t || t.includes("****"),
    "绑定凭证摘要必须脱敏掩码（如 tlb_****a9f2），严禁包含明文"
  ).optional(),
  issuedAt: c().optional(),
  expiresAt: c().optional(),
  revokedAt: c().optional()
}), Du = F({
  oidPrefix: mt("1.2.156.3088"),
  version: c().optional(),
  arspCode: c().optional(),
  requesterCode: c().optional(),
  ontologyCode: c().optional(),
  instanceCode: c().optional(),
  bindingState: ve(["unassigned", "sandbox_only", "official_bound"])
}), Lu = F({
  name: c().trim().min(2, "Bot 名称至少 2 个字符").max(60, "Bot 名称最多 60 个字符"),
  role: c().trim().min(2, "岗位职责至少 2 个字符").max(80, "岗位职责最多 80 个字符"),
  mailboxPrefix: Ru,
  allowed: me(c().trim().min(1, "允许动作条目不可为空")).min(1, "请至少填写 1 项允许执行的动作"),
  forbidden: me(c().trim().min(1, "禁止红线条目不可为空")).min(1, "请至少填写 1 项明确禁止的红线"),
  signatureText: c().trim().max(1200).optional(),
  acpsSandboxCode: c().trim().max(128).refine(
    (t) => !t || !t.includes("1.2.156.3088"),
    "申请阶段严禁自生成或提交 1.2.156.3088 正式国标编码，请获批后向官方 ARSP 申领或在沙箱区校验"
  ).optional(),
  /** V2.6：可选宿主 Bot ID（如炬灵 public.bots.id CUID），长度 1..128，空串视为 undefined */
  externalBotId: dd
}).strict(), zu = F({
  bot: zr,
  provisionedMailbox: c().min(3),
  provisionedAccountId: c().min(1),
  oneTimeBindingToken: c().min(8),
  bindingTokenExpiresAt: c().min(1),
  bindingTokenNote: c().min(1)
}), Ca = ve([
  "rfq",
  "clarification",
  "reschedule",
  "handover",
  "compliance_decline",
  "general"
]), Ha = F({
  id: c().min(1),
  name: c().trim().min(1).max(80),
  category: Ca,
  subjectTemplate: c().trim().min(1).max(200),
  bodyTemplate: c().trim().min(1).max(4e3),
  appendBotSignature: Pe(),
  visualDesign: jn.optional(),
  updatedAt: c(),
  updatedBy: c()
}), Fu = F({
  id: c().trim().min(1).optional(),
  name: c().trim().min(1, "模板名称不能为空").max(80),
  category: Ca,
  subjectTemplate: c().trim().min(1, "主题模板不能为空").max(200),
  bodyTemplate: c().trim().min(1, "正文模板不能为空").max(4e3),
  appendBotSignature: Pe(),
  visualDesign: jn.optional()
}), ld = ve(["llm", "builtin_engine"]), Uu = F({
  prompt: c().trim().min(2, "请用一句话描述需要的邮件模板风格或用途").max(500),
  category: Ca.optional(),
  preferredPreset: Qs.optional(),
  brandTitle: c().trim().max(80).optional(),
  themeMode: ve(["light", "dark"]).optional()
}), Vu = F({
  engineSource: ld,
  name: c().min(1),
  category: Ca,
  subjectTemplate: c().min(1),
  bodyTemplate: c().min(1),
  visualDesign: jn,
  compiledHtml: c().min(1)
}), Hu = F({
  prompt: c().trim().min(2, "请用一句话描述需要的名片风格或品牌气质").max(500),
  targetType: ve(["enterprise", "bot"]),
  orgName: c().trim().min(1).max(120),
  displayName: c().trim().min(1).max(80),
  roleTitle: c().trim().min(1).max(100),
  mailbox: c().trim().max(160).optional(),
  verifyPhone: c().trim().min(3).max(40),
  website: ka.optional(),
  boundarySummary: c().trim().max(300).optional(),
  logoUrl: wa.optional()
}), Wu = F({
  id: c().min(1),
  title: c().min(1),
  styleTag: c().min(1),
  canvas: Bn
}), qu = F({
  engineSource: ld,
  candidates: me(Wu).length(3)
}), cd = F({
  certId: c().min(1),
  botId: c().min(1),
  serialNumber: c().min(1),
  algorithm: c().min(1),
  subjectDn: c().min(1),
  publicKeyPem: c().min(1),
  certificatePem: c().min(1),
  sha256Fingerprint: c().min(16),
  notBefore: c().min(1),
  notAfter: c().min(1),
  status: ve(["active", "revoked"]),
  revokedAt: c().optional()
}).strict(), Zu = F({
  verified: Pe(),
  certId: c().min(1),
  botId: c().min(1),
  algorithm: c().min(1),
  sha256Fingerprint: c().min(16),
  serialNumber: c().min(1),
  challenge: c().min(16),
  signatureBase64: c().min(1),
  verifiedAt: c().min(1)
}), Gu = F({
  sourceThreadId: c().trim().min(1, "请选择源邮件会话"),
  targetBotId: c().trim().min(1, "请选择目标本企业内部 Bot"),
  internalNote: c().max(2e3).default(""),
  hopCount: dt().int().min(0).max(10).optional(),
  visitedBotIds: me(c()).max(20).optional(),
  /** Explicitly rejected if caller attempts to smuggle any external recipient */
  externalRecipients: me(c()).optional()
}).strict(), Xu = F({
  thread: an,
  hopCount: dt().int().positive().max(3),
  maxHops: mt(3),
  visitedBotIds: me(c()),
  externalRecipientsIsolated: mt(!0),
  message: c()
}), Yi = F({
  principalId: c(),
  delegateBotId: c().nullable(),
  delegateBotName: c().nullable().optional(),
  delegateBotMailbox: c().nullable().optional(),
  updatedAt: c()
}), Yu = F({
  credentialId: c().min(1),
  tokenHint: c().refine(
    (t) => t.includes("****"),
    "MCP 网关凭据摘要必须脱敏掩码（如 tlbot_****a9f2），严禁包含明文"
  ),
  label: c().min(1),
  fencingEpoch: dt().int().positive(),
  status: ve(["active", "revoked"]),
  issuedAt: c().min(1),
  expiresAt: c().optional(),
  lastUsedAt: c().optional(),
  revokedAt: c().optional()
}).strict(), Ku = F({
  credentialId: c().min(1),
  botId: c().min(1),
  botName: c().min(1),
  mailbox: c().min(3),
  fencingEpoch: dt().int().positive(),
  /** One-time plaintext credential (tlbot_...); NEVER persisted in DB */
  gatewayToken: c().min(16),
  tokenHint: c().refine(
    (t) => t.includes("****"),
    "MCP 网关凭据摘要必须脱敏掩码（如 tlbot_****a9f2）"
  ),
  label: c().min(1),
  issuedAt: c().min(1),
  expiresAt: c().optional(),
  revokedPreviousCount: dt().int().nonnegative(),
  note: c().min(1)
}).strict();
F({
  botId: c().min(1),
  revokedCount: dt().int().nonnegative(),
  revokedAt: c().min(1),
  message: c().min(1)
}).strict();
function Ki(t) {
  const e = [
    "--",
    `${t.displayName} | ${t.roleTitle}`,
    `${t.orgName} · 独立 Bot 邮箱：${t.mailbox}`,
    `授权边界：${t.boundarySummary}`,
    `独立核验总机：${t.verifyPhone}（企业自述，未经第三方机构核验）`
  ];
  return t.publicCardUrl && e.push(`企业公开自述目录：${t.publicCardUrl}`), e.join(`
`);
}
const _a = dc(null);
function mn() {
  const t = Do(_a);
  if (!t)
    throw new Error("useHost must be used inside a HostContext.Provider");
  return t;
}
const Ju = {
  providerName: "企业邮箱服务商 · 独立管理后台",
  webmailUrl: "https://exmail.qq.com/login",
  adminConsoleUrl: "https://work.weixin.qq.com/mail/admin",
  emergencySteps: [
    "控制面离线不代表邮件服务商或后台 Bot 已停止发送，请立即登录企业邮箱服务商后台核对已发送目录。",
    "如需紧急切断代发权限，请在服务商后台撤销对应客户端专用密码与 OAuth 授权。",
    "本逃生卡仅预缓存公开入口与操作步骤，不含账号密码、私钥或任何商业底价明文。"
  ],
  cachedAt: "预缓存应急指引",
  note: "预缓存应急指引（零凭据明文）"
};
function Qu(t, e, r) {
  const n = r.intervalMs, o = r.timeoutMs ?? 4500;
  let s = e.escapeCard, d = e.lastHeartbeatAt, l = null, f = null, u = !1;
  async function h() {
    f && f.abort();
    const b = new AbortController();
    f = b;
    let m = null;
    const C = new Promise((p, v) => {
      m = setTimeout(() => {
        b.abort(), v(new Error("heartbeat_timeout"));
      }, o);
    });
    try {
      const p = await Promise.race([
        t.getControlPlaneHealth(b.signal),
        C
      ]);
      return s = p.escapeCard, p.status !== "offline" && p.lastHeartbeatAt && (d = p.lastHeartbeatAt), u || r.onHealthUpdate(p), p;
    } catch {
      const p = {
        status: "offline",
        lastHeartbeatAt: d,
        offlineMessage: "连接已中断 · 界面离线不代表 Bot 已停发",
        escapeCard: s
      };
      return u || r.onHealthUpdate(p), p;
    } finally {
      m !== null && clearTimeout(m), f === b && (f = null);
    }
  }
  return {
    start() {
      u = !1, l && clearInterval(l), l = setInterval(() => {
        h();
      }, n);
    },
    stop() {
      u = !0, l && (clearInterval(l), l = null), f && (f.abort(), f = null);
    },
    probe: h
  };
}
const ef = "torchlink-web-standalone", tf = F({
  authenticated: mt(!0),
  csrfToken: c().min(1),
  user: rd
});
var qt;
class rf {
  constructor(e = {}) {
    Er(this, "mode", "http");
    Er(this, "baseUrl");
    Er(this, "fetchImpl");
    Er(this, "timeoutMs");
    $i(this, qt, null);
    this.baseUrl = (e.baseUrl ?? "/api/v1").replace(/\/$/, ""), this.fetchImpl = e.fetchImpl ?? globalThis.fetch.bind(globalThis), this.timeoutMs = e.timeoutMs ?? 1e4;
  }
  async request(e, r, n = {}) {
    const o = new AbortController(), s = n.signal, d = () => o.abort();
    s && (s.aborted ? o.abort() : s.addEventListener("abort", d, { once: !0 }));
    let l = !1;
    const f = setTimeout(() => {
      l = !0, o.abort();
    }, this.timeoutMs), u = (n.method ?? "GET").toUpperCase(), h = u === "POST" || u === "PATCH" || u === "PUT" || u === "DELETE", b = {
      "X-TorchLink-Client": ef,
      ...n.headers
    };
    h && Fa(this, qt) && !("X-CSRF-Token" in b) && (b["X-CSRF-Token"] = Fa(this, qt)), n.body !== void 0 && !("Content-Type" in b) && (b["Content-Type"] = "application/json");
    let m;
    try {
      m = await this.fetchImpl(`${this.baseUrl}${e}`, {
        ...n,
        signal: o.signal,
        credentials: "include",
        headers: b
      });
    } catch (k) {
      throw l ? new Pr("TIMEOUT", "控制面请求超时，请检查网络连接", void 0, k) : new Pr("NETWORK_ERROR", "网络连接失败，无法到达控制面服务", void 0, k);
    } finally {
      clearTimeout(f), s && s.removeEventListener("abort", d);
    }
    if (!m.ok) {
      let k;
      try {
        const T = await m.json();
        typeof T.message == "string" && T.message.trim() && (k = T.message.trim());
      } catch {
      }
      throw m.status === 401 ? (Dr(this, qt, null), new Pr(
        "401_UNAUTHENTICATED",
        k || "登录状态已失效，请重新登录",
        401
      )) : m.status === 403 ? new Pr(
        "403_FORBIDDEN",
        k || "当前账号无此操作权限",
        403
      ) : new Pr(
        "HTTP_ERROR",
        k || `请求失败 (${m.status})`,
        m.status
      );
    }
    const C = m.headers.get("x-csrf-token");
    if (C && C.trim() && Dr(this, qt, C.trim()), m.status === 204 || r === null)
      return;
    let p;
    try {
      p = await m.json();
    } catch (k) {
      throw new Pr("SCHEMA_MISMATCH", "服务端返回非合法 JSON 响应", m.status, k);
    }
    e === "/session/me" && p && typeof p == "object" && "csrfToken" in p && typeof p.csrfToken == "string" && p.csrfToken.trim() && Dr(this, qt, p.csrfToken.trim());
    const v = r.safeParse(p);
    if (!v.success)
      throw new Pr(
        "SCHEMA_MISMATCH",
        "服务端返回数据结构与客户端安全契约不匹配",
        m.status,
        v.error.issues
      );
    return v.data;
  }
  // 0. POST /api/v1/auth/login & POST /api/v1/auth/logout (独立版会话认证控制器)
  async login(e) {
    Dr(this, qt, null);
    const r = await this.request("/auth/login", tf, {
      method: "POST",
      body: JSON.stringify({
        username: e.username,
        password: e.password
      })
    });
    return Dr(this, qt, r.csrfToken), r.user;
  }
  async logout() {
    try {
      await this.request("/auth/logout", null, {
        method: "POST"
      });
    } finally {
      Dr(this, qt, null);
    }
  }
  // 1. GET /api/v1/session/me
  getSessionMe() {
    return this.request("/session/me", rd);
  }
  // 2. GET /api/v1/health/control-plane
  getControlPlaneHealth(e) {
    return this.request("/health/control-plane", uu, { signal: e });
  }
  // 3. GET /api/v1/mailboxes/{id}/sync-health
  getMailboxSyncHealth(e) {
    return this.request(
      `/mailboxes/${encodeURIComponent(e)}/sync-health`,
      nu
    );
  }
  // 4. GET/PATCH /api/v1/mail/threads + GET /api/v1/mail/threads/{id} + drafts
  listMailThreads(e) {
    var o;
    const r = new URLSearchParams();
    e != null && e.folder && r.set("folder", e.folder), e != null && e.search && r.set("search", e.search), e != null && e.contactEmail && r.set("contactEmail", e.contactEmail), (o = e == null ? void 0 : e.confirmedEmailsOnly) != null && o.length && r.set("confirmedEmailsOnly", e.confirmedEmailsOnly.join(","));
    const n = r.toString();
    return this.request(`/mail/threads${n ? `?${n}` : ""}`, me(an));
  }
  getMailThread(e) {
    return this.request(`/mail/threads/${encodeURIComponent(e)}`, an.nullable());
  }
  updateMailThreads(e, r) {
    return this.request("/mail/threads", me(an), {
      method: "PATCH",
      body: JSON.stringify({ threadIds: e, patch: r })
    });
  }
  listDrafts() {
    return this.request("/mail/drafts", me(Wi));
  }
  saveDraft(e) {
    var n, o, s, d, l;
    const r = {
      ...e,
      id: ((n = e.id) == null ? void 0 : n.trim()) || `draft_${Date.now()}`,
      mode: e.mode || "new",
      threadId: (o = e.threadId) != null && o.trim() ? e.threadId.trim() : void 0,
      senderMode: e.senderMode || "human",
      to: e.to ?? "",
      subject: e.subject ?? "",
      body: e.body ?? "",
      botId: e.senderMode === "bot" && ((s = e.botId) != null && s.trim()) ? e.botId.trim() : void 0,
      cc: (d = e.cc) != null && d.trim() ? e.cc.trim() : void 0,
      quotedText: (l = e.quotedText) != null && l.trim() ? e.quotedText : void 0,
      attachments: e.attachments ?? [],
      perVendorOverrides: e.perVendorOverrides && Object.keys(e.perVendorOverrides).length > 0 ? e.perVendorOverrides : void 0
    };
    return this.request("/mail/drafts", Wi, {
      method: "POST",
      body: JSON.stringify(r)
    });
  }
  deleteDraft(e) {
    return this.request(`/mail/drafts/${encodeURIComponent(e)}`, null, {
      method: "DELETE"
    });
  }
  // 5. POST /api/v1/mail/threads/{id}/takeover
  takeoverMailThread(e, r) {
    return this.request(`/mail/threads/${encodeURIComponent(e)}/takeover`, an, {
      method: "POST",
      body: JSON.stringify({ reason: r })
    });
  }
  // 6. POST /api/v1/mail/actions/pre-send-check & POST /api/v1/mail/actions/{action_id}/send
  preSendCheck(e) {
    return this.request("/mail/actions/pre-send-check", vu, {
      method: "POST",
      body: JSON.stringify(e)
    });
  }
  sendMailAction(e, r) {
    const n = bu.parse(r);
    return this.request(
      `/mail/actions/${encodeURIComponent(e)}/send`,
      gu,
      {
        method: "POST",
        body: JSON.stringify(n)
      }
    );
  }
  // 7. POST /api/v1/mail/actions/{id}/manual-reconcile
  manualReconcileMailAction(e, r) {
    return this.request(
      `/mail/actions/${encodeURIComponent(e)}/manual-reconcile`,
      xu,
      {
        method: "POST",
        body: JSON.stringify(r)
      }
    );
  }
  // 8. GET /api/v1/calendar/week
  getCalendarWeek(e) {
    const r = e ? `?weekStart=${encodeURIComponent(e)}` : "";
    return this.request(`/calendar/week${r}`, Zi);
  }
  setPrivateCalendarAuth(e) {
    return this.request("/calendar/private-auth", Zi, {
      method: "POST",
      body: JSON.stringify({ state: e })
    });
  }
  // 9. POST /api/v1/calendar/proposals/validate-and-send & GET /api/v1/calendar/external-preview?contact_id=
  async validateAndSendCalendarProposal(e) {
    const r = ho(e.attendeeEmail);
    if (!r.valid)
      throw new Error(r.error);
    return this.request("/calendar/proposals/validate-and-send", Nu, {
      method: "POST",
      body: JSON.stringify({ ...e, attendeeEmail: r.email })
    });
  }
  getExternalAvailabilityPreview(e) {
    const r = new URLSearchParams();
    e.contactId && r.set("contact_id", e.contactId), e.inviteeEmail && r.set("invitee_email", e.inviteeEmail), e.weekStart && r.set("week_start", e.weekStart);
    const n = r.toString();
    return this.request(
      `/calendar/external-preview${n ? `?${n}` : ""}`,
      _u
    );
  }
  // 10. GET/POST /api/v1/contacts & identifiers
  listContacts(e) {
    const r = new URLSearchParams();
    e != null && e.group && r.set("group", e.group), e != null && e.search && r.set("search", e.search);
    const n = r.toString();
    return this.request(`/contacts${n ? `?${n}` : ""}`, me(Va));
  }
  addContactIdentifier(e, r) {
    return this.request(
      `/contacts/${encodeURIComponent(e)}/identifiers`,
      Va,
      {
        method: "POST",
        body: JSON.stringify(r)
      }
    );
  }
  reviewContactIdentifier(e, r, n) {
    return this.request(
      `/contacts/${encodeURIComponent(e)}/identifiers/${encodeURIComponent(r)}/review`,
      Va,
      {
        method: "POST",
        body: JSON.stringify({ decision: n })
      }
    );
  }
  // 11. GET/POST /api/v1/bots / public-card-preview / stop-and-handover / revocations
  listBots(e) {
    const r = new URLSearchParams(), n = Gi(e == null ? void 0 : e.externalBotId);
    n && r.set("externalBotId", n);
    const o = r.toString();
    return this.request(`/bots${o ? `?${o}` : ""}`, me(zr));
  }
  listBotIdentities(e) {
    return this.listBots(e);
  }
  createBot(e) {
    const r = Gi(e.externalBotId);
    if (r && r.length > 128)
      return Promise.reject(new Error("externalBotId 长度最多 128 个字符"));
    const n = {
      ...e,
      externalBotId: r
    };
    return this.request("/bots", zr, {
      method: "POST",
      body: JSON.stringify(n)
    });
  }
  async approveBot(e) {
    return (await this.approveBotIdentity(e)).bot;
  }
  async approveBotIdentity(e) {
    return this.request(`/bots/${encodeURIComponent(e)}/approve`, zu, {
      method: "POST"
    });
  }
  async bindNationalAic(e, r) {
    var o;
    const n = lu.safeParse(r);
    if (!n.success)
      throw new Error(((o = n.error.issues[0]) == null ? void 0 : o.message) || "正式身份编码或 ARSP 凭证校验未通过");
    return this.request(
      `/bots/${encodeURIComponent(e)}/national-aic`,
      zr,
      {
        method: "POST",
        body: JSON.stringify(n.data)
      }
    );
  }
  updateAcpsSandbox(e, r) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/acps-sandbox`,
      zr,
      {
        method: "POST",
        body: JSON.stringify({ identifier: r })
      }
    );
  }
  getBotPublicCardPreview(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/public-card-preview`,
      Eu
    );
  }
  stopAndHandoverBot(e, r) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/stop-and-handover`,
      vo,
      {
        method: "POST",
        body: JSON.stringify(r)
      }
    );
  }
  acceptHandover(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/handover/accept`,
      vo,
      {
        method: "POST"
      }
    );
  }
  getBotRevocations(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/revocations`,
      me(sd)
    );
  }
  // 12. V2.1: Enterprise Profile & Public Enterprise Self-Asserted Card
  getEnterpriseProfile() {
    return this.request("/enterprise/profile", Xi);
  }
  updateEnterpriseProfile(e) {
    var n;
    const r = Iu.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "企业名片配置校验未通过");
    return this.request("/enterprise/profile", Xi, {
      method: "PUT",
      body: JSON.stringify(r.data)
    });
  }
  async getPublicEnterpriseCardPreview() {
    const e = await this.getEnterpriseProfile();
    return this.request(
      `/public/enterprise-card/${encodeURIComponent(e.botSubdomain)}`,
      $u
    );
  }
  // 13. V2.1: Bot Online Application & Business Card
  applyBotIdentity(e) {
    var n;
    const r = Lu.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "Bot 申请参数校验未通过");
    return this.request("/bots/applications", zr, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  updateBotBusinessCard(e, r) {
    var o;
    const n = ju.safeParse(r);
    if (!n.success)
      throw new Error(((o = n.error.issues[0]) == null ? void 0 : o.message) || "Bot 电子名片校验未通过");
    return this.request(
      `/bots/${encodeURIComponent(e)}/business-card`,
      zr,
      {
        method: "PATCH",
        body: JSON.stringify(n.data)
      }
    );
  }
  // 14. V2.1: Mail Templates CRUD
  listMailTemplates() {
    return this.request("/mail/templates", me(Ha));
  }
  saveMailTemplate(e) {
    var n;
    const r = Fu.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "邮件模板参数校验未通过");
    return r.data.id ? this.request(
      `/mail/templates/${encodeURIComponent(r.data.id)}`,
      Ha,
      {
        method: "PUT",
        body: JSON.stringify(r.data)
      }
    ) : this.request("/mail/templates", Ha, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  deleteMailTemplate(e) {
    return this.request(`/mail/templates/${encodeURIComponent(e)}`, null, {
      method: "DELETE"
    });
  }
  // 15. V2.2: AI Dual-Engine Visual Studio
  generateMailTemplateWithAi(e) {
    var n;
    const r = Uu.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "AI 模板生成参数无效");
    return this.request("/ai/generate-mail-template", Vu, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  generateBusinessCardsWithAi(e) {
    var n;
    const r = Hu.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "AI 名片生成参数无效");
    return this.request("/ai/generate-business-cards", qu, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  // 16. V2.2: Standard X.509 / SSL Bot Certificate & Cryptographic Handshake
  issueBotCertificate(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/certificate/issue`,
      cd,
      { method: "POST" }
    );
  }
  handshakeBotCertificate(e, r) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/certificate/handshake`,
      Zu,
      {
        method: "POST",
        body: JSON.stringify({ challenge: r })
      }
    );
  }
  // 17. V2.2: Internal Bot Forward
  internalForwardToBot(e) {
    var n;
    const r = Gu.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "内部转发参数无效");
    return this.request("/mail/actions/internal-forward", Xu, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  // 18. V2.2: Human-Leading-Multi-Bot Calendar Delegation
  getCalendarDelegate() {
    return this.request("/calendar/delegate", Yi);
  }
  setCalendarDelegate(e) {
    return this.request("/calendar/delegate", Yi, {
      method: "PUT",
      body: JSON.stringify({ delegateBotId: e })
    });
  }
  // 19. V2.9: Per-Bot Least-Privilege MCP Gateway Credential Issue/Rotate (manager-only)
  issueBotGatewayToken(e, r) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/gateway-token/issue`,
      Ku,
      {
        method: "POST",
        body: JSON.stringify(r ?? {})
      }
    );
  }
}
qt = new WeakMap();
var ud = !!(typeof window < "u" && window.document && window.document.createElement), nf = Object.defineProperty, pn = (t, e) => nf(t, "name", { value: e, configurable: !0 });
function Vt(t, e, { checkForDefaultPrevented: r = !0 } = {}) {
  return /* @__PURE__ */ pn(function(o) {
    if (t == null || t(o), r === !1 || !o || !o.defaultPrevented)
      return e == null ? void 0 : e(o);
  }, "handleEvent");
}
pn(Vt, "composeEventHandlers");
function af(t) {
  var e;
  if (!ud)
    throw new Error("Cannot access window outside of the DOM");
  return ((e = t == null ? void 0 : t.ownerDocument) == null ? void 0 : e.defaultView) ?? window;
}
pn(af, "getOwnerWindow");
function bo(t) {
  if (!ud)
    throw new Error("Cannot access document outside of the DOM");
  return (t == null ? void 0 : t.ownerDocument) ?? document;
}
pn(bo, "getOwnerDocument");
function fd(t, e = !1) {
  const { activeElement: r } = bo(t);
  if (!(r != null && r.nodeName))
    return null;
  if (md(r) && r.contentDocument)
    return fd(r.contentDocument.body, e);
  if (e) {
    const n = r.getAttribute("aria-activedescendant");
    if (n) {
      const o = bo(r).getElementById(n);
      if (o)
        return o;
    }
  }
  return r;
}
pn(fd, "getActiveElement");
function md(t) {
  return t.tagName === "IFRAME";
}
pn(md, "isFrame");
var of = Object.defineProperty, Vo = (t, e) => of(t, "name", { value: e, configurable: !0 });
function go(t, e) {
  if (typeof t == "function")
    return t(e);
  t != null && (t.current = e);
}
Vo(go, "setRef");
function pd(...t) {
  return (e) => {
    let r = !1;
    const n = t.map((o) => {
      const s = go(o, e);
      return !r && typeof s == "function" && (r = !0), s;
    });
    if (r)
      return () => {
        for (let o = 0; o < n.length; o++) {
          const s = n[o];
          typeof s == "function" ? s() : go(t[o], null);
        }
      };
  };
}
Vo(pd, "composeRefs");
function Qt(...t) {
  return g.useCallback(pd(...t), t);
}
Vo(Qt, "useComposedRefs");
var sf = Object.defineProperty, Ut = (t, e) => sf(t, "name", { value: e, configurable: !0 });
// @__NO_SIDE_EFFECTS__
function df(t, e) {
  const r = g.createContext(e);
  r.displayName = t + "Context";
  const n = /* @__PURE__ */ Ut((s) => {
    const { children: d, ...l } = s, f = g.useMemo(() => l, Object.values(l));
    return /* @__PURE__ */ a(r.Provider, { value: f, children: d });
  }, "Provider");
  n.displayName = t + "Provider";
  function o(s, d = {}) {
    const { optional: l = !1 } = d, f = g.useContext(r);
    if (f) return f;
    if (e !== void 0) return e;
    if (!l)
      throw new Error(`\`${s}\` must be used within \`${t}\``);
  }
  return Ut(o, "useContext"), [n, o];
}
Ut(df, "createContext");
// @__NO_SIDE_EFFECTS__
function Sa(t, e = []) {
  let r = [];
  function n(s, d) {
    const l = g.createContext(d);
    l.displayName = s + "Context";
    const f = r.length;
    r = [...r, d];
    const u = /* @__PURE__ */ Ut((b) => {
      var T;
      const { scope: m, children: C, ...p } = b, v = ((T = m == null ? void 0 : m[t]) == null ? void 0 : T[f]) || l, k = g.useMemo(() => p, Object.values(p));
      return /* @__PURE__ */ a(v.Provider, { value: k, children: C });
    }, "Provider");
    u.displayName = s + "Provider";
    function h(b, m, C = {}) {
      var T;
      const { optional: p = !1 } = C, v = ((T = m == null ? void 0 : m[t]) == null ? void 0 : T[f]) || l, k = g.useContext(v);
      if (k) return k;
      if (d !== void 0) return d;
      if (!p)
        throw new Error(`\`${b}\` must be used within \`${s}\``);
    }
    return Ut(h, "useContext"), [u, h];
  }
  Ut(n, "createContext");
  const o = /* @__PURE__ */ Ut(() => {
    const s = r.map((d) => g.createContext(d));
    return /* @__PURE__ */ Ut(function(l) {
      const f = (l == null ? void 0 : l[t]) || s;
      return g.useMemo(
        () => ({ [`__scope${t}`]: { ...l, [t]: f } }),
        [l, f]
      );
    }, "useScope");
  }, "createScope");
  return o.scopeName = t, [n, hd(o, ...e)];
}
Ut(Sa, "createContextScope");
function hd(...t) {
  const e = t[0];
  if (t.length === 1) return e;
  const r = /* @__PURE__ */ Ut(() => {
    const n = t.map((o) => ({
      useScope: o(),
      scopeName: o.scopeName
    }));
    return /* @__PURE__ */ Ut(function(s) {
      const d = n.reduce((l, { useScope: f, scopeName: u }) => {
        const b = f(s)[`__scope${u}`];
        return { ...l, ...b };
      }, {});
      return g.useMemo(() => ({ [`__scope${e.scopeName}`]: d }), [d]);
    }, "useComposedScopes");
  }, "createScope");
  return r.scopeName = e.scopeName, r;
}
Ut(hd, "composeContextScopes");
var Rt = globalThis != null && globalThis.document ? g.useLayoutEffect : () => {
}, lf = Object.defineProperty, cf = (t, e) => lf(t, "name", { value: e, configurable: !0 }), uf = g[" useId ".trim().toString()] || (() => {
}), ff = 0;
function on(t) {
  const [e, r] = g.useState(uf());
  return Rt(() => {
    t || r((n) => n ?? String(ff++));
  }, [t]), t || (e ? `radix-${e}` : "");
}
cf(on, "useId");
var mf = Object.defineProperty, pf = (t, e) => mf(t, "name", { value: e, configurable: !0 }), Ji = g[" useEffectEvent ".trim().toString()], Qi = g[" useInsertionEffect ".trim().toString()];
function vd(t) {
  if (typeof Ji == "function")
    return Ji(t);
  const e = g.useRef(() => {
    throw new Error("Cannot call an event handler while rendering.");
  });
  return typeof Qi == "function" ? Qi(() => {
    e.current = t;
  }) : Rt(() => {
    e.current = t;
  }), g.useMemo(() => ((...r) => {
    var n;
    return (n = e.current) == null ? void 0 : n.call(e, ...r);
  }), []);
}
pf(vd, "useEffectEvent");
var hf = Object.defineProperty, Ln = (t, e) => hf(t, "name", { value: e, configurable: !0 }), vf = g[" useInsertionEffect ".trim().toString()] || Rt;
function Ho({
  prop: t,
  defaultProp: e,
  onChange: r = /* @__PURE__ */ Ln(() => {
  }, "onChange"),
  caller: n
}) {
  const [o, s, d] = bd({
    defaultProp: e,
    onChange: r
  }), l = t !== void 0, f = l ? t : o, u = g.useCallback(
    (h) => {
      var b;
      if (l) {
        const m = gd(h) ? h(t) : h;
        m !== t && ((b = d.current) == null || b.call(d, m));
      } else
        s(h);
    },
    [l, t, s, d]
  );
  return [f, u];
}
Ln(Ho, "useControllableState");
function bd({
  defaultProp: t,
  onChange: e
}) {
  const [r, n] = g.useState(t), o = g.useRef(r), s = g.useRef(e);
  return vf(() => {
    s.current = e;
  }, [e]), g.useEffect(() => {
    var d;
    o.current !== r && ((d = s.current) == null || d.call(s, r), o.current = r);
  }, [r, o]), [r, n, s];
}
Ln(bd, "useUncontrolledState");
function gd(t) {
  return typeof t == "function";
}
Ln(gd, "isFunction");
var es = Symbol("RADIX:SYNC_STATE");
function bf(t, e, r, n) {
  const { prop: o, defaultProp: s, onChange: d, caller: l } = e, f = o !== void 0, u = vd(d), h = [{ ...r, state: s }];
  n && h.push(n);
  const [b, m] = g.useReducer(
    (k, T) => {
      if (T.type === es)
        return { ...k, state: T.state };
      const $ = t(k, T);
      return f && !Object.is($.state, k.state) && u($.state), $;
    },
    ...h
  ), C = b.state, p = g.useRef(C);
  g.useEffect(() => {
    p.current !== C && (p.current = C, f || u(C));
  }, [C, p, f]);
  const v = g.useMemo(() => o !== void 0 ? { ...b, state: o } : b, [b, o]);
  return g.useEffect(() => {
    f && !Object.is(o, b.state) && m({ type: es, state: o });
  }, [o, b.state, f]), [v, m];
}
Ln(bf, "useControllableStateReducer");
var gf = Object.defineProperty, xd = (t, e) => gf(t, "name", { value: e, configurable: !0 });
function xf(t) {
  return !(!t || {}.toString.call(t) !== "[object Function]");
}
xd(xf, "isFunction");
function yd(t) {
  return typeof t == "object" && t !== null && "then" in t;
}
xd(yd, "isPromiseLike");
var yf = Object.defineProperty, wd = (t, e) => yf(t, "name", { value: e, configurable: !0 }), ts = g[" use ".trim().toString()], wf = Symbol.for("react.lazy");
function Wo(t) {
  return t != null && typeof t == "object" && "$$typeof" in t && t.$$typeof === wf && "_payload" in t && yd(t._payload);
}
wd(Wo, "isLazyComponent");
function kd(t) {
  let e = t;
  for (; Wo(e) && typeof ts == "function"; )
    e = ts(e._payload);
  return e;
}
wd(kd, "useUnwrappedLazy");
var kf = Object.defineProperty, cr = (t, e) => kf(t, "name", { value: e, configurable: !0 }), rs = g[" use ".trim().toString()];
// @__NO_SIDE_EFFECTS__
function Ta(t) {
  const e = g.forwardRef((r, n) => {
    let { children: o, ...s } = r, d = null, l = !1;
    const f = [];
    o = kd(o), g.Children.forEach(o, (m) => {
      var C;
      if (Sd(m)) {
        l = !0;
        const p = m;
        let v = "child" in p.props ? p.props.child : p.props.children;
        for (; Wo(v) && typeof rs == "function"; )
          v = rs(v._payload);
        d = Cf(p, v), f.push((C = d == null ? void 0 : d.props) == null ? void 0 : C.children);
      } else
        f.push(m);
    }), d ? d = g.cloneElement(d, void 0, f) : (
      // A `Slottable` was found but it didn't resolve to a single element (e.g.
      // it wrapped multiple elements, text, or a render-prop `child` that
      // wasn't an element). Don't fall back to treating the `Slottable` wrapper
      // itself as the slot target — throw a descriptive error below instead.
      !l && g.Children.count(o) === 1 && g.isValidElement(o) && (d = o)
    );
    const u = d ? _d(d) : void 0, h = Qt(n, u);
    if (!d) {
      if (o || o === 0)
        throw new Error(
          l ? Sf(t) : _f(t)
        );
      return o;
    }
    const b = Cd(s, d.props ?? {});
    return d.type !== g.Fragment && (b.ref = n ? h : u), g.cloneElement(d, b);
  });
  return e.displayName = `${t}.Slot`, e;
}
cr(Ta, "createSlot");
var Nd = Symbol.for("radix.slottable");
// @__NO_SIDE_EFFECTS__
function Nf(t) {
  const e = /* @__PURE__ */ cr((r) => "child" in r ? r.children(r.child) : r.children, "Slottable");
  return e.displayName = `${t}.Slottable`, e.__radixId = Nd, e;
}
cr(Nf, "createSlottable");
var Cf = /* @__PURE__ */ cr((t, e) => "child" in t.props ? g.isValidElement(e) ? g.cloneElement(e, void 0, t.props.children(e.props.children)) : null : g.isValidElement(e) ? e : null, "getSlottableElementFromSlottable");
function Cd(t, e) {
  const r = { ...e };
  for (const n in e) {
    const o = t[n], s = e[n];
    /^on[A-Z]/.test(n) ? o && s ? r[n] = (...l) => {
      const f = s(...l);
      return o(...l), f;
    } : o && (r[n] = o) : n === "style" ? r[n] = { ...o, ...s } : n === "className" ? r[n] = [o, s].filter(Boolean).join(" ") : n === "aria-describedby" && (r[n] = Td(s, o));
  }
  return { ...t, ...r };
}
cr(Cd, "mergeProps");
function _d(t) {
  var n, o;
  let e = (n = Object.getOwnPropertyDescriptor(t.props, "ref")) == null ? void 0 : n.get, r = e && "isReactWarning" in e && e.isReactWarning;
  return r ? t.ref : (e = (o = Object.getOwnPropertyDescriptor(t, "ref")) == null ? void 0 : o.get, r = e && "isReactWarning" in e && e.isReactWarning, r ? t.props.ref : t.props.ref || t.ref);
}
cr(_d, "getElementRef");
function Sd(t) {
  return g.isValidElement(t) && typeof t.type == "function" && "__radixId" in t.type && t.type.__radixId === Nd;
}
cr(Sd, "isSlottable");
function Td(...t) {
  const e = /* @__PURE__ */ new Set();
  for (const r of t)
    if (typeof r == "string")
      for (const n of String(r).trim().split(/\s+/))
        n && e.add(n);
  return e.size > 0 ? Array.from(e).join(" ") : void 0;
}
cr(Td, "concatAriaDescribedby");
var _f = /* @__PURE__ */ cr((t) => `${t} failed to slot onto its children. Expected a single React element child or \`Slottable\`.`, "createSlotError"), Sf = /* @__PURE__ */ cr((t) => `${t} failed to slot onto its \`Slottable\`. Expected \`Slottable\` to receive a single React element child.`, "createSlottableError"), Tf = Object.defineProperty, Ef = (t, e) => Tf(t, "name", { value: e, configurable: !0 }), Pf = [
  "a",
  "button",
  "div",
  "form",
  "h2",
  "h3",
  "img",
  "input",
  "label",
  "li",
  "nav",
  "ol",
  "p",
  "select",
  "span",
  "svg",
  "ul"
], ur = Pf.reduce((t, e) => {
  const r = /* @__PURE__ */ Ta(`Primitive.${e}`), n = g.forwardRef((o, s) => {
    const { asChild: d, ...l } = o, f = d ? r : e;
    return typeof window < "u" && (window[Symbol.for("radix-ui")] = !0), /* @__PURE__ */ a(f, { ...l, ref: s });
  });
  return n.displayName = `Primitive.${e}`, { ...t, [e]: n };
}, {});
function Ed(t, e) {
  t && Lo.flushSync(() => t.dispatchEvent(e));
}
Ef(Ed, "dispatchDiscreteCustomEvent");
var Af = Object.defineProperty, Rf = (t, e) => Af(t, "name", { value: e, configurable: !0 }), ns = g[" useInsertionEffect ".trim().toString()];
function qr(t) {
  const e = g.useRef(t);
  return typeof ns == "function" ? ns(() => {
    e.current = t;
  }) : Rt(() => {
    e.current = t;
  }), g.useMemo(() => ((...r) => {
    var n;
    return (n = e.current) == null ? void 0 : n.call(e, ...r);
  }), []);
}
Rf(qr, "useCallbackRef");
var If = Object.defineProperty, xt = (t, e) => If(t, "name", { value: e, configurable: !0 }), xo = "dismissableLayer.update", Of = "dismissableLayer.pointerDownOutside", $f = "dismissableLayer.focusOutside", as, Pd = g.createContext({
  layers: /* @__PURE__ */ new Set(),
  layersWithOutsidePointerEventsDisabled: /* @__PURE__ */ new Set(),
  branches: /* @__PURE__ */ new Set(),
  // Outside elements that belong to a layer's own dismiss affordance (eg, a
  // dialog overlay). Pressing them should dismiss the layer regardless of
  // whether or not they stop propagation.
  //
  // See https://github.com/radix-ui/primitives/issues/3346
  dismissableSurfaces: /* @__PURE__ */ new Set()
}), Ad = /* @__PURE__ */ g.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ xt(function(e, r) {
    const {
      disableOutsidePointerEvents: n = !1,
      deferPointerDownOutside: o = !1,
      onEscapeKeyDown: s,
      onPointerDownOutside: d,
      onFocusOutside: l,
      onInteractOutside: f,
      onDismiss: u,
      ...h
    } = e, b = g.useContext(Pd), [m, C] = g.useState(null), p = (m == null ? void 0 : m.ownerDocument) ?? (globalThis == null ? void 0 : globalThis.document), [, v] = g.useState({}), k = Qt(r, C), T = Array.from(b.layers), [$] = [
      ...b.layersWithOutsidePointerEventsDisabled
    ].slice(-1), M = $ ? T.indexOf($) : -1, j = m ? T.indexOf(m) : -1, _ = b.layersWithOutsidePointerEventsDisabled.size > 0 || n, S = j >= M, A = g.useRef(!1), D = Id(
      (B) => {
        d == null || d(B), f == null || f(B), B.defaultPrevented || u == null || u();
      },
      {
        ownerDocument: p,
        deferPointerDownOutside: o,
        isDeferredPointerDownOutsideRef: A,
        dismissableSurfaces: b.dismissableSurfaces,
        shouldHandlePointerDownOutside: g.useCallback(
          (B) => {
            if (!(B instanceof Node))
              return !1;
            const de = [...b.branches].some(
              (q) => q.contains(B)
            );
            return S && !de;
          },
          [b.branches, S]
        )
      }
    ), G = Od((B) => {
      if (o && A.current)
        return;
      const de = B.target;
      [...b.branches].some((L) => L.contains(de)) || (l == null || l(B), f == null || f(B), B.defaultPrevented || u == null || u());
    }, p), Y = m ? j === T.length - 1 : !1, se = qr((B) => {
      B.key === "Escape" && (B.isComposing || B.keyCode === 229 || (s == null || s(B), !B.defaultPrevented && u && (B.preventDefault(), u())));
    });
    return g.useEffect(() => {
      if (Y)
        return p.addEventListener("keydown", se, { capture: !0 }), () => p.removeEventListener("keydown", se, { capture: !0 });
    }, [p, Y, se]), g.useEffect(() => {
      if (m)
        return n && (b.layersWithOutsidePointerEventsDisabled.size === 0 && (as = p.body.style.pointerEvents, p.body.style.pointerEvents = "none"), b.layersWithOutsidePointerEventsDisabled.add(m)), b.layers.add(m), yo(), () => {
          n && (b.layersWithOutsidePointerEventsDisabled.delete(m), b.layersWithOutsidePointerEventsDisabled.size === 0 && (p.body.style.pointerEvents = as));
        };
    }, [m, p, n, b]), g.useEffect(() => () => {
      m && (b.layers.delete(m), b.layersWithOutsidePointerEventsDisabled.delete(m), yo());
    }, [m, b]), g.useEffect(() => {
      const B = /* @__PURE__ */ xt(() => v({}), "handleUpdate");
      return document.addEventListener(xo, B), () => document.removeEventListener(xo, B);
    }, []), /* @__PURE__ */ a(
      ur.div,
      {
        ...h,
        ref: k,
        style: {
          pointerEvents: _ ? S ? "auto" : "none" : void 0,
          ...e.style
        },
        onFocusCapture: Vt(e.onFocusCapture, G.onFocusCapture),
        onBlurCapture: Vt(e.onBlurCapture, G.onBlurCapture),
        onPointerDownCapture: Vt(
          e.onPointerDownCapture,
          D.onPointerDownCapture
        )
      }
    );
  }, "DismissableLayer")
), os = /* @__PURE__ */ xt(() => {
}, "NOOP_CLICK_LISTENER_FOR_IOS_SAFARI_TAPS");
function Rd() {
  const t = g.useContext(Pd), [e, r] = g.useState(null);
  return g.useEffect(() => {
    if (e)
      return t.dismissableSurfaces.add(e), e.addEventListener("click", os), () => {
        t.dismissableSurfaces.delete(e), e.removeEventListener("click", os);
      };
  }, [e, t.dismissableSurfaces]), r;
}
xt(Rd, "useDismissableLayerSurface");
var Mf = /* @__PURE__ */ xt(() => !0, "IS_TRUE");
function Id(t, e) {
  const {
    ownerDocument: r = globalThis == null ? void 0 : globalThis.document,
    deferPointerDownOutside: n = !1,
    isDeferredPointerDownOutsideRef: o,
    dismissableSurfaces: s,
    shouldHandlePointerDownOutside: d = Mf
  } = e, l = qr(t), f = g.useRef(!1), u = g.useRef(!1), h = g.useRef(/* @__PURE__ */ new Map()), b = g.useRef((m) => {
  });
  return g.useEffect(() => {
    let m = !0;
    const C = /* @__PURE__ */ new Set();
    function p() {
      u.current = !1, o.current = !1, h.current.clear();
    }
    xt(p, "resetOutsideInteraction");
    function v() {
      return Array.from(h.current.values()).some(Boolean);
    }
    xt(v, "isOutsideInteractionIntercepted");
    function k(_) {
      if (!u.current)
        return;
      const S = _.target;
      if (S instanceof Node && [...s].some((D) => D.contains(S)) || h.current.set(_.type, !0), _.type === "click") {
        const D = window.setTimeout(() => {
          C.delete(D), u.current && b.current(_);
        }, 0);
        C.add(D);
      }
    }
    xt(k, "handleInteractionCapture");
    function T(_) {
      u.current && h.current.set(_.type, !1);
    }
    xt(T, "handleInteractionBubble");
    const $ = /* @__PURE__ */ xt((_) => {
      if (_.target && !f.current) {
        let S = function() {
          r.removeEventListener("click", b.current);
          const D = v();
          p(), D || qo(
            Of,
            l,
            A,
            { discrete: !0 }
          );
        };
        if (xt(S, "handleAndDispatchPointerDownOutsideEvent"), !d(_.target)) {
          r.removeEventListener("click", b.current), p(), f.current = !1;
          return;
        }
        const A = { originalEvent: _ };
        u.current = !0, o.current = n && _.button === 0, h.current.clear(), !n || _.button !== 0 ? S() : (r.removeEventListener("click", b.current), b.current = (D) => {
          if (D.isTrusted) {
            S();
            return;
          }
          queueMicrotask(() => {
            m && u.current && S();
          });
        }, r.addEventListener("click", b.current, { once: !0 }));
      } else
        r.removeEventListener("click", b.current), p();
      f.current = !1;
    }, "handlePointerDown"), M = [
      "pointerup",
      "mousedown",
      "mouseup",
      "touchstart",
      "touchend",
      "click"
    ];
    for (const _ of M)
      r.addEventListener(_, k, !0), r.addEventListener(_, T);
    const j = window.setTimeout(() => {
      C.delete(j), r.addEventListener("pointerdown", $);
    }, 0);
    return C.add(j), () => {
      m = !1, p();
      for (const _ of C)
        window.clearTimeout(_);
      r.removeEventListener("pointerdown", $), r.removeEventListener("click", b.current);
      for (const _ of M)
        r.removeEventListener(_, k, !0), r.removeEventListener(_, T);
    };
  }, [
    r,
    l,
    n,
    o,
    s,
    d
  ]), {
    // ensures we check React component tree (not just DOM tree)
    onPointerDownCapture: /* @__PURE__ */ xt(() => f.current = !0, "onPointerDownCapture")
  };
}
xt(Id, "usePointerDownOutside");
function Od(t, e = globalThis == null ? void 0 : globalThis.document) {
  const r = qr(t), n = g.useRef(!1);
  return g.useEffect(() => {
    const o = /* @__PURE__ */ xt((s) => {
      s.target && !n.current && qo($f, r, { originalEvent: s }, {
        discrete: !1
      });
    }, "handleFocus");
    return e.addEventListener("focusin", o), () => e.removeEventListener("focusin", o);
  }, [e, r]), {
    onFocusCapture: /* @__PURE__ */ xt(() => n.current = !0, "onFocusCapture"),
    onBlurCapture: /* @__PURE__ */ xt(() => n.current = !1, "onBlurCapture")
  };
}
xt(Od, "useFocusOutside");
function yo() {
  const t = new CustomEvent(xo);
  document.dispatchEvent(t);
}
xt(yo, "dispatchUpdate");
function qo(t, e, r, { discrete: n }) {
  const o = r.originalEvent.target, s = new CustomEvent(t, { bubbles: !1, cancelable: !0, detail: r });
  e && o.addEventListener(t, e, { once: !0 }), n ? Ed(o, s) : o.dispatchEvent(s);
}
xt(qo, "handleAndDispatchCustomEvent");
var jf = Object.defineProperty, gt = (t, e) => jf(t, "name", { value: e, configurable: !0 }), Wa = "focusScope.autoFocusOnMount", qa = "focusScope.autoFocusOnUnmount", is = { bubbles: !1, cancelable: !0 }, $d = /* @__PURE__ */ g.forwardRef(
  /* @__PURE__ */ gt(function(e, r) {
    const {
      loop: n = !1,
      trapped: o = !1,
      branches: s,
      onMountAutoFocus: d,
      onUnmountAutoFocus: l,
      ...f
    } = e, [u, h] = g.useState(null), b = qr(d), m = qr(l), C = g.useRef(null), p = Qt(r, h), v = g.useRef(s);
    g.useEffect(() => {
      v.current = s;
    });
    const k = g.useCallback(
      (M) => {
        if (!M)
          return !1;
        if (u != null && u.contains(M))
          return !0;
        const j = v.current;
        return j ? j.some((_) => _.contains(M)) : !1;
      },
      [u]
    ), T = g.useRef({
      paused: !1,
      pause() {
        this.paused = !0;
      },
      resume() {
        this.paused = !1;
      }
    }).current;
    g.useEffect(() => {
      if (!o)
        return;
      function M(A) {
        if (T.paused || !u)
          return;
        const D = A.target;
        k(D) ? C.current = D : hr(C.current, { select: !0 });
      }
      gt(M, "handleFocusIn");
      function j(A) {
        if (T.paused || !u)
          return;
        const D = A.relatedTarget;
        D !== null && (k(D) || hr(C.current, { select: !0 }));
      }
      gt(j, "handleFocusOut");
      function _(A) {
        if (document.activeElement === document.body && !k(C.current)) {
          for (const G of A)
            if (G.removedNodes.length > 0) {
              hr(u);
              return;
            }
        }
      }
      gt(_, "handleMutations"), document.addEventListener("focusin", M), document.addEventListener("focusout", j);
      const S = new MutationObserver(_);
      return u && S.observe(u, { childList: !0, subtree: !0 }), () => {
        document.removeEventListener("focusin", M), document.removeEventListener("focusout", j), S.disconnect();
      };
    }, [o, u, T.paused, k]), g.useEffect(() => {
      if (u) {
        ss.add(T);
        const M = document.activeElement;
        if (!u.contains(M)) {
          const _ = new CustomEvent(Wa, is);
          u.addEventListener(Wa, b), u.dispatchEvent(_), _.defaultPrevented || (Bd(Ud(Xo(u)), { select: !0 }), document.activeElement === M && hr(u));
        }
        return () => {
          u.removeEventListener(Wa, b);
          const _ = u.ownerDocument, S = CustomEvent;
          setTimeout(() => {
            const A = new S(qa, is);
            u.addEventListener(qa, m), u.dispatchEvent(A), A.defaultPrevented || hr(M ?? _.body, { select: !0 }), u.removeEventListener(qa, m), ss.remove(T);
          }, 0);
        };
      }
    }, [u, b, m, T]);
    const $ = g.useCallback(
      (M) => {
        if (!n && !o || T.paused || M.nativeEvent.isComposing || M.keyCode === 229)
          return;
        const j = M.key === "Tab" && !M.altKey && !M.ctrlKey && !M.metaKey, _ = document.activeElement;
        if (j && _) {
          const S = M.currentTarget, [A, D] = Dd(S);
          A && D ? !M.shiftKey && _ === D ? (M.preventDefault(), n && hr(A, { select: !0 })) : M.shiftKey && _ === A && (M.preventDefault(), n && hr(D, { select: !0 })) : _ === S && M.preventDefault();
        }
      },
      [n, o, T.paused]
    );
    return /* @__PURE__ */ a(ur.div, { tabIndex: -1, ...f, ref: p, onKeyDown: $ });
  }, "FocusScope")
), Md = g.createContext(null);
function Zo({ registry: t, children: e }) {
  return t ? /* @__PURE__ */ a(Md.Provider, { value: t, children: e }) : e;
}
gt(Zo, "FocusScopeBranchProvider");
function Go() {
  const [t, e] = g.useState([]), r = g.useMemo(
    () => ({
      add: /* @__PURE__ */ gt((n) => e((o) => o.includes(n) ? o : [...o, n]), "add"),
      remove: /* @__PURE__ */ gt((n) => e((o) => o.filter((s) => s !== n)), "remove")
    }),
    []
  );
  return { nodes: t, registry: r };
}
gt(Go, "useFocusScopeBranchRegistry");
function jd(t) {
  const e = g.useContext(Md);
  g.useEffect(() => {
    if (!(!t || !e))
      return e.add(t), () => e.remove(t);
  }, [t, e]);
}
gt(jd, "useFocusScopeBranch");
function Bd(t, { select: e = !1 } = {}) {
  const r = document.activeElement;
  for (const n of t)
    if (hr(n, { select: e }), document.activeElement !== r) return;
}
gt(Bd, "focusFirst");
function Dd(t) {
  const e = Xo(t), r = wo(e, t), n = wo(e.reverse(), t);
  return [r, n];
}
gt(Dd, "getTabbableEdges");
function Xo(t) {
  const e = [], n = t.ownerDocument.createTreeWalker(t, NodeFilter.SHOW_ELEMENT, {
    acceptNode: /* @__PURE__ */ gt((o) => {
      const s = o.tagName === "INPUT" && o.type === "hidden";
      return o.disabled || o.hidden || s ? NodeFilter.FILTER_SKIP : o.tabIndex >= 0 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    }, "acceptNode")
  });
  for (; n.nextNode(); )
    e.push(n.currentNode);
  return e;
}
gt(Xo, "getTabbableCandidates");
function wo(t, e) {
  const r = typeof e.checkVisibility == "function" && e.checkVisibility({ checkVisibilityCSS: !0 });
  for (const n of t)
    if (!(r ? !n.checkVisibility({ checkVisibilityCSS: !0 }) : Ld(n, { upTo: e })))
      return n;
}
gt(wo, "findVisible");
function Ld(t, { upTo: e }) {
  if (getComputedStyle(t).visibility === "hidden") return !0;
  for (; t; ) {
    if (e !== void 0 && t === e) return !1;
    if (getComputedStyle(t).display === "none") return !0;
    t = t.parentElement;
  }
  return !1;
}
gt(Ld, "isHidden");
function zd(t) {
  return t.tagName === "INPUT" && typeof t.select == "function";
}
gt(zd, "isSelectableInput");
function hr(t, { select: e = !1 } = {}) {
  if (t && t.focus) {
    const n = (t.ownerDocument ?? document).activeElement;
    t.focus({ preventScroll: !0 }), t !== n && zd(t) && e && t.select();
  }
}
gt(hr, "focus");
var ss = Fd();
function Fd() {
  let t = [];
  return {
    add(e) {
      const r = t[0];
      e !== r && (r == null || r.pause()), t = ko(t, e), t.unshift(e);
    },
    remove(e) {
      var r;
      t = ko(t, e), (r = t[0]) == null || r.resume();
    }
  };
}
gt(Fd, "createFocusScopesStack");
function ko(t, e) {
  const r = [...t], n = r.indexOf(e);
  return n !== -1 && r.splice(n, 1), r;
}
gt(ko, "arrayRemove");
function Ud(t) {
  return t.filter((e) => e.tagName !== "A");
}
gt(Ud, "removeLinks");
var Bf = Object.defineProperty, Df = (t, e) => Bf(t, "name", { value: e, configurable: !0 }), Vd = /* @__PURE__ */ g.forwardRef(
  /* @__PURE__ */ Df(function(e, r) {
    var f;
    const { container: n, ...o } = e, [s, d] = g.useState(!1);
    Rt(() => d(!0), []);
    const l = n || s && ((f = globalThis == null ? void 0 : globalThis.document) == null ? void 0 : f.body);
    return l ? Lo.createPortal(/* @__PURE__ */ a(ur.div, { ...o, ref: r }), l) : null;
  }, "Portal")
), Lf = Object.defineProperty, kr = (t, e) => Lf(t, "name", { value: e, configurable: !0 });
function Hd(t, e) {
  return g.useReducer((r, n) => e[r][n] ?? r, t);
}
kr(Hd, "useStateMachine");
var zn = /* @__PURE__ */ kr((t) => {
  const { present: e, children: r } = t, n = Wd(e), o = typeof r == "function" ? r({ present: n.isPresent }) : g.Children.only(r), s = qd(n.ref, Zd(o));
  return typeof r == "function" || n.isPresent ? g.cloneElement(o, { ref: s }) : null;
}, "Presence");
function Wd(t) {
  const [e, r] = g.useState(), n = g.useRef(null), o = g.useRef(t), s = g.useRef("none"), d = g.useRef(void 0), l = t ? "mounted" : "unmounted", [f, u] = Hd(l, {
    mounted: {
      UNMOUNT: "unmounted",
      ANIMATION_OUT: "unmountSuspended"
    },
    unmountSuspended: {
      MOUNT: "mounted",
      ANIMATION_END: "unmounted"
    },
    unmounted: {
      MOUNT: "mounted"
    }
  });
  return g.useEffect(() => {
    f === "mounted" ? (s.current = d.current ?? nn(n.current), d.current = void 0) : s.current = "none";
  }, [f]), Rt(() => {
    const h = n.current, b = o.current;
    if (b !== t) {
      const C = s.current, p = nn(h);
      t ? (d.current = p, u("MOUNT")) : p === "none" || (h == null ? void 0 : h.display) === "none" ? u("UNMOUNT") : u(b && C !== p ? "ANIMATION_OUT" : "UNMOUNT"), o.current = t;
    }
  }, [t, u]), Rt(() => {
    if (e) {
      let h;
      const b = e.ownerDocument.defaultView ?? window, m = /* @__PURE__ */ kr((p) => {
        const k = nn(n.current).includes(CSS.escape(p.animationName));
        if (p.target === e && k && (u("ANIMATION_END"), !o.current)) {
          const T = e.style.animationFillMode;
          e.style.animationFillMode = "forwards", h = b.setTimeout(() => {
            e.style.animationFillMode === "forwards" && (e.style.animationFillMode = T);
          });
        }
      }, "handleAnimationEnd"), C = /* @__PURE__ */ kr((p) => {
        p.target === e && (s.current = nn(n.current));
      }, "handleAnimationStart");
      return e.addEventListener("animationstart", C), e.addEventListener("animationcancel", m), e.addEventListener("animationend", m), () => {
        b.clearTimeout(h), e.removeEventListener("animationstart", C), e.removeEventListener("animationcancel", m), e.removeEventListener("animationend", m);
      };
    } else
      u("ANIMATION_END");
  }, [e, u]), {
    isPresent: ["mounted", "unmountSuspended"].includes(f),
    ref: g.useCallback((h) => {
      if (h) {
        const b = getComputedStyle(h);
        n.current = b, d.current = nn(b);
      } else
        n.current = null;
      r(h);
    }, [])
  };
}
kr(Wd, "usePresence");
function No(t, e) {
  if (typeof t == "function")
    return t(e);
  t != null && (t.current = e);
}
kr(No, "setRef");
function qd(...t) {
  const e = g.useRef(t);
  return e.current = t, g.useCallback((r) => {
    const n = e.current;
    let o = !1;
    const s = n.map((d) => {
      const l = No(d, r);
      return !o && typeof l == "function" && (o = !0), l;
    });
    if (o)
      return () => {
        for (let d = 0; d < s.length; d++) {
          const l = s[d];
          typeof l == "function" ? l() : No(n[d], null);
        }
      };
  }, []);
}
kr(qd, "useStableComposedRefs");
function nn(t) {
  return (t == null ? void 0 : t.animationName) || "none";
}
kr(nn, "getAnimationName");
function Zd(t) {
  var n, o;
  let e = (n = Object.getOwnPropertyDescriptor(t.props, "ref")) == null ? void 0 : n.get, r = e && "isReactWarning" in e && e.isReactWarning;
  return r ? t.ref : (e = (o = Object.getOwnPropertyDescriptor(t, "ref")) == null ? void 0 : o.get, r = e && "isReactWarning" in e && e.isReactWarning, r ? t.props.ref : t.props.ref || t.ref);
}
kr(Zd, "getElementRef");
var zf = Object.defineProperty, Yo = (t, e) => zf(t, "name", { value: e, configurable: !0 }), Hn = 0, rr = null;
function Ff(t) {
  return Ea(), t.children;
}
Yo(Ff, "FocusGuards");
function Ea() {
  g.useEffect(() => {
    rr || (rr = { start: Co(), end: Co() });
    const { start: t, end: e } = rr;
    return document.body.firstElementChild !== t && document.body.insertAdjacentElement("afterbegin", t), document.body.lastElementChild !== e && document.body.insertAdjacentElement("beforeend", e), Hn++, () => {
      Hn === 1 && (rr == null || rr.start.remove(), rr == null || rr.end.remove(), rr = null), Hn = Math.max(0, Hn - 1);
    };
  }, []);
}
Yo(Ea, "useFocusGuards");
function Co() {
  const t = document.createElement("span");
  return t.setAttribute("data-radix-focus-guard", ""), t.tabIndex = 0, t.style.outline = "none", t.style.opacity = "0", t.style.position = "fixed", t.style.pointerEvents = "none", t;
}
Yo(Co, "createFocusGuard");
var ar = function() {
  return ar = Object.assign || function(e) {
    for (var r, n = 1, o = arguments.length; n < o; n++) {
      r = arguments[n];
      for (var s in r) Object.prototype.hasOwnProperty.call(r, s) && (e[s] = r[s]);
    }
    return e;
  }, ar.apply(this, arguments);
};
function Gd(t, e) {
  var r = {};
  for (var n in t) Object.prototype.hasOwnProperty.call(t, n) && e.indexOf(n) < 0 && (r[n] = t[n]);
  if (t != null && typeof Object.getOwnPropertySymbols == "function")
    for (var o = 0, n = Object.getOwnPropertySymbols(t); o < n.length; o++)
      e.indexOf(n[o]) < 0 && Object.prototype.propertyIsEnumerable.call(t, n[o]) && (r[n[o]] = t[n[o]]);
  return r;
}
function Uf(t, e, r) {
  if (r || arguments.length === 2) for (var n = 0, o = e.length, s; n < o; n++)
    (s || !(n in e)) && (s || (s = Array.prototype.slice.call(e, 0, n)), s[n] = e[n]);
  return t.concat(s || Array.prototype.slice.call(e));
}
var Qn = "right-scroll-bar-position", ea = "width-before-scroll-bar", Vf = "with-scroll-bars-hidden", Hf = "--removed-body-scroll-bar-size";
function Za(t, e) {
  return typeof t == "function" ? t(e) : t && (t.current = e), t;
}
function Wf(t, e) {
  var r = w(function() {
    return {
      // value
      value: t,
      // last callback
      callback: e,
      // "memoized" public interface
      facade: {
        get current() {
          return r.value;
        },
        set current(n) {
          var o = r.value;
          o !== n && (r.value = n, r.callback(n, o));
        }
      }
    };
  })[0];
  return r.callback = e, r.facade;
}
var qf = typeof window < "u" ? g.useLayoutEffect : g.useEffect, ds = /* @__PURE__ */ new WeakMap();
function Zf(t, e) {
  var r = Wf(null, function(n) {
    return t.forEach(function(o) {
      return Za(o, n);
    });
  });
  return qf(function() {
    var n = ds.get(r);
    if (n) {
      var o = new Set(n), s = new Set(t), d = r.current;
      o.forEach(function(l) {
        s.has(l) || Za(l, null);
      }), s.forEach(function(l) {
        o.has(l) || Za(l, d);
      });
    }
    ds.set(r, t);
  }, [t]), r;
}
function Gf(t) {
  return t;
}
function Xf(t, e) {
  e === void 0 && (e = Gf);
  var r = [], n = !1, o = {
    read: function() {
      if (n)
        throw new Error("Sidecar: could not `read` from an `assigned` medium. `read` could be used only with `useMedium`.");
      return r.length ? r[r.length - 1] : t;
    },
    useMedium: function(s) {
      var d = e(s, n);
      return r.push(d), function() {
        r = r.filter(function(l) {
          return l !== d;
        });
      };
    },
    assignSyncMedium: function(s) {
      for (n = !0; r.length; ) {
        var d = r;
        r = [], d.forEach(s);
      }
      r = {
        push: function(l) {
          return s(l);
        },
        filter: function() {
          return r;
        }
      };
    },
    assignMedium: function(s) {
      n = !0;
      var d = [];
      if (r.length) {
        var l = r;
        r = [], l.forEach(s), d = r;
      }
      var f = function() {
        var h = d;
        d = [], h.forEach(s);
      }, u = function() {
        return Promise.resolve().then(f);
      };
      u(), r = {
        push: function(h) {
          d.push(h), u();
        },
        filter: function(h) {
          return d = d.filter(h), r;
        }
      };
    }
  };
  return o;
}
function Yf(t) {
  t === void 0 && (t = {});
  var e = Xf(null);
  return e.options = ar({ async: !0, ssr: !1 }, t), e;
}
var Xd = function(t) {
  var e = t.sideCar, r = Gd(t, ["sideCar"]);
  if (!e)
    throw new Error("Sidecar: please provide `sideCar` property to import the right car");
  var n = e.read();
  if (!n)
    throw new Error("Sidecar medium not found");
  return g.createElement(n, ar({}, r));
};
Xd.isSideCarExport = !0;
function Kf(t, e) {
  return t.useMedium(e), Xd;
}
var Yd = Yf(), Ga = function() {
}, Pa = g.forwardRef(function(t, e) {
  var r = g.useRef(null), n = g.useState({
    onScrollCapture: Ga,
    onWheelCapture: Ga,
    onTouchMoveCapture: Ga
  }), o = n[0], s = n[1], d = t.forwardProps, l = t.children, f = t.className, u = t.removeScrollBar, h = t.enabled, b = t.shards, m = t.sideCar, C = t.noRelative, p = t.noIsolation, v = t.inert, k = t.allowPinchZoom, T = t.as, $ = T === void 0 ? "div" : T, M = t.gapMode, j = Gd(t, ["forwardProps", "children", "className", "removeScrollBar", "enabled", "shards", "sideCar", "noRelative", "noIsolation", "inert", "allowPinchZoom", "as", "gapMode"]), _ = m, S = Zf([r, e]), A = ar(ar({}, j), o);
  return g.createElement(
    g.Fragment,
    null,
    h && g.createElement(_, { sideCar: Yd, removeScrollBar: u, shards: b, noRelative: C, noIsolation: p, inert: v, setCallbacks: s, allowPinchZoom: !!k, lockRef: r, gapMode: M }),
    d ? g.cloneElement(g.Children.only(l), ar(ar({}, A), { ref: S })) : g.createElement($, ar({}, A, { className: f, ref: S }), l)
  );
});
Pa.defaultProps = {
  enabled: !0,
  removeScrollBar: !0,
  inert: !1
};
Pa.classNames = {
  fullWidth: ea,
  zeroRight: Qn
};
var Jf = function() {
  if (typeof __webpack_nonce__ < "u")
    return __webpack_nonce__;
};
function Qf() {
  if (!document)
    return null;
  var t = document.createElement("style");
  t.type = "text/css";
  var e = Jf();
  return e && t.setAttribute("nonce", e), t;
}
function em(t, e) {
  t.styleSheet ? t.styleSheet.cssText = e : t.appendChild(document.createTextNode(e));
}
function tm(t) {
  var e = document.head || document.getElementsByTagName("head")[0];
  e.appendChild(t);
}
var rm = function() {
  var t = 0, e = null;
  return {
    add: function(r) {
      t == 0 && (e = Qf()) && (em(e, r), tm(e)), t++;
    },
    remove: function() {
      t--, !t && e && (e.parentNode && e.parentNode.removeChild(e), e = null);
    }
  };
}, nm = function() {
  var t = rm();
  return function(e, r) {
    g.useEffect(function() {
      return t.add(e), function() {
        t.remove();
      };
    }, [e && r]);
  };
}, Kd = function() {
  var t = nm(), e = function(r) {
    var n = r.styles, o = r.dynamic;
    return t(n, o), null;
  };
  return e;
}, am = {
  left: 0,
  top: 0,
  right: 0,
  gap: 0
}, Xa = function(t) {
  return parseInt(t || "", 10) || 0;
}, om = function(t) {
  var e = window.getComputedStyle(document.body), r = e[t === "padding" ? "paddingLeft" : "marginLeft"], n = e[t === "padding" ? "paddingTop" : "marginTop"], o = e[t === "padding" ? "paddingRight" : "marginRight"];
  return [Xa(r), Xa(n), Xa(o)];
}, im = function(t) {
  if (t === void 0 && (t = "margin"), typeof window > "u")
    return am;
  var e = om(t), r = document.documentElement.clientWidth, n = window.innerWidth;
  return {
    left: e[0],
    top: e[1],
    right: e[2],
    gap: Math.max(0, n - r + e[2] - e[0])
  };
}, sm = Kd(), sn = "data-scroll-locked", dm = function(t, e, r, n) {
  var o = t.left, s = t.top, d = t.right, l = t.gap;
  return r === void 0 && (r = "margin"), `
  .`.concat(Vf, ` {
   overflow: hidden `).concat(n, `;
   padding-right: `).concat(l, "px ").concat(n, `;
  }
  body[`).concat(sn, `] {
    overflow: hidden `).concat(n, `;
    overscroll-behavior: contain;
    `).concat([
    e && "position: relative ".concat(n, ";"),
    r === "margin" && `
    padding-left: `.concat(o, `px;
    padding-top: `).concat(s, `px;
    padding-right: `).concat(d, `px;
    margin-left:0;
    margin-top:0;
    margin-right: `).concat(l, "px ").concat(n, `;
    `),
    r === "padding" && "padding-right: ".concat(l, "px ").concat(n, ";")
  ].filter(Boolean).join(""), `
  }
  
  .`).concat(Qn, ` {
    right: `).concat(l, "px ").concat(n, `;
  }
  
  .`).concat(ea, ` {
    margin-right: `).concat(l, "px ").concat(n, `;
  }
  
  .`).concat(Qn, " .").concat(Qn, ` {
    right: 0 `).concat(n, `;
  }
  
  .`).concat(ea, " .").concat(ea, ` {
    margin-right: 0 `).concat(n, `;
  }
  
  body[`).concat(sn, `] {
    `).concat(Hf, ": ").concat(l, `px;
  }
`);
}, ls = function() {
  var t = parseInt(document.body.getAttribute(sn) || "0", 10);
  return isFinite(t) ? t : 0;
}, lm = function() {
  g.useEffect(function() {
    return document.body.setAttribute(sn, (ls() + 1).toString()), function() {
      var t = ls() - 1;
      t <= 0 ? document.body.removeAttribute(sn) : document.body.setAttribute(sn, t.toString());
    };
  }, []);
}, cm = function(t) {
  var e = t.noRelative, r = t.noImportant, n = t.gapMode, o = n === void 0 ? "margin" : n;
  lm();
  var s = g.useMemo(function() {
    return im(o);
  }, [o]);
  return g.createElement(sm, { styles: dm(s, !e, o, r ? "" : "!important") });
}, _o = !1;
if (typeof window < "u")
  try {
    var Wn = Object.defineProperty({}, "passive", {
      get: function() {
        return _o = !0, !0;
      }
    });
    window.addEventListener("test", Wn, Wn), window.removeEventListener("test", Wn, Wn);
  } catch {
    _o = !1;
  }
var en = _o ? { passive: !1 } : !1, um = function(t) {
  return t.tagName === "TEXTAREA";
}, Jd = function(t, e) {
  if (!(t instanceof Element))
    return !1;
  var r = window.getComputedStyle(t);
  return (
    // not-not-scrollable
    r[e] !== "hidden" && // contains scroll inside self
    !(r.overflowY === r.overflowX && !um(t) && r[e] === "visible")
  );
}, fm = function(t) {
  return Jd(t, "overflowY");
}, mm = function(t) {
  return Jd(t, "overflowX");
}, cs = function(t, e) {
  var r = e.ownerDocument, n = e;
  do {
    typeof ShadowRoot < "u" && n instanceof ShadowRoot && (n = n.host);
    var o = Qd(t, n);
    if (o) {
      var s = el(t, n), d = s[1], l = s[2];
      if (d > l)
        return !0;
    }
    n = n.parentNode;
  } while (n && n !== r.body);
  return !1;
}, pm = function(t) {
  var e = t.scrollTop, r = t.scrollHeight, n = t.clientHeight;
  return [
    e,
    r,
    n
  ];
}, hm = function(t) {
  var e = t.scrollLeft, r = t.scrollWidth, n = t.clientWidth;
  return [
    e,
    r,
    n
  ];
}, Qd = function(t, e) {
  return t === "v" ? fm(e) : mm(e);
}, el = function(t, e) {
  return t === "v" ? pm(e) : hm(e);
}, vm = function(t, e) {
  return t === "h" && e === "rtl" ? -1 : 1;
}, bm = function(t, e, r, n, o) {
  var s = vm(t, window.getComputedStyle(e).direction), d = s * n, l = r.target, f = e.contains(l), u = !1, h = d > 0, b = 0, m = 0;
  do {
    if (!l)
      break;
    var C = el(t, l), p = C[0], v = C[1], k = C[2], T = v - k - s * p;
    (p || T) && Qd(t, l) && (b += T, m += p);
    var $ = l.parentNode;
    l = $ && $.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? $.host : $;
  } while (
    // portaled content
    !f && l !== document.body || // self content
    f && (e.contains(l) || e === l)
  );
  return (h && Math.abs(b) < 1 || !h && Math.abs(m) < 1) && (u = !0), u;
}, qn = function(t) {
  return "changedTouches" in t ? [t.changedTouches[0].clientX, t.changedTouches[0].clientY] : [0, 0];
}, us = function(t) {
  return [t.deltaX, t.deltaY];
}, fs = function(t) {
  return t && "current" in t ? t.current : t;
}, gm = function(t, e) {
  return t[0] === e[0] && t[1] === e[1];
}, xm = function(t) {
  return `
  .block-interactivity-`.concat(t, ` {pointer-events: none;}
  .allow-interactivity-`).concat(t, ` {pointer-events: all;}
`);
}, ym = 0, tn = [];
function wm(t) {
  var e = g.useRef([]), r = g.useRef([0, 0]), n = g.useRef(), o = g.useState(ym++)[0], s = g.useState(Kd)[0], d = g.useRef(t);
  g.useEffect(function() {
    d.current = t;
  }, [t]), g.useEffect(function() {
    if (t.inert) {
      document.body.classList.add("block-interactivity-".concat(o));
      var v = Uf([t.lockRef.current], (t.shards || []).map(fs), !0).filter(Boolean);
      return v.forEach(function(k) {
        return k.classList.add("allow-interactivity-".concat(o));
      }), function() {
        document.body.classList.remove("block-interactivity-".concat(o)), v.forEach(function(k) {
          return k.classList.remove("allow-interactivity-".concat(o));
        });
      };
    }
  }, [t.inert, t.lockRef.current, t.shards]);
  var l = g.useCallback(function(v, k) {
    if ("touches" in v && v.touches.length === 2 || v.type === "wheel" && v.ctrlKey)
      return !d.current.allowPinchZoom;
    var T = qn(v), $ = r.current, M = "deltaX" in v ? v.deltaX : $[0] - T[0], j = "deltaY" in v ? v.deltaY : $[1] - T[1], _, S = v.target, A = Math.abs(M) > Math.abs(j) ? "h" : "v";
    if ("touches" in v && A === "h" && S.type === "range")
      return !1;
    var D = window.getSelection(), G = D && D.anchorNode, Y = G ? G === S || G.contains(S) : !1;
    if (Y)
      return !1;
    var se = cs(A, S);
    if (!se)
      return !0;
    if (se ? _ = A : (_ = A === "v" ? "h" : "v", se = cs(A, S)), !se)
      return !1;
    if (!n.current && "changedTouches" in v && (M || j) && (n.current = _), !_)
      return !0;
    var B = n.current || _;
    return bm(B, k, v, B === "h" ? M : j);
  }, []), f = g.useCallback(function(v) {
    var k = v;
    if (!(!tn.length || tn[tn.length - 1] !== s)) {
      var T = "deltaY" in k ? us(k) : qn(k), $ = e.current.filter(function(_) {
        return _.name === k.type && (_.target === k.target || k.target === _.shadowParent) && gm(_.delta, T);
      })[0];
      if ($ && $.should) {
        k.cancelable && k.preventDefault();
        return;
      }
      if (!$) {
        var M = (d.current.shards || []).map(fs).filter(Boolean).filter(function(_) {
          return _.contains(k.target);
        }), j = M.length > 0 ? l(k, M[0]) : !d.current.noIsolation;
        j && k.cancelable && k.preventDefault();
      }
    }
  }, []), u = g.useCallback(function(v, k, T, $) {
    var M = { name: v, delta: k, target: T, should: $, shadowParent: km(T) };
    e.current.push(M), setTimeout(function() {
      e.current = e.current.filter(function(j) {
        return j !== M;
      });
    }, 1);
  }, []), h = g.useCallback(function(v) {
    r.current = qn(v), n.current = void 0;
  }, []), b = g.useCallback(function(v) {
    u(v.type, us(v), v.target, l(v, t.lockRef.current));
  }, []), m = g.useCallback(function(v) {
    u(v.type, qn(v), v.target, l(v, t.lockRef.current));
  }, []);
  g.useEffect(function() {
    return tn.push(s), t.setCallbacks({
      onScrollCapture: b,
      onWheelCapture: b,
      onTouchMoveCapture: m
    }), document.addEventListener("wheel", f, en), document.addEventListener("touchmove", f, en), document.addEventListener("touchstart", h, en), function() {
      tn = tn.filter(function(v) {
        return v !== s;
      }), document.removeEventListener("wheel", f, en), document.removeEventListener("touchmove", f, en), document.removeEventListener("touchstart", h, en);
    };
  }, []);
  var C = t.removeScrollBar, p = t.inert;
  return g.createElement(
    g.Fragment,
    null,
    p ? g.createElement(s, { styles: xm(o) }) : null,
    C ? g.createElement(cm, { noRelative: t.noRelative, gapMode: t.gapMode }) : null
  );
}
function km(t) {
  for (var e = null; t !== null; )
    t instanceof ShadowRoot && (e = t.host, t = t.host), t = t.parentNode;
  return e;
}
const Nm = Kf(Yd, wm);
var Ko = g.forwardRef(function(t, e) {
  return g.createElement(Pa, ar({}, t, { ref: e, sideCar: Nm }));
});
Ko.classNames = Pa.classNames;
var Cm = Object.defineProperty, Cr = (t, e) => Cm(t, "name", { value: e, configurable: !0 }), kn = /* @__PURE__ */ new WeakMap(), Zn = /* @__PURE__ */ new WeakMap(), Ya = 0, Ka = /* @__PURE__ */ new Map(), _m = /* @__PURE__ */ new Set([
  //
  "link",
  "meta",
  "noscript",
  "script",
  "style",
  "template"
]), Sm = "[aria-live], [data-radix-aria-hidden-exclude]", So = "radix-aria-hidden-exclude-mount", To = "radix-aria-hidden-exclude-unmount";
function Tm(t) {
  t.dispatchEvent(new Event(So, { bubbles: !0, composed: !0 }));
}
Cr(Tm, "notifyExcludedElementMounted");
function Em(t) {
  t.dispatchEvent(
    new Event(To, { bubbles: !0, composed: !0 })
  );
}
Cr(Em, "notifyExcludedElementUnmounting");
function Jo(t) {
  return t && (t.host || Jo(t.parentNode));
}
Cr(Jo, "unwrapHost");
function tl(t, e) {
  const r = /* @__PURE__ */ new Set();
  for (const n of e)
    if (t.contains(n))
      r.add(n);
    else {
      const o = Jo(n);
      o && t.contains(o) && r.add(o);
    }
  return r;
}
Cr(tl, "correctTargets");
function Qo(t, e, r, n) {
  const o = tl(e, t), s = Ka.get(r) ?? /* @__PURE__ */ new WeakMap();
  Ka.set(r, s);
  const d = /* @__PURE__ */ new Set(), l = /* @__PURE__ */ new WeakSet(), f = new Set(o);
  for (const _ of e.querySelectorAll(Sm))
    f.add(_);
  let u = /* @__PURE__ */ new Set(), h = /* @__PURE__ */ new Set(), b = !1;
  return m(e, f), Ya++, e.addEventListener(So, T), e.addEventListener(To, $), () => {
    b = !0, e.removeEventListener(So, T), e.removeEventListener(To, $);
    for (const _ of d)
      p(_);
    Ya--, Ya || (kn = /* @__PURE__ */ new WeakMap(), Zn = /* @__PURE__ */ new WeakMap(), Ka.clear());
  };
  function m(_, S) {
    u = /* @__PURE__ */ new Set(), h = new Set(f);
    for (const A of S)
      M(A);
    j(_), u.clear(), h.clear();
  }
  function C(_) {
    const S = _.getAttribute(n), A = n === "inert" ? S !== null : S !== null && S !== "false", D = (kn.get(_) || 0) + 1, G = (s.get(_) || 0) + 1;
    kn.set(_, D), s.set(_, G), d.add(_), D === 1 && A && Zn.set(_, !0), G === 1 && _.setAttribute(r, "true"), A || _.setAttribute(n, "true");
  }
  function p(_) {
    const S = kn.get(_) - 1, A = s.get(_) - 1;
    kn.set(_, S), s.set(_, A), d.delete(_), S || (Zn.has(_) || _.removeAttribute(n), Zn.delete(_)), A || _.removeAttribute(r);
  }
  function v(_) {
    for (const S of f)
      if (_.contains(S))
        return !0;
    return !1;
  }
  function k(_) {
    for (const S of f)
      if (S.contains(_))
        return !0;
    return !1;
  }
  function T(_) {
    const S = _.target;
    let A = null, D = !1, G = S;
    for (; G && G !== e; ) {
      if (d.has(G)) {
        A = G;
        break;
      }
      l.has(G) && (D = !0), G = G.parentElement;
    }
    A ? (f.add(S), p(A), m(A, [S])) : D && f.add(S);
  }
  function $(_) {
    const S = _.target;
    if (!f.has(S))
      return;
    const A = [];
    let D = S.parentElement;
    for (; D && D !== e; )
      A.push(D), D = D.parentElement;
    queueMicrotask(() => {
      if (b || S.isConnected)
        return;
      f.delete(S);
      let G = null;
      for (const Y of A)
        if (Y.isConnected) {
          if (v(Y) || k(Y))
            break;
          l.has(Y) && (G = Y);
        }
      if (G) {
        for (const Y of d)
          G.contains(Y) && p(Y);
        C(G);
      }
    });
  }
  function M(_) {
    !_ || u.has(_) || (u.add(_), M(_.parentNode));
  }
  function j(_) {
    if (!(!_ || h.has(_))) {
      l.add(_);
      for (const S of _.children)
        if (!_m.has(S.localName))
          if (u.has(S))
            j(S);
          else
            try {
              C(S);
            } catch {
            }
    }
  }
}
Cr(Qo, "applyAttributeToOthers");
function Aa(t, e, r = "data-aria-hidden") {
  return Qo(t, e, r, "aria-hidden");
}
Cr(Aa, "hideOthers");
function rl(t, e, r = "data-inert-ed") {
  return Qo(t, e, r, "inert");
}
Cr(rl, "inertOthers");
function nl() {
  return typeof HTMLElement < "u" && HTMLElement.prototype.hasOwnProperty("inert");
}
Cr(nl, "supportsInert");
function Pm(t, e, r = "data-suppressed") {
  return (nl() ? rl : Aa)(t, e, r);
}
Cr(Pm, "suppressOthers");
var Am = Object.defineProperty, jt = (t, e) => Am(t, "name", { value: e, configurable: !0 }), ei = "Dialog", [al, Yb] = /* @__PURE__ */ Sa(ei), [Rm, _r] = al(ei), Gt = /* @__PURE__ */ jt((t) => {
  const {
    __scopeDialog: e,
    children: r,
    open: n,
    defaultOpen: o,
    onOpenChange: s,
    modal: d = !0
  } = t, l = g.useRef(null), f = g.useRef(null), { nodes: u, registry: h } = Go(), [b, m] = Ho({
    prop: n,
    defaultProp: o ?? !1,
    onChange: s,
    caller: ei
  }), C = on(), p = on(), [v, k] = g.useState(C), [T, $] = g.useState(p), [M, j] = g.useState(() => /* @__PURE__ */ new Set()), [_, S] = g.useState(0);
  return /* @__PURE__ */ a(
    Rm,
    {
      scope: e,
      triggerRef: l,
      contentRef: f,
      contentId: T || p,
      setContentId: $,
      titleId: v || C,
      setTitleId: k,
      descriptionIds: M,
      setDescriptionIds: j,
      titlePresent: _ > 0,
      descriptionPresent: M.size > 0,
      setTitleCount: S,
      open: b,
      onOpenChange: m,
      onOpenToggle: g.useCallback(() => m((A) => !A), [m]),
      modal: d,
      branchNodes: u,
      branchRegistry: h,
      children: r
    }
  );
}, "Dialog"), ol = "DialogPortal", [Im, il] = al(ol, {
  forceMount: void 0
}), Xt = /* @__PURE__ */ jt((t) => {
  const { __scopeDialog: e, forceMount: r, children: n, container: o } = t, s = _r(ol, e);
  return /* @__PURE__ */ a(Im, { scope: e, forceMount: r, children: g.Children.map(n, (d) => /* @__PURE__ */ a(zn, { present: r || s.open, children: /* @__PURE__ */ a(Vd, { asChild: !0, container: o, children: d }) })) });
}, "DialogPortal"), Eo = "DialogOverlay", Yt = /* @__PURE__ */ g.forwardRef(
  /* @__PURE__ */ jt(function(e, r) {
    const n = il(Eo, e.__scopeDialog), { forceMount: o = n.forceMount, ...s } = e, d = _r(Eo, e.__scopeDialog);
    return d.modal ? /* @__PURE__ */ a(zn, { present: o || d.open, children: /* @__PURE__ */ a($m, { ...s, ref: r }) }) : null;
  }, "DialogOverlay")
), Om = /* @__PURE__ */ Ta("DialogOverlay.RemoveScroll"), $m = /* @__PURE__ */ g.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ jt(function(e, r) {
    const { __scopeDialog: n, ...o } = e, s = _r(Eo, n), d = Rd(), l = Qt(r, d);
    return (
      // Make sure `Content` is scrollable even when it doesn't live inside
      // `RemoveScroll` (eg. when `Overlay` and `Content` are siblings). Nested
      // layers are registered as branches and added as shards so they remain
      // scrollable too. See https://github.com/radix-ui/primitives/issues/3423
      /* @__PURE__ */ a(
        Ko,
        {
          as: Om,
          allowPinchZoom: !0,
          shards: g.useMemo(
            () => [s.contentRef, ...s.branchNodes.map((f) => ({ current: f }))],
            [s.contentRef, s.branchNodes]
          ),
          children: /* @__PURE__ */ a(
            ur.div,
            {
              "data-state": ti(s.open),
              ...o,
              ref: l,
              style: { pointerEvents: "auto", ...o.style }
            }
          )
        }
      )
    );
  }, "DialogOverlayImpl")
), An = "DialogContent", Kt = /* @__PURE__ */ g.forwardRef(
  /* @__PURE__ */ jt(function(e, r) {
    const n = il(An, e.__scopeDialog), { forceMount: o = n.forceMount, ...s } = e, d = _r(An, e.__scopeDialog);
    return /* @__PURE__ */ a(zn, { present: o || d.open, children: d.modal ? /* @__PURE__ */ a(Mm, { ...s, ref: r }) : /* @__PURE__ */ a(jm, { ...s, ref: r }) });
  }, "DialogContent")
), Mm = /* @__PURE__ */ g.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ jt(function(e, r) {
    const n = _r(An, e.__scopeDialog), o = g.useRef(null), s = Qt(r, n.contentRef, o);
    return g.useEffect(() => {
      const d = o.current;
      if (d) {
        const l = d.ownerDocument;
        return Aa(/* @__PURE__ */ new Set([d]), l.body);
      }
    }, []), /* @__PURE__ */ a(
      sl,
      {
        ...e,
        ref: s,
        trapFocus: n.open,
        disableOutsidePointerEvents: n.open,
        onCloseAutoFocus: Vt(e.onCloseAutoFocus, (d) => {
          var l;
          d.preventDefault(), (l = n.triggerRef.current) == null || l.focus();
        }),
        onPointerDownOutside: Vt(e.onPointerDownOutside, (d) => {
          const l = d.detail.originalEvent, f = l.button === 0 && l.ctrlKey === !0;
          (l.button === 2 || f) && d.preventDefault();
        }),
        onFocusOutside: Vt(
          e.onFocusOutside,
          (d) => d.preventDefault()
        )
      }
    );
  }, "DialogContentModal")
), jm = /* @__PURE__ */ g.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ jt(function(e, r) {
    const n = _r(An, e.__scopeDialog), o = g.useRef(!1), s = g.useRef(!1);
    return /* @__PURE__ */ a(
      sl,
      {
        ...e,
        ref: r,
        trapFocus: !1,
        disableOutsidePointerEvents: !1,
        onCloseAutoFocus: (d) => {
          var l, f;
          (l = e.onCloseAutoFocus) == null || l.call(e, d), d.defaultPrevented || (o.current || (f = n.triggerRef.current) == null || f.focus(), d.preventDefault()), o.current = !1, s.current = !1;
        },
        onInteractOutside: (d) => {
          var u, h;
          (u = e.onInteractOutside) == null || u.call(e, d), d.defaultPrevented || (o.current = !0, d.detail.originalEvent.type === "pointerdown" && (s.current = !0));
          const l = d.target;
          ((h = n.triggerRef.current) == null ? void 0 : h.contains(l)) && d.preventDefault(), d.detail.originalEvent.type === "focusin" && s.current && d.preventDefault();
        }
      }
    );
  }, "DialogContentNonModal")
), sl = /* @__PURE__ */ g.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ jt(function(e, r) {
    const {
      __scopeDialog: n,
      trapFocus: o,
      onOpenAutoFocus: s,
      onCloseAutoFocus: d,
      "aria-describedby": l,
      children: f,
      id: u,
      ...h
    } = e, b = _r(An, n);
    Ea();
    const { setContentId: m } = b;
    return Rt(() => (m(ri(u) || void 0), () => m(void 0)), [u, m]), /* @__PURE__ */ a(Zo, { registry: b.branchRegistry, children: /* @__PURE__ */ a(
      $d,
      {
        asChild: !0,
        loop: !0,
        trapped: o,
        branches: b.branchNodes,
        onMountAutoFocus: s,
        onUnmountAutoFocus: d,
        children: /* @__PURE__ */ a(
          Ad,
          {
            role: "dialog",
            id: b.contentId,
            "aria-labelledby": b.titlePresent ? b.titleId : void 0,
            "aria-describedby": b.descriptionPresent ? dl(l, ...b.descriptionIds) : l,
            "data-state": ti(b.open),
            ...h,
            ref: r,
            deferPointerDownOutside: !0,
            onDismiss: () => b.onOpenChange(!1),
            children: f
          }
        )
      }
    ) });
  }, "DialogContentImpl")
), Jt = /* @__PURE__ */ g.forwardRef(
  /* @__PURE__ */ jt(function(e, r) {
    const { __scopeDialog: n, id: o, ...s } = e, d = _r("DialogTitle", n), { setTitleCount: l, setTitleId: f } = d;
    return Rt(() => (l((u) => u + 1), () => l((u) => u - 1)), [l]), Rt(() => (f(ri(o) || void 0), () => f(void 0)), [o, f]), /* @__PURE__ */ a(ur.h2, { id: d.titleId, ...s, ref: r });
  }, "DialogTitle")
), Bm = "DialogClose", At = /* @__PURE__ */ g.forwardRef(
  /* @__PURE__ */ jt(function(e, r) {
    const { __scopeDialog: n, ...o } = e, s = _r(Bm, n);
    return /* @__PURE__ */ a(
      ur.button,
      {
        type: "button",
        ...o,
        ref: r,
        onClick: Vt(e.onClick, () => s.onOpenChange(!1))
      }
    );
  }, "DialogClose")
);
function dl(...t) {
  const e = /* @__PURE__ */ new Set();
  for (const r of t)
    if (typeof r == "string")
      for (const n of r.trim().split(/\s+/))
        n && e.add(n);
  return e.size > 0 ? Array.from(e).join(" ") : void 0;
}
jt(dl, "concatAriaDescribedby");
function ti(t) {
  return t ? "open" : "closed";
}
jt(ti, "getState");
function ri(t) {
  return typeof t == "number" ? String(t) : t;
}
jt(ri, "toValidId");
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Dm = (t) => t.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase(), ll = (...t) => t.filter((e, r, n) => !!e && e.trim() !== "" && n.indexOf(e) === r).join(" ").trim();
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
var Lm = {
  xmlns: "http://www.w3.org/2000/svg",
  width: 24,
  height: 24,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round"
};
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const zm = Zs(
  ({
    color: t = "currentColor",
    size: e = 24,
    strokeWidth: r = 2,
    absoluteStrokeWidth: n,
    className: o = "",
    children: s,
    iconNode: d,
    ...l
  }, f) => oo(
    "svg",
    {
      ref: f,
      ...Lm,
      width: e,
      height: e,
      stroke: t,
      strokeWidth: n ? Number(r) * 24 / Number(e) : r,
      className: ll("lucide", o),
      ...l
    },
    [
      ...d.map(([u, h]) => oo(u, h)),
      ...Array.isArray(s) ? s : [s]
    ]
  )
);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const J = (t, e) => {
  const r = Zs(
    ({ className: n, ...o }, s) => oo(zm, {
      ref: s,
      iconNode: e,
      className: ll(`lucide-${Dm(t)}`, n),
      ...o
    })
  );
  return r.displayName = `${t}`, r;
};
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Fm = [
  ["path", { d: "M17 12H7", key: "16if0g" }],
  ["path", { d: "M19 18H5", key: "18s9l3" }],
  ["path", { d: "M21 6H3", key: "1jwq7v" }]
], Um = J("AlignCenter", Fm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Vm = [
  ["path", { d: "M15 12H3", key: "6jk70r" }],
  ["path", { d: "M17 18H3", key: "1amg6g" }],
  ["path", { d: "M21 6H3", key: "1jwq7v" }]
], Hm = J("AlignLeft", Vm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Wm = [
  ["path", { d: "M21 12H9", key: "dn1m92" }],
  ["path", { d: "M21 18H7", key: "1ygte8" }],
  ["path", { d: "M21 6H3", key: "1jwq7v" }]
], qm = J("AlignRight", Wm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Zm = [
  ["rect", { width: "20", height: "5", x: "2", y: "3", rx: "1", key: "1wp1u1" }],
  ["path", { d: "M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8", key: "1s80jp" }],
  ["path", { d: "M10 12h4", key: "a56b0p" }]
], ms = J("Archive", Zm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Gm = [
  ["path", { d: "M12 5v14", key: "s699le" }],
  ["path", { d: "m19 12-7 7-7-7", key: "1idqje" }]
], Xm = J("ArrowDown", Gm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ym = [
  ["path", { d: "m12 19-7-7 7-7", key: "1l729n" }],
  ["path", { d: "M19 12H5", key: "x3x0zl" }]
], Km = J("ArrowLeft", Ym);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Jm = [
  ["path", { d: "M7 7h10v10", key: "1tivn9" }],
  ["path", { d: "M7 17 17 7", key: "1vkiza" }]
], ps = J("ArrowUpRight", Jm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Qm = [
  ["path", { d: "m5 12 7-7 7 7", key: "hav0vg" }],
  ["path", { d: "M12 19V5", key: "x0mq9r" }]
], ep = J("ArrowUp", Qm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const tp = [
  ["path", { d: "M12 8V4H8", key: "hb8ula" }],
  ["rect", { width: "16", height: "12", x: "4", y: "8", rx: "2", key: "enze0r" }],
  ["path", { d: "M2 14h2", key: "vft8re" }],
  ["path", { d: "M20 14h2", key: "4cs60a" }],
  ["path", { d: "M15 13v2", key: "1xurst" }],
  ["path", { d: "M9 13v2", key: "rq6x2g" }]
], un = J("Bot", tp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const rp = [
  ["path", { d: "M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z", key: "1b4qmf" }],
  ["path", { d: "M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2", key: "i71pzd" }],
  ["path", { d: "M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2", key: "10jefs" }],
  ["path", { d: "M10 6h4", key: "1itunk" }],
  ["path", { d: "M10 10h4", key: "tcdvrf" }],
  ["path", { d: "M10 14h4", key: "kelpxr" }],
  ["path", { d: "M10 18h4", key: "1ulq68" }]
], ni = J("Building2", rp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const np = [
  ["path", { d: "M8 2v4", key: "1cmpym" }],
  ["path", { d: "M16 2v4", key: "4m81vk" }],
  ["rect", { width: "18", height: "18", x: "3", y: "4", rx: "2", key: "1hopcy" }],
  ["path", { d: "M3 10h18", key: "8toen8" }]
], ap = J("Calendar", np);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const op = [["path", { d: "M20 6 9 17l-5-5", key: "1gmf2c" }]], pa = J("Check", op);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const ip = [["path", { d: "m6 9 6 6 6-6", key: "qrunsl" }]], ai = J("ChevronDown", ip);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const sp = [["path", { d: "m15 18-6-6 6-6", key: "1wnfg3" }]], dp = J("ChevronLeft", sp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const lp = [["path", { d: "m9 18 6-6-6-6", key: "mthhwq" }]], cp = J("ChevronRight", lp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const up = [["path", { d: "m18 15-6-6-6 6", key: "153udz" }]], oi = J("ChevronUp", up);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const fp = [
  ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
  ["path", { d: "m9 12 2 2 4-4", key: "dzmm74" }]
], Fr = J("CircleCheck", fp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const mp = [
  ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
  ["polyline", { points: "12 6 12 12 16 14", key: "68esgv" }]
], Po = J("Clock", mp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const pp = [
  ["rect", { width: "14", height: "14", x: "8", y: "8", rx: "2", ry: "2", key: "17jyea" }],
  ["path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2", key: "zix9uf" }]
], hs = J("Copy", pp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const hp = [
  ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", key: "ih7n3h" }],
  ["polyline", { points: "7 10 12 15 17 10", key: "2ggqvy" }],
  ["line", { x1: "12", x2: "12", y1: "15", y2: "3", key: "1vk2je" }]
], Ao = J("Download", hp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const vp = [
  ["path", { d: "M15 3h6v6", key: "1q9fwt" }],
  ["path", { d: "M10 14 21 3", key: "gplh6r" }],
  ["path", { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6", key: "a6xqqp" }]
], Ro = J("ExternalLink", vp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const bp = [
  [
    "path",
    {
      d: "M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49",
      key: "ct8e1f"
    }
  ],
  ["path", { d: "M14.084 14.158a3 3 0 0 1-4.242-4.242", key: "151rxh" }],
  [
    "path",
    {
      d: "M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143",
      key: "13bj9a"
    }
  ],
  ["path", { d: "m2 2 20 20", key: "1ooewy" }]
], cl = J("EyeOff", bp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const gp = [
  [
    "path",
    {
      d: "M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0",
      key: "1nclc0"
    }
  ],
  ["circle", { cx: "12", cy: "12", r: "3", key: "1v7zrd" }]
], Ra = J("Eye", gp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const xp = [
  ["path", { d: "M12.5 22H18a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v9.5", key: "1couwa" }],
  ["path", { d: "M14 2v4a2 2 0 0 0 2 2h4", key: "tnqrlb" }],
  [
    "path",
    {
      d: "M13.378 15.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z",
      key: "1y4qbx"
    }
  ]
], yp = J("FilePen", xp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const wp = [
  [
    "path",
    {
      d: "m18 5-2.414-2.414A2 2 0 0 0 14.172 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2",
      key: "142zxg"
    }
  ],
  [
    "path",
    {
      d: "M21.378 12.626a1 1 0 0 0-3.004-3.004l-4.01 4.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z",
      key: "2t3380"
    }
  ],
  ["path", { d: "M8 18h1", key: "13wk12" }]
], kp = J("FilePenLine", wp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Np = [
  ["path", { d: "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z", key: "1rqfz7" }],
  ["path", { d: "M14 2v4a2 2 0 0 0 2 2h4", key: "tnqrlb" }],
  ["path", { d: "M10 9H8", key: "b1mrlr" }],
  ["path", { d: "M16 13H8", key: "t4e002" }],
  ["path", { d: "M16 17H8", key: "z1uh3a" }]
], Ia = J("FileText", Np);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Cp = [
  ["polyline", { points: "15 17 20 12 15 7", key: "1w3sku" }],
  ["path", { d: "M4 18v-2a4 4 0 0 1 4-4h12", key: "jmiej9" }]
], _p = J("Forward", Cp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Sp = [
  ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
  ["path", { d: "M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20", key: "13o1zl" }],
  ["path", { d: "M2 12h20", key: "9i4pu4" }]
], Tp = J("Globe", Sp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ep = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "afitv7" }],
  ["path", { d: "M3 9h18", key: "1pudct" }],
  ["path", { d: "M3 15h18", key: "5xshup" }],
  ["path", { d: "M9 3v18", key: "fh3hqa" }],
  ["path", { d: "M15 3v18", key: "14nvp0" }]
], Pp = J("Grid3x3", Ep);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ap = [
  ["path", { d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", key: "1357e3" }],
  ["path", { d: "M3 3v5h5", key: "1xhq8a" }],
  ["path", { d: "M12 7v5l4 2", key: "1fdv2h" }]
], Rp = J("History", Ap);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ip = [
  ["path", { d: "M16 10h2", key: "8sgtl7" }],
  ["path", { d: "M16 14h2", key: "epxaof" }],
  ["path", { d: "M6.17 15a3 3 0 0 1 5.66 0", key: "n6f512" }],
  ["circle", { cx: "9", cy: "11", r: "2", key: "yxgjnd" }],
  ["rect", { x: "2", y: "5", width: "20", height: "14", rx: "2", key: "qneu4z" }]
], Tn = J("IdCard", Ip);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Op = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", ry: "2", key: "1m3agn" }],
  ["circle", { cx: "9", cy: "9", r: "2", key: "af1f0g" }],
  ["path", { d: "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21", key: "1xmnt7" }]
], $p = J("Image", Op);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Mp = [
  ["polyline", { points: "22 12 16 12 14 15 10 15 8 12 2 12", key: "o97t9d" }],
  [
    "path",
    {
      d: "M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z",
      key: "oot6mr"
    }
  ]
], jp = J("Inbox", Mp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Bp = [
  [
    "path",
    {
      d: "M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z",
      key: "1s6t7t"
    }
  ],
  ["circle", { cx: "16.5", cy: "7.5", r: ".5", fill: "currentColor", key: "w0ekpg" }]
], vs = J("KeyRound", Bp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Dp = [
  ["rect", { width: "18", height: "11", x: "3", y: "11", rx: "2", ry: "2", key: "1w4ew1" }],
  ["path", { d: "M7 11V7a5 5 0 0 1 10 0v4", key: "fwvmzm" }]
], Lp = J("Lock", Dp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const zp = [
  [
    "path",
    {
      d: "M21.2 8.4c.5.38.8.97.8 1.6v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V10a2 2 0 0 1 .8-1.6l8-6a2 2 0 0 1 2.4 0l8 6Z",
      key: "1jhwl8"
    }
  ],
  ["path", { d: "m22 10-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 10", key: "1qfld7" }]
], Fp = J("MailOpen", zp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Up = [
  ["rect", { width: "20", height: "16", x: "2", y: "4", rx: "2", key: "18n3k1" }],
  ["path", { d: "m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7", key: "1ocrg3" }]
], ha = J("Mail", Up);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Vp = [
  ["line", { x1: "4", x2: "20", y1: "12", y2: "12", key: "1e0a9i" }],
  ["line", { x1: "4", x2: "20", y1: "6", y2: "6", key: "1owob3" }],
  ["line", { x1: "4", x2: "20", y1: "18", y2: "18", key: "yk5zj1" }]
], Hp = J("Menu", Vp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Wp = [
  ["rect", { width: "20", height: "14", x: "2", y: "3", rx: "2", key: "48i651" }],
  ["line", { x1: "8", x2: "16", y1: "21", y2: "21", key: "1svkeh" }],
  ["line", { x1: "12", x2: "12", y1: "17", y2: "21", key: "vw1qmm" }]
], qp = J("Monitor", Wp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Zp = [
  ["path", { d: "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z", key: "a7tn18" }]
], Gp = J("Moon", Zp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Xp = [
  ["path", { d: "M12 16h.01", key: "1drbdi" }],
  ["path", { d: "M12 8v4", key: "1got3b" }],
  [
    "path",
    {
      d: "M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z",
      key: "1fd625"
    }
  ]
], bs = J("OctagonAlert", Xp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Yp = [
  ["path", { d: "M13.234 20.252 21 12.3", key: "1cbrk9" }],
  [
    "path",
    {
      d: "m16 6-8.414 8.586a2 2 0 0 0 0 2.828 2 2 0 0 0 2.828 0l8.414-8.586a4 4 0 0 0 0-5.656 4 4 0 0 0-5.656 0l-8.415 8.585a6 6 0 1 0 8.486 8.486",
      key: "1pkts6"
    }
  ]
], ul = J("Paperclip", Yp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Kp = [
  [
    "path",
    {
      d: "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z",
      key: "1a8usu"
    }
  ],
  ["path", { d: "m15 5 4 4", key: "1mk7zo" }]
], gs = J("Pencil", Kp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Jp = [
  [
    "path",
    {
      d: "M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z",
      key: "foiqr5"
    }
  ],
  ["path", { d: "M14.05 2a9 9 0 0 1 8 7.94", key: "vmijpz" }],
  ["path", { d: "M14.05 6A5 5 0 0 1 18 10", key: "13nbpp" }]
], Qp = J("PhoneCall", Jp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const eh = [
  [
    "path",
    {
      d: "M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z",
      key: "foiqr5"
    }
  ]
], fl = J("Phone", eh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const th = [
  ["path", { d: "M5 12h14", key: "1ays0h" }],
  ["path", { d: "M12 5v14", key: "s699le" }]
], Rn = J("Plus", th);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const rh = [
  ["path", { d: "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8", key: "v9h5vc" }],
  ["path", { d: "M21 3v5h-5", key: "1q7to0" }],
  ["path", { d: "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16", key: "3uifl3" }],
  ["path", { d: "M8 16H3v5", key: "1cv678" }]
], In = J("RefreshCw", rh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const nh = [
  ["polyline", { points: "7 17 2 12 7 7", key: "t83bqg" }],
  ["polyline", { points: "12 17 7 12 12 7", key: "1g4ajm" }],
  ["path", { d: "M22 18v-2a4 4 0 0 0-4-4H7", key: "1fcyog" }]
], ah = J("ReplyAll", nh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const oh = [
  ["polyline", { points: "9 17 4 12 9 7", key: "hvgpf2" }],
  ["path", { d: "M20 18v-2a4 4 0 0 0-4-4H4", key: "5vmcpk" }]
], ih = J("Reply", oh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const sh = [
  ["path", { d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", key: "1357e3" }],
  ["path", { d: "M3 3v5h5", key: "1xhq8a" }]
], dh = J("RotateCcw", sh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const lh = [
  [
    "path",
    {
      d: "M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z",
      key: "1ffxy3"
    }
  ],
  ["path", { d: "m21.854 2.147-10.94 10.939", key: "12cjpa" }]
], ml = J("Send", lh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const ch = [
  [
    "path",
    {
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "oel41y"
    }
  ],
  ["path", { d: "M12 8v4", key: "1got3b" }],
  ["path", { d: "M12 16h.01", key: "1drbdi" }]
], pl = J("ShieldAlert", ch);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const uh = [
  [
    "path",
    {
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "oel41y"
    }
  ],
  ["path", { d: "m9 12 2 2 4-4", key: "dzmm74" }]
], Oa = J("ShieldCheck", uh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const fh = [
  ["path", { d: "m2 2 20 20", key: "1ooewy" }],
  [
    "path",
    {
      d: "M5 5a1 1 0 0 0-1 1v7c0 5 3.5 7.5 7.67 8.94a1 1 0 0 0 .67.01c2.35-.82 4.48-1.97 5.9-3.71",
      key: "1jlk70"
    }
  ],
  [
    "path",
    {
      d: "M9.309 3.652A12.252 12.252 0 0 0 11.24 2.28a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1v7a9.784 9.784 0 0 1-.08 1.264",
      key: "18rp1v"
    }
  ]
], mh = J("ShieldOff", fh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const ph = [
  [
    "path",
    {
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "oel41y"
    }
  ],
  ["path", { d: "M9.1 9a3 3 0 0 1 5.82 1c0 2-3 3-3 3", key: "mhlwft" }],
  ["path", { d: "M12 17h.01", key: "p32p05" }]
], hl = J("ShieldQuestion", ph);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const hh = [
  ["rect", { width: "14", height: "20", x: "5", y: "2", rx: "2", ry: "2", key: "1yt0o3" }],
  ["path", { d: "M12 18h.01", key: "mhygvu" }]
], vh = J("Smartphone", hh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const bh = [
  [
    "path",
    {
      d: "M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z",
      key: "4pj2yx"
    }
  ],
  ["path", { d: "M20 3v4", key: "1olli1" }],
  ["path", { d: "M22 5h-4", key: "1gvqau" }],
  ["path", { d: "M4 17v2", key: "vumght" }],
  ["path", { d: "M5 18H3", key: "zchphs" }]
], Io = J("Sparkles", bh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const gh = [
  [
    "path",
    {
      d: "M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z",
      key: "r04s7s"
    }
  ]
], xs = J("Star", gh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const xh = [
  ["circle", { cx: "12", cy: "12", r: "4", key: "4exip2" }],
  ["path", { d: "M12 2v2", key: "tus03m" }],
  ["path", { d: "M12 20v2", key: "1lh1kg" }],
  ["path", { d: "m4.93 4.93 1.41 1.41", key: "149t6j" }],
  ["path", { d: "m17.66 17.66 1.41 1.41", key: "ptbguv" }],
  ["path", { d: "M2 12h2", key: "1t8f8n" }],
  ["path", { d: "M20 12h2", key: "1q8mjw" }],
  ["path", { d: "m6.34 17.66-1.41 1.41", key: "1m8zz5" }],
  ["path", { d: "m19.07 4.93-1.41 1.41", key: "1shlcs" }]
], yh = J("Sun", xh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const wh = [
  [
    "path",
    {
      d: "M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z",
      key: "vktsd0"
    }
  ],
  ["circle", { cx: "7.5", cy: "7.5", r: ".5", fill: "currentColor", key: "kqv944" }]
], kh = J("Tag", wh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Nh = [
  ["polyline", { points: "4 17 10 11 4 5", key: "akl6gq" }],
  ["line", { x1: "12", x2: "20", y1: "19", y2: "19", key: "q2wloq" }]
], ys = J("Terminal", Nh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ch = [
  ["path", { d: "M3 6h18", key: "d0wm0j" }],
  ["path", { d: "M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6", key: "4alrt4" }],
  ["path", { d: "M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2", key: "v07s0e" }],
  ["line", { x1: "10", x2: "10", y1: "11", y2: "17", key: "1uufr5" }],
  ["line", { x1: "14", x2: "14", y1: "11", y2: "17", key: "xtxkd" }]
], Oo = J("Trash2", Ch);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const _h = [
  [
    "path",
    {
      d: "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3",
      key: "wmoenq"
    }
  ],
  ["path", { d: "M12 9v4", key: "juzpu7" }],
  ["path", { d: "M12 17h.01", key: "p32p05" }]
], fn = J("TriangleAlert", _h);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Sh = [
  [
    "path",
    {
      d: "m18.84 12.25 1.72-1.71h-.02a5.004 5.004 0 0 0-.12-7.07 5.006 5.006 0 0 0-6.95 0l-1.72 1.71",
      key: "yqzxt4"
    }
  ],
  [
    "path",
    {
      d: "m5.17 11.75-1.71 1.71a5.004 5.004 0 0 0 .12 7.07 5.006 5.006 0 0 0 6.95 0l1.71-1.71",
      key: "4qinb0"
    }
  ],
  ["line", { x1: "8", x2: "8", y1: "2", y2: "5", key: "1041cp" }],
  ["line", { x1: "2", x2: "5", y1: "8", y2: "8", key: "14m1p5" }],
  ["line", { x1: "16", x2: "16", y1: "19", y2: "22", key: "rzdirn" }],
  ["line", { x1: "19", x2: "22", y1: "16", y2: "16", key: "ox905f" }]
], Th = J("Unlink", Sh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Eh = [
  ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", key: "ih7n3h" }],
  ["polyline", { points: "17 8 12 3 7 8", key: "t8dd8p" }],
  ["line", { x1: "12", x2: "12", y1: "3", y2: "15", key: "widbto" }]
], vl = J("Upload", Eh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ph = [
  ["path", { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", key: "1yyitq" }],
  ["circle", { cx: "9", cy: "7", r: "4", key: "nufk8" }],
  ["polyline", { points: "16 11 18 13 22 9", key: "1pwet4" }]
], Ah = J("UserCheck", Ph);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Rh = [
  ["path", { d: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2", key: "975kel" }],
  ["circle", { cx: "12", cy: "7", r: "4", key: "17ys0d" }]
], Ih = J("User", Rh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Oh = [
  ["path", { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", key: "1yyitq" }],
  ["circle", { cx: "9", cy: "7", r: "4", key: "nufk8" }],
  ["path", { d: "M22 21v-2a4 4 0 0 0-3-3.87", key: "kshegd" }],
  ["path", { d: "M16 3.13a4 4 0 0 1 0 7.75", key: "1da9ce" }]
], ta = J("Users", Oh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const $h = [
  ["path", { d: "M18 6 6 18", key: "1bl5f8" }],
  ["path", { d: "m6 6 12 12", key: "d8bk6v" }]
], Tt = J("X", $h), ws = {
  rfq: "首轮询价",
  clarification: "技术澄清",
  reschedule: "会议改期",
  handover: "换岗交接",
  compliance_decline: "合规婉拒",
  general: "通用模板"
}, ks = {
  headline: "大标题",
  callout: "高亮提示块",
  kv_table: "键值明细表",
  paragraph: "正文段落",
  numbered_section: "编号清单",
  cta_button: "行动按钮",
  bot_card_footer: "底部名片签"
}, Mh = 512 * 1024;
function Ns(t) {
  const e = t == null ? void 0 : t.trim();
  return e ? /^[a-z0-9][a-z0-9._:-]{1,63}$/i.test(e) && /[-_:]/.test(e) : !0;
}
function Ja(t) {
  const e = t == null ? void 0 : t.trim();
  return !e || e === "未命名企业" || e === "企业主体" ? null : e;
}
function jh(t) {
  const e = `blk_${t}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
  switch (t) {
    case "headline":
      return { id: e, type: "headline", visible: !0, text: "新增标题区块", subtitle: "副标题说明" };
    case "callout":
      return {
        id: e,
        type: "callout",
        visible: !0,
        label: "重点提示",
        text: "请重点关注本次商务条款与交付节点。",
        tone: "accent"
      };
    case "kv_table":
      return {
        id: e,
        type: "kv_table",
        visible: !0,
        title: "核心参数明细",
        rows: [
          { key: "项目名称", value: "储能变流器采购寻源" },
          { key: "截止时间", value: "本周四 17:00 (GMT+8)" }
        ]
      };
    case "paragraph":
      return { id: e, type: "paragraph", visible: !0, text: "请在此输入正式正文说明内容。" };
    case "numbered_section":
      return {
        id: e,
        type: "numbered_section",
        visible: !0,
        title: "确认事项清单",
        items: ["确认含税报价与质保条款", "补充关键元器件清单与测试报告"]
      };
    case "cta_button":
      return {
        id: e,
        type: "cta_button",
        visible: !0,
        label: "查看企业公开名片",
        url: "https://www.torchling.com"
      };
    case "bot_card_footer":
      return {
        id: e,
        type: "bot_card_footer",
        visible: !0,
        botName: "采购助手 Bot",
        botRole: "设备采购寻源协同",
        mailbox: "rfq-01@torchling.com",
        verifyPhone: "021-5500-9000",
        disclaimer: "企业自述，未经第三方机构核验。"
      };
  }
}
function bl({
  open: t,
  onOpenChange: e,
  onSaved: r,
  theme: n,
  hostTokensInherited: o
}) {
  const {
    adapter: s,
    session: d,
    controlPlaneHealth: l,
    hostMode: f,
    resolvedTheme: u,
    hostTokensInherited: h
  } = mn(), b = n ?? u ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), m = o ?? h ?? !1, C = l.status === "offline", [p, v] = w(null), [k, T] = w([]), [$, M] = w(null), [j, _] = w(""), [S, A] = w("rfq"), [D, G] = w(""), [Y, se] = w(""), [B, de] = w(!0), [q, L] = w(null), [xe, oe] = w(null), [Z, ce] = w(""), [ee, He] = w(!1), [Re, Ie] = w(null), [Oe, Ge] = w("desktop"), [R, ue] = w(
    "design"
  ), [ye, be] = w("paragraph"), K = Le(() => {
    const I = Ja(p), U = Ja(d.orgName);
    return I && (Ns(U) || !U) || I ? I : U && !Ns(U) ? U : f === "torchling-embedded" ? "企业邮箱" : "TorchLink 炬联";
  }, [p, d.orgName, f]), ze = yt(async () => {
    try {
      const I = await s.listMailTemplates();
      T(I);
    } catch {
      T([]);
    }
  }, [s]);
  rt(() => {
    if (t) {
      let I = !0;
      return oe(null), Ie(null), ze(), s.getEnterpriseProfile().then((U) => {
        I && v(Ja(U == null ? void 0 : U.orgName));
      }).catch(() => {
      }), () => {
        I = !1;
      };
    }
  }, [t, ze, s]);
  const $e = () => {
    M(null), _(""), A("rfq"), G(""), se(""), de(!0), L(null), Ie(null), oe(null);
  }, We = (I) => {
    M(I.id), _(I.name), A(I.category), G(I.subjectTemplate), se(I.bodyTemplate), de(I.appendBotSignature), L(I.visualDesign ? structuredClone(I.visualDesign) : null), ue("design"), oe(null);
  }, lt = (I) => {
    const U = Vn(I, K);
    L(U), ue("design"), j.trim() || _(
      I === "radar_dark" ? "品牌雷达通知卡" : I === "official_letter" ? "官方正式通知函" : "商务询价专用信纸"
    ), D.trim() || G(
      I === "radar_dark" ? "【业务雷达】项目核心进展与指标速报" : I === "official_letter" ? "【正式通知】项目技术澄清与会议时间安排" : "【询价】设备技术参数与含税报价邀请"
    ), se(wn(U));
  }, Ae = async () => {
    if (!(C || ee)) {
      if (!Z.trim()) {
        oe("请先用一句话描述您希望生成的邮件版式风格或业务用途");
        return;
      }
      oe(null), He(!0);
      try {
        const I = await s.generateMailTemplateWithAi({
          prompt: Z.trim(),
          category: S,
          brandTitle: K
        });
        Ie(I.engineSource), _(I.name), A(I.category), G(I.subjectTemplate), se(I.bodyTemplate), L(I.visualDesign), ue("design");
      } catch (I) {
        oe(I instanceof Error ? I.message : "AI 生成版式失败，请重试");
      } finally {
        He(!1);
      }
    }
  }, we = (I) => {
    var le;
    const U = (le = I.target.files) == null ? void 0 : le[0];
    if (!U) return;
    if (!/^image\/(png|jpeg|webp)$/.test(U.type)) {
      oe("Logo 仅支持 PNG、JPEG 或 WebP 格式图片");
      return;
    }
    if (U.size > Mh) {
      oe("Logo 图片超过 512KB 上限，请压缩后再上传");
      return;
    }
    const te = new FileReader();
    te.onload = () => {
      typeof te.result == "string" && L(
        (qe) => qe ? { ...qe, logoUrl: te.result } : { ...Vn("business_rfq", K), logoUrl: te.result }
      );
    }, te.readAsDataURL(U);
  }, E = (I, U) => {
    L((te) => {
      if (!te) return te;
      const le = te.blocks.map((ge, Je) => Je === I ? U(ge) : ge), qe = { ...te, blocks: le };
      return se(wn(qe)), qe;
    });
  }, H = (I, U) => {
    L((te) => {
      if (!te) return te;
      const le = I + U;
      if (le < 0 || le >= te.blocks.length) return te;
      const qe = [...te.blocks], [ge] = qe.splice(I, 1);
      qe.splice(le, 0, ge);
      const Je = { ...te, blocks: qe };
      return se(wn(Je)), Je;
    });
  }, ke = (I) => {
    L((U) => {
      if (!U || U.blocks.length <= 1) return U;
      const te = U.blocks.filter((qe, ge) => ge !== I), le = { ...U, blocks: te };
      return se(wn(le)), le;
    });
  }, Xe = () => {
    L((I) => {
      const U = I ?? Vn("business_rfq", K), te = {
        ...U,
        blocks: [...U.blocks, jh(ye)]
      };
      return se(wn(te)), te;
    });
  }, Ye = Le(() => {
    const I = q ?? Vn("business_rfq", K), U = R === "design" ? I.themeMode : R;
    try {
      return ed({
        ...I,
        themeMode: U
      });
    } catch {
      return "";
    }
  }, [q, R, K]), et = async () => {
    if (!C) {
      oe(null);
      try {
        await s.saveMailTemplate({
          id: $ ?? void 0,
          name: j,
          category: S,
          subjectTemplate: D,
          bodyTemplate: Y,
          appendBotSignature: B,
          visualDesign: q ?? void 0
        }), await ze(), $e(), r == null || r("邮件模板已保存，可在写信窗口一键套用并预览视觉信纸效果。");
      } catch (I) {
        oe(I instanceof Error ? I.message : "保存邮件模板失败");
      }
    }
  }, ft = async (I) => {
    if (!C) {
      oe(null);
      try {
        await s.deleteMailTemplate(I), $ === I && $e(), await ze();
      } catch (U) {
        oe(U instanceof Error ? U.message : "删除邮件模板失败");
      }
    }
  };
  return /* @__PURE__ */ a(Gt, { open: t, onOpenChange: e, children: /* @__PURE__ */ a(Xt, { children: /* @__PURE__ */ i(
    "div",
    {
      className: "torchlink-mount-root",
      "data-torchling-theme": "v3",
      "data-theme": b,
      "data-host-tokens": m ? "inherited" : "fallback",
      children: [
        /* @__PURE__ */ a(
          Yt,
          {
            className: "fixed inset-0 z-[100] bg-[var(--overlay)] backdrop-blur-[1px]",
            style: { position: "fixed", inset: 0, zIndex: 100 }
          }
        ),
        /* @__PURE__ */ a(
          "div",
          {
            "data-testid": "torchlink-dialog-stage",
            className: "fixed inset-0 z-[110] flex items-center justify-center p-4 pointer-events-none",
            style: {
              position: "fixed",
              inset: 0,
              zIndex: 110,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "16px",
              pointerEvents: "none"
            },
            children: /* @__PURE__ */ i(
              Kt,
              {
                "aria-describedby": void 0,
                className: "relative pointer-events-auto w-[96vw] max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                style: { position: "relative", pointerEvents: "auto" },
                children: [
                  /* @__PURE__ */ i("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5 shrink-0", children: [
                    /* @__PURE__ */ i(Jt, { className: "inline-flex items-center gap-2 text-sm font-bold text-[var(--foreground)]", children: [
                      /* @__PURE__ */ a(Ia, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                      "品牌化 HTML 邮件模板工作室"
                    ] }),
                    /* @__PURE__ */ a(At, { asChild: !0, children: /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        "aria-label": "关闭邮件模板管理",
                        className: "rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                        children: /* @__PURE__ */ a(Tt, { className: "w-4 h-4 shrink-0" })
                      }
                    ) })
                  ] }),
                  /* @__PURE__ */ i("div", { className: "grid grid-cols-1 lg:grid-cols-[220px_1fr_420px] flex-1 min-h-0 overflow-hidden divide-y lg:divide-y-0 lg:divide-x divide-[var(--border)]", children: [
                    /* @__PURE__ */ i("div", { className: "p-3.5 space-y-2.5 bg-[var(--sidebar)] overflow-y-auto min-h-0", children: [
                      /* @__PURE__ */ i(
                        "button",
                        {
                          type: "button",
                          onClick: $e,
                          className: "flex w-full items-center justify-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                          children: [
                            /* @__PURE__ */ a(Rn, { className: "w-3.5 h-3.5 shrink-0" }),
                            "新建模板"
                          ]
                        }
                      ),
                      /* @__PURE__ */ a("div", { className: "space-y-1.5", children: k.length === 0 ? /* @__PURE__ */ a("div", { className: "py-6 text-center text-xs text-[var(--faint-foreground)]", children: "暂无邮件模板" }) : k.map((I) => /* @__PURE__ */ i(
                        "div",
                        {
                          className: `rounded-[10px] border p-2.5 text-xs ${$ === I.id ? "border-[var(--primary-border)] bg-[var(--sidebar-accent)]" : "border-[var(--border)] bg-[var(--card)] hover:bg-[var(--muted)]"}`,
                          children: [
                            /* @__PURE__ */ i("div", { className: "flex items-start justify-between gap-2", children: [
                              /* @__PURE__ */ i(
                                "button",
                                {
                                  type: "button",
                                  onClick: () => We(I),
                                  className: "flex-1 min-w-0 text-left",
                                  children: [
                                    /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)] truncate", children: I.name }),
                                    /* @__PURE__ */ a("div", { className: "text-[11px] text-[var(--muted-foreground)] truncate mt-0.5", children: I.subjectTemplate })
                                  ]
                                }
                              ),
                              /* @__PURE__ */ a(
                                "button",
                                {
                                  type: "button",
                                  "aria-label": `删除模板 ${I.name}`,
                                  disabled: C,
                                  onClick: () => void ft(I.id),
                                  className: "rounded p-1 text-[var(--faint-foreground)] hover:bg-[var(--destructive-bg)] hover:text-[var(--destructive)] disabled:opacity-50 whitespace-nowrap shrink-0",
                                  children: /* @__PURE__ */ a(Oo, { className: "w-3.5 h-3.5 shrink-0" })
                                }
                              )
                            ] }),
                            /* @__PURE__ */ i("div", { className: "mt-1.5 flex flex-wrap items-center gap-1", children: [
                              /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--muted)] px-2 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]", children: ws[I.category] }),
                              I.visualDesign && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--gold-bg)] border border-[var(--gold-border)] px-2 py-0.5 text-[10px] font-medium text-[var(--gold-fg)]", children: "品牌视觉信纸" })
                            ] })
                          ]
                        },
                        I.id
                      )) })
                    ] }),
                    /* @__PURE__ */ i("div", { className: "p-4 space-y-3.5 overflow-y-auto min-h-0 text-xs bg-[var(--dialog)]", children: [
                      /* @__PURE__ */ i(
                        "div",
                        {
                          "data-testid": "template-ai-section",
                          className: "rounded-xl bg-[var(--muted)] p-3.5 space-y-2.5",
                          children: [
                            /* @__PURE__ */ i("div", { className: "flex items-center justify-between gap-2", children: [
                              /* @__PURE__ */ i("span", { className: "inline-flex items-center gap-1.5 font-bold text-[var(--foreground)]", children: [
                                /* @__PURE__ */ a(Io, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
                                "AI 一键生成版式"
                              ] }),
                              Re && /* @__PURE__ */ i(
                                "span",
                                {
                                  "data-testid": "ai-template-engine-source",
                                  className: "rounded-full bg-[var(--dialog)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--muted-foreground)]",
                                  children: [
                                    "引擎：",
                                    Re === "llm" ? "大模型设计引擎" : "内置语义设计引擎"
                                  ]
                                }
                              )
                            ] }),
                            /* @__PURE__ */ i("div", { className: "flex gap-2", children: [
                              /* @__PURE__ */ a(
                                "input",
                                {
                                  type: "text",
                                  "aria-label": "AI 邮件版式提示词",
                                  value: Z,
                                  onChange: (I) => ce(I.target.value),
                                  placeholder: "一句话描述需求，如：深色雷达风格光伏储能寻源周报，橙蓝配色",
                                  className: "flex-1 min-w-0 rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                                }
                              ),
                              /* @__PURE__ */ i(
                                "button",
                                {
                                  type: "button",
                                  disabled: C || ee,
                                  onClick: () => void Ae(),
                                  className: "whitespace-nowrap shrink-0 inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50",
                                  children: [
                                    /* @__PURE__ */ a(Io, { className: "w-3.5 h-3.5 shrink-0" }),
                                    ee ? "生成中..." : "AI 一键生成版式"
                                  ]
                                }
                              )
                            ] })
                          ]
                        }
                      ),
                      /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                        /* @__PURE__ */ a("span", { className: "font-semibold text-[var(--muted-foreground)] mr-1", children: "视觉预设：" }),
                        [
                          { id: "radar_dark", label: "品牌雷达通知卡" },
                          { id: "official_letter", label: "官方正式通知函" },
                          { id: "business_rfq", label: "商务询价 / 交接信纸" }
                        ].map((I) => /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            onClick: () => lt(I.id),
                            className: `rounded-full px-2.5 py-1 text-[11px] font-semibold border whitespace-nowrap shrink-0 ${(q == null ? void 0 : q.preset) === I.id ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" : "bg-[var(--card)] text-[var(--foreground)] border-[var(--input)] hover:bg-[var(--muted)]"}`,
                            children: I.label
                          },
                          I.id
                        ))
                      ] }),
                      xe && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
                          children: xe
                        }
                      ),
                      /* @__PURE__ */ i("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-2.5", children: [
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "tpl-name",
                              className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "模板名称"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "input",
                            {
                              id: "tpl-name",
                              type: "text",
                              value: j,
                              onChange: (I) => _(I.target.value),
                              placeholder: "例如：首轮询价函",
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "tpl-category",
                              className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "模板分类"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "select",
                            {
                              id: "tpl-category",
                              value: S,
                              onChange: (I) => A(I.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                              children: Object.entries(ws).map(([I, U]) => /* @__PURE__ */ a("option", { value: I, children: U }, I))
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ i("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "tpl-subject",
                            className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "主题模板"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "input",
                          {
                            id: "tpl-subject",
                            type: "text",
                            value: D,
                            onChange: (I) => G(I.target.value),
                            placeholder: "输入默认邮件主题",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ i("div", { children: [
                        /* @__PURE__ */ i("div", { className: "flex items-center justify-between mb-1", children: [
                          /* @__PURE__ */ a("label", { htmlFor: "tpl-body", className: "font-semibold text-[var(--muted-foreground)]", children: "正文模板" }),
                          /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--faint-foreground)]", children: "纯文本回退与写信正文" })
                        ] }),
                        /* @__PURE__ */ a(
                          "textarea",
                          {
                            id: "tpl-body",
                            rows: 4,
                            value: Y,
                            onChange: (I) => se(I.target.value),
                            placeholder: "输入标准邮件正文...",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] leading-relaxed focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      q && /* @__PURE__ */ i("div", { className: "rounded-xl bg-[var(--muted)] p-3 space-y-3", children: [
                        /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                          /* @__PURE__ */ a("span", { className: "font-bold text-[var(--foreground)]", children: "视觉信纸配置（安全白名单积木）" }),
                          /* @__PURE__ */ i("div", { className: "flex items-center gap-2", children: [
                            /* @__PURE__ */ i("label", { className: "inline-flex items-center gap-1 cursor-pointer rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0", children: [
                              /* @__PURE__ */ a(vl, { className: "w-3 h-3 shrink-0" }),
                              "上传 Logo",
                              /* @__PURE__ */ a(
                                "input",
                                {
                                  type: "file",
                                  accept: "image/png,image/jpeg,image/webp",
                                  onChange: we,
                                  className: "sr-only"
                                }
                              )
                            ] }),
                            /* @__PURE__ */ a(
                              "button",
                              {
                                type: "button",
                                onClick: () => L(
                                  (I) => I && { ...I, themeMode: I.themeMode === "dark" ? "light" : "dark" }
                                ),
                                className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                                children: q.themeMode === "dark" ? "切为浅色底" : "切为深色底"
                              }
                            )
                          ] })
                        ] }),
                        /* @__PURE__ */ i("div", { className: "grid grid-cols-1 sm:grid-cols-3 gap-2", children: [
                          /* @__PURE__ */ a(
                            "input",
                            {
                              type: "text",
                              "aria-label": "信纸品牌抬头",
                              value: q.brandTitle,
                              onChange: (I) => L(
                                (U) => U && { ...U, brandTitle: I.target.value }
                              ),
                              placeholder: "品牌抬头",
                              className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          ),
                          /* @__PURE__ */ i("label", { className: "flex items-center gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-2 py-1", children: [
                            /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--muted-foreground)]", children: "主色" }),
                            /* @__PURE__ */ a(
                              "input",
                              {
                                type: "color",
                                value: q.primaryColor,
                                onChange: (I) => L(
                                  (U) => U && { ...U, primaryColor: I.target.value }
                                ),
                                className: "h-5 w-7 cursor-pointer border-0 bg-transparent"
                              }
                            )
                          ] }),
                          /* @__PURE__ */ i("label", { className: "flex items-center gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-2 py-1", children: [
                            /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--muted-foreground)]", children: "强调色" }),
                            /* @__PURE__ */ a(
                              "input",
                              {
                                type: "color",
                                value: q.accentColor,
                                onChange: (I) => L(
                                  (U) => U && { ...U, accentColor: I.target.value }
                                ),
                                className: "h-5 w-7 cursor-pointer border-0 bg-transparent"
                              }
                            )
                          ] })
                        ] }),
                        /* @__PURE__ */ a("div", { className: "space-y-2", children: q.blocks.map((I, U) => /* @__PURE__ */ i(
                          "div",
                          {
                            className: "rounded-[10px] bg-[var(--dialog)] p-2.5 space-y-1.5",
                            children: [
                              /* @__PURE__ */ i("div", { className: "flex items-center justify-between gap-2", children: [
                                /* @__PURE__ */ i("span", { className: "font-semibold text-[var(--foreground)]", children: [
                                  U + 1,
                                  ". ",
                                  ks[I.type]
                                ] }),
                                /* @__PURE__ */ i("div", { className: "flex items-center gap-1 shrink-0", children: [
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": "上移积木",
                                      disabled: U === 0,
                                      onClick: () => H(U, -1),
                                      className: "rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] disabled:opacity-30 whitespace-nowrap shrink-0",
                                      children: /* @__PURE__ */ a(ep, { className: "w-3 h-3 shrink-0" })
                                    }
                                  ),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": "下移积木",
                                      disabled: U === q.blocks.length - 1,
                                      onClick: () => H(U, 1),
                                      className: "rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] disabled:opacity-30 whitespace-nowrap shrink-0",
                                      children: /* @__PURE__ */ a(Xm, { className: "w-3 h-3 shrink-0" })
                                    }
                                  ),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": I.visible ? "隐藏积木" : "显示积木",
                                      onClick: () => E(U, (te) => ({ ...te, visible: !te.visible })),
                                      className: "rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                                      children: I.visible ? /* @__PURE__ */ a(Ra, { className: "w-3 h-3 shrink-0" }) : /* @__PURE__ */ a(cl, { className: "w-3 h-3 text-[var(--faint-foreground)] shrink-0" })
                                    }
                                  ),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": "删除积木",
                                      disabled: q.blocks.length <= 1,
                                      onClick: () => ke(U),
                                      className: "rounded p-1 text-[var(--faint-foreground)] hover:bg-[var(--destructive-bg)] hover:text-[var(--destructive)] disabled:opacity-30 whitespace-nowrap shrink-0",
                                      children: /* @__PURE__ */ a(Oo, { className: "w-3 h-3 shrink-0" })
                                    }
                                  )
                                ] })
                              ] }),
                              I.type === "headline" && /* @__PURE__ */ a(
                                "input",
                                {
                                  type: "text",
                                  value: I.text,
                                  onChange: (te) => E(
                                    U,
                                    (le) => le.type === "headline" ? { ...le, text: te.target.value } : le
                                  ),
                                  className: "w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                }
                              ),
                              I.type === "callout" && /* @__PURE__ */ a(
                                "textarea",
                                {
                                  rows: 2,
                                  value: I.text,
                                  onChange: (te) => E(
                                    U,
                                    (le) => le.type === "callout" ? { ...le, text: te.target.value } : le
                                  ),
                                  className: "w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                }
                              ),
                              I.type === "paragraph" && /* @__PURE__ */ a(
                                "textarea",
                                {
                                  rows: 2,
                                  value: I.text,
                                  onChange: (te) => E(
                                    U,
                                    (le) => le.type === "paragraph" ? { ...le, text: te.target.value } : le
                                  ),
                                  className: "w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                }
                              ),
                              I.type === "kv_table" && /* @__PURE__ */ a("div", { className: "space-y-1", children: I.rows.map((te, le) => /* @__PURE__ */ i("div", { className: "grid grid-cols-[120px_1fr] gap-1.5", children: [
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: te.key,
                                    onChange: (qe) => E(U, (ge) => {
                                      if (ge.type !== "kv_table") return ge;
                                      const Je = ge.rows.map(
                                        (nt, at) => at === le ? { ...nt, key: qe.target.value } : nt
                                      );
                                      return { ...ge, rows: Je };
                                    }),
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-[11px] text-[var(--foreground)]"
                                  }
                                ),
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: te.value,
                                    onChange: (qe) => E(U, (ge) => {
                                      if (ge.type !== "kv_table") return ge;
                                      const Je = ge.rows.map(
                                        (nt, at) => at === le ? { ...nt, value: qe.target.value } : nt
                                      );
                                      return { ...ge, rows: Je };
                                    }),
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-[11px] text-[var(--foreground)]"
                                  }
                                )
                              ] }, le)) }),
                              I.type === "numbered_section" && /* @__PURE__ */ a(
                                "textarea",
                                {
                                  rows: 2,
                                  value: I.items.join(`
`),
                                  onChange: (te) => E(
                                    U,
                                    (le) => le.type === "numbered_section" ? {
                                      ...le,
                                      items: te.target.value.split(`
`).map((qe) => qe.trim()).filter(Boolean)
                                    } : le
                                  ),
                                  className: "w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                }
                              ),
                              I.type === "cta_button" && /* @__PURE__ */ i("div", { className: "grid grid-cols-2 gap-1.5", children: [
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: I.label,
                                    onChange: (te) => E(
                                      U,
                                      (le) => le.type === "cta_button" ? { ...le, label: te.target.value } : le
                                    ),
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                  }
                                ),
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "url",
                                    value: I.url,
                                    onChange: (te) => E(
                                      U,
                                      (le) => le.type === "cta_button" ? { ...le, url: te.target.value } : le
                                    ),
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                  }
                                )
                              ] }),
                              I.type === "bot_card_footer" && /* @__PURE__ */ i("div", { className: "grid grid-cols-2 gap-1.5", children: [
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: I.botName || "",
                                    onChange: (te) => E(
                                      U,
                                      (le) => le.type === "bot_card_footer" ? { ...le, botName: te.target.value } : le
                                    ),
                                    placeholder: "落款名",
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                  }
                                ),
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: I.mailbox || "",
                                    onChange: (te) => E(
                                      U,
                                      (le) => le.type === "bot_card_footer" ? { ...le, mailbox: te.target.value } : le
                                    ),
                                    placeholder: "落款邮箱",
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                  }
                                )
                              ] })
                            ]
                          },
                          I.id
                        )) }),
                        /* @__PURE__ */ i("div", { className: "flex items-center gap-2 pt-1", children: [
                          /* @__PURE__ */ a(
                            "select",
                            {
                              "aria-label": "新增积木类型",
                              value: ye,
                              onChange: (I) => be(I.target.value),
                              className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs text-[var(--foreground)]",
                              children: Object.entries(ks).map(([I, U]) => /* @__PURE__ */ a("option", { value: I, children: U }, I))
                            }
                          ),
                          /* @__PURE__ */ i(
                            "button",
                            {
                              type: "button",
                              onClick: Xe,
                              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                              children: [
                                /* @__PURE__ */ a(Rn, { className: "w-3 h-3 shrink-0" }),
                                "添加积木块"
                              ]
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ i("label", { className: "inline-flex items-center gap-2 text-[var(--foreground)] cursor-pointer", children: [
                        /* @__PURE__ */ a(
                          "input",
                          {
                            type: "checkbox",
                            checked: B,
                            onChange: (I) => de(I.target.checked),
                            className: "shrink-0"
                          }
                        ),
                        "由 Bot 代发时默认附带 Bot 电子名片签名档"
                      ] }),
                      /* @__PURE__ */ i("div", { className: "flex justify-end gap-2 pt-2 border-t border-[var(--border)]", children: [
                        /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            onClick: () => e(!1),
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                            children: "关闭"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            disabled: C,
                            onClick: () => void et(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: "保存模板"
                          }
                        )
                      ] })
                    ] }),
                    /* @__PURE__ */ i("div", { className: "bg-[var(--muted)] p-3.5 flex flex-col gap-2.5 min-h-0 overflow-hidden", children: [
                      /* @__PURE__ */ i("div", { className: "flex items-center justify-between gap-2 shrink-0", children: [
                        /* @__PURE__ */ a("span", { className: "text-xs font-bold text-[var(--foreground)]", children: "安全沙箱实时预览" }),
                        /* @__PURE__ */ i("div", { className: "flex items-center gap-1 shrink-0", children: [
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "桌面端预览",
                              onClick: () => Ge("desktop"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${Oe === "desktop" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(qp, { className: "w-3.5 h-3.5 shrink-0" })
                            }
                          ),
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "手机端预览",
                              onClick: () => Ge("mobile"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${Oe === "mobile" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(vh, { className: "w-3.5 h-3.5 shrink-0" })
                            }
                          ),
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "浅色预览",
                              onClick: () => ue("light"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${R === "light" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(yh, { className: "w-3.5 h-3.5 shrink-0" })
                            }
                          ),
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "深色预览",
                              onClick: () => ue("dark"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${R === "dark" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(Gp, { className: "w-3.5 h-3.5 shrink-0" })
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ a("div", { className: "flex-1 min-h-0 flex justify-center rounded-xl bg-[var(--sidebar)] p-2", children: /* @__PURE__ */ a(
                        "iframe",
                        {
                          title: "邮件视觉模板安全沙箱预览",
                          sandbox: "",
                          referrerPolicy: "no-referrer",
                          srcDoc: Ye,
                          className: `flex-1 min-h-[360px] h-full rounded-[10px] border border-[var(--border)] bg-white shadow-sm transition-all ${Oe === "mobile" ? "max-w-[340px]" : "w-full"}`
                        }
                      ) }),
                      /* @__PURE__ */ a("div", { className: "text-[11px] text-[var(--muted-foreground)] shrink-0", children: "支持桌面/手机与浅深色预览，已做安全过滤" })
                    ] })
                  ] })
                ]
              }
            )
          }
        )
      ]
    }
  ) }) });
}
const Bh = ["top", "right", "bottom", "left"], $r = Math.min, gr = Math.max, va = Math.round, Gn = Math.floor, xr = (t) => ({
  x: t,
  y: t
}), Dh = {
  left: "right",
  right: "left",
  bottom: "top",
  top: "bottom"
};
function gl(t, e, r) {
  return gr(t, $r(e, r));
}
function Nr(t, e) {
  return typeof t == "function" ? t(e) : t;
}
function Mr(t) {
  return t.split("-")[0];
}
function hn(t) {
  return t.split("-")[1];
}
function ii(t) {
  return t === "x" ? "y" : "x";
}
function si(t) {
  return t === "y" ? "height" : "width";
}
function or(t) {
  const e = t[0];
  return e === "t" || e === "b" ? "y" : "x";
}
function di(t) {
  return ii(or(t));
}
function Lh(t, e, r) {
  r === void 0 && (r = !1);
  const n = hn(t), o = di(t), s = si(o);
  let d = o === "x" ? n === (r ? "end" : "start") ? "right" : "left" : n === "start" ? "bottom" : "top";
  return e.reference[s] > e.floating[s] && (d = ba(d)), [d, ba(d)];
}
function zh(t) {
  const e = ba(t);
  return [$o(t), e, $o(e)];
}
function $o(t) {
  return t.includes("start") ? t.replace("start", "end") : t.replace("end", "start");
}
const Cs = ["left", "right"], _s = ["right", "left"], Fh = ["top", "bottom"], Uh = ["bottom", "top"];
function Vh(t, e, r) {
  switch (t) {
    case "top":
    case "bottom":
      return r ? e ? _s : Cs : e ? Cs : _s;
    case "left":
    case "right":
      return e ? Fh : Uh;
    default:
      return [];
  }
}
function Hh(t, e, r, n) {
  const o = hn(t);
  let s = Vh(Mr(t), r === "start", n);
  return o && (s = s.map((d) => d + "-" + o), e && (s = s.concat(s.map($o)))), s;
}
function ba(t) {
  const e = Mr(t);
  return Dh[e] + t.slice(e.length);
}
function Wh(t) {
  var e, r, n, o;
  return {
    top: (e = t.top) != null ? e : 0,
    right: (r = t.right) != null ? r : 0,
    bottom: (n = t.bottom) != null ? n : 0,
    left: (o = t.left) != null ? o : 0
  };
}
function xl(t) {
  return typeof t != "number" ? Wh(t) : {
    top: t,
    right: t,
    bottom: t,
    left: t
  };
}
function ga(t) {
  const {
    x: e,
    y: r,
    width: n,
    height: o
  } = t;
  return {
    width: n,
    height: o,
    top: r,
    left: e,
    right: e + n,
    bottom: r + o,
    x: e,
    y: r
  };
}
function Ss(t, e, r) {
  let {
    reference: n,
    floating: o
  } = t;
  const s = or(e), d = di(e), l = si(d), f = Mr(e), u = s === "y", h = n.x + n.width / 2 - o.width / 2, b = n.y + n.height / 2 - o.height / 2, m = n[l] / 2 - o[l] / 2;
  let C;
  switch (f) {
    case "top":
      C = {
        x: h,
        y: n.y - o.height
      };
      break;
    case "bottom":
      C = {
        x: h,
        y: n.y + n.height
      };
      break;
    case "right":
      C = {
        x: n.x + n.width,
        y: b
      };
      break;
    case "left":
      C = {
        x: n.x - o.width,
        y: b
      };
      break;
    default:
      C = {
        x: n.x,
        y: n.y
      };
  }
  const p = hn(e);
  return p && (C[d] += m * (p === "end" ? 1 : -1) * (r && u ? -1 : 1)), C;
}
async function qh(t, e) {
  var r;
  e === void 0 && (e = {});
  const {
    x: n,
    y: o,
    platform: s,
    rects: d,
    elements: l,
    strategy: f
  } = t, {
    boundary: u = "clippingAncestors",
    rootBoundary: h = "viewport",
    elementContext: b = "floating",
    altBoundary: m = !1,
    padding: C = 0
  } = Nr(e, t), p = xl(C), k = l[m ? b === "floating" ? "reference" : "floating" : b], T = ga(await s.getClippingRect({
    element: (r = await (s.isElement == null ? void 0 : s.isElement(k))) == null || r ? k : k.contextElement || await (s.getDocumentElement == null ? void 0 : s.getDocumentElement(l.floating)),
    boundary: u,
    rootBoundary: h,
    strategy: f
  })), $ = b === "floating" ? {
    x: n,
    y: o,
    width: d.floating.width,
    height: d.floating.height
  } : d.reference, M = await (s.getOffsetParent == null ? void 0 : s.getOffsetParent(l.floating)), j = await (s.isElement == null ? void 0 : s.isElement(M)) && await (s.getScale == null ? void 0 : s.getScale(M)) || {
    x: 1,
    y: 1
  }, _ = ga(s.convertOffsetParentRelativeRectToViewportRelativeRect ? await s.convertOffsetParentRelativeRectToViewportRelativeRect({
    elements: l,
    rect: $,
    offsetParent: M,
    strategy: f
  }) : $);
  return {
    top: (T.top - _.top + p.top) / j.y,
    bottom: (_.bottom - T.bottom + p.bottom) / j.y,
    left: (T.left - _.left + p.left) / j.x,
    right: (_.right - T.right + p.right) / j.x
  };
}
const Zh = 50, Gh = async (t, e, r) => {
  const {
    placement: n = "bottom",
    strategy: o = "absolute",
    middleware: s = [],
    platform: d
  } = r, l = d.detectOverflow ? d : {
    ...d,
    detectOverflow: qh
  }, f = await (d.isRTL == null ? void 0 : d.isRTL(e));
  let u = await d.getElementRects({
    reference: t,
    floating: e,
    strategy: o
  }), {
    x: h,
    y: b
  } = Ss(u, n, f), m = n, C = 0;
  const p = {};
  for (let v = 0; v < s.length; v++) {
    const k = s[v];
    if (!k)
      continue;
    const {
      name: T,
      fn: $
    } = k, {
      x: M,
      y: j,
      data: _,
      reset: S
    } = await $({
      x: h,
      y: b,
      initialPlacement: n,
      placement: m,
      strategy: o,
      middlewareData: p,
      rects: u,
      platform: l,
      elements: {
        reference: t,
        floating: e
      }
    });
    h = M ?? h, b = j ?? b, p[T] = {
      ...p[T],
      ..._
    }, S && C < Zh && (C++, typeof S == "object" && (S.placement && (m = S.placement), S.rects && (u = S.rects === !0 ? await d.getElementRects({
      reference: t,
      floating: e,
      strategy: o
    }) : S.rects), {
      x: h,
      y: b
    } = Ss(u, m, f)), v = -1);
  }
  return {
    x: h,
    y: b,
    placement: m,
    strategy: o,
    middlewareData: p
  };
}, Xh = (t) => ({
  name: "arrow",
  options: t,
  async fn(e) {
    const {
      x: r,
      y: n,
      placement: o,
      rects: s,
      platform: d,
      elements: l,
      middlewareData: f
    } = e, {
      element: u,
      padding: h = 0
    } = Nr(t, e) || {};
    if (u == null)
      return {};
    const b = xl(h), m = {
      x: r,
      y: n
    }, C = di(o), p = si(C), v = await d.getDimensions(u), k = C === "y", T = k ? "top" : "left", $ = k ? "bottom" : "right", M = k ? "clientHeight" : "clientWidth", j = s.reference[p] + s.reference[C] - m[C] - s.floating[p], _ = m[C] - s.reference[C], S = await (d.getOffsetParent == null ? void 0 : d.getOffsetParent(u));
    let A = S ? S[M] : 0;
    (!A || !await (d.isElement == null ? void 0 : d.isElement(S))) && (A = l.floating[M] || s.floating[p]);
    const D = j / 2 - _ / 2, G = A / 2 - v[p] / 2 - 1, Y = $r(b[T], G), se = $r(b[$], G), B = A - v[p] - se, de = A / 2 - v[p] / 2 + D, q = gl(Y, de, B), L = !f.arrow && hn(o) != null && de !== q && s.reference[p] / 2 - (de < Y ? Y : se) - v[p] / 2 < 0, xe = L ? de < Y ? de - Y : de - B : 0;
    return {
      [C]: m[C] + xe,
      data: {
        [C]: q,
        centerOffset: de - q - xe,
        ...L && {
          alignmentOffset: xe
        }
      },
      reset: L
    };
  }
}), Yh = function(t) {
  return t === void 0 && (t = {}), {
    name: "flip",
    options: t,
    async fn(e) {
      var r, n;
      const {
        placement: o,
        middlewareData: s,
        rects: d,
        initialPlacement: l,
        platform: f,
        elements: u
      } = e, {
        mainAxis: h = !0,
        crossAxis: b = !0,
        fallbackPlacements: m,
        fallbackStrategy: C = "bestFit",
        fallbackAxisSideDirection: p = "none",
        flipAlignment: v = !0,
        ...k
      } = Nr(t, e);
      if ((r = s.arrow) != null && r.alignmentOffset)
        return {};
      const T = Mr(o), $ = or(l), M = Mr(l) === l, j = await (f.isRTL == null ? void 0 : f.isRTL(u.floating)), _ = m || (M || !v ? [ba(l)] : zh(l)), S = p !== "none";
      !m && S && _.push(...Hh(l, v, p, j));
      const A = [l, ..._], D = await f.detectOverflow(e, k), G = [];
      let Y = ((n = s.flip) == null ? void 0 : n.overflows) || [];
      if (h && G.push(D[T]), b) {
        const q = Lh(o, d, j);
        G.push(D[q[0]], D[q[1]]);
      }
      if (Y = [...Y, {
        placement: o,
        overflows: G
      }], !G.every((q) => q <= 0)) {
        var se, B;
        const q = (((se = s.flip) == null ? void 0 : se.index) || 0) + 1, L = A[q];
        if (L && (!(b === "alignment" ? $ !== or(L) : !1) || // We leave the current main axis only if every placement on that axis
        // overflows the main axis.
        Y.every((Z) => or(Z.placement) === $ ? Z.overflows[0] > 0 : !0)))
          return {
            data: {
              index: q,
              overflows: Y
            },
            reset: {
              placement: L
            }
          };
        let xe = (B = Y.filter((oe) => oe.overflows[0] <= 0).sort((oe, Z) => oe.overflows[1] - Z.overflows[1])[0]) == null ? void 0 : B.placement;
        if (!xe)
          switch (C) {
            case "bestFit": {
              var de;
              const oe = (de = Y.filter((Z) => {
                if (S) {
                  const ce = or(Z.placement);
                  return ce === $ || // Create a bias to the `y` side axis due to horizontal
                  // reading directions favoring greater width.
                  ce === "y";
                }
                return !0;
              }).map((Z) => [Z.placement, Z.overflows.filter((ce) => ce > 0).reduce((ce, ee) => ce + ee, 0)]).sort((Z, ce) => Z[1] - ce[1])[0]) == null ? void 0 : de[0];
              oe && (xe = oe);
              break;
            }
            case "initialPlacement":
              xe = l;
              break;
          }
        if (o !== xe)
          return {
            reset: {
              placement: xe
            }
          };
      }
      return {};
    }
  };
};
function Ts(t, e) {
  return {
    top: t.top - e.height,
    right: t.right - e.width,
    bottom: t.bottom - e.height,
    left: t.left - e.width
  };
}
function Es(t) {
  return Bh.some((e) => t[e] >= 0);
}
const Kh = function(t) {
  return t === void 0 && (t = {}), {
    name: "hide",
    options: t,
    async fn(e) {
      const {
        rects: r,
        platform: n
      } = e, {
        strategy: o = "referenceHidden",
        ...s
      } = Nr(t, e);
      switch (o) {
        case "referenceHidden": {
          const d = await n.detectOverflow(e, {
            ...s,
            elementContext: "reference"
          }), l = Ts(d, r.reference);
          return {
            data: {
              referenceHiddenOffsets: l,
              referenceHidden: Es(l)
            }
          };
        }
        case "escaped": {
          const d = await n.detectOverflow(e, {
            ...s,
            altBoundary: !0
          }), l = Ts(d, r.floating);
          return {
            data: {
              escapedOffsets: l,
              escaped: Es(l)
            }
          };
        }
        default:
          return {};
      }
    }
  };
}, yl = /* @__PURE__ */ new Set(["left", "top"]);
async function Jh(t, e) {
  const {
    placement: r,
    platform: n,
    elements: o
  } = t, s = await (n.isRTL == null ? void 0 : n.isRTL(o.floating)), d = Mr(r), l = hn(r), f = or(r) === "y", u = yl.has(d) ? -1 : 1, h = s && f ? -1 : 1, b = Nr(e, t);
  let {
    mainAxis: m,
    crossAxis: C,
    alignmentAxis: p
  } = typeof b == "number" ? {
    mainAxis: b,
    crossAxis: 0,
    alignmentAxis: null
  } : {
    mainAxis: b.mainAxis || 0,
    crossAxis: b.crossAxis || 0,
    alignmentAxis: b.alignmentAxis
  };
  return l && typeof p == "number" && (C = l === "end" ? p * -1 : p), f ? {
    x: C * h,
    y: m * u
  } : {
    x: m * u,
    y: C * h
  };
}
const Qh = function(t) {
  return t === void 0 && (t = 0), {
    name: "offset",
    options: t,
    async fn(e) {
      var r, n;
      const {
        x: o,
        y: s,
        placement: d,
        middlewareData: l
      } = e, f = await Jh(e, t);
      return d === ((r = l.offset) == null ? void 0 : r.placement) && (n = l.arrow) != null && n.alignmentOffset ? {} : {
        x: o + f.x,
        y: s + f.y,
        data: {
          ...f,
          placement: d
        }
      };
    }
  };
}, ev = function(t) {
  return t === void 0 && (t = {}), {
    name: "shift",
    options: t,
    async fn(e) {
      const {
        x: r,
        y: n,
        placement: o,
        platform: s
      } = e, {
        mainAxis: d = !0,
        crossAxis: l = !1,
        limiter: f = {
          fn: ($) => {
            let {
              x: M,
              y: j
            } = $;
            return {
              x: M,
              y: j
            };
          }
        },
        ...u
      } = Nr(t, e), h = {
        x: r,
        y: n
      }, b = await s.detectOverflow(e, u), m = or(o), C = ii(m);
      let p = h[C], v = h[m];
      const k = ($, M) => gl(M + b[$ === "y" ? "top" : "left"], M, M - b[$ === "y" ? "bottom" : "right"]);
      d && (p = k(C, p)), l && (v = k(m, v));
      const T = f.fn({
        ...e,
        [C]: p,
        [m]: v
      });
      return {
        ...T,
        data: {
          x: T.x - r,
          y: T.y - n,
          enabled: {
            [C]: d,
            [m]: l
          }
        }
      };
    }
  };
}, tv = function(t) {
  return t === void 0 && (t = {}), {
    options: t,
    fn(e) {
      var r, n;
      const {
        x: o,
        y: s,
        placement: d,
        rects: l,
        middlewareData: f
      } = e, {
        offset: u = 0,
        mainAxis: h = !0,
        crossAxis: b = !0
      } = Nr(t, e), m = {
        x: o,
        y: s
      }, C = or(d), p = ii(C);
      let v = m[p], k = m[C];
      const T = Nr(u, e), $ = typeof T == "number" ? {
        mainAxis: T,
        crossAxis: 0
      } : {
        mainAxis: (r = T.mainAxis) != null ? r : 0,
        crossAxis: (n = T.crossAxis) != null ? n : 0
      };
      if (h) {
        const _ = p === "y" ? "height" : "width", S = l.reference[p] - l.floating[_] + $.mainAxis, A = l.reference[p] + l.reference[_] - $.mainAxis;
        v < S ? v = S : v > A && (v = A);
      }
      if (b) {
        var M, j;
        const _ = p === "y" ? "width" : "height", S = yl.has(Mr(d)), A = l.reference[C] - l.floating[_] + (S && ((M = f.offset) == null ? void 0 : M[C]) || 0) + (S ? 0 : $.crossAxis), D = l.reference[C] + l.reference[_] + (S ? 0 : ((j = f.offset) == null ? void 0 : j[C]) || 0) - (S ? $.crossAxis : 0);
        k < A ? k = A : k > D && (k = D);
      }
      return {
        [p]: v,
        [C]: k
      };
    }
  };
}, rv = function(t) {
  return t === void 0 && (t = {}), {
    name: "size",
    options: t,
    async fn(e) {
      const {
        placement: r,
        rects: n,
        platform: o,
        elements: s
      } = e, {
        apply: d = () => {
        },
        ...l
      } = Nr(t, e), f = await o.detectOverflow(e, l), u = Mr(r), h = hn(r), b = or(r) === "y", {
        width: m,
        height: C
      } = n.floating;
      let p, v;
      u === "top" || u === "bottom" ? (p = u, v = h === (await (o.isRTL == null ? void 0 : o.isRTL(s.floating)) ? "start" : "end") ? "left" : "right") : (v = u, p = h === "end" ? "top" : "bottom");
      const k = C - f.top - f.bottom, T = m - f.left - f.right, $ = $r(C - f[p], k), M = $r(m - f[v], T), j = e.middlewareData.shift, _ = !j;
      let S = $, A = M;
      j != null && j.enabled.x && (A = T), j != null && j.enabled.y && (S = k), _ && !h && (b ? A = m - 2 * gr(f.left, f.right) : S = C - 2 * gr(f.top, f.bottom)), await d({
        ...e,
        availableWidth: A,
        availableHeight: S
      });
      const D = await o.getDimensions(s.floating);
      return m !== D.width || C !== D.height ? {
        reset: {
          rects: !0
        }
      } : {};
    }
  };
};
function $a() {
  return typeof window < "u";
}
function vn(t) {
  return wl(t) ? (t.nodeName || "").toLowerCase() : "#document";
}
function It(t) {
  var e;
  return (t == null || (e = t.ownerDocument) == null ? void 0 : e.defaultView) || window;
}
function Sr(t) {
  var e;
  return (e = (wl(t) ? t.ownerDocument : t.document) || window.document) == null ? void 0 : e.documentElement;
}
function wl(t) {
  return $a() ? t instanceof Node || t instanceof It(t).Node : !1;
}
function dr(t) {
  return $a() ? t instanceof Element || t instanceof It(t).Element : !1;
}
function jr(t) {
  return $a() ? t instanceof HTMLElement || t instanceof It(t).HTMLElement : !1;
}
function Ps(t) {
  return !$a() || typeof ShadowRoot > "u" ? !1 : t instanceof ShadowRoot || t instanceof It(t).ShadowRoot;
}
function Ma(t) {
  const {
    overflow: e,
    overflowX: r,
    overflowY: n,
    display: o
  } = lr(t);
  return /auto|scroll|overlay|hidden|clip/.test(e + n + r) && o !== "inline" && o !== "contents";
}
function nv(t) {
  return /^(table|td|th)$/.test(vn(t));
}
function ja(t) {
  try {
    if (t.matches(":popover-open"))
      return !0;
  } catch {
  }
  try {
    return t.matches(":modal");
  } catch {
    return !1;
  }
}
const av = /transform|translate|scale|rotate|perspective|filter/, ov = /paint|layout|strict|content/, Lr = (t) => !!t && t !== "none";
let Qa;
function li(t) {
  const e = dr(t) ? lr(t) : t;
  return Lr(e.transform) || Lr(e.translate) || Lr(e.scale) || Lr(e.rotate) || Lr(e.perspective) || !ci() && (Lr(e.backdropFilter) || Lr(e.filter)) || av.test(e.willChange || "") || ov.test(e.contain || "");
}
function iv(t) {
  let e = Zr(t);
  for (; jr(e) && !On(e); ) {
    if (li(e))
      return e;
    if (ja(e))
      return null;
    e = Zr(e);
  }
  return null;
}
function ci() {
  return Qa == null && (Qa = typeof CSS < "u" && CSS.supports && CSS.supports("-webkit-backdrop-filter", "none")), Qa;
}
function On(t) {
  return /^(html|body|#document)$/.test(vn(t));
}
function lr(t) {
  return It(t).getComputedStyle(t);
}
function Ba(t) {
  return dr(t) ? {
    scrollLeft: t.scrollLeft,
    scrollTop: t.scrollTop
  } : {
    scrollLeft: t.scrollX,
    scrollTop: t.scrollY
  };
}
function Zr(t) {
  if (vn(t) === "html")
    return t;
  const e = (
    // Step into the shadow DOM of the parent of a slotted node.
    t.assignedSlot || // DOM Element detected.
    t.parentNode || // ShadowRoot detected.
    Ps(t) && t.host || // Fallback.
    Sr(t)
  );
  return Ps(e) ? e.host : e;
}
function kl(t) {
  const e = Zr(t);
  return On(e) ? (t.ownerDocument || t).body : jr(e) && Ma(e) ? e : kl(e);
}
function $n(t, e, r) {
  var n;
  e === void 0 && (e = []), r === void 0 && (r = !0);
  const o = kl(t), s = o === ((n = t.ownerDocument) == null ? void 0 : n.body), d = It(o);
  if (s) {
    const l = Mo(d);
    return e.concat(d, d.visualViewport || [], Ma(o) ? o : [], l && r ? $n(l) : []);
  } else
    return e.concat(o, $n(o, [], r));
}
function Mo(t) {
  return t.parent && Object.getPrototypeOf(t.parent) ? t.frameElement : null;
}
function Nl(t) {
  const e = lr(t);
  let r = parseFloat(e.width) || 0, n = parseFloat(e.height) || 0;
  const o = jr(t), s = o ? t.offsetWidth : r, d = o ? t.offsetHeight : n, l = va(r) !== s || va(n) !== d;
  return l && (r = s, n = d), {
    width: r,
    height: n,
    $: l
  };
}
function ui(t) {
  return dr(t) ? t : t.contextElement;
}
function dn(t) {
  const e = ui(t);
  if (!jr(e))
    return xr(1);
  const r = e.getBoundingClientRect(), {
    width: n,
    height: o,
    $: s
  } = Nl(e);
  let d = (s ? va(r.width) : r.width) / n, l = (s ? va(r.height) : r.height) / o;
  return (!d || !Number.isFinite(d)) && (d = 1), (!l || !Number.isFinite(l)) && (l = 1), {
    x: d,
    y: l
  };
}
const sv = /* @__PURE__ */ xr(0);
function Cl(t) {
  const e = It(t);
  return !ci() || !e.visualViewport ? sv : {
    x: e.visualViewport.offsetLeft,
    y: e.visualViewport.offsetTop
  };
}
function dv(t, e, r) {
  return e === void 0 && (e = !1), !!r && e && r === It(t);
}
function Gr(t, e, r, n) {
  e === void 0 && (e = !1), r === void 0 && (r = !1);
  const o = t.getBoundingClientRect(), s = ui(t);
  let d = xr(1);
  e && (n ? dr(n) && (d = dn(n)) : d = dn(t));
  const l = dv(s, r, n) ? Cl(s) : xr(0);
  let f = (o.left + l.x) / d.x, u = (o.top + l.y) / d.y, h = o.width / d.x, b = o.height / d.y;
  if (s && n) {
    const m = It(s), C = dr(n) ? It(n) : n;
    let p = m, v = Mo(p);
    for (; v && C !== p; ) {
      const k = dn(v), T = v.getBoundingClientRect(), $ = lr(v), M = T.left + (v.clientLeft + parseFloat($.paddingLeft)) * k.x, j = T.top + (v.clientTop + parseFloat($.paddingTop)) * k.y;
      f *= k.x, u *= k.y, h *= k.x, b *= k.y, f += M, u += j, p = It(v), v = Mo(p);
    }
  }
  return ga({
    width: h,
    height: b,
    x: f,
    y: u
  });
}
function Da(t, e) {
  const r = Ba(t).scrollLeft;
  return e ? e.left + r : Gr(Sr(t)).left + r;
}
function _l(t, e) {
  const r = t.getBoundingClientRect(), n = r.left + e.scrollLeft - Da(t, r), o = r.top + e.scrollTop;
  return {
    x: n,
    y: o
  };
}
function lv(t) {
  let {
    elements: e,
    rect: r,
    offsetParent: n,
    strategy: o
  } = t;
  const s = o === "fixed", d = Sr(n), l = e ? ja(e.floating) : !1;
  if (n === d || l && s)
    return r;
  let f = {
    scrollLeft: 0,
    scrollTop: 0
  }, u = xr(1);
  const h = xr(0), b = jr(n);
  if ((b || !s) && ((vn(n) !== "body" || Ma(d)) && (f = Ba(n)), b)) {
    const C = Gr(n);
    u = dn(n), h.x = C.x + n.clientLeft, h.y = C.y + n.clientTop;
  }
  const m = d && !b && !s ? _l(d, f) : xr(0);
  return {
    width: r.width * u.x,
    height: r.height * u.y,
    x: r.x * u.x - f.scrollLeft * u.x + h.x + m.x,
    y: r.y * u.y - f.scrollTop * u.y + h.y + m.y
  };
}
function cv(t) {
  return t.getClientRects ? Array.from(t.getClientRects()) : [];
}
function uv(t) {
  const e = Ba(t), r = t.ownerDocument.body, n = gr(t.scrollWidth, t.clientWidth, r.scrollWidth, r.clientWidth), o = gr(t.scrollHeight, t.clientHeight, r.scrollHeight, r.clientHeight);
  let s = -e.scrollLeft + Da(t);
  const d = -e.scrollTop;
  return lr(r).direction === "rtl" && (s += gr(t.clientWidth, r.clientWidth) - n), {
    width: n,
    height: o,
    x: s,
    y: d
  };
}
const fv = 25;
function mv(t, e, r) {
  r === void 0 && (r = "viewport");
  const n = r === "layoutViewport", o = It(t), s = Sr(t), d = o.visualViewport;
  let l = s.clientWidth, f = s.clientHeight, u = 0, h = 0;
  if (d) {
    const m = !ci() || e === "fixed";
    n ? m || (u = -d.offsetLeft, h = -d.offsetTop) : (l = d.width, f = d.height, m && (u = d.offsetLeft, h = d.offsetTop));
  }
  if (Da(s) <= 0) {
    const m = s.ownerDocument, C = m.body, p = getComputedStyle(C), v = m.compatMode === "CSS1Compat" && parseFloat(p.marginLeft) + parseFloat(p.marginRight) || 0, k = Math.abs(s.clientWidth - C.clientWidth - v), T = getComputedStyle(s).scrollbarGutter === "stable both-edges" ? k / 2 : k;
    T <= fv && (l -= T);
  }
  return {
    width: l,
    height: f,
    x: u,
    y: h
  };
}
function pv(t, e) {
  const r = Gr(t, !0, e === "fixed"), n = r.top + t.clientTop, o = r.left + t.clientLeft, s = dn(t), d = t.clientWidth * s.x, l = t.clientHeight * s.y, f = o * s.x, u = n * s.y;
  return {
    width: d,
    height: l,
    x: f,
    y: u
  };
}
function As(t, e, r) {
  let n;
  if (e === "viewport" || e === "layoutViewport")
    n = mv(t, r, e);
  else if (e === "document")
    n = uv(Sr(t));
  else if (dr(e))
    n = pv(e, r);
  else {
    const o = Cl(t);
    n = {
      x: e.x - o.x,
      y: e.y - o.y,
      width: e.width,
      height: e.height
    };
  }
  return ga(n);
}
function hv(t, e) {
  const r = e.get(t);
  if (r)
    return r;
  let n = $n(t, [], !1).filter((l) => dr(l) && vn(l) !== "body"), o = null;
  const s = lr(t).position === "fixed";
  let d = s ? Zr(t) : t;
  for (; dr(d) && !On(d); ) {
    const l = lr(d), f = li(d), u = o ? o.position : s ? "fixed" : "";
    !f && (u === "fixed" || u === "absolute" && l.position === "static") ? n = n.filter((b) => b !== d) : o = l, d = Zr(d);
  }
  return e.set(t, n), n;
}
function vv(t) {
  let {
    element: e,
    boundary: r,
    rootBoundary: n,
    strategy: o
  } = t;
  const d = [...r === "clippingAncestors" ? ja(e) ? [] : hv(e, this._c) : [].concat(r), n], l = As(e, d[0], o);
  let f = l.top, u = l.right, h = l.bottom, b = l.left;
  for (let m = 1; m < d.length; m++) {
    const C = As(e, d[m], o);
    f = gr(C.top, f), u = $r(C.right, u), h = $r(C.bottom, h), b = gr(C.left, b);
  }
  return {
    width: u - b,
    height: h - f,
    x: b,
    y: f
  };
}
function bv(t) {
  const {
    width: e,
    height: r
  } = Nl(t);
  return {
    width: e,
    height: r
  };
}
function gv(t, e, r) {
  const n = jr(e), o = Sr(e), s = r === "fixed", d = Gr(t, !0, s, e);
  let l = {
    scrollLeft: 0,
    scrollTop: 0
  };
  const f = xr(0);
  if ((n || !s) && ((vn(e) !== "body" || Ma(o)) && (l = Ba(e)), n)) {
    const m = Gr(e, !0, s, e);
    f.x = m.x + e.clientLeft, f.y = m.y + e.clientTop;
  }
  !n && o && (f.x = Da(o));
  const u = o && !n && !s ? _l(o, l) : xr(0), h = d.left + l.scrollLeft - f.x - u.x, b = d.top + l.scrollTop - f.y - u.y;
  return {
    x: h,
    y: b,
    width: d.width,
    height: d.height
  };
}
function eo(t) {
  return lr(t).position === "static";
}
function Rs(t, e) {
  if (!jr(t) || lr(t).position === "fixed")
    return null;
  if (e)
    return e(t);
  let r = t.offsetParent;
  return Sr(t) === r && (r = r.ownerDocument.body), r;
}
function Sl(t, e) {
  const r = It(t);
  if (ja(t))
    return r;
  if (!jr(t)) {
    let o = Zr(t);
    for (; o && !On(o); ) {
      if (dr(o) && !eo(o))
        return o;
      o = Zr(o);
    }
    return r;
  }
  let n = Rs(t, e);
  for (; n && nv(n) && eo(n); )
    n = Rs(n, e);
  return n && On(n) && eo(n) && !li(n) ? r : n || iv(t) || r;
}
const xv = async function(t) {
  const e = this.getOffsetParent || Sl, r = this.getDimensions, n = await r(t.floating);
  return {
    reference: gv(t.reference, await e(t.floating), t.strategy),
    floating: {
      x: 0,
      y: 0,
      width: n.width,
      height: n.height
    }
  };
};
function yv(t) {
  return lr(t).direction === "rtl";
}
const wv = {
  convertOffsetParentRelativeRectToViewportRelativeRect: lv,
  getDocumentElement: Sr,
  getClippingRect: vv,
  getOffsetParent: Sl,
  getElementRects: xv,
  getClientRects: cv,
  getDimensions: bv,
  getScale: dn,
  isElement: dr,
  isRTL: yv
};
function Tl(t, e) {
  return t.x === e.x && t.y === e.y && t.width === e.width && t.height === e.height;
}
function kv(t, e, r) {
  let n = null, o;
  const s = Sr(t);
  function d() {
    var h;
    clearTimeout(o), (h = n) == null || h.disconnect(), n = null;
  }
  function l(h, b) {
    h === void 0 && (h = !1), b === void 0 && (b = 1), d();
    const m = t.getBoundingClientRect(), {
      left: C,
      top: p,
      width: v,
      height: k
    } = m;
    if (h || e(), !v || !k)
      return;
    const T = Gn(p), $ = Gn(s.clientWidth - (C + v)), M = Gn(s.clientHeight - (p + k)), j = Gn(C), S = {
      rootMargin: -T + "px " + -$ + "px " + -M + "px " + -j + "px",
      threshold: gr(0, $r(1, b)) || 1
    };
    let A = !0;
    function D(G) {
      const Y = G[0].intersectionRatio;
      if (!Tl(m, t.getBoundingClientRect()))
        return l();
      if (Y !== b) {
        if (!A)
          return l();
        Y ? l(!1, Y) : o = setTimeout(() => {
          l(!1, 1e-7);
        }, 1e3);
      }
      A = !1;
    }
    try {
      n = new IntersectionObserver(D, {
        ...S,
        // Handle <iframe>s
        root: s.ownerDocument
      });
    } catch {
      n = new IntersectionObserver(D, S);
    }
    n.observe(t);
  }
  const f = It(t), u = () => l(r);
  return f.addEventListener("resize", u), l(!0), () => {
    f.removeEventListener("resize", u), d();
  };
}
function Nv(t, e, r, n) {
  n === void 0 && (n = {});
  const {
    ancestorScroll: o = !0,
    ancestorResize: s = !0,
    elementResize: d = typeof ResizeObserver == "function",
    layoutShift: l = typeof IntersectionObserver == "function",
    animationFrame: f = !1
  } = n, u = ui(t), h = o || s ? [...u ? $n(u) : [], ...e ? $n(e) : []] : [];
  h.forEach((T) => {
    o && T.addEventListener("scroll", r), s && T.addEventListener("resize", r);
  });
  const b = u && l ? kv(u, r, s) : null;
  let m = -1, C = null;
  d && (C = new ResizeObserver((T) => {
    let [$] = T;
    $ && $.target === u && C && e && (C.unobserve(e), cancelAnimationFrame(m), m = requestAnimationFrame(() => {
      var M;
      (M = C) == null || M.observe(e);
    })), r();
  }), u && !f && C.observe(u), e && C.observe(e));
  let p, v = f ? Gr(t) : null;
  f && k();
  function k() {
    const T = Gr(t);
    v && !Tl(v, T) && r(), v = T, p = requestAnimationFrame(k);
  }
  return r(), () => {
    var T;
    h.forEach(($) => {
      o && $.removeEventListener("scroll", r), s && $.removeEventListener("resize", r);
    }), b == null || b(), (T = C) == null || T.disconnect(), C = null, f && cancelAnimationFrame(p);
  };
}
const Cv = Qh, _v = ev, Sv = Yh, Tv = rv, Ev = Kh, Is = Xh, Pv = tv, Av = (t, e, r) => {
  const n = /* @__PURE__ */ new Map(), o = r ?? {}, s = {
    ...wv,
    ...o.platform,
    _c: n
  };
  return Gh(t, e, {
    ...o,
    platform: s
  });
};
var Rv = typeof document < "u", Iv = function() {
}, ra = Rv ? lc : Iv;
function xa(t, e) {
  if (t === e)
    return !0;
  if (typeof t != typeof e)
    return !1;
  if (typeof t == "function" && t.toString() === e.toString())
    return !0;
  let r, n, o;
  if (t && e && typeof t == "object") {
    if (Array.isArray(t)) {
      if (r = t.length, r !== e.length) return !1;
      for (n = r; n-- !== 0; )
        if (!xa(t[n], e[n]))
          return !1;
      return !0;
    }
    if (o = Object.keys(t), r = o.length, r !== Object.keys(e).length)
      return !1;
    for (n = r; n-- !== 0; )
      if (!{}.hasOwnProperty.call(e, o[n]))
        return !1;
    for (n = r; n-- !== 0; ) {
      const s = o[n];
      if (!(s === "_owner" && t.$$typeof) && !xa(t[s], e[s]))
        return !1;
    }
    return !0;
  }
  return t !== t && e !== e;
}
function El(t) {
  return typeof window > "u" ? 1 : (t.ownerDocument.defaultView || window).devicePixelRatio || 1;
}
function Os(t, e) {
  const r = El(t);
  return Math.round(e * r) / r;
}
function to(t) {
  const e = g.useRef(t);
  return ra(() => {
    e.current = t;
  }), e;
}
function Ov(t) {
  t === void 0 && (t = {});
  const {
    placement: e = "bottom",
    strategy: r = "absolute",
    middleware: n = [],
    platform: o,
    elements: {
      reference: s,
      floating: d
    } = {},
    transform: l = !0,
    whileElementsMounted: f,
    open: u
  } = t, [h, b] = g.useState({
    x: 0,
    y: 0,
    strategy: r,
    placement: e,
    middlewareData: {},
    isPositioned: !1
  }), [m, C] = g.useState(n);
  xa(m, n) || C(n);
  const [p, v] = g.useState(null), [k, T] = g.useState(null), $ = g.useCallback((Z) => {
    Z !== S.current && (S.current = Z, v(Z));
  }, []), M = g.useCallback((Z) => {
    Z !== A.current && (A.current = Z, T(Z));
  }, []), j = s || p, _ = d || k, S = g.useRef(null), A = g.useRef(null), D = g.useRef(h), G = f != null, Y = to(f), se = to(o), B = to(u), de = g.useCallback(() => {
    if (!S.current || !A.current)
      return;
    const Z = {
      placement: e,
      strategy: r,
      middleware: m
    };
    se.current && (Z.platform = se.current), Av(S.current, A.current, Z).then((ce) => {
      const ee = {
        ...ce,
        // The floating element's position may be recomputed while it's closed
        // but still mounted (such as when transitioning out). To ensure
        // `isPositioned` will be `false` initially on the next open, avoid
        // setting it to `true` when `open === false` (must be specified).
        isPositioned: B.current !== !1
      };
      q.current && !xa(D.current, ee) && (D.current = ee, Lo.flushSync(() => {
        b(ee);
      }));
    });
  }, [m, e, r, se, B]);
  ra(() => {
    u === !1 && D.current.isPositioned && (D.current.isPositioned = !1, b((Z) => ({
      ...Z,
      isPositioned: !1
    })));
  }, [u]);
  const q = g.useRef(!1);
  ra(() => (q.current = !0, () => {
    q.current = !1;
  }), []), ra(() => {
    if (j && (S.current = j), _ && (A.current = _), j && _) {
      if (Y.current)
        return Y.current(j, _, de);
      de();
    }
  }, [j, _, de, Y, G]);
  const L = g.useMemo(() => ({
    reference: S,
    floating: A,
    setReference: $,
    setFloating: M
  }), [$, M]), xe = g.useMemo(() => ({
    reference: j,
    floating: _
  }), [j, _]), oe = g.useMemo(() => {
    const Z = {
      position: r,
      left: 0,
      top: 0
    };
    if (!xe.floating)
      return Z;
    const ce = Os(xe.floating, h.x), ee = Os(xe.floating, h.y);
    return l ? {
      ...Z,
      transform: "translate(" + ce + "px, " + ee + "px)",
      ...El(xe.floating) >= 1.5 && {
        willChange: "transform"
      }
    } : {
      position: r,
      left: ce,
      top: ee
    };
  }, [r, l, xe.floating, h.x, h.y]);
  return g.useMemo(() => ({
    ...h,
    update: de,
    refs: L,
    elements: xe,
    floatingStyles: oe
  }), [h, de, L, xe, oe]);
}
const $v = (t) => {
  function e(r) {
    return {}.hasOwnProperty.call(r, "current");
  }
  return {
    name: "arrow",
    options: t,
    fn(r) {
      const {
        element: n,
        padding: o
      } = typeof t == "function" ? t(r) : t;
      return n && e(n) ? n.current != null ? Is({
        element: n.current,
        padding: o
      }).fn(r) : {} : n ? Is({
        element: n,
        padding: o
      }).fn(r) : {};
    }
  };
}, Mv = (t, e) => {
  const r = Cv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, jv = (t, e) => {
  const r = _v(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, Bv = (t, e) => ({
  fn: Pv(t).fn,
  options: [t, e]
}), Dv = (t, e) => {
  const r = Sv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, Lv = (t, e) => {
  const r = Tv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, zv = (t, e) => {
  const r = Ev(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, Fv = (t, e) => {
  const r = $v(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
};
var Uv = Object.defineProperty, Vv = (t, e) => Uv(t, "name", { value: e, configurable: !0 }), Hv = /* @__PURE__ */ g.forwardRef(
  /* @__PURE__ */ Vv(function(e, r) {
    const { children: n, width: o = 10, height: s = 5, ...d } = e;
    return /* @__PURE__ */ a(
      ur.svg,
      {
        ...d,
        ref: r,
        width: o,
        height: s,
        viewBox: "0 0 30 10",
        preserveAspectRatio: "none",
        children: e.asChild ? n : /* @__PURE__ */ a("polygon", { points: "0,0 30,0 15,10" })
      }
    );
  }, "Arrow")
), Wv = Object.defineProperty, qv = (t, e) => Wv(t, "name", { value: e, configurable: !0 });
function Pl(t) {
  const [e, r] = g.useState(void 0);
  return Rt(() => {
    if (t) {
      r({ width: t.offsetWidth, height: t.offsetHeight });
      let n = 0;
      const o = new ResizeObserver((s) => {
        if (!Array.isArray(s) || !s.length)
          return;
        const d = s[0];
        window.cancelAnimationFrame(n), n = window.requestAnimationFrame(() => {
          let l, f;
          if ("borderBoxSize" in d) {
            const u = d.borderBoxSize, h = Array.isArray(u) ? u[0] : u;
            l = h.inlineSize, f = h.blockSize;
          } else
            l = t.offsetWidth, f = t.offsetHeight;
          r({ width: l, height: f });
        });
      });
      return o.observe(t, { box: "border-box" }), () => {
        window.cancelAnimationFrame(n), o.unobserve(t);
      };
    } else
      r(void 0);
  }, [t]), e;
}
qv(Pl, "useSize");
var Zv = Object.defineProperty, yr = (t, e) => Zv(t, "name", { value: e, configurable: !0 }), $s = {
  Partial: "partial"
}, Ms = {
  Optimized: "optimized",
  Always: "always"
}, Al = "Popper", [Rl, Il] = /* @__PURE__ */ Sa(Al), [Gv, Ol] = Rl(Al), Xv = /* @__PURE__ */ yr((t) => {
  const { __scopePopper: e, children: r } = t, [n, o] = g.useState(null), [s, d] = g.useState(void 0);
  return /* @__PURE__ */ a(
    Gv,
    {
      scope: e,
      anchor: n,
      onAnchorChange: o,
      placementState: s,
      setPlacementState: d,
      children: r
    }
  );
}, "Popper"), Yv = "PopperAnchor", Kv = /* @__PURE__ */ g.forwardRef(
  /* @__PURE__ */ yr(function(e, r) {
    const { __scopePopper: n, virtualRef: o, ...s } = e, d = Ol(Yv, n), l = g.useRef(null), f = d.onAnchorChange, u = g.useCallback(
      (v) => {
        l.current = v, v && f(v);
      },
      [f]
    ), h = Qt(r, u), b = g.useRef(null);
    g.useEffect(() => {
      if (!o)
        return;
      const v = b.current;
      b.current = o.current, v !== b.current && f(b.current);
    });
    const m = d.placementState && La(d.placementState), C = m == null ? void 0 : m[0], p = m == null ? void 0 : m[1];
    return o ? null : /* @__PURE__ */ a(
      ur.div,
      {
        "data-radix-popper-side": C,
        "data-radix-popper-align": p,
        ...s,
        ref: h
      }
    );
  }, "PopperAnchor")
), $l = "PopperContent", [Jv, Qv] = Rl($l), eb = /* @__PURE__ */ g.forwardRef(
  /* @__PURE__ */ yr(function(e, r) {
    var be, K, ze, $e, We, lt, Ae;
    const {
      __scopePopper: n,
      side: o = "bottom",
      sideOffset: s = 0,
      align: d = "center",
      alignOffset: l = 0,
      arrowPadding: f = 0,
      avoidCollisions: u = !0,
      collisionBoundary: h = [],
      collisionPadding: b = 0,
      sticky: m = $s.Partial,
      hideWhenDetached: C = !1,
      updatePositionStrategy: p = Ms.Optimized,
      onPlaced: v,
      ...k
    } = e, T = Ol($l, n), [$, M] = g.useState(null), j = Qt(r, M), [_, S] = g.useState(null), A = Pl(_), D = (A == null ? void 0 : A.width) ?? 0, G = (A == null ? void 0 : A.height) ?? 0, Y = o + (d !== "center" ? "-" + d : ""), se = typeof b == "number" ? b : { top: 0, right: 0, bottom: 0, left: 0, ...b }, B = Array.isArray(h) ? h : [h], de = B.length > 0, q = {
      padding: se,
      boundary: B.filter(Ml),
      // with `strategy: 'fixed'`, this is the only way to get it to respect boundaries
      altBoundary: de
    }, { refs: L, floatingStyles: xe, placement: oe, isPositioned: Z, middlewareData: ce } = Ov({
      // default to `fixed` strategy so users don't have to pick and we also avoid focus scroll issues
      strategy: "fixed",
      placement: Y,
      whileElementsMounted: /* @__PURE__ */ yr((...we) => Nv(...we, {
        animationFrame: p === Ms.Always
      }), "whileElementsMounted"),
      elements: {
        reference: T.anchor
      },
      middleware: [
        Mv({ mainAxis: s + G, alignmentAxis: l }),
        u && jv({
          mainAxis: !0,
          crossAxis: !1,
          // Spread rather than passing `limiter: undefined`, which
          // `exactOptionalPropertyTypes` rejects for Floating UI's optional option.
          ...m === $s.Partial ? { limiter: Bv() } : {},
          ...q
        }),
        u && Dv({ ...q }),
        Lv({
          ...q,
          apply: /* @__PURE__ */ yr(({ elements: we, rects: E, availableWidth: H, availableHeight: ke }) => {
            const { width: Xe, height: Ye } = E.reference, et = we.floating.style;
            et.setProperty("--radix-popper-available-width", `${H}px`), et.setProperty("--radix-popper-available-height", `${ke}px`), et.setProperty("--radix-popper-anchor-width", `${Xe}px`), et.setProperty("--radix-popper-anchor-height", `${Ye}px`);
          }, "apply")
        }),
        _ && Fv({ element: _, padding: f }),
        ab({ arrowWidth: D, arrowHeight: G }),
        C && // `hide` detects whether the anchor (reference) is clipped, so when
        // no explicit `collisionBoundary` is set we omit `boundary` entirely
        // and fall back to Floating UI's default clipping ancestors (e.g. a
        // scrollable menu). This lets an occluded submenu hide once its anchor
        // scrolls out of view (#3237). The collision/size middlewares
        // deliberately keep the viewport-based default to avoid clamping
        // content rendered inside transformed or overflow-clipping portal
        // containers. The key is omitted rather than set to `undefined`
        // because `exactOptionalPropertyTypes` rejects the explicit value.
        zv(
          de ? { strategy: "referenceHidden", ...q } : {
            strategy: "referenceHidden",
            padding: q.padding,
            altBoundary: q.altBoundary
          }
        )
      ]
    }), ee = T.setPlacementState;
    Rt(() => (ee(oe), () => {
      ee(void 0);
    }), [oe, ee]);
    const [He, Re] = La(oe), Ie = qr(v);
    Rt(() => {
      Z && (Ie == null || Ie());
    }, [Z, Ie]);
    const Oe = (be = ce.arrow) == null ? void 0 : be.x, Ge = (K = ce.arrow) == null ? void 0 : K.y, R = ((ze = ce.arrow) == null ? void 0 : ze.centerOffset) !== 0, [ue, ye] = g.useState();
    return Rt(() => {
      $ && ye(window.getComputedStyle($).zIndex);
    }, [$]), /* @__PURE__ */ a(
      "div",
      {
        ref: L.setFloating,
        "data-radix-popper-content-wrapper": "",
        style: {
          ...xe,
          transform: Z ? xe.transform : "translate(0, -200%)",
          // keep off the page when measuring
          minWidth: "max-content",
          zIndex: ue,
          "--radix-popper-transform-origin": [
            ($e = ce.transformOrigin) == null ? void 0 : $e.x,
            (We = ce.transformOrigin) == null ? void 0 : We.y
          ].join(" "),
          // hide the content if using the hide middleware and should be hidden
          // set visibility to hidden and disable pointer events so the UI behaves
          // as if the PopperContent isn't there at all
          ...((lt = ce.hide) == null ? void 0 : lt.referenceHidden) && {
            visibility: "hidden",
            pointerEvents: "none"
          }
        },
        dir: e.dir,
        children: /* @__PURE__ */ a(
          Jv,
          {
            scope: n,
            placedSide: He,
            placedAlign: Re,
            onArrowChange: S,
            arrowX: Oe,
            arrowY: Ge,
            shouldHideArrow: R,
            children: /* @__PURE__ */ a(
              ur.div,
              {
                "data-side": He,
                "data-align": Re,
                ...k,
                ref: j,
                style: {
                  ...k.style,
                  // if the PopperContent hasn't been placed yet (not all
                  // measurements done) we prevent animations so that users'
                  // animations don't kick in too early from the wrong sides.
                  animation: Z ? (Ae = k.style) == null ? void 0 : Ae.animation : "none"
                }
              }
            )
          }
        )
      }
    );
  }, "PopperContent")
), tb = "PopperArrow", rb = {
  top: "bottom",
  right: "left",
  bottom: "top",
  left: "right"
}, nb = /* @__PURE__ */ g.forwardRef(
  /* @__PURE__ */ yr(function(e, r) {
    const { __scopePopper: n, ...o } = e, s = Qv(tb, n), d = rb[s.placedSide];
    return (
      // we have to use an extra wrapper because `ResizeObserver` (used by `useSize`)
      // doesn't report size as we'd expect on SVG elements.
      // it reports their bounding box which is effectively the largest path inside the SVG.
      /* @__PURE__ */ a(
        "span",
        {
          ref: s.onArrowChange,
          style: {
            position: "absolute",
            left: s.arrowX,
            top: s.arrowY,
            [d]: 0,
            transformOrigin: {
              top: "",
              right: "0 0",
              bottom: "center 0",
              left: "100% 0"
            }[s.placedSide],
            transform: {
              top: "translateY(100%)",
              right: "translateY(50%) rotate(90deg) translateX(-50%)",
              bottom: "rotate(180deg)",
              left: "translateY(50%) rotate(-90deg) translateX(50%)"
            }[s.placedSide],
            visibility: s.shouldHideArrow ? "hidden" : void 0
          },
          children: /* @__PURE__ */ a(
            Hv,
            {
              ...o,
              ref: r,
              style: {
                ...o.style,
                // ensures the element can be measured correctly (mostly for if SVG)
                display: "block"
              }
            }
          )
        }
      )
    );
  }, "PopperArrow")
);
function Ml(t) {
  return t !== null;
}
yr(Ml, "isNotNull");
var ab = /* @__PURE__ */ yr((t) => ({
  name: "transformOrigin",
  options: t,
  fn(e) {
    var k, T, $;
    const { placement: r, rects: n, middlewareData: o } = e, d = ((k = o.arrow) == null ? void 0 : k.centerOffset) !== 0, l = d ? 0 : t.arrowWidth, f = d ? 0 : t.arrowHeight, [u, h] = La(r), b = { start: "0%", center: "50%", end: "100%" }[h], m = (((T = o.arrow) == null ? void 0 : T.x) ?? 0) + l / 2, C = ((($ = o.arrow) == null ? void 0 : $.y) ?? 0) + f / 2;
    let p = "", v = "";
    return u === "bottom" ? (p = d ? b : `${m}px`, v = `${-f}px`) : u === "top" ? (p = d ? b : `${m}px`, v = `${n.floating.height + f}px`) : u === "right" ? (p = `${-f}px`, v = d ? b : `${C}px`) : u === "left" && (p = `${n.floating.width + f}px`, v = d ? b : `${C}px`), { data: { x: p, y: v } };
  }
}), "transformOrigin");
function La(t) {
  const [e, r = "center"] = t.split("-");
  return [e, r];
}
yr(La, "getSideAndAlignFromPlacement");
var ob = Object.defineProperty, fr = (t, e) => ob(t, "name", { value: e, configurable: !0 }), fi = "Popover", [jl, Kb] = /* @__PURE__ */ Sa(fi, [
  Il
]), za = Il(), [ib, bn] = jl(fi), sb = /* @__PURE__ */ fr((t) => {
  const {
    __scopePopover: e,
    children: r,
    open: n,
    defaultOpen: o,
    onOpenChange: s,
    modal: d = !1
  } = t, l = za(e), f = g.useRef(null), [u, h] = g.useState(!1), [b, m] = g.useState(0), [C, p] = g.useState(0), [v, k] = Ho({
    prop: n,
    defaultProp: o ?? !1,
    onChange: s,
    caller: fi
  });
  return /* @__PURE__ */ a(Xv, { ...l, children: /* @__PURE__ */ a(
    ib,
    {
      scope: e,
      contentId: on(),
      titleId: on(),
      descriptionId: on(),
      titlePresent: b > 0,
      descriptionPresent: C > 0,
      setTitleCount: m,
      setDescriptionCount: p,
      triggerRef: f,
      open: v,
      onOpenChange: k,
      onOpenToggle: g.useCallback(() => k((T) => !T), [k]),
      hasCustomAnchor: u,
      onCustomAnchorAdd: g.useCallback(() => h(!0), []),
      onCustomAnchorRemove: g.useCallback(() => h(!1), []),
      modal: d,
      children: r
    }
  ) });
}, "Popover"), db = "PopoverTrigger", lb = /* @__PURE__ */ g.forwardRef(
  /* @__PURE__ */ fr(function(e, r) {
    const { __scopePopover: n, ...o } = e, s = bn(db, n), d = za(n), l = Qt(r, s.triggerRef), f = /* @__PURE__ */ a(
      ur.button,
      {
        type: "button",
        "aria-haspopup": "dialog",
        "aria-expanded": s.open,
        "aria-controls": s.open ? s.contentId : void 0,
        "data-state": mi(s.open),
        ...o,
        ref: l,
        onClick: Vt(e.onClick, s.onOpenToggle)
      }
    );
    return s.hasCustomAnchor ? f : /* @__PURE__ */ a(Kv, { asChild: !0, ...d, children: f });
  }, "PopoverTrigger")
), Bl = "PopoverPortal", [cb, ub] = jl(Bl, {
  forceMount: void 0
}), fb = /* @__PURE__ */ fr((t) => {
  const { __scopePopover: e, forceMount: r, children: n, container: o } = t, s = bn(Bl, e);
  return /* @__PURE__ */ a(cb, { scope: e, forceMount: r, children: /* @__PURE__ */ a(zn, { present: r || s.open, children: /* @__PURE__ */ a(Vd, { asChild: !0, container: o, children: n }) }) });
}, "PopoverPortal"), Mn = "PopoverContent", mb = /* @__PURE__ */ g.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ fr(function(e, r) {
    const n = ub(Mn, e.__scopePopover), { forceMount: o = n.forceMount, ...s } = e, d = bn(Mn, e.__scopePopover);
    return /* @__PURE__ */ a(zn, { present: o || d.open, children: d.modal ? /* @__PURE__ */ a(hb, { ...s, ref: r }) : /* @__PURE__ */ a(vb, { ...s, ref: r }) });
  }, "PopoverContent")
), pb = /* @__PURE__ */ Ta("PopoverContent.RemoveScroll"), hb = /* @__PURE__ */ g.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ fr(function(e, r) {
    const n = bn(Mn, e.__scopePopover), o = g.useRef(null), s = Qt(r, o), d = g.useRef(!1), { nodes: l, registry: f } = Go();
    return g.useEffect(() => {
      const u = o.current;
      if (u) {
        const h = u.ownerDocument;
        return Aa(/* @__PURE__ */ new Set([u]), h.body);
      }
    }, []), /* @__PURE__ */ a(
      Ko,
      {
        as: pb,
        allowPinchZoom: !0,
        shards: g.useMemo(
          () => [o, ...l.map((u) => ({ current: u }))],
          [o, l]
        ),
        children: /* @__PURE__ */ a(
          Dl,
          {
            ...e,
            ref: s,
            branchNodes: l,
            branchRegistry: f,
            trapFocus: n.open,
            disableOutsidePointerEvents: !0,
            onCloseAutoFocus: Vt(e.onCloseAutoFocus, (u) => {
              var h;
              u.preventDefault(), d.current || (h = n.triggerRef.current) == null || h.focus();
            }),
            onPointerDownOutside: Vt(
              e.onPointerDownOutside,
              (u) => {
                const h = u.detail.originalEvent, b = h.button === 0 && h.ctrlKey === !0, m = h.button === 2 || b;
                d.current = m;
              },
              { checkForDefaultPrevented: !1 }
            ),
            onFocusOutside: Vt(
              e.onFocusOutside,
              (u) => u.preventDefault(),
              { checkForDefaultPrevented: !1 }
            )
          }
        )
      }
    );
  }, "PopoverContentModal")
), vb = /* @__PURE__ */ g.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ fr(function(e, r) {
    const n = bn(Mn, e.__scopePopover), o = g.useRef(!1), s = g.useRef(!1);
    return /* @__PURE__ */ a(
      Dl,
      {
        ...e,
        ref: r,
        trapFocus: !1,
        disableOutsidePointerEvents: !1,
        onCloseAutoFocus: (d) => {
          var l, f;
          (l = e.onCloseAutoFocus) == null || l.call(e, d), d.defaultPrevented || (o.current || (f = n.triggerRef.current) == null || f.focus(), d.preventDefault()), o.current = !1, s.current = !1;
        },
        onInteractOutside: (d) => {
          var u, h;
          (u = e.onInteractOutside) == null || u.call(e, d), d.defaultPrevented || (o.current = !0, d.detail.originalEvent.type === "pointerdown" && (s.current = !0));
          const l = d.target;
          ((h = n.triggerRef.current) == null ? void 0 : h.contains(l)) && d.preventDefault(), d.detail.originalEvent.type === "focusin" && s.current && d.preventDefault();
        }
      }
    );
  }, "PopoverContentNonModal")
), Dl = /* @__PURE__ */ g.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ fr(function(e, r) {
    const {
      __scopePopover: n,
      trapFocus: o,
      onOpenAutoFocus: s,
      onCloseAutoFocus: d,
      disableOutsidePointerEvents: l,
      onEscapeKeyDown: f,
      onPointerDownOutside: u,
      onFocusOutside: h,
      onInteractOutside: b,
      "aria-describedby": m,
      branchNodes: C,
      branchRegistry: p,
      ...v
    } = e, k = bn(Mn, n), T = za(n), [$, M] = g.useState(null), j = Qt(r, M);
    return jd($), Ea(), /* @__PURE__ */ a(Zo, { registry: p, children: /* @__PURE__ */ a(
      $d,
      {
        asChild: !0,
        loop: !0,
        trapped: o,
        branches: C,
        onMountAutoFocus: s,
        onUnmountAutoFocus: d,
        children: /* @__PURE__ */ a(
          Ad,
          {
            asChild: !0,
            disableOutsidePointerEvents: l,
            onInteractOutside: b,
            onEscapeKeyDown: f,
            onPointerDownOutside: u,
            onFocusOutside: h,
            onDismiss: () => k.onOpenChange(!1),
            deferPointerDownOutside: !0,
            children: /* @__PURE__ */ a(
              eb,
              {
                "data-state": mi(k.open),
                role: "dialog",
                id: k.contentId,
                "aria-labelledby": k.titlePresent ? k.titleId : void 0,
                "aria-describedby": k.descriptionPresent ? Ll(m, k.descriptionId) : m,
                ...T,
                ...v,
                ref: j,
                style: {
                  ...v.style,
                  "--radix-popover-content-transform-origin": "var(--radix-popper-transform-origin)",
                  "--radix-popover-content-available-width": "var(--radix-popper-available-width)",
                  "--radix-popover-content-available-height": "var(--radix-popper-available-height)",
                  "--radix-popover-trigger-width": "var(--radix-popper-anchor-width)",
                  "--radix-popover-trigger-height": "var(--radix-popper-anchor-height)"
                }
              }
            )
          }
        )
      }
    ) });
  }, "PopoverContentImpl")
), bb = /* @__PURE__ */ g.forwardRef(
  /* @__PURE__ */ fr(function(e, r) {
    const { __scopePopover: n, ...o } = e, s = za(n);
    return /* @__PURE__ */ a(nb, { ...s, ...o, ref: r });
  }, "PopoverArrow")
);
function mi(t) {
  return t ? "open" : "closed";
}
fr(mi, "getState");
function Ll(...t) {
  const e = /* @__PURE__ */ new Set();
  for (const r of t)
    if (typeof r == "string")
      for (const n of String(r).trim().split(/\s+/))
        n && e.add(n);
  return e.size > 0 ? Array.from(e).join(" ") : void 0;
}
fr(Ll, "concatAriaDescribedby");
function gb(t) {
  switch (t) {
    case "synced":
      return {
        text: "已同步",
        cls: "bg-[var(--success-bg)] text-[var(--success-fg)] border-[var(--success-border)]",
        icon: /* @__PURE__ */ a(Fr, { className: "w-3.5 h-3.5 text-[var(--success)] shrink-0" })
      };
    case "syncing":
      return {
        text: "同步中",
        cls: "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]",
        icon: /* @__PURE__ */ a(In, { className: "w-3.5 h-3.5 text-[var(--tone-sky)] animate-spin shrink-0" })
      };
    case "lagging":
      return {
        text: "存在滞后",
        cls: "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)]",
        icon: /* @__PURE__ */ a(Po, { className: "w-3.5 h-3.5 text-[var(--warning)] shrink-0" })
      };
    case "stale":
      return {
        text: "较长时间未更新",
        cls: "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)]",
        icon: /* @__PURE__ */ a(Po, { className: "w-3.5 h-3.5 text-[var(--warning)] shrink-0" })
      };
    case "error":
      return {
        text: "同步异常",
        cls: "bg-[var(--destructive-bg)] text-[var(--destructive-fg)] border-[var(--destructive-border)]",
        icon: /* @__PURE__ */ a(fn, { className: "w-3.5 h-3.5 text-[var(--destructive)] shrink-0" })
      };
  }
}
const js = "邮箱未开通", ro = "当前登录邮箱尚未开通企业邮局，未同步收发目录；可切换名下已开通的协作 Bot 邮箱使用，或联系管理员开通";
function xb(t) {
  return t.overallState === "error" && (t.summaryText.includes("尚未开通企业邮局") || t.directories.some((e) => e.detail.includes("尚未开通企业邮局")));
}
function yb({
  syncHealth: t,
  onRefresh: e,
  compact: r = !1,
  theme: n,
  hostTokensInherited: o = !1
}) {
  const s = t.overallState !== "synced", d = t.overallState === "error", l = xb(t), f = n ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), u = l ? js : r ? d ? "连接异常" : s ? "同步滞后" : t.summaryText : t.summaryText, h = l ? ro : `邮箱同步状态：${t.summaryText}`, b = l ? `${js}：${ro}` : "邮箱同步状态";
  return /* @__PURE__ */ i(sb, { children: [
    /* @__PURE__ */ a(lb, { asChild: !0, children: r && !s ? /* @__PURE__ */ i(
      "button",
      {
        type: "button",
        "data-testid": "sync-health-trigger",
        title: `邮箱同步状态：${t.summaryText}`,
        "aria-label": "邮箱同步状态",
        className: "inline-flex h-7 w-7 items-center justify-center rounded-[10px] border border-[var(--input)] bg-[var(--card)] text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
        children: [
          /* @__PURE__ */ a(
            "span",
            {
              className: "w-2 h-2 rounded-full shrink-0",
              style: { backgroundColor: "var(--working-dot)" }
            }
          ),
          /* @__PURE__ */ a("span", { className: "sr-only", children: t.summaryText })
        ]
      }
    ) : /* @__PURE__ */ i(
      "button",
      {
        type: "button",
        "data-testid": "sync-health-trigger",
        title: h,
        "aria-label": b,
        className: `inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium border ${r ? "h-7" : ""} ${l ? "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)] hover:opacity-90" : d ? "bg-[var(--destructive-bg)] text-[var(--destructive-fg)] border-[var(--destructive-border)] hover:opacity-90" : s ? "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)] hover:opacity-90" : "bg-[var(--muted)] text-[var(--muted-foreground)] border-[var(--border)] hover:bg-[var(--secondary)]"}`,
        children: [
          l ? /* @__PURE__ */ a(
            fn,
            {
              className: "w-3.5 h-3.5 shrink-0 text-[var(--warning)]",
              "aria-hidden": "true"
            }
          ) : /* @__PURE__ */ a(
            "span",
            {
              className: "w-2 h-2 rounded-full shrink-0",
              style: {
                backgroundColor: d ? "var(--destructive)" : s ? "var(--warning)" : "var(--working-dot)"
              }
            }
          ),
          /* @__PURE__ */ a("span", { className: "whitespace-nowrap", children: u })
        ]
      }
    ) }),
    /* @__PURE__ */ a(fb, { children: /* @__PURE__ */ a(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": f,
        "data-host-tokens": o ? "inherited" : "fallback",
        children: /* @__PURE__ */ i(
          mb,
          {
            align: "end",
            sideOffset: 8,
            "data-testid": "sync-health-popover-panel",
            style: { boxShadow: "var(--shadow-popover)" },
            className: "z-50 w-80 rounded-[14px] border border-[var(--border)] bg-[var(--popover)] p-4 text-[var(--foreground)]",
            children: [
              /* @__PURE__ */ i("div", { className: "flex items-center justify-between gap-2 mb-3", children: [
                /* @__PURE__ */ i("div", { className: "min-w-0", children: [
                  /* @__PURE__ */ a("div", { className: "text-sm font-semibold text-[var(--foreground)]", children: "邮箱目录同步状态" }),
                  /* @__PURE__ */ a("div", { className: "text-xs text-[var(--muted-foreground)] truncate", children: t.mailboxAddress })
                ] }),
                e && /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    onClick: e,
                    className: "text-xs px-2.5 py-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: "刷新"
                  }
                )
              ] }),
              l ? /* @__PURE__ */ a(
                "div",
                {
                  "data-testid": "sync-health-unprovisioned-guide",
                  className: "mb-3 rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-2.5 text-[12px] leading-relaxed text-[var(--warning-fg)]",
                  children: ro
                }
              ) : s ? /* @__PURE__ */ a(
                "div",
                {
                  className: `mb-3 rounded-[10px] border p-2.5 text-[12px] leading-relaxed ${d ? "border-[var(--destructive-border)] bg-[var(--destructive-bg)] text-[var(--destructive-fg)]" : "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]"}`,
                  children: t.summaryText
                }
              ) : null,
              /* @__PURE__ */ a("div", { className: "space-y-2", children: t.directories.map((m) => {
                const C = l && m.state === "error" ? {
                  text: "未开通",
                  cls: "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)]",
                  icon: /* @__PURE__ */ a(fn, { className: "w-3.5 h-3.5 text-[var(--warning)] shrink-0" })
                } : gb(m.state);
                return /* @__PURE__ */ i(
                  "div",
                  {
                    className: "rounded-[10px] border border-[var(--border)] bg-[var(--muted)] p-2.5",
                    children: [
                      /* @__PURE__ */ i("div", { className: "flex items-center justify-between gap-2", children: [
                        /* @__PURE__ */ a("span", { className: "text-xs font-semibold text-[var(--foreground)] truncate", children: m.label }),
                        /* @__PURE__ */ i(
                          "span",
                          {
                            className: `inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 ${C.cls}`,
                            children: [
                              C.icon,
                              C.text,
                              " · ",
                              m.lastSyncedAt
                            ]
                          }
                        )
                      ] }),
                      /* @__PURE__ */ a("p", { className: "mt-1 text-[11.5px] text-[var(--muted-foreground)] leading-relaxed", children: m.detail })
                    ]
                  },
                  m.directory
                );
              }) }),
              /* @__PURE__ */ a(bb, { className: "fill-[var(--popover)]" })
            ]
          }
        )
      }
    ) })
  ] });
}
const wb = /^(?:local[-_]?user[-_]?|usr[-_]|user[-_]|uid[-_]|acct[-_]|member[-_]|cuid[-_]|tl\d*[-_])/i, kb = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function zl(t, e) {
  const r = (t == null ? void 0 : t.trim()) ?? "";
  if (!r || wb.test(r) || kb.test(r)) return !0;
  const n = e == null ? void 0 : e.trim();
  return !!(n && r.toLowerCase() === n.toLowerCase() && /^[a-z0-9._:@-]+$/i.test(r) && /[\d_-]/.test(r));
}
function _n(t, e) {
  return zl(t, e) ? "本人" : t.trim();
}
function jo(t) {
  var r;
  return ((r = t.split("@")[0]) == null ? void 0 : r.trim()) || t;
}
function Nb(t) {
  var n;
  const e = jo(t.mailbox);
  return `${t.name.includes("｜") && ((n = t.name.split("｜").pop()) == null ? void 0 : n.trim()) || t.name.trim()} · ${e}`;
}
function Cb(t) {
  return `<!doctype html><html><head><meta charset="utf-8" /><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none';" /></head><body style="margin:0;padding:8px 10px;background:#fcfbf7;font-family:'PingFang SC','Hiragino Sans GB','Noto Sans SC','Microsoft YaHei',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:13.5px;color:#0e2b27;line-height:1.65;">${t.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "").replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, "").replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, "").replace(/<embed\b[^>]*\/?>/gi, "").replace(/<meta\b[^>]*\/?>/gi, "").replace(/<base\b[^>]*\/?>/gi, "").replace(/<\/?form\b[^>]*>/gi, "").replace(
    /<img\b[^>]*>/gi,
    '<span style="display:inline-block;padding:2px 8px;border-radius:6px;background:#eef2ee;color:#425f59;font-size:11px;border:1px solid #d5e0db;">[已默认隐藏外部远程图片]</span>'
  )}</body></html>`;
}
function _b({ message: t }) {
  return t.bodyHtml ? /* @__PURE__ */ i("div", { className: "space-y-2", children: [
    t.hasRemoteImages && /* @__PURE__ */ a("div", { className: "inline-flex items-center gap-1.5 rounded-[8px] bg-[var(--muted)] border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--muted-foreground)]", children: "已默认隐藏外部远程图片，防止发件方追踪阅读记录" }),
    /* @__PURE__ */ a(
      "iframe",
      {
        title: `邮件正文-${t.id}`,
        sandbox: "",
        referrerPolicy: "no-referrer",
        srcDoc: Cb(t.bodyHtml),
        className: "w-full min-h-[120px] rounded-[10px] border border-[var(--border)] bg-[#fcfbf7]"
      }
    )
  ] }) : /* @__PURE__ */ a("div", { className: "whitespace-pre-wrap text-[13.5px] text-[var(--foreground)] leading-relaxed", children: t.bodyText });
}
function Bs({ refreshSignal: t = 0 }) {
  var Ct;
  const {
    adapter: e,
    session: r,
    controlPlaneHealth: n,
    syncHealth: o,
    globalSearch: s,
    openCompose: d,
    composeOpen: l,
    navigateToApp: f,
    navigationParams: u,
    clearNavigationParams: h,
    refreshShellHealth: b,
    resolvedTheme: m,
    hostTokensInherited: C
  } = mn(), p = m ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), v = C ?? !1, k = n.status === "offline", [T, $] = w("inbox"), [M, j] = w(!1), [_, S] = w([]), [A, D] = w([]), [G, Y] = w([]), [se, B] = w([]), [de, q] = w([]), [L, xe] = w("all"), [oe, Z] = w([]), [ce, ee] = w(!1), [He, Re] = w(!1), [Ie, Oe] = w(""), [Ge, R] = w(""), [ue, ye] = w(null), [be, K] = w(!1), [ze, $e] = w(null), [We, lt] = w([]), [Ae, we] = w(null), [E, H] = w({}), [ke, Xe] = w({}), [Ye, et] = w(null), [ft, I] = w(""), [U, te] = w(null), [le, qe] = w(!1), ge = Ur(null);
  ge.current = ze;
  const Je = Ur(!1), nt = (Ct = u == null ? void 0 : u.confirmedEmailsOnly) != null && Ct.length ? u.confirmedEmailsOnly : u != null && u.contactEmail ? [u.contactEmail] : void 0, at = yt(
    async (y) => {
      const [Q, Te, Ve] = await Promise.all([
        e.listMailThreads(),
        e.listDrafts(),
        e.listBots()
      ]);
      S(Q), Z(Te), B(Ve), q(Ve.filter((kt) => kt.status === "active"));
      const Ze = /* @__PURE__ */ new Map();
      for (const kt of Q)
        for (const _t of kt.labels)
          Ze.has(_t.id) || Ze.set(_t.id, _t);
      Y(Array.from(Ze.values()));
      let ht = await e.listMailThreads({
        folder: nt || T === "drafts" ? void 0 : T,
        search: s,
        confirmedEmailsOnly: nt
      });
      const tr = ge.current;
      if (y != null && y.refreshActiveDetail && T !== "drafts" && tr && ht.some((kt) => kt.id === tr)) {
        const kt = await e.getMailThread(tr);
        kt && (ht = ht.map((_t) => _t.id === kt.id ? kt : _t));
      }
      D(ht), $e((kt) => T === "drafts" || ht.length === 0 ? null : u != null && u.threadId && ht.some((_t) => _t.id === u.threadId) ? u.threadId : kt && ht.some((_t) => _t.id === kt) ? kt : ht[0].id);
    },
    [e, T, s, nt == null ? void 0 : nt.join(","), u == null ? void 0 : u.threadId]
  ), ot = yt(
    async (y) => {
      if (!Je.current) {
        Je.current = !0, y.manual && qe(!0);
        try {
          await at({ refreshActiveDetail: !0 });
        } catch {
        } finally {
          Je.current = !1, y.manual && qe(!1);
        }
      }
    },
    [at]
  );
  rt(() => {
    at();
  }, [at, t]), rt(() => {
    if (k || l) return;
    const y = 25e3, Q = () => typeof document > "u" || document.visibilityState === "visible", Te = () => {
      Q() && ot({ manual: !1 });
    }, Ve = window.setInterval(Te, y), Ze = () => {
      document.visibilityState === "visible" && Te();
    };
    return document.addEventListener("visibilitychange", Ze), () => {
      window.clearInterval(Ve), document.removeEventListener("visibilitychange", Ze);
    };
  }, [k, l, ot]);
  const it = yt(
    (y) => {
      var Ve;
      if (y.botId) {
        const Ze = se.find((ht) => ht.id === y.botId);
        if (Ze) return Ze;
      }
      const Q = (Ve = y.messages.find((Ze) => !!Ze.senderBotId)) == null ? void 0 : Ve.senderBotId;
      if (Q) {
        const Ze = se.find((ht) => ht.id === Q);
        if (Ze) return Ze;
      }
      const Te = new Set(y.participants.map((Ze) => Ze.toLowerCase()));
      return se.find((Ze) => Te.has(Ze.mailbox.toLowerCase()));
    },
    [se]
  ), Ot = yt(
    (y) => {
      if (L === "all") return !0;
      if (L === "human")
        return !it(y);
      const Q = se.find((Ve) => Ve.id === L), Te = Q == null ? void 0 : Q.mailbox.toLowerCase();
      return y.botId === L || y.messages.some((Ve) => Ve.senderBotId === L) || (Te ? y.participants.some((Ve) => Ve.toLowerCase() === Te) : !1);
    },
    [L, se, it]
  ), pt = Le(
    () => A.filter(Ot),
    [A, Ot]
  ), Se = Le(() => L === "all" ? oe : L === "human" ? oe.filter((y) => y.senderMode !== "bot" && !y.botId) : oe.filter((y) => y.botId === L), [oe, L]), Me = Le(() => {
    const y = _.filter(Ot);
    return {
      inbox: y.filter((Q) => Q.folder === "inbox").length,
      pending: y.filter((Q) => Q.pending).length,
      starred: y.filter((Q) => Q.starred).length,
      sent: y.filter((Q) => Q.folder === "sent").length,
      drafts: Se.length,
      archived: y.filter((Q) => Q.folder === "archived").length
    };
  }, [_, Ot, Se.length]), Wt = Le(() => {
    const y = jo(r.mailboxAddress);
    return zl(y, r.userId) ? "本人" : y;
  }, [r.mailboxAddress, r.userId]);
  rt(() => {
    T !== "drafts" && $e((y) => pt.length === 0 ? null : y && pt.some((Q) => Q.id === y) ? y : pt[0].id);
  }, [pt, T]);
  const V = Le(
    () => pt.find((y) => y.id === ze) ?? null,
    [pt, ze]
  ), $t = () => {
    ee(!0);
  }, Mt = () => {
    var y;
    !V || k || (Oe(((y = de[0]) == null ? void 0 : y.id) ?? ""), R(""), ye(null), Re(!0));
  }, wt = async () => {
    if (!(!V || k || be)) {
      if (!Ie) {
        ye("请选择一个运行中的本企业内部 Bot");
        return;
      }
      K(!0), ye(null);
      try {
        const y = await e.internalForwardToBot({
          sourceThreadId: V.id,
          targetBotId: Ie,
          internalNote: Ge
        });
        Re(!1), te(y.message), await at(), $e(y.thread.id);
      } catch (y) {
        ye(y instanceof Error ? y.message : "内部转发失败");
      } finally {
        K(!1);
      }
    }
  }, er = (y) => {
    lt(
      (Q) => Q.includes(y) ? Q.filter((Te) => Te !== y) : [...Q, y]
    );
  }, Pt = async (y, Q, Te) => {
    if (We.length === 0 || k) return;
    const Ve = [...We];
    await e.updateMailThreads(Ve, Q), lt([]), await at(), we({
      message: `已对 ${Ve.length} 封邮件执行“${y}”`,
      undo: async () => {
        await e.updateMailThreads(Ve, Te), we(null), await at();
      }
    });
  }, P = async (y) => {
    k || (await e.updateMailThreads([y.id], { starred: !y.starred }), await at());
  }, fe = async (y) => {
    k || (await e.takeoverMailThread(y.id), te("已由你接手该会话，已立即停止该会话的 Bot 排队与自动回复。"), await at());
  }, pe = async (y, Q) => {
    if (k) return;
    const Te = await e.manualReconcileMailAction(y, {
      finding: Q,
      checkedBy: r.name,
      note: ft.trim() || (Q === "confirmed_in_sent" ? "已发箱可见" : "已发箱确认无此邮件")
    });
    et(null), I(""), te(Te.message), await at();
  }, ne = (y, Q) => {
    const Te = y.messages[y.messages.length - 1], Ve = Te ? `${Te.senderDisplay} 于 ${Te.timeLabel} 写道：
${Te.bodyText}` : "", Ze = y.participants.filter(
      (ht) => ht.toLowerCase() !== r.mailboxAddress.toLowerCase()
    );
    d({
      mode: Q,
      threadId: y.id,
      senderMode: "human",
      to: Q === "forward" ? "" : y.fromEmail,
      cc: Q === "reply_all" && Ze.length > 1 ? Ze.slice(1).join(", ") : "",
      subject: Q === "forward" ? `Fwd: ${y.subject}` : y.subject.startsWith("Re:") ? y.subject : `Re: ${y.subject}`,
      body: "",
      quotedText: Ve,
      attachments: Q === "forward" ? (Te == null ? void 0 : Te.attachments) || [] : []
    });
  }, st = Le(() => {
    const y = {
      inbox: "收件箱",
      pending: "待我处理",
      starred: "星标邮件",
      sent: "已发送",
      drafts: "草稿箱",
      archived: "已归档"
    };
    if (y[T]) return y[T];
    const Q = G.find((Te) => Te.id === T);
    return Q ? `# ${Q.name}` : "邮件";
  }, [T, G]), Ke = G[0] ?? { id: "tag-pcs", name: "储能变流器询价", color: "#096459" }, tt = (y) => {
    var Te, Ve;
    const Q = [];
    if (((Te = y.pendingSendAction) == null ? void 0 : Te.state) === "in_flight_unknown" && Q.push({
      key: "in_flight",
      label: "正在核对，请勿重发",
      cls: "bg-[var(--warning-bg)] border border-[var(--warning-border)] text-[var(--warning-fg)] font-semibold"
    }), y.highRiskPause && Q.push({
      key: "high_risk",
      label: "已暂停自动回复",
      cls: "bg-[var(--warning-bg)] border border-[var(--warning-border)] text-[var(--warning-fg)] font-medium"
    }), (Ve = y.internalForwardMeta) != null && Ve.isInternalOnly && Q.push({
      key: "internal_fwd",
      label: "内部转发",
      cls: "bg-[var(--info-bg)] border border-[var(--info-border)] text-[var(--info-fg)] font-semibold"
    }), L === "all") {
      const Ze = it(y);
      Ze && Q.push({
        key: "bot_scope",
        label: `Bot · ${jo(Ze.mailbox)}`,
        cls: "bg-[var(--violet-bg)] border border-[var(--violet-border)] text-[var(--violet-fg)] font-mono font-semibold"
      });
    }
    return !y.highRiskPause && y.humanTakenOver ? Q.push({
      key: "taken_over",
      label: "已由你接手",
      cls: "bg-[var(--jade-bg)] border border-[var(--jade-border)] text-[var(--jade-fg)] font-medium"
    }) : !y.highRiskPause && !y.humanTakenOver && y.botHandling && Q.push({
      key: "bot_handling",
      label: `${y.botName || "采购助手 Bot"} 跟进中`,
      cls: "bg-[var(--info-bg)] border border-[var(--info-border)] text-[var(--info-fg)] font-medium"
    }), y.labels.length > 0 && Q.push({
      key: `lbl_${y.labels[0].id}`,
      label: y.labels[0].name,
      cls: "bg-[var(--muted)] border border-[var(--border)] text-[var(--muted-foreground)] font-medium"
    }), Q.slice(0, 2);
  };
  return /* @__PURE__ */ i("div", { className: "grid grid-cols-1 md:grid-cols-[300px_1fr] lg:grid-cols-[232px_300px_1fr] xl:grid-cols-[232px_320px_1fr] min-h-0 h-full relative bg-[var(--background)] text-[var(--foreground)]", children: [
    /* @__PURE__ */ i(
      "nav",
      {
        "aria-label": "邮件目录",
        className: `${M ? "fixed inset-y-0 left-0 z-40 w-60 shadow-2xl flex" : "hidden lg:flex"} border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] p-3.5 flex-col overflow-y-auto`,
        children: [
          /* @__PURE__ */ i("div", { className: "flex items-center justify-between lg:hidden mb-2.5 px-1", children: [
            /* @__PURE__ */ a("span", { className: "text-xs font-bold text-[var(--sidebar-foreground)]", children: "邮件目录" }),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                onClick: () => j(!1),
                className: "rounded-[10px] px-2 py-1 text-xs text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                children: "收起"
              }
            )
          ] }),
          /* @__PURE__ */ i(
            "button",
            {
              type: "button",
              onClick: () => {
                j(!1), d({ mode: "new" });
              },
              className: "mb-3.5 flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[var(--primary)] px-4 text-[13.5px] font-semibold text-[var(--primary-foreground)] shadow-sm hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(gs, { className: "w-4 h-4 shrink-0" }),
                "写邮件"
              ]
            }
          ),
          /* @__PURE__ */ i("div", { className: "mb-3.5 pb-3.5 border-b border-[var(--sidebar-border)] space-y-1.5", children: [
            /* @__PURE__ */ a(
              "label",
              {
                htmlFor: "mail-bot-filter-select",
                className: "block px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]",
                children: "当前邮箱视角"
              }
            ),
            /* @__PURE__ */ i(
              "select",
              {
                id: "mail-bot-filter-select",
                "data-testid": "mail-bot-filter-select",
                "aria-label": "按 Bot 邮箱筛选",
                value: L,
                onChange: (y) => xe(y.target.value),
                className: "h-9 w-full min-w-0 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 text-[12.5px] font-medium text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                children: [
                  /* @__PURE__ */ a("option", { value: "all", children: "全部邮箱（汇总）" }),
                  /* @__PURE__ */ i("option", { value: "human", children: [
                    "个人主邮箱 · ",
                    Wt
                  ] }),
                  se.filter((y) => y.status === "active" || y.status === "pending_approval").map((y) => /* @__PURE__ */ a("option", { value: y.id, children: Nb(y) }, y.id))
                ]
              }
            )
          ] }),
          /* @__PURE__ */ a("div", { className: "space-y-0.5", children: [
            { id: "inbox", label: "收件箱", count: Me.inbox, icon: jp },
            { id: "pending", label: "待我处理", count: Me.pending, icon: Po },
            { id: "starred", label: "星标邮件", count: Me.starred, icon: xs },
            { id: "sent", label: "已发送", count: Me.sent, icon: ml },
            { id: "drafts", label: "草稿箱", count: Me.drafts, icon: yp },
            {
              id: "archived",
              label: "已归档",
              count: Me.archived > 0 ? Me.archived : void 0,
              icon: ms
            }
          ].map((y) => {
            const Q = y.icon, Te = T === y.id && !nt;
            return /* @__PURE__ */ i(
              "button",
              {
                type: "button",
                "aria-current": Te ? "page" : void 0,
                onClick: () => {
                  h(), $(y.id), lt([]), j(!1);
                },
                className: `flex h-9 w-full items-center justify-between gap-2 rounded-[10px] px-2.5 text-[13px] whitespace-nowrap shrink-0 ${Te ? "bg-[var(--sidebar-accent)] font-bold text-[var(--sidebar-accent-foreground)]" : "font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)]"}`,
                children: [
                  /* @__PURE__ */ i("span", { className: "flex items-center gap-2.5 min-w-0", children: [
                    /* @__PURE__ */ a(
                      Q,
                      {
                        className: `w-4 h-4 shrink-0 ${Te ? "text-[var(--sidebar-accent-foreground)]" : "text-[var(--faint-foreground)]"}`
                      }
                    ),
                    /* @__PURE__ */ a("span", { className: "truncate", children: y.label })
                  ] }),
                  typeof y.count == "number" && /* @__PURE__ */ a(
                    "span",
                    {
                      className: `text-[11.5px] font-semibold tabular-nums shrink-0 ${Te ? "text-[var(--sidebar-accent-foreground)]" : "text-[var(--faint-foreground)]"}`,
                      children: y.count
                    }
                  )
                ]
              },
              y.id
            );
          }) }),
          G.length > 0 && /* @__PURE__ */ i("div", { className: "mt-4 pt-3.5 border-t border-[var(--sidebar-border)]", children: [
            /* @__PURE__ */ a("div", { className: "mb-1.5 px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "业务标签" }),
            /* @__PURE__ */ a("div", { className: "space-y-0.5", children: G.map((y) => {
              const Q = T === y.id && !nt;
              return /* @__PURE__ */ i(
                "button",
                {
                  type: "button",
                  "aria-current": Q ? "page" : void 0,
                  onClick: () => {
                    h(), $(y.id), j(!1);
                  },
                  className: `flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-[13px] whitespace-nowrap shrink-0 ${Q ? "bg-[var(--sidebar-accent)] font-bold text-[var(--sidebar-accent-foreground)]" : "font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)]"}`,
                  children: [
                    /* @__PURE__ */ a(
                      "span",
                      {
                        className: "w-2.5 h-2.5 rounded-full shrink-0",
                        style: { backgroundColor: y.color }
                      }
                    ),
                    /* @__PURE__ */ a("span", { className: "truncate", children: y.name })
                  ]
                },
                y.id
              );
            }) })
          ] }),
          /* @__PURE__ */ a("div", { className: "mt-auto pt-3.5 border-t border-[var(--sidebar-border)]", children: /* @__PURE__ */ i(
            "button",
            {
              type: "button",
              "data-testid": "mail-templates-btn",
              onClick: () => {
                j(!1), $t();
              },
              className: "flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-[13px] font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Ia, { className: "w-4 h-4 shrink-0 text-[var(--faint-foreground)]" }),
                /* @__PURE__ */ a("span", { className: "truncate", children: "邮件模板" })
              ]
            }
          ) })
        ]
      }
    ),
    /* @__PURE__ */ i("div", { className: "border-r border-[var(--border)] bg-[var(--background)] flex flex-col min-w-0 min-h-0", children: [
      /* @__PURE__ */ i("div", { className: "flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] px-4", children: [
        /* @__PURE__ */ i("div", { className: "flex items-center gap-2 min-w-0", children: [
          /* @__PURE__ */ a(
            "button",
            {
              type: "button",
              "aria-label": "展开邮件目录",
              onClick: () => j((y) => !y),
              className: "lg:hidden rounded-[10px] p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: /* @__PURE__ */ a(Hp, { className: "w-4 h-4 shrink-0" })
            }
          ),
          /* @__PURE__ */ a("span", { className: "text-[13.5px] font-semibold text-[var(--foreground)] truncate", children: nt ? "联系人历史往来" : st })
        ] }),
        /* @__PURE__ */ i("div", { className: "flex items-center gap-1.5 shrink-0", children: [
          /* @__PURE__ */ i(
            "button",
            {
              type: "button",
              "data-testid": "mail-refresh-btn",
              disabled: k || le,
              onClick: () => void ot({ manual: !0 }),
              title: "刷新收信",
              className: "inline-flex h-7 items-center gap-1 whitespace-nowrap shrink-0 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2 text-[11px] font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50",
              children: [
                /* @__PURE__ */ a(
                  In,
                  {
                    className: `w-3 h-3 text-[var(--muted-foreground)] shrink-0 ${le ? "animate-spin" : ""}`
                  }
                ),
                le ? "刷新中" : "刷新收信"
              ]
            }
          ),
          /* @__PURE__ */ i(
            "button",
            {
              type: "button",
              onClick: () => d({ mode: "new" }),
              className: "lg:hidden inline-flex h-7 items-center gap-1 whitespace-nowrap shrink-0 rounded-[10px] bg-[var(--primary)] px-2 text-[11px] font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)]",
              children: [
                /* @__PURE__ */ a(gs, { className: "w-3 h-3 shrink-0" }),
                "写信"
              ]
            }
          ),
          /* @__PURE__ */ a(
            yb,
            {
              syncHealth: o,
              onRefresh: () => void b(),
              compact: !0,
              theme: p,
              hostTokensInherited: v
            }
          )
        ] })
      ] }),
      nt && /* @__PURE__ */ i("div", { className: "flex items-center justify-between gap-2 border-b border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2 text-xs text-[var(--info-fg)] shrink-0", children: [
        /* @__PURE__ */ i("span", { className: "truncate", children: [
          "仅按已确认地址筛选：",
          nt.join(", ")
        ] }),
        /* @__PURE__ */ i(
          "button",
          {
            type: "button",
            onClick: () => {
              const y = u == null ? void 0 : u.returnToContactId;
              h(), f("contacts", y ? { returnToContactId: y } : void 0);
            },
            className: "inline-flex items-center gap-1 font-semibold text-[var(--link)] hover:underline whitespace-nowrap shrink-0",
            children: [
              /* @__PURE__ */ a(Km, { className: "w-3.5 h-3.5 shrink-0" }),
              "返回联系人"
            ]
          }
        )
      ] }),
      We.length > 0 && T !== "drafts" && /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-1.5 border-b border-[var(--border)] bg-[var(--accent)] px-3 py-2 text-xs shrink-0", children: [
        /* @__PURE__ */ i("span", { className: "font-semibold text-[var(--accent-foreground)] mr-1", children: [
          "已选 ",
          We.length,
          " 封"
        ] }),
        /* @__PURE__ */ i(
          "button",
          {
            type: "button",
            disabled: k,
            onClick: () => void Pt("标为已读", { unread: !1 }, { unread: !0 }),
            className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: [
              /* @__PURE__ */ a(Fp, { className: "w-3 h-3 shrink-0" }),
              " 已读"
            ]
          }
        ),
        /* @__PURE__ */ a(
          "button",
          {
            type: "button",
            disabled: k,
            onClick: () => void Pt("标为未读", { unread: !0 }, { unread: !1 }),
            className: "rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: "未读"
          }
        ),
        /* @__PURE__ */ i(
          "button",
          {
            type: "button",
            disabled: k,
            onClick: () => void Pt("归档", { folder: "archived" }, { folder: "inbox" }),
            className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: [
              /* @__PURE__ */ a(ms, { className: "w-3 h-3 shrink-0" }),
              " 归档"
            ]
          }
        ),
        /* @__PURE__ */ i(
          "button",
          {
            type: "button",
            disabled: k,
            onClick: () => void Pt("添加标签", { addLabel: Ke }, {}),
            className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: [
              /* @__PURE__ */ a(kh, { className: "w-3 h-3 shrink-0" }),
              " 标签"
            ]
          }
        )
      ] }),
      Ae && /* @__PURE__ */ i("div", { className: "flex items-center justify-between bg-[var(--foreground)] px-3.5 py-2 text-xs text-[var(--background)] shrink-0", children: [
        /* @__PURE__ */ a("span", { className: "truncate", children: Ae.message }),
        /* @__PURE__ */ a(
          "button",
          {
            type: "button",
            onClick: () => void Ae.undo(),
            className: "font-semibold text-[var(--background)] underline hover:opacity-90 whitespace-nowrap shrink-0 ml-2",
            children: "撤销"
          }
        )
      ] }),
      T === "drafts" ? /* @__PURE__ */ a("div", { className: "divide-y divide-[var(--border)] overflow-y-auto flex-1 min-h-0", children: Se.length === 0 ? /* @__PURE__ */ a("div", { className: "p-8 text-center text-xs text-[var(--faint-foreground)]", children: "草稿箱为空" }) : Se.map((y) => /* @__PURE__ */ i("div", { className: "p-3.5 hover:bg-[var(--muted)]/60 space-y-2", children: [
        /* @__PURE__ */ i("div", { className: "flex items-center justify-between gap-2", children: [
          /* @__PURE__ */ a("span", { className: "text-xs font-bold text-[var(--foreground)] truncate", children: y.to || "（未填收件人）" }),
          /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--faint-foreground)] shrink-0", children: y.updatedAt })
        ] }),
        /* @__PURE__ */ a("div", { className: "text-xs font-semibold text-[var(--foreground)] truncate", children: y.subject || "（无主题）" }),
        /* @__PURE__ */ a("div", { className: "text-xs text-[var(--muted-foreground)] line-clamp-2", children: y.body || "（空白正文）" }),
        /* @__PURE__ */ i("div", { className: "flex items-center justify-between pt-1 gap-2", children: [
          y.botOriginated ? /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--info-bg)] border border-[var(--info-border)] px-2 py-0.5 text-[11px] font-medium text-[var(--info-fg)]", children: "由助手起草，等你确认" }) : y.perVendorOverrides && Object.keys(y.perVendorOverrides).length >= 2 ? /* @__PURE__ */ i("span", { className: "rounded-full bg-[var(--jade-bg)] border border-[var(--jade-border)] px-2 py-0.5 text-[11px] font-medium text-[var(--jade-fg)]", children: [
            "分家独立草稿（",
            Object.keys(y.perVendorOverrides).length,
            " 封）"
          ] }) : /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--faint-foreground)]", children: "本人草稿" }),
          /* @__PURE__ */ i("div", { className: "flex items-center gap-1.5 shrink-0", children: [
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                onClick: () => d({
                  mode: y.mode,
                  draftId: y.id,
                  threadId: y.threadId,
                  senderMode: y.senderMode,
                  botId: y.botId,
                  to: y.to,
                  cc: y.cc,
                  subject: y.subject,
                  body: y.body,
                  quotedText: y.quotedText,
                  attachments: y.attachments,
                  botOriginated: y.botOriginated,
                  perVendorOverrides: y.perVendorOverrides
                }),
                className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                children: "继续编辑"
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "丢弃草稿",
                onClick: async () => {
                  await e.deleteDraft(y.id), await at();
                },
                className: "rounded-[10px] p-1 text-[var(--faint-foreground)] hover:bg-[var(--destructive-bg)] hover:text-[var(--destructive)] whitespace-nowrap shrink-0",
                children: /* @__PURE__ */ a(Oo, { className: "w-3.5 h-3.5 shrink-0" })
              }
            )
          ] })
        ] })
      ] }, y.id)) }) : /* @__PURE__ */ a("div", { className: "divide-y divide-[var(--border)] overflow-y-auto flex-1 min-h-0", children: pt.length === 0 ? /* @__PURE__ */ a("div", { className: "p-8 text-center text-xs text-[var(--faint-foreground)]", children: "当前分类或搜索条件下暂无邮件" }) : pt.map((y) => {
        const Q = y.id === ze, Te = tt(y);
        return /* @__PURE__ */ i(
          "div",
          {
            className: `flex items-start gap-2 px-3 py-3 cursor-pointer ${Q ? "bg-[var(--accent)] border-l-[3px] border-l-[var(--primary)] pl-[9px]" : "hover:bg-[var(--muted)]/60"}`,
            children: [
              /* @__PURE__ */ a(
                "input",
                {
                  type: "checkbox",
                  "aria-label": `选择邮件 ${y.subject}`,
                  checked: We.includes(y.id),
                  onChange: () => er(y.id),
                  className: "mt-1 shrink-0"
                }
              ),
              /* @__PURE__ */ i(
                "button",
                {
                  type: "button",
                  onClick: () => {
                    $e(y.id), te(null);
                  },
                  className: "flex-1 min-w-0 text-left",
                  children: [
                    /* @__PURE__ */ i("div", { className: "flex items-center justify-between gap-2 mb-0.5", children: [
                      /* @__PURE__ */ i(
                        "span",
                        {
                          className: `text-[13px] truncate ${y.unread ? "font-bold text-[var(--foreground)]" : "font-medium text-[var(--muted-foreground)]"}`,
                          children: [
                            y.starred ? "★ " : "",
                            y.fromName
                          ]
                        }
                      ),
                      /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--faint-foreground)] shrink-0 tabular-nums", children: y.timeLabel })
                    ] }),
                    /* @__PURE__ */ a("div", { className: "text-xs font-semibold text-[var(--foreground)] truncate", children: y.subject }),
                    /* @__PURE__ */ a("div", { className: "text-xs text-[var(--muted-foreground)] truncate mt-0.5", children: y.snippet }),
                    Te.length > 0 && /* @__PURE__ */ a("div", { className: "flex flex-wrap gap-1 mt-1.5", children: Te.map((Ve) => /* @__PURE__ */ a(
                      "span",
                      {
                        className: `rounded-full px-2 py-0.5 text-[10px] truncate max-w-[160px] ${Ve.cls}`,
                        children: Ve.label
                      },
                      Ve.key
                    )) })
                  ]
                }
              )
            ]
          },
          y.id
        );
      }) })
    ] }),
    /* @__PURE__ */ a(
      "div",
      {
        className: "bg-[var(--background)] p-5 overflow-y-auto min-w-0 min-h-0",
        "aria-label": "邮件阅读区",
        children: T === "drafts" ? /* @__PURE__ */ a("div", { className: "flex h-full items-center justify-center text-sm text-[var(--faint-foreground)]", children: "请从左侧草稿箱选择一封草稿继续编辑，或点击“写邮件”起草新邮件。" }) : V ? /* @__PURE__ */ i("div", { className: "space-y-4", children: [
          /* @__PURE__ */ i("div", { children: [
            /* @__PURE__ */ i("div", { className: "flex items-start justify-between gap-2", children: [
              /* @__PURE__ */ a("h2", { className: "text-lg font-bold text-[var(--foreground)] leading-snug min-w-0 break-words", children: V.subject }),
              /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  disabled: k,
                  "aria-label": V.starred ? "取消星标" : "星标",
                  title: V.starred ? "取消星标" : "星标",
                  onClick: () => void P(V),
                  className: "inline-flex h-8 w-8 items-center justify-center rounded-[10px] border border-[var(--input)] bg-[var(--card)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                  children: /* @__PURE__ */ a(
                    xs,
                    {
                      className: `w-4 h-4 shrink-0 ${V.starred ? "fill-[var(--tone-gold)] text-[var(--tone-gold)]" : "text-[var(--faint-foreground)]"}`
                    }
                  )
                }
              )
            ] }),
            /* @__PURE__ */ i("div", { className: "mt-2.5 flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border)]", children: [
              /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                V.labels.map((y) => /* @__PURE__ */ i(
                  "span",
                  {
                    className: "rounded-full bg-[var(--muted)] border border-[var(--border)] px-2.5 py-0.5 text-xs font-medium text-[var(--muted-foreground)]",
                    children: [
                      "# ",
                      y.name
                    ]
                  },
                  y.id
                )),
                /* @__PURE__ */ i(
                  "span",
                  {
                    className: `inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${mo(V.verificationLevel) ? "bg-[var(--success-bg)] border-[var(--success-border)] text-[var(--success-fg)]" : "bg-[var(--muted)] border-[var(--border)] text-[var(--muted-foreground)]"}`,
                    children: [
                      mo(V.verificationLevel) ? /* @__PURE__ */ a(Oa, { className: "w-3.5 h-3.5 text-[var(--success)] shrink-0" }) : /* @__PURE__ */ a(hl, { className: "w-3.5 h-3.5 text-[var(--faint-foreground)] shrink-0" }),
                      V.verifyLabel
                    ]
                  }
                ),
                V.humanTakenOver && /* @__PURE__ */ i("span", { className: "inline-flex items-center gap-1 rounded-full bg-[var(--success-bg)] border border-[var(--success-border)] px-2.5 py-0.5 text-xs font-semibold text-[var(--success-fg)]", children: [
                  /* @__PURE__ */ a(Ah, { className: "w-3.5 h-3.5 shrink-0" }),
                  "已由你接手（Bot 自动回复已立停）"
                ] }),
                !V.humanTakenOver && V.botHandling && /* @__PURE__ */ i("span", { className: "rounded-full bg-[var(--info-bg)] border border-[var(--info-border)] px-2.5 py-0.5 text-xs font-medium text-[var(--info-fg)]", children: [
                  V.botName || "采购助手 Bot",
                  " 协作中",
                  V.botQueuedAutoReplies > 0 ? ` · 待自动处理 ${V.botQueuedAutoReplies} 项` : ""
                ] })
              ] }),
              /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                !V.humanTakenOver && V.botHandling && /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: k,
                    onClick: () => void fe(V),
                    className: "rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--jade-fg)] hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
                    children: "人工接管"
                  }
                ),
                /* @__PURE__ */ i(
                  "button",
                  {
                    type: "button",
                    onClick: () => ne(V, "reply"),
                    className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(ih, { className: "w-3.5 h-3.5 shrink-0" }),
                      "回复"
                    ]
                  }
                ),
                /* @__PURE__ */ i(
                  "button",
                  {
                    type: "button",
                    onClick: () => ne(V, "reply_all"),
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(ah, { className: "w-3.5 h-3.5 shrink-0" }),
                      "全部回复"
                    ]
                  }
                ),
                /* @__PURE__ */ i(
                  "button",
                  {
                    type: "button",
                    onClick: () => ne(V, "forward"),
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(_p, { className: "w-3.5 h-3.5 shrink-0" }),
                      "转发"
                    ]
                  }
                ),
                /* @__PURE__ */ i(
                  "button",
                  {
                    type: "button",
                    disabled: k || de.length === 0,
                    onClick: Mt,
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-2.5 py-1.5 text-xs font-semibold text-[var(--info-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(un, { className: "w-3.5 h-3.5 shrink-0" }),
                      "内部转发给 Bot"
                    ]
                  }
                )
              ] })
            ] })
          ] }),
          U && /* @__PURE__ */ a(
            "div",
            {
              role: "status",
              className: "rounded-[14px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2.5 text-xs text-[var(--info-fg)]",
              children: U
            }
          ),
          V.botDraftReady && !V.humanTakenOver && !V.highRiskPause && /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-4 py-3 text-xs text-[var(--jade-fg)]", children: [
            /* @__PURE__ */ i("div", { children: [
              /* @__PURE__ */ a("span", { className: "font-bold", children: "由助手起草，等你确认" }),
              /* @__PURE__ */ a("span", { className: "ml-1.5 opacity-90", children: "（起草不等于获准发送，在您审阅并点击发送前不会发出任何邮件）" })
            ] }),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                onClick: () => d({
                  mode: "reply",
                  threadId: V.id,
                  draftId: V.botDraftReady.draftId,
                  senderMode: "bot",
                  botId: V.botId,
                  to: V.botDraftReady.to,
                  subject: V.botDraftReady.subject,
                  body: V.botDraftReady.body,
                  botOriginated: !0
                }),
                className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                children: "查看草稿并确认"
              }
            )
          ] }),
          V.highRiskPause && /* @__PURE__ */ i("div", { className: "rounded-[14px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3.5 text-xs text-[var(--warning-fg)] space-y-2 min-w-0", children: [
            /* @__PURE__ */ i("div", { className: "flex flex-wrap items-start justify-between gap-2 min-w-0", children: [
              /* @__PURE__ */ i("div", { className: "min-w-0 flex-1 break-words leading-relaxed", children: [
                /* @__PURE__ */ a("span", { className: "font-semibold", children: V.highRiskPause.friendlyNotice }),
                /* @__PURE__ */ i("span", { className: "ml-2 opacity-90 break-words", children: [
                  "· 已同步交 ",
                  V.highRiskPause.routedTo.join(" 与 "),
                  " 核认（切换发件人或超时均不自动放行）"
                ] })
              ] }),
              /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    onClick: () => Xe((y) => ({
                      ...y,
                      [V.id]: !y[V.id]
                    })),
                    className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: ke[V.id] ? "收起原话" : "查看原话"
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    onClick: () => ne(V, "reply"),
                    className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: "人工拟稿"
                  }
                )
              ] })
            ] }),
            ke[V.id] && /* @__PURE__ */ i("div", { className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] px-3 py-2 text-[var(--foreground)]", children: [
              "原话摘录：",
              V.highRiskPause.originalQuote
            ] })
          ] }),
          V.pendingSendAction && /* @__PURE__ */ i(
            "div",
            {
              className: `rounded-[14px] border p-3.5 text-xs space-y-2.5 ${V.pendingSendAction.state === "in_flight_unknown" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : V.pendingSendAction.state === "reconciled_not_sent" ? "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]" : "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success-fg)]"}`,
              children: [
                /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                  /* @__PURE__ */ i("div", { className: "min-w-0", children: [
                    /* @__PURE__ */ a("div", { className: "font-bold", children: V.pendingSendAction.state === "in_flight_unknown" ? "正在核对，请勿重发" : V.pendingSendAction.state === "reconciled_not_sent" ? "已核对未发出（旧令牌已作废，须新建审批）" : "已确认服务商已受理" }),
                    /* @__PURE__ */ a("p", { className: "mt-0.5 opacity-90", children: V.pendingSendAction.state === "in_flight_unknown" ? po : V.pendingSendAction.statusDetail })
                  ] }),
                  V.pendingSendAction.state === "in_flight_unknown" && /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                    /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        disabled: !0,
                        className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)]/70 px-2.5 py-1 text-xs font-medium text-[var(--warning-fg)] cursor-not-allowed whitespace-nowrap shrink-0",
                        children: "重发已锁定"
                      }
                    ),
                    /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        disabled: k,
                        onClick: () => et(
                          (y) => y === V.pendingSendAction.actionId ? null : V.pendingSendAction.actionId
                        ),
                        className: "rounded-[10px] bg-[var(--primary)] px-3 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                        children: "人工已发箱核验登记"
                      }
                    )
                  ] })
                ] }),
                Ye === V.pendingSendAction.actionId && /* @__PURE__ */ i("div", { className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] p-3 space-y-2 text-[var(--foreground)]", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold", children: "受控人工已发箱核验登记（请先登录邮箱服务商已发箱核对）" }),
                  /* @__PURE__ */ a(
                    "input",
                    {
                      type: "text",
                      value: ft,
                      onChange: (y) => I(y.target.value),
                      placeholder: "填写核验备注（例如：16:56 查腾讯企业邮已发箱无此邮件）",
                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                    }
                  ),
                  /* @__PURE__ */ i("div", { className: "flex flex-wrap gap-2", children: [
                    /* @__PURE__ */ i(
                      "button",
                      {
                        type: "button",
                        disabled: k,
                        onClick: () => void pe(
                          V.pendingSendAction.actionId,
                          "confirmed_in_sent"
                        ),
                        className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--success-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                        children: [
                          /* @__PURE__ */ a(Fr, { className: "w-3.5 h-3.5 shrink-0" }),
                          "已发箱可见（确认已发）"
                        ]
                      }
                    ),
                    /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        disabled: k,
                        onClick: () => void pe(
                          V.pendingSendAction.actionId,
                          "confirmed_not_sent"
                        ),
                        className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--info-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                        children: "确认未发（作废旧令牌）"
                      }
                    )
                  ] })
                ] })
              ]
            }
          ),
          /* @__PURE__ */ a("div", { className: "space-y-3", children: V.messages.map((y) => /* @__PURE__ */ i(
            "article",
            {
              className: `rounded-[14px] border p-4 shadow-[var(--shadow-card)] ${y.outgoing ? "border-[var(--jade-border)] bg-[var(--dialog)]" : "border-[var(--border)] bg-[var(--card)]"}`,
              children: [
                /* @__PURE__ */ i("div", { className: "flex flex-wrap items-start justify-between gap-2 mb-2.5 min-w-0", children: [
                  /* @__PURE__ */ a("div", { className: "text-[13px] font-bold text-[var(--foreground)] min-w-0 break-words", children: y.senderDisplay }),
                  /* @__PURE__ */ a("div", { className: "text-xs text-[var(--faint-foreground)] shrink-0 whitespace-nowrap tabular-nums", children: y.timeLabel })
                ] }),
                /* @__PURE__ */ a(_b, { message: y }),
                y.attachments.length > 0 && /* @__PURE__ */ a("div", { className: "mt-3 flex flex-wrap gap-2", children: y.attachments.map((Q) => /* @__PURE__ */ i(
                  "span",
                  {
                    className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)]",
                    children: [
                      /* @__PURE__ */ a(ul, { className: "w-3.5 h-3.5 text-[var(--faint-foreground)] shrink-0" }),
                      Q.name,
                      " (",
                      Q.sizeLabel,
                      ")"
                    ]
                  },
                  Q.id
                )) })
              ]
            },
            y.id
          )) }),
          /* @__PURE__ */ i("div", { className: "border-t border-dashed border-[var(--border)] pt-3", children: [
            /* @__PURE__ */ i(
              "button",
              {
                type: "button",
                "aria-expanded": !!E[V.id],
                onClick: () => H((y) => ({
                  ...y,
                  [V.id]: !y[V.id]
                })),
                className: "inline-flex items-center gap-1.5 text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                children: [
                  /* @__PURE__ */ a("span", { children: "发件身份与安全核验详情" }),
                  E[V.id] ? /* @__PURE__ */ a(oi, { className: "w-3.5 h-3.5 shrink-0" }) : /* @__PURE__ */ a(ai, { className: "w-3.5 h-3.5 shrink-0" })
                ]
              }
            ),
            E[V.id] && /* @__PURE__ */ i("div", { className: "mt-2.5 rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 text-xs space-y-3", children: [
              /* @__PURE__ */ i("div", { className: "grid grid-cols-1 md:grid-cols-3 gap-2.5", children: [
                /* @__PURE__ */ i("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "发信时状态" }),
                  /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: V.securityDetails.atSendTime })
                ] }),
                /* @__PURE__ */ i("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "当前状态" }),
                  /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: V.securityDetails.currentStatus })
                ] }),
                /* @__PURE__ */ i("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "覆盖缺口" }),
                  /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: V.securityDetails.coverageGap })
                ] })
              ] }),
              /* @__PURE__ */ i("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "入站域检依据" }),
                /* @__PURE__ */ i("div", { className: "flex flex-wrap gap-2 text-[11px] text-[var(--muted-foreground)] mb-1", children: [
                  /* @__PURE__ */ i("span", { children: [
                    "SPF: ",
                    V.securityDetails.inboundDomainCheck.spf
                  ] }),
                  /* @__PURE__ */ i("span", { children: [
                    "DKIM: ",
                    V.securityDetails.inboundDomainCheck.dkim
                  ] }),
                  /* @__PURE__ */ i("span", { children: [
                    "DMARC: ",
                    V.securityDetails.inboundDomainCheck.dmarc
                  ] }),
                  /* @__PURE__ */ i("span", { children: [
                    "核验状态：",
                    V.verifyLabel
                  ] })
                ] }),
                /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)]", children: V.securityDetails.inboundDomainCheck.summary })
              ] }),
              V.messages.some((y) => y.attachments.length > 0) && /* @__PURE__ */ i("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "附件 SHA-256 完整性指纹" }),
                /* @__PURE__ */ a("div", { className: "space-y-1", children: V.messages.flatMap((y) => y.attachments).map((y) => /* @__PURE__ */ i(
                  "div",
                  {
                    className: "font-mono text-[11px] text-[var(--muted-foreground)] break-all",
                    children: [
                      /* @__PURE__ */ i("span", { className: "font-sans font-medium text-[var(--foreground)]", children: [
                        y.name,
                        "："
                      ] }),
                      y.sha256
                    ]
                  },
                  y.id
                )) })
              ] })
            ] })
          ] })
        ] }) : /* @__PURE__ */ i("div", { className: "flex h-full flex-col items-center justify-center text-center text-[var(--faint-foreground)] py-16", children: [
          /* @__PURE__ */ a("div", { className: "text-sm font-medium text-[var(--muted-foreground)]", children: "当前无可展示的邮件" }),
          /* @__PURE__ */ a("p", { className: "mt-1 text-xs", children: "尝试切换其他目录或更换搜索词。" })
        ] })
      }
    ),
    /* @__PURE__ */ a(
      bl,
      {
        open: ce,
        onOpenChange: ee,
        onSaved: (y) => te(y)
      }
    ),
    /* @__PURE__ */ a(Gt, { open: He, onOpenChange: Re, children: /* @__PURE__ */ a(Xt, { children: /* @__PURE__ */ i(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": p,
        "data-host-tokens": v ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            Yt,
            {
              className: "fixed inset-0 z-[100] bg-[var(--overlay)] backdrop-blur-[1px]",
              style: { position: "fixed", inset: 0, zIndex: 100 }
            }
          ),
          /* @__PURE__ */ a(
            "div",
            {
              "data-testid": "torchlink-dialog-stage",
              className: "fixed inset-0 z-[110] flex items-center justify-center p-4 pointer-events-none",
              style: {
                position: "fixed",
                inset: 0,
                zIndex: 110,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "16px",
                pointerEvents: "none"
              },
              children: /* @__PURE__ */ i(
                Kt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[94vw] max-w-md max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ i("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ i(Jt, { className: "inline-flex items-center gap-2 text-sm font-bold text-[var(--foreground)]", children: [
                        /* @__PURE__ */ a(un, { className: "w-4 h-4 text-[var(--tone-jade)] shrink-0" }),
                        "内部转发给本企业 Bot"
                      ] }),
                      /* @__PURE__ */ a(At, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭内部转发弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Tt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    /* @__PURE__ */ i("div", { className: "p-5 space-y-3 text-xs", children: [
                      /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2.5 text-[var(--info-fg)] leading-relaxed", children: "纯内部新线程，已自动隔离外部收件人，内置 ≤3 跳防循环保护（绝不向外部供应商泄露内部批注）。" }),
                      ue && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
                          children: ue
                        }
                      ),
                      /* @__PURE__ */ i("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "internal-forward-bot",
                            className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "选择本企业运行中的内部 Bot"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "select",
                          {
                            id: "internal-forward-bot",
                            value: Ie,
                            onChange: (y) => Oe(y.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                            children: de.map((y) => /* @__PURE__ */ i("option", { value: y.id, children: [
                              y.name,
                              "（",
                              y.mailbox,
                              "）"
                            ] }, y.id))
                          }
                        )
                      ] }),
                      /* @__PURE__ */ i("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "internal-forward-note",
                            className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "内部批注（仅本企业内部可见）"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "textarea",
                          {
                            id: "internal-forward-note",
                            rows: 3,
                            value: Ge,
                            onChange: (y) => R(y.target.value),
                            placeholder: "例如：请核对报价单中的 24 个月质保条款与交付周期，整理内部对比摘要。",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] leading-relaxed focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ i("div", { className: "flex justify-end gap-2 pt-2", children: [
                        /* @__PURE__ */ a(At, { asChild: !0, children: /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                            children: "取消"
                          }
                        ) }),
                        /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            disabled: k || be,
                            onClick: () => void wt(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: be ? "转发中..." : "确认内部转发"
                          }
                        )
                      ] })
                    ] })
                  ]
                }
              )
            }
          )
        ]
      }
    ) }) })
  ] });
}
function Sb() {
  return new Date(Date.now() + 288e5).toISOString().slice(0, 10);
}
function Tb(t) {
  const e = /* @__PURE__ */ new Date(`${t}T00:00:00Z`);
  if (Number.isNaN(e.getTime())) return t;
  const r = e.getUTCDay(), n = r === 0 ? -6 : 1 - r;
  return e.setUTCDate(e.getUTCDate() + n), e.toISOString().slice(0, 10);
}
function Nn(t, e) {
  const r = /* @__PURE__ */ new Date(`${t}T00:00:00Z`);
  return r.setUTCDate(r.getUTCDate() + e), r.toISOString().slice(0, 10);
}
function Eb(t) {
  const [e, r] = t.split("-"), n = Number.parseInt(e || "2026", 10), o = Number.parseInt(r || "12", 10), s = new Date(Date.UTC(n, o, 0)).getUTCDate(), d = `${n}-${String(o).padStart(2, "0")}`;
  return Array.from({ length: s }, (l, f) => ({
    date: `${d}-${String(f + 1).padStart(2, "0")}`,
    dayNum: f + 1
  }));
}
const Pb = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"], ya = [
  {
    dot: "var(--tone-gold)",
    pill: "bg-[var(--gold-bg)] border-l-[var(--tone-gold)] text-[var(--gold-fg)]"
  },
  {
    dot: "var(--tone-jade)",
    pill: "bg-[var(--jade-bg)] border-l-[var(--tone-jade)] text-[var(--jade-fg)]"
  },
  {
    dot: "var(--tone-violet)",
    pill: "bg-[var(--violet-bg)] border-l-[var(--tone-violet)] text-[var(--violet-fg)]"
  },
  {
    dot: "var(--tone-sky)",
    pill: "bg-[var(--info-bg)] border-l-[var(--tone-sky)] text-[var(--info-fg)]"
  }
], Ab = [
  { label: "10:00", startHour: 9, endHour: 12, defaultStart: "10:00", defaultEnd: "10:45" },
  { label: "14:00", startHour: 12, endHour: 16, defaultStart: "14:00", defaultEnd: "14:45" },
  { label: "16:00", startHour: 16, endHour: 20, defaultStart: "16:00", defaultEnd: "16:45" }
], Rb = {
  "NEEDS-ACTION": "待对方应答",
  ACCEPTED: "已接受",
  DECLINED: "已拒绝",
  TENTATIVE: "暂定",
  CANCELLED: "已取消"
};
function Ib(t) {
  const e = Number.parseInt(t.split(":")[0] || "10", 10);
  return Number.isNaN(e) ? 10 : e;
}
function Ds(t, e) {
  if (nr(t))
    return "bg-[var(--muted)] border-l-[var(--faint-foreground)] text-[var(--muted-foreground)]";
  if (t.status === "cancelled")
    return "bg-[var(--muted)] border-l-[var(--faint-foreground)] text-[var(--faint-foreground)]";
  if (t.status === "declined")
    return "bg-[var(--destructive-bg)] border-l-[var(--destructive)] text-[var(--destructive-fg)]";
  if (t.ownerType === "bot" || t.layer === "bot") {
    const r = t.ownerBotId ? e.get(t.ownerBotId) ?? 0 : 0;
    return ya[r % ya.length].pill;
  }
  return "bg-[var(--info-bg)] border-l-[var(--tone-sky)] text-[var(--info-fg)]";
}
function Xn(t) {
  return nr(t) ? "忙碌（私人日历）" : t.title;
}
function Ls(t) {
  return nr(t) ? t.busyStatus === "OOO" ? "对外仅显不可用（外出）" : t.busyStatus === "TENTATIVE" ? "对外仅显不可用（暂定）" : "对外仅显不可用" : t.statusLabel;
}
function Ob({ refreshSignal: t = 0 }) {
  const {
    adapter: e,
    controlPlaneHealth: r,
    externalReadOnlyDeadlines: n,
    milestoneSourceDisconnected: o,
    resolvedTheme: s,
    hostTokensInherited: d
  } = mn(), l = s ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), f = d ?? !1, u = r.status === "offline", h = Le(() => Sb(), []), b = Le(() => Tb(h), [h]), [m, C] = w(null), [p, v] = w([]), [k, T] = w([]), [$, M] = w("week"), [j, _] = w(0), [S, A] = w(b), [D, G] = w(!0), [Y, se] = w(!0), [B, de] = w({}), [q, L] = w("ev1"), [xe, oe] = w(null), [Z, ce] = w(!1), [ee, He] = w("create"), [Re, Ie] = w(void 0), [Oe, Ge] = w(""), [R, ue] = w(""), [ye, be] = w(h), [K, ze] = w("16:00"), [$e, We] = w("16:45"), [lt, Ae] = w("GMT+8"), [we, E] = w(""), [H, ke] = w("human"), [Xe, Ye] = w(null), [et, ft] = w(!1), [I, U] = w(""), [te, le] = w(null), qe = Le(() => e.mode === "http" ? Nn(b, j * 7) : j === 0 ? void 0 : Nn(S, j * 7), [e.mode, b, S, j]), ge = Le(
    () => qe ?? (m == null ? void 0 : m.weekStart) ?? b,
    [qe, m == null ? void 0 : m.weekStart, b]
  ), Je = Le(
    () => Pb.map((P, fe) => {
      const pe = Nn(ge, fe);
      return { date: pe, weekday: P, dayNum: pe.slice(8, 10) };
    }),
    [ge]
  ), nt = Le(() => Eb(ge), [ge]), at = Le(() => {
    const [P, fe] = ge.split("-");
    return `${P}年 ${Number.parseInt(fe || "1", 10)}月`;
  }, [ge]), ot = Le(
    () => new Map(k.map((P, fe) => [P.id, fe])),
    [k]
  ), it = yt(async () => {
    try {
      const [P, fe, pe] = await Promise.all([
        e.getCalendarWeek(qe),
        e.listContacts({ group: "all" }),
        e.listBots().catch(() => [])
      ]);
      C(P), j === 0 && P.weekStart && A(P.weekStart);
      const ne = fe.filter((Ke) => Ke.group !== "internal_bot");
      v(ne);
      const st = pe.filter((Ke) => Ke.status === "active");
      T(st), de((Ke) => {
        const tt = { ...Ke };
        for (const Ct of st)
          Ct.id in tt || (tt[Ct.id] = !0);
        return tt;
      }), U(
        (Ke) => {
          var tt;
          return Ke && ne.some((Ct) => Ct.id === Ke) ? Ke : ((tt = ne[0]) == null ? void 0 : tt.id) ?? "";
        }
      ), L(
        (Ke) => {
          var tt;
          return Ke && P.events.some((Ct) => Ct.id === Ke) ? Ke : ((tt = P.events[0]) == null ? void 0 : tt.id) ?? null;
        }
      );
    } catch (P) {
      oe({
        tone: "warn",
        text: P instanceof Error ? P.message : "加载日历数据失败，请稍后重试"
      });
    }
  }, [e, qe, j]);
  rt(() => {
    it();
  }, [it, t]);
  const Ot = yt(
    async (P) => {
      var fe;
      if (P)
        try {
          const pe = p.find((Ke) => Ke.id === P), ne = (fe = pe == null ? void 0 : pe.identifiers.find(
            (Ke) => Ke.status === "primary" && Ke.verifiedByReview
          )) == null ? void 0 : fe.email, st = await e.getExternalAvailabilityPreview({
            contactId: P,
            inviteeEmail: ne,
            weekStart: ge
          });
          le(st);
        } catch (pe) {
          oe({
            tone: "warn",
            text: pe instanceof Error ? pe.message : "加载外部忙闲预览失败，请稍后重试"
          });
        }
    },
    [e, p, ge]
  );
  rt(() => {
    et && I && Ot(I);
  }, [et, I, Ot, m == null ? void 0 : m.privateAuthState]);
  const pt = Le(
    () => n ?? (m == null ? void 0 : m.readOnlyDeadlines) ?? [],
    [n, m == null ? void 0 : m.readOnlyDeadlines]
  ), Se = Le(() => m ? m.events.filter((P) => nr(P) ? Y : P.ownerType === "bot" || P.layer === "bot" ? P.ownerBotId && P.ownerBotId in B ? B[P.ownerBotId] : Object.values(B).length === 0 || Object.values(B).some(Boolean) : D) : [], [m, D, Y, B]), Me = Le(
    () => (m == null ? void 0 : m.events.find((P) => P.id === q)) ?? null,
    [m, q]
  ), Wt = Le(
    () => ho(R),
    [R]
  ), V = (P = ge, fe = "10:00", pe = "10:45") => {
    u || (He("create"), Ie(void 0), Ge(""), ue(""), be(P), ze(fe), We(pe), Ae("GMT+8"), E(""), ke("human"), Ye(null), ce(!0));
  }, $t = (P, fe) => {
    u || (He(fe), Ie(P.id), Ge(P.title), ue(P.attendeeEmail || ""), be(P.date), ze("16:00"), We("16:45"), Ae(P.timezone || "GMT+8"), E(""), Ye(null), ce(!0));
  }, Mt = async () => {
    if (u) return;
    if (Ye(null), !Oe.trim()) {
      Ye("请填写日程标题");
      return;
    }
    const P = ho(R);
    if (!P.valid) {
      Ye(P.error || "单家隔离邀约每次仅可填写 1 个受邀邮箱");
      return;
    }
    try {
      const fe = ee === "create" && H !== "human", pe = await e.validateAndSendCalendarProposal({
        mode: ee,
        eventId: Re,
        title: Oe.trim(),
        attendeeEmail: P.email,
        date: ye,
        startTime: K,
        endTime: $e,
        timezone: lt,
        note: we.trim() || void 0,
        ownerType: fe ? "bot" : "human",
        ownerBotId: fe ? H : void 0,
        externalDeadlines: n
      });
      ce(!1), await it(), pe.deadlineConflictWarning ? oe({ tone: "warn", text: pe.deadlineConflictWarning }) : pe.emailNotification ? oe({
        tone: "info",
        text: `已发送单家隔离邮件通知至 ${pe.emailNotification.to}：${pe.emailNotification.subject}`
      }) : oe({ tone: "info", text: "日程已保存并更新至周/月视图。" });
    } catch (fe) {
      Ye(fe instanceof Error ? fe.message : "保存日程失败");
    }
  }, wt = async (P, fe) => {
    if (!u)
      try {
        const pe = await e.validateAndSendCalendarProposal({
          mode: fe,
          eventId: P.id,
          title: P.title,
          attendeeEmail: P.attendeeEmail,
          date: P.date,
          startTime: P.startTime,
          endTime: P.endTime,
          timezone: P.timezone,
          externalDeadlines: n
        });
        await it(), oe({
          tone: "info",
          text: pe.emailNotification ? `${fe === "decline" ? "已拒绝该时段（未接受）" : "已取消该日程"}，并发送通知至 ${pe.emailNotification.to}：${pe.emailNotification.timeSummary}` : fe === "decline" ? "已拒绝该时段（未接受）" : "已取消该日程"
        });
      } catch (pe) {
        oe({
          tone: "warn",
          text: pe instanceof Error ? pe.message : "操作未能完成"
        });
      }
  }, er = $ === "month" ? at : `${Je[0].date} – ${Je[Je.length - 1].date}`, Pt = Le(() => {
    const P = Nn(ge, -7);
    return Array.from({ length: 14 }, (fe, pe) => {
      const ne = Nn(P, pe);
      return { iso: ne, dayNum: Number.parseInt(ne.slice(8, 10), 10) };
    });
  }, [ge]);
  return /* @__PURE__ */ i("div", { className: "grid grid-cols-1 lg:grid-cols-[232px_1fr] min-h-0 h-full bg-[var(--background)] text-[var(--foreground)]", children: [
    /* @__PURE__ */ i("aside", { className: "border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] p-3.5 flex flex-col gap-4 overflow-y-auto", children: [
      /* @__PURE__ */ i(
        "button",
        {
          type: "button",
          disabled: u,
          onClick: () => V(
            h >= Je[0].date && h <= Je[6].date ? h : ge,
            "10:00",
            "10:45"
          ),
          className: "flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[var(--primary)] px-4 text-[13.5px] font-semibold text-[var(--primary-foreground)] shadow-sm hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
          children: [
            /* @__PURE__ */ a(Rn, { className: "w-4 h-4 shrink-0" }),
            "新建日程"
          ]
        }
      ),
      /* @__PURE__ */ i("div", { children: [
        /* @__PURE__ */ i("div", { className: "flex items-center justify-between px-1 text-xs font-bold text-[var(--sidebar-foreground)] mb-2", children: [
          /* @__PURE__ */ a("span", { children: at }),
          /* @__PURE__ */ a("span", { className: "text-[var(--faint-foreground)] font-medium", children: "GMT+8" })
        ] }),
        /* @__PURE__ */ a("div", { className: "grid grid-cols-7 gap-0.5 text-center text-[11px] font-semibold text-[var(--faint-foreground)] mb-1", children: ["一", "二", "三", "四", "五", "六", "日"].map((P) => /* @__PURE__ */ a("span", { children: P }, P)) }),
        /* @__PURE__ */ a("div", { className: "grid grid-cols-7 gap-0.5 text-center text-[11px]", children: Pt.map((P) => {
          const fe = P.iso === h, pe = P.iso >= Je[0].date && P.iso <= Je[Je.length - 1].date;
          return /* @__PURE__ */ a(
            "span",
            {
              className: `rounded-full py-1 tabular-nums ${fe ? "bg-[var(--primary)] font-bold text-[var(--primary-foreground)]" : pe ? "bg-[var(--sidebar-accent)] font-semibold text-[var(--sidebar-accent-foreground)]" : "text-[var(--muted-foreground)]"}`,
              children: P.dayNum
            },
            P.iso
          );
        }) })
      ] }),
      /* @__PURE__ */ i("div", { className: "pt-3.5 border-t border-[var(--sidebar-border)] space-y-2", children: [
        /* @__PURE__ */ a("div", { className: "px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "我的日程" }),
        /* @__PURE__ */ i("div", { className: "space-y-2 px-1 text-xs text-[var(--sidebar-foreground)]", children: [
          /* @__PURE__ */ i("label", { className: "flex items-center gap-2 cursor-pointer", children: [
            /* @__PURE__ */ a(
              "input",
              {
                type: "checkbox",
                checked: D,
                onChange: (P) => G(P.target.checked),
                className: "shrink-0"
              }
            ),
            /* @__PURE__ */ a(
              "span",
              {
                className: "w-2.5 h-2.5 rounded-full shrink-0",
                style: { backgroundColor: "var(--tone-sky)" }
              }
            ),
            /* @__PURE__ */ a("span", { className: "truncate", children: "我的工作日程" })
          ] }),
          /* @__PURE__ */ i(
            "label",
            {
              className: "flex items-start gap-2 cursor-pointer",
              title: "私人日历仅同步忙闲状态，Bot 仅可见忙闲",
              children: [
                /* @__PURE__ */ a(
                  "input",
                  {
                    type: "checkbox",
                    checked: Y,
                    onChange: (P) => se(P.target.checked),
                    className: "shrink-0 mt-0.5"
                  }
                ),
                /* @__PURE__ */ a(
                  "span",
                  {
                    className: "w-2.5 h-2.5 rounded-full shrink-0 mt-1",
                    style: { backgroundColor: "var(--faint-foreground)" }
                  }
                ),
                /* @__PURE__ */ i("span", { className: "min-w-0 leading-snug", children: [
                  /* @__PURE__ */ a("span", { className: "block truncate", children: "我的私人日程" }),
                  /* @__PURE__ */ a("span", { className: "block text-[10.5px] text-[var(--faint-foreground)]", children: "Bot 仅可见忙闲" })
                ] })
              ]
            }
          )
        ] })
      ] }),
      /* @__PURE__ */ i("div", { className: "pt-3.5 border-t border-[var(--sidebar-border)] space-y-2", children: [
        /* @__PURE__ */ a("div", { className: "px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "我名下 Bot 的日历" }),
        /* @__PURE__ */ a("p", { className: "px-2.5 text-[11px] text-[var(--faint-foreground)] leading-relaxed", children: "已授权的 Bot 可协作管理日程" }),
        k.length === 0 ? /* @__PURE__ */ a("div", { className: "px-2.5 text-[11px] text-[var(--faint-foreground)]", children: "暂无运行中的 Bot 日历" }) : /* @__PURE__ */ a("div", { className: "space-y-1.5 px-1 text-xs text-[var(--sidebar-foreground)]", children: k.map((P, fe) => {
          const pe = ya[fe % ya.length];
          return /* @__PURE__ */ i("label", { className: "flex items-center gap-2 cursor-pointer min-w-0", children: [
            /* @__PURE__ */ a(
              "input",
              {
                type: "checkbox",
                checked: B[P.id] ?? !0,
                onChange: (ne) => de((st) => ({ ...st, [P.id]: ne.target.checked })),
                className: "shrink-0"
              }
            ),
            /* @__PURE__ */ a(
              "span",
              {
                className: "w-2.5 h-2.5 rounded-full shrink-0",
                style: { backgroundColor: pe.dot }
              }
            ),
            /* @__PURE__ */ a("span", { className: "truncate", children: P.name })
          ] }, P.id);
        }) })
      ] })
    ] }),
    /* @__PURE__ */ i("div", { className: "flex flex-col min-w-0 min-h-0 bg-[var(--background)] overflow-y-auto", children: [
      /* @__PURE__ */ i("div", { className: "min-h-12 px-4 py-2 border-b border-[var(--border)] flex flex-wrap items-center justify-between gap-2 shrink-0", children: [
        /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-2", children: [
          /* @__PURE__ */ a(
            "button",
            {
              type: "button",
              onClick: () => _(0),
              className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: "今天"
            }
          ),
          /* @__PURE__ */ i("div", { className: "inline-flex items-center rounded-[10px] border border-[var(--input)] bg-[var(--card)] overflow-hidden shrink-0", children: [
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "上一周期",
                onClick: () => _((P) => P - 1),
                className: "p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                children: /* @__PURE__ */ a(dp, { className: "w-4 h-4 shrink-0" })
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "下一周期",
                onClick: () => _((P) => P + 1),
                className: "p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                children: /* @__PURE__ */ a(cp, { className: "w-4 h-4 shrink-0" })
              }
            )
          ] }),
          /* @__PURE__ */ a("h2", { className: "text-[13.5px] font-semibold text-[var(--foreground)]", children: er }),
          /* @__PURE__ */ a("span", { className: "text-xs text-[var(--faint-foreground)]", children: "北京时间 (GMT+8)" }),
          o && /* @__PURE__ */ a("span", { className: "rounded-full border border-[var(--border)] bg-[var(--muted)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted-foreground)]", children: "任务源暂未连通" })
        ] }),
        /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-2", children: [
          /* @__PURE__ */ i("div", { className: "inline-flex rounded-[10px] border border-[var(--border)] bg-[var(--muted)] p-0.5 text-xs", children: [
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                onClick: () => M("week"),
                className: `rounded-[8px] px-2.5 py-1 font-semibold whitespace-nowrap shrink-0 ${$ === "week" ? "bg-[var(--card)] text-[var(--foreground)] shadow-sm" : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"}`,
                children: "周视图"
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                onClick: () => M("month"),
                className: `rounded-[8px] px-2.5 py-1 font-semibold whitespace-nowrap shrink-0 ${$ === "month" ? "bg-[var(--card)] text-[var(--foreground)] shadow-sm" : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"}`,
                children: "月视图"
              }
            )
          ] }),
          /* @__PURE__ */ i(
            "button",
            {
              type: "button",
              onClick: () => ft(!0),
              className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--jade-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Ra, { className: "w-3.5 h-3.5 shrink-0" }),
                "查看外部看到的忙闲"
              ]
            }
          )
        ] })
      ] }),
      /* @__PURE__ */ i("div", { className: "p-4 flex flex-col gap-3 flex-1 min-h-0", children: [
        (m == null ? void 0 : m.privateAuthState) === "revoked" && /* @__PURE__ */ i(
          "div",
          {
            role: "status",
            className: "flex items-center gap-2 rounded-[14px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3.5 py-2 text-xs text-[var(--warning-fg)]",
            children: [
              /* @__PURE__ */ a(fn, { className: "w-4 h-4 text-[var(--warning)] shrink-0" }),
              /* @__PURE__ */ i("span", { children: [
                "私人日历读取授权已撤销：未排程时段当前为 ",
                /* @__PURE__ */ a("strong", { children: "可用性未知" }),
                "，系统绝不会对外推荐为空闲。"
              ] })
            ]
          }
        ),
        xe && /* @__PURE__ */ i(
          "div",
          {
            role: "status",
            "data-testid": "calendar-banner",
            className: `flex items-start justify-between gap-2 rounded-[14px] border px-3.5 py-2.5 text-xs ${xe.tone === "warn" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]"}`,
            children: [
              /* @__PURE__ */ a("span", { className: "min-w-0 leading-relaxed", children: xe.text }),
              /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  "aria-label": "关闭提示",
                  onClick: () => oe(null),
                  className: "rounded-md p-0.5 opacity-75 hover:opacity-100 whitespace-nowrap shrink-0",
                  children: /* @__PURE__ */ a(Tt, { className: "w-3.5 h-3.5 shrink-0" })
                }
              )
            ]
          }
        ),
        $ === "week" ? /* @__PURE__ */ i("div", { className: "grid grid-cols-[54px_repeat(7,minmax(0,1fr))] rounded-[14px] border border-[var(--border)] bg-[var(--card)] overflow-hidden flex-1", children: [
          /* @__PURE__ */ a("div", { className: "flex items-center justify-center border-b border-r border-[var(--border)] bg-[var(--dialog)] text-[11px] text-[var(--faint-foreground)]", children: "时间" }),
          Je.map((P) => {
            const fe = pt.find((ne) => ne.date === P.date), pe = P.date === h;
            return /* @__PURE__ */ i(
              "div",
              {
                className: `min-w-0 border-b border-r border-[var(--border)] px-1.5 py-2.5 text-center ${pe ? "bg-[var(--primary-soft)]" : "bg-[var(--dialog)]"}`,
                children: [
                  /* @__PURE__ */ i(
                    "div",
                    {
                      className: `text-[11px] truncate ${pe ? "font-bold text-[var(--gold-fg)]" : "text-[var(--muted-foreground)]"}`,
                      children: [
                        P.weekday,
                        pe ? " · 今天" : ""
                      ]
                    }
                  ),
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: `text-base font-bold tabular-nums ${pe ? "text-[var(--gold-fg)]" : "text-[var(--foreground)]"}`,
                      children: P.dayNum
                    }
                  ),
                  fe && /* @__PURE__ */ i(
                    "div",
                    {
                      "data-testid": "readonly-deadline-marker",
                      title: fe.title,
                      className: "mt-1 inline-flex max-w-full flex-col items-center gap-0.5 rounded-[8px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--warning-fg)] overflow-hidden",
                      children: [
                        /* @__PURE__ */ i("span", { className: "inline-flex max-w-full items-center gap-1 truncate", children: [
                          /* @__PURE__ */ a(Lp, { className: "w-2.5 h-2.5 shrink-0" }),
                          /* @__PURE__ */ i("span", { className: "truncate", children: [
                            fe.time,
                            " 截标截止"
                          ] })
                        ] }),
                        fe.title && !fe.title.includes("截标截止") && /* @__PURE__ */ a("span", { className: "text-[9.5px] font-normal opacity-90 truncate max-w-full", children: fe.title })
                      ]
                    }
                  )
                ]
              },
              P.date
            );
          }),
          Ab.map((P) => /* @__PURE__ */ i("div", { className: "contents", children: [
            /* @__PURE__ */ a("div", { className: "border-b border-r border-[var(--border)] bg-[var(--dialog)]/50 px-2 py-3 text-right text-[11px] text-[var(--faint-foreground)] tabular-nums", children: P.label }),
            Je.map((fe) => {
              const pe = Se.filter((ne) => {
                if (ne.date !== fe.date) return !1;
                const st = Ib(ne.startTime);
                return st >= P.startHour && st < P.endHour;
              });
              return /* @__PURE__ */ a(
                "div",
                {
                  role: "button",
                  tabIndex: 0,
                  "aria-label": `空白时段 ${fe.date} ${P.defaultStart}`,
                  onClick: (ne) => {
                    ne.target === ne.currentTarget && !u && V(fe.date, P.defaultStart, P.defaultEnd);
                  },
                  onKeyDown: (ne) => {
                    (ne.key === "Enter" || ne.key === " ") && ne.target === ne.currentTarget && !u && (ne.preventDefault(), V(fe.date, P.defaultStart, P.defaultEnd));
                  },
                  className: "min-w-0 min-h-[96px] border-b border-r border-[var(--border)] p-1.5 hover:bg-[var(--muted)]/60 space-y-1.5 overflow-hidden",
                  children: pe.map((ne) => {
                    const st = !nr(ne) && ne.status === "cancelled", Ke = `${ne.startTime}–${ne.endTime} · ${Ls(ne)}`;
                    return /* @__PURE__ */ i(
                      "button",
                      {
                        type: "button",
                        onClick: (tt) => {
                          tt.stopPropagation(), L(ne.id);
                        },
                        className: `block w-full min-w-0 text-left rounded-[8px] border-l-[3px] px-2 py-1.5 text-xs overflow-hidden ${Ds(
                          ne,
                          ot
                        )} ${q === ne.id ? "ring-2 ring-[var(--ring)]" : ""}`,
                        children: [
                          /* @__PURE__ */ i(
                            "div",
                            {
                              title: Xn(ne),
                              className: `font-bold truncate ${st ? "line-through" : ""}`,
                              children: [
                                st ? "[已取消] " : "",
                                Xn(ne)
                              ]
                            }
                          ),
                          /* @__PURE__ */ a(
                            "div",
                            {
                              title: Ke,
                              className: "text-[10.5px] opacity-85 truncate",
                              children: Ke
                            }
                          )
                        ]
                      },
                      ne.id
                    );
                  })
                },
                `${fe.date}-${P.label}`
              );
            })
          ] }, P.label))
        ] }) : /* @__PURE__ */ i("div", { className: "grid grid-cols-7 rounded-[14px] border border-[var(--border)] bg-[var(--card)] overflow-hidden flex-1", children: [
          ["周一", "周二", "周三", "周四", "周五", "周六", "周日"].map((P) => /* @__PURE__ */ a(
            "div",
            {
              className: "border-b border-r border-[var(--border)] bg-[var(--dialog)] py-2 text-center text-xs font-semibold text-[var(--muted-foreground)]",
              children: P
            },
            P
          )),
          nt.map((P) => {
            const fe = Se.filter((ne) => ne.date === P.date), pe = pt.find((ne) => ne.date === P.date);
            return /* @__PURE__ */ i(
              "div",
              {
                className: "min-w-0 min-h-[82px] border-b border-r border-[var(--border)] p-1.5 text-xs space-y-1 overflow-hidden",
                children: [
                  /* @__PURE__ */ i("div", { className: "flex items-center justify-between gap-1", children: [
                    /* @__PURE__ */ a("span", { className: "font-semibold text-[var(--foreground)] tabular-nums", children: P.dayNum }),
                    pe && /* @__PURE__ */ i("span", { className: "rounded bg-[var(--warning-bg)] px-1 text-[10px] font-semibold text-[var(--warning-fg)] truncate max-w-full", children: [
                      pe.time,
                      " 截止"
                    ] })
                  ] }),
                  fe.map((ne) => {
                    const st = !nr(ne) && ne.status === "cancelled";
                    return /* @__PURE__ */ i(
                      "button",
                      {
                        type: "button",
                        onClick: () => L(ne.id),
                        className: `block w-full truncate rounded px-1.5 py-0.5 text-left text-[11px] border-l-2 ${Ds(
                          ne,
                          ot
                        )} ${st ? "line-through" : ""}`,
                        children: [
                          st ? "[已取消] " : "",
                          ne.startTime,
                          " ",
                          Xn(ne)
                        ]
                      },
                      ne.id
                    );
                  })
                ]
              },
              P.date
            );
          })
        ] }),
        Me && /* @__PURE__ */ i(
          "div",
          {
            "data-testid": "calendar-event-detail",
            className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)] flex flex-wrap items-start justify-between gap-4",
            children: [
              /* @__PURE__ */ i("div", { className: "space-y-1 min-w-0 flex-1", children: [
                /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-2", children: [
                  /* @__PURE__ */ a(ap, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                  /* @__PURE__ */ a("span", { className: "text-sm font-bold text-[var(--foreground)]", children: Xn(Me) }),
                  /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--muted)] px-2.5 py-0.5 text-xs font-medium text-[var(--muted-foreground)]", children: Ls(Me) })
                ] }),
                /* @__PURE__ */ i("div", { className: "text-xs text-[var(--muted-foreground)]", children: [
                  "时间：",
                  Me.date,
                  " ",
                  Me.startTime,
                  "–",
                  Me.endTime,
                  " (",
                  Me.timezone,
                  ")",
                  !nr(Me) && Me.attendeeEmail ? ` ｜ 受邀方：${Me.attendeeEmail}` : ""
                ] }),
                nr(Me) ? /* @__PURE__ */ a("p", { className: "text-xs text-[var(--muted-foreground)]", children: "来源：本人私人日历（仅同步忙闲状态，绝不记录或展示具体事项名称，且无外发邮件入口）。" }) : /* @__PURE__ */ i(Zt, { children: [
                  /* @__PURE__ */ a("p", { className: "text-xs text-[var(--muted-foreground)]", children: Me.detail }),
                  /* @__PURE__ */ i("div", { className: "text-[11px] text-[var(--faint-foreground)]", children: [
                    "邀请应答：",
                    Rb[Me.imip_partstat],
                    " ｜ 会期状态：",
                    Me.confirmed_status === "confirmed" ? "已确认" : Me.confirmed_status === "declined" ? "已拒绝" : Me.confirmed_status === "cancelled" ? "已取消" : "待确认"
                  ] }),
                  Me.lastEmailNotification && /* @__PURE__ */ i("div", { className: "mt-1.5 rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-2.5 py-1.5 text-[11.5px] text-[var(--info-fg)]", children: [
                    "已发通知至 ",
                    Me.lastEmailNotification.to,
                    "：",
                    Me.lastEmailNotification.subject,
                    "（",
                    Me.lastEmailNotification.timeSummary,
                    "）"
                  ] })
                ] })
              ] }),
              !nr(Me) && Me.canSendEmail ? /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => $t(Me, "reschedule"),
                    className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: "改期"
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => $t(Me, "counter"),
                    className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: "另提时段"
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => void wt(Me, "decline"),
                    className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--warning-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: "拒绝"
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => void wt(Me, "cancel"),
                    className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--destructive-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: "取消日程"
                  }
                )
              ] }) : /* @__PURE__ */ a("div", { className: "rounded-[10px] bg-[var(--muted)] px-3 py-1.5 text-xs text-[var(--muted-foreground)] shrink-0", children: "私人只读忙闲块 · 无外发邮件入口" })
            ]
          }
        )
      ] })
    ] }),
    /* @__PURE__ */ a(Gt, { open: Z, onOpenChange: ce, children: /* @__PURE__ */ a(Xt, { children: /* @__PURE__ */ i(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": l,
        "data-host-tokens": f ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            Yt,
            {
              className: "fixed inset-0 z-[100] bg-[var(--overlay)] backdrop-blur-[1px]",
              style: { position: "fixed", inset: 0, zIndex: 100 }
            }
          ),
          /* @__PURE__ */ a(
            "div",
            {
              "data-testid": "torchlink-dialog-stage",
              className: "fixed inset-0 z-[110] flex items-center justify-center p-4 pointer-events-none",
              style: {
                position: "fixed",
                inset: 0,
                zIndex: 110,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "16px",
                pointerEvents: "none"
              },
              children: /* @__PURE__ */ i(
                Kt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[92vw] max-w-md max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ i("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ a(Jt, { className: "text-sm font-bold text-[var(--foreground)]", children: ee === "create" ? "新建日程" : ee === "reschedule" ? "改期提议（保留原时段）" : "另提可选时段" }),
                      /* @__PURE__ */ a(At, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭日程窗口",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Tt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    /* @__PURE__ */ i("div", { className: "p-5 space-y-3", children: [
                      ee === "create" && /* @__PURE__ */ i("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "cal-owner",
                            className: "block text-xs font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "归属主体"
                          }
                        ),
                        /* @__PURE__ */ i(
                          "select",
                          {
                            id: "cal-owner",
                            "aria-label": "日程归属主体",
                            value: H,
                            onChange: (P) => ke(P.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                            children: [
                              /* @__PURE__ */ a("option", { value: "human", children: "我自己（个人工作日程）" }),
                              k.map((P) => /* @__PURE__ */ i("option", { value: P.id, children: [
                                "名下 Bot：",
                                P.name,
                                "（",
                                P.mailbox,
                                "）"
                              ] }, P.id))
                            ]
                          }
                        )
                      ] }),
                      /* @__PURE__ */ i("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "cal-title",
                            className: "block text-xs font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "日程标题"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "input",
                          {
                            id: "cal-title",
                            type: "text",
                            value: Oe,
                            onChange: (P) => Ge(P.target.value),
                            placeholder: "例如：北辰能源 · 技术方案初聊",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ i("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "cal-attendee",
                            className: "block text-xs font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "外部受邀邮箱（单家隔离邀约，每次仅填 1 个邮箱）"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "input",
                          {
                            id: "cal-attendee",
                            type: "text",
                            value: R,
                            onChange: (P) => {
                              ue(P.target.value), Ye(null);
                            },
                            placeholder: "例如：quote@beichen.example",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        ),
                        !Wt.valid && /* @__PURE__ */ a("div", { role: "alert", className: "mt-1 text-xs text-[var(--destructive)] font-medium", children: Wt.error })
                      ] }),
                      /* @__PURE__ */ i("div", { className: "grid grid-cols-2 gap-2.5", children: [
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "cal-date",
                              className: "block text-xs font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "日期"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "input",
                            {
                              id: "cal-date",
                              type: "date",
                              value: ye,
                              onChange: (P) => be(P.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "cal-tz",
                              className: "block text-xs font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "时区"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "select",
                            {
                              id: "cal-tz",
                              value: lt,
                              onChange: (P) => Ae(P.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                              children: /* @__PURE__ */ a("option", { value: "GMT+8", children: "北京时间 (GMT+8)" })
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ i("div", { className: "grid grid-cols-2 gap-2.5", children: [
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "cal-start",
                              className: "block text-xs font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "开始时间"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "input",
                            {
                              id: "cal-start",
                              type: "time",
                              value: K,
                              onChange: (P) => ze(P.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "cal-end",
                              className: "block text-xs font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "结束时间"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "input",
                            {
                              id: "cal-end",
                              type: "time",
                              value: $e,
                              onChange: (P) => We(P.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ i("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "cal-note",
                            className: "block text-xs font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "备注说明（可选）"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "input",
                          {
                            id: "cal-note",
                            type: "text",
                            value: we,
                            onChange: (P) => E(P.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      Xe && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-xs text-[var(--destructive-fg)]",
                          children: Xe
                        }
                      ),
                      /* @__PURE__ */ i("div", { className: "flex justify-end gap-2 pt-2", children: [
                        /* @__PURE__ */ a(At, { asChild: !0, children: /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                            children: "取消"
                          }
                        ) }),
                        /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            disabled: u || !Wt.valid,
                            onClick: () => void Mt(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
                            children: ee === "create" ? "创建并发送邀请" : "提交新时段并通知"
                          }
                        )
                      ] })
                    ] })
                  ]
                }
              )
            }
          )
        ]
      }
    ) }) }),
    /* @__PURE__ */ a(Gt, { open: et, onOpenChange: ft, children: /* @__PURE__ */ a(Xt, { children: /* @__PURE__ */ i(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": l,
        "data-host-tokens": f ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            Yt,
            {
              className: "fixed inset-0 z-[100] bg-[var(--overlay)] backdrop-blur-[1px]",
              style: { position: "fixed", inset: 0, zIndex: 100 }
            }
          ),
          /* @__PURE__ */ a(
            "div",
            {
              "data-testid": "torchlink-dialog-stage",
              className: "fixed inset-0 z-[110] flex items-center justify-center p-4 pointer-events-none",
              style: {
                position: "fixed",
                inset: 0,
                zIndex: 110,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "16px",
                pointerEvents: "none"
              },
              children: /* @__PURE__ */ i(
                Kt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[92vw] max-w-lg max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ i("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ a(Jt, { className: "text-sm font-bold text-[var(--foreground)]", children: "外部受邀人看到的忙闲视图（按受邀人隔离预览）" }),
                      /* @__PURE__ */ a(At, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭忙闲预览",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Tt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    /* @__PURE__ */ i("div", { className: "p-5 space-y-3.5", children: [
                      /* @__PURE__ */ i("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "preview-invitee-select",
                            className: "block text-xs font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "选择受邀对象（按受邀人隔离生成，互不见其他参会方）"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "select",
                          {
                            id: "preview-invitee-select",
                            value: I,
                            onChange: (P) => U(P.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                            children: p.map((P) => {
                              var pe;
                              const fe = P.identifiers.find(
                                (ne) => ne.status === "primary" && ne.verifiedByReview
                              );
                              return /* @__PURE__ */ i("option", { value: P.id, children: [
                                P.name,
                                " · ",
                                (fe == null ? void 0 : fe.email) || ((pe = P.identifiers[0]) == null ? void 0 : pe.email)
                              ] }, P.id);
                            })
                          }
                        )
                      ] }),
                      te && /* @__PURE__ */ i("div", { "data-testid": "external-preview-output", className: "space-y-3", children: [
                        /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2.5 text-xs text-[var(--info-fg)]", children: te.privacySummary }),
                        /* @__PURE__ */ a("div", { className: "space-y-2", children: te.slots.map((P) => /* @__PURE__ */ i(
                          "div",
                          {
                            className: "flex items-center justify-between gap-2 rounded-[10px] border border-[var(--border)] bg-[var(--background)] px-3.5 py-2.5 text-xs",
                            children: [
                              /* @__PURE__ */ i("span", { className: "font-medium text-[var(--foreground)]", children: [
                                P.dayLabel,
                                " ",
                                P.startTime,
                                "–",
                                P.endTime
                              ] }),
                              /* @__PURE__ */ a(
                                "span",
                                {
                                  className: `rounded-full px-2.5 py-0.5 font-semibold shrink-0 ${P.availability === "available" ? "bg-[var(--success-bg)] text-[var(--success-fg)]" : P.availability === "proposed" ? "bg-[var(--info-bg)] text-[var(--info-fg)]" : P.availability === "unknown" ? "bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "bg-[var(--muted)] text-[var(--muted-foreground)]"}`,
                                  children: P.displayText
                                }
                              )
                            ]
                          },
                          `${P.date}-${P.startTime}`
                        )) })
                      ] })
                    ] })
                  ]
                }
              )
            }
          )
        ]
      }
    ) }) })
  ] });
}
function $b(t) {
  switch (t) {
    case "internal_bot":
      return {
        label: "内部 Bot",
        icon: /* @__PURE__ */ a(un, { className: "w-3.5 h-3.5 text-[var(--jade-fg)] shrink-0" }),
        cls: "bg-[var(--jade-bg)] border-[var(--jade-border)] text-[var(--jade-fg)]"
      };
    case "external_bot":
      return {
        label: "外部 Bot",
        icon: /* @__PURE__ */ a(un, { className: "w-3.5 h-3.5 text-[var(--tone-sky)] shrink-0" }),
        cls: "bg-[var(--info-bg)] border-[var(--info-border)] text-[var(--info-fg)]"
      };
    case "organization":
      return {
        label: "企业邮箱",
        icon: /* @__PURE__ */ a(ni, { className: "w-3.5 h-3.5 text-[var(--muted-foreground)] shrink-0" }),
        cls: "bg-[var(--muted)] border-[var(--border)] text-[var(--muted-foreground)]"
      };
    case "person":
      return {
        label: "个人",
        icon: /* @__PURE__ */ a(Ih, { className: "w-3.5 h-3.5 text-[var(--muted-foreground)] shrink-0" }),
        cls: "bg-[var(--muted)] border-[var(--border)] text-[var(--muted-foreground)]"
      };
  }
}
function zs({ refreshSignal: t = 0 }) {
  const {
    adapter: e,
    controlPlaneHealth: r,
    globalSearch: n,
    setGlobalSearch: o,
    openCompose: s,
    navigateToApp: d,
    navigationParams: l,
    clearNavigationParams: f
  } = mn(), u = r.status === "offline", [h, b] = w("all"), [m, C] = w([]), [p, v] = w({ all: 0, vendor: 0, internal_bot: 0, bot: 0 }), [k, T] = w(null), [$, M] = w(!1), [j, _] = w(!1), [S, A] = w(""), [D, G] = w("2026-12-18"), [Y, se] = w(""), [B, de] = w(null), q = yt(async () => {
    const [R, ue] = await Promise.all([
      e.listContacts({ group: "all" }),
      e.listContacts({ group: h, search: n })
    ]);
    v({
      all: R.length,
      vendor: R.filter((ye) => ye.group === "vendor").length,
      internal_bot: R.filter((ye) => ye.group === "internal_bot").length,
      bot: R.filter((ye) => ye.group === "bot").length
    }), C(ue), T((ye) => ue.length === 0 ? null : l != null && l.returnToContactId && ue.some((be) => be.id === l.returnToContactId) ? l.returnToContactId : ye && ue.some((be) => be.id === ye) ? ye : ue[0].id);
  }, [e, h, n, l == null ? void 0 : l.returnToContactId]);
  rt(() => {
    q();
  }, [q, t]);
  const L = Le(
    () => m.find((R) => R.id === k) ?? null,
    [m, k]
  ), xe = Le(() => L ? L.identifiers.find((R) => R.status === "primary" && R.verifiedByReview) ?? L.identifiers.find((R) => R.verifiedByReview) ?? null : null, [L]), oe = Le(
    () => (L == null ? void 0 : L.identifiers.filter((R) => R.verifiedByReview).length) ?? 0,
    [L]
  ), Z = async () => {
    if (!(!L || !S.trim() || u))
      try {
        await e.addContactIdentifier(L.id, {
          email: S.trim(),
          effectiveFrom: D,
          note: Y.trim() || void 0
        }), _(!1), A(""), se(""), de("已登记新邮箱（状态：待复核）。未完成复核前，系统不会自动改投至新地址。"), await q();
      } catch (R) {
        de(R instanceof Error ? R.message : "添加失败");
      }
  }, ce = async (R, ue) => {
    if (!(!L || u))
      try {
        await e.reviewContactIdentifier(L.id, R, ue), de(
          ue === "approve_primary" ? "已完成独立复核：新邮箱已设为当前投递地址，原邮箱保留为历史记录。" : "已解除该邮箱关联。"
        ), await q();
      } catch (ye) {
        de(ye instanceof Error ? ye.message : "操作失败");
      }
  }, ee = n.trim(), He = ee.length > 0, Re = p.all === 0 && m.length === 0 && !He, Ie = p.all > 0 && m.length === 0 && !He, Oe = Re || Ie, Ge = {
    all: "全部联系人",
    vendor: "外部联系人",
    internal_bot: "内部 Bot（本企业）",
    bot: "外部 Bot"
  };
  return /* @__PURE__ */ i(
    "div",
    {
      className: `grid grid-cols-1 ${Oe ? "lg:grid-cols-[232px_1fr]" : "lg:grid-cols-[232px_1fr_360px]"} min-h-0 h-full bg-[var(--background)] text-[var(--foreground)]`,
      children: [
        /* @__PURE__ */ i(
          "nav",
          {
            "aria-label": "联系人分组",
            className: "border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] p-3.5 flex flex-col overflow-y-auto",
            children: [
              /* @__PURE__ */ a("div", { className: "mb-1.5 px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "通讯录分组" }),
              /* @__PURE__ */ a("div", { className: "space-y-0.5", children: [
                { id: "all", label: "全部联系人", count: p.all, icon: ta },
                { id: "vendor", label: "外部联系人", count: p.vendor, icon: ni },
                {
                  id: "internal_bot",
                  label: "内部 Bot（本企业）",
                  count: p.internal_bot,
                  icon: un
                },
                { id: "bot", label: "外部 Bot", count: p.bot, icon: Tp }
              ].map((R) => {
                const ue = R.icon, ye = h === R.id;
                return /* @__PURE__ */ i(
                  "button",
                  {
                    type: "button",
                    "aria-current": ye ? "page" : void 0,
                    onClick: () => {
                      f(), b(R.id), de(null);
                    },
                    className: `flex h-9 w-full items-center justify-between gap-2 rounded-[10px] px-2.5 text-[13px] whitespace-nowrap shrink-0 ${ye ? "bg-[var(--sidebar-accent)] font-bold text-[var(--sidebar-accent-foreground)]" : "font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)]"}`,
                    children: [
                      /* @__PURE__ */ i("span", { className: "flex items-center gap-2.5 min-w-0", children: [
                        /* @__PURE__ */ a(
                          ue,
                          {
                            className: `w-4 h-4 shrink-0 ${ye ? "text-[var(--sidebar-accent-foreground)]" : "text-[var(--faint-foreground)]"}`
                          }
                        ),
                        /* @__PURE__ */ a("span", { className: "truncate", children: R.label })
                      ] }),
                      /* @__PURE__ */ a(
                        "span",
                        {
                          className: `text-[11.5px] font-semibold tabular-nums shrink-0 ${ye ? "text-[var(--sidebar-accent-foreground)]" : "text-[var(--faint-foreground)]"}`,
                          children: R.count
                        }
                      )
                    ]
                  },
                  R.id
                );
              }) })
            ]
          }
        ),
        /* @__PURE__ */ i(
          "div",
          {
            className: `${Oe ? "" : "border-r border-[var(--border)]"} bg-[var(--background)] flex flex-col min-w-0 min-h-0`,
            children: [
              /* @__PURE__ */ i("div", { className: "flex h-12 shrink-0 items-center justify-between border-b border-[var(--border)] px-4", children: [
                /* @__PURE__ */ a("strong", { className: "text-[13.5px] font-semibold text-[var(--foreground)]", children: "联系人列表" }),
                /* @__PURE__ */ i("span", { className: "text-xs text-[var(--muted-foreground)] tabular-nums", children: [
                  "共 ",
                  m.length,
                  " 位联系人"
                ] })
              ] }),
              /* @__PURE__ */ a("div", { className: "divide-y divide-[var(--border)] overflow-y-auto flex-1 min-h-0 flex flex-col", children: m.length === 0 ? Re ? /* @__PURE__ */ a(
                "div",
                {
                  "data-testid": "contacts-empty-state",
                  className: "flex flex-1 items-center justify-center p-8",
                  children: /* @__PURE__ */ i("div", { className: "w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] px-6 py-8 text-center shadow-[var(--shadow-card)] space-y-3", children: [
                    /* @__PURE__ */ a("div", { className: "mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full bg-[var(--muted)] text-[var(--muted-foreground)]", children: /* @__PURE__ */ a(ta, { className: "w-5 h-5" }) }),
                    /* @__PURE__ */ i("div", { className: "space-y-1.5", children: [
                      /* @__PURE__ */ a("div", { className: "text-sm font-semibold text-[var(--foreground)]", children: "暂无联系人" }),
                      /* @__PURE__ */ a("p", { className: "text-xs leading-relaxed text-[var(--muted-foreground)]", children: "收发外部往来邮件，或开通对外企业邮箱的协作 Bot 将自动汇入此处。" })
                    ] }),
                    /* @__PURE__ */ a("div", { className: "pt-1", children: /* @__PURE__ */ i(
                      "button",
                      {
                        type: "button",
                        onClick: () => s({ mode: "new", senderMode: "human" }),
                        className: "inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-3.5 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                        children: [
                          /* @__PURE__ */ a(ha, { className: "w-3.5 h-3.5 shrink-0" }),
                          "写一封邮件"
                        ]
                      }
                    ) })
                  ] })
                }
              ) : Ie ? /* @__PURE__ */ a(
                "div",
                {
                  "data-testid": "contacts-group-empty-state",
                  className: "flex flex-1 items-center justify-center p-8",
                  children: /* @__PURE__ */ i("div", { className: "w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] px-6 py-8 text-center shadow-[var(--shadow-card)] space-y-3", children: [
                    /* @__PURE__ */ a("div", { className: "mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full bg-[var(--muted)] text-[var(--muted-foreground)]", children: /* @__PURE__ */ a(ta, { className: "w-5 h-5" }) }),
                    /* @__PURE__ */ i("div", { className: "space-y-1.5", children: [
                      /* @__PURE__ */ i("div", { className: "text-sm font-semibold text-[var(--foreground)]", children: [
                        "「",
                        Ge[h],
                        "」暂无联系人"
                      ] }),
                      /* @__PURE__ */ a("p", { className: "text-xs leading-relaxed text-[var(--muted-foreground)]", children: "当前分组下暂无联系人记录，可切换至全部联系人查看已有通讯录。" })
                    ] }),
                    /* @__PURE__ */ a("div", { className: "pt-1", children: /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        onClick: () => {
                          f(), b("all"), de(null);
                        },
                        className: "inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-3.5 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                        children: "查看全部联系人"
                      }
                    ) })
                  ] })
                }
              ) : /* @__PURE__ */ i(
                "div",
                {
                  "data-testid": "contacts-search-empty-state",
                  className: "flex flex-1 flex-col items-center justify-center p-8 text-center space-y-3",
                  children: [
                    /* @__PURE__ */ i("div", { className: "space-y-1", children: [
                      /* @__PURE__ */ a("div", { className: "text-sm font-semibold text-[var(--foreground)]", children: "未找到匹配的联系人" }),
                      /* @__PURE__ */ i("p", { className: "text-xs text-[var(--muted-foreground)]", children: [
                        "搜索词「",
                        ee,
                        "」下暂无匹配结果，请调整搜索条件或清除搜索。"
                      ] })
                    ] }),
                    /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        onClick: () => o(""),
                        className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                        children: "清除搜索"
                      }
                    )
                  ]
                }
              ) : m.map((R) => {
                const ue = R.id === k, ye = R.identifiers.find((ze) => ze.status === "primary" && ze.verifiedByReview) ?? R.identifiers.find((ze) => ze.verifiedByReview), be = R.identifiers.some((ze) => ze.status === "pending_review"), K = $b(R.kind);
                return /* @__PURE__ */ i(
                  "button",
                  {
                    type: "button",
                    "aria-label": `${R.name}（${R.org}）`,
                    onClick: () => {
                      T(R.id), M(!1), _(!1), de(null);
                    },
                    className: `flex w-full items-center justify-between gap-3 px-4 py-3 text-left ${ue ? "bg-[var(--accent)] border-l-[3px] border-l-[var(--primary)] pl-[13px]" : "bg-transparent hover:bg-[var(--muted)]/60"}`,
                    children: [
                      /* @__PURE__ */ i("div", { className: "flex items-center gap-3 min-w-0", children: [
                        /* @__PURE__ */ a(
                          "span",
                          {
                            className: "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold text-[var(--primary-foreground)]",
                            style: {
                              backgroundColor: R.kind === "internal_bot" ? "var(--tone-jade)" : R.kind === "external_bot" ? "var(--tone-sky)" : "var(--primary)"
                            },
                            children: R.name[0]
                          }
                        ),
                        /* @__PURE__ */ i("div", { className: "min-w-0", children: [
                          /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                            /* @__PURE__ */ a("span", { className: "text-[13.5px] font-bold text-[var(--foreground)] truncate", children: R.name }),
                            /* @__PURE__ */ i(
                              "span",
                              {
                                className: `inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap shrink-0 ${K.cls}`,
                                children: [
                                  K.icon,
                                  K.label
                                ]
                              }
                            ),
                            R.sameNamePeerIds && R.sameNamePeerIds.length > 0 && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--warning-bg)] border border-[var(--warning-border)] px-2 py-0.5 text-[10px] font-medium text-[var(--warning-fg)] whitespace-nowrap shrink-0", children: "同名独立主体" })
                          ] }),
                          /* @__PURE__ */ i("div", { className: "text-xs text-[var(--muted-foreground)] truncate mt-0.5", children: [
                            R.org,
                            " · ",
                            (ye == null ? void 0 : ye.email) || "无已复核地址"
                          ] }),
                          be && /* @__PURE__ */ a("div", { className: "text-[11px] font-medium text-[var(--warning)] mt-0.5 truncate", children: "存在待复核新邮箱（未复核前不自动改投）" })
                        ] })
                      ] }),
                      /* @__PURE__ */ a(
                        "span",
                        {
                          title: R.verifyLabel,
                          className: "shrink-0 max-w-[140px] truncate rounded-full border border-[var(--border)] bg-[var(--muted)] px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]",
                          children: R.verifyLabel
                        }
                      )
                    ]
                  },
                  R.id
                );
              }) })
            ]
          }
        ),
        !Oe && /* @__PURE__ */ a(
          "div",
          {
            className: "bg-[var(--dialog)] p-5 overflow-y-auto min-h-0",
            "aria-label": "联系人详情",
            children: L ? /* @__PURE__ */ i("div", { className: "space-y-4", children: [
              /* @__PURE__ */ i("div", { className: "flex items-center gap-3", children: [
                /* @__PURE__ */ a(
                  "span",
                  {
                    className: "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-base font-bold text-[var(--primary-foreground)]",
                    style: {
                      backgroundColor: L.kind === "internal_bot" ? "var(--tone-jade)" : L.kind === "external_bot" ? "var(--tone-sky)" : "var(--primary)"
                    },
                    children: L.name[0]
                  }
                ),
                /* @__PURE__ */ i("div", { className: "min-w-0", children: [
                  /* @__PURE__ */ a("div", { className: "text-base font-bold text-[var(--foreground)] truncate", children: L.name }),
                  /* @__PURE__ */ i("div", { className: "text-xs text-[var(--muted-foreground)] truncate", children: [
                    L.org,
                    L.roleLabel ? ` · ${L.roleLabel}` : ""
                  ] })
                ] })
              ] }),
              B && /* @__PURE__ */ a(
                "div",
                {
                  role: "status",
                  className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3 py-2 text-xs text-[var(--info-fg)]",
                  children: B
                }
              ),
              /* @__PURE__ */ i("div", { "data-testid": "contact-primary-actions", className: "grid grid-cols-2 gap-2", children: [
                /* @__PURE__ */ i(
                  "button",
                  {
                    type: "button",
                    disabled: !xe,
                    onClick: () => {
                      xe && s({
                        mode: "new",
                        senderMode: "human",
                        to: xe.email,
                        subject: "",
                        body: ""
                      });
                    },
                    className: "inline-flex items-center justify-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(ha, { className: "w-3.5 h-3.5 shrink-0" }),
                      "写邮件"
                    ]
                  }
                ),
                /* @__PURE__ */ i(
                  "button",
                  {
                    type: "button",
                    onClick: () => {
                      const R = L.identifiers.filter((ue) => ue.verifiedByReview).map((ue) => ue.email);
                      d("mail", {
                        confirmedEmailsOnly: R,
                        returnToContactId: L.id
                      });
                    },
                    className: "inline-flex items-center justify-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(Rp, { className: "w-3.5 h-3.5 shrink-0" }),
                      "查看往来"
                    ]
                  }
                )
              ] }),
              /* @__PURE__ */ i(
                "div",
                {
                  "data-testid": "contact-email-card",
                  className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-3.5 shadow-[var(--shadow-card)] space-y-2.5",
                  children: [
                    /* @__PURE__ */ i("div", { className: "flex items-center justify-between gap-2", children: [
                      /* @__PURE__ */ a(
                        "span",
                        {
                          title: "换址保留历史往来记录，新邮箱须经独立复核后启用",
                          className: "text-xs font-bold text-[var(--foreground)] min-w-0 truncate",
                          children: "邮箱"
                        }
                      ),
                      L.kind !== "internal_bot" && /* @__PURE__ */ i(
                        "button",
                        {
                          type: "button",
                          disabled: u,
                          onClick: () => _((R) => !R),
                          className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-[11.5px] font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                          children: [
                            /* @__PURE__ */ a(Rn, { className: "w-3.5 h-3.5 shrink-0" }),
                            "添加邮箱"
                          ]
                        }
                      )
                    ] }),
                    /* @__PURE__ */ a("div", { className: "space-y-2", children: L.identifiers.map((R) => {
                      const ue = R.verifiedByReview && oe <= 1;
                      return /* @__PURE__ */ i(
                        "div",
                        {
                          className: `rounded-[10px] border p-2.5 text-xs ${R.status === "pending_review" ? "border-[var(--warning-border)] bg-[var(--warning-bg)]" : R.status === "historical" ? "border-[var(--border)] bg-[var(--muted)]" : "border-[var(--jade-border)] bg-[var(--jade-bg)]"}`,
                          children: [
                            /* @__PURE__ */ i("div", { className: "flex items-center justify-between gap-2", children: [
                              /* @__PURE__ */ a("span", { className: "font-mono font-semibold text-[var(--foreground)] break-all", children: R.email }),
                              /* @__PURE__ */ a(
                                "span",
                                {
                                  className: `shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${R.status === "primary" ? "bg-[var(--card)] text-[var(--jade-fg)] border border-[var(--jade-border)]" : R.status === "historical" ? "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--border)]" : "bg-[var(--card)] text-[var(--warning-fg)] border border-[var(--warning-border)]"}`,
                                  children: R.status === "primary" ? "当前投递" : R.status === "historical" ? "历史旧邮箱" : "待复核（不自动改投）"
                                }
                              )
                            ] }),
                            /* @__PURE__ */ i("div", { className: "mt-1 text-[11px] text-[var(--muted-foreground)]", children: [
                              "生效时间：",
                              R.effectiveFrom,
                              R.effectiveUntil ? ` 至 ${R.effectiveUntil}` : " 起"
                            ] }),
                            R.note && /* @__PURE__ */ a("div", { className: "mt-0.5 text-[11px] text-[var(--muted-foreground)]", children: R.note }),
                            /* @__PURE__ */ i("div", { className: "mt-2 flex flex-wrap gap-1.5", children: [
                              R.status === "pending_review" && /* @__PURE__ */ i(
                                "button",
                                {
                                  type: "button",
                                  disabled: u,
                                  onClick: () => void ce(R.id, "approve_primary"),
                                  className: "inline-flex items-center gap-1 rounded-[8px] bg-[var(--primary)] px-2.5 py-1 text-[11px] font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                                  children: [
                                    /* @__PURE__ */ a(pa, { className: "w-3 h-3 shrink-0" }),
                                    "复核通过并启用"
                                  ]
                                }
                              ),
                              !ue && /* @__PURE__ */ i(
                                "button",
                                {
                                  type: "button",
                                  disabled: u,
                                  onClick: () => void ce(R.id, "unlink"),
                                  className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                                  children: [
                                    /* @__PURE__ */ a(Th, { className: "w-3 h-3 shrink-0" }),
                                    "解除关联"
                                  ]
                                }
                              )
                            ] })
                          ]
                        },
                        R.id
                      );
                    }) }),
                    j && L.kind !== "internal_bot" && /* @__PURE__ */ i("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] p-3 space-y-2", children: [
                      /* @__PURE__ */ a("div", { className: "text-xs font-semibold text-[var(--info-fg)]", children: "登记新邮箱（待复核，不会立即改投）" }),
                      /* @__PURE__ */ a(
                        "input",
                        {
                          type: "email",
                          "aria-label": "新邮箱地址",
                          value: S,
                          onChange: (R) => A(R.target.value),
                          placeholder: "例如：sales-v2@huaneng.example",
                          className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                        }
                      ),
                      /* @__PURE__ */ a(
                        "input",
                        {
                          type: "date",
                          "aria-label": "新邮箱生效日期",
                          value: D,
                          onChange: (R) => G(R.target.value),
                          className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                        }
                      ),
                      /* @__PURE__ */ a(
                        "input",
                        {
                          type: "text",
                          "aria-label": "换址备注",
                          value: Y,
                          onChange: (R) => se(R.target.value),
                          placeholder: "备注来源（如：对方在邮件中告知换址）",
                          className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                        }
                      ),
                      /* @__PURE__ */ i("div", { className: "flex justify-end gap-2", children: [
                        /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            onClick: () => _(!1),
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                            children: "取消"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            disabled: u,
                            onClick: () => void Z(),
                            className: "rounded-[10px] bg-[var(--primary)] px-3 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: "提交待复核"
                          }
                        )
                      ] })
                    ] })
                  ]
                }
              ),
              /* @__PURE__ */ i(
                "div",
                {
                  title: "独立复核电话，用于高风险或换址核验",
                  className: "rounded-[14px] border border-[var(--success-border)] bg-[var(--success-bg)] p-3.5 text-xs space-y-1",
                  children: [
                    /* @__PURE__ */ i("div", { className: "flex items-center gap-1.5 font-bold text-[var(--success-fg)]", children: [
                      /* @__PURE__ */ a(Qp, { className: "w-3.5 h-3.5 shrink-0" }),
                      /* @__PURE__ */ a("span", { children: "核验电话" })
                    ] }),
                    L.independentVerificationPhone ? /* @__PURE__ */ i(Zt, { children: [
                      /* @__PURE__ */ a("div", { className: "font-mono text-sm font-bold text-[var(--foreground)]", children: L.independentVerificationPhone.number }),
                      /* @__PURE__ */ i("div", { className: "text-[11px] text-[var(--success-fg)] opacity-90", children: [
                        "来源：",
                        L.independentVerificationPhone.source
                      ] })
                    ] }) : /* @__PURE__ */ a("div", { className: "text-[var(--muted-foreground)]", children: "尚未登记独立复核渠道（请通过官网总机或合同备案电话核实）" })
                  ]
                }
              ),
              /* @__PURE__ */ i(
                "div",
                {
                  title: "普通来信号码，仅供参考，不可替代独立复核",
                  className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-3.5 shadow-[var(--shadow-card)] text-xs space-y-1",
                  children: [
                    /* @__PURE__ */ i("div", { className: "flex items-center gap-1.5 font-bold text-[var(--foreground)]", children: [
                      /* @__PURE__ */ a(fl, { className: "w-3.5 h-3.5 text-[var(--faint-foreground)] shrink-0" }),
                      /* @__PURE__ */ a("span", { children: "联系电话" })
                    ] }),
                    L.regularPhones.length > 0 ? L.regularPhones.map((R) => /* @__PURE__ */ a("div", { className: "text-[var(--muted-foreground)]", children: R }, R)) : /* @__PURE__ */ a("div", { className: "text-[var(--faint-foreground)]", children: "暂无记录" })
                  ]
                }
              ),
              /* @__PURE__ */ i("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-3.5 shadow-[var(--shadow-card)] text-xs space-y-2", children: [
                /* @__PURE__ */ a("div", { className: "text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "身份核验" }),
                /* @__PURE__ */ i("div", { className: "flex items-center justify-between gap-2", children: [
                  /* @__PURE__ */ i("span", { className: "inline-flex items-center gap-1.5 font-semibold text-[var(--foreground)] min-w-0", children: [
                    mo(L.verificationLevel) ? /* @__PURE__ */ a(Oa, { className: "w-4 h-4 text-[var(--success)] shrink-0" }) : /* @__PURE__ */ a(hl, { className: "w-4 h-4 text-[var(--faint-foreground)] shrink-0" }),
                    /* @__PURE__ */ a("span", { className: "truncate", title: L.verifyLabel, children: L.verifyLabel })
                  ] }),
                  /* @__PURE__ */ i(
                    "button",
                    {
                      type: "button",
                      onClick: () => M((R) => !R),
                      className: "inline-flex items-center gap-1 text-[var(--link)] font-medium hover:underline whitespace-nowrap shrink-0",
                      children: [
                        "核验依据",
                        $ ? /* @__PURE__ */ a(oi, { className: "w-3.5 h-3.5 shrink-0" }) : /* @__PURE__ */ a(ai, { className: "w-3.5 h-3.5 shrink-0" })
                      ]
                    }
                  )
                ] }),
                $ && /* @__PURE__ */ a("ul", { className: "list-disc pl-4 space-y-1 text-[var(--muted-foreground)] pt-2 border-t border-[var(--border)]", children: L.verifyEvidence.map((R) => /* @__PURE__ */ a("li", { children: R }, R)) }),
                /* @__PURE__ */ i("div", { className: "pt-1 text-[var(--muted-foreground)]", children: [
                  "备注：",
                  L.note
                ] })
              ] })
            ] }) : /* @__PURE__ */ i("div", { className: "flex h-full flex-col items-center justify-center text-center text-[var(--faint-foreground)] py-16", children: [
              /* @__PURE__ */ a("div", { className: "text-sm font-medium text-[var(--muted-foreground)]", children: "未选中联系人" }),
              /* @__PURE__ */ a("p", { className: "mt-1 text-xs", children: He ? "当前搜索条件下暂无匹配联系人，请调整或清除搜索词。" : "请选择左侧联系人查看详情。" })
            ] })
          }
        )
      ]
    }
  );
}
const Mb = 512 * 1024, Fs = 1080, Us = 648, jb = {
  org: "企业名称",
  name: "姓名",
  title: "职位",
  mailbox: "邮箱",
  phone: "电话",
  website: "官网",
  boundary: "说明",
  badge: "标识",
  custom: "自定义"
}, Vs = {
  left: "左对齐",
  center: "居中对齐",
  right: "右对齐"
};
function Fl(t) {
  if (!t || !t.trim()) return !1;
  const e = t.trim();
  return /^https?:\/\//i.test(e) || /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(e);
}
function Ul(t, e) {
  var o, s;
  const n = (((s = (o = t.elements.find((d) => d.kind === "org")) == null ? void 0 : o.text) == null ? void 0 : s.trim()) || (e == null ? void 0 : e.trim()) || "企").replace(/^[\s【\[「『(（]+/, "").trim();
  return Array.from(n)[0] || "企";
}
async function Bb(t) {
  const e = document.createElement("canvas");
  e.width = Fs, e.height = Us;
  const r = e.getContext("2d");
  if (!r)
    throw new Error("当前浏览器环境不支持 Canvas PNG 导出");
  const n = Fs / t.width, o = Us / t.height;
  if (r.scale(n, o), t.backgroundGradientEnd) {
    const d = r.createLinearGradient(0, 0, t.width, t.height);
    d.addColorStop(0, t.backgroundColor), d.addColorStop(1, t.backgroundGradientEnd), r.fillStyle = d;
  } else
    r.fillStyle = t.backgroundColor;
  r.fillRect(0, 0, t.width, t.height), t.preset === "classic_split" && (r.fillStyle = t.accentColor, r.fillRect(0, 0, 290, t.height)), r.fillStyle = t.accentBarColor || t.accentColor, r.fillRect(0, 0, t.width, 10);
  const s = () => {
    const d = Math.min(12, Math.round(t.logoSize * 0.22)), l = t.logoX, f = t.logoY, u = t.logoSize;
    r.fillStyle = t.accentColor, r.beginPath(), r.moveTo(l + d, f), r.lineTo(l + u - d, f), r.quadraticCurveTo(l + u, f, l + u, f + d), r.lineTo(l + u, f + u - d), r.quadraticCurveTo(l + u, f + u, l + u - d, f + u), r.lineTo(l + d, f + u), r.quadraticCurveTo(l, f + u, l, f + u - d), r.lineTo(l, f + d), r.quadraticCurveTo(l, f, l + d, f), r.closePath(), r.fill(), r.fillStyle = "#ffffff", r.font = `700 ${Math.round(u * 0.48)}px "PingFang SC", "Microsoft YaHei", sans-serif`, r.textAlign = "center", r.textBaseline = "middle", r.fillText(Ul(t), l + u / 2, f + u / 2 + 1);
  };
  if (Fl(t.logoUrl))
    try {
      const d = await new Promise((l, f) => {
        const u = new Image();
        u.crossOrigin = "anonymous", u.onload = () => l(u), u.onerror = () => f(new Error("logo load failed")), u.src = t.logoUrl;
      });
      r.drawImage(
        d,
        t.logoX,
        t.logoY,
        t.logoSize,
        t.logoSize
      );
    } catch {
      s();
    }
  else
    s();
  if (t.showQrCode) {
    r.fillStyle = "#ffffff", r.fillRect(744, 334, 116, 116), r.strokeStyle = "#cbd5e1", r.lineWidth = 2, r.strokeRect(744, 334, 116, 116), r.fillStyle = "#0f172a";
    const u = 8, h = t.qrTargetUrl || t.complianceFootnote;
    for (let b = 0; b < 13; b += 1)
      for (let m = 0; m < 13; m += 1) {
        const C = b < 3 && m < 3 || b < 3 && m > 9 || b > 9 && m < 3, p = (b * 31 + m * 17 + h.length * 7) % 5 < 2;
        (C || p) && r.fillRect(750 + m * u, 340 + b * u, u - 1, u - 1);
      }
  }
  for (const d of t.elements) {
    if (!d.visible) continue;
    const l = d.fontWeight === "bold" ? "700" : d.fontWeight === "semibold" ? "600" : d.fontWeight === "medium" ? "500" : "400";
    r.font = `${l} ${d.fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif`, r.fillStyle = d.color, r.textAlign = d.align, r.textBaseline = "top", r.fillText(d.text, d.x, d.y, 760);
  }
  return r.fillStyle = t.preset === "tech_dark" || t.preset === "brand_gradient" ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.05)", r.fillRect(0, 488, t.width, 52), r.font = '500 14px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif', r.fillStyle = t.preset === "tech_dark" || t.preset === "brand_gradient" ? "#cbd5e1" : "#475569", r.textAlign = "left", r.textBaseline = "middle", r.fillText(t.complianceFootnote, 56, 514, 790), e.toDataURL("image/png");
}
function Bo({
  active: t = !0,
  targetType: e,
  initialCanvas: r,
  seedInfo: n,
  canSave: o = !0,
  readOnlyNotice: s,
  adapter: d,
  isOffline: l,
  signatureText: f,
  autoAppendSignature: u,
  onSaveCanvas: h,
  onClose: b
}) {
  const m = Do(_a), C = d ?? (m == null ? void 0 : m.adapter), p = l ?? (m == null ? void 0 : m.controlPlaneHealth.status) === "offline", [v, k] = w(
    () => r ? structuredClone(r) : Jn("minimal_white", n)
  ), [T, $] = w(f ?? ""), [M, j] = w(u ?? !0), _ = f !== void 0, [S, A] = w("el_name"), [D, G] = w(!0), [Y, se] = w(""), [B, de] = w(!1), [q, L] = w(null), [xe, oe] = w([]), [Z, ce] = w(null), [ee, He] = w(!1), [Re, Ie] = w(null), Oe = Ur(null), Ge = Ur(null);
  rt(() => {
    var H;
    if (!t) return;
    const E = r ? structuredClone(r) : Jn("minimal_white", n);
    k(E), A(((H = E.elements[0]) == null ? void 0 : H.id) || "el_name"), ce(null), Ie(null), f !== void 0 && $(f), u !== void 0 && j(u);
  }, [t, r, n.displayName, n.orgName, f, u]);
  const R = Le(
    () => v.elements.find((E) => E.id === S) ?? v.elements[0] ?? null,
    [v.elements, S]
  ), ue = (E) => {
    R && k((H) => ({
      ...H,
      elements: H.elements.map(
        (ke) => ke.id === R.id ? { ...ke, ...E } : ke
      )
    }));
  }, ye = (E) => {
    var ke;
    const H = Jn(E, {
      ...n,
      logoUrl: v.logoUrl
    });
    k(H), A(((ke = H.elements[0]) == null ? void 0 : ke.id) || "el_name"), ce(null);
  }, be = async () => {
    var E;
    if (!(p || B || !C)) {
      if (!Y.trim()) {
        Ie("请先用一句话描述希望生成的名片风格或行业气质");
        return;
      }
      Ie(null), de(!0);
      try {
        const H = await C.generateBusinessCardsWithAi({
          prompt: Y.trim(),
          targetType: e,
          orgName: n.orgName,
          displayName: n.displayName,
          roleTitle: n.roleTitle,
          mailbox: n.mailbox,
          verifyPhone: n.verifyPhone,
          website: n.website,
          boundarySummary: n.boundarySummary,
          logoUrl: v.logoUrl
        });
        L(H.engineSource), oe(H.candidates), H.candidates[0] && (k(structuredClone(H.candidates[0].canvas)), A(((E = H.candidates[0].canvas.elements[0]) == null ? void 0 : E.id) || "el_name")), ce(null);
      } catch (H) {
        Ie(H instanceof Error ? H.message : "AI 生成 3 套真名片失败");
      } finally {
        de(!1);
      }
    }
  }, K = (E) => {
    var Xe;
    const H = (Xe = E.target.files) == null ? void 0 : Xe[0];
    if (!H) return;
    if (!/^image\/(png|jpeg|webp)$/.test(H.type)) {
      Ie("Logo 仅支持 PNG、JPEG 或 WebP 格式图片");
      return;
    }
    if (H.size > Mb) {
      Ie("Logo 体积不能超过 512KB");
      return;
    }
    const ke = new FileReader();
    ke.onload = () => {
      typeof ke.result == "string" && k((Ye) => ({ ...Ye, logoUrl: ke.result }));
    }, ke.readAsDataURL(H);
  }, ze = (E, H) => {
    var ke, Xe;
    E.stopPropagation(), A(H.id), Ge.current = {
      elId: H.id,
      startClientX: E.clientX,
      startClientY: E.clientY,
      origX: H.x,
      origY: H.y
    }, (Xe = (ke = E.currentTarget).setPointerCapture) == null || Xe.call(ke, E.pointerId);
  }, $e = (E) => {
    const H = Ge.current, ke = Oe.current;
    if (!H || !ke) return;
    const Xe = ke.getBoundingClientRect();
    if (Xe.width <= 0 || Xe.height <= 0) return;
    const Ye = (E.clientX - H.startClientX) / Xe.width * v.width, et = (E.clientY - H.startClientY) / Xe.height * v.height;
    let ft = Math.max(0, Math.min(v.width - 40, H.origX + Ye)), I = Math.max(0, Math.min(v.height - 60, H.origY + et));
    D && (ft = Math.round(ft / 8) * 8, I = Math.round(I / 8) * 8), k((U) => ({
      ...U,
      elements: U.elements.map(
        (te) => te.id === H.elId ? { ...te, x: Math.round(ft), y: Math.round(I) } : te
      )
    }));
  }, We = () => {
    Ge.current = null;
  }, lt = async (E) => {
    Ie(null);
    try {
      const H = await Bb(v);
      if (ce(H), E) {
        const ke = document.createElement("a");
        ke.href = H, ke.download = `${n.displayName || "torchlink-card"}-1080x648.png`, ke.click();
      }
    } catch (H) {
      Ie(H instanceof Error ? H.message : "导出高清 PNG 名片失败");
    }
  }, Ae = async () => {
    if (!(p || ee || !o)) {
      He(!0), Ie(null);
      try {
        await h(
          v,
          _ ? { signatureText: T, autoAppendSignature: M } : void 0
        ), b == null || b();
      } catch (E) {
        Ie(E instanceof Error ? E.message : "保存默认名片失败");
      } finally {
        He(!1);
      }
    }
  }, we = v.backgroundGradientEnd ? {
    backgroundImage: `linear-gradient(135deg, ${v.backgroundColor}, ${v.backgroundGradientEnd})`
  } : { backgroundColor: v.backgroundColor };
  return /* @__PURE__ */ i("div", { className: "grid grid-cols-1 lg:grid-cols-[380px_1fr] flex-1 min-h-0 overflow-hidden divide-y lg:divide-y-0 lg:divide-x divide-[var(--border)] bg-[var(--background)] text-[var(--foreground)]", children: [
    /* @__PURE__ */ i("div", { className: "p-4 space-y-3.5 overflow-y-auto min-h-0 text-xs bg-[var(--sidebar)]", children: [
      /* @__PURE__ */ i(
        "div",
        {
          "data-testid": "card-ai-section",
          className: "rounded-xl bg-[var(--dialog)] p-3 space-y-2",
          children: [
            /* @__PURE__ */ i("div", { className: "flex items-center justify-between gap-2", children: [
              /* @__PURE__ */ i("span", { className: "inline-flex items-center gap-1.5 font-bold text-[var(--foreground)]", children: [
                /* @__PURE__ */ a(Io, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
                "AI 生成 3 套真名片"
              ] }),
              q && /* @__PURE__ */ a(
                "span",
                {
                  "data-testid": "ai-card-engine-source",
                  className: "rounded-full bg-[var(--muted)] px-2 py-0.5 text-[10.5px] text-[var(--muted-foreground)]",
                  children: q === "llm" ? "大模型生成" : "内置设计引擎"
                }
              )
            ] }),
            /* @__PURE__ */ i("div", { className: "flex gap-1.5", children: [
              /* @__PURE__ */ a(
                "input",
                {
                  type: "text",
                  "aria-label": "AI 名片风格提示词",
                  value: Y,
                  onChange: (E) => se(E.target.value),
                  placeholder: "如：高端新能源暗黑科技风格，突出火焰品牌色",
                  className: "flex-1 min-w-0 rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                }
              ),
              /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  disabled: p || B,
                  onClick: () => void be(),
                  className: "whitespace-nowrap shrink-0 rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50",
                  children: B ? "生成中..." : "生成 3 套"
                }
              )
            ] }),
            xe.length > 0 && /* @__PURE__ */ a("div", { className: "grid grid-cols-3 gap-1.5 pt-1", "data-testid": "ai-card-candidates", children: xe.map((E) => /* @__PURE__ */ i(
              "button",
              {
                type: "button",
                onClick: () => {
                  var H;
                  k(structuredClone(E.canvas)), A(((H = E.canvas.elements[0]) == null ? void 0 : H.id) || "el_name"), ce(null);
                },
                className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-2 text-left hover:border-[var(--ring)]",
                children: [
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: "h-8 w-full rounded mb-1 border border-[var(--border)]",
                      style: {
                        background: E.canvas.backgroundGradientEnd ? `linear-gradient(135deg, ${E.canvas.backgroundColor}, ${E.canvas.backgroundGradientEnd})` : E.canvas.backgroundColor
                      }
                    }
                  ),
                  /* @__PURE__ */ a("div", { className: "font-bold text-[11px] text-[var(--foreground)] truncate", children: E.title }),
                  /* @__PURE__ */ a("div", { className: "text-[10px] text-[var(--muted-foreground)] truncate", children: E.styleTag })
                ]
              },
              E.id
            )) })
          ]
        }
      ),
      Re && /* @__PURE__ */ a(
        "div",
        {
          role: "alert",
          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
          children: Re
        }
      ),
      /* @__PURE__ */ i("div", { className: "space-y-2", children: [
        /* @__PURE__ */ a("div", { className: "font-bold text-[var(--muted-foreground)]", children: "快速风格预设" }),
        /* @__PURE__ */ a("div", { className: "grid grid-cols-2 gap-1.5", children: [
          { id: "minimal_white", label: "极简白瓷" },
          { id: "tech_dark", label: "深空科技" },
          { id: "brand_gradient", label: "品牌渐变" },
          { id: "classic_split", label: "经典双栏" }
        ].map((E) => /* @__PURE__ */ a(
          "button",
          {
            type: "button",
            onClick: () => ye(E.id),
            className: `rounded-[10px] border px-2.5 py-1.5 font-semibold whitespace-nowrap shrink-0 ${v.preset === E.id ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" : "bg-[var(--card)] text-[var(--foreground)] border-[var(--input)] hover:bg-[var(--muted)]"}`,
            children: E.label
          },
          E.id
        )) }),
        /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-2 pt-1", children: [
          /* @__PURE__ */ i("label", { className: "inline-flex items-center gap-1 cursor-pointer rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0", children: [
            /* @__PURE__ */ a(vl, { className: "w-3 h-3 shrink-0" }),
            "上传 Logo",
            /* @__PURE__ */ a(
              "input",
              {
                type: "file",
                accept: "image/png,image/jpeg,image/webp",
                onChange: K,
                className: "sr-only"
              }
            )
          ] }),
          /* @__PURE__ */ i("label", { className: "inline-flex items-center gap-1.5 text-[var(--foreground)] cursor-pointer", children: [
            /* @__PURE__ */ a(
              "input",
              {
                type: "checkbox",
                checked: v.showQrCode,
                onChange: (E) => k((H) => ({ ...H, showQrCode: E.target.checked })),
                className: "shrink-0"
              }
            ),
            "显示核验二维码"
          ] }),
          /* @__PURE__ */ i(
            "button",
            {
              type: "button",
              onClick: () => G((E) => !E),
              className: `inline-flex items-center gap-1 rounded-[10px] border px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 ${D ? "border-[var(--jade-border)] bg-[var(--jade-bg)] text-[var(--jade-fg)]" : "border-[var(--input)] bg-[var(--card)] text-[var(--muted-foreground)]"}`,
              children: [
                /* @__PURE__ */ a(Pp, { className: "w-3 h-3 shrink-0" }),
                "网格对齐"
              ]
            }
          ),
          /* @__PURE__ */ i(
            "button",
            {
              type: "button",
              onClick: () => ye(v.preset),
              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(dh, { className: "w-3 h-3 shrink-0" }),
                "一键重置排版"
              ]
            }
          )
        ] })
      ] }),
      _ && /* @__PURE__ */ i("div", { className: "rounded-xl bg-[var(--dialog)] p-3 space-y-2", children: [
        /* @__PURE__ */ i("div", { className: "flex items-center justify-between gap-2", children: [
          /* @__PURE__ */ a("span", { className: "font-bold text-[var(--foreground)]", children: "对外邮件签名档" }),
          /* @__PURE__ */ i("label", { className: "inline-flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)] cursor-pointer", children: [
            /* @__PURE__ */ a(
              "input",
              {
                type: "checkbox",
                checked: M,
                onChange: (E) => j(E.target.checked)
              }
            ),
            "发信自动附带"
          ] })
        ] }),
        /* @__PURE__ */ a(
          "textarea",
          {
            "aria-label": "对外邮件签名档",
            rows: 4,
            value: T,
            onChange: (E) => $(E.target.value),
            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
          }
        )
      ] }),
      R && /* @__PURE__ */ i("div", { className: "rounded-xl bg-[var(--dialog)] p-3 space-y-2.5", children: [
        /* @__PURE__ */ i("div", { className: "flex items-center justify-between gap-2", children: [
          /* @__PURE__ */ i("span", { className: "font-bold text-[var(--foreground)] truncate", children: [
            "选中图层微调（",
            jb[R.kind],
            "）"
          ] }),
          /* @__PURE__ */ a(
            "button",
            {
              type: "button",
              onClick: () => ue({ visible: !R.visible }),
              className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-0.5 text-[11px] text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: R.visible ? /* @__PURE__ */ i(Zt, { children: [
                /* @__PURE__ */ a(Ra, { className: "w-3 h-3 shrink-0" }),
                " 显示中"
              ] }) : /* @__PURE__ */ i(Zt, { children: [
                /* @__PURE__ */ a(cl, { className: "w-3 h-3 shrink-0" }),
                " 已隐藏"
              ] })
            }
          )
        ] }),
        /* @__PURE__ */ a(
          "input",
          {
            type: "text",
            "aria-label": "图层文本内容",
            value: R.text,
            onChange: (E) => ue({ text: E.target.value }),
            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
          }
        ),
        /* @__PURE__ */ i("div", { className: "grid grid-cols-3 gap-2", children: [
          /* @__PURE__ */ i("label", { className: "block", children: [
            /* @__PURE__ */ a("span", { className: "text-[10.5px] text-[var(--muted-foreground)]", children: "字号" }),
            /* @__PURE__ */ a(
              "input",
              {
                type: "number",
                min: 10,
                max: 64,
                value: R.fontSize,
                onChange: (E) => ue({
                  fontSize: Math.max(10, Math.min(64, Number(E.target.value) || 16))
                }),
                className: "w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
              }
            )
          ] }),
          /* @__PURE__ */ i("label", { className: "block", children: [
            /* @__PURE__ */ a("span", { className: "text-[10.5px] text-[var(--muted-foreground)]", children: "颜色" }),
            /* @__PURE__ */ a(
              "input",
              {
                type: "color",
                value: R.color,
                onChange: (E) => ue({ color: E.target.value }),
                className: "h-7 w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)]"
              }
            )
          ] }),
          /* @__PURE__ */ i("div", { children: [
            /* @__PURE__ */ a("span", { className: "text-[10.5px] text-[var(--muted-foreground)] block", children: "对齐" }),
            /* @__PURE__ */ a("div", { className: "flex gap-1 mt-0.5", children: ["left", "center", "right"].map((E) => /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": Vs[E],
                title: Vs[E],
                onClick: () => ue({ align: E }),
                className: `rounded-[8px] border p-1 whitespace-nowrap shrink-0 ${R.align === E ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" : "bg-[var(--background)] text-[var(--muted-foreground)] border-[var(--input)] hover:bg-[var(--muted)]"}`,
                children: E === "left" ? /* @__PURE__ */ a(Hm, { className: "w-3 h-3 shrink-0" }) : E === "center" ? /* @__PURE__ */ a(Um, { className: "w-3 h-3 shrink-0" }) : /* @__PURE__ */ a(qm, { className: "w-3 h-3 shrink-0" })
              },
              E
            )) })
          ] })
        ] }),
        /* @__PURE__ */ i("div", { className: "flex items-center justify-between text-[11px] text-[var(--muted-foreground)]", children: [
          /* @__PURE__ */ i("span", { className: "tabular-nums", children: [
            "坐标：X=",
            Math.round(R.x),
            ", Y=",
            Math.round(R.y)
          ] }),
          /* @__PURE__ */ i("div", { className: "flex gap-1 shrink-0", children: [
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "向左微调",
                onClick: () => ue({ x: Math.max(0, R.x - 8) }),
                className: "rounded border border-[var(--input)] bg-[var(--background)] px-1.5 py-0.5 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                children: "←"
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "向上微调",
                onClick: () => ue({ y: Math.max(0, R.y - 8) }),
                className: "rounded border border-[var(--input)] bg-[var(--background)] px-1.5 py-0.5 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                children: "↑"
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "向下微调",
                onClick: () => ue({ y: Math.min(480, R.y + 8) }),
                className: "rounded border border-[var(--input)] bg-[var(--background)] px-1.5 py-0.5 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                children: "↓"
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "向右微调",
                onClick: () => ue({ x: Math.min(860, R.x + 8) }),
                className: "rounded border border-[var(--input)] bg-[var(--background)] px-1.5 py-0.5 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                children: "→"
              }
            )
          ] })
        ] })
      ] })
    ] }),
    /* @__PURE__ */ i("div", { className: "p-5 bg-[var(--muted)] flex flex-col gap-4 overflow-y-auto min-h-0", children: [
      /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center justify-between gap-2 text-xs", children: [
        /* @__PURE__ */ a("span", { className: "font-bold text-[var(--foreground)]", children: "实时名片画布（90×54mm · 点击选中元素并可直接拖拽微调位置）" }),
        /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
          /* @__PURE__ */ i(
            "button",
            {
              type: "button",
              onClick: () => void lt(!1),
              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a($p, { className: "w-3.5 h-3.5 shrink-0" }),
                "实时图片预览"
              ]
            }
          ),
          /* @__PURE__ */ i(
            "button",
            {
              type: "button",
              onClick: () => void lt(!0),
              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-3 py-1.5 font-semibold text-[var(--jade-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Ao, { className: "w-3.5 h-3.5 shrink-0" }),
                "下载高清 PNG 名片（1080×648）"
              ]
            }
          )
        ] })
      ] }),
      /* @__PURE__ */ a("div", { className: "flex justify-center", children: /* @__PURE__ */ i(
        "div",
        {
          ref: Oe,
          "data-testid": "business-card-stage",
          onPointerMove: $e,
          onPointerUp: We,
          onPointerLeave: We,
          style: we,
          className: "relative w-full max-w-[600px] aspect-[900/540] rounded-2xl shadow-xl border border-slate-300 overflow-hidden select-none",
          children: [
            v.preset === "classic_split" && /* @__PURE__ */ a(
              "div",
              {
                className: "absolute inset-y-0 left-0",
                style: { width: "32.2%", backgroundColor: v.accentColor }
              }
            ),
            /* @__PURE__ */ a(
              "div",
              {
                className: "absolute top-0 inset-x-0 h-[1.8%]",
                style: {
                  backgroundColor: v.accentBarColor || v.accentColor
                }
              }
            ),
            Fl(v.logoUrl) ? /* @__PURE__ */ a(
              "img",
              {
                src: v.logoUrl,
                alt: "品牌 Logo",
                draggable: !1,
                style: {
                  left: `${v.logoX / v.width * 100}%`,
                  top: `${v.logoY / v.height * 100}%`,
                  width: `${v.logoSize / v.width * 100}%`,
                  height: `${v.logoSize / v.height * 100}%`
                },
                className: "absolute object-contain rounded-lg pointer-events-none"
              }
            ) : /* @__PURE__ */ a(
              "div",
              {
                "aria-hidden": "true",
                style: {
                  left: `${v.logoX / v.width * 100}%`,
                  top: `${v.logoY / v.height * 100}%`,
                  width: `${v.logoSize / v.width * 100}%`,
                  height: `${v.logoSize / v.height * 100}%`,
                  backgroundColor: v.accentColor,
                  color: "#ffffff"
                },
                className: "absolute rounded-lg flex items-center justify-center font-bold text-sm shadow-sm pointer-events-none select-none",
                children: Ul(v, n.orgName)
              }
            ),
            v.elements.filter((E) => E.visible).map((E) => {
              const H = E.id === (R == null ? void 0 : R.id);
              return /* @__PURE__ */ a(
                "div",
                {
                  role: "button",
                  tabIndex: 0,
                  onPointerDown: (ke) => ze(ke, E),
                  onClick: (ke) => {
                    ke.stopPropagation(), A(E.id);
                  },
                  style: {
                    left: `${E.x / v.width * 100}%`,
                    top: `${E.y / v.height * 100}%`,
                    color: E.color,
                    fontSize: `${Math.max(10, Math.round(E.fontSize * 0.66))}px`,
                    fontWeight: E.fontWeight === "bold" ? 700 : E.fontWeight === "semibold" ? 600 : E.fontWeight === "medium" ? 500 : 400,
                    textAlign: E.align
                  },
                  className: `absolute max-w-[78%] cursor-move rounded px-1 py-0.5 leading-snug transition ${H ? "ring-2 ring-orange-400 bg-orange-400/10" : "hover:ring-1 hover:ring-blue-300"}`,
                  children: E.text
                },
                E.id
              );
            }),
            v.showQrCode && /* @__PURE__ */ i("div", { className: "absolute right-[4%] bottom-[11%] flex flex-col items-end gap-1 pointer-events-none", children: [
              /* @__PURE__ */ a(
                "div",
                {
                  "aria-label": "名片核验二维码",
                  className: "w-[72px] aspect-square rounded-lg bg-white p-1 border border-slate-200 shadow-sm grid grid-cols-4 gap-0.5",
                  children: Array.from({ length: 16 }).map((E, H) => /* @__PURE__ */ a(
                    "span",
                    {
                      className: H % 3 === 0 || H === 1 || H === 4 || H === 14 ? "bg-slate-900 rounded-[1px]" : "bg-slate-100 rounded-[1px]"
                    },
                    H
                  ))
                }
              ),
              /* @__PURE__ */ a(
                "span",
                {
                  className: `text-[9px] px-1.5 py-0.5 rounded ${v.preset === "tech_dark" || v.preset === "brand_gradient" ? "bg-slate-900/60 text-slate-200" : "bg-white/90 text-slate-600 border border-slate-200/80"}`,
                  children: "名片二维码预览位 · 指向企业公开自述页"
                }
              )
            ] }),
            /* @__PURE__ */ a(
              "div",
              {
                className: `absolute bottom-0 inset-x-0 px-6 py-2 text-[10px] truncate ${v.preset === "tech_dark" || v.preset === "brand_gradient" ? "bg-white/10 text-slate-200" : "bg-slate-900/5 text-slate-600"}`,
                children: v.complianceFootnote
              }
            )
          ]
        }
      ) }),
      Z && /* @__PURE__ */ i("div", { className: "rounded-[14px] border border-[var(--success-border)] bg-[var(--card)] p-3 space-y-2", children: [
        /* @__PURE__ */ i("div", { className: "flex items-center justify-between text-xs gap-2", children: [
          /* @__PURE__ */ a("span", { className: "font-bold text-[var(--success-fg)]", children: "已生成 2x 高清 PNG 图片预览（1080×648）" }),
          /* @__PURE__ */ a(
            "a",
            {
              href: Z,
              download: `${n.displayName || "torchlink-card"}-1080x648.png`,
              className: "font-semibold text-[var(--link)] hover:underline whitespace-nowrap shrink-0",
              children: "保存图片到本地"
            }
          )
        ] }),
        /* @__PURE__ */ a(
          "img",
          {
            src: Z,
            alt: "高清 PNG 名片预览",
            "data-testid": "business-card-png-preview",
            className: "w-full max-w-[420px] mx-auto rounded-[10px] border border-[var(--border)] shadow-sm"
          }
        )
      ] }),
      /* @__PURE__ */ i("div", { className: "mt-auto flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border)]", children: [
        !o && s ? /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--muted-foreground)]", children: s }) : /* @__PURE__ */ a("span", {}),
        /* @__PURE__ */ i("div", { className: "flex items-center gap-2 shrink-0", children: [
          b && /* @__PURE__ */ a(
            "button",
            {
              type: "button",
              onClick: b,
              className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: "关闭"
            }
          ),
          o && /* @__PURE__ */ a(
            "button",
            {
              type: "button",
              disabled: p || ee,
              onClick: () => void Ae(),
              className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
              children: ee ? "保存中..." : "保存为默认名片"
            }
          )
        ] })
      ] })
    ] })
  ] });
}
function Db({
  open: t,
  onOpenChange: e,
  targetType: r,
  initialCanvas: n,
  seedInfo: o,
  canSave: s = !0,
  readOnlyNotice: d,
  adapter: l,
  isOffline: f,
  theme: u,
  hostTokensInherited: h,
  portalContainer: b,
  signatureText: m,
  autoAppendSignature: C,
  onSaveCanvas: p
}) {
  const v = Do(_a), k = u ?? (v == null ? void 0 : v.resolvedTheme) ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), T = h ?? (v == null ? void 0 : v.hostTokensInherited) ?? !1;
  return /* @__PURE__ */ a(Gt, { open: t, onOpenChange: e, children: /* @__PURE__ */ a(Xt, { container: b ?? void 0, children: /* @__PURE__ */ i(
    "div",
    {
      className: "torchlink-mount-root",
      "data-torchling-theme": "v3",
      "data-theme": k,
      "data-host-tokens": T ? "inherited" : "fallback",
      children: [
        /* @__PURE__ */ a(
          Yt,
          {
            className: "fixed inset-0 z-[100] bg-[var(--overlay)] backdrop-blur-[1px]",
            style: { position: "fixed", inset: 0, zIndex: 100 }
          }
        ),
        /* @__PURE__ */ a(
          "div",
          {
            "data-testid": "torchlink-dialog-stage",
            className: "fixed inset-0 z-[110] flex items-center justify-center p-4 pointer-events-none",
            style: {
              position: "fixed",
              inset: 0,
              zIndex: 110,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "16px",
              pointerEvents: "none"
            },
            children: /* @__PURE__ */ i(
              Kt,
              {
                "aria-describedby": void 0,
                className: "relative pointer-events-auto w-[96vw] max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                style: { position: "relative", pointerEvents: "auto" },
                children: [
                  /* @__PURE__ */ i("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5 shrink-0", children: [
                    /* @__PURE__ */ a(Jt, { className: "text-sm font-bold text-[var(--foreground)]", children: r === "enterprise" ? "企业真名片视觉工作室（90×54mm · AI 生成 + 画布微调）" : "Bot 电子真名片视觉工作室（90×54mm · AI 生成 + 画布微调）" }),
                    /* @__PURE__ */ a(At, { asChild: !0, children: /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        "aria-label": "关闭名片工作室",
                        className: "rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                        children: /* @__PURE__ */ a(Tt, { className: "w-4 h-4 shrink-0" })
                      }
                    ) })
                  ] }),
                  /* @__PURE__ */ a(
                    Bo,
                    {
                      active: t,
                      targetType: r,
                      initialCanvas: n,
                      seedInfo: o,
                      canSave: s,
                      readOnlyNotice: d,
                      adapter: l,
                      isOffline: f,
                      signatureText: m,
                      autoAppendSignature: C,
                      onSaveCanvas: p,
                      onClose: () => e(!1)
                    }
                  )
                ]
              }
            )
          }
        )
      ]
    }
  ) }) });
}
function Hs(t) {
  switch (t) {
    case "bound":
      return {
        text: "已绑定炬灵",
        cls: "bg-[var(--jade-bg)] text-[var(--jade-fg)] border-[var(--jade-border)]"
      };
    case "token_issued":
      return {
        text: "已签发一次性绑定凭证",
        cls: "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]"
      };
    case "revoked":
      return {
        text: "绑定凭证已吊销",
        cls: "bg-[var(--muted)] text-[var(--muted-foreground)] border-[var(--border)]"
      };
    default:
      return {
        text: "尚未绑定炬灵",
        cls: "bg-[var(--muted)] text-[var(--muted-foreground)] border-[var(--border)]"
      };
  }
}
function Ws() {
  return `bot-${Math.random().toString(36).replace(/[^a-z0-9]/g, "").slice(0, 4).padEnd(4, "0")}`;
}
function Yn(t) {
  switch (t) {
    case "active":
      return {
        text: "运行中",
        cls: "bg-[var(--jade-bg)] text-[var(--jade-fg)] border-[var(--jade-border)]"
      };
    case "pending_approval":
      return {
        text: "待批准（不可代发）",
        cls: "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)]"
      };
    case "revoking":
      return {
        text: "停用核对中",
        cls: "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)]"
      };
    case "revoked":
      return {
        text: "已停用",
        cls: "bg-[var(--muted)] text-[var(--muted-foreground)] border-[var(--border)]"
      };
  }
}
function Lb({ refreshSignal: t = 0 }) {
  var hi, vi, bi, gi, xi, yi, wi, ki, Ni, Ci, _i, Si, Ti, Ei, Pi, Ai;
  const {
    adapter: e,
    session: r,
    controlPlaneHealth: n,
    navigationParams: o,
    resolvedTheme: s,
    hostTokensInherited: d
  } = mn(), l = s ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), f = d ?? !1, u = n.status === "offline", [h, b] = w([]), [m, C] = w(null), [p, v] = w(null), [k, T] = w(
    null
  ), [$, M] = w(!1), [j, _] = w(!1), [S, A] = w(!1), [D, G] = w(
    "visual"
  ), [Y, se] = w(!1), [B, de] = w("visual"), [q, L] = w(
    null
  ), [xe, oe] = w(null), [Z, ce] = w(!1), [ee, He] = w(null), [Re, Ie] = w(!1), [Oe, Ge] = w(!1), [R, ue] = w(null), [ye, be] = w(""), [K, ze] = w(""), [$e, We] = w(""), [lt, Ae] = w(null), [we, E] = w(""), [H, ke] = w(""), [Xe, Ye] = w(""), [et, ft] = w(""), [I, U] = w(""), [te, le] = w(""), [qe, ge] = w(""), [Je, nt] = w(""), [at, ot] = w(null), [it, Ot] = w(null), [pt, Se] = w(!1), [Me, Wt] = w(""), [V, $t] = w("采购协助岗"), [Mt, wt] = w(Ws), [er, Pt] = w(
    `一般商务询价草拟
单家隔离技术澄清与会期协调`
  ), [P, fe] = w(
    `严禁单方作出采购承诺或签署合同
严禁外传内部底价或未公开商业条款`
  ), [pe, ne] = w(""), [st, Ke] = w(null), [tt, Ct] = w(null), [y, Q] = w(!1), [Te, Ve] = w(""), [Ze, ht] = w(""), [tr, kt] = w(""), [_t, Fn] = w(""), [Xr, gn] = w(""), [Yr, O] = w(!0), [W, ae] = w(null), [he, De] = w(!1), [Ne, je] = w(null), [vt, ut] = w(!1), [Bt, Tr] = w("none"), [Dt, mr] = w(
    `${_n(r.name, r.userId)}（人工值班接管）`
  ), St = yt(async () => {
    const [N, Ee] = await Promise.all([
      e.listBots(),
      e.getEnterpriseProfile().catch(() => null)
    ]);
    b(N), Ee && v(Ee), C((Qe) => {
      var Br;
      return o != null && o.botId && N.some((Qr) => Qr.id === o.botId) ? o.botId : Qe && N.some((Qr) => Qr.id === Qe) ? Qe : ((Br = N[0]) == null ? void 0 : Br.id) ?? null;
    });
  }, [e, o == null ? void 0 : o.botId]), Lt = yt(() => {
    He(null), Ge(!1), ue(null);
  }, []);
  rt(() => {
    Lt(), St();
  }, [St, t, Lt]);
  const x = Le(
    () => h.find((N) => N.id === m) ?? null,
    [h, m]
  );
  rt(() => {
    $ || Lt();
  }, [$, Lt]), rt(() => {
    (!x || x.status !== "active") && Lt();
  }, [x == null ? void 0 : x.id, x == null ? void 0 : x.status, Lt]), rt(() => {
    var N, Ee, Qe, Br, Qr, Ri;
    Lt(), x && (be(x.nationalAicSlot.code || ""), ze(x.nationalAicSlot.arspIssuer || ""), We(x.nationalAicSlot.arspCredentialRef || ""), Ae(null), L(null), oe(null), Ve(((N = x.businessCard) == null ? void 0 : N.displayName) || x.name), ht(((Ee = x.businessCard) == null ? void 0 : Ee.roleTitle) || x.role), kt(
      ((Qe = x.businessCard) == null ? void 0 : Qe.boundarySummary) || (p == null ? void 0 : p.defaultBotBoundaryNote) || "仅限日常商务询价与日程协调，无权单方作出采购承诺或签署合同"
    ), Fn(
      ((Br = x.businessCard) == null ? void 0 : Br.verifyPhone) || (p == null ? void 0 : p.independentVerifyPhone) || "021-5500-9000"
    ), gn(((Qr = x.businessCard) == null ? void 0 : Qr.signatureText) || ""), O(((Ri = x.businessCard) == null ? void 0 : Ri.autoAppendSignature) ?? !0), ae(null));
  }, [x == null ? void 0 : x.id, (hi = x == null ? void 0 : x.businessCard) == null ? void 0 : hi.signatureText, p == null ? void 0 : p.independentVerifyPhone]);
  const zt = yt(
    async (N) => {
      const Ee = await e.getBotPublicCardPreview(N);
      je(Ee);
    },
    [e]
  );
  rt(() => {
    Y && B === "e2_preview" && x && zt(x.id);
  }, [Y, B, x, he, zt]);
  const Kr = yt(async () => {
    try {
      const N = await e.getPublicEnterpriseCardPreview();
      Ot(N);
    } catch (N) {
      T({
        tone: "error",
        text: N instanceof Error ? N.message : "加载外部公开自述页失败"
      });
    }
  }, [e]);
  rt(() => {
    S && D === "public_preview" && Kr();
  }, [S, D, Kr]);
  const Un = () => {
    Wt(""), $t("采购协助岗"), wt(Ws()), Pt(`一般商务询价草拟
单家隔离技术澄清与会期协调`), fe(`严禁单方作出采购承诺或签署合同
严禁外传内部底价或未公开商业条款`), ne(""), Ke(null), Se(!0);
  }, xn = (N = "visual") => {
    p && (E(p.orgName), ke(p.legalEntityName), Ye(p.botSubdomain), ft(p.officialWebsite), U(p.independentVerifyPhone), le(p.verifyPhoneSource), ge(p.publicStatement), nt(p.defaultBotBoundaryNote), ot(null), G(N), A(!0), Kr());
  }, Jr = (N = "visual") => {
    x && (ae(null), De(!1), de(N), se(!0), zt(x.id));
  }, Hl = async () => {
    if (!u) {
      ot(null);
      try {
        const N = await e.updateEnterpriseProfile({
          orgName: we,
          legalEntityName: H,
          botSubdomain: Xe.trim().toLowerCase() || void 0,
          officialWebsite: et,
          independentVerifyPhone: I,
          verifyPhoneSource: te,
          publicStatement: qe,
          defaultBotBoundaryNote: Je,
          cardDesign: p == null ? void 0 : p.cardDesign
        });
        v(N), A(!1), T({ tone: "info", text: "企业对外身份介绍（公司总名片）已更新。" });
      } catch (N) {
        ot(N instanceof Error ? N.message : "更新企业名片失败");
      }
    }
  }, Wl = async (N) => {
    if (!p) return;
    const Ee = await e.updateEnterpriseProfile({
      orgName: p.orgName,
      legalEntityName: p.legalEntityName,
      botSubdomain: p.botSubdomain,
      officialWebsite: p.officialWebsite,
      independentVerifyPhone: p.independentVerifyPhone,
      verifyPhoneSource: p.verifyPhoneSource,
      publicStatement: p.publicStatement,
      defaultBotBoundaryNote: p.defaultBotBoundaryNote,
      cardDesign: N
    });
    v(Ee), T({ tone: "info", text: "已保存企业默认真名片画布设计。" });
  }, ql = async (N) => {
    var Ee;
    x && (await e.updateBotBusinessCard(x.id, {
      displayName: Te || x.name,
      roleTitle: Ze || x.role,
      boundarySummary: tr || (p == null ? void 0 : p.defaultBotBoundaryNote) || "仅限日常商务询价与日程协调，无权下单或签约",
      verifyPhone: _t || (p == null ? void 0 : p.independentVerifyPhone) || "021-5500-9000",
      signatureText: Xr || ((Ee = x.businessCard) == null ? void 0 : Ee.signatureText) || `--
${x.name} | ${x.role}
${x.org} · ${x.mailbox}`,
      autoAppendSignature: Yr,
      cardDesign: N
    }), await St(), T({ tone: "info", text: `已保存「${x.name}」的默认电子真名片设计。` }));
  }, Zl = async () => {
    if (!(!x || u || Z)) {
      ce(!0), oe(null);
      try {
        await e.issueBotCertificate(x.id), await St(), T({ tone: "info", text: `已为「${x.name}」签发新的标准 X.509 加密证书。` });
      } catch (N) {
        oe(N instanceof Error ? N.message : "签发加密证书失败");
      } finally {
        ce(!1);
      }
    }
  }, Gl = async () => {
    if (!(!x || u || Re)) {
      Ie(!0), ue(null), Ge(!1);
      try {
        const N = await e.issueBotGatewayToken(x.id, {
          label: "mcp-console"
        });
        He(N), await St(), T({
          tone: "info",
          text: `已为「${x.name}」签发新的 Per-Bot MCP 凭据（${N.tokenHint}），旧凭据已自动吊销。`
        });
      } catch (N) {
        ue(N instanceof Error ? N.message : "签发 MCP 凭据失败");
      } finally {
        Ie(!1);
      }
    }
  }, Xl = async () => {
    var N;
    if (ee)
      try {
        await ((N = navigator.clipboard) == null ? void 0 : N.writeText(ee.gatewayToken)), Ge(!0);
      } catch {
        Ge(!0);
      }
  }, Yl = async () => {
    if (!(!x || Z)) {
      ce(!0), oe(null), L(null);
      try {
        const N = `tl-handshake-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`, Ee = await e.handshakeBotCertificate(x.id, N);
        L(Ee);
      } catch (N) {
        oe(N instanceof Error ? N.message : "证书密钥握手验证失败");
      } finally {
        ce(!1);
      }
    }
  }, Kl = () => {
    if (!(x != null && x.certificate)) return;
    const N = new Blob([x.certificate.certificatePem], {
      type: "application/x-pem-file"
    }), Ee = URL.createObjectURL(N), Qe = document.createElement("a");
    Qe.href = Ee, Qe.download = `${x.internalId.toLowerCase()}-cert.pem`, Qe.click(), URL.revokeObjectURL(Ee);
  }, Jl = async () => {
    if (!Me.trim() || u) return;
    Ke(null);
    const N = er.split(`
`).map((Qe) => Qe.trim()).filter(Boolean), Ee = P.split(`
`).map((Qe) => Qe.trim()).filter(Boolean);
    try {
      const Qe = await e.applyBotIdentity({
        name: Me.trim(),
        role: V.trim() || "采购协助岗",
        mailboxPrefix: Mt.trim().toLowerCase(),
        allowed: N.length > 0 ? N : ["一般商务询价草拟"],
        forbidden: Ee.length > 0 ? Ee : ["严禁承诺留货、排产或正式下单"],
        signatureText: pe.trim() || void 0
      });
      Se(!1), Wt(""), await St(), C(Qe.id), T({
        tone: "info",
        text: `已提交「${Qe.name}」申请（独立邮箱 ${Qe.mailbox}），当前状态为待批准（批准前不可代发邮件）。`
      });
    } catch (Qe) {
      Ke(Qe instanceof Error ? Qe.message : "提交 Bot 身份申请失败");
    }
  }, Ql = async (N) => {
    if (!u)
      try {
        const Ee = await e.approveBotIdentity(N.id);
        await St(), Q(!1), Ct(Ee), T({
          tone: "info",
          text: `已批准启用「${N.name}」，独立邮箱 ${Ee.provisionedMailbox} 已自动开通。`
        });
      } catch (Ee) {
        T({
          tone: "error",
          text: Ee instanceof Error ? Ee.message : "审批并自动开通邮箱失败"
        });
      }
  }, ec = async () => {
    var N;
    if (tt)
      try {
        await ((N = navigator.clipboard) == null ? void 0 : N.writeText(tt.oneTimeBindingToken)), Q(!0);
      } catch {
        Q(!0);
      }
  }, tc = async () => {
    var N;
    if (!(!x || u)) {
      ae(null);
      try {
        await e.updateBotBusinessCard(x.id, {
          displayName: Te,
          roleTitle: Ze,
          boundarySummary: tr,
          verifyPhone: _t,
          signatureText: Xr,
          autoAppendSignature: Yr,
          cardDesign: (N = x.businessCard) == null ? void 0 : N.cardDesign
        }), await St(), se(!1), T({ tone: "info", text: `已保存「${x.name}」的电子名片与签名档设置。` });
      } catch (Ee) {
        ae(Ee instanceof Error ? Ee.message : "保存电子名片失败");
      }
    }
  }, rc = async () => {
    if (!(!x || u)) {
      if (Ae(null), x.status === "revoked" || x.status === "revoking") {
        Ae("已停用或停用核对中的 Bot 禁止绑定正式国家身份编码");
        return;
      }
      try {
        await e.bindNationalAic(x.id, {
          aicCode: ye,
          arspIssuer: K,
          arspCredentialRef: $e
        }), await St(), T({ tone: "info", text: "正式国家身份编码与 ARSP 颁发凭证已登记。" });
      } catch (N) {
        Ae(N instanceof Error ? N.message : "国家身份编码校验失败");
      }
    }
  }, nc = async () => {
    if (!x || u) return;
    const N = Bt === "none" ? void 0 : Bt === "human" ? Dt.trim() || `${_n(r.name, r.userId)}（人工值班接管）` : Dt.trim() || "新接任 Bot（独立新身份）", Ee = await e.stopAndHandoverBot(x.id, {
      successorType: Bt,
      successorName: N
    });
    Lt(), ut(!1), await St();
    const Qe = Ee.revocations.filter((Br) => Sn(Br.state)).length;
    T({
      tone: Qe > 0 ? "warn" : "info",
      text: Qe > 0 ? `「${Ee.botName}」已停用生效，岗位邮箱 ${x.mailbox} 仍可人工收发；另有 ${Qe} 项外围通道待核对。` : `「${Ee.botName}」已停用生效，岗位邮箱 ${x.mailbox} 仍可人工收发。`
    });
  }, ac = async (N) => {
    u || (await e.acceptHandover(N), await St(), T({ tone: "info", text: "接任人已完成交接清单签收。" }));
  }, pi = Le(() => x != null && x.handover ? x.handover.revocations.filter((N) => Sn(N.state)).length : 0, [x == null ? void 0 : x.handover]), oc = (x == null ? void 0 : x.status) === "revoked" || (x == null ? void 0 : x.status) === "revoking";
  return /* @__PURE__ */ i("div", { className: "grid grid-cols-1 lg:grid-cols-[232px_1fr] min-h-0 h-full bg-[var(--background)] text-[var(--foreground)]", children: [
    /* @__PURE__ */ i("aside", { className: "border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] p-3.5 flex flex-col min-h-0 overflow-y-auto", children: [
      /* @__PURE__ */ i(
        "button",
        {
          type: "button",
          disabled: u,
          onClick: Un,
          className: "mb-3.5 flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[var(--primary)] px-4 text-[13.5px] font-semibold text-[var(--primary-foreground)] shadow-sm hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
          children: [
            /* @__PURE__ */ a(Rn, { className: "w-4 h-4 shrink-0" }),
            "申请新 Bot"
          ]
        }
      ),
      /* @__PURE__ */ a("div", { className: "mb-1.5 px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "名下智能体" }),
      /* @__PURE__ */ a("div", { className: "space-y-1 overflow-y-auto flex-1 min-h-0", children: h.map((N) => {
        const Ee = Yn(N.status), Qe = N.id === m;
        return /* @__PURE__ */ i(
          "button",
          {
            type: "button",
            "aria-current": Qe ? "page" : void 0,
            onClick: () => {
              C(N.id), T(null), _(!1);
            },
            className: `flex w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-2.5 text-left ${Qe ? "bg-[var(--sidebar-accent)] text-[var(--sidebar-accent-foreground)]" : "hover:bg-[var(--muted)] text-[var(--sidebar-foreground)]/85"}`,
            children: [
              /* @__PURE__ */ i("div", { className: "min-w-0", children: [
                /* @__PURE__ */ a("div", { className: "text-[13px] font-bold truncate", children: N.name }),
                /* @__PURE__ */ a("div", { className: "text-[11px] text-[var(--muted-foreground)] truncate", children: N.role })
              ] }),
              /* @__PURE__ */ a(
                "span",
                {
                  className: `shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${Ee.cls}`,
                  children: N.status === "pending_approval" ? "待批准" : N.status === "active" ? "运行中" : N.status === "revoking" ? "待核对" : "已停用"
                }
              )
            ]
          },
          N.id
        );
      }) })
    ] }),
    /* @__PURE__ */ i("div", { className: "bg-[var(--background)] flex flex-col min-w-0 min-h-0 overflow-y-auto", children: [
      /* @__PURE__ */ i("div", { className: "h-12 shrink-0 px-4 border-b border-[var(--border)] flex items-center justify-between gap-2", children: [
        /* @__PURE__ */ a("span", { className: "text-[13.5px] font-semibold text-[var(--foreground)] truncate", children: x ? `${x.name} · 身份与名片` : "我的 Bot" }),
        /* @__PURE__ */ i("span", { className: "text-xs text-[var(--muted-foreground)] tabular-nums shrink-0", children: [
          "共 ",
          h.length,
          " 个智能体"
        ] })
      ] }),
      /* @__PURE__ */ i("div", { className: "p-5 lg:p-6 space-y-4", children: [
        p && /* @__PURE__ */ a(
          "section",
          {
            "aria-label": "企业对外身份介绍",
            className: "rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-4 space-y-2.5 shadow-[var(--shadow-card)]",
            children: /* @__PURE__ */ i("div", { className: "flex flex-wrap items-start justify-between gap-3", children: [
              /* @__PURE__ */ i("div", { className: "space-y-1.5 min-w-0 flex-1", children: [
                /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-2", children: [
                  /* @__PURE__ */ a(ni, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                  /* @__PURE__ */ i("h2", { className: "text-sm font-bold text-[var(--foreground)]", children: [
                    p.orgName,
                    " · 企业对外身份介绍"
                  ] }),
                  /* @__PURE__ */ a("span", { className: "rounded-full border border-[var(--border)] bg-[var(--card)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--muted-foreground)]", children: "企业自述，未经第三方机构核验" })
                ] }),
                /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--muted-foreground)]", children: [
                  /* @__PURE__ */ i("span", { children: [
                    "Bot 独立域名：",
                    /* @__PURE__ */ a("strong", { className: "font-mono text-[var(--foreground)]", children: p.botSubdomain })
                  ] }),
                  /* @__PURE__ */ i("span", { children: [
                    "官网：",
                    /* @__PURE__ */ a("span", { className: "text-[var(--foreground)]", children: p.officialWebsite })
                  ] }),
                  /* @__PURE__ */ i("span", { className: "inline-flex items-center gap-1", children: [
                    /* @__PURE__ */ a(fl, { className: "w-3 h-3 text-[var(--faint-foreground)] shrink-0" }),
                    "独立核验电话：",
                    /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: p.independentVerifyPhone })
                  ] })
                ] }),
                /* @__PURE__ */ a("p", { className: "text-xs text-[var(--muted-foreground)] leading-relaxed", children: p.publicStatement })
              ] }),
              /* @__PURE__ */ a("div", { className: "flex items-center gap-2 shrink-0", children: /* @__PURE__ */ i(
                "button",
                {
                  type: "button",
                  onClick: () => xn("visual"),
                  className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                  children: [
                    /* @__PURE__ */ a(Tn, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
                    "企业名片"
                  ]
                }
              ) })
            ] })
          }
        ),
        x ? /* @__PURE__ */ i(Zt, { children: [
          k && /* @__PURE__ */ a(
            "div",
            {
              role: "status",
              className: `rounded-[14px] border px-4 py-2.5 text-xs ${k.tone === "error" ? "border-[var(--destructive-border)] bg-[var(--destructive-bg)] text-[var(--destructive-fg)]" : k.tone === "warn" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]"}`,
              children: k.text
            }
          ),
          /* @__PURE__ */ i(
            "section",
            {
              className: `rounded-[14px] border p-5 flex flex-wrap items-center justify-between gap-4 shadow-[var(--shadow-card)] ${x.status === "active" ? "border-[var(--jade-border)] bg-[var(--jade-bg)]" : x.status === "pending_approval" ? "border-[var(--warning-border)] bg-[var(--warning-bg)]" : "border-[var(--border)] bg-[var(--muted)]"}`,
              children: [
                /* @__PURE__ */ i("div", { className: "flex items-center gap-3.5 min-w-0", children: [
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: "flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-[var(--primary-foreground)]",
                      style: {
                        backgroundColor: x.status === "active" ? "var(--tone-jade)" : x.status === "pending_approval" ? "var(--warning)" : "var(--faint-foreground)"
                      },
                      children: /* @__PURE__ */ a(un, { className: "w-6 h-6 shrink-0" })
                    }
                  ),
                  /* @__PURE__ */ i("div", { className: "min-w-0", children: [
                    /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-2", children: [
                      /* @__PURE__ */ a("h2", { className: "text-lg font-bold text-[var(--foreground)]", children: x.name }),
                      /* @__PURE__ */ a(
                        "span",
                        {
                          className: `rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${Yn(x.status).cls}`,
                          children: Yn(x.status).text
                        }
                      )
                    ] }),
                    /* @__PURE__ */ i("div", { className: "mt-1 text-xs text-[var(--muted-foreground)]", children: [
                      x.org,
                      " · ",
                      x.role,
                      " · 岗位邮箱：",
                      /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: x.mailbox })
                    ] }),
                    /* @__PURE__ */ i("div", { className: "mt-0.5 text-xs text-[var(--faint-foreground)]", children: [
                      "授权人：",
                      x.approver,
                      " ｜ ",
                      x.since
                    ] })
                  ] })
                ] }),
                /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                  x.status === "pending_approval" && /* @__PURE__ */ a(
                    "button",
                    {
                      type: "button",
                      disabled: u,
                      onClick: () => void Ql(x),
                      className: "rounded-[10px] bg-[var(--primary)] px-3.5 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                      children: "批准并自动开通邮箱"
                    }
                  ),
                  x.status === "active" && /* @__PURE__ */ a(
                    "button",
                    {
                      type: "button",
                      disabled: u,
                      onClick: () => {
                        Tr("none"), mr(`${_n(r.name, r.userId)}（人工值班接管）`), ut(!0);
                      },
                      className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--destructive-fg)] hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
                      children: "停用并交接"
                    }
                  )
                ] })
              ]
            }
          ),
          x.handover && /* @__PURE__ */ i("section", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-5 space-y-4 shadow-[var(--shadow-card)]", children: [
            /* @__PURE__ */ i("div", { className: "space-y-2", children: [
              /* @__PURE__ */ i("div", { children: [
                /* @__PURE__ */ i("h3", { className: "text-sm font-bold text-[var(--foreground)]", children: [
                  "停用与交接状态 · ",
                  x.handover.botName
                ] }),
                /* @__PURE__ */ i("p", { className: "text-xs text-[var(--muted-foreground)] mt-0.5", children: [
                  "停用生效时间：",
                  x.handover.stoppedAt,
                  " · 岗位邮箱",
                  " ",
                  /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: x.mailbox }),
                  " ",
                  "仍可由人工正常收发"
                ] })
              ] }),
              /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-2", children: [
                x.handover.acceptanceStatus === "pending_acceptance" && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--warning-bg)] border border-[var(--warning-border)] px-3 py-1 text-xs font-semibold text-[var(--warning-fg)]", children: "等待接任人签收（尚未完成移交）" }),
                x.handover.acceptanceStatus === "not_assigned" && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--muted)] border border-[var(--border)] px-3 py-1 text-xs font-semibold text-[var(--muted-foreground)]", children: "已停用 · 暂未指定接任人" }),
                x.handover.acceptanceStatus === "accepted" && /* @__PURE__ */ i("span", { className: "inline-flex items-center gap-1 rounded-full bg-[var(--success-bg)] border border-[var(--success-border)] px-3 py-1 text-xs font-semibold text-[var(--success-fg)]", children: [
                  /* @__PURE__ */ a(Fr, { className: "w-3.5 h-3.5 shrink-0" }),
                  "接任人已签收（",
                  x.handover.acceptedAt,
                  "）"
                ] }),
                pi > 0 ? /* @__PURE__ */ i(
                  "button",
                  {
                    type: "button",
                    onClick: () => _((N) => !N),
                    className: "inline-flex items-center gap-1 rounded-full border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-1 text-xs font-semibold text-[var(--warning-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(fn, { className: "w-3.5 h-3.5 text-[var(--warning)] shrink-0" }),
                      "还有 ",
                      pi,
                      " 项待核对"
                    ]
                  }
                ) : /* @__PURE__ */ i(
                  "button",
                  {
                    type: "button",
                    onClick: () => _((N) => !N),
                    className: "inline-flex items-center gap-1 rounded-full border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-1 text-xs font-semibold text-[var(--success-fg)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(Fr, { className: "w-3.5 h-3.5 shrink-0" }),
                      "6 类通道均已确认撤销"
                    ]
                  }
                )
              ] })
            ] }),
            j && /* @__PURE__ */ i("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 space-y-2", children: [
              /* @__PURE__ */ a("div", { className: "text-xs font-bold text-[var(--foreground)]", children: "6 类撤销通道与五阶段时间戳核对详情" }),
              x.handover.revocations.map((N) => /* @__PURE__ */ i(
                "div",
                {
                  className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-3 py-2.5 text-xs space-y-1.5",
                  children: [
                    /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                      /* @__PURE__ */ i("div", { className: "min-w-0", children: [
                        /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)]", children: N.channelName }),
                        /* @__PURE__ */ a("div", { className: "text-[11px] text-[var(--muted-foreground)]", children: N.detail })
                      ] }),
                      /* @__PURE__ */ a(
                        "span",
                        {
                          className: `rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap shrink-0 ${N.state === "revoked_confirmed" ? "bg-[var(--success-bg)] text-[var(--success-fg)]" : Sn(N.state) ? "bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "bg-[var(--muted)] text-[var(--muted-foreground)]"}`,
                          children: su(N.state)
                        }
                      )
                    ] }),
                    /* @__PURE__ */ i("div", { className: "grid grid-cols-2 sm:grid-cols-5 gap-1.5 pt-1 border-t border-[var(--border)] text-[10.5px] text-[var(--muted-foreground)]", children: [
                      /* @__PURE__ */ i("div", { children: [
                        "授权终止：",
                        N.authorizationEndedAt
                      ] }),
                      /* @__PURE__ */ i("div", { children: [
                        "内部阻断：",
                        N.internalBlockedAt
                      ] }),
                      /* @__PURE__ */ i("div", { children: [
                        "提交服务商：",
                        N.submittedAt ?? "待提交"
                      ] }),
                      /* @__PURE__ */ i("div", { children: [
                        "服务商受理：",
                        N.providerAcceptedAt ?? "待受理"
                      ] }),
                      /* @__PURE__ */ i("div", { children: [
                        "服务商回执：",
                        N.providerReceiptAt ?? "待回执"
                      ] })
                    ] })
                  ]
                },
                N.channelId
              ))
            ] }),
            /* @__PURE__ */ i("div", { className: "grid grid-cols-1 md:grid-cols-3 gap-3 text-xs", children: [
              /* @__PURE__ */ i("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--background)] p-3", children: [
                /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)] mb-1.5", children: "待回复往来" }),
                /* @__PURE__ */ a("ul", { className: "space-y-1 text-[var(--muted-foreground)] list-disc pl-4", children: x.handover.pendingReplies.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
              ] }),
              /* @__PURE__ */ i("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--background)] p-3", children: [
                /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)] mb-1.5", children: "待处理草稿" }),
                /* @__PURE__ */ a("ul", { className: "space-y-1 text-[var(--muted-foreground)] list-disc pl-4", children: x.handover.pendingDrafts.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
              ] }),
              /* @__PURE__ */ i("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--background)] p-3", children: [
                /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)] mb-1.5", children: "发送结果待核" }),
                /* @__PURE__ */ a("ul", { className: "space-y-1 text-[var(--muted-foreground)] list-disc pl-4", children: x.handover.unknownSends.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
              ] })
            ] }),
            x.handover.acceptanceStatus === "pending_acceptance" && /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-2.5 text-xs text-[var(--warning-fg)]", children: [
              /* @__PURE__ */ i("span", { children: [
                "已指派接任人：",
                /* @__PURE__ */ a("strong", { children: x.handover.successorName }),
                "（等待对方确认签收）"
              ] }),
              /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  disabled: u,
                  onClick: () => void ac(x.id),
                  className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                  children: "接任人确认签收"
                }
              )
            ] }),
            /* @__PURE__ */ i("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-4 text-xs space-y-2.5", children: [
              /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                /* @__PURE__ */ i("div", { className: "inline-flex items-center gap-1.5 font-bold text-[var(--foreground)]", children: [
                  /* @__PURE__ */ a(ys, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                  "机外加密交接包元数据（在线端零私钥输入）"
                ] }),
                /* @__PURE__ */ i(
                  "a",
                  {
                    href: x.handover.packageMetadata.encryptedPackageDownloadUrl,
                    download: `${x.handover.packageMetadata.packageId}.tlpkg`,
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(Ao, { className: "w-3 h-3 shrink-0" }),
                      "下载密文交接包"
                    ]
                  }
                )
              ] }),
              /* @__PURE__ */ a("div", { children: /* @__PURE__ */ i("span", { className: "inline-block rounded-full bg-[var(--card)] border border-[var(--border)] px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]", children: [
                "加密分区：",
                x.handover.packageMetadata.encryptedSections.join(" / ")
              ] }) }),
              /* @__PURE__ */ i("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[var(--muted-foreground)]", children: [
                /* @__PURE__ */ i("div", { children: [
                  "交接包编号：",
                  x.handover.packageMetadata.packageId
                ] }),
                /* @__PURE__ */ i("div", { children: [
                  "最近完整同步时间：",
                  x.handover.packageMetadata.lastCompleteSyncAt
                ] }),
                /* @__PURE__ */ i("div", { children: [
                  "签名指纹：",
                  x.handover.packageMetadata.signatureFingerprint
                ] }),
                /* @__PURE__ */ i("div", { children: [
                  "门限策略：",
                  x.handover.packageMetadata.quorumPolicy
                ] }),
                /* @__PURE__ */ i("div", { className: "sm:col-span-2 font-mono text-[11px] break-all", children: [
                  "清单 SHA-256：",
                  x.handover.packageMetadata.manifestSha256
                ] })
              ] }),
              /* @__PURE__ */ a("div", { className: "rounded-[10px] bg-[#031817] border border-[var(--border)] px-3 py-2 font-mono text-[11px] text-[#58dca2] overflow-x-auto", children: x.handover.packageMetadata.offlineCliCommand }),
              /* @__PURE__ */ i("p", { className: "text-[11px] text-[var(--muted-foreground)]", children: [
                "安全说明：敏感记录与历史底价仅封装在离线加密包中，浏览器与服务端绝不索取私钥，请在离线终端运行",
                " ",
                /* @__PURE__ */ a("code", { children: "torchlink-handover-cli" }),
                " 并提供 2-of-3 保管人密钥分片解密核验。"
              ] })
            ] })
          ] }),
          /* @__PURE__ */ i("div", { className: "grid grid-cols-1 md:grid-cols-2 gap-3.5", children: [
            /* @__PURE__ */ i("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)]", children: [
              /* @__PURE__ */ a("h3", { className: "text-sm font-bold text-[var(--foreground)] mb-2.5", children: "允许执行的工作" }),
              /* @__PURE__ */ a("ul", { className: "list-disc pl-5 space-y-1.5 text-xs text-[var(--muted-foreground)] leading-relaxed", children: x.allowed.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
            ] }),
            /* @__PURE__ */ i("div", { className: "rounded-[14px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] p-4", children: [
              /* @__PURE__ */ a("h3", { className: "text-sm font-bold text-[var(--destructive-fg)] mb-2.5", children: "明确禁止的红线" }),
              /* @__PURE__ */ a("ul", { className: "list-disc pl-5 space-y-1.5 text-xs text-[var(--destructive-fg)] leading-relaxed", children: x.forbidden.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
            ] })
          ] }),
          /* @__PURE__ */ i(
            "section",
            {
              "aria-label": "电子名片与签名档",
              className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-4 space-y-3 shadow-[var(--shadow-card)]",
              children: [
                /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                  /* @__PURE__ */ i("div", { className: "inline-flex items-center gap-2 text-sm font-bold text-[var(--foreground)]", children: [
                    /* @__PURE__ */ a(Tn, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                    "电子名片与签名档"
                  ] }),
                  /* @__PURE__ */ i(
                    "button",
                    {
                      type: "button",
                      onClick: () => Jr("visual"),
                      className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                      children: [
                        /* @__PURE__ */ a(Tn, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
                        "编辑电子名片"
                      ]
                    }
                  )
                ] }),
                /* @__PURE__ */ a("div", { className: "flex flex-wrap items-center gap-2", children: /* @__PURE__ */ i(
                  "span",
                  {
                    className: `rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${Hs((vi = x.torchlingBinding) == null ? void 0 : vi.status).cls}`,
                    children: [
                      Hs((bi = x.torchlingBinding) == null ? void 0 : bi.status).text,
                      (gi = x.torchlingBinding) != null && gi.tokenHint ? `（${x.torchlingBinding.tokenHint}）` : ""
                    ]
                  }
                ) }),
                /* @__PURE__ */ i("div", { className: "space-y-2 text-xs", children: [
                  /* @__PURE__ */ i("div", { className: "flex flex-wrap gap-x-4 gap-y-1 text-[var(--muted-foreground)]", children: [
                    /* @__PURE__ */ i("span", { children: [
                      "名片名称：",
                      /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: ((xi = x.businessCard) == null ? void 0 : xi.displayName) || x.name })
                    ] }),
                    /* @__PURE__ */ i("span", { children: [
                      "头衔：",
                      /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: ((yi = x.businessCard) == null ? void 0 : yi.roleTitle) || x.role })
                    ] }),
                    /* @__PURE__ */ i("span", { children: [
                      "写信/代拟自动附带签名档：",
                      /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: ((wi = x.businessCard) == null ? void 0 : wi.autoAppendSignature) ?? !0 ? "已开启" : "已关闭" })
                    ] })
                  ] }),
                  /* @__PURE__ */ a("pre", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3 font-sans text-xs text-[var(--muted-foreground)] whitespace-pre-wrap leading-relaxed", children: ((ki = x.businessCard) == null ? void 0 : ki.signatureText) || `--
${x.name} | ${x.role}
${x.org} · ${x.mailbox}` })
                ] })
              ]
            }
          ),
          /* @__PURE__ */ i("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)]", children: [
            /* @__PURE__ */ i(
              "button",
              {
                type: "button",
                "data-testid": "advanced-security-toggle",
                "aria-expanded": $,
                onClick: () => {
                  M((N) => {
                    const Ee = !N;
                    return Ee || Lt(), Ee;
                  });
                },
                className: "flex w-full items-center justify-between gap-2 text-left",
                children: [
                  /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-2 min-w-0", children: [
                    /* @__PURE__ */ a(vs, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                    /* @__PURE__ */ a("span", { className: "text-sm font-bold text-[var(--foreground)]", children: "高级安全与核验设置" }),
                    /* @__PURE__ */ a("span", { className: "text-xs text-[var(--muted-foreground)]", children: "加密证书、身份编码与对外核验设置" })
                  ] }),
                  $ ? /* @__PURE__ */ a(oi, { className: "w-4 h-4 text-[var(--muted-foreground)] shrink-0" }) : /* @__PURE__ */ a(ai, { className: "w-4 h-4 text-[var(--muted-foreground)] shrink-0" })
                ]
              }
            ),
            $ && /* @__PURE__ */ i("div", { className: "mt-4 space-y-3.5 pt-3 border-t border-[var(--border)] text-xs", children: [
              /* @__PURE__ */ i(
                "section",
                {
                  "aria-label": "加密证书与密钥握手",
                  className: "rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 space-y-3",
                  children: [
                    /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                      /* @__PURE__ */ i("div", { className: "inline-flex items-center gap-2 text-xs font-bold text-[var(--foreground)]", children: [
                        /* @__PURE__ */ a(Oa, { className: "w-4 h-4 text-[var(--success)] shrink-0" }),
                        "标准 X.509 / SSL 加密证书与密钥握手"
                      ] }),
                      /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                        x.certificate && /* @__PURE__ */ i(
                          "button",
                          {
                            type: "button",
                            onClick: Kl,
                            className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                            children: [
                              /* @__PURE__ */ a(Ao, { className: "w-3 h-3 shrink-0" }),
                              "下载公钥证书 (.pem)"
                            ]
                          }
                        ),
                        r.role === "manager" && x.status === "active" && /* @__PURE__ */ i(
                          "button",
                          {
                            type: "button",
                            disabled: u || Z,
                            onClick: () => void Zl(),
                            className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: [
                              /* @__PURE__ */ a(In, { className: "w-3 h-3 shrink-0" }),
                              x.certificate ? "轮换证书" : "签发证书"
                            ]
                          }
                        ),
                        /* @__PURE__ */ i(
                          "button",
                          {
                            type: "button",
                            disabled: u || Z,
                            onClick: () => void Yl(),
                            className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: [
                              /* @__PURE__ */ a(vs, { className: "w-3 h-3 shrink-0" }),
                              "一键密钥握手验证"
                            ]
                          }
                        )
                      ] })
                    ] }),
                    /* @__PURE__ */ a("div", { children: x.certificate ? /* @__PURE__ */ a(
                      "span",
                      {
                        className: `inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${x.certificate.status === "active" ? "bg-[var(--success-bg)] border-[var(--success-border)] text-[var(--success-fg)]" : "bg-[var(--destructive-bg)] border-[var(--destructive-border)] text-[var(--destructive-fg)]"}`,
                        children: x.certificate.status === "active" ? `证书有效（${x.certificate.algorithm}）` : "证书已吊销"
                      }
                    ) : /* @__PURE__ */ a("span", { className: "inline-block rounded-full bg-[var(--muted)] px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]", children: "尚未签发证书" }) }),
                    x.certificate ? /* @__PURE__ */ i("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-3 text-xs space-y-1.5", children: [
                      /* @__PURE__ */ i("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[var(--muted-foreground)]", children: [
                        /* @__PURE__ */ i("div", { children: [
                          "主体 DN：",
                          /* @__PURE__ */ a("span", { className: "font-mono text-[var(--foreground)]", children: x.certificate.subjectDn })
                        ] }),
                        /* @__PURE__ */ i("div", { children: [
                          "序列号：",
                          /* @__PURE__ */ a("span", { className: "font-mono text-[var(--foreground)]", children: x.certificate.serialNumber })
                        ] }),
                        /* @__PURE__ */ i("div", { className: "sm:col-span-2 break-all", children: [
                          "SHA-256 指纹：",
                          /* @__PURE__ */ a("span", { className: "font-mono text-[var(--foreground)]", children: x.certificate.sha256Fingerprint })
                        ] }),
                        /* @__PURE__ */ i("div", { children: [
                          "有效期起：",
                          x.certificate.notBefore.slice(0, 10)
                        ] }),
                        /* @__PURE__ */ i("div", { children: [
                          "有效期至：",
                          x.certificate.notAfter.slice(0, 10)
                        ] })
                      ] }),
                      /* @__PURE__ */ a("div", { className: "text-[11px] text-[var(--faint-foreground)]", children: "私钥由服务端加密托管且绝不出库，停用 Bot 时证书同步置为已吊销并拒绝一切握手挑战。" })
                    ] }) : /* @__PURE__ */ a("div", { className: "text-xs text-[var(--muted-foreground)]", children: "Bot 获批启用时将自动生成标准 X.509 密钥对与公钥证书，用于外部合作方或网关进行加密挑战-应答身份握手。" }),
                    q && /* @__PURE__ */ i(
                      "div",
                      {
                        role: "status",
                        "data-testid": "cert-handshake-receipt",
                        className: "rounded-[10px] border border-[var(--success-border)] bg-[var(--success-bg)] p-3 text-xs text-[var(--success-fg)] space-y-1",
                        children: [
                          /* @__PURE__ */ i("div", { className: "font-bold flex items-center gap-1.5", children: [
                            /* @__PURE__ */ a(Fr, { className: "w-4 h-4 text-[var(--success)] shrink-0" }),
                            "密钥握手验证通过（",
                            q.algorithm,
                            " 真实签名验签成功）"
                          ] }),
                          /* @__PURE__ */ i("div", { className: "font-mono text-[11px] break-all", children: [
                            "挑战串：",
                            q.challenge
                          ] }),
                          /* @__PURE__ */ i("div", { className: "font-mono text-[11px] break-all", children: [
                            "数字签名：",
                            q.signatureBase64.slice(0, 48),
                            "…"
                          ] }),
                          /* @__PURE__ */ i("div", { className: "text-[11px] opacity-90", children: [
                            "验证时间：",
                            q.verifiedAt
                          ] })
                        ]
                      }
                    ),
                    xe && /* @__PURE__ */ a(
                      "div",
                      {
                        role: "alert",
                        className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-xs text-[var(--destructive-fg)]",
                        children: xe
                      }
                    )
                  ]
                }
              ),
              r.role === "manager" && x.status === "active" && /* @__PURE__ */ i(
                "section",
                {
                  "aria-label": "MCP 接入凭据",
                  "data-testid": "bot-mcp-credential-panel",
                  className: "rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 space-y-2.5",
                  children: [
                    /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                      /* @__PURE__ */ i("div", { className: "inline-flex items-center gap-2 text-xs font-bold text-[var(--foreground)]", children: [
                        /* @__PURE__ */ a(ys, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                        "MCP 接入凭据（签发 / 轮换）"
                      ] }),
                      /* @__PURE__ */ i(
                        "button",
                        {
                          type: "button",
                          "data-testid": "issue-mcp-credential-btn",
                          disabled: u || Re,
                          onClick: () => void Gl(),
                          className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                          children: [
                            /* @__PURE__ */ a(In, { className: "w-3 h-3 shrink-0" }),
                            ((Ni = x.mcpGatewayCredential) == null ? void 0 : Ni.status) === "active" ? "轮换 MCP 凭据" : "签发 MCP 凭据"
                          ]
                        }
                      )
                    ] }),
                    /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-2 text-[11px] text-[var(--muted-foreground)]", children: [
                      ((Ci = x.mcpGatewayCredential) == null ? void 0 : Ci.status) === "active" ? /* @__PURE__ */ i("span", { className: "rounded-full border border-[var(--success-border)] bg-[var(--success-bg)] px-2.5 py-0.5 font-semibold text-[var(--success-fg)]", children: [
                        "当前有效：",
                        x.mcpGatewayCredential.tokenHint
                      ] }) : /* @__PURE__ */ a("span", { className: "rounded-full border border-[var(--border)] bg-[var(--muted)] px-2.5 py-0.5 text-[var(--muted-foreground)]", children: "尚未签发 Per-Bot MCP 凭据" }),
                      /* @__PURE__ */ i("span", { children: [
                        "仅绑定本 Bot（",
                        x.mailbox,
                        "），服务端只存 SHA-256 摘要，停用或轮换即刻失效。"
                      ] })
                    ] }),
                    ee && ee.botId === x.id && /* @__PURE__ */ i(
                      "div",
                      {
                        role: "status",
                        "data-testid": "mcp-credential-onetime-box",
                        className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3 text-xs text-[var(--warning-fg)] space-y-2",
                        children: [
                          /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                            /* @__PURE__ */ a("span", { className: "font-bold", children: "一次性明文凭据（关闭或切换后不可再次查看）" }),
                            /* @__PURE__ */ i("div", { className: "flex items-center gap-1.5 shrink-0", children: [
                              /* @__PURE__ */ a(
                                "button",
                                {
                                  type: "button",
                                  onClick: () => void Xl(),
                                  className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap",
                                  children: Oe ? /* @__PURE__ */ i(Zt, { children: [
                                    /* @__PURE__ */ a(pa, { className: "w-3 h-3 text-[var(--success)] shrink-0" }),
                                    "已复制"
                                  ] }) : /* @__PURE__ */ i(Zt, { children: [
                                    /* @__PURE__ */ a(hs, { className: "w-3 h-3 shrink-0" }),
                                    "一键复制"
                                  ] })
                                }
                              ),
                              /* @__PURE__ */ a(
                                "button",
                                {
                                  type: "button",
                                  onClick: () => He(null),
                                  "aria-label": "收起一次性明文凭据",
                                  className: "rounded-[8px] border border-[var(--input)] bg-[var(--card)] p-1 text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
                                  children: /* @__PURE__ */ a(Tt, { className: "w-3 h-3" })
                                }
                              )
                            ] })
                          ] }),
                          /* @__PURE__ */ a("div", { className: "rounded-[8px] border border-[var(--border)] bg-[var(--card)] px-2.5 py-2 font-mono text-[11px] text-[var(--foreground)] break-all select-all", children: ee.gatewayToken }),
                          /* @__PURE__ */ a("p", { className: "text-[11px] opacity-90", children: ee.note })
                        ]
                      }
                    ),
                    R && /* @__PURE__ */ a(
                      "div",
                      {
                        role: "alert",
                        className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-xs text-[var(--destructive-fg)]",
                        children: R
                      }
                    )
                  ]
                }
              ),
              /* @__PURE__ */ i("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3", children: [
                /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)]", children: "1. 企业内部编号" }),
                /* @__PURE__ */ a("div", { className: "mt-1 font-mono text-[var(--foreground)]", children: x.internalId }),
                /* @__PURE__ */ a("div", { className: "mt-0.5 text-[var(--muted-foreground)]", children: "仅用于本企业内部追踪与交接归档，跨企业法人绝不复用。" })
              ] }),
              /* @__PURE__ */ i(
                "div",
                {
                  "data-testid": "aic-verification-panel",
                  className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3 space-y-2",
                  children: [
                    /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)]", children: "2. 官方权威认证（国标 AIC + 国家认可 CA）" }),
                    /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                      /* @__PURE__ */ i("span", { className: "rounded-full bg-[var(--card)] border border-[var(--border)] px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]", children: [
                        "国标 9 级 AIC 预留位：",
                        ((_i = x.nationalAicSlots) == null ? void 0 : _i.bindingState) === "official_bound" ? "已正式绑定" : "待官方 ARSP 申领"
                      ] }),
                      /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--card)] border border-[var(--border)] px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]", children: x.nationalAicSlot.status === "bound" ? `已绑定：${x.nationalAicSlot.code}` : "未接入（预留正式颁发槽位）" })
                    ] }),
                    /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)]", children: x.nationalAicSlot.note }),
                    oc ? /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-[var(--muted-foreground)]", children: "该 Bot 已停用或处于停用核对中，已冻结并禁止绑定正式身份编码。" }) : /* @__PURE__ */ i("div", { className: "space-y-2", children: [
                      /* @__PURE__ */ a(
                        "input",
                        {
                          type: "text",
                          "aria-label": "正式国家身份码",
                          value: ye,
                          onChange: (N) => be(N.target.value),
                          placeholder: "输入 ARSP 正式颁发的身份编码（严禁自填 1.2.156.3088 伪官方码）",
                          className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                        }
                      ),
                      /* @__PURE__ */ i("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-2", children: [
                        /* @__PURE__ */ a(
                          "input",
                          {
                            type: "text",
                            "aria-label": "ARSP 颁发机构",
                            value: K,
                            onChange: (N) => ze(N.target.value),
                            placeholder: "正式颁发机构（ARSP / CA）名称",
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "input",
                          {
                            type: "text",
                            "aria-label": "ARSP 颁发凭证编号",
                            value: $e,
                            onChange: (N) => We(N.target.value),
                            placeholder: "ARSP / CA 正式颁发凭证编号",
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          disabled: u,
                          onClick: () => void rc(),
                          className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                          children: "校验凭证并绑定"
                        }
                      )
                    ] }),
                    lt && /* @__PURE__ */ i(
                      "div",
                      {
                        role: "alert",
                        className: "flex items-start gap-1.5 rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-xs text-[var(--destructive-fg)]",
                        children: [
                          /* @__PURE__ */ a(pl, { className: "w-4 h-4 shrink-0 text-[var(--destructive)]" }),
                          /* @__PURE__ */ a("span", { children: lt })
                        ]
                      }
                    )
                  ]
                }
              ),
              /* @__PURE__ */ i("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3 flex items-center justify-between gap-2", children: [
                /* @__PURE__ */ i("div", { className: "min-w-0", children: [
                  /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)]", children: "3. 企业自述对外核验页" }),
                  /* @__PURE__ */ i("div", { className: "text-[var(--muted-foreground)] mt-0.5", children: [
                    "发布域：",
                    x.e2PublicCard.publisherDomain,
                    " ·",
                    " ",
                    x.e2PublicCard.selfAssertedNote
                  ] })
                ] }),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    onClick: () => Jr("e2_preview"),
                    className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: "预览对外页"
                  }
                )
              ] })
            ] })
          ] }),
          /* @__PURE__ */ i("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)]", children: [
            /* @__PURE__ */ a("h3", { className: "text-sm font-bold text-[var(--foreground)] mb-2", children: "变更与交接记录" }),
            /* @__PURE__ */ a("ul", { className: "space-y-1.5 text-xs text-[var(--muted-foreground)]", children: x.changes.map((N) => /* @__PURE__ */ i("li", { children: [
              "• ",
              N.replace(/\bL2a\s*/g, "")
            ] }, N)) }),
            /* @__PURE__ */ a("p", { className: "mt-3 text-[11.5px] text-[var(--faint-foreground)] leading-relaxed", children: "安全与保码说明：跨企业法人迁移强制启用新身份，绝不带走原企业权限、客户资料与历史记忆；底层模型升级不单方承诺外部 AIC 保码，换模型保码以目标 ARSP 书面规则为准；停用时仅影响所选对象，岗位邮箱仍可人工正常收发。" })
          ] })
        ] }) : /* @__PURE__ */ a("div", { className: "py-16 text-center text-sm text-[var(--faint-foreground)]", children: "请选择一个 Bot 查看身份详情" })
      ] })
    ] }),
    /* @__PURE__ */ a(Gt, { open: pt, onOpenChange: Se, children: /* @__PURE__ */ a(Xt, { children: /* @__PURE__ */ i(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": l,
        "data-host-tokens": f ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            Yt,
            {
              className: "fixed inset-0 z-[100] bg-[var(--overlay)] backdrop-blur-[1px]",
              style: { position: "fixed", inset: 0, zIndex: 100 }
            }
          ),
          /* @__PURE__ */ a(
            "div",
            {
              "data-testid": "torchlink-dialog-stage",
              className: "fixed inset-0 z-[110] flex items-center justify-center p-4 pointer-events-none",
              style: {
                position: "fixed",
                inset: 0,
                zIndex: 110,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "16px",
                pointerEvents: "none"
              },
              children: /* @__PURE__ */ i(
                Kt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[94vw] max-w-lg max-h-[90vh] flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ i("div", { className: "shrink-0 flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ a(Jt, { className: "text-sm font-bold text-[var(--foreground)]", children: "申请新 Bot 身份" }),
                      /* @__PURE__ */ a(At, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭添加 Bot 弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Tt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    /* @__PURE__ */ i("div", { className: "flex-1 min-h-0 overflow-y-auto p-5 space-y-3 text-xs", children: [
                      /* @__PURE__ */ i("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2.5 text-[var(--info-fg)]", children: [
                        "新申请的 Bot 初始状态为",
                        /* @__PURE__ */ a("strong", { children: "待批准" }),
                        "，管理员批准并自动开通独立邮箱前不可代发任何邮件；每个 Bot 分配唯一且永不复用的独立邮箱前缀。"
                      ] }),
                      st && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3.5 py-2.5 text-[var(--destructive-fg)]",
                          children: st
                        }
                      ),
                      /* @__PURE__ */ i("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-3", children: [
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "new-bot-name",
                              className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "Bot 名称"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "input",
                            {
                              id: "new-bot-name",
                              type: "text",
                              value: Me,
                              onChange: (N) => Wt(N.target.value),
                              placeholder: "例如：法务初审助手 Bot",
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "new-bot-role",
                              className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "岗位职责"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "input",
                            {
                              id: "new-bot-role",
                              type: "text",
                              value: V,
                              onChange: (N) => $t(N.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ i("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "new-bot-prefix",
                            className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "独立邮箱前缀（小写字母/数字/.-_，禁用保留前缀）"
                          }
                        ),
                        /* @__PURE__ */ i("div", { className: "flex items-center gap-2", children: [
                          /* @__PURE__ */ a(
                            "input",
                            {
                              id: "new-bot-prefix",
                              type: "text",
                              value: Mt,
                              onChange: (N) => wt(N.target.value),
                              placeholder: "例如：rfq-03",
                              className: "flex-1 min-w-0 rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm font-mono text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          ),
                          /* @__PURE__ */ i("span", { className: "text-xs font-mono text-[var(--muted-foreground)] shrink-0", children: [
                            "@",
                            (p == null ? void 0 : p.botSubdomain) || "torchling.com"
                          ] })
                        ] }),
                        /* @__PURE__ */ i("div", { className: "mt-1 text-[11px] text-[var(--muted-foreground)]", children: [
                          "实时邮箱预览：",
                          /* @__PURE__ */ i("strong", { className: "font-mono text-[var(--foreground)]", children: [
                            Mt.trim().toLowerCase() || "<prefix>",
                            "@",
                            (p == null ? void 0 : p.botSubdomain) || "torchling.com"
                          ] })
                        ] })
                      ] }),
                      /* @__PURE__ */ i("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-3", children: [
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "new-bot-allowed",
                              className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "允许执行的动作（每行一条）"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "textarea",
                            {
                              id: "new-bot-allowed",
                              rows: 3,
                              value: er,
                              onChange: (N) => Pt(N.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "new-bot-forbidden",
                              className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "明确禁止的红线（每行一条）"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "textarea",
                            {
                              id: "new-bot-forbidden",
                              rows: 3,
                              value: P,
                              onChange: (N) => fe(N.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ i("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "new-bot-signature",
                            className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "默认签名档（可选，留空将自动按企业核验电话与权限边界生成）"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "textarea",
                          {
                            id: "new-bot-signature",
                            rows: 2,
                            value: pe,
                            onChange: (N) => ne(N.target.value),
                            placeholder: "留空自动生成标准 Bot 电子名片签名档",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ i("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] px-3 py-2 text-[11px] text-[var(--muted-foreground)]", children: [
                        /* @__PURE__ */ a("strong", { children: "国标 GB/Z 185.2 9 级 AIC 槽位说明：" }),
                        "本身份已预留正式国家智能体身份编码 9 级槽位，待企业向官方 ARSP 申领后登记；申请阶段严禁自行填写或生成",
                        " ",
                        /* @__PURE__ */ a("code", { children: "1.2.156.3088" }),
                        " 编码。"
                      ] })
                    ] }),
                    /* @__PURE__ */ i("div", { className: "shrink-0 flex justify-end gap-2 border-t border-[var(--border)] bg-[var(--dialog)] px-5 py-3", children: [
                      /* @__PURE__ */ a(At, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: "取消"
                        }
                      ) }),
                      /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          disabled: u,
                          onClick: () => void Jl(),
                          className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                          children: "创建并提交审批"
                        }
                      )
                    ] })
                  ]
                }
              )
            }
          )
        ]
      }
    ) }) }),
    /* @__PURE__ */ a(
      Gt,
      {
        open: !!tt,
        onOpenChange: (N) => {
          N || Ct(null);
        },
        children: /* @__PURE__ */ a(Xt, { children: /* @__PURE__ */ i(
          "div",
          {
            className: "torchlink-mount-root",
            "data-torchling-theme": "v3",
            "data-theme": l,
            "data-host-tokens": f ? "inherited" : "fallback",
            children: [
              /* @__PURE__ */ a(
                Yt,
                {
                  className: "fixed inset-0 z-[100] bg-[var(--overlay)] backdrop-blur-[1px]",
                  style: { position: "fixed", inset: 0, zIndex: 100 }
                }
              ),
              /* @__PURE__ */ a(
                "div",
                {
                  "data-testid": "torchlink-dialog-stage",
                  className: "fixed inset-0 z-[110] flex items-center justify-center p-4 pointer-events-none",
                  style: {
                    position: "fixed",
                    inset: 0,
                    zIndex: 110,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: "16px",
                    pointerEvents: "none"
                  },
                  children: /* @__PURE__ */ i(
                    Kt,
                    {
                      "aria-describedby": void 0,
                      className: "relative pointer-events-auto w-[94vw] max-w-lg max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                      style: { position: "relative", pointerEvents: "auto" },
                      children: [
                        /* @__PURE__ */ i("div", { className: "flex items-center justify-between border-b border-[var(--success-border)] bg-[var(--success-bg)] px-5 py-3.5", children: [
                          /* @__PURE__ */ i(Jt, { className: "inline-flex items-center gap-2 text-sm font-bold text-[var(--success-fg)]", children: [
                            /* @__PURE__ */ a(Fr, { className: "w-4 h-4 text-[var(--success)] shrink-0" }),
                            "审批通过 · 独立邮箱已自动开通"
                          ] }),
                          /* @__PURE__ */ a(At, { asChild: !0, children: /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "关闭签发回执弹窗",
                              className: "rounded-lg p-1 text-[var(--success-fg)] hover:opacity-80 whitespace-nowrap shrink-0",
                              children: /* @__PURE__ */ a(Tt, { className: "w-4 h-4 shrink-0" })
                            }
                          ) })
                        ] }),
                        tt && /* @__PURE__ */ i("div", { className: "p-5 space-y-3.5 text-xs", children: [
                          /* @__PURE__ */ i("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 space-y-1.5", children: [
                            /* @__PURE__ */ i("div", { children: [
                              /* @__PURE__ */ a("strong", { children: "① 已自动开通独立邮箱：" }),
                              /* @__PURE__ */ a("span", { className: "font-mono text-[var(--foreground)]", children: tt.provisionedMailbox })
                            ] }),
                            /* @__PURE__ */ i("div", { className: "text-[var(--muted-foreground)]", children: [
                              "邮局账户编号：",
                              /* @__PURE__ */ a("span", { className: "font-mono", children: tt.provisionedAccountId })
                            ] }),
                            /* @__PURE__ */ i("div", { className: "text-[var(--muted-foreground)]", children: [
                              /* @__PURE__ */ a("strong", { children: "② 电子名片与默认签名档：" }),
                              "已按企业核验信息与边界自动生成，可随时在 Bot 详情中调整。"
                            ] })
                          ] }),
                          /* @__PURE__ */ i("div", { className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3.5 space-y-2", children: [
                            /* @__PURE__ */ a("div", { className: "font-bold text-[var(--warning-fg)]", children: "③ 一次性「炬灵绑定凭证」（仅本次展示）" }),
                            /* @__PURE__ */ i("div", { className: "flex items-center gap-2", children: [
                              /* @__PURE__ */ a(
                                "code",
                                {
                                  "data-testid": "one-time-binding-token",
                                  className: "flex-1 rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] px-3 py-2 font-mono text-xs text-[var(--foreground)] break-all",
                                  children: tt.oneTimeBindingToken
                                }
                              ),
                              /* @__PURE__ */ i(
                                "button",
                                {
                                  type: "button",
                                  onClick: () => void ec(),
                                  className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                                  children: [
                                    y ? /* @__PURE__ */ a(pa, { className: "w-3.5 h-3.5 shrink-0" }) : /* @__PURE__ */ a(hs, { className: "w-3.5 h-3.5 shrink-0" }),
                                    y ? "已复制" : "一键复制"
                                  ]
                                }
                              )
                            ] }),
                            /* @__PURE__ */ a("p", { className: "text-[11px] text-[var(--warning-fg)] leading-relaxed", children: tt.bindingTokenNote }),
                            /* @__PURE__ */ i("div", { className: "text-[11px] text-[var(--warning-fg)] opacity-90", children: [
                              "有效期至：",
                              tt.bindingTokenExpiresAt
                            ] })
                          ] }),
                          /* @__PURE__ */ a("div", { className: "flex justify-end", children: /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              onClick: () => Ct(null),
                              className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                              children: "我已妥善保存并关闭"
                            }
                          ) })
                        ] })
                      ]
                    }
                  )
                }
              )
            ]
          }
        ) })
      }
    ),
    /* @__PURE__ */ a(Gt, { open: S, onOpenChange: A, children: /* @__PURE__ */ a(Xt, { children: /* @__PURE__ */ i(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": l,
        "data-host-tokens": f ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            Yt,
            {
              className: "fixed inset-0 z-[100] bg-[var(--overlay)] backdrop-blur-[1px]",
              style: { position: "fixed", inset: 0, zIndex: 100 }
            }
          ),
          /* @__PURE__ */ a(
            "div",
            {
              "data-testid": "torchlink-dialog-stage",
              className: "fixed inset-0 z-[110] flex items-center justify-center p-4 pointer-events-none",
              style: {
                position: "fixed",
                inset: 0,
                zIndex: 110,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "16px",
                pointerEvents: "none"
              },
              children: /* @__PURE__ */ i(
                Kt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[96vw] max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3 shrink-0", children: [
                      /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-3", children: [
                        /* @__PURE__ */ i(Jt, { className: "text-sm font-bold text-[var(--foreground)]", children: [
                          "企业名片 · ",
                          (p == null ? void 0 : p.orgName) || "企业对外身份"
                        ] }),
                        /* @__PURE__ */ a(
                          "div",
                          {
                            role: "tablist",
                            "aria-label": "企业名片功能标签",
                            className: "inline-flex rounded-[10px] border border-[var(--border)] bg-[var(--muted)] p-0.5 text-xs",
                            children: [
                              { id: "visual", label: "真名片视觉设计" },
                              { id: "basic", label: "企业基础信息" },
                              { id: "public_preview", label: "外部公开自述页预览" }
                            ].map((N) => /* @__PURE__ */ a(
                              "button",
                              {
                                type: "button",
                                role: "tab",
                                "aria-selected": D === N.id,
                                onClick: () => G(N.id),
                                className: `rounded-[8px] px-3 py-1 font-semibold whitespace-nowrap shrink-0 ${D === N.id ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"}`,
                                children: N.label
                              },
                              N.id
                            ))
                          }
                        )
                      ] }),
                      /* @__PURE__ */ a(At, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭企业名片弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Tt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    p && D === "visual" && /* @__PURE__ */ a(
                      Bo,
                      {
                        active: S && D === "visual",
                        targetType: "enterprise",
                        initialCanvas: p.cardDesign,
                        seedInfo: {
                          orgName: p.orgName,
                          displayName: p.orgName,
                          roleTitle: p.legalEntityName,
                          mailbox: `contact@${p.botSubdomain}`,
                          verifyPhone: p.independentVerifyPhone,
                          website: p.officialWebsite,
                          boundarySummary: p.defaultBotBoundaryNote
                        },
                        canSave: r.role === "manager",
                        readOnlyNotice: "当前为非管理员视角，可预览与下载高清 PNG；仅企业管理员可保存默认企业名片。",
                        onSaveCanvas: Wl,
                        onClose: () => A(!1)
                      }
                    ),
                    p && D === "basic" && /* @__PURE__ */ i("div", { className: "p-5 overflow-y-auto min-h-0 space-y-3 text-xs max-w-2xl", children: [
                      r.role !== "manager" && /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] px-3 py-2 text-[var(--muted-foreground)]", children: "当前账号仅可查看企业基础信息；如需修改请由企业管理员操作。" }),
                      at && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
                          children: at
                        }
                      ),
                      /* @__PURE__ */ i("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-3", children: [
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "ent-org-name",
                              className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "企业名称"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "input",
                            {
                              id: "ent-org-name",
                              type: "text",
                              disabled: r.role !== "manager",
                              value: we,
                              onChange: (N) => E(N.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-sm text-[var(--foreground)] disabled:opacity-60"
                            }
                          )
                        ] }),
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "ent-legal-name",
                              className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "法人主体全称"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "input",
                            {
                              id: "ent-legal-name",
                              type: "text",
                              disabled: r.role !== "manager",
                              value: H,
                              onChange: (N) => ke(N.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-sm text-[var(--foreground)] disabled:opacity-60"
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ i("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "ent-domain",
                            className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "企业邮箱域名（支持一级域名如 torchling.com 或独立子域）"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "input",
                          {
                            id: "ent-domain",
                            type: "text",
                            disabled: r.role !== "manager",
                            value: Xe,
                            onChange: (N) => Ye(N.target.value),
                            placeholder: "例如：torchling.com",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-sm font-mono text-[var(--foreground)] disabled:opacity-60"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ i("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-3", children: [
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "ent-website",
                              className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "企业官网"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "input",
                            {
                              id: "ent-website",
                              type: "url",
                              disabled: r.role !== "manager",
                              value: et,
                              onChange: (N) => ft(N.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-sm text-[var(--foreground)] disabled:opacity-60"
                            }
                          )
                        ] }),
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "ent-phone",
                              className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "独立核验总机电话"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "input",
                            {
                              id: "ent-phone",
                              type: "text",
                              disabled: r.role !== "manager",
                              value: I,
                              onChange: (N) => U(N.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-sm text-[var(--foreground)] disabled:opacity-60"
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ i("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "ent-phone-source",
                            className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "核验电话来源说明"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "input",
                          {
                            id: "ent-phone-source",
                            type: "text",
                            disabled: r.role !== "manager",
                            value: te,
                            onChange: (N) => le(N.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] disabled:opacity-60"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ i("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "ent-statement",
                            className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "对外公开自述简介"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "textarea",
                          {
                            id: "ent-statement",
                            rows: 3,
                            disabled: r.role !== "manager",
                            value: qe,
                            onChange: (N) => ge(N.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] disabled:opacity-60"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ i("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "ent-boundary",
                            className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "默认 Bot 授权边界声明"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "textarea",
                          {
                            id: "ent-boundary",
                            rows: 2,
                            disabled: r.role !== "manager",
                            value: Je,
                            onChange: (N) => nt(N.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] disabled:opacity-60"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ i("div", { className: "flex justify-end gap-2 pt-2", children: [
                        /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            onClick: () => A(!1),
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                            children: "关闭"
                          }
                        ),
                        r.role === "manager" && /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            disabled: u,
                            onClick: () => void Hl(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: "保存企业名片"
                          }
                        )
                      ] })
                    ] }),
                    D === "public_preview" && /* @__PURE__ */ a("div", { className: "p-5 overflow-y-auto min-h-0 space-y-4 text-xs max-w-2xl", children: it ? /* @__PURE__ */ i(Zt, { children: [
                      /* @__PURE__ */ i("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] px-3.5 py-2.5 text-[var(--muted-foreground)]", children: [
                        /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: "诚实声明：" }),
                        it.selfAssertedDisclaimer
                      ] }),
                      /* @__PURE__ */ i("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--background)] p-4 space-y-2", children: [
                        /* @__PURE__ */ a("div", { className: "text-base font-bold text-[var(--foreground)]", children: it.orgName }),
                        /* @__PURE__ */ i("div", { className: "text-[var(--muted-foreground)]", children: [
                          "法人主体：",
                          it.legalEntityName
                        ] }),
                        /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: it.publicStatement }),
                        /* @__PURE__ */ i("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[var(--muted-foreground)]", children: [
                          /* @__PURE__ */ i("div", { children: [
                            "官网：",
                            it.officialWebsite
                          ] }),
                          /* @__PURE__ */ i("div", { children: [
                            "独立核验电话：",
                            /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: it.independentVerifyPhone })
                          ] }),
                          /* @__PURE__ */ i("div", { className: "sm:col-span-2 text-[11px] text-[var(--faint-foreground)]", children: [
                            "电话来源：",
                            it.verifyPhoneSource
                          ] })
                        ] }),
                        /* @__PURE__ */ i("div", { className: "rounded-[10px] bg-[var(--dialog)] border border-[var(--border)] px-3 py-2 text-[var(--muted-foreground)]", children: [
                          "默认权限边界：",
                          it.defaultBotBoundaryNote
                        ] })
                      ] }),
                      /* @__PURE__ */ i("div", { className: "space-y-2", children: [
                        /* @__PURE__ */ i("div", { className: "font-bold text-[var(--foreground)]", children: [
                          "已登记 Bot 公开目录（",
                          it.bots.length,
                          " 个）"
                        ] }),
                        /* @__PURE__ */ a("div", { className: "divide-y divide-[var(--border)] rounded-[14px] border border-[var(--border)] overflow-hidden", children: it.bots.map((N) => {
                          const Ee = Yn(N.status);
                          return /* @__PURE__ */ i(
                            "div",
                            {
                              className: "p-3 bg-[var(--background)] flex flex-wrap items-center justify-between gap-2",
                              children: [
                                /* @__PURE__ */ i("div", { children: [
                                  /* @__PURE__ */ i("div", { className: "font-bold text-[var(--foreground)]", children: [
                                    N.name,
                                    " ·",
                                    " ",
                                    /* @__PURE__ */ a("span", { className: "font-normal text-[var(--muted-foreground)]", children: N.role })
                                  ] }),
                                  /* @__PURE__ */ a("div", { className: "font-mono text-[11px] text-[var(--muted-foreground)] mt-0.5", children: N.mailbox }),
                                  /* @__PURE__ */ a("div", { className: "text-[11px] text-[var(--faint-foreground)] mt-0.5", children: N.e2Note })
                                ] }),
                                /* @__PURE__ */ a(
                                  "span",
                                  {
                                    className: `rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap shrink-0 ${Ee.cls}`,
                                    children: Ee.text
                                  }
                                )
                              ]
                            },
                            N.mailbox
                          );
                        }) })
                      ] })
                    ] }) : /* @__PURE__ */ a("div", { className: "py-8 text-center text-[var(--faint-foreground)]", children: "正在加载外部公开自述页预览..." }) })
                  ]
                }
              )
            }
          )
        ]
      }
    ) }) }),
    /* @__PURE__ */ a(Gt, { open: vt, onOpenChange: ut, children: /* @__PURE__ */ a(Xt, { children: /* @__PURE__ */ i(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": l,
        "data-host-tokens": f ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            Yt,
            {
              className: "fixed inset-0 z-[100] bg-[var(--overlay)] backdrop-blur-[1px]",
              style: { position: "fixed", inset: 0, zIndex: 100 }
            }
          ),
          /* @__PURE__ */ a(
            "div",
            {
              "data-testid": "torchlink-dialog-stage",
              className: "fixed inset-0 z-[110] flex items-center justify-center p-4 pointer-events-none",
              style: {
                position: "fixed",
                inset: 0,
                zIndex: 110,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "16px",
                pointerEvents: "none"
              },
              children: /* @__PURE__ */ i(
                Kt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[92vw] max-w-lg max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ i("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ i(Jt, { className: "text-sm font-bold text-[var(--destructive)]", children: [
                        "停用并交接 · ",
                        x == null ? void 0 : x.name
                      ] }),
                      /* @__PURE__ */ a(At, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭停用弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Tt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    x && /* @__PURE__ */ i("div", { className: "p-5 space-y-3.5 text-xs", children: [
                      /* @__PURE__ */ i("div", { className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3.5 text-[var(--warning-fg)] space-y-1", children: [
                        /* @__PURE__ */ i("div", { className: "font-bold", children: [
                          "确认停用对象：",
                          x.name,
                          "（",
                          x.internalId,
                          "）"
                        ] }),
                        /* @__PURE__ */ i("p", { children: [
                          "• 停用后仅暂停「",
                          x.name,
                          "」的代发与自动协调工作，不影响名下其他运行中的 Bot。"
                        ] }),
                        /* @__PURE__ */ i("p", { children: [
                          "• 岗位邮箱 ",
                          /* @__PURE__ */ a("strong", { children: x.mailbox }),
                          " 保持人工正常收发，不会被锁死。"
                        ] }),
                        /* @__PURE__ */ a("p", { children: "• 停用立即生效，即使暂不指定接任人也可以立刻停用。" })
                      ] }),
                      /* @__PURE__ */ i("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "handover-successor-type",
                            className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "指定接任安排（可选，未签收前不标记移交完成）"
                          }
                        ),
                        /* @__PURE__ */ i(
                          "select",
                          {
                            id: "handover-successor-type",
                            value: Bt,
                            onChange: (N) => {
                              const Ee = N.target.value;
                              Tr(Ee), Ee === "human" && mr(
                                `${_n(r.name, r.userId)}（人工值班接管）`
                              ), Ee === "new_bot" && mr("采购助手 Bot-2（独立新身份）");
                            },
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                            children: [
                              /* @__PURE__ */ a("option", { value: "none", children: "暂不指定接任人（立即停用，稍后交接）" }),
                              /* @__PURE__ */ a("option", { value: "human", children: "指派人工值班接管（需对方签收）" }),
                              /* @__PURE__ */ a("option", { value: "new_bot", children: "指派新 Bot 身份接任（全新身份，需签收）" })
                            ]
                          }
                        )
                      ] }),
                      Bt !== "none" && /* @__PURE__ */ i("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "handover-successor-name",
                            className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "接任人 / 接任 Bot 名称"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "input",
                          {
                            id: "handover-successor-name",
                            type: "text",
                            value: Dt,
                            onChange: (N) => mr(N.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ i("div", { className: "flex justify-end gap-2 pt-2", children: [
                        /* @__PURE__ */ a(At, { asChild: !0, children: /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                            children: "取消"
                          }
                        ) }),
                        /* @__PURE__ */ i(
                          "button",
                          {
                            type: "button",
                            disabled: u,
                            onClick: () => void nc(),
                            className: "rounded-[10px] bg-[var(--destructive-fill)] px-4 py-2 text-xs font-semibold text-[var(--destructive-foreground)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: [
                              "立即停用 ",
                              x.name
                            ]
                          }
                        )
                      ] })
                    ] })
                  ]
                }
              )
            }
          )
        ]
      }
    ) }) }),
    /* @__PURE__ */ a(Gt, { open: Y, onOpenChange: se, children: /* @__PURE__ */ a(Xt, { children: /* @__PURE__ */ i(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": l,
        "data-host-tokens": f ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            Yt,
            {
              className: "fixed inset-0 z-[100] bg-[var(--overlay)] backdrop-blur-[1px]",
              style: { position: "fixed", inset: 0, zIndex: 100 }
            }
          ),
          /* @__PURE__ */ a(
            "div",
            {
              "data-testid": "torchlink-dialog-stage",
              className: "fixed inset-0 z-[110] flex items-center justify-center p-4 pointer-events-none",
              style: {
                position: "fixed",
                inset: 0,
                zIndex: 110,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "16px",
                pointerEvents: "none"
              },
              children: /* @__PURE__ */ i(
                Kt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[96vw] max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3 shrink-0", children: [
                      /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-3", children: [
                        /* @__PURE__ */ i(Jt, { className: "text-sm font-bold text-[var(--foreground)]", children: [
                          "Bot 电子名片 · ",
                          x == null ? void 0 : x.name
                        ] }),
                        /* @__PURE__ */ a(
                          "div",
                          {
                            role: "tablist",
                            "aria-label": "Bot 电子名片功能标签",
                            className: "inline-flex rounded-[10px] border border-[var(--border)] bg-[var(--muted)] p-0.5 text-xs",
                            children: [
                              { id: "visual", label: "真名片视觉设计" },
                              { id: "signature", label: "签名档与落款" },
                              { id: "e2_preview", label: "对外核验页预览" }
                            ].map((N) => /* @__PURE__ */ a(
                              "button",
                              {
                                type: "button",
                                role: "tab",
                                "aria-selected": B === N.id,
                                onClick: () => de(N.id),
                                className: `rounded-[8px] px-3 py-1 font-semibold whitespace-nowrap shrink-0 ${B === N.id ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"}`,
                                children: N.label
                              },
                              N.id
                            ))
                          }
                        )
                      ] }),
                      /* @__PURE__ */ a(At, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭 Bot 电子名片弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Tt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    x && B === "visual" && /* @__PURE__ */ a(
                      Bo,
                      {
                        active: Y && B === "visual",
                        targetType: "bot",
                        initialCanvas: (Si = x.businessCard) == null ? void 0 : Si.cardDesign,
                        seedInfo: {
                          orgName: x.org || (p == null ? void 0 : p.orgName) || "TorchLink",
                          displayName: ((Ti = x.businessCard) == null ? void 0 : Ti.displayName) || x.name,
                          roleTitle: ((Ei = x.businessCard) == null ? void 0 : Ei.roleTitle) || x.role,
                          mailbox: x.mailbox || `rfq-01@${(p == null ? void 0 : p.botSubdomain) || "torchling.com"}`,
                          verifyPhone: ((Pi = x.businessCard) == null ? void 0 : Pi.verifyPhone) || (p == null ? void 0 : p.independentVerifyPhone) || "021-5500-9000",
                          website: p == null ? void 0 : p.officialWebsite,
                          boundarySummary: ((Ai = x.businessCard) == null ? void 0 : Ai.boundarySummary) || (p == null ? void 0 : p.defaultBotBoundaryNote)
                        },
                        onSaveCanvas: ql,
                        onClose: () => se(!1)
                      }
                    ),
                    x && B === "signature" && /* @__PURE__ */ i("div", { className: "p-5 overflow-y-auto min-h-0 space-y-3 text-xs max-w-2xl", children: [
                      W && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
                          children: W
                        }
                      ),
                      /* @__PURE__ */ i("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-3", children: [
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "bot-card-display-name",
                              className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "名片展示名"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "input",
                            {
                              id: "bot-card-display-name",
                              type: "text",
                              value: Te,
                              onChange: (N) => Ve(N.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "bot-card-role-title",
                              className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "岗位职责头衔"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "input",
                            {
                              id: "bot-card-role-title",
                              type: "text",
                              value: Ze,
                              onChange: (N) => ht(N.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ i("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-3", children: [
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "bot-card-boundary",
                              className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "授权边界摘要"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "input",
                            {
                              id: "bot-card-boundary",
                              type: "text",
                              value: tr,
                              onChange: (N) => kt(N.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "bot-card-phone",
                              className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "独立核验总机电话"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "input",
                            {
                              id: "bot-card-phone",
                              type: "text",
                              value: _t,
                              onChange: (N) => Fn(N.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ i("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "bot-card-signature",
                            className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "签名档文案"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "textarea",
                          {
                            id: "bot-card-signature",
                            rows: 5,
                            value: Xr,
                            onChange: (N) => gn(N.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] leading-relaxed focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ i("label", { className: "inline-flex items-center gap-2 text-[var(--foreground)] cursor-pointer", children: [
                        /* @__PURE__ */ a(
                          "input",
                          {
                            type: "checkbox",
                            checked: Yr,
                            onChange: (N) => O(N.target.checked),
                            className: "shrink-0"
                          }
                        ),
                        "写信/代拟自动附带此 Bot 签名档"
                      ] }),
                      /* @__PURE__ */ i("div", { className: "flex justify-end gap-2 pt-2", children: [
                        /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            onClick: () => se(!1),
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                            children: "取消"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            disabled: u,
                            onClick: () => void tc(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: "保存电子名片"
                          }
                        )
                      ] })
                    ] }),
                    x && B === "e2_preview" && /* @__PURE__ */ i("div", { className: "p-5 overflow-y-auto min-h-0 space-y-3 text-xs max-w-2xl", children: [
                      !1,
                      Ne ? /* @__PURE__ */ i(Zt, { children: [
                        /* @__PURE__ */ i("div", { className: "rounded-[10px] bg-[var(--dialog)] border border-[var(--border)] px-3 py-2 text-[var(--muted-foreground)]", children: [
                          /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: "声明性质：" }),
                          "企业自述（由",
                          " ",
                          Ne.publisherDomain,
                          " ",
                          "域名发布，未经第三方机构核验，不展示绿色权威认证勾）"
                        ] }),
                        /* @__PURE__ */ i(
                          "div",
                          {
                            "data-testid": "e2-status-card",
                            "data-tone": Ne.statusTone,
                            className: `rounded-[14px] border p-4 space-y-1.5 ${Ne.statusTone === "revoked" ? "border-[var(--destructive-border)] bg-[var(--destructive-bg)] text-[var(--destructive-fg)]" : Ne.statusTone === "unreachable" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]"}`,
                            children: [
                              /* @__PURE__ */ i("div", { className: "text-sm font-bold", children: [
                                Ne.botName,
                                " · ",
                                Ne.statusBanner
                              ] }),
                              /* @__PURE__ */ i("div", { children: [
                                "所属企业：",
                                Ne.org,
                                " ｜ 岗位邮箱：",
                                Ne.mailbox
                              ] }),
                              /* @__PURE__ */ a("p", { className: "opacity-90 leading-relaxed", children: Ne.scopeSummary }),
                              Ne.successorNote && /* @__PURE__ */ a("div", { className: "mt-2 rounded-[10px] bg-[var(--card)] border border-[var(--border)] px-3 py-1.5 text-[var(--foreground)]", children: Ne.successorNote })
                            ]
                          }
                        ),
                        /* @__PURE__ */ i("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--background)] p-3 space-y-1", children: [
                          /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)]", children: "已知撤销历史" }),
                          /* @__PURE__ */ a("ul", { className: "list-disc pl-4 space-y-1 text-[var(--muted-foreground)]", children: Ne.knownRevocationHistory.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
                        ] }),
                        /* @__PURE__ */ a("div", { className: "text-[var(--muted-foreground)]", children: Ne.independentVerifyGuidance })
                      ] }) : /* @__PURE__ */ a("div", { className: "py-8 text-center text-[var(--faint-foreground)]", children: "正在加载对外核验页预览..." })
                    ] })
                  ]
                }
              )
            }
          )
        ]
      }
    ) }) })
  ] });
}
function Kn(t) {
  return t.split(/[,;，；\s]+/).map((e) => e.trim()).filter((e) => e.includes("@"));
}
function zb({
  open: t,
  preset: e,
  onOpenChange: r,
  onSentOrSaved: n,
  theme: o,
  hostTokensInherited: s,
  portalContainer: d
}) {
  var Xr, gn, Yr;
  const {
    adapter: l,
    session: f,
    controlPlaneHealth: u,
    resolvedTheme: h,
    hostTokensInherited: b
  } = mn(), m = o ?? h ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), C = s ?? b ?? !1, p = d ?? void 0, v = u.status === "offline", [k, T] = w([]), [$, M] = w([]), [j, _] = w(""), [S, A] = w(!1), [D, G] = w(!1), [Y, se] = w(""), [B, de] = w("human"), [q, L] = w(""), [xe, oe] = w(""), [Z, ce] = w(""), [ee, He] = w(""), [Re, Ie] = w(""), [Oe, Ge] = w(""), [R, ue] = w([]), [ye, be] = w(!1), [K, ze] = w(null), [$e, We] = w({}), [lt, Ae] = w(!1), [we, E] = w(""), [H, ke] = w(!1), [Xe, Ye] = w(!1), [et, ft] = w(!1), [I, U] = w(""), [te, le] = w(!1), [qe, ge] = w(!1), [Je, nt] = w(null), [at, ot] = w(
    null
  ), it = Ur({
    subject: "",
    body: "",
    attKey: "",
    senderKey: "human",
    sigText: ""
  }), Ot = Ur(!1), pt = Ur("");
  rt(() => {
    if (!t) return;
    let O = !0;
    return Promise.all([
      l.listBots(),
      l.listMailTemplates().catch(() => [])
    ]).then(([W, ae]) => {
      if (!O) return;
      T(W), M(ae);
      const he = W.find((De) => De.status === "active");
      e != null && e.botId ? L(e.botId) : he && L(he.id);
    }), () => {
      O = !1;
    };
  }, [t, l, e == null ? void 0 : e.botId]);
  const Se = Le(
    () => k.find((O) => O.id === q),
    [k, q]
  ), Me = Le(
    () => _n(f.name, f.userId),
    [f.name, f.userId]
  ), Wt = Le(
    () => B === "bot" || k.some((O) => O.status === "active" || O.status === "pending_approval"),
    [k, B]
  ), V = B === "bot" ? (Se == null ? void 0 : Se.mailbox) || "尚未选择代发 Bot" : f.mailboxAddress;
  rt(() => {
    var O, W;
    if (B !== "bot") {
      G(!1);
      return;
    }
    G(!!((O = Se == null ? void 0 : Se.businessCard) != null && O.autoAppendSignature && ((W = Se == null ? void 0 : Se.businessCard) != null && W.signatureText)));
  }, [B, Se == null ? void 0 : Se.id, (Xr = Se == null ? void 0 : Se.businessCard) == null ? void 0 : Xr.autoAppendSignature, (gn = Se == null ? void 0 : Se.businessCard) == null ? void 0 : gn.signatureText]), rt(() => {
    var St, Lt;
    if (!t) {
      Ot.current = !1;
      return;
    }
    const O = !e || e.mode === "new" && !e.draftId, W = (e == null ? void 0 : e.to) ?? "", ae = (e == null ? void 0 : e.subject) ?? "", he = (e == null ? void 0 : e.body) ?? "", De = e != null && e.attachments ? e.attachments.map((x) => ({ ...x })) : [], Ne = O ? "human" : (e == null ? void 0 : e.senderMode) || "human", je = ((St = e == null ? void 0 : e.draftId) == null ? void 0 : St.trim()) || `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    pt.current = je, se(je), de(Ne), oe(W), ce((e == null ? void 0 : e.cc) ?? ""), He(ae), Ie(he), _(""), A(!1), Ge((e == null ? void 0 : e.quotedText) ?? ""), ue(De), be(!!(e != null && e.botOriginated)), ze(null);
    const vt = e != null && e.perVendorOverrides ? structuredClone(e.perVendorOverrides) : {}, ut = {};
    for (const [x, zt] of Object.entries(vt)) {
      const Kr = !!zt.subjectCustomized, Un = !!(zt.bodyCustomized ?? (zt.customized && !zt.subjectCustomized && !zt.attachmentsCustomized)), xn = !!zt.attachmentsCustomized;
      ut[x] = {
        ...zt,
        subjectCustomized: Kr,
        bodyCustomized: Un,
        attachmentsCustomized: xn,
        customized: Kr || Un || xn,
        // 未独立定制附件的收件人始终与草稿当前共用附件保持同步
        attachments: xn ? zt.attachments.map((Jr) => ({ ...Jr })) : De.map((Jr) => ({ ...Jr }))
      };
    }
    const Bt = Kn(W), Tr = (e == null ? void 0 : e.perVendorOverrides) !== void 0 && Bt.length >= 2 && Bt.some((x) => !ut[x]);
    We(ut), Ae(Tr), E(Bt[0] || ""), ke(!1), Ye(!1), ft(!1), le(!1), ge(!1), nt(null), ot(
      Tr ? {
        tone: "warn",
        text: "草稿分家数据恢复不完整，已禁止直接发送，请逐封核对并重新确认后再发。"
      } : null
    ), U(`idem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const Dt = e != null && e.botId ? k.find((x) => x.id === e.botId) : void 0, mr = Ne === "bot" && ((Lt = Dt == null ? void 0 : Dt.businessCard) != null && Lt.autoAppendSignature) ? Dt.businessCard.signatureText.trim() : "";
    it.current = {
      subject: ae,
      body: he,
      attKey: De.map((x) => `${x.id}:${x.sha256}`).join(","),
      senderKey: Ne === "bot" ? `bot:${(e == null ? void 0 : e.botId) || ""}` : "human",
      sigText: mr
    }, Ot.current = !0;
  }, [t, e, l]);
  const $t = Le(() => Kn(xe), [xe]), Mt = Le(
    () => R.map((O) => `${O.id}:${O.sha256}`).join(","),
    [R]
  ), wt = Le(() => {
    var O, W;
    return B !== "bot" || !D ? "" : ((W = (O = Se == null ? void 0 : Se.businessCard) == null ? void 0 : O.signatureText) == null ? void 0 : W.trim()) || "";
  }, [B, D, Se]), er = B === "bot" ? `bot:${q}` : "human";
  rt(() => {
    if (!t || !Ot.current) return;
    const O = it.current, W = O.subject !== ee, ae = O.body !== Re, he = O.attKey !== Mt, De = O.senderKey !== er || O.sigText !== wt;
    !W && !ae && !he && !De || (it.current = {
      subject: ee,
      body: Re,
      attKey: Mt,
      senderKey: er,
      sigText: wt
    }, We((Ne) => {
      if (Object.keys(Ne).length === 0) return Ne;
      const je = {};
      for (const [vt, ut] of Object.entries(Ne)) {
        const Bt = W && !ut.subjectCustomized, Tr = ae && !ut.bodyCustomized, Dt = he && !ut.attachmentsCustomized;
        if (!Bt && !Tr && !Dt && !De) {
          je[vt] = ut;
          continue;
        }
        const mr = ut.humanConfirmed;
        je[vt] = {
          ...ut,
          subject: Bt ? ee : ut.subject,
          body: Tr ? Re : ut.body,
          attachments: Dt ? R.map((St) => ({ ...St })) : ut.attachments,
          humanConfirmed: !1,
          // 共用附件变更或发件身份/Bot/签名档变更时，曾已确认或已定制项必须恢复为待重新核查
          needsRecheck: ut.needsRecheck || Dt && (mr || ut.bodyCustomized || ut.subjectCustomized) || De && (mr || ut.bodyCustomized || ut.subjectCustomized)
        };
      }
      return je;
    }));
  }, [
    t,
    ee,
    Re,
    Mt,
    R,
    er,
    wt
  ]);
  const Pt = (O, W = !0) => {
    let ae = O;
    return wt && !ae.includes(wt) && (ae = ae.trim() ? `${ae.trimEnd()}

${wt}` : wt), W && Oe && (ae = `${ae}

--- 原邮件引文 ---
${Oe}`), ae;
  }, P = (O) => {
    var ae;
    if (_(O), !O) return;
    const W = $.find((he) => he.id === O);
    W && (He(W.subjectTemplate), Ie(W.bodyTemplate), ge(!0), B === "bot" && ((ae = Se == null ? void 0 : Se.businessCard) != null && ae.signatureText) && G(W.appendBotSignature), We((he) => {
      if (Object.keys(he).length === 0) return he;
      const De = {};
      for (const [Ne, je] of Object.entries(he)) {
        const vt = je.humanConfirmed || je.subjectCustomized || je.bodyCustomized;
        De[Ne] = {
          ...je,
          subject: je.subjectCustomized ? je.subject : W.subjectTemplate,
          body: je.bodyCustomized ? je.body : W.bodyTemplate,
          humanConfirmed: !1,
          needsRecheck: je.needsRecheck || vt
        };
      }
      return De;
    }));
  }, fe = (O) => {
    const W = {};
    for (const [ae, he] of Object.entries(O)) {
      const De = {};
      he.subjectCustomized && (De.subject = he.subject), he.bodyCustomized && (De.body = Pt(he.body, !1)), he.attachmentsCustomized && (De.attachments = he.attachments), Object.keys(De).length > 0 && (W[ae] = De);
    }
    return W;
  }, pe = Le(
    () => JSON.stringify(
      Object.entries($e).map(([O, W]) => [
        O,
        W.subjectCustomized,
        W.bodyCustomized,
        W.attachmentsCustomized,
        W.subject,
        W.body,
        W.attachments.map((ae) => `${ae.id}:${ae.sha256}`),
        W.needsRecheck
      ])
    ),
    [$e]
  );
  rt(() => {
    if (!t) return;
    if ($t.length === 0) {
      ze(null);
      return;
    }
    let O = !1;
    const W = fe($e);
    return l.preSendCheck({
      draftId: Y,
      threadId: e == null ? void 0 : e.threadId,
      senderMode: B,
      botId: B === "bot" ? q : void 0,
      recipients: $t,
      cc: Z ? Kn(Z) : [],
      subject: ee,
      body: Pt(Re, !0),
      quotedText: Oe,
      attachments: R,
      perVendorOverrides: Object.keys(W).length ? W : void 0
    }).then((ae) => {
      O || (ze(ae), ae.isCrossVendorRfq && (We((he) => {
        const De = {};
        for (const Ne of ae.isolatedPreviews) {
          const je = he[Ne.recipientEmail];
          je ? De[Ne.recipientEmail] = {
            ...je,
            subject: je.subjectCustomized ? je.subject : ee,
            body: je.bodyCustomized ? je.body : Re,
            attachments: je.attachmentsCustomized ? je.attachments : Ne.attachments.map((vt) => ({ ...vt })),
            systemChecked: Ne.systemChecked
          } : De[Ne.recipientEmail] = {
            subject: ee,
            body: Re,
            attachments: Ne.attachments.map((vt) => ({ ...vt })),
            customized: !1,
            subjectCustomized: !1,
            bodyCustomized: !1,
            attachmentsCustomized: !1,
            systemChecked: Ne.systemChecked,
            humanConfirmed: !1,
            needsRecheck: !1
          };
        }
        return De;
      }), E(
        (he) => {
          var De;
          return ae.isolatedPreviews.some((Ne) => Ne.recipientEmail === he) ? he : ((De = ae.isolatedPreviews[0]) == null ? void 0 : De.recipientEmail) || "";
        }
      )));
    }), () => {
      O = !0;
    };
  }, [
    t,
    l,
    Y,
    e == null ? void 0 : e.threadId,
    B,
    q,
    $t.join(","),
    Z,
    ee,
    Re,
    wt,
    Oe,
    Mt,
    pe
  ]);
  const ne = Le(
    () => $.find((O) => O.id === j) ?? null,
    [$, j]
  ), st = Le(() => {
    if (!(ne != null && ne.visualDesign)) return null;
    try {
      return ed(ne.visualDesign);
    } catch {
      return null;
    }
  }, [ne]), Ke = () => {
    var W, ae;
    const O = Y.trim() || pt.current || ((W = e == null ? void 0 : e.draftId) == null ? void 0 : W.trim()) || `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    return pt.current || (pt.current = O), {
      id: O,
      mode: (e == null ? void 0 : e.mode) || "new",
      threadId: (ae = e == null ? void 0 : e.threadId) != null && ae.trim() ? e.threadId.trim() : void 0,
      senderMode: B,
      // Bug-3 fix: NEVER pass empty string botId (triggers PG FK violation on compose_drafts.bot_id)
      botId: B === "bot" && q.trim() ? q.trim() : void 0,
      to: xe ?? "",
      cc: Z.trim() ? Z.trim() : void 0,
      subject: ee ?? "",
      body: Re ?? "",
      quotedText: Oe.trim() ? Oe : void 0,
      attachments: R,
      botOriginated: ye,
      approvedByHuman: !1,
      // P0-1：完整持久化每封独立正文、独立附件与审核状态
      perVendorOverrides: Object.keys($e).length > 0 ? $e : void 0
    };
  }, tt = !!(xe.trim() || ee.trim() || Re.trim() || R.length > 0);
  rt(() => {
    if (!t || !qe || !tt || v) return;
    let O = !1;
    const W = setTimeout(() => {
      const ae = Ke();
      l.saveDraft(ae).then((he) => {
        O || (he != null && he.id && he.id !== pt.current && (pt.current = he.id, se(he.id)), nt("已自动保存草稿"), ge(!1), n({ savedDraftId: (he == null ? void 0 : he.id) || ae.id }));
      }).catch((he) => {
        if (O) return;
        const De = he instanceof Error && he.message ? `（${he.message}）` : "";
        nt(`自动保存失败${De}，请点击“存草稿”重试`);
      });
    }, 600);
    return () => {
      O = !0, clearTimeout(W);
    };
  }, [
    t,
    qe,
    tt,
    v,
    Y,
    B,
    q,
    xe,
    Z,
    ee,
    Re,
    Mt,
    pe
  ]);
  const Ct = (O, W, ae) => {
    ge(!0), We((he) => {
      const De = he[O] || {
        subject: ee,
        body: Re,
        attachments: R.map((vt) => ({ ...vt })),
        customized: !1,
        subjectCustomized: !1,
        bodyCustomized: !1,
        attachmentsCustomized: !1,
        systemChecked: !0,
        humanConfirmed: !1,
        needsRecheck: !1
      }, Ne = W === "subject" ? !0 : De.subjectCustomized, je = W === "body" ? !0 : De.bodyCustomized;
      return {
        ...he,
        [O]: {
          ...De,
          [W]: ae,
          subjectCustomized: Ne,
          bodyCustomized: je,
          customized: Ne || je || De.attachmentsCustomized,
          // 改一封仅要求该封重审，且重置本人确认（不影响其他已确认封，也不固化未改过的附件）
          needsRecheck: !0,
          humanConfirmed: !1
        }
      };
    });
  }, y = async (O) => {
    const W = $e[O];
    if (!W) return;
    const ae = W.subjectCustomized ? W.subject : ee, he = W.bodyCustomized ? W.body : Re, De = W.attachmentsCustomized ? W.attachments : R, Ne = await l.preSendCheck({
      draftId: Y,
      senderMode: B,
      botId: B === "bot" ? q : void 0,
      recipients: [O],
      subject: ae,
      body: Pt(he, !1),
      attachments: De
    });
    ge(!0), We((je) => ({
      ...je,
      [O]: {
        ...je[O],
        subject: ae,
        body: he,
        attachments: De.map((vt) => ({ ...vt })),
        needsRecheck: !1,
        systemChecked: Ne.canSendImmediately,
        humanConfirmed: Ne.canSendImmediately
      }
    })), Ne.highRiskDualApproval && ze(
      (je) => je ? {
        ...je,
        canSendImmediately: !1,
        blockedReason: Ne.blockedReason,
        highRiskDualApproval: Ne.highRiskDualApproval
      } : Ne
    );
  }, Q = (O) => {
    ge(!0), Ae(!1), We((W) => {
      const ae = W[O];
      return !ae || ae.needsRecheck || !ae.systemChecked ? W : {
        ...W,
        [O]: {
          ...ae,
          humanConfirmed: !0
        }
      };
    });
  }, Te = !!(K != null && K.isCrossVendorRfq && K.isolatedPreviews.length >= 2), Ve = Te && Object.values($e).some((O) => O.needsRecheck), Ze = !Te || K.isolatedPreviews.length > 0 && K.isolatedPreviews.every((O) => {
    const W = $e[O.recipientEmail];
    return !!(W && W.systemChecked && !W.needsRecheck && W.humanConfirmed);
  }), ht = async () => {
    try {
      const O = await l.saveDraft(Ke());
      return ge(!1), nt("草稿已保存"), ot({ tone: "info", text: "草稿已保存（含分家独立内容与审核状态），可在草稿箱继续编辑。" }), n({ savedDraftId: O.id, message: "草稿已保存" }), !0;
    } catch (O) {
      return ot({
        tone: "error",
        text: O instanceof Error ? `保存草稿失败：${O.message}` : "保存草稿失败，已保留窗口防丢稿"
      }), !1;
    }
  }, tr = async (O) => {
    if (O) {
      r(!0);
      return;
    }
    qe && tt && !te && !await ht() || r(!1);
  }, kt = () => {
    ge(!0);
    const O = {
      id: `att_local_${Date.now()}`,
      name: `询价技术参数说明_${R.length + 1}.pdf`,
      sizeLabel: "128 KB",
      sha256: "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae",
      contentType: "application/pdf"
    };
    ue((W) => [...W, O]);
  }, _t = async () => {
    if (!(et || te || v)) {
      if ($t.length === 0) {
        ot({ tone: "error", text: "请先填写至少一个有效的收件人邮箱地址。" });
        return;
      }
      if (lt) {
        ot({
          tone: "warn",
          text: "草稿恢复不完整，已禁止发送，请逐封核对并确认后再发。"
        });
        return;
      }
      if (Ve) {
        ot({
          tone: "warn",
          text: "您修改了其中一封独立询价邮件，请先完成该封核查后再发送。"
        });
        return;
      }
      if (!Ze) {
        ot({
          tone: "warn",
          text: "跨供应商询价需逐封点开并完成“本人确认本封”后方可发送。"
        });
        return;
      }
      ft(!0), ot(null);
      try {
        const O = fe($e), W = await l.preSendCheck({
          draftId: Y,
          threadId: e == null ? void 0 : e.threadId,
          senderMode: B,
          botId: B === "bot" ? q : void 0,
          recipients: $t,
          cc: Z ? Kn(Z) : [],
          subject: ee || "(无主题)",
          body: Pt(Re, !0),
          quotedText: Oe,
          attachments: R,
          perVendorOverrides: Object.keys(O).length ? O : void 0
        });
        if (!W.canSendImmediately) {
          ze(W), ot({ tone: "warn", text: W.blockedReason || "发前核查未通过，已暂停发送" });
          return;
        }
        const ae = [];
        let he = !1;
        for (const De of W.isolatedPreviews) {
          const Ne = De.approvalFreeze;
          if (!Ne) {
            ot({ tone: "warn", text: "缺少审批冻结快照，已拦截发送。" });
            return;
          }
          const je = await l.sendMailAction(Ne.actionId, {
            approval_id: Ne.approvalId,
            expected_binding_digest: Ne.bindingDigest,
            idempotency_key: `${I}:${De.recipientEmail}`,
            fencing_epoch: Ne.fencingEpoch
          });
          if (je.blocked) {
            ot({ tone: "warn", text: je.message });
            return;
          }
          je.actions.some((vt) => vt.state === "in_flight_unknown") && (he = !0);
          for (const vt of je.createdThreads)
            ae.push(vt.id);
        }
        if (ge(!1), he) {
          le(!0), ot({
            tone: "warn",
            text: po
          }), n({
            createdThreadId: ae[0],
            message: po
          });
          return;
        }
        n({
          createdThreadId: ae[0],
          message: W.isCrossVendorRfq ? `已按单家隔离原则分别发送 ${ae.length} 封独立询价邮件` : "邮件已提交，服务商已受理"
        }), r(!1);
      } catch (O) {
        ot({
          tone: "error",
          text: O instanceof Error ? O.message : "发送失败，请稍后再试"
        });
      } finally {
        ft(!1);
      }
    }
  }, Fn = (e == null ? void 0 : e.mode) === "reply" ? "回复邮件" : (e == null ? void 0 : e.mode) === "reply_all" ? "全部回复" : (e == null ? void 0 : e.mode) === "forward" ? "转发邮件" : "写邮件";
  return /* @__PURE__ */ a(Gt, { open: t, onOpenChange: (O) => void tr(O), children: /* @__PURE__ */ a(Xt, { container: p, children: /* @__PURE__ */ i(
    "div",
    {
      className: "torchlink-mount-root",
      "data-torchling-theme": "v3",
      "data-theme": m,
      "data-host-tokens": C ? "inherited" : "fallback",
      children: [
        /* @__PURE__ */ a(
          Yt,
          {
            className: "fixed inset-0 z-[100] bg-[var(--overlay)] backdrop-blur-[1px]",
            style: { position: "fixed", inset: 0, zIndex: 100 }
          }
        ),
        /* @__PURE__ */ a(
          "div",
          {
            "data-testid": "torchlink-dialog-stage",
            className: "fixed inset-0 z-[110] flex items-center justify-center p-4 pointer-events-none",
            style: {
              position: "fixed",
              inset: 0,
              zIndex: 110,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "16px",
              pointerEvents: "none"
            },
            children: /* @__PURE__ */ i(
              Kt,
              {
                "aria-describedby": void 0,
                className: "relative pointer-events-auto w-[95vw] max-w-2xl max-h-[90vh] flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl",
                style: { position: "relative", pointerEvents: "auto" },
                children: [
                  /* @__PURE__ */ i("div", { className: "shrink-0 flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                    /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-2 min-w-0", children: [
                      /* @__PURE__ */ a(Jt, { className: "text-sm font-bold text-[var(--foreground)]", children: Fn }),
                      ye && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--info-bg)] border border-[var(--info-border)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--info-fg)]", children: "由助手起草，等你确认" }),
                      Je && /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--muted-foreground)]", children: Je })
                    ] }),
                    /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        "aria-label": "关闭写信窗口",
                        onClick: () => void tr(!1),
                        className: "rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                        children: /* @__PURE__ */ a(Tt, { className: "w-4 h-4 shrink-0" })
                      }
                    )
                  ] }),
                  /* @__PURE__ */ i(
                    "div",
                    {
                      "data-testid": "compose-dialog-scroll-body",
                      className: "flex-1 min-h-0 overflow-y-auto p-5 space-y-3.5",
                      children: [
                        v && /* @__PURE__ */ a(
                          "div",
                          {
                            role: "alert",
                            className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3.5 py-2.5 text-xs text-[var(--destructive-fg)]",
                            children: "控制面连接已中断，离线期间已暂停发送（可先保存草稿，或使用服务商后台逃生卡核对）。"
                          }
                        ),
                        Wt ? /* @__PURE__ */ i("div", { className: "space-y-2", children: [
                          /* @__PURE__ */ i(
                            "div",
                            {
                              "data-testid": "compose-sender-selector-row",
                              className: `grid grid-cols-1 gap-3 ${B === "bot" ? "sm:grid-cols-2" : ""}`,
                              children: [
                                /* @__PURE__ */ i("div", { children: [
                                  /* @__PURE__ */ a(
                                    "label",
                                    {
                                      htmlFor: "compose-sender-mode",
                                      className: "block text-xs font-semibold text-[var(--muted-foreground)] mb-1",
                                      children: "发件身份"
                                    }
                                  ),
                                  /* @__PURE__ */ i(
                                    "select",
                                    {
                                      id: "compose-sender-mode",
                                      value: B,
                                      onChange: (O) => {
                                        de(O.target.value), ge(!0);
                                      },
                                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                                      children: [
                                        /* @__PURE__ */ i("option", { value: "human", children: [
                                          "我本人发送（",
                                          Me,
                                          "）"
                                        ] }),
                                        /* @__PURE__ */ a("option", { value: "bot", children: "使用协作 Bot 代发" })
                                      ]
                                    }
                                  )
                                ] }),
                                B === "bot" && /* @__PURE__ */ i("div", { children: [
                                  /* @__PURE__ */ a(
                                    "label",
                                    {
                                      htmlFor: "compose-bot-select",
                                      className: "block text-xs font-semibold text-[var(--muted-foreground)] mb-1",
                                      children: "选择代发 Bot"
                                    }
                                  ),
                                  /* @__PURE__ */ a(
                                    "select",
                                    {
                                      id: "compose-bot-select",
                                      value: q,
                                      onChange: (O) => {
                                        L(O.target.value), ge(!0);
                                      },
                                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                                      children: k.map((O) => /* @__PURE__ */ i("option", { value: O.id, children: [
                                        O.name,
                                        "（",
                                        O.status === "active" ? "运行中" : O.status === "pending_approval" ? "待批准 · 不可代发" : "已停用",
                                        "）"
                                      ] }, O.id))
                                    }
                                  )
                                ] })
                              ]
                            }
                          ),
                          /* @__PURE__ */ i(
                            "div",
                            {
                              "data-testid": "compose-sender-address",
                              className: "flex flex-wrap items-center gap-x-2 gap-y-0.5 w-full rounded-[10px] bg-[var(--muted)] px-3 py-1.5 text-xs text-[var(--muted-foreground)]",
                              children: [
                                /* @__PURE__ */ a("span", { className: "font-medium shrink-0", children: B === "bot" ? "当前代发邮箱：" : "发件邮箱：" }),
                                /* @__PURE__ */ a("span", { className: "font-mono font-medium text-[var(--foreground)] break-all", children: V })
                              ]
                            }
                          )
                        ] }) : /* @__PURE__ */ i("div", { className: "space-y-1", children: [
                          /* @__PURE__ */ a("div", { className: "text-xs font-semibold text-[var(--muted-foreground)]", children: "发件身份" }),
                          /* @__PURE__ */ i(
                            "div",
                            {
                              "data-testid": "compose-single-sender-identity",
                              className: "flex flex-wrap items-center gap-x-2 gap-y-1 w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]",
                              children: [
                                /* @__PURE__ */ a("span", { className: "inline-flex items-center rounded-md bg-[var(--primary-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--gold-fg)] shrink-0", children: Me }),
                                /* @__PURE__ */ a(
                                  "span",
                                  {
                                    "data-testid": "compose-sender-address",
                                    className: "font-mono text-sm text-[var(--foreground)] break-all",
                                    children: f.mailboxAddress
                                  }
                                )
                              ]
                            }
                          )
                        ] }),
                        (K == null ? void 0 : K.botNotApprovedError) && /* @__PURE__ */ i(
                          "div",
                          {
                            role: "alert",
                            className: "flex items-start gap-2 rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3.5 py-2.5 text-xs text-[var(--destructive-fg)]",
                            children: [
                              /* @__PURE__ */ a(pl, { className: "w-4 h-4 shrink-0 mt-0.5 text-[var(--destructive)]" }),
                              /* @__PURE__ */ a("span", { children: K.botNotApprovedError })
                            ]
                          }
                        ),
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "compose-to",
                              className: "block text-xs font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "收件人（多个不同供应商地址用逗号分隔，将分别发送，供应商之间互不可见）"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "input",
                            {
                              id: "compose-to",
                              type: "text",
                              value: xe,
                              onChange: (O) => {
                                oe(O.target.value), ge(!0);
                              },
                              placeholder: "例如：sales@huaneng.example",
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        Z && /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "compose-cc",
                              className: "block text-xs font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "抄送"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "input",
                            {
                              id: "compose-cc",
                              type: "text",
                              value: Z,
                              onChange: (O) => {
                                ce(O.target.value), ge(!0);
                              },
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        $.length > 0 && /* @__PURE__ */ i("div", { className: "space-y-2 rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] px-3 py-2", children: [
                          /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-2", children: [
                            /* @__PURE__ */ a(
                              "label",
                              {
                                htmlFor: "compose-template-select",
                                className: "text-xs font-semibold text-[var(--muted-foreground)] shrink-0",
                                children: "套用模板"
                              }
                            ),
                            /* @__PURE__ */ i(
                              "select",
                              {
                                id: "compose-template-select",
                                "aria-label": "套用邮件模板",
                                value: j,
                                onChange: (O) => {
                                  P(O.target.value), A(!1);
                                },
                                className: "flex-1 min-w-[180px] rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                                children: [
                                  /* @__PURE__ */ a("option", { value: "", children: "选择常用邮件模板（一键填充主题与正文）..." }),
                                  $.map((O) => /* @__PURE__ */ i("option", { value: O.id, children: [
                                    O.name,
                                    O.visualDesign ? " [品牌视觉信纸]" : "",
                                    " — ",
                                    O.subjectTemplate
                                  ] }, O.id))
                                ]
                              }
                            ),
                            st && /* @__PURE__ */ i(
                              "button",
                              {
                                type: "button",
                                onClick: () => A((O) => !O),
                                className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--gold-border)] bg-[var(--gold-bg)] px-2.5 py-1.5 text-xs font-semibold text-[var(--gold-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
                                children: [
                                  /* @__PURE__ */ a(Ra, { className: "w-3.5 h-3.5 shrink-0" }),
                                  S ? "收起视觉信纸预览" : "预览视觉信纸"
                                ]
                              }
                            )
                          ] }),
                          S && st && /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-2", children: /* @__PURE__ */ a(
                            "iframe",
                            {
                              title: "写信视觉信纸预览",
                              sandbox: "",
                              referrerPolicy: "no-referrer",
                              srcDoc: st,
                              className: "w-full h-[260px] rounded border border-[var(--border)] bg-white"
                            }
                          ) })
                        ] }),
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "compose-subject",
                              className: "block text-xs font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "主题"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "input",
                            {
                              id: "compose-subject",
                              type: "text",
                              value: ee,
                              onChange: (O) => {
                                He(O.target.value), ge(!0);
                              },
                              placeholder: "请输入邮件主题",
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        /* @__PURE__ */ i("div", { children: [
                          /* @__PURE__ */ a(
                            "label",
                            {
                              htmlFor: "compose-body",
                              className: "block text-xs font-semibold text-[var(--muted-foreground)] mb-1",
                              children: "正文"
                            }
                          ),
                          /* @__PURE__ */ a(
                            "textarea",
                            {
                              id: "compose-body",
                              rows: 4,
                              value: Re,
                              onChange: (O) => {
                                Ie(O.target.value), ge(!0);
                              },
                              placeholder: "请输入邮件内容...",
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] leading-relaxed focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        B === "bot" && ((Yr = Se == null ? void 0 : Se.businessCard) == null ? void 0 : Yr.signatureText) && /* @__PURE__ */ i("div", { className: "rounded-[14px] border border-[var(--jade-border)] bg-[var(--jade-bg)] p-3 space-y-2 text-xs", children: [
                          /* @__PURE__ */ i("label", { className: "inline-flex items-center gap-2 font-semibold text-[var(--jade-fg)] cursor-pointer", children: [
                            /* @__PURE__ */ a(
                              "input",
                              {
                                type: "checkbox",
                                "aria-label": "附带 Bot 电子名片签名档",
                                checked: D,
                                onChange: (O) => {
                                  G(O.target.checked), ge(!0);
                                },
                                className: "shrink-0"
                              }
                            ),
                            "附带 Bot 电子名片签名档（",
                            Se.name,
                            " · ",
                            Se.mailbox,
                            "）"
                          ] }),
                          D && /* @__PURE__ */ a(
                            "pre",
                            {
                              "data-testid": "compose-bot-signature-preview",
                              className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-3 py-2 font-sans text-[11px] text-[var(--muted-foreground)] whitespace-pre-wrap leading-relaxed",
                              children: Se.businessCard.signatureText
                            }
                          )
                        ] }),
                        Oe && /* @__PURE__ */ i("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-3 text-xs text-[var(--muted-foreground)]", children: [
                          /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "原邮件引文预览" }),
                          /* @__PURE__ */ a("div", { className: "whitespace-pre-wrap line-clamp-4", children: Oe })
                        ] }),
                        /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-2", children: [
                          /* @__PURE__ */ i(
                            "button",
                            {
                              type: "button",
                              onClick: kt,
                              className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                              children: [
                                /* @__PURE__ */ a(ul, { className: "w-3.5 h-3.5 shrink-0" }),
                                "添加询价附件"
                              ]
                            }
                          ),
                          R.map((O) => /* @__PURE__ */ i(
                            "span",
                            {
                              className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-2.5 py-1 text-xs text-[var(--foreground)]",
                              children: [
                                /* @__PURE__ */ a(Ia, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
                                O.name,
                                " (",
                                O.sizeLabel,
                                ")",
                                /* @__PURE__ */ a(
                                  "button",
                                  {
                                    type: "button",
                                    "aria-label": `移除附件 ${O.name}`,
                                    onClick: () => {
                                      ge(!0), ue((W) => W.filter((ae) => ae.id !== O.id));
                                    },
                                    className: "text-[var(--faint-foreground)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                                    children: /* @__PURE__ */ a(Tt, { className: "w-3 h-3 shrink-0" })
                                  }
                                )
                              ]
                            },
                            O.id
                          ))
                        ] }),
                        Te && K && /* @__PURE__ */ i("div", { className: "rounded-[14px] border border-[var(--info-border)] bg-[var(--info-bg)] p-4 space-y-3", children: [
                          /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                            /* @__PURE__ */ i("div", { className: "text-xs font-bold text-[var(--info-fg)]", children: [
                              "将分别发送 ",
                              K.isolatedPreviews.length,
                              " 封 · 逐封查看（单家完全隔离）"
                            ] }),
                            /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--info-fg)] opacity-90", children: "每家仅见本方地址、引文与附件；需逐封查看并由本人确认后方可发送" })
                          ] }),
                          /* @__PURE__ */ a("div", { className: "flex flex-wrap gap-1.5", role: "tablist", "aria-label": "逐封独立预览", children: K.isolatedPreviews.map((O, W) => {
                            const ae = $e[O.recipientEmail], he = we === O.recipientEmail;
                            return /* @__PURE__ */ i(
                              "button",
                              {
                                type: "button",
                                role: "tab",
                                "aria-selected": he,
                                onClick: () => E(O.recipientEmail),
                                className: `inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium border whitespace-nowrap shrink-0 ${he ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" : "bg-[var(--card)] text-[var(--foreground)] border-[var(--input)] hover:bg-[var(--muted)]"}`,
                                children: [
                                  /* @__PURE__ */ i("span", { children: [
                                    "第 ",
                                    W + 1,
                                    " 封 · ",
                                    O.vendorName
                                  ] }),
                                  ae != null && ae.needsRecheck ? /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--warning-bg)] text-[var(--warning-fg)] px-1.5 text-[10px]", children: "需重审" }) : ae != null && ae.humanConfirmed ? /* @__PURE__ */ i("span", { className: "inline-flex items-center gap-0.5 text-[10px] opacity-95", children: [
                                    /* @__PURE__ */ a(pa, { className: "w-3 h-3 shrink-0" }),
                                    "本人已确认"
                                  ] }) : /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--muted)] text-[var(--muted-foreground)] px-1.5 text-[10px]", children: "待本人确认" })
                                ]
                              },
                              O.recipientEmail
                            );
                          }) }),
                          we && $e[we] && /* @__PURE__ */ i(
                            "div",
                            {
                              role: "tabpanel",
                              className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-3.5 space-y-2.5",
                              children: [
                                /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center justify-between gap-2 text-xs", children: [
                                  /* @__PURE__ */ i("span", { className: "font-semibold text-[var(--foreground)]", children: [
                                    "独立收件人：",
                                    we
                                  ] }),
                                  /* @__PURE__ */ i("span", { className: "text-[11px] text-[var(--muted-foreground)]", children: [
                                    "系统检查：",
                                    $e[we].systemChecked ? "已通过" : "未通过",
                                    " ｜ 本人确认：",
                                    $e[we].humanConfirmed ? "已确认" : "待确认"
                                  ] })
                                ] }),
                                /* @__PURE__ */ i("div", { children: [
                                  /* @__PURE__ */ a(
                                    "label",
                                    {
                                      htmlFor: "vendor-override-subject",
                                      className: "block text-[11px] font-medium text-[var(--muted-foreground)] mb-1",
                                      children: "本封独立主题"
                                    }
                                  ),
                                  /* @__PURE__ */ a(
                                    "input",
                                    {
                                      id: "vendor-override-subject",
                                      type: "text",
                                      value: $e[we].subject,
                                      onChange: (O) => Ct(we, "subject", O.target.value),
                                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                                    }
                                  )
                                ] }),
                                /* @__PURE__ */ i("div", { children: [
                                  /* @__PURE__ */ a(
                                    "label",
                                    {
                                      htmlFor: "vendor-override-body",
                                      className: "block text-[11px] font-medium text-[var(--muted-foreground)] mb-1",
                                      children: "本封独立正文"
                                    }
                                  ),
                                  /* @__PURE__ */ a(
                                    "textarea",
                                    {
                                      id: "vendor-override-body",
                                      rows: 3,
                                      value: $e[we].body,
                                      onChange: (O) => Ct(we, "body", O.target.value),
                                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                                    }
                                  )
                                ] }),
                                wt && /* @__PURE__ */ i(
                                  "div",
                                  {
                                    "data-testid": "vendor-effective-signature-preview",
                                    className: "rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-2.5 py-2 text-[11px] text-[var(--jade-fg)]",
                                    children: [
                                      /* @__PURE__ */ a("div", { className: "font-semibold mb-1", children: "本封发送时自动附带的 Bot 电子名片签名档预览" }),
                                      /* @__PURE__ */ a("pre", { className: "font-sans whitespace-pre-wrap leading-relaxed opacity-90", children: wt })
                                    ]
                                  }
                                ),
                                $e[we].attachments.length > 0 && /* @__PURE__ */ i("div", { className: "flex flex-wrap gap-1.5 text-[11px] text-[var(--muted-foreground)]", children: [
                                  /* @__PURE__ */ a("span", { children: "本封附件：" }),
                                  $e[we].attachments.map((O) => /* @__PURE__ */ a(
                                    "span",
                                    {
                                      className: "rounded bg-[var(--muted)] px-2 py-0.5 font-medium text-[var(--foreground)]",
                                      children: O.name
                                    },
                                    O.id
                                  ))
                                ] }),
                                $e[we].needsRecheck ? /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--warning-bg)] border border-[var(--warning-border)] px-3 py-2 text-xs text-[var(--warning-fg)]", children: [
                                  /* @__PURE__ */ a("span", { children: "本封内容已修改，仅需重新核查这一封（其余封保持原状态）。" }),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      onClick: () => void y(we),
                                      className: "rounded-[10px] bg-[var(--primary)] px-2.5 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                                      children: "重新核查本封"
                                    }
                                  )
                                ] }) : $e[we].humanConfirmed ? null : /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--info-bg)] border border-[var(--info-border)] px-3 py-2 text-xs text-[var(--info-fg)]", children: [
                                  /* @__PURE__ */ a("span", { children: "请核对本封地址、正文与附件后，点击确认本封内容。" }),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      onClick: () => Q(we),
                                      className: "rounded-[10px] bg-[var(--primary)] px-2.5 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                                      children: "本人确认本封"
                                    }
                                  )
                                ] })
                              ]
                            }
                          )
                        ] }),
                        (K == null ? void 0 : K.highRiskDualApproval) && /* @__PURE__ */ i(
                          "div",
                          {
                            role: "alert",
                            className: "rounded-[14px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3.5 text-xs text-[var(--warning-fg)] space-y-2",
                            children: [
                              /* @__PURE__ */ i("div", { className: "flex items-start justify-between gap-2", children: [
                                /* @__PURE__ */ i("div", { className: "flex items-start gap-2", children: [
                                  /* @__PURE__ */ a(fn, { className: "w-4 h-4 text-[var(--warning)] shrink-0 mt-0.5" }),
                                  /* @__PURE__ */ i("div", { children: [
                                    /* @__PURE__ */ a("div", { className: "font-semibold", children: "这句话可能表示同意留货，已暂停自动回复与直接发送" }),
                                    /* @__PURE__ */ i("p", { className: "mt-1 opacity-90", children: [
                                      "已同步提交",
                                      " ",
                                      /* @__PURE__ */ a("strong", { children: K.highRiskDualApproval.routedTo.join(" 与 ") }),
                                      " ",
                                      "共同确认；切换为本人发送或等待超时均不会自动放行。"
                                    ] })
                                  ] })
                                ] }),
                                /* @__PURE__ */ a(
                                  "button",
                                  {
                                    type: "button",
                                    onClick: () => ke((O) => !O),
                                    className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                                    children: H ? "收起原话" : "查看原话"
                                  }
                                )
                              ] }),
                              H && /* @__PURE__ */ i("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--warning-border)] px-3 py-2 text-xs text-[var(--foreground)]", children: [
                                "触发原话：",
                                K.highRiskDualApproval.originalQuote
                              ] })
                            ]
                          }
                        ),
                        at && /* @__PURE__ */ a(
                          "div",
                          {
                            role: "status",
                            className: `rounded-[10px] border px-3.5 py-2.5 text-xs ${at.tone === "error" ? "border-[var(--destructive-border)] bg-[var(--destructive-bg)] text-[var(--destructive-fg)]" : at.tone === "warn" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]"}`,
                            children: at.text
                          }
                        )
                      ]
                    }
                  ),
                  /* @__PURE__ */ i(
                    "div",
                    {
                      "data-testid": "compose-dialog-footer",
                      className: "shrink-0 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] bg-[var(--dialog)] px-5 py-3",
                      children: [
                        /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-3 text-xs text-[var(--muted-foreground)]", children: [
                          /* @__PURE__ */ a("span", { children: B === "bot" && Se ? `由 ${Se.name} 起草/代发，需您明确点击确认` : "由您本人身份发送" }),
                          !1
                        ] }),
                        /* @__PURE__ */ i("div", { className: "flex items-center gap-2 shrink-0", children: [
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              onClick: () => void ht(),
                              className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                              children: "存草稿"
                            }
                          ),
                          /* @__PURE__ */ i(
                            "button",
                            {
                              type: "button",
                              disabled: v || et || te || lt || !!(K != null && K.highRiskDualApproval) || !!(K != null && K.botNotApprovedError) || Ve || !Ze,
                              onClick: () => void _t(),
                              className: "inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
                              children: [
                                /* @__PURE__ */ a(ml, { className: "w-3.5 h-3.5 shrink-0" }),
                                te ? "正在核对，请勿重发" : v ? "控制面离线 · 暂停发送" : Te && K ? `分别发送 ${K.isolatedPreviews.length} 封` : "发送邮件"
                              ]
                            }
                          )
                        ] })
                      ]
                    }
                  )
                ]
              }
            )
          }
        )
      ]
    }
  ) }) });
}
function qs({
  health: t,
  onRetry: e,
  defaultOpenEscapeCard: r = !1
}) {
  const [n, o] = w(r);
  return t.status !== "offline" ? null : /* @__PURE__ */ i(Zt, { children: [
    /* @__PURE__ */ i(
      "div",
      {
        role: "alert",
        className: "flex flex-wrap items-center justify-between gap-3 bg-[var(--destructive-fill)] px-4 py-2 text-xs text-[var(--destructive-foreground)] shrink-0",
        children: [
          /* @__PURE__ */ i("div", { className: "flex items-center gap-2 font-semibold min-w-0", children: [
            /* @__PURE__ */ a(bs, { className: "w-4 h-4 shrink-0" }),
            /* @__PURE__ */ a("span", { children: t.offlineMessage || "连接已中断 · 界面离线不代表 Bot 已停发" }),
            /* @__PURE__ */ i("span", { className: "font-normal opacity-90", children: [
              "（上次心跳：",
              t.lastHeartbeatAt,
              "）"
            ] })
          ] }),
          /* @__PURE__ */ i("div", { className: "flex items-center gap-2 shrink-0", children: [
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                onClick: () => o(!0),
                className: "rounded-[10px] bg-[var(--card)] px-3 py-1 text-xs font-bold text-[var(--destructive)] hover:opacity-90 whitespace-nowrap shrink-0",
                children: "打开服务商后台逃生卡"
              }
            ),
            e && /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                onClick: e,
                className: "rounded-[10px] border border-white/40 px-2.5 py-1 text-xs font-medium text-[var(--destructive-foreground)] hover:bg-black/15 whitespace-nowrap shrink-0",
                children: "重试连接"
              }
            )
          ] })
        ]
      }
    ),
    n && /* @__PURE__ */ a(
      "div",
      {
        className: "fixed inset-0 z-[110] flex items-center justify-center bg-[var(--overlay)] p-4",
        style: {
          position: "fixed",
          inset: 0,
          zIndex: 110,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "16px"
        },
        children: /* @__PURE__ */ i(
          "div",
          {
            role: "dialog",
            "aria-modal": "true",
            "aria-label": "服务商后台应急逃生卡",
            className: "w-full max-w-lg rounded-[14px] border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] shadow-2xl overflow-hidden",
            children: [
              /* @__PURE__ */ i("div", { className: "flex items-center justify-between border-b border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-5 py-3.5", children: [
                /* @__PURE__ */ i("div", { className: "flex items-center gap-2 text-sm font-bold text-[var(--destructive-fg)]", children: [
                  /* @__PURE__ */ a(bs, { className: "w-4 h-4 text-[var(--destructive)] shrink-0" }),
                  "服务商后台应急逃生卡（预缓存 · 零明文凭据）"
                ] }),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    "aria-label": "关闭逃生卡",
                    onClick: () => o(!1),
                    className: "rounded-lg p-1 text-[var(--destructive-fg)] hover:opacity-80 whitespace-nowrap shrink-0",
                    children: /* @__PURE__ */ a(Tt, { className: "w-4 h-4 shrink-0" })
                  }
                )
              ] }),
              /* @__PURE__ */ i("div", { className: "p-5 space-y-3.5 text-xs text-[var(--muted-foreground)]", children: [
                /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3.5 py-2.5 text-[var(--warning-fg)] font-medium", children: "连接已中断 · 界面离线不代表 Bot 已停发。离线期间当前界面写操作已暂停，请直接登录服务商后台核对已发箱或撤销客户端授权。" }),
                /* @__PURE__ */ i("div", { className: "space-y-1", children: [
                  /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)]", children: t.escapeCard.providerName }),
                  /* @__PURE__ */ i("div", { className: "text-[var(--faint-foreground)]", children: [
                    "预缓存时间：",
                    t.escapeCard.cachedAt,
                    " · ",
                    t.escapeCard.note
                  ] })
                ] }),
                /* @__PURE__ */ i("div", { className: "flex flex-wrap gap-2", children: [
                  /* @__PURE__ */ i(
                    "a",
                    {
                      href: t.escapeCard.webmailUrl,
                      target: "_blank",
                      rel: "noreferrer noopener",
                      className: "inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-3.5 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                      children: [
                        /* @__PURE__ */ a(Ro, { className: "w-3.5 h-3.5 shrink-0" }),
                        "前往服务商网页邮箱"
                      ]
                    }
                  ),
                  /* @__PURE__ */ i(
                    "a",
                    {
                      href: t.escapeCard.adminConsoleUrl,
                      target: "_blank",
                      rel: "noreferrer noopener",
                      className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                      children: [
                        /* @__PURE__ */ a(Ro, { className: "w-3.5 h-3.5 shrink-0" }),
                        "前往企业邮管理后台"
                      ]
                    }
                  )
                ] }),
                /* @__PURE__ */ a("ol", { className: "list-decimal pl-4 space-y-1.5 text-[var(--muted-foreground)]", children: t.escapeCard.emergencySteps.map((s) => /* @__PURE__ */ a("li", { children: s }, s)) })
              ] })
            ]
          }
        )
      }
    )
  ] });
}
function no() {
  return typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}
function ao() {
  if (typeof window > "u" || typeof document > "u") return !1;
  try {
    return window.getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim().length > 0;
  } catch {
    return !1;
  }
}
function Vl(t) {
  const [e, r] = w(no), [n, o] = w(ao);
  return rt(() => {
    if (typeof document > "u" || (o(ao()), t) || (r(no()), typeof MutationObserver > "u")) return;
    const s = new MutationObserver(() => {
      r(no()), o(ao());
    });
    return s.observe(document.documentElement, {
      attributes: !0,
      attributeFilter: ["data-theme", "style", "class"]
    }), () => s.disconnect();
  }, [t]), {
    resolvedTheme: t ?? e,
    hostTokensInherited: t ? !1 : n
  };
}
function Fb({
  adapter: t,
  onNavigateToHostOrgBot: e
}) {
  const [r, n] = w([]), [o, s] = w(!0), [d, l] = w(null);
  return rt(() => {
    let f = !1;
    return s(!0), t.listBots().then((u) => {
      f || (n(u), l(null));
    }).catch((u) => {
      f || l(u instanceof Error ? u.message : "加载企业名片与交接记录失败");
    }).finally(() => {
      f || s(!1);
    }), () => {
      f = !0;
    };
  }, [t]), /* @__PURE__ */ i(
    "div",
    {
      "data-testid": "embedded-verification-ledger",
      className: "h-full overflow-y-auto bg-[var(--background)] p-5 space-y-4",
      children: [
        /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
          /* @__PURE__ */ i("div", { children: [
            /* @__PURE__ */ a("h2", { className: "text-sm font-bold text-[var(--foreground)]", children: "企业名片与交接记录" }),
            /* @__PURE__ */ a("p", { className: "text-xs text-[var(--muted-foreground)] mt-0.5", children: "成员邮箱的创建、审批与停用由组织管理统一维护；此处可查看对外名片状态与历史交接记录。" })
          ] }),
          e && /* @__PURE__ */ i(
            "button",
            {
              type: "button",
              onClick: () => e(),
              className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
              children: [
                "前往组织管理",
                /* @__PURE__ */ a(ps, { className: "w-3.5 h-3.5 shrink-0" })
              ]
            }
          )
        ] }),
        o ? /* @__PURE__ */ a("div", { className: "p-6 text-center text-xs text-[var(--muted-foreground)]", children: "正在加载名片与交接记录…" }) : d ? /* @__PURE__ */ a(
          "div",
          {
            role: "alert",
            className: "rounded-[12px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] p-4 text-xs text-[var(--destructive-fg)]",
            children: d
          }
        ) : r.length === 0 ? /* @__PURE__ */ a("div", { className: "rounded-[14px] bg-[var(--card)] p-6 text-center text-xs text-[var(--muted-foreground)] shadow-[var(--shadow-card)]", children: "当前空间暂无已开通对外邮箱的成员记录。" }) : /* @__PURE__ */ a("div", { className: "grid grid-cols-1 lg:grid-cols-2 gap-3", children: r.map((f) => {
          var h;
          const u = (((h = f.handover) == null ? void 0 : h.revocations) ?? []).filter(
            (b) => Sn(b.state)
          ).length;
          return /* @__PURE__ */ i(
            "div",
            {
              className: "rounded-[14px] bg-[var(--card)] p-4 shadow-[var(--shadow-card)] space-y-2 text-xs",
              children: [
                /* @__PURE__ */ i("div", { className: "flex items-center justify-between gap-2", children: [
                  /* @__PURE__ */ i("div", { className: "min-w-0", children: [
                    /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)] truncate", children: f.name }),
                    /* @__PURE__ */ a("div", { className: "font-mono text-[11px] text-[var(--muted-foreground)] truncate", children: f.mailbox })
                  ] }),
                  e && /* @__PURE__ */ i(
                    "button",
                    {
                      type: "button",
                      onClick: () => e(f.id),
                      className: "inline-flex items-center gap-1 rounded-[8px] bg-[var(--secondary)] px-2.5 py-1 text-[11px] font-semibold text-[var(--secondary-foreground)] hover:opacity-90 whitespace-nowrap shrink-0",
                      children: [
                        "查看成员详情",
                        /* @__PURE__ */ a(ps, { className: "w-3 h-3 shrink-0" })
                      ]
                    }
                  )
                ] }),
                /* @__PURE__ */ i("div", { className: "text-[11px] text-[var(--muted-foreground)]", children: [
                  "对外名片说明：",
                  f.e2PublicCard.selfAssertedNote
                ] }),
                /* @__PURE__ */ i("div", { className: "text-[11px] text-[var(--faint-foreground)] truncate", children: [
                  "安全证书：",
                  f.certificate ? `${f.certificate.status === "active" ? "有效" : "已吊销"} · ${f.certificate.sha256Fingerprint.slice(0, 23)}…` : "未签发"
                ] }),
                /* @__PURE__ */ i("div", { className: "text-[11px] text-[var(--faint-foreground)]", children: [
                  "历史交接记录：",
                  f.handover ? `${f.handover.stoppedAt} 已停用交接（待核通道 ${u} 项）` : "运行中，暂无停用交接记录"
                ] })
              ]
            },
            f.id
          );
        }) })
      ]
    }
  );
}
function Jb({
  adapter: t,
  apiBaseUrl: e = "/api/v1/torchlink",
  hostMode: r = "standalone",
  activeApp: n = "mail",
  onNavigateApp: o,
  onNavigateToHostOrgBot: s,
  readOnlyDeadlines: d,
  milestoneSourceDisconnected: l = !1,
  globalSearch: f,
  onGlobalSearchChange: u,
  theme: h
}) {
  const b = Le(
    () => t ? null : new rf({ baseUrl: e }),
    [t, e]
  ), m = t ?? b, C = r === "torchling-embedded", { resolvedTheme: p, hostTokensInherited: v } = Vl(h), [k, T] = w(null), [$, M] = w(null), [j, _] = w(null), [S, A] = w(null), [D, G] = w(""), [Y, se] = w(void 0), [B, de] = w(!1), [q, L] = w(null), [xe, oe] = w(!1), [Z, ce] = w(
    n === "contacts" ? "contacts" : "mail"
  ), [ee, He] = w(0);
  rt(() => {
    C && (n === "bots" ? s == null || s() : n === "contacts" ? ce("contacts") : n === "mail" && ce("mail"));
  }, [C, n, s]);
  const Re = f ?? D, Ie = u ?? G, Oe = yt(async () => {
    A(null);
    try {
      const be = await m.getSessionMe(), [K, ze] = await Promise.all([
        m.getControlPlaneHealth(),
        m.getMailboxSyncHealth(be.mailboxId)
      ]);
      T(be), M(K), _(ze);
    } catch (be) {
      if (be instanceof Pr && (be.code === "403_FORBIDDEN" || be.code === "401_UNAUTHENTICATED")) {
        A({ code: be.code, message: be.message });
        return;
      }
      M((K) => ({
        status: "offline",
        lastHeartbeatAt: (K == null ? void 0 : K.lastHeartbeatAt) || "冷启动未连通",
        offlineMessage: "连接已中断 · 界面离线不代表 Bot 已停发",
        escapeCard: (K == null ? void 0 : K.escapeCard) || Ju
      }));
    }
  }, [m]);
  rt(() => {
    Oe();
  }, [Oe]), rt(() => {
    if (!$ || !k) return;
    const be = Qu(m, $, {
      intervalMs: 2e4,
      onHealthUpdate: (K) => M(K)
    });
    return be.start(), () => be.stop();
  }, [m, !!$, !!k]);
  const Ge = yt(
    (be, K) => {
      if (C && be === "bots") {
        s == null || s(K == null ? void 0 : K.botId);
        return;
      }
      se(K), C && (be === "contacts" && ce("contacts"), be === "mail" && ce("mail")), o == null || o(be);
    },
    [C, o, s]
  ), R = yt((be) => {
    L(be ?? { mode: "new", senderMode: "human" }), de(!0);
  }, []), ue = Le(() => !k || !$ || !j ? null : {
    adapter: m,
    dataMode: m.mode,
    runtimeMode: m.mode,
    milestoneMode: "torchling_injected",
    milestoneSourceDisconnected: l,
    hostKind: "torchling",
    hostMode: r,
    resolvedTheme: p,
    hostTokensInherited: v,
    session: k,
    controlPlaneHealth: $,
    syncHealth: j,
    activeApp: n,
    globalSearch: Re,
    setGlobalSearch: Ie,
    navigateToApp: Ge,
    navigationParams: Y,
    clearNavigationParams: () => se(void 0),
    openCompose: R,
    composeOpen: B,
    externalReadOnlyDeadlines: d,
    refreshShellHealth: Oe
  }, [
    m,
    k,
    $,
    j,
    n,
    r,
    p,
    v,
    Re,
    Ie,
    Ge,
    Y,
    R,
    B,
    d,
    l,
    Oe
  ]), ye = {
    "data-torchling-theme": "v3",
    "data-theme": p,
    "data-host-mode": r,
    "data-host-tokens": v ? "inherited" : "fallback"
  };
  return S ? /* @__PURE__ */ i(
    "div",
    {
      ...ye,
      role: "alert",
      className: "torchlink-mount-root rounded-[14px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-6 text-center text-sm text-[var(--warning-fg)] space-y-2",
      children: [
        /* @__PURE__ */ a("div", { className: "font-bold", children: S.code === "403_FORBIDDEN" ? C ? "暂无访问权限（403）" : "权限隔离提示（403）" : "登录状态已失效（401）" }),
        /* @__PURE__ */ a("p", { className: "text-xs", children: S.message }),
        /* @__PURE__ */ a(
          "button",
          {
            type: "button",
            onClick: () => void Oe(),
            className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
            children: C ? "重新加载" : "重试连接"
          }
        )
      ]
    }
  ) : ue ? /* @__PURE__ */ a(_a.Provider, { value: ue, children: /* @__PURE__ */ i(
    "div",
    {
      ...ye,
      className: "torchlink-mount-root h-full bg-[var(--background)] text-[var(--foreground)] overflow-hidden flex flex-col",
      children: [
        /* @__PURE__ */ a(qs, { health: $, onRetry: () => void Oe() }),
        C ? /* @__PURE__ */ i(Zt, { children: [
          /* @__PURE__ */ i(
            "div",
            {
              "data-testid": "torchling-embedded-workspace-bar",
              className: "flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-[var(--sidebar)] border-b border-[var(--border)] shrink-0",
              children: [
                /* @__PURE__ */ i("div", { className: "flex items-center gap-1", role: "tablist", "aria-label": "邮箱视图", children: [
                  /* @__PURE__ */ i(
                    "button",
                    {
                      type: "button",
                      role: "tab",
                      "aria-selected": Z === "mail",
                      onClick: () => ce("mail"),
                      className: `inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${Z === "mail" ? "bg-[var(--primary-soft)] text-[var(--gold-fg)]" : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"}`,
                      children: [
                        /* @__PURE__ */ a(ha, { className: "w-3.5 h-3.5 shrink-0" }),
                        "邮件"
                      ]
                    }
                  ),
                  /* @__PURE__ */ i(
                    "button",
                    {
                      type: "button",
                      role: "tab",
                      "aria-selected": Z === "contacts",
                      onClick: () => ce("contacts"),
                      className: `inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${Z === "contacts" ? "bg-[var(--primary-soft)] text-[var(--gold-fg)]" : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"}`,
                      children: [
                        /* @__PURE__ */ a(ta, { className: "w-3.5 h-3.5 shrink-0" }),
                        "联系人"
                      ]
                    }
                  )
                ] }),
                /* @__PURE__ */ i("div", { className: "flex items-center gap-1.5 shrink-0", children: [
                  /* @__PURE__ */ i(
                    "button",
                    {
                      type: "button",
                      onClick: () => oe(!0),
                      className: "inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] shadow-[var(--shadow-card)] hover:bg-[var(--secondary)] whitespace-nowrap shrink-0",
                      children: [
                        /* @__PURE__ */ a(Ia, { className: "w-3.5 h-3.5 text-[var(--tone-gold)] shrink-0" }),
                        "邮件模板"
                      ]
                    }
                  ),
                  /* @__PURE__ */ i(
                    "button",
                    {
                      type: "button",
                      "aria-pressed": Z === "ledger",
                      onClick: () => ce((be) => be === "ledger" ? "mail" : "ledger"),
                      className: `inline-flex items-center gap-1 rounded-[10px] px-2.5 py-1.5 text-[11.5px] font-medium whitespace-nowrap shrink-0 ${Z === "ledger" ? "bg-[var(--primary-soft)] text-[var(--gold-fg)]" : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"}`,
                      children: [
                        /* @__PURE__ */ a(Tn, { className: "w-3.5 h-3.5 shrink-0" }),
                        "企业名片与记录"
                      ]
                    }
                  )
                ] })
              ]
            }
          ),
          /* @__PURE__ */ i("div", { className: "flex-1 min-h-0", children: [
            Z === "mail" && /* @__PURE__ */ a(Bs, { refreshSignal: ee }),
            Z === "contacts" && /* @__PURE__ */ a(zs, { refreshSignal: ee }),
            Z === "ledger" && /* @__PURE__ */ a(
              Fb,
              {
                adapter: m,
                onNavigateToHostOrgBot: s
              }
            )
          ] }),
          /* @__PURE__ */ a(
            bl,
            {
              open: xe,
              onOpenChange: oe,
              onSaved: () => He((be) => be + 1),
              theme: p,
              hostTokensInherited: v
            }
          )
        ] }) : /* @__PURE__ */ i("div", { className: "flex-1 min-h-0", children: [
          n === "mail" && /* @__PURE__ */ a(Bs, { refreshSignal: ee }),
          n === "calendar" && /* @__PURE__ */ a(Ob, { refreshSignal: ee }),
          n === "contacts" && /* @__PURE__ */ a(zs, { refreshSignal: ee }),
          n === "bots" && /* @__PURE__ */ a(Lb, { refreshSignal: ee })
        ] }),
        /* @__PURE__ */ a(
          zb,
          {
            open: B,
            preset: q,
            onOpenChange: de,
            onSentOrSaved: () => He((be) => be + 1),
            theme: p,
            hostTokensInherited: v
          }
        )
      ]
    }
  ) }) : ($ == null ? void 0 : $.status) === "offline" ? /* @__PURE__ */ i(
    "div",
    {
      ...ye,
      className: "torchlink-mount-root rounded-[14px] bg-[var(--card)] text-[var(--foreground)] shadow-[var(--shadow-card)] overflow-hidden",
      children: [
        /* @__PURE__ */ a(
          qs,
          {
            health: $,
            onRetry: () => void Oe(),
            defaultOpenEscapeCard: !0
          }
        ),
        /* @__PURE__ */ a("div", { className: "p-8 text-center text-xs text-[var(--muted-foreground)]", children: C ? "当前邮件服务暂不可用，已切换为离线查看模式。" : "冷启动未能连接控制面，已进入离线逃生模式（写操作已暂停）。" })
      ]
    }
  ) : /* @__PURE__ */ a(
    "div",
    {
      ...ye,
      className: "torchlink-mount-root p-8 text-center text-sm text-[var(--faint-foreground)]",
      children: C ? /* @__PURE__ */ i("div", { className: "mx-auto max-w-md space-y-2.5 py-6", children: [
        /* @__PURE__ */ a("div", { className: "h-3 w-36 mx-auto rounded-full bg-[var(--muted)] animate-pulse" }),
        /* @__PURE__ */ a("div", { className: "text-xs text-[var(--faint-foreground)]", children: "正在加载邮件…" })
      ] }) : "正在加载邮件…"
    }
  );
}
function Ub(t) {
  switch (t) {
    case "active":
      return {
        label: "运行中",
        cls: "bg-[var(--success-bg)] border-[var(--success-border)] text-[var(--success-fg)]"
      };
    case "pending_approval":
      return {
        label: "待审批开通",
        cls: "bg-[var(--warning-bg)] border-[var(--warning-border)] text-[var(--warning-fg)]"
      };
    case "revoking":
      return {
        label: "停用处理中",
        cls: "bg-[var(--warning-bg)] border-[var(--warning-border)] text-[var(--warning-fg)]"
      };
    case "revoked":
      return {
        label: "已停用归档",
        cls: "bg-[var(--muted)] border-[var(--border)] text-[var(--muted-foreground)]"
      };
  }
}
function Qb({
  botId: t,
  adapter: e,
  canEdit: r = !1,
  onOpenMail: n,
  theme: o,
  className: s = ""
}) {
  var Z, ce, ee, He, Re, Ie, Oe, Ge, R, ue, ye, be, K, ze, $e, We, lt;
  const { resolvedTheme: d, hostTokensInherited: l } = Vl(o), [f, u] = w(!0), [h, b] = w(null), [m, C] = w(null), [p, v] = w(null), [k, T] = w([]), [$, M] = w(!1), [j, _] = w(null), S = yt(async () => {
    u(!0), b(null);
    try {
      const Ae = t.trim();
      let we = null;
      if (Ae) {
        const ke = typeof e.listBotIdentities == "function" ? e.listBotIdentities.bind(e) : e.listBots.bind(e);
        we = (await ke({ externalBotId: Ae })).find(
          (Ye) => Ye.externalBotId === Ae || Ye.id === Ae || Ye.internalId === Ae
        ) ?? null, we || (we = (await ke()).find(
          (et) => et.id === Ae || et.internalId === Ae || et.externalBotId === Ae
        ) ?? null);
      }
      if (!we) {
        C(null), v(null), T([]);
        return;
      }
      C(we);
      const [E, H] = await Promise.allSettled([
        e.getBotPublicCardPreview(we.id),
        e.getBotRevocations(we.id)
      ]);
      v(E.status === "fulfilled" ? E.value : null), T(H.status === "fulfilled" ? H.value : []);
    } catch (Ae) {
      b(Ae instanceof Error ? Ae.message : "加载企业邮箱与电子名片失败");
    } finally {
      u(!1);
    }
  }, [e, t]);
  rt(() => {
    S();
  }, [S]);
  const A = Le(() => {
    var Ae, we, E, H, ke, Xe;
    if (m)
      return (Ae = m.businessCard) != null && Ae.cardDesign ? m.businessCard.cardDesign : Jn("minimal_white", {
        orgName: ((we = m.businessCard) == null ? void 0 : we.orgName) || m.org,
        displayName: ((E = m.businessCard) == null ? void 0 : E.displayName) || m.name,
        roleTitle: ((H = m.businessCard) == null ? void 0 : H.roleTitle) || m.role,
        mailbox: m.mailbox,
        verifyPhone: ((ke = m.businessCard) == null ? void 0 : ke.verifyPhone) || "021-5500-9000",
        boundarySummary: ((Xe = m.businessCard) == null ? void 0 : Xe.boundarySummary) || m.forbidden[0]
      });
  }, [m]), D = yt(
    async (Ae, we) => {
      var ft;
      if (!m) return;
      const E = m.businessCard, H = (E == null ? void 0 : E.displayName) || m.name, ke = (E == null ? void 0 : E.roleTitle) || m.role, Xe = (E == null ? void 0 : E.boundarySummary) || m.forbidden.slice(0, 2).join("；") || "仅限一般商务协同", Ye = (E == null ? void 0 : E.verifyPhone) || "021-5500-9000", et = ((ft = we == null ? void 0 : we.signatureText) == null ? void 0 : ft.trim()) || (E == null ? void 0 : E.signatureText) || Ki({
        displayName: H,
        roleTitle: ke,
        orgName: (E == null ? void 0 : E.orgName) || m.org,
        mailbox: m.mailbox,
        verifyPhone: Ye,
        boundarySummary: Xe,
        publicCardUrl: (E == null ? void 0 : E.publicCardUrl) || `https://${m.e2PublicCard.publisherDomain}`
      });
      await e.updateBotBusinessCard(m.id, {
        displayName: H,
        roleTitle: ke,
        boundarySummary: Xe,
        verifyPhone: Ye,
        signatureText: et,
        autoAppendSignature: (we == null ? void 0 : we.autoAppendSignature) ?? (E == null ? void 0 : E.autoAppendSignature) ?? !0,
        cardDesign: Ae
      }), _("电子名片与签名档已保存"), await S();
    },
    [e, m, S]
  ), G = {
    "data-torchling-theme": "v3",
    "data-theme": d,
    "data-host-tokens": l ? "inherited" : "fallback",
    "data-testid": "bot-communication-passport-card"
  };
  if (f)
    return /* @__PURE__ */ a(
      "div",
      {
        ...G,
        className: `torchlink-mount-root rounded-[14px] bg-[var(--card)] p-4 text-xs text-[var(--muted-foreground)] shadow-[var(--shadow-card)] ${s}`,
        children: "正在加载企业邮箱与电子名片…"
      }
    );
  if (h)
    return /* @__PURE__ */ i(
      "div",
      {
        ...G,
        role: "alert",
        className: `torchlink-mount-root rounded-[14px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] p-4 text-xs text-[var(--destructive-fg)] flex items-center justify-between gap-2 ${s}`,
        children: [
          /* @__PURE__ */ a("span", { children: h }),
          /* @__PURE__ */ i(
            "button",
            {
              type: "button",
              onClick: () => void S(),
              className: "inline-flex items-center gap-1 rounded-[8px] bg-[var(--card)] px-2.5 py-1 font-semibold text-[var(--foreground)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(In, { className: "w-3 h-3 shrink-0" }),
                "重试"
              ]
            }
          )
        ]
      }
    );
  if (!m)
    return /* @__PURE__ */ a(
      "div",
      {
        ...G,
        className: `torchlink-mount-root rounded-[14px] bg-[var(--card)] p-4 text-xs text-[var(--muted-foreground)] shadow-[var(--shadow-card)] ${s}`,
        children: "该成员尚未开通企业邮箱与对外电子名片（审批通过后将自动启用）。"
      }
    );
  const Y = Ub(m.status), se = m.status === "active" || m.status === "revoking" || m.status === "revoked", B = m.certificate, de = m.handover, q = k.filter((Ae) => Sn(Ae.state)).length, L = k.filter((Ae) => Ae.state === "revoked_confirmed").length, xe = ((Z = m.businessCard) == null ? void 0 : Z.publicCardUrl) || `https://${m.e2PublicCard.publisherDomain}/verify/${m.internalId}`, oe = ((ce = m.businessCard) == null ? void 0 : ce.signatureText) || Ki({
    displayName: m.name,
    roleTitle: m.role,
    orgName: m.org,
    mailbox: m.mailbox,
    verifyPhone: ((ee = m.businessCard) == null ? void 0 : ee.verifyPhone) || "021-5500-9000",
    boundarySummary: m.forbidden.slice(0, 2).join("；"),
    publicCardUrl: xe
  });
  return /* @__PURE__ */ i(
    "div",
    {
      ...G,
      className: `torchlink-mount-root rounded-[14px] bg-[var(--card)] text-[var(--foreground)] shadow-[var(--shadow-card)] p-4 space-y-3.5 ${s}`,
      children: [
        /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
          /* @__PURE__ */ i("div", { className: "flex items-center gap-2 min-w-0", children: [
            /* @__PURE__ */ a("span", { className: "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-foreground)]", children: /* @__PURE__ */ a(Tn, { className: "w-4 h-4 shrink-0" }) }),
            /* @__PURE__ */ i("div", { className: "min-w-0", children: [
              /* @__PURE__ */ i("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                /* @__PURE__ */ i("span", { className: "text-xs font-bold text-[var(--foreground)] truncate", children: [
                  "企业邮箱与电子名片 · ",
                  ((He = m.businessCard) == null ? void 0 : He.displayName) || m.name
                ] }),
                /* @__PURE__ */ a(
                  "span",
                  {
                    className: `rounded-full border px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap ${Y.cls}`,
                    children: Y.label
                  }
                )
              ] }),
              /* @__PURE__ */ i("div", { className: "text-[11px] text-[var(--muted-foreground)] truncate", children: [
                m.org,
                " · ",
                ((Re = m.businessCard) == null ? void 0 : Re.roleTitle) || m.role,
                " · 编号 ",
                m.internalId
              ] })
            ] })
          ] }),
          /* @__PURE__ */ i("div", { className: "flex items-center gap-1.5 shrink-0", children: [
            n && /* @__PURE__ */ i(
              "button",
              {
                type: "button",
                onClick: () => n(m.mailbox),
                className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--secondary)] px-2.5 py-1.5 text-[11.5px] font-semibold text-[var(--secondary-foreground)] hover:opacity-90 whitespace-nowrap shrink-0",
                children: [
                  /* @__PURE__ */ a(ha, { className: "w-3.5 h-3.5 shrink-0" }),
                  "打开邮箱"
                ]
              }
            ),
            r && /* @__PURE__ */ i(
              "button",
              {
                type: "button",
                "data-testid": "passport-edit-card-btn",
                onClick: () => M(!0),
                className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-[11.5px] font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                children: [
                  /* @__PURE__ */ a(kp, { className: "w-3.5 h-3.5 shrink-0" }),
                  "编辑名片与签名档"
                ]
              }
            )
          ] })
        ] }),
        j && /* @__PURE__ */ a(
          "div",
          {
            role: "status",
            className: "rounded-[10px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-1.5 text-[11px] text-[var(--success-fg)]",
            children: j
          }
        ),
        /* @__PURE__ */ i("div", { className: "grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs", children: [
          /* @__PURE__ */ i("div", { className: "rounded-[12px] bg-[var(--muted)] p-3 space-y-1", children: [
            /* @__PURE__ */ i("div", { className: "flex items-center justify-between gap-2", children: [
              /* @__PURE__ */ a("span", { className: "text-[11px] font-semibold text-[var(--muted-foreground)]", children: "发件邮箱" }),
              /* @__PURE__ */ a("span", { className: "text-[10.5px] font-semibold text-[var(--success-fg)]", children: se ? "已开通" : "待审批开通" })
            ] }),
            /* @__PURE__ */ a("div", { className: "font-mono text-xs font-bold text-[var(--foreground)] break-all", children: m.mailbox }),
            /* @__PURE__ */ i("div", { className: "text-[11px] text-[var(--faint-foreground)] truncate", children: [
              m.since,
              " · 审批人：",
              m.approver
            ] })
          ] }),
          /* @__PURE__ */ i("div", { className: "rounded-[12px] bg-[var(--muted)] p-3 space-y-1", children: [
            /* @__PURE__ */ i("div", { className: "flex items-center justify-between gap-2", children: [
              /* @__PURE__ */ a("span", { className: "text-[11px] font-semibold text-[var(--muted-foreground)]", children: "安全证书" }),
              B && B.status === "active" ? /* @__PURE__ */ i("span", { className: "inline-flex items-center gap-1 text-[10.5px] font-semibold text-[var(--success-fg)]", children: [
                /* @__PURE__ */ a(Oa, { className: "w-3.5 h-3.5 shrink-0" }),
                "已生效（",
                B.algorithm,
                "）"
              ] }) : /* @__PURE__ */ i("span", { className: "inline-flex items-center gap-1 text-[10.5px] font-semibold text-[var(--warning-fg)]", children: [
                /* @__PURE__ */ a(mh, { className: "w-3.5 h-3.5 shrink-0" }),
                (B == null ? void 0 : B.status) === "revoked" ? "证书已吊销" : "尚未签发"
              ] })
            ] }),
            /* @__PURE__ */ a(
              "div",
              {
                "data-testid": "passport-cert-fingerprint",
                className: "font-mono text-[11px] text-[var(--foreground)] truncate",
                title: (B == null ? void 0 : B.sha256Fingerprint) || "未签发",
                children: B ? `SHA-256: ${B.sha256Fingerprint}` : "审批通过后自动签发安全证书"
              }
            ),
            B && /* @__PURE__ */ i("div", { className: "text-[10.5px] text-[var(--faint-foreground)]", children: [
              "有效期至：",
              B.notAfter.slice(0, 10)
            ] })
          ] })
        ] }),
        /* @__PURE__ */ i("div", { className: "grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs", children: [
          /* @__PURE__ */ i("div", { className: "rounded-[12px] bg-[var(--muted)] p-3 space-y-2", children: [
            /* @__PURE__ */ i("div", { className: "flex items-center justify-between", children: [
              /* @__PURE__ */ a("span", { className: "text-[11px] font-semibold text-[var(--muted-foreground)]", children: "对外电子名片" }),
              /* @__PURE__ */ i("span", { className: "text-[10.5px] text-[var(--faint-foreground)]", children: [
                "核验电话：",
                ((Ie = m.businessCard) == null ? void 0 : Ie.verifyPhone) || "待完善"
              ] })
            ] }),
            A && /* @__PURE__ */ i(
              "div",
              {
                "data-testid": "passport-card-preview",
                className: "rounded-[10px] p-3 space-y-1 shadow-sm",
                style: {
                  background: A.backgroundGradientEnd ? `linear-gradient(135deg, ${A.backgroundColor}, ${A.backgroundGradientEnd})` : A.backgroundColor,
                  borderTop: `4px solid ${A.accentBarColor || A.accentColor}`
                },
                children: [
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: "text-xs font-bold truncate",
                      style: {
                        color: A.preset === "tech_dark" || A.preset === "brand_gradient" ? "#f3f4f6" : "#18181b"
                      },
                      children: ((Oe = m.businessCard) == null ? void 0 : Oe.displayName) || m.name
                    }
                  ),
                  /* @__PURE__ */ i(
                    "div",
                    {
                      className: "text-[11px] truncate",
                      style: {
                        color: A.preset === "tech_dark" || A.preset === "brand_gradient" ? "#d1d5db" : "#52525b"
                      },
                      children: [
                        ((Ge = m.businessCard) == null ? void 0 : Ge.orgName) || m.org,
                        " · ",
                        ((R = m.businessCard) == null ? void 0 : R.roleTitle) || m.role
                      ]
                    }
                  ),
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: "font-mono text-[10.5px] truncate",
                      style: {
                        color: A.preset === "tech_dark" || A.preset === "brand_gradient" ? "#fbbf24" : "#b45309"
                      },
                      children: m.mailbox
                    }
                  )
                ]
              }
            )
          ] }),
          /* @__PURE__ */ i("div", { className: "rounded-[12px] bg-[var(--muted)] p-3 space-y-1.5", children: [
            /* @__PURE__ */ i("div", { className: "flex items-center justify-between gap-2", children: [
              /* @__PURE__ */ a("span", { className: "text-[11px] font-semibold text-[var(--muted-foreground)]", children: "邮件签名档" }),
              /* @__PURE__ */ a("span", { className: "text-[10.5px] text-[var(--faint-foreground)]", children: ((ue = m.businessCard) == null ? void 0 : ue.autoAppendSignature) !== !1 ? "发信自动附带" : "手动附带" })
            ] }),
            /* @__PURE__ */ a(
              "pre",
              {
                "data-testid": "passport-signature-preview",
                className: "max-h-24 overflow-y-auto whitespace-pre-wrap rounded-[8px] bg-[var(--card)] p-2 font-sans text-[11px] leading-relaxed text-[var(--foreground)]",
                children: oe
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ i("div", { className: "rounded-[12px] bg-[var(--muted)] p-3 flex flex-wrap items-center justify-between gap-2 text-[11px]", children: [
          /* @__PURE__ */ i("div", { className: "space-y-0.5 min-w-0", children: [
            /* @__PURE__ */ i("div", { className: "flex items-center gap-1.5 text-[var(--foreground)] font-semibold", children: [
              /* @__PURE__ */ a(Fr, { className: "w-3.5 h-3.5 text-[var(--tone-gold)] shrink-0" }),
              /* @__PURE__ */ i("span", { children: [
                "名片公示状态：",
                (p == null ? void 0 : p.statusBanner) || m.e2PublicCard.selfAssertedNote
              ] })
            ] }),
            /* @__PURE__ */ i("div", { className: "text-[var(--muted-foreground)] truncate", children: [
              "历史交接记录：",
              de ? `已于 ${de.stoppedAt} 触发交接（签收状态：${de.acceptanceStatus}，已确认撤权 ${L}/${k.length || de.revocations.length}，待核 ${q}）` : "运行中，暂无停用交接记录"
            ] })
          ] }),
          /* @__PURE__ */ i(
            "a",
            {
              href: xe,
              target: "_blank",
              rel: "noreferrer",
              "data-testid": "passport-verify-link",
              className: "inline-flex items-center gap-1 font-semibold text-[var(--link)] hover:underline whitespace-nowrap shrink-0",
              children: [
                "查看公开名片页",
                /* @__PURE__ */ a(Ro, { className: "w-3 h-3 shrink-0" })
              ]
            }
          )
        ] }),
        r && /* @__PURE__ */ a(
          Db,
          {
            open: $,
            onOpenChange: M,
            targetType: "bot",
            adapter: e,
            theme: d,
            hostTokensInherited: l,
            initialCanvas: (ye = m.businessCard) == null ? void 0 : ye.cardDesign,
            signatureText: oe,
            autoAppendSignature: ((be = m.businessCard) == null ? void 0 : be.autoAppendSignature) ?? !0,
            seedInfo: {
              orgName: ((K = m.businessCard) == null ? void 0 : K.orgName) || m.org,
              displayName: ((ze = m.businessCard) == null ? void 0 : ze.displayName) || m.name,
              roleTitle: (($e = m.businessCard) == null ? void 0 : $e.roleTitle) || m.role,
              mailbox: m.mailbox,
              verifyPhone: ((We = m.businessCard) == null ? void 0 : We.verifyPhone) || "021-5500-9000",
              boundarySummary: ((lt = m.businessCard) == null ? void 0 : lt.boundarySummary) || m.forbidden[0]
            },
            onSaveCanvas: D
          }
        )
      ]
    }
  );
}
function Vb(t) {
  return nr(t) ? {
    id: t.id,
    source: "torchlink_mail",
    layer: "private",
    readOnlyInHostSchedule: !0,
    title: "私人忙碌（已隐藏详情）",
    date: t.date,
    startTime: t.startTime,
    endTime: t.endTime,
    timezone: t.timezone,
    status: t.busyStatus,
    isPrivateBusyBlock: !0,
    canQuickReply: !1
  } : {
    id: t.id,
    source: "torchlink_mail",
    layer: t.layer,
    readOnlyInHostSchedule: !0,
    title: t.title,
    date: t.date,
    startTime: t.startTime,
    endTime: t.endTime,
    timezone: t.timezone,
    status: t.status,
    imipPartstat: t.imip_partstat,
    confirmedStatus: t.confirmed_status,
    attendeeEmail: t.attendeeEmail,
    attendeeName: t.attendeeName,
    ownerType: t.ownerType,
    ownerBotId: t.ownerBotId,
    ownerBotName: t.ownerBotName,
    isPrivateBusyBlock: !1,
    canQuickReply: t.canSendEmail
  };
}
function Hb(t, e) {
  const r = t.availability === "unknown" || e && t.availability === "available" ? "unknown" : t.availability;
  return {
    date: t.date,
    dayLabel: t.dayLabel,
    startTime: t.startTime,
    endTime: t.endTime,
    status: r,
    isConfirmedFree: r === "available" && !e,
    displayText: r === "unknown" ? t.displayText || "可用性未知（请勿视为空闲）" : t.displayText
  };
}
function Wb(t) {
  const e = t.slots.map(
    (r) => Hb(r, t.privateAuthRevoked)
  );
  return {
    contactId: t.contactId,
    inviteeEmail: t.inviteeEmail,
    inviteeName: t.inviteeName,
    timezone: t.timezone,
    privateAuthRevoked: t.privateAuthRevoked,
    privacySummary: t.privacySummary,
    hasUnknownSlots: e.some((r) => r.status === "unknown"),
    slots: e
  };
}
function qb(t) {
  return {
    async fetchExternalEvents(e) {
      const r = await t.getCalendarWeek(e);
      return {
        weekStart: r.weekStart,
        weekEnd: r.weekEnd,
        timezone: r.timezone,
        privateAuthState: r.privateAuthState,
        privateCalendarSyncWarning: r.privateCalendarSyncWarning,
        doesNotOverrideHostTasks: !0,
        events: r.events.map(Vb)
      };
    },
    async fetchExternalFreeBusy(e) {
      const r = await t.getExternalAvailabilityPreview(e);
      return Wb(r);
    },
    async quickReplyMeetingInvite(e) {
      return t.validateAndSendCalendarProposal({
        mode: e.decision,
        eventId: e.eventId,
        title: e.title,
        date: e.date,
        startTime: e.startTime,
        endTime: e.endTime,
        timezone: e.timezone ?? "GMT+8",
        attendeeEmail: e.attendeeEmail,
        note: e.note
      });
    }
  };
}
function eg({
  adapter: t,
  weekStart: e,
  enabled: r = !0
}) {
  const n = Le(() => qb(t), [t]), [o, s] = w(!1), [d, l] = w(null), [f, u] = w(null), h = yt(async () => {
    if (r) {
      s(!0), l(null);
      try {
        const m = await n.fetchExternalEvents(e);
        u(m);
      } catch (m) {
        l(m instanceof Error ? m.message : "拉取外部邮件日程图层失败");
      } finally {
        s(!1);
      }
    }
  }, [r, n, e]);
  rt(() => {
    h();
  }, [h]);
  const b = yt(
    async (m) => {
      const C = await n.quickReplyMeetingInvite(m);
      return await h(), C;
    },
    [n, h]
  );
  return {
    loading: o,
    error: d,
    snapshot: f,
    events: (f == null ? void 0 : f.events) ?? [],
    privateAuthState: (f == null ? void 0 : f.privateAuthState) ?? null,
    refresh: h,
    fetchExternalFreeBusy: n.fetchExternalFreeBusy,
    quickReplyMeetingInvite: b
  };
}
export {
  Qb as BotCommunicationPassportCard,
  rf as HttpDataAdapter,
  Jb as TorchlingMount,
  qb as createTorchlinkCalendarLayer,
  Wb as normalizeExternalFreeBusyPreview,
  eg as useTorchlinkCalendarLayer
};

var Vl = Object.defineProperty;
var Ai = (t) => {
  throw TypeError(t);
};
var Hl = (t, e, r) => e in t ? Vl(t, e, { enumerable: !0, configurable: !0, writable: !0, value: r }) : t[e] = r;
var _r = (t, e, r) => Hl(t, typeof e != "symbol" ? e + "" : e, r), Pi = (t, e, r) => e.has(t) || Ai("Cannot " + r);
var za = (t, e, r) => (Pi(t, e, "read from private field"), r ? r.call(t) : e.get(t)), Ri = (t, e, r) => e.has(t) ? Ai("Cannot add the same private member more than once") : e instanceof WeakSet ? e.add(t) : e.set(t, r), jr = (t, e, r, n) => (Pi(t, e, "write to private field"), n ? n.call(t, r) : e.set(t, r), r);
import { jsx as a, jsxs as s, Fragment as mr } from "react/jsx-runtime";
import * as x from "react";
import { createContext as Wl, useContext as jo, useState as k, forwardRef as Fs, createElement as no, useMemo as De, useCallback as wt, useEffect as nt, useLayoutEffect as ql, useRef as zr } from "react";
import * as Bo from "react-dom";
var Fe;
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
    const i = {};
    for (const d of o)
      i[d] = d;
    return i;
  }, t.getValidEnumValues = (o) => {
    const i = t.objectKeys(o).filter((l) => typeof o[o[l]] != "number"), d = {};
    for (const l of i)
      d[l] = o[l];
    return t.objectValues(d);
  }, t.objectValues = (o) => t.objectKeys(o).map(function(i) {
    return o[i];
  }), t.objectKeys = typeof Object.keys == "function" ? (o) => Object.keys(o) : (o) => {
    const i = [];
    for (const d in o)
      Object.prototype.hasOwnProperty.call(o, d) && i.push(d);
    return i;
  }, t.find = (o, i) => {
    for (const d of o)
      if (i(d))
        return d;
  }, t.isInteger = typeof Number.isInteger == "function" ? (o) => Number.isInteger(o) : (o) => typeof o == "number" && Number.isFinite(o) && Math.floor(o) === o;
  function n(o, i = " | ") {
    return o.map((d) => typeof d == "string" ? `'${d}'` : d).join(i);
  }
  t.joinValues = n, t.jsonStringifyReplacer = (o, i) => typeof i == "bigint" ? i.toString() : i;
})(Fe || (Fe = {}));
var Ii;
(function(t) {
  t.mergeShapes = (e, r) => ({
    ...e,
    ...r
    // second overwrites first
  });
})(Ii || (Ii = {}));
const te = Fe.arrayToEnum([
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
]), Er = (t) => {
  switch (typeof t) {
    case "undefined":
      return te.undefined;
    case "string":
      return te.string;
    case "number":
      return Number.isNaN(t) ? te.nan : te.number;
    case "boolean":
      return te.boolean;
    case "function":
      return te.function;
    case "bigint":
      return te.bigint;
    case "symbol":
      return te.symbol;
    case "object":
      return Array.isArray(t) ? te.array : t === null ? te.null : t.then && typeof t.then == "function" && t.catch && typeof t.catch == "function" ? te.promise : typeof Map < "u" && t instanceof Map ? te.map : typeof Set < "u" && t instanceof Set ? te.set : typeof Date < "u" && t instanceof Date ? te.date : te.object;
    default:
      return te.unknown;
  }
}, z = Fe.arrayToEnum([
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
class gr extends Error {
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
    const r = e || function(i) {
      return i.message;
    }, n = { _errors: [] }, o = (i) => {
      for (const d of i.issues)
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
    if (!(e instanceof gr))
      throw new Error(`Not a ZodError: ${e}`);
  }
  toString() {
    return this.message;
  }
  get message() {
    return JSON.stringify(this.issues, Fe.jsonStringifyReplacer, 2);
  }
  get isEmpty() {
    return this.issues.length === 0;
  }
  flatten(e = (r) => r.message) {
    const r = {}, n = [];
    for (const o of this.issues)
      if (o.path.length > 0) {
        const i = o.path[0];
        r[i] = r[i] || [], r[i].push(e(o));
      } else
        n.push(e(o));
    return { formErrors: n, fieldErrors: r };
  }
  get formErrors() {
    return this.flatten();
  }
}
gr.create = (t) => new gr(t);
const ao = (t, e) => {
  let r;
  switch (t.code) {
    case z.invalid_type:
      t.received === te.undefined ? r = "Required" : r = `Expected ${t.expected}, received ${t.received}`;
      break;
    case z.invalid_literal:
      r = `Invalid literal value, expected ${JSON.stringify(t.expected, Fe.jsonStringifyReplacer)}`;
      break;
    case z.unrecognized_keys:
      r = `Unrecognized key(s) in object: ${Fe.joinValues(t.keys, ", ")}`;
      break;
    case z.invalid_union:
      r = "Invalid input";
      break;
    case z.invalid_union_discriminator:
      r = `Invalid discriminator value. Expected ${Fe.joinValues(t.options)}`;
      break;
    case z.invalid_enum_value:
      r = `Invalid enum value. Expected ${Fe.joinValues(t.options)}, received '${t.received}'`;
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
      typeof t.validation == "object" ? "includes" in t.validation ? (r = `Invalid input: must include "${t.validation.includes}"`, typeof t.validation.position == "number" && (r = `${r} at one or more positions greater than or equal to ${t.validation.position}`)) : "startsWith" in t.validation ? r = `Invalid input: must start with "${t.validation.startsWith}"` : "endsWith" in t.validation ? r = `Invalid input: must end with "${t.validation.endsWith}"` : Fe.assertNever(t.validation) : t.validation !== "regex" ? r = `Invalid ${t.validation}` : r = "Invalid";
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
      r = e.defaultError, Fe.assertNever(t);
  }
  return { message: r };
};
let Zl = ao;
function Gl() {
  return Zl;
}
const Xl = (t) => {
  const { data: e, path: r, errorMaps: n, issueData: o } = t, i = [...r, ...o.path || []], d = {
    ...o,
    path: i
  };
  if (o.message !== void 0)
    return {
      ...o,
      path: i,
      message: o.message
    };
  let l = "";
  const f = n.filter((u) => !!u).slice().reverse();
  for (const u of f)
    l = u(d, { data: e, defaultError: l }).message;
  return {
    ...o,
    path: i,
    message: l
  };
};
function Y(t, e) {
  const r = Gl(), n = Xl({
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
      r === ao ? void 0 : ao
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
        return Ne;
      o.status === "dirty" && e.dirty(), n.push(o.value);
    }
    return { status: e.value, value: n };
  }
  static async mergeObjectAsync(e, r) {
    const n = [];
    for (const o of r) {
      const i = await o.key, d = await o.value;
      n.push({
        key: i,
        value: d
      });
    }
    return Et.mergeObjectSync(e, n);
  }
  static mergeObjectSync(e, r) {
    const n = {};
    for (const o of r) {
      const { key: i, value: d } = o;
      if (i.status === "aborted" || d.status === "aborted")
        return Ne;
      i.status === "dirty" && e.dirty(), d.status === "dirty" && e.dirty(), i.value !== "__proto__" && (typeof d.value < "u" || o.alwaysSet) && (n[i.value] = d.value);
    }
    return { status: e.value, value: n };
  }
}
const Ne = Object.freeze({
  status: "aborted"
}), gn = (t) => ({ status: "dirty", value: t }), Ft = (t) => ({ status: "valid", value: t }), Oi = (t) => t.status === "aborted", $i = (t) => t.status === "dirty", an = (t) => t.status === "valid", ea = (t) => typeof Promise < "u" && t instanceof Promise;
var ie;
(function(t) {
  t.errToObj = (e) => typeof e == "string" ? { message: e } : e || {}, t.toString = (e) => typeof e == "string" ? e : e == null ? void 0 : e.message;
})(ie || (ie = {}));
class nr {
  constructor(e, r, n, o) {
    this._cachedPath = [], this.parent = e, this.data = r, this._path = n, this._key = o;
  }
  get path() {
    return this._cachedPath.length || (Array.isArray(this._key) ? this._cachedPath.push(...this._path, ...this._key) : this._cachedPath.push(...this._path, this._key)), this._cachedPath;
  }
}
const Mi = (t, e) => {
  if (an(e))
    return { success: !0, data: e.value };
  if (!t.common.issues.length)
    throw new Error("Validation failed but no issues detected.");
  return {
    success: !1,
    get error() {
      if (this._error)
        return this._error;
      const r = new gr(t.common.issues);
      return this._error = r, this._error;
    }
  };
};
function je(t) {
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
class ze {
  get description() {
    return this._def.description;
  }
  _getType(e) {
    return Er(e.data);
  }
  _getOrReturnCtx(e, r) {
    return r || {
      common: e.parent.common,
      data: e.data,
      parsedType: Er(e.data),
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
        parsedType: Er(e.data),
        schemaErrorMap: this._def.errorMap,
        path: e.path,
        parent: e.parent
      }
    };
  }
  _parseSync(e) {
    const r = this._parse(e);
    if (ea(r))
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
      parsedType: Er(e)
    }, o = this._parseSync({ data: e, path: n.path, parent: n });
    return Mi(n, o);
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
      parsedType: Er(e)
    };
    if (!this["~standard"].async)
      try {
        const i = this._parseSync({ data: e, path: [], parent: r });
        return an(i) ? {
          value: i.value
        } : {
          issues: r.common.issues
        };
      } catch (i) {
        (o = (n = i == null ? void 0 : i.message) == null ? void 0 : n.toLowerCase()) != null && o.includes("encountered") && (this["~standard"].async = !0), r.common = {
          issues: [],
          async: !0
        };
      }
    return this._parseAsync({ data: e, path: [], parent: r }).then((i) => an(i) ? {
      value: i.value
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
      parsedType: Er(e)
    }, o = this._parse({ data: e, path: n.path, parent: n }), i = await (ea(o) ? o : Promise.resolve(o));
    return Mi(n, i);
  }
  refine(e, r) {
    const n = (o) => typeof r == "string" || typeof r > "u" ? { message: r } : typeof r == "function" ? r(o) : r;
    return this._refinement((o, i) => {
      const d = e(o), l = () => i.addIssue({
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
    return new Pr({
      schema: this,
      typeName: Ce.ZodEffects,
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
    return pr.create(this, this._def);
  }
  nullable() {
    return Vr.create(this, this._def);
  }
  nullish() {
    return this.nullable().optional();
  }
  array() {
    return rr.create(this);
  }
  promise() {
    return sa.create(this, this._def);
  }
  or(e) {
    return ra.create([this, e], this._def);
  }
  and(e) {
    return na.create(this, e, this._def);
  }
  transform(e) {
    return new Pr({
      ...je(this._def),
      schema: this,
      typeName: Ce.ZodEffects,
      effect: { type: "transform", transform: e }
    });
  }
  default(e) {
    const r = typeof e == "function" ? e : () => e;
    return new da({
      ...je(this._def),
      innerType: this,
      defaultValue: r,
      typeName: Ce.ZodDefault
    });
  }
  brand() {
    return new Ws({
      typeName: Ce.ZodBranded,
      type: this,
      ...je(this._def)
    });
  }
  catch(e) {
    const r = typeof e == "function" ? e : () => e;
    return new la({
      ...je(this._def),
      innerType: this,
      catchValue: r,
      typeName: Ce.ZodCatch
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
    return Lo.create(this, e);
  }
  readonly() {
    return ca.create(this);
  }
  isOptional() {
    return this.safeParse(void 0).success;
  }
  isNullable() {
    return this.safeParse(null).success;
  }
}
const Yl = /^c[^\s-]{8,}$/i, Kl = /^[0-9a-z]+$/, Jl = /^[0-9A-HJKMNP-TV-Z]{26}$/i, Ql = /^[0-9a-fA-F]{8}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{12}$/i, ec = /^[a-z0-9_-]{21}$/i, tc = /^[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]*$/, rc = /^[-+]?P(?!$)(?:(?:[-+]?\d+Y)|(?:[-+]?\d+[.,]\d+Y$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:(?:[-+]?\d+W)|(?:[-+]?\d+[.,]\d+W$))?(?:(?:[-+]?\d+D)|(?:[-+]?\d+[.,]\d+D$))?(?:T(?=[\d+-])(?:(?:[-+]?\d+H)|(?:[-+]?\d+[.,]\d+H$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:[-+]?\d+(?:[.,]\d+)?S)?)??$/, nc = /^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-\.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9\-]*\.)+[A-Z]{2,}$/i, ac = "^(\\p{Extended_Pictographic}|\\p{Emoji_Component})+$";
let Fa;
const oc = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/, ic = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/(3[0-2]|[12]?[0-9])$/, sc = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))$/, dc = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/, lc = /^([0-9a-zA-Z+/]{4})*(([0-9a-zA-Z+/]{2}==)|([0-9a-zA-Z+/]{3}=))?$/, cc = /^([0-9a-zA-Z-_]{4})*(([0-9a-zA-Z-_]{2}(==)?)|([0-9a-zA-Z-_]{3}(=)?))?$/, Us = "((\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-((0[13578]|1[02])-(0[1-9]|[12]\\d|3[01])|(0[469]|11)-(0[1-9]|[12]\\d|30)|(02)-(0[1-9]|1\\d|2[0-8])))", uc = new RegExp(`^${Us}$`);
function Vs(t) {
  let e = "[0-5]\\d";
  t.precision ? e = `${e}\\.\\d{${t.precision}}` : t.precision == null && (e = `${e}(\\.\\d+)?`);
  const r = t.precision ? "+" : "?";
  return `([01]\\d|2[0-3]):[0-5]\\d(:${e})${r}`;
}
function fc(t) {
  return new RegExp(`^${Vs(t)}$`);
}
function mc(t) {
  let e = `${Us}T${Vs(t)}`;
  const r = [];
  return r.push(t.local ? "Z?" : "Z"), t.offset && r.push("([+-]\\d{2}:?\\d{2})"), e = `${e}(${r.join("|")})`, new RegExp(`^${e}$`);
}
function pc(t, e) {
  return !!((e === "v4" || !e) && oc.test(t) || (e === "v6" || !e) && sc.test(t));
}
function hc(t, e) {
  if (!tc.test(t))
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
function vc(t, e) {
  return !!((e === "v4" || !e) && ic.test(t) || (e === "v6" || !e) && dc.test(t));
}
class fr extends ze {
  _parse(e) {
    if (this._def.coerce && (e.data = String(e.data)), this._getType(e) !== te.string) {
      const i = this._getOrReturnCtx(e);
      return Y(i, {
        code: z.invalid_type,
        expected: te.string,
        received: i.parsedType
      }), Ne;
    }
    const n = new Et();
    let o;
    for (const i of this._def.checks)
      if (i.kind === "min")
        e.data.length < i.value && (o = this._getOrReturnCtx(e, o), Y(o, {
          code: z.too_small,
          minimum: i.value,
          type: "string",
          inclusive: !0,
          exact: !1,
          message: i.message
        }), n.dirty());
      else if (i.kind === "max")
        e.data.length > i.value && (o = this._getOrReturnCtx(e, o), Y(o, {
          code: z.too_big,
          maximum: i.value,
          type: "string",
          inclusive: !0,
          exact: !1,
          message: i.message
        }), n.dirty());
      else if (i.kind === "length") {
        const d = e.data.length > i.value, l = e.data.length < i.value;
        (d || l) && (o = this._getOrReturnCtx(e, o), d ? Y(o, {
          code: z.too_big,
          maximum: i.value,
          type: "string",
          inclusive: !0,
          exact: !0,
          message: i.message
        }) : l && Y(o, {
          code: z.too_small,
          minimum: i.value,
          type: "string",
          inclusive: !0,
          exact: !0,
          message: i.message
        }), n.dirty());
      } else if (i.kind === "email")
        nc.test(e.data) || (o = this._getOrReturnCtx(e, o), Y(o, {
          validation: "email",
          code: z.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "emoji")
        Fa || (Fa = new RegExp(ac, "u")), Fa.test(e.data) || (o = this._getOrReturnCtx(e, o), Y(o, {
          validation: "emoji",
          code: z.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "uuid")
        Ql.test(e.data) || (o = this._getOrReturnCtx(e, o), Y(o, {
          validation: "uuid",
          code: z.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "nanoid")
        ec.test(e.data) || (o = this._getOrReturnCtx(e, o), Y(o, {
          validation: "nanoid",
          code: z.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "cuid")
        Yl.test(e.data) || (o = this._getOrReturnCtx(e, o), Y(o, {
          validation: "cuid",
          code: z.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "cuid2")
        Kl.test(e.data) || (o = this._getOrReturnCtx(e, o), Y(o, {
          validation: "cuid2",
          code: z.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "ulid")
        Jl.test(e.data) || (o = this._getOrReturnCtx(e, o), Y(o, {
          validation: "ulid",
          code: z.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "url")
        try {
          new URL(e.data);
        } catch {
          o = this._getOrReturnCtx(e, o), Y(o, {
            validation: "url",
            code: z.invalid_string,
            message: i.message
          }), n.dirty();
        }
      else i.kind === "regex" ? (i.regex.lastIndex = 0, i.regex.test(e.data) || (o = this._getOrReturnCtx(e, o), Y(o, {
        validation: "regex",
        code: z.invalid_string,
        message: i.message
      }), n.dirty())) : i.kind === "trim" ? e.data = e.data.trim() : i.kind === "includes" ? e.data.includes(i.value, i.position) || (o = this._getOrReturnCtx(e, o), Y(o, {
        code: z.invalid_string,
        validation: { includes: i.value, position: i.position },
        message: i.message
      }), n.dirty()) : i.kind === "toLowerCase" ? e.data = e.data.toLowerCase() : i.kind === "toUpperCase" ? e.data = e.data.toUpperCase() : i.kind === "startsWith" ? e.data.startsWith(i.value) || (o = this._getOrReturnCtx(e, o), Y(o, {
        code: z.invalid_string,
        validation: { startsWith: i.value },
        message: i.message
      }), n.dirty()) : i.kind === "endsWith" ? e.data.endsWith(i.value) || (o = this._getOrReturnCtx(e, o), Y(o, {
        code: z.invalid_string,
        validation: { endsWith: i.value },
        message: i.message
      }), n.dirty()) : i.kind === "datetime" ? mc(i).test(e.data) || (o = this._getOrReturnCtx(e, o), Y(o, {
        code: z.invalid_string,
        validation: "datetime",
        message: i.message
      }), n.dirty()) : i.kind === "date" ? uc.test(e.data) || (o = this._getOrReturnCtx(e, o), Y(o, {
        code: z.invalid_string,
        validation: "date",
        message: i.message
      }), n.dirty()) : i.kind === "time" ? fc(i).test(e.data) || (o = this._getOrReturnCtx(e, o), Y(o, {
        code: z.invalid_string,
        validation: "time",
        message: i.message
      }), n.dirty()) : i.kind === "duration" ? rc.test(e.data) || (o = this._getOrReturnCtx(e, o), Y(o, {
        validation: "duration",
        code: z.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "ip" ? pc(e.data, i.version) || (o = this._getOrReturnCtx(e, o), Y(o, {
        validation: "ip",
        code: z.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "jwt" ? hc(e.data, i.alg) || (o = this._getOrReturnCtx(e, o), Y(o, {
        validation: "jwt",
        code: z.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "cidr" ? vc(e.data, i.version) || (o = this._getOrReturnCtx(e, o), Y(o, {
        validation: "cidr",
        code: z.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "base64" ? lc.test(e.data) || (o = this._getOrReturnCtx(e, o), Y(o, {
        validation: "base64",
        code: z.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "base64url" ? cc.test(e.data) || (o = this._getOrReturnCtx(e, o), Y(o, {
        validation: "base64url",
        code: z.invalid_string,
        message: i.message
      }), n.dirty()) : Fe.assertNever(i);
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
    return new fr({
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
    return new fr({
      ...this._def,
      checks: [...this._def.checks, { kind: "trim" }]
    });
  }
  toLowerCase() {
    return new fr({
      ...this._def,
      checks: [...this._def.checks, { kind: "toLowerCase" }]
    });
  }
  toUpperCase() {
    return new fr({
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
fr.create = (t) => new fr({
  checks: [],
  typeName: Ce.ZodString,
  coerce: (t == null ? void 0 : t.coerce) ?? !1,
  ...je(t)
});
function bc(t, e) {
  const r = (t.toString().split(".")[1] || "").length, n = (e.toString().split(".")[1] || "").length, o = r > n ? r : n, i = Number.parseInt(t.toFixed(o).replace(".", "")), d = Number.parseInt(e.toFixed(o).replace(".", ""));
  return i % d / 10 ** o;
}
class on extends ze {
  constructor() {
    super(...arguments), this.min = this.gte, this.max = this.lte, this.step = this.multipleOf;
  }
  _parse(e) {
    if (this._def.coerce && (e.data = Number(e.data)), this._getType(e) !== te.number) {
      const i = this._getOrReturnCtx(e);
      return Y(i, {
        code: z.invalid_type,
        expected: te.number,
        received: i.parsedType
      }), Ne;
    }
    let n;
    const o = new Et();
    for (const i of this._def.checks)
      i.kind === "int" ? Fe.isInteger(e.data) || (n = this._getOrReturnCtx(e, n), Y(n, {
        code: z.invalid_type,
        expected: "integer",
        received: "float",
        message: i.message
      }), o.dirty()) : i.kind === "min" ? (i.inclusive ? e.data < i.value : e.data <= i.value) && (n = this._getOrReturnCtx(e, n), Y(n, {
        code: z.too_small,
        minimum: i.value,
        type: "number",
        inclusive: i.inclusive,
        exact: !1,
        message: i.message
      }), o.dirty()) : i.kind === "max" ? (i.inclusive ? e.data > i.value : e.data >= i.value) && (n = this._getOrReturnCtx(e, n), Y(n, {
        code: z.too_big,
        maximum: i.value,
        type: "number",
        inclusive: i.inclusive,
        exact: !1,
        message: i.message
      }), o.dirty()) : i.kind === "multipleOf" ? bc(e.data, i.value) !== 0 && (n = this._getOrReturnCtx(e, n), Y(n, {
        code: z.not_multiple_of,
        multipleOf: i.value,
        message: i.message
      }), o.dirty()) : i.kind === "finite" ? Number.isFinite(e.data) || (n = this._getOrReturnCtx(e, n), Y(n, {
        code: z.not_finite,
        message: i.message
      }), o.dirty()) : Fe.assertNever(i);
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
    return new on({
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
    return new on({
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
    return !!this._def.checks.find((e) => e.kind === "int" || e.kind === "multipleOf" && Fe.isInteger(e.value));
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
on.create = (t) => new on({
  checks: [],
  typeName: Ce.ZodNumber,
  coerce: (t == null ? void 0 : t.coerce) || !1,
  ...je(t)
});
class kn extends ze {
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
    if (this._getType(e) !== te.bigint)
      return this._getInvalidInput(e);
    let n;
    const o = new Et();
    for (const i of this._def.checks)
      i.kind === "min" ? (i.inclusive ? e.data < i.value : e.data <= i.value) && (n = this._getOrReturnCtx(e, n), Y(n, {
        code: z.too_small,
        type: "bigint",
        minimum: i.value,
        inclusive: i.inclusive,
        message: i.message
      }), o.dirty()) : i.kind === "max" ? (i.inclusive ? e.data > i.value : e.data >= i.value) && (n = this._getOrReturnCtx(e, n), Y(n, {
        code: z.too_big,
        type: "bigint",
        maximum: i.value,
        inclusive: i.inclusive,
        message: i.message
      }), o.dirty()) : i.kind === "multipleOf" ? e.data % i.value !== BigInt(0) && (n = this._getOrReturnCtx(e, n), Y(n, {
        code: z.not_multiple_of,
        multipleOf: i.value,
        message: i.message
      }), o.dirty()) : Fe.assertNever(i);
    return { status: o.value, value: e.data };
  }
  _getInvalidInput(e) {
    const r = this._getOrReturnCtx(e);
    return Y(r, {
      code: z.invalid_type,
      expected: te.bigint,
      received: r.parsedType
    }), Ne;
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
    return new kn({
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
    return new kn({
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
kn.create = (t) => new kn({
  checks: [],
  typeName: Ce.ZodBigInt,
  coerce: (t == null ? void 0 : t.coerce) ?? !1,
  ...je(t)
});
class oo extends ze {
  _parse(e) {
    if (this._def.coerce && (e.data = !!e.data), this._getType(e) !== te.boolean) {
      const n = this._getOrReturnCtx(e);
      return Y(n, {
        code: z.invalid_type,
        expected: te.boolean,
        received: n.parsedType
      }), Ne;
    }
    return Ft(e.data);
  }
}
oo.create = (t) => new oo({
  typeName: Ce.ZodBoolean,
  coerce: (t == null ? void 0 : t.coerce) || !1,
  ...je(t)
});
class ta extends ze {
  _parse(e) {
    if (this._def.coerce && (e.data = new Date(e.data)), this._getType(e) !== te.date) {
      const i = this._getOrReturnCtx(e);
      return Y(i, {
        code: z.invalid_type,
        expected: te.date,
        received: i.parsedType
      }), Ne;
    }
    if (Number.isNaN(e.data.getTime())) {
      const i = this._getOrReturnCtx(e);
      return Y(i, {
        code: z.invalid_date
      }), Ne;
    }
    const n = new Et();
    let o;
    for (const i of this._def.checks)
      i.kind === "min" ? e.data.getTime() < i.value && (o = this._getOrReturnCtx(e, o), Y(o, {
        code: z.too_small,
        message: i.message,
        inclusive: !0,
        exact: !1,
        minimum: i.value,
        type: "date"
      }), n.dirty()) : i.kind === "max" ? e.data.getTime() > i.value && (o = this._getOrReturnCtx(e, o), Y(o, {
        code: z.too_big,
        message: i.message,
        inclusive: !0,
        exact: !1,
        maximum: i.value,
        type: "date"
      }), n.dirty()) : Fe.assertNever(i);
    return {
      status: n.value,
      value: new Date(e.data.getTime())
    };
  }
  _addCheck(e) {
    return new ta({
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
ta.create = (t) => new ta({
  checks: [],
  coerce: (t == null ? void 0 : t.coerce) || !1,
  typeName: Ce.ZodDate,
  ...je(t)
});
class ji extends ze {
  _parse(e) {
    if (this._getType(e) !== te.symbol) {
      const n = this._getOrReturnCtx(e);
      return Y(n, {
        code: z.invalid_type,
        expected: te.symbol,
        received: n.parsedType
      }), Ne;
    }
    return Ft(e.data);
  }
}
ji.create = (t) => new ji({
  typeName: Ce.ZodSymbol,
  ...je(t)
});
class io extends ze {
  _parse(e) {
    if (this._getType(e) !== te.undefined) {
      const n = this._getOrReturnCtx(e);
      return Y(n, {
        code: z.invalid_type,
        expected: te.undefined,
        received: n.parsedType
      }), Ne;
    }
    return Ft(e.data);
  }
}
io.create = (t) => new io({
  typeName: Ce.ZodUndefined,
  ...je(t)
});
class so extends ze {
  _parse(e) {
    if (this._getType(e) !== te.null) {
      const n = this._getOrReturnCtx(e);
      return Y(n, {
        code: z.invalid_type,
        expected: te.null,
        received: n.parsedType
      }), Ne;
    }
    return Ft(e.data);
  }
}
so.create = (t) => new so({
  typeName: Ce.ZodNull,
  ...je(t)
});
class Bi extends ze {
  constructor() {
    super(...arguments), this._any = !0;
  }
  _parse(e) {
    return Ft(e.data);
  }
}
Bi.create = (t) => new Bi({
  typeName: Ce.ZodAny,
  ...je(t)
});
class Di extends ze {
  constructor() {
    super(...arguments), this._unknown = !0;
  }
  _parse(e) {
    return Ft(e.data);
  }
}
Di.create = (t) => new Di({
  typeName: Ce.ZodUnknown,
  ...je(t)
});
class Ar extends ze {
  _parse(e) {
    const r = this._getOrReturnCtx(e);
    return Y(r, {
      code: z.invalid_type,
      expected: te.never,
      received: r.parsedType
    }), Ne;
  }
}
Ar.create = (t) => new Ar({
  typeName: Ce.ZodNever,
  ...je(t)
});
class Li extends ze {
  _parse(e) {
    if (this._getType(e) !== te.undefined) {
      const n = this._getOrReturnCtx(e);
      return Y(n, {
        code: z.invalid_type,
        expected: te.void,
        received: n.parsedType
      }), Ne;
    }
    return Ft(e.data);
  }
}
Li.create = (t) => new Li({
  typeName: Ce.ZodVoid,
  ...je(t)
});
class rr extends ze {
  _parse(e) {
    const { ctx: r, status: n } = this._processInputParams(e), o = this._def;
    if (r.parsedType !== te.array)
      return Y(r, {
        code: z.invalid_type,
        expected: te.array,
        received: r.parsedType
      }), Ne;
    if (o.exactLength !== null) {
      const d = r.data.length > o.exactLength.value, l = r.data.length < o.exactLength.value;
      (d || l) && (Y(r, {
        code: d ? z.too_big : z.too_small,
        minimum: l ? o.exactLength.value : void 0,
        maximum: d ? o.exactLength.value : void 0,
        type: "array",
        inclusive: !0,
        exact: !0,
        message: o.exactLength.message
      }), n.dirty());
    }
    if (o.minLength !== null && r.data.length < o.minLength.value && (Y(r, {
      code: z.too_small,
      minimum: o.minLength.value,
      type: "array",
      inclusive: !0,
      exact: !1,
      message: o.minLength.message
    }), n.dirty()), o.maxLength !== null && r.data.length > o.maxLength.value && (Y(r, {
      code: z.too_big,
      maximum: o.maxLength.value,
      type: "array",
      inclusive: !0,
      exact: !1,
      message: o.maxLength.message
    }), n.dirty()), r.common.async)
      return Promise.all([...r.data].map((d, l) => o.type._parseAsync(new nr(r, d, r.path, l)))).then((d) => Et.mergeArray(n, d));
    const i = [...r.data].map((d, l) => o.type._parseSync(new nr(r, d, r.path, l)));
    return Et.mergeArray(n, i);
  }
  get element() {
    return this._def.type;
  }
  min(e, r) {
    return new rr({
      ...this._def,
      minLength: { value: e, message: ie.toString(r) }
    });
  }
  max(e, r) {
    return new rr({
      ...this._def,
      maxLength: { value: e, message: ie.toString(r) }
    });
  }
  length(e, r) {
    return new rr({
      ...this._def,
      exactLength: { value: e, message: ie.toString(r) }
    });
  }
  nonempty(e) {
    return this.min(1, e);
  }
}
rr.create = (t, e) => new rr({
  type: t,
  minLength: null,
  maxLength: null,
  exactLength: null,
  typeName: Ce.ZodArray,
  ...je(e)
});
function Jr(t) {
  if (t instanceof ht) {
    const e = {};
    for (const r in t.shape) {
      const n = t.shape[r];
      e[r] = pr.create(Jr(n));
    }
    return new ht({
      ...t._def,
      shape: () => e
    });
  } else return t instanceof rr ? new rr({
    ...t._def,
    type: Jr(t.element)
  }) : t instanceof pr ? pr.create(Jr(t.unwrap())) : t instanceof Vr ? Vr.create(Jr(t.unwrap())) : t instanceof Fr ? Fr.create(t.items.map((e) => Jr(e))) : t;
}
class ht extends ze {
  constructor() {
    super(...arguments), this._cached = null, this.nonstrict = this.passthrough, this.augment = this.extend;
  }
  _getCached() {
    if (this._cached !== null)
      return this._cached;
    const e = this._def.shape(), r = Fe.objectKeys(e);
    return this._cached = { shape: e, keys: r }, this._cached;
  }
  _parse(e) {
    if (this._getType(e) !== te.object) {
      const u = this._getOrReturnCtx(e);
      return Y(u, {
        code: z.invalid_type,
        expected: te.object,
        received: u.parsedType
      }), Ne;
    }
    const { status: n, ctx: o } = this._processInputParams(e), { shape: i, keys: d } = this._getCached(), l = [];
    if (!(this._def.catchall instanceof Ar && this._def.unknownKeys === "strip"))
      for (const u in o.data)
        d.includes(u) || l.push(u);
    const f = [];
    for (const u of d) {
      const h = i[u], b = o.data[u];
      f.push({
        key: { status: "valid", value: u },
        value: h._parse(new nr(o, b, o.path, u)),
        alwaysSet: u in o.data
      });
    }
    if (this._def.catchall instanceof Ar) {
      const u = this._def.unknownKeys;
      if (u === "passthrough")
        for (const h of l)
          f.push({
            key: { status: "valid", value: h },
            value: { status: "valid", value: o.data[h] }
          });
      else if (u === "strict")
        l.length > 0 && (Y(o, {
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
            new nr(o, b, o.path, h)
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
    return ie.errToObj, new ht({
      ...this._def,
      unknownKeys: "strict",
      ...e !== void 0 ? {
        errorMap: (r, n) => {
          var i, d;
          const o = ((d = (i = this._def).errorMap) == null ? void 0 : d.call(i, r, n).message) ?? n.defaultError;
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
    return new ht({
      ...this._def,
      unknownKeys: "strip"
    });
  }
  passthrough() {
    return new ht({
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
    return new ht({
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
    return new ht({
      unknownKeys: e._def.unknownKeys,
      catchall: e._def.catchall,
      shape: () => ({
        ...this._def.shape(),
        ...e._def.shape()
      }),
      typeName: Ce.ZodObject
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
    return new ht({
      ...this._def,
      catchall: e
    });
  }
  pick(e) {
    const r = {};
    for (const n of Fe.objectKeys(e))
      e[n] && this.shape[n] && (r[n] = this.shape[n]);
    return new ht({
      ...this._def,
      shape: () => r
    });
  }
  omit(e) {
    const r = {};
    for (const n of Fe.objectKeys(this.shape))
      e[n] || (r[n] = this.shape[n]);
    return new ht({
      ...this._def,
      shape: () => r
    });
  }
  /**
   * @deprecated
   */
  deepPartial() {
    return Jr(this);
  }
  partial(e) {
    const r = {};
    for (const n of Fe.objectKeys(this.shape)) {
      const o = this.shape[n];
      e && !e[n] ? r[n] = o : r[n] = o.optional();
    }
    return new ht({
      ...this._def,
      shape: () => r
    });
  }
  required(e) {
    const r = {};
    for (const n of Fe.objectKeys(this.shape))
      if (e && !e[n])
        r[n] = this.shape[n];
      else {
        let i = this.shape[n];
        for (; i instanceof pr; )
          i = i._def.innerType;
        r[n] = i;
      }
    return new ht({
      ...this._def,
      shape: () => r
    });
  }
  keyof() {
    return Hs(Fe.objectKeys(this.shape));
  }
}
ht.create = (t, e) => new ht({
  shape: () => t,
  unknownKeys: "strip",
  catchall: Ar.create(),
  typeName: Ce.ZodObject,
  ...je(e)
});
ht.strictCreate = (t, e) => new ht({
  shape: () => t,
  unknownKeys: "strict",
  catchall: Ar.create(),
  typeName: Ce.ZodObject,
  ...je(e)
});
ht.lazycreate = (t, e) => new ht({
  shape: t,
  unknownKeys: "strip",
  catchall: Ar.create(),
  typeName: Ce.ZodObject,
  ...je(e)
});
class ra extends ze {
  _parse(e) {
    const { ctx: r } = this._processInputParams(e), n = this._def.options;
    function o(i) {
      for (const l of i)
        if (l.result.status === "valid")
          return l.result;
      for (const l of i)
        if (l.result.status === "dirty")
          return r.common.issues.push(...l.ctx.common.issues), l.result;
      const d = i.map((l) => new gr(l.ctx.common.issues));
      return Y(r, {
        code: z.invalid_union,
        unionErrors: d
      }), Ne;
    }
    if (r.common.async)
      return Promise.all(n.map(async (i) => {
        const d = {
          ...r,
          common: {
            ...r.common,
            issues: []
          },
          parent: null
        };
        return {
          result: await i._parseAsync({
            data: r.data,
            path: r.path,
            parent: d
          }),
          ctx: d
        };
      })).then(o);
    {
      let i;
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
        h.status === "dirty" && !i && (i = { result: h, ctx: u }), u.common.issues.length && d.push(u.common.issues);
      }
      if (i)
        return r.common.issues.push(...i.ctx.common.issues), i.result;
      const l = d.map((f) => new gr(f));
      return Y(r, {
        code: z.invalid_union,
        unionErrors: l
      }), Ne;
    }
  }
  get options() {
    return this._def.options;
  }
}
ra.create = (t, e) => new ra({
  options: t,
  typeName: Ce.ZodUnion,
  ...je(e)
});
const cr = (t) => t instanceof oa ? cr(t.schema) : t instanceof Pr ? cr(t.innerType()) : t instanceof ia ? [t.value] : t instanceof Ur ? t.options : t instanceof co ? Fe.objectValues(t.enum) : t instanceof da ? cr(t._def.innerType) : t instanceof io ? [void 0] : t instanceof so ? [null] : t instanceof pr ? [void 0, ...cr(t.unwrap())] : t instanceof Vr ? [null, ...cr(t.unwrap())] : t instanceof Ws || t instanceof ca ? cr(t.unwrap()) : t instanceof la ? cr(t._def.innerType) : [];
class Do extends ze {
  _parse(e) {
    const { ctx: r } = this._processInputParams(e);
    if (r.parsedType !== te.object)
      return Y(r, {
        code: z.invalid_type,
        expected: te.object,
        received: r.parsedType
      }), Ne;
    const n = this.discriminator, o = r.data[n], i = this.optionsMap.get(o);
    return i ? r.common.async ? i._parseAsync({
      data: r.data,
      path: r.path,
      parent: r
    }) : i._parseSync({
      data: r.data,
      path: r.path,
      parent: r
    }) : (Y(r, {
      code: z.invalid_union_discriminator,
      options: Array.from(this.optionsMap.keys()),
      path: [n]
    }), Ne);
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
    for (const i of r) {
      const d = cr(i.shape[e]);
      if (!d.length)
        throw new Error(`A discriminator value for key \`${e}\` could not be extracted from all schema options`);
      for (const l of d) {
        if (o.has(l))
          throw new Error(`Discriminator property ${String(e)} has duplicate value ${String(l)}`);
        o.set(l, i);
      }
    }
    return new Do({
      typeName: Ce.ZodDiscriminatedUnion,
      discriminator: e,
      options: r,
      optionsMap: o,
      ...je(n)
    });
  }
}
function lo(t, e) {
  const r = Er(t), n = Er(e);
  if (t === e)
    return { valid: !0, data: t };
  if (r === te.object && n === te.object) {
    const o = Fe.objectKeys(e), i = Fe.objectKeys(t).filter((l) => o.indexOf(l) !== -1), d = { ...t, ...e };
    for (const l of i) {
      const f = lo(t[l], e[l]);
      if (!f.valid)
        return { valid: !1 };
      d[l] = f.data;
    }
    return { valid: !0, data: d };
  } else if (r === te.array && n === te.array) {
    if (t.length !== e.length)
      return { valid: !1 };
    const o = [];
    for (let i = 0; i < t.length; i++) {
      const d = t[i], l = e[i], f = lo(d, l);
      if (!f.valid)
        return { valid: !1 };
      o.push(f.data);
    }
    return { valid: !0, data: o };
  } else return r === te.date && n === te.date && +t == +e ? { valid: !0, data: t } : { valid: !1 };
}
class na extends ze {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e), o = (i, d) => {
      if (Oi(i) || Oi(d))
        return Ne;
      const l = lo(i.value, d.value);
      return l.valid ? (($i(i) || $i(d)) && r.dirty(), { status: r.value, value: l.data }) : (Y(n, {
        code: z.invalid_intersection_types
      }), Ne);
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
    ]).then(([i, d]) => o(i, d)) : o(this._def.left._parseSync({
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
na.create = (t, e, r) => new na({
  left: t,
  right: e,
  typeName: Ce.ZodIntersection,
  ...je(r)
});
class Fr extends ze {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== te.array)
      return Y(n, {
        code: z.invalid_type,
        expected: te.array,
        received: n.parsedType
      }), Ne;
    if (n.data.length < this._def.items.length)
      return Y(n, {
        code: z.too_small,
        minimum: this._def.items.length,
        inclusive: !0,
        exact: !1,
        type: "array"
      }), Ne;
    !this._def.rest && n.data.length > this._def.items.length && (Y(n, {
      code: z.too_big,
      maximum: this._def.items.length,
      inclusive: !0,
      exact: !1,
      type: "array"
    }), r.dirty());
    const i = [...n.data].map((d, l) => {
      const f = this._def.items[l] || this._def.rest;
      return f ? f._parse(new nr(n, d, n.path, l)) : null;
    }).filter((d) => !!d);
    return n.common.async ? Promise.all(i).then((d) => Et.mergeArray(r, d)) : Et.mergeArray(r, i);
  }
  get items() {
    return this._def.items;
  }
  rest(e) {
    return new Fr({
      ...this._def,
      rest: e
    });
  }
}
Fr.create = (t, e) => {
  if (!Array.isArray(t))
    throw new Error("You must pass an array of schemas to z.tuple([ ... ])");
  return new Fr({
    items: t,
    typeName: Ce.ZodTuple,
    rest: null,
    ...je(e)
  });
};
class aa extends ze {
  get keySchema() {
    return this._def.keyType;
  }
  get valueSchema() {
    return this._def.valueType;
  }
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== te.object)
      return Y(n, {
        code: z.invalid_type,
        expected: te.object,
        received: n.parsedType
      }), Ne;
    const o = [], i = this._def.keyType, d = this._def.valueType;
    for (const l in n.data)
      o.push({
        key: i._parse(new nr(n, l, n.path, l)),
        value: d._parse(new nr(n, n.data[l], n.path, l)),
        alwaysSet: l in n.data
      });
    return n.common.async ? Et.mergeObjectAsync(r, o) : Et.mergeObjectSync(r, o);
  }
  get element() {
    return this._def.valueType;
  }
  static create(e, r, n) {
    return r instanceof ze ? new aa({
      keyType: e,
      valueType: r,
      typeName: Ce.ZodRecord,
      ...je(n)
    }) : new aa({
      keyType: fr.create(),
      valueType: e,
      typeName: Ce.ZodRecord,
      ...je(r)
    });
  }
}
class zi extends ze {
  get keySchema() {
    return this._def.keyType;
  }
  get valueSchema() {
    return this._def.valueType;
  }
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== te.map)
      return Y(n, {
        code: z.invalid_type,
        expected: te.map,
        received: n.parsedType
      }), Ne;
    const o = this._def.keyType, i = this._def.valueType, d = [...n.data.entries()].map(([l, f], u) => ({
      key: o._parse(new nr(n, l, n.path, [u, "key"])),
      value: i._parse(new nr(n, f, n.path, [u, "value"]))
    }));
    if (n.common.async) {
      const l = /* @__PURE__ */ new Map();
      return Promise.resolve().then(async () => {
        for (const f of d) {
          const u = await f.key, h = await f.value;
          if (u.status === "aborted" || h.status === "aborted")
            return Ne;
          (u.status === "dirty" || h.status === "dirty") && r.dirty(), l.set(u.value, h.value);
        }
        return { status: r.value, value: l };
      });
    } else {
      const l = /* @__PURE__ */ new Map();
      for (const f of d) {
        const u = f.key, h = f.value;
        if (u.status === "aborted" || h.status === "aborted")
          return Ne;
        (u.status === "dirty" || h.status === "dirty") && r.dirty(), l.set(u.value, h.value);
      }
      return { status: r.value, value: l };
    }
  }
}
zi.create = (t, e, r) => new zi({
  valueType: e,
  keyType: t,
  typeName: Ce.ZodMap,
  ...je(r)
});
class Nn extends ze {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== te.set)
      return Y(n, {
        code: z.invalid_type,
        expected: te.set,
        received: n.parsedType
      }), Ne;
    const o = this._def;
    o.minSize !== null && n.data.size < o.minSize.value && (Y(n, {
      code: z.too_small,
      minimum: o.minSize.value,
      type: "set",
      inclusive: !0,
      exact: !1,
      message: o.minSize.message
    }), r.dirty()), o.maxSize !== null && n.data.size > o.maxSize.value && (Y(n, {
      code: z.too_big,
      maximum: o.maxSize.value,
      type: "set",
      inclusive: !0,
      exact: !1,
      message: o.maxSize.message
    }), r.dirty());
    const i = this._def.valueType;
    function d(f) {
      const u = /* @__PURE__ */ new Set();
      for (const h of f) {
        if (h.status === "aborted")
          return Ne;
        h.status === "dirty" && r.dirty(), u.add(h.value);
      }
      return { status: r.value, value: u };
    }
    const l = [...n.data.values()].map((f, u) => i._parse(new nr(n, f, n.path, u)));
    return n.common.async ? Promise.all(l).then((f) => d(f)) : d(l);
  }
  min(e, r) {
    return new Nn({
      ...this._def,
      minSize: { value: e, message: ie.toString(r) }
    });
  }
  max(e, r) {
    return new Nn({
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
Nn.create = (t, e) => new Nn({
  valueType: t,
  minSize: null,
  maxSize: null,
  typeName: Ce.ZodSet,
  ...je(e)
});
class oa extends ze {
  get schema() {
    return this._def.getter();
  }
  _parse(e) {
    const { ctx: r } = this._processInputParams(e);
    return this._def.getter()._parse({ data: r.data, path: r.path, parent: r });
  }
}
oa.create = (t, e) => new oa({
  getter: t,
  typeName: Ce.ZodLazy,
  ...je(e)
});
class ia extends ze {
  _parse(e) {
    if (e.data !== this._def.value) {
      const r = this._getOrReturnCtx(e);
      return Y(r, {
        received: r.data,
        code: z.invalid_literal,
        expected: this._def.value
      }), Ne;
    }
    return { status: "valid", value: e.data };
  }
  get value() {
    return this._def.value;
  }
}
ia.create = (t, e) => new ia({
  value: t,
  typeName: Ce.ZodLiteral,
  ...je(e)
});
function Hs(t, e) {
  return new Ur({
    values: t,
    typeName: Ce.ZodEnum,
    ...je(e)
  });
}
class Ur extends ze {
  _parse(e) {
    if (typeof e.data != "string") {
      const r = this._getOrReturnCtx(e), n = this._def.values;
      return Y(r, {
        expected: Fe.joinValues(n),
        received: r.parsedType,
        code: z.invalid_type
      }), Ne;
    }
    if (this._cache || (this._cache = new Set(this._def.values)), !this._cache.has(e.data)) {
      const r = this._getOrReturnCtx(e), n = this._def.values;
      return Y(r, {
        received: r.data,
        code: z.invalid_enum_value,
        options: n
      }), Ne;
    }
    return Ft(e.data);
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
    return Ur.create(e, {
      ...this._def,
      ...r
    });
  }
  exclude(e, r = this._def) {
    return Ur.create(this.options.filter((n) => !e.includes(n)), {
      ...this._def,
      ...r
    });
  }
}
Ur.create = Hs;
class co extends ze {
  _parse(e) {
    const r = Fe.getValidEnumValues(this._def.values), n = this._getOrReturnCtx(e);
    if (n.parsedType !== te.string && n.parsedType !== te.number) {
      const o = Fe.objectValues(r);
      return Y(n, {
        expected: Fe.joinValues(o),
        received: n.parsedType,
        code: z.invalid_type
      }), Ne;
    }
    if (this._cache || (this._cache = new Set(Fe.getValidEnumValues(this._def.values))), !this._cache.has(e.data)) {
      const o = Fe.objectValues(r);
      return Y(n, {
        received: n.data,
        code: z.invalid_enum_value,
        options: o
      }), Ne;
    }
    return Ft(e.data);
  }
  get enum() {
    return this._def.values;
  }
}
co.create = (t, e) => new co({
  values: t,
  typeName: Ce.ZodNativeEnum,
  ...je(e)
});
class sa extends ze {
  unwrap() {
    return this._def.type;
  }
  _parse(e) {
    const { ctx: r } = this._processInputParams(e);
    if (r.parsedType !== te.promise && r.common.async === !1)
      return Y(r, {
        code: z.invalid_type,
        expected: te.promise,
        received: r.parsedType
      }), Ne;
    const n = r.parsedType === te.promise ? r.data : Promise.resolve(r.data);
    return Ft(n.then((o) => this._def.type.parseAsync(o, {
      path: r.path,
      errorMap: r.common.contextualErrorMap
    })));
  }
}
sa.create = (t, e) => new sa({
  type: t,
  typeName: Ce.ZodPromise,
  ...je(e)
});
class Pr extends ze {
  innerType() {
    return this._def.schema;
  }
  sourceType() {
    return this._def.schema._def.typeName === Ce.ZodEffects ? this._def.schema.sourceType() : this._def.schema;
  }
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e), o = this._def.effect || null, i = {
      addIssue: (d) => {
        Y(n, d), d.fatal ? r.abort() : r.dirty();
      },
      get path() {
        return n.path;
      }
    };
    if (i.addIssue = i.addIssue.bind(i), o.type === "preprocess") {
      const d = o.transform(n.data, i);
      if (n.common.async)
        return Promise.resolve(d).then(async (l) => {
          if (r.value === "aborted")
            return Ne;
          const f = await this._def.schema._parseAsync({
            data: l,
            path: n.path,
            parent: n
          });
          return f.status === "aborted" ? Ne : f.status === "dirty" || r.value === "dirty" ? gn(f.value) : f;
        });
      {
        if (r.value === "aborted")
          return Ne;
        const l = this._def.schema._parseSync({
          data: d,
          path: n.path,
          parent: n
        });
        return l.status === "aborted" ? Ne : l.status === "dirty" || r.value === "dirty" ? gn(l.value) : l;
      }
    }
    if (o.type === "refinement") {
      const d = (l) => {
        const f = o.refinement(l, i);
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
        return l.status === "aborted" ? Ne : (l.status === "dirty" && r.dirty(), d(l.value), { status: r.value, value: l.value });
      } else
        return this._def.schema._parseAsync({ data: n.data, path: n.path, parent: n }).then((l) => l.status === "aborted" ? Ne : (l.status === "dirty" && r.dirty(), d(l.value).then(() => ({ status: r.value, value: l.value }))));
    }
    if (o.type === "transform")
      if (n.common.async === !1) {
        const d = this._def.schema._parseSync({
          data: n.data,
          path: n.path,
          parent: n
        });
        if (!an(d))
          return Ne;
        const l = o.transform(d.value, i);
        if (l instanceof Promise)
          throw new Error("Asynchronous transform encountered during synchronous parse operation. Use .parseAsync instead.");
        return { status: r.value, value: l };
      } else
        return this._def.schema._parseAsync({ data: n.data, path: n.path, parent: n }).then((d) => an(d) ? Promise.resolve(o.transform(d.value, i)).then((l) => ({
          status: r.value,
          value: l
        })) : Ne);
    Fe.assertNever(o);
  }
}
Pr.create = (t, e, r) => new Pr({
  schema: t,
  typeName: Ce.ZodEffects,
  effect: e,
  ...je(r)
});
Pr.createWithPreprocess = (t, e, r) => new Pr({
  schema: e,
  effect: { type: "preprocess", transform: t },
  typeName: Ce.ZodEffects,
  ...je(r)
});
class pr extends ze {
  _parse(e) {
    return this._getType(e) === te.undefined ? Ft(void 0) : this._def.innerType._parse(e);
  }
  unwrap() {
    return this._def.innerType;
  }
}
pr.create = (t, e) => new pr({
  innerType: t,
  typeName: Ce.ZodOptional,
  ...je(e)
});
class Vr extends ze {
  _parse(e) {
    return this._getType(e) === te.null ? Ft(null) : this._def.innerType._parse(e);
  }
  unwrap() {
    return this._def.innerType;
  }
}
Vr.create = (t, e) => new Vr({
  innerType: t,
  typeName: Ce.ZodNullable,
  ...je(e)
});
class da extends ze {
  _parse(e) {
    const { ctx: r } = this._processInputParams(e);
    let n = r.data;
    return r.parsedType === te.undefined && (n = this._def.defaultValue()), this._def.innerType._parse({
      data: n,
      path: r.path,
      parent: r
    });
  }
  removeDefault() {
    return this._def.innerType;
  }
}
da.create = (t, e) => new da({
  innerType: t,
  typeName: Ce.ZodDefault,
  defaultValue: typeof e.default == "function" ? e.default : () => e.default,
  ...je(e)
});
class la extends ze {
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
    return ea(o) ? o.then((i) => ({
      status: "valid",
      value: i.status === "valid" ? i.value : this._def.catchValue({
        get error() {
          return new gr(n.common.issues);
        },
        input: n.data
      })
    })) : {
      status: "valid",
      value: o.status === "valid" ? o.value : this._def.catchValue({
        get error() {
          return new gr(n.common.issues);
        },
        input: n.data
      })
    };
  }
  removeCatch() {
    return this._def.innerType;
  }
}
la.create = (t, e) => new la({
  innerType: t,
  typeName: Ce.ZodCatch,
  catchValue: typeof e.catch == "function" ? e.catch : () => e.catch,
  ...je(e)
});
class Fi extends ze {
  _parse(e) {
    if (this._getType(e) !== te.nan) {
      const n = this._getOrReturnCtx(e);
      return Y(n, {
        code: z.invalid_type,
        expected: te.nan,
        received: n.parsedType
      }), Ne;
    }
    return { status: "valid", value: e.data };
  }
}
Fi.create = (t) => new Fi({
  typeName: Ce.ZodNaN,
  ...je(t)
});
class Ws extends ze {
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
class Lo extends ze {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.common.async)
      return (async () => {
        const i = await this._def.in._parseAsync({
          data: n.data,
          path: n.path,
          parent: n
        });
        return i.status === "aborted" ? Ne : i.status === "dirty" ? (r.dirty(), gn(i.value)) : this._def.out._parseAsync({
          data: i.value,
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
      return o.status === "aborted" ? Ne : o.status === "dirty" ? (r.dirty(), {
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
    return new Lo({
      in: e,
      out: r,
      typeName: Ce.ZodPipeline
    });
  }
}
class ca extends ze {
  _parse(e) {
    const r = this._def.innerType._parse(e), n = (o) => (an(o) && (o.value = Object.freeze(o.value)), o);
    return ea(r) ? r.then((o) => n(o)) : n(r);
  }
  unwrap() {
    return this._def.innerType;
  }
}
ca.create = (t, e) => new ca({
  innerType: t,
  typeName: Ce.ZodReadonly,
  ...je(e)
});
var Ce;
(function(t) {
  t.ZodString = "ZodString", t.ZodNumber = "ZodNumber", t.ZodNaN = "ZodNaN", t.ZodBigInt = "ZodBigInt", t.ZodBoolean = "ZodBoolean", t.ZodDate = "ZodDate", t.ZodSymbol = "ZodSymbol", t.ZodUndefined = "ZodUndefined", t.ZodNull = "ZodNull", t.ZodAny = "ZodAny", t.ZodUnknown = "ZodUnknown", t.ZodNever = "ZodNever", t.ZodVoid = "ZodVoid", t.ZodArray = "ZodArray", t.ZodObject = "ZodObject", t.ZodUnion = "ZodUnion", t.ZodDiscriminatedUnion = "ZodDiscriminatedUnion", t.ZodIntersection = "ZodIntersection", t.ZodTuple = "ZodTuple", t.ZodRecord = "ZodRecord", t.ZodMap = "ZodMap", t.ZodSet = "ZodSet", t.ZodFunction = "ZodFunction", t.ZodLazy = "ZodLazy", t.ZodLiteral = "ZodLiteral", t.ZodEnum = "ZodEnum", t.ZodEffects = "ZodEffects", t.ZodNativeEnum = "ZodNativeEnum", t.ZodOptional = "ZodOptional", t.ZodNullable = "ZodNullable", t.ZodDefault = "ZodDefault", t.ZodCatch = "ZodCatch", t.ZodPromise = "ZodPromise", t.ZodBranded = "ZodBranded", t.ZodPipeline = "ZodPipeline", t.ZodReadonly = "ZodReadonly";
})(Ce || (Ce = {}));
const c = fr.create, bt = on.create, Ee = oo.create;
Ar.create;
const me = rr.create, H = ht.create;
ra.create;
const qs = Do.create;
na.create;
Fr.create;
const gc = aa.create, Ln = oa.create, ft = ia.create, ge = Ur.create;
sa.create;
pr.create;
Vr.create;
const xc = Pr.createWithPreprocess, yc = 7e5, Tr = c().trim().regex(/^#[0-9a-fA-F]{3,8}$/, "颜色值必须为合法十六进制色码（如 #1a73e8）"), ba = c().trim().max(yc, "图片体积过大，请上传不超过 512KB 的 PNG/JPG/WebP 图片").refine((t) => {
  if (!t) return !0;
  const e = t.toLowerCase();
  return e.startsWith("javascript:") || e.startsWith("vbscript:") || e.startsWith("data:text/") || e.startsWith("data:image/svg") ? !1 : t.startsWith("/") && !t.startsWith("//") && !t.includes("..") ? /^\/[a-zA-Z0-9._/-]+$/.test(t) : e.startsWith("https://") || e.startsWith("http://") ? !0 : /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(t);
}, "仅支持站内路径、HTTP(S) 图片或 <=512KB 的 PNG/JPEG/WebP Base64 图片"), ga = c().trim().max(500).refine((t) => {
  if (!t) return !0;
  const e = t.toLowerCase();
  return e.startsWith("https://") || e.startsWith("http://") || e.startsWith("mailto:");
}, "链接仅支持 https://、http:// 或 mailto:，禁止 javascript: 等不安全协议"), Zs = ge([
  "radar_dark",
  "official_letter",
  "business_rfq"
]), wc = H({
  id: c().min(1).max(60),
  type: ft("headline"),
  visible: Ee().default(!0),
  text: c().trim().min(1).max(200),
  subtitle: c().trim().max(240).optional()
}), kc = H({
  id: c().min(1).max(60),
  type: ft("callout"),
  visible: Ee().default(!0),
  label: c().trim().max(60).optional(),
  text: c().trim().min(1).max(600),
  tone: ge(["info", "accent", "warn"]).default("accent")
}), Nc = H({
  id: c().min(1).max(60),
  type: ft("kv_table"),
  visible: Ee().default(!0),
  title: c().trim().max(120).optional(),
  rows: me(
    H({
      key: c().trim().min(1).max(80),
      value: c().trim().min(1).max(400)
    })
  ).min(1).max(16)
}), Cc = H({
  id: c().min(1).max(60),
  type: ft("paragraph"),
  visible: Ee().default(!0),
  text: c().trim().min(1).max(2e3)
}), _c = H({
  id: c().min(1).max(60),
  type: ft("numbered_section"),
  visible: Ee().default(!0),
  title: c().trim().min(1).max(120),
  items: me(c().trim().min(1).max(400)).min(1).max(12)
}), Sc = H({
  id: c().min(1).max(60),
  type: ft("cta_button"),
  visible: Ee().default(!0),
  label: c().trim().min(1).max(60),
  url: ga
}), Ec = H({
  id: c().min(1).max(60),
  type: ft("bot_card_footer"),
  visible: Ee().default(!0),
  botName: c().trim().max(80).optional(),
  botRole: c().trim().max(100).optional(),
  mailbox: c().trim().max(160).optional(),
  verifyPhone: c().trim().max(60).optional(),
  disclaimer: c().trim().max(300).optional()
}), Tc = qs("type", [
  wc,
  kc,
  Nc,
  Cc,
  _c,
  Sc,
  Ec
]), An = H({
  preset: Zs,
  themeMode: ge(["light", "dark"]).default("light"),
  primaryColor: Tr,
  accentColor: Tr,
  accentBarColors: me(Tr).max(6).optional(),
  brandTitle: c().trim().min(1).max(80),
  brandSubtitle: c().trim().max(120).optional(),
  logoUrl: ba.optional(),
  blocks: me(Tc).min(1).max(20)
}).strict();
function Dt(t) {
  return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function it(t, e) {
  return t;
}
function yt(t, e) {
  return Dt(it(t)).replace(/\r?\n/g, "<br />");
}
function Ac(t) {
  if (!t || !t.trim()) return null;
  const e = t.trim(), r = e.toLowerCase();
  if (!(r.startsWith("https://") || r.startsWith("http://") || /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(e))) return null;
  const o = ba.safeParse(e);
  return o.success ? Dt(o.data) : null;
}
function Pc(t) {
  const e = t.replace(/^[\s【\[「『(（]+/, "").trim();
  return Array.from(e)[0] || "企";
}
function Rc(t) {
  if (!t || !t.trim()) return null;
  const e = ga.safeParse(t.trim());
  return !e.success || !e.data ? null : Dt(e.data);
}
function Gs(t, e) {
  const r = An.parse(t), n = r.themeMode === "dark", o = n ? "#0b1220" : "#f1f5f9", i = n ? "#111827" : "#ffffff", d = n ? "#1f2937" : "#e2e8f0", l = n ? "#f8fafc" : "#0f172a", f = n ? "#cbd5e1" : "#475569", u = n ? "#1e293b" : "#f8fafc", h = r.preset === "radar_dark" ? "#0f172a" : r.preset === "business_rfq" ? r.primaryColor : n ? "#0f172a" : "#ffffff", b = r.preset === "official_letter" && !n ? "#0f172a" : "#ffffff", m = r.preset === "official_letter" && !n ? "#64748b" : "#cbd5e1", N = Ac(r.logoUrl), p = it(r.brandTitle), v = Pc(p), w = r.preset === "official_letter" && !n ? r.primaryColor : r.accentColor, E = r.preset === "official_letter" && !n ? r.primaryColor : "rgba(255,255,255,0.22)", $ = r.accentBarColors && r.accentBarColors.length > 0 ? r.accentBarColors : [r.primaryColor, r.accentColor], M = Math.floor(100 / $.length), j = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;"><tr>${$.map(
    (S) => `<td width="${M}%" height="4" style="height:4px;line-height:4px;font-size:0;background-color:${Dt(S)};">&nbsp;</td>`
  ).join("")}</tr></table>`, _ = r.blocks.filter((S) => S.visible).map((S) => {
    switch (S.type) {
      case "headline":
        return `<div style="margin:0 0 16px 0;">
            <h1 style="margin:0;font-size:20px;line-height:1.35;font-weight:700;color:${l};">${yt(S.text)}</h1>
            ${S.subtitle ? `<p style="margin:6px 0 0 0;font-size:13px;line-height:1.5;color:${f};">${yt(S.subtitle)}</p>` : ""}
          </div>`;
      case "callout": {
        const P = S.tone === "warn" ? "#f59e0b" : S.tone === "info" ? r.primaryColor : r.accentColor, D = S.tone === "warn" ? n ? "#2a1f0b" : "#fffbeb" : n ? "#172033" : "#f0f7ff";
        return `<div style="margin:0 0 16px 0;padding:12px 14px;border-left:4px solid ${Dt(P)};background-color:${D};border-radius:8px;">
            ${S.label ? `<div style="font-size:11px;font-weight:700;letter-spacing:0.04em;color:${Dt(P)};margin-bottom:4px;">${yt(S.label)}</div>` : ""}
            <div style="font-size:13.5px;line-height:1.6;color:${l};">${yt(S.text)}</div>
          </div>`;
      }
      case "kv_table":
        return `<div style="margin:0 0 18px 0;">
            ${S.title ? `<div style="font-size:12px;font-weight:700;color:${f};margin-bottom:8px;">${yt(S.title)}</div>` : ""}
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;border:1px solid ${d};border-radius:8px;overflow:hidden;">
              ${S.rows.map(
          (P, D) => `<tr>
                    <td width="34%" style="padding:9px 12px;font-size:12.5px;font-weight:600;color:${f};background-color:${u};border-bottom:${D < S.rows.length - 1 ? `1px solid ${d}` : "none"};vertical-align:top;">${yt(P.key)}</td>
                    <td width="66%" style="padding:9px 12px;font-size:13px;color:${l};background-color:${i};border-bottom:${D < S.rows.length - 1 ? `1px solid ${d}` : "none"};vertical-align:top;">${yt(P.value)}</td>
                  </tr>`
        ).join("")}
            </table>
          </div>`;
      case "paragraph":
        return `<p style="margin:0 0 14px 0;font-size:13.5px;line-height:1.7;color:${l};">${yt(S.text)}</p>`;
      case "numbered_section":
        return `<div style="margin:0 0 16px 0;padding:12px 14px;background-color:${u};border:1px solid ${d};border-radius:10px;">
            <div style="font-size:13px;font-weight:700;color:${l};margin-bottom:8px;">${yt(S.title)}</div>
            <ol style="margin:0;padding-left:20px;font-size:13px;line-height:1.65;color:${f};">
              ${S.items.map((P) => `<li style="margin-bottom:4px;">${yt(P)}</li>`).join("")}
            </ol>
          </div>`;
      case "cta_button": {
        const P = Rc(it(S.url));
        return P ? `<div style="margin:18px 0;">
            <a href="${P}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:10px 20px;border-radius:8px;background-color:${Dt(r.primaryColor)};color:#ffffff;font-size:13px;font-weight:700;text-decoration:none;">${yt(S.label)}</a>
          </div>` : "";
      }
      case "bot_card_footer":
        return `<div style="margin-top:20px;padding-top:14px;border-top:1px dashed ${d};font-size:12px;line-height:1.6;color:${f};">
            <div style="font-weight:700;color:${l};">${yt(S.botName || r.brandTitle)}${S.botRole ? ` · ${yt(S.botRole)}` : ""}</div>
            ${S.mailbox ? `<div>独立邮箱：${yt(S.mailbox)}</div>` : ""}
            ${S.verifyPhone ? `<div>独立核验总机：${yt(S.verifyPhone)}</div>` : ""}
            <div style="margin-top:4px;font-size:11px;opacity:0.85;">${yt(S.disclaimer || "企业自述，未经第三方机构核验。涉及价格确认或合同承诺请通过官网总机独立复核。")}</div>
          </div>`;
    }
  }).join(`
`);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${Dt(it(r.brandTitle))}</title>
</head>
<body style="margin:0;padding:20px 12px;background-color:${o};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:640px;border-collapse:collapse;background-color:${i};border:1px solid ${d};border-radius:14px;overflow:hidden;">
          <tr>
            <td style="padding:18px 24px;background-color:${Dt(h)};">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">
                <tr>
                  ${N ? `<td width="44" style="vertical-align:middle;padding-right:12px;"><img src="${N}" alt="" width="36" height="36" style="display:block;width:36px;height:36px;border-radius:8px;object-fit:contain;" /></td>` : `<td width="44" style="vertical-align:middle;padding-right:12px;"><div style="width:36px;height:36px;border-radius:9px;background-color:${Dt(w)};border:1px solid ${Dt(E)};color:#ffffff;font-size:16px;font-weight:800;line-height:34px;text-align:center;box-sizing:border-box;">${Dt(v)}</div></td>`}
                  <td style="vertical-align:middle;">
                    <div style="font-size:16px;font-weight:700;color:${b};line-height:1.3;">${yt(r.brandTitle)}</div>
                    ${r.brandSubtitle ? `<div style="font-size:12px;color:${m};margin-top:2px;">${yt(r.brandSubtitle)}</div>` : ""}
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
function hn(t, e) {
  const r = An.parse(t), n = [];
  n.push(`【${it(r.brandTitle)}】${r.brandSubtitle ? ` · ${it(r.brandSubtitle)}` : ""}`), n.push("");
  for (const o of r.blocks)
    if (o.visible)
      switch (o.type) {
        case "headline":
          n.push(it(o.text)), o.subtitle && n.push(it(o.subtitle)), n.push("");
          break;
        case "callout":
          n.push(
            `${o.label ? `[${it(o.label)}] ` : ""}${it(o.text)}`
          ), n.push("");
          break;
        case "kv_table":
          o.title && n.push(`■ ${it(o.title)}`);
          for (const i of o.rows)
            n.push(`- ${it(i.key)}：${it(i.value)}`);
          n.push("");
          break;
        case "paragraph":
          n.push(it(o.text)), n.push("");
          break;
        case "numbered_section":
          n.push(`■ ${it(o.title)}`), o.items.forEach((i, d) => {
            n.push(`${d + 1}. ${it(i)}`);
          }), n.push("");
          break;
        case "cta_button":
          n.push(`${it(o.label)}：${it(o.url)}`), n.push("");
          break;
        case "bot_card_footer":
          n.push("--"), n.push(
            `${it(o.botName || r.brandTitle)}${o.botRole ? ` | ${it(o.botRole)}` : ""}`
          ), o.mailbox && n.push(`独立邮箱：${it(o.mailbox)}`), o.verifyPhone && n.push(`独立核验总机：${it(o.verifyPhone)}`), n.push(
            it(
              o.disclaimer || "企业自述，未经第三方机构核验。"
            )
          );
          break;
      }
  return n.join(`
`).trim();
}
function Ic(t = "TorchLink 炬联 · 业务雷达") {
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
function Oc(t = "TorchLink 炬联 · 官方通知") {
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
function $c(t = "焱盛科技有限公司") {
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
function zn(t, e) {
  switch (t) {
    case "radar_dark":
      return Ic(e);
    case "official_letter":
      return Oc(e);
    case "business_rfq":
      return $c(e);
  }
}
const Mc = ge([
  "minimal_white",
  "tech_dark",
  "brand_gradient",
  "classic_split"
]), jc = ge([
  "name",
  "title",
  "org",
  "mailbox",
  "phone",
  "website",
  "boundary",
  "badge",
  "custom"
]), Bc = H({
  id: c().min(1).max(60),
  kind: jc,
  text: c().trim().max(240),
  x: bt().min(0).max(900),
  y: bt().min(0).max(540),
  fontSize: bt().min(10).max(64),
  fontWeight: ge(["normal", "medium", "semibold", "bold"]),
  color: Tr,
  align: ge(["left", "center", "right"]).default("left"),
  visible: Ee().default(!0)
}), Pn = H({
  width: ft(900).default(900),
  height: ft(540).default(540),
  preset: Mc,
  backgroundColor: Tr,
  backgroundGradientEnd: Tr.optional(),
  accentColor: Tr,
  accentBarColor: Tr.optional(),
  logoUrl: ba.optional(),
  logoX: bt().min(0).max(840).default(56),
  logoY: bt().min(0).max(480).default(44),
  logoSize: bt().min(28).max(120).default(56),
  showQrCode: Ee().default(!0),
  qrTargetUrl: ga.optional(),
  complianceFootnote: c().trim().min(4).max(160),
  elements: me(Bc).min(1).max(16)
}).strict();
function Xn(t, e) {
  var l;
  const r = ((l = e.logoUrl) == null ? void 0 : l.trim()) || void 0, n = e.website || "https://www.torchling.com", o = e.mailbox || "rfq-01@torchling.com", i = e.boundarySummary || "授权边界：仅限商务询价与日程协调，无权下单或签约", d = `企业自述，未经第三方核验 · 独立核验总机 ${e.verifyPhone}`;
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
        text: i,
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
        text: i,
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
        text: i,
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
        text: i,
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
class Sr extends Error {
  constructor(r, n, o, i) {
    super(n);
    _r(this, "code");
    _r(this, "status");
    _r(this, "details");
    this.name = "TorchLinkHttpError", this.code = r, this.status = o, this.details = i;
  }
}
const Rn = ge(["E0", "E1", "E2", "E3", "E4"]);
function uo(t) {
  return t === "E3" || t === "E4";
}
const Xs = ge([
  "synced",
  "syncing",
  "lagging",
  "stale",
  "error"
]), Dc = ge(["INBOX", "Sent", "Drafts", "Junk"]), Lc = H({
  directory: Dc,
  label: c(),
  state: Xs,
  lastSyncedAt: c(),
  uidvalidity: bt().int().nonnegative(),
  lagMinutes: bt().optional(),
  detail: c()
}), zc = H({
  mailboxId: c(),
  mailboxAddress: c(),
  overallState: Xs,
  summaryText: c(),
  lastSyncedAt: c(),
  directories: me(Lc)
}), Fc = ge([
  "draft",
  "pending_approval",
  "submitting",
  "accepted_by_provider",
  "in_flight_unknown",
  "reconciled_not_sent",
  "blocked_high_risk"
]), fo = "正在核对，请勿重发；本系统不会自动重发，但不承诺外部服务商/收件方只投递一次", Uc = ge([
  "revoked_confirmed",
  "pending_verification",
  "retry_scheduled",
  "failed_manual_required",
  "not_applicable"
]), Vc = ge([
  "app_password",
  "oauth_token_consent",
  "active_session",
  "forwarding_filter_rule",
  "caldav_token",
  "mailbox_human_usability"
]);
function Hc(t) {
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
function yn(t) {
  return t === "pending_verification" || t === "retry_scheduled" || t === "failed_manual_required";
}
const Wc = c().trim().min(6, "请填写 ARSP 正式颁发的国家智能体身份编码").refine(
  (t) => !t.startsWith("1.2.156.3088") && !t.includes("1.2.156.3088"),
  "非正式试验段（1.2.156.3088）不可填入正式身份码槽位，请移步下方开源 ACPs 沙箱区校验"
).refine(
  (t) => /^[A-Za-z0-9.:/_-]{6,128}$/.test(t),
  "身份编码仅允许包含标准字符（字母、数字及 . : / _ -）"
), qc = H({
  aicCode: Wc,
  arspIssuer: c().trim().min(2, "请填写正式颁发机构（ARSP）名称"),
  arspCredentialRef: c().trim().min(6, "请填写 ARSP 正式颁发凭证编号或核验凭据")
}), Zc = H({
  providerName: c(),
  webmailUrl: c().url(),
  adminConsoleUrl: c().url(),
  emergencySteps: me(c()),
  cachedAt: c(),
  note: c()
}), Gc = H({
  status: ge(["healthy", "degraded", "offline"]),
  lastHeartbeatAt: c(),
  latencyMs: bt().optional(),
  offlineMessage: c().optional(),
  escapeCard: Zc
}), Ys = H({
  userId: c(),
  principal_id: c(),
  tenant_id: c(),
  roles: me(c()),
  authorized_project_ids: me(c()),
  auth_mode: ge(["httponly_cookie", "mock_session", "host_assertion"]),
  active_bot_epoch: bt().int().positive(),
  name: c(),
  title: c(),
  orgName: c(),
  mailboxId: c(),
  mailboxAddress: c(),
  avatarText: c(),
  role: ge(["operator", "manager"])
}), xa = H({
  id: c(),
  name: c(),
  sizeLabel: c(),
  sha256: c(),
  contentType: c()
}), Ks = H({
  atSendTime: c(),
  currentStatus: c(),
  coverageGap: c(),
  inboundDomainCheck: H({
    level: Rn,
    spf: ge(["pass", "fail", "none"]),
    dkim: ge(["pass", "fail", "none"]),
    dmarc: ge(["pass", "fail", "none"]),
    summary: c()
  })
}), Xc = H({
  id: c(),
  outgoing: Ee(),
  senderDisplay: c(),
  senderEmail: c(),
  senderBotId: c().optional(),
  timeLabel: c(),
  sentAtIso: c(),
  bodyText: c(),
  bodyHtml: c().optional(),
  hasRemoteImages: Ee().optional(),
  attachments: me(xa),
  securitySnapshot: Ks.optional()
}), zo = H({
  actionId: c(),
  approvalId: c().optional(),
  threadId: c().optional(),
  recipient: c(),
  subject: c(),
  senderDisplay: c(),
  senderMode: ge(["human", "bot"]),
  botId: c().optional(),
  state: Fc,
  idempotencyKey: c(),
  createdAt: c(),
  statusDetail: c(),
  requiresNewApprovalOnNotSent: Ee().optional()
}), en = H({
  id: c(),
  folder: ge(["inbox", "sent", "drafts", "archived"]),
  unread: Ee(),
  pending: Ee(),
  starred: Ee(),
  labels: me(H({ id: c(), name: c(), color: c() })),
  fromName: c(),
  fromEmail: c(),
  participants: me(c()),
  timeLabel: c(),
  subject: c(),
  snippet: c(),
  verificationLevel: Rn,
  verifyLabel: c(),
  botHandling: Ee(),
  botId: c().optional(),
  botName: c().optional(),
  botQueuedAutoReplies: bt().int().nonnegative(),
  humanTakenOver: Ee(),
  takenOverBy: c().optional(),
  takenOverAt: c().optional(),
  botDraftReady: H({
    draftId: c(),
    botName: c(),
    body: c(),
    subject: c(),
    to: c(),
    approvedToSend: Ee()
  }).optional(),
  highRiskPause: H({
    triggeredPhrase: c(),
    friendlyNotice: c(),
    routedTo: me(c()),
    originalQuote: c(),
    managerApproved: Ee(),
    legalApproved: Ee()
  }).optional(),
  pendingSendAction: zo.optional(),
  noticeType: ge(["none", "blue", "warn"]),
  noticeText: c(),
  messages: me(Xc),
  securityDetails: Ks,
  /** V2.2: Pure internal Bot-forward thread metadata (zero external recipients, max 3 hops) */
  internalForwardMeta: H({
    isInternalOnly: ft(!0),
    sourceThreadId: c(),
    targetBotId: c(),
    targetBotName: c(),
    targetBotMailbox: c(),
    hopCount: bt().int().positive(),
    maxHops: ft(3),
    visitedBotIds: me(c()),
    externalRecipientsStripped: ft(!0)
  }).optional()
}), Yc = H({
  subject: c(),
  body: c(),
  attachments: me(xa),
  customized: Ee(),
  subjectCustomized: Ee().default(!1),
  bodyCustomized: Ee().default(!1),
  attachmentsCustomized: Ee().default(!1),
  systemChecked: Ee(),
  humanConfirmed: Ee(),
  needsRecheck: Ee()
}), Ui = H({
  id: c(),
  mode: ge(["new", "reply", "reply_all", "forward"]),
  threadId: c().optional(),
  senderMode: ge(["human", "bot"]),
  botId: c().optional(),
  to: c(),
  cc: c().optional(),
  subject: c(),
  body: c(),
  quotedText: c().optional(),
  attachments: me(xa),
  updatedAt: c(),
  botOriginated: Ee().optional(),
  approvedByHuman: Ee().optional(),
  perVendorOverrides: gc(c(), Yc).optional()
}), Kc = H({
  mailboxAddress: c(),
  senderMode: ge(["human", "bot"]),
  botId: c().nullable(),
  fencingEpoch: bt().int().positive(),
  recipientEmail: c(),
  cc: me(c()),
  subject: c(),
  bodyDigest: c(),
  attachmentsDigest: c(),
  quotedDigest: c(),
  isolatedThreadScope: c()
}), Js = H({
  actionId: c(),
  approvalId: c(),
  bindingDigest: c(),
  fencingEpoch: bt().int().positive(),
  expiresAt: c(),
  recipientEmail: c(),
  bindingSnapshot: Kc
}), Jc = H({
  recipientEmail: c(),
  vendorName: c(),
  subject: c(),
  body: c(),
  quotedText: c().optional(),
  attachments: me(xa),
  isolatedThreadTitle: c(),
  highRiskMatch: H({
    phrase: c(),
    reason: c()
  }).optional(),
  systemChecked: Ee(),
  approvalFreeze: Js.optional()
}), Qc = H({
  canSendImmediately: Ee(),
  isCrossVendorRfq: Ee(),
  crossVendorBanner: c().optional(),
  isolatedPreviews: me(Jc),
  /** 向后兼容单封主冻结凭据（多封时每封各自携带 isolatedPreviews[i].approvalFreeze） */
  primaryFreeze: Js.optional(),
  blockedReason: c().optional(),
  highRiskDualApproval: H({
    phrase: c(),
    friendlyMessage: c(),
    originalQuote: c(),
    routedTo: me(c()),
    cannotAutoRelease: ft(!0)
  }).optional(),
  botNotApprovedError: c().optional()
}), eu = H({
  approval_id: c().min(1),
  expected_binding_digest: c().min(1),
  idempotency_key: c().min(1),
  fencing_epoch: bt().int().positive().optional()
}), tu = H({
  actions: me(zo),
  createdThreads: me(en),
  blocked: Ee(),
  message: c()
}), ru = H({
  action: zo,
  oldApprovalTokenVoided: Ee(),
  requiresNewApproval: Ee(),
  message: c()
}), Vi = ge([
  "NEEDS-ACTION",
  "ACCEPTED",
  "DECLINED",
  "TENTATIVE",
  "CANCELLED"
]), nu = H({
  id: c(),
  layer: ge(["work", "bot"]),
  title: c(),
  date: c(),
  startTime: c(),
  endTime: c(),
  timezone: c(),
  status: ge([
    "confirmed",
    "reschedule_requested",
    "proposed_pending",
    "declined",
    "cancelled",
    "paused_for_review"
  ]),
  imip_partstat: Vi,
  confirmed_status: ge(["confirmed", "unconfirmed", "declined", "cancelled"]),
  statusLabel: c(),
  attendeeEmail: c().optional(),
  attendeeName: c().optional(),
  detail: c(),
  canSendEmail: Ee(),
  originalEventId: c().optional(),
  previousStatus: ge([
    "confirmed",
    "reschedule_requested",
    "proposed_pending",
    "declined",
    "cancelled",
    "paused_for_review"
  ]).optional(),
  previousStatusLabel: c().optional(),
  previousImipPartstat: Vi.optional(),
  previousConfirmedStatus: ge(["confirmed", "unconfirmed", "declined", "cancelled"]).optional(),
  lastEmailNotification: H({
    to: c(),
    subject: c(),
    timeSummary: c(),
    sentAt: c()
  }).optional(),
  /** V2.2: Human-leading-multi-Bot calendar ownership */
  ownerType: ge(["human", "bot"]).optional(),
  ownerBotId: c().optional(),
  ownerBotName: c().optional()
}), au = H({
  id: c(),
  layer: ft("private"),
  date: c(),
  startTime: c(),
  endTime: c(),
  timezone: c(),
  busyStatus: ge(["BUSY", "TENTATIVE", "OOO"]),
  source: ge(["freebusy_only", "stripped_on_ingest"])
}).strict(), Qs = qs("layer", [
  nu,
  au
]);
function Qt(t) {
  return t.layer === "private";
}
const ed = H({
  id: c(),
  title: c(),
  date: c(),
  time: c(),
  timezone: c(),
  sourceLabel: c(),
  source_system: c(),
  writable: ft(!1),
  immutable: ft(!0)
}), ou = ge(["authorized", "revoked"]), Hi = H({
  weekStart: c(),
  weekEnd: c(),
  timezone: c(),
  privateAuthState: ou,
  privateCalendarSyncWarning: c().optional(),
  events: me(Qs),
  readOnlyDeadlines: me(ed)
});
function mo(t) {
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
const iu = H({
  events: me(Qs),
  deadlines: me(ed),
  deadlineConflictWarning: c().optional(),
  emailNotification: H({
    to: c(),
    subject: c(),
    timeSummary: c(),
    sentAt: c()
  }).optional()
}), su = H({
  date: c(),
  dayLabel: c(),
  startTime: c(),
  endTime: c(),
  availability: ge(["available", "unavailable", "proposed", "unknown"]),
  displayText: c()
}), du = H({
  contactId: c().optional(),
  inviteeEmail: c(),
  inviteeName: c(),
  timezone: c(),
  privateAuthRevoked: Ee(),
  privacySummary: c(),
  slots: me(su)
}), lu = H({
  id: c(),
  email: c(),
  status: ge(["primary", "historical", "pending_review"]),
  effectiveFrom: c(),
  effectiveUntil: c().optional(),
  verifiedByReview: Ee(),
  note: c().optional()
}), Ua = H({
  id: c(),
  group: ge(["vendor", "internal_bot", "bot"]),
  kind: ge(["person", "organization", "internal_bot", "external_bot"]),
  name: c(),
  org: c(),
  roleLabel: c().optional(),
  internalBotId: c().optional(),
  identifiers: me(lu),
  independentVerificationPhone: H({
    number: c(),
    source: c(),
    verifiedAt: c().optional()
  }).optional(),
  regularPhones: me(c()),
  verificationLevel: Rn,
  verifyLabel: c(),
  verifyEvidence: me(c()),
  tags: me(c()),
  note: c(),
  sameNamePeerIds: me(c()).optional()
}), td = H({
  channelId: c(),
  channelType: Vc,
  channelName: c(),
  state: Uc,
  updatedAt: c(),
  authorizationEndedAt: c(),
  internalBlockedAt: c(),
  submittedAt: c().nullable(),
  providerAcceptedAt: c().nullable(),
  providerReceiptAt: c().nullable(),
  detail: c()
}), cu = H({
  packageId: c(),
  createdAt: c(),
  lastCompleteSyncAt: c(),
  revokedBotId: c(),
  revokedBotName: c(),
  mailbox: c(),
  manifestSha256: c(),
  encryptedSections: me(ge(["ops", "sensitive"])),
  quorumPolicy: c(),
  encryptedPackageDownloadUrl: c(),
  signatureFingerprint: c(),
  pendingThreadsCount: bt().int().nonnegative(),
  pendingDraftsCount: bt().int().nonnegative(),
  unknownSendActionsCount: bt().int().nonnegative(),
  offlineCliCommand: c()
}), po = H({
  handoverId: c(),
  botId: c(),
  botName: c(),
  stoppedAt: c(),
  mailboxRemainsHumanUsable: ft(!0),
  successorType: ge(["none", "human", "new_bot"]),
  successorName: c().optional(),
  acceptanceStatus: ge(["not_assigned", "pending_acceptance", "accepted"]),
  acceptedAt: c().optional(),
  pendingReplies: me(c()),
  pendingDrafts: me(c()),
  unknownSends: me(c()),
  revocations: me(td),
  packageMetadata: cu
});
function Wi(t) {
  if (typeof t != "string") return;
  const e = t.trim();
  return e.length > 0 ? e : void 0;
}
const rd = xc(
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
).optional(), Dr = H({
  id: c(),
  externalBotId: rd,
  name: c(),
  status: ge(["pending_approval", "active", "revoking", "revoked"]),
  internalId: c(),
  org: c(),
  role: c(),
  mailbox: c(),
  approver: c(),
  since: c(),
  revokedAt: c().optional(),
  nationalAicSlot: H({
    status: ge(["unassigned", "bound"]),
    code: c().optional(),
    arspIssuer: c().optional(),
    arspCredentialRef: c().optional(),
    note: c()
  }),
  acpsSandbox: H({
    identifier: c().optional(),
    formatValid: Ee(),
    crc16Hex: c().optional(),
    note: c()
  }),
  e2PublicCard: H({
    publisherDomain: c(),
    verificationLevel: Rn,
    selfAssertedNote: c(),
    successorBotId: c().optional(),
    successorBotName: c().optional(),
    knownRevocationHistory: me(c())
  }),
  allowed: me(c()),
  forbidden: me(c()),
  changes: me(c()),
  handover: po.optional(),
  // V2.1 extensions (backward-compatible optional fields)
  businessCard: Ln(() => gu).optional(),
  torchlingBinding: Ln(() => yu).optional(),
  nationalAicSlots: Ln(() => wu).optional(),
  // V2.2 extension: standard X.509 / SSL public certificate metadata (NEVER contains private key)
  certificate: Ln(() => ad).optional()
}), uu = H({
  botId: c(),
  botName: c(),
  internalId: c(),
  org: c(),
  mailbox: c(),
  publisherDomain: c(),
  verificationLevel: Rn,
  reachable: Ee(),
  statusBanner: c(),
  statusTone: ge(["info", "revoked", "unreachable"]),
  revokedAt: c().optional(),
  scopeSummary: c(),
  successorNote: c().optional(),
  knownRevocationHistory: me(c()),
  independentVerifyGuidance: c()
}), fu = [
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
], mu = /^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$/, pu = c().trim().toLowerCase().regex(
  mu,
  "独立邮箱前缀须为 3-32 位小写字母、数字及 . _ - 组合，且首尾必须为字母或数字"
).refine((t) => !t.includes(".."), "独立邮箱前缀禁止包含连续点（..）").refine(
  (t) => !fu.includes(t),
  "该前缀属于系统保留邮局前缀，严禁用于 Bot 邮箱，请更换业务前缀"
), qi = H({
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
  cardDesign: Pn.optional(),
  updatedAt: c()
}), hu = H({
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
  cardDesign: Pn.optional()
}), vu = H({
  name: c(),
  role: c(),
  mailbox: c(),
  status: ge(["pending_approval", "active", "revoking", "revoked"]),
  e2Note: c()
}).strict(), bu = H({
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
  bots: me(vu)
}).strict(), gu = H({
  displayName: c().trim().min(1).max(80),
  roleTitle: c().trim().min(1).max(100),
  orgName: c().trim().min(1).max(120),
  boundarySummary: c().trim().min(1).max(400),
  verifyPhone: c().trim().min(3).max(40),
  publicCardUrl: c().trim().min(1).max(260),
  signatureText: c().max(1200),
  autoAppendSignature: Ee(),
  cardDesign: Pn.optional()
}), xu = H({
  displayName: c().trim().min(1, "电子名片展示名不能为空").max(80),
  roleTitle: c().trim().min(1, "岗位职责头衔不能为空").max(100),
  boundarySummary: c().trim().min(1, "授权边界摘要不能为空").max(400),
  verifyPhone: c().trim().min(3, "请填写独立核验总机电话").max(40),
  signatureText: c().trim().min(2, "签名档文案不能为空").max(1200),
  autoAppendSignature: Ee(),
  cardDesign: Pn.optional()
}), yu = H({
  status: ge(["unbound", "token_issued", "bound", "revoked"]),
  tokenHint: c().refine(
    (t) => !t || t.includes("****"),
    "绑定凭证摘要必须脱敏掩码（如 tlb_****a9f2），严禁包含明文"
  ).optional(),
  issuedAt: c().optional(),
  expiresAt: c().optional(),
  revokedAt: c().optional()
}), wu = H({
  oidPrefix: ft("1.2.156.3088"),
  version: c().optional(),
  arspCode: c().optional(),
  requesterCode: c().optional(),
  ontologyCode: c().optional(),
  instanceCode: c().optional(),
  bindingState: ge(["unassigned", "sandbox_only", "official_bound"])
}), ku = H({
  name: c().trim().min(2, "Bot 名称至少 2 个字符").max(60, "Bot 名称最多 60 个字符"),
  role: c().trim().min(2, "岗位职责至少 2 个字符").max(80, "岗位职责最多 80 个字符"),
  mailboxPrefix: pu,
  allowed: me(c().trim().min(1, "允许动作条目不可为空")).min(1, "请至少填写 1 项允许执行的动作"),
  forbidden: me(c().trim().min(1, "禁止红线条目不可为空")).min(1, "请至少填写 1 项明确禁止的红线"),
  signatureText: c().trim().max(1200).optional(),
  acpsSandboxCode: c().trim().max(128).refine(
    (t) => !t || !t.includes("1.2.156.3088"),
    "申请阶段严禁自生成或提交 1.2.156.3088 正式国标编码，请获批后向官方 ARSP 申领或在沙箱区校验"
  ).optional(),
  /** V2.6：可选宿主 Bot ID（如炬灵 public.bots.id CUID），长度 1..128，空串视为 undefined */
  externalBotId: rd
}).strict(), Nu = H({
  bot: Dr,
  provisionedMailbox: c().min(3),
  provisionedAccountId: c().min(1),
  oneTimeBindingToken: c().min(8),
  bindingTokenExpiresAt: c().min(1),
  bindingTokenNote: c().min(1)
}), ya = ge([
  "rfq",
  "clarification",
  "reschedule",
  "handover",
  "compliance_decline",
  "general"
]), Va = H({
  id: c().min(1),
  name: c().trim().min(1).max(80),
  category: ya,
  subjectTemplate: c().trim().min(1).max(200),
  bodyTemplate: c().trim().min(1).max(4e3),
  appendBotSignature: Ee(),
  visualDesign: An.optional(),
  updatedAt: c(),
  updatedBy: c()
}), Cu = H({
  id: c().trim().min(1).optional(),
  name: c().trim().min(1, "模板名称不能为空").max(80),
  category: ya,
  subjectTemplate: c().trim().min(1, "主题模板不能为空").max(200),
  bodyTemplate: c().trim().min(1, "正文模板不能为空").max(4e3),
  appendBotSignature: Ee(),
  visualDesign: An.optional()
}), nd = ge(["llm", "builtin_engine"]), _u = H({
  prompt: c().trim().min(2, "请用一句话描述需要的邮件模板风格或用途").max(500),
  category: ya.optional(),
  preferredPreset: Zs.optional(),
  brandTitle: c().trim().max(80).optional(),
  themeMode: ge(["light", "dark"]).optional()
}), Su = H({
  engineSource: nd,
  name: c().min(1),
  category: ya,
  subjectTemplate: c().min(1),
  bodyTemplate: c().min(1),
  visualDesign: An,
  compiledHtml: c().min(1)
}), Eu = H({
  prompt: c().trim().min(2, "请用一句话描述需要的名片风格或品牌气质").max(500),
  targetType: ge(["enterprise", "bot"]),
  orgName: c().trim().min(1).max(120),
  displayName: c().trim().min(1).max(80),
  roleTitle: c().trim().min(1).max(100),
  mailbox: c().trim().max(160).optional(),
  verifyPhone: c().trim().min(3).max(40),
  website: ga.optional(),
  boundarySummary: c().trim().max(300).optional(),
  logoUrl: ba.optional()
}), Tu = H({
  id: c().min(1),
  title: c().min(1),
  styleTag: c().min(1),
  canvas: Pn
}), Au = H({
  engineSource: nd,
  candidates: me(Tu).length(3)
}), ad = H({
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
  status: ge(["active", "revoked"]),
  revokedAt: c().optional()
}).strict(), Pu = H({
  verified: Ee(),
  certId: c().min(1),
  botId: c().min(1),
  algorithm: c().min(1),
  sha256Fingerprint: c().min(16),
  serialNumber: c().min(1),
  challenge: c().min(16),
  signatureBase64: c().min(1),
  verifiedAt: c().min(1)
}), Ru = H({
  sourceThreadId: c().trim().min(1, "请选择源邮件会话"),
  targetBotId: c().trim().min(1, "请选择目标本企业内部 Bot"),
  internalNote: c().max(2e3).default(""),
  hopCount: bt().int().min(0).max(10).optional(),
  visitedBotIds: me(c()).max(20).optional(),
  /** Explicitly rejected if caller attempts to smuggle any external recipient */
  externalRecipients: me(c()).optional()
}).strict(), Iu = H({
  thread: en,
  hopCount: bt().int().positive().max(3),
  maxHops: ft(3),
  visitedBotIds: me(c()),
  externalRecipientsIsolated: ft(!0),
  message: c()
}), Zi = H({
  principalId: c(),
  delegateBotId: c().nullable(),
  delegateBotName: c().nullable().optional(),
  delegateBotMailbox: c().nullable().optional(),
  updatedAt: c()
});
function Gi(t) {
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
const wa = Wl(null);
function dn() {
  const t = jo(wa);
  if (!t)
    throw new Error("useHost must be used inside a HostContext.Provider");
  return t;
}
const Ou = {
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
function $u(t, e, r) {
  const n = r.intervalMs, o = r.timeoutMs ?? 4500;
  let i = e.escapeCard, d = e.lastHeartbeatAt, l = null, f = null, u = !1;
  async function h() {
    f && f.abort();
    const b = new AbortController();
    f = b;
    let m = null;
    const N = new Promise((p, v) => {
      m = setTimeout(() => {
        b.abort(), v(new Error("heartbeat_timeout"));
      }, o);
    });
    try {
      const p = await Promise.race([
        t.getControlPlaneHealth(b.signal),
        N
      ]);
      return i = p.escapeCard, p.status !== "offline" && p.lastHeartbeatAt && (d = p.lastHeartbeatAt), u || r.onHealthUpdate(p), p;
    } catch {
      const p = {
        status: "offline",
        lastHeartbeatAt: d,
        offlineMessage: "连接已中断 · 界面离线不代表 Bot 已停发",
        escapeCard: i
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
const Mu = "torchlink-web-standalone", ju = H({
  authenticated: ft(!0),
  csrfToken: c().min(1),
  user: Ys
});
var Vt;
class Bu {
  constructor(e = {}) {
    _r(this, "mode", "http");
    _r(this, "baseUrl");
    _r(this, "fetchImpl");
    _r(this, "timeoutMs");
    Ri(this, Vt, null);
    this.baseUrl = (e.baseUrl ?? "/api/v1").replace(/\/$/, ""), this.fetchImpl = e.fetchImpl ?? globalThis.fetch.bind(globalThis), this.timeoutMs = e.timeoutMs ?? 1e4;
  }
  async request(e, r, n = {}) {
    const o = new AbortController(), i = n.signal, d = () => o.abort();
    i && (i.aborted ? o.abort() : i.addEventListener("abort", d, { once: !0 }));
    let l = !1;
    const f = setTimeout(() => {
      l = !0, o.abort();
    }, this.timeoutMs), u = (n.method ?? "GET").toUpperCase(), h = u === "POST" || u === "PATCH" || u === "PUT" || u === "DELETE", b = {
      "X-TorchLink-Client": Mu,
      ...n.headers
    };
    h && za(this, Vt) && !("X-CSRF-Token" in b) && (b["X-CSRF-Token"] = za(this, Vt)), n.body !== void 0 && !("Content-Type" in b) && (b["Content-Type"] = "application/json");
    let m;
    try {
      m = await this.fetchImpl(`${this.baseUrl}${e}`, {
        ...n,
        signal: o.signal,
        credentials: "include",
        headers: b
      });
    } catch (w) {
      throw l ? new Sr("TIMEOUT", "控制面请求超时，请检查网络连接", void 0, w) : new Sr("NETWORK_ERROR", "网络连接失败，无法到达控制面服务", void 0, w);
    } finally {
      clearTimeout(f), i && i.removeEventListener("abort", d);
    }
    if (!m.ok) {
      let w;
      try {
        const E = await m.json();
        typeof E.message == "string" && E.message.trim() && (w = E.message.trim());
      } catch {
      }
      throw m.status === 401 ? (jr(this, Vt, null), new Sr(
        "401_UNAUTHENTICATED",
        w || "登录状态已失效，请重新登录",
        401
      )) : m.status === 403 ? new Sr(
        "403_FORBIDDEN",
        w || "当前账号无此操作权限",
        403
      ) : new Sr(
        "HTTP_ERROR",
        w || `请求失败 (${m.status})`,
        m.status
      );
    }
    const N = m.headers.get("x-csrf-token");
    if (N && N.trim() && jr(this, Vt, N.trim()), m.status === 204 || r === null)
      return;
    let p;
    try {
      p = await m.json();
    } catch (w) {
      throw new Sr("SCHEMA_MISMATCH", "服务端返回非合法 JSON 响应", m.status, w);
    }
    e === "/session/me" && p && typeof p == "object" && "csrfToken" in p && typeof p.csrfToken == "string" && p.csrfToken.trim() && jr(this, Vt, p.csrfToken.trim());
    const v = r.safeParse(p);
    if (!v.success)
      throw new Sr(
        "SCHEMA_MISMATCH",
        "服务端返回数据结构与客户端安全契约不匹配",
        m.status,
        v.error.issues
      );
    return v.data;
  }
  // 0. POST /api/v1/auth/login & POST /api/v1/auth/logout (独立版会话认证控制器)
  async login(e) {
    jr(this, Vt, null);
    const r = await this.request("/auth/login", ju, {
      method: "POST",
      body: JSON.stringify({
        username: e.username,
        password: e.password
      })
    });
    return jr(this, Vt, r.csrfToken), r.user;
  }
  async logout() {
    try {
      await this.request("/auth/logout", null, {
        method: "POST"
      });
    } finally {
      jr(this, Vt, null);
    }
  }
  // 1. GET /api/v1/session/me
  getSessionMe() {
    return this.request("/session/me", Ys);
  }
  // 2. GET /api/v1/health/control-plane
  getControlPlaneHealth(e) {
    return this.request("/health/control-plane", Gc, { signal: e });
  }
  // 3. GET /api/v1/mailboxes/{id}/sync-health
  getMailboxSyncHealth(e) {
    return this.request(
      `/mailboxes/${encodeURIComponent(e)}/sync-health`,
      zc
    );
  }
  // 4. GET/PATCH /api/v1/mail/threads + GET /api/v1/mail/threads/{id} + drafts
  listMailThreads(e) {
    var o;
    const r = new URLSearchParams();
    e != null && e.folder && r.set("folder", e.folder), e != null && e.search && r.set("search", e.search), e != null && e.contactEmail && r.set("contactEmail", e.contactEmail), (o = e == null ? void 0 : e.confirmedEmailsOnly) != null && o.length && r.set("confirmedEmailsOnly", e.confirmedEmailsOnly.join(","));
    const n = r.toString();
    return this.request(`/mail/threads${n ? `?${n}` : ""}`, me(en));
  }
  getMailThread(e) {
    return this.request(`/mail/threads/${encodeURIComponent(e)}`, en.nullable());
  }
  updateMailThreads(e, r) {
    return this.request("/mail/threads", me(en), {
      method: "PATCH",
      body: JSON.stringify({ threadIds: e, patch: r })
    });
  }
  listDrafts() {
    return this.request("/mail/drafts", me(Ui));
  }
  saveDraft(e) {
    var n, o, i, d, l;
    const r = {
      ...e,
      id: ((n = e.id) == null ? void 0 : n.trim()) || `draft_${Date.now()}`,
      mode: e.mode || "new",
      threadId: (o = e.threadId) != null && o.trim() ? e.threadId.trim() : void 0,
      senderMode: e.senderMode || "human",
      to: e.to ?? "",
      subject: e.subject ?? "",
      body: e.body ?? "",
      botId: e.senderMode === "bot" && ((i = e.botId) != null && i.trim()) ? e.botId.trim() : void 0,
      cc: (d = e.cc) != null && d.trim() ? e.cc.trim() : void 0,
      quotedText: (l = e.quotedText) != null && l.trim() ? e.quotedText : void 0,
      attachments: e.attachments ?? [],
      perVendorOverrides: e.perVendorOverrides && Object.keys(e.perVendorOverrides).length > 0 ? e.perVendorOverrides : void 0
    };
    return this.request("/mail/drafts", Ui, {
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
    return this.request(`/mail/threads/${encodeURIComponent(e)}/takeover`, en, {
      method: "POST",
      body: JSON.stringify({ reason: r })
    });
  }
  // 6. POST /api/v1/mail/actions/pre-send-check & POST /api/v1/mail/actions/{action_id}/send
  preSendCheck(e) {
    return this.request("/mail/actions/pre-send-check", Qc, {
      method: "POST",
      body: JSON.stringify(e)
    });
  }
  sendMailAction(e, r) {
    const n = eu.parse(r);
    return this.request(
      `/mail/actions/${encodeURIComponent(e)}/send`,
      tu,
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
      ru,
      {
        method: "POST",
        body: JSON.stringify(r)
      }
    );
  }
  // 8. GET /api/v1/calendar/week
  getCalendarWeek(e) {
    const r = e ? `?weekStart=${encodeURIComponent(e)}` : "";
    return this.request(`/calendar/week${r}`, Hi);
  }
  setPrivateCalendarAuth(e) {
    return this.request("/calendar/private-auth", Hi, {
      method: "POST",
      body: JSON.stringify({ state: e })
    });
  }
  // 9. POST /api/v1/calendar/proposals/validate-and-send & GET /api/v1/calendar/external-preview?contact_id=
  async validateAndSendCalendarProposal(e) {
    const r = mo(e.attendeeEmail);
    if (!r.valid)
      throw new Error(r.error);
    return this.request("/calendar/proposals/validate-and-send", iu, {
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
      du
    );
  }
  // 10. GET/POST /api/v1/contacts & identifiers
  listContacts(e) {
    const r = new URLSearchParams();
    e != null && e.group && r.set("group", e.group), e != null && e.search && r.set("search", e.search);
    const n = r.toString();
    return this.request(`/contacts${n ? `?${n}` : ""}`, me(Ua));
  }
  addContactIdentifier(e, r) {
    return this.request(
      `/contacts/${encodeURIComponent(e)}/identifiers`,
      Ua,
      {
        method: "POST",
        body: JSON.stringify(r)
      }
    );
  }
  reviewContactIdentifier(e, r, n) {
    return this.request(
      `/contacts/${encodeURIComponent(e)}/identifiers/${encodeURIComponent(r)}/review`,
      Ua,
      {
        method: "POST",
        body: JSON.stringify({ decision: n })
      }
    );
  }
  // 11. GET/POST /api/v1/bots / public-card-preview / stop-and-handover / revocations
  listBots(e) {
    const r = new URLSearchParams(), n = Wi(e == null ? void 0 : e.externalBotId);
    n && r.set("externalBotId", n);
    const o = r.toString();
    return this.request(`/bots${o ? `?${o}` : ""}`, me(Dr));
  }
  listBotIdentities(e) {
    return this.listBots(e);
  }
  createBot(e) {
    const r = Wi(e.externalBotId);
    if (r && r.length > 128)
      return Promise.reject(new Error("externalBotId 长度最多 128 个字符"));
    const n = {
      ...e,
      externalBotId: r
    };
    return this.request("/bots", Dr, {
      method: "POST",
      body: JSON.stringify(n)
    });
  }
  async approveBot(e) {
    return (await this.approveBotIdentity(e)).bot;
  }
  async approveBotIdentity(e) {
    return this.request(`/bots/${encodeURIComponent(e)}/approve`, Nu, {
      method: "POST"
    });
  }
  async bindNationalAic(e, r) {
    var o;
    const n = qc.safeParse(r);
    if (!n.success)
      throw new Error(((o = n.error.issues[0]) == null ? void 0 : o.message) || "正式身份编码或 ARSP 凭证校验未通过");
    return this.request(
      `/bots/${encodeURIComponent(e)}/national-aic`,
      Dr,
      {
        method: "POST",
        body: JSON.stringify(n.data)
      }
    );
  }
  updateAcpsSandbox(e, r) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/acps-sandbox`,
      Dr,
      {
        method: "POST",
        body: JSON.stringify({ identifier: r })
      }
    );
  }
  getBotPublicCardPreview(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/public-card-preview`,
      uu
    );
  }
  stopAndHandoverBot(e, r) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/stop-and-handover`,
      po,
      {
        method: "POST",
        body: JSON.stringify(r)
      }
    );
  }
  acceptHandover(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/handover/accept`,
      po,
      {
        method: "POST"
      }
    );
  }
  getBotRevocations(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/revocations`,
      me(td)
    );
  }
  // 12. V2.1: Enterprise Profile & Public Enterprise Self-Asserted Card
  getEnterpriseProfile() {
    return this.request("/enterprise/profile", qi);
  }
  updateEnterpriseProfile(e) {
    var n;
    const r = hu.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "企业名片配置校验未通过");
    return this.request("/enterprise/profile", qi, {
      method: "PUT",
      body: JSON.stringify(r.data)
    });
  }
  async getPublicEnterpriseCardPreview() {
    const e = await this.getEnterpriseProfile();
    return this.request(
      `/public/enterprise-card/${encodeURIComponent(e.botSubdomain)}`,
      bu
    );
  }
  // 13. V2.1: Bot Online Application & Business Card
  applyBotIdentity(e) {
    var n;
    const r = ku.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "Bot 申请参数校验未通过");
    return this.request("/bots/applications", Dr, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  updateBotBusinessCard(e, r) {
    var o;
    const n = xu.safeParse(r);
    if (!n.success)
      throw new Error(((o = n.error.issues[0]) == null ? void 0 : o.message) || "Bot 电子名片校验未通过");
    return this.request(
      `/bots/${encodeURIComponent(e)}/business-card`,
      Dr,
      {
        method: "PATCH",
        body: JSON.stringify(n.data)
      }
    );
  }
  // 14. V2.1: Mail Templates CRUD
  listMailTemplates() {
    return this.request("/mail/templates", me(Va));
  }
  saveMailTemplate(e) {
    var n;
    const r = Cu.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "邮件模板参数校验未通过");
    return r.data.id ? this.request(
      `/mail/templates/${encodeURIComponent(r.data.id)}`,
      Va,
      {
        method: "PUT",
        body: JSON.stringify(r.data)
      }
    ) : this.request("/mail/templates", Va, {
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
    const r = _u.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "AI 模板生成参数无效");
    return this.request("/ai/generate-mail-template", Su, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  generateBusinessCardsWithAi(e) {
    var n;
    const r = Eu.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "AI 名片生成参数无效");
    return this.request("/ai/generate-business-cards", Au, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  // 16. V2.2: Standard X.509 / SSL Bot Certificate & Cryptographic Handshake
  issueBotCertificate(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/certificate/issue`,
      ad,
      { method: "POST" }
    );
  }
  handshakeBotCertificate(e, r) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/certificate/handshake`,
      Pu,
      {
        method: "POST",
        body: JSON.stringify({ challenge: r })
      }
    );
  }
  // 17. V2.2: Internal Bot Forward
  internalForwardToBot(e) {
    var n;
    const r = Ru.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "内部转发参数无效");
    return this.request("/mail/actions/internal-forward", Iu, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  // 18. V2.2: Human-Leading-Multi-Bot Calendar Delegation
  getCalendarDelegate() {
    return this.request("/calendar/delegate", Zi);
  }
  setCalendarDelegate(e) {
    return this.request("/calendar/delegate", Zi, {
      method: "PUT",
      body: JSON.stringify({ delegateBotId: e })
    });
  }
}
Vt = new WeakMap();
var od = !!(typeof window < "u" && window.document && window.document.createElement), Du = Object.defineProperty, ln = (t, e) => Du(t, "name", { value: e, configurable: !0 });
function zt(t, e, { checkForDefaultPrevented: r = !0 } = {}) {
  return /* @__PURE__ */ ln(function(o) {
    if (t == null || t(o), r === !1 || !o || !o.defaultPrevented)
      return e == null ? void 0 : e(o);
  }, "handleEvent");
}
ln(zt, "composeEventHandlers");
function Lu(t) {
  var e;
  if (!od)
    throw new Error("Cannot access window outside of the DOM");
  return ((e = t == null ? void 0 : t.ownerDocument) == null ? void 0 : e.defaultView) ?? window;
}
ln(Lu, "getOwnerWindow");
function ho(t) {
  if (!od)
    throw new Error("Cannot access document outside of the DOM");
  return (t == null ? void 0 : t.ownerDocument) ?? document;
}
ln(ho, "getOwnerDocument");
function id(t, e = !1) {
  const { activeElement: r } = ho(t);
  if (!(r != null && r.nodeName))
    return null;
  if (sd(r) && r.contentDocument)
    return id(r.contentDocument.body, e);
  if (e) {
    const n = r.getAttribute("aria-activedescendant");
    if (n) {
      const o = ho(r).getElementById(n);
      if (o)
        return o;
    }
  }
  return r;
}
ln(id, "getActiveElement");
function sd(t) {
  return t.tagName === "IFRAME";
}
ln(sd, "isFrame");
var zu = Object.defineProperty, Fo = (t, e) => zu(t, "name", { value: e, configurable: !0 });
function vo(t, e) {
  if (typeof t == "function")
    return t(e);
  t != null && (t.current = e);
}
Fo(vo, "setRef");
function dd(...t) {
  return (e) => {
    let r = !1;
    const n = t.map((o) => {
      const i = vo(o, e);
      return !r && typeof i == "function" && (r = !0), i;
    });
    if (r)
      return () => {
        for (let o = 0; o < n.length; o++) {
          const i = n[o];
          typeof i == "function" ? i() : vo(t[o], null);
        }
      };
  };
}
Fo(dd, "composeRefs");
function Xt(...t) {
  return x.useCallback(dd(...t), t);
}
Fo(Xt, "useComposedRefs");
var Fu = Object.defineProperty, Lt = (t, e) => Fu(t, "name", { value: e, configurable: !0 });
// @__NO_SIDE_EFFECTS__
function Uu(t, e) {
  const r = x.createContext(e);
  r.displayName = t + "Context";
  const n = /* @__PURE__ */ Lt((i) => {
    const { children: d, ...l } = i, f = x.useMemo(() => l, Object.values(l));
    return /* @__PURE__ */ a(r.Provider, { value: f, children: d });
  }, "Provider");
  n.displayName = t + "Provider";
  function o(i, d = {}) {
    const { optional: l = !1 } = d, f = x.useContext(r);
    if (f) return f;
    if (e !== void 0) return e;
    if (!l)
      throw new Error(`\`${i}\` must be used within \`${t}\``);
  }
  return Lt(o, "useContext"), [n, o];
}
Lt(Uu, "createContext");
// @__NO_SIDE_EFFECTS__
function ka(t, e = []) {
  let r = [];
  function n(i, d) {
    const l = x.createContext(d);
    l.displayName = i + "Context";
    const f = r.length;
    r = [...r, d];
    const u = /* @__PURE__ */ Lt((b) => {
      var E;
      const { scope: m, children: N, ...p } = b, v = ((E = m == null ? void 0 : m[t]) == null ? void 0 : E[f]) || l, w = x.useMemo(() => p, Object.values(p));
      return /* @__PURE__ */ a(v.Provider, { value: w, children: N });
    }, "Provider");
    u.displayName = i + "Provider";
    function h(b, m, N = {}) {
      var E;
      const { optional: p = !1 } = N, v = ((E = m == null ? void 0 : m[t]) == null ? void 0 : E[f]) || l, w = x.useContext(v);
      if (w) return w;
      if (d !== void 0) return d;
      if (!p)
        throw new Error(`\`${b}\` must be used within \`${i}\``);
    }
    return Lt(h, "useContext"), [u, h];
  }
  Lt(n, "createContext");
  const o = /* @__PURE__ */ Lt(() => {
    const i = r.map((d) => x.createContext(d));
    return /* @__PURE__ */ Lt(function(l) {
      const f = (l == null ? void 0 : l[t]) || i;
      return x.useMemo(
        () => ({ [`__scope${t}`]: { ...l, [t]: f } }),
        [l, f]
      );
    }, "useScope");
  }, "createScope");
  return o.scopeName = t, [n, ld(o, ...e)];
}
Lt(ka, "createContextScope");
function ld(...t) {
  const e = t[0];
  if (t.length === 1) return e;
  const r = /* @__PURE__ */ Lt(() => {
    const n = t.map((o) => ({
      useScope: o(),
      scopeName: o.scopeName
    }));
    return /* @__PURE__ */ Lt(function(i) {
      const d = n.reduce((l, { useScope: f, scopeName: u }) => {
        const b = f(i)[`__scope${u}`];
        return { ...l, ...b };
      }, {});
      return x.useMemo(() => ({ [`__scope${e.scopeName}`]: d }), [d]);
    }, "useComposedScopes");
  }, "createScope");
  return r.scopeName = e.scopeName, r;
}
Lt(ld, "composeContextScopes");
var It = globalThis != null && globalThis.document ? x.useLayoutEffect : () => {
}, Vu = Object.defineProperty, Hu = (t, e) => Vu(t, "name", { value: e, configurable: !0 }), Wu = x[" useId ".trim().toString()] || (() => {
}), qu = 0;
function tn(t) {
  const [e, r] = x.useState(Wu());
  return It(() => {
    t || r((n) => n ?? String(qu++));
  }, [t]), t || (e ? `radix-${e}` : "");
}
Hu(tn, "useId");
var Zu = Object.defineProperty, Gu = (t, e) => Zu(t, "name", { value: e, configurable: !0 }), Xi = x[" useEffectEvent ".trim().toString()], Yi = x[" useInsertionEffect ".trim().toString()];
function cd(t) {
  if (typeof Xi == "function")
    return Xi(t);
  const e = x.useRef(() => {
    throw new Error("Cannot call an event handler while rendering.");
  });
  return typeof Yi == "function" ? Yi(() => {
    e.current = t;
  }) : It(() => {
    e.current = t;
  }), x.useMemo(() => ((...r) => {
    var n;
    return (n = e.current) == null ? void 0 : n.call(e, ...r);
  }), []);
}
Gu(cd, "useEffectEvent");
var Xu = Object.defineProperty, In = (t, e) => Xu(t, "name", { value: e, configurable: !0 }), Yu = x[" useInsertionEffect ".trim().toString()] || It;
function Uo({
  prop: t,
  defaultProp: e,
  onChange: r = /* @__PURE__ */ In(() => {
  }, "onChange"),
  caller: n
}) {
  const [o, i, d] = ud({
    defaultProp: e,
    onChange: r
  }), l = t !== void 0, f = l ? t : o, u = x.useCallback(
    (h) => {
      var b;
      if (l) {
        const m = fd(h) ? h(t) : h;
        m !== t && ((b = d.current) == null || b.call(d, m));
      } else
        i(h);
    },
    [l, t, i, d]
  );
  return [f, u];
}
In(Uo, "useControllableState");
function ud({
  defaultProp: t,
  onChange: e
}) {
  const [r, n] = x.useState(t), o = x.useRef(r), i = x.useRef(e);
  return Yu(() => {
    i.current = e;
  }, [e]), x.useEffect(() => {
    var d;
    o.current !== r && ((d = i.current) == null || d.call(i, r), o.current = r);
  }, [r, o]), [r, n, i];
}
In(ud, "useUncontrolledState");
function fd(t) {
  return typeof t == "function";
}
In(fd, "isFunction");
var Ki = Symbol("RADIX:SYNC_STATE");
function Ku(t, e, r, n) {
  const { prop: o, defaultProp: i, onChange: d, caller: l } = e, f = o !== void 0, u = cd(d), h = [{ ...r, state: i }];
  n && h.push(n);
  const [b, m] = x.useReducer(
    (w, E) => {
      if (E.type === Ki)
        return { ...w, state: E.state };
      const $ = t(w, E);
      return f && !Object.is($.state, w.state) && u($.state), $;
    },
    ...h
  ), N = b.state, p = x.useRef(N);
  x.useEffect(() => {
    p.current !== N && (p.current = N, f || u(N));
  }, [N, p, f]);
  const v = x.useMemo(() => o !== void 0 ? { ...b, state: o } : b, [b, o]);
  return x.useEffect(() => {
    f && !Object.is(o, b.state) && m({ type: Ki, state: o });
  }, [o, b.state, f]), [v, m];
}
In(Ku, "useControllableStateReducer");
var Ju = Object.defineProperty, md = (t, e) => Ju(t, "name", { value: e, configurable: !0 });
function Qu(t) {
  return !(!t || {}.toString.call(t) !== "[object Function]");
}
md(Qu, "isFunction");
function pd(t) {
  return typeof t == "object" && t !== null && "then" in t;
}
md(pd, "isPromiseLike");
var ef = Object.defineProperty, hd = (t, e) => ef(t, "name", { value: e, configurable: !0 }), Ji = x[" use ".trim().toString()], tf = Symbol.for("react.lazy");
function Vo(t) {
  return t != null && typeof t == "object" && "$$typeof" in t && t.$$typeof === tf && "_payload" in t && pd(t._payload);
}
hd(Vo, "isLazyComponent");
function vd(t) {
  let e = t;
  for (; Vo(e) && typeof Ji == "function"; )
    e = Ji(e._payload);
  return e;
}
hd(vd, "useUnwrappedLazy");
var rf = Object.defineProperty, ir = (t, e) => rf(t, "name", { value: e, configurable: !0 }), Qi = x[" use ".trim().toString()];
// @__NO_SIDE_EFFECTS__
function Na(t) {
  const e = x.forwardRef((r, n) => {
    let { children: o, ...i } = r, d = null, l = !1;
    const f = [];
    o = vd(o), x.Children.forEach(o, (m) => {
      var N;
      if (yd(m)) {
        l = !0;
        const p = m;
        let v = "child" in p.props ? p.props.child : p.props.children;
        for (; Vo(v) && typeof Qi == "function"; )
          v = Qi(v._payload);
        d = af(p, v), f.push((N = d == null ? void 0 : d.props) == null ? void 0 : N.children);
      } else
        f.push(m);
    }), d ? d = x.cloneElement(d, void 0, f) : (
      // A `Slottable` was found but it didn't resolve to a single element (e.g.
      // it wrapped multiple elements, text, or a render-prop `child` that
      // wasn't an element). Don't fall back to treating the `Slottable` wrapper
      // itself as the slot target — throw a descriptive error below instead.
      !l && x.Children.count(o) === 1 && x.isValidElement(o) && (d = o)
    );
    const u = d ? xd(d) : void 0, h = Xt(n, u);
    if (!d) {
      if (o || o === 0)
        throw new Error(
          l ? sf(t) : of(t)
        );
      return o;
    }
    const b = gd(i, d.props ?? {});
    return d.type !== x.Fragment && (b.ref = n ? h : u), x.cloneElement(d, b);
  });
  return e.displayName = `${t}.Slot`, e;
}
ir(Na, "createSlot");
var bd = Symbol.for("radix.slottable");
// @__NO_SIDE_EFFECTS__
function nf(t) {
  const e = /* @__PURE__ */ ir((r) => "child" in r ? r.children(r.child) : r.children, "Slottable");
  return e.displayName = `${t}.Slottable`, e.__radixId = bd, e;
}
ir(nf, "createSlottable");
var af = /* @__PURE__ */ ir((t, e) => "child" in t.props ? x.isValidElement(e) ? x.cloneElement(e, void 0, t.props.children(e.props.children)) : null : x.isValidElement(e) ? e : null, "getSlottableElementFromSlottable");
function gd(t, e) {
  const r = { ...e };
  for (const n in e) {
    const o = t[n], i = e[n];
    /^on[A-Z]/.test(n) ? o && i ? r[n] = (...l) => {
      const f = i(...l);
      return o(...l), f;
    } : o && (r[n] = o) : n === "style" ? r[n] = { ...o, ...i } : n === "className" ? r[n] = [o, i].filter(Boolean).join(" ") : n === "aria-describedby" && (r[n] = wd(i, o));
  }
  return { ...t, ...r };
}
ir(gd, "mergeProps");
function xd(t) {
  var n, o;
  let e = (n = Object.getOwnPropertyDescriptor(t.props, "ref")) == null ? void 0 : n.get, r = e && "isReactWarning" in e && e.isReactWarning;
  return r ? t.ref : (e = (o = Object.getOwnPropertyDescriptor(t, "ref")) == null ? void 0 : o.get, r = e && "isReactWarning" in e && e.isReactWarning, r ? t.props.ref : t.props.ref || t.ref);
}
ir(xd, "getElementRef");
function yd(t) {
  return x.isValidElement(t) && typeof t.type == "function" && "__radixId" in t.type && t.type.__radixId === bd;
}
ir(yd, "isSlottable");
function wd(...t) {
  const e = /* @__PURE__ */ new Set();
  for (const r of t)
    if (typeof r == "string")
      for (const n of String(r).trim().split(/\s+/))
        n && e.add(n);
  return e.size > 0 ? Array.from(e).join(" ") : void 0;
}
ir(wd, "concatAriaDescribedby");
var of = /* @__PURE__ */ ir((t) => `${t} failed to slot onto its children. Expected a single React element child or \`Slottable\`.`, "createSlotError"), sf = /* @__PURE__ */ ir((t) => `${t} failed to slot onto its \`Slottable\`. Expected \`Slottable\` to receive a single React element child.`, "createSlottableError"), df = Object.defineProperty, lf = (t, e) => df(t, "name", { value: e, configurable: !0 }), cf = [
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
], sr = cf.reduce((t, e) => {
  const r = /* @__PURE__ */ Na(`Primitive.${e}`), n = x.forwardRef((o, i) => {
    const { asChild: d, ...l } = o, f = d ? r : e;
    return typeof window < "u" && (window[Symbol.for("radix-ui")] = !0), /* @__PURE__ */ a(f, { ...l, ref: i });
  });
  return n.displayName = `Primitive.${e}`, { ...t, [e]: n };
}, {});
function kd(t, e) {
  t && Bo.flushSync(() => t.dispatchEvent(e));
}
lf(kd, "dispatchDiscreteCustomEvent");
var uf = Object.defineProperty, ff = (t, e) => uf(t, "name", { value: e, configurable: !0 }), es = x[" useInsertionEffect ".trim().toString()];
function Hr(t) {
  const e = x.useRef(t);
  return typeof es == "function" ? es(() => {
    e.current = t;
  }) : It(() => {
    e.current = t;
  }), x.useMemo(() => ((...r) => {
    var n;
    return (n = e.current) == null ? void 0 : n.call(e, ...r);
  }), []);
}
ff(Hr, "useCallbackRef");
var mf = Object.defineProperty, xt = (t, e) => mf(t, "name", { value: e, configurable: !0 }), bo = "dismissableLayer.update", pf = "dismissableLayer.pointerDownOutside", hf = "dismissableLayer.focusOutside", ts, Nd = x.createContext({
  layers: /* @__PURE__ */ new Set(),
  layersWithOutsidePointerEventsDisabled: /* @__PURE__ */ new Set(),
  branches: /* @__PURE__ */ new Set(),
  // Outside elements that belong to a layer's own dismiss affordance (eg, a
  // dialog overlay). Pressing them should dismiss the layer regardless of
  // whether or not they stop propagation.
  //
  // See https://github.com/radix-ui/primitives/issues/3346
  dismissableSurfaces: /* @__PURE__ */ new Set()
}), Cd = /* @__PURE__ */ x.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ xt(function(e, r) {
    const {
      disableOutsidePointerEvents: n = !1,
      deferPointerDownOutside: o = !1,
      onEscapeKeyDown: i,
      onPointerDownOutside: d,
      onFocusOutside: l,
      onInteractOutside: f,
      onDismiss: u,
      ...h
    } = e, b = x.useContext(Nd), [m, N] = x.useState(null), p = (m == null ? void 0 : m.ownerDocument) ?? (globalThis == null ? void 0 : globalThis.document), [, v] = x.useState({}), w = Xt(r, N), E = Array.from(b.layers), [$] = [
      ...b.layersWithOutsidePointerEventsDisabled
    ].slice(-1), M = $ ? E.indexOf($) : -1, j = m ? E.indexOf(m) : -1, _ = b.layersWithOutsidePointerEventsDisabled.size > 0 || n, S = j >= M, P = x.useRef(!1), D = Sd(
      (B) => {
        d == null || d(B), f == null || f(B), B.defaultPrevented || u == null || u();
      },
      {
        ownerDocument: p,
        deferPointerDownOutside: o,
        isDeferredPointerDownOutsideRef: P,
        dismissableSurfaces: b.dismissableSurfaces,
        shouldHandlePointerDownOutside: x.useCallback(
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
    ), X = Ed((B) => {
      if (o && P.current)
        return;
      const de = B.target;
      [...b.branches].some((L) => L.contains(de)) || (l == null || l(B), f == null || f(B), B.defaultPrevented || u == null || u());
    }, p), K = m ? j === E.length - 1 : !1, se = Hr((B) => {
      B.key === "Escape" && (B.isComposing || B.keyCode === 229 || (i == null || i(B), !B.defaultPrevented && u && (B.preventDefault(), u())));
    });
    return x.useEffect(() => {
      if (K)
        return p.addEventListener("keydown", se, { capture: !0 }), () => p.removeEventListener("keydown", se, { capture: !0 });
    }, [p, K, se]), x.useEffect(() => {
      if (m)
        return n && (b.layersWithOutsidePointerEventsDisabled.size === 0 && (ts = p.body.style.pointerEvents, p.body.style.pointerEvents = "none"), b.layersWithOutsidePointerEventsDisabled.add(m)), b.layers.add(m), go(), () => {
          n && (b.layersWithOutsidePointerEventsDisabled.delete(m), b.layersWithOutsidePointerEventsDisabled.size === 0 && (p.body.style.pointerEvents = ts));
        };
    }, [m, p, n, b]), x.useEffect(() => () => {
      m && (b.layers.delete(m), b.layersWithOutsidePointerEventsDisabled.delete(m), go());
    }, [m, b]), x.useEffect(() => {
      const B = /* @__PURE__ */ xt(() => v({}), "handleUpdate");
      return document.addEventListener(bo, B), () => document.removeEventListener(bo, B);
    }, []), /* @__PURE__ */ a(
      sr.div,
      {
        ...h,
        ref: w,
        style: {
          pointerEvents: _ ? S ? "auto" : "none" : void 0,
          ...e.style
        },
        onFocusCapture: zt(e.onFocusCapture, X.onFocusCapture),
        onBlurCapture: zt(e.onBlurCapture, X.onBlurCapture),
        onPointerDownCapture: zt(
          e.onPointerDownCapture,
          D.onPointerDownCapture
        )
      }
    );
  }, "DismissableLayer")
), rs = /* @__PURE__ */ xt(() => {
}, "NOOP_CLICK_LISTENER_FOR_IOS_SAFARI_TAPS");
function _d() {
  const t = x.useContext(Nd), [e, r] = x.useState(null);
  return x.useEffect(() => {
    if (e)
      return t.dismissableSurfaces.add(e), e.addEventListener("click", rs), () => {
        t.dismissableSurfaces.delete(e), e.removeEventListener("click", rs);
      };
  }, [e, t.dismissableSurfaces]), r;
}
xt(_d, "useDismissableLayerSurface");
var vf = /* @__PURE__ */ xt(() => !0, "IS_TRUE");
function Sd(t, e) {
  const {
    ownerDocument: r = globalThis == null ? void 0 : globalThis.document,
    deferPointerDownOutside: n = !1,
    isDeferredPointerDownOutsideRef: o,
    dismissableSurfaces: i,
    shouldHandlePointerDownOutside: d = vf
  } = e, l = Hr(t), f = x.useRef(!1), u = x.useRef(!1), h = x.useRef(/* @__PURE__ */ new Map()), b = x.useRef((m) => {
  });
  return x.useEffect(() => {
    let m = !0;
    const N = /* @__PURE__ */ new Set();
    function p() {
      u.current = !1, o.current = !1, h.current.clear();
    }
    xt(p, "resetOutsideInteraction");
    function v() {
      return Array.from(h.current.values()).some(Boolean);
    }
    xt(v, "isOutsideInteractionIntercepted");
    function w(_) {
      if (!u.current)
        return;
      const S = _.target;
      if (S instanceof Node && [...i].some((D) => D.contains(S)) || h.current.set(_.type, !0), _.type === "click") {
        const D = window.setTimeout(() => {
          N.delete(D), u.current && b.current(_);
        }, 0);
        N.add(D);
      }
    }
    xt(w, "handleInteractionCapture");
    function E(_) {
      u.current && h.current.set(_.type, !1);
    }
    xt(E, "handleInteractionBubble");
    const $ = /* @__PURE__ */ xt((_) => {
      if (_.target && !f.current) {
        let S = function() {
          r.removeEventListener("click", b.current);
          const D = v();
          p(), D || Ho(
            pf,
            l,
            P,
            { discrete: !0 }
          );
        };
        if (xt(S, "handleAndDispatchPointerDownOutsideEvent"), !d(_.target)) {
          r.removeEventListener("click", b.current), p(), f.current = !1;
          return;
        }
        const P = { originalEvent: _ };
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
      r.addEventListener(_, w, !0), r.addEventListener(_, E);
    const j = window.setTimeout(() => {
      N.delete(j), r.addEventListener("pointerdown", $);
    }, 0);
    return N.add(j), () => {
      m = !1, p();
      for (const _ of N)
        window.clearTimeout(_);
      r.removeEventListener("pointerdown", $), r.removeEventListener("click", b.current);
      for (const _ of M)
        r.removeEventListener(_, w, !0), r.removeEventListener(_, E);
    };
  }, [
    r,
    l,
    n,
    o,
    i,
    d
  ]), {
    // ensures we check React component tree (not just DOM tree)
    onPointerDownCapture: /* @__PURE__ */ xt(() => f.current = !0, "onPointerDownCapture")
  };
}
xt(Sd, "usePointerDownOutside");
function Ed(t, e = globalThis == null ? void 0 : globalThis.document) {
  const r = Hr(t), n = x.useRef(!1);
  return x.useEffect(() => {
    const o = /* @__PURE__ */ xt((i) => {
      i.target && !n.current && Ho(hf, r, { originalEvent: i }, {
        discrete: !1
      });
    }, "handleFocus");
    return e.addEventListener("focusin", o), () => e.removeEventListener("focusin", o);
  }, [e, r]), {
    onFocusCapture: /* @__PURE__ */ xt(() => n.current = !0, "onFocusCapture"),
    onBlurCapture: /* @__PURE__ */ xt(() => n.current = !1, "onBlurCapture")
  };
}
xt(Ed, "useFocusOutside");
function go() {
  const t = new CustomEvent(bo);
  document.dispatchEvent(t);
}
xt(go, "dispatchUpdate");
function Ho(t, e, r, { discrete: n }) {
  const o = r.originalEvent.target, i = new CustomEvent(t, { bubbles: !1, cancelable: !0, detail: r });
  e && o.addEventListener(t, e, { once: !0 }), n ? kd(o, i) : o.dispatchEvent(i);
}
xt(Ho, "handleAndDispatchCustomEvent");
var bf = Object.defineProperty, vt = (t, e) => bf(t, "name", { value: e, configurable: !0 }), Ha = "focusScope.autoFocusOnMount", Wa = "focusScope.autoFocusOnUnmount", ns = { bubbles: !1, cancelable: !0 }, Td = /* @__PURE__ */ x.forwardRef(
  /* @__PURE__ */ vt(function(e, r) {
    const {
      loop: n = !1,
      trapped: o = !1,
      branches: i,
      onMountAutoFocus: d,
      onUnmountAutoFocus: l,
      ...f
    } = e, [u, h] = x.useState(null), b = Hr(d), m = Hr(l), N = x.useRef(null), p = Xt(r, h), v = x.useRef(i);
    x.useEffect(() => {
      v.current = i;
    });
    const w = x.useCallback(
      (M) => {
        if (!M)
          return !1;
        if (u != null && u.contains(M))
          return !0;
        const j = v.current;
        return j ? j.some((_) => _.contains(M)) : !1;
      },
      [u]
    ), E = x.useRef({
      paused: !1,
      pause() {
        this.paused = !0;
      },
      resume() {
        this.paused = !1;
      }
    }).current;
    x.useEffect(() => {
      if (!o)
        return;
      function M(P) {
        if (E.paused || !u)
          return;
        const D = P.target;
        w(D) ? N.current = D : ur(N.current, { select: !0 });
      }
      vt(M, "handleFocusIn");
      function j(P) {
        if (E.paused || !u)
          return;
        const D = P.relatedTarget;
        D !== null && (w(D) || ur(N.current, { select: !0 }));
      }
      vt(j, "handleFocusOut");
      function _(P) {
        if (document.activeElement === document.body && !w(N.current)) {
          for (const X of P)
            if (X.removedNodes.length > 0) {
              ur(u);
              return;
            }
        }
      }
      vt(_, "handleMutations"), document.addEventListener("focusin", M), document.addEventListener("focusout", j);
      const S = new MutationObserver(_);
      return u && S.observe(u, { childList: !0, subtree: !0 }), () => {
        document.removeEventListener("focusin", M), document.removeEventListener("focusout", j), S.disconnect();
      };
    }, [o, u, E.paused, w]), x.useEffect(() => {
      if (u) {
        as.add(E);
        const M = document.activeElement;
        if (!u.contains(M)) {
          const _ = new CustomEvent(Ha, ns);
          u.addEventListener(Ha, b), u.dispatchEvent(_), _.defaultPrevented || (Rd(jd(Zo(u)), { select: !0 }), document.activeElement === M && ur(u));
        }
        return () => {
          u.removeEventListener(Ha, b);
          const _ = u.ownerDocument, S = CustomEvent;
          setTimeout(() => {
            const P = new S(Wa, ns);
            u.addEventListener(Wa, m), u.dispatchEvent(P), P.defaultPrevented || ur(M ?? _.body, { select: !0 }), u.removeEventListener(Wa, m), as.remove(E);
          }, 0);
        };
      }
    }, [u, b, m, E]);
    const $ = x.useCallback(
      (M) => {
        if (!n && !o || E.paused || M.nativeEvent.isComposing || M.keyCode === 229)
          return;
        const j = M.key === "Tab" && !M.altKey && !M.ctrlKey && !M.metaKey, _ = document.activeElement;
        if (j && _) {
          const S = M.currentTarget, [P, D] = Id(S);
          P && D ? !M.shiftKey && _ === D ? (M.preventDefault(), n && ur(P, { select: !0 })) : M.shiftKey && _ === P && (M.preventDefault(), n && ur(D, { select: !0 })) : _ === S && M.preventDefault();
        }
      },
      [n, o, E.paused]
    );
    return /* @__PURE__ */ a(sr.div, { tabIndex: -1, ...f, ref: p, onKeyDown: $ });
  }, "FocusScope")
), Ad = x.createContext(null);
function Wo({ registry: t, children: e }) {
  return t ? /* @__PURE__ */ a(Ad.Provider, { value: t, children: e }) : e;
}
vt(Wo, "FocusScopeBranchProvider");
function qo() {
  const [t, e] = x.useState([]), r = x.useMemo(
    () => ({
      add: /* @__PURE__ */ vt((n) => e((o) => o.includes(n) ? o : [...o, n]), "add"),
      remove: /* @__PURE__ */ vt((n) => e((o) => o.filter((i) => i !== n)), "remove")
    }),
    []
  );
  return { nodes: t, registry: r };
}
vt(qo, "useFocusScopeBranchRegistry");
function Pd(t) {
  const e = x.useContext(Ad);
  x.useEffect(() => {
    if (!(!t || !e))
      return e.add(t), () => e.remove(t);
  }, [t, e]);
}
vt(Pd, "useFocusScopeBranch");
function Rd(t, { select: e = !1 } = {}) {
  const r = document.activeElement;
  for (const n of t)
    if (ur(n, { select: e }), document.activeElement !== r) return;
}
vt(Rd, "focusFirst");
function Id(t) {
  const e = Zo(t), r = xo(e, t), n = xo(e.reverse(), t);
  return [r, n];
}
vt(Id, "getTabbableEdges");
function Zo(t) {
  const e = [], n = t.ownerDocument.createTreeWalker(t, NodeFilter.SHOW_ELEMENT, {
    acceptNode: /* @__PURE__ */ vt((o) => {
      const i = o.tagName === "INPUT" && o.type === "hidden";
      return o.disabled || o.hidden || i ? NodeFilter.FILTER_SKIP : o.tabIndex >= 0 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    }, "acceptNode")
  });
  for (; n.nextNode(); )
    e.push(n.currentNode);
  return e;
}
vt(Zo, "getTabbableCandidates");
function xo(t, e) {
  const r = typeof e.checkVisibility == "function" && e.checkVisibility({ checkVisibilityCSS: !0 });
  for (const n of t)
    if (!(r ? !n.checkVisibility({ checkVisibilityCSS: !0 }) : Od(n, { upTo: e })))
      return n;
}
vt(xo, "findVisible");
function Od(t, { upTo: e }) {
  if (getComputedStyle(t).visibility === "hidden") return !0;
  for (; t; ) {
    if (e !== void 0 && t === e) return !1;
    if (getComputedStyle(t).display === "none") return !0;
    t = t.parentElement;
  }
  return !1;
}
vt(Od, "isHidden");
function $d(t) {
  return t.tagName === "INPUT" && typeof t.select == "function";
}
vt($d, "isSelectableInput");
function ur(t, { select: e = !1 } = {}) {
  if (t && t.focus) {
    const n = (t.ownerDocument ?? document).activeElement;
    t.focus({ preventScroll: !0 }), t !== n && $d(t) && e && t.select();
  }
}
vt(ur, "focus");
var as = Md();
function Md() {
  let t = [];
  return {
    add(e) {
      const r = t[0];
      e !== r && (r == null || r.pause()), t = yo(t, e), t.unshift(e);
    },
    remove(e) {
      var r;
      t = yo(t, e), (r = t[0]) == null || r.resume();
    }
  };
}
vt(Md, "createFocusScopesStack");
function yo(t, e) {
  const r = [...t], n = r.indexOf(e);
  return n !== -1 && r.splice(n, 1), r;
}
vt(yo, "arrayRemove");
function jd(t) {
  return t.filter((e) => e.tagName !== "A");
}
vt(jd, "removeLinks");
var gf = Object.defineProperty, xf = (t, e) => gf(t, "name", { value: e, configurable: !0 }), Bd = /* @__PURE__ */ x.forwardRef(
  /* @__PURE__ */ xf(function(e, r) {
    var f;
    const { container: n, ...o } = e, [i, d] = x.useState(!1);
    It(() => d(!0), []);
    const l = n || i && ((f = globalThis == null ? void 0 : globalThis.document) == null ? void 0 : f.body);
    return l ? Bo.createPortal(/* @__PURE__ */ a(sr.div, { ...o, ref: r }), l) : null;
  }, "Portal")
), yf = Object.defineProperty, xr = (t, e) => yf(t, "name", { value: e, configurable: !0 });
function Dd(t, e) {
  return x.useReducer((r, n) => e[r][n] ?? r, t);
}
xr(Dd, "useStateMachine");
var On = /* @__PURE__ */ xr((t) => {
  const { present: e, children: r } = t, n = Ld(e), o = typeof r == "function" ? r({ present: n.isPresent }) : x.Children.only(r), i = zd(n.ref, Fd(o));
  return typeof r == "function" || n.isPresent ? x.cloneElement(o, { ref: i }) : null;
}, "Presence");
function Ld(t) {
  const [e, r] = x.useState(), n = x.useRef(null), o = x.useRef(t), i = x.useRef("none"), d = x.useRef(void 0), l = t ? "mounted" : "unmounted", [f, u] = Dd(l, {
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
  return x.useEffect(() => {
    f === "mounted" ? (i.current = d.current ?? Qr(n.current), d.current = void 0) : i.current = "none";
  }, [f]), It(() => {
    const h = n.current, b = o.current;
    if (b !== t) {
      const N = i.current, p = Qr(h);
      t ? (d.current = p, u("MOUNT")) : p === "none" || (h == null ? void 0 : h.display) === "none" ? u("UNMOUNT") : u(b && N !== p ? "ANIMATION_OUT" : "UNMOUNT"), o.current = t;
    }
  }, [t, u]), It(() => {
    if (e) {
      let h;
      const b = e.ownerDocument.defaultView ?? window, m = /* @__PURE__ */ xr((p) => {
        const w = Qr(n.current).includes(CSS.escape(p.animationName));
        if (p.target === e && w && (u("ANIMATION_END"), !o.current)) {
          const E = e.style.animationFillMode;
          e.style.animationFillMode = "forwards", h = b.setTimeout(() => {
            e.style.animationFillMode === "forwards" && (e.style.animationFillMode = E);
          });
        }
      }, "handleAnimationEnd"), N = /* @__PURE__ */ xr((p) => {
        p.target === e && (i.current = Qr(n.current));
      }, "handleAnimationStart");
      return e.addEventListener("animationstart", N), e.addEventListener("animationcancel", m), e.addEventListener("animationend", m), () => {
        b.clearTimeout(h), e.removeEventListener("animationstart", N), e.removeEventListener("animationcancel", m), e.removeEventListener("animationend", m);
      };
    } else
      u("ANIMATION_END");
  }, [e, u]), {
    isPresent: ["mounted", "unmountSuspended"].includes(f),
    ref: x.useCallback((h) => {
      if (h) {
        const b = getComputedStyle(h);
        n.current = b, d.current = Qr(b);
      } else
        n.current = null;
      r(h);
    }, [])
  };
}
xr(Ld, "usePresence");
function wo(t, e) {
  if (typeof t == "function")
    return t(e);
  t != null && (t.current = e);
}
xr(wo, "setRef");
function zd(...t) {
  const e = x.useRef(t);
  return e.current = t, x.useCallback((r) => {
    const n = e.current;
    let o = !1;
    const i = n.map((d) => {
      const l = wo(d, r);
      return !o && typeof l == "function" && (o = !0), l;
    });
    if (o)
      return () => {
        for (let d = 0; d < i.length; d++) {
          const l = i[d];
          typeof l == "function" ? l() : wo(n[d], null);
        }
      };
  }, []);
}
xr(zd, "useStableComposedRefs");
function Qr(t) {
  return (t == null ? void 0 : t.animationName) || "none";
}
xr(Qr, "getAnimationName");
function Fd(t) {
  var n, o;
  let e = (n = Object.getOwnPropertyDescriptor(t.props, "ref")) == null ? void 0 : n.get, r = e && "isReactWarning" in e && e.isReactWarning;
  return r ? t.ref : (e = (o = Object.getOwnPropertyDescriptor(t, "ref")) == null ? void 0 : o.get, r = e && "isReactWarning" in e && e.isReactWarning, r ? t.props.ref : t.props.ref || t.ref);
}
xr(Fd, "getElementRef");
var wf = Object.defineProperty, Go = (t, e) => wf(t, "name", { value: e, configurable: !0 }), Fn = 0, Jt = null;
function kf(t) {
  return Ca(), t.children;
}
Go(kf, "FocusGuards");
function Ca() {
  x.useEffect(() => {
    Jt || (Jt = { start: ko(), end: ko() });
    const { start: t, end: e } = Jt;
    return document.body.firstElementChild !== t && document.body.insertAdjacentElement("afterbegin", t), document.body.lastElementChild !== e && document.body.insertAdjacentElement("beforeend", e), Fn++, () => {
      Fn === 1 && (Jt == null || Jt.start.remove(), Jt == null || Jt.end.remove(), Jt = null), Fn = Math.max(0, Fn - 1);
    };
  }, []);
}
Go(Ca, "useFocusGuards");
function ko() {
  const t = document.createElement("span");
  return t.setAttribute("data-radix-focus-guard", ""), t.tabIndex = 0, t.style.outline = "none", t.style.opacity = "0", t.style.position = "fixed", t.style.pointerEvents = "none", t;
}
Go(ko, "createFocusGuard");
var er = function() {
  return er = Object.assign || function(e) {
    for (var r, n = 1, o = arguments.length; n < o; n++) {
      r = arguments[n];
      for (var i in r) Object.prototype.hasOwnProperty.call(r, i) && (e[i] = r[i]);
    }
    return e;
  }, er.apply(this, arguments);
};
function Ud(t, e) {
  var r = {};
  for (var n in t) Object.prototype.hasOwnProperty.call(t, n) && e.indexOf(n) < 0 && (r[n] = t[n]);
  if (t != null && typeof Object.getOwnPropertySymbols == "function")
    for (var o = 0, n = Object.getOwnPropertySymbols(t); o < n.length; o++)
      e.indexOf(n[o]) < 0 && Object.prototype.propertyIsEnumerable.call(t, n[o]) && (r[n[o]] = t[n[o]]);
  return r;
}
function Nf(t, e, r) {
  if (r || arguments.length === 2) for (var n = 0, o = e.length, i; n < o; n++)
    (i || !(n in e)) && (i || (i = Array.prototype.slice.call(e, 0, n)), i[n] = e[n]);
  return t.concat(i || Array.prototype.slice.call(e));
}
var Yn = "right-scroll-bar-position", Kn = "width-before-scroll-bar", Cf = "with-scroll-bars-hidden", _f = "--removed-body-scroll-bar-size";
function qa(t, e) {
  return typeof t == "function" ? t(e) : t && (t.current = e), t;
}
function Sf(t, e) {
  var r = k(function() {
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
var Ef = typeof window < "u" ? x.useLayoutEffect : x.useEffect, os = /* @__PURE__ */ new WeakMap();
function Tf(t, e) {
  var r = Sf(null, function(n) {
    return t.forEach(function(o) {
      return qa(o, n);
    });
  });
  return Ef(function() {
    var n = os.get(r);
    if (n) {
      var o = new Set(n), i = new Set(t), d = r.current;
      o.forEach(function(l) {
        i.has(l) || qa(l, null);
      }), i.forEach(function(l) {
        o.has(l) || qa(l, d);
      });
    }
    os.set(r, t);
  }, [t]), r;
}
function Af(t) {
  return t;
}
function Pf(t, e) {
  e === void 0 && (e = Af);
  var r = [], n = !1, o = {
    read: function() {
      if (n)
        throw new Error("Sidecar: could not `read` from an `assigned` medium. `read` could be used only with `useMedium`.");
      return r.length ? r[r.length - 1] : t;
    },
    useMedium: function(i) {
      var d = e(i, n);
      return r.push(d), function() {
        r = r.filter(function(l) {
          return l !== d;
        });
      };
    },
    assignSyncMedium: function(i) {
      for (n = !0; r.length; ) {
        var d = r;
        r = [], d.forEach(i);
      }
      r = {
        push: function(l) {
          return i(l);
        },
        filter: function() {
          return r;
        }
      };
    },
    assignMedium: function(i) {
      n = !0;
      var d = [];
      if (r.length) {
        var l = r;
        r = [], l.forEach(i), d = r;
      }
      var f = function() {
        var h = d;
        d = [], h.forEach(i);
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
function Rf(t) {
  t === void 0 && (t = {});
  var e = Pf(null);
  return e.options = er({ async: !0, ssr: !1 }, t), e;
}
var Vd = function(t) {
  var e = t.sideCar, r = Ud(t, ["sideCar"]);
  if (!e)
    throw new Error("Sidecar: please provide `sideCar` property to import the right car");
  var n = e.read();
  if (!n)
    throw new Error("Sidecar medium not found");
  return x.createElement(n, er({}, r));
};
Vd.isSideCarExport = !0;
function If(t, e) {
  return t.useMedium(e), Vd;
}
var Hd = Rf(), Za = function() {
}, _a = x.forwardRef(function(t, e) {
  var r = x.useRef(null), n = x.useState({
    onScrollCapture: Za,
    onWheelCapture: Za,
    onTouchMoveCapture: Za
  }), o = n[0], i = n[1], d = t.forwardProps, l = t.children, f = t.className, u = t.removeScrollBar, h = t.enabled, b = t.shards, m = t.sideCar, N = t.noRelative, p = t.noIsolation, v = t.inert, w = t.allowPinchZoom, E = t.as, $ = E === void 0 ? "div" : E, M = t.gapMode, j = Ud(t, ["forwardProps", "children", "className", "removeScrollBar", "enabled", "shards", "sideCar", "noRelative", "noIsolation", "inert", "allowPinchZoom", "as", "gapMode"]), _ = m, S = Tf([r, e]), P = er(er({}, j), o);
  return x.createElement(
    x.Fragment,
    null,
    h && x.createElement(_, { sideCar: Hd, removeScrollBar: u, shards: b, noRelative: N, noIsolation: p, inert: v, setCallbacks: i, allowPinchZoom: !!w, lockRef: r, gapMode: M }),
    d ? x.cloneElement(x.Children.only(l), er(er({}, P), { ref: S })) : x.createElement($, er({}, P, { className: f, ref: S }), l)
  );
});
_a.defaultProps = {
  enabled: !0,
  removeScrollBar: !0,
  inert: !1
};
_a.classNames = {
  fullWidth: Kn,
  zeroRight: Yn
};
var Of = function() {
  if (typeof __webpack_nonce__ < "u")
    return __webpack_nonce__;
};
function $f() {
  if (!document)
    return null;
  var t = document.createElement("style");
  t.type = "text/css";
  var e = Of();
  return e && t.setAttribute("nonce", e), t;
}
function Mf(t, e) {
  t.styleSheet ? t.styleSheet.cssText = e : t.appendChild(document.createTextNode(e));
}
function jf(t) {
  var e = document.head || document.getElementsByTagName("head")[0];
  e.appendChild(t);
}
var Bf = function() {
  var t = 0, e = null;
  return {
    add: function(r) {
      t == 0 && (e = $f()) && (Mf(e, r), jf(e)), t++;
    },
    remove: function() {
      t--, !t && e && (e.parentNode && e.parentNode.removeChild(e), e = null);
    }
  };
}, Df = function() {
  var t = Bf();
  return function(e, r) {
    x.useEffect(function() {
      return t.add(e), function() {
        t.remove();
      };
    }, [e && r]);
  };
}, Wd = function() {
  var t = Df(), e = function(r) {
    var n = r.styles, o = r.dynamic;
    return t(n, o), null;
  };
  return e;
}, Lf = {
  left: 0,
  top: 0,
  right: 0,
  gap: 0
}, Ga = function(t) {
  return parseInt(t || "", 10) || 0;
}, zf = function(t) {
  var e = window.getComputedStyle(document.body), r = e[t === "padding" ? "paddingLeft" : "marginLeft"], n = e[t === "padding" ? "paddingTop" : "marginTop"], o = e[t === "padding" ? "paddingRight" : "marginRight"];
  return [Ga(r), Ga(n), Ga(o)];
}, Ff = function(t) {
  if (t === void 0 && (t = "margin"), typeof window > "u")
    return Lf;
  var e = zf(t), r = document.documentElement.clientWidth, n = window.innerWidth;
  return {
    left: e[0],
    top: e[1],
    right: e[2],
    gap: Math.max(0, n - r + e[2] - e[0])
  };
}, Uf = Wd(), rn = "data-scroll-locked", Vf = function(t, e, r, n) {
  var o = t.left, i = t.top, d = t.right, l = t.gap;
  return r === void 0 && (r = "margin"), `
  .`.concat(Cf, ` {
   overflow: hidden `).concat(n, `;
   padding-right: `).concat(l, "px ").concat(n, `;
  }
  body[`).concat(rn, `] {
    overflow: hidden `).concat(n, `;
    overscroll-behavior: contain;
    `).concat([
    e && "position: relative ".concat(n, ";"),
    r === "margin" && `
    padding-left: `.concat(o, `px;
    padding-top: `).concat(i, `px;
    padding-right: `).concat(d, `px;
    margin-left:0;
    margin-top:0;
    margin-right: `).concat(l, "px ").concat(n, `;
    `),
    r === "padding" && "padding-right: ".concat(l, "px ").concat(n, ";")
  ].filter(Boolean).join(""), `
  }
  
  .`).concat(Yn, ` {
    right: `).concat(l, "px ").concat(n, `;
  }
  
  .`).concat(Kn, ` {
    margin-right: `).concat(l, "px ").concat(n, `;
  }
  
  .`).concat(Yn, " .").concat(Yn, ` {
    right: 0 `).concat(n, `;
  }
  
  .`).concat(Kn, " .").concat(Kn, ` {
    margin-right: 0 `).concat(n, `;
  }
  
  body[`).concat(rn, `] {
    `).concat(_f, ": ").concat(l, `px;
  }
`);
}, is = function() {
  var t = parseInt(document.body.getAttribute(rn) || "0", 10);
  return isFinite(t) ? t : 0;
}, Hf = function() {
  x.useEffect(function() {
    return document.body.setAttribute(rn, (is() + 1).toString()), function() {
      var t = is() - 1;
      t <= 0 ? document.body.removeAttribute(rn) : document.body.setAttribute(rn, t.toString());
    };
  }, []);
}, Wf = function(t) {
  var e = t.noRelative, r = t.noImportant, n = t.gapMode, o = n === void 0 ? "margin" : n;
  Hf();
  var i = x.useMemo(function() {
    return Ff(o);
  }, [o]);
  return x.createElement(Uf, { styles: Vf(i, !e, o, r ? "" : "!important") });
}, No = !1;
if (typeof window < "u")
  try {
    var Un = Object.defineProperty({}, "passive", {
      get: function() {
        return No = !0, !0;
      }
    });
    window.addEventListener("test", Un, Un), window.removeEventListener("test", Un, Un);
  } catch {
    No = !1;
  }
var Yr = No ? { passive: !1 } : !1, qf = function(t) {
  return t.tagName === "TEXTAREA";
}, qd = function(t, e) {
  if (!(t instanceof Element))
    return !1;
  var r = window.getComputedStyle(t);
  return (
    // not-not-scrollable
    r[e] !== "hidden" && // contains scroll inside self
    !(r.overflowY === r.overflowX && !qf(t) && r[e] === "visible")
  );
}, Zf = function(t) {
  return qd(t, "overflowY");
}, Gf = function(t) {
  return qd(t, "overflowX");
}, ss = function(t, e) {
  var r = e.ownerDocument, n = e;
  do {
    typeof ShadowRoot < "u" && n instanceof ShadowRoot && (n = n.host);
    var o = Zd(t, n);
    if (o) {
      var i = Gd(t, n), d = i[1], l = i[2];
      if (d > l)
        return !0;
    }
    n = n.parentNode;
  } while (n && n !== r.body);
  return !1;
}, Xf = function(t) {
  var e = t.scrollTop, r = t.scrollHeight, n = t.clientHeight;
  return [
    e,
    r,
    n
  ];
}, Yf = function(t) {
  var e = t.scrollLeft, r = t.scrollWidth, n = t.clientWidth;
  return [
    e,
    r,
    n
  ];
}, Zd = function(t, e) {
  return t === "v" ? Zf(e) : Gf(e);
}, Gd = function(t, e) {
  return t === "v" ? Xf(e) : Yf(e);
}, Kf = function(t, e) {
  return t === "h" && e === "rtl" ? -1 : 1;
}, Jf = function(t, e, r, n, o) {
  var i = Kf(t, window.getComputedStyle(e).direction), d = i * n, l = r.target, f = e.contains(l), u = !1, h = d > 0, b = 0, m = 0;
  do {
    if (!l)
      break;
    var N = Gd(t, l), p = N[0], v = N[1], w = N[2], E = v - w - i * p;
    (p || E) && Zd(t, l) && (b += E, m += p);
    var $ = l.parentNode;
    l = $ && $.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? $.host : $;
  } while (
    // portaled content
    !f && l !== document.body || // self content
    f && (e.contains(l) || e === l)
  );
  return (h && Math.abs(b) < 1 || !h && Math.abs(m) < 1) && (u = !0), u;
}, Vn = function(t) {
  return "changedTouches" in t ? [t.changedTouches[0].clientX, t.changedTouches[0].clientY] : [0, 0];
}, ds = function(t) {
  return [t.deltaX, t.deltaY];
}, ls = function(t) {
  return t && "current" in t ? t.current : t;
}, Qf = function(t, e) {
  return t[0] === e[0] && t[1] === e[1];
}, em = function(t) {
  return `
  .block-interactivity-`.concat(t, ` {pointer-events: none;}
  .allow-interactivity-`).concat(t, ` {pointer-events: all;}
`);
}, tm = 0, Kr = [];
function rm(t) {
  var e = x.useRef([]), r = x.useRef([0, 0]), n = x.useRef(), o = x.useState(tm++)[0], i = x.useState(Wd)[0], d = x.useRef(t);
  x.useEffect(function() {
    d.current = t;
  }, [t]), x.useEffect(function() {
    if (t.inert) {
      document.body.classList.add("block-interactivity-".concat(o));
      var v = Nf([t.lockRef.current], (t.shards || []).map(ls), !0).filter(Boolean);
      return v.forEach(function(w) {
        return w.classList.add("allow-interactivity-".concat(o));
      }), function() {
        document.body.classList.remove("block-interactivity-".concat(o)), v.forEach(function(w) {
          return w.classList.remove("allow-interactivity-".concat(o));
        });
      };
    }
  }, [t.inert, t.lockRef.current, t.shards]);
  var l = x.useCallback(function(v, w) {
    if ("touches" in v && v.touches.length === 2 || v.type === "wheel" && v.ctrlKey)
      return !d.current.allowPinchZoom;
    var E = Vn(v), $ = r.current, M = "deltaX" in v ? v.deltaX : $[0] - E[0], j = "deltaY" in v ? v.deltaY : $[1] - E[1], _, S = v.target, P = Math.abs(M) > Math.abs(j) ? "h" : "v";
    if ("touches" in v && P === "h" && S.type === "range")
      return !1;
    var D = window.getSelection(), X = D && D.anchorNode, K = X ? X === S || X.contains(S) : !1;
    if (K)
      return !1;
    var se = ss(P, S);
    if (!se)
      return !0;
    if (se ? _ = P : (_ = P === "v" ? "h" : "v", se = ss(P, S)), !se)
      return !1;
    if (!n.current && "changedTouches" in v && (M || j) && (n.current = _), !_)
      return !0;
    var B = n.current || _;
    return Jf(B, w, v, B === "h" ? M : j);
  }, []), f = x.useCallback(function(v) {
    var w = v;
    if (!(!Kr.length || Kr[Kr.length - 1] !== i)) {
      var E = "deltaY" in w ? ds(w) : Vn(w), $ = e.current.filter(function(_) {
        return _.name === w.type && (_.target === w.target || w.target === _.shadowParent) && Qf(_.delta, E);
      })[0];
      if ($ && $.should) {
        w.cancelable && w.preventDefault();
        return;
      }
      if (!$) {
        var M = (d.current.shards || []).map(ls).filter(Boolean).filter(function(_) {
          return _.contains(w.target);
        }), j = M.length > 0 ? l(w, M[0]) : !d.current.noIsolation;
        j && w.cancelable && w.preventDefault();
      }
    }
  }, []), u = x.useCallback(function(v, w, E, $) {
    var M = { name: v, delta: w, target: E, should: $, shadowParent: nm(E) };
    e.current.push(M), setTimeout(function() {
      e.current = e.current.filter(function(j) {
        return j !== M;
      });
    }, 1);
  }, []), h = x.useCallback(function(v) {
    r.current = Vn(v), n.current = void 0;
  }, []), b = x.useCallback(function(v) {
    u(v.type, ds(v), v.target, l(v, t.lockRef.current));
  }, []), m = x.useCallback(function(v) {
    u(v.type, Vn(v), v.target, l(v, t.lockRef.current));
  }, []);
  x.useEffect(function() {
    return Kr.push(i), t.setCallbacks({
      onScrollCapture: b,
      onWheelCapture: b,
      onTouchMoveCapture: m
    }), document.addEventListener("wheel", f, Yr), document.addEventListener("touchmove", f, Yr), document.addEventListener("touchstart", h, Yr), function() {
      Kr = Kr.filter(function(v) {
        return v !== i;
      }), document.removeEventListener("wheel", f, Yr), document.removeEventListener("touchmove", f, Yr), document.removeEventListener("touchstart", h, Yr);
    };
  }, []);
  var N = t.removeScrollBar, p = t.inert;
  return x.createElement(
    x.Fragment,
    null,
    p ? x.createElement(i, { styles: em(o) }) : null,
    N ? x.createElement(Wf, { noRelative: t.noRelative, gapMode: t.gapMode }) : null
  );
}
function nm(t) {
  for (var e = null; t !== null; )
    t instanceof ShadowRoot && (e = t.host, t = t.host), t = t.parentNode;
  return e;
}
const am = If(Hd, rm);
var Xo = x.forwardRef(function(t, e) {
  return x.createElement(_a, er({}, t, { ref: e, sideCar: am }));
});
Xo.classNames = _a.classNames;
var om = Object.defineProperty, wr = (t, e) => om(t, "name", { value: e, configurable: !0 }), vn = /* @__PURE__ */ new WeakMap(), Hn = /* @__PURE__ */ new WeakMap(), Xa = 0, Ya = /* @__PURE__ */ new Map(), im = /* @__PURE__ */ new Set([
  //
  "link",
  "meta",
  "noscript",
  "script",
  "style",
  "template"
]), sm = "[aria-live], [data-radix-aria-hidden-exclude]", Co = "radix-aria-hidden-exclude-mount", _o = "radix-aria-hidden-exclude-unmount";
function dm(t) {
  t.dispatchEvent(new Event(Co, { bubbles: !0, composed: !0 }));
}
wr(dm, "notifyExcludedElementMounted");
function lm(t) {
  t.dispatchEvent(
    new Event(_o, { bubbles: !0, composed: !0 })
  );
}
wr(lm, "notifyExcludedElementUnmounting");
function Yo(t) {
  return t && (t.host || Yo(t.parentNode));
}
wr(Yo, "unwrapHost");
function Xd(t, e) {
  const r = /* @__PURE__ */ new Set();
  for (const n of e)
    if (t.contains(n))
      r.add(n);
    else {
      const o = Yo(n);
      o && t.contains(o) && r.add(o);
    }
  return r;
}
wr(Xd, "correctTargets");
function Ko(t, e, r, n) {
  const o = Xd(e, t), i = Ya.get(r) ?? /* @__PURE__ */ new WeakMap();
  Ya.set(r, i);
  const d = /* @__PURE__ */ new Set(), l = /* @__PURE__ */ new WeakSet(), f = new Set(o);
  for (const _ of e.querySelectorAll(sm))
    f.add(_);
  let u = /* @__PURE__ */ new Set(), h = /* @__PURE__ */ new Set(), b = !1;
  return m(e, f), Xa++, e.addEventListener(Co, E), e.addEventListener(_o, $), () => {
    b = !0, e.removeEventListener(Co, E), e.removeEventListener(_o, $);
    for (const _ of d)
      p(_);
    Xa--, Xa || (vn = /* @__PURE__ */ new WeakMap(), Hn = /* @__PURE__ */ new WeakMap(), Ya.clear());
  };
  function m(_, S) {
    u = /* @__PURE__ */ new Set(), h = new Set(f);
    for (const P of S)
      M(P);
    j(_), u.clear(), h.clear();
  }
  function N(_) {
    const S = _.getAttribute(n), P = n === "inert" ? S !== null : S !== null && S !== "false", D = (vn.get(_) || 0) + 1, X = (i.get(_) || 0) + 1;
    vn.set(_, D), i.set(_, X), d.add(_), D === 1 && P && Hn.set(_, !0), X === 1 && _.setAttribute(r, "true"), P || _.setAttribute(n, "true");
  }
  function p(_) {
    const S = vn.get(_) - 1, P = i.get(_) - 1;
    vn.set(_, S), i.set(_, P), d.delete(_), S || (Hn.has(_) || _.removeAttribute(n), Hn.delete(_)), P || _.removeAttribute(r);
  }
  function v(_) {
    for (const S of f)
      if (_.contains(S))
        return !0;
    return !1;
  }
  function w(_) {
    for (const S of f)
      if (S.contains(_))
        return !0;
    return !1;
  }
  function E(_) {
    const S = _.target;
    let P = null, D = !1, X = S;
    for (; X && X !== e; ) {
      if (d.has(X)) {
        P = X;
        break;
      }
      l.has(X) && (D = !0), X = X.parentElement;
    }
    P ? (f.add(S), p(P), m(P, [S])) : D && f.add(S);
  }
  function $(_) {
    const S = _.target;
    if (!f.has(S))
      return;
    const P = [];
    let D = S.parentElement;
    for (; D && D !== e; )
      P.push(D), D = D.parentElement;
    queueMicrotask(() => {
      if (b || S.isConnected)
        return;
      f.delete(S);
      let X = null;
      for (const K of P)
        if (K.isConnected) {
          if (v(K) || w(K))
            break;
          l.has(K) && (X = K);
        }
      if (X) {
        for (const K of d)
          X.contains(K) && p(K);
        N(X);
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
        if (!im.has(S.localName))
          if (u.has(S))
            j(S);
          else
            try {
              N(S);
            } catch {
            }
    }
  }
}
wr(Ko, "applyAttributeToOthers");
function Sa(t, e, r = "data-aria-hidden") {
  return Ko(t, e, r, "aria-hidden");
}
wr(Sa, "hideOthers");
function Yd(t, e, r = "data-inert-ed") {
  return Ko(t, e, r, "inert");
}
wr(Yd, "inertOthers");
function Kd() {
  return typeof HTMLElement < "u" && HTMLElement.prototype.hasOwnProperty("inert");
}
wr(Kd, "supportsInert");
function cm(t, e, r = "data-suppressed") {
  return (Kd() ? Yd : Sa)(t, e, r);
}
wr(cm, "suppressOthers");
var um = Object.defineProperty, Mt = (t, e) => um(t, "name", { value: e, configurable: !0 }), Jo = "Dialog", [Jd, Ib] = /* @__PURE__ */ ka(Jo), [fm, kr] = Jd(Jo), Ht = /* @__PURE__ */ Mt((t) => {
  const {
    __scopeDialog: e,
    children: r,
    open: n,
    defaultOpen: o,
    onOpenChange: i,
    modal: d = !0
  } = t, l = x.useRef(null), f = x.useRef(null), { nodes: u, registry: h } = qo(), [b, m] = Uo({
    prop: n,
    defaultProp: o ?? !1,
    onChange: i,
    caller: Jo
  }), N = tn(), p = tn(), [v, w] = x.useState(N), [E, $] = x.useState(p), [M, j] = x.useState(() => /* @__PURE__ */ new Set()), [_, S] = x.useState(0);
  return /* @__PURE__ */ a(
    fm,
    {
      scope: e,
      triggerRef: l,
      contentRef: f,
      contentId: E || p,
      setContentId: $,
      titleId: v || N,
      setTitleId: w,
      descriptionIds: M,
      setDescriptionIds: j,
      titlePresent: _ > 0,
      descriptionPresent: M.size > 0,
      setTitleCount: S,
      open: b,
      onOpenChange: m,
      onOpenToggle: x.useCallback(() => m((P) => !P), [m]),
      modal: d,
      branchNodes: u,
      branchRegistry: h,
      children: r
    }
  );
}, "Dialog"), Qd = "DialogPortal", [mm, el] = Jd(Qd, {
  forceMount: void 0
}), Wt = /* @__PURE__ */ Mt((t) => {
  const { __scopeDialog: e, forceMount: r, children: n, container: o } = t, i = kr(Qd, e);
  return /* @__PURE__ */ a(mm, { scope: e, forceMount: r, children: x.Children.map(n, (d) => /* @__PURE__ */ a(On, { present: r || i.open, children: /* @__PURE__ */ a(Bd, { asChild: !0, container: o, children: d }) })) });
}, "DialogPortal"), So = "DialogOverlay", qt = /* @__PURE__ */ x.forwardRef(
  /* @__PURE__ */ Mt(function(e, r) {
    const n = el(So, e.__scopeDialog), { forceMount: o = n.forceMount, ...i } = e, d = kr(So, e.__scopeDialog);
    return d.modal ? /* @__PURE__ */ a(On, { present: o || d.open, children: /* @__PURE__ */ a(hm, { ...i, ref: r }) }) : null;
  }, "DialogOverlay")
), pm = /* @__PURE__ */ Na("DialogOverlay.RemoveScroll"), hm = /* @__PURE__ */ x.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ Mt(function(e, r) {
    const { __scopeDialog: n, ...o } = e, i = kr(So, n), d = _d(), l = Xt(r, d);
    return (
      // Make sure `Content` is scrollable even when it doesn't live inside
      // `RemoveScroll` (eg. when `Overlay` and `Content` are siblings). Nested
      // layers are registered as branches and added as shards so they remain
      // scrollable too. See https://github.com/radix-ui/primitives/issues/3423
      /* @__PURE__ */ a(
        Xo,
        {
          as: pm,
          allowPinchZoom: !0,
          shards: x.useMemo(
            () => [i.contentRef, ...i.branchNodes.map((f) => ({ current: f }))],
            [i.contentRef, i.branchNodes]
          ),
          children: /* @__PURE__ */ a(
            sr.div,
            {
              "data-state": Qo(i.open),
              ...o,
              ref: l,
              style: { pointerEvents: "auto", ...o.style }
            }
          )
        }
      )
    );
  }, "DialogOverlayImpl")
), Cn = "DialogContent", Zt = /* @__PURE__ */ x.forwardRef(
  /* @__PURE__ */ Mt(function(e, r) {
    const n = el(Cn, e.__scopeDialog), { forceMount: o = n.forceMount, ...i } = e, d = kr(Cn, e.__scopeDialog);
    return /* @__PURE__ */ a(On, { present: o || d.open, children: d.modal ? /* @__PURE__ */ a(vm, { ...i, ref: r }) : /* @__PURE__ */ a(bm, { ...i, ref: r }) });
  }, "DialogContent")
), vm = /* @__PURE__ */ x.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ Mt(function(e, r) {
    const n = kr(Cn, e.__scopeDialog), o = x.useRef(null), i = Xt(r, n.contentRef, o);
    return x.useEffect(() => {
      const d = o.current;
      if (d) {
        const l = d.ownerDocument;
        return Sa(/* @__PURE__ */ new Set([d]), l.body);
      }
    }, []), /* @__PURE__ */ a(
      tl,
      {
        ...e,
        ref: i,
        trapFocus: n.open,
        disableOutsidePointerEvents: n.open,
        onCloseAutoFocus: zt(e.onCloseAutoFocus, (d) => {
          var l;
          d.preventDefault(), (l = n.triggerRef.current) == null || l.focus();
        }),
        onPointerDownOutside: zt(e.onPointerDownOutside, (d) => {
          const l = d.detail.originalEvent, f = l.button === 0 && l.ctrlKey === !0;
          (l.button === 2 || f) && d.preventDefault();
        }),
        onFocusOutside: zt(
          e.onFocusOutside,
          (d) => d.preventDefault()
        )
      }
    );
  }, "DialogContentModal")
), bm = /* @__PURE__ */ x.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ Mt(function(e, r) {
    const n = kr(Cn, e.__scopeDialog), o = x.useRef(!1), i = x.useRef(!1);
    return /* @__PURE__ */ a(
      tl,
      {
        ...e,
        ref: r,
        trapFocus: !1,
        disableOutsidePointerEvents: !1,
        onCloseAutoFocus: (d) => {
          var l, f;
          (l = e.onCloseAutoFocus) == null || l.call(e, d), d.defaultPrevented || (o.current || (f = n.triggerRef.current) == null || f.focus(), d.preventDefault()), o.current = !1, i.current = !1;
        },
        onInteractOutside: (d) => {
          var u, h;
          (u = e.onInteractOutside) == null || u.call(e, d), d.defaultPrevented || (o.current = !0, d.detail.originalEvent.type === "pointerdown" && (i.current = !0));
          const l = d.target;
          ((h = n.triggerRef.current) == null ? void 0 : h.contains(l)) && d.preventDefault(), d.detail.originalEvent.type === "focusin" && i.current && d.preventDefault();
        }
      }
    );
  }, "DialogContentNonModal")
), tl = /* @__PURE__ */ x.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ Mt(function(e, r) {
    const {
      __scopeDialog: n,
      trapFocus: o,
      onOpenAutoFocus: i,
      onCloseAutoFocus: d,
      "aria-describedby": l,
      children: f,
      id: u,
      ...h
    } = e, b = kr(Cn, n);
    Ca();
    const { setContentId: m } = b;
    return It(() => (m(ei(u) || void 0), () => m(void 0)), [u, m]), /* @__PURE__ */ a(Wo, { registry: b.branchRegistry, children: /* @__PURE__ */ a(
      Td,
      {
        asChild: !0,
        loop: !0,
        trapped: o,
        branches: b.branchNodes,
        onMountAutoFocus: i,
        onUnmountAutoFocus: d,
        children: /* @__PURE__ */ a(
          Cd,
          {
            role: "dialog",
            id: b.contentId,
            "aria-labelledby": b.titlePresent ? b.titleId : void 0,
            "aria-describedby": b.descriptionPresent ? rl(l, ...b.descriptionIds) : l,
            "data-state": Qo(b.open),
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
), Gt = /* @__PURE__ */ x.forwardRef(
  /* @__PURE__ */ Mt(function(e, r) {
    const { __scopeDialog: n, id: o, ...i } = e, d = kr("DialogTitle", n), { setTitleCount: l, setTitleId: f } = d;
    return It(() => (l((u) => u + 1), () => l((u) => u - 1)), [l]), It(() => (f(ei(o) || void 0), () => f(void 0)), [o, f]), /* @__PURE__ */ a(sr.h2, { id: d.titleId, ...i, ref: r });
  }, "DialogTitle")
), gm = "DialogClose", Pt = /* @__PURE__ */ x.forwardRef(
  /* @__PURE__ */ Mt(function(e, r) {
    const { __scopeDialog: n, ...o } = e, i = kr(gm, n);
    return /* @__PURE__ */ a(
      sr.button,
      {
        type: "button",
        ...o,
        ref: r,
        onClick: zt(e.onClick, () => i.onOpenChange(!1))
      }
    );
  }, "DialogClose")
);
function rl(...t) {
  const e = /* @__PURE__ */ new Set();
  for (const r of t)
    if (typeof r == "string")
      for (const n of r.trim().split(/\s+/))
        n && e.add(n);
  return e.size > 0 ? Array.from(e).join(" ") : void 0;
}
Mt(rl, "concatAriaDescribedby");
function Qo(t) {
  return t ? "open" : "closed";
}
Mt(Qo, "getState");
function ei(t) {
  return typeof t == "number" ? String(t) : t;
}
Mt(ei, "toValidId");
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const xm = (t) => t.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase(), nl = (...t) => t.filter((e, r, n) => !!e && e.trim() !== "" && n.indexOf(e) === r).join(" ").trim();
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
var ym = {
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
const wm = Fs(
  ({
    color: t = "currentColor",
    size: e = 24,
    strokeWidth: r = 2,
    absoluteStrokeWidth: n,
    className: o = "",
    children: i,
    iconNode: d,
    ...l
  }, f) => no(
    "svg",
    {
      ref: f,
      ...ym,
      width: e,
      height: e,
      stroke: t,
      strokeWidth: n ? Number(r) * 24 / Number(e) : r,
      className: nl("lucide", o),
      ...l
    },
    [
      ...d.map(([u, h]) => no(u, h)),
      ...Array.isArray(i) ? i : [i]
    ]
  )
);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Q = (t, e) => {
  const r = Fs(
    ({ className: n, ...o }, i) => no(wm, {
      ref: i,
      iconNode: e,
      className: nl(`lucide-${xm(t)}`, n),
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
const km = [
  ["path", { d: "M17 12H7", key: "16if0g" }],
  ["path", { d: "M19 18H5", key: "18s9l3" }],
  ["path", { d: "M21 6H3", key: "1jwq7v" }]
], Nm = Q("AlignCenter", km);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Cm = [
  ["path", { d: "M15 12H3", key: "6jk70r" }],
  ["path", { d: "M17 18H3", key: "1amg6g" }],
  ["path", { d: "M21 6H3", key: "1jwq7v" }]
], _m = Q("AlignLeft", Cm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Sm = [
  ["path", { d: "M21 12H9", key: "dn1m92" }],
  ["path", { d: "M21 18H7", key: "1ygte8" }],
  ["path", { d: "M21 6H3", key: "1jwq7v" }]
], Em = Q("AlignRight", Sm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Tm = [
  ["rect", { width: "20", height: "5", x: "2", y: "3", rx: "1", key: "1wp1u1" }],
  ["path", { d: "M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8", key: "1s80jp" }],
  ["path", { d: "M10 12h4", key: "a56b0p" }]
], cs = Q("Archive", Tm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Am = [
  ["path", { d: "M12 5v14", key: "s699le" }],
  ["path", { d: "m19 12-7 7-7-7", key: "1idqje" }]
], Pm = Q("ArrowDown", Am);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Rm = [
  ["path", { d: "m12 19-7-7 7-7", key: "1l729n" }],
  ["path", { d: "M19 12H5", key: "x3x0zl" }]
], Im = Q("ArrowLeft", Rm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Om = [
  ["path", { d: "M7 7h10v10", key: "1tivn9" }],
  ["path", { d: "M7 17 17 7", key: "1vkiza" }]
], us = Q("ArrowUpRight", Om);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const $m = [
  ["path", { d: "m5 12 7-7 7 7", key: "hav0vg" }],
  ["path", { d: "M12 19V5", key: "x0mq9r" }]
], Mm = Q("ArrowUp", $m);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const jm = [
  ["path", { d: "M12 8V4H8", key: "hb8ula" }],
  ["rect", { width: "16", height: "12", x: "4", y: "8", rx: "2", key: "enze0r" }],
  ["path", { d: "M2 14h2", key: "vft8re" }],
  ["path", { d: "M20 14h2", key: "4cs60a" }],
  ["path", { d: "M15 13v2", key: "1xurst" }],
  ["path", { d: "M9 13v2", key: "rq6x2g" }]
], sn = Q("Bot", jm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Bm = [
  ["path", { d: "M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z", key: "1b4qmf" }],
  ["path", { d: "M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2", key: "i71pzd" }],
  ["path", { d: "M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2", key: "10jefs" }],
  ["path", { d: "M10 6h4", key: "1itunk" }],
  ["path", { d: "M10 10h4", key: "tcdvrf" }],
  ["path", { d: "M10 14h4", key: "kelpxr" }],
  ["path", { d: "M10 18h4", key: "1ulq68" }]
], ti = Q("Building2", Bm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Dm = [
  ["path", { d: "M8 2v4", key: "1cmpym" }],
  ["path", { d: "M16 2v4", key: "4m81vk" }],
  ["rect", { width: "18", height: "18", x: "3", y: "4", rx: "2", key: "1hopcy" }],
  ["path", { d: "M3 10h18", key: "8toen8" }]
], Lm = Q("Calendar", Dm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const zm = [["path", { d: "M20 6 9 17l-5-5", key: "1gmf2c" }]], ri = Q("Check", zm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Fm = [["path", { d: "m6 9 6 6 6-6", key: "qrunsl" }]], ni = Q("ChevronDown", Fm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Um = [["path", { d: "m15 18-6-6 6-6", key: "1wnfg3" }]], Vm = Q("ChevronLeft", Um);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Hm = [["path", { d: "m9 18 6-6-6-6", key: "mthhwq" }]], Wm = Q("ChevronRight", Hm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const qm = [["path", { d: "m18 15-6-6-6 6", key: "153udz" }]], ai = Q("ChevronUp", qm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Zm = [
  ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
  ["path", { d: "m9 12 2 2 4-4", key: "dzmm74" }]
], Lr = Q("CircleCheck", Zm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Gm = [
  ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
  ["polyline", { points: "12 6 12 12 16 14", key: "68esgv" }]
], Eo = Q("Clock", Gm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Xm = [
  ["rect", { width: "14", height: "14", x: "8", y: "8", rx: "2", ry: "2", key: "17jyea" }],
  ["path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2", key: "zix9uf" }]
], Ym = Q("Copy", Xm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Km = [
  ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", key: "ih7n3h" }],
  ["polyline", { points: "7 10 12 15 17 10", key: "2ggqvy" }],
  ["line", { x1: "12", x2: "12", y1: "15", y2: "3", key: "1vk2je" }]
], To = Q("Download", Km);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Jm = [
  ["path", { d: "M15 3h6v6", key: "1q9fwt" }],
  ["path", { d: "M10 14 21 3", key: "gplh6r" }],
  ["path", { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6", key: "a6xqqp" }]
], Ao = Q("ExternalLink", Jm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Qm = [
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
], al = Q("EyeOff", Qm);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const ep = [
  [
    "path",
    {
      d: "M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0",
      key: "1nclc0"
    }
  ],
  ["circle", { cx: "12", cy: "12", r: "3", key: "1v7zrd" }]
], Ea = Q("Eye", ep);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const tp = [
  ["path", { d: "M12.5 22H18a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v9.5", key: "1couwa" }],
  ["path", { d: "M14 2v4a2 2 0 0 0 2 2h4", key: "tnqrlb" }],
  [
    "path",
    {
      d: "M13.378 15.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z",
      key: "1y4qbx"
    }
  ]
], rp = Q("FilePen", tp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const np = [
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
], ap = Q("FilePenLine", np);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const op = [
  ["path", { d: "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z", key: "1rqfz7" }],
  ["path", { d: "M14 2v4a2 2 0 0 0 2 2h4", key: "tnqrlb" }],
  ["path", { d: "M10 9H8", key: "b1mrlr" }],
  ["path", { d: "M16 13H8", key: "t4e002" }],
  ["path", { d: "M16 17H8", key: "z1uh3a" }]
], Ta = Q("FileText", op);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const ip = [
  ["polyline", { points: "15 17 20 12 15 7", key: "1w3sku" }],
  ["path", { d: "M4 18v-2a4 4 0 0 1 4-4h12", key: "jmiej9" }]
], sp = Q("Forward", ip);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const dp = [
  ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
  ["path", { d: "M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20", key: "13o1zl" }],
  ["path", { d: "M2 12h20", key: "9i4pu4" }]
], lp = Q("Globe", dp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const cp = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "afitv7" }],
  ["path", { d: "M3 9h18", key: "1pudct" }],
  ["path", { d: "M3 15h18", key: "5xshup" }],
  ["path", { d: "M9 3v18", key: "fh3hqa" }],
  ["path", { d: "M15 3v18", key: "14nvp0" }]
], up = Q("Grid3x3", cp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const fp = [
  ["path", { d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", key: "1357e3" }],
  ["path", { d: "M3 3v5h5", key: "1xhq8a" }],
  ["path", { d: "M12 7v5l4 2", key: "1fdv2h" }]
], mp = Q("History", fp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const pp = [
  ["path", { d: "M16 10h2", key: "8sgtl7" }],
  ["path", { d: "M16 14h2", key: "epxaof" }],
  ["path", { d: "M6.17 15a3 3 0 0 1 5.66 0", key: "n6f512" }],
  ["circle", { cx: "9", cy: "11", r: "2", key: "yxgjnd" }],
  ["rect", { x: "2", y: "5", width: "20", height: "14", rx: "2", key: "qneu4z" }]
], wn = Q("IdCard", pp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const hp = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", ry: "2", key: "1m3agn" }],
  ["circle", { cx: "9", cy: "9", r: "2", key: "af1f0g" }],
  ["path", { d: "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21", key: "1xmnt7" }]
], vp = Q("Image", hp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const bp = [
  ["polyline", { points: "22 12 16 12 14 15 10 15 8 12 2 12", key: "o97t9d" }],
  [
    "path",
    {
      d: "M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z",
      key: "oot6mr"
    }
  ]
], gp = Q("Inbox", bp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const xp = [
  [
    "path",
    {
      d: "M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z",
      key: "1s6t7t"
    }
  ],
  ["circle", { cx: "16.5", cy: "7.5", r: ".5", fill: "currentColor", key: "w0ekpg" }]
], fs = Q("KeyRound", xp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const yp = [
  ["rect", { width: "18", height: "11", x: "3", y: "11", rx: "2", ry: "2", key: "1w4ew1" }],
  ["path", { d: "M7 11V7a5 5 0 0 1 10 0v4", key: "fwvmzm" }]
], wp = Q("Lock", yp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const kp = [
  [
    "path",
    {
      d: "M21.2 8.4c.5.38.8.97.8 1.6v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V10a2 2 0 0 1 .8-1.6l8-6a2 2 0 0 1 2.4 0l8 6Z",
      key: "1jhwl8"
    }
  ],
  ["path", { d: "m22 10-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 10", key: "1qfld7" }]
], Np = Q("MailOpen", kp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Cp = [
  ["rect", { width: "20", height: "16", x: "2", y: "4", rx: "2", key: "18n3k1" }],
  ["path", { d: "m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7", key: "1ocrg3" }]
], ua = Q("Mail", Cp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const _p = [
  ["line", { x1: "4", x2: "20", y1: "12", y2: "12", key: "1e0a9i" }],
  ["line", { x1: "4", x2: "20", y1: "6", y2: "6", key: "1owob3" }],
  ["line", { x1: "4", x2: "20", y1: "18", y2: "18", key: "yk5zj1" }]
], Sp = Q("Menu", _p);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ep = [
  ["rect", { width: "20", height: "14", x: "2", y: "3", rx: "2", key: "48i651" }],
  ["line", { x1: "8", x2: "16", y1: "21", y2: "21", key: "1svkeh" }],
  ["line", { x1: "12", x2: "12", y1: "17", y2: "21", key: "vw1qmm" }]
], Tp = Q("Monitor", Ep);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ap = [
  ["path", { d: "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z", key: "a7tn18" }]
], Pp = Q("Moon", Ap);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Rp = [
  ["path", { d: "M12 16h.01", key: "1drbdi" }],
  ["path", { d: "M12 8v4", key: "1got3b" }],
  [
    "path",
    {
      d: "M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z",
      key: "1fd625"
    }
  ]
], ms = Q("OctagonAlert", Rp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ip = [
  ["path", { d: "M13.234 20.252 21 12.3", key: "1cbrk9" }],
  [
    "path",
    {
      d: "m16 6-8.414 8.586a2 2 0 0 0 0 2.828 2 2 0 0 0 2.828 0l8.414-8.586a4 4 0 0 0 0-5.656 4 4 0 0 0-5.656 0l-8.415 8.585a6 6 0 1 0 8.486 8.486",
      key: "1pkts6"
    }
  ]
], ol = Q("Paperclip", Ip);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Op = [
  [
    "path",
    {
      d: "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z",
      key: "1a8usu"
    }
  ],
  ["path", { d: "m15 5 4 4", key: "1mk7zo" }]
], ps = Q("Pencil", Op);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const $p = [
  [
    "path",
    {
      d: "M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z",
      key: "foiqr5"
    }
  ],
  ["path", { d: "M14.05 2a9 9 0 0 1 8 7.94", key: "vmijpz" }],
  ["path", { d: "M14.05 6A5 5 0 0 1 18 10", key: "13nbpp" }]
], Mp = Q("PhoneCall", $p);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const jp = [
  [
    "path",
    {
      d: "M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z",
      key: "foiqr5"
    }
  ]
], il = Q("Phone", jp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Bp = [
  ["path", { d: "M5 12h14", key: "1ays0h" }],
  ["path", { d: "M12 5v14", key: "s699le" }]
], _n = Q("Plus", Bp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Dp = [
  ["path", { d: "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8", key: "v9h5vc" }],
  ["path", { d: "M21 3v5h-5", key: "1q7to0" }],
  ["path", { d: "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16", key: "3uifl3" }],
  ["path", { d: "M8 16H3v5", key: "1cv678" }]
], Aa = Q("RefreshCw", Dp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Lp = [
  ["polyline", { points: "7 17 2 12 7 7", key: "t83bqg" }],
  ["polyline", { points: "12 17 7 12 12 7", key: "1g4ajm" }],
  ["path", { d: "M22 18v-2a4 4 0 0 0-4-4H7", key: "1fcyog" }]
], zp = Q("ReplyAll", Lp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Fp = [
  ["polyline", { points: "9 17 4 12 9 7", key: "hvgpf2" }],
  ["path", { d: "M20 18v-2a4 4 0 0 0-4-4H4", key: "5vmcpk" }]
], Up = Q("Reply", Fp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Vp = [
  ["path", { d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", key: "1357e3" }],
  ["path", { d: "M3 3v5h5", key: "1xhq8a" }]
], Hp = Q("RotateCcw", Vp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Wp = [
  [
    "path",
    {
      d: "M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z",
      key: "1ffxy3"
    }
  ],
  ["path", { d: "m21.854 2.147-10.94 10.939", key: "12cjpa" }]
], sl = Q("Send", Wp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const qp = [
  [
    "path",
    {
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "oel41y"
    }
  ],
  ["path", { d: "M12 8v4", key: "1got3b" }],
  ["path", { d: "M12 16h.01", key: "1drbdi" }]
], dl = Q("ShieldAlert", qp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Zp = [
  [
    "path",
    {
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "oel41y"
    }
  ],
  ["path", { d: "m9 12 2 2 4-4", key: "dzmm74" }]
], Pa = Q("ShieldCheck", Zp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Gp = [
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
], Xp = Q("ShieldOff", Gp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Yp = [
  [
    "path",
    {
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "oel41y"
    }
  ],
  ["path", { d: "M9.1 9a3 3 0 0 1 5.82 1c0 2-3 3-3 3", key: "mhlwft" }],
  ["path", { d: "M12 17h.01", key: "p32p05" }]
], ll = Q("ShieldQuestion", Yp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Kp = [
  ["rect", { width: "14", height: "20", x: "5", y: "2", rx: "2", ry: "2", key: "1yt0o3" }],
  ["path", { d: "M12 18h.01", key: "mhygvu" }]
], Jp = Q("Smartphone", Kp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Qp = [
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
], Po = Q("Sparkles", Qp);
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
      d: "M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z",
      key: "r04s7s"
    }
  ]
], hs = Q("Star", eh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const th = [
  ["circle", { cx: "12", cy: "12", r: "4", key: "4exip2" }],
  ["path", { d: "M12 2v2", key: "tus03m" }],
  ["path", { d: "M12 20v2", key: "1lh1kg" }],
  ["path", { d: "m4.93 4.93 1.41 1.41", key: "149t6j" }],
  ["path", { d: "m17.66 17.66 1.41 1.41", key: "ptbguv" }],
  ["path", { d: "M2 12h2", key: "1t8f8n" }],
  ["path", { d: "M20 12h2", key: "1q8mjw" }],
  ["path", { d: "m6.34 17.66-1.41 1.41", key: "1m8zz5" }],
  ["path", { d: "m19.07 4.93-1.41 1.41", key: "1shlcs" }]
], rh = Q("Sun", th);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const nh = [
  [
    "path",
    {
      d: "M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z",
      key: "vktsd0"
    }
  ],
  ["circle", { cx: "7.5", cy: "7.5", r: ".5", fill: "currentColor", key: "kqv944" }]
], ah = Q("Tag", nh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const oh = [
  ["polyline", { points: "4 17 10 11 4 5", key: "akl6gq" }],
  ["line", { x1: "12", x2: "20", y1: "19", y2: "19", key: "q2wloq" }]
], ih = Q("Terminal", oh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const sh = [
  ["path", { d: "M3 6h18", key: "d0wm0j" }],
  ["path", { d: "M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6", key: "4alrt4" }],
  ["path", { d: "M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2", key: "v07s0e" }],
  ["line", { x1: "10", x2: "10", y1: "11", y2: "17", key: "1uufr5" }],
  ["line", { x1: "14", x2: "14", y1: "11", y2: "17", key: "xtxkd" }]
], Ro = Q("Trash2", sh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const dh = [
  [
    "path",
    {
      d: "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3",
      key: "wmoenq"
    }
  ],
  ["path", { d: "M12 9v4", key: "juzpu7" }],
  ["path", { d: "M12 17h.01", key: "p32p05" }]
], Ra = Q("TriangleAlert", dh);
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
], ch = Q("Unlink", lh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const uh = [
  ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", key: "ih7n3h" }],
  ["polyline", { points: "17 8 12 3 7 8", key: "t8dd8p" }],
  ["line", { x1: "12", x2: "12", y1: "3", y2: "15", key: "widbto" }]
], cl = Q("Upload", uh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const fh = [
  ["path", { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", key: "1yyitq" }],
  ["circle", { cx: "9", cy: "7", r: "4", key: "nufk8" }],
  ["polyline", { points: "16 11 18 13 22 9", key: "1pwet4" }]
], mh = Q("UserCheck", fh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const ph = [
  ["path", { d: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2", key: "975kel" }],
  ["circle", { cx: "12", cy: "7", r: "4", key: "17ys0d" }]
], hh = Q("User", ph);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const vh = [
  ["path", { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", key: "1yyitq" }],
  ["circle", { cx: "9", cy: "7", r: "4", key: "nufk8" }],
  ["path", { d: "M22 21v-2a4 4 0 0 0-3-3.87", key: "kshegd" }],
  ["path", { d: "M16 3.13a4 4 0 0 1 0 7.75", key: "1da9ce" }]
], Jn = Q("Users", vh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const bh = [
  ["path", { d: "M18 6 6 18", key: "1bl5f8" }],
  ["path", { d: "m6 6 12 12", key: "d8bk6v" }]
], Rt = Q("X", bh), vs = {
  rfq: "首轮询价",
  clarification: "技术澄清",
  reschedule: "会议改期",
  handover: "换岗交接",
  compliance_decline: "合规婉拒",
  general: "通用模板"
}, bs = {
  headline: "大标题",
  callout: "高亮提示块",
  kv_table: "键值明细表",
  paragraph: "正文段落",
  numbered_section: "编号清单",
  cta_button: "行动按钮",
  bot_card_footer: "底部名片签"
}, gh = 512 * 1024;
function gs(t) {
  const e = t == null ? void 0 : t.trim();
  return e ? /^[a-z0-9][a-z0-9._:-]{1,63}$/i.test(e) && /[-_:]/.test(e) : !0;
}
function Ka(t) {
  const e = t == null ? void 0 : t.trim();
  return !e || e === "未命名企业" || e === "企业主体" ? null : e;
}
function xh(t) {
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
function ul({
  open: t,
  onOpenChange: e,
  onSaved: r,
  theme: n,
  hostTokensInherited: o
}) {
  const {
    adapter: i,
    session: d,
    controlPlaneHealth: l,
    hostMode: f,
    resolvedTheme: u,
    hostTokensInherited: h
  } = dn(), b = n ?? u ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), m = o ?? h ?? !1, N = l.status === "offline", [p, v] = k(null), [w, E] = k([]), [$, M] = k(null), [j, _] = k(""), [S, P] = k("rfq"), [D, X] = k(""), [K, se] = k(""), [B, de] = k(!0), [q, L] = k(null), [xe, oe] = k(null), [Z, fe] = k(""), [ne, We] = k(!1), [Re, Ie] = k(null), [Ae, Ke] = k("desktop"), [R, le] = k(
    "design"
  ), [ye, be] = k("paragraph"), J = De(() => {
    const I = Ka(p), F = Ka(d.orgName);
    return I && (gs(F) || !F) || I ? I : F && !gs(F) ? F : f === "torchling-embedded" ? "企业邮箱" : "TorchLink 炬联";
  }, [p, d.orgName, f]), Le = wt(async () => {
    try {
      const I = await i.listMailTemplates();
      E(I);
    } catch {
      E([]);
    }
  }, [i]);
  nt(() => {
    if (t) {
      let I = !0;
      return oe(null), Ie(null), Le(), i.getEnterpriseProfile().then((F) => {
        I && v(Ka(F == null ? void 0 : F.orgName));
      }).catch(() => {
      }), () => {
        I = !1;
      };
    }
  }, [t, Le, i]);
  const Oe = () => {
    M(null), _(""), P("rfq"), X(""), se(""), de(!0), L(null), Ie(null), oe(null);
  }, Ve = (I) => {
    M(I.id), _(I.name), P(I.category), X(I.subjectTemplate), se(I.bodyTemplate), de(I.appendBotSignature), L(I.visualDesign ? structuredClone(I.visualDesign) : null), le("design"), oe(null);
  }, at = (I) => {
    const F = zn(I, J);
    L(F), le("design"), j.trim() || _(
      I === "radar_dark" ? "品牌雷达通知卡" : I === "official_letter" ? "官方正式通知函" : "商务询价专用信纸"
    ), D.trim() || X(
      I === "radar_dark" ? "【业务雷达】项目核心进展与指标速报" : I === "official_letter" ? "【正式通知】项目技术澄清与会议时间安排" : "【询价】设备技术参数与含税报价邀请"
    ), se(hn(F));
  }, Me = async () => {
    if (!(N || ne)) {
      if (!Z.trim()) {
        oe("请先用一句话描述您希望生成的邮件版式风格或业务用途");
        return;
      }
      oe(null), We(!0);
      try {
        const I = await i.generateMailTemplateWithAi({
          prompt: Z.trim(),
          category: S,
          brandTitle: J
        });
        Ie(I.engineSource), _(I.name), P(I.category), X(I.subjectTemplate), se(I.bodyTemplate), L(I.visualDesign), le("design");
      } catch (I) {
        oe(I instanceof Error ? I.message : "AI 生成版式失败，请重试");
      } finally {
        We(!1);
      }
    }
  }, we = (I) => {
    var ce;
    const F = (ce = I.target.files) == null ? void 0 : ce[0];
    if (!F) return;
    if (!/^image\/(png|jpeg|webp)$/.test(F.type)) {
      oe("Logo 仅支持 PNG、JPEG 或 WebP 格式图片");
      return;
    }
    if (F.size > gh) {
      oe("Logo 图片超过 512KB 上限，请压缩后再上传");
      return;
    }
    const G = new FileReader();
    G.onload = () => {
      typeof G.result == "string" && L(
        (Ge) => Ge ? { ...Ge, logoUrl: G.result } : { ...zn("business_rfq", J), logoUrl: G.result }
      );
    }, G.readAsDataURL(F);
  }, T = (I, F) => {
    L((G) => {
      if (!G) return G;
      const ce = G.blocks.map((ve, Xe) => Xe === I ? F(ve) : ve), Ge = { ...G, blocks: ce };
      return se(hn(Ge)), Ge;
    });
  }, W = (I, F) => {
    L((G) => {
      if (!G) return G;
      const ce = I + F;
      if (ce < 0 || ce >= G.blocks.length) return G;
      const Ge = [...G.blocks], [ve] = Ge.splice(I, 1);
      Ge.splice(ce, 0, ve);
      const Xe = { ...G, blocks: Ge };
      return se(hn(Xe)), Xe;
    });
  }, ke = (I) => {
    L((F) => {
      if (!F || F.blocks.length <= 1) return F;
      const G = F.blocks.filter((Ge, ve) => ve !== I), ce = { ...F, blocks: G };
      return se(hn(ce)), ce;
    });
  }, qe = () => {
    L((I) => {
      const F = I ?? zn("business_rfq", J), G = {
        ...F,
        blocks: [...F.blocks, xh(ye)]
      };
      return se(hn(G)), G;
    });
  }, Ze = De(() => {
    const I = q ?? zn("business_rfq", J), F = R === "design" ? I.themeMode : R;
    try {
      return Gs({
        ...I,
        themeMode: F
      });
    } catch {
      return "";
    }
  }, [q, R, J]), Qe = async () => {
    if (!N) {
      oe(null);
      try {
        await i.saveMailTemplate({
          id: $ ?? void 0,
          name: j,
          category: S,
          subjectTemplate: D,
          bodyTemplate: K,
          appendBotSignature: B,
          visualDesign: q ?? void 0
        }), await Le(), Oe(), r == null || r("邮件模板已保存，可在写信窗口一键套用并预览视觉信纸效果。");
      } catch (I) {
        oe(I instanceof Error ? I.message : "保存邮件模板失败");
      }
    }
  }, lt = async (I) => {
    if (!N) {
      oe(null);
      try {
        await i.deleteMailTemplate(I), $ === I && Oe(), await Le();
      } catch (F) {
        oe(F instanceof Error ? F.message : "删除邮件模板失败");
      }
    }
  };
  return /* @__PURE__ */ a(Ht, { open: t, onOpenChange: e, children: /* @__PURE__ */ a(Wt, { children: /* @__PURE__ */ s(
    "div",
    {
      className: "torchlink-mount-root",
      "data-torchling-theme": "v3",
      "data-theme": b,
      "data-host-tokens": m ? "inherited" : "fallback",
      children: [
        /* @__PURE__ */ a(
          qt,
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
            children: /* @__PURE__ */ s(
              Zt,
              {
                "aria-describedby": void 0,
                className: "relative pointer-events-auto w-[96vw] max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                style: { position: "relative", pointerEvents: "auto" },
                children: [
                  /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5 shrink-0", children: [
                    /* @__PURE__ */ s(Gt, { className: "inline-flex items-center gap-2 text-sm font-bold text-[var(--foreground)]", children: [
                      /* @__PURE__ */ a(Ta, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                      "品牌化 HTML 邮件模板工作室"
                    ] }),
                    /* @__PURE__ */ a(Pt, { asChild: !0, children: /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        "aria-label": "关闭邮件模板管理",
                        className: "rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                        children: /* @__PURE__ */ a(Rt, { className: "w-4 h-4 shrink-0" })
                      }
                    ) })
                  ] }),
                  /* @__PURE__ */ s("div", { className: "grid grid-cols-1 lg:grid-cols-[220px_1fr_420px] flex-1 min-h-0 overflow-hidden divide-y lg:divide-y-0 lg:divide-x divide-[var(--border)]", children: [
                    /* @__PURE__ */ s("div", { className: "p-3.5 space-y-2.5 bg-[var(--sidebar)] overflow-y-auto min-h-0", children: [
                      /* @__PURE__ */ s(
                        "button",
                        {
                          type: "button",
                          onClick: Oe,
                          className: "flex w-full items-center justify-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                          children: [
                            /* @__PURE__ */ a(_n, { className: "w-3.5 h-3.5 shrink-0" }),
                            "新建模板"
                          ]
                        }
                      ),
                      /* @__PURE__ */ a("div", { className: "space-y-1.5", children: w.length === 0 ? /* @__PURE__ */ a("div", { className: "py-6 text-center text-xs text-[var(--faint-foreground)]", children: "暂无邮件模板" }) : w.map((I) => /* @__PURE__ */ s(
                        "div",
                        {
                          className: `rounded-[10px] border p-2.5 text-xs ${$ === I.id ? "border-[var(--primary-border)] bg-[var(--sidebar-accent)]" : "border-[var(--border)] bg-[var(--card)] hover:bg-[var(--muted)]"}`,
                          children: [
                            /* @__PURE__ */ s("div", { className: "flex items-start justify-between gap-2", children: [
                              /* @__PURE__ */ s(
                                "button",
                                {
                                  type: "button",
                                  onClick: () => Ve(I),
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
                                  disabled: N,
                                  onClick: () => void lt(I.id),
                                  className: "rounded p-1 text-[var(--faint-foreground)] hover:bg-[var(--destructive-bg)] hover:text-[var(--destructive)] disabled:opacity-50 whitespace-nowrap shrink-0",
                                  children: /* @__PURE__ */ a(Ro, { className: "w-3.5 h-3.5 shrink-0" })
                                }
                              )
                            ] }),
                            /* @__PURE__ */ s("div", { className: "mt-1.5 flex flex-wrap items-center gap-1", children: [
                              /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--muted)] px-2 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]", children: vs[I.category] }),
                              I.visualDesign && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--gold-bg)] border border-[var(--gold-border)] px-2 py-0.5 text-[10px] font-medium text-[var(--gold-fg)]", children: "品牌视觉信纸" })
                            ] })
                          ]
                        },
                        I.id
                      )) })
                    ] }),
                    /* @__PURE__ */ s("div", { className: "p-4 space-y-3.5 overflow-y-auto min-h-0 text-xs bg-[var(--dialog)]", children: [
                      /* @__PURE__ */ s(
                        "div",
                        {
                          "data-testid": "template-ai-section",
                          className: "rounded-xl bg-[var(--muted)] p-3.5 space-y-2.5",
                          children: [
                            /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
                              /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-1.5 font-bold text-[var(--foreground)]", children: [
                                /* @__PURE__ */ a(Po, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
                                "AI 一键生成版式"
                              ] }),
                              Re && /* @__PURE__ */ s(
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
                            /* @__PURE__ */ s("div", { className: "flex gap-2", children: [
                              /* @__PURE__ */ a(
                                "input",
                                {
                                  type: "text",
                                  "aria-label": "AI 邮件版式提示词",
                                  value: Z,
                                  onChange: (I) => fe(I.target.value),
                                  placeholder: "一句话描述需求，如：深色雷达风格光伏储能寻源周报，橙蓝配色",
                                  className: "flex-1 min-w-0 rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                                }
                              ),
                              /* @__PURE__ */ s(
                                "button",
                                {
                                  type: "button",
                                  disabled: N || ne,
                                  onClick: () => void Me(),
                                  className: "whitespace-nowrap shrink-0 inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50",
                                  children: [
                                    /* @__PURE__ */ a(Po, { className: "w-3.5 h-3.5 shrink-0" }),
                                    ne ? "生成中..." : "AI 一键生成版式"
                                  ]
                                }
                              )
                            ] })
                          ]
                        }
                      ),
                      /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                        /* @__PURE__ */ a("span", { className: "font-semibold text-[var(--muted-foreground)] mr-1", children: "视觉预设：" }),
                        [
                          { id: "radar_dark", label: "品牌雷达通知卡" },
                          { id: "official_letter", label: "官方正式通知函" },
                          { id: "business_rfq", label: "商务询价 / 交接信纸" }
                        ].map((I) => /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            onClick: () => at(I.id),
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
                      /* @__PURE__ */ s("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-2.5", children: [
                        /* @__PURE__ */ s("div", { children: [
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
                        /* @__PURE__ */ s("div", { children: [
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
                              onChange: (I) => P(I.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                              children: Object.entries(vs).map(([I, F]) => /* @__PURE__ */ a("option", { value: I, children: F }, I))
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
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
                            onChange: (I) => X(I.target.value),
                            placeholder: "输入默认邮件主题",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
                        /* @__PURE__ */ s("div", { className: "flex items-center justify-between mb-1", children: [
                          /* @__PURE__ */ a("label", { htmlFor: "tpl-body", className: "font-semibold text-[var(--muted-foreground)]", children: "正文模板" }),
                          /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--faint-foreground)]", children: "纯文本回退与写信正文" })
                        ] }),
                        /* @__PURE__ */ a(
                          "textarea",
                          {
                            id: "tpl-body",
                            rows: 4,
                            value: K,
                            onChange: (I) => se(I.target.value),
                            placeholder: "输入标准邮件正文...",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] leading-relaxed focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      q && /* @__PURE__ */ s("div", { className: "rounded-xl bg-[var(--muted)] p-3 space-y-3", children: [
                        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                          /* @__PURE__ */ a("span", { className: "font-bold text-[var(--foreground)]", children: "视觉信纸配置（安全白名单积木）" }),
                          /* @__PURE__ */ s("div", { className: "flex items-center gap-2", children: [
                            /* @__PURE__ */ s("label", { className: "inline-flex items-center gap-1 cursor-pointer rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0", children: [
                              /* @__PURE__ */ a(cl, { className: "w-3 h-3 shrink-0" }),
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
                        /* @__PURE__ */ s("div", { className: "grid grid-cols-1 sm:grid-cols-3 gap-2", children: [
                          /* @__PURE__ */ a(
                            "input",
                            {
                              type: "text",
                              "aria-label": "信纸品牌抬头",
                              value: q.brandTitle,
                              onChange: (I) => L(
                                (F) => F && { ...F, brandTitle: I.target.value }
                              ),
                              placeholder: "品牌抬头",
                              className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          ),
                          /* @__PURE__ */ s("label", { className: "flex items-center gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-2 py-1", children: [
                            /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--muted-foreground)]", children: "主色" }),
                            /* @__PURE__ */ a(
                              "input",
                              {
                                type: "color",
                                value: q.primaryColor,
                                onChange: (I) => L(
                                  (F) => F && { ...F, primaryColor: I.target.value }
                                ),
                                className: "h-5 w-7 cursor-pointer border-0 bg-transparent"
                              }
                            )
                          ] }),
                          /* @__PURE__ */ s("label", { className: "flex items-center gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-2 py-1", children: [
                            /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--muted-foreground)]", children: "强调色" }),
                            /* @__PURE__ */ a(
                              "input",
                              {
                                type: "color",
                                value: q.accentColor,
                                onChange: (I) => L(
                                  (F) => F && { ...F, accentColor: I.target.value }
                                ),
                                className: "h-5 w-7 cursor-pointer border-0 bg-transparent"
                              }
                            )
                          ] })
                        ] }),
                        /* @__PURE__ */ a("div", { className: "space-y-2", children: q.blocks.map((I, F) => /* @__PURE__ */ s(
                          "div",
                          {
                            className: "rounded-[10px] bg-[var(--dialog)] p-2.5 space-y-1.5",
                            children: [
                              /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
                                /* @__PURE__ */ s("span", { className: "font-semibold text-[var(--foreground)]", children: [
                                  F + 1,
                                  ". ",
                                  bs[I.type]
                                ] }),
                                /* @__PURE__ */ s("div", { className: "flex items-center gap-1 shrink-0", children: [
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": "上移积木",
                                      disabled: F === 0,
                                      onClick: () => W(F, -1),
                                      className: "rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] disabled:opacity-30 whitespace-nowrap shrink-0",
                                      children: /* @__PURE__ */ a(Mm, { className: "w-3 h-3 shrink-0" })
                                    }
                                  ),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": "下移积木",
                                      disabled: F === q.blocks.length - 1,
                                      onClick: () => W(F, 1),
                                      className: "rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] disabled:opacity-30 whitespace-nowrap shrink-0",
                                      children: /* @__PURE__ */ a(Pm, { className: "w-3 h-3 shrink-0" })
                                    }
                                  ),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": I.visible ? "隐藏积木" : "显示积木",
                                      onClick: () => T(F, (G) => ({ ...G, visible: !G.visible })),
                                      className: "rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                                      children: I.visible ? /* @__PURE__ */ a(Ea, { className: "w-3 h-3 shrink-0" }) : /* @__PURE__ */ a(al, { className: "w-3 h-3 text-[var(--faint-foreground)] shrink-0" })
                                    }
                                  ),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": "删除积木",
                                      disabled: q.blocks.length <= 1,
                                      onClick: () => ke(F),
                                      className: "rounded p-1 text-[var(--faint-foreground)] hover:bg-[var(--destructive-bg)] hover:text-[var(--destructive)] disabled:opacity-30 whitespace-nowrap shrink-0",
                                      children: /* @__PURE__ */ a(Ro, { className: "w-3 h-3 shrink-0" })
                                    }
                                  )
                                ] })
                              ] }),
                              I.type === "headline" && /* @__PURE__ */ a(
                                "input",
                                {
                                  type: "text",
                                  value: I.text,
                                  onChange: (G) => T(
                                    F,
                                    (ce) => ce.type === "headline" ? { ...ce, text: G.target.value } : ce
                                  ),
                                  className: "w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                }
                              ),
                              I.type === "callout" && /* @__PURE__ */ a(
                                "textarea",
                                {
                                  rows: 2,
                                  value: I.text,
                                  onChange: (G) => T(
                                    F,
                                    (ce) => ce.type === "callout" ? { ...ce, text: G.target.value } : ce
                                  ),
                                  className: "w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                }
                              ),
                              I.type === "paragraph" && /* @__PURE__ */ a(
                                "textarea",
                                {
                                  rows: 2,
                                  value: I.text,
                                  onChange: (G) => T(
                                    F,
                                    (ce) => ce.type === "paragraph" ? { ...ce, text: G.target.value } : ce
                                  ),
                                  className: "w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                }
                              ),
                              I.type === "kv_table" && /* @__PURE__ */ a("div", { className: "space-y-1", children: I.rows.map((G, ce) => /* @__PURE__ */ s("div", { className: "grid grid-cols-[120px_1fr] gap-1.5", children: [
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: G.key,
                                    onChange: (Ge) => T(F, (ve) => {
                                      if (ve.type !== "kv_table") return ve;
                                      const Xe = ve.rows.map(
                                        (et, tt) => tt === ce ? { ...et, key: Ge.target.value } : et
                                      );
                                      return { ...ve, rows: Xe };
                                    }),
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-[11px] text-[var(--foreground)]"
                                  }
                                ),
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: G.value,
                                    onChange: (Ge) => T(F, (ve) => {
                                      if (ve.type !== "kv_table") return ve;
                                      const Xe = ve.rows.map(
                                        (et, tt) => tt === ce ? { ...et, value: Ge.target.value } : et
                                      );
                                      return { ...ve, rows: Xe };
                                    }),
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-[11px] text-[var(--foreground)]"
                                  }
                                )
                              ] }, ce)) }),
                              I.type === "numbered_section" && /* @__PURE__ */ a(
                                "textarea",
                                {
                                  rows: 2,
                                  value: I.items.join(`
`),
                                  onChange: (G) => T(
                                    F,
                                    (ce) => ce.type === "numbered_section" ? {
                                      ...ce,
                                      items: G.target.value.split(`
`).map((Ge) => Ge.trim()).filter(Boolean)
                                    } : ce
                                  ),
                                  className: "w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                }
                              ),
                              I.type === "cta_button" && /* @__PURE__ */ s("div", { className: "grid grid-cols-2 gap-1.5", children: [
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: I.label,
                                    onChange: (G) => T(
                                      F,
                                      (ce) => ce.type === "cta_button" ? { ...ce, label: G.target.value } : ce
                                    ),
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                  }
                                ),
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "url",
                                    value: I.url,
                                    onChange: (G) => T(
                                      F,
                                      (ce) => ce.type === "cta_button" ? { ...ce, url: G.target.value } : ce
                                    ),
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                  }
                                )
                              ] }),
                              I.type === "bot_card_footer" && /* @__PURE__ */ s("div", { className: "grid grid-cols-2 gap-1.5", children: [
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: I.botName || "",
                                    onChange: (G) => T(
                                      F,
                                      (ce) => ce.type === "bot_card_footer" ? { ...ce, botName: G.target.value } : ce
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
                                    onChange: (G) => T(
                                      F,
                                      (ce) => ce.type === "bot_card_footer" ? { ...ce, mailbox: G.target.value } : ce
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
                        /* @__PURE__ */ s("div", { className: "flex items-center gap-2 pt-1", children: [
                          /* @__PURE__ */ a(
                            "select",
                            {
                              "aria-label": "新增积木类型",
                              value: ye,
                              onChange: (I) => be(I.target.value),
                              className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs text-[var(--foreground)]",
                              children: Object.entries(bs).map(([I, F]) => /* @__PURE__ */ a("option", { value: I, children: F }, I))
                            }
                          ),
                          /* @__PURE__ */ s(
                            "button",
                            {
                              type: "button",
                              onClick: qe,
                              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                              children: [
                                /* @__PURE__ */ a(_n, { className: "w-3 h-3 shrink-0" }),
                                "添加积木块"
                              ]
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ s("label", { className: "inline-flex items-center gap-2 text-[var(--foreground)] cursor-pointer", children: [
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
                      /* @__PURE__ */ s("div", { className: "flex justify-end gap-2 pt-2 border-t border-[var(--border)]", children: [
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
                            disabled: N,
                            onClick: () => void Qe(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: "保存模板"
                          }
                        )
                      ] })
                    ] }),
                    /* @__PURE__ */ s("div", { className: "bg-[var(--muted)] p-3.5 flex flex-col gap-2.5 min-h-0 overflow-hidden", children: [
                      /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2 shrink-0", children: [
                        /* @__PURE__ */ a("span", { className: "text-xs font-bold text-[var(--foreground)]", children: "安全沙箱实时预览" }),
                        /* @__PURE__ */ s("div", { className: "flex items-center gap-1 shrink-0", children: [
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "桌面端预览",
                              onClick: () => Ke("desktop"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${Ae === "desktop" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(Tp, { className: "w-3.5 h-3.5 shrink-0" })
                            }
                          ),
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "手机端预览",
                              onClick: () => Ke("mobile"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${Ae === "mobile" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(Jp, { className: "w-3.5 h-3.5 shrink-0" })
                            }
                          ),
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "浅色预览",
                              onClick: () => le("light"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${R === "light" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(rh, { className: "w-3.5 h-3.5 shrink-0" })
                            }
                          ),
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "深色预览",
                              onClick: () => le("dark"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${R === "dark" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(Pp, { className: "w-3.5 h-3.5 shrink-0" })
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
                          srcDoc: Ze,
                          className: `flex-1 min-h-[360px] h-full rounded-[10px] border border-[var(--border)] bg-white shadow-sm transition-all ${Ae === "mobile" ? "max-w-[340px]" : "w-full"}`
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
const yh = ["top", "right", "bottom", "left"], Rr = Math.min, hr = Math.max, fa = Math.round, Wn = Math.floor, vr = (t) => ({
  x: t,
  y: t
}), wh = {
  left: "right",
  right: "left",
  bottom: "top",
  top: "bottom"
};
function fl(t, e, r) {
  return hr(t, Rr(e, r));
}
function yr(t, e) {
  return typeof t == "function" ? t(e) : t;
}
function Ir(t) {
  return t.split("-")[0];
}
function cn(t) {
  return t.split("-")[1];
}
function oi(t) {
  return t === "x" ? "y" : "x";
}
function ii(t) {
  return t === "y" ? "height" : "width";
}
function tr(t) {
  const e = t[0];
  return e === "t" || e === "b" ? "y" : "x";
}
function si(t) {
  return oi(tr(t));
}
function kh(t, e, r) {
  r === void 0 && (r = !1);
  const n = cn(t), o = si(t), i = ii(o);
  let d = o === "x" ? n === (r ? "end" : "start") ? "right" : "left" : n === "start" ? "bottom" : "top";
  return e.reference[i] > e.floating[i] && (d = ma(d)), [d, ma(d)];
}
function Nh(t) {
  const e = ma(t);
  return [Io(t), e, Io(e)];
}
function Io(t) {
  return t.includes("start") ? t.replace("start", "end") : t.replace("end", "start");
}
const xs = ["left", "right"], ys = ["right", "left"], Ch = ["top", "bottom"], _h = ["bottom", "top"];
function Sh(t, e, r) {
  switch (t) {
    case "top":
    case "bottom":
      return r ? e ? ys : xs : e ? xs : ys;
    case "left":
    case "right":
      return e ? Ch : _h;
    default:
      return [];
  }
}
function Eh(t, e, r, n) {
  const o = cn(t);
  let i = Sh(Ir(t), r === "start", n);
  return o && (i = i.map((d) => d + "-" + o), e && (i = i.concat(i.map(Io)))), i;
}
function ma(t) {
  const e = Ir(t);
  return wh[e] + t.slice(e.length);
}
function Th(t) {
  var e, r, n, o;
  return {
    top: (e = t.top) != null ? e : 0,
    right: (r = t.right) != null ? r : 0,
    bottom: (n = t.bottom) != null ? n : 0,
    left: (o = t.left) != null ? o : 0
  };
}
function ml(t) {
  return typeof t != "number" ? Th(t) : {
    top: t,
    right: t,
    bottom: t,
    left: t
  };
}
function pa(t) {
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
function ws(t, e, r) {
  let {
    reference: n,
    floating: o
  } = t;
  const i = tr(e), d = si(e), l = ii(d), f = Ir(e), u = i === "y", h = n.x + n.width / 2 - o.width / 2, b = n.y + n.height / 2 - o.height / 2, m = n[l] / 2 - o[l] / 2;
  let N;
  switch (f) {
    case "top":
      N = {
        x: h,
        y: n.y - o.height
      };
      break;
    case "bottom":
      N = {
        x: h,
        y: n.y + n.height
      };
      break;
    case "right":
      N = {
        x: n.x + n.width,
        y: b
      };
      break;
    case "left":
      N = {
        x: n.x - o.width,
        y: b
      };
      break;
    default:
      N = {
        x: n.x,
        y: n.y
      };
  }
  const p = cn(e);
  return p && (N[d] += m * (p === "end" ? 1 : -1) * (r && u ? -1 : 1)), N;
}
async function Ah(t, e) {
  var r;
  e === void 0 && (e = {});
  const {
    x: n,
    y: o,
    platform: i,
    rects: d,
    elements: l,
    strategy: f
  } = t, {
    boundary: u = "clippingAncestors",
    rootBoundary: h = "viewport",
    elementContext: b = "floating",
    altBoundary: m = !1,
    padding: N = 0
  } = yr(e, t), p = ml(N), w = l[m ? b === "floating" ? "reference" : "floating" : b], E = pa(await i.getClippingRect({
    element: (r = await (i.isElement == null ? void 0 : i.isElement(w))) == null || r ? w : w.contextElement || await (i.getDocumentElement == null ? void 0 : i.getDocumentElement(l.floating)),
    boundary: u,
    rootBoundary: h,
    strategy: f
  })), $ = b === "floating" ? {
    x: n,
    y: o,
    width: d.floating.width,
    height: d.floating.height
  } : d.reference, M = await (i.getOffsetParent == null ? void 0 : i.getOffsetParent(l.floating)), j = await (i.isElement == null ? void 0 : i.isElement(M)) && await (i.getScale == null ? void 0 : i.getScale(M)) || {
    x: 1,
    y: 1
  }, _ = pa(i.convertOffsetParentRelativeRectToViewportRelativeRect ? await i.convertOffsetParentRelativeRectToViewportRelativeRect({
    elements: l,
    rect: $,
    offsetParent: M,
    strategy: f
  }) : $);
  return {
    top: (E.top - _.top + p.top) / j.y,
    bottom: (_.bottom - E.bottom + p.bottom) / j.y,
    left: (E.left - _.left + p.left) / j.x,
    right: (_.right - E.right + p.right) / j.x
  };
}
const Ph = 50, Rh = async (t, e, r) => {
  const {
    placement: n = "bottom",
    strategy: o = "absolute",
    middleware: i = [],
    platform: d
  } = r, l = d.detectOverflow ? d : {
    ...d,
    detectOverflow: Ah
  }, f = await (d.isRTL == null ? void 0 : d.isRTL(e));
  let u = await d.getElementRects({
    reference: t,
    floating: e,
    strategy: o
  }), {
    x: h,
    y: b
  } = ws(u, n, f), m = n, N = 0;
  const p = {};
  for (let v = 0; v < i.length; v++) {
    const w = i[v];
    if (!w)
      continue;
    const {
      name: E,
      fn: $
    } = w, {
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
    h = M ?? h, b = j ?? b, p[E] = {
      ...p[E],
      ..._
    }, S && N < Ph && (N++, typeof S == "object" && (S.placement && (m = S.placement), S.rects && (u = S.rects === !0 ? await d.getElementRects({
      reference: t,
      floating: e,
      strategy: o
    }) : S.rects), {
      x: h,
      y: b
    } = ws(u, m, f)), v = -1);
  }
  return {
    x: h,
    y: b,
    placement: m,
    strategy: o,
    middlewareData: p
  };
}, Ih = (t) => ({
  name: "arrow",
  options: t,
  async fn(e) {
    const {
      x: r,
      y: n,
      placement: o,
      rects: i,
      platform: d,
      elements: l,
      middlewareData: f
    } = e, {
      element: u,
      padding: h = 0
    } = yr(t, e) || {};
    if (u == null)
      return {};
    const b = ml(h), m = {
      x: r,
      y: n
    }, N = si(o), p = ii(N), v = await d.getDimensions(u), w = N === "y", E = w ? "top" : "left", $ = w ? "bottom" : "right", M = w ? "clientHeight" : "clientWidth", j = i.reference[p] + i.reference[N] - m[N] - i.floating[p], _ = m[N] - i.reference[N], S = await (d.getOffsetParent == null ? void 0 : d.getOffsetParent(u));
    let P = S ? S[M] : 0;
    (!P || !await (d.isElement == null ? void 0 : d.isElement(S))) && (P = l.floating[M] || i.floating[p]);
    const D = j / 2 - _ / 2, X = P / 2 - v[p] / 2 - 1, K = Rr(b[E], X), se = Rr(b[$], X), B = P - v[p] - se, de = P / 2 - v[p] / 2 + D, q = fl(K, de, B), L = !f.arrow && cn(o) != null && de !== q && i.reference[p] / 2 - (de < K ? K : se) - v[p] / 2 < 0, xe = L ? de < K ? de - K : de - B : 0;
    return {
      [N]: m[N] + xe,
      data: {
        [N]: q,
        centerOffset: de - q - xe,
        ...L && {
          alignmentOffset: xe
        }
      },
      reset: L
    };
  }
}), Oh = function(t) {
  return t === void 0 && (t = {}), {
    name: "flip",
    options: t,
    async fn(e) {
      var r, n;
      const {
        placement: o,
        middlewareData: i,
        rects: d,
        initialPlacement: l,
        platform: f,
        elements: u
      } = e, {
        mainAxis: h = !0,
        crossAxis: b = !0,
        fallbackPlacements: m,
        fallbackStrategy: N = "bestFit",
        fallbackAxisSideDirection: p = "none",
        flipAlignment: v = !0,
        ...w
      } = yr(t, e);
      if ((r = i.arrow) != null && r.alignmentOffset)
        return {};
      const E = Ir(o), $ = tr(l), M = Ir(l) === l, j = await (f.isRTL == null ? void 0 : f.isRTL(u.floating)), _ = m || (M || !v ? [ma(l)] : Nh(l)), S = p !== "none";
      !m && S && _.push(...Eh(l, v, p, j));
      const P = [l, ..._], D = await f.detectOverflow(e, w), X = [];
      let K = ((n = i.flip) == null ? void 0 : n.overflows) || [];
      if (h && X.push(D[E]), b) {
        const q = kh(o, d, j);
        X.push(D[q[0]], D[q[1]]);
      }
      if (K = [...K, {
        placement: o,
        overflows: X
      }], !X.every((q) => q <= 0)) {
        var se, B;
        const q = (((se = i.flip) == null ? void 0 : se.index) || 0) + 1, L = P[q];
        if (L && (!(b === "alignment" ? $ !== tr(L) : !1) || // We leave the current main axis only if every placement on that axis
        // overflows the main axis.
        K.every((Z) => tr(Z.placement) === $ ? Z.overflows[0] > 0 : !0)))
          return {
            data: {
              index: q,
              overflows: K
            },
            reset: {
              placement: L
            }
          };
        let xe = (B = K.filter((oe) => oe.overflows[0] <= 0).sort((oe, Z) => oe.overflows[1] - Z.overflows[1])[0]) == null ? void 0 : B.placement;
        if (!xe)
          switch (N) {
            case "bestFit": {
              var de;
              const oe = (de = K.filter((Z) => {
                if (S) {
                  const fe = tr(Z.placement);
                  return fe === $ || // Create a bias to the `y` side axis due to horizontal
                  // reading directions favoring greater width.
                  fe === "y";
                }
                return !0;
              }).map((Z) => [Z.placement, Z.overflows.filter((fe) => fe > 0).reduce((fe, ne) => fe + ne, 0)]).sort((Z, fe) => Z[1] - fe[1])[0]) == null ? void 0 : de[0];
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
function ks(t, e) {
  return {
    top: t.top - e.height,
    right: t.right - e.width,
    bottom: t.bottom - e.height,
    left: t.left - e.width
  };
}
function Ns(t) {
  return yh.some((e) => t[e] >= 0);
}
const $h = function(t) {
  return t === void 0 && (t = {}), {
    name: "hide",
    options: t,
    async fn(e) {
      const {
        rects: r,
        platform: n
      } = e, {
        strategy: o = "referenceHidden",
        ...i
      } = yr(t, e);
      switch (o) {
        case "referenceHidden": {
          const d = await n.detectOverflow(e, {
            ...i,
            elementContext: "reference"
          }), l = ks(d, r.reference);
          return {
            data: {
              referenceHiddenOffsets: l,
              referenceHidden: Ns(l)
            }
          };
        }
        case "escaped": {
          const d = await n.detectOverflow(e, {
            ...i,
            altBoundary: !0
          }), l = ks(d, r.floating);
          return {
            data: {
              escapedOffsets: l,
              escaped: Ns(l)
            }
          };
        }
        default:
          return {};
      }
    }
  };
}, pl = /* @__PURE__ */ new Set(["left", "top"]);
async function Mh(t, e) {
  const {
    placement: r,
    platform: n,
    elements: o
  } = t, i = await (n.isRTL == null ? void 0 : n.isRTL(o.floating)), d = Ir(r), l = cn(r), f = tr(r) === "y", u = pl.has(d) ? -1 : 1, h = i && f ? -1 : 1, b = yr(e, t);
  let {
    mainAxis: m,
    crossAxis: N,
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
  return l && typeof p == "number" && (N = l === "end" ? p * -1 : p), f ? {
    x: N * h,
    y: m * u
  } : {
    x: m * u,
    y: N * h
  };
}
const jh = function(t) {
  return t === void 0 && (t = 0), {
    name: "offset",
    options: t,
    async fn(e) {
      var r, n;
      const {
        x: o,
        y: i,
        placement: d,
        middlewareData: l
      } = e, f = await Mh(e, t);
      return d === ((r = l.offset) == null ? void 0 : r.placement) && (n = l.arrow) != null && n.alignmentOffset ? {} : {
        x: o + f.x,
        y: i + f.y,
        data: {
          ...f,
          placement: d
        }
      };
    }
  };
}, Bh = function(t) {
  return t === void 0 && (t = {}), {
    name: "shift",
    options: t,
    async fn(e) {
      const {
        x: r,
        y: n,
        placement: o,
        platform: i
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
      } = yr(t, e), h = {
        x: r,
        y: n
      }, b = await i.detectOverflow(e, u), m = tr(o), N = oi(m);
      let p = h[N], v = h[m];
      const w = ($, M) => fl(M + b[$ === "y" ? "top" : "left"], M, M - b[$ === "y" ? "bottom" : "right"]);
      d && (p = w(N, p)), l && (v = w(m, v));
      const E = f.fn({
        ...e,
        [N]: p,
        [m]: v
      });
      return {
        ...E,
        data: {
          x: E.x - r,
          y: E.y - n,
          enabled: {
            [N]: d,
            [m]: l
          }
        }
      };
    }
  };
}, Dh = function(t) {
  return t === void 0 && (t = {}), {
    options: t,
    fn(e) {
      var r, n;
      const {
        x: o,
        y: i,
        placement: d,
        rects: l,
        middlewareData: f
      } = e, {
        offset: u = 0,
        mainAxis: h = !0,
        crossAxis: b = !0
      } = yr(t, e), m = {
        x: o,
        y: i
      }, N = tr(d), p = oi(N);
      let v = m[p], w = m[N];
      const E = yr(u, e), $ = typeof E == "number" ? {
        mainAxis: E,
        crossAxis: 0
      } : {
        mainAxis: (r = E.mainAxis) != null ? r : 0,
        crossAxis: (n = E.crossAxis) != null ? n : 0
      };
      if (h) {
        const _ = p === "y" ? "height" : "width", S = l.reference[p] - l.floating[_] + $.mainAxis, P = l.reference[p] + l.reference[_] - $.mainAxis;
        v < S ? v = S : v > P && (v = P);
      }
      if (b) {
        var M, j;
        const _ = p === "y" ? "width" : "height", S = pl.has(Ir(d)), P = l.reference[N] - l.floating[_] + (S && ((M = f.offset) == null ? void 0 : M[N]) || 0) + (S ? 0 : $.crossAxis), D = l.reference[N] + l.reference[_] + (S ? 0 : ((j = f.offset) == null ? void 0 : j[N]) || 0) - (S ? $.crossAxis : 0);
        w < P ? w = P : w > D && (w = D);
      }
      return {
        [p]: v,
        [N]: w
      };
    }
  };
}, Lh = function(t) {
  return t === void 0 && (t = {}), {
    name: "size",
    options: t,
    async fn(e) {
      const {
        placement: r,
        rects: n,
        platform: o,
        elements: i
      } = e, {
        apply: d = () => {
        },
        ...l
      } = yr(t, e), f = await o.detectOverflow(e, l), u = Ir(r), h = cn(r), b = tr(r) === "y", {
        width: m,
        height: N
      } = n.floating;
      let p, v;
      u === "top" || u === "bottom" ? (p = u, v = h === (await (o.isRTL == null ? void 0 : o.isRTL(i.floating)) ? "start" : "end") ? "left" : "right") : (v = u, p = h === "end" ? "top" : "bottom");
      const w = N - f.top - f.bottom, E = m - f.left - f.right, $ = Rr(N - f[p], w), M = Rr(m - f[v], E), j = e.middlewareData.shift, _ = !j;
      let S = $, P = M;
      j != null && j.enabled.x && (P = E), j != null && j.enabled.y && (S = w), _ && !h && (b ? P = m - 2 * hr(f.left, f.right) : S = N - 2 * hr(f.top, f.bottom)), await d({
        ...e,
        availableWidth: P,
        availableHeight: S
      });
      const D = await o.getDimensions(i.floating);
      return m !== D.width || N !== D.height ? {
        reset: {
          rects: !0
        }
      } : {};
    }
  };
};
function Ia() {
  return typeof window < "u";
}
function un(t) {
  return hl(t) ? (t.nodeName || "").toLowerCase() : "#document";
}
function Ot(t) {
  var e;
  return (t == null || (e = t.ownerDocument) == null ? void 0 : e.defaultView) || window;
}
function Nr(t) {
  var e;
  return (e = (hl(t) ? t.ownerDocument : t.document) || window.document) == null ? void 0 : e.documentElement;
}
function hl(t) {
  return Ia() ? t instanceof Node || t instanceof Ot(t).Node : !1;
}
function ar(t) {
  return Ia() ? t instanceof Element || t instanceof Ot(t).Element : !1;
}
function Or(t) {
  return Ia() ? t instanceof HTMLElement || t instanceof Ot(t).HTMLElement : !1;
}
function Cs(t) {
  return !Ia() || typeof ShadowRoot > "u" ? !1 : t instanceof ShadowRoot || t instanceof Ot(t).ShadowRoot;
}
function Oa(t) {
  const {
    overflow: e,
    overflowX: r,
    overflowY: n,
    display: o
  } = or(t);
  return /auto|scroll|overlay|hidden|clip/.test(e + n + r) && o !== "inline" && o !== "contents";
}
function zh(t) {
  return /^(table|td|th)$/.test(un(t));
}
function $a(t) {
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
const Fh = /transform|translate|scale|rotate|perspective|filter/, Uh = /paint|layout|strict|content/, Br = (t) => !!t && t !== "none";
let Ja;
function di(t) {
  const e = ar(t) ? or(t) : t;
  return Br(e.transform) || Br(e.translate) || Br(e.scale) || Br(e.rotate) || Br(e.perspective) || !li() && (Br(e.backdropFilter) || Br(e.filter)) || Fh.test(e.willChange || "") || Uh.test(e.contain || "");
}
function Vh(t) {
  let e = Wr(t);
  for (; Or(e) && !Sn(e); ) {
    if (di(e))
      return e;
    if ($a(e))
      return null;
    e = Wr(e);
  }
  return null;
}
function li() {
  return Ja == null && (Ja = typeof CSS < "u" && CSS.supports && CSS.supports("-webkit-backdrop-filter", "none")), Ja;
}
function Sn(t) {
  return /^(html|body|#document)$/.test(un(t));
}
function or(t) {
  return Ot(t).getComputedStyle(t);
}
function Ma(t) {
  return ar(t) ? {
    scrollLeft: t.scrollLeft,
    scrollTop: t.scrollTop
  } : {
    scrollLeft: t.scrollX,
    scrollTop: t.scrollY
  };
}
function Wr(t) {
  if (un(t) === "html")
    return t;
  const e = (
    // Step into the shadow DOM of the parent of a slotted node.
    t.assignedSlot || // DOM Element detected.
    t.parentNode || // ShadowRoot detected.
    Cs(t) && t.host || // Fallback.
    Nr(t)
  );
  return Cs(e) ? e.host : e;
}
function vl(t) {
  const e = Wr(t);
  return Sn(e) ? (t.ownerDocument || t).body : Or(e) && Oa(e) ? e : vl(e);
}
function En(t, e, r) {
  var n;
  e === void 0 && (e = []), r === void 0 && (r = !0);
  const o = vl(t), i = o === ((n = t.ownerDocument) == null ? void 0 : n.body), d = Ot(o);
  if (i) {
    const l = Oo(d);
    return e.concat(d, d.visualViewport || [], Oa(o) ? o : [], l && r ? En(l) : []);
  } else
    return e.concat(o, En(o, [], r));
}
function Oo(t) {
  return t.parent && Object.getPrototypeOf(t.parent) ? t.frameElement : null;
}
function bl(t) {
  const e = or(t);
  let r = parseFloat(e.width) || 0, n = parseFloat(e.height) || 0;
  const o = Or(t), i = o ? t.offsetWidth : r, d = o ? t.offsetHeight : n, l = fa(r) !== i || fa(n) !== d;
  return l && (r = i, n = d), {
    width: r,
    height: n,
    $: l
  };
}
function ci(t) {
  return ar(t) ? t : t.contextElement;
}
function nn(t) {
  const e = ci(t);
  if (!Or(e))
    return vr(1);
  const r = e.getBoundingClientRect(), {
    width: n,
    height: o,
    $: i
  } = bl(e);
  let d = (i ? fa(r.width) : r.width) / n, l = (i ? fa(r.height) : r.height) / o;
  return (!d || !Number.isFinite(d)) && (d = 1), (!l || !Number.isFinite(l)) && (l = 1), {
    x: d,
    y: l
  };
}
const Hh = /* @__PURE__ */ vr(0);
function gl(t) {
  const e = Ot(t);
  return !li() || !e.visualViewport ? Hh : {
    x: e.visualViewport.offsetLeft,
    y: e.visualViewport.offsetTop
  };
}
function Wh(t, e, r) {
  return e === void 0 && (e = !1), !!r && e && r === Ot(t);
}
function qr(t, e, r, n) {
  e === void 0 && (e = !1), r === void 0 && (r = !1);
  const o = t.getBoundingClientRect(), i = ci(t);
  let d = vr(1);
  e && (n ? ar(n) && (d = nn(n)) : d = nn(t));
  const l = Wh(i, r, n) ? gl(i) : vr(0);
  let f = (o.left + l.x) / d.x, u = (o.top + l.y) / d.y, h = o.width / d.x, b = o.height / d.y;
  if (i && n) {
    const m = Ot(i), N = ar(n) ? Ot(n) : n;
    let p = m, v = Oo(p);
    for (; v && N !== p; ) {
      const w = nn(v), E = v.getBoundingClientRect(), $ = or(v), M = E.left + (v.clientLeft + parseFloat($.paddingLeft)) * w.x, j = E.top + (v.clientTop + parseFloat($.paddingTop)) * w.y;
      f *= w.x, u *= w.y, h *= w.x, b *= w.y, f += M, u += j, p = Ot(v), v = Oo(p);
    }
  }
  return pa({
    width: h,
    height: b,
    x: f,
    y: u
  });
}
function ja(t, e) {
  const r = Ma(t).scrollLeft;
  return e ? e.left + r : qr(Nr(t)).left + r;
}
function xl(t, e) {
  const r = t.getBoundingClientRect(), n = r.left + e.scrollLeft - ja(t, r), o = r.top + e.scrollTop;
  return {
    x: n,
    y: o
  };
}
function qh(t) {
  let {
    elements: e,
    rect: r,
    offsetParent: n,
    strategy: o
  } = t;
  const i = o === "fixed", d = Nr(n), l = e ? $a(e.floating) : !1;
  if (n === d || l && i)
    return r;
  let f = {
    scrollLeft: 0,
    scrollTop: 0
  }, u = vr(1);
  const h = vr(0), b = Or(n);
  if ((b || !i) && ((un(n) !== "body" || Oa(d)) && (f = Ma(n)), b)) {
    const N = qr(n);
    u = nn(n), h.x = N.x + n.clientLeft, h.y = N.y + n.clientTop;
  }
  const m = d && !b && !i ? xl(d, f) : vr(0);
  return {
    width: r.width * u.x,
    height: r.height * u.y,
    x: r.x * u.x - f.scrollLeft * u.x + h.x + m.x,
    y: r.y * u.y - f.scrollTop * u.y + h.y + m.y
  };
}
function Zh(t) {
  return t.getClientRects ? Array.from(t.getClientRects()) : [];
}
function Gh(t) {
  const e = Ma(t), r = t.ownerDocument.body, n = hr(t.scrollWidth, t.clientWidth, r.scrollWidth, r.clientWidth), o = hr(t.scrollHeight, t.clientHeight, r.scrollHeight, r.clientHeight);
  let i = -e.scrollLeft + ja(t);
  const d = -e.scrollTop;
  return or(r).direction === "rtl" && (i += hr(t.clientWidth, r.clientWidth) - n), {
    width: n,
    height: o,
    x: i,
    y: d
  };
}
const Xh = 25;
function Yh(t, e, r) {
  r === void 0 && (r = "viewport");
  const n = r === "layoutViewport", o = Ot(t), i = Nr(t), d = o.visualViewport;
  let l = i.clientWidth, f = i.clientHeight, u = 0, h = 0;
  if (d) {
    const m = !li() || e === "fixed";
    n ? m || (u = -d.offsetLeft, h = -d.offsetTop) : (l = d.width, f = d.height, m && (u = d.offsetLeft, h = d.offsetTop));
  }
  if (ja(i) <= 0) {
    const m = i.ownerDocument, N = m.body, p = getComputedStyle(N), v = m.compatMode === "CSS1Compat" && parseFloat(p.marginLeft) + parseFloat(p.marginRight) || 0, w = Math.abs(i.clientWidth - N.clientWidth - v), E = getComputedStyle(i).scrollbarGutter === "stable both-edges" ? w / 2 : w;
    E <= Xh && (l -= E);
  }
  return {
    width: l,
    height: f,
    x: u,
    y: h
  };
}
function Kh(t, e) {
  const r = qr(t, !0, e === "fixed"), n = r.top + t.clientTop, o = r.left + t.clientLeft, i = nn(t), d = t.clientWidth * i.x, l = t.clientHeight * i.y, f = o * i.x, u = n * i.y;
  return {
    width: d,
    height: l,
    x: f,
    y: u
  };
}
function _s(t, e, r) {
  let n;
  if (e === "viewport" || e === "layoutViewport")
    n = Yh(t, r, e);
  else if (e === "document")
    n = Gh(Nr(t));
  else if (ar(e))
    n = Kh(e, r);
  else {
    const o = gl(t);
    n = {
      x: e.x - o.x,
      y: e.y - o.y,
      width: e.width,
      height: e.height
    };
  }
  return pa(n);
}
function Jh(t, e) {
  const r = e.get(t);
  if (r)
    return r;
  let n = En(t, [], !1).filter((l) => ar(l) && un(l) !== "body"), o = null;
  const i = or(t).position === "fixed";
  let d = i ? Wr(t) : t;
  for (; ar(d) && !Sn(d); ) {
    const l = or(d), f = di(d), u = o ? o.position : i ? "fixed" : "";
    !f && (u === "fixed" || u === "absolute" && l.position === "static") ? n = n.filter((b) => b !== d) : o = l, d = Wr(d);
  }
  return e.set(t, n), n;
}
function Qh(t) {
  let {
    element: e,
    boundary: r,
    rootBoundary: n,
    strategy: o
  } = t;
  const d = [...r === "clippingAncestors" ? $a(e) ? [] : Jh(e, this._c) : [].concat(r), n], l = _s(e, d[0], o);
  let f = l.top, u = l.right, h = l.bottom, b = l.left;
  for (let m = 1; m < d.length; m++) {
    const N = _s(e, d[m], o);
    f = hr(N.top, f), u = Rr(N.right, u), h = Rr(N.bottom, h), b = hr(N.left, b);
  }
  return {
    width: u - b,
    height: h - f,
    x: b,
    y: f
  };
}
function ev(t) {
  const {
    width: e,
    height: r
  } = bl(t);
  return {
    width: e,
    height: r
  };
}
function tv(t, e, r) {
  const n = Or(e), o = Nr(e), i = r === "fixed", d = qr(t, !0, i, e);
  let l = {
    scrollLeft: 0,
    scrollTop: 0
  };
  const f = vr(0);
  if ((n || !i) && ((un(e) !== "body" || Oa(o)) && (l = Ma(e)), n)) {
    const m = qr(e, !0, i, e);
    f.x = m.x + e.clientLeft, f.y = m.y + e.clientTop;
  }
  !n && o && (f.x = ja(o));
  const u = o && !n && !i ? xl(o, l) : vr(0), h = d.left + l.scrollLeft - f.x - u.x, b = d.top + l.scrollTop - f.y - u.y;
  return {
    x: h,
    y: b,
    width: d.width,
    height: d.height
  };
}
function Qa(t) {
  return or(t).position === "static";
}
function Ss(t, e) {
  if (!Or(t) || or(t).position === "fixed")
    return null;
  if (e)
    return e(t);
  let r = t.offsetParent;
  return Nr(t) === r && (r = r.ownerDocument.body), r;
}
function yl(t, e) {
  const r = Ot(t);
  if ($a(t))
    return r;
  if (!Or(t)) {
    let o = Wr(t);
    for (; o && !Sn(o); ) {
      if (ar(o) && !Qa(o))
        return o;
      o = Wr(o);
    }
    return r;
  }
  let n = Ss(t, e);
  for (; n && zh(n) && Qa(n); )
    n = Ss(n, e);
  return n && Sn(n) && Qa(n) && !di(n) ? r : n || Vh(t) || r;
}
const rv = async function(t) {
  const e = this.getOffsetParent || yl, r = this.getDimensions, n = await r(t.floating);
  return {
    reference: tv(t.reference, await e(t.floating), t.strategy),
    floating: {
      x: 0,
      y: 0,
      width: n.width,
      height: n.height
    }
  };
};
function nv(t) {
  return or(t).direction === "rtl";
}
const av = {
  convertOffsetParentRelativeRectToViewportRelativeRect: qh,
  getDocumentElement: Nr,
  getClippingRect: Qh,
  getOffsetParent: yl,
  getElementRects: rv,
  getClientRects: Zh,
  getDimensions: ev,
  getScale: nn,
  isElement: ar,
  isRTL: nv
};
function wl(t, e) {
  return t.x === e.x && t.y === e.y && t.width === e.width && t.height === e.height;
}
function ov(t, e, r) {
  let n = null, o;
  const i = Nr(t);
  function d() {
    var h;
    clearTimeout(o), (h = n) == null || h.disconnect(), n = null;
  }
  function l(h, b) {
    h === void 0 && (h = !1), b === void 0 && (b = 1), d();
    const m = t.getBoundingClientRect(), {
      left: N,
      top: p,
      width: v,
      height: w
    } = m;
    if (h || e(), !v || !w)
      return;
    const E = Wn(p), $ = Wn(i.clientWidth - (N + v)), M = Wn(i.clientHeight - (p + w)), j = Wn(N), S = {
      rootMargin: -E + "px " + -$ + "px " + -M + "px " + -j + "px",
      threshold: hr(0, Rr(1, b)) || 1
    };
    let P = !0;
    function D(X) {
      const K = X[0].intersectionRatio;
      if (!wl(m, t.getBoundingClientRect()))
        return l();
      if (K !== b) {
        if (!P)
          return l();
        K ? l(!1, K) : o = setTimeout(() => {
          l(!1, 1e-7);
        }, 1e3);
      }
      P = !1;
    }
    try {
      n = new IntersectionObserver(D, {
        ...S,
        // Handle <iframe>s
        root: i.ownerDocument
      });
    } catch {
      n = new IntersectionObserver(D, S);
    }
    n.observe(t);
  }
  const f = Ot(t), u = () => l(r);
  return f.addEventListener("resize", u), l(!0), () => {
    f.removeEventListener("resize", u), d();
  };
}
function iv(t, e, r, n) {
  n === void 0 && (n = {});
  const {
    ancestorScroll: o = !0,
    ancestorResize: i = !0,
    elementResize: d = typeof ResizeObserver == "function",
    layoutShift: l = typeof IntersectionObserver == "function",
    animationFrame: f = !1
  } = n, u = ci(t), h = o || i ? [...u ? En(u) : [], ...e ? En(e) : []] : [];
  h.forEach((E) => {
    o && E.addEventListener("scroll", r), i && E.addEventListener("resize", r);
  });
  const b = u && l ? ov(u, r, i) : null;
  let m = -1, N = null;
  d && (N = new ResizeObserver((E) => {
    let [$] = E;
    $ && $.target === u && N && e && (N.unobserve(e), cancelAnimationFrame(m), m = requestAnimationFrame(() => {
      var M;
      (M = N) == null || M.observe(e);
    })), r();
  }), u && !f && N.observe(u), e && N.observe(e));
  let p, v = f ? qr(t) : null;
  f && w();
  function w() {
    const E = qr(t);
    v && !wl(v, E) && r(), v = E, p = requestAnimationFrame(w);
  }
  return r(), () => {
    var E;
    h.forEach(($) => {
      o && $.removeEventListener("scroll", r), i && $.removeEventListener("resize", r);
    }), b == null || b(), (E = N) == null || E.disconnect(), N = null, f && cancelAnimationFrame(p);
  };
}
const sv = jh, dv = Bh, lv = Oh, cv = Lh, uv = $h, Es = Ih, fv = Dh, mv = (t, e, r) => {
  const n = /* @__PURE__ */ new Map(), o = r ?? {}, i = {
    ...av,
    ...o.platform,
    _c: n
  };
  return Rh(t, e, {
    ...o,
    platform: i
  });
};
var pv = typeof document < "u", hv = function() {
}, Qn = pv ? ql : hv;
function ha(t, e) {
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
        if (!ha(t[n], e[n]))
          return !1;
      return !0;
    }
    if (o = Object.keys(t), r = o.length, r !== Object.keys(e).length)
      return !1;
    for (n = r; n-- !== 0; )
      if (!{}.hasOwnProperty.call(e, o[n]))
        return !1;
    for (n = r; n-- !== 0; ) {
      const i = o[n];
      if (!(i === "_owner" && t.$$typeof) && !ha(t[i], e[i]))
        return !1;
    }
    return !0;
  }
  return t !== t && e !== e;
}
function kl(t) {
  return typeof window > "u" ? 1 : (t.ownerDocument.defaultView || window).devicePixelRatio || 1;
}
function Ts(t, e) {
  const r = kl(t);
  return Math.round(e * r) / r;
}
function eo(t) {
  const e = x.useRef(t);
  return Qn(() => {
    e.current = t;
  }), e;
}
function vv(t) {
  t === void 0 && (t = {});
  const {
    placement: e = "bottom",
    strategy: r = "absolute",
    middleware: n = [],
    platform: o,
    elements: {
      reference: i,
      floating: d
    } = {},
    transform: l = !0,
    whileElementsMounted: f,
    open: u
  } = t, [h, b] = x.useState({
    x: 0,
    y: 0,
    strategy: r,
    placement: e,
    middlewareData: {},
    isPositioned: !1
  }), [m, N] = x.useState(n);
  ha(m, n) || N(n);
  const [p, v] = x.useState(null), [w, E] = x.useState(null), $ = x.useCallback((Z) => {
    Z !== S.current && (S.current = Z, v(Z));
  }, []), M = x.useCallback((Z) => {
    Z !== P.current && (P.current = Z, E(Z));
  }, []), j = i || p, _ = d || w, S = x.useRef(null), P = x.useRef(null), D = x.useRef(h), X = f != null, K = eo(f), se = eo(o), B = eo(u), de = x.useCallback(() => {
    if (!S.current || !P.current)
      return;
    const Z = {
      placement: e,
      strategy: r,
      middleware: m
    };
    se.current && (Z.platform = se.current), mv(S.current, P.current, Z).then((fe) => {
      const ne = {
        ...fe,
        // The floating element's position may be recomputed while it's closed
        // but still mounted (such as when transitioning out). To ensure
        // `isPositioned` will be `false` initially on the next open, avoid
        // setting it to `true` when `open === false` (must be specified).
        isPositioned: B.current !== !1
      };
      q.current && !ha(D.current, ne) && (D.current = ne, Bo.flushSync(() => {
        b(ne);
      }));
    });
  }, [m, e, r, se, B]);
  Qn(() => {
    u === !1 && D.current.isPositioned && (D.current.isPositioned = !1, b((Z) => ({
      ...Z,
      isPositioned: !1
    })));
  }, [u]);
  const q = x.useRef(!1);
  Qn(() => (q.current = !0, () => {
    q.current = !1;
  }), []), Qn(() => {
    if (j && (S.current = j), _ && (P.current = _), j && _) {
      if (K.current)
        return K.current(j, _, de);
      de();
    }
  }, [j, _, de, K, X]);
  const L = x.useMemo(() => ({
    reference: S,
    floating: P,
    setReference: $,
    setFloating: M
  }), [$, M]), xe = x.useMemo(() => ({
    reference: j,
    floating: _
  }), [j, _]), oe = x.useMemo(() => {
    const Z = {
      position: r,
      left: 0,
      top: 0
    };
    if (!xe.floating)
      return Z;
    const fe = Ts(xe.floating, h.x), ne = Ts(xe.floating, h.y);
    return l ? {
      ...Z,
      transform: "translate(" + fe + "px, " + ne + "px)",
      ...kl(xe.floating) >= 1.5 && {
        willChange: "transform"
      }
    } : {
      position: r,
      left: fe,
      top: ne
    };
  }, [r, l, xe.floating, h.x, h.y]);
  return x.useMemo(() => ({
    ...h,
    update: de,
    refs: L,
    elements: xe,
    floatingStyles: oe
  }), [h, de, L, xe, oe]);
}
const bv = (t) => {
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
      return n && e(n) ? n.current != null ? Es({
        element: n.current,
        padding: o
      }).fn(r) : {} : n ? Es({
        element: n,
        padding: o
      }).fn(r) : {};
    }
  };
}, gv = (t, e) => {
  const r = sv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, xv = (t, e) => {
  const r = dv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, yv = (t, e) => ({
  fn: fv(t).fn,
  options: [t, e]
}), wv = (t, e) => {
  const r = lv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, kv = (t, e) => {
  const r = cv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, Nv = (t, e) => {
  const r = uv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, Cv = (t, e) => {
  const r = bv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
};
var _v = Object.defineProperty, Sv = (t, e) => _v(t, "name", { value: e, configurable: !0 }), Ev = /* @__PURE__ */ x.forwardRef(
  /* @__PURE__ */ Sv(function(e, r) {
    const { children: n, width: o = 10, height: i = 5, ...d } = e;
    return /* @__PURE__ */ a(
      sr.svg,
      {
        ...d,
        ref: r,
        width: o,
        height: i,
        viewBox: "0 0 30 10",
        preserveAspectRatio: "none",
        children: e.asChild ? n : /* @__PURE__ */ a("polygon", { points: "0,0 30,0 15,10" })
      }
    );
  }, "Arrow")
), Tv = Object.defineProperty, Av = (t, e) => Tv(t, "name", { value: e, configurable: !0 });
function Nl(t) {
  const [e, r] = x.useState(void 0);
  return It(() => {
    if (t) {
      r({ width: t.offsetWidth, height: t.offsetHeight });
      let n = 0;
      const o = new ResizeObserver((i) => {
        if (!Array.isArray(i) || !i.length)
          return;
        const d = i[0];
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
Av(Nl, "useSize");
var Pv = Object.defineProperty, br = (t, e) => Pv(t, "name", { value: e, configurable: !0 }), As = {
  Partial: "partial"
}, Ps = {
  Optimized: "optimized",
  Always: "always"
}, Cl = "Popper", [_l, Sl] = /* @__PURE__ */ ka(Cl), [Rv, El] = _l(Cl), Iv = /* @__PURE__ */ br((t) => {
  const { __scopePopper: e, children: r } = t, [n, o] = x.useState(null), [i, d] = x.useState(void 0);
  return /* @__PURE__ */ a(
    Rv,
    {
      scope: e,
      anchor: n,
      onAnchorChange: o,
      placementState: i,
      setPlacementState: d,
      children: r
    }
  );
}, "Popper"), Ov = "PopperAnchor", $v = /* @__PURE__ */ x.forwardRef(
  /* @__PURE__ */ br(function(e, r) {
    const { __scopePopper: n, virtualRef: o, ...i } = e, d = El(Ov, n), l = x.useRef(null), f = d.onAnchorChange, u = x.useCallback(
      (v) => {
        l.current = v, v && f(v);
      },
      [f]
    ), h = Xt(r, u), b = x.useRef(null);
    x.useEffect(() => {
      if (!o)
        return;
      const v = b.current;
      b.current = o.current, v !== b.current && f(b.current);
    });
    const m = d.placementState && Ba(d.placementState), N = m == null ? void 0 : m[0], p = m == null ? void 0 : m[1];
    return o ? null : /* @__PURE__ */ a(
      sr.div,
      {
        "data-radix-popper-side": N,
        "data-radix-popper-align": p,
        ...i,
        ref: h
      }
    );
  }, "PopperAnchor")
), Tl = "PopperContent", [Mv, jv] = _l(Tl), Bv = /* @__PURE__ */ x.forwardRef(
  /* @__PURE__ */ br(function(e, r) {
    var be, J, Le, Oe, Ve, at, Me;
    const {
      __scopePopper: n,
      side: o = "bottom",
      sideOffset: i = 0,
      align: d = "center",
      alignOffset: l = 0,
      arrowPadding: f = 0,
      avoidCollisions: u = !0,
      collisionBoundary: h = [],
      collisionPadding: b = 0,
      sticky: m = As.Partial,
      hideWhenDetached: N = !1,
      updatePositionStrategy: p = Ps.Optimized,
      onPlaced: v,
      ...w
    } = e, E = El(Tl, n), [$, M] = x.useState(null), j = Xt(r, M), [_, S] = x.useState(null), P = Nl(_), D = (P == null ? void 0 : P.width) ?? 0, X = (P == null ? void 0 : P.height) ?? 0, K = o + (d !== "center" ? "-" + d : ""), se = typeof b == "number" ? b : { top: 0, right: 0, bottom: 0, left: 0, ...b }, B = Array.isArray(h) ? h : [h], de = B.length > 0, q = {
      padding: se,
      boundary: B.filter(Al),
      // with `strategy: 'fixed'`, this is the only way to get it to respect boundaries
      altBoundary: de
    }, { refs: L, floatingStyles: xe, placement: oe, isPositioned: Z, middlewareData: fe } = vv({
      // default to `fixed` strategy so users don't have to pick and we also avoid focus scroll issues
      strategy: "fixed",
      placement: K,
      whileElementsMounted: /* @__PURE__ */ br((...we) => iv(...we, {
        animationFrame: p === Ps.Always
      }), "whileElementsMounted"),
      elements: {
        reference: E.anchor
      },
      middleware: [
        gv({ mainAxis: i + X, alignmentAxis: l }),
        u && xv({
          mainAxis: !0,
          crossAxis: !1,
          // Spread rather than passing `limiter: undefined`, which
          // `exactOptionalPropertyTypes` rejects for Floating UI's optional option.
          ...m === As.Partial ? { limiter: yv() } : {},
          ...q
        }),
        u && wv({ ...q }),
        kv({
          ...q,
          apply: /* @__PURE__ */ br(({ elements: we, rects: T, availableWidth: W, availableHeight: ke }) => {
            const { width: qe, height: Ze } = T.reference, Qe = we.floating.style;
            Qe.setProperty("--radix-popper-available-width", `${W}px`), Qe.setProperty("--radix-popper-available-height", `${ke}px`), Qe.setProperty("--radix-popper-anchor-width", `${qe}px`), Qe.setProperty("--radix-popper-anchor-height", `${Ze}px`);
          }, "apply")
        }),
        _ && Cv({ element: _, padding: f }),
        Fv({ arrowWidth: D, arrowHeight: X }),
        N && // `hide` detects whether the anchor (reference) is clipped, so when
        // no explicit `collisionBoundary` is set we omit `boundary` entirely
        // and fall back to Floating UI's default clipping ancestors (e.g. a
        // scrollable menu). This lets an occluded submenu hide once its anchor
        // scrolls out of view (#3237). The collision/size middlewares
        // deliberately keep the viewport-based default to avoid clamping
        // content rendered inside transformed or overflow-clipping portal
        // containers. The key is omitted rather than set to `undefined`
        // because `exactOptionalPropertyTypes` rejects the explicit value.
        Nv(
          de ? { strategy: "referenceHidden", ...q } : {
            strategy: "referenceHidden",
            padding: q.padding,
            altBoundary: q.altBoundary
          }
        )
      ]
    }), ne = E.setPlacementState;
    It(() => (ne(oe), () => {
      ne(void 0);
    }), [oe, ne]);
    const [We, Re] = Ba(oe), Ie = Hr(v);
    It(() => {
      Z && (Ie == null || Ie());
    }, [Z, Ie]);
    const Ae = (be = fe.arrow) == null ? void 0 : be.x, Ke = (J = fe.arrow) == null ? void 0 : J.y, R = ((Le = fe.arrow) == null ? void 0 : Le.centerOffset) !== 0, [le, ye] = x.useState();
    return It(() => {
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
          zIndex: le,
          "--radix-popper-transform-origin": [
            (Oe = fe.transformOrigin) == null ? void 0 : Oe.x,
            (Ve = fe.transformOrigin) == null ? void 0 : Ve.y
          ].join(" "),
          // hide the content if using the hide middleware and should be hidden
          // set visibility to hidden and disable pointer events so the UI behaves
          // as if the PopperContent isn't there at all
          ...((at = fe.hide) == null ? void 0 : at.referenceHidden) && {
            visibility: "hidden",
            pointerEvents: "none"
          }
        },
        dir: e.dir,
        children: /* @__PURE__ */ a(
          Mv,
          {
            scope: n,
            placedSide: We,
            placedAlign: Re,
            onArrowChange: S,
            arrowX: Ae,
            arrowY: Ke,
            shouldHideArrow: R,
            children: /* @__PURE__ */ a(
              sr.div,
              {
                "data-side": We,
                "data-align": Re,
                ...w,
                ref: j,
                style: {
                  ...w.style,
                  // if the PopperContent hasn't been placed yet (not all
                  // measurements done) we prevent animations so that users'
                  // animations don't kick in too early from the wrong sides.
                  animation: Z ? (Me = w.style) == null ? void 0 : Me.animation : "none"
                }
              }
            )
          }
        )
      }
    );
  }, "PopperContent")
), Dv = "PopperArrow", Lv = {
  top: "bottom",
  right: "left",
  bottom: "top",
  left: "right"
}, zv = /* @__PURE__ */ x.forwardRef(
  /* @__PURE__ */ br(function(e, r) {
    const { __scopePopper: n, ...o } = e, i = jv(Dv, n), d = Lv[i.placedSide];
    return (
      // we have to use an extra wrapper because `ResizeObserver` (used by `useSize`)
      // doesn't report size as we'd expect on SVG elements.
      // it reports their bounding box which is effectively the largest path inside the SVG.
      /* @__PURE__ */ a(
        "span",
        {
          ref: i.onArrowChange,
          style: {
            position: "absolute",
            left: i.arrowX,
            top: i.arrowY,
            [d]: 0,
            transformOrigin: {
              top: "",
              right: "0 0",
              bottom: "center 0",
              left: "100% 0"
            }[i.placedSide],
            transform: {
              top: "translateY(100%)",
              right: "translateY(50%) rotate(90deg) translateX(-50%)",
              bottom: "rotate(180deg)",
              left: "translateY(50%) rotate(-90deg) translateX(50%)"
            }[i.placedSide],
            visibility: i.shouldHideArrow ? "hidden" : void 0
          },
          children: /* @__PURE__ */ a(
            Ev,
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
function Al(t) {
  return t !== null;
}
br(Al, "isNotNull");
var Fv = /* @__PURE__ */ br((t) => ({
  name: "transformOrigin",
  options: t,
  fn(e) {
    var w, E, $;
    const { placement: r, rects: n, middlewareData: o } = e, d = ((w = o.arrow) == null ? void 0 : w.centerOffset) !== 0, l = d ? 0 : t.arrowWidth, f = d ? 0 : t.arrowHeight, [u, h] = Ba(r), b = { start: "0%", center: "50%", end: "100%" }[h], m = (((E = o.arrow) == null ? void 0 : E.x) ?? 0) + l / 2, N = ((($ = o.arrow) == null ? void 0 : $.y) ?? 0) + f / 2;
    let p = "", v = "";
    return u === "bottom" ? (p = d ? b : `${m}px`, v = `${-f}px`) : u === "top" ? (p = d ? b : `${m}px`, v = `${n.floating.height + f}px`) : u === "right" ? (p = `${-f}px`, v = d ? b : `${N}px`) : u === "left" && (p = `${n.floating.width + f}px`, v = d ? b : `${N}px`), { data: { x: p, y: v } };
  }
}), "transformOrigin");
function Ba(t) {
  const [e, r = "center"] = t.split("-");
  return [e, r];
}
br(Ba, "getSideAndAlignFromPlacement");
var Uv = Object.defineProperty, dr = (t, e) => Uv(t, "name", { value: e, configurable: !0 }), ui = "Popover", [Pl, Ob] = /* @__PURE__ */ ka(ui, [
  Sl
]), Da = Sl(), [Vv, fn] = Pl(ui), Hv = /* @__PURE__ */ dr((t) => {
  const {
    __scopePopover: e,
    children: r,
    open: n,
    defaultOpen: o,
    onOpenChange: i,
    modal: d = !1
  } = t, l = Da(e), f = x.useRef(null), [u, h] = x.useState(!1), [b, m] = x.useState(0), [N, p] = x.useState(0), [v, w] = Uo({
    prop: n,
    defaultProp: o ?? !1,
    onChange: i,
    caller: ui
  });
  return /* @__PURE__ */ a(Iv, { ...l, children: /* @__PURE__ */ a(
    Vv,
    {
      scope: e,
      contentId: tn(),
      titleId: tn(),
      descriptionId: tn(),
      titlePresent: b > 0,
      descriptionPresent: N > 0,
      setTitleCount: m,
      setDescriptionCount: p,
      triggerRef: f,
      open: v,
      onOpenChange: w,
      onOpenToggle: x.useCallback(() => w((E) => !E), [w]),
      hasCustomAnchor: u,
      onCustomAnchorAdd: x.useCallback(() => h(!0), []),
      onCustomAnchorRemove: x.useCallback(() => h(!1), []),
      modal: d,
      children: r
    }
  ) });
}, "Popover"), Wv = "PopoverTrigger", qv = /* @__PURE__ */ x.forwardRef(
  /* @__PURE__ */ dr(function(e, r) {
    const { __scopePopover: n, ...o } = e, i = fn(Wv, n), d = Da(n), l = Xt(r, i.triggerRef), f = /* @__PURE__ */ a(
      sr.button,
      {
        type: "button",
        "aria-haspopup": "dialog",
        "aria-expanded": i.open,
        "aria-controls": i.open ? i.contentId : void 0,
        "data-state": fi(i.open),
        ...o,
        ref: l,
        onClick: zt(e.onClick, i.onOpenToggle)
      }
    );
    return i.hasCustomAnchor ? f : /* @__PURE__ */ a($v, { asChild: !0, ...d, children: f });
  }, "PopoverTrigger")
), Rl = "PopoverPortal", [Zv, Gv] = Pl(Rl, {
  forceMount: void 0
}), Xv = /* @__PURE__ */ dr((t) => {
  const { __scopePopover: e, forceMount: r, children: n, container: o } = t, i = fn(Rl, e);
  return /* @__PURE__ */ a(Zv, { scope: e, forceMount: r, children: /* @__PURE__ */ a(On, { present: r || i.open, children: /* @__PURE__ */ a(Bd, { asChild: !0, container: o, children: n }) }) });
}, "PopoverPortal"), Tn = "PopoverContent", Yv = /* @__PURE__ */ x.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ dr(function(e, r) {
    const n = Gv(Tn, e.__scopePopover), { forceMount: o = n.forceMount, ...i } = e, d = fn(Tn, e.__scopePopover);
    return /* @__PURE__ */ a(On, { present: o || d.open, children: d.modal ? /* @__PURE__ */ a(Jv, { ...i, ref: r }) : /* @__PURE__ */ a(Qv, { ...i, ref: r }) });
  }, "PopoverContent")
), Kv = /* @__PURE__ */ Na("PopoverContent.RemoveScroll"), Jv = /* @__PURE__ */ x.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ dr(function(e, r) {
    const n = fn(Tn, e.__scopePopover), o = x.useRef(null), i = Xt(r, o), d = x.useRef(!1), { nodes: l, registry: f } = qo();
    return x.useEffect(() => {
      const u = o.current;
      if (u) {
        const h = u.ownerDocument;
        return Sa(/* @__PURE__ */ new Set([u]), h.body);
      }
    }, []), /* @__PURE__ */ a(
      Xo,
      {
        as: Kv,
        allowPinchZoom: !0,
        shards: x.useMemo(
          () => [o, ...l.map((u) => ({ current: u }))],
          [o, l]
        ),
        children: /* @__PURE__ */ a(
          Il,
          {
            ...e,
            ref: i,
            branchNodes: l,
            branchRegistry: f,
            trapFocus: n.open,
            disableOutsidePointerEvents: !0,
            onCloseAutoFocus: zt(e.onCloseAutoFocus, (u) => {
              var h;
              u.preventDefault(), d.current || (h = n.triggerRef.current) == null || h.focus();
            }),
            onPointerDownOutside: zt(
              e.onPointerDownOutside,
              (u) => {
                const h = u.detail.originalEvent, b = h.button === 0 && h.ctrlKey === !0, m = h.button === 2 || b;
                d.current = m;
              },
              { checkForDefaultPrevented: !1 }
            ),
            onFocusOutside: zt(
              e.onFocusOutside,
              (u) => u.preventDefault(),
              { checkForDefaultPrevented: !1 }
            )
          }
        )
      }
    );
  }, "PopoverContentModal")
), Qv = /* @__PURE__ */ x.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ dr(function(e, r) {
    const n = fn(Tn, e.__scopePopover), o = x.useRef(!1), i = x.useRef(!1);
    return /* @__PURE__ */ a(
      Il,
      {
        ...e,
        ref: r,
        trapFocus: !1,
        disableOutsidePointerEvents: !1,
        onCloseAutoFocus: (d) => {
          var l, f;
          (l = e.onCloseAutoFocus) == null || l.call(e, d), d.defaultPrevented || (o.current || (f = n.triggerRef.current) == null || f.focus(), d.preventDefault()), o.current = !1, i.current = !1;
        },
        onInteractOutside: (d) => {
          var u, h;
          (u = e.onInteractOutside) == null || u.call(e, d), d.defaultPrevented || (o.current = !0, d.detail.originalEvent.type === "pointerdown" && (i.current = !0));
          const l = d.target;
          ((h = n.triggerRef.current) == null ? void 0 : h.contains(l)) && d.preventDefault(), d.detail.originalEvent.type === "focusin" && i.current && d.preventDefault();
        }
      }
    );
  }, "PopoverContentNonModal")
), Il = /* @__PURE__ */ x.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ dr(function(e, r) {
    const {
      __scopePopover: n,
      trapFocus: o,
      onOpenAutoFocus: i,
      onCloseAutoFocus: d,
      disableOutsidePointerEvents: l,
      onEscapeKeyDown: f,
      onPointerDownOutside: u,
      onFocusOutside: h,
      onInteractOutside: b,
      "aria-describedby": m,
      branchNodes: N,
      branchRegistry: p,
      ...v
    } = e, w = fn(Tn, n), E = Da(n), [$, M] = x.useState(null), j = Xt(r, M);
    return Pd($), Ca(), /* @__PURE__ */ a(Wo, { registry: p, children: /* @__PURE__ */ a(
      Td,
      {
        asChild: !0,
        loop: !0,
        trapped: o,
        branches: N,
        onMountAutoFocus: i,
        onUnmountAutoFocus: d,
        children: /* @__PURE__ */ a(
          Cd,
          {
            asChild: !0,
            disableOutsidePointerEvents: l,
            onInteractOutside: b,
            onEscapeKeyDown: f,
            onPointerDownOutside: u,
            onFocusOutside: h,
            onDismiss: () => w.onOpenChange(!1),
            deferPointerDownOutside: !0,
            children: /* @__PURE__ */ a(
              Bv,
              {
                "data-state": fi(w.open),
                role: "dialog",
                id: w.contentId,
                "aria-labelledby": w.titlePresent ? w.titleId : void 0,
                "aria-describedby": w.descriptionPresent ? Ol(m, w.descriptionId) : m,
                ...E,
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
), eb = /* @__PURE__ */ x.forwardRef(
  /* @__PURE__ */ dr(function(e, r) {
    const { __scopePopover: n, ...o } = e, i = Da(n);
    return /* @__PURE__ */ a(zv, { ...i, ...o, ref: r });
  }, "PopoverArrow")
);
function fi(t) {
  return t ? "open" : "closed";
}
dr(fi, "getState");
function Ol(...t) {
  const e = /* @__PURE__ */ new Set();
  for (const r of t)
    if (typeof r == "string")
      for (const n of String(r).trim().split(/\s+/))
        n && e.add(n);
  return e.size > 0 ? Array.from(e).join(" ") : void 0;
}
dr(Ol, "concatAriaDescribedby");
function tb(t) {
  switch (t) {
    case "synced":
      return {
        text: "已同步",
        cls: "bg-[var(--success-bg)] text-[var(--success-fg)] border-[var(--success-border)]",
        icon: /* @__PURE__ */ a(Lr, { className: "w-3.5 h-3.5 text-[var(--success)] shrink-0" })
      };
    case "syncing":
      return {
        text: "同步中",
        cls: "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]",
        icon: /* @__PURE__ */ a(Aa, { className: "w-3.5 h-3.5 text-[var(--tone-sky)] animate-spin shrink-0" })
      };
    case "lagging":
      return {
        text: "存在滞后",
        cls: "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)]",
        icon: /* @__PURE__ */ a(Eo, { className: "w-3.5 h-3.5 text-[var(--warning)] shrink-0" })
      };
    case "stale":
      return {
        text: "较长时间未更新",
        cls: "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)]",
        icon: /* @__PURE__ */ a(Eo, { className: "w-3.5 h-3.5 text-[var(--warning)] shrink-0" })
      };
    case "error":
      return {
        text: "同步异常",
        cls: "bg-[var(--destructive-bg)] text-[var(--destructive-fg)] border-[var(--destructive-border)]",
        icon: /* @__PURE__ */ a(Ra, { className: "w-3.5 h-3.5 text-[var(--destructive)] shrink-0" })
      };
  }
}
function rb({
  syncHealth: t,
  onRefresh: e,
  compact: r = !1
}) {
  const n = t.overallState !== "synced", o = t.overallState === "error";
  return /* @__PURE__ */ s(Hv, { children: [
    /* @__PURE__ */ a(qv, { asChild: !0, children: r && !n ? /* @__PURE__ */ s(
      "button",
      {
        type: "button",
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
    ) : /* @__PURE__ */ s(
      "button",
      {
        type: "button",
        title: `邮箱同步状态：${t.summaryText}`,
        className: `inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium border ${r ? "h-7 max-w-[132px]" : ""} ${o ? "bg-[var(--destructive-bg)] text-[var(--destructive-fg)] border-[var(--destructive-border)] hover:opacity-90" : n ? "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)] hover:opacity-90" : "bg-[var(--muted)] text-[var(--muted-foreground)] border-[var(--border)] hover:bg-[var(--secondary)]"}`,
        "aria-label": "邮箱同步状态",
        children: [
          /* @__PURE__ */ a(
            "span",
            {
              className: "w-2 h-2 rounded-full shrink-0",
              style: {
                backgroundColor: o ? "var(--destructive)" : n ? "var(--warning)" : "var(--working-dot)"
              }
            }
          ),
          /* @__PURE__ */ a("span", { className: "truncate", children: t.summaryText })
        ]
      }
    ) }),
    /* @__PURE__ */ a(Xv, { children: /* @__PURE__ */ s(
      Yv,
      {
        align: "end",
        sideOffset: 8,
        className: "z-50 w-80 rounded-[14px] border border-[var(--border)] bg-[var(--popover)] p-4 shadow-[var(--shadow-popover)] text-[var(--foreground)]",
        children: [
          /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2 mb-3", children: [
            /* @__PURE__ */ s("div", { className: "min-w-0", children: [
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
          /* @__PURE__ */ a("div", { className: "space-y-2", children: t.directories.map((i) => {
            const d = tb(i.state);
            return /* @__PURE__ */ s(
              "div",
              {
                className: "rounded-[10px] border border-[var(--border)] bg-[var(--muted)] p-2.5",
                children: [
                  /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
                    /* @__PURE__ */ a("span", { className: "text-xs font-semibold text-[var(--foreground)] truncate", children: i.label }),
                    /* @__PURE__ */ s(
                      "span",
                      {
                        className: `inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 ${d.cls}`,
                        children: [
                          d.icon,
                          d.text,
                          " · ",
                          i.lastSyncedAt
                        ]
                      }
                    )
                  ] }),
                  /* @__PURE__ */ a("p", { className: "mt-1 text-[11.5px] text-[var(--muted-foreground)] leading-relaxed", children: i.detail })
                ]
              },
              i.directory
            );
          }) }),
          /* @__PURE__ */ a(eb, { className: "fill-[var(--popover)]" })
        ]
      }
    ) })
  ] });
}
const nb = /^(?:local[-_]?user[-_]?|usr[-_]|user[-_]|uid[-_]|acct[-_]|member[-_]|cuid[-_]|tl\d*[-_])/i, ab = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function $l(t, e) {
  const r = (t == null ? void 0 : t.trim()) ?? "";
  if (!r || nb.test(r) || ab.test(r)) return !0;
  const n = e == null ? void 0 : e.trim();
  return !!(n && r.toLowerCase() === n.toLowerCase() && /^[a-z0-9._:@-]+$/i.test(r) && /[\d_-]/.test(r));
}
function xn(t, e) {
  return $l(t, e) ? "本人" : t.trim();
}
function $o(t) {
  var r;
  return ((r = t.split("@")[0]) == null ? void 0 : r.trim()) || t;
}
function ob(t) {
  var n;
  const e = $o(t.mailbox);
  return `${t.name.includes("｜") && ((n = t.name.split("｜").pop()) == null ? void 0 : n.trim()) || t.name.trim()} · ${e}`;
}
function ib(t) {
  return `<!doctype html><html><head><meta charset="utf-8" /><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none';" /></head><body style="margin:0;padding:8px 10px;background:#fcfbf7;font-family:'PingFang SC','Hiragino Sans GB','Noto Sans SC','Microsoft YaHei',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:13.5px;color:#0e2b27;line-height:1.65;">${t.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "").replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, "").replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, "").replace(/<embed\b[^>]*\/?>/gi, "").replace(/<meta\b[^>]*\/?>/gi, "").replace(/<base\b[^>]*\/?>/gi, "").replace(/<\/?form\b[^>]*>/gi, "").replace(
    /<img\b[^>]*>/gi,
    '<span style="display:inline-block;padding:2px 8px;border-radius:6px;background:#eef2ee;color:#425f59;font-size:11px;border:1px solid #d5e0db;">[已默认隐藏外部远程图片]</span>'
  )}</body></html>`;
}
function sb({ message: t }) {
  return t.bodyHtml ? /* @__PURE__ */ s("div", { className: "space-y-2", children: [
    t.hasRemoteImages && /* @__PURE__ */ a("div", { className: "inline-flex items-center gap-1.5 rounded-[8px] bg-[var(--muted)] border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--muted-foreground)]", children: "已默认隐藏外部远程图片，防止发件方追踪阅读记录" }),
    /* @__PURE__ */ a(
      "iframe",
      {
        title: `邮件正文-${t.id}`,
        sandbox: "",
        referrerPolicy: "no-referrer",
        srcDoc: ib(t.bodyHtml),
        className: "w-full min-h-[120px] rounded-[10px] border border-[var(--border)] bg-[#fcfbf7]"
      }
    )
  ] }) : /* @__PURE__ */ a("div", { className: "whitespace-pre-wrap text-[13.5px] text-[var(--foreground)] leading-relaxed", children: t.bodyText });
}
function Rs({ refreshSignal: t = 0 }) {
  var St;
  const {
    adapter: e,
    session: r,
    controlPlaneHealth: n,
    syncHealth: o,
    globalSearch: i,
    openCompose: d,
    composeOpen: l,
    navigateToApp: f,
    navigationParams: u,
    clearNavigationParams: h,
    refreshShellHealth: b,
    resolvedTheme: m,
    hostTokensInherited: N
  } = dn(), p = m ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), v = N ?? !1, w = n.status === "offline", [E, $] = k("inbox"), [M, j] = k(!1), [_, S] = k([]), [P, D] = k([]), [X, K] = k([]), [se, B] = k([]), [de, q] = k([]), [L, xe] = k("all"), [oe, Z] = k([]), [fe, ne] = k(!1), [We, Re] = k(!1), [Ie, Ae] = k(""), [Ke, R] = k(""), [le, ye] = k(null), [be, J] = k(!1), [Le, Oe] = k(null), [Ve, at] = k([]), [Me, we] = k(null), [T, W] = k({}), [ke, qe] = k({}), [Ze, Qe] = k(null), [lt, I] = k(""), [F, G] = k(null), [ce, Ge] = k(!1), ve = zr(null);
  ve.current = Le;
  const Xe = zr(!1), et = (St = u == null ? void 0 : u.confirmedEmailsOnly) != null && St.length ? u.confirmedEmailsOnly : u != null && u.contactEmail ? [u.contactEmail] : void 0, tt = wt(
    async (y) => {
      const [ee, Se, Ue] = await Promise.all([
        e.listMailThreads(),
        e.listDrafts(),
        e.listBots()
      ]);
      S(ee), Z(Se), B(Ue), q(Ue.filter((pt) => pt.status === "active"));
      const He = /* @__PURE__ */ new Map();
      for (const pt of ee)
        for (const At of pt.labels)
          He.has(At.id) || He.set(At.id, At);
      K(Array.from(He.values()));
      let mt = await e.listMailThreads({
        folder: et || E === "drafts" ? void 0 : E,
        search: i,
        confirmedEmailsOnly: et
      });
      const lr = ve.current;
      if (y != null && y.refreshActiveDetail && E !== "drafts" && lr && mt.some((pt) => pt.id === lr)) {
        const pt = await e.getMailThread(lr);
        pt && (mt = mt.map((At) => At.id === pt.id ? pt : At));
      }
      D(mt), Oe((pt) => E === "drafts" || mt.length === 0 ? null : u != null && u.threadId && mt.some((At) => At.id === u.threadId) ? u.threadId : pt && mt.some((At) => At.id === pt) ? pt : mt[0].id);
    },
    [e, E, i, et == null ? void 0 : et.join(","), u == null ? void 0 : u.threadId]
  ), ot = wt(
    async (y) => {
      if (!Xe.current) {
        Xe.current = !0, y.manual && Ge(!0);
        try {
          await tt({ refreshActiveDetail: !0 });
        } catch {
        } finally {
          Xe.current = !1, y.manual && Ge(!1);
        }
      }
    },
    [tt]
  );
  nt(() => {
    tt();
  }, [tt, t]), nt(() => {
    if (w || l) return;
    const y = 25e3, ee = () => typeof document > "u" || document.visibilityState === "visible", Se = () => {
      ee() && ot({ manual: !1 });
    }, Ue = window.setInterval(Se, y), He = () => {
      document.visibilityState === "visible" && Se();
    };
    return document.addEventListener("visibilitychange", He), () => {
      window.clearInterval(Ue), document.removeEventListener("visibilitychange", He);
    };
  }, [w, l, ot]);
  const Ct = wt(
    (y) => {
      var Ue;
      if (y.botId) {
        const He = se.find((mt) => mt.id === y.botId);
        if (He) return He;
      }
      const ee = (Ue = y.messages.find((He) => !!He.senderBotId)) == null ? void 0 : Ue.senderBotId;
      if (ee) {
        const He = se.find((mt) => mt.id === ee);
        if (He) return He;
      }
      const Se = new Set(y.participants.map((He) => He.toLowerCase()));
      return se.find((He) => Se.has(He.mailbox.toLowerCase()));
    },
    [se]
  ), Tt = wt(
    (y) => {
      if (L === "all") return !0;
      if (L === "human")
        return !Ct(y);
      const ee = se.find((Ue) => Ue.id === L), Se = ee == null ? void 0 : ee.mailbox.toLowerCase();
      return y.botId === L || y.messages.some((Ue) => Ue.senderBotId === L) || (Se ? y.participants.some((Ue) => Ue.toLowerCase() === Se) : !1);
    },
    [L, se, Ct]
  ), ct = De(
    () => P.filter(Tt),
    [P, Tt]
  ), Te = De(() => L === "all" ? oe : L === "human" ? oe.filter((y) => y.senderMode !== "bot" && !y.botId) : oe.filter((y) => y.botId === L), [oe, L]), Be = De(() => {
    const y = _.filter(Tt);
    return {
      inbox: y.filter((ee) => ee.folder === "inbox").length,
      pending: y.filter((ee) => ee.pending).length,
      starred: y.filter((ee) => ee.starred).length,
      sent: y.filter((ee) => ee.folder === "sent").length,
      drafts: Te.length,
      archived: y.filter((ee) => ee.folder === "archived").length
    };
  }, [_, Tt, Te.length]), Yt = De(() => {
    const y = $o(r.mailboxAddress);
    return $l(y, r.userId) ? "本人" : y;
  }, [r.mailboxAddress, r.userId]);
  nt(() => {
    E !== "drafts" && Oe((y) => ct.length === 0 ? null : y && ct.some((ee) => ee.id === y) ? y : ct[0].id);
  }, [ct, E]);
  const V = De(
    () => ct.find((y) => y.id === Le) ?? null,
    [ct, Le]
  ), $t = () => {
    ne(!0);
  }, jt = () => {
    var y;
    !V || w || (Ae(((y = de[0]) == null ? void 0 : y.id) ?? ""), R(""), ye(null), Re(!0));
  }, gt = async () => {
    if (!(!V || w || be)) {
      if (!Ie) {
        ye("请选择一个运行中的本企业内部 Bot");
        return;
      }
      J(!0), ye(null);
      try {
        const y = await e.internalForwardToBot({
          sourceThreadId: V.id,
          targetBotId: Ie,
          internalNote: Ke
        });
        Re(!1), G(y.message), await tt(), Oe(y.thread.id);
      } catch (y) {
        ye(y instanceof Error ? y.message : "内部转发失败");
      } finally {
        J(!1);
      }
    }
  }, kt = (y) => {
    at(
      (ee) => ee.includes(y) ? ee.filter((Se) => Se !== y) : [...ee, y]
    );
  }, _t = async (y, ee, Se) => {
    if (Ve.length === 0 || w) return;
    const Ue = [...Ve];
    await e.updateMailThreads(Ue, ee), at([]), await tt(), we({
      message: `已对 ${Ue.length} 封邮件执行“${y}”`,
      undo: async () => {
        await e.updateMailThreads(Ue, Se), we(null), await tt();
      }
    });
  }, A = async (y) => {
    w || (await e.updateMailThreads([y.id], { starred: !y.starred }), await tt());
  }, ue = async (y) => {
    w || (await e.takeoverMailThread(y.id), G("已由你接手该会话，已立即停止该会话的 Bot 排队与自动回复。"), await tt());
  }, he = async (y, ee) => {
    if (w) return;
    const Se = await e.manualReconcileMailAction(y, {
      finding: ee,
      checkedBy: r.name,
      note: lt.trim() || (ee === "confirmed_in_sent" ? "已发箱可见" : "已发箱确认无此邮件")
    });
    Qe(null), I(""), G(Se.message), await tt();
  }, re = (y, ee) => {
    const Se = y.messages[y.messages.length - 1], Ue = Se ? `${Se.senderDisplay} 于 ${Se.timeLabel} 写道：
${Se.bodyText}` : "", He = y.participants.filter(
      (mt) => mt.toLowerCase() !== r.mailboxAddress.toLowerCase()
    );
    d({
      mode: ee,
      threadId: y.id,
      senderMode: "human",
      to: ee === "forward" ? "" : y.fromEmail,
      cc: ee === "reply_all" && He.length > 1 ? He.slice(1).join(", ") : "",
      subject: ee === "forward" ? `Fwd: ${y.subject}` : y.subject.startsWith("Re:") ? y.subject : `Re: ${y.subject}`,
      body: "",
      quotedText: Ue,
      attachments: ee === "forward" ? (Se == null ? void 0 : Se.attachments) || [] : []
    });
  }, rt = De(() => {
    const y = {
      inbox: "收件箱",
      pending: "待我处理",
      starred: "星标邮件",
      sent: "已发送",
      drafts: "草稿箱",
      archived: "已归档"
    };
    if (y[E]) return y[E];
    const ee = X.find((Se) => Se.id === E);
    return ee ? `# ${ee.name}` : "邮件";
  }, [E, X]), Ye = X[0] ?? { id: "tag-pcs", name: "储能变流器询价", color: "#096459" }, ut = (y) => {
    var Se, Ue;
    const ee = [];
    if (((Se = y.pendingSendAction) == null ? void 0 : Se.state) === "in_flight_unknown" && ee.push({
      key: "in_flight",
      label: "正在核对，请勿重发",
      cls: "bg-[var(--warning-bg)] border border-[var(--warning-border)] text-[var(--warning-fg)] font-semibold"
    }), y.highRiskPause && ee.push({
      key: "high_risk",
      label: "已暂停自动回复",
      cls: "bg-[var(--warning-bg)] border border-[var(--warning-border)] text-[var(--warning-fg)] font-medium"
    }), (Ue = y.internalForwardMeta) != null && Ue.isInternalOnly && ee.push({
      key: "internal_fwd",
      label: "内部转发",
      cls: "bg-[var(--info-bg)] border border-[var(--info-border)] text-[var(--info-fg)] font-semibold"
    }), L === "all") {
      const He = Ct(y);
      He && ee.push({
        key: "bot_scope",
        label: `Bot · ${$o(He.mailbox)}`,
        cls: "bg-[var(--violet-bg)] border border-[var(--violet-border)] text-[var(--violet-fg)] font-mono font-semibold"
      });
    }
    return !y.highRiskPause && y.humanTakenOver ? ee.push({
      key: "taken_over",
      label: "已由你接手",
      cls: "bg-[var(--jade-bg)] border border-[var(--jade-border)] text-[var(--jade-fg)] font-medium"
    }) : !y.highRiskPause && !y.humanTakenOver && y.botHandling && ee.push({
      key: "bot_handling",
      label: `${y.botName || "采购助手 Bot"} 跟进中`,
      cls: "bg-[var(--info-bg)] border border-[var(--info-border)] text-[var(--info-fg)] font-medium"
    }), y.labels.length > 0 && ee.push({
      key: `lbl_${y.labels[0].id}`,
      label: y.labels[0].name,
      cls: "bg-[var(--muted)] border border-[var(--border)] text-[var(--muted-foreground)] font-medium"
    }), ee.slice(0, 2);
  };
  return /* @__PURE__ */ s("div", { className: "grid grid-cols-1 md:grid-cols-[300px_1fr] lg:grid-cols-[232px_300px_1fr] xl:grid-cols-[232px_320px_1fr] min-h-0 h-full relative bg-[var(--background)] text-[var(--foreground)]", children: [
    /* @__PURE__ */ s(
      "nav",
      {
        "aria-label": "邮件目录",
        className: `${M ? "fixed inset-y-0 left-0 z-40 w-60 shadow-2xl flex" : "hidden lg:flex"} border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] p-3.5 flex-col overflow-y-auto`,
        children: [
          /* @__PURE__ */ s("div", { className: "flex items-center justify-between lg:hidden mb-2.5 px-1", children: [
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
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => {
                j(!1), d({ mode: "new" });
              },
              className: "mb-3.5 flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[var(--primary)] px-4 text-[13.5px] font-semibold text-[var(--primary-foreground)] shadow-sm hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(ps, { className: "w-4 h-4 shrink-0" }),
                "写邮件"
              ]
            }
          ),
          /* @__PURE__ */ s("div", { className: "mb-3.5 pb-3.5 border-b border-[var(--sidebar-border)] space-y-1.5", children: [
            /* @__PURE__ */ a(
              "label",
              {
                htmlFor: "mail-bot-filter-select",
                className: "block px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]",
                children: "当前邮箱视角"
              }
            ),
            /* @__PURE__ */ s(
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
                  /* @__PURE__ */ s("option", { value: "human", children: [
                    "人类主邮箱 · ",
                    Yt
                  ] }),
                  se.filter((y) => y.status === "active" || y.status === "pending_approval").map((y) => /* @__PURE__ */ a("option", { value: y.id, children: ob(y) }, y.id))
                ]
              }
            )
          ] }),
          /* @__PURE__ */ a("div", { className: "space-y-0.5", children: [
            { id: "inbox", label: "收件箱", count: Be.inbox, icon: gp },
            { id: "pending", label: "待我处理", count: Be.pending, icon: Eo },
            { id: "starred", label: "星标邮件", count: Be.starred, icon: hs },
            { id: "sent", label: "已发送", count: Be.sent, icon: sl },
            { id: "drafts", label: "草稿箱", count: Be.drafts, icon: rp },
            {
              id: "archived",
              label: "已归档",
              count: Be.archived > 0 ? Be.archived : void 0,
              icon: cs
            }
          ].map((y) => {
            const ee = y.icon, Se = E === y.id && !et;
            return /* @__PURE__ */ s(
              "button",
              {
                type: "button",
                "aria-current": Se ? "page" : void 0,
                onClick: () => {
                  h(), $(y.id), at([]), j(!1);
                },
                className: `flex h-9 w-full items-center justify-between gap-2 rounded-[10px] px-2.5 text-[13px] whitespace-nowrap shrink-0 ${Se ? "bg-[var(--sidebar-accent)] font-bold text-[var(--sidebar-accent-foreground)]" : "font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)]"}`,
                children: [
                  /* @__PURE__ */ s("span", { className: "flex items-center gap-2.5 min-w-0", children: [
                    /* @__PURE__ */ a(
                      ee,
                      {
                        className: `w-4 h-4 shrink-0 ${Se ? "text-[var(--sidebar-accent-foreground)]" : "text-[var(--faint-foreground)]"}`
                      }
                    ),
                    /* @__PURE__ */ a("span", { className: "truncate", children: y.label })
                  ] }),
                  typeof y.count == "number" && /* @__PURE__ */ a(
                    "span",
                    {
                      className: `text-[11.5px] font-semibold tabular-nums shrink-0 ${Se ? "text-[var(--sidebar-accent-foreground)]" : "text-[var(--faint-foreground)]"}`,
                      children: y.count
                    }
                  )
                ]
              },
              y.id
            );
          }) }),
          X.length > 0 && /* @__PURE__ */ s("div", { className: "mt-4 pt-3.5 border-t border-[var(--sidebar-border)]", children: [
            /* @__PURE__ */ a("div", { className: "mb-1.5 px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "业务标签" }),
            /* @__PURE__ */ a("div", { className: "space-y-0.5", children: X.map((y) => {
              const ee = E === y.id && !et;
              return /* @__PURE__ */ s(
                "button",
                {
                  type: "button",
                  "aria-current": ee ? "page" : void 0,
                  onClick: () => {
                    h(), $(y.id), j(!1);
                  },
                  className: `flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-[13px] whitespace-nowrap shrink-0 ${ee ? "bg-[var(--sidebar-accent)] font-bold text-[var(--sidebar-accent-foreground)]" : "font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)]"}`,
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
          /* @__PURE__ */ a("div", { className: "mt-auto pt-3.5 border-t border-[var(--sidebar-border)]", children: /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              "data-testid": "mail-templates-btn",
              onClick: () => {
                j(!1), $t();
              },
              className: "flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-[13px] font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Ta, { className: "w-4 h-4 shrink-0 text-[var(--faint-foreground)]" }),
                /* @__PURE__ */ a("span", { className: "truncate", children: "邮件模板" })
              ]
            }
          ) })
        ]
      }
    ),
    /* @__PURE__ */ s("div", { className: "border-r border-[var(--border)] bg-[var(--background)] flex flex-col min-w-0 min-h-0", children: [
      /* @__PURE__ */ s("div", { className: "flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] px-4", children: [
        /* @__PURE__ */ s("div", { className: "flex items-center gap-2 min-w-0", children: [
          /* @__PURE__ */ a(
            "button",
            {
              type: "button",
              "aria-label": "展开邮件目录",
              onClick: () => j((y) => !y),
              className: "lg:hidden rounded-[10px] p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: /* @__PURE__ */ a(Sp, { className: "w-4 h-4 shrink-0" })
            }
          ),
          /* @__PURE__ */ a("span", { className: "text-[13.5px] font-semibold text-[var(--foreground)] truncate", children: et ? "联系人历史往来" : rt })
        ] }),
        /* @__PURE__ */ s("div", { className: "flex items-center gap-1.5 shrink-0", children: [
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              "data-testid": "mail-refresh-btn",
              disabled: w || ce,
              onClick: () => void ot({ manual: !0 }),
              title: "刷新收信",
              className: "inline-flex h-7 items-center gap-1 whitespace-nowrap shrink-0 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2 text-[11px] font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50",
              children: [
                /* @__PURE__ */ a(
                  Aa,
                  {
                    className: `w-3 h-3 text-[var(--muted-foreground)] shrink-0 ${ce ? "animate-spin" : ""}`
                  }
                ),
                ce ? "刷新中" : "刷新收信"
              ]
            }
          ),
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => d({ mode: "new" }),
              className: "lg:hidden inline-flex h-7 items-center gap-1 whitespace-nowrap shrink-0 rounded-[10px] bg-[var(--primary)] px-2 text-[11px] font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)]",
              children: [
                /* @__PURE__ */ a(ps, { className: "w-3 h-3 shrink-0" }),
                "写信"
              ]
            }
          ),
          /* @__PURE__ */ a(
            rb,
            {
              syncHealth: o,
              onRefresh: () => void b(),
              compact: !0
            }
          )
        ] })
      ] }),
      et && /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2 border-b border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2 text-xs text-[var(--info-fg)] shrink-0", children: [
        /* @__PURE__ */ s("span", { className: "truncate", children: [
          "仅按已确认地址筛选：",
          et.join(", ")
        ] }),
        /* @__PURE__ */ s(
          "button",
          {
            type: "button",
            onClick: () => {
              const y = u == null ? void 0 : u.returnToContactId;
              h(), f("contacts", y ? { returnToContactId: y } : void 0);
            },
            className: "inline-flex items-center gap-1 font-semibold text-[var(--link)] hover:underline whitespace-nowrap shrink-0",
            children: [
              /* @__PURE__ */ a(Im, { className: "w-3.5 h-3.5 shrink-0" }),
              "返回联系人"
            ]
          }
        )
      ] }),
      Ve.length > 0 && E !== "drafts" && /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5 border-b border-[var(--border)] bg-[var(--accent)] px-3 py-2 text-xs shrink-0", children: [
        /* @__PURE__ */ s("span", { className: "font-semibold text-[var(--accent-foreground)] mr-1", children: [
          "已选 ",
          Ve.length,
          " 封"
        ] }),
        /* @__PURE__ */ s(
          "button",
          {
            type: "button",
            disabled: w,
            onClick: () => void _t("标为已读", { unread: !1 }, { unread: !0 }),
            className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: [
              /* @__PURE__ */ a(Np, { className: "w-3 h-3 shrink-0" }),
              " 已读"
            ]
          }
        ),
        /* @__PURE__ */ a(
          "button",
          {
            type: "button",
            disabled: w,
            onClick: () => void _t("标为未读", { unread: !0 }, { unread: !1 }),
            className: "rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: "未读"
          }
        ),
        /* @__PURE__ */ s(
          "button",
          {
            type: "button",
            disabled: w,
            onClick: () => void _t("归档", { folder: "archived" }, { folder: "inbox" }),
            className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: [
              /* @__PURE__ */ a(cs, { className: "w-3 h-3 shrink-0" }),
              " 归档"
            ]
          }
        ),
        /* @__PURE__ */ s(
          "button",
          {
            type: "button",
            disabled: w,
            onClick: () => void _t("添加标签", { addLabel: Ye }, {}),
            className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: [
              /* @__PURE__ */ a(ah, { className: "w-3 h-3 shrink-0" }),
              " 标签"
            ]
          }
        )
      ] }),
      Me && /* @__PURE__ */ s("div", { className: "flex items-center justify-between bg-[var(--foreground)] px-3.5 py-2 text-xs text-[var(--background)] shrink-0", children: [
        /* @__PURE__ */ a("span", { className: "truncate", children: Me.message }),
        /* @__PURE__ */ a(
          "button",
          {
            type: "button",
            onClick: () => void Me.undo(),
            className: "font-semibold text-[var(--background)] underline hover:opacity-90 whitespace-nowrap shrink-0 ml-2",
            children: "撤销"
          }
        )
      ] }),
      E === "drafts" ? /* @__PURE__ */ a("div", { className: "divide-y divide-[var(--border)] overflow-y-auto flex-1 min-h-0", children: Te.length === 0 ? /* @__PURE__ */ a("div", { className: "p-8 text-center text-xs text-[var(--faint-foreground)]", children: "草稿箱为空" }) : Te.map((y) => /* @__PURE__ */ s("div", { className: "p-3.5 hover:bg-[var(--muted)]/60 space-y-2", children: [
        /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
          /* @__PURE__ */ a("span", { className: "text-xs font-bold text-[var(--foreground)] truncate", children: y.to || "（未填收件人）" }),
          /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--faint-foreground)] shrink-0", children: y.updatedAt })
        ] }),
        /* @__PURE__ */ a("div", { className: "text-xs font-semibold text-[var(--foreground)] truncate", children: y.subject || "（无主题）" }),
        /* @__PURE__ */ a("div", { className: "text-xs text-[var(--muted-foreground)] line-clamp-2", children: y.body || "（空白正文）" }),
        /* @__PURE__ */ s("div", { className: "flex items-center justify-between pt-1 gap-2", children: [
          y.botOriginated ? /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--info-bg)] border border-[var(--info-border)] px-2 py-0.5 text-[11px] font-medium text-[var(--info-fg)]", children: "由助手起草，等你确认" }) : y.perVendorOverrides && Object.keys(y.perVendorOverrides).length >= 2 ? /* @__PURE__ */ s("span", { className: "rounded-full bg-[var(--jade-bg)] border border-[var(--jade-border)] px-2 py-0.5 text-[11px] font-medium text-[var(--jade-fg)]", children: [
            "分家独立草稿（",
            Object.keys(y.perVendorOverrides).length,
            " 封）"
          ] }) : /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--faint-foreground)]", children: "本人草稿" }),
          /* @__PURE__ */ s("div", { className: "flex items-center gap-1.5 shrink-0", children: [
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
                  await e.deleteDraft(y.id), await tt();
                },
                className: "rounded-[10px] p-1 text-[var(--faint-foreground)] hover:bg-[var(--destructive-bg)] hover:text-[var(--destructive)] whitespace-nowrap shrink-0",
                children: /* @__PURE__ */ a(Ro, { className: "w-3.5 h-3.5 shrink-0" })
              }
            )
          ] })
        ] })
      ] }, y.id)) }) : /* @__PURE__ */ a("div", { className: "divide-y divide-[var(--border)] overflow-y-auto flex-1 min-h-0", children: ct.length === 0 ? /* @__PURE__ */ a("div", { className: "p-8 text-center text-xs text-[var(--faint-foreground)]", children: "当前分类或搜索条件下暂无邮件" }) : ct.map((y) => {
        const ee = y.id === Le, Se = ut(y);
        return /* @__PURE__ */ s(
          "div",
          {
            className: `flex items-start gap-2 px-3 py-3 cursor-pointer ${ee ? "bg-[var(--accent)] border-l-[3px] border-l-[var(--primary)] pl-[9px]" : "hover:bg-[var(--muted)]/60"}`,
            children: [
              /* @__PURE__ */ a(
                "input",
                {
                  type: "checkbox",
                  "aria-label": `选择邮件 ${y.subject}`,
                  checked: Ve.includes(y.id),
                  onChange: () => kt(y.id),
                  className: "mt-1 shrink-0"
                }
              ),
              /* @__PURE__ */ s(
                "button",
                {
                  type: "button",
                  onClick: () => {
                    Oe(y.id), G(null);
                  },
                  className: "flex-1 min-w-0 text-left",
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2 mb-0.5", children: [
                      /* @__PURE__ */ s(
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
                    Se.length > 0 && /* @__PURE__ */ a("div", { className: "flex flex-wrap gap-1 mt-1.5", children: Se.map((Ue) => /* @__PURE__ */ a(
                      "span",
                      {
                        className: `rounded-full px-2 py-0.5 text-[10px] truncate max-w-[160px] ${Ue.cls}`,
                        children: Ue.label
                      },
                      Ue.key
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
        children: E === "drafts" ? /* @__PURE__ */ a("div", { className: "flex h-full items-center justify-center text-sm text-[var(--faint-foreground)]", children: "请从左侧草稿箱选择一封草稿继续编辑，或点击“写邮件”起草新邮件。" }) : V ? /* @__PURE__ */ s("div", { className: "space-y-4", children: [
          /* @__PURE__ */ s("div", { children: [
            /* @__PURE__ */ s("div", { className: "flex items-start justify-between gap-2", children: [
              /* @__PURE__ */ a("h2", { className: "text-lg font-bold text-[var(--foreground)] leading-snug min-w-0 break-words", children: V.subject }),
              /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  disabled: w,
                  "aria-label": V.starred ? "取消星标" : "星标",
                  title: V.starred ? "取消星标" : "星标",
                  onClick: () => void A(V),
                  className: "inline-flex h-8 w-8 items-center justify-center rounded-[10px] border border-[var(--input)] bg-[var(--card)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                  children: /* @__PURE__ */ a(
                    hs,
                    {
                      className: `w-4 h-4 shrink-0 ${V.starred ? "fill-[var(--tone-gold)] text-[var(--tone-gold)]" : "text-[var(--faint-foreground)]"}`
                    }
                  )
                }
              )
            ] }),
            /* @__PURE__ */ s("div", { className: "mt-2.5 flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border)]", children: [
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                V.labels.map((y) => /* @__PURE__ */ s(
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
                /* @__PURE__ */ s(
                  "span",
                  {
                    className: `inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${uo(V.verificationLevel) ? "bg-[var(--success-bg)] border-[var(--success-border)] text-[var(--success-fg)]" : "bg-[var(--muted)] border-[var(--border)] text-[var(--muted-foreground)]"}`,
                    children: [
                      uo(V.verificationLevel) ? /* @__PURE__ */ a(Pa, { className: "w-3.5 h-3.5 text-[var(--success)] shrink-0" }) : /* @__PURE__ */ a(ll, { className: "w-3.5 h-3.5 text-[var(--faint-foreground)] shrink-0" }),
                      V.verifyLabel
                    ]
                  }
                ),
                V.humanTakenOver && /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-1 rounded-full bg-[var(--success-bg)] border border-[var(--success-border)] px-2.5 py-0.5 text-xs font-semibold text-[var(--success-fg)]", children: [
                  /* @__PURE__ */ a(mh, { className: "w-3.5 h-3.5 shrink-0" }),
                  "已由你接手（Bot 自动回复已立停）"
                ] }),
                !V.humanTakenOver && V.botHandling && /* @__PURE__ */ s("span", { className: "rounded-full bg-[var(--info-bg)] border border-[var(--info-border)] px-2.5 py-0.5 text-xs font-medium text-[var(--info-fg)]", children: [
                  V.botName || "采购助手 Bot",
                  " 协作中",
                  V.botQueuedAutoReplies > 0 ? ` · 待自动处理 ${V.botQueuedAutoReplies} 项` : ""
                ] })
              ] }),
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                !V.humanTakenOver && V.botHandling && /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: w,
                    onClick: () => void ue(V),
                    className: "rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--jade-fg)] hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
                    children: "人工接管"
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => re(V, "reply"),
                    className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(Up, { className: "w-3.5 h-3.5 shrink-0" }),
                      "回复"
                    ]
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => re(V, "reply_all"),
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(zp, { className: "w-3.5 h-3.5 shrink-0" }),
                      "全部回复"
                    ]
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => re(V, "forward"),
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(sp, { className: "w-3.5 h-3.5 shrink-0" }),
                      "转发"
                    ]
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    disabled: w || de.length === 0,
                    onClick: jt,
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-2.5 py-1.5 text-xs font-semibold text-[var(--info-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(sn, { className: "w-3.5 h-3.5 shrink-0" }),
                      "内部转发给 Bot"
                    ]
                  }
                )
              ] })
            ] })
          ] }),
          F && /* @__PURE__ */ a(
            "div",
            {
              role: "status",
              className: "rounded-[14px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2.5 text-xs text-[var(--info-fg)]",
              children: F
            }
          ),
          V.botDraftReady && !V.humanTakenOver && !V.highRiskPause && /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-4 py-3 text-xs text-[var(--jade-fg)]", children: [
            /* @__PURE__ */ s("div", { children: [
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
          V.highRiskPause && /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3.5 text-xs text-[var(--warning-fg)] space-y-2 min-w-0", children: [
            /* @__PURE__ */ s("div", { className: "flex flex-wrap items-start justify-between gap-2 min-w-0", children: [
              /* @__PURE__ */ s("div", { className: "min-w-0 flex-1 break-words leading-relaxed", children: [
                /* @__PURE__ */ a("span", { className: "font-semibold", children: V.highRiskPause.friendlyNotice }),
                /* @__PURE__ */ s("span", { className: "ml-2 opacity-90 break-words", children: [
                  "· 已同步交 ",
                  V.highRiskPause.routedTo.join(" 与 "),
                  " 核认（切换发件人或超时均不自动放行）"
                ] })
              ] }),
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    onClick: () => qe((y) => ({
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
                    onClick: () => re(V, "reply"),
                    className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: "人工拟稿"
                  }
                )
              ] })
            ] }),
            ke[V.id] && /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] px-3 py-2 text-[var(--foreground)]", children: [
              "原话摘录：",
              V.highRiskPause.originalQuote
            ] })
          ] }),
          V.pendingSendAction && /* @__PURE__ */ s(
            "div",
            {
              className: `rounded-[14px] border p-3.5 text-xs space-y-2.5 ${V.pendingSendAction.state === "in_flight_unknown" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : V.pendingSendAction.state === "reconciled_not_sent" ? "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]" : "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success-fg)]"}`,
              children: [
                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                  /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                    /* @__PURE__ */ a("div", { className: "font-bold", children: V.pendingSendAction.state === "in_flight_unknown" ? "正在核对，请勿重发" : V.pendingSendAction.state === "reconciled_not_sent" ? "已核对未发出（旧令牌已作废，须新建审批）" : "已确认服务商已受理" }),
                    /* @__PURE__ */ a("p", { className: "mt-0.5 opacity-90", children: V.pendingSendAction.state === "in_flight_unknown" ? fo : V.pendingSendAction.statusDetail })
                  ] }),
                  V.pendingSendAction.state === "in_flight_unknown" && /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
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
                        disabled: w,
                        onClick: () => Qe(
                          (y) => y === V.pendingSendAction.actionId ? null : V.pendingSendAction.actionId
                        ),
                        className: "rounded-[10px] bg-[var(--primary)] px-3 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                        children: "人工已发箱核验登记"
                      }
                    )
                  ] })
                ] }),
                Ze === V.pendingSendAction.actionId && /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] p-3 space-y-2 text-[var(--foreground)]", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold", children: "受控人工已发箱核验登记（请先登录邮箱服务商已发箱核对）" }),
                  /* @__PURE__ */ a(
                    "input",
                    {
                      type: "text",
                      value: lt,
                      onChange: (y) => I(y.target.value),
                      placeholder: "填写核验备注（例如：16:56 查腾讯企业邮已发箱无此邮件）",
                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                    }
                  ),
                  /* @__PURE__ */ s("div", { className: "flex flex-wrap gap-2", children: [
                    /* @__PURE__ */ s(
                      "button",
                      {
                        type: "button",
                        disabled: w,
                        onClick: () => void he(
                          V.pendingSendAction.actionId,
                          "confirmed_in_sent"
                        ),
                        className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--success-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                        children: [
                          /* @__PURE__ */ a(Lr, { className: "w-3.5 h-3.5 shrink-0" }),
                          "已发箱可见（确认已发）"
                        ]
                      }
                    ),
                    /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        disabled: w,
                        onClick: () => void he(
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
          /* @__PURE__ */ a("div", { className: "space-y-3", children: V.messages.map((y) => /* @__PURE__ */ s(
            "article",
            {
              className: `rounded-[14px] border p-4 shadow-[var(--shadow-card)] ${y.outgoing ? "border-[var(--jade-border)] bg-[var(--dialog)]" : "border-[var(--border)] bg-[var(--card)]"}`,
              children: [
                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-start justify-between gap-2 mb-2.5 min-w-0", children: [
                  /* @__PURE__ */ a("div", { className: "text-[13px] font-bold text-[var(--foreground)] min-w-0 break-words", children: y.senderDisplay }),
                  /* @__PURE__ */ a("div", { className: "text-xs text-[var(--faint-foreground)] shrink-0 whitespace-nowrap tabular-nums", children: y.timeLabel })
                ] }),
                /* @__PURE__ */ a(sb, { message: y }),
                y.attachments.length > 0 && /* @__PURE__ */ a("div", { className: "mt-3 flex flex-wrap gap-2", children: y.attachments.map((ee) => /* @__PURE__ */ s(
                  "span",
                  {
                    className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)]",
                    children: [
                      /* @__PURE__ */ a(ol, { className: "w-3.5 h-3.5 text-[var(--faint-foreground)] shrink-0" }),
                      ee.name,
                      " (",
                      ee.sizeLabel,
                      ")"
                    ]
                  },
                  ee.id
                )) })
              ]
            },
            y.id
          )) }),
          /* @__PURE__ */ s("div", { className: "border-t border-dashed border-[var(--border)] pt-3", children: [
            /* @__PURE__ */ s(
              "button",
              {
                type: "button",
                "aria-expanded": !!T[V.id],
                onClick: () => W((y) => ({
                  ...y,
                  [V.id]: !y[V.id]
                })),
                className: "inline-flex items-center gap-1.5 text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                children: [
                  /* @__PURE__ */ a("span", { children: "发件身份与安全核验详情" }),
                  T[V.id] ? /* @__PURE__ */ a(ai, { className: "w-3.5 h-3.5 shrink-0" }) : /* @__PURE__ */ a(ni, { className: "w-3.5 h-3.5 shrink-0" })
                ]
              }
            ),
            T[V.id] && /* @__PURE__ */ s("div", { className: "mt-2.5 rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 text-xs space-y-3", children: [
              /* @__PURE__ */ s("div", { className: "grid grid-cols-1 md:grid-cols-3 gap-2.5", children: [
                /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "发信时状态" }),
                  /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: V.securityDetails.atSendTime })
                ] }),
                /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "当前状态" }),
                  /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: V.securityDetails.currentStatus })
                ] }),
                /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "覆盖缺口" }),
                  /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: V.securityDetails.coverageGap })
                ] })
              ] }),
              /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "入站域检依据" }),
                /* @__PURE__ */ s("div", { className: "flex flex-wrap gap-2 text-[11px] text-[var(--muted-foreground)] mb-1", children: [
                  /* @__PURE__ */ s("span", { children: [
                    "SPF: ",
                    V.securityDetails.inboundDomainCheck.spf
                  ] }),
                  /* @__PURE__ */ s("span", { children: [
                    "DKIM: ",
                    V.securityDetails.inboundDomainCheck.dkim
                  ] }),
                  /* @__PURE__ */ s("span", { children: [
                    "DMARC: ",
                    V.securityDetails.inboundDomainCheck.dmarc
                  ] }),
                  /* @__PURE__ */ s("span", { children: [
                    "核验状态：",
                    V.verifyLabel
                  ] })
                ] }),
                /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)]", children: V.securityDetails.inboundDomainCheck.summary })
              ] }),
              V.messages.some((y) => y.attachments.length > 0) && /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "附件 SHA-256 完整性指纹" }),
                /* @__PURE__ */ a("div", { className: "space-y-1", children: V.messages.flatMap((y) => y.attachments).map((y) => /* @__PURE__ */ s(
                  "div",
                  {
                    className: "font-mono text-[11px] text-[var(--muted-foreground)] break-all",
                    children: [
                      /* @__PURE__ */ s("span", { className: "font-sans font-medium text-[var(--foreground)]", children: [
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
        ] }) : /* @__PURE__ */ s("div", { className: "flex h-full flex-col items-center justify-center text-center text-[var(--faint-foreground)] py-16", children: [
          /* @__PURE__ */ a("div", { className: "text-sm font-medium text-[var(--muted-foreground)]", children: "当前无可展示的邮件" }),
          /* @__PURE__ */ a("p", { className: "mt-1 text-xs", children: "尝试切换其他目录或更换搜索词。" })
        ] })
      }
    ),
    /* @__PURE__ */ a(
      ul,
      {
        open: fe,
        onOpenChange: ne,
        onSaved: (y) => G(y)
      }
    ),
    /* @__PURE__ */ a(Ht, { open: We, onOpenChange: Re, children: /* @__PURE__ */ a(Wt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": p,
        "data-host-tokens": v ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            qt,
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
              children: /* @__PURE__ */ s(
                Zt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[94vw] max-w-md max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ s(Gt, { className: "inline-flex items-center gap-2 text-sm font-bold text-[var(--foreground)]", children: [
                        /* @__PURE__ */ a(sn, { className: "w-4 h-4 text-[var(--tone-jade)] shrink-0" }),
                        "内部转发给本企业 Bot"
                      ] }),
                      /* @__PURE__ */ a(Pt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭内部转发弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Rt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    /* @__PURE__ */ s("div", { className: "p-5 space-y-3 text-xs", children: [
                      /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2.5 text-[var(--info-fg)] leading-relaxed", children: "纯内部新线程，已自动隔离外部收件人，内置 ≤3 跳防循环保护（绝不向外部供应商泄露内部批注）。" }),
                      le && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
                          children: le
                        }
                      ),
                      /* @__PURE__ */ s("div", { children: [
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
                            onChange: (y) => Ae(y.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                            children: de.map((y) => /* @__PURE__ */ s("option", { value: y.id, children: [
                              y.name,
                              "（",
                              y.mailbox,
                              "）"
                            ] }, y.id))
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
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
                            value: Ke,
                            onChange: (y) => R(y.target.value),
                            placeholder: "例如：请核对报价单中的 24 个月质保条款与交付周期，整理内部对比摘要。",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] leading-relaxed focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("div", { className: "flex justify-end gap-2 pt-2", children: [
                        /* @__PURE__ */ a(Pt, { asChild: !0, children: /* @__PURE__ */ a(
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
                            disabled: w || be,
                            onClick: () => void gt(),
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
function db() {
  return new Date(Date.now() + 288e5).toISOString().slice(0, 10);
}
function lb(t) {
  const e = /* @__PURE__ */ new Date(`${t}T00:00:00Z`);
  if (Number.isNaN(e.getTime())) return t;
  const r = e.getUTCDay(), n = r === 0 ? -6 : 1 - r;
  return e.setUTCDate(e.getUTCDate() + n), e.toISOString().slice(0, 10);
}
function bn(t, e) {
  const r = /* @__PURE__ */ new Date(`${t}T00:00:00Z`);
  return r.setUTCDate(r.getUTCDate() + e), r.toISOString().slice(0, 10);
}
function cb(t) {
  const [e, r] = t.split("-"), n = Number.parseInt(e || "2026", 10), o = Number.parseInt(r || "12", 10), i = new Date(Date.UTC(n, o, 0)).getUTCDate(), d = `${n}-${String(o).padStart(2, "0")}`;
  return Array.from({ length: i }, (l, f) => ({
    date: `${d}-${String(f + 1).padStart(2, "0")}`,
    dayNum: f + 1
  }));
}
const ub = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"], va = [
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
], fb = [
  { label: "10:00", startHour: 9, endHour: 12, defaultStart: "10:00", defaultEnd: "10:45" },
  { label: "14:00", startHour: 12, endHour: 16, defaultStart: "14:00", defaultEnd: "14:45" },
  { label: "16:00", startHour: 16, endHour: 20, defaultStart: "16:00", defaultEnd: "16:45" }
], mb = {
  "NEEDS-ACTION": "待对方应答",
  ACCEPTED: "已接受",
  DECLINED: "已拒绝",
  TENTATIVE: "暂定",
  CANCELLED: "已取消"
};
function pb(t) {
  const e = Number.parseInt(t.split(":")[0] || "10", 10);
  return Number.isNaN(e) ? 10 : e;
}
function Is(t, e) {
  if (Qt(t))
    return "bg-[var(--muted)] border-l-[var(--faint-foreground)] text-[var(--muted-foreground)]";
  if (t.status === "cancelled")
    return "bg-[var(--muted)] border-l-[var(--faint-foreground)] text-[var(--faint-foreground)]";
  if (t.status === "declined")
    return "bg-[var(--destructive-bg)] border-l-[var(--destructive)] text-[var(--destructive-fg)]";
  if (t.ownerType === "bot" || t.layer === "bot") {
    const r = t.ownerBotId ? e.get(t.ownerBotId) ?? 0 : 0;
    return va[r % va.length].pill;
  }
  return "bg-[var(--info-bg)] border-l-[var(--tone-sky)] text-[var(--info-fg)]";
}
function qn(t) {
  return Qt(t) ? "忙碌（私人日历）" : t.title;
}
function Os(t) {
  return Qt(t) ? t.busyStatus === "OOO" ? "对外仅显不可用（外出）" : t.busyStatus === "TENTATIVE" ? "对外仅显不可用（暂定）" : "对外仅显不可用" : t.statusLabel;
}
function hb({ refreshSignal: t = 0 }) {
  const {
    adapter: e,
    controlPlaneHealth: r,
    externalReadOnlyDeadlines: n,
    milestoneSourceDisconnected: o,
    resolvedTheme: i,
    hostTokensInherited: d
  } = dn(), l = i ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), f = d ?? !1, u = r.status === "offline", h = De(() => db(), []), b = De(() => lb(h), [h]), [m, N] = k(null), [p, v] = k([]), [w, E] = k([]), [$, M] = k("week"), [j, _] = k(0), [S, P] = k(b), [D, X] = k(!0), [K, se] = k(!0), [B, de] = k({}), [q, L] = k("ev1"), [xe, oe] = k(null), [Z, fe] = k(!1), [ne, We] = k("create"), [Re, Ie] = k(void 0), [Ae, Ke] = k(""), [R, le] = k(""), [ye, be] = k(h), [J, Le] = k("16:00"), [Oe, Ve] = k("16:45"), [at, Me] = k("GMT+8"), [we, T] = k(""), [W, ke] = k("human"), [qe, Ze] = k(null), [Qe, lt] = k(!1), [I, F] = k(""), [G, ce] = k(null), Ge = De(() => e.mode === "http" ? bn(b, j * 7) : j === 0 ? void 0 : bn(S, j * 7), [e.mode, b, S, j]), ve = De(
    () => Ge ?? (m == null ? void 0 : m.weekStart) ?? b,
    [Ge, m == null ? void 0 : m.weekStart, b]
  ), Xe = De(
    () => ub.map((A, ue) => {
      const he = bn(ve, ue);
      return { date: he, weekday: A, dayNum: he.slice(8, 10) };
    }),
    [ve]
  ), et = De(() => cb(ve), [ve]), tt = De(() => {
    const [A, ue] = ve.split("-");
    return `${A}年 ${Number.parseInt(ue || "1", 10)}月`;
  }, [ve]), ot = De(
    () => new Map(w.map((A, ue) => [A.id, ue])),
    [w]
  ), Ct = wt(async () => {
    try {
      const [A, ue, he] = await Promise.all([
        e.getCalendarWeek(Ge),
        e.listContacts({ group: "all" }),
        e.listBots().catch(() => [])
      ]);
      N(A), j === 0 && A.weekStart && P(A.weekStart);
      const re = ue.filter((Ye) => Ye.group !== "internal_bot");
      v(re);
      const rt = he.filter((Ye) => Ye.status === "active");
      E(rt), de((Ye) => {
        const ut = { ...Ye };
        for (const St of rt)
          St.id in ut || (ut[St.id] = !0);
        return ut;
      }), F(
        (Ye) => {
          var ut;
          return Ye && re.some((St) => St.id === Ye) ? Ye : ((ut = re[0]) == null ? void 0 : ut.id) ?? "";
        }
      ), L(
        (Ye) => {
          var ut;
          return Ye && A.events.some((St) => St.id === Ye) ? Ye : ((ut = A.events[0]) == null ? void 0 : ut.id) ?? null;
        }
      );
    } catch (A) {
      oe({
        tone: "warn",
        text: A instanceof Error ? A.message : "加载日历数据失败，请稍后重试"
      });
    }
  }, [e, Ge, j]);
  nt(() => {
    Ct();
  }, [Ct, t]);
  const Tt = wt(
    async (A) => {
      var ue;
      if (A)
        try {
          const he = p.find((Ye) => Ye.id === A), re = (ue = he == null ? void 0 : he.identifiers.find(
            (Ye) => Ye.status === "primary" && Ye.verifiedByReview
          )) == null ? void 0 : ue.email, rt = await e.getExternalAvailabilityPreview({
            contactId: A,
            inviteeEmail: re,
            weekStart: ve
          });
          ce(rt);
        } catch (he) {
          oe({
            tone: "warn",
            text: he instanceof Error ? he.message : "加载外部忙闲预览失败，请稍后重试"
          });
        }
    },
    [e, p, ve]
  );
  nt(() => {
    Qe && I && Tt(I);
  }, [Qe, I, Tt, m == null ? void 0 : m.privateAuthState]);
  const ct = De(
    () => n ?? (m == null ? void 0 : m.readOnlyDeadlines) ?? [],
    [n, m == null ? void 0 : m.readOnlyDeadlines]
  ), Te = De(() => m ? m.events.filter((A) => Qt(A) ? K : A.ownerType === "bot" || A.layer === "bot" ? A.ownerBotId && A.ownerBotId in B ? B[A.ownerBotId] : Object.values(B).length === 0 || Object.values(B).some(Boolean) : D) : [], [m, D, K, B]), Be = De(
    () => (m == null ? void 0 : m.events.find((A) => A.id === q)) ?? null,
    [m, q]
  ), Yt = De(
    () => mo(R),
    [R]
  ), V = (A = ve, ue = "10:00", he = "10:45") => {
    u || (We("create"), Ie(void 0), Ke(""), le(""), be(A), Le(ue), Ve(he), Me("GMT+8"), T(""), ke("human"), Ze(null), fe(!0));
  }, $t = (A, ue) => {
    u || (We(ue), Ie(A.id), Ke(A.title), le(A.attendeeEmail || ""), be(A.date), Le("16:00"), Ve("16:45"), Me(A.timezone || "GMT+8"), T(""), Ze(null), fe(!0));
  }, jt = async () => {
    if (u) return;
    if (Ze(null), !Ae.trim()) {
      Ze("请填写日程标题");
      return;
    }
    const A = mo(R);
    if (!A.valid) {
      Ze(A.error || "单家隔离邀约每次仅可填写 1 个受邀邮箱");
      return;
    }
    try {
      const ue = ne === "create" && W !== "human", he = await e.validateAndSendCalendarProposal({
        mode: ne,
        eventId: Re,
        title: Ae.trim(),
        attendeeEmail: A.email,
        date: ye,
        startTime: J,
        endTime: Oe,
        timezone: at,
        note: we.trim() || void 0,
        ownerType: ue ? "bot" : "human",
        ownerBotId: ue ? W : void 0,
        externalDeadlines: n
      });
      fe(!1), await Ct(), he.deadlineConflictWarning ? oe({ tone: "warn", text: he.deadlineConflictWarning }) : he.emailNotification ? oe({
        tone: "info",
        text: `已发送单家隔离邮件通知至 ${he.emailNotification.to}：${he.emailNotification.subject}`
      }) : oe({ tone: "info", text: "日程已保存并更新至周/月视图。" });
    } catch (ue) {
      Ze(ue instanceof Error ? ue.message : "保存日程失败");
    }
  }, gt = async (A, ue) => {
    if (!u)
      try {
        const he = await e.validateAndSendCalendarProposal({
          mode: ue,
          eventId: A.id,
          title: A.title,
          attendeeEmail: A.attendeeEmail,
          date: A.date,
          startTime: A.startTime,
          endTime: A.endTime,
          timezone: A.timezone,
          externalDeadlines: n
        });
        await Ct(), oe({
          tone: "info",
          text: he.emailNotification ? `${ue === "decline" ? "已拒绝该时段（未接受）" : "已取消该日程"}，并发送通知至 ${he.emailNotification.to}：${he.emailNotification.timeSummary}` : ue === "decline" ? "已拒绝该时段（未接受）" : "已取消该日程"
        });
      } catch (he) {
        oe({
          tone: "warn",
          text: he instanceof Error ? he.message : "操作未能完成"
        });
      }
  }, kt = $ === "month" ? tt : `${Xe[0].date} – ${Xe[Xe.length - 1].date}`, _t = De(() => {
    const A = bn(ve, -7);
    return Array.from({ length: 14 }, (ue, he) => {
      const re = bn(A, he);
      return { iso: re, dayNum: Number.parseInt(re.slice(8, 10), 10) };
    });
  }, [ve]);
  return /* @__PURE__ */ s("div", { className: "grid grid-cols-1 lg:grid-cols-[232px_1fr] min-h-0 h-full bg-[var(--background)] text-[var(--foreground)]", children: [
    /* @__PURE__ */ s("aside", { className: "border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] p-3.5 flex flex-col gap-4 overflow-y-auto", children: [
      /* @__PURE__ */ s(
        "button",
        {
          type: "button",
          disabled: u,
          onClick: () => V(
            h >= Xe[0].date && h <= Xe[6].date ? h : ve,
            "10:00",
            "10:45"
          ),
          className: "flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[var(--primary)] px-4 text-[13.5px] font-semibold text-[var(--primary-foreground)] shadow-sm hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
          children: [
            /* @__PURE__ */ a(_n, { className: "w-4 h-4 shrink-0" }),
            "新建日程"
          ]
        }
      ),
      /* @__PURE__ */ s("div", { children: [
        /* @__PURE__ */ s("div", { className: "flex items-center justify-between px-1 text-xs font-bold text-[var(--sidebar-foreground)] mb-2", children: [
          /* @__PURE__ */ a("span", { children: tt }),
          /* @__PURE__ */ a("span", { className: "text-[var(--faint-foreground)] font-medium", children: "GMT+8" })
        ] }),
        /* @__PURE__ */ a("div", { className: "grid grid-cols-7 gap-0.5 text-center text-[11px] font-semibold text-[var(--faint-foreground)] mb-1", children: ["一", "二", "三", "四", "五", "六", "日"].map((A) => /* @__PURE__ */ a("span", { children: A }, A)) }),
        /* @__PURE__ */ a("div", { className: "grid grid-cols-7 gap-0.5 text-center text-[11px]", children: _t.map((A) => {
          const ue = A.iso === h, he = A.iso >= Xe[0].date && A.iso <= Xe[Xe.length - 1].date;
          return /* @__PURE__ */ a(
            "span",
            {
              className: `rounded-full py-1 tabular-nums ${ue ? "bg-[var(--primary)] font-bold text-[var(--primary-foreground)]" : he ? "bg-[var(--sidebar-accent)] font-semibold text-[var(--sidebar-accent-foreground)]" : "text-[var(--muted-foreground)]"}`,
              children: A.dayNum
            },
            A.iso
          );
        }) })
      ] }),
      /* @__PURE__ */ s("div", { className: "pt-3.5 border-t border-[var(--sidebar-border)] space-y-2", children: [
        /* @__PURE__ */ a("div", { className: "px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "我的日程" }),
        /* @__PURE__ */ s("div", { className: "space-y-2 px-1 text-xs text-[var(--sidebar-foreground)]", children: [
          /* @__PURE__ */ s("label", { className: "flex items-center gap-2 cursor-pointer", children: [
            /* @__PURE__ */ a(
              "input",
              {
                type: "checkbox",
                checked: D,
                onChange: (A) => X(A.target.checked),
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
          /* @__PURE__ */ s(
            "label",
            {
              className: "flex items-start gap-2 cursor-pointer",
              title: "私人日历仅同步忙闲状态，Bot 仅可见忙闲",
              children: [
                /* @__PURE__ */ a(
                  "input",
                  {
                    type: "checkbox",
                    checked: K,
                    onChange: (A) => se(A.target.checked),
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
                /* @__PURE__ */ s("span", { className: "min-w-0 leading-snug", children: [
                  /* @__PURE__ */ a("span", { className: "block truncate", children: "我的私人日程" }),
                  /* @__PURE__ */ a("span", { className: "block text-[10.5px] text-[var(--faint-foreground)]", children: "Bot 仅可见忙闲" })
                ] })
              ]
            }
          )
        ] })
      ] }),
      /* @__PURE__ */ s("div", { className: "pt-3.5 border-t border-[var(--sidebar-border)] space-y-2", children: [
        /* @__PURE__ */ a("div", { className: "px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "我名下 Bot 的日历" }),
        /* @__PURE__ */ a("p", { className: "px-2.5 text-[11px] text-[var(--faint-foreground)] leading-relaxed", children: "已授权的 Bot 可协作管理日程" }),
        w.length === 0 ? /* @__PURE__ */ a("div", { className: "px-2.5 text-[11px] text-[var(--faint-foreground)]", children: "暂无运行中的 Bot 日历" }) : /* @__PURE__ */ a("div", { className: "space-y-1.5 px-1 text-xs text-[var(--sidebar-foreground)]", children: w.map((A, ue) => {
          const he = va[ue % va.length];
          return /* @__PURE__ */ s("label", { className: "flex items-center gap-2 cursor-pointer min-w-0", children: [
            /* @__PURE__ */ a(
              "input",
              {
                type: "checkbox",
                checked: B[A.id] ?? !0,
                onChange: (re) => de((rt) => ({ ...rt, [A.id]: re.target.checked })),
                className: "shrink-0"
              }
            ),
            /* @__PURE__ */ a(
              "span",
              {
                className: "w-2.5 h-2.5 rounded-full shrink-0",
                style: { backgroundColor: he.dot }
              }
            ),
            /* @__PURE__ */ a("span", { className: "truncate", children: A.name })
          ] }, A.id);
        }) })
      ] })
    ] }),
    /* @__PURE__ */ s("div", { className: "flex flex-col min-w-0 min-h-0 bg-[var(--background)] overflow-y-auto", children: [
      /* @__PURE__ */ s("div", { className: "min-h-12 px-4 py-2 border-b border-[var(--border)] flex flex-wrap items-center justify-between gap-2 shrink-0", children: [
        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
          /* @__PURE__ */ a(
            "button",
            {
              type: "button",
              onClick: () => _(0),
              className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: "今天"
            }
          ),
          /* @__PURE__ */ s("div", { className: "inline-flex items-center rounded-[10px] border border-[var(--input)] bg-[var(--card)] overflow-hidden shrink-0", children: [
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "上一周期",
                onClick: () => _((A) => A - 1),
                className: "p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                children: /* @__PURE__ */ a(Vm, { className: "w-4 h-4 shrink-0" })
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "下一周期",
                onClick: () => _((A) => A + 1),
                className: "p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                children: /* @__PURE__ */ a(Wm, { className: "w-4 h-4 shrink-0" })
              }
            )
          ] }),
          /* @__PURE__ */ a("h2", { className: "text-[13.5px] font-semibold text-[var(--foreground)]", children: kt }),
          /* @__PURE__ */ a("span", { className: "text-xs text-[var(--faint-foreground)]", children: "北京时间 (GMT+8)" }),
          o && /* @__PURE__ */ a("span", { className: "rounded-full border border-[var(--border)] bg-[var(--muted)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted-foreground)]", children: "任务源暂未连通" })
        ] }),
        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
          /* @__PURE__ */ s("div", { className: "inline-flex rounded-[10px] border border-[var(--border)] bg-[var(--muted)] p-0.5 text-xs", children: [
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
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => lt(!0),
              className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--jade-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Ea, { className: "w-3.5 h-3.5 shrink-0" }),
                "查看外部看到的忙闲"
              ]
            }
          )
        ] })
      ] }),
      /* @__PURE__ */ s("div", { className: "p-4 flex flex-col gap-3 flex-1 min-h-0", children: [
        (m == null ? void 0 : m.privateAuthState) === "revoked" && /* @__PURE__ */ s(
          "div",
          {
            role: "status",
            className: "flex items-center gap-2 rounded-[14px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3.5 py-2 text-xs text-[var(--warning-fg)]",
            children: [
              /* @__PURE__ */ a(Ra, { className: "w-4 h-4 text-[var(--warning)] shrink-0" }),
              /* @__PURE__ */ s("span", { children: [
                "私人日历读取授权已撤销：未排程时段当前为 ",
                /* @__PURE__ */ a("strong", { children: "可用性未知" }),
                "，系统绝不会对外推荐为空闲。"
              ] })
            ]
          }
        ),
        xe && /* @__PURE__ */ s(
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
                  children: /* @__PURE__ */ a(Rt, { className: "w-3.5 h-3.5 shrink-0" })
                }
              )
            ]
          }
        ),
        $ === "week" ? /* @__PURE__ */ s("div", { className: "grid grid-cols-[54px_repeat(7,minmax(0,1fr))] rounded-[14px] border border-[var(--border)] bg-[var(--card)] overflow-hidden flex-1", children: [
          /* @__PURE__ */ a("div", { className: "flex items-center justify-center border-b border-r border-[var(--border)] bg-[var(--dialog)] text-[11px] text-[var(--faint-foreground)]", children: "时间" }),
          Xe.map((A) => {
            const ue = ct.find((re) => re.date === A.date), he = A.date === h;
            return /* @__PURE__ */ s(
              "div",
              {
                className: `min-w-0 border-b border-r border-[var(--border)] px-1.5 py-2.5 text-center ${he ? "bg-[var(--primary-soft)]" : "bg-[var(--dialog)]"}`,
                children: [
                  /* @__PURE__ */ s(
                    "div",
                    {
                      className: `text-[11px] truncate ${he ? "font-bold text-[var(--gold-fg)]" : "text-[var(--muted-foreground)]"}`,
                      children: [
                        A.weekday,
                        he ? " · 今天" : ""
                      ]
                    }
                  ),
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: `text-base font-bold tabular-nums ${he ? "text-[var(--gold-fg)]" : "text-[var(--foreground)]"}`,
                      children: A.dayNum
                    }
                  ),
                  ue && /* @__PURE__ */ s(
                    "div",
                    {
                      "data-testid": "readonly-deadline-marker",
                      title: ue.title,
                      className: "mt-1 inline-flex max-w-full flex-col items-center gap-0.5 rounded-[8px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--warning-fg)] overflow-hidden",
                      children: [
                        /* @__PURE__ */ s("span", { className: "inline-flex max-w-full items-center gap-1 truncate", children: [
                          /* @__PURE__ */ a(wp, { className: "w-2.5 h-2.5 shrink-0" }),
                          /* @__PURE__ */ s("span", { className: "truncate", children: [
                            ue.time,
                            " 截标截止"
                          ] })
                        ] }),
                        ue.title && !ue.title.includes("截标截止") && /* @__PURE__ */ a("span", { className: "text-[9.5px] font-normal opacity-90 truncate max-w-full", children: ue.title })
                      ]
                    }
                  )
                ]
              },
              A.date
            );
          }),
          fb.map((A) => /* @__PURE__ */ s("div", { className: "contents", children: [
            /* @__PURE__ */ a("div", { className: "border-b border-r border-[var(--border)] bg-[var(--dialog)]/50 px-2 py-3 text-right text-[11px] text-[var(--faint-foreground)] tabular-nums", children: A.label }),
            Xe.map((ue) => {
              const he = Te.filter((re) => {
                if (re.date !== ue.date) return !1;
                const rt = pb(re.startTime);
                return rt >= A.startHour && rt < A.endHour;
              });
              return /* @__PURE__ */ a(
                "div",
                {
                  role: "button",
                  tabIndex: 0,
                  "aria-label": `空白时段 ${ue.date} ${A.defaultStart}`,
                  onClick: (re) => {
                    re.target === re.currentTarget && !u && V(ue.date, A.defaultStart, A.defaultEnd);
                  },
                  onKeyDown: (re) => {
                    (re.key === "Enter" || re.key === " ") && re.target === re.currentTarget && !u && (re.preventDefault(), V(ue.date, A.defaultStart, A.defaultEnd));
                  },
                  className: "min-w-0 min-h-[96px] border-b border-r border-[var(--border)] p-1.5 hover:bg-[var(--muted)]/60 space-y-1.5 overflow-hidden",
                  children: he.map((re) => {
                    const rt = !Qt(re) && re.status === "cancelled", Ye = `${re.startTime}–${re.endTime} · ${Os(re)}`;
                    return /* @__PURE__ */ s(
                      "button",
                      {
                        type: "button",
                        onClick: (ut) => {
                          ut.stopPropagation(), L(re.id);
                        },
                        className: `block w-full min-w-0 text-left rounded-[8px] border-l-[3px] px-2 py-1.5 text-xs overflow-hidden ${Is(
                          re,
                          ot
                        )} ${q === re.id ? "ring-2 ring-[var(--ring)]" : ""}`,
                        children: [
                          /* @__PURE__ */ s(
                            "div",
                            {
                              title: qn(re),
                              className: `font-bold truncate ${rt ? "line-through" : ""}`,
                              children: [
                                rt ? "[已取消] " : "",
                                qn(re)
                              ]
                            }
                          ),
                          /* @__PURE__ */ a(
                            "div",
                            {
                              title: Ye,
                              className: "text-[10.5px] opacity-85 truncate",
                              children: Ye
                            }
                          )
                        ]
                      },
                      re.id
                    );
                  })
                },
                `${ue.date}-${A.label}`
              );
            })
          ] }, A.label))
        ] }) : /* @__PURE__ */ s("div", { className: "grid grid-cols-7 rounded-[14px] border border-[var(--border)] bg-[var(--card)] overflow-hidden flex-1", children: [
          ["周一", "周二", "周三", "周四", "周五", "周六", "周日"].map((A) => /* @__PURE__ */ a(
            "div",
            {
              className: "border-b border-r border-[var(--border)] bg-[var(--dialog)] py-2 text-center text-xs font-semibold text-[var(--muted-foreground)]",
              children: A
            },
            A
          )),
          et.map((A) => {
            const ue = Te.filter((re) => re.date === A.date), he = ct.find((re) => re.date === A.date);
            return /* @__PURE__ */ s(
              "div",
              {
                className: "min-w-0 min-h-[82px] border-b border-r border-[var(--border)] p-1.5 text-xs space-y-1 overflow-hidden",
                children: [
                  /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-1", children: [
                    /* @__PURE__ */ a("span", { className: "font-semibold text-[var(--foreground)] tabular-nums", children: A.dayNum }),
                    he && /* @__PURE__ */ s("span", { className: "rounded bg-[var(--warning-bg)] px-1 text-[10px] font-semibold text-[var(--warning-fg)] truncate max-w-full", children: [
                      he.time,
                      " 截止"
                    ] })
                  ] }),
                  ue.map((re) => {
                    const rt = !Qt(re) && re.status === "cancelled";
                    return /* @__PURE__ */ s(
                      "button",
                      {
                        type: "button",
                        onClick: () => L(re.id),
                        className: `block w-full truncate rounded px-1.5 py-0.5 text-left text-[11px] border-l-2 ${Is(
                          re,
                          ot
                        )} ${rt ? "line-through" : ""}`,
                        children: [
                          rt ? "[已取消] " : "",
                          re.startTime,
                          " ",
                          qn(re)
                        ]
                      },
                      re.id
                    );
                  })
                ]
              },
              A.date
            );
          })
        ] }),
        Be && /* @__PURE__ */ s(
          "div",
          {
            "data-testid": "calendar-event-detail",
            className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)] flex flex-wrap items-start justify-between gap-4",
            children: [
              /* @__PURE__ */ s("div", { className: "space-y-1 min-w-0 flex-1", children: [
                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
                  /* @__PURE__ */ a(Lm, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                  /* @__PURE__ */ a("span", { className: "text-sm font-bold text-[var(--foreground)]", children: qn(Be) }),
                  /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--muted)] px-2.5 py-0.5 text-xs font-medium text-[var(--muted-foreground)]", children: Os(Be) })
                ] }),
                /* @__PURE__ */ s("div", { className: "text-xs text-[var(--muted-foreground)]", children: [
                  "时间：",
                  Be.date,
                  " ",
                  Be.startTime,
                  "–",
                  Be.endTime,
                  " (",
                  Be.timezone,
                  ")",
                  !Qt(Be) && Be.attendeeEmail ? ` ｜ 受邀方：${Be.attendeeEmail}` : ""
                ] }),
                Qt(Be) ? /* @__PURE__ */ a("p", { className: "text-xs text-[var(--muted-foreground)]", children: "来源：本人私人日历（仅同步忙闲状态，绝不记录或展示具体事项名称，且无外发邮件入口）。" }) : /* @__PURE__ */ s(mr, { children: [
                  /* @__PURE__ */ a("p", { className: "text-xs text-[var(--muted-foreground)]", children: Be.detail }),
                  /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--faint-foreground)]", children: [
                    "邀请应答：",
                    mb[Be.imip_partstat],
                    " ｜ 会期状态：",
                    Be.confirmed_status === "confirmed" ? "已确认" : Be.confirmed_status === "declined" ? "已拒绝" : Be.confirmed_status === "cancelled" ? "已取消" : "待确认"
                  ] }),
                  Be.lastEmailNotification && /* @__PURE__ */ s("div", { className: "mt-1.5 rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-2.5 py-1.5 text-[11.5px] text-[var(--info-fg)]", children: [
                    "已发通知至 ",
                    Be.lastEmailNotification.to,
                    "：",
                    Be.lastEmailNotification.subject,
                    "（",
                    Be.lastEmailNotification.timeSummary,
                    "）"
                  ] })
                ] })
              ] }),
              !Qt(Be) && Be.canSendEmail ? /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => $t(Be, "reschedule"),
                    className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: "改期"
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => $t(Be, "counter"),
                    className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: "另提时段"
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => void gt(Be, "decline"),
                    className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--warning-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: "拒绝"
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => void gt(Be, "cancel"),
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
    /* @__PURE__ */ a(Ht, { open: Z, onOpenChange: fe, children: /* @__PURE__ */ a(Wt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": l,
        "data-host-tokens": f ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            qt,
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
              children: /* @__PURE__ */ s(
                Zt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[92vw] max-w-md max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ a(Gt, { className: "text-sm font-bold text-[var(--foreground)]", children: ne === "create" ? "新建日程" : ne === "reschedule" ? "改期提议（保留原时段）" : "另提可选时段" }),
                      /* @__PURE__ */ a(Pt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭日程窗口",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Rt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    /* @__PURE__ */ s("div", { className: "p-5 space-y-3", children: [
                      ne === "create" && /* @__PURE__ */ s("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "cal-owner",
                            className: "block text-xs font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "归属主体"
                          }
                        ),
                        /* @__PURE__ */ s(
                          "select",
                          {
                            id: "cal-owner",
                            "aria-label": "日程归属主体",
                            value: W,
                            onChange: (A) => ke(A.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                            children: [
                              /* @__PURE__ */ a("option", { value: "human", children: "我自己（人类工作日程）" }),
                              w.map((A) => /* @__PURE__ */ s("option", { value: A.id, children: [
                                "名下 Bot：",
                                A.name,
                                "（",
                                A.mailbox,
                                "）"
                              ] }, A.id))
                            ]
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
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
                            value: Ae,
                            onChange: (A) => Ke(A.target.value),
                            placeholder: "例如：北辰能源 · 技术方案初聊",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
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
                            onChange: (A) => {
                              le(A.target.value), Ze(null);
                            },
                            placeholder: "例如：quote@beichen.example",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        ),
                        !Yt.valid && /* @__PURE__ */ a("div", { role: "alert", className: "mt-1 text-xs text-[var(--destructive)] font-medium", children: Yt.error })
                      ] }),
                      /* @__PURE__ */ s("div", { className: "grid grid-cols-2 gap-2.5", children: [
                        /* @__PURE__ */ s("div", { children: [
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
                              onChange: (A) => be(A.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        /* @__PURE__ */ s("div", { children: [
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
                              value: at,
                              onChange: (A) => Me(A.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                              children: /* @__PURE__ */ a("option", { value: "GMT+8", children: "北京时间 (GMT+8)" })
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ s("div", { className: "grid grid-cols-2 gap-2.5", children: [
                        /* @__PURE__ */ s("div", { children: [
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
                              value: J,
                              onChange: (A) => Le(A.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        /* @__PURE__ */ s("div", { children: [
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
                              value: Oe,
                              onChange: (A) => Ve(A.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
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
                            onChange: (A) => T(A.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      qe && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-xs text-[var(--destructive-fg)]",
                          children: qe
                        }
                      ),
                      /* @__PURE__ */ s("div", { className: "flex justify-end gap-2 pt-2", children: [
                        /* @__PURE__ */ a(Pt, { asChild: !0, children: /* @__PURE__ */ a(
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
                            disabled: u || !Yt.valid,
                            onClick: () => void jt(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
                            children: ne === "create" ? "创建并发送邀请" : "提交新时段并通知"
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
    /* @__PURE__ */ a(Ht, { open: Qe, onOpenChange: lt, children: /* @__PURE__ */ a(Wt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": l,
        "data-host-tokens": f ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            qt,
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
              children: /* @__PURE__ */ s(
                Zt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[92vw] max-w-lg max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ a(Gt, { className: "text-sm font-bold text-[var(--foreground)]", children: "外部受邀人看到的忙闲视图（按受邀人隔离预览）" }),
                      /* @__PURE__ */ a(Pt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭忙闲预览",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Rt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    /* @__PURE__ */ s("div", { className: "p-5 space-y-3.5", children: [
                      /* @__PURE__ */ s("div", { children: [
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
                            onChange: (A) => F(A.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                            children: p.map((A) => {
                              var he;
                              const ue = A.identifiers.find(
                                (re) => re.status === "primary" && re.verifiedByReview
                              );
                              return /* @__PURE__ */ s("option", { value: A.id, children: [
                                A.name,
                                " · ",
                                (ue == null ? void 0 : ue.email) || ((he = A.identifiers[0]) == null ? void 0 : he.email)
                              ] }, A.id);
                            })
                          }
                        )
                      ] }),
                      G && /* @__PURE__ */ s("div", { "data-testid": "external-preview-output", className: "space-y-3", children: [
                        /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2.5 text-xs text-[var(--info-fg)]", children: G.privacySummary }),
                        /* @__PURE__ */ a("div", { className: "space-y-2", children: G.slots.map((A) => /* @__PURE__ */ s(
                          "div",
                          {
                            className: "flex items-center justify-between gap-2 rounded-[10px] border border-[var(--border)] bg-[var(--background)] px-3.5 py-2.5 text-xs",
                            children: [
                              /* @__PURE__ */ s("span", { className: "font-medium text-[var(--foreground)]", children: [
                                A.dayLabel,
                                " ",
                                A.startTime,
                                "–",
                                A.endTime
                              ] }),
                              /* @__PURE__ */ a(
                                "span",
                                {
                                  className: `rounded-full px-2.5 py-0.5 font-semibold shrink-0 ${A.availability === "available" ? "bg-[var(--success-bg)] text-[var(--success-fg)]" : A.availability === "proposed" ? "bg-[var(--info-bg)] text-[var(--info-fg)]" : A.availability === "unknown" ? "bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "bg-[var(--muted)] text-[var(--muted-foreground)]"}`,
                                  children: A.displayText
                                }
                              )
                            ]
                          },
                          `${A.date}-${A.startTime}`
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
function vb(t) {
  switch (t) {
    case "internal_bot":
      return {
        label: "内部 Bot",
        icon: /* @__PURE__ */ a(sn, { className: "w-3.5 h-3.5 text-[var(--jade-fg)] shrink-0" }),
        cls: "bg-[var(--jade-bg)] border-[var(--jade-border)] text-[var(--jade-fg)]"
      };
    case "external_bot":
      return {
        label: "外部 Bot",
        icon: /* @__PURE__ */ a(sn, { className: "w-3.5 h-3.5 text-[var(--tone-sky)] shrink-0" }),
        cls: "bg-[var(--info-bg)] border-[var(--info-border)] text-[var(--info-fg)]"
      };
    case "organization":
      return {
        label: "企业邮箱",
        icon: /* @__PURE__ */ a(ti, { className: "w-3.5 h-3.5 text-[var(--muted-foreground)] shrink-0" }),
        cls: "bg-[var(--muted)] border-[var(--border)] text-[var(--muted-foreground)]"
      };
    case "person":
      return {
        label: "个人",
        icon: /* @__PURE__ */ a(hh, { className: "w-3.5 h-3.5 text-[var(--muted-foreground)] shrink-0" }),
        cls: "bg-[var(--muted)] border-[var(--border)] text-[var(--muted-foreground)]"
      };
  }
}
function $s({ refreshSignal: t = 0 }) {
  const {
    adapter: e,
    controlPlaneHealth: r,
    globalSearch: n,
    setGlobalSearch: o,
    openCompose: i,
    navigateToApp: d,
    navigationParams: l,
    clearNavigationParams: f
  } = dn(), u = r.status === "offline", [h, b] = k("all"), [m, N] = k([]), [p, v] = k({ all: 0, vendor: 0, internal_bot: 0, bot: 0 }), [w, E] = k(null), [$, M] = k(!1), [j, _] = k(!1), [S, P] = k(""), [D, X] = k("2026-12-18"), [K, se] = k(""), [B, de] = k(null), q = wt(async () => {
    const [R, le] = await Promise.all([
      e.listContacts({ group: "all" }),
      e.listContacts({ group: h, search: n })
    ]);
    v({
      all: R.length,
      vendor: R.filter((ye) => ye.group === "vendor").length,
      internal_bot: R.filter((ye) => ye.group === "internal_bot").length,
      bot: R.filter((ye) => ye.group === "bot").length
    }), N(le), E((ye) => le.length === 0 ? null : l != null && l.returnToContactId && le.some((be) => be.id === l.returnToContactId) ? l.returnToContactId : ye && le.some((be) => be.id === ye) ? ye : le[0].id);
  }, [e, h, n, l == null ? void 0 : l.returnToContactId]);
  nt(() => {
    q();
  }, [q, t]);
  const L = De(
    () => m.find((R) => R.id === w) ?? null,
    [m, w]
  ), xe = De(() => L ? L.identifiers.find((R) => R.status === "primary" && R.verifiedByReview) ?? L.identifiers.find((R) => R.verifiedByReview) ?? null : null, [L]), oe = De(
    () => (L == null ? void 0 : L.identifiers.filter((R) => R.verifiedByReview).length) ?? 0,
    [L]
  ), Z = async () => {
    if (!(!L || !S.trim() || u))
      try {
        await e.addContactIdentifier(L.id, {
          email: S.trim(),
          effectiveFrom: D,
          note: K.trim() || void 0
        }), _(!1), P(""), se(""), de("已登记新邮箱（状态：待复核）。未完成复核前，系统不会自动改投至新地址。"), await q();
      } catch (R) {
        de(R instanceof Error ? R.message : "添加失败");
      }
  }, fe = async (R, le) => {
    if (!(!L || u))
      try {
        await e.reviewContactIdentifier(L.id, R, le), de(
          le === "approve_primary" ? "已完成独立复核：新邮箱已设为当前投递地址，原邮箱保留为历史记录。" : "已解除该邮箱关联。"
        ), await q();
      } catch (ye) {
        de(ye instanceof Error ? ye.message : "操作失败");
      }
  }, ne = n.trim(), We = ne.length > 0, Re = p.all === 0 && m.length === 0 && !We, Ie = p.all > 0 && m.length === 0 && !We, Ae = Re || Ie, Ke = {
    all: "全部联系人",
    vendor: "外部联系人",
    internal_bot: "内部 Bot（本企业）",
    bot: "外部 Bot"
  };
  return /* @__PURE__ */ s(
    "div",
    {
      className: `grid grid-cols-1 ${Ae ? "lg:grid-cols-[232px_1fr]" : "lg:grid-cols-[232px_1fr_360px]"} min-h-0 h-full bg-[var(--background)] text-[var(--foreground)]`,
      children: [
        /* @__PURE__ */ s(
          "nav",
          {
            "aria-label": "联系人分组",
            className: "border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] p-3.5 flex flex-col overflow-y-auto",
            children: [
              /* @__PURE__ */ a("div", { className: "mb-1.5 px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "通讯录分组" }),
              /* @__PURE__ */ a("div", { className: "space-y-0.5", children: [
                { id: "all", label: "全部联系人", count: p.all, icon: Jn },
                { id: "vendor", label: "外部联系人", count: p.vendor, icon: ti },
                {
                  id: "internal_bot",
                  label: "内部 Bot（本企业）",
                  count: p.internal_bot,
                  icon: sn
                },
                { id: "bot", label: "外部 Bot", count: p.bot, icon: lp }
              ].map((R) => {
                const le = R.icon, ye = h === R.id;
                return /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    "aria-current": ye ? "page" : void 0,
                    onClick: () => {
                      f(), b(R.id), de(null);
                    },
                    className: `flex h-9 w-full items-center justify-between gap-2 rounded-[10px] px-2.5 text-[13px] whitespace-nowrap shrink-0 ${ye ? "bg-[var(--sidebar-accent)] font-bold text-[var(--sidebar-accent-foreground)]" : "font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)]"}`,
                    children: [
                      /* @__PURE__ */ s("span", { className: "flex items-center gap-2.5 min-w-0", children: [
                        /* @__PURE__ */ a(
                          le,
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
        /* @__PURE__ */ s(
          "div",
          {
            className: `${Ae ? "" : "border-r border-[var(--border)]"} bg-[var(--background)] flex flex-col min-w-0 min-h-0`,
            children: [
              /* @__PURE__ */ s("div", { className: "flex h-12 shrink-0 items-center justify-between border-b border-[var(--border)] px-4", children: [
                /* @__PURE__ */ a("strong", { className: "text-[13.5px] font-semibold text-[var(--foreground)]", children: "联系人列表" }),
                /* @__PURE__ */ s("span", { className: "text-xs text-[var(--muted-foreground)] tabular-nums", children: [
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
                  children: /* @__PURE__ */ s("div", { className: "w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] px-6 py-8 text-center shadow-[var(--shadow-card)] space-y-3", children: [
                    /* @__PURE__ */ a("div", { className: "mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full bg-[var(--muted)] text-[var(--muted-foreground)]", children: /* @__PURE__ */ a(Jn, { className: "w-5 h-5" }) }),
                    /* @__PURE__ */ s("div", { className: "space-y-1.5", children: [
                      /* @__PURE__ */ a("div", { className: "text-sm font-semibold text-[var(--foreground)]", children: "暂无联系人" }),
                      /* @__PURE__ */ a("p", { className: "text-xs leading-relaxed text-[var(--muted-foreground)]", children: "收发外部往来邮件，或开通对外企业邮箱的协作 Bot 将自动汇入此处。" })
                    ] }),
                    /* @__PURE__ */ a("div", { className: "pt-1", children: /* @__PURE__ */ s(
                      "button",
                      {
                        type: "button",
                        onClick: () => i({ mode: "new", senderMode: "human" }),
                        className: "inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-3.5 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                        children: [
                          /* @__PURE__ */ a(ua, { className: "w-3.5 h-3.5 shrink-0" }),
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
                  children: /* @__PURE__ */ s("div", { className: "w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] px-6 py-8 text-center shadow-[var(--shadow-card)] space-y-3", children: [
                    /* @__PURE__ */ a("div", { className: "mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full bg-[var(--muted)] text-[var(--muted-foreground)]", children: /* @__PURE__ */ a(Jn, { className: "w-5 h-5" }) }),
                    /* @__PURE__ */ s("div", { className: "space-y-1.5", children: [
                      /* @__PURE__ */ s("div", { className: "text-sm font-semibold text-[var(--foreground)]", children: [
                        "「",
                        Ke[h],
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
              ) : /* @__PURE__ */ s(
                "div",
                {
                  "data-testid": "contacts-search-empty-state",
                  className: "flex flex-1 flex-col items-center justify-center p-8 text-center space-y-3",
                  children: [
                    /* @__PURE__ */ s("div", { className: "space-y-1", children: [
                      /* @__PURE__ */ a("div", { className: "text-sm font-semibold text-[var(--foreground)]", children: "未找到匹配的联系人" }),
                      /* @__PURE__ */ s("p", { className: "text-xs text-[var(--muted-foreground)]", children: [
                        "搜索词「",
                        ne,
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
                const le = R.id === w, ye = R.identifiers.find((Le) => Le.status === "primary" && Le.verifiedByReview) ?? R.identifiers.find((Le) => Le.verifiedByReview), be = R.identifiers.some((Le) => Le.status === "pending_review"), J = vb(R.kind);
                return /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    "aria-label": `${R.name}（${R.org}）`,
                    onClick: () => {
                      E(R.id), M(!1), _(!1), de(null);
                    },
                    className: `flex w-full items-center justify-between gap-3 px-4 py-3 text-left ${le ? "bg-[var(--accent)] border-l-[3px] border-l-[var(--primary)] pl-[13px]" : "bg-transparent hover:bg-[var(--muted)]/60"}`,
                    children: [
                      /* @__PURE__ */ s("div", { className: "flex items-center gap-3 min-w-0", children: [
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
                        /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                          /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                            /* @__PURE__ */ a("span", { className: "text-[13.5px] font-bold text-[var(--foreground)] truncate", children: R.name }),
                            /* @__PURE__ */ s(
                              "span",
                              {
                                className: `inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap shrink-0 ${J.cls}`,
                                children: [
                                  J.icon,
                                  J.label
                                ]
                              }
                            ),
                            R.sameNamePeerIds && R.sameNamePeerIds.length > 0 && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--warning-bg)] border border-[var(--warning-border)] px-2 py-0.5 text-[10px] font-medium text-[var(--warning-fg)] whitespace-nowrap shrink-0", children: "同名独立主体" })
                          ] }),
                          /* @__PURE__ */ s("div", { className: "text-xs text-[var(--muted-foreground)] truncate mt-0.5", children: [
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
        !Ae && /* @__PURE__ */ a(
          "div",
          {
            className: "bg-[var(--dialog)] p-5 overflow-y-auto min-h-0",
            "aria-label": "联系人详情",
            children: L ? /* @__PURE__ */ s("div", { className: "space-y-4", children: [
              /* @__PURE__ */ s("div", { className: "flex items-center gap-3", children: [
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
                /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                  /* @__PURE__ */ a("div", { className: "text-base font-bold text-[var(--foreground)] truncate", children: L.name }),
                  /* @__PURE__ */ s("div", { className: "text-xs text-[var(--muted-foreground)] truncate", children: [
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
              /* @__PURE__ */ s("div", { "data-testid": "contact-primary-actions", className: "grid grid-cols-2 gap-2", children: [
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    disabled: !xe,
                    onClick: () => {
                      xe && i({
                        mode: "new",
                        senderMode: "human",
                        to: xe.email,
                        subject: "",
                        body: ""
                      });
                    },
                    className: "inline-flex items-center justify-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(ua, { className: "w-3.5 h-3.5 shrink-0" }),
                      "写邮件"
                    ]
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => {
                      const R = L.identifiers.filter((le) => le.verifiedByReview).map((le) => le.email);
                      d("mail", {
                        confirmedEmailsOnly: R,
                        returnToContactId: L.id
                      });
                    },
                    className: "inline-flex items-center justify-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(mp, { className: "w-3.5 h-3.5 shrink-0" }),
                      "查看往来"
                    ]
                  }
                )
              ] }),
              /* @__PURE__ */ s(
                "div",
                {
                  "data-testid": "contact-email-card",
                  className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-3.5 shadow-[var(--shadow-card)] space-y-2.5",
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
                      /* @__PURE__ */ a(
                        "span",
                        {
                          title: "换址保留历史往来记录，新邮箱须经独立复核后启用",
                          className: "text-xs font-bold text-[var(--foreground)] min-w-0 truncate",
                          children: "邮箱"
                        }
                      ),
                      L.kind !== "internal_bot" && /* @__PURE__ */ s(
                        "button",
                        {
                          type: "button",
                          disabled: u,
                          onClick: () => _((R) => !R),
                          className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-[11.5px] font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                          children: [
                            /* @__PURE__ */ a(_n, { className: "w-3.5 h-3.5 shrink-0" }),
                            "添加邮箱"
                          ]
                        }
                      )
                    ] }),
                    /* @__PURE__ */ a("div", { className: "space-y-2", children: L.identifiers.map((R) => {
                      const le = R.verifiedByReview && oe <= 1;
                      return /* @__PURE__ */ s(
                        "div",
                        {
                          className: `rounded-[10px] border p-2.5 text-xs ${R.status === "pending_review" ? "border-[var(--warning-border)] bg-[var(--warning-bg)]" : R.status === "historical" ? "border-[var(--border)] bg-[var(--muted)]" : "border-[var(--jade-border)] bg-[var(--jade-bg)]"}`,
                          children: [
                            /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
                              /* @__PURE__ */ a("span", { className: "font-mono font-semibold text-[var(--foreground)] break-all", children: R.email }),
                              /* @__PURE__ */ a(
                                "span",
                                {
                                  className: `shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${R.status === "primary" ? "bg-[var(--card)] text-[var(--jade-fg)] border border-[var(--jade-border)]" : R.status === "historical" ? "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--border)]" : "bg-[var(--card)] text-[var(--warning-fg)] border border-[var(--warning-border)]"}`,
                                  children: R.status === "primary" ? "当前投递" : R.status === "historical" ? "历史旧邮箱" : "待复核（不自动改投）"
                                }
                              )
                            ] }),
                            /* @__PURE__ */ s("div", { className: "mt-1 text-[11px] text-[var(--muted-foreground)]", children: [
                              "生效时间：",
                              R.effectiveFrom,
                              R.effectiveUntil ? ` 至 ${R.effectiveUntil}` : " 起"
                            ] }),
                            R.note && /* @__PURE__ */ a("div", { className: "mt-0.5 text-[11px] text-[var(--muted-foreground)]", children: R.note }),
                            /* @__PURE__ */ s("div", { className: "mt-2 flex flex-wrap gap-1.5", children: [
                              R.status === "pending_review" && /* @__PURE__ */ s(
                                "button",
                                {
                                  type: "button",
                                  disabled: u,
                                  onClick: () => void fe(R.id, "approve_primary"),
                                  className: "inline-flex items-center gap-1 rounded-[8px] bg-[var(--primary)] px-2.5 py-1 text-[11px] font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                                  children: [
                                    /* @__PURE__ */ a(ri, { className: "w-3 h-3 shrink-0" }),
                                    "复核通过并启用"
                                  ]
                                }
                              ),
                              !le && /* @__PURE__ */ s(
                                "button",
                                {
                                  type: "button",
                                  disabled: u,
                                  onClick: () => void fe(R.id, "unlink"),
                                  className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                                  children: [
                                    /* @__PURE__ */ a(ch, { className: "w-3 h-3 shrink-0" }),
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
                    j && L.kind !== "internal_bot" && /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] p-3 space-y-2", children: [
                      /* @__PURE__ */ a("div", { className: "text-xs font-semibold text-[var(--info-fg)]", children: "登记新邮箱（待复核，不会立即改投）" }),
                      /* @__PURE__ */ a(
                        "input",
                        {
                          type: "email",
                          "aria-label": "新邮箱地址",
                          value: S,
                          onChange: (R) => P(R.target.value),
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
                          onChange: (R) => X(R.target.value),
                          className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                        }
                      ),
                      /* @__PURE__ */ a(
                        "input",
                        {
                          type: "text",
                          "aria-label": "换址备注",
                          value: K,
                          onChange: (R) => se(R.target.value),
                          placeholder: "备注来源（如：对方在邮件中告知换址）",
                          className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                        }
                      ),
                      /* @__PURE__ */ s("div", { className: "flex justify-end gap-2", children: [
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
              /* @__PURE__ */ s(
                "div",
                {
                  title: "独立复核电话，用于高风险或换址核验",
                  className: "rounded-[14px] border border-[var(--success-border)] bg-[var(--success-bg)] p-3.5 text-xs space-y-1",
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex items-center gap-1.5 font-bold text-[var(--success-fg)]", children: [
                      /* @__PURE__ */ a(Mp, { className: "w-3.5 h-3.5 shrink-0" }),
                      /* @__PURE__ */ a("span", { children: "核验电话" })
                    ] }),
                    L.independentVerificationPhone ? /* @__PURE__ */ s(mr, { children: [
                      /* @__PURE__ */ a("div", { className: "font-mono text-sm font-bold text-[var(--foreground)]", children: L.independentVerificationPhone.number }),
                      /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--success-fg)] opacity-90", children: [
                        "来源：",
                        L.independentVerificationPhone.source
                      ] })
                    ] }) : /* @__PURE__ */ a("div", { className: "text-[var(--muted-foreground)]", children: "尚未登记独立复核渠道（请通过官网总机或合同备案电话核实）" })
                  ]
                }
              ),
              /* @__PURE__ */ s(
                "div",
                {
                  title: "普通来信号码，仅供参考，不可替代独立复核",
                  className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-3.5 shadow-[var(--shadow-card)] text-xs space-y-1",
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex items-center gap-1.5 font-bold text-[var(--foreground)]", children: [
                      /* @__PURE__ */ a(il, { className: "w-3.5 h-3.5 text-[var(--faint-foreground)] shrink-0" }),
                      /* @__PURE__ */ a("span", { children: "联系电话" })
                    ] }),
                    L.regularPhones.length > 0 ? L.regularPhones.map((R) => /* @__PURE__ */ a("div", { className: "text-[var(--muted-foreground)]", children: R }, R)) : /* @__PURE__ */ a("div", { className: "text-[var(--faint-foreground)]", children: "暂无记录" })
                  ]
                }
              ),
              /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-3.5 shadow-[var(--shadow-card)] text-xs space-y-2", children: [
                /* @__PURE__ */ a("div", { className: "text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "身份核验" }),
                /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
                  /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-1.5 font-semibold text-[var(--foreground)] min-w-0", children: [
                    uo(L.verificationLevel) ? /* @__PURE__ */ a(Pa, { className: "w-4 h-4 text-[var(--success)] shrink-0" }) : /* @__PURE__ */ a(ll, { className: "w-4 h-4 text-[var(--faint-foreground)] shrink-0" }),
                    /* @__PURE__ */ a("span", { className: "truncate", title: L.verifyLabel, children: L.verifyLabel })
                  ] }),
                  /* @__PURE__ */ s(
                    "button",
                    {
                      type: "button",
                      onClick: () => M((R) => !R),
                      className: "inline-flex items-center gap-1 text-[var(--link)] font-medium hover:underline whitespace-nowrap shrink-0",
                      children: [
                        "核验依据",
                        $ ? /* @__PURE__ */ a(ai, { className: "w-3.5 h-3.5 shrink-0" }) : /* @__PURE__ */ a(ni, { className: "w-3.5 h-3.5 shrink-0" })
                      ]
                    }
                  )
                ] }),
                $ && /* @__PURE__ */ a("ul", { className: "list-disc pl-4 space-y-1 text-[var(--muted-foreground)] pt-2 border-t border-[var(--border)]", children: L.verifyEvidence.map((R) => /* @__PURE__ */ a("li", { children: R }, R)) }),
                /* @__PURE__ */ s("div", { className: "pt-1 text-[var(--muted-foreground)]", children: [
                  "备注：",
                  L.note
                ] })
              ] })
            ] }) : /* @__PURE__ */ s("div", { className: "flex h-full flex-col items-center justify-center text-center text-[var(--faint-foreground)] py-16", children: [
              /* @__PURE__ */ a("div", { className: "text-sm font-medium text-[var(--muted-foreground)]", children: "未选中联系人" }),
              /* @__PURE__ */ a("p", { className: "mt-1 text-xs", children: We ? "当前搜索条件下暂无匹配联系人，请调整或清除搜索词。" : "请选择左侧联系人查看详情。" })
            ] })
          }
        )
      ]
    }
  );
}
const bb = 512 * 1024, Ms = 1080, js = 648, gb = {
  org: "企业名称",
  name: "姓名",
  title: "职位",
  mailbox: "邮箱",
  phone: "电话",
  website: "官网",
  boundary: "说明",
  badge: "标识",
  custom: "自定义"
}, Bs = {
  left: "左对齐",
  center: "居中对齐",
  right: "右对齐"
};
function Ml(t) {
  if (!t || !t.trim()) return !1;
  const e = t.trim();
  return /^https?:\/\//i.test(e) || /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(e);
}
function jl(t, e) {
  var o, i;
  const n = (((i = (o = t.elements.find((d) => d.kind === "org")) == null ? void 0 : o.text) == null ? void 0 : i.trim()) || (e == null ? void 0 : e.trim()) || "企").replace(/^[\s【\[「『(（]+/, "").trim();
  return Array.from(n)[0] || "企";
}
async function xb(t) {
  const e = document.createElement("canvas");
  e.width = Ms, e.height = js;
  const r = e.getContext("2d");
  if (!r)
    throw new Error("当前浏览器环境不支持 Canvas PNG 导出");
  const n = Ms / t.width, o = js / t.height;
  if (r.scale(n, o), t.backgroundGradientEnd) {
    const d = r.createLinearGradient(0, 0, t.width, t.height);
    d.addColorStop(0, t.backgroundColor), d.addColorStop(1, t.backgroundGradientEnd), r.fillStyle = d;
  } else
    r.fillStyle = t.backgroundColor;
  r.fillRect(0, 0, t.width, t.height), t.preset === "classic_split" && (r.fillStyle = t.accentColor, r.fillRect(0, 0, 290, t.height)), r.fillStyle = t.accentBarColor || t.accentColor, r.fillRect(0, 0, t.width, 10);
  const i = () => {
    const d = Math.min(12, Math.round(t.logoSize * 0.22)), l = t.logoX, f = t.logoY, u = t.logoSize;
    r.fillStyle = t.accentColor, r.beginPath(), r.moveTo(l + d, f), r.lineTo(l + u - d, f), r.quadraticCurveTo(l + u, f, l + u, f + d), r.lineTo(l + u, f + u - d), r.quadraticCurveTo(l + u, f + u, l + u - d, f + u), r.lineTo(l + d, f + u), r.quadraticCurveTo(l, f + u, l, f + u - d), r.lineTo(l, f + d), r.quadraticCurveTo(l, f, l + d, f), r.closePath(), r.fill(), r.fillStyle = "#ffffff", r.font = `700 ${Math.round(u * 0.48)}px "PingFang SC", "Microsoft YaHei", sans-serif`, r.textAlign = "center", r.textBaseline = "middle", r.fillText(jl(t), l + u / 2, f + u / 2 + 1);
  };
  if (Ml(t.logoUrl))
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
      i();
    }
  else
    i();
  if (t.showQrCode) {
    r.fillStyle = "#ffffff", r.fillRect(744, 334, 116, 116), r.strokeStyle = "#cbd5e1", r.lineWidth = 2, r.strokeRect(744, 334, 116, 116), r.fillStyle = "#0f172a";
    const u = 8, h = t.qrTargetUrl || t.complianceFootnote;
    for (let b = 0; b < 13; b += 1)
      for (let m = 0; m < 13; m += 1) {
        const N = b < 3 && m < 3 || b < 3 && m > 9 || b > 9 && m < 3, p = (b * 31 + m * 17 + h.length * 7) % 5 < 2;
        (N || p) && r.fillRect(750 + m * u, 340 + b * u, u - 1, u - 1);
      }
  }
  for (const d of t.elements) {
    if (!d.visible) continue;
    const l = d.fontWeight === "bold" ? "700" : d.fontWeight === "semibold" ? "600" : d.fontWeight === "medium" ? "500" : "400";
    r.font = `${l} ${d.fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif`, r.fillStyle = d.color, r.textAlign = d.align, r.textBaseline = "top", r.fillText(d.text, d.x, d.y, 760);
  }
  return r.fillStyle = t.preset === "tech_dark" || t.preset === "brand_gradient" ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.05)", r.fillRect(0, 488, t.width, 52), r.font = '500 14px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif', r.fillStyle = t.preset === "tech_dark" || t.preset === "brand_gradient" ? "#cbd5e1" : "#475569", r.textAlign = "left", r.textBaseline = "middle", r.fillText(t.complianceFootnote, 56, 514, 790), e.toDataURL("image/png");
}
function Mo({
  active: t = !0,
  targetType: e,
  initialCanvas: r,
  seedInfo: n,
  canSave: o = !0,
  readOnlyNotice: i,
  adapter: d,
  isOffline: l,
  signatureText: f,
  autoAppendSignature: u,
  onSaveCanvas: h,
  onClose: b
}) {
  const m = jo(wa), N = d ?? (m == null ? void 0 : m.adapter), p = l ?? (m == null ? void 0 : m.controlPlaneHealth.status) === "offline", [v, w] = k(
    () => r ? structuredClone(r) : Xn("minimal_white", n)
  ), [E, $] = k(f ?? ""), [M, j] = k(u ?? !0), _ = f !== void 0, [S, P] = k("el_name"), [D, X] = k(!0), [K, se] = k(""), [B, de] = k(!1), [q, L] = k(null), [xe, oe] = k([]), [Z, fe] = k(null), [ne, We] = k(!1), [Re, Ie] = k(null), Ae = zr(null), Ke = zr(null);
  nt(() => {
    var W;
    if (!t) return;
    const T = r ? structuredClone(r) : Xn("minimal_white", n);
    w(T), P(((W = T.elements[0]) == null ? void 0 : W.id) || "el_name"), fe(null), Ie(null), f !== void 0 && $(f), u !== void 0 && j(u);
  }, [t, r, n.displayName, n.orgName, f, u]);
  const R = De(
    () => v.elements.find((T) => T.id === S) ?? v.elements[0] ?? null,
    [v.elements, S]
  ), le = (T) => {
    R && w((W) => ({
      ...W,
      elements: W.elements.map(
        (ke) => ke.id === R.id ? { ...ke, ...T } : ke
      )
    }));
  }, ye = (T) => {
    var ke;
    const W = Xn(T, {
      ...n,
      logoUrl: v.logoUrl
    });
    w(W), P(((ke = W.elements[0]) == null ? void 0 : ke.id) || "el_name"), fe(null);
  }, be = async () => {
    var T;
    if (!(p || B || !N)) {
      if (!K.trim()) {
        Ie("请先用一句话描述希望生成的名片风格或行业气质");
        return;
      }
      Ie(null), de(!0);
      try {
        const W = await N.generateBusinessCardsWithAi({
          prompt: K.trim(),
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
        L(W.engineSource), oe(W.candidates), W.candidates[0] && (w(structuredClone(W.candidates[0].canvas)), P(((T = W.candidates[0].canvas.elements[0]) == null ? void 0 : T.id) || "el_name")), fe(null);
      } catch (W) {
        Ie(W instanceof Error ? W.message : "AI 生成 3 套真名片失败");
      } finally {
        de(!1);
      }
    }
  }, J = (T) => {
    var qe;
    const W = (qe = T.target.files) == null ? void 0 : qe[0];
    if (!W) return;
    if (!/^image\/(png|jpeg|webp)$/.test(W.type)) {
      Ie("Logo 仅支持 PNG、JPEG 或 WebP 格式图片");
      return;
    }
    if (W.size > bb) {
      Ie("Logo 体积不能超过 512KB");
      return;
    }
    const ke = new FileReader();
    ke.onload = () => {
      typeof ke.result == "string" && w((Ze) => ({ ...Ze, logoUrl: ke.result }));
    }, ke.readAsDataURL(W);
  }, Le = (T, W) => {
    var ke, qe;
    T.stopPropagation(), P(W.id), Ke.current = {
      elId: W.id,
      startClientX: T.clientX,
      startClientY: T.clientY,
      origX: W.x,
      origY: W.y
    }, (qe = (ke = T.currentTarget).setPointerCapture) == null || qe.call(ke, T.pointerId);
  }, Oe = (T) => {
    const W = Ke.current, ke = Ae.current;
    if (!W || !ke) return;
    const qe = ke.getBoundingClientRect();
    if (qe.width <= 0 || qe.height <= 0) return;
    const Ze = (T.clientX - W.startClientX) / qe.width * v.width, Qe = (T.clientY - W.startClientY) / qe.height * v.height;
    let lt = Math.max(0, Math.min(v.width - 40, W.origX + Ze)), I = Math.max(0, Math.min(v.height - 60, W.origY + Qe));
    D && (lt = Math.round(lt / 8) * 8, I = Math.round(I / 8) * 8), w((F) => ({
      ...F,
      elements: F.elements.map(
        (G) => G.id === W.elId ? { ...G, x: Math.round(lt), y: Math.round(I) } : G
      )
    }));
  }, Ve = () => {
    Ke.current = null;
  }, at = async (T) => {
    Ie(null);
    try {
      const W = await xb(v);
      if (fe(W), T) {
        const ke = document.createElement("a");
        ke.href = W, ke.download = `${n.displayName || "torchlink-card"}-1080x648.png`, ke.click();
      }
    } catch (W) {
      Ie(W instanceof Error ? W.message : "导出高清 PNG 名片失败");
    }
  }, Me = async () => {
    if (!(p || ne || !o)) {
      We(!0), Ie(null);
      try {
        await h(
          v,
          _ ? { signatureText: E, autoAppendSignature: M } : void 0
        ), b == null || b();
      } catch (T) {
        Ie(T instanceof Error ? T.message : "保存默认名片失败");
      } finally {
        We(!1);
      }
    }
  }, we = v.backgroundGradientEnd ? {
    backgroundImage: `linear-gradient(135deg, ${v.backgroundColor}, ${v.backgroundGradientEnd})`
  } : { backgroundColor: v.backgroundColor };
  return /* @__PURE__ */ s("div", { className: "grid grid-cols-1 lg:grid-cols-[380px_1fr] flex-1 min-h-0 overflow-hidden divide-y lg:divide-y-0 lg:divide-x divide-[var(--border)] bg-[var(--background)] text-[var(--foreground)]", children: [
    /* @__PURE__ */ s("div", { className: "p-4 space-y-3.5 overflow-y-auto min-h-0 text-xs bg-[var(--sidebar)]", children: [
      /* @__PURE__ */ s(
        "div",
        {
          "data-testid": "card-ai-section",
          className: "rounded-xl bg-[var(--dialog)] p-3 space-y-2",
          children: [
            /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
              /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-1.5 font-bold text-[var(--foreground)]", children: [
                /* @__PURE__ */ a(Po, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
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
            /* @__PURE__ */ s("div", { className: "flex gap-1.5", children: [
              /* @__PURE__ */ a(
                "input",
                {
                  type: "text",
                  "aria-label": "AI 名片风格提示词",
                  value: K,
                  onChange: (T) => se(T.target.value),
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
            xe.length > 0 && /* @__PURE__ */ a("div", { className: "grid grid-cols-3 gap-1.5 pt-1", "data-testid": "ai-card-candidates", children: xe.map((T) => /* @__PURE__ */ s(
              "button",
              {
                type: "button",
                onClick: () => {
                  var W;
                  w(structuredClone(T.canvas)), P(((W = T.canvas.elements[0]) == null ? void 0 : W.id) || "el_name"), fe(null);
                },
                className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-2 text-left hover:border-[var(--ring)]",
                children: [
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: "h-8 w-full rounded mb-1 border border-[var(--border)]",
                      style: {
                        background: T.canvas.backgroundGradientEnd ? `linear-gradient(135deg, ${T.canvas.backgroundColor}, ${T.canvas.backgroundGradientEnd})` : T.canvas.backgroundColor
                      }
                    }
                  ),
                  /* @__PURE__ */ a("div", { className: "font-bold text-[11px] text-[var(--foreground)] truncate", children: T.title }),
                  /* @__PURE__ */ a("div", { className: "text-[10px] text-[var(--muted-foreground)] truncate", children: T.styleTag })
                ]
              },
              T.id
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
      /* @__PURE__ */ s("div", { className: "space-y-2", children: [
        /* @__PURE__ */ a("div", { className: "font-bold text-[var(--muted-foreground)]", children: "快速风格预设" }),
        /* @__PURE__ */ a("div", { className: "grid grid-cols-2 gap-1.5", children: [
          { id: "minimal_white", label: "极简白瓷" },
          { id: "tech_dark", label: "深空科技" },
          { id: "brand_gradient", label: "品牌渐变" },
          { id: "classic_split", label: "经典双栏" }
        ].map((T) => /* @__PURE__ */ a(
          "button",
          {
            type: "button",
            onClick: () => ye(T.id),
            className: `rounded-[10px] border px-2.5 py-1.5 font-semibold whitespace-nowrap shrink-0 ${v.preset === T.id ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" : "bg-[var(--card)] text-[var(--foreground)] border-[var(--input)] hover:bg-[var(--muted)]"}`,
            children: T.label
          },
          T.id
        )) }),
        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 pt-1", children: [
          /* @__PURE__ */ s("label", { className: "inline-flex items-center gap-1 cursor-pointer rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0", children: [
            /* @__PURE__ */ a(cl, { className: "w-3 h-3 shrink-0" }),
            "上传 Logo",
            /* @__PURE__ */ a(
              "input",
              {
                type: "file",
                accept: "image/png,image/jpeg,image/webp",
                onChange: J,
                className: "sr-only"
              }
            )
          ] }),
          /* @__PURE__ */ s("label", { className: "inline-flex items-center gap-1.5 text-[var(--foreground)] cursor-pointer", children: [
            /* @__PURE__ */ a(
              "input",
              {
                type: "checkbox",
                checked: v.showQrCode,
                onChange: (T) => w((W) => ({ ...W, showQrCode: T.target.checked })),
                className: "shrink-0"
              }
            ),
            "显示核验二维码"
          ] }),
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => X((T) => !T),
              className: `inline-flex items-center gap-1 rounded-[10px] border px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 ${D ? "border-[var(--jade-border)] bg-[var(--jade-bg)] text-[var(--jade-fg)]" : "border-[var(--input)] bg-[var(--card)] text-[var(--muted-foreground)]"}`,
              children: [
                /* @__PURE__ */ a(up, { className: "w-3 h-3 shrink-0" }),
                "网格对齐"
              ]
            }
          ),
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => ye(v.preset),
              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Hp, { className: "w-3 h-3 shrink-0" }),
                "一键重置排版"
              ]
            }
          )
        ] })
      ] }),
      _ && /* @__PURE__ */ s("div", { className: "rounded-xl bg-[var(--dialog)] p-3 space-y-2", children: [
        /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
          /* @__PURE__ */ a("span", { className: "font-bold text-[var(--foreground)]", children: "对外邮件签名档" }),
          /* @__PURE__ */ s("label", { className: "inline-flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)] cursor-pointer", children: [
            /* @__PURE__ */ a(
              "input",
              {
                type: "checkbox",
                checked: M,
                onChange: (T) => j(T.target.checked)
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
            value: E,
            onChange: (T) => $(T.target.value),
            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
          }
        )
      ] }),
      R && /* @__PURE__ */ s("div", { className: "rounded-xl bg-[var(--dialog)] p-3 space-y-2.5", children: [
        /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
          /* @__PURE__ */ s("span", { className: "font-bold text-[var(--foreground)] truncate", children: [
            "选中图层微调（",
            gb[R.kind],
            "）"
          ] }),
          /* @__PURE__ */ a(
            "button",
            {
              type: "button",
              onClick: () => le({ visible: !R.visible }),
              className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-0.5 text-[11px] text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: R.visible ? /* @__PURE__ */ s(mr, { children: [
                /* @__PURE__ */ a(Ea, { className: "w-3 h-3 shrink-0" }),
                " 显示中"
              ] }) : /* @__PURE__ */ s(mr, { children: [
                /* @__PURE__ */ a(al, { className: "w-3 h-3 shrink-0" }),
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
            onChange: (T) => le({ text: T.target.value }),
            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
          }
        ),
        /* @__PURE__ */ s("div", { className: "grid grid-cols-3 gap-2", children: [
          /* @__PURE__ */ s("label", { className: "block", children: [
            /* @__PURE__ */ a("span", { className: "text-[10.5px] text-[var(--muted-foreground)]", children: "字号" }),
            /* @__PURE__ */ a(
              "input",
              {
                type: "number",
                min: 10,
                max: 64,
                value: R.fontSize,
                onChange: (T) => le({
                  fontSize: Math.max(10, Math.min(64, Number(T.target.value) || 16))
                }),
                className: "w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
              }
            )
          ] }),
          /* @__PURE__ */ s("label", { className: "block", children: [
            /* @__PURE__ */ a("span", { className: "text-[10.5px] text-[var(--muted-foreground)]", children: "颜色" }),
            /* @__PURE__ */ a(
              "input",
              {
                type: "color",
                value: R.color,
                onChange: (T) => le({ color: T.target.value }),
                className: "h-7 w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)]"
              }
            )
          ] }),
          /* @__PURE__ */ s("div", { children: [
            /* @__PURE__ */ a("span", { className: "text-[10.5px] text-[var(--muted-foreground)] block", children: "对齐" }),
            /* @__PURE__ */ a("div", { className: "flex gap-1 mt-0.5", children: ["left", "center", "right"].map((T) => /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": Bs[T],
                title: Bs[T],
                onClick: () => le({ align: T }),
                className: `rounded-[8px] border p-1 whitespace-nowrap shrink-0 ${R.align === T ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" : "bg-[var(--background)] text-[var(--muted-foreground)] border-[var(--input)] hover:bg-[var(--muted)]"}`,
                children: T === "left" ? /* @__PURE__ */ a(_m, { className: "w-3 h-3 shrink-0" }) : T === "center" ? /* @__PURE__ */ a(Nm, { className: "w-3 h-3 shrink-0" }) : /* @__PURE__ */ a(Em, { className: "w-3 h-3 shrink-0" })
              },
              T
            )) })
          ] })
        ] }),
        /* @__PURE__ */ s("div", { className: "flex items-center justify-between text-[11px] text-[var(--muted-foreground)]", children: [
          /* @__PURE__ */ s("span", { className: "tabular-nums", children: [
            "坐标：X=",
            Math.round(R.x),
            ", Y=",
            Math.round(R.y)
          ] }),
          /* @__PURE__ */ s("div", { className: "flex gap-1 shrink-0", children: [
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "向左微调",
                onClick: () => le({ x: Math.max(0, R.x - 8) }),
                className: "rounded border border-[var(--input)] bg-[var(--background)] px-1.5 py-0.5 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                children: "←"
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "向上微调",
                onClick: () => le({ y: Math.max(0, R.y - 8) }),
                className: "rounded border border-[var(--input)] bg-[var(--background)] px-1.5 py-0.5 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                children: "↑"
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "向下微调",
                onClick: () => le({ y: Math.min(480, R.y + 8) }),
                className: "rounded border border-[var(--input)] bg-[var(--background)] px-1.5 py-0.5 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                children: "↓"
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "向右微调",
                onClick: () => le({ x: Math.min(860, R.x + 8) }),
                className: "rounded border border-[var(--input)] bg-[var(--background)] px-1.5 py-0.5 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                children: "→"
              }
            )
          ] })
        ] })
      ] })
    ] }),
    /* @__PURE__ */ s("div", { className: "p-5 bg-[var(--muted)] flex flex-col gap-4 overflow-y-auto min-h-0", children: [
      /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 text-xs", children: [
        /* @__PURE__ */ a("span", { className: "font-bold text-[var(--foreground)]", children: "实时名片画布（90×54mm · 点击选中元素并可直接拖拽微调位置）" }),
        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => void at(!1),
              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(vp, { className: "w-3.5 h-3.5 shrink-0" }),
                "实时图片预览"
              ]
            }
          ),
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => void at(!0),
              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-3 py-1.5 font-semibold text-[var(--jade-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(To, { className: "w-3.5 h-3.5 shrink-0" }),
                "下载高清 PNG 名片（1080×648）"
              ]
            }
          )
        ] })
      ] }),
      /* @__PURE__ */ a("div", { className: "flex justify-center", children: /* @__PURE__ */ s(
        "div",
        {
          ref: Ae,
          "data-testid": "business-card-stage",
          onPointerMove: Oe,
          onPointerUp: Ve,
          onPointerLeave: Ve,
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
            Ml(v.logoUrl) ? /* @__PURE__ */ a(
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
                children: jl(v, n.orgName)
              }
            ),
            v.elements.filter((T) => T.visible).map((T) => {
              const W = T.id === (R == null ? void 0 : R.id);
              return /* @__PURE__ */ a(
                "div",
                {
                  role: "button",
                  tabIndex: 0,
                  onPointerDown: (ke) => Le(ke, T),
                  onClick: (ke) => {
                    ke.stopPropagation(), P(T.id);
                  },
                  style: {
                    left: `${T.x / v.width * 100}%`,
                    top: `${T.y / v.height * 100}%`,
                    color: T.color,
                    fontSize: `${Math.max(10, Math.round(T.fontSize * 0.66))}px`,
                    fontWeight: T.fontWeight === "bold" ? 700 : T.fontWeight === "semibold" ? 600 : T.fontWeight === "medium" ? 500 : 400,
                    textAlign: T.align
                  },
                  className: `absolute max-w-[78%] cursor-move rounded px-1 py-0.5 leading-snug transition ${W ? "ring-2 ring-orange-400 bg-orange-400/10" : "hover:ring-1 hover:ring-blue-300"}`,
                  children: T.text
                },
                T.id
              );
            }),
            v.showQrCode && /* @__PURE__ */ s("div", { className: "absolute right-[4%] bottom-[11%] flex flex-col items-end gap-1 pointer-events-none", children: [
              /* @__PURE__ */ a(
                "div",
                {
                  "aria-label": "名片核验二维码",
                  className: "w-[72px] aspect-square rounded-lg bg-white p-1 border border-slate-200 shadow-sm grid grid-cols-4 gap-0.5",
                  children: Array.from({ length: 16 }).map((T, W) => /* @__PURE__ */ a(
                    "span",
                    {
                      className: W % 3 === 0 || W === 1 || W === 4 || W === 14 ? "bg-slate-900 rounded-[1px]" : "bg-slate-100 rounded-[1px]"
                    },
                    W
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
      Z && /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--success-border)] bg-[var(--card)] p-3 space-y-2", children: [
        /* @__PURE__ */ s("div", { className: "flex items-center justify-between text-xs gap-2", children: [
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
      /* @__PURE__ */ s("div", { className: "mt-auto flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border)]", children: [
        !o && i ? /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--muted-foreground)]", children: i }) : /* @__PURE__ */ a("span", {}),
        /* @__PURE__ */ s("div", { className: "flex items-center gap-2 shrink-0", children: [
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
              disabled: p || ne,
              onClick: () => void Me(),
              className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
              children: ne ? "保存中..." : "保存为默认名片"
            }
          )
        ] })
      ] })
    ] })
  ] });
}
function yb({
  open: t,
  onOpenChange: e,
  targetType: r,
  initialCanvas: n,
  seedInfo: o,
  canSave: i = !0,
  readOnlyNotice: d,
  adapter: l,
  isOffline: f,
  theme: u,
  hostTokensInherited: h,
  portalContainer: b,
  signatureText: m,
  autoAppendSignature: N,
  onSaveCanvas: p
}) {
  const v = jo(wa), w = u ?? (v == null ? void 0 : v.resolvedTheme) ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), E = h ?? (v == null ? void 0 : v.hostTokensInherited) ?? !1;
  return /* @__PURE__ */ a(Ht, { open: t, onOpenChange: e, children: /* @__PURE__ */ a(Wt, { container: b ?? void 0, children: /* @__PURE__ */ s(
    "div",
    {
      className: "torchlink-mount-root",
      "data-torchling-theme": "v3",
      "data-theme": w,
      "data-host-tokens": E ? "inherited" : "fallback",
      children: [
        /* @__PURE__ */ a(
          qt,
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
            children: /* @__PURE__ */ s(
              Zt,
              {
                "aria-describedby": void 0,
                className: "relative pointer-events-auto w-[96vw] max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                style: { position: "relative", pointerEvents: "auto" },
                children: [
                  /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5 shrink-0", children: [
                    /* @__PURE__ */ a(Gt, { className: "text-sm font-bold text-[var(--foreground)]", children: r === "enterprise" ? "企业真名片视觉工作室（90×54mm · AI 生成 + 画布微调）" : "Bot 电子真名片视觉工作室（90×54mm · AI 生成 + 画布微调）" }),
                    /* @__PURE__ */ a(Pt, { asChild: !0, children: /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        "aria-label": "关闭名片工作室",
                        className: "rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                        children: /* @__PURE__ */ a(Rt, { className: "w-4 h-4 shrink-0" })
                      }
                    ) })
                  ] }),
                  /* @__PURE__ */ a(
                    Mo,
                    {
                      active: t,
                      targetType: r,
                      initialCanvas: n,
                      seedInfo: o,
                      canSave: i,
                      readOnlyNotice: d,
                      adapter: l,
                      isOffline: f,
                      signatureText: m,
                      autoAppendSignature: N,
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
function Ds(t) {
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
function Ls() {
  return `bot-${Math.random().toString(36).replace(/[^a-z0-9]/g, "").slice(0, 4).padEnd(4, "0")}`;
}
function Zn(t) {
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
function wb({ refreshSignal: t = 0 }) {
  var pi, hi, vi, bi, gi, xi, yi, wi, ki, Ni, Ci, _i, Si, Ei;
  const {
    adapter: e,
    session: r,
    controlPlaneHealth: n,
    navigationParams: o,
    resolvedTheme: i,
    hostTokensInherited: d
  } = dn(), l = i ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), f = d ?? !1, u = n.status === "offline", [h, b] = k([]), [m, N] = k(null), [p, v] = k(null), [w, E] = k(
    null
  ), [$, M] = k(!1), [j, _] = k(!1), [S, P] = k(!1), [D, X] = k(
    "visual"
  ), [K, se] = k(!1), [B, de] = k("visual"), [q, L] = k(
    null
  ), [xe, oe] = k(null), [Z, fe] = k(!1), [ne, We] = k(""), [Re, Ie] = k(""), [Ae, Ke] = k(""), [R, le] = k(null), [ye, be] = k(""), [J, Le] = k(""), [Oe, Ve] = k(""), [at, Me] = k(""), [we, T] = k(""), [W, ke] = k(""), [qe, Ze] = k(""), [Qe, lt] = k(""), [I, F] = k(null), [G, ce] = k(null), [Ge, ve] = k(!1), [Xe, et] = k(""), [tt, ot] = k("采购协助岗"), [Ct, Tt] = k(Ls), [ct, Te] = k(
    `一般商务询价草拟
单家隔离技术澄清与会期协调`
  ), [Be, Yt] = k(
    `严禁单方作出采购承诺或签署合同
严禁外传内部底价或未公开商业条款`
  ), [V, $t] = k(""), [jt, gt] = k(null), [kt, _t] = k(null), [A, ue] = k(!1), [he, re] = k(""), [rt, Ye] = k(""), [ut, St] = k(""), [y, ee] = k(""), [Se, Ue] = k(""), [He, mt] = k(!0), [lr, pt] = k(null), [At, La] = k(!1), [Nt, $n] = k(null), [Mn, O] = k(!1), [U, ae] = k("none"), [pe, Pe] = k(
    `${xn(r.name, r.userId)}（人工值班接管）`
  ), _e = wt(async () => {
    const [C, $e] = await Promise.all([
      e.listBots(),
      e.getEnterpriseProfile().catch(() => null)
    ]);
    b(C), $e && v($e), N((Je) => {
      var Mr;
      return o != null && o.botId && C.some((Xr) => Xr.id === o.botId) ? o.botId : Je && C.some((Xr) => Xr.id === Je) ? Je : ((Mr = C[0]) == null ? void 0 : Mr.id) ?? null;
    });
  }, [e, o == null ? void 0 : o.botId]);
  nt(() => {
    _e();
  }, [_e, t]);
  const g = De(
    () => h.find((C) => C.id === m) ?? null,
    [h, m]
  );
  nt(() => {
    var C, $e, Je, Mr, Xr, Ti;
    g && (We(g.nationalAicSlot.code || ""), Ie(g.nationalAicSlot.arspIssuer || ""), Ke(g.nationalAicSlot.arspCredentialRef || ""), le(null), L(null), oe(null), re(((C = g.businessCard) == null ? void 0 : C.displayName) || g.name), Ye((($e = g.businessCard) == null ? void 0 : $e.roleTitle) || g.role), St(
      ((Je = g.businessCard) == null ? void 0 : Je.boundarySummary) || (p == null ? void 0 : p.defaultBotBoundaryNote) || "仅限日常商务询价与日程协调，无权单方作出采购承诺或签署合同"
    ), ee(
      ((Mr = g.businessCard) == null ? void 0 : Mr.verifyPhone) || (p == null ? void 0 : p.independentVerifyPhone) || "021-5500-9000"
    ), Ue(((Xr = g.businessCard) == null ? void 0 : Xr.signatureText) || ""), mt(((Ti = g.businessCard) == null ? void 0 : Ti.autoAppendSignature) ?? !0), pt(null));
  }, [g == null ? void 0 : g.id, (pi = g == null ? void 0 : g.businessCard) == null ? void 0 : pi.signatureText, p == null ? void 0 : p.independentVerifyPhone]);
  const st = wt(
    async (C) => {
      const $e = await e.getBotPublicCardPreview(C);
      $n($e);
    },
    [e]
  );
  nt(() => {
    K && B === "e2_preview" && g && st(g.id);
  }, [K, B, g, At, st]);
  const dt = wt(async () => {
    try {
      const C = await e.getPublicEnterpriseCardPreview();
      ce(C);
    } catch (C) {
      E({
        tone: "error",
        text: C instanceof Error ? C.message : "加载外部公开自述页失败"
      });
    }
  }, [e]);
  nt(() => {
    S && D === "public_preview" && dt();
  }, [S, D, dt]);
  const Cr = () => {
    et(""), ot("采购协助岗"), Tt(Ls()), Te(`一般商务询价草拟
单家隔离技术澄清与会期协调`), Yt(`严禁单方作出采购承诺或签署合同
严禁外传内部底价或未公开商业条款`), $t(""), gt(null), ve(!0);
  }, $r = (C = "visual") => {
    p && (be(p.orgName), Le(p.legalEntityName), Ve(p.botSubdomain), Me(p.officialWebsite), T(p.independentVerifyPhone), ke(p.verifyPhoneSource), Ze(p.publicStatement), lt(p.defaultBotBoundaryNote), F(null), X(C), P(!0), dt());
  }, Ut = (C = "visual") => {
    g && (pt(null), La(!1), de(C), se(!0), st(g.id));
  }, Zr = async () => {
    if (!u) {
      F(null);
      try {
        const C = await e.updateEnterpriseProfile({
          orgName: ye,
          legalEntityName: J,
          botSubdomain: Oe.trim().toLowerCase() || void 0,
          officialWebsite: at,
          independentVerifyPhone: we,
          verifyPhoneSource: W,
          publicStatement: qe,
          defaultBotBoundaryNote: Qe,
          cardDesign: p == null ? void 0 : p.cardDesign
        });
        v(C), P(!1), E({ tone: "info", text: "企业对外身份介绍（公司总名片）已更新。" });
      } catch (C) {
        F(C instanceof Error ? C.message : "更新企业名片失败");
      }
    }
  }, Gr = async (C) => {
    if (!p) return;
    const $e = await e.updateEnterpriseProfile({
      orgName: p.orgName,
      legalEntityName: p.legalEntityName,
      botSubdomain: p.botSubdomain,
      officialWebsite: p.officialWebsite,
      independentVerifyPhone: p.independentVerifyPhone,
      verifyPhoneSource: p.verifyPhoneSource,
      publicStatement: p.publicStatement,
      defaultBotBoundaryNote: p.defaultBotBoundaryNote,
      cardDesign: C
    });
    v($e), E({ tone: "info", text: "已保存企业默认真名片画布设计。" });
  }, jn = async (C) => {
    var $e;
    g && (await e.updateBotBusinessCard(g.id, {
      displayName: he || g.name,
      roleTitle: rt || g.role,
      boundarySummary: ut || (p == null ? void 0 : p.defaultBotBoundaryNote) || "仅限日常商务询价与日程协调，无权下单或签约",
      verifyPhone: y || (p == null ? void 0 : p.independentVerifyPhone) || "021-5500-9000",
      signatureText: Se || (($e = g.businessCard) == null ? void 0 : $e.signatureText) || `--
${g.name} | ${g.role}
${g.org} · ${g.mailbox}`,
      autoAppendSignature: He,
      cardDesign: C
    }), await _e(), E({ tone: "info", text: `已保存「${g.name}」的默认电子真名片设计。` }));
  }, Bt = async () => {
    if (!(!g || u || Z)) {
      fe(!0), oe(null);
      try {
        await e.issueBotCertificate(g.id), await _e(), E({ tone: "info", text: `已为「${g.name}」签发新的标准 X.509 加密证书。` });
      } catch (C) {
        oe(C instanceof Error ? C.message : "签发加密证书失败");
      } finally {
        fe(!1);
      }
    }
  }, Kt = async () => {
    if (!(!g || Z)) {
      fe(!0), oe(null), L(null);
      try {
        const C = `tl-handshake-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`, $e = await e.handshakeBotCertificate(g.id, C);
        L($e);
      } catch (C) {
        oe(C instanceof Error ? C.message : "证书密钥握手验证失败");
      } finally {
        fe(!1);
      }
    }
  }, Bn = () => {
    if (!(g != null && g.certificate)) return;
    const C = new Blob([g.certificate.certificatePem], {
      type: "application/x-pem-file"
    }), $e = URL.createObjectURL(C), Je = document.createElement("a");
    Je.href = $e, Je.download = `${g.internalId.toLowerCase()}-cert.pem`, Je.click(), URL.revokeObjectURL($e);
  }, Dn = async () => {
    if (!Xe.trim() || u) return;
    gt(null);
    const C = ct.split(`
`).map((Je) => Je.trim()).filter(Boolean), $e = Be.split(`
`).map((Je) => Je.trim()).filter(Boolean);
    try {
      const Je = await e.applyBotIdentity({
        name: Xe.trim(),
        role: tt.trim() || "采购协助岗",
        mailboxPrefix: Ct.trim().toLowerCase(),
        allowed: C.length > 0 ? C : ["一般商务询价草拟"],
        forbidden: $e.length > 0 ? $e : ["严禁承诺留货、排产或正式下单"],
        signatureText: V.trim() || void 0
      });
      ve(!1), et(""), await _e(), N(Je.id), E({
        tone: "info",
        text: `已提交「${Je.name}」申请（独立邮箱 ${Je.mailbox}），当前状态为待批准（批准前不可代发邮件）。`
      });
    } catch (Je) {
      gt(Je instanceof Error ? Je.message : "提交 Bot 身份申请失败");
    }
  }, mn = async (C) => {
    if (!u)
      try {
        const $e = await e.approveBotIdentity(C.id);
        await _e(), ue(!1), _t($e), E({
          tone: "info",
          text: `已批准启用「${C.name}」，独立邮箱 ${$e.provisionedMailbox} 已自动开通。`
        });
      } catch ($e) {
        E({
          tone: "error",
          text: $e instanceof Error ? $e.message : "审批并自动开通邮箱失败"
        });
      }
  }, pn = async () => {
    var C;
    if (kt)
      try {
        await ((C = navigator.clipboard) == null ? void 0 : C.writeText(kt.oneTimeBindingToken)), ue(!0);
      } catch {
        ue(!0);
      }
  }, Dl = async () => {
    var C;
    if (!(!g || u)) {
      pt(null);
      try {
        await e.updateBotBusinessCard(g.id, {
          displayName: he,
          roleTitle: rt,
          boundarySummary: ut,
          verifyPhone: y,
          signatureText: Se,
          autoAppendSignature: He,
          cardDesign: (C = g.businessCard) == null ? void 0 : C.cardDesign
        }), await _e(), se(!1), E({ tone: "info", text: `已保存「${g.name}」的电子名片与签名档设置。` });
      } catch ($e) {
        pt($e instanceof Error ? $e.message : "保存电子名片失败");
      }
    }
  }, Ll = async () => {
    if (!(!g || u)) {
      if (le(null), g.status === "revoked" || g.status === "revoking") {
        le("已停用或停用核对中的 Bot 禁止绑定正式国家身份编码");
        return;
      }
      try {
        await e.bindNationalAic(g.id, {
          aicCode: ne,
          arspIssuer: Re,
          arspCredentialRef: Ae
        }), await _e(), E({ tone: "info", text: "正式国家身份编码与 ARSP 颁发凭证已登记。" });
      } catch (C) {
        le(C instanceof Error ? C.message : "国家身份编码校验失败");
      }
    }
  }, zl = async () => {
    if (!g || u) return;
    const C = U === "none" ? void 0 : U === "human" ? pe.trim() || `${xn(r.name, r.userId)}（人工值班接管）` : pe.trim() || "新接任 Bot（独立新身份）", $e = await e.stopAndHandoverBot(g.id, {
      successorType: U,
      successorName: C
    });
    O(!1), await _e();
    const Je = $e.revocations.filter((Mr) => yn(Mr.state)).length;
    E({
      tone: Je > 0 ? "warn" : "info",
      text: Je > 0 ? `「${$e.botName}」已停用生效，岗位邮箱 ${g.mailbox} 仍可人工收发；另有 ${Je} 项外围通道待核对。` : `「${$e.botName}」已停用生效，岗位邮箱 ${g.mailbox} 仍可人工收发。`
    });
  }, Fl = async (C) => {
    u || (await e.acceptHandover(C), await _e(), E({ tone: "info", text: "接任人已完成交接清单签收。" }));
  }, mi = De(() => g != null && g.handover ? g.handover.revocations.filter((C) => yn(C.state)).length : 0, [g == null ? void 0 : g.handover]), Ul = (g == null ? void 0 : g.status) === "revoked" || (g == null ? void 0 : g.status) === "revoking";
  return /* @__PURE__ */ s("div", { className: "grid grid-cols-1 lg:grid-cols-[232px_1fr] min-h-0 h-full bg-[var(--background)] text-[var(--foreground)]", children: [
    /* @__PURE__ */ s("aside", { className: "border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] p-3.5 flex flex-col min-h-0 overflow-y-auto", children: [
      /* @__PURE__ */ s(
        "button",
        {
          type: "button",
          disabled: u,
          onClick: Cr,
          className: "mb-3.5 flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[var(--primary)] px-4 text-[13.5px] font-semibold text-[var(--primary-foreground)] shadow-sm hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
          children: [
            /* @__PURE__ */ a(_n, { className: "w-4 h-4 shrink-0" }),
            "申请新 Bot"
          ]
        }
      ),
      /* @__PURE__ */ a("div", { className: "mb-1.5 px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "名下智能体" }),
      /* @__PURE__ */ a("div", { className: "space-y-1 overflow-y-auto flex-1 min-h-0", children: h.map((C) => {
        const $e = Zn(C.status), Je = C.id === m;
        return /* @__PURE__ */ s(
          "button",
          {
            type: "button",
            "aria-current": Je ? "page" : void 0,
            onClick: () => {
              N(C.id), E(null), _(!1);
            },
            className: `flex w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-2.5 text-left ${Je ? "bg-[var(--sidebar-accent)] text-[var(--sidebar-accent-foreground)]" : "hover:bg-[var(--muted)] text-[var(--sidebar-foreground)]/85"}`,
            children: [
              /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                /* @__PURE__ */ a("div", { className: "text-[13px] font-bold truncate", children: C.name }),
                /* @__PURE__ */ a("div", { className: "text-[11px] text-[var(--muted-foreground)] truncate", children: C.role })
              ] }),
              /* @__PURE__ */ a(
                "span",
                {
                  className: `shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${$e.cls}`,
                  children: C.status === "pending_approval" ? "待批准" : C.status === "active" ? "运行中" : C.status === "revoking" ? "待核对" : "已停用"
                }
              )
            ]
          },
          C.id
        );
      }) })
    ] }),
    /* @__PURE__ */ s("div", { className: "bg-[var(--background)] flex flex-col min-w-0 min-h-0 overflow-y-auto", children: [
      /* @__PURE__ */ s("div", { className: "h-12 shrink-0 px-4 border-b border-[var(--border)] flex items-center justify-between gap-2", children: [
        /* @__PURE__ */ a("span", { className: "text-[13.5px] font-semibold text-[var(--foreground)] truncate", children: g ? `${g.name} · 身份与名片` : "我的 Bot" }),
        /* @__PURE__ */ s("span", { className: "text-xs text-[var(--muted-foreground)] tabular-nums shrink-0", children: [
          "共 ",
          h.length,
          " 个智能体"
        ] })
      ] }),
      /* @__PURE__ */ s("div", { className: "p-5 lg:p-6 space-y-4", children: [
        p && /* @__PURE__ */ a(
          "section",
          {
            "aria-label": "企业对外身份介绍",
            className: "rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-4 space-y-2.5 shadow-[var(--shadow-card)]",
            children: /* @__PURE__ */ s("div", { className: "flex flex-wrap items-start justify-between gap-3", children: [
              /* @__PURE__ */ s("div", { className: "space-y-1.5 min-w-0 flex-1", children: [
                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
                  /* @__PURE__ */ a(ti, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                  /* @__PURE__ */ s("h2", { className: "text-sm font-bold text-[var(--foreground)]", children: [
                    p.orgName,
                    " · 企业对外身份介绍"
                  ] }),
                  /* @__PURE__ */ a("span", { className: "rounded-full border border-[var(--border)] bg-[var(--card)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--muted-foreground)]", children: "企业自述，未经第三方机构核验" })
                ] }),
                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--muted-foreground)]", children: [
                  /* @__PURE__ */ s("span", { children: [
                    "Bot 独立域名：",
                    /* @__PURE__ */ a("strong", { className: "font-mono text-[var(--foreground)]", children: p.botSubdomain })
                  ] }),
                  /* @__PURE__ */ s("span", { children: [
                    "官网：",
                    /* @__PURE__ */ a("span", { className: "text-[var(--foreground)]", children: p.officialWebsite })
                  ] }),
                  /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-1", children: [
                    /* @__PURE__ */ a(il, { className: "w-3 h-3 text-[var(--faint-foreground)] shrink-0" }),
                    "独立核验电话：",
                    /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: p.independentVerifyPhone })
                  ] })
                ] }),
                /* @__PURE__ */ a("p", { className: "text-xs text-[var(--muted-foreground)] leading-relaxed", children: p.publicStatement })
              ] }),
              /* @__PURE__ */ a("div", { className: "flex items-center gap-2 shrink-0", children: /* @__PURE__ */ s(
                "button",
                {
                  type: "button",
                  onClick: () => $r("visual"),
                  className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                  children: [
                    /* @__PURE__ */ a(wn, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
                    "企业名片"
                  ]
                }
              ) })
            ] })
          }
        ),
        g ? /* @__PURE__ */ s(mr, { children: [
          w && /* @__PURE__ */ a(
            "div",
            {
              role: "status",
              className: `rounded-[14px] border px-4 py-2.5 text-xs ${w.tone === "error" ? "border-[var(--destructive-border)] bg-[var(--destructive-bg)] text-[var(--destructive-fg)]" : w.tone === "warn" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]"}`,
              children: w.text
            }
          ),
          /* @__PURE__ */ s(
            "section",
            {
              className: `rounded-[14px] border p-5 flex flex-wrap items-center justify-between gap-4 shadow-[var(--shadow-card)] ${g.status === "active" ? "border-[var(--jade-border)] bg-[var(--jade-bg)]" : g.status === "pending_approval" ? "border-[var(--warning-border)] bg-[var(--warning-bg)]" : "border-[var(--border)] bg-[var(--muted)]"}`,
              children: [
                /* @__PURE__ */ s("div", { className: "flex items-center gap-3.5 min-w-0", children: [
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: "flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-[var(--primary-foreground)]",
                      style: {
                        backgroundColor: g.status === "active" ? "var(--tone-jade)" : g.status === "pending_approval" ? "var(--warning)" : "var(--faint-foreground)"
                      },
                      children: /* @__PURE__ */ a(sn, { className: "w-6 h-6 shrink-0" })
                    }
                  ),
                  /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
                      /* @__PURE__ */ a("h2", { className: "text-lg font-bold text-[var(--foreground)]", children: g.name }),
                      /* @__PURE__ */ a(
                        "span",
                        {
                          className: `rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${Zn(g.status).cls}`,
                          children: Zn(g.status).text
                        }
                      )
                    ] }),
                    /* @__PURE__ */ s("div", { className: "mt-1 text-xs text-[var(--muted-foreground)]", children: [
                      g.org,
                      " · ",
                      g.role,
                      " · 岗位邮箱：",
                      /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: g.mailbox })
                    ] }),
                    /* @__PURE__ */ s("div", { className: "mt-0.5 text-xs text-[var(--faint-foreground)]", children: [
                      "授权人：",
                      g.approver,
                      " ｜ ",
                      g.since
                    ] })
                  ] })
                ] }),
                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                  g.status === "pending_approval" && /* @__PURE__ */ a(
                    "button",
                    {
                      type: "button",
                      disabled: u,
                      onClick: () => void mn(g),
                      className: "rounded-[10px] bg-[var(--primary)] px-3.5 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                      children: "批准并自动开通邮箱"
                    }
                  ),
                  g.status === "active" && /* @__PURE__ */ a(
                    "button",
                    {
                      type: "button",
                      disabled: u,
                      onClick: () => {
                        ae("none"), Pe(`${xn(r.name, r.userId)}（人工值班接管）`), O(!0);
                      },
                      className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--destructive-fg)] hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
                      children: "停用并交接"
                    }
                  )
                ] })
              ]
            }
          ),
          g.handover && /* @__PURE__ */ s("section", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-5 space-y-4 shadow-[var(--shadow-card)]", children: [
            /* @__PURE__ */ s("div", { className: "space-y-2", children: [
              /* @__PURE__ */ s("div", { children: [
                /* @__PURE__ */ s("h3", { className: "text-sm font-bold text-[var(--foreground)]", children: [
                  "停用与交接状态 · ",
                  g.handover.botName
                ] }),
                /* @__PURE__ */ s("p", { className: "text-xs text-[var(--muted-foreground)] mt-0.5", children: [
                  "停用生效时间：",
                  g.handover.stoppedAt,
                  " · 岗位邮箱",
                  " ",
                  /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: g.mailbox }),
                  " ",
                  "仍可由人工正常收发"
                ] })
              ] }),
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
                g.handover.acceptanceStatus === "pending_acceptance" && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--warning-bg)] border border-[var(--warning-border)] px-3 py-1 text-xs font-semibold text-[var(--warning-fg)]", children: "等待接任人签收（尚未完成移交）" }),
                g.handover.acceptanceStatus === "not_assigned" && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--muted)] border border-[var(--border)] px-3 py-1 text-xs font-semibold text-[var(--muted-foreground)]", children: "已停用 · 暂未指定接任人" }),
                g.handover.acceptanceStatus === "accepted" && /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-1 rounded-full bg-[var(--success-bg)] border border-[var(--success-border)] px-3 py-1 text-xs font-semibold text-[var(--success-fg)]", children: [
                  /* @__PURE__ */ a(Lr, { className: "w-3.5 h-3.5 shrink-0" }),
                  "接任人已签收（",
                  g.handover.acceptedAt,
                  "）"
                ] }),
                mi > 0 ? /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => _((C) => !C),
                    className: "inline-flex items-center gap-1 rounded-full border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-1 text-xs font-semibold text-[var(--warning-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(Ra, { className: "w-3.5 h-3.5 text-[var(--warning)] shrink-0" }),
                      "还有 ",
                      mi,
                      " 项待核对"
                    ]
                  }
                ) : /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => _((C) => !C),
                    className: "inline-flex items-center gap-1 rounded-full border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-1 text-xs font-semibold text-[var(--success-fg)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(Lr, { className: "w-3.5 h-3.5 shrink-0" }),
                      "6 类通道均已确认撤销"
                    ]
                  }
                )
              ] })
            ] }),
            j && /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 space-y-2", children: [
              /* @__PURE__ */ a("div", { className: "text-xs font-bold text-[var(--foreground)]", children: "6 类撤销通道与五阶段时间戳核对详情" }),
              g.handover.revocations.map((C) => /* @__PURE__ */ s(
                "div",
                {
                  className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-3 py-2.5 text-xs space-y-1.5",
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                      /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                        /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)]", children: C.channelName }),
                        /* @__PURE__ */ a("div", { className: "text-[11px] text-[var(--muted-foreground)]", children: C.detail })
                      ] }),
                      /* @__PURE__ */ a(
                        "span",
                        {
                          className: `rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap shrink-0 ${C.state === "revoked_confirmed" ? "bg-[var(--success-bg)] text-[var(--success-fg)]" : yn(C.state) ? "bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "bg-[var(--muted)] text-[var(--muted-foreground)]"}`,
                          children: Hc(C.state)
                        }
                      )
                    ] }),
                    /* @__PURE__ */ s("div", { className: "grid grid-cols-2 sm:grid-cols-5 gap-1.5 pt-1 border-t border-[var(--border)] text-[10.5px] text-[var(--muted-foreground)]", children: [
                      /* @__PURE__ */ s("div", { children: [
                        "授权终止：",
                        C.authorizationEndedAt
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
                        "内部阻断：",
                        C.internalBlockedAt
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
                        "提交服务商：",
                        C.submittedAt ?? "待提交"
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
                        "服务商受理：",
                        C.providerAcceptedAt ?? "待受理"
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
                        "服务商回执：",
                        C.providerReceiptAt ?? "待回执"
                      ] })
                    ] })
                  ]
                },
                C.channelId
              ))
            ] }),
            /* @__PURE__ */ s("div", { className: "grid grid-cols-1 md:grid-cols-3 gap-3 text-xs", children: [
              /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--background)] p-3", children: [
                /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)] mb-1.5", children: "待回复往来" }),
                /* @__PURE__ */ a("ul", { className: "space-y-1 text-[var(--muted-foreground)] list-disc pl-4", children: g.handover.pendingReplies.map((C) => /* @__PURE__ */ a("li", { children: C }, C)) })
              ] }),
              /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--background)] p-3", children: [
                /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)] mb-1.5", children: "待处理草稿" }),
                /* @__PURE__ */ a("ul", { className: "space-y-1 text-[var(--muted-foreground)] list-disc pl-4", children: g.handover.pendingDrafts.map((C) => /* @__PURE__ */ a("li", { children: C }, C)) })
              ] }),
              /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--background)] p-3", children: [
                /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)] mb-1.5", children: "发送结果待核" }),
                /* @__PURE__ */ a("ul", { className: "space-y-1 text-[var(--muted-foreground)] list-disc pl-4", children: g.handover.unknownSends.map((C) => /* @__PURE__ */ a("li", { children: C }, C)) })
              ] })
            ] }),
            g.handover.acceptanceStatus === "pending_acceptance" && /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-2.5 text-xs text-[var(--warning-fg)]", children: [
              /* @__PURE__ */ s("span", { children: [
                "已指派接任人：",
                /* @__PURE__ */ a("strong", { children: g.handover.successorName }),
                "（等待对方确认签收）"
              ] }),
              /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  disabled: u,
                  onClick: () => void Fl(g.id),
                  className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                  children: "接任人确认签收"
                }
              )
            ] }),
            /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-4 text-xs space-y-2.5", children: [
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                /* @__PURE__ */ s("div", { className: "inline-flex items-center gap-1.5 font-bold text-[var(--foreground)]", children: [
                  /* @__PURE__ */ a(ih, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                  "机外加密交接包元数据（在线端零私钥输入）"
                ] }),
                /* @__PURE__ */ s(
                  "a",
                  {
                    href: g.handover.packageMetadata.encryptedPackageDownloadUrl,
                    download: `${g.handover.packageMetadata.packageId}.tlpkg`,
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(To, { className: "w-3 h-3 shrink-0" }),
                      "下载密文交接包"
                    ]
                  }
                )
              ] }),
              /* @__PURE__ */ a("div", { children: /* @__PURE__ */ s("span", { className: "inline-block rounded-full bg-[var(--card)] border border-[var(--border)] px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]", children: [
                "加密分区：",
                g.handover.packageMetadata.encryptedSections.join(" / ")
              ] }) }),
              /* @__PURE__ */ s("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[var(--muted-foreground)]", children: [
                /* @__PURE__ */ s("div", { children: [
                  "交接包编号：",
                  g.handover.packageMetadata.packageId
                ] }),
                /* @__PURE__ */ s("div", { children: [
                  "最近完整同步时间：",
                  g.handover.packageMetadata.lastCompleteSyncAt
                ] }),
                /* @__PURE__ */ s("div", { children: [
                  "签名指纹：",
                  g.handover.packageMetadata.signatureFingerprint
                ] }),
                /* @__PURE__ */ s("div", { children: [
                  "门限策略：",
                  g.handover.packageMetadata.quorumPolicy
                ] }),
                /* @__PURE__ */ s("div", { className: "sm:col-span-2 font-mono text-[11px] break-all", children: [
                  "清单 SHA-256：",
                  g.handover.packageMetadata.manifestSha256
                ] })
              ] }),
              /* @__PURE__ */ a("div", { className: "rounded-[10px] bg-[#031817] border border-[var(--border)] px-3 py-2 font-mono text-[11px] text-[#58dca2] overflow-x-auto", children: g.handover.packageMetadata.offlineCliCommand }),
              /* @__PURE__ */ s("p", { className: "text-[11px] text-[var(--muted-foreground)]", children: [
                "安全说明：敏感记录与历史底价仅封装在离线加密包中，浏览器与服务端绝不索取私钥，请在离线终端运行",
                " ",
                /* @__PURE__ */ a("code", { children: "torchlink-handover-cli" }),
                " 并提供 2-of-3 保管人密钥分片解密核验。"
              ] })
            ] })
          ] }),
          /* @__PURE__ */ s("div", { className: "grid grid-cols-1 md:grid-cols-2 gap-3.5", children: [
            /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)]", children: [
              /* @__PURE__ */ a("h3", { className: "text-sm font-bold text-[var(--foreground)] mb-2.5", children: "允许执行的工作" }),
              /* @__PURE__ */ a("ul", { className: "list-disc pl-5 space-y-1.5 text-xs text-[var(--muted-foreground)] leading-relaxed", children: g.allowed.map((C) => /* @__PURE__ */ a("li", { children: C }, C)) })
            ] }),
            /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] p-4", children: [
              /* @__PURE__ */ a("h3", { className: "text-sm font-bold text-[var(--destructive-fg)] mb-2.5", children: "明确禁止的红线" }),
              /* @__PURE__ */ a("ul", { className: "list-disc pl-5 space-y-1.5 text-xs text-[var(--destructive-fg)] leading-relaxed", children: g.forbidden.map((C) => /* @__PURE__ */ a("li", { children: C }, C)) })
            ] })
          ] }),
          /* @__PURE__ */ s(
            "section",
            {
              "aria-label": "电子名片与签名档",
              className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-4 space-y-3 shadow-[var(--shadow-card)]",
              children: [
                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                  /* @__PURE__ */ s("div", { className: "inline-flex items-center gap-2 text-sm font-bold text-[var(--foreground)]", children: [
                    /* @__PURE__ */ a(wn, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                    "电子名片与签名档"
                  ] }),
                  /* @__PURE__ */ s(
                    "button",
                    {
                      type: "button",
                      onClick: () => Ut("visual"),
                      className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                      children: [
                        /* @__PURE__ */ a(wn, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
                        "编辑电子名片"
                      ]
                    }
                  )
                ] }),
                /* @__PURE__ */ a("div", { className: "flex flex-wrap items-center gap-2", children: /* @__PURE__ */ s(
                  "span",
                  {
                    className: `rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${Ds((hi = g.torchlingBinding) == null ? void 0 : hi.status).cls}`,
                    children: [
                      Ds((vi = g.torchlingBinding) == null ? void 0 : vi.status).text,
                      (bi = g.torchlingBinding) != null && bi.tokenHint ? `（${g.torchlingBinding.tokenHint}）` : ""
                    ]
                  }
                ) }),
                /* @__PURE__ */ s("div", { className: "space-y-2 text-xs", children: [
                  /* @__PURE__ */ s("div", { className: "flex flex-wrap gap-x-4 gap-y-1 text-[var(--muted-foreground)]", children: [
                    /* @__PURE__ */ s("span", { children: [
                      "名片名称：",
                      /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: ((gi = g.businessCard) == null ? void 0 : gi.displayName) || g.name })
                    ] }),
                    /* @__PURE__ */ s("span", { children: [
                      "头衔：",
                      /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: ((xi = g.businessCard) == null ? void 0 : xi.roleTitle) || g.role })
                    ] }),
                    /* @__PURE__ */ s("span", { children: [
                      "写信/代拟自动附带签名档：",
                      /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: ((yi = g.businessCard) == null ? void 0 : yi.autoAppendSignature) ?? !0 ? "已开启" : "已关闭" })
                    ] })
                  ] }),
                  /* @__PURE__ */ a("pre", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3 font-sans text-xs text-[var(--muted-foreground)] whitespace-pre-wrap leading-relaxed", children: ((wi = g.businessCard) == null ? void 0 : wi.signatureText) || `--
${g.name} | ${g.role}
${g.org} · ${g.mailbox}` })
                ] })
              ]
            }
          ),
          /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)]", children: [
            /* @__PURE__ */ s(
              "button",
              {
                type: "button",
                "data-testid": "advanced-security-toggle",
                "aria-expanded": $,
                onClick: () => M((C) => !C),
                className: "flex w-full items-center justify-between gap-2 text-left",
                children: [
                  /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 min-w-0", children: [
                    /* @__PURE__ */ a(fs, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                    /* @__PURE__ */ a("span", { className: "text-sm font-bold text-[var(--foreground)]", children: "高级安全与核验设置" }),
                    /* @__PURE__ */ a("span", { className: "text-xs text-[var(--muted-foreground)]", children: "加密证书、身份编码与对外核验设置" })
                  ] }),
                  $ ? /* @__PURE__ */ a(ai, { className: "w-4 h-4 text-[var(--muted-foreground)] shrink-0" }) : /* @__PURE__ */ a(ni, { className: "w-4 h-4 text-[var(--muted-foreground)] shrink-0" })
                ]
              }
            ),
            $ && /* @__PURE__ */ s("div", { className: "mt-4 space-y-3.5 pt-3 border-t border-[var(--border)] text-xs", children: [
              /* @__PURE__ */ s(
                "section",
                {
                  "aria-label": "加密证书与密钥握手",
                  className: "rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 space-y-3",
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                      /* @__PURE__ */ s("div", { className: "inline-flex items-center gap-2 text-xs font-bold text-[var(--foreground)]", children: [
                        /* @__PURE__ */ a(Pa, { className: "w-4 h-4 text-[var(--success)] shrink-0" }),
                        "标准 X.509 / SSL 加密证书与密钥握手"
                      ] }),
                      /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                        g.certificate && /* @__PURE__ */ s(
                          "button",
                          {
                            type: "button",
                            onClick: Bn,
                            className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                            children: [
                              /* @__PURE__ */ a(To, { className: "w-3 h-3 shrink-0" }),
                              "下载公钥证书 (.pem)"
                            ]
                          }
                        ),
                        r.role === "manager" && g.status === "active" && /* @__PURE__ */ s(
                          "button",
                          {
                            type: "button",
                            disabled: u || Z,
                            onClick: () => void Bt(),
                            className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: [
                              /* @__PURE__ */ a(Aa, { className: "w-3 h-3 shrink-0" }),
                              g.certificate ? "轮换证书" : "签发证书"
                            ]
                          }
                        ),
                        /* @__PURE__ */ s(
                          "button",
                          {
                            type: "button",
                            disabled: u || Z,
                            onClick: () => void Kt(),
                            className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: [
                              /* @__PURE__ */ a(fs, { className: "w-3 h-3 shrink-0" }),
                              "一键密钥握手验证"
                            ]
                          }
                        )
                      ] })
                    ] }),
                    /* @__PURE__ */ a("div", { children: g.certificate ? /* @__PURE__ */ a(
                      "span",
                      {
                        className: `inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${g.certificate.status === "active" ? "bg-[var(--success-bg)] border-[var(--success-border)] text-[var(--success-fg)]" : "bg-[var(--destructive-bg)] border-[var(--destructive-border)] text-[var(--destructive-fg)]"}`,
                        children: g.certificate.status === "active" ? `证书有效（${g.certificate.algorithm}）` : "证书已吊销"
                      }
                    ) : /* @__PURE__ */ a("span", { className: "inline-block rounded-full bg-[var(--muted)] px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]", children: "尚未签发证书" }) }),
                    g.certificate ? /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-3 text-xs space-y-1.5", children: [
                      /* @__PURE__ */ s("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[var(--muted-foreground)]", children: [
                        /* @__PURE__ */ s("div", { children: [
                          "主体 DN：",
                          /* @__PURE__ */ a("span", { className: "font-mono text-[var(--foreground)]", children: g.certificate.subjectDn })
                        ] }),
                        /* @__PURE__ */ s("div", { children: [
                          "序列号：",
                          /* @__PURE__ */ a("span", { className: "font-mono text-[var(--foreground)]", children: g.certificate.serialNumber })
                        ] }),
                        /* @__PURE__ */ s("div", { className: "sm:col-span-2 break-all", children: [
                          "SHA-256 指纹：",
                          /* @__PURE__ */ a("span", { className: "font-mono text-[var(--foreground)]", children: g.certificate.sha256Fingerprint })
                        ] }),
                        /* @__PURE__ */ s("div", { children: [
                          "有效期起：",
                          g.certificate.notBefore.slice(0, 10)
                        ] }),
                        /* @__PURE__ */ s("div", { children: [
                          "有效期至：",
                          g.certificate.notAfter.slice(0, 10)
                        ] })
                      ] }),
                      /* @__PURE__ */ a("div", { className: "text-[11px] text-[var(--faint-foreground)]", children: "私钥由服务端加密托管且绝不出库，停用 Bot 时证书同步置为已吊销并拒绝一切握手挑战。" })
                    ] }) : /* @__PURE__ */ a("div", { className: "text-xs text-[var(--muted-foreground)]", children: "Bot 获批启用时将自动生成标准 X.509 密钥对与公钥证书，用于外部合作方或网关进行加密挑战-应答身份握手。" }),
                    q && /* @__PURE__ */ s(
                      "div",
                      {
                        role: "status",
                        "data-testid": "cert-handshake-receipt",
                        className: "rounded-[10px] border border-[var(--success-border)] bg-[var(--success-bg)] p-3 text-xs text-[var(--success-fg)] space-y-1",
                        children: [
                          /* @__PURE__ */ s("div", { className: "font-bold flex items-center gap-1.5", children: [
                            /* @__PURE__ */ a(Lr, { className: "w-4 h-4 text-[var(--success)] shrink-0" }),
                            "密钥握手验证通过（",
                            q.algorithm,
                            " 真实签名验签成功）"
                          ] }),
                          /* @__PURE__ */ s("div", { className: "font-mono text-[11px] break-all", children: [
                            "挑战串：",
                            q.challenge
                          ] }),
                          /* @__PURE__ */ s("div", { className: "font-mono text-[11px] break-all", children: [
                            "数字签名：",
                            q.signatureBase64.slice(0, 48),
                            "…"
                          ] }),
                          /* @__PURE__ */ s("div", { className: "text-[11px] opacity-90", children: [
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
              /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3", children: [
                /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)]", children: "1. 企业内部编号" }),
                /* @__PURE__ */ a("div", { className: "mt-1 font-mono text-[var(--foreground)]", children: g.internalId }),
                /* @__PURE__ */ a("div", { className: "mt-0.5 text-[var(--muted-foreground)]", children: "仅用于本企业内部追踪与交接归档，跨企业法人绝不复用。" })
              ] }),
              /* @__PURE__ */ s(
                "div",
                {
                  "data-testid": "aic-verification-panel",
                  className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3 space-y-2",
                  children: [
                    /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)]", children: "2. 官方权威认证（国标 AIC + 国家认可 CA）" }),
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                      /* @__PURE__ */ s("span", { className: "rounded-full bg-[var(--card)] border border-[var(--border)] px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]", children: [
                        "国标 9 级 AIC 预留位：",
                        ((ki = g.nationalAicSlots) == null ? void 0 : ki.bindingState) === "official_bound" ? "已正式绑定" : "待官方 ARSP 申领"
                      ] }),
                      /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--card)] border border-[var(--border)] px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]", children: g.nationalAicSlot.status === "bound" ? `已绑定：${g.nationalAicSlot.code}` : "未接入（预留正式颁发槽位）" })
                    ] }),
                    /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)]", children: g.nationalAicSlot.note }),
                    Ul ? /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-[var(--muted-foreground)]", children: "该 Bot 已停用或处于停用核对中，已冻结并禁止绑定正式身份编码。" }) : /* @__PURE__ */ s("div", { className: "space-y-2", children: [
                      /* @__PURE__ */ a(
                        "input",
                        {
                          type: "text",
                          "aria-label": "正式国家身份码",
                          value: ne,
                          onChange: (C) => We(C.target.value),
                          placeholder: "输入 ARSP 正式颁发的身份编码（严禁自填 1.2.156.3088 伪官方码）",
                          className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                        }
                      ),
                      /* @__PURE__ */ s("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-2", children: [
                        /* @__PURE__ */ a(
                          "input",
                          {
                            type: "text",
                            "aria-label": "ARSP 颁发机构",
                            value: Re,
                            onChange: (C) => Ie(C.target.value),
                            placeholder: "正式颁发机构（ARSP / CA）名称",
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "input",
                          {
                            type: "text",
                            "aria-label": "ARSP 颁发凭证编号",
                            value: Ae,
                            onChange: (C) => Ke(C.target.value),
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
                          onClick: () => void Ll(),
                          className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                          children: "校验凭证并绑定"
                        }
                      )
                    ] }),
                    R && /* @__PURE__ */ s(
                      "div",
                      {
                        role: "alert",
                        className: "flex items-start gap-1.5 rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-xs text-[var(--destructive-fg)]",
                        children: [
                          /* @__PURE__ */ a(dl, { className: "w-4 h-4 shrink-0 text-[var(--destructive)]" }),
                          /* @__PURE__ */ a("span", { children: R })
                        ]
                      }
                    )
                  ]
                }
              ),
              /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3 flex items-center justify-between gap-2", children: [
                /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                  /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)]", children: "3. 企业自述对外核验页" }),
                  /* @__PURE__ */ s("div", { className: "text-[var(--muted-foreground)] mt-0.5", children: [
                    "发布域：",
                    g.e2PublicCard.publisherDomain,
                    " ·",
                    " ",
                    g.e2PublicCard.selfAssertedNote
                  ] })
                ] }),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    onClick: () => Ut("e2_preview"),
                    className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: "预览对外页"
                  }
                )
              ] })
            ] })
          ] }),
          /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)]", children: [
            /* @__PURE__ */ a("h3", { className: "text-sm font-bold text-[var(--foreground)] mb-2", children: "变更与交接记录" }),
            /* @__PURE__ */ a("ul", { className: "space-y-1.5 text-xs text-[var(--muted-foreground)]", children: g.changes.map((C) => /* @__PURE__ */ s("li", { children: [
              "• ",
              C.replace(/\bL2a\s*/g, "")
            ] }, C)) }),
            /* @__PURE__ */ a("p", { className: "mt-3 text-[11.5px] text-[var(--faint-foreground)] leading-relaxed", children: "安全与保码说明：跨企业法人迁移强制启用新身份，绝不带走原企业权限、客户资料与历史记忆；底层模型升级不单方承诺外部 AIC 保码，换模型保码以目标 ARSP 书面规则为准；停用时仅影响所选对象，岗位邮箱仍可人工正常收发。" })
          ] })
        ] }) : /* @__PURE__ */ a("div", { className: "py-16 text-center text-sm text-[var(--faint-foreground)]", children: "请选择一个 Bot 查看身份详情" })
      ] })
    ] }),
    /* @__PURE__ */ a(Ht, { open: Ge, onOpenChange: ve, children: /* @__PURE__ */ a(Wt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": l,
        "data-host-tokens": f ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            qt,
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
              children: /* @__PURE__ */ s(
                Zt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[94vw] max-w-lg max-h-[90vh] flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "shrink-0 flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ a(Gt, { className: "text-sm font-bold text-[var(--foreground)]", children: "申请新 Bot 身份" }),
                      /* @__PURE__ */ a(Pt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭添加 Bot 弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Rt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    /* @__PURE__ */ s("div", { className: "flex-1 min-h-0 overflow-y-auto p-5 space-y-3 text-xs", children: [
                      /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2.5 text-[var(--info-fg)]", children: [
                        "新申请的 Bot 初始状态为",
                        /* @__PURE__ */ a("strong", { children: "待批准" }),
                        "，管理员批准并自动开通独立邮箱前不可代发任何邮件；每个 Bot 分配唯一且永不复用的独立邮箱前缀。"
                      ] }),
                      jt && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3.5 py-2.5 text-[var(--destructive-fg)]",
                          children: jt
                        }
                      ),
                      /* @__PURE__ */ s("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-3", children: [
                        /* @__PURE__ */ s("div", { children: [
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
                              value: Xe,
                              onChange: (C) => et(C.target.value),
                              placeholder: "例如：法务初审助手 Bot",
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        /* @__PURE__ */ s("div", { children: [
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
                              value: tt,
                              onChange: (C) => ot(C.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "new-bot-prefix",
                            className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "独立邮箱前缀（小写字母/数字/.-_，禁用保留前缀）"
                          }
                        ),
                        /* @__PURE__ */ s("div", { className: "flex items-center gap-2", children: [
                          /* @__PURE__ */ a(
                            "input",
                            {
                              id: "new-bot-prefix",
                              type: "text",
                              value: Ct,
                              onChange: (C) => Tt(C.target.value),
                              placeholder: "例如：rfq-03",
                              className: "flex-1 min-w-0 rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm font-mono text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          ),
                          /* @__PURE__ */ s("span", { className: "text-xs font-mono text-[var(--muted-foreground)] shrink-0", children: [
                            "@",
                            (p == null ? void 0 : p.botSubdomain) || "torchling.com"
                          ] })
                        ] }),
                        /* @__PURE__ */ s("div", { className: "mt-1 text-[11px] text-[var(--muted-foreground)]", children: [
                          "实时邮箱预览：",
                          /* @__PURE__ */ s("strong", { className: "font-mono text-[var(--foreground)]", children: [
                            Ct.trim().toLowerCase() || "<prefix>",
                            "@",
                            (p == null ? void 0 : p.botSubdomain) || "torchling.com"
                          ] })
                        ] })
                      ] }),
                      /* @__PURE__ */ s("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-3", children: [
                        /* @__PURE__ */ s("div", { children: [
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
                              value: ct,
                              onChange: (C) => Te(C.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        /* @__PURE__ */ s("div", { children: [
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
                              value: Be,
                              onChange: (C) => Yt(C.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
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
                            value: V,
                            onChange: (C) => $t(C.target.value),
                            placeholder: "留空自动生成标准 Bot 电子名片签名档",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] px-3 py-2 text-[11px] text-[var(--muted-foreground)]", children: [
                        /* @__PURE__ */ a("strong", { children: "国标 GB/Z 185.2 9 级 AIC 槽位说明：" }),
                        "本身份已预留正式国家智能体身份编码 9 级槽位，待企业向官方 ARSP 申领后登记；申请阶段严禁自行填写或生成",
                        " ",
                        /* @__PURE__ */ a("code", { children: "1.2.156.3088" }),
                        " 编码。"
                      ] })
                    ] }),
                    /* @__PURE__ */ s("div", { className: "shrink-0 flex justify-end gap-2 border-t border-[var(--border)] bg-[var(--dialog)] px-5 py-3", children: [
                      /* @__PURE__ */ a(Pt, { asChild: !0, children: /* @__PURE__ */ a(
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
                          onClick: () => void Dn(),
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
      Ht,
      {
        open: !!kt,
        onOpenChange: (C) => {
          C || _t(null);
        },
        children: /* @__PURE__ */ a(Wt, { children: /* @__PURE__ */ s(
          "div",
          {
            className: "torchlink-mount-root",
            "data-torchling-theme": "v3",
            "data-theme": l,
            "data-host-tokens": f ? "inherited" : "fallback",
            children: [
              /* @__PURE__ */ a(
                qt,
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
                  children: /* @__PURE__ */ s(
                    Zt,
                    {
                      "aria-describedby": void 0,
                      className: "relative pointer-events-auto w-[94vw] max-w-lg max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                      style: { position: "relative", pointerEvents: "auto" },
                      children: [
                        /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--success-border)] bg-[var(--success-bg)] px-5 py-3.5", children: [
                          /* @__PURE__ */ s(Gt, { className: "inline-flex items-center gap-2 text-sm font-bold text-[var(--success-fg)]", children: [
                            /* @__PURE__ */ a(Lr, { className: "w-4 h-4 text-[var(--success)] shrink-0" }),
                            "审批通过 · 独立邮箱已自动开通"
                          ] }),
                          /* @__PURE__ */ a(Pt, { asChild: !0, children: /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "关闭签发回执弹窗",
                              className: "rounded-lg p-1 text-[var(--success-fg)] hover:opacity-80 whitespace-nowrap shrink-0",
                              children: /* @__PURE__ */ a(Rt, { className: "w-4 h-4 shrink-0" })
                            }
                          ) })
                        ] }),
                        kt && /* @__PURE__ */ s("div", { className: "p-5 space-y-3.5 text-xs", children: [
                          /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 space-y-1.5", children: [
                            /* @__PURE__ */ s("div", { children: [
                              /* @__PURE__ */ a("strong", { children: "① 已自动开通独立邮箱：" }),
                              /* @__PURE__ */ a("span", { className: "font-mono text-[var(--foreground)]", children: kt.provisionedMailbox })
                            ] }),
                            /* @__PURE__ */ s("div", { className: "text-[var(--muted-foreground)]", children: [
                              "邮局账户编号：",
                              /* @__PURE__ */ a("span", { className: "font-mono", children: kt.provisionedAccountId })
                            ] }),
                            /* @__PURE__ */ s("div", { className: "text-[var(--muted-foreground)]", children: [
                              /* @__PURE__ */ a("strong", { children: "② 电子名片与默认签名档：" }),
                              "已按企业核验信息与边界自动生成，可随时在 Bot 详情中调整。"
                            ] })
                          ] }),
                          /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3.5 space-y-2", children: [
                            /* @__PURE__ */ a("div", { className: "font-bold text-[var(--warning-fg)]", children: "③ 一次性「炬灵绑定凭证」（仅本次展示）" }),
                            /* @__PURE__ */ s("div", { className: "flex items-center gap-2", children: [
                              /* @__PURE__ */ a(
                                "code",
                                {
                                  "data-testid": "one-time-binding-token",
                                  className: "flex-1 rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] px-3 py-2 font-mono text-xs text-[var(--foreground)] break-all",
                                  children: kt.oneTimeBindingToken
                                }
                              ),
                              /* @__PURE__ */ s(
                                "button",
                                {
                                  type: "button",
                                  onClick: () => void pn(),
                                  className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                                  children: [
                                    A ? /* @__PURE__ */ a(ri, { className: "w-3.5 h-3.5 shrink-0" }) : /* @__PURE__ */ a(Ym, { className: "w-3.5 h-3.5 shrink-0" }),
                                    A ? "已复制" : "一键复制"
                                  ]
                                }
                              )
                            ] }),
                            /* @__PURE__ */ a("p", { className: "text-[11px] text-[var(--warning-fg)] leading-relaxed", children: kt.bindingTokenNote }),
                            /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--warning-fg)] opacity-90", children: [
                              "有效期至：",
                              kt.bindingTokenExpiresAt
                            ] })
                          ] }),
                          /* @__PURE__ */ a("div", { className: "flex justify-end", children: /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              onClick: () => _t(null),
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
    /* @__PURE__ */ a(Ht, { open: S, onOpenChange: P, children: /* @__PURE__ */ a(Wt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": l,
        "data-host-tokens": f ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            qt,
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
              children: /* @__PURE__ */ s(
                Zt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[96vw] max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3 shrink-0", children: [
                      /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-3", children: [
                        /* @__PURE__ */ s(Gt, { className: "text-sm font-bold text-[var(--foreground)]", children: [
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
                            ].map((C) => /* @__PURE__ */ a(
                              "button",
                              {
                                type: "button",
                                role: "tab",
                                "aria-selected": D === C.id,
                                onClick: () => X(C.id),
                                className: `rounded-[8px] px-3 py-1 font-semibold whitespace-nowrap shrink-0 ${D === C.id ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"}`,
                                children: C.label
                              },
                              C.id
                            ))
                          }
                        )
                      ] }),
                      /* @__PURE__ */ a(Pt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭企业名片弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Rt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    p && D === "visual" && /* @__PURE__ */ a(
                      Mo,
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
                        onSaveCanvas: Gr,
                        onClose: () => P(!1)
                      }
                    ),
                    p && D === "basic" && /* @__PURE__ */ s("div", { className: "p-5 overflow-y-auto min-h-0 space-y-3 text-xs max-w-2xl", children: [
                      r.role !== "manager" && /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] px-3 py-2 text-[var(--muted-foreground)]", children: "当前账号仅可查看企业基础信息；如需修改请由企业管理员操作。" }),
                      I && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
                          children: I
                        }
                      ),
                      /* @__PURE__ */ s("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-3", children: [
                        /* @__PURE__ */ s("div", { children: [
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
                              value: ye,
                              onChange: (C) => be(C.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-sm text-[var(--foreground)] disabled:opacity-60"
                            }
                          )
                        ] }),
                        /* @__PURE__ */ s("div", { children: [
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
                              value: J,
                              onChange: (C) => Le(C.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-sm text-[var(--foreground)] disabled:opacity-60"
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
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
                            value: Oe,
                            onChange: (C) => Ve(C.target.value),
                            placeholder: "例如：torchling.com",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-sm font-mono text-[var(--foreground)] disabled:opacity-60"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-3", children: [
                        /* @__PURE__ */ s("div", { children: [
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
                              value: at,
                              onChange: (C) => Me(C.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-sm text-[var(--foreground)] disabled:opacity-60"
                            }
                          )
                        ] }),
                        /* @__PURE__ */ s("div", { children: [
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
                              value: we,
                              onChange: (C) => T(C.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-sm text-[var(--foreground)] disabled:opacity-60"
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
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
                            value: W,
                            onChange: (C) => ke(C.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] disabled:opacity-60"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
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
                            onChange: (C) => Ze(C.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] disabled:opacity-60"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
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
                            value: Qe,
                            onChange: (C) => lt(C.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] disabled:opacity-60"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("div", { className: "flex justify-end gap-2 pt-2", children: [
                        /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            onClick: () => P(!1),
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                            children: "关闭"
                          }
                        ),
                        r.role === "manager" && /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            disabled: u,
                            onClick: () => void Zr(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: "保存企业名片"
                          }
                        )
                      ] })
                    ] }),
                    D === "public_preview" && /* @__PURE__ */ a("div", { className: "p-5 overflow-y-auto min-h-0 space-y-4 text-xs max-w-2xl", children: G ? /* @__PURE__ */ s(mr, { children: [
                      /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] px-3.5 py-2.5 text-[var(--muted-foreground)]", children: [
                        /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: "诚实声明：" }),
                        G.selfAssertedDisclaimer
                      ] }),
                      /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--background)] p-4 space-y-2", children: [
                        /* @__PURE__ */ a("div", { className: "text-base font-bold text-[var(--foreground)]", children: G.orgName }),
                        /* @__PURE__ */ s("div", { className: "text-[var(--muted-foreground)]", children: [
                          "法人主体：",
                          G.legalEntityName
                        ] }),
                        /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: G.publicStatement }),
                        /* @__PURE__ */ s("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[var(--muted-foreground)]", children: [
                          /* @__PURE__ */ s("div", { children: [
                            "官网：",
                            G.officialWebsite
                          ] }),
                          /* @__PURE__ */ s("div", { children: [
                            "独立核验电话：",
                            /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: G.independentVerifyPhone })
                          ] }),
                          /* @__PURE__ */ s("div", { className: "sm:col-span-2 text-[11px] text-[var(--faint-foreground)]", children: [
                            "电话来源：",
                            G.verifyPhoneSource
                          ] })
                        ] }),
                        /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--dialog)] border border-[var(--border)] px-3 py-2 text-[var(--muted-foreground)]", children: [
                          "默认权限边界：",
                          G.defaultBotBoundaryNote
                        ] })
                      ] }),
                      /* @__PURE__ */ s("div", { className: "space-y-2", children: [
                        /* @__PURE__ */ s("div", { className: "font-bold text-[var(--foreground)]", children: [
                          "已登记 Bot 公开目录（",
                          G.bots.length,
                          " 个）"
                        ] }),
                        /* @__PURE__ */ a("div", { className: "divide-y divide-[var(--border)] rounded-[14px] border border-[var(--border)] overflow-hidden", children: G.bots.map((C) => {
                          const $e = Zn(C.status);
                          return /* @__PURE__ */ s(
                            "div",
                            {
                              className: "p-3 bg-[var(--background)] flex flex-wrap items-center justify-between gap-2",
                              children: [
                                /* @__PURE__ */ s("div", { children: [
                                  /* @__PURE__ */ s("div", { className: "font-bold text-[var(--foreground)]", children: [
                                    C.name,
                                    " ·",
                                    " ",
                                    /* @__PURE__ */ a("span", { className: "font-normal text-[var(--muted-foreground)]", children: C.role })
                                  ] }),
                                  /* @__PURE__ */ a("div", { className: "font-mono text-[11px] text-[var(--muted-foreground)] mt-0.5", children: C.mailbox }),
                                  /* @__PURE__ */ a("div", { className: "text-[11px] text-[var(--faint-foreground)] mt-0.5", children: C.e2Note })
                                ] }),
                                /* @__PURE__ */ a(
                                  "span",
                                  {
                                    className: `rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap shrink-0 ${$e.cls}`,
                                    children: $e.text
                                  }
                                )
                              ]
                            },
                            C.mailbox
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
    /* @__PURE__ */ a(Ht, { open: Mn, onOpenChange: O, children: /* @__PURE__ */ a(Wt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": l,
        "data-host-tokens": f ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            qt,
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
              children: /* @__PURE__ */ s(
                Zt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[92vw] max-w-lg max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ s(Gt, { className: "text-sm font-bold text-[var(--destructive)]", children: [
                        "停用并交接 · ",
                        g == null ? void 0 : g.name
                      ] }),
                      /* @__PURE__ */ a(Pt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭停用弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Rt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    g && /* @__PURE__ */ s("div", { className: "p-5 space-y-3.5 text-xs", children: [
                      /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3.5 text-[var(--warning-fg)] space-y-1", children: [
                        /* @__PURE__ */ s("div", { className: "font-bold", children: [
                          "确认停用对象：",
                          g.name,
                          "（",
                          g.internalId,
                          "）"
                        ] }),
                        /* @__PURE__ */ s("p", { children: [
                          "• 停用后仅暂停「",
                          g.name,
                          "」的代发与自动协调工作，不影响名下其他运行中的 Bot。"
                        ] }),
                        /* @__PURE__ */ s("p", { children: [
                          "• 岗位邮箱 ",
                          /* @__PURE__ */ a("strong", { children: g.mailbox }),
                          " 保持人工正常收发，不会被锁死。"
                        ] }),
                        /* @__PURE__ */ a("p", { children: "• 停用立即生效，即使暂不指定接任人也可以立刻停用。" })
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
                        /* @__PURE__ */ a(
                          "label",
                          {
                            htmlFor: "handover-successor-type",
                            className: "block font-semibold text-[var(--muted-foreground)] mb-1",
                            children: "指定接任安排（可选，未签收前不标记移交完成）"
                          }
                        ),
                        /* @__PURE__ */ s(
                          "select",
                          {
                            id: "handover-successor-type",
                            value: U,
                            onChange: (C) => {
                              const $e = C.target.value;
                              ae($e), $e === "human" && Pe(
                                `${xn(r.name, r.userId)}（人工值班接管）`
                              ), $e === "new_bot" && Pe("采购助手 Bot-2（独立新身份）");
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
                      U !== "none" && /* @__PURE__ */ s("div", { children: [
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
                            value: pe,
                            onChange: (C) => Pe(C.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("div", { className: "flex justify-end gap-2 pt-2", children: [
                        /* @__PURE__ */ a(Pt, { asChild: !0, children: /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                            children: "取消"
                          }
                        ) }),
                        /* @__PURE__ */ s(
                          "button",
                          {
                            type: "button",
                            disabled: u,
                            onClick: () => void zl(),
                            className: "rounded-[10px] bg-[var(--destructive-fill)] px-4 py-2 text-xs font-semibold text-[var(--destructive-foreground)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: [
                              "立即停用 ",
                              g.name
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
    /* @__PURE__ */ a(Ht, { open: K, onOpenChange: se, children: /* @__PURE__ */ a(Wt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": l,
        "data-host-tokens": f ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            qt,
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
              children: /* @__PURE__ */ s(
                Zt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[96vw] max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3 shrink-0", children: [
                      /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-3", children: [
                        /* @__PURE__ */ s(Gt, { className: "text-sm font-bold text-[var(--foreground)]", children: [
                          "Bot 电子名片 · ",
                          g == null ? void 0 : g.name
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
                            ].map((C) => /* @__PURE__ */ a(
                              "button",
                              {
                                type: "button",
                                role: "tab",
                                "aria-selected": B === C.id,
                                onClick: () => de(C.id),
                                className: `rounded-[8px] px-3 py-1 font-semibold whitespace-nowrap shrink-0 ${B === C.id ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"}`,
                                children: C.label
                              },
                              C.id
                            ))
                          }
                        )
                      ] }),
                      /* @__PURE__ */ a(Pt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭 Bot 电子名片弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Rt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    g && B === "visual" && /* @__PURE__ */ a(
                      Mo,
                      {
                        active: K && B === "visual",
                        targetType: "bot",
                        initialCanvas: (Ni = g.businessCard) == null ? void 0 : Ni.cardDesign,
                        seedInfo: {
                          orgName: g.org || (p == null ? void 0 : p.orgName) || "TorchLink",
                          displayName: ((Ci = g.businessCard) == null ? void 0 : Ci.displayName) || g.name,
                          roleTitle: ((_i = g.businessCard) == null ? void 0 : _i.roleTitle) || g.role,
                          mailbox: g.mailbox || `rfq-01@${(p == null ? void 0 : p.botSubdomain) || "torchling.com"}`,
                          verifyPhone: ((Si = g.businessCard) == null ? void 0 : Si.verifyPhone) || (p == null ? void 0 : p.independentVerifyPhone) || "021-5500-9000",
                          website: p == null ? void 0 : p.officialWebsite,
                          boundarySummary: ((Ei = g.businessCard) == null ? void 0 : Ei.boundarySummary) || (p == null ? void 0 : p.defaultBotBoundaryNote)
                        },
                        onSaveCanvas: jn,
                        onClose: () => se(!1)
                      }
                    ),
                    g && B === "signature" && /* @__PURE__ */ s("div", { className: "p-5 overflow-y-auto min-h-0 space-y-3 text-xs max-w-2xl", children: [
                      lr && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
                          children: lr
                        }
                      ),
                      /* @__PURE__ */ s("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-3", children: [
                        /* @__PURE__ */ s("div", { children: [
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
                              value: he,
                              onChange: (C) => re(C.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        /* @__PURE__ */ s("div", { children: [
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
                              value: rt,
                              onChange: (C) => Ye(C.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ s("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-3", children: [
                        /* @__PURE__ */ s("div", { children: [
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
                              value: ut,
                              onChange: (C) => St(C.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        /* @__PURE__ */ s("div", { children: [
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
                              value: y,
                              onChange: (C) => ee(C.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] })
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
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
                            value: Se,
                            onChange: (C) => Ue(C.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] leading-relaxed focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("label", { className: "inline-flex items-center gap-2 text-[var(--foreground)] cursor-pointer", children: [
                        /* @__PURE__ */ a(
                          "input",
                          {
                            type: "checkbox",
                            checked: He,
                            onChange: (C) => mt(C.target.checked),
                            className: "shrink-0"
                          }
                        ),
                        "写信/代拟自动附带此 Bot 签名档"
                      ] }),
                      /* @__PURE__ */ s("div", { className: "flex justify-end gap-2 pt-2", children: [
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
                            onClick: () => void Dl(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: "保存电子名片"
                          }
                        )
                      ] })
                    ] }),
                    g && B === "e2_preview" && /* @__PURE__ */ s("div", { className: "p-5 overflow-y-auto min-h-0 space-y-3 text-xs max-w-2xl", children: [
                      !1,
                      Nt ? /* @__PURE__ */ s(mr, { children: [
                        /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--dialog)] border border-[var(--border)] px-3 py-2 text-[var(--muted-foreground)]", children: [
                          /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: "声明性质：" }),
                          "企业自述（由",
                          " ",
                          Nt.publisherDomain,
                          " ",
                          "域名发布，未经第三方机构核验，不展示绿色权威认证勾）"
                        ] }),
                        /* @__PURE__ */ s(
                          "div",
                          {
                            "data-testid": "e2-status-card",
                            "data-tone": Nt.statusTone,
                            className: `rounded-[14px] border p-4 space-y-1.5 ${Nt.statusTone === "revoked" ? "border-[var(--destructive-border)] bg-[var(--destructive-bg)] text-[var(--destructive-fg)]" : Nt.statusTone === "unreachable" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]"}`,
                            children: [
                              /* @__PURE__ */ s("div", { className: "text-sm font-bold", children: [
                                Nt.botName,
                                " · ",
                                Nt.statusBanner
                              ] }),
                              /* @__PURE__ */ s("div", { children: [
                                "所属企业：",
                                Nt.org,
                                " ｜ 岗位邮箱：",
                                Nt.mailbox
                              ] }),
                              /* @__PURE__ */ a("p", { className: "opacity-90 leading-relaxed", children: Nt.scopeSummary }),
                              Nt.successorNote && /* @__PURE__ */ a("div", { className: "mt-2 rounded-[10px] bg-[var(--card)] border border-[var(--border)] px-3 py-1.5 text-[var(--foreground)]", children: Nt.successorNote })
                            ]
                          }
                        ),
                        /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--background)] p-3 space-y-1", children: [
                          /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)]", children: "已知撤销历史" }),
                          /* @__PURE__ */ a("ul", { className: "list-disc pl-4 space-y-1 text-[var(--muted-foreground)]", children: Nt.knownRevocationHistory.map((C) => /* @__PURE__ */ a("li", { children: C }, C)) })
                        ] }),
                        /* @__PURE__ */ a("div", { className: "text-[var(--muted-foreground)]", children: Nt.independentVerifyGuidance })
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
function Gn(t) {
  return t.split(/[,;，；\s]+/).map((e) => e.trim()).filter((e) => e.includes("@"));
}
function kb({
  open: t,
  preset: e,
  onOpenChange: r,
  onSentOrSaved: n,
  theme: o,
  hostTokensInherited: i,
  portalContainer: d
}) {
  var Nt, $n, Mn;
  const {
    adapter: l,
    session: f,
    controlPlaneHealth: u,
    resolvedTheme: h,
    hostTokensInherited: b
  } = dn(), m = o ?? h ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), N = i ?? b ?? !1, p = d ?? void 0, v = u.status === "offline", [w, E] = k([]), [$, M] = k([]), [j, _] = k(""), [S, P] = k(!1), [D, X] = k(!1), [K, se] = k(""), [B, de] = k("human"), [q, L] = k(""), [xe, oe] = k(""), [Z, fe] = k(""), [ne, We] = k(""), [Re, Ie] = k(""), [Ae, Ke] = k(""), [R, le] = k([]), [ye, be] = k(!1), [J, Le] = k(null), [Oe, Ve] = k({}), [at, Me] = k(!1), [we, T] = k(""), [W, ke] = k(!1), [qe, Ze] = k(!1), [Qe, lt] = k(!1), [I, F] = k(""), [G, ce] = k(!1), [Ge, ve] = k(!1), [Xe, et] = k(null), [tt, ot] = k(
    null
  ), Ct = zr({
    subject: "",
    body: "",
    attKey: "",
    senderKey: "human",
    sigText: ""
  }), Tt = zr(!1), ct = zr("");
  nt(() => {
    if (!t) return;
    let O = !0;
    return Promise.all([
      l.listBots(),
      l.listMailTemplates().catch(() => [])
    ]).then(([U, ae]) => {
      if (!O) return;
      E(U), M(ae);
      const pe = U.find((Pe) => Pe.status === "active");
      e != null && e.botId ? L(e.botId) : pe && L(pe.id);
    }), () => {
      O = !1;
    };
  }, [t, l, e == null ? void 0 : e.botId]);
  const Te = De(
    () => w.find((O) => O.id === q),
    [w, q]
  ), Be = De(
    () => xn(f.name, f.userId),
    [f.name, f.userId]
  ), Yt = De(
    () => B === "bot" || w.some((O) => O.status === "active" || O.status === "pending_approval"),
    [w, B]
  ), V = B === "bot" ? (Te == null ? void 0 : Te.mailbox) || "尚未选择代发 Bot" : f.mailboxAddress;
  nt(() => {
    var O, U;
    if (B !== "bot") {
      X(!1);
      return;
    }
    X(!!((O = Te == null ? void 0 : Te.businessCard) != null && O.autoAppendSignature && ((U = Te == null ? void 0 : Te.businessCard) != null && U.signatureText)));
  }, [B, Te == null ? void 0 : Te.id, (Nt = Te == null ? void 0 : Te.businessCard) == null ? void 0 : Nt.autoAppendSignature, ($n = Te == null ? void 0 : Te.businessCard) == null ? void 0 : $n.signatureText]), nt(() => {
    var Gr, jn;
    if (!t) {
      Tt.current = !1;
      return;
    }
    const O = !e || e.mode === "new" && !e.draftId, U = (e == null ? void 0 : e.to) ?? "", ae = (e == null ? void 0 : e.subject) ?? "", pe = (e == null ? void 0 : e.body) ?? "", Pe = e != null && e.attachments ? e.attachments.map((Bt) => ({ ...Bt })) : [], _e = O ? "human" : (e == null ? void 0 : e.senderMode) || "human", g = ((Gr = e == null ? void 0 : e.draftId) == null ? void 0 : Gr.trim()) || `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    ct.current = g, se(g), de(_e), oe(U), fe((e == null ? void 0 : e.cc) ?? ""), We(ae), Ie(pe), _(""), P(!1), Ke((e == null ? void 0 : e.quotedText) ?? ""), le(Pe), be(!!(e != null && e.botOriginated)), Le(null);
    const st = e != null && e.perVendorOverrides ? structuredClone(e.perVendorOverrides) : {}, dt = {};
    for (const [Bt, Kt] of Object.entries(st)) {
      const Bn = !!Kt.subjectCustomized, Dn = !!(Kt.bodyCustomized ?? (Kt.customized && !Kt.subjectCustomized && !Kt.attachmentsCustomized)), mn = !!Kt.attachmentsCustomized;
      dt[Bt] = {
        ...Kt,
        subjectCustomized: Bn,
        bodyCustomized: Dn,
        attachmentsCustomized: mn,
        customized: Bn || Dn || mn,
        // 未独立定制附件的收件人始终与草稿当前共用附件保持同步
        attachments: mn ? Kt.attachments.map((pn) => ({ ...pn })) : Pe.map((pn) => ({ ...pn }))
      };
    }
    const Cr = Gn(U), $r = (e == null ? void 0 : e.perVendorOverrides) !== void 0 && Cr.length >= 2 && Cr.some((Bt) => !dt[Bt]);
    Ve(dt), Me($r), T(Cr[0] || ""), ke(!1), Ze(!1), lt(!1), ce(!1), ve(!1), et(null), ot(
      $r ? {
        tone: "warn",
        text: "草稿分家数据恢复不完整，已禁止直接发送，请逐封核对并重新确认后再发。"
      } : null
    ), F(`idem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const Ut = e != null && e.botId ? w.find((Bt) => Bt.id === e.botId) : void 0, Zr = _e === "bot" && ((jn = Ut == null ? void 0 : Ut.businessCard) != null && jn.autoAppendSignature) ? Ut.businessCard.signatureText.trim() : "";
    Ct.current = {
      subject: ae,
      body: pe,
      attKey: Pe.map((Bt) => `${Bt.id}:${Bt.sha256}`).join(","),
      senderKey: _e === "bot" ? `bot:${(e == null ? void 0 : e.botId) || ""}` : "human",
      sigText: Zr
    }, Tt.current = !0;
  }, [t, e, l]);
  const $t = De(() => Gn(xe), [xe]), jt = De(
    () => R.map((O) => `${O.id}:${O.sha256}`).join(","),
    [R]
  ), gt = De(() => {
    var O, U;
    return B !== "bot" || !D ? "" : ((U = (O = Te == null ? void 0 : Te.businessCard) == null ? void 0 : O.signatureText) == null ? void 0 : U.trim()) || "";
  }, [B, D, Te]), kt = B === "bot" ? `bot:${q}` : "human";
  nt(() => {
    if (!t || !Tt.current) return;
    const O = Ct.current, U = O.subject !== ne, ae = O.body !== Re, pe = O.attKey !== jt, Pe = O.senderKey !== kt || O.sigText !== gt;
    !U && !ae && !pe && !Pe || (Ct.current = {
      subject: ne,
      body: Re,
      attKey: jt,
      senderKey: kt,
      sigText: gt
    }, Ve((_e) => {
      if (Object.keys(_e).length === 0) return _e;
      const g = {};
      for (const [st, dt] of Object.entries(_e)) {
        const Cr = U && !dt.subjectCustomized, $r = ae && !dt.bodyCustomized, Ut = pe && !dt.attachmentsCustomized;
        if (!Cr && !$r && !Ut && !Pe) {
          g[st] = dt;
          continue;
        }
        const Zr = dt.humanConfirmed;
        g[st] = {
          ...dt,
          subject: Cr ? ne : dt.subject,
          body: $r ? Re : dt.body,
          attachments: Ut ? R.map((Gr) => ({ ...Gr })) : dt.attachments,
          humanConfirmed: !1,
          // 共用附件变更或发件身份/Bot/签名档变更时，曾已确认或已定制项必须恢复为待重新核查
          needsRecheck: dt.needsRecheck || Ut && (Zr || dt.bodyCustomized || dt.subjectCustomized) || Pe && (Zr || dt.bodyCustomized || dt.subjectCustomized)
        };
      }
      return g;
    }));
  }, [
    t,
    ne,
    Re,
    jt,
    R,
    kt,
    gt
  ]);
  const _t = (O, U = !0) => {
    let ae = O;
    return gt && !ae.includes(gt) && (ae = ae.trim() ? `${ae.trimEnd()}

${gt}` : gt), U && Ae && (ae = `${ae}

--- 原邮件引文 ---
${Ae}`), ae;
  }, A = (O) => {
    var ae;
    if (_(O), !O) return;
    const U = $.find((pe) => pe.id === O);
    U && (We(U.subjectTemplate), Ie(U.bodyTemplate), ve(!0), B === "bot" && ((ae = Te == null ? void 0 : Te.businessCard) != null && ae.signatureText) && X(U.appendBotSignature), Ve((pe) => {
      if (Object.keys(pe).length === 0) return pe;
      const Pe = {};
      for (const [_e, g] of Object.entries(pe)) {
        const st = g.humanConfirmed || g.subjectCustomized || g.bodyCustomized;
        Pe[_e] = {
          ...g,
          subject: g.subjectCustomized ? g.subject : U.subjectTemplate,
          body: g.bodyCustomized ? g.body : U.bodyTemplate,
          humanConfirmed: !1,
          needsRecheck: g.needsRecheck || st
        };
      }
      return Pe;
    }));
  }, ue = (O) => {
    const U = {};
    for (const [ae, pe] of Object.entries(O)) {
      const Pe = {};
      pe.subjectCustomized && (Pe.subject = pe.subject), pe.bodyCustomized && (Pe.body = _t(pe.body, !1)), pe.attachmentsCustomized && (Pe.attachments = pe.attachments), Object.keys(Pe).length > 0 && (U[ae] = Pe);
    }
    return U;
  }, he = De(
    () => JSON.stringify(
      Object.entries(Oe).map(([O, U]) => [
        O,
        U.subjectCustomized,
        U.bodyCustomized,
        U.attachmentsCustomized,
        U.subject,
        U.body,
        U.attachments.map((ae) => `${ae.id}:${ae.sha256}`),
        U.needsRecheck
      ])
    ),
    [Oe]
  );
  nt(() => {
    if (!t) return;
    if ($t.length === 0) {
      Le(null);
      return;
    }
    let O = !1;
    const U = ue(Oe);
    return l.preSendCheck({
      draftId: K,
      threadId: e == null ? void 0 : e.threadId,
      senderMode: B,
      botId: B === "bot" ? q : void 0,
      recipients: $t,
      cc: Z ? Gn(Z) : [],
      subject: ne,
      body: _t(Re, !0),
      quotedText: Ae,
      attachments: R,
      perVendorOverrides: Object.keys(U).length ? U : void 0
    }).then((ae) => {
      O || (Le(ae), ae.isCrossVendorRfq && (Ve((pe) => {
        const Pe = {};
        for (const _e of ae.isolatedPreviews) {
          const g = pe[_e.recipientEmail];
          g ? Pe[_e.recipientEmail] = {
            ...g,
            subject: g.subjectCustomized ? g.subject : ne,
            body: g.bodyCustomized ? g.body : Re,
            attachments: g.attachmentsCustomized ? g.attachments : _e.attachments.map((st) => ({ ...st })),
            systemChecked: _e.systemChecked
          } : Pe[_e.recipientEmail] = {
            subject: ne,
            body: Re,
            attachments: _e.attachments.map((st) => ({ ...st })),
            customized: !1,
            subjectCustomized: !1,
            bodyCustomized: !1,
            attachmentsCustomized: !1,
            systemChecked: _e.systemChecked,
            humanConfirmed: !1,
            needsRecheck: !1
          };
        }
        return Pe;
      }), T(
        (pe) => {
          var Pe;
          return ae.isolatedPreviews.some((_e) => _e.recipientEmail === pe) ? pe : ((Pe = ae.isolatedPreviews[0]) == null ? void 0 : Pe.recipientEmail) || "";
        }
      )));
    }), () => {
      O = !0;
    };
  }, [
    t,
    l,
    K,
    e == null ? void 0 : e.threadId,
    B,
    q,
    $t.join(","),
    Z,
    ne,
    Re,
    gt,
    Ae,
    jt,
    he
  ]);
  const re = De(
    () => $.find((O) => O.id === j) ?? null,
    [$, j]
  ), rt = De(() => {
    if (!(re != null && re.visualDesign)) return null;
    try {
      return Gs(re.visualDesign);
    } catch {
      return null;
    }
  }, [re]), Ye = () => {
    var U, ae;
    const O = K.trim() || ct.current || ((U = e == null ? void 0 : e.draftId) == null ? void 0 : U.trim()) || `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    return ct.current || (ct.current = O), {
      id: O,
      mode: (e == null ? void 0 : e.mode) || "new",
      threadId: (ae = e == null ? void 0 : e.threadId) != null && ae.trim() ? e.threadId.trim() : void 0,
      senderMode: B,
      // Bug-3 fix: NEVER pass empty string botId (triggers PG FK violation on compose_drafts.bot_id)
      botId: B === "bot" && q.trim() ? q.trim() : void 0,
      to: xe ?? "",
      cc: Z.trim() ? Z.trim() : void 0,
      subject: ne ?? "",
      body: Re ?? "",
      quotedText: Ae.trim() ? Ae : void 0,
      attachments: R,
      botOriginated: ye,
      approvedByHuman: !1,
      // P0-1：完整持久化每封独立正文、独立附件与审核状态
      perVendorOverrides: Object.keys(Oe).length > 0 ? Oe : void 0
    };
  }, ut = !!(xe.trim() || ne.trim() || Re.trim() || R.length > 0);
  nt(() => {
    if (!t || !Ge || !ut || v) return;
    let O = !1;
    const U = setTimeout(() => {
      const ae = Ye();
      l.saveDraft(ae).then((pe) => {
        O || (pe != null && pe.id && pe.id !== ct.current && (ct.current = pe.id, se(pe.id)), et("已自动保存草稿"), ve(!1), n({ savedDraftId: (pe == null ? void 0 : pe.id) || ae.id }));
      }).catch((pe) => {
        if (O) return;
        const Pe = pe instanceof Error && pe.message ? `（${pe.message}）` : "";
        et(`自动保存失败${Pe}，请点击“存草稿”重试`);
      });
    }, 600);
    return () => {
      O = !0, clearTimeout(U);
    };
  }, [
    t,
    Ge,
    ut,
    v,
    K,
    B,
    q,
    xe,
    Z,
    ne,
    Re,
    jt,
    he
  ]);
  const St = (O, U, ae) => {
    ve(!0), Ve((pe) => {
      const Pe = pe[O] || {
        subject: ne,
        body: Re,
        attachments: R.map((st) => ({ ...st })),
        customized: !1,
        subjectCustomized: !1,
        bodyCustomized: !1,
        attachmentsCustomized: !1,
        systemChecked: !0,
        humanConfirmed: !1,
        needsRecheck: !1
      }, _e = U === "subject" ? !0 : Pe.subjectCustomized, g = U === "body" ? !0 : Pe.bodyCustomized;
      return {
        ...pe,
        [O]: {
          ...Pe,
          [U]: ae,
          subjectCustomized: _e,
          bodyCustomized: g,
          customized: _e || g || Pe.attachmentsCustomized,
          // 改一封仅要求该封重审，且重置本人确认（不影响其他已确认封，也不固化未改过的附件）
          needsRecheck: !0,
          humanConfirmed: !1
        }
      };
    });
  }, y = async (O) => {
    const U = Oe[O];
    if (!U) return;
    const ae = U.subjectCustomized ? U.subject : ne, pe = U.bodyCustomized ? U.body : Re, Pe = U.attachmentsCustomized ? U.attachments : R, _e = await l.preSendCheck({
      draftId: K,
      senderMode: B,
      botId: B === "bot" ? q : void 0,
      recipients: [O],
      subject: ae,
      body: _t(pe, !1),
      attachments: Pe
    });
    ve(!0), Ve((g) => ({
      ...g,
      [O]: {
        ...g[O],
        subject: ae,
        body: pe,
        attachments: Pe.map((st) => ({ ...st })),
        needsRecheck: !1,
        systemChecked: _e.canSendImmediately,
        humanConfirmed: _e.canSendImmediately
      }
    })), _e.highRiskDualApproval && Le(
      (g) => g ? {
        ...g,
        canSendImmediately: !1,
        blockedReason: _e.blockedReason,
        highRiskDualApproval: _e.highRiskDualApproval
      } : _e
    );
  }, ee = (O) => {
    ve(!0), Me(!1), Ve((U) => {
      const ae = U[O];
      return !ae || ae.needsRecheck || !ae.systemChecked ? U : {
        ...U,
        [O]: {
          ...ae,
          humanConfirmed: !0
        }
      };
    });
  }, Se = !!(J != null && J.isCrossVendorRfq && J.isolatedPreviews.length >= 2), Ue = Se && Object.values(Oe).some((O) => O.needsRecheck), He = !Se || J.isolatedPreviews.length > 0 && J.isolatedPreviews.every((O) => {
    const U = Oe[O.recipientEmail];
    return !!(U && U.systemChecked && !U.needsRecheck && U.humanConfirmed);
  }), mt = async () => {
    try {
      const O = await l.saveDraft(Ye());
      return ve(!1), et("草稿已保存"), ot({ tone: "info", text: "草稿已保存（含分家独立内容与审核状态），可在草稿箱继续编辑。" }), n({ savedDraftId: O.id, message: "草稿已保存" }), !0;
    } catch (O) {
      return ot({
        tone: "error",
        text: O instanceof Error ? `保存草稿失败：${O.message}` : "保存草稿失败，已保留窗口防丢稿"
      }), !1;
    }
  }, lr = async (O) => {
    if (O) {
      r(!0);
      return;
    }
    Ge && ut && !G && !await mt() || r(!1);
  }, pt = () => {
    ve(!0);
    const O = {
      id: `att_local_${Date.now()}`,
      name: `询价技术参数说明_${R.length + 1}.pdf`,
      sizeLabel: "128 KB",
      sha256: "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae",
      contentType: "application/pdf"
    };
    le((U) => [...U, O]);
  }, At = async () => {
    if (!(Qe || G || v)) {
      if ($t.length === 0) {
        ot({ tone: "error", text: "请先填写至少一个有效的收件人邮箱地址。" });
        return;
      }
      if (at) {
        ot({
          tone: "warn",
          text: "草稿恢复不完整，已禁止发送，请逐封核对并确认后再发。"
        });
        return;
      }
      if (Ue) {
        ot({
          tone: "warn",
          text: "您修改了其中一封独立询价邮件，请先完成该封核查后再发送。"
        });
        return;
      }
      if (!He) {
        ot({
          tone: "warn",
          text: "跨供应商询价需逐封点开并完成“本人确认本封”后方可发送。"
        });
        return;
      }
      lt(!0), ot(null);
      try {
        const O = ue(Oe), U = await l.preSendCheck({
          draftId: K,
          threadId: e == null ? void 0 : e.threadId,
          senderMode: B,
          botId: B === "bot" ? q : void 0,
          recipients: $t,
          cc: Z ? Gn(Z) : [],
          subject: ne || "(无主题)",
          body: _t(Re, !0),
          quotedText: Ae,
          attachments: R,
          perVendorOverrides: Object.keys(O).length ? O : void 0
        });
        if (!U.canSendImmediately) {
          Le(U), ot({ tone: "warn", text: U.blockedReason || "发前核查未通过，已暂停发送" });
          return;
        }
        const ae = [];
        let pe = !1;
        for (const Pe of U.isolatedPreviews) {
          const _e = Pe.approvalFreeze;
          if (!_e) {
            ot({ tone: "warn", text: "缺少审批冻结快照，已拦截发送。" });
            return;
          }
          const g = await l.sendMailAction(_e.actionId, {
            approval_id: _e.approvalId,
            expected_binding_digest: _e.bindingDigest,
            idempotency_key: `${I}:${Pe.recipientEmail}`,
            fencing_epoch: _e.fencingEpoch
          });
          if (g.blocked) {
            ot({ tone: "warn", text: g.message });
            return;
          }
          g.actions.some((st) => st.state === "in_flight_unknown") && (pe = !0);
          for (const st of g.createdThreads)
            ae.push(st.id);
        }
        if (ve(!1), pe) {
          ce(!0), ot({
            tone: "warn",
            text: fo
          }), n({
            createdThreadId: ae[0],
            message: fo
          });
          return;
        }
        n({
          createdThreadId: ae[0],
          message: U.isCrossVendorRfq ? `已按单家隔离原则分别发送 ${ae.length} 封独立询价邮件` : "邮件已提交，服务商已受理"
        }), r(!1);
      } catch (O) {
        ot({
          tone: "error",
          text: O instanceof Error ? O.message : "发送失败，请稍后再试"
        });
      } finally {
        lt(!1);
      }
    }
  }, La = (e == null ? void 0 : e.mode) === "reply" ? "回复邮件" : (e == null ? void 0 : e.mode) === "reply_all" ? "全部回复" : (e == null ? void 0 : e.mode) === "forward" ? "转发邮件" : "写邮件";
  return /* @__PURE__ */ a(Ht, { open: t, onOpenChange: (O) => void lr(O), children: /* @__PURE__ */ a(Wt, { container: p, children: /* @__PURE__ */ s(
    "div",
    {
      className: "torchlink-mount-root",
      "data-torchling-theme": "v3",
      "data-theme": m,
      "data-host-tokens": N ? "inherited" : "fallback",
      children: [
        /* @__PURE__ */ a(
          qt,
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
            children: /* @__PURE__ */ s(
              Zt,
              {
                "aria-describedby": void 0,
                className: "relative pointer-events-auto w-[95vw] max-w-2xl max-h-[90vh] flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl",
                style: { position: "relative", pointerEvents: "auto" },
                children: [
                  /* @__PURE__ */ s("div", { className: "shrink-0 flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 min-w-0", children: [
                      /* @__PURE__ */ a(Gt, { className: "text-sm font-bold text-[var(--foreground)]", children: La }),
                      ye && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--info-bg)] border border-[var(--info-border)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--info-fg)]", children: "由助手起草，等你确认" }),
                      Xe && /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--muted-foreground)]", children: Xe })
                    ] }),
                    /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        "aria-label": "关闭写信窗口",
                        onClick: () => void lr(!1),
                        className: "rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                        children: /* @__PURE__ */ a(Rt, { className: "w-4 h-4 shrink-0" })
                      }
                    )
                  ] }),
                  /* @__PURE__ */ s(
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
                        Yt ? /* @__PURE__ */ s("div", { className: "space-y-2", children: [
                          /* @__PURE__ */ s(
                            "div",
                            {
                              "data-testid": "compose-sender-selector-row",
                              className: `grid grid-cols-1 gap-3 ${B === "bot" ? "sm:grid-cols-2" : ""}`,
                              children: [
                                /* @__PURE__ */ s("div", { children: [
                                  /* @__PURE__ */ a(
                                    "label",
                                    {
                                      htmlFor: "compose-sender-mode",
                                      className: "block text-xs font-semibold text-[var(--muted-foreground)] mb-1",
                                      children: "发件身份"
                                    }
                                  ),
                                  /* @__PURE__ */ s(
                                    "select",
                                    {
                                      id: "compose-sender-mode",
                                      value: B,
                                      onChange: (O) => {
                                        de(O.target.value), ve(!0);
                                      },
                                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                                      children: [
                                        /* @__PURE__ */ s("option", { value: "human", children: [
                                          "我本人发送（",
                                          Be,
                                          "）"
                                        ] }),
                                        /* @__PURE__ */ a("option", { value: "bot", children: "使用协作 Bot 代发" })
                                      ]
                                    }
                                  )
                                ] }),
                                B === "bot" && /* @__PURE__ */ s("div", { children: [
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
                                        L(O.target.value), ve(!0);
                                      },
                                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                                      children: w.map((O) => /* @__PURE__ */ s("option", { value: O.id, children: [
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
                          /* @__PURE__ */ s(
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
                        ] }) : /* @__PURE__ */ s("div", { className: "space-y-1", children: [
                          /* @__PURE__ */ a("div", { className: "text-xs font-semibold text-[var(--muted-foreground)]", children: "发件身份" }),
                          /* @__PURE__ */ s(
                            "div",
                            {
                              "data-testid": "compose-single-sender-identity",
                              className: "flex flex-wrap items-center gap-x-2 gap-y-1 w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]",
                              children: [
                                /* @__PURE__ */ a("span", { className: "inline-flex items-center rounded-md bg-[var(--primary-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--gold-fg)] shrink-0", children: Be }),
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
                        (J == null ? void 0 : J.botNotApprovedError) && /* @__PURE__ */ s(
                          "div",
                          {
                            role: "alert",
                            className: "flex items-start gap-2 rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3.5 py-2.5 text-xs text-[var(--destructive-fg)]",
                            children: [
                              /* @__PURE__ */ a(dl, { className: "w-4 h-4 shrink-0 mt-0.5 text-[var(--destructive)]" }),
                              /* @__PURE__ */ a("span", { children: J.botNotApprovedError })
                            ]
                          }
                        ),
                        /* @__PURE__ */ s("div", { children: [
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
                                oe(O.target.value), ve(!0);
                              },
                              placeholder: "例如：sales@huaneng.example",
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        Z && /* @__PURE__ */ s("div", { children: [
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
                                fe(O.target.value), ve(!0);
                              },
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        $.length > 0 && /* @__PURE__ */ s("div", { className: "space-y-2 rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] px-3 py-2", children: [
                          /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
                            /* @__PURE__ */ a(
                              "label",
                              {
                                htmlFor: "compose-template-select",
                                className: "text-xs font-semibold text-[var(--muted-foreground)] shrink-0",
                                children: "套用模板"
                              }
                            ),
                            /* @__PURE__ */ s(
                              "select",
                              {
                                id: "compose-template-select",
                                "aria-label": "套用邮件模板",
                                value: j,
                                onChange: (O) => {
                                  A(O.target.value), P(!1);
                                },
                                className: "flex-1 min-w-[180px] rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                                children: [
                                  /* @__PURE__ */ a("option", { value: "", children: "选择常用邮件模板（一键填充主题与正文）..." }),
                                  $.map((O) => /* @__PURE__ */ s("option", { value: O.id, children: [
                                    O.name,
                                    O.visualDesign ? " [品牌视觉信纸]" : "",
                                    " — ",
                                    O.subjectTemplate
                                  ] }, O.id))
                                ]
                              }
                            ),
                            rt && /* @__PURE__ */ s(
                              "button",
                              {
                                type: "button",
                                onClick: () => P((O) => !O),
                                className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--gold-border)] bg-[var(--gold-bg)] px-2.5 py-1.5 text-xs font-semibold text-[var(--gold-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
                                children: [
                                  /* @__PURE__ */ a(Ea, { className: "w-3.5 h-3.5 shrink-0" }),
                                  S ? "收起视觉信纸预览" : "预览视觉信纸"
                                ]
                              }
                            )
                          ] }),
                          S && rt && /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-2", children: /* @__PURE__ */ a(
                            "iframe",
                            {
                              title: "写信视觉信纸预览",
                              sandbox: "",
                              referrerPolicy: "no-referrer",
                              srcDoc: rt,
                              className: "w-full h-[260px] rounded border border-[var(--border)] bg-white"
                            }
                          ) })
                        ] }),
                        /* @__PURE__ */ s("div", { children: [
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
                              value: ne,
                              onChange: (O) => {
                                We(O.target.value), ve(!0);
                              },
                              placeholder: "请输入邮件主题",
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        /* @__PURE__ */ s("div", { children: [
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
                                Ie(O.target.value), ve(!0);
                              },
                              placeholder: "请输入邮件内容...",
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] leading-relaxed focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        B === "bot" && ((Mn = Te == null ? void 0 : Te.businessCard) == null ? void 0 : Mn.signatureText) && /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--jade-border)] bg-[var(--jade-bg)] p-3 space-y-2 text-xs", children: [
                          /* @__PURE__ */ s("label", { className: "inline-flex items-center gap-2 font-semibold text-[var(--jade-fg)] cursor-pointer", children: [
                            /* @__PURE__ */ a(
                              "input",
                              {
                                type: "checkbox",
                                "aria-label": "附带 Bot 电子名片签名档",
                                checked: D,
                                onChange: (O) => {
                                  X(O.target.checked), ve(!0);
                                },
                                className: "shrink-0"
                              }
                            ),
                            "附带 Bot 电子名片签名档（",
                            Te.name,
                            " · ",
                            Te.mailbox,
                            "）"
                          ] }),
                          D && /* @__PURE__ */ a(
                            "pre",
                            {
                              "data-testid": "compose-bot-signature-preview",
                              className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-3 py-2 font-sans text-[11px] text-[var(--muted-foreground)] whitespace-pre-wrap leading-relaxed",
                              children: Te.businessCard.signatureText
                            }
                          )
                        ] }),
                        Ae && /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-3 text-xs text-[var(--muted-foreground)]", children: [
                          /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "原邮件引文预览" }),
                          /* @__PURE__ */ a("div", { className: "whitespace-pre-wrap line-clamp-4", children: Ae })
                        ] }),
                        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
                          /* @__PURE__ */ s(
                            "button",
                            {
                              type: "button",
                              onClick: pt,
                              className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                              children: [
                                /* @__PURE__ */ a(ol, { className: "w-3.5 h-3.5 shrink-0" }),
                                "添加询价附件"
                              ]
                            }
                          ),
                          R.map((O) => /* @__PURE__ */ s(
                            "span",
                            {
                              className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-2.5 py-1 text-xs text-[var(--foreground)]",
                              children: [
                                /* @__PURE__ */ a(Ta, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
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
                                      ve(!0), le((U) => U.filter((ae) => ae.id !== O.id));
                                    },
                                    className: "text-[var(--faint-foreground)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                                    children: /* @__PURE__ */ a(Rt, { className: "w-3 h-3 shrink-0" })
                                  }
                                )
                              ]
                            },
                            O.id
                          ))
                        ] }),
                        Se && J && /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--info-border)] bg-[var(--info-bg)] p-4 space-y-3", children: [
                          /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                            /* @__PURE__ */ s("div", { className: "text-xs font-bold text-[var(--info-fg)]", children: [
                              "将分别发送 ",
                              J.isolatedPreviews.length,
                              " 封 · 逐封查看（单家完全隔离）"
                            ] }),
                            /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--info-fg)] opacity-90", children: "每家仅见本方地址、引文与附件；需逐封查看并由本人确认后方可发送" })
                          ] }),
                          /* @__PURE__ */ a("div", { className: "flex flex-wrap gap-1.5", role: "tablist", "aria-label": "逐封独立预览", children: J.isolatedPreviews.map((O, U) => {
                            const ae = Oe[O.recipientEmail], pe = we === O.recipientEmail;
                            return /* @__PURE__ */ s(
                              "button",
                              {
                                type: "button",
                                role: "tab",
                                "aria-selected": pe,
                                onClick: () => T(O.recipientEmail),
                                className: `inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium border whitespace-nowrap shrink-0 ${pe ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" : "bg-[var(--card)] text-[var(--foreground)] border-[var(--input)] hover:bg-[var(--muted)]"}`,
                                children: [
                                  /* @__PURE__ */ s("span", { children: [
                                    "第 ",
                                    U + 1,
                                    " 封 · ",
                                    O.vendorName
                                  ] }),
                                  ae != null && ae.needsRecheck ? /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--warning-bg)] text-[var(--warning-fg)] px-1.5 text-[10px]", children: "需重审" }) : ae != null && ae.humanConfirmed ? /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-0.5 text-[10px] opacity-95", children: [
                                    /* @__PURE__ */ a(ri, { className: "w-3 h-3 shrink-0" }),
                                    "本人已确认"
                                  ] }) : /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--muted)] text-[var(--muted-foreground)] px-1.5 text-[10px]", children: "待本人确认" })
                                ]
                              },
                              O.recipientEmail
                            );
                          }) }),
                          we && Oe[we] && /* @__PURE__ */ s(
                            "div",
                            {
                              role: "tabpanel",
                              className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-3.5 space-y-2.5",
                              children: [
                                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 text-xs", children: [
                                  /* @__PURE__ */ s("span", { className: "font-semibold text-[var(--foreground)]", children: [
                                    "独立收件人：",
                                    we
                                  ] }),
                                  /* @__PURE__ */ s("span", { className: "text-[11px] text-[var(--muted-foreground)]", children: [
                                    "系统检查：",
                                    Oe[we].systemChecked ? "已通过" : "未通过",
                                    " ｜ 本人确认：",
                                    Oe[we].humanConfirmed ? "已确认" : "待确认"
                                  ] })
                                ] }),
                                /* @__PURE__ */ s("div", { children: [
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
                                      value: Oe[we].subject,
                                      onChange: (O) => St(we, "subject", O.target.value),
                                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                                    }
                                  )
                                ] }),
                                /* @__PURE__ */ s("div", { children: [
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
                                      value: Oe[we].body,
                                      onChange: (O) => St(we, "body", O.target.value),
                                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                                    }
                                  )
                                ] }),
                                gt && /* @__PURE__ */ s(
                                  "div",
                                  {
                                    "data-testid": "vendor-effective-signature-preview",
                                    className: "rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-2.5 py-2 text-[11px] text-[var(--jade-fg)]",
                                    children: [
                                      /* @__PURE__ */ a("div", { className: "font-semibold mb-1", children: "本封发送时自动附带的 Bot 电子名片签名档预览" }),
                                      /* @__PURE__ */ a("pre", { className: "font-sans whitespace-pre-wrap leading-relaxed opacity-90", children: gt })
                                    ]
                                  }
                                ),
                                Oe[we].attachments.length > 0 && /* @__PURE__ */ s("div", { className: "flex flex-wrap gap-1.5 text-[11px] text-[var(--muted-foreground)]", children: [
                                  /* @__PURE__ */ a("span", { children: "本封附件：" }),
                                  Oe[we].attachments.map((O) => /* @__PURE__ */ a(
                                    "span",
                                    {
                                      className: "rounded bg-[var(--muted)] px-2 py-0.5 font-medium text-[var(--foreground)]",
                                      children: O.name
                                    },
                                    O.id
                                  ))
                                ] }),
                                Oe[we].needsRecheck ? /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--warning-bg)] border border-[var(--warning-border)] px-3 py-2 text-xs text-[var(--warning-fg)]", children: [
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
                                ] }) : Oe[we].humanConfirmed ? null : /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--info-bg)] border border-[var(--info-border)] px-3 py-2 text-xs text-[var(--info-fg)]", children: [
                                  /* @__PURE__ */ a("span", { children: "请核对本封地址、正文与附件后，点击确认本封内容。" }),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      onClick: () => ee(we),
                                      className: "rounded-[10px] bg-[var(--primary)] px-2.5 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                                      children: "本人确认本封"
                                    }
                                  )
                                ] })
                              ]
                            }
                          )
                        ] }),
                        (J == null ? void 0 : J.highRiskDualApproval) && /* @__PURE__ */ s(
                          "div",
                          {
                            role: "alert",
                            className: "rounded-[14px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3.5 text-xs text-[var(--warning-fg)] space-y-2",
                            children: [
                              /* @__PURE__ */ s("div", { className: "flex items-start justify-between gap-2", children: [
                                /* @__PURE__ */ s("div", { className: "flex items-start gap-2", children: [
                                  /* @__PURE__ */ a(Ra, { className: "w-4 h-4 text-[var(--warning)] shrink-0 mt-0.5" }),
                                  /* @__PURE__ */ s("div", { children: [
                                    /* @__PURE__ */ a("div", { className: "font-semibold", children: "这句话可能表示同意留货，已暂停自动回复与直接发送" }),
                                    /* @__PURE__ */ s("p", { className: "mt-1 opacity-90", children: [
                                      "已同步提交",
                                      " ",
                                      /* @__PURE__ */ a("strong", { children: J.highRiskDualApproval.routedTo.join(" 与 ") }),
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
                                    children: W ? "收起原话" : "查看原话"
                                  }
                                )
                              ] }),
                              W && /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--warning-border)] px-3 py-2 text-xs text-[var(--foreground)]", children: [
                                "触发原话：",
                                J.highRiskDualApproval.originalQuote
                              ] })
                            ]
                          }
                        ),
                        tt && /* @__PURE__ */ a(
                          "div",
                          {
                            role: "status",
                            className: `rounded-[10px] border px-3.5 py-2.5 text-xs ${tt.tone === "error" ? "border-[var(--destructive-border)] bg-[var(--destructive-bg)] text-[var(--destructive-fg)]" : tt.tone === "warn" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]"}`,
                            children: tt.text
                          }
                        )
                      ]
                    }
                  ),
                  /* @__PURE__ */ s(
                    "div",
                    {
                      "data-testid": "compose-dialog-footer",
                      className: "shrink-0 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] bg-[var(--dialog)] px-5 py-3",
                      children: [
                        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-3 text-xs text-[var(--muted-foreground)]", children: [
                          /* @__PURE__ */ a("span", { children: B === "bot" && Te ? `由 ${Te.name} 起草/代发，需您明确点击确认` : "由您本人身份发送" }),
                          !1
                        ] }),
                        /* @__PURE__ */ s("div", { className: "flex items-center gap-2 shrink-0", children: [
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              onClick: () => void mt(),
                              className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                              children: "存草稿"
                            }
                          ),
                          /* @__PURE__ */ s(
                            "button",
                            {
                              type: "button",
                              disabled: v || Qe || G || at || !!(J != null && J.highRiskDualApproval) || !!(J != null && J.botNotApprovedError) || Ue || !He,
                              onClick: () => void At(),
                              className: "inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
                              children: [
                                /* @__PURE__ */ a(sl, { className: "w-3.5 h-3.5 shrink-0" }),
                                G ? "正在核对，请勿重发" : v ? "控制面离线 · 暂停发送" : Se && J ? `分别发送 ${J.isolatedPreviews.length} 封` : "发送邮件"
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
function zs({
  health: t,
  onRetry: e,
  defaultOpenEscapeCard: r = !1
}) {
  const [n, o] = k(r);
  return t.status !== "offline" ? null : /* @__PURE__ */ s(mr, { children: [
    /* @__PURE__ */ s(
      "div",
      {
        role: "alert",
        className: "flex flex-wrap items-center justify-between gap-3 bg-[var(--destructive-fill)] px-4 py-2 text-xs text-[var(--destructive-foreground)] shrink-0",
        children: [
          /* @__PURE__ */ s("div", { className: "flex items-center gap-2 font-semibold min-w-0", children: [
            /* @__PURE__ */ a(ms, { className: "w-4 h-4 shrink-0" }),
            /* @__PURE__ */ a("span", { children: t.offlineMessage || "连接已中断 · 界面离线不代表 Bot 已停发" }),
            /* @__PURE__ */ s("span", { className: "font-normal opacity-90", children: [
              "（上次心跳：",
              t.lastHeartbeatAt,
              "）"
            ] })
          ] }),
          /* @__PURE__ */ s("div", { className: "flex items-center gap-2 shrink-0", children: [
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
        children: /* @__PURE__ */ s(
          "div",
          {
            role: "dialog",
            "aria-modal": "true",
            "aria-label": "服务商后台应急逃生卡",
            className: "w-full max-w-lg rounded-[14px] border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] shadow-2xl overflow-hidden",
            children: [
              /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-5 py-3.5", children: [
                /* @__PURE__ */ s("div", { className: "flex items-center gap-2 text-sm font-bold text-[var(--destructive-fg)]", children: [
                  /* @__PURE__ */ a(ms, { className: "w-4 h-4 text-[var(--destructive)] shrink-0" }),
                  "服务商后台应急逃生卡（预缓存 · 零明文凭据）"
                ] }),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    "aria-label": "关闭逃生卡",
                    onClick: () => o(!1),
                    className: "rounded-lg p-1 text-[var(--destructive-fg)] hover:opacity-80 whitespace-nowrap shrink-0",
                    children: /* @__PURE__ */ a(Rt, { className: "w-4 h-4 shrink-0" })
                  }
                )
              ] }),
              /* @__PURE__ */ s("div", { className: "p-5 space-y-3.5 text-xs text-[var(--muted-foreground)]", children: [
                /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3.5 py-2.5 text-[var(--warning-fg)] font-medium", children: "连接已中断 · 界面离线不代表 Bot 已停发。离线期间当前界面写操作已暂停，请直接登录服务商后台核对已发箱或撤销客户端授权。" }),
                /* @__PURE__ */ s("div", { className: "space-y-1", children: [
                  /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)]", children: t.escapeCard.providerName }),
                  /* @__PURE__ */ s("div", { className: "text-[var(--faint-foreground)]", children: [
                    "预缓存时间：",
                    t.escapeCard.cachedAt,
                    " · ",
                    t.escapeCard.note
                  ] })
                ] }),
                /* @__PURE__ */ s("div", { className: "flex flex-wrap gap-2", children: [
                  /* @__PURE__ */ s(
                    "a",
                    {
                      href: t.escapeCard.webmailUrl,
                      target: "_blank",
                      rel: "noreferrer noopener",
                      className: "inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-3.5 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                      children: [
                        /* @__PURE__ */ a(Ao, { className: "w-3.5 h-3.5 shrink-0" }),
                        "前往服务商网页邮箱"
                      ]
                    }
                  ),
                  /* @__PURE__ */ s(
                    "a",
                    {
                      href: t.escapeCard.adminConsoleUrl,
                      target: "_blank",
                      rel: "noreferrer noopener",
                      className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                      children: [
                        /* @__PURE__ */ a(Ao, { className: "w-3.5 h-3.5 shrink-0" }),
                        "前往企业邮管理后台"
                      ]
                    }
                  )
                ] }),
                /* @__PURE__ */ a("ol", { className: "list-decimal pl-4 space-y-1.5 text-[var(--muted-foreground)]", children: t.escapeCard.emergencySteps.map((i) => /* @__PURE__ */ a("li", { children: i }, i)) })
              ] })
            ]
          }
        )
      }
    )
  ] });
}
function to() {
  return typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}
function ro() {
  if (typeof window > "u" || typeof document > "u") return !1;
  try {
    return window.getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim().length > 0;
  } catch {
    return !1;
  }
}
function Bl(t) {
  const [e, r] = k(to), [n, o] = k(ro);
  return nt(() => {
    if (typeof document > "u" || (o(ro()), t) || (r(to()), typeof MutationObserver > "u")) return;
    const i = new MutationObserver(() => {
      r(to()), o(ro());
    });
    return i.observe(document.documentElement, {
      attributes: !0,
      attributeFilter: ["data-theme", "style", "class"]
    }), () => i.disconnect();
  }, [t]), {
    resolvedTheme: t ?? e,
    hostTokensInherited: t ? !1 : n
  };
}
function Nb({
  adapter: t,
  onNavigateToHostOrgBot: e
}) {
  const [r, n] = k([]), [o, i] = k(!0), [d, l] = k(null);
  return nt(() => {
    let f = !1;
    return i(!0), t.listBots().then((u) => {
      f || (n(u), l(null));
    }).catch((u) => {
      f || l(u instanceof Error ? u.message : "加载企业名片与交接记录失败");
    }).finally(() => {
      f || i(!1);
    }), () => {
      f = !0;
    };
  }, [t]), /* @__PURE__ */ s(
    "div",
    {
      "data-testid": "embedded-verification-ledger",
      className: "h-full overflow-y-auto bg-[var(--background)] p-5 space-y-4",
      children: [
        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
          /* @__PURE__ */ s("div", { children: [
            /* @__PURE__ */ a("h2", { className: "text-sm font-bold text-[var(--foreground)]", children: "企业名片与交接记录" }),
            /* @__PURE__ */ a("p", { className: "text-xs text-[var(--muted-foreground)] mt-0.5", children: "成员邮箱的创建、审批与停用由组织管理统一维护；此处可查看对外名片状态与历史交接记录。" })
          ] }),
          e && /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => e(),
              className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
              children: [
                "前往组织管理",
                /* @__PURE__ */ a(us, { className: "w-3.5 h-3.5 shrink-0" })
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
            (b) => yn(b.state)
          ).length;
          return /* @__PURE__ */ s(
            "div",
            {
              className: "rounded-[14px] bg-[var(--card)] p-4 shadow-[var(--shadow-card)] space-y-2 text-xs",
              children: [
                /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
                  /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                    /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)] truncate", children: f.name }),
                    /* @__PURE__ */ a("div", { className: "font-mono text-[11px] text-[var(--muted-foreground)] truncate", children: f.mailbox })
                  ] }),
                  e && /* @__PURE__ */ s(
                    "button",
                    {
                      type: "button",
                      onClick: () => e(f.id),
                      className: "inline-flex items-center gap-1 rounded-[8px] bg-[var(--secondary)] px-2.5 py-1 text-[11px] font-semibold text-[var(--secondary-foreground)] hover:opacity-90 whitespace-nowrap shrink-0",
                      children: [
                        "查看成员详情",
                        /* @__PURE__ */ a(us, { className: "w-3 h-3 shrink-0" })
                      ]
                    }
                  )
                ] }),
                /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--muted-foreground)]", children: [
                  "对外名片说明：",
                  f.e2PublicCard.selfAssertedNote
                ] }),
                /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--faint-foreground)] truncate", children: [
                  "安全证书：",
                  f.certificate ? `${f.certificate.status === "active" ? "有效" : "已吊销"} · ${f.certificate.sha256Fingerprint.slice(0, 23)}…` : "未签发"
                ] }),
                /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--faint-foreground)]", children: [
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
function $b({
  adapter: t,
  apiBaseUrl: e = "/api/v1/torchlink",
  hostMode: r = "standalone",
  activeApp: n = "mail",
  onNavigateApp: o,
  onNavigateToHostOrgBot: i,
  readOnlyDeadlines: d,
  milestoneSourceDisconnected: l = !1,
  globalSearch: f,
  onGlobalSearchChange: u,
  theme: h
}) {
  const b = De(
    () => t ? null : new Bu({ baseUrl: e }),
    [t, e]
  ), m = t ?? b, N = r === "torchling-embedded", { resolvedTheme: p, hostTokensInherited: v } = Bl(h), [w, E] = k(null), [$, M] = k(null), [j, _] = k(null), [S, P] = k(null), [D, X] = k(""), [K, se] = k(void 0), [B, de] = k(!1), [q, L] = k(null), [xe, oe] = k(!1), [Z, fe] = k(
    n === "contacts" ? "contacts" : "mail"
  ), [ne, We] = k(0);
  nt(() => {
    N && (n === "bots" ? i == null || i() : n === "contacts" ? fe("contacts") : n === "mail" && fe("mail"));
  }, [N, n, i]);
  const Re = f ?? D, Ie = u ?? X, Ae = wt(async () => {
    P(null);
    try {
      const be = await m.getSessionMe(), [J, Le] = await Promise.all([
        m.getControlPlaneHealth(),
        m.getMailboxSyncHealth(be.mailboxId)
      ]);
      E(be), M(J), _(Le);
    } catch (be) {
      if (be instanceof Sr && (be.code === "403_FORBIDDEN" || be.code === "401_UNAUTHENTICATED")) {
        P({ code: be.code, message: be.message });
        return;
      }
      M((J) => ({
        status: "offline",
        lastHeartbeatAt: (J == null ? void 0 : J.lastHeartbeatAt) || "冷启动未连通",
        offlineMessage: "连接已中断 · 界面离线不代表 Bot 已停发",
        escapeCard: (J == null ? void 0 : J.escapeCard) || Ou
      }));
    }
  }, [m]);
  nt(() => {
    Ae();
  }, [Ae]), nt(() => {
    if (!$ || !w) return;
    const be = $u(m, $, {
      intervalMs: 2e4,
      onHealthUpdate: (J) => M(J)
    });
    return be.start(), () => be.stop();
  }, [m, !!$, !!w]);
  const Ke = wt(
    (be, J) => {
      if (N && be === "bots") {
        i == null || i(J == null ? void 0 : J.botId);
        return;
      }
      se(J), N && (be === "contacts" && fe("contacts"), be === "mail" && fe("mail")), o == null || o(be);
    },
    [N, o, i]
  ), R = wt((be) => {
    L(be ?? { mode: "new", senderMode: "human" }), de(!0);
  }, []), le = De(() => !w || !$ || !j ? null : {
    adapter: m,
    dataMode: m.mode,
    runtimeMode: m.mode,
    milestoneMode: "torchling_injected",
    milestoneSourceDisconnected: l,
    hostKind: "torchling",
    hostMode: r,
    resolvedTheme: p,
    hostTokensInherited: v,
    session: w,
    controlPlaneHealth: $,
    syncHealth: j,
    activeApp: n,
    globalSearch: Re,
    setGlobalSearch: Ie,
    navigateToApp: Ke,
    navigationParams: K,
    clearNavigationParams: () => se(void 0),
    openCompose: R,
    composeOpen: B,
    externalReadOnlyDeadlines: d,
    refreshShellHealth: Ae
  }, [
    m,
    w,
    $,
    j,
    n,
    r,
    p,
    v,
    Re,
    Ie,
    Ke,
    K,
    R,
    B,
    d,
    l,
    Ae
  ]), ye = {
    "data-torchling-theme": "v3",
    "data-theme": p,
    "data-host-mode": r,
    "data-host-tokens": v ? "inherited" : "fallback"
  };
  return S ? /* @__PURE__ */ s(
    "div",
    {
      ...ye,
      role: "alert",
      className: "torchlink-mount-root rounded-[14px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-6 text-center text-sm text-[var(--warning-fg)] space-y-2",
      children: [
        /* @__PURE__ */ a("div", { className: "font-bold", children: S.code === "403_FORBIDDEN" ? N ? "暂无访问权限（403）" : "权限隔离提示（403）" : "登录状态已失效（401）" }),
        /* @__PURE__ */ a("p", { className: "text-xs", children: S.message }),
        /* @__PURE__ */ a(
          "button",
          {
            type: "button",
            onClick: () => void Ae(),
            className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
            children: N ? "重新加载" : "重试连接"
          }
        )
      ]
    }
  ) : le ? /* @__PURE__ */ a(wa.Provider, { value: le, children: /* @__PURE__ */ s(
    "div",
    {
      ...ye,
      className: "torchlink-mount-root h-full bg-[var(--background)] text-[var(--foreground)] overflow-hidden flex flex-col",
      children: [
        /* @__PURE__ */ a(zs, { health: $, onRetry: () => void Ae() }),
        N ? /* @__PURE__ */ s(mr, { children: [
          /* @__PURE__ */ s(
            "div",
            {
              "data-testid": "torchling-embedded-workspace-bar",
              className: "flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-[var(--sidebar)] border-b border-[var(--border)] shrink-0",
              children: [
                /* @__PURE__ */ s("div", { className: "flex items-center gap-1", role: "tablist", "aria-label": "邮箱视图", children: [
                  /* @__PURE__ */ s(
                    "button",
                    {
                      type: "button",
                      role: "tab",
                      "aria-selected": Z === "mail",
                      onClick: () => fe("mail"),
                      className: `inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${Z === "mail" ? "bg-[var(--primary-soft)] text-[var(--gold-fg)]" : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"}`,
                      children: [
                        /* @__PURE__ */ a(ua, { className: "w-3.5 h-3.5 shrink-0" }),
                        "邮件"
                      ]
                    }
                  ),
                  /* @__PURE__ */ s(
                    "button",
                    {
                      type: "button",
                      role: "tab",
                      "aria-selected": Z === "contacts",
                      onClick: () => fe("contacts"),
                      className: `inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${Z === "contacts" ? "bg-[var(--primary-soft)] text-[var(--gold-fg)]" : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"}`,
                      children: [
                        /* @__PURE__ */ a(Jn, { className: "w-3.5 h-3.5 shrink-0" }),
                        "联系人"
                      ]
                    }
                  )
                ] }),
                /* @__PURE__ */ s("div", { className: "flex items-center gap-1.5 shrink-0", children: [
                  /* @__PURE__ */ s(
                    "button",
                    {
                      type: "button",
                      onClick: () => oe(!0),
                      className: "inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] shadow-[var(--shadow-card)] hover:bg-[var(--secondary)] whitespace-nowrap shrink-0",
                      children: [
                        /* @__PURE__ */ a(Ta, { className: "w-3.5 h-3.5 text-[var(--tone-gold)] shrink-0" }),
                        "邮件模板"
                      ]
                    }
                  ),
                  /* @__PURE__ */ s(
                    "button",
                    {
                      type: "button",
                      "aria-pressed": Z === "ledger",
                      onClick: () => fe((be) => be === "ledger" ? "mail" : "ledger"),
                      className: `inline-flex items-center gap-1 rounded-[10px] px-2.5 py-1.5 text-[11.5px] font-medium whitespace-nowrap shrink-0 ${Z === "ledger" ? "bg-[var(--primary-soft)] text-[var(--gold-fg)]" : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"}`,
                      children: [
                        /* @__PURE__ */ a(wn, { className: "w-3.5 h-3.5 shrink-0" }),
                        "企业名片与记录"
                      ]
                    }
                  )
                ] })
              ]
            }
          ),
          /* @__PURE__ */ s("div", { className: "flex-1 min-h-0", children: [
            Z === "mail" && /* @__PURE__ */ a(Rs, { refreshSignal: ne }),
            Z === "contacts" && /* @__PURE__ */ a($s, { refreshSignal: ne }),
            Z === "ledger" && /* @__PURE__ */ a(
              Nb,
              {
                adapter: m,
                onNavigateToHostOrgBot: i
              }
            )
          ] }),
          /* @__PURE__ */ a(
            ul,
            {
              open: xe,
              onOpenChange: oe,
              onSaved: () => We((be) => be + 1),
              theme: p,
              hostTokensInherited: v
            }
          )
        ] }) : /* @__PURE__ */ s("div", { className: "flex-1 min-h-0", children: [
          n === "mail" && /* @__PURE__ */ a(Rs, { refreshSignal: ne }),
          n === "calendar" && /* @__PURE__ */ a(hb, { refreshSignal: ne }),
          n === "contacts" && /* @__PURE__ */ a($s, { refreshSignal: ne }),
          n === "bots" && /* @__PURE__ */ a(wb, { refreshSignal: ne })
        ] }),
        /* @__PURE__ */ a(
          kb,
          {
            open: B,
            preset: q,
            onOpenChange: de,
            onSentOrSaved: () => We((be) => be + 1),
            theme: p,
            hostTokensInherited: v
          }
        )
      ]
    }
  ) }) : ($ == null ? void 0 : $.status) === "offline" ? /* @__PURE__ */ s(
    "div",
    {
      ...ye,
      className: "torchlink-mount-root rounded-[14px] bg-[var(--card)] text-[var(--foreground)] shadow-[var(--shadow-card)] overflow-hidden",
      children: [
        /* @__PURE__ */ a(
          zs,
          {
            health: $,
            onRetry: () => void Ae(),
            defaultOpenEscapeCard: !0
          }
        ),
        /* @__PURE__ */ a("div", { className: "p-8 text-center text-xs text-[var(--muted-foreground)]", children: N ? "当前邮件服务暂不可用，已切换为离线查看模式。" : "冷启动未能连接控制面，已进入离线逃生模式（写操作已暂停）。" })
      ]
    }
  ) : /* @__PURE__ */ a(
    "div",
    {
      ...ye,
      className: "torchlink-mount-root p-8 text-center text-sm text-[var(--faint-foreground)]",
      children: N ? /* @__PURE__ */ s("div", { className: "mx-auto max-w-md space-y-2.5 py-6", children: [
        /* @__PURE__ */ a("div", { className: "h-3 w-36 mx-auto rounded-full bg-[var(--muted)] animate-pulse" }),
        /* @__PURE__ */ a("div", { className: "text-xs text-[var(--faint-foreground)]", children: "正在加载邮件…" })
      ] }) : "正在加载邮件…"
    }
  );
}
function Cb(t) {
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
function Mb({
  botId: t,
  adapter: e,
  canEdit: r = !1,
  onOpenMail: n,
  theme: o,
  className: i = ""
}) {
  var Z, fe, ne, We, Re, Ie, Ae, Ke, R, le, ye, be, J, Le, Oe, Ve, at;
  const { resolvedTheme: d, hostTokensInherited: l } = Bl(o), [f, u] = k(!0), [h, b] = k(null), [m, N] = k(null), [p, v] = k(null), [w, E] = k([]), [$, M] = k(!1), [j, _] = k(null), S = wt(async () => {
    u(!0), b(null);
    try {
      const Me = t.trim();
      let we = null;
      if (Me) {
        const ke = typeof e.listBotIdentities == "function" ? e.listBotIdentities.bind(e) : e.listBots.bind(e);
        we = (await ke({ externalBotId: Me })).find(
          (Ze) => Ze.externalBotId === Me || Ze.id === Me || Ze.internalId === Me
        ) ?? null, we || (we = (await ke()).find(
          (Qe) => Qe.id === Me || Qe.internalId === Me || Qe.externalBotId === Me
        ) ?? null);
      }
      if (!we) {
        N(null), v(null), E([]);
        return;
      }
      N(we);
      const [T, W] = await Promise.allSettled([
        e.getBotPublicCardPreview(we.id),
        e.getBotRevocations(we.id)
      ]);
      v(T.status === "fulfilled" ? T.value : null), E(W.status === "fulfilled" ? W.value : []);
    } catch (Me) {
      b(Me instanceof Error ? Me.message : "加载企业邮箱与电子名片失败");
    } finally {
      u(!1);
    }
  }, [e, t]);
  nt(() => {
    S();
  }, [S]);
  const P = De(() => {
    var Me, we, T, W, ke, qe;
    if (m)
      return (Me = m.businessCard) != null && Me.cardDesign ? m.businessCard.cardDesign : Xn("minimal_white", {
        orgName: ((we = m.businessCard) == null ? void 0 : we.orgName) || m.org,
        displayName: ((T = m.businessCard) == null ? void 0 : T.displayName) || m.name,
        roleTitle: ((W = m.businessCard) == null ? void 0 : W.roleTitle) || m.role,
        mailbox: m.mailbox,
        verifyPhone: ((ke = m.businessCard) == null ? void 0 : ke.verifyPhone) || "021-5500-9000",
        boundarySummary: ((qe = m.businessCard) == null ? void 0 : qe.boundarySummary) || m.forbidden[0]
      });
  }, [m]), D = wt(
    async (Me, we) => {
      var lt;
      if (!m) return;
      const T = m.businessCard, W = (T == null ? void 0 : T.displayName) || m.name, ke = (T == null ? void 0 : T.roleTitle) || m.role, qe = (T == null ? void 0 : T.boundarySummary) || m.forbidden.slice(0, 2).join("；") || "仅限一般商务协同", Ze = (T == null ? void 0 : T.verifyPhone) || "021-5500-9000", Qe = ((lt = we == null ? void 0 : we.signatureText) == null ? void 0 : lt.trim()) || (T == null ? void 0 : T.signatureText) || Gi({
        displayName: W,
        roleTitle: ke,
        orgName: (T == null ? void 0 : T.orgName) || m.org,
        mailbox: m.mailbox,
        verifyPhone: Ze,
        boundarySummary: qe,
        publicCardUrl: (T == null ? void 0 : T.publicCardUrl) || `https://${m.e2PublicCard.publisherDomain}`
      });
      await e.updateBotBusinessCard(m.id, {
        displayName: W,
        roleTitle: ke,
        boundarySummary: qe,
        verifyPhone: Ze,
        signatureText: Qe,
        autoAppendSignature: (we == null ? void 0 : we.autoAppendSignature) ?? (T == null ? void 0 : T.autoAppendSignature) ?? !0,
        cardDesign: Me
      }), _("电子名片与签名档已保存"), await S();
    },
    [e, m, S]
  ), X = {
    "data-torchling-theme": "v3",
    "data-theme": d,
    "data-host-tokens": l ? "inherited" : "fallback",
    "data-testid": "bot-communication-passport-card"
  };
  if (f)
    return /* @__PURE__ */ a(
      "div",
      {
        ...X,
        className: `torchlink-mount-root rounded-[14px] bg-[var(--card)] p-4 text-xs text-[var(--muted-foreground)] shadow-[var(--shadow-card)] ${i}`,
        children: "正在加载企业邮箱与电子名片…"
      }
    );
  if (h)
    return /* @__PURE__ */ s(
      "div",
      {
        ...X,
        role: "alert",
        className: `torchlink-mount-root rounded-[14px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] p-4 text-xs text-[var(--destructive-fg)] flex items-center justify-between gap-2 ${i}`,
        children: [
          /* @__PURE__ */ a("span", { children: h }),
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => void S(),
              className: "inline-flex items-center gap-1 rounded-[8px] bg-[var(--card)] px-2.5 py-1 font-semibold text-[var(--foreground)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Aa, { className: "w-3 h-3 shrink-0" }),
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
        ...X,
        className: `torchlink-mount-root rounded-[14px] bg-[var(--card)] p-4 text-xs text-[var(--muted-foreground)] shadow-[var(--shadow-card)] ${i}`,
        children: "该成员尚未开通企业邮箱与对外电子名片（审批通过后将自动启用）。"
      }
    );
  const K = Cb(m.status), se = m.status === "active" || m.status === "revoking" || m.status === "revoked", B = m.certificate, de = m.handover, q = w.filter((Me) => yn(Me.state)).length, L = w.filter((Me) => Me.state === "revoked_confirmed").length, xe = ((Z = m.businessCard) == null ? void 0 : Z.publicCardUrl) || `https://${m.e2PublicCard.publisherDomain}/verify/${m.internalId}`, oe = ((fe = m.businessCard) == null ? void 0 : fe.signatureText) || Gi({
    displayName: m.name,
    roleTitle: m.role,
    orgName: m.org,
    mailbox: m.mailbox,
    verifyPhone: ((ne = m.businessCard) == null ? void 0 : ne.verifyPhone) || "021-5500-9000",
    boundarySummary: m.forbidden.slice(0, 2).join("；"),
    publicCardUrl: xe
  });
  return /* @__PURE__ */ s(
    "div",
    {
      ...X,
      className: `torchlink-mount-root rounded-[14px] bg-[var(--card)] text-[var(--foreground)] shadow-[var(--shadow-card)] p-4 space-y-3.5 ${i}`,
      children: [
        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
          /* @__PURE__ */ s("div", { className: "flex items-center gap-2 min-w-0", children: [
            /* @__PURE__ */ a("span", { className: "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-foreground)]", children: /* @__PURE__ */ a(wn, { className: "w-4 h-4 shrink-0" }) }),
            /* @__PURE__ */ s("div", { className: "min-w-0", children: [
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                /* @__PURE__ */ s("span", { className: "text-xs font-bold text-[var(--foreground)] truncate", children: [
                  "企业邮箱与电子名片 · ",
                  ((We = m.businessCard) == null ? void 0 : We.displayName) || m.name
                ] }),
                /* @__PURE__ */ a(
                  "span",
                  {
                    className: `rounded-full border px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap ${K.cls}`,
                    children: K.label
                  }
                )
              ] }),
              /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--muted-foreground)] truncate", children: [
                m.org,
                " · ",
                ((Re = m.businessCard) == null ? void 0 : Re.roleTitle) || m.role,
                " · 编号 ",
                m.internalId
              ] })
            ] })
          ] }),
          /* @__PURE__ */ s("div", { className: "flex items-center gap-1.5 shrink-0", children: [
            n && /* @__PURE__ */ s(
              "button",
              {
                type: "button",
                onClick: () => n(m.mailbox),
                className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--secondary)] px-2.5 py-1.5 text-[11.5px] font-semibold text-[var(--secondary-foreground)] hover:opacity-90 whitespace-nowrap shrink-0",
                children: [
                  /* @__PURE__ */ a(ua, { className: "w-3.5 h-3.5 shrink-0" }),
                  "打开邮箱"
                ]
              }
            ),
            r && /* @__PURE__ */ s(
              "button",
              {
                type: "button",
                "data-testid": "passport-edit-card-btn",
                onClick: () => M(!0),
                className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-[11.5px] font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                children: [
                  /* @__PURE__ */ a(ap, { className: "w-3.5 h-3.5 shrink-0" }),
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
        /* @__PURE__ */ s("div", { className: "grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs", children: [
          /* @__PURE__ */ s("div", { className: "rounded-[12px] bg-[var(--muted)] p-3 space-y-1", children: [
            /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
              /* @__PURE__ */ a("span", { className: "text-[11px] font-semibold text-[var(--muted-foreground)]", children: "发件邮箱" }),
              /* @__PURE__ */ a("span", { className: "text-[10.5px] font-semibold text-[var(--success-fg)]", children: se ? "已开通" : "待审批开通" })
            ] }),
            /* @__PURE__ */ a("div", { className: "font-mono text-xs font-bold text-[var(--foreground)] break-all", children: m.mailbox }),
            /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--faint-foreground)] truncate", children: [
              m.since,
              " · 审批人：",
              m.approver
            ] })
          ] }),
          /* @__PURE__ */ s("div", { className: "rounded-[12px] bg-[var(--muted)] p-3 space-y-1", children: [
            /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
              /* @__PURE__ */ a("span", { className: "text-[11px] font-semibold text-[var(--muted-foreground)]", children: "安全证书" }),
              B && B.status === "active" ? /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-1 text-[10.5px] font-semibold text-[var(--success-fg)]", children: [
                /* @__PURE__ */ a(Pa, { className: "w-3.5 h-3.5 shrink-0" }),
                "已生效（",
                B.algorithm,
                "）"
              ] }) : /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-1 text-[10.5px] font-semibold text-[var(--warning-fg)]", children: [
                /* @__PURE__ */ a(Xp, { className: "w-3.5 h-3.5 shrink-0" }),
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
            B && /* @__PURE__ */ s("div", { className: "text-[10.5px] text-[var(--faint-foreground)]", children: [
              "有效期至：",
              B.notAfter.slice(0, 10)
            ] })
          ] })
        ] }),
        /* @__PURE__ */ s("div", { className: "grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs", children: [
          /* @__PURE__ */ s("div", { className: "rounded-[12px] bg-[var(--muted)] p-3 space-y-2", children: [
            /* @__PURE__ */ s("div", { className: "flex items-center justify-between", children: [
              /* @__PURE__ */ a("span", { className: "text-[11px] font-semibold text-[var(--muted-foreground)]", children: "对外电子名片" }),
              /* @__PURE__ */ s("span", { className: "text-[10.5px] text-[var(--faint-foreground)]", children: [
                "核验电话：",
                ((Ie = m.businessCard) == null ? void 0 : Ie.verifyPhone) || "待完善"
              ] })
            ] }),
            P && /* @__PURE__ */ s(
              "div",
              {
                "data-testid": "passport-card-preview",
                className: "rounded-[10px] p-3 space-y-1 shadow-sm",
                style: {
                  background: P.backgroundGradientEnd ? `linear-gradient(135deg, ${P.backgroundColor}, ${P.backgroundGradientEnd})` : P.backgroundColor,
                  borderTop: `4px solid ${P.accentBarColor || P.accentColor}`
                },
                children: [
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: "text-xs font-bold truncate",
                      style: {
                        color: P.preset === "tech_dark" || P.preset === "brand_gradient" ? "#f3f4f6" : "#18181b"
                      },
                      children: ((Ae = m.businessCard) == null ? void 0 : Ae.displayName) || m.name
                    }
                  ),
                  /* @__PURE__ */ s(
                    "div",
                    {
                      className: "text-[11px] truncate",
                      style: {
                        color: P.preset === "tech_dark" || P.preset === "brand_gradient" ? "#d1d5db" : "#52525b"
                      },
                      children: [
                        ((Ke = m.businessCard) == null ? void 0 : Ke.orgName) || m.org,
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
                        color: P.preset === "tech_dark" || P.preset === "brand_gradient" ? "#fbbf24" : "#b45309"
                      },
                      children: m.mailbox
                    }
                  )
                ]
              }
            )
          ] }),
          /* @__PURE__ */ s("div", { className: "rounded-[12px] bg-[var(--muted)] p-3 space-y-1.5", children: [
            /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
              /* @__PURE__ */ a("span", { className: "text-[11px] font-semibold text-[var(--muted-foreground)]", children: "邮件签名档" }),
              /* @__PURE__ */ a("span", { className: "text-[10.5px] text-[var(--faint-foreground)]", children: ((le = m.businessCard) == null ? void 0 : le.autoAppendSignature) !== !1 ? "发信自动附带" : "手动附带" })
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
        /* @__PURE__ */ s("div", { className: "rounded-[12px] bg-[var(--muted)] p-3 flex flex-wrap items-center justify-between gap-2 text-[11px]", children: [
          /* @__PURE__ */ s("div", { className: "space-y-0.5 min-w-0", children: [
            /* @__PURE__ */ s("div", { className: "flex items-center gap-1.5 text-[var(--foreground)] font-semibold", children: [
              /* @__PURE__ */ a(Lr, { className: "w-3.5 h-3.5 text-[var(--tone-gold)] shrink-0" }),
              /* @__PURE__ */ s("span", { children: [
                "名片公示状态：",
                (p == null ? void 0 : p.statusBanner) || m.e2PublicCard.selfAssertedNote
              ] })
            ] }),
            /* @__PURE__ */ s("div", { className: "text-[var(--muted-foreground)] truncate", children: [
              "历史交接记录：",
              de ? `已于 ${de.stoppedAt} 触发交接（签收状态：${de.acceptanceStatus}，已确认撤权 ${L}/${w.length || de.revocations.length}，待核 ${q}）` : "运行中，暂无停用交接记录"
            ] })
          ] }),
          /* @__PURE__ */ s(
            "a",
            {
              href: xe,
              target: "_blank",
              rel: "noreferrer",
              "data-testid": "passport-verify-link",
              className: "inline-flex items-center gap-1 font-semibold text-[var(--link)] hover:underline whitespace-nowrap shrink-0",
              children: [
                "查看公开名片页",
                /* @__PURE__ */ a(Ao, { className: "w-3 h-3 shrink-0" })
              ]
            }
          )
        ] }),
        r && /* @__PURE__ */ a(
          yb,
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
              orgName: ((J = m.businessCard) == null ? void 0 : J.orgName) || m.org,
              displayName: ((Le = m.businessCard) == null ? void 0 : Le.displayName) || m.name,
              roleTitle: ((Oe = m.businessCard) == null ? void 0 : Oe.roleTitle) || m.role,
              mailbox: m.mailbox,
              verifyPhone: ((Ve = m.businessCard) == null ? void 0 : Ve.verifyPhone) || "021-5500-9000",
              boundarySummary: ((at = m.businessCard) == null ? void 0 : at.boundarySummary) || m.forbidden[0]
            },
            onSaveCanvas: D
          }
        )
      ]
    }
  );
}
function _b(t) {
  return Qt(t) ? {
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
function Sb(t, e) {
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
function Eb(t) {
  const e = t.slots.map(
    (r) => Sb(r, t.privateAuthRevoked)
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
function Tb(t) {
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
        events: r.events.map(_b)
      };
    },
    async fetchExternalFreeBusy(e) {
      const r = await t.getExternalAvailabilityPreview(e);
      return Eb(r);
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
function jb({
  adapter: t,
  weekStart: e,
  enabled: r = !0
}) {
  const n = De(() => Tb(t), [t]), [o, i] = k(!1), [d, l] = k(null), [f, u] = k(null), h = wt(async () => {
    if (r) {
      i(!0), l(null);
      try {
        const m = await n.fetchExternalEvents(e);
        u(m);
      } catch (m) {
        l(m instanceof Error ? m.message : "拉取外部邮件日程图层失败");
      } finally {
        i(!1);
      }
    }
  }, [r, n, e]);
  nt(() => {
    h();
  }, [h]);
  const b = wt(
    async (m) => {
      const N = await n.quickReplyMeetingInvite(m);
      return await h(), N;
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
  Mb as BotCommunicationPassportCard,
  Bu as HttpDataAdapter,
  $b as TorchlingMount,
  Tb as createTorchlinkCalendarLayer,
  Eb as normalizeExternalFreeBusyPreview,
  jb as useTorchlinkCalendarLayer
};

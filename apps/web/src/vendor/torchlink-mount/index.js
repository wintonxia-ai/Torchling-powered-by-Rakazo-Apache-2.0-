var Rc = Object.defineProperty;
var rs = (t) => {
  throw TypeError(t);
};
var Oc = (t, e, r) => e in t ? Rc(t, e, { enumerable: !0, configurable: !0, writable: !0, value: r }) : t[e] = r;
var Br = (t, e, r) => Oc(t, typeof e != "symbol" ? e + "" : e, r), ns = (t, e, r) => e.has(t) || rs("Cannot " + r);
var no = (t, e, r) => (ns(t, e, "read from private field"), r ? r.call(t) : e.get(t)), as = (t, e, r) => e.has(t) ? rs("Cannot add the same private member more than once") : e instanceof WeakSet ? e.add(t) : e.set(t, r), Jr = (t, e, r, n) => (ns(t, e, "write to private field"), n ? n.call(t, r) : e.set(t, r), r);
import { jsx as a, jsxs as s, Fragment as Gt } from "react/jsx-runtime";
import * as y from "react";
import { createContext as $c, useContext as ni, useState as w, forwardRef as ai, createElement as Co, useMemo as He, useCallback as mt, useEffect as at, useLayoutEffect as Mc, useRef as vt, useImperativeHandle as Dc } from "react";
import * as oi from "react-dom";
var rt;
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
    const i = t.objectKeys(o).filter((c) => typeof o[o[c]] != "number"), d = {};
    for (const c of i)
      d[c] = o[c];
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
})(rt || (rt = {}));
var os;
(function(t) {
  t.mergeShapes = (e, r) => ({
    ...e,
    ...r
    // second overwrites first
  });
})(os || (os = {}));
const de = rt.arrayToEnum([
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
]), zr = (t) => {
  switch (typeof t) {
    case "undefined":
      return de.undefined;
    case "string":
      return de.string;
    case "number":
      return Number.isNaN(t) ? de.nan : de.number;
    case "boolean":
      return de.boolean;
    case "function":
      return de.function;
    case "bigint":
      return de.bigint;
    case "symbol":
      return de.symbol;
    case "object":
      return Array.isArray(t) ? de.array : t === null ? de.null : t.then && typeof t.then == "function" && t.catch && typeof t.catch == "function" ? de.promise : typeof Map < "u" && t instanceof Map ? de.map : typeof Set < "u" && t instanceof Set ? de.set : typeof Date < "u" && t instanceof Date ? de.date : de.object;
    default:
      return de.unknown;
  }
}, V = rt.arrayToEnum([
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
class Tr extends Error {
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
          let c = n, f = 0;
          for (; f < d.path.length; ) {
            const u = d.path[f];
            f === d.path.length - 1 ? (c[u] = c[u] || { _errors: [] }, c[u]._errors.push(r(d))) : c[u] = c[u] || { _errors: [] }, c = c[u], f++;
          }
        }
    };
    return o(this), n;
  }
  static assert(e) {
    if (!(e instanceof Tr))
      throw new Error(`Not a ZodError: ${e}`);
  }
  toString() {
    return this.message;
  }
  get message() {
    return JSON.stringify(this.issues, rt.jsonStringifyReplacer, 2);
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
Tr.create = (t) => new Tr(t);
const _o = (t, e) => {
  let r;
  switch (t.code) {
    case V.invalid_type:
      t.received === de.undefined ? r = "Required" : r = `Expected ${t.expected}, received ${t.received}`;
      break;
    case V.invalid_literal:
      r = `Invalid literal value, expected ${JSON.stringify(t.expected, rt.jsonStringifyReplacer)}`;
      break;
    case V.unrecognized_keys:
      r = `Unrecognized key(s) in object: ${rt.joinValues(t.keys, ", ")}`;
      break;
    case V.invalid_union:
      r = "Invalid input";
      break;
    case V.invalid_union_discriminator:
      r = `Invalid discriminator value. Expected ${rt.joinValues(t.options)}`;
      break;
    case V.invalid_enum_value:
      r = `Invalid enum value. Expected ${rt.joinValues(t.options)}, received '${t.received}'`;
      break;
    case V.invalid_arguments:
      r = "Invalid function arguments";
      break;
    case V.invalid_return_type:
      r = "Invalid function return type";
      break;
    case V.invalid_date:
      r = "Invalid date";
      break;
    case V.invalid_string:
      typeof t.validation == "object" ? "includes" in t.validation ? (r = `Invalid input: must include "${t.validation.includes}"`, typeof t.validation.position == "number" && (r = `${r} at one or more positions greater than or equal to ${t.validation.position}`)) : "startsWith" in t.validation ? r = `Invalid input: must start with "${t.validation.startsWith}"` : "endsWith" in t.validation ? r = `Invalid input: must end with "${t.validation.endsWith}"` : rt.assertNever(t.validation) : t.validation !== "regex" ? r = `Invalid ${t.validation}` : r = "Invalid";
      break;
    case V.too_small:
      t.type === "array" ? r = `Array must contain ${t.exact ? "exactly" : t.inclusive ? "at least" : "more than"} ${t.minimum} element(s)` : t.type === "string" ? r = `String must contain ${t.exact ? "exactly" : t.inclusive ? "at least" : "over"} ${t.minimum} character(s)` : t.type === "number" ? r = `Number must be ${t.exact ? "exactly equal to " : t.inclusive ? "greater than or equal to " : "greater than "}${t.minimum}` : t.type === "bigint" ? r = `Number must be ${t.exact ? "exactly equal to " : t.inclusive ? "greater than or equal to " : "greater than "}${t.minimum}` : t.type === "date" ? r = `Date must be ${t.exact ? "exactly equal to " : t.inclusive ? "greater than or equal to " : "greater than "}${new Date(Number(t.minimum))}` : r = "Invalid input";
      break;
    case V.too_big:
      t.type === "array" ? r = `Array must contain ${t.exact ? "exactly" : t.inclusive ? "at most" : "less than"} ${t.maximum} element(s)` : t.type === "string" ? r = `String must contain ${t.exact ? "exactly" : t.inclusive ? "at most" : "under"} ${t.maximum} character(s)` : t.type === "number" ? r = `Number must be ${t.exact ? "exactly" : t.inclusive ? "less than or equal to" : "less than"} ${t.maximum}` : t.type === "bigint" ? r = `BigInt must be ${t.exact ? "exactly" : t.inclusive ? "less than or equal to" : "less than"} ${t.maximum}` : t.type === "date" ? r = `Date must be ${t.exact ? "exactly" : t.inclusive ? "smaller than or equal to" : "smaller than"} ${new Date(Number(t.maximum))}` : r = "Invalid input";
      break;
    case V.custom:
      r = "Invalid input";
      break;
    case V.invalid_intersection_types:
      r = "Intersection results could not be merged";
      break;
    case V.not_multiple_of:
      r = `Number must be a multiple of ${t.multipleOf}`;
      break;
    case V.not_finite:
      r = "Number must be finite";
      break;
    default:
      r = e.defaultError, rt.assertNever(t);
  }
  return { message: r };
};
let jc = _o;
function Bc() {
  return jc;
}
const Lc = (t) => {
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
  let c = "";
  const f = n.filter((u) => !!u).slice().reverse();
  for (const u of f)
    c = u(d, { data: e, defaultError: c }).message;
  return {
    ...o,
    path: i,
    message: c
  };
};
function re(t, e) {
  const r = Bc(), n = Lc({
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
      r === _o ? void 0 : _o
      // then global default map
    ].filter((o) => !!o)
  });
  t.common.issues.push(n);
}
class $t {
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
        return Re;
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
    return $t.mergeObjectSync(e, n);
  }
  static mergeObjectSync(e, r) {
    const n = {};
    for (const o of r) {
      const { key: i, value: d } = o;
      if (i.status === "aborted" || d.status === "aborted")
        return Re;
      i.status === "dirty" && e.dirty(), d.status === "dirty" && e.dirty(), i.value !== "__proto__" && (typeof d.value < "u" || o.alwaysSet) && (n[i.value] = d.value);
    }
    return { status: e.value, value: n };
  }
}
const Re = Object.freeze({
  status: "aborted"
}), Ln = (t) => ({ status: "dirty", value: t }), Wt = (t) => ({ status: "valid", value: t }), is = (t) => t.status === "aborted", ss = (t) => t.status === "dirty", Cn = (t) => t.status === "valid", xa = (t) => typeof Promise < "u" && t instanceof Promise;
var he;
(function(t) {
  t.errToObj = (e) => typeof e == "string" ? { message: e } : e || {}, t.toString = (e) => typeof e == "string" ? e : e == null ? void 0 : e.message;
})(he || (he = {}));
class mr {
  constructor(e, r, n, o) {
    this._cachedPath = [], this.parent = e, this.data = r, this._path = n, this._key = o;
  }
  get path() {
    return this._cachedPath.length || (Array.isArray(this._key) ? this._cachedPath.push(...this._path, ...this._key) : this._cachedPath.push(...this._path, this._key)), this._cachedPath;
  }
}
const ds = (t, e) => {
  if (Cn(e))
    return { success: !0, data: e.value };
  if (!t.common.issues.length)
    throw new Error("Validation failed but no issues detected.");
  return {
    success: !1,
    get error() {
      if (this._error)
        return this._error;
      const r = new Tr(t.common.issues);
      return this._error = r, this._error;
    }
  };
};
function Ve(t) {
  if (!t)
    return {};
  const { errorMap: e, invalid_type_error: r, required_error: n, description: o } = t;
  if (e && (r || n))
    throw new Error(`Can't use "invalid_type_error" or "required_error" in conjunction with custom error map.`);
  return e ? { errorMap: e, description: o } : { errorMap: (d, c) => {
    const { message: f } = t;
    return d.code === "invalid_enum_value" ? { message: f ?? c.defaultError } : typeof c.data > "u" ? { message: f ?? n ?? c.defaultError } : d.code !== "invalid_type" ? { message: c.defaultError } : { message: f ?? r ?? c.defaultError };
  }, description: o };
}
class Xe {
  get description() {
    return this._def.description;
  }
  _getType(e) {
    return zr(e.data);
  }
  _getOrReturnCtx(e, r) {
    return r || {
      common: e.parent.common,
      data: e.data,
      parsedType: zr(e.data),
      schemaErrorMap: this._def.errorMap,
      path: e.path,
      parent: e.parent
    };
  }
  _processInputParams(e) {
    return {
      status: new $t(),
      ctx: {
        common: e.parent.common,
        data: e.data,
        parsedType: zr(e.data),
        schemaErrorMap: this._def.errorMap,
        path: e.path,
        parent: e.parent
      }
    };
  }
  _parseSync(e) {
    const r = this._parse(e);
    if (xa(r))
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
      parsedType: zr(e)
    }, o = this._parseSync({ data: e, path: n.path, parent: n });
    return ds(n, o);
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
      parsedType: zr(e)
    };
    if (!this["~standard"].async)
      try {
        const i = this._parseSync({ data: e, path: [], parent: r });
        return Cn(i) ? {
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
    return this._parseAsync({ data: e, path: [], parent: r }).then((i) => Cn(i) ? {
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
      parsedType: zr(e)
    }, o = this._parse({ data: e, path: n.path, parent: n }), i = await (xa(o) ? o : Promise.resolve(o));
    return ds(n, i);
  }
  refine(e, r) {
    const n = (o) => typeof r == "string" || typeof r > "u" ? { message: r } : typeof r == "function" ? r(o) : r;
    return this._refinement((o, i) => {
      const d = e(o), c = () => i.addIssue({
        code: V.custom,
        ...n(o)
      });
      return typeof Promise < "u" && d instanceof Promise ? d.then((f) => f ? !0 : (c(), !1)) : d ? !0 : (c(), !1);
    });
  }
  refinement(e, r) {
    return this._refinement((n, o) => e(n) ? !0 : (o.addIssue(typeof r == "function" ? r(n, o) : r), !1));
  }
  _refinement(e) {
    return new Vr({
      schema: this,
      typeName: Oe.ZodEffects,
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
    return Cr.create(this, this._def);
  }
  nullable() {
    return sn.create(this, this._def);
  }
  nullish() {
    return this.nullable().optional();
  }
  array() {
    return fr.create(this);
  }
  promise() {
    return Sa.create(this, this._def);
  }
  or(e) {
    return wa.create([this, e], this._def);
  }
  and(e) {
    return ka.create(this, e, this._def);
  }
  transform(e) {
    return new Vr({
      ...Ve(this._def),
      schema: this,
      typeName: Oe.ZodEffects,
      effect: { type: "transform", transform: e }
    });
  }
  default(e) {
    const r = typeof e == "function" ? e : () => e;
    return new Ea({
      ...Ve(this._def),
      innerType: this,
      defaultValue: r,
      typeName: Oe.ZodDefault
    });
  }
  brand() {
    return new Ed({
      typeName: Oe.ZodBranded,
      type: this,
      ...Ve(this._def)
    });
  }
  catch(e) {
    const r = typeof e == "function" ? e : () => e;
    return new Ta({
      ...Ve(this._def),
      innerType: this,
      catchValue: r,
      typeName: Oe.ZodCatch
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
    return si.create(this, e);
  }
  readonly() {
    return Aa.create(this);
  }
  isOptional() {
    return this.safeParse(void 0).success;
  }
  isNullable() {
    return this.safeParse(null).success;
  }
}
const zc = /^c[^\s-]{8,}$/i, Fc = /^[0-9a-z]+$/, Uc = /^[0-9A-HJKMNP-TV-Z]{26}$/i, Hc = /^[0-9a-fA-F]{8}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{12}$/i, Vc = /^[a-z0-9_-]{21}$/i, Wc = /^[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]*$/, qc = /^[-+]?P(?!$)(?:(?:[-+]?\d+Y)|(?:[-+]?\d+[.,]\d+Y$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:(?:[-+]?\d+W)|(?:[-+]?\d+[.,]\d+W$))?(?:(?:[-+]?\d+D)|(?:[-+]?\d+[.,]\d+D$))?(?:T(?=[\d+-])(?:(?:[-+]?\d+H)|(?:[-+]?\d+[.,]\d+H$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:[-+]?\d+(?:[.,]\d+)?S)?)??$/, Zc = /^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-\.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9\-]*\.)+[A-Z]{2,}$/i, Gc = "^(\\p{Extended_Pictographic}|\\p{Emoji_Component})+$";
let ao;
const Xc = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/, Kc = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/(3[0-2]|[12]?[0-9])$/, Yc = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))$/, Jc = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/, Qc = /^([0-9a-zA-Z+/]{4})*(([0-9a-zA-Z+/]{2}==)|([0-9a-zA-Z+/]{3}=))?$/, eu = /^([0-9a-zA-Z-_]{4})*(([0-9a-zA-Z-_]{2}(==)?)|([0-9a-zA-Z-_]{3}(=)?))?$/, Cd = "((\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-((0[13578]|1[02])-(0[1-9]|[12]\\d|3[01])|(0[469]|11)-(0[1-9]|[12]\\d|30)|(02)-(0[1-9]|1\\d|2[0-8])))", tu = new RegExp(`^${Cd}$`);
function _d(t) {
  let e = "[0-5]\\d";
  t.precision ? e = `${e}\\.\\d{${t.precision}}` : t.precision == null && (e = `${e}(\\.\\d+)?`);
  const r = t.precision ? "+" : "?";
  return `([01]\\d|2[0-3]):[0-5]\\d(:${e})${r}`;
}
function ru(t) {
  return new RegExp(`^${_d(t)}$`);
}
function nu(t) {
  let e = `${Cd}T${_d(t)}`;
  const r = [];
  return r.push(t.local ? "Z?" : "Z"), t.offset && r.push("([+-]\\d{2}:?\\d{2})"), e = `${e}(${r.join("|")})`, new RegExp(`^${e}$`);
}
function au(t, e) {
  return !!((e === "v4" || !e) && Xc.test(t) || (e === "v6" || !e) && Yc.test(t));
}
function ou(t, e) {
  if (!Wc.test(t))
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
function iu(t, e) {
  return !!((e === "v4" || !e) && Kc.test(t) || (e === "v6" || !e) && Jc.test(t));
}
class Nr extends Xe {
  _parse(e) {
    if (this._def.coerce && (e.data = String(e.data)), this._getType(e) !== de.string) {
      const i = this._getOrReturnCtx(e);
      return re(i, {
        code: V.invalid_type,
        expected: de.string,
        received: i.parsedType
      }), Re;
    }
    const n = new $t();
    let o;
    for (const i of this._def.checks)
      if (i.kind === "min")
        e.data.length < i.value && (o = this._getOrReturnCtx(e, o), re(o, {
          code: V.too_small,
          minimum: i.value,
          type: "string",
          inclusive: !0,
          exact: !1,
          message: i.message
        }), n.dirty());
      else if (i.kind === "max")
        e.data.length > i.value && (o = this._getOrReturnCtx(e, o), re(o, {
          code: V.too_big,
          maximum: i.value,
          type: "string",
          inclusive: !0,
          exact: !1,
          message: i.message
        }), n.dirty());
      else if (i.kind === "length") {
        const d = e.data.length > i.value, c = e.data.length < i.value;
        (d || c) && (o = this._getOrReturnCtx(e, o), d ? re(o, {
          code: V.too_big,
          maximum: i.value,
          type: "string",
          inclusive: !0,
          exact: !0,
          message: i.message
        }) : c && re(o, {
          code: V.too_small,
          minimum: i.value,
          type: "string",
          inclusive: !0,
          exact: !0,
          message: i.message
        }), n.dirty());
      } else if (i.kind === "email")
        Zc.test(e.data) || (o = this._getOrReturnCtx(e, o), re(o, {
          validation: "email",
          code: V.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "emoji")
        ao || (ao = new RegExp(Gc, "u")), ao.test(e.data) || (o = this._getOrReturnCtx(e, o), re(o, {
          validation: "emoji",
          code: V.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "uuid")
        Hc.test(e.data) || (o = this._getOrReturnCtx(e, o), re(o, {
          validation: "uuid",
          code: V.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "nanoid")
        Vc.test(e.data) || (o = this._getOrReturnCtx(e, o), re(o, {
          validation: "nanoid",
          code: V.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "cuid")
        zc.test(e.data) || (o = this._getOrReturnCtx(e, o), re(o, {
          validation: "cuid",
          code: V.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "cuid2")
        Fc.test(e.data) || (o = this._getOrReturnCtx(e, o), re(o, {
          validation: "cuid2",
          code: V.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "ulid")
        Uc.test(e.data) || (o = this._getOrReturnCtx(e, o), re(o, {
          validation: "ulid",
          code: V.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "url")
        try {
          new URL(e.data);
        } catch {
          o = this._getOrReturnCtx(e, o), re(o, {
            validation: "url",
            code: V.invalid_string,
            message: i.message
          }), n.dirty();
        }
      else i.kind === "regex" ? (i.regex.lastIndex = 0, i.regex.test(e.data) || (o = this._getOrReturnCtx(e, o), re(o, {
        validation: "regex",
        code: V.invalid_string,
        message: i.message
      }), n.dirty())) : i.kind === "trim" ? e.data = e.data.trim() : i.kind === "includes" ? e.data.includes(i.value, i.position) || (o = this._getOrReturnCtx(e, o), re(o, {
        code: V.invalid_string,
        validation: { includes: i.value, position: i.position },
        message: i.message
      }), n.dirty()) : i.kind === "toLowerCase" ? e.data = e.data.toLowerCase() : i.kind === "toUpperCase" ? e.data = e.data.toUpperCase() : i.kind === "startsWith" ? e.data.startsWith(i.value) || (o = this._getOrReturnCtx(e, o), re(o, {
        code: V.invalid_string,
        validation: { startsWith: i.value },
        message: i.message
      }), n.dirty()) : i.kind === "endsWith" ? e.data.endsWith(i.value) || (o = this._getOrReturnCtx(e, o), re(o, {
        code: V.invalid_string,
        validation: { endsWith: i.value },
        message: i.message
      }), n.dirty()) : i.kind === "datetime" ? nu(i).test(e.data) || (o = this._getOrReturnCtx(e, o), re(o, {
        code: V.invalid_string,
        validation: "datetime",
        message: i.message
      }), n.dirty()) : i.kind === "date" ? tu.test(e.data) || (o = this._getOrReturnCtx(e, o), re(o, {
        code: V.invalid_string,
        validation: "date",
        message: i.message
      }), n.dirty()) : i.kind === "time" ? ru(i).test(e.data) || (o = this._getOrReturnCtx(e, o), re(o, {
        code: V.invalid_string,
        validation: "time",
        message: i.message
      }), n.dirty()) : i.kind === "duration" ? qc.test(e.data) || (o = this._getOrReturnCtx(e, o), re(o, {
        validation: "duration",
        code: V.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "ip" ? au(e.data, i.version) || (o = this._getOrReturnCtx(e, o), re(o, {
        validation: "ip",
        code: V.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "jwt" ? ou(e.data, i.alg) || (o = this._getOrReturnCtx(e, o), re(o, {
        validation: "jwt",
        code: V.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "cidr" ? iu(e.data, i.version) || (o = this._getOrReturnCtx(e, o), re(o, {
        validation: "cidr",
        code: V.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "base64" ? Qc.test(e.data) || (o = this._getOrReturnCtx(e, o), re(o, {
        validation: "base64",
        code: V.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "base64url" ? eu.test(e.data) || (o = this._getOrReturnCtx(e, o), re(o, {
        validation: "base64url",
        code: V.invalid_string,
        message: i.message
      }), n.dirty()) : rt.assertNever(i);
    return { status: n.value, value: e.data };
  }
  _regex(e, r, n) {
    return this.refinement((o) => e.test(o), {
      validation: r,
      code: V.invalid_string,
      ...he.errToObj(n)
    });
  }
  _addCheck(e) {
    return new Nr({
      ...this._def,
      checks: [...this._def.checks, e]
    });
  }
  email(e) {
    return this._addCheck({ kind: "email", ...he.errToObj(e) });
  }
  url(e) {
    return this._addCheck({ kind: "url", ...he.errToObj(e) });
  }
  emoji(e) {
    return this._addCheck({ kind: "emoji", ...he.errToObj(e) });
  }
  uuid(e) {
    return this._addCheck({ kind: "uuid", ...he.errToObj(e) });
  }
  nanoid(e) {
    return this._addCheck({ kind: "nanoid", ...he.errToObj(e) });
  }
  cuid(e) {
    return this._addCheck({ kind: "cuid", ...he.errToObj(e) });
  }
  cuid2(e) {
    return this._addCheck({ kind: "cuid2", ...he.errToObj(e) });
  }
  ulid(e) {
    return this._addCheck({ kind: "ulid", ...he.errToObj(e) });
  }
  base64(e) {
    return this._addCheck({ kind: "base64", ...he.errToObj(e) });
  }
  base64url(e) {
    return this._addCheck({
      kind: "base64url",
      ...he.errToObj(e)
    });
  }
  jwt(e) {
    return this._addCheck({ kind: "jwt", ...he.errToObj(e) });
  }
  ip(e) {
    return this._addCheck({ kind: "ip", ...he.errToObj(e) });
  }
  cidr(e) {
    return this._addCheck({ kind: "cidr", ...he.errToObj(e) });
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
      ...he.errToObj(e == null ? void 0 : e.message)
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
      ...he.errToObj(e == null ? void 0 : e.message)
    });
  }
  duration(e) {
    return this._addCheck({ kind: "duration", ...he.errToObj(e) });
  }
  regex(e, r) {
    return this._addCheck({
      kind: "regex",
      regex: e,
      ...he.errToObj(r)
    });
  }
  includes(e, r) {
    return this._addCheck({
      kind: "includes",
      value: e,
      position: r == null ? void 0 : r.position,
      ...he.errToObj(r == null ? void 0 : r.message)
    });
  }
  startsWith(e, r) {
    return this._addCheck({
      kind: "startsWith",
      value: e,
      ...he.errToObj(r)
    });
  }
  endsWith(e, r) {
    return this._addCheck({
      kind: "endsWith",
      value: e,
      ...he.errToObj(r)
    });
  }
  min(e, r) {
    return this._addCheck({
      kind: "min",
      value: e,
      ...he.errToObj(r)
    });
  }
  max(e, r) {
    return this._addCheck({
      kind: "max",
      value: e,
      ...he.errToObj(r)
    });
  }
  length(e, r) {
    return this._addCheck({
      kind: "length",
      value: e,
      ...he.errToObj(r)
    });
  }
  /**
   * Equivalent to `.min(1)`
   */
  nonempty(e) {
    return this.min(1, he.errToObj(e));
  }
  trim() {
    return new Nr({
      ...this._def,
      checks: [...this._def.checks, { kind: "trim" }]
    });
  }
  toLowerCase() {
    return new Nr({
      ...this._def,
      checks: [...this._def.checks, { kind: "toLowerCase" }]
    });
  }
  toUpperCase() {
    return new Nr({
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
Nr.create = (t) => new Nr({
  checks: [],
  typeName: Oe.ZodString,
  coerce: (t == null ? void 0 : t.coerce) ?? !1,
  ...Ve(t)
});
function su(t, e) {
  const r = (t.toString().split(".")[1] || "").length, n = (e.toString().split(".")[1] || "").length, o = r > n ? r : n, i = Number.parseInt(t.toFixed(o).replace(".", "")), d = Number.parseInt(e.toFixed(o).replace(".", ""));
  return i % d / 10 ** o;
}
class _n extends Xe {
  constructor() {
    super(...arguments), this.min = this.gte, this.max = this.lte, this.step = this.multipleOf;
  }
  _parse(e) {
    if (this._def.coerce && (e.data = Number(e.data)), this._getType(e) !== de.number) {
      const i = this._getOrReturnCtx(e);
      return re(i, {
        code: V.invalid_type,
        expected: de.number,
        received: i.parsedType
      }), Re;
    }
    let n;
    const o = new $t();
    for (const i of this._def.checks)
      i.kind === "int" ? rt.isInteger(e.data) || (n = this._getOrReturnCtx(e, n), re(n, {
        code: V.invalid_type,
        expected: "integer",
        received: "float",
        message: i.message
      }), o.dirty()) : i.kind === "min" ? (i.inclusive ? e.data < i.value : e.data <= i.value) && (n = this._getOrReturnCtx(e, n), re(n, {
        code: V.too_small,
        minimum: i.value,
        type: "number",
        inclusive: i.inclusive,
        exact: !1,
        message: i.message
      }), o.dirty()) : i.kind === "max" ? (i.inclusive ? e.data > i.value : e.data >= i.value) && (n = this._getOrReturnCtx(e, n), re(n, {
        code: V.too_big,
        maximum: i.value,
        type: "number",
        inclusive: i.inclusive,
        exact: !1,
        message: i.message
      }), o.dirty()) : i.kind === "multipleOf" ? su(e.data, i.value) !== 0 && (n = this._getOrReturnCtx(e, n), re(n, {
        code: V.not_multiple_of,
        multipleOf: i.value,
        message: i.message
      }), o.dirty()) : i.kind === "finite" ? Number.isFinite(e.data) || (n = this._getOrReturnCtx(e, n), re(n, {
        code: V.not_finite,
        message: i.message
      }), o.dirty()) : rt.assertNever(i);
    return { status: o.value, value: e.data };
  }
  gte(e, r) {
    return this.setLimit("min", e, !0, he.toString(r));
  }
  gt(e, r) {
    return this.setLimit("min", e, !1, he.toString(r));
  }
  lte(e, r) {
    return this.setLimit("max", e, !0, he.toString(r));
  }
  lt(e, r) {
    return this.setLimit("max", e, !1, he.toString(r));
  }
  setLimit(e, r, n, o) {
    return new _n({
      ...this._def,
      checks: [
        ...this._def.checks,
        {
          kind: e,
          value: r,
          inclusive: n,
          message: he.toString(o)
        }
      ]
    });
  }
  _addCheck(e) {
    return new _n({
      ...this._def,
      checks: [...this._def.checks, e]
    });
  }
  int(e) {
    return this._addCheck({
      kind: "int",
      message: he.toString(e)
    });
  }
  positive(e) {
    return this._addCheck({
      kind: "min",
      value: 0,
      inclusive: !1,
      message: he.toString(e)
    });
  }
  negative(e) {
    return this._addCheck({
      kind: "max",
      value: 0,
      inclusive: !1,
      message: he.toString(e)
    });
  }
  nonpositive(e) {
    return this._addCheck({
      kind: "max",
      value: 0,
      inclusive: !0,
      message: he.toString(e)
    });
  }
  nonnegative(e) {
    return this._addCheck({
      kind: "min",
      value: 0,
      inclusive: !0,
      message: he.toString(e)
    });
  }
  multipleOf(e, r) {
    return this._addCheck({
      kind: "multipleOf",
      value: e,
      message: he.toString(r)
    });
  }
  finite(e) {
    return this._addCheck({
      kind: "finite",
      message: he.toString(e)
    });
  }
  safe(e) {
    return this._addCheck({
      kind: "min",
      inclusive: !0,
      value: Number.MIN_SAFE_INTEGER,
      message: he.toString(e)
    })._addCheck({
      kind: "max",
      inclusive: !0,
      value: Number.MAX_SAFE_INTEGER,
      message: he.toString(e)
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
    return !!this._def.checks.find((e) => e.kind === "int" || e.kind === "multipleOf" && rt.isInteger(e.value));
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
_n.create = (t) => new _n({
  checks: [],
  typeName: Oe.ZodNumber,
  coerce: (t == null ? void 0 : t.coerce) || !1,
  ...Ve(t)
});
class Vn extends Xe {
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
    if (this._getType(e) !== de.bigint)
      return this._getInvalidInput(e);
    let n;
    const o = new $t();
    for (const i of this._def.checks)
      i.kind === "min" ? (i.inclusive ? e.data < i.value : e.data <= i.value) && (n = this._getOrReturnCtx(e, n), re(n, {
        code: V.too_small,
        type: "bigint",
        minimum: i.value,
        inclusive: i.inclusive,
        message: i.message
      }), o.dirty()) : i.kind === "max" ? (i.inclusive ? e.data > i.value : e.data >= i.value) && (n = this._getOrReturnCtx(e, n), re(n, {
        code: V.too_big,
        type: "bigint",
        maximum: i.value,
        inclusive: i.inclusive,
        message: i.message
      }), o.dirty()) : i.kind === "multipleOf" ? e.data % i.value !== BigInt(0) && (n = this._getOrReturnCtx(e, n), re(n, {
        code: V.not_multiple_of,
        multipleOf: i.value,
        message: i.message
      }), o.dirty()) : rt.assertNever(i);
    return { status: o.value, value: e.data };
  }
  _getInvalidInput(e) {
    const r = this._getOrReturnCtx(e);
    return re(r, {
      code: V.invalid_type,
      expected: de.bigint,
      received: r.parsedType
    }), Re;
  }
  gte(e, r) {
    return this.setLimit("min", e, !0, he.toString(r));
  }
  gt(e, r) {
    return this.setLimit("min", e, !1, he.toString(r));
  }
  lte(e, r) {
    return this.setLimit("max", e, !0, he.toString(r));
  }
  lt(e, r) {
    return this.setLimit("max", e, !1, he.toString(r));
  }
  setLimit(e, r, n, o) {
    return new Vn({
      ...this._def,
      checks: [
        ...this._def.checks,
        {
          kind: e,
          value: r,
          inclusive: n,
          message: he.toString(o)
        }
      ]
    });
  }
  _addCheck(e) {
    return new Vn({
      ...this._def,
      checks: [...this._def.checks, e]
    });
  }
  positive(e) {
    return this._addCheck({
      kind: "min",
      value: BigInt(0),
      inclusive: !1,
      message: he.toString(e)
    });
  }
  negative(e) {
    return this._addCheck({
      kind: "max",
      value: BigInt(0),
      inclusive: !1,
      message: he.toString(e)
    });
  }
  nonpositive(e) {
    return this._addCheck({
      kind: "max",
      value: BigInt(0),
      inclusive: !0,
      message: he.toString(e)
    });
  }
  nonnegative(e) {
    return this._addCheck({
      kind: "min",
      value: BigInt(0),
      inclusive: !0,
      message: he.toString(e)
    });
  }
  multipleOf(e, r) {
    return this._addCheck({
      kind: "multipleOf",
      value: e,
      message: he.toString(r)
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
Vn.create = (t) => new Vn({
  checks: [],
  typeName: Oe.ZodBigInt,
  coerce: (t == null ? void 0 : t.coerce) ?? !1,
  ...Ve(t)
});
class So extends Xe {
  _parse(e) {
    if (this._def.coerce && (e.data = !!e.data), this._getType(e) !== de.boolean) {
      const n = this._getOrReturnCtx(e);
      return re(n, {
        code: V.invalid_type,
        expected: de.boolean,
        received: n.parsedType
      }), Re;
    }
    return Wt(e.data);
  }
}
So.create = (t) => new So({
  typeName: Oe.ZodBoolean,
  coerce: (t == null ? void 0 : t.coerce) || !1,
  ...Ve(t)
});
class ya extends Xe {
  _parse(e) {
    if (this._def.coerce && (e.data = new Date(e.data)), this._getType(e) !== de.date) {
      const i = this._getOrReturnCtx(e);
      return re(i, {
        code: V.invalid_type,
        expected: de.date,
        received: i.parsedType
      }), Re;
    }
    if (Number.isNaN(e.data.getTime())) {
      const i = this._getOrReturnCtx(e);
      return re(i, {
        code: V.invalid_date
      }), Re;
    }
    const n = new $t();
    let o;
    for (const i of this._def.checks)
      i.kind === "min" ? e.data.getTime() < i.value && (o = this._getOrReturnCtx(e, o), re(o, {
        code: V.too_small,
        message: i.message,
        inclusive: !0,
        exact: !1,
        minimum: i.value,
        type: "date"
      }), n.dirty()) : i.kind === "max" ? e.data.getTime() > i.value && (o = this._getOrReturnCtx(e, o), re(o, {
        code: V.too_big,
        message: i.message,
        inclusive: !0,
        exact: !1,
        maximum: i.value,
        type: "date"
      }), n.dirty()) : rt.assertNever(i);
    return {
      status: n.value,
      value: new Date(e.data.getTime())
    };
  }
  _addCheck(e) {
    return new ya({
      ...this._def,
      checks: [...this._def.checks, e]
    });
  }
  min(e, r) {
    return this._addCheck({
      kind: "min",
      value: e.getTime(),
      message: he.toString(r)
    });
  }
  max(e, r) {
    return this._addCheck({
      kind: "max",
      value: e.getTime(),
      message: he.toString(r)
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
ya.create = (t) => new ya({
  checks: [],
  coerce: (t == null ? void 0 : t.coerce) || !1,
  typeName: Oe.ZodDate,
  ...Ve(t)
});
class ls extends Xe {
  _parse(e) {
    if (this._getType(e) !== de.symbol) {
      const n = this._getOrReturnCtx(e);
      return re(n, {
        code: V.invalid_type,
        expected: de.symbol,
        received: n.parsedType
      }), Re;
    }
    return Wt(e.data);
  }
}
ls.create = (t) => new ls({
  typeName: Oe.ZodSymbol,
  ...Ve(t)
});
class Eo extends Xe {
  _parse(e) {
    if (this._getType(e) !== de.undefined) {
      const n = this._getOrReturnCtx(e);
      return re(n, {
        code: V.invalid_type,
        expected: de.undefined,
        received: n.parsedType
      }), Re;
    }
    return Wt(e.data);
  }
}
Eo.create = (t) => new Eo({
  typeName: Oe.ZodUndefined,
  ...Ve(t)
});
class To extends Xe {
  _parse(e) {
    if (this._getType(e) !== de.null) {
      const n = this._getOrReturnCtx(e);
      return re(n, {
        code: V.invalid_type,
        expected: de.null,
        received: n.parsedType
      }), Re;
    }
    return Wt(e.data);
  }
}
To.create = (t) => new To({
  typeName: Oe.ZodNull,
  ...Ve(t)
});
class Wn extends Xe {
  constructor() {
    super(...arguments), this._any = !0;
  }
  _parse(e) {
    return Wt(e.data);
  }
}
Wn.create = (t) => new Wn({
  typeName: Oe.ZodAny,
  ...Ve(t)
});
class cs extends Xe {
  constructor() {
    super(...arguments), this._unknown = !0;
  }
  _parse(e) {
    return Wt(e.data);
  }
}
cs.create = (t) => new cs({
  typeName: Oe.ZodUnknown,
  ...Ve(t)
});
class Hr extends Xe {
  _parse(e) {
    const r = this._getOrReturnCtx(e);
    return re(r, {
      code: V.invalid_type,
      expected: de.never,
      received: r.parsedType
    }), Re;
  }
}
Hr.create = (t) => new Hr({
  typeName: Oe.ZodNever,
  ...Ve(t)
});
class us extends Xe {
  _parse(e) {
    if (this._getType(e) !== de.undefined) {
      const n = this._getOrReturnCtx(e);
      return re(n, {
        code: V.invalid_type,
        expected: de.void,
        received: n.parsedType
      }), Re;
    }
    return Wt(e.data);
  }
}
us.create = (t) => new us({
  typeName: Oe.ZodVoid,
  ...Ve(t)
});
class fr extends Xe {
  _parse(e) {
    const { ctx: r, status: n } = this._processInputParams(e), o = this._def;
    if (r.parsedType !== de.array)
      return re(r, {
        code: V.invalid_type,
        expected: de.array,
        received: r.parsedType
      }), Re;
    if (o.exactLength !== null) {
      const d = r.data.length > o.exactLength.value, c = r.data.length < o.exactLength.value;
      (d || c) && (re(r, {
        code: d ? V.too_big : V.too_small,
        minimum: c ? o.exactLength.value : void 0,
        maximum: d ? o.exactLength.value : void 0,
        type: "array",
        inclusive: !0,
        exact: !0,
        message: o.exactLength.message
      }), n.dirty());
    }
    if (o.minLength !== null && r.data.length < o.minLength.value && (re(r, {
      code: V.too_small,
      minimum: o.minLength.value,
      type: "array",
      inclusive: !0,
      exact: !1,
      message: o.minLength.message
    }), n.dirty()), o.maxLength !== null && r.data.length > o.maxLength.value && (re(r, {
      code: V.too_big,
      maximum: o.maxLength.value,
      type: "array",
      inclusive: !0,
      exact: !1,
      message: o.maxLength.message
    }), n.dirty()), r.common.async)
      return Promise.all([...r.data].map((d, c) => o.type._parseAsync(new mr(r, d, r.path, c)))).then((d) => $t.mergeArray(n, d));
    const i = [...r.data].map((d, c) => o.type._parseSync(new mr(r, d, r.path, c)));
    return $t.mergeArray(n, i);
  }
  get element() {
    return this._def.type;
  }
  min(e, r) {
    return new fr({
      ...this._def,
      minLength: { value: e, message: he.toString(r) }
    });
  }
  max(e, r) {
    return new fr({
      ...this._def,
      maxLength: { value: e, message: he.toString(r) }
    });
  }
  length(e, r) {
    return new fr({
      ...this._def,
      exactLength: { value: e, message: he.toString(r) }
    });
  }
  nonempty(e) {
    return this.min(1, e);
  }
}
fr.create = (t, e) => new fr({
  type: t,
  minLength: null,
  maxLength: null,
  exactLength: null,
  typeName: Oe.ZodArray,
  ...Ve(e)
});
function bn(t) {
  if (t instanceof Nt) {
    const e = {};
    for (const r in t.shape) {
      const n = t.shape[r];
      e[r] = Cr.create(bn(n));
    }
    return new Nt({
      ...t._def,
      shape: () => e
    });
  } else return t instanceof fr ? new fr({
    ...t._def,
    type: bn(t.element)
  }) : t instanceof Cr ? Cr.create(bn(t.unwrap())) : t instanceof sn ? sn.create(bn(t.unwrap())) : t instanceof an ? an.create(t.items.map((e) => bn(e))) : t;
}
class Nt extends Xe {
  constructor() {
    super(...arguments), this._cached = null, this.nonstrict = this.passthrough, this.augment = this.extend;
  }
  _getCached() {
    if (this._cached !== null)
      return this._cached;
    const e = this._def.shape(), r = rt.objectKeys(e);
    return this._cached = { shape: e, keys: r }, this._cached;
  }
  _parse(e) {
    if (this._getType(e) !== de.object) {
      const u = this._getOrReturnCtx(e);
      return re(u, {
        code: V.invalid_type,
        expected: de.object,
        received: u.parsedType
      }), Re;
    }
    const { status: n, ctx: o } = this._processInputParams(e), { shape: i, keys: d } = this._getCached(), c = [];
    if (!(this._def.catchall instanceof Hr && this._def.unknownKeys === "strip"))
      for (const u in o.data)
        d.includes(u) || c.push(u);
    const f = [];
    for (const u of d) {
      const h = i[u], v = o.data[u];
      f.push({
        key: { status: "valid", value: u },
        value: h._parse(new mr(o, v, o.path, u)),
        alwaysSet: u in o.data
      });
    }
    if (this._def.catchall instanceof Hr) {
      const u = this._def.unknownKeys;
      if (u === "passthrough")
        for (const h of c)
          f.push({
            key: { status: "valid", value: h },
            value: { status: "valid", value: o.data[h] }
          });
      else if (u === "strict")
        c.length > 0 && (re(o, {
          code: V.unrecognized_keys,
          keys: c
        }), n.dirty());
      else if (u !== "strip") throw new Error("Internal ZodObject error: invalid unknownKeys value.");
    } else {
      const u = this._def.catchall;
      for (const h of c) {
        const v = o.data[h];
        f.push({
          key: { status: "valid", value: h },
          value: u._parse(
            new mr(o, v, o.path, h)
            //, ctx.child(key), value, getParsedType(value)
          ),
          alwaysSet: h in o.data
        });
      }
    }
    return o.common.async ? Promise.resolve().then(async () => {
      const u = [];
      for (const h of f) {
        const v = await h.key, m = await h.value;
        u.push({
          key: v,
          value: m,
          alwaysSet: h.alwaysSet
        });
      }
      return u;
    }).then((u) => $t.mergeObjectSync(n, u)) : $t.mergeObjectSync(n, f);
  }
  get shape() {
    return this._def.shape();
  }
  strict(e) {
    return he.errToObj, new Nt({
      ...this._def,
      unknownKeys: "strict",
      ...e !== void 0 ? {
        errorMap: (r, n) => {
          var i, d;
          const o = ((d = (i = this._def).errorMap) == null ? void 0 : d.call(i, r, n).message) ?? n.defaultError;
          return r.code === "unrecognized_keys" ? {
            message: he.errToObj(e).message ?? o
          } : {
            message: o
          };
        }
      } : {}
    });
  }
  strip() {
    return new Nt({
      ...this._def,
      unknownKeys: "strip"
    });
  }
  passthrough() {
    return new Nt({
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
    return new Nt({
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
    return new Nt({
      unknownKeys: e._def.unknownKeys,
      catchall: e._def.catchall,
      shape: () => ({
        ...this._def.shape(),
        ...e._def.shape()
      }),
      typeName: Oe.ZodObject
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
    return new Nt({
      ...this._def,
      catchall: e
    });
  }
  pick(e) {
    const r = {};
    for (const n of rt.objectKeys(e))
      e[n] && this.shape[n] && (r[n] = this.shape[n]);
    return new Nt({
      ...this._def,
      shape: () => r
    });
  }
  omit(e) {
    const r = {};
    for (const n of rt.objectKeys(this.shape))
      e[n] || (r[n] = this.shape[n]);
    return new Nt({
      ...this._def,
      shape: () => r
    });
  }
  /**
   * @deprecated
   */
  deepPartial() {
    return bn(this);
  }
  partial(e) {
    const r = {};
    for (const n of rt.objectKeys(this.shape)) {
      const o = this.shape[n];
      e && !e[n] ? r[n] = o : r[n] = o.optional();
    }
    return new Nt({
      ...this._def,
      shape: () => r
    });
  }
  required(e) {
    const r = {};
    for (const n of rt.objectKeys(this.shape))
      if (e && !e[n])
        r[n] = this.shape[n];
      else {
        let i = this.shape[n];
        for (; i instanceof Cr; )
          i = i._def.innerType;
        r[n] = i;
      }
    return new Nt({
      ...this._def,
      shape: () => r
    });
  }
  keyof() {
    return Sd(rt.objectKeys(this.shape));
  }
}
Nt.create = (t, e) => new Nt({
  shape: () => t,
  unknownKeys: "strip",
  catchall: Hr.create(),
  typeName: Oe.ZodObject,
  ...Ve(e)
});
Nt.strictCreate = (t, e) => new Nt({
  shape: () => t,
  unknownKeys: "strict",
  catchall: Hr.create(),
  typeName: Oe.ZodObject,
  ...Ve(e)
});
Nt.lazycreate = (t, e) => new Nt({
  shape: t,
  unknownKeys: "strip",
  catchall: Hr.create(),
  typeName: Oe.ZodObject,
  ...Ve(e)
});
class wa extends Xe {
  _parse(e) {
    const { ctx: r } = this._processInputParams(e), n = this._def.options;
    function o(i) {
      for (const c of i)
        if (c.result.status === "valid")
          return c.result;
      for (const c of i)
        if (c.result.status === "dirty")
          return r.common.issues.push(...c.ctx.common.issues), c.result;
      const d = i.map((c) => new Tr(c.ctx.common.issues));
      return re(r, {
        code: V.invalid_union,
        unionErrors: d
      }), Re;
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
      const c = d.map((f) => new Tr(f));
      return re(r, {
        code: V.invalid_union,
        unionErrors: c
      }), Re;
    }
  }
  get options() {
    return this._def.options;
  }
}
wa.create = (t, e) => new wa({
  options: t,
  typeName: Oe.ZodUnion,
  ...Ve(e)
});
const wr = (t) => t instanceof Ca ? wr(t.schema) : t instanceof Vr ? wr(t.innerType()) : t instanceof _a ? [t.value] : t instanceof on ? t.options : t instanceof Io ? rt.objectValues(t.enum) : t instanceof Ea ? wr(t._def.innerType) : t instanceof Eo ? [void 0] : t instanceof To ? [null] : t instanceof Cr ? [void 0, ...wr(t.unwrap())] : t instanceof sn ? [null, ...wr(t.unwrap())] : t instanceof Ed || t instanceof Aa ? wr(t.unwrap()) : t instanceof Ta ? wr(t._def.innerType) : [];
class ii extends Xe {
  _parse(e) {
    const { ctx: r } = this._processInputParams(e);
    if (r.parsedType !== de.object)
      return re(r, {
        code: V.invalid_type,
        expected: de.object,
        received: r.parsedType
      }), Re;
    const n = this.discriminator, o = r.data[n], i = this.optionsMap.get(o);
    return i ? r.common.async ? i._parseAsync({
      data: r.data,
      path: r.path,
      parent: r
    }) : i._parseSync({
      data: r.data,
      path: r.path,
      parent: r
    }) : (re(r, {
      code: V.invalid_union_discriminator,
      options: Array.from(this.optionsMap.keys()),
      path: [n]
    }), Re);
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
      const d = wr(i.shape[e]);
      if (!d.length)
        throw new Error(`A discriminator value for key \`${e}\` could not be extracted from all schema options`);
      for (const c of d) {
        if (o.has(c))
          throw new Error(`Discriminator property ${String(e)} has duplicate value ${String(c)}`);
        o.set(c, i);
      }
    }
    return new ii({
      typeName: Oe.ZodDiscriminatedUnion,
      discriminator: e,
      options: r,
      optionsMap: o,
      ...Ve(n)
    });
  }
}
function Ao(t, e) {
  const r = zr(t), n = zr(e);
  if (t === e)
    return { valid: !0, data: t };
  if (r === de.object && n === de.object) {
    const o = rt.objectKeys(e), i = rt.objectKeys(t).filter((c) => o.indexOf(c) !== -1), d = { ...t, ...e };
    for (const c of i) {
      const f = Ao(t[c], e[c]);
      if (!f.valid)
        return { valid: !1 };
      d[c] = f.data;
    }
    return { valid: !0, data: d };
  } else if (r === de.array && n === de.array) {
    if (t.length !== e.length)
      return { valid: !1 };
    const o = [];
    for (let i = 0; i < t.length; i++) {
      const d = t[i], c = e[i], f = Ao(d, c);
      if (!f.valid)
        return { valid: !1 };
      o.push(f.data);
    }
    return { valid: !0, data: o };
  } else return r === de.date && n === de.date && +t == +e ? { valid: !0, data: t } : { valid: !1 };
}
class ka extends Xe {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e), o = (i, d) => {
      if (is(i) || is(d))
        return Re;
      const c = Ao(i.value, d.value);
      return c.valid ? ((ss(i) || ss(d)) && r.dirty(), { status: r.value, value: c.data }) : (re(n, {
        code: V.invalid_intersection_types
      }), Re);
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
ka.create = (t, e, r) => new ka({
  left: t,
  right: e,
  typeName: Oe.ZodIntersection,
  ...Ve(r)
});
class an extends Xe {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== de.array)
      return re(n, {
        code: V.invalid_type,
        expected: de.array,
        received: n.parsedType
      }), Re;
    if (n.data.length < this._def.items.length)
      return re(n, {
        code: V.too_small,
        minimum: this._def.items.length,
        inclusive: !0,
        exact: !1,
        type: "array"
      }), Re;
    !this._def.rest && n.data.length > this._def.items.length && (re(n, {
      code: V.too_big,
      maximum: this._def.items.length,
      inclusive: !0,
      exact: !1,
      type: "array"
    }), r.dirty());
    const i = [...n.data].map((d, c) => {
      const f = this._def.items[c] || this._def.rest;
      return f ? f._parse(new mr(n, d, n.path, c)) : null;
    }).filter((d) => !!d);
    return n.common.async ? Promise.all(i).then((d) => $t.mergeArray(r, d)) : $t.mergeArray(r, i);
  }
  get items() {
    return this._def.items;
  }
  rest(e) {
    return new an({
      ...this._def,
      rest: e
    });
  }
}
an.create = (t, e) => {
  if (!Array.isArray(t))
    throw new Error("You must pass an array of schemas to z.tuple([ ... ])");
  return new an({
    items: t,
    typeName: Oe.ZodTuple,
    rest: null,
    ...Ve(e)
  });
};
class Na extends Xe {
  get keySchema() {
    return this._def.keyType;
  }
  get valueSchema() {
    return this._def.valueType;
  }
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== de.object)
      return re(n, {
        code: V.invalid_type,
        expected: de.object,
        received: n.parsedType
      }), Re;
    const o = [], i = this._def.keyType, d = this._def.valueType;
    for (const c in n.data)
      o.push({
        key: i._parse(new mr(n, c, n.path, c)),
        value: d._parse(new mr(n, n.data[c], n.path, c)),
        alwaysSet: c in n.data
      });
    return n.common.async ? $t.mergeObjectAsync(r, o) : $t.mergeObjectSync(r, o);
  }
  get element() {
    return this._def.valueType;
  }
  static create(e, r, n) {
    return r instanceof Xe ? new Na({
      keyType: e,
      valueType: r,
      typeName: Oe.ZodRecord,
      ...Ve(n)
    }) : new Na({
      keyType: Nr.create(),
      valueType: e,
      typeName: Oe.ZodRecord,
      ...Ve(r)
    });
  }
}
class fs extends Xe {
  get keySchema() {
    return this._def.keyType;
  }
  get valueSchema() {
    return this._def.valueType;
  }
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== de.map)
      return re(n, {
        code: V.invalid_type,
        expected: de.map,
        received: n.parsedType
      }), Re;
    const o = this._def.keyType, i = this._def.valueType, d = [...n.data.entries()].map(([c, f], u) => ({
      key: o._parse(new mr(n, c, n.path, [u, "key"])),
      value: i._parse(new mr(n, f, n.path, [u, "value"]))
    }));
    if (n.common.async) {
      const c = /* @__PURE__ */ new Map();
      return Promise.resolve().then(async () => {
        for (const f of d) {
          const u = await f.key, h = await f.value;
          if (u.status === "aborted" || h.status === "aborted")
            return Re;
          (u.status === "dirty" || h.status === "dirty") && r.dirty(), c.set(u.value, h.value);
        }
        return { status: r.value, value: c };
      });
    } else {
      const c = /* @__PURE__ */ new Map();
      for (const f of d) {
        const u = f.key, h = f.value;
        if (u.status === "aborted" || h.status === "aborted")
          return Re;
        (u.status === "dirty" || h.status === "dirty") && r.dirty(), c.set(u.value, h.value);
      }
      return { status: r.value, value: c };
    }
  }
}
fs.create = (t, e, r) => new fs({
  valueType: e,
  keyType: t,
  typeName: Oe.ZodMap,
  ...Ve(r)
});
class qn extends Xe {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== de.set)
      return re(n, {
        code: V.invalid_type,
        expected: de.set,
        received: n.parsedType
      }), Re;
    const o = this._def;
    o.minSize !== null && n.data.size < o.minSize.value && (re(n, {
      code: V.too_small,
      minimum: o.minSize.value,
      type: "set",
      inclusive: !0,
      exact: !1,
      message: o.minSize.message
    }), r.dirty()), o.maxSize !== null && n.data.size > o.maxSize.value && (re(n, {
      code: V.too_big,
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
          return Re;
        h.status === "dirty" && r.dirty(), u.add(h.value);
      }
      return { status: r.value, value: u };
    }
    const c = [...n.data.values()].map((f, u) => i._parse(new mr(n, f, n.path, u)));
    return n.common.async ? Promise.all(c).then((f) => d(f)) : d(c);
  }
  min(e, r) {
    return new qn({
      ...this._def,
      minSize: { value: e, message: he.toString(r) }
    });
  }
  max(e, r) {
    return new qn({
      ...this._def,
      maxSize: { value: e, message: he.toString(r) }
    });
  }
  size(e, r) {
    return this.min(e, r).max(e, r);
  }
  nonempty(e) {
    return this.min(1, e);
  }
}
qn.create = (t, e) => new qn({
  valueType: t,
  minSize: null,
  maxSize: null,
  typeName: Oe.ZodSet,
  ...Ve(e)
});
class Ca extends Xe {
  get schema() {
    return this._def.getter();
  }
  _parse(e) {
    const { ctx: r } = this._processInputParams(e);
    return this._def.getter()._parse({ data: r.data, path: r.path, parent: r });
  }
}
Ca.create = (t, e) => new Ca({
  getter: t,
  typeName: Oe.ZodLazy,
  ...Ve(e)
});
class _a extends Xe {
  _parse(e) {
    if (e.data !== this._def.value) {
      const r = this._getOrReturnCtx(e);
      return re(r, {
        received: r.data,
        code: V.invalid_literal,
        expected: this._def.value
      }), Re;
    }
    return { status: "valid", value: e.data };
  }
  get value() {
    return this._def.value;
  }
}
_a.create = (t, e) => new _a({
  value: t,
  typeName: Oe.ZodLiteral,
  ...Ve(e)
});
function Sd(t, e) {
  return new on({
    values: t,
    typeName: Oe.ZodEnum,
    ...Ve(e)
  });
}
class on extends Xe {
  _parse(e) {
    if (typeof e.data != "string") {
      const r = this._getOrReturnCtx(e), n = this._def.values;
      return re(r, {
        expected: rt.joinValues(n),
        received: r.parsedType,
        code: V.invalid_type
      }), Re;
    }
    if (this._cache || (this._cache = new Set(this._def.values)), !this._cache.has(e.data)) {
      const r = this._getOrReturnCtx(e), n = this._def.values;
      return re(r, {
        received: r.data,
        code: V.invalid_enum_value,
        options: n
      }), Re;
    }
    return Wt(e.data);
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
    return on.create(e, {
      ...this._def,
      ...r
    });
  }
  exclude(e, r = this._def) {
    return on.create(this.options.filter((n) => !e.includes(n)), {
      ...this._def,
      ...r
    });
  }
}
on.create = Sd;
class Io extends Xe {
  _parse(e) {
    const r = rt.getValidEnumValues(this._def.values), n = this._getOrReturnCtx(e);
    if (n.parsedType !== de.string && n.parsedType !== de.number) {
      const o = rt.objectValues(r);
      return re(n, {
        expected: rt.joinValues(o),
        received: n.parsedType,
        code: V.invalid_type
      }), Re;
    }
    if (this._cache || (this._cache = new Set(rt.getValidEnumValues(this._def.values))), !this._cache.has(e.data)) {
      const o = rt.objectValues(r);
      return re(n, {
        received: n.data,
        code: V.invalid_enum_value,
        options: o
      }), Re;
    }
    return Wt(e.data);
  }
  get enum() {
    return this._def.values;
  }
}
Io.create = (t, e) => new Io({
  values: t,
  typeName: Oe.ZodNativeEnum,
  ...Ve(e)
});
class Sa extends Xe {
  unwrap() {
    return this._def.type;
  }
  _parse(e) {
    const { ctx: r } = this._processInputParams(e);
    if (r.parsedType !== de.promise && r.common.async === !1)
      return re(r, {
        code: V.invalid_type,
        expected: de.promise,
        received: r.parsedType
      }), Re;
    const n = r.parsedType === de.promise ? r.data : Promise.resolve(r.data);
    return Wt(n.then((o) => this._def.type.parseAsync(o, {
      path: r.path,
      errorMap: r.common.contextualErrorMap
    })));
  }
}
Sa.create = (t, e) => new Sa({
  type: t,
  typeName: Oe.ZodPromise,
  ...Ve(e)
});
class Vr extends Xe {
  innerType() {
    return this._def.schema;
  }
  sourceType() {
    return this._def.schema._def.typeName === Oe.ZodEffects ? this._def.schema.sourceType() : this._def.schema;
  }
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e), o = this._def.effect || null, i = {
      addIssue: (d) => {
        re(n, d), d.fatal ? r.abort() : r.dirty();
      },
      get path() {
        return n.path;
      }
    };
    if (i.addIssue = i.addIssue.bind(i), o.type === "preprocess") {
      const d = o.transform(n.data, i);
      if (n.common.async)
        return Promise.resolve(d).then(async (c) => {
          if (r.value === "aborted")
            return Re;
          const f = await this._def.schema._parseAsync({
            data: c,
            path: n.path,
            parent: n
          });
          return f.status === "aborted" ? Re : f.status === "dirty" || r.value === "dirty" ? Ln(f.value) : f;
        });
      {
        if (r.value === "aborted")
          return Re;
        const c = this._def.schema._parseSync({
          data: d,
          path: n.path,
          parent: n
        });
        return c.status === "aborted" ? Re : c.status === "dirty" || r.value === "dirty" ? Ln(c.value) : c;
      }
    }
    if (o.type === "refinement") {
      const d = (c) => {
        const f = o.refinement(c, i);
        if (n.common.async)
          return Promise.resolve(f);
        if (f instanceof Promise)
          throw new Error("Async refinement encountered during synchronous parse operation. Use .parseAsync instead.");
        return c;
      };
      if (n.common.async === !1) {
        const c = this._def.schema._parseSync({
          data: n.data,
          path: n.path,
          parent: n
        });
        return c.status === "aborted" ? Re : (c.status === "dirty" && r.dirty(), d(c.value), { status: r.value, value: c.value });
      } else
        return this._def.schema._parseAsync({ data: n.data, path: n.path, parent: n }).then((c) => c.status === "aborted" ? Re : (c.status === "dirty" && r.dirty(), d(c.value).then(() => ({ status: r.value, value: c.value }))));
    }
    if (o.type === "transform")
      if (n.common.async === !1) {
        const d = this._def.schema._parseSync({
          data: n.data,
          path: n.path,
          parent: n
        });
        if (!Cn(d))
          return Re;
        const c = o.transform(d.value, i);
        if (c instanceof Promise)
          throw new Error("Asynchronous transform encountered during synchronous parse operation. Use .parseAsync instead.");
        return { status: r.value, value: c };
      } else
        return this._def.schema._parseAsync({ data: n.data, path: n.path, parent: n }).then((d) => Cn(d) ? Promise.resolve(o.transform(d.value, i)).then((c) => ({
          status: r.value,
          value: c
        })) : Re);
    rt.assertNever(o);
  }
}
Vr.create = (t, e, r) => new Vr({
  schema: t,
  typeName: Oe.ZodEffects,
  effect: e,
  ...Ve(r)
});
Vr.createWithPreprocess = (t, e, r) => new Vr({
  schema: e,
  effect: { type: "preprocess", transform: t },
  typeName: Oe.ZodEffects,
  ...Ve(r)
});
class Cr extends Xe {
  _parse(e) {
    return this._getType(e) === de.undefined ? Wt(void 0) : this._def.innerType._parse(e);
  }
  unwrap() {
    return this._def.innerType;
  }
}
Cr.create = (t, e) => new Cr({
  innerType: t,
  typeName: Oe.ZodOptional,
  ...Ve(e)
});
class sn extends Xe {
  _parse(e) {
    return this._getType(e) === de.null ? Wt(null) : this._def.innerType._parse(e);
  }
  unwrap() {
    return this._def.innerType;
  }
}
sn.create = (t, e) => new sn({
  innerType: t,
  typeName: Oe.ZodNullable,
  ...Ve(e)
});
class Ea extends Xe {
  _parse(e) {
    const { ctx: r } = this._processInputParams(e);
    let n = r.data;
    return r.parsedType === de.undefined && (n = this._def.defaultValue()), this._def.innerType._parse({
      data: n,
      path: r.path,
      parent: r
    });
  }
  removeDefault() {
    return this._def.innerType;
  }
}
Ea.create = (t, e) => new Ea({
  innerType: t,
  typeName: Oe.ZodDefault,
  defaultValue: typeof e.default == "function" ? e.default : () => e.default,
  ...Ve(e)
});
class Ta extends Xe {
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
    return xa(o) ? o.then((i) => ({
      status: "valid",
      value: i.status === "valid" ? i.value : this._def.catchValue({
        get error() {
          return new Tr(n.common.issues);
        },
        input: n.data
      })
    })) : {
      status: "valid",
      value: o.status === "valid" ? o.value : this._def.catchValue({
        get error() {
          return new Tr(n.common.issues);
        },
        input: n.data
      })
    };
  }
  removeCatch() {
    return this._def.innerType;
  }
}
Ta.create = (t, e) => new Ta({
  innerType: t,
  typeName: Oe.ZodCatch,
  catchValue: typeof e.catch == "function" ? e.catch : () => e.catch,
  ...Ve(e)
});
class ms extends Xe {
  _parse(e) {
    if (this._getType(e) !== de.nan) {
      const n = this._getOrReturnCtx(e);
      return re(n, {
        code: V.invalid_type,
        expected: de.nan,
        received: n.parsedType
      }), Re;
    }
    return { status: "valid", value: e.data };
  }
}
ms.create = (t) => new ms({
  typeName: Oe.ZodNaN,
  ...Ve(t)
});
class Ed extends Xe {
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
class si extends Xe {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.common.async)
      return (async () => {
        const i = await this._def.in._parseAsync({
          data: n.data,
          path: n.path,
          parent: n
        });
        return i.status === "aborted" ? Re : i.status === "dirty" ? (r.dirty(), Ln(i.value)) : this._def.out._parseAsync({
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
      return o.status === "aborted" ? Re : o.status === "dirty" ? (r.dirty(), {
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
    return new si({
      in: e,
      out: r,
      typeName: Oe.ZodPipeline
    });
  }
}
class Aa extends Xe {
  _parse(e) {
    const r = this._def.innerType._parse(e), n = (o) => (Cn(o) && (o.value = Object.freeze(o.value)), o);
    return xa(r) ? r.then((o) => n(o)) : n(r);
  }
  unwrap() {
    return this._def.innerType;
  }
}
Aa.create = (t, e) => new Aa({
  innerType: t,
  typeName: Oe.ZodReadonly,
  ...Ve(e)
});
function ps(t, e) {
  const r = typeof t == "function" ? t(e) : typeof t == "string" ? { message: t } : t;
  return typeof r == "string" ? { message: r } : r;
}
function du(t, e = {}, r) {
  return t ? Wn.create().superRefine((n, o) => {
    const i = t(n);
    if (i instanceof Promise)
      return i.then((d) => {
        if (!d) {
          const c = ps(e, n), f = c.fatal ?? r ?? !0;
          o.addIssue({ code: "custom", ...c, fatal: f });
        }
      });
    if (!i) {
      const d = ps(e, n), c = d.fatal ?? r ?? !0;
      o.addIssue({ code: "custom", ...d, fatal: c });
    }
  }) : Wn.create();
}
var Oe;
(function(t) {
  t.ZodString = "ZodString", t.ZodNumber = "ZodNumber", t.ZodNaN = "ZodNaN", t.ZodBigInt = "ZodBigInt", t.ZodBoolean = "ZodBoolean", t.ZodDate = "ZodDate", t.ZodSymbol = "ZodSymbol", t.ZodUndefined = "ZodUndefined", t.ZodNull = "ZodNull", t.ZodAny = "ZodAny", t.ZodUnknown = "ZodUnknown", t.ZodNever = "ZodNever", t.ZodVoid = "ZodVoid", t.ZodArray = "ZodArray", t.ZodObject = "ZodObject", t.ZodUnion = "ZodUnion", t.ZodDiscriminatedUnion = "ZodDiscriminatedUnion", t.ZodIntersection = "ZodIntersection", t.ZodTuple = "ZodTuple", t.ZodRecord = "ZodRecord", t.ZodMap = "ZodMap", t.ZodSet = "ZodSet", t.ZodFunction = "ZodFunction", t.ZodLazy = "ZodLazy", t.ZodLiteral = "ZodLiteral", t.ZodEnum = "ZodEnum", t.ZodEffects = "ZodEffects", t.ZodNativeEnum = "ZodNativeEnum", t.ZodOptional = "ZodOptional", t.ZodNullable = "ZodNullable", t.ZodDefault = "ZodDefault", t.ZodCatch = "ZodCatch", t.ZodPromise = "ZodPromise", t.ZodBranded = "ZodBranded", t.ZodPipeline = "ZodPipeline", t.ZodReadonly = "ZodReadonly";
})(Oe || (Oe = {}));
const l = Nr.create, nt = _n.create, Ae = So.create;
Wn.create;
Hr.create;
const me = fr.create, H = Nt.create;
wa.create;
const Td = ii.create;
ka.create;
an.create;
const lu = Na.create, Mn = Ca.create, kt = _a.create, ve = on.create;
Sa.create;
Cr.create;
sn.create;
const cu = Vr.createWithPreprocess, uu = 7e5, Fr = l().trim().regex(/^#[0-9a-fA-F]{3,8}$/, "颜色值必须为合法十六进制色码（如 #1a73e8）"), ja = l().trim().max(uu, "图片体积过大，请上传不超过 512KB 的 PNG/JPG/WebP 图片").refine((t) => {
  if (!t) return !0;
  const e = t.toLowerCase();
  return e.startsWith("javascript:") || e.startsWith("vbscript:") || e.startsWith("data:text/") || e.startsWith("data:image/svg") ? !1 : t.startsWith("/") && !t.startsWith("//") && !t.includes("..") ? /^\/[a-zA-Z0-9._/-]+$/.test(t) : e.startsWith("https://") || e.startsWith("http://") ? !0 : /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(t);
}, "仅支持站内路径、HTTP(S) 图片或 <=512KB 的 PNG/JPEG/WebP Base64 图片"), Ba = l().trim().max(500).refine((t) => {
  if (!t) return !0;
  const e = t.toLowerCase();
  return e.startsWith("https://") || e.startsWith("http://") || e.startsWith("mailto:");
}, "链接仅支持 https://、http:// 或 mailto:，禁止 javascript: 等不安全协议"), Ad = ve([
  "radar_dark",
  "official_letter",
  "business_rfq"
]), fu = H({
  id: l().min(1).max(60),
  type: kt("headline"),
  visible: Ae().default(!0),
  text: l().trim().min(1).max(200),
  subtitle: l().trim().max(240).optional()
}), mu = H({
  id: l().min(1).max(60),
  type: kt("callout"),
  visible: Ae().default(!0),
  label: l().trim().max(60).optional(),
  text: l().trim().min(1).max(600),
  tone: ve(["info", "accent", "warn"]).default("accent")
}), pu = H({
  id: l().min(1).max(60),
  type: kt("kv_table"),
  visible: Ae().default(!0),
  title: l().trim().max(120).optional(),
  rows: me(
    H({
      key: l().trim().min(1).max(80),
      value: l().trim().min(1).max(400)
    })
  ).min(1).max(16)
}), hu = H({
  id: l().min(1).max(60),
  type: kt("paragraph"),
  visible: Ae().default(!0),
  text: l().trim().min(1).max(2e3)
}), vu = H({
  id: l().min(1).max(60),
  type: kt("numbered_section"),
  visible: Ae().default(!0),
  title: l().trim().min(1).max(120),
  items: me(l().trim().min(1).max(400)).min(1).max(12)
}), bu = H({
  id: l().min(1).max(60),
  type: kt("cta_button"),
  visible: Ae().default(!0),
  label: l().trim().min(1).max(60),
  url: Ba
}), gu = H({
  id: l().min(1).max(60),
  type: kt("bot_card_footer"),
  visible: Ae().default(!0),
  botName: l().trim().max(80).optional(),
  botRole: l().trim().max(100).optional(),
  mailbox: l().trim().max(160).optional(),
  verifyPhone: l().trim().max(60).optional(),
  disclaimer: l().trim().max(300).optional()
}), xu = Td("type", [
  fu,
  mu,
  pu,
  hu,
  vu,
  bu,
  gu
]), Qn = H({
  preset: Ad,
  themeMode: ve(["light", "dark"]).default("light"),
  primaryColor: Fr,
  accentColor: Fr,
  accentBarColors: me(Fr).max(6).optional(),
  brandTitle: l().trim().min(1).max(80),
  brandSubtitle: l().trim().max(120).optional(),
  logoUrl: ja.optional(),
  blocks: me(xu).min(1).max(20)
}).strict();
function Ut(t) {
  return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function gt(t, e) {
  return t;
}
function At(t, e) {
  return Ut(gt(t)).replace(/\r?\n/g, "<br />");
}
function yu(t) {
  if (!t || !t.trim()) return null;
  const e = t.trim(), r = e.toLowerCase();
  if (!(r.startsWith("https://") || r.startsWith("http://") || /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(e))) return null;
  const o = ja.safeParse(e);
  return o.success ? Ut(o.data) : null;
}
function wu(t) {
  const e = t.replace(/^[\s【\[「『(（]+/, "").trim();
  return Array.from(e)[0] || "企";
}
function ku(t) {
  if (!t || !t.trim()) return null;
  const e = Ba.safeParse(t.trim());
  return !e.success || !e.data ? null : Ut(e.data);
}
function Id(t, e) {
  const r = Qn.parse(t), n = r.themeMode === "dark", o = n ? "#0b1220" : "#f1f5f9", i = n ? "#111827" : "#ffffff", d = n ? "#1f2937" : "#e2e8f0", c = n ? "#f8fafc" : "#0f172a", f = n ? "#cbd5e1" : "#475569", u = n ? "#1e293b" : "#f8fafc", h = r.preset === "radar_dark" ? "#0f172a" : r.preset === "business_rfq" ? r.primaryColor : n ? "#0f172a" : "#ffffff", v = r.preset === "official_letter" && !n ? "#0f172a" : "#ffffff", m = r.preset === "official_letter" && !n ? "#64748b" : "#cbd5e1", k = yu(r.logoUrl), p = gt(r.brandTitle), g = wu(p), _ = r.preset === "official_letter" && !n ? r.primaryColor : r.accentColor, S = r.preset === "official_letter" && !n ? r.primaryColor : "rgba(255,255,255,0.22)", M = r.accentBarColors && r.accentBarColors.length > 0 ? r.accentBarColors : [r.primaryColor, r.accentColor], j = Math.floor(100 / M.length), L = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;"><tr>${M.map(
    (A) => `<td width="${j}%" height="4" style="height:4px;line-height:4px;font-size:0;background-color:${Ut(A)};">&nbsp;</td>`
  ).join("")}</tr></table>`, C = r.blocks.filter((A) => A.visible).map((A) => {
    switch (A.type) {
      case "headline":
        return `<div style="margin:0 0 16px 0;">
            <h1 style="margin:0;font-size:20px;line-height:1.35;font-weight:700;color:${c};">${At(A.text)}</h1>
            ${A.subtitle ? `<p style="margin:6px 0 0 0;font-size:13px;line-height:1.5;color:${f};">${At(A.subtitle)}</p>` : ""}
          </div>`;
      case "callout": {
        const T = A.tone === "warn" ? "#f59e0b" : A.tone === "info" ? r.primaryColor : r.accentColor, D = A.tone === "warn" ? n ? "#2a1f0b" : "#fffbeb" : n ? "#172033" : "#f0f7ff";
        return `<div style="margin:0 0 16px 0;padding:12px 14px;border-left:4px solid ${Ut(T)};background-color:${D};border-radius:8px;">
            ${A.label ? `<div style="font-size:11px;font-weight:700;letter-spacing:0.04em;color:${Ut(T)};margin-bottom:4px;">${At(A.label)}</div>` : ""}
            <div style="font-size:13.5px;line-height:1.6;color:${c};">${At(A.text)}</div>
          </div>`;
      }
      case "kv_table":
        return `<div style="margin:0 0 18px 0;">
            ${A.title ? `<div style="font-size:12px;font-weight:700;color:${f};margin-bottom:8px;">${At(A.title)}</div>` : ""}
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;border:1px solid ${d};border-radius:8px;overflow:hidden;">
              ${A.rows.map(
          (T, D) => `<tr>
                    <td width="34%" style="padding:9px 12px;font-size:12.5px;font-weight:600;color:${f};background-color:${u};border-bottom:${D < A.rows.length - 1 ? `1px solid ${d}` : "none"};vertical-align:top;">${At(T.key)}</td>
                    <td width="66%" style="padding:9px 12px;font-size:13px;color:${c};background-color:${i};border-bottom:${D < A.rows.length - 1 ? `1px solid ${d}` : "none"};vertical-align:top;">${At(T.value)}</td>
                  </tr>`
        ).join("")}
            </table>
          </div>`;
      case "paragraph":
        return `<p style="margin:0 0 14px 0;font-size:13.5px;line-height:1.7;color:${c};">${At(A.text)}</p>`;
      case "numbered_section":
        return `<div style="margin:0 0 16px 0;padding:12px 14px;background-color:${u};border:1px solid ${d};border-radius:10px;">
            <div style="font-size:13px;font-weight:700;color:${c};margin-bottom:8px;">${At(A.title)}</div>
            <ol style="margin:0;padding-left:20px;font-size:13px;line-height:1.65;color:${f};">
              ${A.items.map((T) => `<li style="margin-bottom:4px;">${At(T)}</li>`).join("")}
            </ol>
          </div>`;
      case "cta_button": {
        const T = ku(gt(A.url));
        return T ? `<div style="margin:18px 0;">
            <a href="${T}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:10px 20px;border-radius:8px;background-color:${Ut(r.primaryColor)};color:#ffffff;font-size:13px;font-weight:700;text-decoration:none;">${At(A.label)}</a>
          </div>` : "";
      }
      case "bot_card_footer":
        return `<div style="margin-top:20px;padding-top:14px;border-top:1px dashed ${d};font-size:12px;line-height:1.6;color:${f};">
            <div style="font-weight:700;color:${c};">${At(A.botName || r.brandTitle)}${A.botRole ? ` · ${At(A.botRole)}` : ""}</div>
            ${A.mailbox ? `<div>独立邮箱：${At(A.mailbox)}</div>` : ""}
            ${A.verifyPhone ? `<div>独立核验总机：${At(A.verifyPhone)}</div>` : ""}
            <div style="margin-top:4px;font-size:11px;opacity:0.85;">${At(A.disclaimer || "企业自述，未经第三方机构核验。涉及价格确认或合同承诺请通过官网总机独立复核。")}</div>
          </div>`;
    }
  }).join(`
`);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${Ut(gt(r.brandTitle))}</title>
</head>
<body style="margin:0;padding:20px 12px;background-color:${o};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:640px;border-collapse:collapse;background-color:${i};border:1px solid ${d};border-radius:14px;overflow:hidden;">
          <tr>
            <td style="padding:18px 24px;background-color:${Ut(h)};">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">
                <tr>
                  ${k ? `<td width="44" style="vertical-align:middle;padding-right:12px;"><img src="${k}" alt="" width="36" height="36" style="display:block;width:36px;height:36px;border-radius:8px;object-fit:contain;" /></td>` : `<td width="44" style="vertical-align:middle;padding-right:12px;"><div style="width:36px;height:36px;border-radius:9px;background-color:${Ut(_)};border:1px solid ${Ut(S)};color:#ffffff;font-size:16px;font-weight:800;line-height:34px;text-align:center;box-sizing:border-box;">${Ut(g)}</div></td>`}
                  <td style="vertical-align:middle;">
                    <div style="font-size:16px;font-weight:700;color:${v};line-height:1.3;">${At(r.brandTitle)}</div>
                    ${r.brandSubtitle ? `<div style="font-size:12px;color:${m};margin-top:2px;">${At(r.brandSubtitle)}</div>` : ""}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:0;">${L}</td>
          </tr>
          <tr>
            <td style="padding:22px 24px;">
              ${C}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
function Dn(t, e) {
  const r = Qn.parse(t), n = [];
  n.push(`【${gt(r.brandTitle)}】${r.brandSubtitle ? ` · ${gt(r.brandSubtitle)}` : ""}`), n.push("");
  for (const o of r.blocks)
    if (o.visible)
      switch (o.type) {
        case "headline":
          n.push(gt(o.text)), o.subtitle && n.push(gt(o.subtitle)), n.push("");
          break;
        case "callout":
          n.push(
            `${o.label ? `[${gt(o.label)}] ` : ""}${gt(o.text)}`
          ), n.push("");
          break;
        case "kv_table":
          o.title && n.push(`■ ${gt(o.title)}`);
          for (const i of o.rows)
            n.push(`- ${gt(i.key)}：${gt(i.value)}`);
          n.push("");
          break;
        case "paragraph":
          n.push(gt(o.text)), n.push("");
          break;
        case "numbered_section":
          n.push(`■ ${gt(o.title)}`), o.items.forEach((i, d) => {
            n.push(`${d + 1}. ${gt(i)}`);
          }), n.push("");
          break;
        case "cta_button":
          n.push(`${gt(o.label)}：${gt(o.url)}`), n.push("");
          break;
        case "bot_card_footer":
          n.push("--"), n.push(
            `${gt(o.botName || r.brandTitle)}${o.botRole ? ` | ${gt(o.botRole)}` : ""}`
          ), o.mailbox && n.push(`独立邮箱：${gt(o.mailbox)}`), o.verifyPhone && n.push(`独立核验总机：${gt(o.verifyPhone)}`), n.push(
            gt(
              o.disclaimer || "企业自述，未经第三方机构核验。"
            )
          );
          break;
      }
  return n.join(`
`).trim();
}
function Nu(t = "TorchLink 炬联 · 业务雷达") {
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
function Cu(t = "TorchLink 炬联 · 官方通知") {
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
function _u(t = "焱盛科技有限公司") {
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
function ia(t, e) {
  switch (t) {
    case "radar_dark":
      return Nu(e);
    case "official_letter":
      return Cu(e);
    case "business_rfq":
      return _u(e);
  }
}
const Su = ve([
  "minimal_white",
  "tech_dark",
  "brand_gradient",
  "classic_split"
]), Eu = ve([
  "name",
  "title",
  "org",
  "mailbox",
  "phone",
  "website",
  "boundary",
  "badge",
  "custom"
]), Tu = H({
  id: l().min(1).max(60),
  kind: Eu,
  text: l().trim().max(240),
  x: nt().min(0).max(900),
  y: nt().min(0).max(540),
  fontSize: nt().min(10).max(64),
  fontWeight: ve(["normal", "medium", "semibold", "bold"]),
  color: Fr,
  align: ve(["left", "center", "right"]).default("left"),
  visible: Ae().default(!0)
}), ea = H({
  width: kt(900).default(900),
  height: kt(540).default(540),
  preset: Su,
  backgroundColor: Fr,
  backgroundGradientEnd: Fr.optional(),
  accentColor: Fr,
  accentBarColor: Fr.optional(),
  logoUrl: ja.optional(),
  logoX: nt().min(0).max(840).default(56),
  logoY: nt().min(0).max(480).default(44),
  logoSize: nt().min(28).max(120).default(56),
  showQrCode: Ae().default(!0),
  qrTargetUrl: Ba.optional(),
  complianceFootnote: l().trim().min(4).max(160),
  elements: me(Tu).min(1).max(16)
}).strict();
function pa(t, e) {
  var c;
  const r = ((c = e.logoUrl) == null ? void 0 : c.trim()) || void 0, n = e.website || "https://www.torchling.com", o = e.mailbox || "rfq-01@torchling.com", i = e.boundarySummary || "授权边界：仅限商务询价与日程协调，无权下单或签约", d = `企业自述，未经第三方核验 · 独立核验总机 ${e.verifyPhone}`;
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
const Pd = "请求被网关拦截或暂无此操作权限，请稍后重试或联系管理员", Au = /* @__PURE__ */ new Set([
  "tenant_not_found",
  "cross_tenant_collision",
  "principal_disabled",
  "principal_identity_conflict",
  "workspace_forbidden",
  "session_revoked"
]);
class yt extends Error {
  constructor(r, n, o, i) {
    super(n);
    Br(this, "code");
    Br(this, "status");
    Br(this, "details");
    this.name = "TorchLinkHttpError", this.code = r, this.status = o, this.details = i;
  }
}
function di(t) {
  if (t instanceof yt && !(!t.details || typeof t.details != "object" || Array.isArray(t.details)))
    return t.details;
}
function Iu(t) {
  if (!(t instanceof yt) || t.code !== "403_FORBIDDEN")
    return !1;
  const e = di(t);
  return e ? !!(e.isHtmlResponse || e.isGatewayBlock || e.isStructuredJson === !1) : !1;
}
function Fn(t, e) {
  var i;
  if (!(t instanceof yt) || t.code !== "403_FORBIDDEN")
    return !1;
  const r = di(t), n = (i = r == null ? void 0 : r.method) == null ? void 0 : i.toUpperCase(), o = r == null ? void 0 : r.path;
  return e.source === "session" && !e.sessionLoaded ? !(n && n !== "GET") : n && n !== "GET" || !r || r.isStructuredJson !== !0 || r.isGatewayBlock || r.isHtmlResponse ? !1 : !e.sessionLoaded && (o === "/session/me" || o === "/auth/session") ? !0 : !!(r.serverCode === "403_FORBIDDEN" && r.reason && Au.has(r.reason));
}
function Rt(t, e) {
  if (t instanceof yt) {
    if (Iu(t))
      return Pd;
    if (t.message.trim()) return t.message.trim();
  }
  return t instanceof Error && t.message.trim() ? t.message.trim() : e;
}
const En = ve(["E0", "E1", "E2", "E3", "E4"]);
function Rd(t) {
  return t === "E3" || t === "E4";
}
const Od = ve([
  "synced",
  "syncing",
  "lagging",
  "stale",
  "error"
]), Pu = ve(["INBOX", "Sent", "Drafts", "Junk"]), Ru = H({
  directory: Pu,
  label: l(),
  state: Od,
  lastSyncedAt: l(),
  uidvalidity: nt().int().nonnegative(),
  lagMinutes: nt().optional(),
  detail: l()
}), Ou = H({
  mailboxId: l(),
  mailboxAddress: l(),
  overallState: Od,
  summaryText: l(),
  lastSyncedAt: l(),
  directories: me(Ru)
}), $u = ve([
  "draft",
  "pending_approval",
  "submitting",
  "accepted_by_provider",
  "in_flight_unknown",
  "reconciled_not_sent",
  "blocked_high_risk"
]), Po = "正在核对，请勿重发；本系统不会自动重发，但不承诺外部服务商/收件方只投递一次", Mu = ve([
  "revoked_confirmed",
  "pending_verification",
  "retry_scheduled",
  "failed_manual_required",
  "not_applicable"
]), Du = ve([
  "app_password",
  "oauth_token_consent",
  "active_session",
  "forwarding_filter_rule",
  "caldav_token",
  "mailbox_human_usability"
]);
function ju(t) {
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
function Un(t) {
  return t === "pending_verification" || t === "retry_scheduled" || t === "failed_manual_required";
}
const Bu = l().trim().min(6, "请填写 ARSP 正式颁发的国家智能体身份编码").refine(
  (t) => !t.startsWith("1.2.156.3088") && !t.includes("1.2.156.3088"),
  "非正式试验段（1.2.156.3088）不可填入正式身份码槽位，请移步下方开源 ACPs 沙箱区校验"
).refine(
  (t) => /^[A-Za-z0-9.:/_-]{6,128}$/.test(t),
  "身份编码仅允许包含标准字符（字母、数字及 . : / _ -）"
), Lu = H({
  aicCode: Bu,
  arspIssuer: l().trim().min(2, "请填写正式颁发机构（ARSP）名称"),
  arspCredentialRef: l().trim().min(6, "请填写 ARSP 正式颁发凭证编号或核验凭据")
}), zu = H({
  providerName: l(),
  webmailUrl: l().url(),
  adminConsoleUrl: l().url(),
  emergencySteps: me(l()),
  cachedAt: l(),
  note: l()
}), Fu = H({
  status: ve(["healthy", "degraded", "offline"]),
  lastHeartbeatAt: l(),
  latencyMs: nt().optional(),
  offlineMessage: l().optional(),
  escapeCard: zu
}), $d = H({
  userId: l(),
  principal_id: l(),
  tenant_id: l(),
  roles: me(l()),
  authorized_project_ids: me(l()),
  auth_mode: ve(["httponly_cookie", "mock_session", "host_assertion"]),
  active_bot_epoch: nt().int().positive(),
  name: l(),
  title: l(),
  orgName: l(),
  mailboxId: l(),
  mailboxAddress: l(),
  avatarText: l(),
  role: ve(["operator", "manager"])
}), hs = [115, 116, 97, 108, 119, 97, 114, 116];
function Uu(t) {
  if (typeof t != "string" || t.length !== 13 || !t.endsWith("_jmap"))
    return !1;
  for (let e = 0; e < hs.length; e += 1)
    if (t.charCodeAt(e) !== hs[e])
      return !1;
  return !0;
}
const La = H({
  id: l(),
  name: l(),
  sizeLabel: l(),
  sha256: l(),
  contentType: l(),
  blobId: l().optional(),
  sizeBytes: nt().int().nonnegative().optional(),
  source: du(
    (t) => Uu(t) || t === "resend" || t === "inline" || t === "sample"
  ).optional()
}), Md = H({
  atSendTime: l(),
  currentStatus: l(),
  coverageGap: l(),
  inboundDomainCheck: H({
    level: En,
    spf: ve(["pass", "fail", "none"]),
    dkim: ve(["pass", "fail", "none"]),
    dmarc: ve(["pass", "fail", "none"]),
    summary: l()
  })
}), Hu = H({
  id: l(),
  outgoing: Ae(),
  senderDisplay: l(),
  senderEmail: l(),
  senderBotId: l().optional(),
  rfcMessageId: l().optional(),
  timeLabel: l(),
  sentAtIso: l(),
  bodyText: l(),
  bodyHtml: l().optional(),
  hasRemoteImages: Ae().optional(),
  attachments: me(La),
  securitySnapshot: Md.optional()
}), li = H({
  actionId: l(),
  approvalId: l().optional(),
  threadId: l().optional(),
  recipient: l(),
  subject: l(),
  senderDisplay: l(),
  senderMode: ve(["human", "bot"]),
  botId: l().optional(),
  state: $u,
  idempotencyKey: l(),
  createdAt: l(),
  statusDetail: l(),
  requiresNewApprovalOnNotSent: Ae().optional()
}), xn = H({
  id: l(),
  folder: ve(["inbox", "sent", "drafts", "archived"]),
  unread: Ae(),
  pending: Ae(),
  starred: Ae(),
  labels: me(H({ id: l(), name: l(), color: l() })),
  fromName: l(),
  fromEmail: l(),
  participants: me(l()),
  timeLabel: l(),
  subject: l(),
  snippet: l(),
  verificationLevel: En,
  verifyLabel: l(),
  botHandling: Ae(),
  botId: l().optional(),
  botName: l().optional(),
  botQueuedAutoReplies: nt().int().nonnegative(),
  humanTakenOver: Ae(),
  takenOverBy: l().optional(),
  takenOverAt: l().optional(),
  botDraftReady: H({
    draftId: l(),
    botName: l(),
    body: l(),
    subject: l(),
    to: l(),
    approvedToSend: Ae()
  }).optional(),
  highRiskPause: H({
    triggeredPhrase: l(),
    friendlyNotice: l(),
    routedTo: me(l()),
    originalQuote: l(),
    managerApproved: Ae(),
    legalApproved: Ae()
  }).optional(),
  pendingSendAction: li.optional(),
  noticeType: ve(["none", "blue", "warn"]),
  noticeText: l(),
  messages: me(Hu),
  securityDetails: Md,
  /** V2.2: Pure internal Bot-forward thread metadata (zero external recipients, max 3 hops) */
  internalForwardMeta: H({
    isInternalOnly: kt(!0),
    sourceThreadId: l(),
    targetBotId: l(),
    targetBotName: l(),
    targetBotMailbox: l(),
    hopCount: nt().int().positive(),
    maxHops: kt(3),
    visitedBotIds: me(l()),
    externalRecipientsStripped: kt(!0)
  }).optional(),
  /** V2.15: Existing mail_threads.updated_at ISO timestamp & derived deterministic revision */
  updatedAt: l().optional(),
  revision: l().optional()
}), Vu = H({
  id: l(),
  name: l(),
  contentType: l(),
  sizeLabel: l(),
  sizeBytes: nt().int().nonnegative().optional(),
  sha256: l(),
  downloadable: Ae()
}), Wu = H({
  threadId: l(),
  messageId: l(),
  rfcMessageId: l().nullable().optional(),
  subject: l(),
  senderDisplay: l(),
  senderEmail: l(),
  sentAtIso: l(),
  snippet: l(),
  trustLevel: En,
  isInternal: Ae(),
  attachmentsMeta: me(Vu),
  updatedAt: l(),
  revision: l(),
  etag: l()
}), qu = H({
  subject: l(),
  body: l(),
  attachments: me(La),
  customized: Ae(),
  subjectCustomized: Ae().default(!1),
  bodyCustomized: Ae().default(!1),
  attachmentsCustomized: Ae().default(!1),
  systemChecked: Ae(),
  humanConfirmed: Ae(),
  needsRecheck: Ae()
}), vs = H({
  id: l(),
  mode: ve(["new", "reply", "reply_all", "forward"]),
  threadId: l().optional(),
  senderMode: ve(["human", "bot"]),
  botId: l().optional(),
  to: l(),
  cc: l().optional(),
  subject: l(),
  body: l(),
  quotedText: l().optional(),
  attachments: me(La),
  updatedAt: l(),
  botOriginated: Ae().optional(),
  approvedByHuman: Ae().optional(),
  perVendorOverrides: lu(l(), qu).optional()
}), Zu = H({
  mailboxAddress: l(),
  senderMode: ve(["human", "bot"]),
  botId: l().nullable(),
  fencingEpoch: nt().int().positive(),
  recipientEmail: l(),
  cc: me(l()),
  subject: l(),
  bodyDigest: l(),
  attachmentsDigest: l(),
  quotedDigest: l(),
  isolatedThreadScope: l()
}), Dd = H({
  actionId: l(),
  approvalId: l(),
  bindingDigest: l(),
  fencingEpoch: nt().int().positive(),
  expiresAt: l(),
  recipientEmail: l(),
  bindingSnapshot: Zu
}), Gu = H({
  recipientEmail: l(),
  vendorName: l(),
  subject: l(),
  body: l(),
  quotedText: l().optional(),
  attachments: me(La),
  isolatedThreadTitle: l(),
  highRiskMatch: H({
    phrase: l(),
    reason: l()
  }).optional(),
  systemChecked: Ae(),
  approvalFreeze: Dd.optional()
}), Xu = H({
  canSendImmediately: Ae(),
  isCrossVendorRfq: Ae(),
  crossVendorBanner: l().optional(),
  isolatedPreviews: me(Gu),
  /** 向后兼容单封主冻结凭据（多封时每封各自携带 isolatedPreviews[i].approvalFreeze） */
  primaryFreeze: Dd.optional(),
  blockedReason: l().optional(),
  highRiskDualApproval: H({
    phrase: l(),
    friendlyMessage: l(),
    originalQuote: l(),
    routedTo: me(l()),
    cannotAutoRelease: kt(!0)
  }).optional(),
  botNotApprovedError: l().optional()
}), Ku = H({
  approval_id: l().min(1),
  expected_binding_digest: l().min(1),
  idempotency_key: l().min(1),
  fencing_epoch: nt().int().positive().optional()
}), Yu = H({
  actions: me(li),
  createdThreads: me(xn),
  blocked: Ae(),
  message: l()
}), Ju = H({
  action: li,
  oldApprovalTokenVoided: Ae(),
  requiresNewApproval: Ae(),
  message: l()
}), bs = ve([
  "NEEDS-ACTION",
  "ACCEPTED",
  "DECLINED",
  "TENTATIVE",
  "CANCELLED"
]), Qu = H({
  id: l(),
  layer: ve(["work", "bot"]),
  title: l(),
  date: l(),
  startTime: l(),
  endTime: l(),
  timezone: l(),
  status: ve([
    "confirmed",
    "reschedule_requested",
    "proposed_pending",
    "declined",
    "cancelled",
    "paused_for_review"
  ]),
  imip_partstat: bs,
  confirmed_status: ve(["confirmed", "unconfirmed", "declined", "cancelled"]),
  statusLabel: l(),
  attendeeEmail: l().optional(),
  attendeeName: l().optional(),
  detail: l(),
  canSendEmail: Ae(),
  originalEventId: l().optional(),
  previousStatus: ve([
    "confirmed",
    "reschedule_requested",
    "proposed_pending",
    "declined",
    "cancelled",
    "paused_for_review"
  ]).optional(),
  previousStatusLabel: l().optional(),
  previousImipPartstat: bs.optional(),
  previousConfirmedStatus: ve(["confirmed", "unconfirmed", "declined", "cancelled"]).optional(),
  lastEmailNotification: H({
    to: l(),
    subject: l(),
    timeSummary: l(),
    sentAt: l()
  }).optional(),
  /** V2.2: Human-leading-multi-Bot calendar ownership */
  ownerType: ve(["human", "bot"]).optional(),
  ownerBotId: l().optional(),
  ownerBotName: l().optional()
}), ef = H({
  id: l(),
  layer: kt("private"),
  date: l(),
  startTime: l(),
  endTime: l(),
  timezone: l(),
  busyStatus: ve(["BUSY", "TENTATIVE", "OOO"]),
  source: ve(["freebusy_only", "stripped_on_ingest"])
}).strict(), jd = Td("layer", [
  Qu,
  ef
]);
function lr(t) {
  return t.layer === "private";
}
const Bd = H({
  id: l(),
  title: l(),
  date: l(),
  time: l(),
  timezone: l(),
  sourceLabel: l(),
  source_system: l(),
  writable: kt(!1),
  immutable: kt(!0)
}), tf = ve(["authorized", "revoked"]), gs = H({
  weekStart: l(),
  weekEnd: l(),
  timezone: l(),
  privateAuthState: tf,
  privateCalendarSyncWarning: l().optional(),
  events: me(jd),
  readOnlyDeadlines: me(Bd)
});
function Ro(t) {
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
const rf = H({
  events: me(jd),
  deadlines: me(Bd),
  deadlineConflictWarning: l().optional(),
  emailNotification: H({
    to: l(),
    subject: l(),
    timeSummary: l(),
    sentAt: l()
  }).optional()
}), nf = H({
  date: l(),
  dayLabel: l(),
  startTime: l(),
  endTime: l(),
  availability: ve(["available", "unavailable", "proposed", "unknown"]),
  displayText: l()
}), af = H({
  contactId: l().optional(),
  inviteeEmail: l(),
  inviteeName: l(),
  timezone: l(),
  privateAuthRevoked: Ae(),
  privacySummary: l(),
  slots: me(nf)
}), of = H({
  id: l(),
  email: l(),
  status: ve(["primary", "historical", "pending_review"]),
  effectiveFrom: l(),
  effectiveUntil: l().optional(),
  verifiedByReview: Ae(),
  note: l().optional()
}), oo = H({
  id: l(),
  group: ve(["vendor", "internal_bot", "bot"]),
  kind: ve(["person", "organization", "internal_bot", "external_bot"]),
  name: l(),
  org: l(),
  roleLabel: l().optional(),
  internalBotId: l().optional(),
  identifiers: me(of),
  independentVerificationPhone: H({
    number: l(),
    source: l(),
    verifiedAt: l().optional()
  }).optional(),
  regularPhones: me(l()),
  verificationLevel: En,
  verifyLabel: l(),
  verifyEvidence: me(l()),
  tags: me(l()),
  note: l(),
  sameNamePeerIds: me(l()).optional()
}), Ld = H({
  channelId: l(),
  channelType: Du,
  channelName: l(),
  state: Mu,
  updatedAt: l(),
  authorizationEndedAt: l(),
  internalBlockedAt: l(),
  submittedAt: l().nullable(),
  providerAcceptedAt: l().nullable(),
  providerReceiptAt: l().nullable(),
  detail: l()
}), sf = H({
  packageId: l(),
  createdAt: l(),
  lastCompleteSyncAt: l(),
  revokedBotId: l(),
  revokedBotName: l(),
  mailbox: l(),
  manifestSha256: l(),
  encryptedSections: me(ve(["ops", "sensitive"])),
  quorumPolicy: l(),
  encryptedPackageDownloadUrl: l(),
  signatureFingerprint: l(),
  pendingThreadsCount: nt().int().nonnegative(),
  pendingDraftsCount: nt().int().nonnegative(),
  unknownSendActionsCount: nt().int().nonnegative(),
  offlineCliCommand: l()
}), Oo = H({
  handoverId: l(),
  botId: l(),
  botName: l(),
  stoppedAt: l(),
  mailboxRemainsHumanUsable: kt(!0),
  successorType: ve(["none", "human", "new_bot"]),
  successorName: l().optional(),
  acceptanceStatus: ve(["not_assigned", "pending_acceptance", "accepted"]),
  acceptedAt: l().optional(),
  pendingReplies: me(l()),
  pendingDrafts: me(l()),
  unknownSends: me(l()),
  revocations: me(Ld),
  packageMetadata: sf
});
function xs(t) {
  if (typeof t != "string") return;
  const e = t.trim();
  return e.length > 0 ? e : void 0;
}
const zd = cu(
  (t) => {
    if (t != null) {
      if (typeof t == "string") {
        const e = t.trim();
        return e.length === 0 ? void 0 : e;
      }
      return t;
    }
  },
  l().min(1, "externalBotId 长度至少 1 个字符").max(128, "externalBotId 长度最多 128 个字符").optional()
).optional(), tn = H({
  id: l(),
  externalBotId: zd,
  name: l(),
  status: ve(["pending_approval", "active", "revoking", "revoked"]),
  internalId: l(),
  org: l(),
  role: l(),
  mailbox: l(),
  approver: l(),
  since: l(),
  revokedAt: l().optional(),
  nationalAicSlot: H({
    status: ve(["unassigned", "bound"]),
    code: l().optional(),
    arspIssuer: l().optional(),
    arspCredentialRef: l().optional(),
    note: l()
  }),
  acpsSandbox: H({
    identifier: l().optional(),
    formatValid: Ae(),
    crc16Hex: l().optional(),
    note: l()
  }),
  e2PublicCard: H({
    publisherDomain: l(),
    verificationLevel: En,
    selfAssertedNote: l(),
    successorBotId: l().optional(),
    successorBotName: l().optional(),
    knownRevocationHistory: me(l())
  }),
  allowed: me(l()),
  forbidden: me(l()),
  changes: me(l()),
  handover: Oo.optional(),
  // V2.1 extensions (backward-compatible optional fields)
  businessCard: Mn(() => hf).optional(),
  torchlingBinding: Mn(() => bf).optional(),
  nationalAicSlots: Mn(() => gf).optional(),
  // V2.2 extension: standard X.509 / SSL public certificate metadata (NEVER contains private key)
  certificate: Mn(() => Ud).optional(),
  // V2.9 extension: masked Per-Bot MCP/gateway credential metadata (NEVER contains plaintext token)
  mcpGatewayCredential: Mn(() => If).optional()
}), df = H({
  botId: l(),
  botName: l(),
  internalId: l(),
  org: l(),
  mailbox: l(),
  publisherDomain: l(),
  verificationLevel: En,
  reachable: Ae(),
  statusBanner: l(),
  statusTone: ve(["info", "revoked", "unreachable"]),
  revokedAt: l().optional(),
  scopeSummary: l(),
  successorNote: l().optional(),
  knownRevocationHistory: me(l()),
  independentVerifyGuidance: l()
}), lf = [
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
], cf = /^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$/, uf = l().trim().toLowerCase().regex(
  cf,
  "独立邮箱前缀须为 3-32 位小写字母、数字及 . _ - 组合，且首尾必须为字母或数字"
).refine((t) => !t.includes(".."), "独立邮箱前缀禁止包含连续点（..）").refine(
  (t) => !lf.includes(t),
  "该前缀属于系统保留邮局前缀，严禁用于 Bot 邮箱，请更换业务前缀"
), ys = H({
  orgName: l().trim().min(2).max(120),
  legalEntityName: l().trim().min(2).max(120),
  botSubdomain: l().trim().min(3).max(120),
  officialWebsite: l().trim().url(),
  independentVerifyPhone: l().trim().min(5).max(40),
  verifyPhoneSource: l().trim().min(2).max(160),
  publicStatement: l().trim().min(4).max(1e3),
  defaultBotBoundaryNote: l().trim().min(4).max(600),
  publicDirectoryUrl: l().trim().min(1).max(260),
  selfAssertedDisclaimer: l().refine(
    (t) => t.includes("企业自述，未经第三方机构核验"),
    "对外自述声明必须包含“企业自述，未经第三方机构核验”"
  ),
  cardDesign: ea.optional(),
  updatedAt: l()
}), ff = H({
  orgName: l().trim().min(2, "企业名称至少 2 个字符").max(120),
  legalEntityName: l().trim().min(2, "法人主体全称至少 2 个字符").max(120),
  botSubdomain: l().trim().toLowerCase().regex(
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/,
    "请输入合法的企业邮箱域名（支持一级域名如 torchling.com 或独立子域）"
  ).optional(),
  officialWebsite: l().trim().url("请填写合法的企业官网地址（需含 https://）"),
  independentVerifyPhone: l().trim().min(5, "请填写独立核验总机电话").max(40),
  verifyPhoneSource: l().trim().min(2, "请注明独立核验电话来源").max(160),
  publicStatement: l().trim().min(4, "请填写企业对外公开简介与授权说明").max(1e3),
  defaultBotBoundaryNote: l().trim().min(4, "请填写默认 Bot 权限边界声明").max(600),
  cardDesign: ea.optional()
}), mf = H({
  name: l(),
  role: l(),
  mailbox: l(),
  status: ve(["pending_approval", "active", "revoking", "revoked"]),
  e2Note: l()
}).strict(), pf = H({
  orgName: l(),
  legalEntityName: l(),
  botSubdomain: l(),
  officialWebsite: l(),
  independentVerifyPhone: l(),
  verifyPhoneSource: l(),
  publicStatement: l(),
  defaultBotBoundaryNote: l(),
  publicDirectoryUrl: l(),
  selfAssertedDisclaimer: l().refine((t) => t.includes("企业自述，未经第三方机构核验")),
  bots: me(mf)
}).strict(), hf = H({
  displayName: l().trim().min(1).max(80),
  roleTitle: l().trim().min(1).max(100),
  orgName: l().trim().min(1).max(120),
  boundarySummary: l().trim().min(1).max(400),
  verifyPhone: l().trim().min(3).max(40),
  publicCardUrl: l().trim().min(1).max(260),
  signatureText: l().max(1200),
  autoAppendSignature: Ae(),
  cardDesign: ea.optional()
}), vf = H({
  displayName: l().trim().min(1, "电子名片展示名不能为空").max(80),
  roleTitle: l().trim().min(1, "岗位职责头衔不能为空").max(100),
  boundarySummary: l().trim().min(1, "授权边界摘要不能为空").max(400),
  verifyPhone: l().trim().min(3, "请填写独立核验总机电话").max(40),
  signatureText: l().trim().min(2, "签名档文案不能为空").max(1200),
  autoAppendSignature: Ae(),
  cardDesign: ea.optional()
}), bf = H({
  status: ve(["unbound", "token_issued", "bound", "revoked"]),
  tokenHint: l().refine(
    (t) => !t || t.includes("****"),
    "绑定凭证摘要必须脱敏掩码（如 tlb_****a9f2），严禁包含明文"
  ).optional(),
  issuedAt: l().optional(),
  expiresAt: l().optional(),
  revokedAt: l().optional()
}), gf = H({
  oidPrefix: kt("1.2.156.3088"),
  version: l().optional(),
  arspCode: l().optional(),
  requesterCode: l().optional(),
  ontologyCode: l().optional(),
  instanceCode: l().optional(),
  bindingState: ve(["unassigned", "sandbox_only", "official_bound"])
}), xf = H({
  name: l().trim().min(2, "Bot 名称至少 2 个字符").max(60, "Bot 名称最多 60 个字符"),
  role: l().trim().min(2, "岗位职责至少 2 个字符").max(80, "岗位职责最多 80 个字符"),
  mailboxPrefix: uf,
  allowed: me(l().trim().min(1, "允许动作条目不可为空")).min(1, "请至少填写 1 项允许执行的动作"),
  forbidden: me(l().trim().min(1, "禁止红线条目不可为空")).min(1, "请至少填写 1 项明确禁止的红线"),
  signatureText: l().trim().max(1200).optional(),
  acpsSandboxCode: l().trim().max(128).refine(
    (t) => !t || !t.includes("1.2.156.3088"),
    "申请阶段严禁自生成或提交 1.2.156.3088 正式国标编码，请获批后向官方 ARSP 申领或在沙箱区校验"
  ).optional(),
  /** V2.6：可选宿主 Bot ID（如炬灵 public.bots.id CUID），长度 1..128，空串视为 undefined */
  externalBotId: zd
}).strict(), yf = H({
  bot: tn,
  provisionedMailbox: l().min(3),
  provisionedAccountId: l().min(1),
  oneTimeBindingToken: l().min(8),
  bindingTokenExpiresAt: l().min(1),
  bindingTokenNote: l().min(1)
}), za = ve([
  "rfq",
  "clarification",
  "reschedule",
  "handover",
  "compliance_decline",
  "general"
]), io = H({
  id: l().min(1),
  name: l().trim().min(1).max(80),
  category: za,
  subjectTemplate: l().trim().min(1).max(200),
  bodyTemplate: l().trim().min(1).max(4e3),
  appendBotSignature: Ae(),
  visualDesign: Qn.optional(),
  updatedAt: l(),
  updatedBy: l()
}), wf = H({
  id: l().trim().min(1).optional(),
  name: l().trim().min(1, "模板名称不能为空").max(80),
  category: za,
  subjectTemplate: l().trim().min(1, "主题模板不能为空").max(200),
  bodyTemplate: l().trim().min(1, "正文模板不能为空").max(4e3),
  appendBotSignature: Ae(),
  visualDesign: Qn.optional()
}), Fd = ve(["llm", "builtin_engine"]), kf = H({
  prompt: l().trim().min(2, "请用一句话描述需要的邮件模板风格或用途").max(500),
  category: za.optional(),
  preferredPreset: Ad.optional(),
  brandTitle: l().trim().max(80).optional(),
  themeMode: ve(["light", "dark"]).optional()
}), Nf = H({
  engineSource: Fd,
  name: l().min(1),
  category: za,
  subjectTemplate: l().min(1),
  bodyTemplate: l().min(1),
  visualDesign: Qn,
  compiledHtml: l().min(1)
}), Cf = H({
  prompt: l().trim().min(2, "请用一句话描述需要的名片风格或品牌气质").max(500),
  targetType: ve(["enterprise", "bot"]),
  orgName: l().trim().min(1).max(120),
  displayName: l().trim().min(1).max(80),
  roleTitle: l().trim().min(1).max(100),
  mailbox: l().trim().max(160).optional(),
  verifyPhone: l().trim().min(3).max(40),
  website: Ba.optional(),
  boundarySummary: l().trim().max(300).optional(),
  logoUrl: ja.optional()
}), _f = H({
  id: l().min(1),
  title: l().min(1),
  styleTag: l().min(1),
  canvas: ea
}), Sf = H({
  engineSource: Fd,
  candidates: me(_f).length(3)
}), Ud = H({
  certId: l().min(1),
  botId: l().min(1),
  serialNumber: l().min(1),
  algorithm: l().min(1),
  subjectDn: l().min(1),
  publicKeyPem: l().min(1),
  certificatePem: l().min(1),
  sha256Fingerprint: l().min(16),
  notBefore: l().min(1),
  notAfter: l().min(1),
  status: ve(["active", "revoked"]),
  revokedAt: l().optional()
}).strict(), Ef = H({
  verified: Ae(),
  certId: l().min(1),
  botId: l().min(1),
  algorithm: l().min(1),
  sha256Fingerprint: l().min(16),
  serialNumber: l().min(1),
  challenge: l().min(16),
  signatureBase64: l().min(1),
  verifiedAt: l().min(1)
}), Tf = H({
  sourceThreadId: l().trim().min(1, "请选择源邮件会话"),
  targetBotId: l().trim().min(1, "请选择目标本企业内部 Bot"),
  internalNote: l().max(2e3).default(""),
  hopCount: nt().int().min(0).max(10).optional(),
  visitedBotIds: me(l()).max(20).optional(),
  /** Explicitly rejected if caller attempts to smuggle any external recipient */
  externalRecipients: me(l()).optional()
}).strict(), Af = H({
  thread: xn,
  hopCount: nt().int().positive().max(3),
  maxHops: kt(3),
  visitedBotIds: me(l()),
  externalRecipientsIsolated: kt(!0),
  message: l()
}), ws = H({
  principalId: l(),
  delegateBotId: l().nullable(),
  delegateBotName: l().nullable().optional(),
  delegateBotMailbox: l().nullable().optional(),
  updatedAt: l()
}), If = H({
  credentialId: l().min(1),
  tokenHint: l().refine(
    (t) => t.includes("****"),
    "MCP 网关凭据摘要必须脱敏掩码（如 tlbot_****a9f2），严禁包含明文"
  ),
  label: l().min(1),
  fencingEpoch: nt().int().positive(),
  status: ve(["active", "revoked"]),
  issuedAt: l().min(1),
  expiresAt: l().optional(),
  lastUsedAt: l().optional(),
  revokedAt: l().optional()
}).strict(), Pf = H({
  credentialId: l().min(1),
  botId: l().min(1),
  botName: l().min(1),
  mailbox: l().min(3),
  fencingEpoch: nt().int().positive(),
  /** One-time plaintext credential (tlbot_...); NEVER persisted in DB */
  gatewayToken: l().min(16),
  tokenHint: l().refine(
    (t) => t.includes("****"),
    "MCP 网关凭据摘要必须脱敏掩码（如 tlbot_****a9f2）"
  ),
  label: l().min(1),
  issuedAt: l().min(1),
  expiresAt: l().optional(),
  revokedPreviousCount: nt().int().nonnegative(),
  note: l().min(1)
}).strict();
H({
  botId: l().min(1),
  revokedCount: nt().int().nonnegative(),
  revokedAt: l().min(1),
  message: l().min(1)
}).strict();
function ks(t) {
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
const ci = ve(["REQUEST", "CANCEL"]), Rf = ve([
  "preview",
  "sent",
  "partial_failed",
  "cancelled",
  "failed"
]), Of = ve([
  "pending",
  "sent",
  "failed",
  "skipped"
]), $f = ve([
  "NEEDS-ACTION",
  "ACCEPTED",
  "DECLINED",
  "TENTATIVE"
]), ui = ve([
  "REQ-PARTICIPANT",
  "OPT-PARTICIPANT",
  "NON-PARTICIPANT",
  "CHAIR"
]), Hd = ve(["isolated", "shared"]), Mf = H({
  email: l().trim().min(3).max(254),
  name: l().max(120).optional(),
  role: ui.optional()
}), Vd = H({
  icalUid: l().trim().min(1).max(255).optional(),
  sequence: nt().int().min(0).optional(),
  method: ci,
  title: l().min(1).max(200),
  description: l().max(4e3).optional(),
  location: l().max(300).optional(),
  startIso: l().min(1).max(64),
  endIso: l().min(1).max(64),
  tzid: l().trim().min(1).max(100),
  rrule: l().trim().min(1).max(500).nullable().optional(),
  recurrenceId: l().trim().min(1).max(64).nullable().optional(),
  organizerEmail: l().trim().min(3).max(254).optional(),
  organizerName: l().max(120).optional(),
  attendees: me(Mf).min(1).max(50),
  attendeeVisibility: Hd.optional(),
  approvalRef: l().trim().max(160).nullable().optional()
}), Df = H({
  email: l(),
  name: l(),
  role: ui,
  isExternal: Ae()
}), jf = H({
  icalUid: l(),
  sequence: nt().int().min(0),
  method: ci,
  title: l(),
  description: l(),
  location: l(),
  startIso: l(),
  endIso: l(),
  tzid: l(),
  rrule: l().nullable().optional(),
  recurrenceId: l().nullable().optional(),
  organizerEmail: l(),
  organizerName: l(),
  attendeeVisibility: Hd,
  approvalRef: l().nullable().optional(),
  attendees: me(Df),
  internalAttendeeCount: nt().int().min(0),
  externalAttendeeCount: nt().int().min(0),
  previewSummary: l(),
  icsPreview: l(),
  previewDigest: l().length(64)
}), Bf = Vd.extend({
  icalUid: l().trim().min(1).max(255),
  sequence: nt().int().min(0),
  previewDigest: l().trim().length(64)
}), Lf = H({
  email: l(),
  name: l(),
  role: ui,
  isExternal: Ae(),
  deliveryStatus: Of,
  deliveryError: l().nullable().optional(),
  rfcMessageId: l().nullable().optional(),
  partstat: $f,
  replySequence: nt().int(),
  replyComment: l().nullable().optional(),
  repliedAt: l().nullable().optional(),
  replyMessageId: l().nullable().optional(),
  updatedAt: l()
}), Ns = H({
  invitationId: l(),
  deliveryId: l(),
  icalUid: l(),
  sequence: nt().int().min(0),
  method: ci,
  status: Rf,
  title: l(),
  description: l(),
  location: l(),
  startIso: l(),
  endIso: l(),
  tzid: l(),
  rrule: l().nullable().optional(),
  recurrenceId: l().nullable().optional(),
  organizerEmail: l(),
  organizerName: l(),
  previewDigest: l(),
  approvalRef: l().nullable().optional(),
  createdAt: l(),
  updatedAt: l(),
  attendees: me(Lf)
});
function zf(t) {
  const e = new TextEncoder().encode(t);
  let r = 65535;
  for (const n of e) {
    r ^= n << 8;
    for (let o = 0; o < 8; o += 1)
      (r & 32768) !== 0 ? r = (r << 1 ^ 4129) & 65535 : r = r << 1 & 65535;
  }
  return r.toString(16).toUpperCase().padStart(4, "0");
}
function $o(t) {
  const e = JSON.stringify(t);
  let r = 3735928559 ^ e.length, n = 1103547991 ^ e.length;
  for (let c = 0; c < e.length; c += 1) {
    const f = e.charCodeAt(c);
    r = Math.imul(r ^ f, 2654435761), n = Math.imul(n ^ f, 1597334677);
  }
  r = Math.imul(r ^ r >>> 16, 2246822507) ^ Math.imul(n ^ n >>> 13, 3266489909), n = Math.imul(n ^ n >>> 16, 2246822507) ^ Math.imul(r ^ r >>> 13, 3266489909);
  const o = (r >>> 0).toString(16).padStart(8, "0"), i = (n >>> 0).toString(16).padStart(8, "0"), d = zf(e);
  return `sha256-bind:${o}${i}-${d}`;
}
const Fa = $c(null);
function Tn() {
  const t = ni(Fa);
  if (!t)
    throw new Error("useHost must be used inside a HostContext.Provider");
  return t;
}
const Cs = {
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
function Ff(t) {
  return t instanceof Error && t.name === "AbortError";
}
function Uf(t) {
  return t instanceof yt ? t.code === "401_UNAUTHENTICATED" ? !0 : Fn(t, {
    source: "sub_api",
    sessionLoaded: !0
  }) : !1;
}
function Hf(t, e, r) {
  const n = r.intervalMs, o = r.timeoutMs ?? 4500;
  let i = e.escapeCard, d = e.lastHeartbeatAt, c = null, f = null, u = !1;
  function h() {
    u = !0, c && (clearInterval(c), c = null), f && (f.abort(), f = null);
  }
  async function v() {
    var _;
    if (u)
      return {
        status: "offline",
        lastHeartbeatAt: d,
        escapeCard: i
      };
    f && f.abort();
    const m = new AbortController();
    f = m;
    let k = !1, p = null;
    const g = new Promise((S, M) => {
      p = setTimeout(() => {
        k = !0, m.abort(), M(new Error("heartbeat_timeout"));
      }, o);
    });
    try {
      const S = await Promise.race([
        t.getControlPlaneHealth(m.signal),
        g
      ]);
      return i = S.escapeCard, S.status !== "offline" && S.lastHeartbeatAt && (d = S.lastHeartbeatAt), !u && f === m && r.onHealthUpdate(S), S;
    } catch (S) {
      if (!k && (u || Ff(S)))
        return {
          status: "offline",
          lastHeartbeatAt: d,
          escapeCard: i
        };
      if (Uf(S))
        return h(), (_ = r.onAuthError) == null || _.call(r, S), {
          status: "offline",
          lastHeartbeatAt: d,
          offlineMessage: S.message,
          escapeCard: i
        };
      const M = {
        status: "offline",
        lastHeartbeatAt: d,
        offlineMessage: "连接已中断 · 界面离线不代表 Bot 已停发",
        escapeCard: i
      };
      return !u && f === m && r.onHealthUpdate(M), M;
    } finally {
      p !== null && clearTimeout(p), f === m && (f = null);
    }
  }
  return {
    start() {
      u = !1, c && clearInterval(c), c = setInterval(() => {
        v();
      }, n);
    },
    stop() {
      h();
    },
    probe: v
  };
}
const so = "torchlink-web-standalone", Vf = H({
  authenticated: kt(!0),
  csrfToken: l().min(1),
  user: $d
});
var Zt;
class Wf {
  constructor(e = {}) {
    Br(this, "mode", "http");
    Br(this, "baseUrl");
    Br(this, "fetchImpl");
    Br(this, "timeoutMs");
    as(this, Zt, null);
    this.baseUrl = (e.baseUrl ?? "/api/v1").replace(/\/$/, ""), this.fetchImpl = e.fetchImpl ?? globalThis.fetch.bind(globalThis), this.timeoutMs = e.timeoutMs ?? 1e4;
  }
  async buildHttpErrorFromResponse(e, r, n) {
    const o = e.headers.get("content-type") ?? "";
    let i = "";
    try {
      i = await e.text();
    } catch {
      i = "";
    }
    let d = !1, c, f, u;
    if (i.trim())
      try {
        const m = JSON.parse(i);
        if (m && typeof m == "object" && !Array.isArray(m)) {
          d = !0;
          const k = m;
          typeof k.message == "string" && k.message.trim() && (c = k.message.trim()), typeof k.code == "string" && k.code.trim() && (f = k.code.trim()), typeof k.reason == "string" && k.reason.trim() && (u = k.reason.trim());
        }
      } catch {
      }
    const h = !d && (/text\/html|application\/xhtml/i.test(o) || /<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]/i.test(i)), v = {
      path: r,
      method: n,
      contentType: o || void 0,
      isStructuredJson: d,
      isGatewayBlock: !d,
      isHtmlResponse: h,
      serverCode: f,
      reason: u
    };
    return e.status === 401 ? (Jr(this, Zt, null), new yt(
      "401_UNAUTHENTICATED",
      c || "登录状态已失效，请重新登录",
      401,
      v
    )) : e.status === 403 ? new yt(
      "403_FORBIDDEN",
      c || (h || !d ? Pd : "当前账号无此操作权限"),
      403,
      v
    ) : new yt(
      "HTTP_ERROR",
      c || `请求失败 (${e.status})`,
      e.status,
      v
    );
  }
  async request(e, r, n = {}) {
    const o = new AbortController(), i = n.signal, d = () => o.abort();
    i && (i.aborted ? o.abort() : i.addEventListener("abort", d, { once: !0 }));
    let c = !1;
    const f = setTimeout(() => {
      c = !0, o.abort();
    }, this.timeoutMs), u = (n.method ?? "GET").toUpperCase(), h = u === "POST" || u === "PATCH" || u === "PUT" || u === "DELETE", v = {
      "X-TorchLink-Client": so,
      ...n.headers
    };
    h && no(this, Zt) && !("X-CSRF-Token" in v) && (v["X-CSRF-Token"] = no(this, Zt)), n.body !== void 0 && !("Content-Type" in v) && (v["Content-Type"] = "application/json");
    let m;
    try {
      m = await this.fetchImpl(`${this.baseUrl}${e}`, {
        ...n,
        signal: o.signal,
        credentials: "include",
        headers: v
      });
    } catch (_) {
      if (c)
        throw new yt("TIMEOUT", "控制面请求超时，请检查网络连接", void 0, _);
      if (i != null && i.aborted) {
        const S = new Error("Request aborted");
        throw S.name = "AbortError", S;
      }
      throw new yt("NETWORK_ERROR", "网络连接失败，无法到达控制面服务", void 0, _);
    } finally {
      clearTimeout(f), i && i.removeEventListener("abort", d);
    }
    if (!m.ok)
      throw await this.buildHttpErrorFromResponse(m, e, u);
    const k = m.headers.get("x-csrf-token");
    if (k && k.trim() && Jr(this, Zt, k.trim()), m.status === 204 || r === null)
      return;
    let p;
    try {
      p = await m.json();
    } catch (_) {
      throw new yt("SCHEMA_MISMATCH", "服务端返回非合法 JSON 响应", m.status, _);
    }
    e === "/session/me" && p && typeof p == "object" && "csrfToken" in p && typeof p.csrfToken == "string" && p.csrfToken.trim() && Jr(this, Zt, p.csrfToken.trim());
    const g = r.safeParse(p);
    if (!g.success)
      throw new yt(
        "SCHEMA_MISMATCH",
        "服务端返回数据结构与客户端安全契约不匹配",
        m.status,
        g.error.issues
      );
    return g.data;
  }
  // 0. POST /api/v1/auth/login & POST /api/v1/auth/logout (独立版会话认证控制器)
  async login(e) {
    Jr(this, Zt, null);
    const r = await this.request("/auth/login", Vf, {
      method: "POST",
      body: JSON.stringify({
        username: e.username,
        password: e.password
      })
    });
    return Jr(this, Zt, r.csrfToken), r.user;
  }
  async logout() {
    try {
      await this.request("/auth/logout", null, {
        method: "POST"
      });
    } finally {
      Jr(this, Zt, null);
    }
  }
  // 1. GET /api/v1/session/me
  getSessionMe() {
    return this.request("/session/me", $d);
  }
  // 2. GET /api/v1/health/control-plane
  getControlPlaneHealth(e) {
    return this.request("/health/control-plane", Fu, { signal: e });
  }
  // 3. GET /api/v1/mailboxes/{id}/sync-health
  getMailboxSyncHealth(e) {
    return this.request(
      `/mailboxes/${encodeURIComponent(e)}/sync-health`,
      Ou
    );
  }
  // 4. GET/PATCH /api/v1/mail/threads + GET /api/v1/mail/threads/{id} + drafts
  listMailThreads(e, r) {
    var i;
    const n = new URLSearchParams();
    e != null && e.folder && n.set("folder", e.folder), e != null && e.search && n.set("search", e.search), e != null && e.contactEmail && n.set("contactEmail", e.contactEmail), (i = e == null ? void 0 : e.confirmedEmailsOnly) != null && i.length && n.set("confirmedEmailsOnly", e.confirmedEmailsOnly.join(","));
    const o = n.toString();
    return this.request(`/mail/threads${o ? `?${o}` : ""}`, me(xn), {
      signal: r == null ? void 0 : r.signal
    });
  }
  getMailThread(e, r) {
    return this.request(`/mail/threads/${encodeURIComponent(e)}`, xn.nullable(), {
      signal: r == null ? void 0 : r.signal
    });
  }
  updateMailThreads(e, r) {
    return this.request("/mail/threads", me(xn), {
      method: "PATCH",
      body: JSON.stringify({ threadIds: e, patch: r })
    });
  }
  listDrafts(e) {
    return this.request("/mail/drafts", me(vs), { signal: e == null ? void 0 : e.signal });
  }
  saveDraft(e) {
    var n, o, i, d, c;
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
      quotedText: (c = e.quotedText) != null && c.trim() ? e.quotedText : void 0,
      attachments: e.attachments ?? [],
      perVendorOverrides: e.perVendorOverrides && Object.keys(e.perVendorOverrides).length > 0 ? e.perVendorOverrides : void 0
    };
    return this.request("/mail/drafts", vs, {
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
    return this.request(`/mail/threads/${encodeURIComponent(e)}/takeover`, xn, {
      method: "POST",
      body: JSON.stringify({ reason: r })
    });
  }
  // 6. POST /api/v1/mail/actions/pre-send-check & POST /api/v1/mail/actions/{action_id}/send
  preSendCheck(e, r) {
    return this.request("/mail/actions/pre-send-check", Xu, {
      method: "POST",
      body: JSON.stringify(e),
      signal: r == null ? void 0 : r.signal
    });
  }
  sendMailAction(e, r) {
    const n = Ku.parse(r);
    return this.request(
      `/mail/actions/${encodeURIComponent(e)}/send`,
      Yu,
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
      Ju,
      {
        method: "POST",
        body: JSON.stringify(r)
      }
    );
  }
  // 8. GET /api/v1/calendar/week
  getCalendarWeek(e) {
    const r = e ? `?weekStart=${encodeURIComponent(e)}` : "";
    return this.request(`/calendar/week${r}`, gs);
  }
  setPrivateCalendarAuth(e) {
    return this.request("/calendar/private-auth", gs, {
      method: "POST",
      body: JSON.stringify({ state: e })
    });
  }
  // 9. POST /api/v1/calendar/proposals/validate-and-send & GET /api/v1/calendar/external-preview?contact_id=
  async validateAndSendCalendarProposal(e) {
    const r = Ro(e.attendeeEmail);
    if (!r.valid)
      throw new Error(r.error);
    return this.request("/calendar/proposals/validate-and-send", rf, {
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
      af
    );
  }
  // 10. GET/POST /api/v1/contacts & identifiers
  listContacts(e) {
    const r = new URLSearchParams();
    e != null && e.group && r.set("group", e.group), e != null && e.search && r.set("search", e.search);
    const n = r.toString();
    return this.request(`/contacts${n ? `?${n}` : ""}`, me(oo));
  }
  addContactIdentifier(e, r) {
    return this.request(
      `/contacts/${encodeURIComponent(e)}/identifiers`,
      oo,
      {
        method: "POST",
        body: JSON.stringify(r)
      }
    );
  }
  reviewContactIdentifier(e, r, n) {
    return this.request(
      `/contacts/${encodeURIComponent(e)}/identifiers/${encodeURIComponent(r)}/review`,
      oo,
      {
        method: "POST",
        body: JSON.stringify({ decision: n })
      }
    );
  }
  // 11. GET/POST /api/v1/bots / public-card-preview / stop-and-handover / revocations
  listBots(e, r) {
    const n = new URLSearchParams(), o = xs(e == null ? void 0 : e.externalBotId);
    o && n.set("externalBotId", o);
    const i = n.toString();
    return this.request(`/bots${i ? `?${i}` : ""}`, me(tn), {
      signal: r == null ? void 0 : r.signal
    });
  }
  listBotIdentities(e) {
    return this.listBots(e);
  }
  createBot(e) {
    const r = xs(e.externalBotId);
    if (r && r.length > 128)
      return Promise.reject(new Error("externalBotId 长度最多 128 个字符"));
    const n = {
      ...e,
      externalBotId: r
    };
    return this.request("/bots", tn, {
      method: "POST",
      body: JSON.stringify(n)
    });
  }
  async approveBot(e) {
    return (await this.approveBotIdentity(e)).bot;
  }
  async approveBotIdentity(e) {
    return this.request(`/bots/${encodeURIComponent(e)}/approve`, yf, {
      method: "POST"
    });
  }
  async bindNationalAic(e, r) {
    var o;
    const n = Lu.safeParse(r);
    if (!n.success)
      throw new Error(((o = n.error.issues[0]) == null ? void 0 : o.message) || "正式身份编码或 ARSP 凭证校验未通过");
    return this.request(
      `/bots/${encodeURIComponent(e)}/national-aic`,
      tn,
      {
        method: "POST",
        body: JSON.stringify(n.data)
      }
    );
  }
  updateAcpsSandbox(e, r) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/acps-sandbox`,
      tn,
      {
        method: "POST",
        body: JSON.stringify({ identifier: r })
      }
    );
  }
  getBotPublicCardPreview(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/public-card-preview`,
      df
    );
  }
  stopAndHandoverBot(e, r) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/stop-and-handover`,
      Oo,
      {
        method: "POST",
        body: JSON.stringify(r)
      }
    );
  }
  acceptHandover(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/handover/accept`,
      Oo,
      {
        method: "POST"
      }
    );
  }
  getBotRevocations(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/revocations`,
      me(Ld)
    );
  }
  // 12. V2.1: Enterprise Profile & Public Enterprise Self-Asserted Card
  getEnterpriseProfile() {
    return this.request("/enterprise/profile", ys);
  }
  updateEnterpriseProfile(e) {
    var n;
    const r = ff.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "企业名片配置校验未通过");
    return this.request("/enterprise/profile", ys, {
      method: "PUT",
      body: JSON.stringify(r.data)
    });
  }
  async getPublicEnterpriseCardPreview() {
    const e = await this.getEnterpriseProfile();
    return this.request(
      `/public/enterprise-card/${encodeURIComponent(e.botSubdomain)}`,
      pf
    );
  }
  // 13. V2.1: Bot Online Application & Business Card
  applyBotIdentity(e) {
    var n;
    const r = xf.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "Bot 申请参数校验未通过");
    return this.request("/bots/applications", tn, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  updateBotBusinessCard(e, r) {
    var o;
    const n = vf.safeParse(r);
    if (!n.success)
      throw new Error(((o = n.error.issues[0]) == null ? void 0 : o.message) || "Bot 电子名片校验未通过");
    return this.request(
      `/bots/${encodeURIComponent(e)}/business-card`,
      tn,
      {
        method: "PATCH",
        body: JSON.stringify(n.data)
      }
    );
  }
  // 14. V2.1: Mail Templates CRUD
  listMailTemplates() {
    return this.request("/mail/templates", me(io));
  }
  saveMailTemplate(e) {
    var n;
    const r = wf.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "邮件模板参数校验未通过");
    return r.data.id ? this.request(
      `/mail/templates/${encodeURIComponent(r.data.id)}`,
      io,
      {
        method: "PUT",
        body: JSON.stringify(r.data)
      }
    ) : this.request("/mail/templates", io, {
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
    const r = kf.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "AI 模板生成参数无效");
    return this.request("/ai/generate-mail-template", Nf, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  generateBusinessCardsWithAi(e) {
    var n;
    const r = Cf.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "AI 名片生成参数无效");
    return this.request("/ai/generate-business-cards", Sf, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  // 16. V2.2: Standard X.509 / SSL Bot Certificate & Cryptographic Handshake
  issueBotCertificate(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/certificate/issue`,
      Ud,
      { method: "POST" }
    );
  }
  handshakeBotCertificate(e, r) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/certificate/handshake`,
      Ef,
      {
        method: "POST",
        body: JSON.stringify({ challenge: r })
      }
    );
  }
  // 17. V2.2: Internal Bot Forward
  internalForwardToBot(e) {
    var n;
    const r = Tf.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "内部转发参数无效");
    return this.request("/mail/actions/internal-forward", Af, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  // 18. V2.2: Human-Leading-Multi-Bot Calendar Delegation
  getCalendarDelegate() {
    return this.request("/calendar/delegate", ws);
  }
  setCalendarDelegate(e) {
    return this.request("/calendar/delegate", ws, {
      method: "PUT",
      body: JSON.stringify({ delegateBotId: e })
    });
  }
  // 19. V2.9: Per-Bot Least-Privilege MCP Gateway Credential Issue/Rotate (manager-only)
  issueBotGatewayToken(e, r) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/gateway-token/issue`,
      Pf,
      {
        method: "POST",
        body: JSON.stringify(r ?? {})
      }
    );
  }
  // 20. V2.15: Lightweight Single-Message Reference (supports ETag / 304 Not Modified)
  async getMailMessageRef(e, r, n) {
    const o = `/mail/threads/${encodeURIComponent(e)}/messages/${encodeURIComponent(r)}`, i = new AbortController(), d = n == null ? void 0 : n.signal, c = () => i.abort();
    d && (d.aborted ? i.abort() : d.addEventListener("abort", c, { once: !0 }));
    let f = !1;
    const u = setTimeout(() => {
      f = !0, i.abort();
    }, this.timeoutMs), h = {
      "X-TorchLink-Client": so,
      ...n != null && n.ifNoneMatch ? { "If-None-Match": n.ifNoneMatch } : {}
    };
    let v;
    try {
      v = await this.fetchImpl(`${this.baseUrl}${o}`, {
        method: "GET",
        signal: i.signal,
        credentials: "include",
        headers: h
      });
    } catch (p) {
      if (f)
        throw new yt("TIMEOUT", "控制面请求超时，请检查网络连接", void 0, p);
      if (d != null && d.aborted) {
        const g = new Error("Request aborted");
        throw g.name = "AbortError", g;
      }
      throw new yt("NETWORK_ERROR", "网络连接失败，无法到达控制面服务", void 0, p);
    } finally {
      clearTimeout(u), d && d.removeEventListener("abort", c);
    }
    if (v.status === 304)
      return { notModified: !0, etag: v.headers.get("etag") ?? void 0 };
    if (v.status === 404)
      return null;
    if (!v.ok)
      throw await this.buildHttpErrorFromResponse(v, o, "GET");
    const m = await v.json(), k = Wu.safeParse(m);
    if (!k.success)
      throw new yt(
        "SCHEMA_MISMATCH",
        "单消息轻查返回结构与安全契约不匹配",
        v.status,
        k.error.issues
      );
    return {
      notModified: !1,
      messageRef: k.data,
      etag: v.headers.get("etag") ?? k.data.etag
    };
  }
  getMailAttachmentContentUrl(e, r, n) {
    return `${this.baseUrl}/mail/threads/${encodeURIComponent(e)}/messages/${encodeURIComponent(r)}/attachments/${encodeURIComponent(n)}/content`;
  }
  /**
   * Server-side/proxy streaming helper for attachment download (NOT called by frontend mail.saveAttachment).
   */
  async fetchAttachmentContentStream(e, r, n, o) {
    const i = this.getMailAttachmentContentUrl(e, r, n), d = await this.fetchImpl(i, {
      method: "GET",
      credentials: "include",
      signal: o == null ? void 0 : o.signal,
      headers: {
        "X-TorchLink-Client": so,
        ...(o == null ? void 0 : o.headers) ?? {}
      }
    });
    if (!d.ok)
      throw new yt(
        d.status === 401 ? "401_UNAUTHENTICATED" : d.status === 403 ? "403_FORBIDDEN" : "HTTP_ERROR",
        `附件流式下载失败 (${d.status})`,
        d.status
      );
    return {
      stream: d.body,
      contentType: d.headers.get("content-type") ?? "application/octet-stream",
      contentDisposition: d.headers.get("content-disposition"),
      sha256: d.headers.get("x-torchlink-attachment-sha256"),
      status: d.status
    };
  }
  // 21. V2.16: Batch RFC 5545/6047 ICS Calendar Invitations & RSVP Tracking
  previewCalendarInvitation(e) {
    var n;
    const r = Vd.safeParse(e);
    return r.success ? this.request("/calendar/invitations/preview", jf, {
      method: "POST",
      body: JSON.stringify(r.data)
    }) : Promise.reject(
      new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "批量日程邀约预览参数校验未通过")
    );
  }
  confirmCalendarInvitation(e, r) {
    var i, d;
    const n = (i = r == null ? void 0 : r.idempotencyKey) == null ? void 0 : i.trim();
    if (!n)
      return Promise.reject(new Error("确认发送批量日程邀约必须提供非空 idempotencyKey"));
    const o = Bf.safeParse(e);
    return o.success ? this.request("/calendar/invitations/confirm", Ns, {
      method: "POST",
      headers: {
        "Idempotency-Key": n
      },
      body: JSON.stringify(o.data)
    }) : Promise.reject(
      new Error(((d = o.error.issues[0]) == null ? void 0 : d.message) || "批量日程邀约确认参数校验未通过")
    );
  }
  async getCalendarInvitation(e, r) {
    const n = r != null && r.syncReplies ? "?syncReplies=1" : "";
    try {
      return await this.request(
        `/calendar/invitations/${encodeURIComponent(e)}${n}`,
        Ns,
        { signal: r == null ? void 0 : r.signal }
      );
    } catch (o) {
      if (o instanceof yt && o.status === 404)
        return null;
      throw o;
    }
  }
}
Zt = new WeakMap();
var Wd = !!(typeof window < "u" && window.document && window.document.createElement), qf = Object.defineProperty, An = (t, e) => qf(t, "name", { value: e, configurable: !0 });
function Vt(t, e, { checkForDefaultPrevented: r = !0 } = {}) {
  return /* @__PURE__ */ An(function(o) {
    if (t == null || t(o), r === !1 || !o || !o.defaultPrevented)
      return e == null ? void 0 : e(o);
  }, "handleEvent");
}
An(Vt, "composeEventHandlers");
function Zf(t) {
  var e;
  if (!Wd)
    throw new Error("Cannot access window outside of the DOM");
  return ((e = t == null ? void 0 : t.ownerDocument) == null ? void 0 : e.defaultView) ?? window;
}
An(Zf, "getOwnerWindow");
function Mo(t) {
  if (!Wd)
    throw new Error("Cannot access document outside of the DOM");
  return (t == null ? void 0 : t.ownerDocument) ?? document;
}
An(Mo, "getOwnerDocument");
function qd(t, e = !1) {
  const { activeElement: r } = Mo(t);
  if (!(r != null && r.nodeName))
    return null;
  if (Zd(r) && r.contentDocument)
    return qd(r.contentDocument.body, e);
  if (e) {
    const n = r.getAttribute("aria-activedescendant");
    if (n) {
      const o = Mo(r).getElementById(n);
      if (o)
        return o;
    }
  }
  return r;
}
An(qd, "getActiveElement");
function Zd(t) {
  return t.tagName === "IFRAME";
}
An(Zd, "isFrame");
var Gf = Object.defineProperty, fi = (t, e) => Gf(t, "name", { value: e, configurable: !0 });
function Do(t, e) {
  if (typeof t == "function")
    return t(e);
  t != null && (t.current = e);
}
fi(Do, "setRef");
function Gd(...t) {
  return (e) => {
    let r = !1;
    const n = t.map((o) => {
      const i = Do(o, e);
      return !r && typeof i == "function" && (r = !0), i;
    });
    if (r)
      return () => {
        for (let o = 0; o < n.length; o++) {
          const i = n[o];
          typeof i == "function" ? i() : Do(t[o], null);
        }
      };
  };
}
fi(Gd, "composeRefs");
function er(...t) {
  return y.useCallback(Gd(...t), t);
}
fi(er, "useComposedRefs");
var Xf = Object.defineProperty, Ht = (t, e) => Xf(t, "name", { value: e, configurable: !0 });
// @__NO_SIDE_EFFECTS__
function Kf(t, e) {
  const r = y.createContext(e);
  r.displayName = t + "Context";
  const n = /* @__PURE__ */ Ht((i) => {
    const { children: d, ...c } = i, f = y.useMemo(() => c, Object.values(c));
    return /* @__PURE__ */ a(r.Provider, { value: f, children: d });
  }, "Provider");
  n.displayName = t + "Provider";
  function o(i, d = {}) {
    const { optional: c = !1 } = d, f = y.useContext(r);
    if (f) return f;
    if (e !== void 0) return e;
    if (!c)
      throw new Error(`\`${i}\` must be used within \`${t}\``);
  }
  return Ht(o, "useContext"), [n, o];
}
Ht(Kf, "createContext");
// @__NO_SIDE_EFFECTS__
function Ua(t, e = []) {
  let r = [];
  function n(i, d) {
    const c = y.createContext(d);
    c.displayName = i + "Context";
    const f = r.length;
    r = [...r, d];
    const u = /* @__PURE__ */ Ht((v) => {
      var S;
      const { scope: m, children: k, ...p } = v, g = ((S = m == null ? void 0 : m[t]) == null ? void 0 : S[f]) || c, _ = y.useMemo(() => p, Object.values(p));
      return /* @__PURE__ */ a(g.Provider, { value: _, children: k });
    }, "Provider");
    u.displayName = i + "Provider";
    function h(v, m, k = {}) {
      var S;
      const { optional: p = !1 } = k, g = ((S = m == null ? void 0 : m[t]) == null ? void 0 : S[f]) || c, _ = y.useContext(g);
      if (_) return _;
      if (d !== void 0) return d;
      if (!p)
        throw new Error(`\`${v}\` must be used within \`${i}\``);
    }
    return Ht(h, "useContext"), [u, h];
  }
  Ht(n, "createContext");
  const o = /* @__PURE__ */ Ht(() => {
    const i = r.map((d) => y.createContext(d));
    return /* @__PURE__ */ Ht(function(c) {
      const f = (c == null ? void 0 : c[t]) || i;
      return y.useMemo(
        () => ({ [`__scope${t}`]: { ...c, [t]: f } }),
        [c, f]
      );
    }, "useScope");
  }, "createScope");
  return o.scopeName = t, [n, Xd(o, ...e)];
}
Ht(Ua, "createContextScope");
function Xd(...t) {
  const e = t[0];
  if (t.length === 1) return e;
  const r = /* @__PURE__ */ Ht(() => {
    const n = t.map((o) => ({
      useScope: o(),
      scopeName: o.scopeName
    }));
    return /* @__PURE__ */ Ht(function(i) {
      const d = n.reduce((c, { useScope: f, scopeName: u }) => {
        const v = f(i)[`__scope${u}`];
        return { ...c, ...v };
      }, {});
      return y.useMemo(() => ({ [`__scope${e.scopeName}`]: d }), [d]);
    }, "useComposedScopes");
  }, "createScope");
  return r.scopeName = e.scopeName, r;
}
Ht(Xd, "composeContextScopes");
var Dt = globalThis != null && globalThis.document ? y.useLayoutEffect : () => {
}, Yf = Object.defineProperty, Jf = (t, e) => Yf(t, "name", { value: e, configurable: !0 }), Qf = y[" useId ".trim().toString()] || (() => {
}), em = 0;
function wn(t) {
  const [e, r] = y.useState(Qf());
  return Dt(() => {
    t || r((n) => n ?? String(em++));
  }, [t]), t || (e ? `radix-${e}` : "");
}
Jf(wn, "useId");
var tm = Object.defineProperty, rm = (t, e) => tm(t, "name", { value: e, configurable: !0 }), _s = y[" useEffectEvent ".trim().toString()], Ss = y[" useInsertionEffect ".trim().toString()];
function Kd(t) {
  if (typeof _s == "function")
    return _s(t);
  const e = y.useRef(() => {
    throw new Error("Cannot call an event handler while rendering.");
  });
  return typeof Ss == "function" ? Ss(() => {
    e.current = t;
  }) : Dt(() => {
    e.current = t;
  }), y.useMemo(() => ((...r) => {
    var n;
    return (n = e.current) == null ? void 0 : n.call(e, ...r);
  }), []);
}
rm(Kd, "useEffectEvent");
var nm = Object.defineProperty, ta = (t, e) => nm(t, "name", { value: e, configurable: !0 }), am = y[" useInsertionEffect ".trim().toString()] || Dt;
function mi({
  prop: t,
  defaultProp: e,
  onChange: r = /* @__PURE__ */ ta(() => {
  }, "onChange"),
  caller: n
}) {
  const [o, i, d] = Yd({
    defaultProp: e,
    onChange: r
  }), c = t !== void 0, f = c ? t : o, u = y.useCallback(
    (h) => {
      var v;
      if (c) {
        const m = Jd(h) ? h(t) : h;
        m !== t && ((v = d.current) == null || v.call(d, m));
      } else
        i(h);
    },
    [c, t, i, d]
  );
  return [f, u];
}
ta(mi, "useControllableState");
function Yd({
  defaultProp: t,
  onChange: e
}) {
  const [r, n] = y.useState(t), o = y.useRef(r), i = y.useRef(e);
  return am(() => {
    i.current = e;
  }, [e]), y.useEffect(() => {
    var d;
    o.current !== r && ((d = i.current) == null || d.call(i, r), o.current = r);
  }, [r, o]), [r, n, i];
}
ta(Yd, "useUncontrolledState");
function Jd(t) {
  return typeof t == "function";
}
ta(Jd, "isFunction");
var Es = Symbol("RADIX:SYNC_STATE");
function om(t, e, r, n) {
  const { prop: o, defaultProp: i, onChange: d, caller: c } = e, f = o !== void 0, u = Kd(d), h = [{ ...r, state: i }];
  n && h.push(n);
  const [v, m] = y.useReducer(
    (_, S) => {
      if (S.type === Es)
        return { ..._, state: S.state };
      const M = t(_, S);
      return f && !Object.is(M.state, _.state) && u(M.state), M;
    },
    ...h
  ), k = v.state, p = y.useRef(k);
  y.useEffect(() => {
    p.current !== k && (p.current = k, f || u(k));
  }, [k, p, f]);
  const g = y.useMemo(() => o !== void 0 ? { ...v, state: o } : v, [v, o]);
  return y.useEffect(() => {
    f && !Object.is(o, v.state) && m({ type: Es, state: o });
  }, [o, v.state, f]), [g, m];
}
ta(om, "useControllableStateReducer");
var im = Object.defineProperty, Qd = (t, e) => im(t, "name", { value: e, configurable: !0 });
function sm(t) {
  return !(!t || {}.toString.call(t) !== "[object Function]");
}
Qd(sm, "isFunction");
function el(t) {
  return typeof t == "object" && t !== null && "then" in t;
}
Qd(el, "isPromiseLike");
var dm = Object.defineProperty, tl = (t, e) => dm(t, "name", { value: e, configurable: !0 }), Ts = y[" use ".trim().toString()], lm = Symbol.for("react.lazy");
function pi(t) {
  return t != null && typeof t == "object" && "$$typeof" in t && t.$$typeof === lm && "_payload" in t && el(t._payload);
}
tl(pi, "isLazyComponent");
function rl(t) {
  let e = t;
  for (; pi(e) && typeof Ts == "function"; )
    e = Ts(e._payload);
  return e;
}
tl(rl, "useUnwrappedLazy");
var cm = Object.defineProperty, vr = (t, e) => cm(t, "name", { value: e, configurable: !0 }), As = y[" use ".trim().toString()];
// @__NO_SIDE_EFFECTS__
function Ha(t) {
  const e = y.forwardRef((r, n) => {
    let { children: o, ...i } = r, d = null, c = !1;
    const f = [];
    o = rl(o), y.Children.forEach(o, (m) => {
      var k;
      if (il(m)) {
        c = !0;
        const p = m;
        let g = "child" in p.props ? p.props.child : p.props.children;
        for (; pi(g) && typeof As == "function"; )
          g = As(g._payload);
        d = fm(p, g), f.push((k = d == null ? void 0 : d.props) == null ? void 0 : k.children);
      } else
        f.push(m);
    }), d ? d = y.cloneElement(d, void 0, f) : (
      // A `Slottable` was found but it didn't resolve to a single element (e.g.
      // it wrapped multiple elements, text, or a render-prop `child` that
      // wasn't an element). Don't fall back to treating the `Slottable` wrapper
      // itself as the slot target — throw a descriptive error below instead.
      !c && y.Children.count(o) === 1 && y.isValidElement(o) && (d = o)
    );
    const u = d ? ol(d) : void 0, h = er(n, u);
    if (!d) {
      if (o || o === 0)
        throw new Error(
          c ? pm(t) : mm(t)
        );
      return o;
    }
    const v = al(i, d.props ?? {});
    return d.type !== y.Fragment && (v.ref = n ? h : u), y.cloneElement(d, v);
  });
  return e.displayName = `${t}.Slot`, e;
}
vr(Ha, "createSlot");
var nl = Symbol.for("radix.slottable");
// @__NO_SIDE_EFFECTS__
function um(t) {
  const e = /* @__PURE__ */ vr((r) => "child" in r ? r.children(r.child) : r.children, "Slottable");
  return e.displayName = `${t}.Slottable`, e.__radixId = nl, e;
}
vr(um, "createSlottable");
var fm = /* @__PURE__ */ vr((t, e) => "child" in t.props ? y.isValidElement(e) ? y.cloneElement(e, void 0, t.props.children(e.props.children)) : null : y.isValidElement(e) ? e : null, "getSlottableElementFromSlottable");
function al(t, e) {
  const r = { ...e };
  for (const n in e) {
    const o = t[n], i = e[n];
    /^on[A-Z]/.test(n) ? o && i ? r[n] = (...c) => {
      const f = i(...c);
      return o(...c), f;
    } : o && (r[n] = o) : n === "style" ? r[n] = { ...o, ...i } : n === "className" ? r[n] = [o, i].filter(Boolean).join(" ") : n === "aria-describedby" && (r[n] = sl(i, o));
  }
  return { ...t, ...r };
}
vr(al, "mergeProps");
function ol(t) {
  var n, o;
  let e = (n = Object.getOwnPropertyDescriptor(t.props, "ref")) == null ? void 0 : n.get, r = e && "isReactWarning" in e && e.isReactWarning;
  return r ? t.ref : (e = (o = Object.getOwnPropertyDescriptor(t, "ref")) == null ? void 0 : o.get, r = e && "isReactWarning" in e && e.isReactWarning, r ? t.props.ref : t.props.ref || t.ref);
}
vr(ol, "getElementRef");
function il(t) {
  return y.isValidElement(t) && typeof t.type == "function" && "__radixId" in t.type && t.type.__radixId === nl;
}
vr(il, "isSlottable");
function sl(...t) {
  const e = /* @__PURE__ */ new Set();
  for (const r of t)
    if (typeof r == "string")
      for (const n of String(r).trim().split(/\s+/))
        n && e.add(n);
  return e.size > 0 ? Array.from(e).join(" ") : void 0;
}
vr(sl, "concatAriaDescribedby");
var mm = /* @__PURE__ */ vr((t) => `${t} failed to slot onto its children. Expected a single React element child or \`Slottable\`.`, "createSlotError"), pm = /* @__PURE__ */ vr((t) => `${t} failed to slot onto its \`Slottable\`. Expected \`Slottable\` to receive a single React element child.`, "createSlottableError"), hm = Object.defineProperty, vm = (t, e) => hm(t, "name", { value: e, configurable: !0 }), bm = [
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
], br = bm.reduce((t, e) => {
  const r = /* @__PURE__ */ Ha(`Primitive.${e}`), n = y.forwardRef((o, i) => {
    const { asChild: d, ...c } = o, f = d ? r : e;
    return typeof window < "u" && (window[Symbol.for("radix-ui")] = !0), /* @__PURE__ */ a(f, { ...c, ref: i });
  });
  return n.displayName = `Primitive.${e}`, { ...t, [e]: n };
}, {});
function dl(t, e) {
  t && oi.flushSync(() => t.dispatchEvent(e));
}
vm(dl, "dispatchDiscreteCustomEvent");
var gm = Object.defineProperty, xm = (t, e) => gm(t, "name", { value: e, configurable: !0 }), Is = y[" useInsertionEffect ".trim().toString()];
function dn(t) {
  const e = y.useRef(t);
  return typeof Is == "function" ? Is(() => {
    e.current = t;
  }) : Dt(() => {
    e.current = t;
  }), y.useMemo(() => ((...r) => {
    var n;
    return (n = e.current) == null ? void 0 : n.call(e, ...r);
  }), []);
}
xm(dn, "useCallbackRef");
var ym = Object.defineProperty, Et = (t, e) => ym(t, "name", { value: e, configurable: !0 }), jo = "dismissableLayer.update", wm = "dismissableLayer.pointerDownOutside", km = "dismissableLayer.focusOutside", Ps, ll = y.createContext({
  layers: /* @__PURE__ */ new Set(),
  layersWithOutsidePointerEventsDisabled: /* @__PURE__ */ new Set(),
  branches: /* @__PURE__ */ new Set(),
  // Outside elements that belong to a layer's own dismiss affordance (eg, a
  // dialog overlay). Pressing them should dismiss the layer regardless of
  // whether or not they stop propagation.
  //
  // See https://github.com/radix-ui/primitives/issues/3346
  dismissableSurfaces: /* @__PURE__ */ new Set()
}), cl = /* @__PURE__ */ y.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ Et(function(e, r) {
    const {
      disableOutsidePointerEvents: n = !1,
      deferPointerDownOutside: o = !1,
      onEscapeKeyDown: i,
      onPointerDownOutside: d,
      onFocusOutside: c,
      onInteractOutside: f,
      onDismiss: u,
      ...h
    } = e, v = y.useContext(ll), [m, k] = y.useState(null), p = (m == null ? void 0 : m.ownerDocument) ?? (globalThis == null ? void 0 : globalThis.document), [, g] = y.useState({}), _ = er(r, k), S = Array.from(v.layers), [M] = [
      ...v.layersWithOutsidePointerEventsDisabled
    ].slice(-1), j = M ? S.indexOf(M) : -1, L = m ? S.indexOf(m) : -1, C = v.layersWithOutsidePointerEventsDisabled.size > 0 || n, A = L >= j, T = y.useRef(!1), D = fl(
      (B) => {
        d == null || d(B), f == null || f(B), B.defaultPrevented || u == null || u();
      },
      {
        ownerDocument: p,
        deferPointerDownOutside: o,
        isDeferredPointerDownOutsideRef: T,
        dismissableSurfaces: v.dismissableSurfaces,
        shouldHandlePointerDownOutside: y.useCallback(
          (B) => {
            if (!(B instanceof Node))
              return !1;
            const ke = [...v.branches].some(
              (X) => X.contains(B)
            );
            return A && !ke;
          },
          [v.branches, A]
        )
      }
    ), J = ml((B) => {
      if (o && T.current)
        return;
      const ke = B.target;
      [...v.branches].some((G) => G.contains(ke)) || (c == null || c(B), f == null || f(B), B.defaultPrevented || u == null || u());
    }, p), ie = m ? L === S.length - 1 : !1, be = dn((B) => {
      B.key === "Escape" && (B.isComposing || B.keyCode === 229 || (i == null || i(B), !B.defaultPrevented && u && (B.preventDefault(), u())));
    });
    return y.useEffect(() => {
      if (ie)
        return p.addEventListener("keydown", be, { capture: !0 }), () => p.removeEventListener("keydown", be, { capture: !0 });
    }, [p, ie, be]), y.useEffect(() => {
      if (m)
        return n && (v.layersWithOutsidePointerEventsDisabled.size === 0 && (Ps = p.body.style.pointerEvents, p.body.style.pointerEvents = "none"), v.layersWithOutsidePointerEventsDisabled.add(m)), v.layers.add(m), Bo(), () => {
          n && (v.layersWithOutsidePointerEventsDisabled.delete(m), v.layersWithOutsidePointerEventsDisabled.size === 0 && (p.body.style.pointerEvents = Ps));
        };
    }, [m, p, n, v]), y.useEffect(() => () => {
      m && (v.layers.delete(m), v.layersWithOutsidePointerEventsDisabled.delete(m), Bo());
    }, [m, v]), y.useEffect(() => {
      const B = /* @__PURE__ */ Et(() => g({}), "handleUpdate");
      return document.addEventListener(jo, B), () => document.removeEventListener(jo, B);
    }, []), /* @__PURE__ */ a(
      br.div,
      {
        ...h,
        ref: _,
        style: {
          pointerEvents: C ? A ? "auto" : "none" : void 0,
          ...e.style
        },
        onFocusCapture: Vt(e.onFocusCapture, J.onFocusCapture),
        onBlurCapture: Vt(e.onBlurCapture, J.onBlurCapture),
        onPointerDownCapture: Vt(
          e.onPointerDownCapture,
          D.onPointerDownCapture
        )
      }
    );
  }, "DismissableLayer")
), Rs = /* @__PURE__ */ Et(() => {
}, "NOOP_CLICK_LISTENER_FOR_IOS_SAFARI_TAPS");
function ul() {
  const t = y.useContext(ll), [e, r] = y.useState(null);
  return y.useEffect(() => {
    if (e)
      return t.dismissableSurfaces.add(e), e.addEventListener("click", Rs), () => {
        t.dismissableSurfaces.delete(e), e.removeEventListener("click", Rs);
      };
  }, [e, t.dismissableSurfaces]), r;
}
Et(ul, "useDismissableLayerSurface");
var Nm = /* @__PURE__ */ Et(() => !0, "IS_TRUE");
function fl(t, e) {
  const {
    ownerDocument: r = globalThis == null ? void 0 : globalThis.document,
    deferPointerDownOutside: n = !1,
    isDeferredPointerDownOutsideRef: o,
    dismissableSurfaces: i,
    shouldHandlePointerDownOutside: d = Nm
  } = e, c = dn(t), f = y.useRef(!1), u = y.useRef(!1), h = y.useRef(/* @__PURE__ */ new Map()), v = y.useRef((m) => {
  });
  return y.useEffect(() => {
    let m = !0;
    const k = /* @__PURE__ */ new Set();
    function p() {
      u.current = !1, o.current = !1, h.current.clear();
    }
    Et(p, "resetOutsideInteraction");
    function g() {
      return Array.from(h.current.values()).some(Boolean);
    }
    Et(g, "isOutsideInteractionIntercepted");
    function _(C) {
      if (!u.current)
        return;
      const A = C.target;
      if (A instanceof Node && [...i].some((D) => D.contains(A)) || h.current.set(C.type, !0), C.type === "click") {
        const D = window.setTimeout(() => {
          k.delete(D), u.current && v.current(C);
        }, 0);
        k.add(D);
      }
    }
    Et(_, "handleInteractionCapture");
    function S(C) {
      u.current && h.current.set(C.type, !1);
    }
    Et(S, "handleInteractionBubble");
    const M = /* @__PURE__ */ Et((C) => {
      if (C.target && !f.current) {
        let A = function() {
          r.removeEventListener("click", v.current);
          const D = g();
          p(), D || hi(
            wm,
            c,
            T,
            { discrete: !0 }
          );
        };
        if (Et(A, "handleAndDispatchPointerDownOutsideEvent"), !d(C.target)) {
          r.removeEventListener("click", v.current), p(), f.current = !1;
          return;
        }
        const T = { originalEvent: C };
        u.current = !0, o.current = n && C.button === 0, h.current.clear(), !n || C.button !== 0 ? A() : (r.removeEventListener("click", v.current), v.current = (D) => {
          if (D.isTrusted) {
            A();
            return;
          }
          queueMicrotask(() => {
            m && u.current && A();
          });
        }, r.addEventListener("click", v.current, { once: !0 }));
      } else
        r.removeEventListener("click", v.current), p();
      f.current = !1;
    }, "handlePointerDown"), j = [
      "pointerup",
      "mousedown",
      "mouseup",
      "touchstart",
      "touchend",
      "click"
    ];
    for (const C of j)
      r.addEventListener(C, _, !0), r.addEventListener(C, S);
    const L = window.setTimeout(() => {
      k.delete(L), r.addEventListener("pointerdown", M);
    }, 0);
    return k.add(L), () => {
      m = !1, p();
      for (const C of k)
        window.clearTimeout(C);
      r.removeEventListener("pointerdown", M), r.removeEventListener("click", v.current);
      for (const C of j)
        r.removeEventListener(C, _, !0), r.removeEventListener(C, S);
    };
  }, [
    r,
    c,
    n,
    o,
    i,
    d
  ]), {
    // ensures we check React component tree (not just DOM tree)
    onPointerDownCapture: /* @__PURE__ */ Et(() => f.current = !0, "onPointerDownCapture")
  };
}
Et(fl, "usePointerDownOutside");
function ml(t, e = globalThis == null ? void 0 : globalThis.document) {
  const r = dn(t), n = y.useRef(!1);
  return y.useEffect(() => {
    const o = /* @__PURE__ */ Et((i) => {
      i.target && !n.current && hi(km, r, { originalEvent: i }, {
        discrete: !1
      });
    }, "handleFocus");
    return e.addEventListener("focusin", o), () => e.removeEventListener("focusin", o);
  }, [e, r]), {
    onFocusCapture: /* @__PURE__ */ Et(() => n.current = !0, "onFocusCapture"),
    onBlurCapture: /* @__PURE__ */ Et(() => n.current = !1, "onBlurCapture")
  };
}
Et(ml, "useFocusOutside");
function Bo() {
  const t = new CustomEvent(jo);
  document.dispatchEvent(t);
}
Et(Bo, "dispatchUpdate");
function hi(t, e, r, { discrete: n }) {
  const o = r.originalEvent.target, i = new CustomEvent(t, { bubbles: !1, cancelable: !0, detail: r });
  e && o.addEventListener(t, e, { once: !0 }), n ? dl(o, i) : o.dispatchEvent(i);
}
Et(hi, "handleAndDispatchCustomEvent");
var Cm = Object.defineProperty, Ct = (t, e) => Cm(t, "name", { value: e, configurable: !0 }), lo = "focusScope.autoFocusOnMount", co = "focusScope.autoFocusOnUnmount", Os = { bubbles: !1, cancelable: !0 }, pl = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ Ct(function(e, r) {
    const {
      loop: n = !1,
      trapped: o = !1,
      branches: i,
      onMountAutoFocus: d,
      onUnmountAutoFocus: c,
      ...f
    } = e, [u, h] = y.useState(null), v = dn(d), m = dn(c), k = y.useRef(null), p = er(r, h), g = y.useRef(i);
    y.useEffect(() => {
      g.current = i;
    });
    const _ = y.useCallback(
      (j) => {
        if (!j)
          return !1;
        if (u != null && u.contains(j))
          return !0;
        const L = g.current;
        return L ? L.some((C) => C.contains(j)) : !1;
      },
      [u]
    ), S = y.useRef({
      paused: !1,
      pause() {
        this.paused = !0;
      },
      resume() {
        this.paused = !1;
      }
    }).current;
    y.useEffect(() => {
      if (!o)
        return;
      function j(T) {
        if (S.paused || !u)
          return;
        const D = T.target;
        _(D) ? k.current = D : kr(k.current, { select: !0 });
      }
      Ct(j, "handleFocusIn");
      function L(T) {
        if (S.paused || !u)
          return;
        const D = T.relatedTarget;
        D !== null && (_(D) || kr(k.current, { select: !0 }));
      }
      Ct(L, "handleFocusOut");
      function C(T) {
        if (document.activeElement === document.body && !_(k.current)) {
          for (const J of T)
            if (J.removedNodes.length > 0) {
              kr(u);
              return;
            }
        }
      }
      Ct(C, "handleMutations"), document.addEventListener("focusin", j), document.addEventListener("focusout", L);
      const A = new MutationObserver(C);
      return u && A.observe(u, { childList: !0, subtree: !0 }), () => {
        document.removeEventListener("focusin", j), document.removeEventListener("focusout", L), A.disconnect();
      };
    }, [o, u, S.paused, _]), y.useEffect(() => {
      if (u) {
        $s.add(S);
        const j = document.activeElement;
        if (!u.contains(j)) {
          const C = new CustomEvent(lo, Os);
          u.addEventListener(lo, v), u.dispatchEvent(C), C.defaultPrevented || (bl(kl(gi(u)), { select: !0 }), document.activeElement === j && kr(u));
        }
        return () => {
          u.removeEventListener(lo, v);
          const C = u.ownerDocument, A = CustomEvent;
          setTimeout(() => {
            const T = new A(co, Os);
            u.addEventListener(co, m), u.dispatchEvent(T), T.defaultPrevented || kr(j ?? C.body, { select: !0 }), u.removeEventListener(co, m), $s.remove(S);
          }, 0);
        };
      }
    }, [u, v, m, S]);
    const M = y.useCallback(
      (j) => {
        if (!n && !o || S.paused || j.nativeEvent.isComposing || j.keyCode === 229)
          return;
        const L = j.key === "Tab" && !j.altKey && !j.ctrlKey && !j.metaKey, C = document.activeElement;
        if (L && C) {
          const A = j.currentTarget, [T, D] = gl(A);
          T && D ? !j.shiftKey && C === D ? (j.preventDefault(), n && kr(T, { select: !0 })) : j.shiftKey && C === T && (j.preventDefault(), n && kr(D, { select: !0 })) : C === A && j.preventDefault();
        }
      },
      [n, o, S.paused]
    );
    return /* @__PURE__ */ a(br.div, { tabIndex: -1, ...f, ref: p, onKeyDown: M });
  }, "FocusScope")
), hl = y.createContext(null);
function vi({ registry: t, children: e }) {
  return t ? /* @__PURE__ */ a(hl.Provider, { value: t, children: e }) : e;
}
Ct(vi, "FocusScopeBranchProvider");
function bi() {
  const [t, e] = y.useState([]), r = y.useMemo(
    () => ({
      add: /* @__PURE__ */ Ct((n) => e((o) => o.includes(n) ? o : [...o, n]), "add"),
      remove: /* @__PURE__ */ Ct((n) => e((o) => o.filter((i) => i !== n)), "remove")
    }),
    []
  );
  return { nodes: t, registry: r };
}
Ct(bi, "useFocusScopeBranchRegistry");
function vl(t) {
  const e = y.useContext(hl);
  y.useEffect(() => {
    if (!(!t || !e))
      return e.add(t), () => e.remove(t);
  }, [t, e]);
}
Ct(vl, "useFocusScopeBranch");
function bl(t, { select: e = !1 } = {}) {
  const r = document.activeElement;
  for (const n of t)
    if (kr(n, { select: e }), document.activeElement !== r) return;
}
Ct(bl, "focusFirst");
function gl(t) {
  const e = gi(t), r = Lo(e, t), n = Lo(e.reverse(), t);
  return [r, n];
}
Ct(gl, "getTabbableEdges");
function gi(t) {
  const e = [], n = t.ownerDocument.createTreeWalker(t, NodeFilter.SHOW_ELEMENT, {
    acceptNode: /* @__PURE__ */ Ct((o) => {
      const i = o.tagName === "INPUT" && o.type === "hidden";
      return o.disabled || o.hidden || i ? NodeFilter.FILTER_SKIP : o.tabIndex >= 0 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    }, "acceptNode")
  });
  for (; n.nextNode(); )
    e.push(n.currentNode);
  return e;
}
Ct(gi, "getTabbableCandidates");
function Lo(t, e) {
  const r = typeof e.checkVisibility == "function" && e.checkVisibility({ checkVisibilityCSS: !0 });
  for (const n of t)
    if (!(r ? !n.checkVisibility({ checkVisibilityCSS: !0 }) : xl(n, { upTo: e })))
      return n;
}
Ct(Lo, "findVisible");
function xl(t, { upTo: e }) {
  if (getComputedStyle(t).visibility === "hidden") return !0;
  for (; t; ) {
    if (e !== void 0 && t === e) return !1;
    if (getComputedStyle(t).display === "none") return !0;
    t = t.parentElement;
  }
  return !1;
}
Ct(xl, "isHidden");
function yl(t) {
  return t.tagName === "INPUT" && typeof t.select == "function";
}
Ct(yl, "isSelectableInput");
function kr(t, { select: e = !1 } = {}) {
  if (t && t.focus) {
    const n = (t.ownerDocument ?? document).activeElement;
    t.focus({ preventScroll: !0 }), t !== n && yl(t) && e && t.select();
  }
}
Ct(kr, "focus");
var $s = wl();
function wl() {
  let t = [];
  return {
    add(e) {
      const r = t[0];
      e !== r && (r == null || r.pause()), t = zo(t, e), t.unshift(e);
    },
    remove(e) {
      var r;
      t = zo(t, e), (r = t[0]) == null || r.resume();
    }
  };
}
Ct(wl, "createFocusScopesStack");
function zo(t, e) {
  const r = [...t], n = r.indexOf(e);
  return n !== -1 && r.splice(n, 1), r;
}
Ct(zo, "arrayRemove");
function kl(t) {
  return t.filter((e) => e.tagName !== "A");
}
Ct(kl, "removeLinks");
var _m = Object.defineProperty, Sm = (t, e) => _m(t, "name", { value: e, configurable: !0 }), Nl = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ Sm(function(e, r) {
    var f;
    const { container: n, ...o } = e, [i, d] = y.useState(!1);
    Dt(() => d(!0), []);
    const c = n || i && ((f = globalThis == null ? void 0 : globalThis.document) == null ? void 0 : f.body);
    return c ? oi.createPortal(/* @__PURE__ */ a(br.div, { ...o, ref: r }), c) : null;
  }, "Portal")
), Em = Object.defineProperty, Ar = (t, e) => Em(t, "name", { value: e, configurable: !0 });
function Cl(t, e) {
  return y.useReducer((r, n) => e[r][n] ?? r, t);
}
Ar(Cl, "useStateMachine");
var ra = /* @__PURE__ */ Ar((t) => {
  const { present: e, children: r } = t, n = _l(e), o = typeof r == "function" ? r({ present: n.isPresent }) : y.Children.only(r), i = Sl(n.ref, El(o));
  return typeof r == "function" || n.isPresent ? y.cloneElement(o, { ref: i }) : null;
}, "Presence");
function _l(t) {
  const [e, r] = y.useState(), n = y.useRef(null), o = y.useRef(t), i = y.useRef("none"), d = y.useRef(void 0), c = t ? "mounted" : "unmounted", [f, u] = Cl(c, {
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
  return y.useEffect(() => {
    f === "mounted" ? (i.current = d.current ?? gn(n.current), d.current = void 0) : i.current = "none";
  }, [f]), Dt(() => {
    const h = n.current, v = o.current;
    if (v !== t) {
      const k = i.current, p = gn(h);
      t ? (d.current = p, u("MOUNT")) : p === "none" || (h == null ? void 0 : h.display) === "none" ? u("UNMOUNT") : u(v && k !== p ? "ANIMATION_OUT" : "UNMOUNT"), o.current = t;
    }
  }, [t, u]), Dt(() => {
    if (e) {
      let h;
      const v = e.ownerDocument.defaultView ?? window, m = /* @__PURE__ */ Ar((p) => {
        const _ = gn(n.current).includes(CSS.escape(p.animationName));
        if (p.target === e && _ && (u("ANIMATION_END"), !o.current)) {
          const S = e.style.animationFillMode;
          e.style.animationFillMode = "forwards", h = v.setTimeout(() => {
            e.style.animationFillMode === "forwards" && (e.style.animationFillMode = S);
          });
        }
      }, "handleAnimationEnd"), k = /* @__PURE__ */ Ar((p) => {
        p.target === e && (i.current = gn(n.current));
      }, "handleAnimationStart");
      return e.addEventListener("animationstart", k), e.addEventListener("animationcancel", m), e.addEventListener("animationend", m), () => {
        v.clearTimeout(h), e.removeEventListener("animationstart", k), e.removeEventListener("animationcancel", m), e.removeEventListener("animationend", m);
      };
    } else
      u("ANIMATION_END");
  }, [e, u]), {
    isPresent: ["mounted", "unmountSuspended"].includes(f),
    ref: y.useCallback((h) => {
      if (h) {
        const v = getComputedStyle(h);
        n.current = v, d.current = gn(v);
      } else
        n.current = null;
      r(h);
    }, [])
  };
}
Ar(_l, "usePresence");
function Fo(t, e) {
  if (typeof t == "function")
    return t(e);
  t != null && (t.current = e);
}
Ar(Fo, "setRef");
function Sl(...t) {
  const e = y.useRef(t);
  return e.current = t, y.useCallback((r) => {
    const n = e.current;
    let o = !1;
    const i = n.map((d) => {
      const c = Fo(d, r);
      return !o && typeof c == "function" && (o = !0), c;
    });
    if (o)
      return () => {
        for (let d = 0; d < i.length; d++) {
          const c = i[d];
          typeof c == "function" ? c() : Fo(n[d], null);
        }
      };
  }, []);
}
Ar(Sl, "useStableComposedRefs");
function gn(t) {
  return (t == null ? void 0 : t.animationName) || "none";
}
Ar(gn, "getAnimationName");
function El(t) {
  var n, o;
  let e = (n = Object.getOwnPropertyDescriptor(t.props, "ref")) == null ? void 0 : n.get, r = e && "isReactWarning" in e && e.isReactWarning;
  return r ? t.ref : (e = (o = Object.getOwnPropertyDescriptor(t, "ref")) == null ? void 0 : o.get, r = e && "isReactWarning" in e && e.isReactWarning, r ? t.props.ref : t.props.ref || t.ref);
}
Ar(El, "getElementRef");
var Tm = Object.defineProperty, xi = (t, e) => Tm(t, "name", { value: e, configurable: !0 }), sa = 0, dr = null;
function Am(t) {
  return Va(), t.children;
}
xi(Am, "FocusGuards");
function Va() {
  y.useEffect(() => {
    dr || (dr = { start: Uo(), end: Uo() });
    const { start: t, end: e } = dr;
    return document.body.firstElementChild !== t && document.body.insertAdjacentElement("afterbegin", t), document.body.lastElementChild !== e && document.body.insertAdjacentElement("beforeend", e), sa++, () => {
      sa === 1 && (dr == null || dr.start.remove(), dr == null || dr.end.remove(), dr = null), sa = Math.max(0, sa - 1);
    };
  }, []);
}
xi(Va, "useFocusGuards");
function Uo() {
  const t = document.createElement("span");
  return t.setAttribute("data-radix-focus-guard", ""), t.tabIndex = 0, t.style.outline = "none", t.style.opacity = "0", t.style.position = "fixed", t.style.pointerEvents = "none", t;
}
xi(Uo, "createFocusGuard");
var cr = function() {
  return cr = Object.assign || function(e) {
    for (var r, n = 1, o = arguments.length; n < o; n++) {
      r = arguments[n];
      for (var i in r) Object.prototype.hasOwnProperty.call(r, i) && (e[i] = r[i]);
    }
    return e;
  }, cr.apply(this, arguments);
};
function Tl(t, e) {
  var r = {};
  for (var n in t) Object.prototype.hasOwnProperty.call(t, n) && e.indexOf(n) < 0 && (r[n] = t[n]);
  if (t != null && typeof Object.getOwnPropertySymbols == "function")
    for (var o = 0, n = Object.getOwnPropertySymbols(t); o < n.length; o++)
      e.indexOf(n[o]) < 0 && Object.prototype.propertyIsEnumerable.call(t, n[o]) && (r[n[o]] = t[n[o]]);
  return r;
}
function Im(t, e, r) {
  if (r || arguments.length === 2) for (var n = 0, o = e.length, i; n < o; n++)
    (i || !(n in e)) && (i || (i = Array.prototype.slice.call(e, 0, n)), i[n] = e[n]);
  return t.concat(i || Array.prototype.slice.call(e));
}
var ha = "right-scroll-bar-position", va = "width-before-scroll-bar", Pm = "with-scroll-bars-hidden", Rm = "--removed-body-scroll-bar-size";
function uo(t, e) {
  return typeof t == "function" ? t(e) : t && (t.current = e), t;
}
function Om(t, e) {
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
var $m = typeof window < "u" ? y.useLayoutEffect : y.useEffect, Ms = /* @__PURE__ */ new WeakMap();
function Mm(t, e) {
  var r = Om(null, function(n) {
    return t.forEach(function(o) {
      return uo(o, n);
    });
  });
  return $m(function() {
    var n = Ms.get(r);
    if (n) {
      var o = new Set(n), i = new Set(t), d = r.current;
      o.forEach(function(c) {
        i.has(c) || uo(c, null);
      }), i.forEach(function(c) {
        o.has(c) || uo(c, d);
      });
    }
    Ms.set(r, t);
  }, [t]), r;
}
function Dm(t) {
  return t;
}
function jm(t, e) {
  e === void 0 && (e = Dm);
  var r = [], n = !1, o = {
    read: function() {
      if (n)
        throw new Error("Sidecar: could not `read` from an `assigned` medium. `read` could be used only with `useMedium`.");
      return r.length ? r[r.length - 1] : t;
    },
    useMedium: function(i) {
      var d = e(i, n);
      return r.push(d), function() {
        r = r.filter(function(c) {
          return c !== d;
        });
      };
    },
    assignSyncMedium: function(i) {
      for (n = !0; r.length; ) {
        var d = r;
        r = [], d.forEach(i);
      }
      r = {
        push: function(c) {
          return i(c);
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
        var c = r;
        r = [], c.forEach(i), d = r;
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
function Bm(t) {
  t === void 0 && (t = {});
  var e = jm(null);
  return e.options = cr({ async: !0, ssr: !1 }, t), e;
}
var Al = function(t) {
  var e = t.sideCar, r = Tl(t, ["sideCar"]);
  if (!e)
    throw new Error("Sidecar: please provide `sideCar` property to import the right car");
  var n = e.read();
  if (!n)
    throw new Error("Sidecar medium not found");
  return y.createElement(n, cr({}, r));
};
Al.isSideCarExport = !0;
function Lm(t, e) {
  return t.useMedium(e), Al;
}
var Il = Bm(), fo = function() {
}, Wa = y.forwardRef(function(t, e) {
  var r = y.useRef(null), n = y.useState({
    onScrollCapture: fo,
    onWheelCapture: fo,
    onTouchMoveCapture: fo
  }), o = n[0], i = n[1], d = t.forwardProps, c = t.children, f = t.className, u = t.removeScrollBar, h = t.enabled, v = t.shards, m = t.sideCar, k = t.noRelative, p = t.noIsolation, g = t.inert, _ = t.allowPinchZoom, S = t.as, M = S === void 0 ? "div" : S, j = t.gapMode, L = Tl(t, ["forwardProps", "children", "className", "removeScrollBar", "enabled", "shards", "sideCar", "noRelative", "noIsolation", "inert", "allowPinchZoom", "as", "gapMode"]), C = m, A = Mm([r, e]), T = cr(cr({}, L), o);
  return y.createElement(
    y.Fragment,
    null,
    h && y.createElement(C, { sideCar: Il, removeScrollBar: u, shards: v, noRelative: k, noIsolation: p, inert: g, setCallbacks: i, allowPinchZoom: !!_, lockRef: r, gapMode: j }),
    d ? y.cloneElement(y.Children.only(c), cr(cr({}, T), { ref: A })) : y.createElement(M, cr({}, T, { className: f, ref: A }), c)
  );
});
Wa.defaultProps = {
  enabled: !0,
  removeScrollBar: !0,
  inert: !1
};
Wa.classNames = {
  fullWidth: va,
  zeroRight: ha
};
var zm = function() {
  if (typeof __webpack_nonce__ < "u")
    return __webpack_nonce__;
};
function Fm() {
  if (!document)
    return null;
  var t = document.createElement("style");
  t.type = "text/css";
  var e = zm();
  return e && t.setAttribute("nonce", e), t;
}
function Um(t, e) {
  t.styleSheet ? t.styleSheet.cssText = e : t.appendChild(document.createTextNode(e));
}
function Hm(t) {
  var e = document.head || document.getElementsByTagName("head")[0];
  e.appendChild(t);
}
var Vm = function() {
  var t = 0, e = null;
  return {
    add: function(r) {
      t == 0 && (e = Fm()) && (Um(e, r), Hm(e)), t++;
    },
    remove: function() {
      t--, !t && e && (e.parentNode && e.parentNode.removeChild(e), e = null);
    }
  };
}, Wm = function() {
  var t = Vm();
  return function(e, r) {
    y.useEffect(function() {
      return t.add(e), function() {
        t.remove();
      };
    }, [e && r]);
  };
}, Pl = function() {
  var t = Wm(), e = function(r) {
    var n = r.styles, o = r.dynamic;
    return t(n, o), null;
  };
  return e;
}, qm = {
  left: 0,
  top: 0,
  right: 0,
  gap: 0
}, mo = function(t) {
  return parseInt(t || "", 10) || 0;
}, Zm = function(t) {
  var e = window.getComputedStyle(document.body), r = e[t === "padding" ? "paddingLeft" : "marginLeft"], n = e[t === "padding" ? "paddingTop" : "marginTop"], o = e[t === "padding" ? "paddingRight" : "marginRight"];
  return [mo(r), mo(n), mo(o)];
}, Gm = function(t) {
  if (t === void 0 && (t = "margin"), typeof window > "u")
    return qm;
  var e = Zm(t), r = document.documentElement.clientWidth, n = window.innerWidth;
  return {
    left: e[0],
    top: e[1],
    right: e[2],
    gap: Math.max(0, n - r + e[2] - e[0])
  };
}, Xm = Pl(), kn = "data-scroll-locked", Km = function(t, e, r, n) {
  var o = t.left, i = t.top, d = t.right, c = t.gap;
  return r === void 0 && (r = "margin"), `
  .`.concat(Pm, ` {
   overflow: hidden `).concat(n, `;
   padding-right: `).concat(c, "px ").concat(n, `;
  }
  body[`).concat(kn, `] {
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
    margin-right: `).concat(c, "px ").concat(n, `;
    `),
    r === "padding" && "padding-right: ".concat(c, "px ").concat(n, ";")
  ].filter(Boolean).join(""), `
  }
  
  .`).concat(ha, ` {
    right: `).concat(c, "px ").concat(n, `;
  }
  
  .`).concat(va, ` {
    margin-right: `).concat(c, "px ").concat(n, `;
  }
  
  .`).concat(ha, " .").concat(ha, ` {
    right: 0 `).concat(n, `;
  }
  
  .`).concat(va, " .").concat(va, ` {
    margin-right: 0 `).concat(n, `;
  }
  
  body[`).concat(kn, `] {
    `).concat(Rm, ": ").concat(c, `px;
  }
`);
}, Ds = function() {
  var t = parseInt(document.body.getAttribute(kn) || "0", 10);
  return isFinite(t) ? t : 0;
}, Ym = function() {
  y.useEffect(function() {
    return document.body.setAttribute(kn, (Ds() + 1).toString()), function() {
      var t = Ds() - 1;
      t <= 0 ? document.body.removeAttribute(kn) : document.body.setAttribute(kn, t.toString());
    };
  }, []);
}, Jm = function(t) {
  var e = t.noRelative, r = t.noImportant, n = t.gapMode, o = n === void 0 ? "margin" : n;
  Ym();
  var i = y.useMemo(function() {
    return Gm(o);
  }, [o]);
  return y.createElement(Xm, { styles: Km(i, !e, o, r ? "" : "!important") });
}, Ho = !1;
if (typeof window < "u")
  try {
    var da = Object.defineProperty({}, "passive", {
      get: function() {
        return Ho = !0, !0;
      }
    });
    window.addEventListener("test", da, da), window.removeEventListener("test", da, da);
  } catch {
    Ho = !1;
  }
var hn = Ho ? { passive: !1 } : !1, Qm = function(t) {
  return t.tagName === "TEXTAREA";
}, Rl = function(t, e) {
  if (!(t instanceof Element))
    return !1;
  var r = window.getComputedStyle(t);
  return (
    // not-not-scrollable
    r[e] !== "hidden" && // contains scroll inside self
    !(r.overflowY === r.overflowX && !Qm(t) && r[e] === "visible")
  );
}, ep = function(t) {
  return Rl(t, "overflowY");
}, tp = function(t) {
  return Rl(t, "overflowX");
}, js = function(t, e) {
  var r = e.ownerDocument, n = e;
  do {
    typeof ShadowRoot < "u" && n instanceof ShadowRoot && (n = n.host);
    var o = Ol(t, n);
    if (o) {
      var i = $l(t, n), d = i[1], c = i[2];
      if (d > c)
        return !0;
    }
    n = n.parentNode;
  } while (n && n !== r.body);
  return !1;
}, rp = function(t) {
  var e = t.scrollTop, r = t.scrollHeight, n = t.clientHeight;
  return [
    e,
    r,
    n
  ];
}, np = function(t) {
  var e = t.scrollLeft, r = t.scrollWidth, n = t.clientWidth;
  return [
    e,
    r,
    n
  ];
}, Ol = function(t, e) {
  return t === "v" ? ep(e) : tp(e);
}, $l = function(t, e) {
  return t === "v" ? rp(e) : np(e);
}, ap = function(t, e) {
  return t === "h" && e === "rtl" ? -1 : 1;
}, op = function(t, e, r, n, o) {
  var i = ap(t, window.getComputedStyle(e).direction), d = i * n, c = r.target, f = e.contains(c), u = !1, h = d > 0, v = 0, m = 0;
  do {
    if (!c)
      break;
    var k = $l(t, c), p = k[0], g = k[1], _ = k[2], S = g - _ - i * p;
    (p || S) && Ol(t, c) && (v += S, m += p);
    var M = c.parentNode;
    c = M && M.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? M.host : M;
  } while (
    // portaled content
    !f && c !== document.body || // self content
    f && (e.contains(c) || e === c)
  );
  return (h && Math.abs(v) < 1 || !h && Math.abs(m) < 1) && (u = !0), u;
}, la = function(t) {
  return "changedTouches" in t ? [t.changedTouches[0].clientX, t.changedTouches[0].clientY] : [0, 0];
}, Bs = function(t) {
  return [t.deltaX, t.deltaY];
}, Ls = function(t) {
  return t && "current" in t ? t.current : t;
}, ip = function(t, e) {
  return t[0] === e[0] && t[1] === e[1];
}, sp = function(t) {
  return `
  .block-interactivity-`.concat(t, ` {pointer-events: none;}
  .allow-interactivity-`).concat(t, ` {pointer-events: all;}
`);
}, dp = 0, vn = [];
function lp(t) {
  var e = y.useRef([]), r = y.useRef([0, 0]), n = y.useRef(), o = y.useState(dp++)[0], i = y.useState(Pl)[0], d = y.useRef(t);
  y.useEffect(function() {
    d.current = t;
  }, [t]), y.useEffect(function() {
    if (t.inert) {
      document.body.classList.add("block-interactivity-".concat(o));
      var g = Im([t.lockRef.current], (t.shards || []).map(Ls), !0).filter(Boolean);
      return g.forEach(function(_) {
        return _.classList.add("allow-interactivity-".concat(o));
      }), function() {
        document.body.classList.remove("block-interactivity-".concat(o)), g.forEach(function(_) {
          return _.classList.remove("allow-interactivity-".concat(o));
        });
      };
    }
  }, [t.inert, t.lockRef.current, t.shards]);
  var c = y.useCallback(function(g, _) {
    if ("touches" in g && g.touches.length === 2 || g.type === "wheel" && g.ctrlKey)
      return !d.current.allowPinchZoom;
    var S = la(g), M = r.current, j = "deltaX" in g ? g.deltaX : M[0] - S[0], L = "deltaY" in g ? g.deltaY : M[1] - S[1], C, A = g.target, T = Math.abs(j) > Math.abs(L) ? "h" : "v";
    if ("touches" in g && T === "h" && A.type === "range")
      return !1;
    var D = window.getSelection(), J = D && D.anchorNode, ie = J ? J === A || J.contains(A) : !1;
    if (ie)
      return !1;
    var be = js(T, A);
    if (!be)
      return !0;
    if (be ? C = T : (C = T === "v" ? "h" : "v", be = js(T, A)), !be)
      return !1;
    if (!n.current && "changedTouches" in g && (j || L) && (n.current = C), !C)
      return !0;
    var B = n.current || C;
    return op(B, _, g, B === "h" ? j : L);
  }, []), f = y.useCallback(function(g) {
    var _ = g;
    if (!(!vn.length || vn[vn.length - 1] !== i)) {
      var S = "deltaY" in _ ? Bs(_) : la(_), M = e.current.filter(function(C) {
        return C.name === _.type && (C.target === _.target || _.target === C.shadowParent) && ip(C.delta, S);
      })[0];
      if (M && M.should) {
        _.cancelable && _.preventDefault();
        return;
      }
      if (!M) {
        var j = (d.current.shards || []).map(Ls).filter(Boolean).filter(function(C) {
          return C.contains(_.target);
        }), L = j.length > 0 ? c(_, j[0]) : !d.current.noIsolation;
        L && _.cancelable && _.preventDefault();
      }
    }
  }, []), u = y.useCallback(function(g, _, S, M) {
    var j = { name: g, delta: _, target: S, should: M, shadowParent: cp(S) };
    e.current.push(j), setTimeout(function() {
      e.current = e.current.filter(function(L) {
        return L !== j;
      });
    }, 1);
  }, []), h = y.useCallback(function(g) {
    r.current = la(g), n.current = void 0;
  }, []), v = y.useCallback(function(g) {
    u(g.type, Bs(g), g.target, c(g, t.lockRef.current));
  }, []), m = y.useCallback(function(g) {
    u(g.type, la(g), g.target, c(g, t.lockRef.current));
  }, []);
  y.useEffect(function() {
    return vn.push(i), t.setCallbacks({
      onScrollCapture: v,
      onWheelCapture: v,
      onTouchMoveCapture: m
    }), document.addEventListener("wheel", f, hn), document.addEventListener("touchmove", f, hn), document.addEventListener("touchstart", h, hn), function() {
      vn = vn.filter(function(g) {
        return g !== i;
      }), document.removeEventListener("wheel", f, hn), document.removeEventListener("touchmove", f, hn), document.removeEventListener("touchstart", h, hn);
    };
  }, []);
  var k = t.removeScrollBar, p = t.inert;
  return y.createElement(
    y.Fragment,
    null,
    p ? y.createElement(i, { styles: sp(o) }) : null,
    k ? y.createElement(Jm, { noRelative: t.noRelative, gapMode: t.gapMode }) : null
  );
}
function cp(t) {
  for (var e = null; t !== null; )
    t instanceof ShadowRoot && (e = t.host, t = t.host), t = t.parentNode;
  return e;
}
const up = Lm(Il, lp);
var yi = y.forwardRef(function(t, e) {
  return y.createElement(Wa, cr({}, t, { ref: e, sideCar: up }));
});
yi.classNames = Wa.classNames;
var fp = Object.defineProperty, Pr = (t, e) => fp(t, "name", { value: e, configurable: !0 }), jn = /* @__PURE__ */ new WeakMap(), ca = /* @__PURE__ */ new WeakMap(), po = 0, ho = /* @__PURE__ */ new Map(), mp = /* @__PURE__ */ new Set([
  //
  "link",
  "meta",
  "noscript",
  "script",
  "style",
  "template"
]), pp = "[aria-live], [data-radix-aria-hidden-exclude]", Vo = "radix-aria-hidden-exclude-mount", Wo = "radix-aria-hidden-exclude-unmount";
function hp(t) {
  t.dispatchEvent(new Event(Vo, { bubbles: !0, composed: !0 }));
}
Pr(hp, "notifyExcludedElementMounted");
function vp(t) {
  t.dispatchEvent(
    new Event(Wo, { bubbles: !0, composed: !0 })
  );
}
Pr(vp, "notifyExcludedElementUnmounting");
function wi(t) {
  return t && (t.host || wi(t.parentNode));
}
Pr(wi, "unwrapHost");
function Ml(t, e) {
  const r = /* @__PURE__ */ new Set();
  for (const n of e)
    if (t.contains(n))
      r.add(n);
    else {
      const o = wi(n);
      o && t.contains(o) && r.add(o);
    }
  return r;
}
Pr(Ml, "correctTargets");
function ki(t, e, r, n) {
  const o = Ml(e, t), i = ho.get(r) ?? /* @__PURE__ */ new WeakMap();
  ho.set(r, i);
  const d = /* @__PURE__ */ new Set(), c = /* @__PURE__ */ new WeakSet(), f = new Set(o);
  for (const C of e.querySelectorAll(pp))
    f.add(C);
  let u = /* @__PURE__ */ new Set(), h = /* @__PURE__ */ new Set(), v = !1;
  return m(e, f), po++, e.addEventListener(Vo, S), e.addEventListener(Wo, M), () => {
    v = !0, e.removeEventListener(Vo, S), e.removeEventListener(Wo, M);
    for (const C of d)
      p(C);
    po--, po || (jn = /* @__PURE__ */ new WeakMap(), ca = /* @__PURE__ */ new WeakMap(), ho.clear());
  };
  function m(C, A) {
    u = /* @__PURE__ */ new Set(), h = new Set(f);
    for (const T of A)
      j(T);
    L(C), u.clear(), h.clear();
  }
  function k(C) {
    const A = C.getAttribute(n), T = n === "inert" ? A !== null : A !== null && A !== "false", D = (jn.get(C) || 0) + 1, J = (i.get(C) || 0) + 1;
    jn.set(C, D), i.set(C, J), d.add(C), D === 1 && T && ca.set(C, !0), J === 1 && C.setAttribute(r, "true"), T || C.setAttribute(n, "true");
  }
  function p(C) {
    const A = jn.get(C) - 1, T = i.get(C) - 1;
    jn.set(C, A), i.set(C, T), d.delete(C), A || (ca.has(C) || C.removeAttribute(n), ca.delete(C)), T || C.removeAttribute(r);
  }
  function g(C) {
    for (const A of f)
      if (C.contains(A))
        return !0;
    return !1;
  }
  function _(C) {
    for (const A of f)
      if (A.contains(C))
        return !0;
    return !1;
  }
  function S(C) {
    const A = C.target;
    let T = null, D = !1, J = A;
    for (; J && J !== e; ) {
      if (d.has(J)) {
        T = J;
        break;
      }
      c.has(J) && (D = !0), J = J.parentElement;
    }
    T ? (f.add(A), p(T), m(T, [A])) : D && f.add(A);
  }
  function M(C) {
    const A = C.target;
    if (!f.has(A))
      return;
    const T = [];
    let D = A.parentElement;
    for (; D && D !== e; )
      T.push(D), D = D.parentElement;
    queueMicrotask(() => {
      if (v || A.isConnected)
        return;
      f.delete(A);
      let J = null;
      for (const ie of T)
        if (ie.isConnected) {
          if (g(ie) || _(ie))
            break;
          c.has(ie) && (J = ie);
        }
      if (J) {
        for (const ie of d)
          J.contains(ie) && p(ie);
        k(J);
      }
    });
  }
  function j(C) {
    !C || u.has(C) || (u.add(C), j(C.parentNode));
  }
  function L(C) {
    if (!(!C || h.has(C))) {
      c.add(C);
      for (const A of C.children)
        if (!mp.has(A.localName))
          if (u.has(A))
            L(A);
          else
            try {
              k(A);
            } catch {
            }
    }
  }
}
Pr(ki, "applyAttributeToOthers");
function qa(t, e, r = "data-aria-hidden") {
  return ki(t, e, r, "aria-hidden");
}
Pr(qa, "hideOthers");
function Dl(t, e, r = "data-inert-ed") {
  return ki(t, e, r, "inert");
}
Pr(Dl, "inertOthers");
function jl() {
  return typeof HTMLElement < "u" && HTMLElement.prototype.hasOwnProperty("inert");
}
Pr(jl, "supportsInert");
function bp(t, e, r = "data-suppressed") {
  return (jl() ? Dl : qa)(t, e, r);
}
Pr(bp, "suppressOthers");
var gp = Object.defineProperty, Bt = (t, e) => gp(t, "name", { value: e, configurable: !0 }), Ni = "Dialog", [Bl, ex] = /* @__PURE__ */ Ua(Ni), [xp, Rr] = Bl(Ni), Xt = /* @__PURE__ */ Bt((t) => {
  const {
    __scopeDialog: e,
    children: r,
    open: n,
    defaultOpen: o,
    onOpenChange: i,
    modal: d = !0
  } = t, c = y.useRef(null), f = y.useRef(null), { nodes: u, registry: h } = bi(), [v, m] = mi({
    prop: n,
    defaultProp: o ?? !1,
    onChange: i,
    caller: Ni
  }), k = wn(), p = wn(), [g, _] = y.useState(k), [S, M] = y.useState(p), [j, L] = y.useState(() => /* @__PURE__ */ new Set()), [C, A] = y.useState(0);
  return /* @__PURE__ */ a(
    xp,
    {
      scope: e,
      triggerRef: c,
      contentRef: f,
      contentId: S || p,
      setContentId: M,
      titleId: g || k,
      setTitleId: _,
      descriptionIds: j,
      setDescriptionIds: L,
      titlePresent: C > 0,
      descriptionPresent: j.size > 0,
      setTitleCount: A,
      open: v,
      onOpenChange: m,
      onOpenToggle: y.useCallback(() => m((T) => !T), [m]),
      modal: d,
      branchNodes: u,
      branchRegistry: h,
      children: r
    }
  );
}, "Dialog"), Ll = "DialogPortal", [yp, zl] = Bl(Ll, {
  forceMount: void 0
}), Kt = /* @__PURE__ */ Bt((t) => {
  const { __scopeDialog: e, forceMount: r, children: n, container: o } = t, i = Rr(Ll, e);
  return /* @__PURE__ */ a(yp, { scope: e, forceMount: r, children: y.Children.map(n, (d) => /* @__PURE__ */ a(ra, { present: r || i.open, children: /* @__PURE__ */ a(Nl, { asChild: !0, container: o, children: d }) })) });
}, "DialogPortal"), qo = "DialogOverlay", Yt = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ Bt(function(e, r) {
    const n = zl(qo, e.__scopeDialog), { forceMount: o = n.forceMount, ...i } = e, d = Rr(qo, e.__scopeDialog);
    return d.modal ? /* @__PURE__ */ a(ra, { present: o || d.open, children: /* @__PURE__ */ a(kp, { ...i, ref: r }) }) : null;
  }, "DialogOverlay")
), wp = /* @__PURE__ */ Ha("DialogOverlay.RemoveScroll"), kp = /* @__PURE__ */ y.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ Bt(function(e, r) {
    const { __scopeDialog: n, ...o } = e, i = Rr(qo, n), d = ul(), c = er(r, d);
    return (
      // Make sure `Content` is scrollable even when it doesn't live inside
      // `RemoveScroll` (eg. when `Overlay` and `Content` are siblings). Nested
      // layers are registered as branches and added as shards so they remain
      // scrollable too. See https://github.com/radix-ui/primitives/issues/3423
      /* @__PURE__ */ a(
        yi,
        {
          as: wp,
          allowPinchZoom: !0,
          shards: y.useMemo(
            () => [i.contentRef, ...i.branchNodes.map((f) => ({ current: f }))],
            [i.contentRef, i.branchNodes]
          ),
          children: /* @__PURE__ */ a(
            br.div,
            {
              "data-state": Ci(i.open),
              ...o,
              ref: c,
              style: { pointerEvents: "auto", ...o.style }
            }
          )
        }
      )
    );
  }, "DialogOverlayImpl")
), Zn = "DialogContent", Jt = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ Bt(function(e, r) {
    const n = zl(Zn, e.__scopeDialog), { forceMount: o = n.forceMount, ...i } = e, d = Rr(Zn, e.__scopeDialog);
    return /* @__PURE__ */ a(ra, { present: o || d.open, children: d.modal ? /* @__PURE__ */ a(Np, { ...i, ref: r }) : /* @__PURE__ */ a(Cp, { ...i, ref: r }) });
  }, "DialogContent")
), Np = /* @__PURE__ */ y.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ Bt(function(e, r) {
    const n = Rr(Zn, e.__scopeDialog), o = y.useRef(null), i = er(r, n.contentRef, o);
    return y.useEffect(() => {
      const d = o.current;
      if (d) {
        const c = d.ownerDocument;
        return qa(/* @__PURE__ */ new Set([d]), c.body);
      }
    }, []), /* @__PURE__ */ a(
      Fl,
      {
        ...e,
        ref: i,
        trapFocus: n.open,
        disableOutsidePointerEvents: n.open,
        onCloseAutoFocus: Vt(e.onCloseAutoFocus, (d) => {
          var c;
          d.preventDefault(), (c = n.triggerRef.current) == null || c.focus();
        }),
        onPointerDownOutside: Vt(e.onPointerDownOutside, (d) => {
          const c = d.detail.originalEvent, f = c.button === 0 && c.ctrlKey === !0;
          (c.button === 2 || f) && d.preventDefault();
        }),
        onFocusOutside: Vt(
          e.onFocusOutside,
          (d) => d.preventDefault()
        )
      }
    );
  }, "DialogContentModal")
), Cp = /* @__PURE__ */ y.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ Bt(function(e, r) {
    const n = Rr(Zn, e.__scopeDialog), o = y.useRef(!1), i = y.useRef(!1);
    return /* @__PURE__ */ a(
      Fl,
      {
        ...e,
        ref: r,
        trapFocus: !1,
        disableOutsidePointerEvents: !1,
        onCloseAutoFocus: (d) => {
          var c, f;
          (c = e.onCloseAutoFocus) == null || c.call(e, d), d.defaultPrevented || (o.current || (f = n.triggerRef.current) == null || f.focus(), d.preventDefault()), o.current = !1, i.current = !1;
        },
        onInteractOutside: (d) => {
          var u, h;
          (u = e.onInteractOutside) == null || u.call(e, d), d.defaultPrevented || (o.current = !0, d.detail.originalEvent.type === "pointerdown" && (i.current = !0));
          const c = d.target;
          ((h = n.triggerRef.current) == null ? void 0 : h.contains(c)) && d.preventDefault(), d.detail.originalEvent.type === "focusin" && i.current && d.preventDefault();
        }
      }
    );
  }, "DialogContentNonModal")
), Fl = /* @__PURE__ */ y.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ Bt(function(e, r) {
    const {
      __scopeDialog: n,
      trapFocus: o,
      onOpenAutoFocus: i,
      onCloseAutoFocus: d,
      "aria-describedby": c,
      children: f,
      id: u,
      ...h
    } = e, v = Rr(Zn, n);
    Va();
    const { setContentId: m } = v;
    return Dt(() => (m(_i(u) || void 0), () => m(void 0)), [u, m]), /* @__PURE__ */ a(vi, { registry: v.branchRegistry, children: /* @__PURE__ */ a(
      pl,
      {
        asChild: !0,
        loop: !0,
        trapped: o,
        branches: v.branchNodes,
        onMountAutoFocus: i,
        onUnmountAutoFocus: d,
        children: /* @__PURE__ */ a(
          cl,
          {
            role: "dialog",
            id: v.contentId,
            "aria-labelledby": v.titlePresent ? v.titleId : void 0,
            "aria-describedby": v.descriptionPresent ? Ul(c, ...v.descriptionIds) : c,
            "data-state": Ci(v.open),
            ...h,
            ref: r,
            deferPointerDownOutside: !0,
            onDismiss: () => v.onOpenChange(!1),
            children: f
          }
        )
      }
    ) });
  }, "DialogContentImpl")
), Qt = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ Bt(function(e, r) {
    const { __scopeDialog: n, id: o, ...i } = e, d = Rr("DialogTitle", n), { setTitleCount: c, setTitleId: f } = d;
    return Dt(() => (c((u) => u + 1), () => c((u) => u - 1)), [c]), Dt(() => (f(_i(o) || void 0), () => f(void 0)), [o, f]), /* @__PURE__ */ a(br.h2, { id: d.titleId, ...i, ref: r });
  }, "DialogTitle")
), _p = "DialogClose", Mt = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ Bt(function(e, r) {
    const { __scopeDialog: n, ...o } = e, i = Rr(_p, n);
    return /* @__PURE__ */ a(
      br.button,
      {
        type: "button",
        ...o,
        ref: r,
        onClick: Vt(e.onClick, () => i.onOpenChange(!1))
      }
    );
  }, "DialogClose")
);
function Ul(...t) {
  const e = /* @__PURE__ */ new Set();
  for (const r of t)
    if (typeof r == "string")
      for (const n of r.trim().split(/\s+/))
        n && e.add(n);
  return e.size > 0 ? Array.from(e).join(" ") : void 0;
}
Bt(Ul, "concatAriaDescribedby");
function Ci(t) {
  return t ? "open" : "closed";
}
Bt(Ci, "getState");
function _i(t) {
  return typeof t == "number" ? String(t) : t;
}
Bt(_i, "toValidId");
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Sp = (t) => t.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase(), Hl = (...t) => t.filter((e, r, n) => !!e && e.trim() !== "" && n.indexOf(e) === r).join(" ").trim();
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
var Ep = {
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
const Tp = ai(
  ({
    color: t = "currentColor",
    size: e = 24,
    strokeWidth: r = 2,
    absoluteStrokeWidth: n,
    className: o = "",
    children: i,
    iconNode: d,
    ...c
  }, f) => Co(
    "svg",
    {
      ref: f,
      ...Ep,
      width: e,
      height: e,
      stroke: t,
      strokeWidth: n ? Number(r) * 24 / Number(e) : r,
      className: Hl("lucide", o),
      ...c
    },
    [
      ...d.map(([u, h]) => Co(u, h)),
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
const ne = (t, e) => {
  const r = ai(
    ({ className: n, ...o }, i) => Co(Tp, {
      ref: i,
      iconNode: e,
      className: Hl(`lucide-${Sp(t)}`, n),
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
const Ap = [
  ["path", { d: "M17 12H7", key: "16if0g" }],
  ["path", { d: "M19 18H5", key: "18s9l3" }],
  ["path", { d: "M21 6H3", key: "1jwq7v" }]
], Ip = ne("AlignCenter", Ap);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Pp = [
  ["path", { d: "M15 12H3", key: "6jk70r" }],
  ["path", { d: "M17 18H3", key: "1amg6g" }],
  ["path", { d: "M21 6H3", key: "1jwq7v" }]
], Rp = ne("AlignLeft", Pp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Op = [
  ["path", { d: "M21 12H9", key: "dn1m92" }],
  ["path", { d: "M21 18H7", key: "1ygte8" }],
  ["path", { d: "M21 6H3", key: "1jwq7v" }]
], $p = ne("AlignRight", Op);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Mp = [
  ["rect", { width: "20", height: "5", x: "2", y: "3", rx: "1", key: "1wp1u1" }],
  ["path", { d: "M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8", key: "1s80jp" }],
  ["path", { d: "M10 12h4", key: "a56b0p" }]
], zs = ne("Archive", Mp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Dp = [
  ["path", { d: "M12 5v14", key: "s699le" }],
  ["path", { d: "m19 12-7 7-7-7", key: "1idqje" }]
], jp = ne("ArrowDown", Dp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Bp = [
  ["path", { d: "m12 19-7-7 7-7", key: "1l729n" }],
  ["path", { d: "M19 12H5", key: "x3x0zl" }]
], Lp = ne("ArrowLeft", Bp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const zp = [
  ["path", { d: "M7 7h10v10", key: "1tivn9" }],
  ["path", { d: "M7 17 17 7", key: "1vkiza" }]
], Fs = ne("ArrowUpRight", zp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Fp = [
  ["path", { d: "m5 12 7-7 7 7", key: "hav0vg" }],
  ["path", { d: "M12 19V5", key: "x0mq9r" }]
], Up = ne("ArrowUp", Fp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Hp = [
  ["path", { d: "M12 8V4H8", key: "hb8ula" }],
  ["rect", { width: "16", height: "12", x: "4", y: "8", rx: "2", key: "enze0r" }],
  ["path", { d: "M2 14h2", key: "vft8re" }],
  ["path", { d: "M20 14h2", key: "4cs60a" }],
  ["path", { d: "M15 13v2", key: "1xurst" }],
  ["path", { d: "M9 13v2", key: "rq6x2g" }]
], nn = ne("Bot", Hp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Vp = [
  ["path", { d: "M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z", key: "1b4qmf" }],
  ["path", { d: "M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2", key: "i71pzd" }],
  ["path", { d: "M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2", key: "10jefs" }],
  ["path", { d: "M10 6h4", key: "1itunk" }],
  ["path", { d: "M10 10h4", key: "tcdvrf" }],
  ["path", { d: "M10 14h4", key: "kelpxr" }],
  ["path", { d: "M10 18h4", key: "1ulq68" }]
], Si = ne("Building2", Vp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Wp = [
  ["path", { d: "M8 2v4", key: "1cmpym" }],
  ["path", { d: "M16 2v4", key: "4m81vk" }],
  ["path", { d: "M21 13V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8", key: "3spt84" }],
  ["path", { d: "M3 10h18", key: "8toen8" }],
  ["path", { d: "M16 19h6", key: "xwg31i" }],
  ["path", { d: "M19 16v6", key: "tddt3s" }]
], qp = ne("CalendarPlus", Wp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Zp = [
  ["path", { d: "M8 2v4", key: "1cmpym" }],
  ["path", { d: "M16 2v4", key: "4m81vk" }],
  ["rect", { width: "18", height: "18", x: "3", y: "4", rx: "2", key: "1hopcy" }],
  ["path", { d: "M3 10h18", key: "8toen8" }]
], Gp = ne("Calendar", Zp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Xp = [["path", { d: "M20 6 9 17l-5-5", key: "1gmf2c" }]], Ia = ne("Check", Xp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Kp = [["path", { d: "m6 9 6 6 6-6", key: "qrunsl" }]], Ei = ne("ChevronDown", Kp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Yp = [["path", { d: "m15 18-6-6 6-6", key: "1wnfg3" }]], Jp = ne("ChevronLeft", Yp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Qp = [["path", { d: "m9 18 6-6-6-6", key: "mthhwq" }]], eh = ne("ChevronRight", Qp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const th = [["path", { d: "m18 15-6-6-6 6", key: "153udz" }]], Ti = ne("ChevronUp", th);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const rh = [
  ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
  ["path", { d: "m9 12 2 2 4-4", key: "dzmm74" }]
], rn = ne("CircleCheck", rh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const nh = [
  ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
  ["polyline", { points: "12 6 12 12 16 14", key: "68esgv" }]
], Zo = ne("Clock", nh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const ah = [
  ["rect", { width: "14", height: "14", x: "8", y: "8", rx: "2", ry: "2", key: "17jyea" }],
  ["path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2", key: "zix9uf" }]
], Us = ne("Copy", ah);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const oh = [
  ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", key: "ih7n3h" }],
  ["polyline", { points: "7 10 12 15 17 10", key: "2ggqvy" }],
  ["line", { x1: "12", x2: "12", y1: "15", y2: "3", key: "1vk2je" }]
], Go = ne("Download", oh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const ih = [
  ["path", { d: "M15 3h6v6", key: "1q9fwt" }],
  ["path", { d: "M10 14 21 3", key: "gplh6r" }],
  ["path", { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6", key: "a6xqqp" }]
], Xo = ne("ExternalLink", ih);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const sh = [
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
], Vl = ne("EyeOff", sh);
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
      d: "M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0",
      key: "1nclc0"
    }
  ],
  ["circle", { cx: "12", cy: "12", r: "3", key: "1v7zrd" }]
], Za = ne("Eye", dh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const lh = [
  ["path", { d: "M12.5 22H18a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v9.5", key: "1couwa" }],
  ["path", { d: "M14 2v4a2 2 0 0 0 2 2h4", key: "tnqrlb" }],
  [
    "path",
    {
      d: "M13.378 15.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z",
      key: "1y4qbx"
    }
  ]
], ch = ne("FilePen", lh);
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
], fh = ne("FilePenLine", uh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const mh = [
  ["path", { d: "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z", key: "1rqfz7" }],
  ["path", { d: "M14 2v4a2 2 0 0 0 2 2h4", key: "tnqrlb" }],
  ["path", { d: "M10 9H8", key: "b1mrlr" }],
  ["path", { d: "M16 13H8", key: "t4e002" }],
  ["path", { d: "M16 17H8", key: "z1uh3a" }]
], Ga = ne("FileText", mh);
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
      d: "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
      key: "1kt360"
    }
  ],
  ["path", { d: "M12 10v6", key: "1bos4e" }],
  ["path", { d: "m9 13 3-3 3 3", key: "1pxg3c" }]
], hh = ne("FolderUp", ph);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const vh = [
  ["polyline", { points: "15 17 20 12 15 7", key: "1w3sku" }],
  ["path", { d: "M4 18v-2a4 4 0 0 1 4-4h12", key: "jmiej9" }]
], bh = ne("Forward", vh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const gh = [
  ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
  ["path", { d: "M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20", key: "13o1zl" }],
  ["path", { d: "M2 12h20", key: "9i4pu4" }]
], xh = ne("Globe", gh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const yh = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "afitv7" }],
  ["path", { d: "M3 9h18", key: "1pudct" }],
  ["path", { d: "M3 15h18", key: "5xshup" }],
  ["path", { d: "M9 3v18", key: "fh3hqa" }],
  ["path", { d: "M15 3v18", key: "14nvp0" }]
], wh = ne("Grid3x3", yh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const kh = [
  ["path", { d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", key: "1357e3" }],
  ["path", { d: "M3 3v5h5", key: "1xhq8a" }],
  ["path", { d: "M12 7v5l4 2", key: "1fdv2h" }]
], Nh = ne("History", kh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ch = [
  ["path", { d: "M16 10h2", key: "8sgtl7" }],
  ["path", { d: "M16 14h2", key: "epxaof" }],
  ["path", { d: "M6.17 15a3 3 0 0 1 5.66 0", key: "n6f512" }],
  ["circle", { cx: "9", cy: "11", r: "2", key: "yxgjnd" }],
  ["rect", { x: "2", y: "5", width: "20", height: "14", rx: "2", key: "qneu4z" }]
], Hn = ne("IdCard", Ch);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const _h = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", ry: "2", key: "1m3agn" }],
  ["circle", { cx: "9", cy: "9", r: "2", key: "af1f0g" }],
  ["path", { d: "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21", key: "1xmnt7" }]
], Sh = ne("Image", _h);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Eh = [
  ["polyline", { points: "22 12 16 12 14 15 10 15 8 12 2 12", key: "o97t9d" }],
  [
    "path",
    {
      d: "M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z",
      key: "oot6mr"
    }
  ]
], Th = ne("Inbox", Eh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ah = [
  [
    "path",
    {
      d: "M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z",
      key: "1s6t7t"
    }
  ],
  ["circle", { cx: "16.5", cy: "7.5", r: ".5", fill: "currentColor", key: "w0ekpg" }]
], Hs = ne("KeyRound", Ah);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ih = [
  ["rect", { x: "3", y: "5", width: "6", height: "6", rx: "1", key: "1defrl" }],
  ["path", { d: "m3 17 2 2 4-4", key: "1jhpwq" }],
  ["path", { d: "M13 6h8", key: "15sg57" }],
  ["path", { d: "M13 12h8", key: "h98zly" }],
  ["path", { d: "M13 18h8", key: "oe0vm4" }]
], Ph = ne("ListTodo", Ih);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Rh = [
  ["rect", { width: "18", height: "11", x: "3", y: "11", rx: "2", ry: "2", key: "1w4ew1" }],
  ["path", { d: "M7 11V7a5 5 0 0 1 10 0v4", key: "fwvmzm" }]
], Oh = ne("Lock", Rh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const $h = [
  [
    "path",
    {
      d: "M21.2 8.4c.5.38.8.97.8 1.6v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V10a2 2 0 0 1 .8-1.6l8-6a2 2 0 0 1 2.4 0l8 6Z",
      key: "1jhwl8"
    }
  ],
  ["path", { d: "m22 10-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 10", key: "1qfld7" }]
], Mh = ne("MailOpen", $h);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Dh = [
  ["rect", { width: "20", height: "16", x: "2", y: "4", rx: "2", key: "18n3k1" }],
  ["path", { d: "m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7", key: "1ocrg3" }]
], Pa = ne("Mail", Dh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const jh = [
  ["line", { x1: "4", x2: "20", y1: "12", y2: "12", key: "1e0a9i" }],
  ["line", { x1: "4", x2: "20", y1: "6", y2: "6", key: "1owob3" }],
  ["line", { x1: "4", x2: "20", y1: "18", y2: "18", key: "yk5zj1" }]
], Bh = ne("Menu", jh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Lh = [
  ["rect", { width: "20", height: "14", x: "2", y: "3", rx: "2", key: "48i651" }],
  ["line", { x1: "8", x2: "16", y1: "21", y2: "21", key: "1svkeh" }],
  ["line", { x1: "12", x2: "12", y1: "17", y2: "21", key: "vw1qmm" }]
], zh = ne("Monitor", Lh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Fh = [
  ["path", { d: "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z", key: "a7tn18" }]
], Uh = ne("Moon", Fh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Hh = [
  ["path", { d: "M12 16h.01", key: "1drbdi" }],
  ["path", { d: "M12 8v4", key: "1got3b" }],
  [
    "path",
    {
      d: "M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z",
      key: "1fd625"
    }
  ]
], Vs = ne("OctagonAlert", Hh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Vh = [
  ["path", { d: "M13.234 20.252 21 12.3", key: "1cbrk9" }],
  [
    "path",
    {
      d: "m16 6-8.414 8.586a2 2 0 0 0 0 2.828 2 2 0 0 0 2.828 0l8.414-8.586a4 4 0 0 0 0-5.656 4 4 0 0 0-5.656 0l-8.415 8.585a6 6 0 1 0 8.486 8.486",
      key: "1pkts6"
    }
  ]
], Wl = ne("Paperclip", Vh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Wh = [
  [
    "path",
    {
      d: "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z",
      key: "1a8usu"
    }
  ],
  ["path", { d: "m15 5 4 4", key: "1mk7zo" }]
], Ws = ne("Pencil", Wh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const qh = [
  [
    "path",
    {
      d: "M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z",
      key: "foiqr5"
    }
  ],
  ["path", { d: "M14.05 2a9 9 0 0 1 8 7.94", key: "vmijpz" }],
  ["path", { d: "M14.05 6A5 5 0 0 1 18 10", key: "13nbpp" }]
], Zh = ne("PhoneCall", qh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Gh = [
  [
    "path",
    {
      d: "M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z",
      key: "foiqr5"
    }
  ]
], ql = ne("Phone", Gh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Xh = [
  ["path", { d: "M5 12h14", key: "1ays0h" }],
  ["path", { d: "M12 5v14", key: "s699le" }]
], Gn = ne("Plus", Xh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Kh = [
  ["path", { d: "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8", key: "v9h5vc" }],
  ["path", { d: "M21 3v5h-5", key: "1q7to0" }],
  ["path", { d: "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16", key: "3uifl3" }],
  ["path", { d: "M8 16H3v5", key: "1cv678" }]
], Xn = ne("RefreshCw", Kh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Yh = [
  ["polyline", { points: "7 17 2 12 7 7", key: "t83bqg" }],
  ["polyline", { points: "12 17 7 12 12 7", key: "1g4ajm" }],
  ["path", { d: "M22 18v-2a4 4 0 0 0-4-4H7", key: "1fcyog" }]
], Jh = ne("ReplyAll", Yh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Qh = [
  ["polyline", { points: "9 17 4 12 9 7", key: "hvgpf2" }],
  ["path", { d: "M20 18v-2a4 4 0 0 0-4-4H4", key: "5vmcpk" }]
], ev = ne("Reply", Qh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const tv = [
  ["path", { d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", key: "1357e3" }],
  ["path", { d: "M3 3v5h5", key: "1xhq8a" }]
], rv = ne("RotateCcw", tv);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const nv = [
  ["circle", { cx: "11", cy: "11", r: "8", key: "4ej97u" }],
  ["path", { d: "m21 21-4.3-4.3", key: "1qie3q" }]
], av = ne("Search", nv);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const ov = [
  [
    "path",
    {
      d: "M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z",
      key: "1ffxy3"
    }
  ],
  ["path", { d: "m21.854 2.147-10.94 10.939", key: "12cjpa" }]
], Zl = ne("Send", ov);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const iv = [
  [
    "path",
    {
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "oel41y"
    }
  ],
  ["path", { d: "M12 8v4", key: "1got3b" }],
  ["path", { d: "M12 16h.01", key: "1drbdi" }]
], Gl = ne("ShieldAlert", iv);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const sv = [
  [
    "path",
    {
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "oel41y"
    }
  ],
  ["path", { d: "m9 12 2 2 4-4", key: "dzmm74" }]
], Xa = ne("ShieldCheck", sv);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const dv = [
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
], lv = ne("ShieldOff", dv);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const cv = [
  [
    "path",
    {
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "oel41y"
    }
  ],
  ["path", { d: "M9.1 9a3 3 0 0 1 5.82 1c0 2-3 3-3 3", key: "mhlwft" }],
  ["path", { d: "M12 17h.01", key: "p32p05" }]
], Xl = ne("ShieldQuestion", cv);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const uv = [
  ["rect", { width: "14", height: "20", x: "5", y: "2", rx: "2", ry: "2", key: "1yt0o3" }],
  ["path", { d: "M12 18h.01", key: "mhygvu" }]
], fv = ne("Smartphone", uv);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const mv = [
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
], Ko = ne("Sparkles", mv);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const pv = [
  [
    "path",
    {
      d: "M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z",
      key: "r04s7s"
    }
  ]
], qs = ne("Star", pv);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const hv = [
  ["circle", { cx: "12", cy: "12", r: "4", key: "4exip2" }],
  ["path", { d: "M12 2v2", key: "tus03m" }],
  ["path", { d: "M12 20v2", key: "1lh1kg" }],
  ["path", { d: "m4.93 4.93 1.41 1.41", key: "149t6j" }],
  ["path", { d: "m17.66 17.66 1.41 1.41", key: "ptbguv" }],
  ["path", { d: "M2 12h2", key: "1t8f8n" }],
  ["path", { d: "M20 12h2", key: "1q8mjw" }],
  ["path", { d: "m6.34 17.66-1.41 1.41", key: "1m8zz5" }],
  ["path", { d: "m19.07 4.93-1.41 1.41", key: "1shlcs" }]
], vv = ne("Sun", hv);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const bv = [
  [
    "path",
    {
      d: "M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z",
      key: "vktsd0"
    }
  ],
  ["circle", { cx: "7.5", cy: "7.5", r: ".5", fill: "currentColor", key: "kqv944" }]
], gv = ne("Tag", bv);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const xv = [
  ["polyline", { points: "4 17 10 11 4 5", key: "akl6gq" }],
  ["line", { x1: "12", x2: "20", y1: "19", y2: "19", key: "q2wloq" }]
], Zs = ne("Terminal", xv);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const yv = [
  ["path", { d: "M3 6h18", key: "d0wm0j" }],
  ["path", { d: "M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6", key: "4alrt4" }],
  ["path", { d: "M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2", key: "v07s0e" }],
  ["line", { x1: "10", x2: "10", y1: "11", y2: "17", key: "1uufr5" }],
  ["line", { x1: "14", x2: "14", y1: "11", y2: "17", key: "xtxkd" }]
], Yo = ne("Trash2", yv);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const wv = [
  [
    "path",
    {
      d: "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3",
      key: "wmoenq"
    }
  ],
  ["path", { d: "M12 9v4", key: "juzpu7" }],
  ["path", { d: "M12 17h.01", key: "p32p05" }]
], Sn = ne("TriangleAlert", wv);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const kv = [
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
], Nv = ne("Unlink", kv);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Cv = [
  ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", key: "ih7n3h" }],
  ["polyline", { points: "17 8 12 3 7 8", key: "t8dd8p" }],
  ["line", { x1: "12", x2: "12", y1: "3", y2: "15", key: "widbto" }]
], Kl = ne("Upload", Cv);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const _v = [
  ["path", { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", key: "1yyitq" }],
  ["circle", { cx: "9", cy: "7", r: "4", key: "nufk8" }],
  ["polyline", { points: "16 11 18 13 22 9", key: "1pwet4" }]
], Gs = ne("UserCheck", _v);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Sv = [
  ["path", { d: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2", key: "975kel" }],
  ["circle", { cx: "12", cy: "7", r: "4", key: "17ys0d" }]
], Ev = ne("User", Sv);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Tv = [
  ["path", { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", key: "1yyitq" }],
  ["circle", { cx: "9", cy: "7", r: "4", key: "nufk8" }],
  ["path", { d: "M22 21v-2a4 4 0 0 0-3-3.87", key: "kshegd" }],
  ["path", { d: "M16 3.13a4 4 0 0 1 0 7.75", key: "1da9ce" }]
], ba = ne("Users", Tv);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Av = [
  ["path", { d: "M18 6 6 18", key: "1bl5f8" }],
  ["path", { d: "m6 6 12 12", key: "d8bk6v" }]
], Pt = ne("X", Av), Xs = {
  rfq: "首轮询价",
  clarification: "技术澄清",
  reschedule: "会议改期",
  handover: "换岗交接",
  compliance_decline: "合规婉拒",
  general: "通用模板"
}, Ks = {
  headline: "大标题",
  callout: "高亮提示块",
  kv_table: "键值明细表",
  paragraph: "正文段落",
  numbered_section: "编号清单",
  cta_button: "行动按钮",
  bot_card_footer: "底部名片签"
}, Iv = 512 * 1024;
function Ys(t) {
  const e = t == null ? void 0 : t.trim();
  return e ? /^[a-z0-9][a-z0-9._:-]{1,63}$/i.test(e) && /[-_:]/.test(e) : !0;
}
function vo(t) {
  const e = t == null ? void 0 : t.trim();
  return !e || e === "未命名企业" || e === "企业主体" ? null : e;
}
function Pv(t) {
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
function Yl({
  open: t,
  onOpenChange: e,
  onSaved: r,
  theme: n,
  hostTokensInherited: o
}) {
  const {
    adapter: i,
    session: d,
    controlPlaneHealth: c,
    hostMode: f,
    resolvedTheme: u,
    hostTokensInherited: h
  } = Tn(), v = n ?? u ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), m = o ?? h ?? !1, k = c.status === "offline", [p, g] = w(null), [_, S] = w([]), [M, j] = w(null), [L, C] = w(""), [A, T] = w("rfq"), [D, J] = w(""), [ie, be] = w(""), [B, ke] = w(!0), [X, G] = w(null), [ge, xe] = w(null), [ee, Se] = w(""), [ue, it] = w(!1), [Ee, Ie] = w(null), [De, Qe] = w("desktop"), [$, fe] = w(
    "design"
  ), [Pe, et] = w("paragraph"), ye = He(() => {
    const R = vo(p), Z = vo(d.orgName);
    return R && (Ys(Z) || !Z) || R ? R : Z && !Ys(Z) ? Z : f === "torchling-embedded" ? "企业邮箱" : "TorchLink 炬联";
  }, [p, d.orgName, f]), qe = mt(async () => {
    try {
      const R = await i.listMailTemplates();
      S(R);
    } catch {
      S([]);
    }
  }, [i]);
  at(() => {
    if (t) {
      let R = !0;
      return xe(null), Ie(null), qe(), i.getEnterpriseProfile().then((Z) => {
        R && g(vo(Z == null ? void 0 : Z.orgName));
      }).catch(() => {
      }), () => {
        R = !1;
      };
    }
  }, [t, qe, i]);
  const pt = () => {
    j(null), C(""), T("rfq"), J(""), be(""), ke(!0), G(null), Ie(null), xe(null);
  }, ct = (R) => {
    j(R.id), C(R.name), T(R.category), J(R.subjectTemplate), be(R.bodyTemplate), ke(R.appendBotSignature), G(R.visualDesign ? structuredClone(R.visualDesign) : null), fe("design"), xe(null);
  }, Fe = (R) => {
    const Z = ia(R, ye);
    G(Z), fe("design"), L.trim() || C(
      R === "radar_dark" ? "品牌雷达通知卡" : R === "official_letter" ? "官方正式通知函" : "商务询价专用信纸"
    ), D.trim() || J(
      R === "radar_dark" ? "【业务雷达】项目核心进展与指标速报" : R === "official_letter" ? "【正式通知】项目技术澄清与会议时间安排" : "【询价】设备技术参数与含税报价邀请"
    ), be(Dn(Z));
  }, Ce = async () => {
    if (!(k || ue)) {
      if (!ee.trim()) {
        xe("请先用一句话描述您希望生成的邮件版式风格或业务用途");
        return;
      }
      xe(null), it(!0);
      try {
        const R = await i.generateMailTemplateWithAi({
          prompt: ee.trim(),
          category: A,
          brandTitle: ye
        });
        Ie(R.engineSource), C(R.name), T(R.category), J(R.subjectTemplate), be(R.bodyTemplate), G(R.visualDesign), fe("design");
      } catch (R) {
        xe(R instanceof Error ? R.message : "AI 生成版式失败，请重试");
      } finally {
        it(!1);
      }
    }
  }, Ue = (R) => {
    var ce;
    const Z = (ce = R.target.files) == null ? void 0 : ce[0];
    if (!Z) return;
    if (!/^image\/(png|jpeg|webp)$/.test(Z.type)) {
      xe("Logo 仅支持 PNG、JPEG 或 WebP 格式图片");
      return;
    }
    if (Z.size > Iv) {
      xe("Logo 图片超过 512KB 上限，请压缩后再上传");
      return;
    }
    const oe = new FileReader();
    oe.onload = () => {
      typeof oe.result == "string" && G(
        (Ke) => Ke ? { ...Ke, logoUrl: oe.result } : { ...ia("business_rfq", ye), logoUrl: oe.result }
      );
    }, oe.readAsDataURL(Z);
  }, P = (R, Z) => {
    G((oe) => {
      if (!oe) return oe;
      const ce = oe.blocks.map(($e, Ze) => Ze === R ? Z($e) : $e), Ke = { ...oe, blocks: ce };
      return be(Dn(Ke)), Ke;
    });
  }, F = (R, Z) => {
    G((oe) => {
      if (!oe) return oe;
      const ce = R + Z;
      if (ce < 0 || ce >= oe.blocks.length) return oe;
      const Ke = [...oe.blocks], [$e] = Ke.splice(R, 1);
      Ke.splice(ce, 0, $e);
      const Ze = { ...oe, blocks: Ke };
      return be(Dn(Ze)), Ze;
    });
  }, we = (R) => {
    G((Z) => {
      if (!Z || Z.blocks.length <= 1) return Z;
      const oe = Z.blocks.filter((Ke, $e) => $e !== R), ce = { ...Z, blocks: oe };
      return be(Dn(ce)), ce;
    });
  }, We = () => {
    G((R) => {
      const Z = R ?? ia("business_rfq", ye), oe = {
        ...Z,
        blocks: [...Z.blocks, Pv(Pe)]
      };
      return be(Dn(oe)), oe;
    });
  }, Ge = He(() => {
    const R = X ?? ia("business_rfq", ye), Z = $ === "design" ? R.themeMode : $;
    try {
      return Id({
        ...R,
        themeMode: Z
      });
    } catch {
      return "";
    }
  }, [X, $, ye]), ot = async () => {
    if (!k) {
      xe(null);
      try {
        await i.saveMailTemplate({
          id: M ?? void 0,
          name: L,
          category: A,
          subjectTemplate: D,
          bodyTemplate: ie,
          appendBotSignature: B,
          visualDesign: X ?? void 0
        }), await qe(), pt(), r == null || r("邮件模板已保存，可在写信窗口一键套用并预览视觉信纸效果。");
      } catch (R) {
        xe(R instanceof Error ? R.message : "保存邮件模板失败");
      }
    }
  }, xt = async (R) => {
    if (!k) {
      xe(null);
      try {
        await i.deleteMailTemplate(R), M === R && pt(), await qe();
      } catch (Z) {
        xe(Z instanceof Error ? Z.message : "删除邮件模板失败");
      }
    }
  };
  return /* @__PURE__ */ a(Xt, { open: t, onOpenChange: e, children: /* @__PURE__ */ a(Kt, { children: /* @__PURE__ */ s(
    "div",
    {
      className: "torchlink-mount-root",
      "data-torchling-theme": "v3",
      "data-theme": v,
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
            children: /* @__PURE__ */ s(
              Jt,
              {
                "aria-describedby": void 0,
                className: "relative pointer-events-auto w-[96vw] max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                style: { position: "relative", pointerEvents: "auto" },
                children: [
                  /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5 shrink-0", children: [
                    /* @__PURE__ */ s(Qt, { className: "inline-flex items-center gap-2 text-sm font-bold text-[var(--foreground)]", children: [
                      /* @__PURE__ */ a(Ga, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                      "品牌化 HTML 邮件模板工作室"
                    ] }),
                    /* @__PURE__ */ a(Mt, { asChild: !0, children: /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        "aria-label": "关闭邮件模板管理",
                        className: "rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                        children: /* @__PURE__ */ a(Pt, { className: "w-4 h-4 shrink-0" })
                      }
                    ) })
                  ] }),
                  /* @__PURE__ */ s("div", { className: "grid grid-cols-1 lg:grid-cols-[220px_1fr_420px] flex-1 min-h-0 overflow-hidden divide-y lg:divide-y-0 lg:divide-x divide-[var(--border)]", children: [
                    /* @__PURE__ */ s("div", { className: "p-3.5 space-y-2.5 bg-[var(--sidebar)] overflow-y-auto min-h-0", children: [
                      /* @__PURE__ */ s(
                        "button",
                        {
                          type: "button",
                          onClick: pt,
                          className: "flex w-full items-center justify-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                          children: [
                            /* @__PURE__ */ a(Gn, { className: "w-3.5 h-3.5 shrink-0" }),
                            "新建模板"
                          ]
                        }
                      ),
                      /* @__PURE__ */ a("div", { className: "space-y-1.5", children: _.length === 0 ? /* @__PURE__ */ a("div", { className: "py-6 text-center text-xs text-[var(--faint-foreground)]", children: "暂无邮件模板" }) : _.map((R) => /* @__PURE__ */ s(
                        "div",
                        {
                          className: `rounded-[10px] border p-2.5 text-xs ${M === R.id ? "border-[var(--primary-border)] bg-[var(--sidebar-accent)]" : "border-[var(--border)] bg-[var(--card)] hover:bg-[var(--muted)]"}`,
                          children: [
                            /* @__PURE__ */ s("div", { className: "flex items-start justify-between gap-2", children: [
                              /* @__PURE__ */ s(
                                "button",
                                {
                                  type: "button",
                                  onClick: () => ct(R),
                                  className: "flex-1 min-w-0 text-left",
                                  children: [
                                    /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)] truncate", children: R.name }),
                                    /* @__PURE__ */ a("div", { className: "text-[11px] text-[var(--muted-foreground)] truncate mt-0.5", children: R.subjectTemplate })
                                  ]
                                }
                              ),
                              /* @__PURE__ */ a(
                                "button",
                                {
                                  type: "button",
                                  "aria-label": `删除模板 ${R.name}`,
                                  disabled: k,
                                  onClick: () => void xt(R.id),
                                  className: "rounded p-1 text-[var(--faint-foreground)] hover:bg-[var(--destructive-bg)] hover:text-[var(--destructive)] disabled:opacity-50 whitespace-nowrap shrink-0",
                                  children: /* @__PURE__ */ a(Yo, { className: "w-3.5 h-3.5 shrink-0" })
                                }
                              )
                            ] }),
                            /* @__PURE__ */ s("div", { className: "mt-1.5 flex flex-wrap items-center gap-1", children: [
                              /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--muted)] px-2 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]", children: Xs[R.category] }),
                              R.visualDesign && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--gold-bg)] border border-[var(--gold-border)] px-2 py-0.5 text-[10px] font-medium text-[var(--gold-fg)]", children: "品牌视觉信纸" })
                            ] })
                          ]
                        },
                        R.id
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
                                /* @__PURE__ */ a(Ko, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
                                "AI 一键生成版式"
                              ] }),
                              Ee && /* @__PURE__ */ s(
                                "span",
                                {
                                  "data-testid": "ai-template-engine-source",
                                  className: "rounded-full bg-[var(--dialog)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--muted-foreground)]",
                                  children: [
                                    "引擎：",
                                    Ee === "llm" ? "大模型设计引擎" : "内置语义设计引擎"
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
                                  value: ee,
                                  onChange: (R) => Se(R.target.value),
                                  placeholder: "一句话描述需求，如：深色雷达风格光伏储能寻源周报，橙蓝配色",
                                  className: "flex-1 min-w-0 rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                                }
                              ),
                              /* @__PURE__ */ s(
                                "button",
                                {
                                  type: "button",
                                  disabled: k || ue,
                                  onClick: () => void Ce(),
                                  className: "whitespace-nowrap shrink-0 inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50",
                                  children: [
                                    /* @__PURE__ */ a(Ko, { className: "w-3.5 h-3.5 shrink-0" }),
                                    ue ? "生成中..." : "AI 一键生成版式"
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
                        ].map((R) => /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            onClick: () => Fe(R.id),
                            className: `rounded-full px-2.5 py-1 text-[11px] font-semibold border whitespace-nowrap shrink-0 ${(X == null ? void 0 : X.preset) === R.id ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" : "bg-[var(--card)] text-[var(--foreground)] border-[var(--input)] hover:bg-[var(--muted)]"}`,
                            children: R.label
                          },
                          R.id
                        ))
                      ] }),
                      ge && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
                          children: ge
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
                              value: L,
                              onChange: (R) => C(R.target.value),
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
                              value: A,
                              onChange: (R) => T(R.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                              children: Object.entries(Xs).map(([R, Z]) => /* @__PURE__ */ a("option", { value: R, children: Z }, R))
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
                            onChange: (R) => J(R.target.value),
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
                            value: ie,
                            onChange: (R) => be(R.target.value),
                            placeholder: "输入标准邮件正文...",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] leading-relaxed focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      X && /* @__PURE__ */ s("div", { className: "rounded-xl bg-[var(--muted)] p-3 space-y-3", children: [
                        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                          /* @__PURE__ */ a("span", { className: "font-bold text-[var(--foreground)]", children: "视觉信纸配置（安全白名单积木）" }),
                          /* @__PURE__ */ s("div", { className: "flex items-center gap-2", children: [
                            /* @__PURE__ */ s("label", { className: "inline-flex items-center gap-1 cursor-pointer rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0", children: [
                              /* @__PURE__ */ a(Kl, { className: "w-3 h-3 shrink-0" }),
                              "上传 Logo",
                              /* @__PURE__ */ a(
                                "input",
                                {
                                  type: "file",
                                  accept: "image/png,image/jpeg,image/webp",
                                  onChange: Ue,
                                  className: "sr-only"
                                }
                              )
                            ] }),
                            /* @__PURE__ */ a(
                              "button",
                              {
                                type: "button",
                                onClick: () => G(
                                  (R) => R && { ...R, themeMode: R.themeMode === "dark" ? "light" : "dark" }
                                ),
                                className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                                children: X.themeMode === "dark" ? "切为浅色底" : "切为深色底"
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
                              value: X.brandTitle,
                              onChange: (R) => G(
                                (Z) => Z && { ...Z, brandTitle: R.target.value }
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
                                value: X.primaryColor,
                                onChange: (R) => G(
                                  (Z) => Z && { ...Z, primaryColor: R.target.value }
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
                                value: X.accentColor,
                                onChange: (R) => G(
                                  (Z) => Z && { ...Z, accentColor: R.target.value }
                                ),
                                className: "h-5 w-7 cursor-pointer border-0 bg-transparent"
                              }
                            )
                          ] })
                        ] }),
                        /* @__PURE__ */ a("div", { className: "space-y-2", children: X.blocks.map((R, Z) => /* @__PURE__ */ s(
                          "div",
                          {
                            className: "rounded-[10px] bg-[var(--dialog)] p-2.5 space-y-1.5",
                            children: [
                              /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
                                /* @__PURE__ */ s("span", { className: "font-semibold text-[var(--foreground)]", children: [
                                  Z + 1,
                                  ". ",
                                  Ks[R.type]
                                ] }),
                                /* @__PURE__ */ s("div", { className: "flex items-center gap-1 shrink-0", children: [
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": "上移积木",
                                      disabled: Z === 0,
                                      onClick: () => F(Z, -1),
                                      className: "rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] disabled:opacity-30 whitespace-nowrap shrink-0",
                                      children: /* @__PURE__ */ a(Up, { className: "w-3 h-3 shrink-0" })
                                    }
                                  ),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": "下移积木",
                                      disabled: Z === X.blocks.length - 1,
                                      onClick: () => F(Z, 1),
                                      className: "rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] disabled:opacity-30 whitespace-nowrap shrink-0",
                                      children: /* @__PURE__ */ a(jp, { className: "w-3 h-3 shrink-0" })
                                    }
                                  ),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": R.visible ? "隐藏积木" : "显示积木",
                                      onClick: () => P(Z, (oe) => ({ ...oe, visible: !oe.visible })),
                                      className: "rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                                      children: R.visible ? /* @__PURE__ */ a(Za, { className: "w-3 h-3 shrink-0" }) : /* @__PURE__ */ a(Vl, { className: "w-3 h-3 text-[var(--faint-foreground)] shrink-0" })
                                    }
                                  ),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": "删除积木",
                                      disabled: X.blocks.length <= 1,
                                      onClick: () => we(Z),
                                      className: "rounded p-1 text-[var(--faint-foreground)] hover:bg-[var(--destructive-bg)] hover:text-[var(--destructive)] disabled:opacity-30 whitespace-nowrap shrink-0",
                                      children: /* @__PURE__ */ a(Yo, { className: "w-3 h-3 shrink-0" })
                                    }
                                  )
                                ] })
                              ] }),
                              R.type === "headline" && /* @__PURE__ */ a(
                                "input",
                                {
                                  type: "text",
                                  value: R.text,
                                  onChange: (oe) => P(
                                    Z,
                                    (ce) => ce.type === "headline" ? { ...ce, text: oe.target.value } : ce
                                  ),
                                  className: "w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                }
                              ),
                              R.type === "callout" && /* @__PURE__ */ a(
                                "textarea",
                                {
                                  rows: 2,
                                  value: R.text,
                                  onChange: (oe) => P(
                                    Z,
                                    (ce) => ce.type === "callout" ? { ...ce, text: oe.target.value } : ce
                                  ),
                                  className: "w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                }
                              ),
                              R.type === "paragraph" && /* @__PURE__ */ a(
                                "textarea",
                                {
                                  rows: 2,
                                  value: R.text,
                                  onChange: (oe) => P(
                                    Z,
                                    (ce) => ce.type === "paragraph" ? { ...ce, text: oe.target.value } : ce
                                  ),
                                  className: "w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                }
                              ),
                              R.type === "kv_table" && /* @__PURE__ */ a("div", { className: "space-y-1", children: R.rows.map((oe, ce) => /* @__PURE__ */ s("div", { className: "grid grid-cols-[120px_1fr] gap-1.5", children: [
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: oe.key,
                                    onChange: (Ke) => P(Z, ($e) => {
                                      if ($e.type !== "kv_table") return $e;
                                      const Ze = $e.rows.map(
                                        (Ye, Tt) => Tt === ce ? { ...Ye, key: Ke.target.value } : Ye
                                      );
                                      return { ...$e, rows: Ze };
                                    }),
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-[11px] text-[var(--foreground)]"
                                  }
                                ),
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: oe.value,
                                    onChange: (Ke) => P(Z, ($e) => {
                                      if ($e.type !== "kv_table") return $e;
                                      const Ze = $e.rows.map(
                                        (Ye, Tt) => Tt === ce ? { ...Ye, value: Ke.target.value } : Ye
                                      );
                                      return { ...$e, rows: Ze };
                                    }),
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-[11px] text-[var(--foreground)]"
                                  }
                                )
                              ] }, ce)) }),
                              R.type === "numbered_section" && /* @__PURE__ */ a(
                                "textarea",
                                {
                                  rows: 2,
                                  value: R.items.join(`
`),
                                  onChange: (oe) => P(
                                    Z,
                                    (ce) => ce.type === "numbered_section" ? {
                                      ...ce,
                                      items: oe.target.value.split(`
`).map((Ke) => Ke.trim()).filter(Boolean)
                                    } : ce
                                  ),
                                  className: "w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                }
                              ),
                              R.type === "cta_button" && /* @__PURE__ */ s("div", { className: "grid grid-cols-2 gap-1.5", children: [
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: R.label,
                                    onChange: (oe) => P(
                                      Z,
                                      (ce) => ce.type === "cta_button" ? { ...ce, label: oe.target.value } : ce
                                    ),
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                  }
                                ),
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "url",
                                    value: R.url,
                                    onChange: (oe) => P(
                                      Z,
                                      (ce) => ce.type === "cta_button" ? { ...ce, url: oe.target.value } : ce
                                    ),
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                  }
                                )
                              ] }),
                              R.type === "bot_card_footer" && /* @__PURE__ */ s("div", { className: "grid grid-cols-2 gap-1.5", children: [
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: R.botName || "",
                                    onChange: (oe) => P(
                                      Z,
                                      (ce) => ce.type === "bot_card_footer" ? { ...ce, botName: oe.target.value } : ce
                                    ),
                                    placeholder: "落款名",
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                  }
                                ),
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: R.mailbox || "",
                                    onChange: (oe) => P(
                                      Z,
                                      (ce) => ce.type === "bot_card_footer" ? { ...ce, mailbox: oe.target.value } : ce
                                    ),
                                    placeholder: "落款邮箱",
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                  }
                                )
                              ] })
                            ]
                          },
                          R.id
                        )) }),
                        /* @__PURE__ */ s("div", { className: "flex items-center gap-2 pt-1", children: [
                          /* @__PURE__ */ a(
                            "select",
                            {
                              "aria-label": "新增积木类型",
                              value: Pe,
                              onChange: (R) => et(R.target.value),
                              className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs text-[var(--foreground)]",
                              children: Object.entries(Ks).map(([R, Z]) => /* @__PURE__ */ a("option", { value: R, children: Z }, R))
                            }
                          ),
                          /* @__PURE__ */ s(
                            "button",
                            {
                              type: "button",
                              onClick: We,
                              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                              children: [
                                /* @__PURE__ */ a(Gn, { className: "w-3 h-3 shrink-0" }),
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
                            onChange: (R) => ke(R.target.checked),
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
                            disabled: k,
                            onClick: () => void ot(),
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
                              onClick: () => Qe("desktop"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${De === "desktop" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(zh, { className: "w-3.5 h-3.5 shrink-0" })
                            }
                          ),
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "手机端预览",
                              onClick: () => Qe("mobile"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${De === "mobile" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(fv, { className: "w-3.5 h-3.5 shrink-0" })
                            }
                          ),
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "浅色预览",
                              onClick: () => fe("light"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${$ === "light" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(vv, { className: "w-3.5 h-3.5 shrink-0" })
                            }
                          ),
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "深色预览",
                              onClick: () => fe("dark"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${$ === "dark" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(Uh, { className: "w-3.5 h-3.5 shrink-0" })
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
                          srcDoc: Ge,
                          className: `flex-1 min-h-[360px] h-full rounded-[10px] border border-[var(--border)] bg-white shadow-sm transition-all ${De === "mobile" ? "max-w-[340px]" : "w-full"}`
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
const Rv = ["top", "right", "bottom", "left"], Wr = Math.min, _r = Math.max, Ra = Math.round, ua = Math.floor, Sr = (t) => ({
  x: t,
  y: t
}), Ov = {
  left: "right",
  right: "left",
  bottom: "top",
  top: "bottom"
};
function Jl(t, e, r) {
  return _r(t, Wr(e, r));
}
function Ir(t, e) {
  return typeof t == "function" ? t(e) : t;
}
function qr(t) {
  return t.split("-")[0];
}
function In(t) {
  return t.split("-")[1];
}
function Ai(t) {
  return t === "x" ? "y" : "x";
}
function Ii(t) {
  return t === "y" ? "height" : "width";
}
function ur(t) {
  const e = t[0];
  return e === "t" || e === "b" ? "y" : "x";
}
function Pi(t) {
  return Ai(ur(t));
}
function $v(t, e, r) {
  r === void 0 && (r = !1);
  const n = In(t), o = Pi(t), i = Ii(o);
  let d = o === "x" ? n === (r ? "end" : "start") ? "right" : "left" : n === "start" ? "bottom" : "top";
  return e.reference[i] > e.floating[i] && (d = Oa(d)), [d, Oa(d)];
}
function Mv(t) {
  const e = Oa(t);
  return [Jo(t), e, Jo(e)];
}
function Jo(t) {
  return t.includes("start") ? t.replace("start", "end") : t.replace("end", "start");
}
const Js = ["left", "right"], Qs = ["right", "left"], Dv = ["top", "bottom"], jv = ["bottom", "top"];
function Bv(t, e, r) {
  switch (t) {
    case "top":
    case "bottom":
      return r ? e ? Qs : Js : e ? Js : Qs;
    case "left":
    case "right":
      return e ? Dv : jv;
    default:
      return [];
  }
}
function Lv(t, e, r, n) {
  const o = In(t);
  let i = Bv(qr(t), r === "start", n);
  return o && (i = i.map((d) => d + "-" + o), e && (i = i.concat(i.map(Jo)))), i;
}
function Oa(t) {
  const e = qr(t);
  return Ov[e] + t.slice(e.length);
}
function zv(t) {
  var e, r, n, o;
  return {
    top: (e = t.top) != null ? e : 0,
    right: (r = t.right) != null ? r : 0,
    bottom: (n = t.bottom) != null ? n : 0,
    left: (o = t.left) != null ? o : 0
  };
}
function Ql(t) {
  return typeof t != "number" ? zv(t) : {
    top: t,
    right: t,
    bottom: t,
    left: t
  };
}
function $a(t) {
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
function ed(t, e, r) {
  let {
    reference: n,
    floating: o
  } = t;
  const i = ur(e), d = Pi(e), c = Ii(d), f = qr(e), u = i === "y", h = n.x + n.width / 2 - o.width / 2, v = n.y + n.height / 2 - o.height / 2, m = n[c] / 2 - o[c] / 2;
  let k;
  switch (f) {
    case "top":
      k = {
        x: h,
        y: n.y - o.height
      };
      break;
    case "bottom":
      k = {
        x: h,
        y: n.y + n.height
      };
      break;
    case "right":
      k = {
        x: n.x + n.width,
        y: v
      };
      break;
    case "left":
      k = {
        x: n.x - o.width,
        y: v
      };
      break;
    default:
      k = {
        x: n.x,
        y: n.y
      };
  }
  const p = In(e);
  return p && (k[d] += m * (p === "end" ? 1 : -1) * (r && u ? -1 : 1)), k;
}
async function Fv(t, e) {
  var r;
  e === void 0 && (e = {});
  const {
    x: n,
    y: o,
    platform: i,
    rects: d,
    elements: c,
    strategy: f
  } = t, {
    boundary: u = "clippingAncestors",
    rootBoundary: h = "viewport",
    elementContext: v = "floating",
    altBoundary: m = !1,
    padding: k = 0
  } = Ir(e, t), p = Ql(k), _ = c[m ? v === "floating" ? "reference" : "floating" : v], S = $a(await i.getClippingRect({
    element: (r = await (i.isElement == null ? void 0 : i.isElement(_))) == null || r ? _ : _.contextElement || await (i.getDocumentElement == null ? void 0 : i.getDocumentElement(c.floating)),
    boundary: u,
    rootBoundary: h,
    strategy: f
  })), M = v === "floating" ? {
    x: n,
    y: o,
    width: d.floating.width,
    height: d.floating.height
  } : d.reference, j = await (i.getOffsetParent == null ? void 0 : i.getOffsetParent(c.floating)), L = await (i.isElement == null ? void 0 : i.isElement(j)) && await (i.getScale == null ? void 0 : i.getScale(j)) || {
    x: 1,
    y: 1
  }, C = $a(i.convertOffsetParentRelativeRectToViewportRelativeRect ? await i.convertOffsetParentRelativeRectToViewportRelativeRect({
    elements: c,
    rect: M,
    offsetParent: j,
    strategy: f
  }) : M);
  return {
    top: (S.top - C.top + p.top) / L.y,
    bottom: (C.bottom - S.bottom + p.bottom) / L.y,
    left: (S.left - C.left + p.left) / L.x,
    right: (C.right - S.right + p.right) / L.x
  };
}
const Uv = 50, Hv = async (t, e, r) => {
  const {
    placement: n = "bottom",
    strategy: o = "absolute",
    middleware: i = [],
    platform: d
  } = r, c = d.detectOverflow ? d : {
    ...d,
    detectOverflow: Fv
  }, f = await (d.isRTL == null ? void 0 : d.isRTL(e));
  let u = await d.getElementRects({
    reference: t,
    floating: e,
    strategy: o
  }), {
    x: h,
    y: v
  } = ed(u, n, f), m = n, k = 0;
  const p = {};
  for (let g = 0; g < i.length; g++) {
    const _ = i[g];
    if (!_)
      continue;
    const {
      name: S,
      fn: M
    } = _, {
      x: j,
      y: L,
      data: C,
      reset: A
    } = await M({
      x: h,
      y: v,
      initialPlacement: n,
      placement: m,
      strategy: o,
      middlewareData: p,
      rects: u,
      platform: c,
      elements: {
        reference: t,
        floating: e
      }
    });
    h = j ?? h, v = L ?? v, p[S] = {
      ...p[S],
      ...C
    }, A && k < Uv && (k++, typeof A == "object" && (A.placement && (m = A.placement), A.rects && (u = A.rects === !0 ? await d.getElementRects({
      reference: t,
      floating: e,
      strategy: o
    }) : A.rects), {
      x: h,
      y: v
    } = ed(u, m, f)), g = -1);
  }
  return {
    x: h,
    y: v,
    placement: m,
    strategy: o,
    middlewareData: p
  };
}, Vv = (t) => ({
  name: "arrow",
  options: t,
  async fn(e) {
    const {
      x: r,
      y: n,
      placement: o,
      rects: i,
      platform: d,
      elements: c,
      middlewareData: f
    } = e, {
      element: u,
      padding: h = 0
    } = Ir(t, e) || {};
    if (u == null)
      return {};
    const v = Ql(h), m = {
      x: r,
      y: n
    }, k = Pi(o), p = Ii(k), g = await d.getDimensions(u), _ = k === "y", S = _ ? "top" : "left", M = _ ? "bottom" : "right", j = _ ? "clientHeight" : "clientWidth", L = i.reference[p] + i.reference[k] - m[k] - i.floating[p], C = m[k] - i.reference[k], A = await (d.getOffsetParent == null ? void 0 : d.getOffsetParent(u));
    let T = A ? A[j] : 0;
    (!T || !await (d.isElement == null ? void 0 : d.isElement(A))) && (T = c.floating[j] || i.floating[p]);
    const D = L / 2 - C / 2, J = T / 2 - g[p] / 2 - 1, ie = Wr(v[S], J), be = Wr(v[M], J), B = T - g[p] - be, ke = T / 2 - g[p] / 2 + D, X = Jl(ie, ke, B), G = !f.arrow && In(o) != null && ke !== X && i.reference[p] / 2 - (ke < ie ? ie : be) - g[p] / 2 < 0, ge = G ? ke < ie ? ke - ie : ke - B : 0;
    return {
      [k]: m[k] + ge,
      data: {
        [k]: X,
        centerOffset: ke - X - ge,
        ...G && {
          alignmentOffset: ge
        }
      },
      reset: G
    };
  }
}), Wv = function(t) {
  return t === void 0 && (t = {}), {
    name: "flip",
    options: t,
    async fn(e) {
      var r, n;
      const {
        placement: o,
        middlewareData: i,
        rects: d,
        initialPlacement: c,
        platform: f,
        elements: u
      } = e, {
        mainAxis: h = !0,
        crossAxis: v = !0,
        fallbackPlacements: m,
        fallbackStrategy: k = "bestFit",
        fallbackAxisSideDirection: p = "none",
        flipAlignment: g = !0,
        ..._
      } = Ir(t, e);
      if ((r = i.arrow) != null && r.alignmentOffset)
        return {};
      const S = qr(o), M = ur(c), j = qr(c) === c, L = await (f.isRTL == null ? void 0 : f.isRTL(u.floating)), C = m || (j || !g ? [Oa(c)] : Mv(c)), A = p !== "none";
      !m && A && C.push(...Lv(c, g, p, L));
      const T = [c, ...C], D = await f.detectOverflow(e, _), J = [];
      let ie = ((n = i.flip) == null ? void 0 : n.overflows) || [];
      if (h && J.push(D[S]), v) {
        const X = $v(o, d, L);
        J.push(D[X[0]], D[X[1]]);
      }
      if (ie = [...ie, {
        placement: o,
        overflows: J
      }], !J.every((X) => X <= 0)) {
        var be, B;
        const X = (((be = i.flip) == null ? void 0 : be.index) || 0) + 1, G = T[X];
        if (G && (!(v === "alignment" ? M !== ur(G) : !1) || // We leave the current main axis only if every placement on that axis
        // overflows the main axis.
        ie.every((ee) => ur(ee.placement) === M ? ee.overflows[0] > 0 : !0)))
          return {
            data: {
              index: X,
              overflows: ie
            },
            reset: {
              placement: G
            }
          };
        let ge = (B = ie.filter((xe) => xe.overflows[0] <= 0).sort((xe, ee) => xe.overflows[1] - ee.overflows[1])[0]) == null ? void 0 : B.placement;
        if (!ge)
          switch (k) {
            case "bestFit": {
              var ke;
              const xe = (ke = ie.filter((ee) => {
                if (A) {
                  const Se = ur(ee.placement);
                  return Se === M || // Create a bias to the `y` side axis due to horizontal
                  // reading directions favoring greater width.
                  Se === "y";
                }
                return !0;
              }).map((ee) => [ee.placement, ee.overflows.filter((Se) => Se > 0).reduce((Se, ue) => Se + ue, 0)]).sort((ee, Se) => ee[1] - Se[1])[0]) == null ? void 0 : ke[0];
              xe && (ge = xe);
              break;
            }
            case "initialPlacement":
              ge = c;
              break;
          }
        if (o !== ge)
          return {
            reset: {
              placement: ge
            }
          };
      }
      return {};
    }
  };
};
function td(t, e) {
  return {
    top: t.top - e.height,
    right: t.right - e.width,
    bottom: t.bottom - e.height,
    left: t.left - e.width
  };
}
function rd(t) {
  return Rv.some((e) => t[e] >= 0);
}
const qv = function(t) {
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
      } = Ir(t, e);
      switch (o) {
        case "referenceHidden": {
          const d = await n.detectOverflow(e, {
            ...i,
            elementContext: "reference"
          }), c = td(d, r.reference);
          return {
            data: {
              referenceHiddenOffsets: c,
              referenceHidden: rd(c)
            }
          };
        }
        case "escaped": {
          const d = await n.detectOverflow(e, {
            ...i,
            altBoundary: !0
          }), c = td(d, r.floating);
          return {
            data: {
              escapedOffsets: c,
              escaped: rd(c)
            }
          };
        }
        default:
          return {};
      }
    }
  };
}, ec = /* @__PURE__ */ new Set(["left", "top"]);
async function Zv(t, e) {
  const {
    placement: r,
    platform: n,
    elements: o
  } = t, i = await (n.isRTL == null ? void 0 : n.isRTL(o.floating)), d = qr(r), c = In(r), f = ur(r) === "y", u = ec.has(d) ? -1 : 1, h = i && f ? -1 : 1, v = Ir(e, t);
  let {
    mainAxis: m,
    crossAxis: k,
    alignmentAxis: p
  } = typeof v == "number" ? {
    mainAxis: v,
    crossAxis: 0,
    alignmentAxis: null
  } : {
    mainAxis: v.mainAxis || 0,
    crossAxis: v.crossAxis || 0,
    alignmentAxis: v.alignmentAxis
  };
  return c && typeof p == "number" && (k = c === "end" ? p * -1 : p), f ? {
    x: k * h,
    y: m * u
  } : {
    x: m * u,
    y: k * h
  };
}
const Gv = function(t) {
  return t === void 0 && (t = 0), {
    name: "offset",
    options: t,
    async fn(e) {
      var r, n;
      const {
        x: o,
        y: i,
        placement: d,
        middlewareData: c
      } = e, f = await Zv(e, t);
      return d === ((r = c.offset) == null ? void 0 : r.placement) && (n = c.arrow) != null && n.alignmentOffset ? {} : {
        x: o + f.x,
        y: i + f.y,
        data: {
          ...f,
          placement: d
        }
      };
    }
  };
}, Xv = function(t) {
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
        crossAxis: c = !1,
        limiter: f = {
          fn: (M) => {
            let {
              x: j,
              y: L
            } = M;
            return {
              x: j,
              y: L
            };
          }
        },
        ...u
      } = Ir(t, e), h = {
        x: r,
        y: n
      }, v = await i.detectOverflow(e, u), m = ur(o), k = Ai(m);
      let p = h[k], g = h[m];
      const _ = (M, j) => Jl(j + v[M === "y" ? "top" : "left"], j, j - v[M === "y" ? "bottom" : "right"]);
      d && (p = _(k, p)), c && (g = _(m, g));
      const S = f.fn({
        ...e,
        [k]: p,
        [m]: g
      });
      return {
        ...S,
        data: {
          x: S.x - r,
          y: S.y - n,
          enabled: {
            [k]: d,
            [m]: c
          }
        }
      };
    }
  };
}, Kv = function(t) {
  return t === void 0 && (t = {}), {
    options: t,
    fn(e) {
      var r, n;
      const {
        x: o,
        y: i,
        placement: d,
        rects: c,
        middlewareData: f
      } = e, {
        offset: u = 0,
        mainAxis: h = !0,
        crossAxis: v = !0
      } = Ir(t, e), m = {
        x: o,
        y: i
      }, k = ur(d), p = Ai(k);
      let g = m[p], _ = m[k];
      const S = Ir(u, e), M = typeof S == "number" ? {
        mainAxis: S,
        crossAxis: 0
      } : {
        mainAxis: (r = S.mainAxis) != null ? r : 0,
        crossAxis: (n = S.crossAxis) != null ? n : 0
      };
      if (h) {
        const C = p === "y" ? "height" : "width", A = c.reference[p] - c.floating[C] + M.mainAxis, T = c.reference[p] + c.reference[C] - M.mainAxis;
        g < A ? g = A : g > T && (g = T);
      }
      if (v) {
        var j, L;
        const C = p === "y" ? "width" : "height", A = ec.has(qr(d)), T = c.reference[k] - c.floating[C] + (A && ((j = f.offset) == null ? void 0 : j[k]) || 0) + (A ? 0 : M.crossAxis), D = c.reference[k] + c.reference[C] + (A ? 0 : ((L = f.offset) == null ? void 0 : L[k]) || 0) - (A ? M.crossAxis : 0);
        _ < T ? _ = T : _ > D && (_ = D);
      }
      return {
        [p]: g,
        [k]: _
      };
    }
  };
}, Yv = function(t) {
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
        ...c
      } = Ir(t, e), f = await o.detectOverflow(e, c), u = qr(r), h = In(r), v = ur(r) === "y", {
        width: m,
        height: k
      } = n.floating;
      let p, g;
      u === "top" || u === "bottom" ? (p = u, g = h === (await (o.isRTL == null ? void 0 : o.isRTL(i.floating)) ? "start" : "end") ? "left" : "right") : (g = u, p = h === "end" ? "top" : "bottom");
      const _ = k - f.top - f.bottom, S = m - f.left - f.right, M = Wr(k - f[p], _), j = Wr(m - f[g], S), L = e.middlewareData.shift, C = !L;
      let A = M, T = j;
      L != null && L.enabled.x && (T = S), L != null && L.enabled.y && (A = _), C && !h && (v ? T = m - 2 * _r(f.left, f.right) : A = k - 2 * _r(f.top, f.bottom)), await d({
        ...e,
        availableWidth: T,
        availableHeight: A
      });
      const D = await o.getDimensions(i.floating);
      return m !== D.width || k !== D.height ? {
        reset: {
          rects: !0
        }
      } : {};
    }
  };
};
function Ka() {
  return typeof window < "u";
}
function Pn(t) {
  return tc(t) ? (t.nodeName || "").toLowerCase() : "#document";
}
function jt(t) {
  var e;
  return (t == null || (e = t.ownerDocument) == null ? void 0 : e.defaultView) || window;
}
function Or(t) {
  var e;
  return (e = (tc(t) ? t.ownerDocument : t.document) || window.document) == null ? void 0 : e.documentElement;
}
function tc(t) {
  return Ka() ? t instanceof Node || t instanceof jt(t).Node : !1;
}
function pr(t) {
  return Ka() ? t instanceof Element || t instanceof jt(t).Element : !1;
}
function Zr(t) {
  return Ka() ? t instanceof HTMLElement || t instanceof jt(t).HTMLElement : !1;
}
function nd(t) {
  return !Ka() || typeof ShadowRoot > "u" ? !1 : t instanceof ShadowRoot || t instanceof jt(t).ShadowRoot;
}
function Ya(t) {
  const {
    overflow: e,
    overflowX: r,
    overflowY: n,
    display: o
  } = hr(t);
  return /auto|scroll|overlay|hidden|clip/.test(e + n + r) && o !== "inline" && o !== "contents";
}
function Jv(t) {
  return /^(table|td|th)$/.test(Pn(t));
}
function Ja(t) {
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
const Qv = /transform|translate|scale|rotate|perspective|filter/, eb = /paint|layout|strict|content/, Qr = (t) => !!t && t !== "none";
let bo;
function Ri(t) {
  const e = pr(t) ? hr(t) : t;
  return Qr(e.transform) || Qr(e.translate) || Qr(e.scale) || Qr(e.rotate) || Qr(e.perspective) || !Oi() && (Qr(e.backdropFilter) || Qr(e.filter)) || Qv.test(e.willChange || "") || eb.test(e.contain || "");
}
function tb(t) {
  let e = ln(t);
  for (; Zr(e) && !Kn(e); ) {
    if (Ri(e))
      return e;
    if (Ja(e))
      return null;
    e = ln(e);
  }
  return null;
}
function Oi() {
  return bo == null && (bo = typeof CSS < "u" && CSS.supports && CSS.supports("-webkit-backdrop-filter", "none")), bo;
}
function Kn(t) {
  return /^(html|body|#document)$/.test(Pn(t));
}
function hr(t) {
  return jt(t).getComputedStyle(t);
}
function Qa(t) {
  return pr(t) ? {
    scrollLeft: t.scrollLeft,
    scrollTop: t.scrollTop
  } : {
    scrollLeft: t.scrollX,
    scrollTop: t.scrollY
  };
}
function ln(t) {
  if (Pn(t) === "html")
    return t;
  const e = (
    // Step into the shadow DOM of the parent of a slotted node.
    t.assignedSlot || // DOM Element detected.
    t.parentNode || // ShadowRoot detected.
    nd(t) && t.host || // Fallback.
    Or(t)
  );
  return nd(e) ? e.host : e;
}
function rc(t) {
  const e = ln(t);
  return Kn(e) ? (t.ownerDocument || t).body : Zr(e) && Ya(e) ? e : rc(e);
}
function Yn(t, e, r) {
  var n;
  e === void 0 && (e = []), r === void 0 && (r = !0);
  const o = rc(t), i = o === ((n = t.ownerDocument) == null ? void 0 : n.body), d = jt(o);
  if (i) {
    const c = Qo(d);
    return e.concat(d, d.visualViewport || [], Ya(o) ? o : [], c && r ? Yn(c) : []);
  } else
    return e.concat(o, Yn(o, [], r));
}
function Qo(t) {
  return t.parent && Object.getPrototypeOf(t.parent) ? t.frameElement : null;
}
function nc(t) {
  const e = hr(t);
  let r = parseFloat(e.width) || 0, n = parseFloat(e.height) || 0;
  const o = Zr(t), i = o ? t.offsetWidth : r, d = o ? t.offsetHeight : n, c = Ra(r) !== i || Ra(n) !== d;
  return c && (r = i, n = d), {
    width: r,
    height: n,
    $: c
  };
}
function $i(t) {
  return pr(t) ? t : t.contextElement;
}
function Nn(t) {
  const e = $i(t);
  if (!Zr(e))
    return Sr(1);
  const r = e.getBoundingClientRect(), {
    width: n,
    height: o,
    $: i
  } = nc(e);
  let d = (i ? Ra(r.width) : r.width) / n, c = (i ? Ra(r.height) : r.height) / o;
  return (!d || !Number.isFinite(d)) && (d = 1), (!c || !Number.isFinite(c)) && (c = 1), {
    x: d,
    y: c
  };
}
const rb = /* @__PURE__ */ Sr(0);
function ac(t) {
  const e = jt(t);
  return !Oi() || !e.visualViewport ? rb : {
    x: e.visualViewport.offsetLeft,
    y: e.visualViewport.offsetTop
  };
}
function nb(t, e, r) {
  return e === void 0 && (e = !1), !!r && e && r === jt(t);
}
function cn(t, e, r, n) {
  e === void 0 && (e = !1), r === void 0 && (r = !1);
  const o = t.getBoundingClientRect(), i = $i(t);
  let d = Sr(1);
  e && (n ? pr(n) && (d = Nn(n)) : d = Nn(t));
  const c = nb(i, r, n) ? ac(i) : Sr(0);
  let f = (o.left + c.x) / d.x, u = (o.top + c.y) / d.y, h = o.width / d.x, v = o.height / d.y;
  if (i && n) {
    const m = jt(i), k = pr(n) ? jt(n) : n;
    let p = m, g = Qo(p);
    for (; g && k !== p; ) {
      const _ = Nn(g), S = g.getBoundingClientRect(), M = hr(g), j = S.left + (g.clientLeft + parseFloat(M.paddingLeft)) * _.x, L = S.top + (g.clientTop + parseFloat(M.paddingTop)) * _.y;
      f *= _.x, u *= _.y, h *= _.x, v *= _.y, f += j, u += L, p = jt(g), g = Qo(p);
    }
  }
  return $a({
    width: h,
    height: v,
    x: f,
    y: u
  });
}
function eo(t, e) {
  const r = Qa(t).scrollLeft;
  return e ? e.left + r : cn(Or(t)).left + r;
}
function oc(t, e) {
  const r = t.getBoundingClientRect(), n = r.left + e.scrollLeft - eo(t, r), o = r.top + e.scrollTop;
  return {
    x: n,
    y: o
  };
}
function ab(t) {
  let {
    elements: e,
    rect: r,
    offsetParent: n,
    strategy: o
  } = t;
  const i = o === "fixed", d = Or(n), c = e ? Ja(e.floating) : !1;
  if (n === d || c && i)
    return r;
  let f = {
    scrollLeft: 0,
    scrollTop: 0
  }, u = Sr(1);
  const h = Sr(0), v = Zr(n);
  if ((v || !i) && ((Pn(n) !== "body" || Ya(d)) && (f = Qa(n)), v)) {
    const k = cn(n);
    u = Nn(n), h.x = k.x + n.clientLeft, h.y = k.y + n.clientTop;
  }
  const m = d && !v && !i ? oc(d, f) : Sr(0);
  return {
    width: r.width * u.x,
    height: r.height * u.y,
    x: r.x * u.x - f.scrollLeft * u.x + h.x + m.x,
    y: r.y * u.y - f.scrollTop * u.y + h.y + m.y
  };
}
function ob(t) {
  return t.getClientRects ? Array.from(t.getClientRects()) : [];
}
function ib(t) {
  const e = Qa(t), r = t.ownerDocument.body, n = _r(t.scrollWidth, t.clientWidth, r.scrollWidth, r.clientWidth), o = _r(t.scrollHeight, t.clientHeight, r.scrollHeight, r.clientHeight);
  let i = -e.scrollLeft + eo(t);
  const d = -e.scrollTop;
  return hr(r).direction === "rtl" && (i += _r(t.clientWidth, r.clientWidth) - n), {
    width: n,
    height: o,
    x: i,
    y: d
  };
}
const sb = 25;
function db(t, e, r) {
  r === void 0 && (r = "viewport");
  const n = r === "layoutViewport", o = jt(t), i = Or(t), d = o.visualViewport;
  let c = i.clientWidth, f = i.clientHeight, u = 0, h = 0;
  if (d) {
    const m = !Oi() || e === "fixed";
    n ? m || (u = -d.offsetLeft, h = -d.offsetTop) : (c = d.width, f = d.height, m && (u = d.offsetLeft, h = d.offsetTop));
  }
  if (eo(i) <= 0) {
    const m = i.ownerDocument, k = m.body, p = getComputedStyle(k), g = m.compatMode === "CSS1Compat" && parseFloat(p.marginLeft) + parseFloat(p.marginRight) || 0, _ = Math.abs(i.clientWidth - k.clientWidth - g), S = getComputedStyle(i).scrollbarGutter === "stable both-edges" ? _ / 2 : _;
    S <= sb && (c -= S);
  }
  return {
    width: c,
    height: f,
    x: u,
    y: h
  };
}
function lb(t, e) {
  const r = cn(t, !0, e === "fixed"), n = r.top + t.clientTop, o = r.left + t.clientLeft, i = Nn(t), d = t.clientWidth * i.x, c = t.clientHeight * i.y, f = o * i.x, u = n * i.y;
  return {
    width: d,
    height: c,
    x: f,
    y: u
  };
}
function ad(t, e, r) {
  let n;
  if (e === "viewport" || e === "layoutViewport")
    n = db(t, r, e);
  else if (e === "document")
    n = ib(Or(t));
  else if (pr(e))
    n = lb(e, r);
  else {
    const o = ac(t);
    n = {
      x: e.x - o.x,
      y: e.y - o.y,
      width: e.width,
      height: e.height
    };
  }
  return $a(n);
}
function cb(t, e) {
  const r = e.get(t);
  if (r)
    return r;
  let n = Yn(t, [], !1).filter((c) => pr(c) && Pn(c) !== "body"), o = null;
  const i = hr(t).position === "fixed";
  let d = i ? ln(t) : t;
  for (; pr(d) && !Kn(d); ) {
    const c = hr(d), f = Ri(d), u = o ? o.position : i ? "fixed" : "";
    !f && (u === "fixed" || u === "absolute" && c.position === "static") ? n = n.filter((v) => v !== d) : o = c, d = ln(d);
  }
  return e.set(t, n), n;
}
function ub(t) {
  let {
    element: e,
    boundary: r,
    rootBoundary: n,
    strategy: o
  } = t;
  const d = [...r === "clippingAncestors" ? Ja(e) ? [] : cb(e, this._c) : [].concat(r), n], c = ad(e, d[0], o);
  let f = c.top, u = c.right, h = c.bottom, v = c.left;
  for (let m = 1; m < d.length; m++) {
    const k = ad(e, d[m], o);
    f = _r(k.top, f), u = Wr(k.right, u), h = Wr(k.bottom, h), v = _r(k.left, v);
  }
  return {
    width: u - v,
    height: h - f,
    x: v,
    y: f
  };
}
function fb(t) {
  const {
    width: e,
    height: r
  } = nc(t);
  return {
    width: e,
    height: r
  };
}
function mb(t, e, r) {
  const n = Zr(e), o = Or(e), i = r === "fixed", d = cn(t, !0, i, e);
  let c = {
    scrollLeft: 0,
    scrollTop: 0
  };
  const f = Sr(0);
  if ((n || !i) && ((Pn(e) !== "body" || Ya(o)) && (c = Qa(e)), n)) {
    const m = cn(e, !0, i, e);
    f.x = m.x + e.clientLeft, f.y = m.y + e.clientTop;
  }
  !n && o && (f.x = eo(o));
  const u = o && !n && !i ? oc(o, c) : Sr(0), h = d.left + c.scrollLeft - f.x - u.x, v = d.top + c.scrollTop - f.y - u.y;
  return {
    x: h,
    y: v,
    width: d.width,
    height: d.height
  };
}
function go(t) {
  return hr(t).position === "static";
}
function od(t, e) {
  if (!Zr(t) || hr(t).position === "fixed")
    return null;
  if (e)
    return e(t);
  let r = t.offsetParent;
  return Or(t) === r && (r = r.ownerDocument.body), r;
}
function ic(t, e) {
  const r = jt(t);
  if (Ja(t))
    return r;
  if (!Zr(t)) {
    let o = ln(t);
    for (; o && !Kn(o); ) {
      if (pr(o) && !go(o))
        return o;
      o = ln(o);
    }
    return r;
  }
  let n = od(t, e);
  for (; n && Jv(n) && go(n); )
    n = od(n, e);
  return n && Kn(n) && go(n) && !Ri(n) ? r : n || tb(t) || r;
}
const pb = async function(t) {
  const e = this.getOffsetParent || ic, r = this.getDimensions, n = await r(t.floating);
  return {
    reference: mb(t.reference, await e(t.floating), t.strategy),
    floating: {
      x: 0,
      y: 0,
      width: n.width,
      height: n.height
    }
  };
};
function hb(t) {
  return hr(t).direction === "rtl";
}
const vb = {
  convertOffsetParentRelativeRectToViewportRelativeRect: ab,
  getDocumentElement: Or,
  getClippingRect: ub,
  getOffsetParent: ic,
  getElementRects: pb,
  getClientRects: ob,
  getDimensions: fb,
  getScale: Nn,
  isElement: pr,
  isRTL: hb
};
function sc(t, e) {
  return t.x === e.x && t.y === e.y && t.width === e.width && t.height === e.height;
}
function bb(t, e, r) {
  let n = null, o;
  const i = Or(t);
  function d() {
    var h;
    clearTimeout(o), (h = n) == null || h.disconnect(), n = null;
  }
  function c(h, v) {
    h === void 0 && (h = !1), v === void 0 && (v = 1), d();
    const m = t.getBoundingClientRect(), {
      left: k,
      top: p,
      width: g,
      height: _
    } = m;
    if (h || e(), !g || !_)
      return;
    const S = ua(p), M = ua(i.clientWidth - (k + g)), j = ua(i.clientHeight - (p + _)), L = ua(k), A = {
      rootMargin: -S + "px " + -M + "px " + -j + "px " + -L + "px",
      threshold: _r(0, Wr(1, v)) || 1
    };
    let T = !0;
    function D(J) {
      const ie = J[0].intersectionRatio;
      if (!sc(m, t.getBoundingClientRect()))
        return c();
      if (ie !== v) {
        if (!T)
          return c();
        ie ? c(!1, ie) : o = setTimeout(() => {
          c(!1, 1e-7);
        }, 1e3);
      }
      T = !1;
    }
    try {
      n = new IntersectionObserver(D, {
        ...A,
        // Handle <iframe>s
        root: i.ownerDocument
      });
    } catch {
      n = new IntersectionObserver(D, A);
    }
    n.observe(t);
  }
  const f = jt(t), u = () => c(r);
  return f.addEventListener("resize", u), c(!0), () => {
    f.removeEventListener("resize", u), d();
  };
}
function gb(t, e, r, n) {
  n === void 0 && (n = {});
  const {
    ancestorScroll: o = !0,
    ancestorResize: i = !0,
    elementResize: d = typeof ResizeObserver == "function",
    layoutShift: c = typeof IntersectionObserver == "function",
    animationFrame: f = !1
  } = n, u = $i(t), h = o || i ? [...u ? Yn(u) : [], ...e ? Yn(e) : []] : [];
  h.forEach((S) => {
    o && S.addEventListener("scroll", r), i && S.addEventListener("resize", r);
  });
  const v = u && c ? bb(u, r, i) : null;
  let m = -1, k = null;
  d && (k = new ResizeObserver((S) => {
    let [M] = S;
    M && M.target === u && k && e && (k.unobserve(e), cancelAnimationFrame(m), m = requestAnimationFrame(() => {
      var j;
      (j = k) == null || j.observe(e);
    })), r();
  }), u && !f && k.observe(u), e && k.observe(e));
  let p, g = f ? cn(t) : null;
  f && _();
  function _() {
    const S = cn(t);
    g && !sc(g, S) && r(), g = S, p = requestAnimationFrame(_);
  }
  return r(), () => {
    var S;
    h.forEach((M) => {
      o && M.removeEventListener("scroll", r), i && M.removeEventListener("resize", r);
    }), v == null || v(), (S = k) == null || S.disconnect(), k = null, f && cancelAnimationFrame(p);
  };
}
const xb = Gv, yb = Xv, wb = Wv, kb = Yv, Nb = qv, id = Vv, Cb = Kv, _b = (t, e, r) => {
  const n = /* @__PURE__ */ new Map(), o = r ?? {}, i = {
    ...vb,
    ...o.platform,
    _c: n
  };
  return Hv(t, e, {
    ...o,
    platform: i
  });
};
var Sb = typeof document < "u", Eb = function() {
}, ga = Sb ? Mc : Eb;
function Ma(t, e) {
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
        if (!Ma(t[n], e[n]))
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
      if (!(i === "_owner" && t.$$typeof) && !Ma(t[i], e[i]))
        return !1;
    }
    return !0;
  }
  return t !== t && e !== e;
}
function dc(t) {
  return typeof window > "u" ? 1 : (t.ownerDocument.defaultView || window).devicePixelRatio || 1;
}
function sd(t, e) {
  const r = dc(t);
  return Math.round(e * r) / r;
}
function xo(t) {
  const e = y.useRef(t);
  return ga(() => {
    e.current = t;
  }), e;
}
function Tb(t) {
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
    transform: c = !0,
    whileElementsMounted: f,
    open: u
  } = t, [h, v] = y.useState({
    x: 0,
    y: 0,
    strategy: r,
    placement: e,
    middlewareData: {},
    isPositioned: !1
  }), [m, k] = y.useState(n);
  Ma(m, n) || k(n);
  const [p, g] = y.useState(null), [_, S] = y.useState(null), M = y.useCallback((ee) => {
    ee !== A.current && (A.current = ee, g(ee));
  }, []), j = y.useCallback((ee) => {
    ee !== T.current && (T.current = ee, S(ee));
  }, []), L = i || p, C = d || _, A = y.useRef(null), T = y.useRef(null), D = y.useRef(h), J = f != null, ie = xo(f), be = xo(o), B = xo(u), ke = y.useCallback(() => {
    if (!A.current || !T.current)
      return;
    const ee = {
      placement: e,
      strategy: r,
      middleware: m
    };
    be.current && (ee.platform = be.current), _b(A.current, T.current, ee).then((Se) => {
      const ue = {
        ...Se,
        // The floating element's position may be recomputed while it's closed
        // but still mounted (such as when transitioning out). To ensure
        // `isPositioned` will be `false` initially on the next open, avoid
        // setting it to `true` when `open === false` (must be specified).
        isPositioned: B.current !== !1
      };
      X.current && !Ma(D.current, ue) && (D.current = ue, oi.flushSync(() => {
        v(ue);
      }));
    });
  }, [m, e, r, be, B]);
  ga(() => {
    u === !1 && D.current.isPositioned && (D.current.isPositioned = !1, v((ee) => ({
      ...ee,
      isPositioned: !1
    })));
  }, [u]);
  const X = y.useRef(!1);
  ga(() => (X.current = !0, () => {
    X.current = !1;
  }), []), ga(() => {
    if (L && (A.current = L), C && (T.current = C), L && C) {
      if (ie.current)
        return ie.current(L, C, ke);
      ke();
    }
  }, [L, C, ke, ie, J]);
  const G = y.useMemo(() => ({
    reference: A,
    floating: T,
    setReference: M,
    setFloating: j
  }), [M, j]), ge = y.useMemo(() => ({
    reference: L,
    floating: C
  }), [L, C]), xe = y.useMemo(() => {
    const ee = {
      position: r,
      left: 0,
      top: 0
    };
    if (!ge.floating)
      return ee;
    const Se = sd(ge.floating, h.x), ue = sd(ge.floating, h.y);
    return c ? {
      ...ee,
      transform: "translate(" + Se + "px, " + ue + "px)",
      ...dc(ge.floating) >= 1.5 && {
        willChange: "transform"
      }
    } : {
      position: r,
      left: Se,
      top: ue
    };
  }, [r, c, ge.floating, h.x, h.y]);
  return y.useMemo(() => ({
    ...h,
    update: ke,
    refs: G,
    elements: ge,
    floatingStyles: xe
  }), [h, ke, G, ge, xe]);
}
const Ab = (t) => {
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
      return n && e(n) ? n.current != null ? id({
        element: n.current,
        padding: o
      }).fn(r) : {} : n ? id({
        element: n,
        padding: o
      }).fn(r) : {};
    }
  };
}, Ib = (t, e) => {
  const r = xb(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, Pb = (t, e) => {
  const r = yb(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, Rb = (t, e) => ({
  fn: Cb(t).fn,
  options: [t, e]
}), Ob = (t, e) => {
  const r = wb(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, $b = (t, e) => {
  const r = kb(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, Mb = (t, e) => {
  const r = Nb(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, Db = (t, e) => {
  const r = Ab(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
};
var jb = Object.defineProperty, Bb = (t, e) => jb(t, "name", { value: e, configurable: !0 }), Lb = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ Bb(function(e, r) {
    const { children: n, width: o = 10, height: i = 5, ...d } = e;
    return /* @__PURE__ */ a(
      br.svg,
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
), zb = Object.defineProperty, Fb = (t, e) => zb(t, "name", { value: e, configurable: !0 });
function lc(t) {
  const [e, r] = y.useState(void 0);
  return Dt(() => {
    if (t) {
      r({ width: t.offsetWidth, height: t.offsetHeight });
      let n = 0;
      const o = new ResizeObserver((i) => {
        if (!Array.isArray(i) || !i.length)
          return;
        const d = i[0];
        window.cancelAnimationFrame(n), n = window.requestAnimationFrame(() => {
          let c, f;
          if ("borderBoxSize" in d) {
            const u = d.borderBoxSize, h = Array.isArray(u) ? u[0] : u;
            c = h.inlineSize, f = h.blockSize;
          } else
            c = t.offsetWidth, f = t.offsetHeight;
          r({ width: c, height: f });
        });
      });
      return o.observe(t, { box: "border-box" }), () => {
        window.cancelAnimationFrame(n), o.unobserve(t);
      };
    } else
      r(void 0);
  }, [t]), e;
}
Fb(lc, "useSize");
var Ub = Object.defineProperty, Er = (t, e) => Ub(t, "name", { value: e, configurable: !0 }), dd = {
  Partial: "partial"
}, ld = {
  Optimized: "optimized",
  Always: "always"
}, cc = "Popper", [uc, fc] = /* @__PURE__ */ Ua(cc), [Hb, mc] = uc(cc), Vb = /* @__PURE__ */ Er((t) => {
  const { __scopePopper: e, children: r } = t, [n, o] = y.useState(null), [i, d] = y.useState(void 0);
  return /* @__PURE__ */ a(
    Hb,
    {
      scope: e,
      anchor: n,
      onAnchorChange: o,
      placementState: i,
      setPlacementState: d,
      children: r
    }
  );
}, "Popper"), Wb = "PopperAnchor", qb = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ Er(function(e, r) {
    const { __scopePopper: n, virtualRef: o, ...i } = e, d = mc(Wb, n), c = y.useRef(null), f = d.onAnchorChange, u = y.useCallback(
      (g) => {
        c.current = g, g && f(g);
      },
      [f]
    ), h = er(r, u), v = y.useRef(null);
    y.useEffect(() => {
      if (!o)
        return;
      const g = v.current;
      v.current = o.current, g !== v.current && f(v.current);
    });
    const m = d.placementState && to(d.placementState), k = m == null ? void 0 : m[0], p = m == null ? void 0 : m[1];
    return o ? null : /* @__PURE__ */ a(
      br.div,
      {
        "data-radix-popper-side": k,
        "data-radix-popper-align": p,
        ...i,
        ref: h
      }
    );
  }, "PopperAnchor")
), pc = "PopperContent", [Zb, Gb] = uc(pc), Xb = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ Er(function(e, r) {
    var et, ye, qe, pt, ct, Fe, Ce;
    const {
      __scopePopper: n,
      side: o = "bottom",
      sideOffset: i = 0,
      align: d = "center",
      alignOffset: c = 0,
      arrowPadding: f = 0,
      avoidCollisions: u = !0,
      collisionBoundary: h = [],
      collisionPadding: v = 0,
      sticky: m = dd.Partial,
      hideWhenDetached: k = !1,
      updatePositionStrategy: p = ld.Optimized,
      onPlaced: g,
      ..._
    } = e, S = mc(pc, n), [M, j] = y.useState(null), L = er(r, j), [C, A] = y.useState(null), T = lc(C), D = (T == null ? void 0 : T.width) ?? 0, J = (T == null ? void 0 : T.height) ?? 0, ie = o + (d !== "center" ? "-" + d : ""), be = typeof v == "number" ? v : { top: 0, right: 0, bottom: 0, left: 0, ...v }, B = Array.isArray(h) ? h : [h], ke = B.length > 0, X = {
      padding: be,
      boundary: B.filter(hc),
      // with `strategy: 'fixed'`, this is the only way to get it to respect boundaries
      altBoundary: ke
    }, { refs: G, floatingStyles: ge, placement: xe, isPositioned: ee, middlewareData: Se } = Tb({
      // default to `fixed` strategy so users don't have to pick and we also avoid focus scroll issues
      strategy: "fixed",
      placement: ie,
      whileElementsMounted: /* @__PURE__ */ Er((...Ue) => gb(...Ue, {
        animationFrame: p === ld.Always
      }), "whileElementsMounted"),
      elements: {
        reference: S.anchor
      },
      middleware: [
        Ib({ mainAxis: i + J, alignmentAxis: c }),
        u && Pb({
          mainAxis: !0,
          crossAxis: !1,
          // Spread rather than passing `limiter: undefined`, which
          // `exactOptionalPropertyTypes` rejects for Floating UI's optional option.
          ...m === dd.Partial ? { limiter: Rb() } : {},
          ...X
        }),
        u && Ob({ ...X }),
        $b({
          ...X,
          apply: /* @__PURE__ */ Er(({ elements: Ue, rects: P, availableWidth: F, availableHeight: we }) => {
            const { width: We, height: Ge } = P.reference, ot = Ue.floating.style;
            ot.setProperty("--radix-popper-available-width", `${F}px`), ot.setProperty("--radix-popper-available-height", `${we}px`), ot.setProperty("--radix-popper-anchor-width", `${We}px`), ot.setProperty("--radix-popper-anchor-height", `${Ge}px`);
          }, "apply")
        }),
        C && Db({ element: C, padding: f }),
        Qb({ arrowWidth: D, arrowHeight: J }),
        k && // `hide` detects whether the anchor (reference) is clipped, so when
        // no explicit `collisionBoundary` is set we omit `boundary` entirely
        // and fall back to Floating UI's default clipping ancestors (e.g. a
        // scrollable menu). This lets an occluded submenu hide once its anchor
        // scrolls out of view (#3237). The collision/size middlewares
        // deliberately keep the viewport-based default to avoid clamping
        // content rendered inside transformed or overflow-clipping portal
        // containers. The key is omitted rather than set to `undefined`
        // because `exactOptionalPropertyTypes` rejects the explicit value.
        Mb(
          ke ? { strategy: "referenceHidden", ...X } : {
            strategy: "referenceHidden",
            padding: X.padding,
            altBoundary: X.altBoundary
          }
        )
      ]
    }), ue = S.setPlacementState;
    Dt(() => (ue(xe), () => {
      ue(void 0);
    }), [xe, ue]);
    const [it, Ee] = to(xe), Ie = dn(g);
    Dt(() => {
      ee && (Ie == null || Ie());
    }, [ee, Ie]);
    const De = (et = Se.arrow) == null ? void 0 : et.x, Qe = (ye = Se.arrow) == null ? void 0 : ye.y, $ = ((qe = Se.arrow) == null ? void 0 : qe.centerOffset) !== 0, [fe, Pe] = y.useState();
    return Dt(() => {
      M && Pe(window.getComputedStyle(M).zIndex);
    }, [M]), /* @__PURE__ */ a(
      "div",
      {
        ref: G.setFloating,
        "data-radix-popper-content-wrapper": "",
        style: {
          ...ge,
          transform: ee ? ge.transform : "translate(0, -200%)",
          // keep off the page when measuring
          minWidth: "max-content",
          zIndex: fe,
          "--radix-popper-transform-origin": [
            (pt = Se.transformOrigin) == null ? void 0 : pt.x,
            (ct = Se.transformOrigin) == null ? void 0 : ct.y
          ].join(" "),
          // hide the content if using the hide middleware and should be hidden
          // set visibility to hidden and disable pointer events so the UI behaves
          // as if the PopperContent isn't there at all
          ...((Fe = Se.hide) == null ? void 0 : Fe.referenceHidden) && {
            visibility: "hidden",
            pointerEvents: "none"
          }
        },
        dir: e.dir,
        children: /* @__PURE__ */ a(
          Zb,
          {
            scope: n,
            placedSide: it,
            placedAlign: Ee,
            onArrowChange: A,
            arrowX: De,
            arrowY: Qe,
            shouldHideArrow: $,
            children: /* @__PURE__ */ a(
              br.div,
              {
                "data-side": it,
                "data-align": Ee,
                ..._,
                ref: L,
                style: {
                  ..._.style,
                  // if the PopperContent hasn't been placed yet (not all
                  // measurements done) we prevent animations so that users'
                  // animations don't kick in too early from the wrong sides.
                  animation: ee ? (Ce = _.style) == null ? void 0 : Ce.animation : "none"
                }
              }
            )
          }
        )
      }
    );
  }, "PopperContent")
), Kb = "PopperArrow", Yb = {
  top: "bottom",
  right: "left",
  bottom: "top",
  left: "right"
}, Jb = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ Er(function(e, r) {
    const { __scopePopper: n, ...o } = e, i = Gb(Kb, n), d = Yb[i.placedSide];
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
            Lb,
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
function hc(t) {
  return t !== null;
}
Er(hc, "isNotNull");
var Qb = /* @__PURE__ */ Er((t) => ({
  name: "transformOrigin",
  options: t,
  fn(e) {
    var _, S, M;
    const { placement: r, rects: n, middlewareData: o } = e, d = ((_ = o.arrow) == null ? void 0 : _.centerOffset) !== 0, c = d ? 0 : t.arrowWidth, f = d ? 0 : t.arrowHeight, [u, h] = to(r), v = { start: "0%", center: "50%", end: "100%" }[h], m = (((S = o.arrow) == null ? void 0 : S.x) ?? 0) + c / 2, k = (((M = o.arrow) == null ? void 0 : M.y) ?? 0) + f / 2;
    let p = "", g = "";
    return u === "bottom" ? (p = d ? v : `${m}px`, g = `${-f}px`) : u === "top" ? (p = d ? v : `${m}px`, g = `${n.floating.height + f}px`) : u === "right" ? (p = `${-f}px`, g = d ? v : `${k}px`) : u === "left" && (p = `${n.floating.width + f}px`, g = d ? v : `${k}px`), { data: { x: p, y: g } };
  }
}), "transformOrigin");
function to(t) {
  const [e, r = "center"] = t.split("-");
  return [e, r];
}
Er(to, "getSideAndAlignFromPlacement");
var eg = Object.defineProperty, gr = (t, e) => eg(t, "name", { value: e, configurable: !0 }), Mi = "Popover", [vc, tx] = /* @__PURE__ */ Ua(Mi, [
  fc
]), ro = fc(), [tg, Rn] = vc(Mi), rg = /* @__PURE__ */ gr((t) => {
  const {
    __scopePopover: e,
    children: r,
    open: n,
    defaultOpen: o,
    onOpenChange: i,
    modal: d = !1
  } = t, c = ro(e), f = y.useRef(null), [u, h] = y.useState(!1), [v, m] = y.useState(0), [k, p] = y.useState(0), [g, _] = mi({
    prop: n,
    defaultProp: o ?? !1,
    onChange: i,
    caller: Mi
  });
  return /* @__PURE__ */ a(Vb, { ...c, children: /* @__PURE__ */ a(
    tg,
    {
      scope: e,
      contentId: wn(),
      titleId: wn(),
      descriptionId: wn(),
      titlePresent: v > 0,
      descriptionPresent: k > 0,
      setTitleCount: m,
      setDescriptionCount: p,
      triggerRef: f,
      open: g,
      onOpenChange: _,
      onOpenToggle: y.useCallback(() => _((S) => !S), [_]),
      hasCustomAnchor: u,
      onCustomAnchorAdd: y.useCallback(() => h(!0), []),
      onCustomAnchorRemove: y.useCallback(() => h(!1), []),
      modal: d,
      children: r
    }
  ) });
}, "Popover"), ng = "PopoverTrigger", ag = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ gr(function(e, r) {
    const { __scopePopover: n, ...o } = e, i = Rn(ng, n), d = ro(n), c = er(r, i.triggerRef), f = /* @__PURE__ */ a(
      br.button,
      {
        type: "button",
        "aria-haspopup": "dialog",
        "aria-expanded": i.open,
        "aria-controls": i.open ? i.contentId : void 0,
        "data-state": Di(i.open),
        ...o,
        ref: c,
        onClick: Vt(e.onClick, i.onOpenToggle)
      }
    );
    return i.hasCustomAnchor ? f : /* @__PURE__ */ a(qb, { asChild: !0, ...d, children: f });
  }, "PopoverTrigger")
), bc = "PopoverPortal", [og, ig] = vc(bc, {
  forceMount: void 0
}), sg = /* @__PURE__ */ gr((t) => {
  const { __scopePopover: e, forceMount: r, children: n, container: o } = t, i = Rn(bc, e);
  return /* @__PURE__ */ a(og, { scope: e, forceMount: r, children: /* @__PURE__ */ a(ra, { present: r || i.open, children: /* @__PURE__ */ a(Nl, { asChild: !0, container: o, children: n }) }) });
}, "PopoverPortal"), Jn = "PopoverContent", dg = /* @__PURE__ */ y.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ gr(function(e, r) {
    const n = ig(Jn, e.__scopePopover), { forceMount: o = n.forceMount, ...i } = e, d = Rn(Jn, e.__scopePopover);
    return /* @__PURE__ */ a(ra, { present: o || d.open, children: d.modal ? /* @__PURE__ */ a(cg, { ...i, ref: r }) : /* @__PURE__ */ a(ug, { ...i, ref: r }) });
  }, "PopoverContent")
), lg = /* @__PURE__ */ Ha("PopoverContent.RemoveScroll"), cg = /* @__PURE__ */ y.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ gr(function(e, r) {
    const n = Rn(Jn, e.__scopePopover), o = y.useRef(null), i = er(r, o), d = y.useRef(!1), { nodes: c, registry: f } = bi();
    return y.useEffect(() => {
      const u = o.current;
      if (u) {
        const h = u.ownerDocument;
        return qa(/* @__PURE__ */ new Set([u]), h.body);
      }
    }, []), /* @__PURE__ */ a(
      yi,
      {
        as: lg,
        allowPinchZoom: !0,
        shards: y.useMemo(
          () => [o, ...c.map((u) => ({ current: u }))],
          [o, c]
        ),
        children: /* @__PURE__ */ a(
          gc,
          {
            ...e,
            ref: i,
            branchNodes: c,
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
                const h = u.detail.originalEvent, v = h.button === 0 && h.ctrlKey === !0, m = h.button === 2 || v;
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
), ug = /* @__PURE__ */ y.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ gr(function(e, r) {
    const n = Rn(Jn, e.__scopePopover), o = y.useRef(!1), i = y.useRef(!1);
    return /* @__PURE__ */ a(
      gc,
      {
        ...e,
        ref: r,
        trapFocus: !1,
        disableOutsidePointerEvents: !1,
        onCloseAutoFocus: (d) => {
          var c, f;
          (c = e.onCloseAutoFocus) == null || c.call(e, d), d.defaultPrevented || (o.current || (f = n.triggerRef.current) == null || f.focus(), d.preventDefault()), o.current = !1, i.current = !1;
        },
        onInteractOutside: (d) => {
          var u, h;
          (u = e.onInteractOutside) == null || u.call(e, d), d.defaultPrevented || (o.current = !0, d.detail.originalEvent.type === "pointerdown" && (i.current = !0));
          const c = d.target;
          ((h = n.triggerRef.current) == null ? void 0 : h.contains(c)) && d.preventDefault(), d.detail.originalEvent.type === "focusin" && i.current && d.preventDefault();
        }
      }
    );
  }, "PopoverContentNonModal")
), gc = /* @__PURE__ */ y.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ gr(function(e, r) {
    const {
      __scopePopover: n,
      trapFocus: o,
      onOpenAutoFocus: i,
      onCloseAutoFocus: d,
      disableOutsidePointerEvents: c,
      onEscapeKeyDown: f,
      onPointerDownOutside: u,
      onFocusOutside: h,
      onInteractOutside: v,
      "aria-describedby": m,
      branchNodes: k,
      branchRegistry: p,
      ...g
    } = e, _ = Rn(Jn, n), S = ro(n), [M, j] = y.useState(null), L = er(r, j);
    return vl(M), Va(), /* @__PURE__ */ a(vi, { registry: p, children: /* @__PURE__ */ a(
      pl,
      {
        asChild: !0,
        loop: !0,
        trapped: o,
        branches: k,
        onMountAutoFocus: i,
        onUnmountAutoFocus: d,
        children: /* @__PURE__ */ a(
          cl,
          {
            asChild: !0,
            disableOutsidePointerEvents: c,
            onInteractOutside: v,
            onEscapeKeyDown: f,
            onPointerDownOutside: u,
            onFocusOutside: h,
            onDismiss: () => _.onOpenChange(!1),
            deferPointerDownOutside: !0,
            children: /* @__PURE__ */ a(
              Xb,
              {
                "data-state": Di(_.open),
                role: "dialog",
                id: _.contentId,
                "aria-labelledby": _.titlePresent ? _.titleId : void 0,
                "aria-describedby": _.descriptionPresent ? xc(m, _.descriptionId) : m,
                ...S,
                ...g,
                ref: L,
                style: {
                  ...g.style,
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
), fg = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ gr(function(e, r) {
    const { __scopePopover: n, ...o } = e, i = ro(n);
    return /* @__PURE__ */ a(Jb, { ...i, ...o, ref: r });
  }, "PopoverArrow")
);
function Di(t) {
  return t ? "open" : "closed";
}
gr(Di, "getState");
function xc(...t) {
  const e = /* @__PURE__ */ new Set();
  for (const r of t)
    if (typeof r == "string")
      for (const n of String(r).trim().split(/\s+/))
        n && e.add(n);
  return e.size > 0 ? Array.from(e).join(" ") : void 0;
}
gr(xc, "concatAriaDescribedby");
function mg(t) {
  switch (t) {
    case "synced":
      return {
        text: "已同步",
        cls: "bg-[var(--success-bg)] text-[var(--success-fg)] border-[var(--success-border)]",
        icon: /* @__PURE__ */ a(rn, { className: "w-3.5 h-3.5 text-[var(--success)] shrink-0" })
      };
    case "syncing":
      return {
        text: "同步中",
        cls: "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]",
        icon: /* @__PURE__ */ a(Xn, { className: "w-3.5 h-3.5 text-[var(--tone-sky)] animate-spin shrink-0" })
      };
    case "lagging":
      return {
        text: "存在滞后",
        cls: "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)]",
        icon: /* @__PURE__ */ a(Zo, { className: "w-3.5 h-3.5 text-[var(--warning)] shrink-0" })
      };
    case "stale":
      return {
        text: "较长时间未更新",
        cls: "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)]",
        icon: /* @__PURE__ */ a(Zo, { className: "w-3.5 h-3.5 text-[var(--warning)] shrink-0" })
      };
    case "error":
      return {
        text: "同步异常",
        cls: "bg-[var(--destructive-bg)] text-[var(--destructive-fg)] border-[var(--destructive-border)]",
        icon: /* @__PURE__ */ a(Sn, { className: "w-3.5 h-3.5 text-[var(--destructive)] shrink-0" })
      };
  }
}
const cd = "邮箱未开通", yo = "当前登录邮箱尚未开通企业邮局，未同步收发目录；可切换名下已开通的协作 Bot 邮箱使用，或联系管理员开通";
function pg(t) {
  return t.overallState === "error" && (t.summaryText.includes("尚未开通企业邮局") || t.directories.some((e) => e.detail.includes("尚未开通企业邮局")));
}
function hg({
  syncHealth: t,
  onRefresh: e,
  compact: r = !1,
  theme: n,
  hostTokensInherited: o = !1
}) {
  const i = t.overallState !== "synced", d = t.overallState === "error", c = pg(t), f = n ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), u = c ? cd : r ? d ? "连接异常" : i ? "同步滞后" : t.summaryText : t.summaryText, h = c ? yo : `邮箱同步状态：${t.summaryText}`, v = c ? `${cd}：${yo}` : "邮箱同步状态";
  return /* @__PURE__ */ s(rg, { children: [
    /* @__PURE__ */ a(ag, { asChild: !0, children: r && !i ? /* @__PURE__ */ s(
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
    ) : /* @__PURE__ */ s(
      "button",
      {
        type: "button",
        "data-testid": "sync-health-trigger",
        title: h,
        "aria-label": v,
        className: `inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium border ${r ? "h-7" : ""} ${c ? "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)] hover:opacity-90" : d ? "bg-[var(--destructive-bg)] text-[var(--destructive-fg)] border-[var(--destructive-border)] hover:opacity-90" : i ? "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)] hover:opacity-90" : "bg-[var(--muted)] text-[var(--muted-foreground)] border-[var(--border)] hover:bg-[var(--secondary)]"}`,
        children: [
          c ? /* @__PURE__ */ a(
            Sn,
            {
              className: "w-3.5 h-3.5 shrink-0 text-[var(--warning)]",
              "aria-hidden": "true"
            }
          ) : /* @__PURE__ */ a(
            "span",
            {
              className: "w-2 h-2 rounded-full shrink-0",
              style: {
                backgroundColor: d ? "var(--destructive)" : i ? "var(--warning)" : "var(--working-dot)"
              }
            }
          ),
          /* @__PURE__ */ a("span", { className: "whitespace-nowrap", children: u })
        ]
      }
    ) }),
    /* @__PURE__ */ a(sg, { children: /* @__PURE__ */ a(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": f,
        "data-host-tokens": o ? "inherited" : "fallback",
        children: /* @__PURE__ */ s(
          dg,
          {
            align: "end",
            sideOffset: 8,
            "data-testid": "sync-health-popover-panel",
            style: { boxShadow: "var(--shadow-popover)" },
            className: "z-50 w-80 rounded-[14px] border border-[var(--border)] bg-[var(--popover)] p-4 text-[var(--foreground)]",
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
              c ? /* @__PURE__ */ a(
                "div",
                {
                  "data-testid": "sync-health-unprovisioned-guide",
                  className: "mb-3 rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-2.5 text-[12px] leading-relaxed text-[var(--warning-fg)]",
                  children: yo
                }
              ) : i ? /* @__PURE__ */ a(
                "div",
                {
                  className: `mb-3 rounded-[10px] border p-2.5 text-[12px] leading-relaxed ${d ? "border-[var(--destructive-border)] bg-[var(--destructive-bg)] text-[var(--destructive-fg)]" : "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]"}`,
                  children: t.summaryText
                }
              ) : null,
              /* @__PURE__ */ a("div", { className: "space-y-2", children: t.directories.map((m) => {
                const k = c && m.state === "error" ? {
                  text: "未开通",
                  cls: "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)]",
                  icon: /* @__PURE__ */ a(Sn, { className: "w-3.5 h-3.5 text-[var(--warning)] shrink-0" })
                } : mg(m.state);
                return /* @__PURE__ */ s(
                  "div",
                  {
                    className: "rounded-[10px] border border-[var(--border)] bg-[var(--muted)] p-2.5",
                    children: [
                      /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
                        /* @__PURE__ */ a("span", { className: "text-xs font-semibold text-[var(--foreground)] truncate", children: m.label }),
                        /* @__PURE__ */ s(
                          "span",
                          {
                            className: `inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 ${k.cls}`,
                            children: [
                              k.icon,
                              k.text,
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
              /* @__PURE__ */ a(fg, { className: "fill-[var(--popover)]" })
            ]
          }
        )
      }
    ) })
  ] });
}
const vg = 80, ji = /[\r\n\x00-\x1F\x7F\u2028\u2029]/, bg = /^(?:local[-_]?user[-_]?|usr[-_]|user[-_]|uid[-_]|prn[-_]|acct[-_]|member[-_]|cuid[-_]|tl\d*[-_]|sso:)/i, gg = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, xg = /^[0-9a-f]{32}$/i, yc = /(?:^|[^0-9a-f])(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})(?=$|[^0-9a-f])/i, ud = /\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})\b/gi, yg = /^\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})\s*(?:[(（<]\s*([^)）>]+?)\s*[)）>])?\s*$/i, wg = /^\s*((?:local[-_]?user[-_]?|usr[-_]|user[-_]|uid[-_]|prn[-_]|acct[-_]|member[-_]|cuid[-_]|tl\d*[-_])[a-z0-9._:@-]*)\s*(?:[(（<]\s*([^)）>]+?)\s*[)）>])?\s*$/i;
function ei(t, e = vg) {
  const r = Array.from(t);
  return r.length > e ? r.slice(0, e).join("").trim() : t.trim();
}
function Ur(t, e) {
  if (typeof t != "string" || ji.test(t)) return !0;
  const r = t.trim();
  if (!r || bg.test(r) || gg.test(r) || xg.test(r) || yc.test(r)) return !0;
  const n = e == null ? void 0 : e.trim();
  return !!(n && r.toLowerCase() === n.toLowerCase() && /^[a-z0-9._:@-]+$/i.test(r) && /[\d_-]/.test(r));
}
function yn(t, e) {
  if (Ur(t, e))
    return "本人";
  const r = ei(t.trim());
  return !r || Ur(r, e) ? "本人" : r;
}
function en(t) {
  const e = (t == null ? void 0 : t.trim()) ?? "";
  if (!e || ji.test(e)) return "企业成员";
  const r = e.indexOf("@");
  if (r > 0) {
    const n = e.slice(0, r).trim();
    return n && !Ur(n) ? e : "企业成员";
  }
  return Ur(e) ? "企业成员" : e;
}
function zn(t, e) {
  if (typeof t != "string" || ji.test(t))
    return en(e);
  const r = t.trim();
  if (!r)
    return en(e);
  if (r.startsWith("发往 ")) {
    const c = r.slice(3).trim(), f = zn(c, e);
    return ei(`发往 ${f}`);
  }
  const n = r.match(yg);
  if (n)
    return en(n[2] || e);
  const o = r.match(wg);
  if (o)
    return en(o[2] || e);
  let i = r;
  if (yc.test(r)) {
    const c = en(e), f = r.replace(ud, "").replace(/\s{2,}/g, " ").trim();
    if (!f || /^(?:user|usr|uid|member|acct|local[-_]?user|id)$/i.test(f) || Ur(f))
      return c;
    i = r.replace(ud, c);
  } else if (Ur(r))
    return en(e);
  const d = ei(i);
  return !d || Ur(d) ? en(e) : d;
}
function ti(t) {
  var r;
  return ((r = t.split("@")[0]) == null ? void 0 : r.trim()) || t;
}
function kg(t) {
  var n;
  const e = ti(t.mailbox);
  return `${t.name.includes("｜") && ((n = t.name.split("｜").pop()) == null ? void 0 : n.trim()) || t.name.trim()} · ${e}`;
}
function Ng(t) {
  return `<!doctype html><html><head><meta charset="utf-8" /><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none';" /></head><body style="margin:0;padding:8px 10px;background:#fcfbf7;font-family:'PingFang SC','Hiragino Sans GB','Noto Sans SC','Microsoft YaHei',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:13.5px;color:#0e2b27;line-height:1.65;">${t.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "").replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, "").replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, "").replace(/<embed\b[^>]*\/?>/gi, "").replace(/<meta\b[^>]*\/?>/gi, "").replace(/<base\b[^>]*\/?>/gi, "").replace(/<\/?form\b[^>]*>/gi, "").replace(
    /<img\b[^>]*>/gi,
    '<span style="display:inline-block;padding:2px 8px;border-radius:6px;background:#eef2ee;color:#425f59;font-size:11px;border:1px solid #d5e0db;">[已默认隐藏外部远程图片]</span>'
  )}</body></html>`;
}
function Cg({ message: t }) {
  return t.bodyHtml ? /* @__PURE__ */ s("div", { className: "space-y-2", children: [
    t.hasRemoteImages && /* @__PURE__ */ a("div", { className: "inline-flex items-center gap-1.5 rounded-[8px] bg-[var(--muted)] border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--muted-foreground)]", children: "已默认隐藏外部远程图片，防止发件方追踪阅读记录" }),
    /* @__PURE__ */ a(
      "iframe",
      {
        title: `邮件正文-${t.id}`,
        sandbox: "",
        referrerPolicy: "no-referrer",
        srcDoc: Ng(t.bodyHtml),
        className: "w-full min-h-[120px] rounded-[10px] border border-[var(--border)] bg-[#fcfbf7]"
      }
    )
  ] }) : /* @__PURE__ */ a("div", { className: "whitespace-pre-wrap text-[13.5px] text-[var(--foreground)] leading-relaxed", children: t.bodyText });
}
function fd(t) {
  return typeof crypto < "u" && typeof crypto.randomUUID == "function" ? `${t}_${crypto.randomUUID()}` : `${t}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}
function _g(t, e) {
  return t.revision ? t.revision : $o({
    threadId: t.id,
    messageId: e.id,
    updatedAt: t.updatedAt ?? e.sentAtIso,
    subject: t.subject,
    senderEmail: e.senderEmail,
    sentAtIso: e.sentAtIso
  }).slice(0, 16);
}
function md({ refreshSignal: t = 0 }) {
  var jr;
  const {
    adapter: e,
    session: r,
    controlPlaneHealth: n,
    syncHealth: o,
    globalSearch: i,
    openCompose: d,
    composeOpen: c,
    navigateToApp: f,
    navigationParams: u,
    clearNavigationParams: h,
    refreshShellHealth: v,
    onWorkspaceForbidden: m,
    hostMode: k,
    hostVisible: p,
    hostCapabilities: g,
    onHostAction: _,
    resolvedTheme: S,
    hostTokensInherited: M
  } = Tn(), j = p !== !1, L = k === "torchling-embedded" && typeof _ == "function", C = S ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), A = M ?? !1, T = n.status === "offline", [D, J] = w("inbox"), [ie, be] = w(!1), [B, ke] = w([]), [X, G] = w([]), [ge, xe] = w([]), [ee, Se] = w([]), [ue, it] = w([]), [Ee, Ie] = w("all"), [De, Qe] = w([]), [$, fe] = w(!1), [Pe, et] = w(!1), [ye, qe] = w(""), [pt, ct] = w(""), [Fe, Ce] = w(null), [Ue, P] = w(!1), [F, we] = w(null), [We, Ge] = w([]), [ot, xt] = w(null), [R, Z] = w({}), [oe, ce] = w({}), [Ke, $e] = w(null), [Ze, Ye] = w(""), [Tt, ht] = w(null), [Je, Be] = w(null), [It, Ot] = w(!1), Le = vt(null);
  Le.current = F;
  const bt = vt(!1), O = vt(0), te = vt(null);
  at(() => () => {
    var x;
    O.current += 1, (x = te.current) == null || x.abort(), te.current = null;
  }, []);
  const Ne = (jr = u == null ? void 0 : u.confirmedEmailsOnly) != null && jr.length ? u.confirmedEmailsOnly : u != null && u.contactEmail ? [u.contactEmail] : void 0, st = (x) => x instanceof Error && x.name === "AbortError", pe = mt(
    async (x) => {
      var Y;
      const W = ++O.current;
      (Y = te.current) == null || Y.abort();
      const le = new AbortController();
      te.current = le;
      const Me = () => W !== O.current || le.signal.aborted, Te = {
        folder: Ne || D === "drafts" ? void 0 : D,
        search: i,
        confirmedEmailsOnly: Ne
      }, _t = (z) => st(z) ? !1 : z instanceof yt && (z.code === "401_UNAUTHENTICATED" || Fn(z, {
        source: "sub_api",
        sessionLoaded: !0
      })) ? (m == null || m(z), !0) : !1, qt = e.listMailThreads(Te, { signal: le.signal }), ar = Promise.allSettled([
        e.listMailThreads(void 0, { signal: le.signal }),
        e.listDrafts({ signal: le.signal }),
        e.listBots(void 0, { signal: le.signal })
      ]);
      let St = !1, I = null;
      try {
        let z = await qt;
        if (Me()) return;
        const se = Le.current;
        if (x != null && x.refreshActiveDetail && D !== "drafts" && se && z.some((b) => b.id === se))
          try {
            const b = await e.getMailThread(se, {
              signal: le.signal
            });
            if (Me()) return;
            b && (z = z.map((_e) => _e.id === b.id ? b : _e));
          } catch {
          }
        if (Me()) return;
        St = !0, G(z), we((b) => D === "drafts" || z.length === 0 ? null : u != null && u.threadId && z.some((_e) => _e.id === u.threadId) ? u.threadId : b && z.some((_e) => _e.id === b) ? b : z[0].id), D !== "drafts" && Be(null);
      } catch (z) {
        if (Me() || st(z) || _t(z)) return;
        I = Rt(z, "刷新邮件目录失败，请稍后重试");
      }
      const q = async () => {
        const [z, se, b] = await ar;
        if (Me()) return;
        for (const tt of [z, se, b])
          if (tt.status === "rejected" && _t(tt.reason))
            return;
        let _e = I;
        if (z.status === "fulfilled") {
          const tt = z.value;
          ke(tt);
          const dt = /* @__PURE__ */ new Map();
          for (const or of tt)
            for (const zt of or.labels)
              dt.has(zt.id) || dt.set(zt.id, zt);
          xe(Array.from(dt.values()));
        } else !_e && !st(z.reason) && (_e = Rt(z.reason, "加载邮件列表失败，请稍后重试"));
        if (se.status === "fulfilled" ? Qe(se.value) : !_e && !st(se.reason) && (_e = Rt(se.reason, "加载草稿列表失败，请稍后重试")), b.status === "fulfilled") {
          const tt = b.value;
          Se(tt), it(tt.filter((dt) => dt.status === "active"));
        } else !_e && !st(b.reason) && (_e = Rt(b.reason, "加载协作 Bot 列表失败，请稍后重试"));
        Me() || Be(St && D !== "drafts" ? null : _e);
      };
      D === "sent" && !Ne ? q() : await q();
    },
    [
      e,
      D,
      i,
      Ne == null ? void 0 : Ne.join(","),
      u == null ? void 0 : u.threadId,
      m
    ]
  ), wt = mt(
    async (x) => {
      if (!bt.current) {
        bt.current = !0, x.manual && Ot(!0);
        try {
          await pe({ refreshActiveDetail: !0 });
        } catch {
        } finally {
          bt.current = !1, x.manual && Ot(!1);
        }
      }
    },
    [pe]
  );
  at(() => {
    pe();
  }, [pe, t]);
  const E = vt(j);
  at(() => {
    const x = u == null ? void 0 : u.threadId;
    if (!x) return;
    D === "drafts" && J("inbox");
    const W = X.find((le) => le.id === x) ?? B.find((le) => le.id === x);
    W && (D !== W.folder && D !== "pending" && D !== "starred" && J(W.folder), we(W.id));
  }, [u == null ? void 0 : u.threadId, X, B, D]), at(() => {
    var qt;
    const x = E.current;
    if (E.current = j, !j) {
      (qt = te.current) == null || qt.abort(), te.current = null;
      return;
    }
    if (T || c) return;
    const W = 25e3, le = () => typeof document > "u" || document.visibilityState === "visible", Me = () => {
      !j || !le() || wt({ manual: !1 });
    };
    !x && le() && wt({ manual: !1 });
    const Te = window.setInterval(Me, W), _t = () => {
      j && document.visibilityState === "visible" && Me();
    };
    return document.addEventListener("visibilitychange", _t), () => {
      window.clearInterval(Te), document.removeEventListener("visibilitychange", _t);
    };
  }, [j, T, c, wt]);
  const Q = mt(
    (x) => {
      var Me;
      if (x.botId) {
        const Te = ee.find((_t) => _t.id === x.botId);
        if (Te) return Te;
      }
      const W = (Me = x.messages.find((Te) => !!Te.senderBotId)) == null ? void 0 : Me.senderBotId;
      if (W) {
        const Te = ee.find((_t) => _t.id === W);
        if (Te) return Te;
      }
      const le = new Set(x.participants.map((Te) => Te.toLowerCase()));
      return ee.find((Te) => le.has(Te.mailbox.toLowerCase()));
    },
    [ee]
  ), ae = mt(
    (x) => {
      if (Ee === "all") return !0;
      if (Ee === "human")
        return !Q(x);
      const W = ee.find((Me) => Me.id === Ee), le = W == null ? void 0 : W.mailbox.toLowerCase();
      return x.botId === Ee || x.messages.some((Me) => Me.senderBotId === Ee) || (le ? x.participants.some((Me) => Me.toLowerCase() === le) : !1);
    },
    [Ee, ee, Q]
  ), K = He(
    () => X.filter(ae),
    [X, ae]
  ), lt = He(() => Ee === "all" ? De : Ee === "human" ? De.filter((x) => x.senderMode !== "bot" && !x.botId) : De.filter((x) => x.botId === Ee), [De, Ee]), ze = He(() => {
    const x = B.filter(ae);
    return {
      inbox: x.filter((W) => W.folder === "inbox").length,
      pending: x.filter((W) => W.pending).length,
      starred: x.filter((W) => W.starred).length,
      sent: x.filter((W) => W.folder === "sent").length,
      drafts: lt.length,
      archived: x.filter((W) => W.folder === "archived").length
    };
  }, [B, ae, lt.length]), ft = He(() => {
    const x = ti(r.mailboxAddress);
    return Ur(x, r.userId) ? "本人" : x;
  }, [r.mailboxAddress, r.userId]);
  at(() => {
    D !== "drafts" && we((x) => K.length === 0 ? null : x && K.some((W) => W.id === x) ? x : K[0].id);
  }, [K, D]);
  const U = He(
    () => K.find((x) => x.id === F) ?? null,
    [K, F]
  ), un = () => {
    fe(!0);
  }, $r = () => {
    var x;
    !U || T || (qe(""), ct(""), Ce(null), et(!0));
  }, Mr = async () => {
    if (!(!U || T || Ue)) {
      if (!ye) {
        Ce("请选择一个运行中的本企业内部 Bot");
        return;
      }
      P(!0), Ce(null);
      try {
        const x = await e.internalForwardToBot({
          sourceThreadId: U.id,
          targetBotId: ye,
          internalNote: pt
        });
        et(!1), ht(x.message), await pe(), we(x.thread.id);
      } catch (x) {
        Ce(x instanceof Error ? x.message : "内部转发失败");
      } finally {
        P(!1);
      }
    }
  }, Gr = (x) => {
    Ge(
      (W) => W.includes(x) ? W.filter((le) => le !== x) : [...W, x]
    );
  }, tr = async (x, W, le) => {
    if (We.length === 0 || T) return;
    const Me = [...We];
    try {
      Be(null), await e.updateMailThreads(Me, W), Ge([]), await pe(), xt({
        message: `已对 ${Me.length} 封邮件执行“${x}”`,
        undo: async () => {
          try {
            await e.updateMailThreads(Me, le), xt(null), await pe();
          } catch (Te) {
            Be(Rt(Te, "撤销操作失败，请稍后重试"));
          }
        }
      });
    } catch (Te) {
      Be(Rt(Te, `${x}操作失败，请稍后重试`));
    }
  }, rr = async (x) => {
    if (!T)
      try {
        Be(null), await e.updateMailThreads([x.id], { starred: !x.starred }), await pe();
      } catch (W) {
        Be(Rt(W, "更新星标状态失败，请稍后重试"));
      }
  }, xr = async (x) => {
    if (!T)
      try {
        Be(null), await e.takeoverMailThread(x.id), ht("已由你接手该会话，已立即停止该会话的 Bot 排队与自动回复。"), await pe();
      } catch (W) {
        Be(Rt(W, "人工接管失败，请稍后重试"));
      }
  }, Dr = async (x, W) => {
    if (!T)
      try {
        Be(null);
        const le = await e.manualReconcileMailAction(x, {
          finding: W,
          checkedBy: yn(r.name, r.userId),
          note: Ze.trim() || (W === "confirmed_in_sent" ? "已发箱可见" : "已发箱确认无此邮件")
        });
        $e(null), Ye(""), ht(le.message), await pe();
      } catch (le) {
        Be(Rt(le, "登记人工核验结果失败，请稍后重试"));
      }
  }, Lt = (x, W) => {
    const le = x.messages[x.messages.length - 1], Me = le ? `${zn(le.senderDisplay, le.senderEmail)} 于 ${le.timeLabel} 写道：
${le.bodyText}` : "", Te = x.participants.filter(
      (_t) => _t.toLowerCase() !== r.mailboxAddress.toLowerCase()
    );
    d({
      mode: W,
      threadId: x.id,
      senderMode: "human",
      to: W === "forward" ? "" : x.fromEmail,
      cc: W === "reply_all" && Te.length > 1 ? Te.slice(1).join(", ") : "",
      subject: W === "forward" ? `Fwd: ${x.subject}` : x.subject.startsWith("Re:") ? x.subject : `Re: ${x.subject}`,
      body: "",
      quotedText: Me,
      attachments: W === "forward" ? (le == null ? void 0 : le.attachments) || [] : []
    });
  }, yr = async (x, W, le, Me) => {
    if (!L || !_) return;
    Be(null);
    const Te = zn(le.senderDisplay, le.senderEmail), _t = _g(W, le), qt = x === "mail.saveAttachment" && Me ? {
      attachmentId: Me.id,
      name: Me.name,
      contentType: Me.contentType,
      ...typeof Me.sizeBytes == "number" ? { byteLength: Me.sizeBytes } : {},
      sha256: Me.sha256
    } : x === "mail.toSchedule" ? {
      subject: W.subject,
      senderEmail: le.senderEmail,
      senderDisplay: Te,
      sentAtIso: le.sentAtIso,
      timeZone: typeof Intl < "u" && Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai"
    } : {
      subject: W.subject,
      senderEmail: le.senderEmail,
      senderDisplay: Te,
      sentAtIso: le.sentAtIso
    }, ar = {
      v: 1,
      type: x,
      requestId: fd("req"),
      nonce: fd("nonce"),
      issuedAt: (/* @__PURE__ */ new Date()).toISOString(),
      mailboxId: r.mailboxId,
      threadId: W.id,
      messageId: le.id,
      revision: _t,
      payload: qt
    }, St = x === "mail.toTask" ? "转为任务" : x === "mail.toSchedule" ? "转为日程" : "存微盘";
    try {
      const I = await _(ar);
      if (!I) return;
      if (I.status === "denied" || I.status === "conflict") {
        Be(
          I.message || (I.status === "denied" ? `「${St}」未获宿主授权，请联系空间管理员` : `「${St}」存在内容冲突，请刷新后重试`)
        );
        return;
      }
      if (I.status === "cancelled") {
        ht(I.message || `已取消「${St}」`);
        return;
      }
      ht(
        I.message || (I.status === "created" ? `已完成「${St}」` : I.status === "pending" ? `已提交「${St}」，正在处理中` : `已打开「${St}」预览`)
      );
    } catch (I) {
      Be(Rt(I, `「${St}」执行失败，请稍后重试`));
    }
  }, Xr = He(() => {
    const x = {
      inbox: "收件箱",
      pending: "待我处理",
      starred: "星标邮件",
      sent: "已发送",
      drafts: "草稿箱",
      archived: "已归档"
    };
    if (x[D]) return x[D];
    const W = ge.find((le) => le.id === D);
    return W ? `# ${W.name}` : "邮件";
  }, [D, ge]), Kr = ge[0] ?? null, nr = (x) => {
    var le, Me;
    const W = [];
    if (((le = x.pendingSendAction) == null ? void 0 : le.state) === "in_flight_unknown" && W.push({
      key: "in_flight",
      label: "正在核对，请勿重发",
      cls: "bg-[var(--warning-bg)] border border-[var(--warning-border)] text-[var(--warning-fg)] font-semibold"
    }), x.highRiskPause && W.push({
      key: "high_risk",
      label: "已暂停自动回复",
      cls: "bg-[var(--warning-bg)] border border-[var(--warning-border)] text-[var(--warning-fg)] font-medium"
    }), (Me = x.internalForwardMeta) != null && Me.isInternalOnly && W.push({
      key: "internal_fwd",
      label: "内部转发",
      cls: "bg-[var(--info-bg)] border border-[var(--info-border)] text-[var(--info-fg)] font-semibold"
    }), Ee === "all") {
      const Te = Q(x);
      Te && W.push({
        key: "bot_scope",
        label: `Bot · ${ti(Te.mailbox)}`,
        cls: "bg-[var(--violet-bg)] border border-[var(--violet-border)] text-[var(--violet-fg)] font-mono font-semibold"
      });
    }
    if (!x.highRiskPause && x.humanTakenOver ? W.push({
      key: "taken_over",
      label: "已由你接手",
      cls: "bg-[var(--jade-bg)] border border-[var(--jade-border)] text-[var(--jade-fg)] font-medium"
    }) : !x.highRiskPause && !x.humanTakenOver && x.botHandling && W.push({
      key: "bot_handling",
      label: `${x.botName || "采购助手 Bot"} 跟进中`,
      cls: "bg-[var(--info-bg)] border border-[var(--info-border)] text-[var(--info-fg)] font-medium"
    }), x.labels.length > 0) {
      const Te = x.labels[0], _t = Te.id === "tag-internal";
      W.push({
        key: `lbl_${Te.id}`,
        label: Te.name,
        cls: _t ? "bg-[var(--info-bg)] border border-[var(--info-border)] text-[var(--info-fg)] font-medium" : "bg-[var(--muted)] border border-[var(--border)] text-[var(--muted-foreground)] font-medium"
      });
    }
    return W.slice(0, 2);
  };
  return /* @__PURE__ */ s("div", { className: "grid grid-cols-1 md:grid-cols-[300px_1fr] lg:grid-cols-[232px_300px_1fr] xl:grid-cols-[232px_320px_1fr] min-h-0 h-full relative bg-[var(--background)] text-[var(--foreground)]", children: [
    /* @__PURE__ */ s(
      "nav",
      {
        "aria-label": "邮件目录",
        className: `${ie ? "fixed inset-y-0 left-0 z-40 w-60 shadow-2xl flex" : "hidden lg:flex"} border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] p-3.5 flex-col overflow-y-auto`,
        children: [
          /* @__PURE__ */ s("div", { className: "flex items-center justify-between lg:hidden mb-2.5 px-1", children: [
            /* @__PURE__ */ a("span", { className: "text-xs font-bold text-[var(--sidebar-foreground)]", children: "邮件目录" }),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                onClick: () => be(!1),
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
                be(!1), d({ mode: "new" });
              },
              className: "mb-3.5 flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[var(--primary)] px-4 text-[13.5px] font-semibold text-[var(--primary-foreground)] shadow-sm hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Ws, { className: "w-4 h-4 shrink-0" }),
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
                value: Ee,
                onChange: (x) => Ie(x.target.value),
                className: "h-9 w-full min-w-0 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 text-[12.5px] font-medium text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                children: [
                  /* @__PURE__ */ a("option", { value: "all", children: "全部邮箱（汇总）" }),
                  /* @__PURE__ */ s("option", { value: "human", children: [
                    "个人主邮箱 · ",
                    ft
                  ] }),
                  ee.filter((x) => x.status === "active" || x.status === "pending_approval").map((x) => /* @__PURE__ */ a("option", { value: x.id, children: kg(x) }, x.id))
                ]
              }
            )
          ] }),
          /* @__PURE__ */ a("div", { className: "space-y-0.5", children: [
            { id: "inbox", label: "收件箱", count: ze.inbox, icon: Th },
            { id: "pending", label: "待我处理", count: ze.pending, icon: Zo },
            { id: "starred", label: "星标邮件", count: ze.starred, icon: qs },
            { id: "sent", label: "已发送", count: ze.sent, icon: Zl },
            { id: "drafts", label: "草稿箱", count: ze.drafts, icon: ch },
            {
              id: "archived",
              label: "已归档",
              count: ze.archived > 0 ? ze.archived : void 0,
              icon: zs
            }
          ].map((x) => {
            const W = x.icon, le = D === x.id && !Ne;
            return /* @__PURE__ */ s(
              "button",
              {
                type: "button",
                "aria-current": le ? "page" : void 0,
                onClick: () => {
                  h(), J(x.id), Ge([]), be(!1);
                },
                className: `flex h-9 w-full items-center justify-between gap-2 rounded-[10px] px-2.5 text-[13px] whitespace-nowrap shrink-0 ${le ? "bg-[var(--sidebar-accent)] font-bold text-[var(--sidebar-accent-foreground)]" : "font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)]"}`,
                children: [
                  /* @__PURE__ */ s("span", { className: "flex items-center gap-2.5 min-w-0", children: [
                    /* @__PURE__ */ a(
                      W,
                      {
                        className: `w-4 h-4 shrink-0 ${le ? "text-[var(--sidebar-accent-foreground)]" : "text-[var(--faint-foreground)]"}`
                      }
                    ),
                    /* @__PURE__ */ a("span", { className: "truncate", children: x.label })
                  ] }),
                  typeof x.count == "number" && /* @__PURE__ */ a(
                    "span",
                    {
                      className: `text-[11.5px] font-semibold tabular-nums shrink-0 ${le ? "text-[var(--sidebar-accent-foreground)]" : "text-[var(--faint-foreground)]"}`,
                      children: x.count
                    }
                  )
                ]
              },
              x.id
            );
          }) }),
          ge.length > 0 && /* @__PURE__ */ s("div", { className: "mt-4 pt-3.5 border-t border-[var(--sidebar-border)]", children: [
            /* @__PURE__ */ a("div", { className: "mb-1.5 px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "业务标签" }),
            /* @__PURE__ */ a("div", { className: "space-y-0.5", children: ge.map((x) => {
              const W = D === x.id && !Ne;
              return /* @__PURE__ */ s(
                "button",
                {
                  type: "button",
                  "aria-current": W ? "page" : void 0,
                  onClick: () => {
                    h(), J(x.id), be(!1);
                  },
                  className: `flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-[13px] whitespace-nowrap shrink-0 ${W ? "bg-[var(--sidebar-accent)] font-bold text-[var(--sidebar-accent-foreground)]" : "font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)]"}`,
                  children: [
                    /* @__PURE__ */ a(
                      "span",
                      {
                        className: "w-2.5 h-2.5 rounded-full shrink-0",
                        style: { backgroundColor: x.color }
                      }
                    ),
                    /* @__PURE__ */ a("span", { className: "truncate", children: x.name })
                  ]
                },
                x.id
              );
            }) })
          ] }),
          /* @__PURE__ */ a("div", { className: "mt-auto pt-3.5 border-t border-[var(--sidebar-border)]", children: /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              "data-testid": "mail-templates-btn",
              onClick: () => {
                be(!1), un();
              },
              className: "flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-[13px] font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Ga, { className: "w-4 h-4 shrink-0 text-[var(--faint-foreground)]" }),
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
              onClick: () => be((x) => !x),
              className: "lg:hidden rounded-[10px] p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: /* @__PURE__ */ a(Bh, { className: "w-4 h-4 shrink-0" })
            }
          ),
          /* @__PURE__ */ a("span", { className: "text-[13.5px] font-semibold text-[var(--foreground)] truncate", children: Ne ? "联系人历史往来" : Xr })
        ] }),
        /* @__PURE__ */ s("div", { className: "flex items-center gap-1.5 shrink-0", children: [
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              "data-testid": "mail-refresh-btn",
              disabled: T || It,
              onClick: () => void wt({ manual: !0 }),
              title: "刷新收信",
              className: "inline-flex h-7 items-center gap-1 whitespace-nowrap shrink-0 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2 text-[11px] font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50",
              children: [
                /* @__PURE__ */ a(
                  Xn,
                  {
                    className: `w-3 h-3 text-[var(--muted-foreground)] shrink-0 ${It ? "animate-spin" : ""}`
                  }
                ),
                It ? "刷新中" : "刷新收信"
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
                /* @__PURE__ */ a(Ws, { className: "w-3 h-3 shrink-0" }),
                "写信"
              ]
            }
          ),
          /* @__PURE__ */ a(
            hg,
            {
              syncHealth: o,
              onRefresh: () => void v(),
              compact: !0,
              theme: C,
              hostTokensInherited: A
            }
          )
        ] })
      ] }),
      Ne && /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2 border-b border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2 text-xs text-[var(--info-fg)] shrink-0", children: [
        /* @__PURE__ */ s("span", { className: "truncate", children: [
          "仅按已确认地址筛选：",
          Ne.join(", ")
        ] }),
        /* @__PURE__ */ s(
          "button",
          {
            type: "button",
            onClick: () => {
              const x = u == null ? void 0 : u.returnToContactId;
              h(), f("contacts", x ? { returnToContactId: x } : void 0);
            },
            className: "inline-flex items-center gap-1 font-semibold text-[var(--link)] hover:underline whitespace-nowrap shrink-0",
            children: [
              /* @__PURE__ */ a(Lp, { className: "w-3.5 h-3.5 shrink-0" }),
              "返回联系人"
            ]
          }
        )
      ] }),
      We.length > 0 && D !== "drafts" && /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5 border-b border-[var(--border)] bg-[var(--accent)] px-3 py-2 text-xs shrink-0", children: [
        /* @__PURE__ */ s("span", { className: "font-semibold text-[var(--accent-foreground)] mr-1", children: [
          "已选 ",
          We.length,
          " 封"
        ] }),
        /* @__PURE__ */ s(
          "button",
          {
            type: "button",
            disabled: T,
            onClick: () => void tr("标为已读", { unread: !1 }, { unread: !0 }),
            className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: [
              /* @__PURE__ */ a(Mh, { className: "w-3 h-3 shrink-0" }),
              " 已读"
            ]
          }
        ),
        /* @__PURE__ */ a(
          "button",
          {
            type: "button",
            disabled: T,
            onClick: () => void tr("标为未读", { unread: !0 }, { unread: !1 }),
            className: "rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: "未读"
          }
        ),
        /* @__PURE__ */ s(
          "button",
          {
            type: "button",
            disabled: T,
            onClick: () => void tr("归档", { folder: "archived" }, { folder: "inbox" }),
            className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: [
              /* @__PURE__ */ a(zs, { className: "w-3 h-3 shrink-0" }),
              " 归档"
            ]
          }
        ),
        Kr && /* @__PURE__ */ s(
          "button",
          {
            type: "button",
            disabled: T,
            onClick: () => void tr("添加标签", { addLabel: Kr }, {}),
            className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: [
              /* @__PURE__ */ a(gv, { className: "w-3 h-3 shrink-0" }),
              " 标签"
            ]
          }
        )
      ] }),
      Je && /* @__PURE__ */ s(
        "div",
        {
          role: "alert",
          "data-testid": "mail-local-error-banner",
          className: "flex items-center justify-between gap-2 border-b border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3.5 py-2 text-xs text-[var(--destructive-fg)] shrink-0",
          children: [
            /* @__PURE__ */ a("span", { className: "min-w-0 break-words", children: Je }),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "关闭错误提示",
                onClick: () => Be(null),
                className: "rounded p-0.5 text-[var(--destructive-fg)] hover:opacity-80 whitespace-nowrap shrink-0",
                children: /* @__PURE__ */ a(Pt, { className: "w-3.5 h-3.5 shrink-0" })
              }
            )
          ]
        }
      ),
      ot && /* @__PURE__ */ s("div", { className: "flex items-center justify-between bg-[var(--foreground)] px-3.5 py-2 text-xs text-[var(--background)] shrink-0", children: [
        /* @__PURE__ */ a("span", { className: "truncate", children: ot.message }),
        /* @__PURE__ */ a(
          "button",
          {
            type: "button",
            onClick: () => void ot.undo(),
            className: "font-semibold text-[var(--background)] underline hover:opacity-90 whitespace-nowrap shrink-0 ml-2",
            children: "撤销"
          }
        )
      ] }),
      D === "drafts" ? /* @__PURE__ */ a("div", { className: "divide-y divide-[var(--border)] overflow-y-auto flex-1 min-h-0", children: lt.length === 0 ? /* @__PURE__ */ a("div", { className: "p-8 text-center text-xs text-[var(--faint-foreground)]", children: "草稿箱为空" }) : lt.map((x) => /* @__PURE__ */ s("div", { className: "p-3.5 hover:bg-[var(--muted)]/60 space-y-2", children: [
        /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
          /* @__PURE__ */ a("span", { className: "text-xs font-bold text-[var(--foreground)] truncate", children: x.to || "（未填收件人）" }),
          /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--faint-foreground)] shrink-0", children: x.updatedAt })
        ] }),
        /* @__PURE__ */ a("div", { className: "text-xs font-semibold text-[var(--foreground)] truncate", children: x.subject || "（无主题）" }),
        /* @__PURE__ */ a("div", { className: "text-xs text-[var(--muted-foreground)] line-clamp-2", children: x.body || "（空白正文）" }),
        /* @__PURE__ */ s("div", { className: "flex items-center justify-between pt-1 gap-2", children: [
          x.botOriginated ? /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--info-bg)] border border-[var(--info-border)] px-2 py-0.5 text-[11px] font-medium text-[var(--info-fg)]", children: "由助手起草，等你确认" }) : x.perVendorOverrides && Object.keys(x.perVendorOverrides).length >= 2 ? /* @__PURE__ */ s("span", { className: "rounded-full bg-[var(--jade-bg)] border border-[var(--jade-border)] px-2 py-0.5 text-[11px] font-medium text-[var(--jade-fg)]", children: [
            "分家独立草稿（",
            Object.keys(x.perVendorOverrides).length,
            " 封）"
          ] }) : /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--faint-foreground)]", children: "本人草稿" }),
          /* @__PURE__ */ s("div", { className: "flex items-center gap-1.5 shrink-0", children: [
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                onClick: () => d({
                  mode: x.mode,
                  draftId: x.id,
                  threadId: x.threadId,
                  senderMode: x.senderMode,
                  botId: x.botId,
                  to: x.to,
                  cc: x.cc,
                  subject: x.subject,
                  body: x.body,
                  quotedText: x.quotedText,
                  attachments: x.attachments,
                  botOriginated: x.botOriginated,
                  perVendorOverrides: x.perVendorOverrides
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
                  try {
                    Be(null), await e.deleteDraft(x.id), await pe();
                  } catch (W) {
                    Be(Rt(W, "删除草稿失败，请稍后重试"));
                  }
                },
                className: "rounded-[10px] p-1 text-[var(--faint-foreground)] hover:bg-[var(--destructive-bg)] hover:text-[var(--destructive)] whitespace-nowrap shrink-0",
                children: /* @__PURE__ */ a(Yo, { className: "w-3.5 h-3.5 shrink-0" })
              }
            )
          ] })
        ] })
      ] }, x.id)) }) : /* @__PURE__ */ a("div", { className: "divide-y divide-[var(--border)] overflow-y-auto flex-1 min-h-0", children: K.length === 0 ? /* @__PURE__ */ a("div", { className: "p-8 text-center text-xs text-[var(--faint-foreground)]", children: "当前分类或搜索条件下暂无邮件" }) : K.map((x) => {
        const W = x.id === F, le = nr(x);
        return /* @__PURE__ */ s(
          "div",
          {
            className: `flex items-start gap-2 px-3 py-3 cursor-pointer ${W ? "bg-[var(--accent)] border-l-[3px] border-l-[var(--primary)] pl-[9px]" : "hover:bg-[var(--muted)]/60"}`,
            children: [
              /* @__PURE__ */ a(
                "input",
                {
                  type: "checkbox",
                  "aria-label": `选择邮件 ${x.subject}`,
                  checked: We.includes(x.id),
                  onChange: () => Gr(x.id),
                  className: "mt-1 shrink-0"
                }
              ),
              /* @__PURE__ */ s(
                "button",
                {
                  type: "button",
                  onClick: () => {
                    we(x.id), ht(null);
                  },
                  className: "flex-1 min-w-0 text-left",
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2 mb-0.5", children: [
                      /* @__PURE__ */ s(
                        "span",
                        {
                          className: `text-[13px] truncate ${x.unread ? "font-bold text-[var(--foreground)]" : "font-medium text-[var(--muted-foreground)]"}`,
                          children: [
                            x.starred ? "★ " : "",
                            zn(x.fromName, x.fromEmail)
                          ]
                        }
                      ),
                      /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--faint-foreground)] shrink-0 tabular-nums", children: x.timeLabel })
                    ] }),
                    /* @__PURE__ */ a("div", { className: "text-xs font-semibold text-[var(--foreground)] truncate", children: x.subject }),
                    /* @__PURE__ */ a("div", { className: "text-xs text-[var(--muted-foreground)] truncate mt-0.5", children: x.snippet }),
                    le.length > 0 && /* @__PURE__ */ a("div", { className: "flex flex-wrap gap-1 mt-1.5", children: le.map((Me) => /* @__PURE__ */ a(
                      "span",
                      {
                        className: `rounded-full px-2 py-0.5 text-[10px] truncate max-w-[160px] ${Me.cls}`,
                        children: Me.label
                      },
                      Me.key
                    )) })
                  ]
                }
              )
            ]
          },
          x.id
        );
      }) })
    ] }),
    /* @__PURE__ */ a(
      "div",
      {
        className: "bg-[var(--background)] p-5 overflow-y-auto min-w-0 min-h-0",
        "aria-label": "邮件阅读区",
        children: D === "drafts" ? /* @__PURE__ */ a("div", { className: "flex h-full items-center justify-center text-sm text-[var(--faint-foreground)]", children: "请从左侧草稿箱选择一封草稿继续编辑，或点击“写邮件”起草新邮件。" }) : U ? /* @__PURE__ */ s("div", { className: "space-y-4", children: [
          /* @__PURE__ */ s("div", { children: [
            /* @__PURE__ */ s("div", { className: "flex items-start justify-between gap-2", children: [
              /* @__PURE__ */ a("h2", { className: "text-lg font-bold text-[var(--foreground)] leading-snug min-w-0 break-words", children: U.subject }),
              /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  disabled: T,
                  "aria-label": U.starred ? "取消星标" : "星标",
                  title: U.starred ? "取消星标" : "星标",
                  onClick: () => void rr(U),
                  className: "inline-flex h-8 w-8 items-center justify-center rounded-[10px] border border-[var(--input)] bg-[var(--card)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                  children: /* @__PURE__ */ a(
                    qs,
                    {
                      className: `w-4 h-4 shrink-0 ${U.starred ? "fill-[var(--tone-gold)] text-[var(--tone-gold)]" : "text-[var(--faint-foreground)]"}`
                    }
                  )
                }
              )
            ] }),
            /* @__PURE__ */ s("div", { className: "mt-2.5 flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border)]", children: [
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                U.labels.map((x) => /* @__PURE__ */ s(
                  "span",
                  {
                    className: "rounded-full bg-[var(--muted)] border border-[var(--border)] px-2.5 py-0.5 text-xs font-medium text-[var(--muted-foreground)]",
                    children: [
                      "# ",
                      x.name
                    ]
                  },
                  x.id
                )),
                (() => {
                  const x = U.verifyLabel === "本企业内部 Bot", W = U.verifyLabel === "本企业成员", le = W || x, Me = Rd(U.verificationLevel);
                  return /* @__PURE__ */ s(
                    "span",
                    {
                      "data-testid": "mail-verify-badge",
                      className: `inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${Me ? "bg-[var(--success-bg)] border-[var(--success-border)] text-[var(--success-fg)]" : le ? "bg-[var(--info-bg)] border-[var(--info-border)] text-[var(--info-fg)]" : "bg-[var(--muted)] border-[var(--border)] text-[var(--muted-foreground)]"}`,
                      children: [
                        Me ? /* @__PURE__ */ a(Xa, { className: "w-3.5 h-3.5 text-[var(--success)] shrink-0" }) : x ? /* @__PURE__ */ a(nn, { className: "w-3.5 h-3.5 text-[var(--info-fg)] shrink-0" }) : W ? /* @__PURE__ */ a(Gs, { className: "w-3.5 h-3.5 text-[var(--info-fg)] shrink-0" }) : /* @__PURE__ */ a(Xl, { className: "w-3.5 h-3.5 text-[var(--faint-foreground)] shrink-0" }),
                        U.verifyLabel
                      ]
                    }
                  );
                })(),
                U.humanTakenOver && /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-1 rounded-full bg-[var(--success-bg)] border border-[var(--success-border)] px-2.5 py-0.5 text-xs font-semibold text-[var(--success-fg)]", children: [
                  /* @__PURE__ */ a(Gs, { className: "w-3.5 h-3.5 shrink-0" }),
                  "已由你接手（Bot 自动回复已立停）"
                ] }),
                !U.humanTakenOver && U.botHandling && /* @__PURE__ */ s("span", { className: "rounded-full bg-[var(--info-bg)] border border-[var(--info-border)] px-2.5 py-0.5 text-xs font-medium text-[var(--info-fg)]", children: [
                  U.botName || "采购助手 Bot",
                  " 协作中",
                  U.botQueuedAutoReplies > 0 ? ` · 待自动处理 ${U.botQueuedAutoReplies} 项` : ""
                ] })
              ] }),
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                !U.humanTakenOver && U.botHandling && /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: T,
                    onClick: () => void xr(U),
                    className: "rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--jade-fg)] hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
                    children: "人工接管"
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => Lt(U, "reply"),
                    className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(ev, { className: "w-3.5 h-3.5 shrink-0" }),
                      "回复"
                    ]
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => Lt(U, "reply_all"),
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(Jh, { className: "w-3.5 h-3.5 shrink-0" }),
                      "全部回复"
                    ]
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => Lt(U, "forward"),
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(bh, { className: "w-3.5 h-3.5 shrink-0" }),
                      "转发"
                    ]
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    disabled: T || ue.length === 0,
                    onClick: $r,
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-2.5 py-1.5 text-xs font-semibold text-[var(--info-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(nn, { className: "w-3.5 h-3.5 shrink-0" }),
                      "内部转发给 Bot"
                    ]
                  }
                )
              ] })
            ] })
          ] }),
          Tt && /* @__PURE__ */ a(
            "div",
            {
              role: "status",
              className: "rounded-[14px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2.5 text-xs text-[var(--info-fg)]",
              children: Tt
            }
          ),
          U.botDraftReady && !U.humanTakenOver && !U.highRiskPause && /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-4 py-3 text-xs text-[var(--jade-fg)]", children: [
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
                  threadId: U.id,
                  draftId: U.botDraftReady.draftId,
                  senderMode: "bot",
                  botId: U.botId,
                  to: U.botDraftReady.to,
                  subject: U.botDraftReady.subject,
                  body: U.botDraftReady.body,
                  botOriginated: !0
                }),
                className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                children: "查看草稿并确认"
              }
            )
          ] }),
          U.highRiskPause && /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3.5 text-xs text-[var(--warning-fg)] space-y-2 min-w-0", children: [
            /* @__PURE__ */ s("div", { className: "flex flex-wrap items-start justify-between gap-2 min-w-0", children: [
              /* @__PURE__ */ s("div", { className: "min-w-0 flex-1 break-words leading-relaxed", children: [
                /* @__PURE__ */ a("span", { className: "font-semibold", children: U.highRiskPause.friendlyNotice }),
                /* @__PURE__ */ s("span", { className: "ml-2 opacity-90 break-words", children: [
                  "· 已同步交 ",
                  U.highRiskPause.routedTo.join(" 与 "),
                  " 核认（切换发件人或超时均不自动放行）"
                ] })
              ] }),
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    onClick: () => ce((x) => ({
                      ...x,
                      [U.id]: !x[U.id]
                    })),
                    className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: oe[U.id] ? "收起原话" : "查看原话"
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    onClick: () => Lt(U, "reply"),
                    className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: "人工拟稿"
                  }
                )
              ] })
            ] }),
            oe[U.id] && /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] px-3 py-2 text-[var(--foreground)]", children: [
              "原话摘录：",
              U.highRiskPause.originalQuote
            ] })
          ] }),
          U.pendingSendAction && /* @__PURE__ */ s(
            "div",
            {
              className: `rounded-[14px] border p-3.5 text-xs space-y-2.5 ${U.pendingSendAction.state === "in_flight_unknown" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : U.pendingSendAction.state === "reconciled_not_sent" ? "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]" : "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success-fg)]"}`,
              children: [
                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                  /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                    /* @__PURE__ */ a("div", { className: "font-bold", children: U.pendingSendAction.state === "in_flight_unknown" ? "正在核对，请勿重发" : U.pendingSendAction.state === "reconciled_not_sent" ? "已核对未发出（旧令牌已作废，须新建审批）" : "已确认服务商已受理" }),
                    /* @__PURE__ */ a("p", { className: "mt-0.5 opacity-90", children: U.pendingSendAction.state === "in_flight_unknown" ? Po : U.pendingSendAction.statusDetail })
                  ] }),
                  U.pendingSendAction.state === "in_flight_unknown" && /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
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
                        disabled: T,
                        onClick: () => $e(
                          (x) => x === U.pendingSendAction.actionId ? null : U.pendingSendAction.actionId
                        ),
                        className: "rounded-[10px] bg-[var(--primary)] px-3 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                        children: "人工已发箱核验登记"
                      }
                    )
                  ] })
                ] }),
                Ke === U.pendingSendAction.actionId && /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] p-3 space-y-2 text-[var(--foreground)]", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold", children: "受控人工已发箱核验登记（请先登录邮箱服务商已发箱核对）" }),
                  /* @__PURE__ */ a(
                    "input",
                    {
                      type: "text",
                      value: Ze,
                      onChange: (x) => Ye(x.target.value),
                      placeholder: "填写核验备注（例如：16:56 查腾讯企业邮已发箱无此邮件）",
                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                    }
                  ),
                  /* @__PURE__ */ s("div", { className: "flex flex-wrap gap-2", children: [
                    /* @__PURE__ */ s(
                      "button",
                      {
                        type: "button",
                        disabled: T,
                        onClick: () => void Dr(
                          U.pendingSendAction.actionId,
                          "confirmed_in_sent"
                        ),
                        className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--success-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                        children: [
                          /* @__PURE__ */ a(rn, { className: "w-3.5 h-3.5 shrink-0" }),
                          "已发箱可见（确认已发）"
                        ]
                      }
                    ),
                    /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        disabled: T,
                        onClick: () => void Dr(
                          U.pendingSendAction.actionId,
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
          /* @__PURE__ */ a("div", { className: "space-y-3", children: U.messages.map((x) => /* @__PURE__ */ s(
            "article",
            {
              "data-message-id": x.id,
              "data-focused-message": (u == null ? void 0 : u.messageId) === x.id ? "true" : void 0,
              className: `rounded-[14px] border p-4 shadow-[var(--shadow-card)] ${(u == null ? void 0 : u.messageId) === x.id ? "border-[var(--primary)] bg-[var(--accent)]/40" : x.outgoing ? "border-[var(--jade-border)] bg-[var(--dialog)]" : "border-[var(--border)] bg-[var(--card)]"}`,
              children: [
                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-start justify-between gap-2 mb-2.5 min-w-0", children: [
                  /* @__PURE__ */ a("div", { className: "text-[13px] font-bold text-[var(--foreground)] min-w-0 break-words", children: zn(x.senderDisplay, x.senderEmail) }),
                  /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5 shrink-0", children: [
                    L && (g == null ? void 0 : g.toTask) === !0 && /* @__PURE__ */ s(
                      "button",
                      {
                        type: "button",
                        "data-testid": `mail-action-to-task-${x.id}`,
                        onClick: () => void yr("mail.toTask", U, x),
                        className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-0.5 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                        children: [
                          /* @__PURE__ */ a(Ph, { className: "w-3 h-3 text-[var(--tone-gold)] shrink-0" }),
                          "转为任务"
                        ]
                      }
                    ),
                    L && (g == null ? void 0 : g.toSchedule) === !0 && /* @__PURE__ */ s(
                      "button",
                      {
                        type: "button",
                        "data-testid": `mail-action-to-schedule-${x.id}`,
                        onClick: () => void yr("mail.toSchedule", U, x),
                        className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-0.5 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                        children: [
                          /* @__PURE__ */ a(qp, { className: "w-3 h-3 text-[var(--tone-gold)] shrink-0" }),
                          "转为日程"
                        ]
                      }
                    ),
                    /* @__PURE__ */ a("span", { className: "text-xs text-[var(--faint-foreground)] shrink-0 whitespace-nowrap tabular-nums", children: x.timeLabel })
                  ] })
                ] }),
                /* @__PURE__ */ a(Cg, { message: x }),
                x.attachments.length > 0 && /* @__PURE__ */ a("div", { className: "mt-3 flex flex-wrap gap-2", children: x.attachments.map((W) => /* @__PURE__ */ s(
                  "span",
                  {
                    className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)]",
                    children: [
                      /* @__PURE__ */ a(Wl, { className: "w-3.5 h-3.5 text-[var(--faint-foreground)] shrink-0" }),
                      /* @__PURE__ */ s("span", { children: [
                        W.name,
                        " (",
                        W.sizeLabel,
                        ")"
                      ] }),
                      L && (g == null ? void 0 : g.saveAttachment) === !0 && /* @__PURE__ */ s(
                        "button",
                        {
                          type: "button",
                          "data-testid": `mail-action-save-attachment-${W.id}`,
                          onClick: () => void yr(
                            "mail.saveAttachment",
                            U,
                            x,
                            W
                          ),
                          className: "ml-1 inline-flex items-center gap-1 rounded-[6px] border border-[var(--input)] bg-[var(--card)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--foreground)] hover:bg-[var(--secondary)] whitespace-nowrap shrink-0",
                          children: [
                            /* @__PURE__ */ a(hh, { className: "w-3 h-3 text-[var(--tone-gold)] shrink-0" }),
                            "存微盘"
                          ]
                        }
                      )
                    ]
                  },
                  W.id
                )) })
              ]
            },
            x.id
          )) }),
          /* @__PURE__ */ s("div", { className: "border-t border-dashed border-[var(--border)] pt-3", children: [
            /* @__PURE__ */ s(
              "button",
              {
                type: "button",
                "aria-expanded": !!R[U.id],
                onClick: () => Z((x) => ({
                  ...x,
                  [U.id]: !x[U.id]
                })),
                className: "inline-flex items-center gap-1.5 text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                children: [
                  /* @__PURE__ */ a("span", { children: "发件身份与安全核验详情" }),
                  R[U.id] ? /* @__PURE__ */ a(Ti, { className: "w-3.5 h-3.5 shrink-0" }) : /* @__PURE__ */ a(Ei, { className: "w-3.5 h-3.5 shrink-0" })
                ]
              }
            ),
            R[U.id] && /* @__PURE__ */ s("div", { className: "mt-2.5 rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 text-xs space-y-3", children: [
              /* @__PURE__ */ s("div", { className: "grid grid-cols-1 md:grid-cols-3 gap-2.5", children: [
                /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "发信时状态" }),
                  /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: U.securityDetails.atSendTime })
                ] }),
                /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "当前状态" }),
                  /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: U.securityDetails.currentStatus })
                ] }),
                /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "覆盖缺口" }),
                  /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: U.securityDetails.coverageGap })
                ] })
              ] }),
              /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "入站域检依据" }),
                /* @__PURE__ */ s("div", { className: "flex flex-wrap gap-2 text-[11px] text-[var(--muted-foreground)] mb-1", children: [
                  /* @__PURE__ */ s("span", { children: [
                    "SPF: ",
                    U.securityDetails.inboundDomainCheck.spf
                  ] }),
                  /* @__PURE__ */ s("span", { children: [
                    "DKIM: ",
                    U.securityDetails.inboundDomainCheck.dkim
                  ] }),
                  /* @__PURE__ */ s("span", { children: [
                    "DMARC: ",
                    U.securityDetails.inboundDomainCheck.dmarc
                  ] }),
                  /* @__PURE__ */ s("span", { children: [
                    "核验状态：",
                    U.verifyLabel
                  ] })
                ] }),
                /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)]", children: U.securityDetails.inboundDomainCheck.summary })
              ] }),
              U.messages.some((x) => x.attachments.length > 0) && /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "附件 SHA-256 完整性指纹" }),
                /* @__PURE__ */ a("div", { className: "space-y-1", children: U.messages.flatMap((x) => x.attachments).map((x) => /* @__PURE__ */ s(
                  "div",
                  {
                    className: "font-mono text-[11px] text-[var(--muted-foreground)] break-all",
                    children: [
                      /* @__PURE__ */ s("span", { className: "font-sans font-medium text-[var(--foreground)]", children: [
                        x.name,
                        "："
                      ] }),
                      x.sha256
                    ]
                  },
                  x.id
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
      Yl,
      {
        open: $,
        onOpenChange: fe,
        onSaved: (x) => ht(x)
      }
    ),
    /* @__PURE__ */ a(Xt, { open: Pe, onOpenChange: et, children: /* @__PURE__ */ a(Kt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": C,
        "data-host-tokens": A ? "inherited" : "fallback",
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
              children: /* @__PURE__ */ s(
                Jt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[94vw] max-w-md max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ s(Qt, { className: "inline-flex items-center gap-2 text-sm font-bold text-[var(--foreground)]", children: [
                        /* @__PURE__ */ a(nn, { className: "w-4 h-4 text-[var(--tone-jade)] shrink-0" }),
                        "内部转发给本企业 Bot"
                      ] }),
                      /* @__PURE__ */ a(Mt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭内部转发弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Pt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    /* @__PURE__ */ s("div", { className: "p-5 space-y-3 text-xs", children: [
                      /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2.5 text-[var(--info-fg)] leading-relaxed", children: "纯内部新线程，已自动隔离外部收件人，内置 ≤3 跳防循环保护（绝不向外部供应商泄露内部批注）。" }),
                      Fe && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
                          children: Fe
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
                        /* @__PURE__ */ a("div", {
                          id: "internal-forward-bot",
                          role: "listbox",
                          "aria-label": "选择本企业运行中的内部 Bot",
                          className: "grid max-h-56 gap-1 overflow-y-auto",
                          style: { pointerEvents: "auto", position: "relative", zIndex: 1 },
                          children: ue.map((x) => /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              role: "option",
                              "aria-selected": ye === x.id,
                              "data-testid": `internal-forward-bot-${x.id}`,
                              onClick: () => qe(x.id),
                              className: `w-full rounded-[10px] border px-3 py-2 text-left text-sm ${ye === x.id ? "border-[var(--ring)] bg-[var(--primary-soft)] font-semibold text-[var(--foreground)]" : "border-[var(--input)] bg-[var(--background)] text-[var(--foreground)] hover:bg-[var(--muted)]"}`,
                              style: { pointerEvents: "auto" },
                              children: [x.name, "（", x.mailbox, "）"]
                            },
                            x.id
                          ))
                        })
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
                            value: pt,
                            onChange: (x) => ct(x.target.value),
                            placeholder: "例如：请核对报价单中的 24 个月质保条款与交付周期，整理内部对比摘要。",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] leading-relaxed focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("div", { className: "flex justify-end gap-2 pt-2", children: [
                        /* @__PURE__ */ a(Mt, { asChild: !0, children: /* @__PURE__ */ a(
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
                            disabled: T || Ue || !ye,
                            onClick: () => void Mr(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: Ue ? "转发中..." : "确认内部转发"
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
function Sg() {
  return new Date(Date.now() + 288e5).toISOString().slice(0, 10);
}
function Eg(t) {
  const e = /* @__PURE__ */ new Date(`${t}T00:00:00Z`);
  if (Number.isNaN(e.getTime())) return t;
  const r = e.getUTCDay(), n = r === 0 ? -6 : 1 - r;
  return e.setUTCDate(e.getUTCDate() + n), e.toISOString().slice(0, 10);
}
function Bn(t, e) {
  const r = /* @__PURE__ */ new Date(`${t}T00:00:00Z`);
  return r.setUTCDate(r.getUTCDate() + e), r.toISOString().slice(0, 10);
}
function Tg(t) {
  const [e, r] = t.split("-"), n = Number.parseInt(e || "2026", 10), o = Number.parseInt(r || "12", 10), i = new Date(Date.UTC(n, o, 0)).getUTCDate(), d = `${n}-${String(o).padStart(2, "0")}`;
  return Array.from({ length: i }, (c, f) => ({
    date: `${d}-${String(f + 1).padStart(2, "0")}`,
    dayNum: f + 1
  }));
}
const Ag = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"], Da = [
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
], Ig = [
  { label: "10:00", startHour: 9, endHour: 12, defaultStart: "10:00", defaultEnd: "10:45" },
  { label: "14:00", startHour: 12, endHour: 16, defaultStart: "14:00", defaultEnd: "14:45" },
  { label: "16:00", startHour: 16, endHour: 20, defaultStart: "16:00", defaultEnd: "16:45" }
], Pg = {
  "NEEDS-ACTION": "待对方应答",
  ACCEPTED: "已接受",
  DECLINED: "已拒绝",
  TENTATIVE: "暂定",
  CANCELLED: "已取消"
};
function Rg(t) {
  const e = Number.parseInt(t.split(":")[0] || "10", 10);
  return Number.isNaN(e) ? 10 : e;
}
function pd(t, e) {
  if (lr(t))
    return "bg-[var(--muted)] border-l-[var(--faint-foreground)] text-[var(--muted-foreground)]";
  if (t.status === "cancelled")
    return "bg-[var(--muted)] border-l-[var(--faint-foreground)] text-[var(--faint-foreground)]";
  if (t.status === "declined")
    return "bg-[var(--destructive-bg)] border-l-[var(--destructive)] text-[var(--destructive-fg)]";
  if (t.ownerType === "bot" || t.layer === "bot") {
    const r = t.ownerBotId ? e.get(t.ownerBotId) ?? 0 : 0;
    return Da[r % Da.length].pill;
  }
  return "bg-[var(--info-bg)] border-l-[var(--tone-sky)] text-[var(--info-fg)]";
}
function fa(t) {
  return lr(t) ? "忙碌（私人日历）" : t.title;
}
function hd(t) {
  return lr(t) ? t.busyStatus === "OOO" ? "对外仅显不可用（外出）" : t.busyStatus === "TENTATIVE" ? "对外仅显不可用（暂定）" : "对外仅显不可用" : t.statusLabel;
}
function Og({ refreshSignal: t = 0 }) {
  const {
    adapter: e,
    controlPlaneHealth: r,
    externalReadOnlyDeadlines: n,
    milestoneSourceDisconnected: o,
    resolvedTheme: i,
    hostTokensInherited: d
  } = Tn(), c = i ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), f = d ?? !1, u = r.status === "offline", h = He(() => Sg(), []), v = He(() => Eg(h), [h]), [m, k] = w(null), [p, g] = w([]), [_, S] = w([]), [M, j] = w("week"), [L, C] = w(0), [A, T] = w(v), [D, J] = w(!0), [ie, be] = w(!0), [B, ke] = w({}), [X, G] = w("ev1"), [ge, xe] = w(null), [ee, Se] = w(!1), [ue, it] = w("create"), [Ee, Ie] = w(void 0), [De, Qe] = w(""), [$, fe] = w(""), [Pe, et] = w(h), [ye, qe] = w("16:00"), [pt, ct] = w("16:45"), [Fe, Ce] = w("GMT+8"), [Ue, P] = w(""), [F, we] = w("human"), [We, Ge] = w(null), [ot, xt] = w(!1), [R, Z] = w(""), [oe, ce] = w(null), Ke = He(() => e.mode === "http" ? Bn(v, L * 7) : L === 0 ? void 0 : Bn(A, L * 7), [e.mode, v, A, L]), $e = He(
    () => Ke ?? (m == null ? void 0 : m.weekStart) ?? v,
    [Ke, m == null ? void 0 : m.weekStart, v]
  ), Ze = He(
    () => Ag.map((E, Q) => {
      const ae = Bn($e, Q);
      return { date: ae, weekday: E, dayNum: ae.slice(8, 10) };
    }),
    [$e]
  ), Ye = He(() => Tg($e), [$e]), Tt = He(() => {
    const [E, Q] = $e.split("-");
    return `${E}年 ${Number.parseInt(Q || "1", 10)}月`;
  }, [$e]), ht = He(
    () => new Map(_.map((E, Q) => [E.id, Q])),
    [_]
  ), Je = mt(async () => {
    try {
      const [E, Q, ae] = await Promise.all([
        e.getCalendarWeek(Ke),
        e.listContacts({ group: "all" }),
        e.listBots().catch(() => [])
      ]);
      k(E), L === 0 && E.weekStart && T(E.weekStart);
      const K = Q.filter((ze) => ze.group !== "internal_bot");
      g(K);
      const lt = ae.filter((ze) => ze.status === "active");
      S(lt), ke((ze) => {
        const ft = { ...ze };
        for (const U of lt)
          U.id in ft || (ft[U.id] = !0);
        return ft;
      }), Z(
        (ze) => {
          var ft;
          return ze && K.some((U) => U.id === ze) ? ze : ((ft = K[0]) == null ? void 0 : ft.id) ?? "";
        }
      ), G(
        (ze) => {
          var ft;
          return ze && E.events.some((U) => U.id === ze) ? ze : ((ft = E.events[0]) == null ? void 0 : ft.id) ?? null;
        }
      );
    } catch (E) {
      xe({
        tone: "warn",
        text: E instanceof Error ? E.message : "加载日历数据失败，请稍后重试"
      });
    }
  }, [e, Ke, L]);
  at(() => {
    Je();
  }, [Je, t]);
  const Be = mt(
    async (E) => {
      var Q;
      if (E)
        try {
          const ae = p.find((ze) => ze.id === E), K = (Q = ae == null ? void 0 : ae.identifiers.find(
            (ze) => ze.status === "primary" && ze.verifiedByReview
          )) == null ? void 0 : Q.email, lt = await e.getExternalAvailabilityPreview({
            contactId: E,
            inviteeEmail: K,
            weekStart: $e
          });
          ce(lt);
        } catch (ae) {
          xe({
            tone: "warn",
            text: ae instanceof Error ? ae.message : "加载外部忙闲预览失败，请稍后重试"
          });
        }
    },
    [e, p, $e]
  );
  at(() => {
    ot && R && Be(R);
  }, [ot, R, Be, m == null ? void 0 : m.privateAuthState]);
  const It = He(
    () => n ?? (m == null ? void 0 : m.readOnlyDeadlines) ?? [],
    [n, m == null ? void 0 : m.readOnlyDeadlines]
  ), Ot = He(() => m ? m.events.filter((E) => lr(E) ? ie : E.ownerType === "bot" || E.layer === "bot" ? E.ownerBotId && E.ownerBotId in B ? B[E.ownerBotId] : Object.values(B).length === 0 || Object.values(B).some(Boolean) : D) : [], [m, D, ie, B]), Le = He(
    () => (m == null ? void 0 : m.events.find((E) => E.id === X)) ?? null,
    [m, X]
  ), bt = He(
    () => Ro($),
    [$]
  ), O = (E = $e, Q = "10:00", ae = "10:45") => {
    u || (it("create"), Ie(void 0), Qe(""), fe(""), et(E), qe(Q), ct(ae), Ce("GMT+8"), P(""), we("human"), Ge(null), Se(!0));
  }, te = (E, Q) => {
    u || (it(Q), Ie(E.id), Qe(E.title), fe(E.attendeeEmail || ""), et(E.date), qe("16:00"), ct("16:45"), Ce(E.timezone || "GMT+8"), P(""), Ge(null), Se(!0));
  }, Ne = async () => {
    if (u) return;
    if (Ge(null), !De.trim()) {
      Ge("请填写日程标题");
      return;
    }
    const E = Ro($);
    if (!E.valid) {
      Ge(E.error || "单家隔离邀约每次仅可填写 1 个受邀邮箱");
      return;
    }
    try {
      const Q = ue === "create" && F !== "human", ae = await e.validateAndSendCalendarProposal({
        mode: ue,
        eventId: Ee,
        title: De.trim(),
        attendeeEmail: E.email,
        date: Pe,
        startTime: ye,
        endTime: pt,
        timezone: Fe,
        note: Ue.trim() || void 0,
        ownerType: Q ? "bot" : "human",
        ownerBotId: Q ? F : void 0,
        externalDeadlines: n
      });
      Se(!1), await Je(), ae.deadlineConflictWarning ? xe({ tone: "warn", text: ae.deadlineConflictWarning }) : ae.emailNotification ? xe({
        tone: "info",
        text: `已发送单家隔离邮件通知至 ${ae.emailNotification.to}：${ae.emailNotification.subject}`
      }) : xe({ tone: "info", text: "日程已保存并更新至周/月视图。" });
    } catch (Q) {
      Ge(Q instanceof Error ? Q.message : "保存日程失败");
    }
  }, st = async (E, Q) => {
    if (!u)
      try {
        const ae = await e.validateAndSendCalendarProposal({
          mode: Q,
          eventId: E.id,
          title: E.title,
          attendeeEmail: E.attendeeEmail,
          date: E.date,
          startTime: E.startTime,
          endTime: E.endTime,
          timezone: E.timezone,
          externalDeadlines: n
        });
        await Je(), xe({
          tone: "info",
          text: ae.emailNotification ? `${Q === "decline" ? "已拒绝该时段（未接受）" : "已取消该日程"}，并发送通知至 ${ae.emailNotification.to}：${ae.emailNotification.timeSummary}` : Q === "decline" ? "已拒绝该时段（未接受）" : "已取消该日程"
        });
      } catch (ae) {
        xe({
          tone: "warn",
          text: ae instanceof Error ? ae.message : "操作未能完成"
        });
      }
  }, pe = M === "month" ? Tt : `${Ze[0].date} – ${Ze[Ze.length - 1].date}`, wt = He(() => {
    const E = Bn($e, -7);
    return Array.from({ length: 14 }, (Q, ae) => {
      const K = Bn(E, ae);
      return { iso: K, dayNum: Number.parseInt(K.slice(8, 10), 10) };
    });
  }, [$e]);
  return /* @__PURE__ */ s("div", { className: "grid grid-cols-1 lg:grid-cols-[232px_1fr] min-h-0 h-full bg-[var(--background)] text-[var(--foreground)]", children: [
    /* @__PURE__ */ s("aside", { className: "border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] p-3.5 flex flex-col gap-4 overflow-y-auto", children: [
      /* @__PURE__ */ s(
        "button",
        {
          type: "button",
          disabled: u,
          onClick: () => O(
            h >= Ze[0].date && h <= Ze[6].date ? h : $e,
            "10:00",
            "10:45"
          ),
          className: "flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[var(--primary)] px-4 text-[13.5px] font-semibold text-[var(--primary-foreground)] shadow-sm hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
          children: [
            /* @__PURE__ */ a(Gn, { className: "w-4 h-4 shrink-0" }),
            "新建日程"
          ]
        }
      ),
      /* @__PURE__ */ s("div", { children: [
        /* @__PURE__ */ s("div", { className: "flex items-center justify-between px-1 text-xs font-bold text-[var(--sidebar-foreground)] mb-2", children: [
          /* @__PURE__ */ a("span", { children: Tt }),
          /* @__PURE__ */ a("span", { className: "text-[var(--faint-foreground)] font-medium", children: "GMT+8" })
        ] }),
        /* @__PURE__ */ a("div", { className: "grid grid-cols-7 gap-0.5 text-center text-[11px] font-semibold text-[var(--faint-foreground)] mb-1", children: ["一", "二", "三", "四", "五", "六", "日"].map((E) => /* @__PURE__ */ a("span", { children: E }, E)) }),
        /* @__PURE__ */ a("div", { className: "grid grid-cols-7 gap-0.5 text-center text-[11px]", children: wt.map((E) => {
          const Q = E.iso === h, ae = E.iso >= Ze[0].date && E.iso <= Ze[Ze.length - 1].date;
          return /* @__PURE__ */ a(
            "span",
            {
              className: `rounded-full py-1 tabular-nums ${Q ? "bg-[var(--primary)] font-bold text-[var(--primary-foreground)]" : ae ? "bg-[var(--sidebar-accent)] font-semibold text-[var(--sidebar-accent-foreground)]" : "text-[var(--muted-foreground)]"}`,
              children: E.dayNum
            },
            E.iso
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
                onChange: (E) => J(E.target.checked),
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
                    checked: ie,
                    onChange: (E) => be(E.target.checked),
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
        _.length === 0 ? /* @__PURE__ */ a("div", { className: "px-2.5 text-[11px] text-[var(--faint-foreground)]", children: "暂无运行中的 Bot 日历" }) : /* @__PURE__ */ a("div", { className: "space-y-1.5 px-1 text-xs text-[var(--sidebar-foreground)]", children: _.map((E, Q) => {
          const ae = Da[Q % Da.length];
          return /* @__PURE__ */ s("label", { className: "flex items-center gap-2 cursor-pointer min-w-0", children: [
            /* @__PURE__ */ a(
              "input",
              {
                type: "checkbox",
                checked: B[E.id] ?? !0,
                onChange: (K) => ke((lt) => ({ ...lt, [E.id]: K.target.checked })),
                className: "shrink-0"
              }
            ),
            /* @__PURE__ */ a(
              "span",
              {
                className: "w-2.5 h-2.5 rounded-full shrink-0",
                style: { backgroundColor: ae.dot }
              }
            ),
            /* @__PURE__ */ a("span", { className: "truncate", children: E.name })
          ] }, E.id);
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
              onClick: () => C(0),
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
                onClick: () => C((E) => E - 1),
                className: "p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                children: /* @__PURE__ */ a(Jp, { className: "w-4 h-4 shrink-0" })
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "下一周期",
                onClick: () => C((E) => E + 1),
                className: "p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                children: /* @__PURE__ */ a(eh, { className: "w-4 h-4 shrink-0" })
              }
            )
          ] }),
          /* @__PURE__ */ a("h2", { className: "text-[13.5px] font-semibold text-[var(--foreground)]", children: pe }),
          /* @__PURE__ */ a("span", { className: "text-xs text-[var(--faint-foreground)]", children: "北京时间 (GMT+8)" }),
          o && /* @__PURE__ */ a("span", { className: "rounded-full border border-[var(--border)] bg-[var(--muted)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted-foreground)]", children: "任务源暂未连通" })
        ] }),
        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
          /* @__PURE__ */ s("div", { className: "inline-flex rounded-[10px] border border-[var(--border)] bg-[var(--muted)] p-0.5 text-xs", children: [
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                onClick: () => j("week"),
                className: `rounded-[8px] px-2.5 py-1 font-semibold whitespace-nowrap shrink-0 ${M === "week" ? "bg-[var(--card)] text-[var(--foreground)] shadow-sm" : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"}`,
                children: "周视图"
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                onClick: () => j("month"),
                className: `rounded-[8px] px-2.5 py-1 font-semibold whitespace-nowrap shrink-0 ${M === "month" ? "bg-[var(--card)] text-[var(--foreground)] shadow-sm" : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"}`,
                children: "月视图"
              }
            )
          ] }),
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => xt(!0),
              className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--jade-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Za, { className: "w-3.5 h-3.5 shrink-0" }),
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
              /* @__PURE__ */ a(Sn, { className: "w-4 h-4 text-[var(--warning)] shrink-0" }),
              /* @__PURE__ */ s("span", { children: [
                "私人日历读取授权已撤销：未排程时段当前为 ",
                /* @__PURE__ */ a("strong", { children: "可用性未知" }),
                "，系统绝不会对外推荐为空闲。"
              ] })
            ]
          }
        ),
        ge && /* @__PURE__ */ s(
          "div",
          {
            role: "status",
            "data-testid": "calendar-banner",
            className: `flex items-start justify-between gap-2 rounded-[14px] border px-3.5 py-2.5 text-xs ${ge.tone === "warn" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]"}`,
            children: [
              /* @__PURE__ */ a("span", { className: "min-w-0 leading-relaxed", children: ge.text }),
              /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  "aria-label": "关闭提示",
                  onClick: () => xe(null),
                  className: "rounded-md p-0.5 opacity-75 hover:opacity-100 whitespace-nowrap shrink-0",
                  children: /* @__PURE__ */ a(Pt, { className: "w-3.5 h-3.5 shrink-0" })
                }
              )
            ]
          }
        ),
        M === "week" ? /* @__PURE__ */ s("div", { className: "grid grid-cols-[54px_repeat(7,minmax(0,1fr))] rounded-[14px] border border-[var(--border)] bg-[var(--card)] overflow-hidden flex-1", children: [
          /* @__PURE__ */ a("div", { className: "flex items-center justify-center border-b border-r border-[var(--border)] bg-[var(--dialog)] text-[11px] text-[var(--faint-foreground)]", children: "时间" }),
          Ze.map((E) => {
            const Q = It.find((K) => K.date === E.date), ae = E.date === h;
            return /* @__PURE__ */ s(
              "div",
              {
                className: `min-w-0 border-b border-r border-[var(--border)] px-1.5 py-2.5 text-center ${ae ? "bg-[var(--primary-soft)]" : "bg-[var(--dialog)]"}`,
                children: [
                  /* @__PURE__ */ s(
                    "div",
                    {
                      className: `text-[11px] truncate ${ae ? "font-bold text-[var(--gold-fg)]" : "text-[var(--muted-foreground)]"}`,
                      children: [
                        E.weekday,
                        ae ? " · 今天" : ""
                      ]
                    }
                  ),
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: `text-base font-bold tabular-nums ${ae ? "text-[var(--gold-fg)]" : "text-[var(--foreground)]"}`,
                      children: E.dayNum
                    }
                  ),
                  Q && /* @__PURE__ */ s(
                    "div",
                    {
                      "data-testid": "readonly-deadline-marker",
                      title: Q.title,
                      className: "mt-1 inline-flex max-w-full flex-col items-center gap-0.5 rounded-[8px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--warning-fg)] overflow-hidden",
                      children: [
                        /* @__PURE__ */ s("span", { className: "inline-flex max-w-full items-center gap-1 truncate", children: [
                          /* @__PURE__ */ a(Oh, { className: "w-2.5 h-2.5 shrink-0" }),
                          /* @__PURE__ */ s("span", { className: "truncate", children: [
                            Q.time,
                            " 截标截止"
                          ] })
                        ] }),
                        Q.title && !Q.title.includes("截标截止") && /* @__PURE__ */ a("span", { className: "text-[9.5px] font-normal opacity-90 truncate max-w-full", children: Q.title })
                      ]
                    }
                  )
                ]
              },
              E.date
            );
          }),
          Ig.map((E) => /* @__PURE__ */ s("div", { className: "contents", children: [
            /* @__PURE__ */ a("div", { className: "border-b border-r border-[var(--border)] bg-[var(--dialog)]/50 px-2 py-3 text-right text-[11px] text-[var(--faint-foreground)] tabular-nums", children: E.label }),
            Ze.map((Q) => {
              const ae = Ot.filter((K) => {
                if (K.date !== Q.date) return !1;
                const lt = Rg(K.startTime);
                return lt >= E.startHour && lt < E.endHour;
              });
              return /* @__PURE__ */ a(
                "div",
                {
                  role: "button",
                  tabIndex: 0,
                  "aria-label": `空白时段 ${Q.date} ${E.defaultStart}`,
                  onClick: (K) => {
                    K.target === K.currentTarget && !u && O(Q.date, E.defaultStart, E.defaultEnd);
                  },
                  onKeyDown: (K) => {
                    (K.key === "Enter" || K.key === " ") && K.target === K.currentTarget && !u && (K.preventDefault(), O(Q.date, E.defaultStart, E.defaultEnd));
                  },
                  className: "min-w-0 min-h-[96px] border-b border-r border-[var(--border)] p-1.5 hover:bg-[var(--muted)]/60 space-y-1.5 overflow-hidden",
                  children: ae.map((K) => {
                    const lt = !lr(K) && K.status === "cancelled", ze = `${K.startTime}–${K.endTime} · ${hd(K)}`;
                    return /* @__PURE__ */ s(
                      "button",
                      {
                        type: "button",
                        onClick: (ft) => {
                          ft.stopPropagation(), G(K.id);
                        },
                        className: `block w-full min-w-0 text-left rounded-[8px] border-l-[3px] px-2 py-1.5 text-xs overflow-hidden ${pd(
                          K,
                          ht
                        )} ${X === K.id ? "ring-2 ring-[var(--ring)]" : ""}`,
                        children: [
                          /* @__PURE__ */ s(
                            "div",
                            {
                              title: fa(K),
                              className: `font-bold truncate ${lt ? "line-through" : ""}`,
                              children: [
                                lt ? "[已取消] " : "",
                                fa(K)
                              ]
                            }
                          ),
                          /* @__PURE__ */ a(
                            "div",
                            {
                              title: ze,
                              className: "text-[10.5px] opacity-85 truncate",
                              children: ze
                            }
                          )
                        ]
                      },
                      K.id
                    );
                  })
                },
                `${Q.date}-${E.label}`
              );
            })
          ] }, E.label))
        ] }) : /* @__PURE__ */ s("div", { className: "grid grid-cols-7 rounded-[14px] border border-[var(--border)] bg-[var(--card)] overflow-hidden flex-1", children: [
          ["周一", "周二", "周三", "周四", "周五", "周六", "周日"].map((E) => /* @__PURE__ */ a(
            "div",
            {
              className: "border-b border-r border-[var(--border)] bg-[var(--dialog)] py-2 text-center text-xs font-semibold text-[var(--muted-foreground)]",
              children: E
            },
            E
          )),
          Ye.map((E) => {
            const Q = Ot.filter((K) => K.date === E.date), ae = It.find((K) => K.date === E.date);
            return /* @__PURE__ */ s(
              "div",
              {
                className: "min-w-0 min-h-[82px] border-b border-r border-[var(--border)] p-1.5 text-xs space-y-1 overflow-hidden",
                children: [
                  /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-1", children: [
                    /* @__PURE__ */ a("span", { className: "font-semibold text-[var(--foreground)] tabular-nums", children: E.dayNum }),
                    ae && /* @__PURE__ */ s("span", { className: "rounded bg-[var(--warning-bg)] px-1 text-[10px] font-semibold text-[var(--warning-fg)] truncate max-w-full", children: [
                      ae.time,
                      " 截止"
                    ] })
                  ] }),
                  Q.map((K) => {
                    const lt = !lr(K) && K.status === "cancelled";
                    return /* @__PURE__ */ s(
                      "button",
                      {
                        type: "button",
                        onClick: () => G(K.id),
                        className: `block w-full truncate rounded px-1.5 py-0.5 text-left text-[11px] border-l-2 ${pd(
                          K,
                          ht
                        )} ${lt ? "line-through" : ""}`,
                        children: [
                          lt ? "[已取消] " : "",
                          K.startTime,
                          " ",
                          fa(K)
                        ]
                      },
                      K.id
                    );
                  })
                ]
              },
              E.date
            );
          })
        ] }),
        Le && /* @__PURE__ */ s(
          "div",
          {
            "data-testid": "calendar-event-detail",
            className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)] flex flex-wrap items-start justify-between gap-4",
            children: [
              /* @__PURE__ */ s("div", { className: "space-y-1 min-w-0 flex-1", children: [
                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
                  /* @__PURE__ */ a(Gp, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                  /* @__PURE__ */ a("span", { className: "text-sm font-bold text-[var(--foreground)]", children: fa(Le) }),
                  /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--muted)] px-2.5 py-0.5 text-xs font-medium text-[var(--muted-foreground)]", children: hd(Le) })
                ] }),
                /* @__PURE__ */ s("div", { className: "text-xs text-[var(--muted-foreground)]", children: [
                  "时间：",
                  Le.date,
                  " ",
                  Le.startTime,
                  "–",
                  Le.endTime,
                  " (",
                  Le.timezone,
                  ")",
                  !lr(Le) && Le.attendeeEmail ? ` ｜ 受邀方：${Le.attendeeEmail}` : ""
                ] }),
                lr(Le) ? /* @__PURE__ */ a("p", { className: "text-xs text-[var(--muted-foreground)]", children: "来源：本人私人日历（仅同步忙闲状态，绝不记录或展示具体事项名称，且无外发邮件入口）。" }) : /* @__PURE__ */ s(Gt, { children: [
                  /* @__PURE__ */ a("p", { className: "text-xs text-[var(--muted-foreground)]", children: Le.detail }),
                  /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--faint-foreground)]", children: [
                    "邀请应答：",
                    Pg[Le.imip_partstat],
                    " ｜ 会期状态：",
                    Le.confirmed_status === "confirmed" ? "已确认" : Le.confirmed_status === "declined" ? "已拒绝" : Le.confirmed_status === "cancelled" ? "已取消" : "待确认"
                  ] }),
                  Le.lastEmailNotification && /* @__PURE__ */ s("div", { className: "mt-1.5 rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-2.5 py-1.5 text-[11.5px] text-[var(--info-fg)]", children: [
                    "已发通知至 ",
                    Le.lastEmailNotification.to,
                    "：",
                    Le.lastEmailNotification.subject,
                    "（",
                    Le.lastEmailNotification.timeSummary,
                    "）"
                  ] })
                ] })
              ] }),
              !lr(Le) && Le.canSendEmail ? /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => te(Le, "reschedule"),
                    className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: "改期"
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => te(Le, "counter"),
                    className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: "另提时段"
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => void st(Le, "decline"),
                    className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--warning-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: "拒绝"
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => void st(Le, "cancel"),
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
    /* @__PURE__ */ a(Xt, { open: ee, onOpenChange: Se, children: /* @__PURE__ */ a(Kt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": c,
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
              children: /* @__PURE__ */ s(
                Jt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[92vw] max-w-md max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ a(Qt, { className: "text-sm font-bold text-[var(--foreground)]", children: ue === "create" ? "新建日程" : ue === "reschedule" ? "改期提议（保留原时段）" : "另提可选时段" }),
                      /* @__PURE__ */ a(Mt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭日程窗口",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Pt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    /* @__PURE__ */ s("div", { className: "p-5 space-y-3", children: [
                      ue === "create" && /* @__PURE__ */ s("div", { children: [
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
                            value: F,
                            onChange: (E) => we(E.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                            children: [
                              /* @__PURE__ */ a("option", { value: "human", children: "我自己（个人工作日程）" }),
                              _.map((E) => /* @__PURE__ */ s("option", { value: E.id, children: [
                                "名下 Bot：",
                                E.name,
                                "（",
                                E.mailbox,
                                "）"
                              ] }, E.id))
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
                            value: De,
                            onChange: (E) => Qe(E.target.value),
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
                            value: $,
                            onChange: (E) => {
                              fe(E.target.value), Ge(null);
                            },
                            placeholder: "例如：quote@beichen.example",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        ),
                        !bt.valid && /* @__PURE__ */ a("div", { role: "alert", className: "mt-1 text-xs text-[var(--destructive)] font-medium", children: bt.error })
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
                              value: Pe,
                              onChange: (E) => et(E.target.value),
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
                              value: Fe,
                              onChange: (E) => Ce(E.target.value),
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
                              value: ye,
                              onChange: (E) => qe(E.target.value),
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
                              value: pt,
                              onChange: (E) => ct(E.target.value),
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
                            value: Ue,
                            onChange: (E) => P(E.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      We && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-xs text-[var(--destructive-fg)]",
                          children: We
                        }
                      ),
                      /* @__PURE__ */ s("div", { className: "flex justify-end gap-2 pt-2", children: [
                        /* @__PURE__ */ a(Mt, { asChild: !0, children: /* @__PURE__ */ a(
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
                            disabled: u || !bt.valid,
                            onClick: () => void Ne(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
                            children: ue === "create" ? "创建并发送邀请" : "提交新时段并通知"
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
    /* @__PURE__ */ a(Xt, { open: ot, onOpenChange: xt, children: /* @__PURE__ */ a(Kt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": c,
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
              children: /* @__PURE__ */ s(
                Jt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[92vw] max-w-lg max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ a(Qt, { className: "text-sm font-bold text-[var(--foreground)]", children: "外部受邀人看到的忙闲视图（按受邀人隔离预览）" }),
                      /* @__PURE__ */ a(Mt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭忙闲预览",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Pt, { className: "w-4 h-4 shrink-0" })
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
                            value: R,
                            onChange: (E) => Z(E.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                            children: p.map((E) => {
                              var ae;
                              const Q = E.identifiers.find(
                                (K) => K.status === "primary" && K.verifiedByReview
                              );
                              return /* @__PURE__ */ s("option", { value: E.id, children: [
                                E.name,
                                " · ",
                                (Q == null ? void 0 : Q.email) || ((ae = E.identifiers[0]) == null ? void 0 : ae.email)
                              ] }, E.id);
                            })
                          }
                        )
                      ] }),
                      oe && /* @__PURE__ */ s("div", { "data-testid": "external-preview-output", className: "space-y-3", children: [
                        /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2.5 text-xs text-[var(--info-fg)]", children: oe.privacySummary }),
                        /* @__PURE__ */ a("div", { className: "space-y-2", children: oe.slots.map((E) => /* @__PURE__ */ s(
                          "div",
                          {
                            className: "flex items-center justify-between gap-2 rounded-[10px] border border-[var(--border)] bg-[var(--background)] px-3.5 py-2.5 text-xs",
                            children: [
                              /* @__PURE__ */ s("span", { className: "font-medium text-[var(--foreground)]", children: [
                                E.dayLabel,
                                " ",
                                E.startTime,
                                "–",
                                E.endTime
                              ] }),
                              /* @__PURE__ */ a(
                                "span",
                                {
                                  className: `rounded-full px-2.5 py-0.5 font-semibold shrink-0 ${E.availability === "available" ? "bg-[var(--success-bg)] text-[var(--success-fg)]" : E.availability === "proposed" ? "bg-[var(--info-bg)] text-[var(--info-fg)]" : E.availability === "unknown" ? "bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "bg-[var(--muted)] text-[var(--muted-foreground)]"}`,
                                  children: E.displayText
                                }
                              )
                            ]
                          },
                          `${E.date}-${E.startTime}`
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
function $g(t) {
  switch (t) {
    case "internal_bot":
      return {
        label: "内部 Bot",
        icon: /* @__PURE__ */ a(nn, { className: "w-3.5 h-3.5 text-[var(--jade-fg)] shrink-0" }),
        cls: "bg-[var(--jade-bg)] border-[var(--jade-border)] text-[var(--jade-fg)]"
      };
    case "external_bot":
      return {
        label: "外部 Bot",
        icon: /* @__PURE__ */ a(nn, { className: "w-3.5 h-3.5 text-[var(--tone-sky)] shrink-0" }),
        cls: "bg-[var(--info-bg)] border-[var(--info-border)] text-[var(--info-fg)]"
      };
    case "organization":
      return {
        label: "企业邮箱",
        icon: /* @__PURE__ */ a(Si, { className: "w-3.5 h-3.5 text-[var(--muted-foreground)] shrink-0" }),
        cls: "bg-[var(--muted)] border-[var(--border)] text-[var(--muted-foreground)]"
      };
    case "person":
      return {
        label: "个人",
        icon: /* @__PURE__ */ a(Ev, { className: "w-3.5 h-3.5 text-[var(--muted-foreground)] shrink-0" }),
        cls: "bg-[var(--muted)] border-[var(--border)] text-[var(--muted-foreground)]"
      };
  }
}
function vd({ refreshSignal: t = 0 }) {
  const {
    adapter: e,
    controlPlaneHealth: r,
    globalSearch: n,
    setGlobalSearch: o,
    openCompose: i,
    navigateToApp: d,
    navigationParams: c,
    clearNavigationParams: f
  } = Tn(), u = r.status === "offline", [h, v] = w("all"), [m, k] = w([]), [p, g] = w({ all: 0, vendor: 0, internal_bot: 0, bot: 0 }), [_, S] = w(null), [M, j] = w(!1), [L, C] = w(!1), [A, T] = w(""), [D, J] = w("2026-12-18"), [ie, be] = w(""), [B, ke] = w(null), X = mt(async () => {
    const [$, fe] = await Promise.all([
      e.listContacts({ group: "all" }),
      e.listContacts({ group: h, search: n })
    ]);
    g({
      all: $.length,
      vendor: $.filter((Pe) => Pe.group === "vendor").length,
      internal_bot: $.filter((Pe) => Pe.group === "internal_bot").length,
      bot: $.filter((Pe) => Pe.group === "bot").length
    }), k(fe), S((Pe) => fe.length === 0 ? null : c != null && c.returnToContactId && fe.some((et) => et.id === c.returnToContactId) ? c.returnToContactId : Pe && fe.some((et) => et.id === Pe) ? Pe : fe[0].id);
  }, [e, h, n, c == null ? void 0 : c.returnToContactId]);
  at(() => {
    X();
  }, [X, t]);
  const G = He(
    () => m.find(($) => $.id === _) ?? null,
    [m, _]
  ), ge = He(() => G ? G.identifiers.find(($) => $.status === "primary" && $.verifiedByReview) ?? G.identifiers.find(($) => $.verifiedByReview) ?? null : null, [G]), xe = He(
    () => (G == null ? void 0 : G.identifiers.filter(($) => $.verifiedByReview).length) ?? 0,
    [G]
  ), ee = async () => {
    if (!(!G || !A.trim() || u))
      try {
        await e.addContactIdentifier(G.id, {
          email: A.trim(),
          effectiveFrom: D,
          note: ie.trim() || void 0
        }), C(!1), T(""), be(""), ke("已登记新邮箱（状态：待复核）。未完成复核前，系统不会自动改投至新地址。"), await X();
      } catch ($) {
        ke($ instanceof Error ? $.message : "添加失败");
      }
  }, Se = async ($, fe) => {
    if (!(!G || u))
      try {
        await e.reviewContactIdentifier(G.id, $, fe), ke(
          fe === "approve_primary" ? "已完成独立复核：新邮箱已设为当前投递地址，原邮箱保留为历史记录。" : "已解除该邮箱关联。"
        ), await X();
      } catch (Pe) {
        ke(Pe instanceof Error ? Pe.message : "操作失败");
      }
  }, ue = n.trim(), it = ue.length > 0, Ee = p.all === 0 && m.length === 0 && !it, Ie = p.all > 0 && m.length === 0 && !it, De = Ee || Ie, Qe = {
    all: "全部联系人",
    vendor: "外部联系人",
    internal_bot: "内部 Bot（本企业）",
    bot: "外部 Bot"
  };
  return /* @__PURE__ */ s(
    "div",
    {
      className: `grid grid-cols-1 ${De ? "lg:grid-cols-[232px_1fr]" : "lg:grid-cols-[232px_1fr_360px]"} min-h-0 h-full bg-[var(--background)] text-[var(--foreground)]`,
      children: [
        /* @__PURE__ */ s(
          "nav",
          {
            "aria-label": "联系人分组",
            className: "border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] p-3.5 flex flex-col overflow-y-auto",
            children: [
              /* @__PURE__ */ a("div", { className: "mb-1.5 px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "通讯录分组" }),
              /* @__PURE__ */ a("div", { className: "space-y-0.5", children: [
                { id: "all", label: "全部联系人", count: p.all, icon: ba },
                { id: "vendor", label: "外部联系人", count: p.vendor, icon: Si },
                {
                  id: "internal_bot",
                  label: "内部 Bot（本企业）",
                  count: p.internal_bot,
                  icon: nn
                },
                { id: "bot", label: "外部 Bot", count: p.bot, icon: xh }
              ].map(($) => {
                const fe = $.icon, Pe = h === $.id;
                return /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    "aria-current": Pe ? "page" : void 0,
                    onClick: () => {
                      f(), v($.id), ke(null);
                    },
                    className: `flex h-9 w-full items-center justify-between gap-2 rounded-[10px] px-2.5 text-[13px] whitespace-nowrap shrink-0 ${Pe ? "bg-[var(--sidebar-accent)] font-bold text-[var(--sidebar-accent-foreground)]" : "font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)]"}`,
                    children: [
                      /* @__PURE__ */ s("span", { className: "flex items-center gap-2.5 min-w-0", children: [
                        /* @__PURE__ */ a(
                          fe,
                          {
                            className: `w-4 h-4 shrink-0 ${Pe ? "text-[var(--sidebar-accent-foreground)]" : "text-[var(--faint-foreground)]"}`
                          }
                        ),
                        /* @__PURE__ */ a("span", { className: "truncate", children: $.label })
                      ] }),
                      /* @__PURE__ */ a(
                        "span",
                        {
                          className: `text-[11.5px] font-semibold tabular-nums shrink-0 ${Pe ? "text-[var(--sidebar-accent-foreground)]" : "text-[var(--faint-foreground)]"}`,
                          children: $.count
                        }
                      )
                    ]
                  },
                  $.id
                );
              }) })
            ]
          }
        ),
        /* @__PURE__ */ s(
          "div",
          {
            className: `${De ? "" : "border-r border-[var(--border)]"} bg-[var(--background)] flex flex-col min-w-0 min-h-0`,
            children: [
              /* @__PURE__ */ s("div", { className: "flex h-12 shrink-0 items-center justify-between border-b border-[var(--border)] px-4", children: [
                /* @__PURE__ */ a("strong", { className: "text-[13.5px] font-semibold text-[var(--foreground)]", children: "联系人列表" }),
                /* @__PURE__ */ s("span", { className: "text-xs text-[var(--muted-foreground)] tabular-nums", children: [
                  "共 ",
                  m.length,
                  " 位联系人"
                ] })
              ] }),
              /* @__PURE__ */ a("div", { className: "divide-y divide-[var(--border)] overflow-y-auto flex-1 min-h-0 flex flex-col", children: m.length === 0 ? Ee ? /* @__PURE__ */ a(
                "div",
                {
                  "data-testid": "contacts-empty-state",
                  className: "flex flex-1 items-center justify-center p-8",
                  children: /* @__PURE__ */ s("div", { className: "w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] px-6 py-8 text-center shadow-[var(--shadow-card)] space-y-3", children: [
                    /* @__PURE__ */ a("div", { className: "mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full bg-[var(--muted)] text-[var(--muted-foreground)]", children: /* @__PURE__ */ a(ba, { className: "w-5 h-5" }) }),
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
                          /* @__PURE__ */ a(Pa, { className: "w-3.5 h-3.5 shrink-0" }),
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
                    /* @__PURE__ */ a("div", { className: "mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full bg-[var(--muted)] text-[var(--muted-foreground)]", children: /* @__PURE__ */ a(ba, { className: "w-5 h-5" }) }),
                    /* @__PURE__ */ s("div", { className: "space-y-1.5", children: [
                      /* @__PURE__ */ s("div", { className: "text-sm font-semibold text-[var(--foreground)]", children: [
                        "「",
                        Qe[h],
                        "」暂无联系人"
                      ] }),
                      /* @__PURE__ */ a("p", { className: "text-xs leading-relaxed text-[var(--muted-foreground)]", children: "当前分组下暂无联系人记录，可切换至全部联系人查看已有通讯录。" })
                    ] }),
                    /* @__PURE__ */ a("div", { className: "pt-1", children: /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        onClick: () => {
                          f(), v("all"), ke(null);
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
                        ue,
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
              ) : m.map(($) => {
                const fe = $.id === _, Pe = $.identifiers.find((qe) => qe.status === "primary" && qe.verifiedByReview) ?? $.identifiers.find((qe) => qe.verifiedByReview), et = $.identifiers.some((qe) => qe.status === "pending_review"), ye = $g($.kind);
                return /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    "aria-label": `${$.name}（${$.org}）`,
                    onClick: () => {
                      S($.id), j(!1), C(!1), ke(null);
                    },
                    className: `flex w-full items-center justify-between gap-3 px-4 py-3 text-left ${fe ? "bg-[var(--accent)] border-l-[3px] border-l-[var(--primary)] pl-[13px]" : "bg-transparent hover:bg-[var(--muted)]/60"}`,
                    children: [
                      /* @__PURE__ */ s("div", { className: "flex items-center gap-3 min-w-0", children: [
                        /* @__PURE__ */ a(
                          "span",
                          {
                            className: "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold text-[var(--primary-foreground)]",
                            style: {
                              backgroundColor: $.kind === "internal_bot" ? "var(--tone-jade)" : $.kind === "external_bot" ? "var(--tone-sky)" : "var(--primary)"
                            },
                            children: $.name[0]
                          }
                        ),
                        /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                          /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                            /* @__PURE__ */ a("span", { className: "text-[13.5px] font-bold text-[var(--foreground)] truncate", children: $.name }),
                            /* @__PURE__ */ s(
                              "span",
                              {
                                className: `inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap shrink-0 ${ye.cls}`,
                                children: [
                                  ye.icon,
                                  ye.label
                                ]
                              }
                            ),
                            $.sameNamePeerIds && $.sameNamePeerIds.length > 0 && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--warning-bg)] border border-[var(--warning-border)] px-2 py-0.5 text-[10px] font-medium text-[var(--warning-fg)] whitespace-nowrap shrink-0", children: "同名独立主体" })
                          ] }),
                          /* @__PURE__ */ s("div", { className: "text-xs text-[var(--muted-foreground)] truncate mt-0.5", children: [
                            $.org,
                            " · ",
                            (Pe == null ? void 0 : Pe.email) || "无已复核地址"
                          ] }),
                          et && /* @__PURE__ */ a("div", { className: "text-[11px] font-medium text-[var(--warning)] mt-0.5 truncate", children: "存在待复核新邮箱（未复核前不自动改投）" })
                        ] })
                      ] }),
                      /* @__PURE__ */ a(
                        "span",
                        {
                          title: $.verifyLabel,
                          className: "shrink-0 max-w-[140px] truncate rounded-full border border-[var(--border)] bg-[var(--muted)] px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]",
                          children: $.verifyLabel
                        }
                      )
                    ]
                  },
                  $.id
                );
              }) })
            ]
          }
        ),
        !De && /* @__PURE__ */ a(
          "div",
          {
            className: "bg-[var(--dialog)] p-5 overflow-y-auto min-h-0",
            "aria-label": "联系人详情",
            children: G ? /* @__PURE__ */ s("div", { className: "space-y-4", children: [
              /* @__PURE__ */ s("div", { className: "flex items-center gap-3", children: [
                /* @__PURE__ */ a(
                  "span",
                  {
                    className: "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-base font-bold text-[var(--primary-foreground)]",
                    style: {
                      backgroundColor: G.kind === "internal_bot" ? "var(--tone-jade)" : G.kind === "external_bot" ? "var(--tone-sky)" : "var(--primary)"
                    },
                    children: G.name[0]
                  }
                ),
                /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                  /* @__PURE__ */ a("div", { className: "text-base font-bold text-[var(--foreground)] truncate", children: G.name }),
                  /* @__PURE__ */ s("div", { className: "text-xs text-[var(--muted-foreground)] truncate", children: [
                    G.org,
                    G.roleLabel ? ` · ${G.roleLabel}` : ""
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
                    disabled: !ge,
                    onClick: () => {
                      ge && i({
                        mode: "new",
                        senderMode: "human",
                        to: ge.email,
                        subject: "",
                        body: ""
                      });
                    },
                    className: "inline-flex items-center justify-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(Pa, { className: "w-3.5 h-3.5 shrink-0" }),
                      "写邮件"
                    ]
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => {
                      const $ = G.identifiers.filter((fe) => fe.verifiedByReview).map((fe) => fe.email);
                      d("mail", {
                        confirmedEmailsOnly: $,
                        returnToContactId: G.id
                      });
                    },
                    className: "inline-flex items-center justify-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(Nh, { className: "w-3.5 h-3.5 shrink-0" }),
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
                      G.kind !== "internal_bot" && /* @__PURE__ */ s(
                        "button",
                        {
                          type: "button",
                          disabled: u,
                          onClick: () => C(($) => !$),
                          className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-[11.5px] font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                          children: [
                            /* @__PURE__ */ a(Gn, { className: "w-3.5 h-3.5 shrink-0" }),
                            "添加邮箱"
                          ]
                        }
                      )
                    ] }),
                    /* @__PURE__ */ a("div", { className: "space-y-2", children: G.identifiers.map(($) => {
                      const fe = $.verifiedByReview && xe <= 1;
                      return /* @__PURE__ */ s(
                        "div",
                        {
                          className: `rounded-[10px] border p-2.5 text-xs ${$.status === "pending_review" ? "border-[var(--warning-border)] bg-[var(--warning-bg)]" : $.status === "historical" ? "border-[var(--border)] bg-[var(--muted)]" : "border-[var(--jade-border)] bg-[var(--jade-bg)]"}`,
                          children: [
                            /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
                              /* @__PURE__ */ a("span", { className: "font-mono font-semibold text-[var(--foreground)] break-all", children: $.email }),
                              /* @__PURE__ */ a(
                                "span",
                                {
                                  className: `shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${$.status === "primary" ? "bg-[var(--card)] text-[var(--jade-fg)] border border-[var(--jade-border)]" : $.status === "historical" ? "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--border)]" : "bg-[var(--card)] text-[var(--warning-fg)] border border-[var(--warning-border)]"}`,
                                  children: $.status === "primary" ? "当前投递" : $.status === "historical" ? "历史旧邮箱" : "待复核（不自动改投）"
                                }
                              )
                            ] }),
                            /* @__PURE__ */ s("div", { className: "mt-1 text-[11px] text-[var(--muted-foreground)]", children: [
                              "生效时间：",
                              $.effectiveFrom,
                              $.effectiveUntil ? ` 至 ${$.effectiveUntil}` : " 起"
                            ] }),
                            $.note && /* @__PURE__ */ a("div", { className: "mt-0.5 text-[11px] text-[var(--muted-foreground)]", children: $.note }),
                            /* @__PURE__ */ s("div", { className: "mt-2 flex flex-wrap gap-1.5", children: [
                              $.status === "pending_review" && /* @__PURE__ */ s(
                                "button",
                                {
                                  type: "button",
                                  disabled: u,
                                  onClick: () => void Se($.id, "approve_primary"),
                                  className: "inline-flex items-center gap-1 rounded-[8px] bg-[var(--primary)] px-2.5 py-1 text-[11px] font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                                  children: [
                                    /* @__PURE__ */ a(Ia, { className: "w-3 h-3 shrink-0" }),
                                    "复核通过并启用"
                                  ]
                                }
                              ),
                              !fe && /* @__PURE__ */ s(
                                "button",
                                {
                                  type: "button",
                                  disabled: u,
                                  onClick: () => void Se($.id, "unlink"),
                                  className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                                  children: [
                                    /* @__PURE__ */ a(Nv, { className: "w-3 h-3 shrink-0" }),
                                    "解除关联"
                                  ]
                                }
                              )
                            ] })
                          ]
                        },
                        $.id
                      );
                    }) }),
                    L && G.kind !== "internal_bot" && /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] p-3 space-y-2", children: [
                      /* @__PURE__ */ a("div", { className: "text-xs font-semibold text-[var(--info-fg)]", children: "登记新邮箱（待复核，不会立即改投）" }),
                      /* @__PURE__ */ a(
                        "input",
                        {
                          type: "email",
                          "aria-label": "新邮箱地址",
                          value: A,
                          onChange: ($) => T($.target.value),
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
                          onChange: ($) => J($.target.value),
                          className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                        }
                      ),
                      /* @__PURE__ */ a(
                        "input",
                        {
                          type: "text",
                          "aria-label": "换址备注",
                          value: ie,
                          onChange: ($) => be($.target.value),
                          placeholder: "备注来源（如：对方在邮件中告知换址）",
                          className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                        }
                      ),
                      /* @__PURE__ */ s("div", { className: "flex justify-end gap-2", children: [
                        /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            onClick: () => C(!1),
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                            children: "取消"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            disabled: u,
                            onClick: () => void ee(),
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
                      /* @__PURE__ */ a(Zh, { className: "w-3.5 h-3.5 shrink-0" }),
                      /* @__PURE__ */ a("span", { children: "核验电话" })
                    ] }),
                    G.independentVerificationPhone ? /* @__PURE__ */ s(Gt, { children: [
                      /* @__PURE__ */ a("div", { className: "font-mono text-sm font-bold text-[var(--foreground)]", children: G.independentVerificationPhone.number }),
                      /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--success-fg)] opacity-90", children: [
                        "来源：",
                        G.independentVerificationPhone.source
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
                      /* @__PURE__ */ a(ql, { className: "w-3.5 h-3.5 text-[var(--faint-foreground)] shrink-0" }),
                      /* @__PURE__ */ a("span", { children: "联系电话" })
                    ] }),
                    G.regularPhones.length > 0 ? G.regularPhones.map(($) => /* @__PURE__ */ a("div", { className: "text-[var(--muted-foreground)]", children: $ }, $)) : /* @__PURE__ */ a("div", { className: "text-[var(--faint-foreground)]", children: "暂无记录" })
                  ]
                }
              ),
              /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-3.5 shadow-[var(--shadow-card)] text-xs space-y-2", children: [
                /* @__PURE__ */ a("div", { className: "text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "身份核验" }),
                /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
                  /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-1.5 font-semibold text-[var(--foreground)] min-w-0", children: [
                    Rd(G.verificationLevel) ? /* @__PURE__ */ a(Xa, { className: "w-4 h-4 text-[var(--success)] shrink-0" }) : /* @__PURE__ */ a(Xl, { className: "w-4 h-4 text-[var(--faint-foreground)] shrink-0" }),
                    /* @__PURE__ */ a("span", { className: "truncate", title: G.verifyLabel, children: G.verifyLabel })
                  ] }),
                  /* @__PURE__ */ s(
                    "button",
                    {
                      type: "button",
                      onClick: () => j(($) => !$),
                      className: "inline-flex items-center gap-1 text-[var(--link)] font-medium hover:underline whitespace-nowrap shrink-0",
                      children: [
                        "核验依据",
                        M ? /* @__PURE__ */ a(Ti, { className: "w-3.5 h-3.5 shrink-0" }) : /* @__PURE__ */ a(Ei, { className: "w-3.5 h-3.5 shrink-0" })
                      ]
                    }
                  )
                ] }),
                M && /* @__PURE__ */ a("ul", { className: "list-disc pl-4 space-y-1 text-[var(--muted-foreground)] pt-2 border-t border-[var(--border)]", children: G.verifyEvidence.map(($) => /* @__PURE__ */ a("li", { children: $ }, $)) }),
                /* @__PURE__ */ s("div", { className: "pt-1 text-[var(--muted-foreground)]", children: [
                  "备注：",
                  G.note
                ] })
              ] })
            ] }) : /* @__PURE__ */ s("div", { className: "flex h-full flex-col items-center justify-center text-center text-[var(--faint-foreground)] py-16", children: [
              /* @__PURE__ */ a("div", { className: "text-sm font-medium text-[var(--muted-foreground)]", children: "未选中联系人" }),
              /* @__PURE__ */ a("p", { className: "mt-1 text-xs", children: it ? "当前搜索条件下暂无匹配联系人，请调整或清除搜索词。" : "请选择左侧联系人查看详情。" })
            ] })
          }
        )
      ]
    }
  );
}
const Mg = 512 * 1024, bd = 1080, gd = 648, Dg = {
  org: "企业名称",
  name: "姓名",
  title: "职位",
  mailbox: "邮箱",
  phone: "电话",
  website: "官网",
  boundary: "说明",
  badge: "标识",
  custom: "自定义"
}, xd = {
  left: "左对齐",
  center: "居中对齐",
  right: "右对齐"
};
function wc(t) {
  if (!t || !t.trim()) return !1;
  const e = t.trim();
  return /^https?:\/\//i.test(e) || /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(e);
}
function kc(t, e) {
  var o, i;
  const n = (((i = (o = t.elements.find((d) => d.kind === "org")) == null ? void 0 : o.text) == null ? void 0 : i.trim()) || (e == null ? void 0 : e.trim()) || "企").replace(/^[\s【\[「『(（]+/, "").trim();
  return Array.from(n)[0] || "企";
}
async function jg(t) {
  const e = document.createElement("canvas");
  e.width = bd, e.height = gd;
  const r = e.getContext("2d");
  if (!r)
    throw new Error("当前浏览器环境不支持 Canvas PNG 导出");
  const n = bd / t.width, o = gd / t.height;
  if (r.scale(n, o), t.backgroundGradientEnd) {
    const d = r.createLinearGradient(0, 0, t.width, t.height);
    d.addColorStop(0, t.backgroundColor), d.addColorStop(1, t.backgroundGradientEnd), r.fillStyle = d;
  } else
    r.fillStyle = t.backgroundColor;
  r.fillRect(0, 0, t.width, t.height), t.preset === "classic_split" && (r.fillStyle = t.accentColor, r.fillRect(0, 0, 290, t.height)), r.fillStyle = t.accentBarColor || t.accentColor, r.fillRect(0, 0, t.width, 10);
  const i = () => {
    const d = Math.min(12, Math.round(t.logoSize * 0.22)), c = t.logoX, f = t.logoY, u = t.logoSize;
    r.fillStyle = t.accentColor, r.beginPath(), r.moveTo(c + d, f), r.lineTo(c + u - d, f), r.quadraticCurveTo(c + u, f, c + u, f + d), r.lineTo(c + u, f + u - d), r.quadraticCurveTo(c + u, f + u, c + u - d, f + u), r.lineTo(c + d, f + u), r.quadraticCurveTo(c, f + u, c, f + u - d), r.lineTo(c, f + d), r.quadraticCurveTo(c, f, c + d, f), r.closePath(), r.fill(), r.fillStyle = "#ffffff", r.font = `700 ${Math.round(u * 0.48)}px "PingFang SC", "Microsoft YaHei", sans-serif`, r.textAlign = "center", r.textBaseline = "middle", r.fillText(kc(t), c + u / 2, f + u / 2 + 1);
  };
  if (wc(t.logoUrl))
    try {
      const d = await new Promise((c, f) => {
        const u = new Image();
        u.crossOrigin = "anonymous", u.onload = () => c(u), u.onerror = () => f(new Error("logo load failed")), u.src = t.logoUrl;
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
    for (let v = 0; v < 13; v += 1)
      for (let m = 0; m < 13; m += 1) {
        const k = v < 3 && m < 3 || v < 3 && m > 9 || v > 9 && m < 3, p = (v * 31 + m * 17 + h.length * 7) % 5 < 2;
        (k || p) && r.fillRect(750 + m * u, 340 + v * u, u - 1, u - 1);
      }
  }
  for (const d of t.elements) {
    if (!d.visible) continue;
    const c = d.fontWeight === "bold" ? "700" : d.fontWeight === "semibold" ? "600" : d.fontWeight === "medium" ? "500" : "400";
    r.font = `${c} ${d.fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif`, r.fillStyle = d.color, r.textAlign = d.align, r.textBaseline = "top", r.fillText(d.text, d.x, d.y, 760);
  }
  return r.fillStyle = t.preset === "tech_dark" || t.preset === "brand_gradient" ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.05)", r.fillRect(0, 488, t.width, 52), r.font = '500 14px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif', r.fillStyle = t.preset === "tech_dark" || t.preset === "brand_gradient" ? "#cbd5e1" : "#475569", r.textAlign = "left", r.textBaseline = "middle", r.fillText(t.complianceFootnote, 56, 514, 790), e.toDataURL("image/png");
}
function ri({
  active: t = !0,
  targetType: e,
  initialCanvas: r,
  seedInfo: n,
  canSave: o = !0,
  readOnlyNotice: i,
  adapter: d,
  isOffline: c,
  signatureText: f,
  autoAppendSignature: u,
  onSaveCanvas: h,
  onClose: v
}) {
  const m = ni(Fa), k = d ?? (m == null ? void 0 : m.adapter), p = c ?? (m == null ? void 0 : m.controlPlaneHealth.status) === "offline", [g, _] = w(
    () => r ? structuredClone(r) : pa("minimal_white", n)
  ), [S, M] = w(f ?? ""), [j, L] = w(u ?? !0), C = f !== void 0, [A, T] = w("el_name"), [D, J] = w(!0), [ie, be] = w(""), [B, ke] = w(!1), [X, G] = w(null), [ge, xe] = w([]), [ee, Se] = w(null), [ue, it] = w(!1), [Ee, Ie] = w(null), De = vt(null), Qe = vt(null);
  at(() => {
    var F;
    if (!t) return;
    const P = r ? structuredClone(r) : pa("minimal_white", n);
    _(P), T(((F = P.elements[0]) == null ? void 0 : F.id) || "el_name"), Se(null), Ie(null), f !== void 0 && M(f), u !== void 0 && L(u);
  }, [t, r, n.displayName, n.orgName, f, u]);
  const $ = He(
    () => g.elements.find((P) => P.id === A) ?? g.elements[0] ?? null,
    [g.elements, A]
  ), fe = (P) => {
    $ && _((F) => ({
      ...F,
      elements: F.elements.map(
        (we) => we.id === $.id ? { ...we, ...P } : we
      )
    }));
  }, Pe = (P) => {
    var we;
    const F = pa(P, {
      ...n,
      logoUrl: g.logoUrl
    });
    _(F), T(((we = F.elements[0]) == null ? void 0 : we.id) || "el_name"), Se(null);
  }, et = async () => {
    var P;
    if (!(p || B || !k)) {
      if (!ie.trim()) {
        Ie("请先用一句话描述希望生成的名片风格或行业气质");
        return;
      }
      Ie(null), ke(!0);
      try {
        const F = await k.generateBusinessCardsWithAi({
          prompt: ie.trim(),
          targetType: e,
          orgName: n.orgName,
          displayName: n.displayName,
          roleTitle: n.roleTitle,
          mailbox: n.mailbox,
          verifyPhone: n.verifyPhone,
          website: n.website,
          boundarySummary: n.boundarySummary,
          logoUrl: g.logoUrl
        });
        G(F.engineSource), xe(F.candidates), F.candidates[0] && (_(structuredClone(F.candidates[0].canvas)), T(((P = F.candidates[0].canvas.elements[0]) == null ? void 0 : P.id) || "el_name")), Se(null);
      } catch (F) {
        Ie(F instanceof Error ? F.message : "AI 生成 3 套真名片失败");
      } finally {
        ke(!1);
      }
    }
  }, ye = (P) => {
    var We;
    const F = (We = P.target.files) == null ? void 0 : We[0];
    if (!F) return;
    if (!/^image\/(png|jpeg|webp)$/.test(F.type)) {
      Ie("Logo 仅支持 PNG、JPEG 或 WebP 格式图片");
      return;
    }
    if (F.size > Mg) {
      Ie("Logo 体积不能超过 512KB");
      return;
    }
    const we = new FileReader();
    we.onload = () => {
      typeof we.result == "string" && _((Ge) => ({ ...Ge, logoUrl: we.result }));
    }, we.readAsDataURL(F);
  }, qe = (P, F) => {
    var we, We;
    P.stopPropagation(), T(F.id), Qe.current = {
      elId: F.id,
      startClientX: P.clientX,
      startClientY: P.clientY,
      origX: F.x,
      origY: F.y
    }, (We = (we = P.currentTarget).setPointerCapture) == null || We.call(we, P.pointerId);
  }, pt = (P) => {
    const F = Qe.current, we = De.current;
    if (!F || !we) return;
    const We = we.getBoundingClientRect();
    if (We.width <= 0 || We.height <= 0) return;
    const Ge = (P.clientX - F.startClientX) / We.width * g.width, ot = (P.clientY - F.startClientY) / We.height * g.height;
    let xt = Math.max(0, Math.min(g.width - 40, F.origX + Ge)), R = Math.max(0, Math.min(g.height - 60, F.origY + ot));
    D && (xt = Math.round(xt / 8) * 8, R = Math.round(R / 8) * 8), _((Z) => ({
      ...Z,
      elements: Z.elements.map(
        (oe) => oe.id === F.elId ? { ...oe, x: Math.round(xt), y: Math.round(R) } : oe
      )
    }));
  }, ct = () => {
    Qe.current = null;
  }, Fe = async (P) => {
    Ie(null);
    try {
      const F = await jg(g);
      if (Se(F), P) {
        const we = document.createElement("a");
        we.href = F, we.download = `${n.displayName || "torchlink-card"}-1080x648.png`, we.click();
      }
    } catch (F) {
      Ie(F instanceof Error ? F.message : "导出高清 PNG 名片失败");
    }
  }, Ce = async () => {
    if (!(p || ue || !o)) {
      it(!0), Ie(null);
      try {
        await h(
          g,
          C ? { signatureText: S, autoAppendSignature: j } : void 0
        ), v == null || v();
      } catch (P) {
        Ie(P instanceof Error ? P.message : "保存默认名片失败");
      } finally {
        it(!1);
      }
    }
  }, Ue = g.backgroundGradientEnd ? {
    backgroundImage: `linear-gradient(135deg, ${g.backgroundColor}, ${g.backgroundGradientEnd})`
  } : { backgroundColor: g.backgroundColor };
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
                /* @__PURE__ */ a(Ko, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
                "AI 生成 3 套真名片"
              ] }),
              X && /* @__PURE__ */ a(
                "span",
                {
                  "data-testid": "ai-card-engine-source",
                  className: "rounded-full bg-[var(--muted)] px-2 py-0.5 text-[10.5px] text-[var(--muted-foreground)]",
                  children: X === "llm" ? "大模型生成" : "内置设计引擎"
                }
              )
            ] }),
            /* @__PURE__ */ s("div", { className: "flex gap-1.5", children: [
              /* @__PURE__ */ a(
                "input",
                {
                  type: "text",
                  "aria-label": "AI 名片风格提示词",
                  value: ie,
                  onChange: (P) => be(P.target.value),
                  placeholder: "如：高端新能源暗黑科技风格，突出火焰品牌色",
                  className: "flex-1 min-w-0 rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                }
              ),
              /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  disabled: p || B,
                  onClick: () => void et(),
                  className: "whitespace-nowrap shrink-0 rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50",
                  children: B ? "生成中..." : "生成 3 套"
                }
              )
            ] }),
            ge.length > 0 && /* @__PURE__ */ a("div", { className: "grid grid-cols-3 gap-1.5 pt-1", "data-testid": "ai-card-candidates", children: ge.map((P) => /* @__PURE__ */ s(
              "button",
              {
                type: "button",
                onClick: () => {
                  var F;
                  _(structuredClone(P.canvas)), T(((F = P.canvas.elements[0]) == null ? void 0 : F.id) || "el_name"), Se(null);
                },
                className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-2 text-left hover:border-[var(--ring)]",
                children: [
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: "h-8 w-full rounded mb-1 border border-[var(--border)]",
                      style: {
                        background: P.canvas.backgroundGradientEnd ? `linear-gradient(135deg, ${P.canvas.backgroundColor}, ${P.canvas.backgroundGradientEnd})` : P.canvas.backgroundColor
                      }
                    }
                  ),
                  /* @__PURE__ */ a("div", { className: "font-bold text-[11px] text-[var(--foreground)] truncate", children: P.title }),
                  /* @__PURE__ */ a("div", { className: "text-[10px] text-[var(--muted-foreground)] truncate", children: P.styleTag })
                ]
              },
              P.id
            )) })
          ]
        }
      ),
      Ee && /* @__PURE__ */ a(
        "div",
        {
          role: "alert",
          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
          children: Ee
        }
      ),
      /* @__PURE__ */ s("div", { className: "space-y-2", children: [
        /* @__PURE__ */ a("div", { className: "font-bold text-[var(--muted-foreground)]", children: "快速风格预设" }),
        /* @__PURE__ */ a("div", { className: "grid grid-cols-2 gap-1.5", children: [
          { id: "minimal_white", label: "极简白瓷" },
          { id: "tech_dark", label: "深空科技" },
          { id: "brand_gradient", label: "品牌渐变" },
          { id: "classic_split", label: "经典双栏" }
        ].map((P) => /* @__PURE__ */ a(
          "button",
          {
            type: "button",
            onClick: () => Pe(P.id),
            className: `rounded-[10px] border px-2.5 py-1.5 font-semibold whitespace-nowrap shrink-0 ${g.preset === P.id ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" : "bg-[var(--card)] text-[var(--foreground)] border-[var(--input)] hover:bg-[var(--muted)]"}`,
            children: P.label
          },
          P.id
        )) }),
        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 pt-1", children: [
          /* @__PURE__ */ s("label", { className: "inline-flex items-center gap-1 cursor-pointer rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0", children: [
            /* @__PURE__ */ a(Kl, { className: "w-3 h-3 shrink-0" }),
            "上传 Logo",
            /* @__PURE__ */ a(
              "input",
              {
                type: "file",
                accept: "image/png,image/jpeg,image/webp",
                onChange: ye,
                className: "sr-only"
              }
            )
          ] }),
          /* @__PURE__ */ s("label", { className: "inline-flex items-center gap-1.5 text-[var(--foreground)] cursor-pointer", children: [
            /* @__PURE__ */ a(
              "input",
              {
                type: "checkbox",
                checked: g.showQrCode,
                onChange: (P) => _((F) => ({ ...F, showQrCode: P.target.checked })),
                className: "shrink-0"
              }
            ),
            "显示核验二维码"
          ] }),
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => J((P) => !P),
              className: `inline-flex items-center gap-1 rounded-[10px] border px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 ${D ? "border-[var(--jade-border)] bg-[var(--jade-bg)] text-[var(--jade-fg)]" : "border-[var(--input)] bg-[var(--card)] text-[var(--muted-foreground)]"}`,
              children: [
                /* @__PURE__ */ a(wh, { className: "w-3 h-3 shrink-0" }),
                "网格对齐"
              ]
            }
          ),
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => Pe(g.preset),
              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(rv, { className: "w-3 h-3 shrink-0" }),
                "一键重置排版"
              ]
            }
          )
        ] })
      ] }),
      C && /* @__PURE__ */ s("div", { className: "rounded-xl bg-[var(--dialog)] p-3 space-y-2", children: [
        /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
          /* @__PURE__ */ a("span", { className: "font-bold text-[var(--foreground)]", children: "对外邮件签名档" }),
          /* @__PURE__ */ s("label", { className: "inline-flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)] cursor-pointer", children: [
            /* @__PURE__ */ a(
              "input",
              {
                type: "checkbox",
                checked: j,
                onChange: (P) => L(P.target.checked)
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
            value: S,
            onChange: (P) => M(P.target.value),
            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
          }
        )
      ] }),
      $ && /* @__PURE__ */ s("div", { className: "rounded-xl bg-[var(--dialog)] p-3 space-y-2.5", children: [
        /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
          /* @__PURE__ */ s("span", { className: "font-bold text-[var(--foreground)] truncate", children: [
            "选中图层微调（",
            Dg[$.kind],
            "）"
          ] }),
          /* @__PURE__ */ a(
            "button",
            {
              type: "button",
              onClick: () => fe({ visible: !$.visible }),
              className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-0.5 text-[11px] text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: $.visible ? /* @__PURE__ */ s(Gt, { children: [
                /* @__PURE__ */ a(Za, { className: "w-3 h-3 shrink-0" }),
                " 显示中"
              ] }) : /* @__PURE__ */ s(Gt, { children: [
                /* @__PURE__ */ a(Vl, { className: "w-3 h-3 shrink-0" }),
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
            value: $.text,
            onChange: (P) => fe({ text: P.target.value }),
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
                value: $.fontSize,
                onChange: (P) => fe({
                  fontSize: Math.max(10, Math.min(64, Number(P.target.value) || 16))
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
                value: $.color,
                onChange: (P) => fe({ color: P.target.value }),
                className: "h-7 w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)]"
              }
            )
          ] }),
          /* @__PURE__ */ s("div", { children: [
            /* @__PURE__ */ a("span", { className: "text-[10.5px] text-[var(--muted-foreground)] block", children: "对齐" }),
            /* @__PURE__ */ a("div", { className: "flex gap-1 mt-0.5", children: ["left", "center", "right"].map((P) => /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": xd[P],
                title: xd[P],
                onClick: () => fe({ align: P }),
                className: `rounded-[8px] border p-1 whitespace-nowrap shrink-0 ${$.align === P ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" : "bg-[var(--background)] text-[var(--muted-foreground)] border-[var(--input)] hover:bg-[var(--muted)]"}`,
                children: P === "left" ? /* @__PURE__ */ a(Rp, { className: "w-3 h-3 shrink-0" }) : P === "center" ? /* @__PURE__ */ a(Ip, { className: "w-3 h-3 shrink-0" }) : /* @__PURE__ */ a($p, { className: "w-3 h-3 shrink-0" })
              },
              P
            )) })
          ] })
        ] }),
        /* @__PURE__ */ s("div", { className: "flex items-center justify-between text-[11px] text-[var(--muted-foreground)]", children: [
          /* @__PURE__ */ s("span", { className: "tabular-nums", children: [
            "坐标：X=",
            Math.round($.x),
            ", Y=",
            Math.round($.y)
          ] }),
          /* @__PURE__ */ s("div", { className: "flex gap-1 shrink-0", children: [
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "向左微调",
                onClick: () => fe({ x: Math.max(0, $.x - 8) }),
                className: "rounded border border-[var(--input)] bg-[var(--background)] px-1.5 py-0.5 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                children: "←"
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "向上微调",
                onClick: () => fe({ y: Math.max(0, $.y - 8) }),
                className: "rounded border border-[var(--input)] bg-[var(--background)] px-1.5 py-0.5 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                children: "↑"
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "向下微调",
                onClick: () => fe({ y: Math.min(480, $.y + 8) }),
                className: "rounded border border-[var(--input)] bg-[var(--background)] px-1.5 py-0.5 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                children: "↓"
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "向右微调",
                onClick: () => fe({ x: Math.min(860, $.x + 8) }),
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
              onClick: () => void Fe(!1),
              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Sh, { className: "w-3.5 h-3.5 shrink-0" }),
                "实时图片预览"
              ]
            }
          ),
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => void Fe(!0),
              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-3 py-1.5 font-semibold text-[var(--jade-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Go, { className: "w-3.5 h-3.5 shrink-0" }),
                "下载高清 PNG 名片（1080×648）"
              ]
            }
          )
        ] })
      ] }),
      /* @__PURE__ */ a("div", { className: "flex justify-center", children: /* @__PURE__ */ s(
        "div",
        {
          ref: De,
          "data-testid": "business-card-stage",
          onPointerMove: pt,
          onPointerUp: ct,
          onPointerLeave: ct,
          style: Ue,
          className: "relative w-full max-w-[600px] aspect-[900/540] rounded-2xl shadow-xl border border-slate-300 overflow-hidden select-none",
          children: [
            g.preset === "classic_split" && /* @__PURE__ */ a(
              "div",
              {
                className: "absolute inset-y-0 left-0",
                style: { width: "32.2%", backgroundColor: g.accentColor }
              }
            ),
            /* @__PURE__ */ a(
              "div",
              {
                className: "absolute top-0 inset-x-0 h-[1.8%]",
                style: {
                  backgroundColor: g.accentBarColor || g.accentColor
                }
              }
            ),
            wc(g.logoUrl) ? /* @__PURE__ */ a(
              "img",
              {
                src: g.logoUrl,
                alt: "品牌 Logo",
                draggable: !1,
                style: {
                  left: `${g.logoX / g.width * 100}%`,
                  top: `${g.logoY / g.height * 100}%`,
                  width: `${g.logoSize / g.width * 100}%`,
                  height: `${g.logoSize / g.height * 100}%`
                },
                className: "absolute object-contain rounded-lg pointer-events-none"
              }
            ) : /* @__PURE__ */ a(
              "div",
              {
                "aria-hidden": "true",
                style: {
                  left: `${g.logoX / g.width * 100}%`,
                  top: `${g.logoY / g.height * 100}%`,
                  width: `${g.logoSize / g.width * 100}%`,
                  height: `${g.logoSize / g.height * 100}%`,
                  backgroundColor: g.accentColor,
                  color: "#ffffff"
                },
                className: "absolute rounded-lg flex items-center justify-center font-bold text-sm shadow-sm pointer-events-none select-none",
                children: kc(g, n.orgName)
              }
            ),
            g.elements.filter((P) => P.visible).map((P) => {
              const F = P.id === ($ == null ? void 0 : $.id);
              return /* @__PURE__ */ a(
                "div",
                {
                  role: "button",
                  tabIndex: 0,
                  onPointerDown: (we) => qe(we, P),
                  onClick: (we) => {
                    we.stopPropagation(), T(P.id);
                  },
                  style: {
                    left: `${P.x / g.width * 100}%`,
                    top: `${P.y / g.height * 100}%`,
                    color: P.color,
                    fontSize: `${Math.max(10, Math.round(P.fontSize * 0.66))}px`,
                    fontWeight: P.fontWeight === "bold" ? 700 : P.fontWeight === "semibold" ? 600 : P.fontWeight === "medium" ? 500 : 400,
                    textAlign: P.align
                  },
                  className: `absolute max-w-[78%] cursor-move rounded px-1 py-0.5 leading-snug transition ${F ? "ring-2 ring-orange-400 bg-orange-400/10" : "hover:ring-1 hover:ring-blue-300"}`,
                  children: P.text
                },
                P.id
              );
            }),
            g.showQrCode && /* @__PURE__ */ s("div", { className: "absolute right-[4%] bottom-[11%] flex flex-col items-end gap-1 pointer-events-none", children: [
              /* @__PURE__ */ a(
                "div",
                {
                  "aria-label": "名片核验二维码",
                  className: "w-[72px] aspect-square rounded-lg bg-white p-1 border border-slate-200 shadow-sm grid grid-cols-4 gap-0.5",
                  children: Array.from({ length: 16 }).map((P, F) => /* @__PURE__ */ a(
                    "span",
                    {
                      className: F % 3 === 0 || F === 1 || F === 4 || F === 14 ? "bg-slate-900 rounded-[1px]" : "bg-slate-100 rounded-[1px]"
                    },
                    F
                  ))
                }
              ),
              /* @__PURE__ */ a(
                "span",
                {
                  className: `text-[9px] px-1.5 py-0.5 rounded ${g.preset === "tech_dark" || g.preset === "brand_gradient" ? "bg-slate-900/60 text-slate-200" : "bg-white/90 text-slate-600 border border-slate-200/80"}`,
                  children: "名片二维码预览位 · 指向企业公开自述页"
                }
              )
            ] }),
            /* @__PURE__ */ a(
              "div",
              {
                className: `absolute bottom-0 inset-x-0 px-6 py-2 text-[10px] truncate ${g.preset === "tech_dark" || g.preset === "brand_gradient" ? "bg-white/10 text-slate-200" : "bg-slate-900/5 text-slate-600"}`,
                children: g.complianceFootnote
              }
            )
          ]
        }
      ) }),
      ee && /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--success-border)] bg-[var(--card)] p-3 space-y-2", children: [
        /* @__PURE__ */ s("div", { className: "flex items-center justify-between text-xs gap-2", children: [
          /* @__PURE__ */ a("span", { className: "font-bold text-[var(--success-fg)]", children: "已生成 2x 高清 PNG 图片预览（1080×648）" }),
          /* @__PURE__ */ a(
            "a",
            {
              href: ee,
              download: `${n.displayName || "torchlink-card"}-1080x648.png`,
              className: "font-semibold text-[var(--link)] hover:underline whitespace-nowrap shrink-0",
              children: "保存图片到本地"
            }
          )
        ] }),
        /* @__PURE__ */ a(
          "img",
          {
            src: ee,
            alt: "高清 PNG 名片预览",
            "data-testid": "business-card-png-preview",
            className: "w-full max-w-[420px] mx-auto rounded-[10px] border border-[var(--border)] shadow-sm"
          }
        )
      ] }),
      /* @__PURE__ */ s("div", { className: "mt-auto flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border)]", children: [
        !o && i ? /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--muted-foreground)]", children: i }) : /* @__PURE__ */ a("span", {}),
        /* @__PURE__ */ s("div", { className: "flex items-center gap-2 shrink-0", children: [
          v && /* @__PURE__ */ a(
            "button",
            {
              type: "button",
              onClick: v,
              className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: "关闭"
            }
          ),
          o && /* @__PURE__ */ a(
            "button",
            {
              type: "button",
              disabled: p || ue,
              onClick: () => void Ce(),
              className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
              children: ue ? "保存中..." : "保存为默认名片"
            }
          )
        ] })
      ] })
    ] })
  ] });
}
function Bg({
  open: t,
  onOpenChange: e,
  targetType: r,
  initialCanvas: n,
  seedInfo: o,
  canSave: i = !0,
  readOnlyNotice: d,
  adapter: c,
  isOffline: f,
  theme: u,
  hostTokensInherited: h,
  portalContainer: v,
  signatureText: m,
  autoAppendSignature: k,
  onSaveCanvas: p
}) {
  const g = ni(Fa), _ = u ?? (g == null ? void 0 : g.resolvedTheme) ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), S = h ?? (g == null ? void 0 : g.hostTokensInherited) ?? !1;
  return /* @__PURE__ */ a(Xt, { open: t, onOpenChange: e, children: /* @__PURE__ */ a(Kt, { container: v ?? void 0, children: /* @__PURE__ */ s(
    "div",
    {
      className: "torchlink-mount-root",
      "data-torchling-theme": "v3",
      "data-theme": _,
      "data-host-tokens": S ? "inherited" : "fallback",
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
            children: /* @__PURE__ */ s(
              Jt,
              {
                "aria-describedby": void 0,
                className: "relative pointer-events-auto w-[96vw] max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                style: { position: "relative", pointerEvents: "auto" },
                children: [
                  /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5 shrink-0", children: [
                    /* @__PURE__ */ a(Qt, { className: "text-sm font-bold text-[var(--foreground)]", children: r === "enterprise" ? "企业真名片视觉工作室（90×54mm · AI 生成 + 画布微调）" : "Bot 电子真名片视觉工作室（90×54mm · AI 生成 + 画布微调）" }),
                    /* @__PURE__ */ a(Mt, { asChild: !0, children: /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        "aria-label": "关闭名片工作室",
                        className: "rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                        children: /* @__PURE__ */ a(Pt, { className: "w-4 h-4 shrink-0" })
                      }
                    ) })
                  ] }),
                  /* @__PURE__ */ a(
                    ri,
                    {
                      active: t,
                      targetType: r,
                      initialCanvas: n,
                      seedInfo: o,
                      canSave: i,
                      readOnlyNotice: d,
                      adapter: c,
                      isOffline: f,
                      signatureText: m,
                      autoAppendSignature: k,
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
function yd(t) {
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
function wd() {
  return `bot-${Math.random().toString(36).replace(/[^a-z0-9]/g, "").slice(0, 4).padEnd(4, "0")}`;
}
function ma(t) {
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
function Lg({ refreshSignal: t = 0 }) {
  var Li, zi, Fi, Ui, Hi, Vi, Wi, qi, Zi, Gi, Xi, Ki, Yi, Ji, Qi, es;
  const {
    adapter: e,
    session: r,
    controlPlaneHealth: n,
    navigationParams: o,
    resolvedTheme: i,
    hostTokensInherited: d
  } = Tn(), c = i ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), f = d ?? !1, u = n.status === "offline", [h, v] = w([]), [m, k] = w(null), [p, g] = w(null), [_, S] = w(
    null
  ), [M, j] = w(!1), [L, C] = w(!1), [A, T] = w(!1), [D, J] = w(
    "visual"
  ), [ie, be] = w(!1), [B, ke] = w("visual"), [X, G] = w(
    null
  ), [ge, xe] = w(null), [ee, Se] = w(!1), [ue, it] = w(null), [Ee, Ie] = w(!1), [De, Qe] = w(!1), [$, fe] = w(null), [Pe, et] = w(""), [ye, qe] = w(""), [pt, ct] = w(""), [Fe, Ce] = w(null), [Ue, P] = w(""), [F, we] = w(""), [We, Ge] = w(""), [ot, xt] = w(""), [R, Z] = w(""), [oe, ce] = w(""), [Ke, $e] = w(""), [Ze, Ye] = w(""), [Tt, ht] = w(null), [Je, Be] = w(null), [It, Ot] = w(!1), [Le, bt] = w(""), [O, te] = w("采购协助岗"), [Ne, st] = w(wd), [pe, wt] = w(
    `一般商务询价草拟
单家隔离技术澄清与会期协调`
  ), [E, Q] = w(
    `严禁单方作出采购承诺或签署合同
严禁外传内部底价或未公开商业条款`
  ), [ae, K] = w(""), [lt, ze] = w(null), [ft, U] = w(null), [un, $r] = w(!1), [Mr, Gr] = w(""), [tr, rr] = w(""), [xr, Dr] = w(""), [Lt, yr] = w(""), [Xr, Kr] = w(""), [nr, jr] = w(!0), [x, W] = w(null), [le, Me] = w(!1), [Te, _t] = w(null), [qt, ar] = w(!1), [St, I] = w("none"), [q, Y] = w(
    `${yn(r.name, r.userId)}（人工值班接管）`
  ), z = mt(async () => {
    const [N, je] = await Promise.all([
      e.listBots(),
      e.getEnterpriseProfile().catch(() => null)
    ]);
    v(N), je && g(je), k((ut) => {
      var Yr;
      return o != null && o.botId && N.some((pn) => pn.id === o.botId) ? o.botId : ut && N.some((pn) => pn.id === ut) ? ut : ((Yr = N[0]) == null ? void 0 : Yr.id) ?? null;
    });
  }, [e, o == null ? void 0 : o.botId]), se = mt(() => {
    it(null), Qe(!1), fe(null);
  }, []);
  at(() => {
    se(), z();
  }, [z, t, se]);
  const b = He(
    () => h.find((N) => N.id === m) ?? null,
    [h, m]
  );
  at(() => {
    M || se();
  }, [M, se]), at(() => {
    (!b || b.status !== "active") && se();
  }, [b == null ? void 0 : b.id, b == null ? void 0 : b.status, se]), at(() => {
    var N, je, ut, Yr, pn, ts;
    se(), b && (et(b.nationalAicSlot.code || ""), qe(b.nationalAicSlot.arspIssuer || ""), ct(b.nationalAicSlot.arspCredentialRef || ""), Ce(null), G(null), xe(null), Gr(((N = b.businessCard) == null ? void 0 : N.displayName) || b.name), rr(((je = b.businessCard) == null ? void 0 : je.roleTitle) || b.role), Dr(
      ((ut = b.businessCard) == null ? void 0 : ut.boundarySummary) || (p == null ? void 0 : p.defaultBotBoundaryNote) || "仅限日常商务询价与日程协调，无权单方作出采购承诺或签署合同"
    ), yr(
      ((Yr = b.businessCard) == null ? void 0 : Yr.verifyPhone) || (p == null ? void 0 : p.independentVerifyPhone) || "021-5500-9000"
    ), Kr(((pn = b.businessCard) == null ? void 0 : pn.signatureText) || ""), jr(((ts = b.businessCard) == null ? void 0 : ts.autoAppendSignature) ?? !0), W(null));
  }, [b == null ? void 0 : b.id, (Li = b == null ? void 0 : b.businessCard) == null ? void 0 : Li.signatureText, p == null ? void 0 : p.independentVerifyPhone]);
  const _e = mt(
    async (N) => {
      const je = await e.getBotPublicCardPreview(N);
      _t(je);
    },
    [e]
  );
  at(() => {
    ie && B === "e2_preview" && b && _e(b.id);
  }, [ie, B, b, le, _e]);
  const tt = mt(async () => {
    try {
      const N = await e.getPublicEnterpriseCardPreview();
      Be(N);
    } catch (N) {
      S({
        tone: "error",
        text: N instanceof Error ? N.message : "加载外部公开自述页失败"
      });
    }
  }, [e]);
  at(() => {
    A && D === "public_preview" && tt();
  }, [A, D, tt]);
  const dt = () => {
    bt(""), te("采购协助岗"), st(wd()), wt(`一般商务询价草拟
单家隔离技术澄清与会期协调`), Q(`严禁单方作出采购承诺或签署合同
严禁外传内部底价或未公开商业条款`), K(""), ze(null), Ot(!0);
  }, or = (N = "visual") => {
    p && (P(p.orgName), we(p.legalEntityName), Ge(p.botSubdomain), xt(p.officialWebsite), Z(p.independentVerifyPhone), ce(p.verifyPhoneSource), $e(p.publicStatement), Ye(p.defaultBotBoundaryNote), ht(null), J(N), T(!0), tt());
  }, zt = (N = "visual") => {
    b && (W(null), Me(!1), ke(N), be(!0), _e(b.id));
  }, ir = async () => {
    if (!u) {
      ht(null);
      try {
        const N = await e.updateEnterpriseProfile({
          orgName: Ue,
          legalEntityName: F,
          botSubdomain: We.trim().toLowerCase() || void 0,
          officialWebsite: ot,
          independentVerifyPhone: R,
          verifyPhoneSource: oe,
          publicStatement: Ke,
          defaultBotBoundaryNote: Ze,
          cardDesign: p == null ? void 0 : p.cardDesign
        });
        g(N), T(!1), S({ tone: "info", text: "企业对外身份介绍（公司总名片）已更新。" });
      } catch (N) {
        ht(N instanceof Error ? N.message : "更新企业名片失败");
      }
    }
  }, fn = async (N) => {
    if (!p) return;
    const je = await e.updateEnterpriseProfile({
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
    g(je), S({ tone: "info", text: "已保存企业默认真名片画布设计。" });
  }, mn = async (N) => {
    var je;
    b && (await e.updateBotBusinessCard(b.id, {
      displayName: Mr || b.name,
      roleTitle: tr || b.role,
      boundarySummary: xr || (p == null ? void 0 : p.defaultBotBoundaryNote) || "仅限日常商务询价与日程协调，无权下单或签约",
      verifyPhone: Lt || (p == null ? void 0 : p.independentVerifyPhone) || "021-5500-9000",
      signatureText: Xr || ((je = b.businessCard) == null ? void 0 : je.signatureText) || `--
${b.name} | ${b.role}
${b.org} · ${b.mailbox}`,
      autoAppendSignature: nr,
      cardDesign: N
    }), await z(), S({ tone: "info", text: `已保存「${b.name}」的默认电子真名片设计。` }));
  }, na = async () => {
    if (!(!b || u || ee)) {
      Se(!0), xe(null);
      try {
        await e.issueBotCertificate(b.id), await z(), S({ tone: "info", text: `已为「${b.name}」签发新的标准 X.509 加密证书。` });
      } catch (N) {
        xe(N instanceof Error ? N.message : "签发加密证书失败");
      } finally {
        Se(!1);
      }
    }
  }, Ft = async () => {
    if (!(!b || u || Ee)) {
      Ie(!0), fe(null), Qe(!1);
      try {
        const N = await e.issueBotGatewayToken(b.id, {
          label: "mcp-console"
        });
        it(N), await z(), S({
          tone: "info",
          text: `已为「${b.name}」签发新的 Per-Bot MCP 凭据（${N.tokenHint}），旧凭据已自动吊销。`
        });
      } catch (N) {
        fe(N instanceof Error ? N.message : "签发 MCP 凭据失败");
      } finally {
        Ie(!1);
      }
    }
  }, sr = async () => {
    var N;
    if (ue)
      try {
        await ((N = navigator.clipboard) == null ? void 0 : N.writeText(ue.gatewayToken)), Qe(!0);
      } catch {
        Qe(!0);
      }
  }, aa = async () => {
    if (!(!b || ee)) {
      Se(!0), xe(null), G(null);
      try {
        const N = `tl-handshake-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`, je = await e.handshakeBotCertificate(b.id, N);
        G(je);
      } catch (N) {
        xe(N instanceof Error ? N.message : "证书密钥握手验证失败");
      } finally {
        Se(!1);
      }
    }
  }, oa = () => {
    if (!(b != null && b.certificate)) return;
    const N = new Blob([b.certificate.certificatePem], {
      type: "application/x-pem-file"
    }), je = URL.createObjectURL(N), ut = document.createElement("a");
    ut.href = je, ut.download = `${b.internalId.toLowerCase()}-cert.pem`, ut.click(), URL.revokeObjectURL(je);
  }, On = async () => {
    if (!Le.trim() || u) return;
    ze(null);
    const N = pe.split(`
`).map((ut) => ut.trim()).filter(Boolean), je = E.split(`
`).map((ut) => ut.trim()).filter(Boolean);
    try {
      const ut = await e.applyBotIdentity({
        name: Le.trim(),
        role: O.trim() || "采购协助岗",
        mailboxPrefix: Ne.trim().toLowerCase(),
        allowed: N.length > 0 ? N : ["一般商务询价草拟"],
        forbidden: je.length > 0 ? je : ["严禁承诺留货、排产或正式下单"],
        signatureText: ae.trim() || void 0
      });
      Ot(!1), bt(""), await z(), k(ut.id), S({
        tone: "info",
        text: `已提交「${ut.name}」申请（独立邮箱 ${ut.mailbox}），当前状态为待批准（批准前不可代发邮件）。`
      });
    } catch (ut) {
      ze(ut instanceof Error ? ut.message : "提交 Bot 身份申请失败");
    }
  }, $n = async (N) => {
    if (!u)
      try {
        const je = await e.approveBotIdentity(N.id);
        await z(), $r(!1), U(je), S({
          tone: "info",
          text: `已批准启用「${N.name}」，独立邮箱 ${je.provisionedMailbox} 已自动开通。`
        });
      } catch (je) {
        S({
          tone: "error",
          text: je instanceof Error ? je.message : "审批并自动开通邮箱失败"
        });
      }
  }, Sc = async () => {
    var N;
    if (ft)
      try {
        await ((N = navigator.clipboard) == null ? void 0 : N.writeText(ft.oneTimeBindingToken)), $r(!0);
      } catch {
        $r(!0);
      }
  }, Ec = async () => {
    var N;
    if (!(!b || u)) {
      W(null);
      try {
        await e.updateBotBusinessCard(b.id, {
          displayName: Mr,
          roleTitle: tr,
          boundarySummary: xr,
          verifyPhone: Lt,
          signatureText: Xr,
          autoAppendSignature: nr,
          cardDesign: (N = b.businessCard) == null ? void 0 : N.cardDesign
        }), await z(), be(!1), S({ tone: "info", text: `已保存「${b.name}」的电子名片与签名档设置。` });
      } catch (je) {
        W(je instanceof Error ? je.message : "保存电子名片失败");
      }
    }
  }, Tc = async () => {
    if (!(!b || u)) {
      if (Ce(null), b.status === "revoked" || b.status === "revoking") {
        Ce("已停用或停用核对中的 Bot 禁止绑定正式国家身份编码");
        return;
      }
      try {
        await e.bindNationalAic(b.id, {
          aicCode: Pe,
          arspIssuer: ye,
          arspCredentialRef: pt
        }), await z(), S({ tone: "info", text: "正式国家身份编码与 ARSP 颁发凭证已登记。" });
      } catch (N) {
        Ce(N instanceof Error ? N.message : "国家身份编码校验失败");
      }
    }
  }, Ac = async () => {
    if (!b || u) return;
    const N = St === "none" ? void 0 : St === "human" ? q.trim() || `${yn(r.name, r.userId)}（人工值班接管）` : q.trim() || "新接任 Bot（独立新身份）", je = await e.stopAndHandoverBot(b.id, {
      successorType: St,
      successorName: N
    });
    se(), ar(!1), await z();
    const ut = je.revocations.filter((Yr) => Un(Yr.state)).length;
    S({
      tone: ut > 0 ? "warn" : "info",
      text: ut > 0 ? `「${je.botName}」已停用生效，岗位邮箱 ${b.mailbox} 仍可人工收发；另有 ${ut} 项外围通道待核对。` : `「${je.botName}」已停用生效，岗位邮箱 ${b.mailbox} 仍可人工收发。`
    });
  }, Ic = async (N) => {
    u || (await e.acceptHandover(N), await z(), S({ tone: "info", text: "接任人已完成交接清单签收。" }));
  }, Bi = He(() => b != null && b.handover ? b.handover.revocations.filter((N) => Un(N.state)).length : 0, [b == null ? void 0 : b.handover]), Pc = (b == null ? void 0 : b.status) === "revoked" || (b == null ? void 0 : b.status) === "revoking";
  return /* @__PURE__ */ s("div", { className: "grid grid-cols-1 lg:grid-cols-[232px_1fr] min-h-0 h-full bg-[var(--background)] text-[var(--foreground)]", children: [
    /* @__PURE__ */ s("aside", { className: "border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] p-3.5 flex flex-col min-h-0 overflow-y-auto", children: [
      /* @__PURE__ */ s(
        "button",
        {
          type: "button",
          disabled: u,
          onClick: dt,
          className: "mb-3.5 flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[var(--primary)] px-4 text-[13.5px] font-semibold text-[var(--primary-foreground)] shadow-sm hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
          children: [
            /* @__PURE__ */ a(Gn, { className: "w-4 h-4 shrink-0" }),
            "申请新 Bot"
          ]
        }
      ),
      /* @__PURE__ */ a("div", { className: "mb-1.5 px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "名下智能体" }),
      /* @__PURE__ */ a("div", { className: "space-y-1 overflow-y-auto flex-1 min-h-0", children: h.map((N) => {
        const je = ma(N.status), ut = N.id === m;
        return /* @__PURE__ */ s(
          "button",
          {
            type: "button",
            "aria-current": ut ? "page" : void 0,
            onClick: () => {
              k(N.id), S(null), C(!1);
            },
            className: `flex w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-2.5 text-left ${ut ? "bg-[var(--sidebar-accent)] text-[var(--sidebar-accent-foreground)]" : "hover:bg-[var(--muted)] text-[var(--sidebar-foreground)]/85"}`,
            children: [
              /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                /* @__PURE__ */ a("div", { className: "text-[13px] font-bold truncate", children: N.name }),
                /* @__PURE__ */ a("div", { className: "text-[11px] text-[var(--muted-foreground)] truncate", children: N.role })
              ] }),
              /* @__PURE__ */ a(
                "span",
                {
                  className: `shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${je.cls}`,
                  children: N.status === "pending_approval" ? "待批准" : N.status === "active" ? "运行中" : N.status === "revoking" ? "待核对" : "已停用"
                }
              )
            ]
          },
          N.id
        );
      }) })
    ] }),
    /* @__PURE__ */ s("div", { className: "bg-[var(--background)] flex flex-col min-w-0 min-h-0 overflow-y-auto", children: [
      /* @__PURE__ */ s("div", { className: "h-12 shrink-0 px-4 border-b border-[var(--border)] flex items-center justify-between gap-2", children: [
        /* @__PURE__ */ a("span", { className: "text-[13.5px] font-semibold text-[var(--foreground)] truncate", children: b ? `${b.name} · 身份与名片` : "我的 Bot" }),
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
                  /* @__PURE__ */ a(Si, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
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
                    /* @__PURE__ */ a(ql, { className: "w-3 h-3 text-[var(--faint-foreground)] shrink-0" }),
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
                  onClick: () => or("visual"),
                  className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                  children: [
                    /* @__PURE__ */ a(Hn, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
                    "企业名片"
                  ]
                }
              ) })
            ] })
          }
        ),
        b ? /* @__PURE__ */ s(Gt, { children: [
          _ && /* @__PURE__ */ a(
            "div",
            {
              role: "status",
              className: `rounded-[14px] border px-4 py-2.5 text-xs ${_.tone === "error" ? "border-[var(--destructive-border)] bg-[var(--destructive-bg)] text-[var(--destructive-fg)]" : _.tone === "warn" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]"}`,
              children: _.text
            }
          ),
          /* @__PURE__ */ s(
            "section",
            {
              className: `rounded-[14px] border p-5 flex flex-wrap items-center justify-between gap-4 shadow-[var(--shadow-card)] ${b.status === "active" ? "border-[var(--jade-border)] bg-[var(--jade-bg)]" : b.status === "pending_approval" ? "border-[var(--warning-border)] bg-[var(--warning-bg)]" : "border-[var(--border)] bg-[var(--muted)]"}`,
              children: [
                /* @__PURE__ */ s("div", { className: "flex items-center gap-3.5 min-w-0", children: [
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: "flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-[var(--primary-foreground)]",
                      style: {
                        backgroundColor: b.status === "active" ? "var(--tone-jade)" : b.status === "pending_approval" ? "var(--warning)" : "var(--faint-foreground)"
                      },
                      children: /* @__PURE__ */ a(nn, { className: "w-6 h-6 shrink-0" })
                    }
                  ),
                  /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
                      /* @__PURE__ */ a("h2", { className: "text-lg font-bold text-[var(--foreground)]", children: b.name }),
                      /* @__PURE__ */ a(
                        "span",
                        {
                          className: `rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${ma(b.status).cls}`,
                          children: ma(b.status).text
                        }
                      )
                    ] }),
                    /* @__PURE__ */ s("div", { className: "mt-1 text-xs text-[var(--muted-foreground)]", children: [
                      b.org,
                      " · ",
                      b.role,
                      " · 岗位邮箱：",
                      /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: b.mailbox })
                    ] }),
                    /* @__PURE__ */ s("div", { className: "mt-0.5 text-xs text-[var(--faint-foreground)]", children: [
                      "授权人：",
                      b.approver,
                      " ｜ ",
                      b.since
                    ] })
                  ] })
                ] }),
                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                  b.status === "pending_approval" && /* @__PURE__ */ a(
                    "button",
                    {
                      type: "button",
                      disabled: u,
                      onClick: () => void $n(b),
                      className: "rounded-[10px] bg-[var(--primary)] px-3.5 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                      children: "批准并自动开通邮箱"
                    }
                  ),
                  b.status === "active" && /* @__PURE__ */ a(
                    "button",
                    {
                      type: "button",
                      disabled: u,
                      onClick: () => {
                        I("none"), Y(`${yn(r.name, r.userId)}（人工值班接管）`), ar(!0);
                      },
                      className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--destructive-fg)] hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
                      children: "停用并交接"
                    }
                  )
                ] })
              ]
            }
          ),
          b.handover && /* @__PURE__ */ s("section", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-5 space-y-4 shadow-[var(--shadow-card)]", children: [
            /* @__PURE__ */ s("div", { className: "space-y-2", children: [
              /* @__PURE__ */ s("div", { children: [
                /* @__PURE__ */ s("h3", { className: "text-sm font-bold text-[var(--foreground)]", children: [
                  "停用与交接状态 · ",
                  b.handover.botName
                ] }),
                /* @__PURE__ */ s("p", { className: "text-xs text-[var(--muted-foreground)] mt-0.5", children: [
                  "停用生效时间：",
                  b.handover.stoppedAt,
                  " · 岗位邮箱",
                  " ",
                  /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: b.mailbox }),
                  " ",
                  "仍可由人工正常收发"
                ] })
              ] }),
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
                b.handover.acceptanceStatus === "pending_acceptance" && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--warning-bg)] border border-[var(--warning-border)] px-3 py-1 text-xs font-semibold text-[var(--warning-fg)]", children: "等待接任人签收（尚未完成移交）" }),
                b.handover.acceptanceStatus === "not_assigned" && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--muted)] border border-[var(--border)] px-3 py-1 text-xs font-semibold text-[var(--muted-foreground)]", children: "已停用 · 暂未指定接任人" }),
                b.handover.acceptanceStatus === "accepted" && /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-1 rounded-full bg-[var(--success-bg)] border border-[var(--success-border)] px-3 py-1 text-xs font-semibold text-[var(--success-fg)]", children: [
                  /* @__PURE__ */ a(rn, { className: "w-3.5 h-3.5 shrink-0" }),
                  "接任人已签收（",
                  b.handover.acceptedAt,
                  "）"
                ] }),
                Bi > 0 ? /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => C((N) => !N),
                    className: "inline-flex items-center gap-1 rounded-full border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-1 text-xs font-semibold text-[var(--warning-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(Sn, { className: "w-3.5 h-3.5 text-[var(--warning)] shrink-0" }),
                      "还有 ",
                      Bi,
                      " 项待核对"
                    ]
                  }
                ) : /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => C((N) => !N),
                    className: "inline-flex items-center gap-1 rounded-full border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-1 text-xs font-semibold text-[var(--success-fg)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(rn, { className: "w-3.5 h-3.5 shrink-0" }),
                      "6 类通道均已确认撤销"
                    ]
                  }
                )
              ] })
            ] }),
            L && /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 space-y-2", children: [
              /* @__PURE__ */ a("div", { className: "text-xs font-bold text-[var(--foreground)]", children: "6 类撤销通道与五阶段时间戳核对详情" }),
              b.handover.revocations.map((N) => /* @__PURE__ */ s(
                "div",
                {
                  className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-3 py-2.5 text-xs space-y-1.5",
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                      /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                        /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)]", children: N.channelName }),
                        /* @__PURE__ */ a("div", { className: "text-[11px] text-[var(--muted-foreground)]", children: N.detail })
                      ] }),
                      /* @__PURE__ */ a(
                        "span",
                        {
                          className: `rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap shrink-0 ${N.state === "revoked_confirmed" ? "bg-[var(--success-bg)] text-[var(--success-fg)]" : Un(N.state) ? "bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "bg-[var(--muted)] text-[var(--muted-foreground)]"}`,
                          children: ju(N.state)
                        }
                      )
                    ] }),
                    /* @__PURE__ */ s("div", { className: "grid grid-cols-2 sm:grid-cols-5 gap-1.5 pt-1 border-t border-[var(--border)] text-[10.5px] text-[var(--muted-foreground)]", children: [
                      /* @__PURE__ */ s("div", { children: [
                        "授权终止：",
                        N.authorizationEndedAt
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
                        "内部阻断：",
                        N.internalBlockedAt
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
                        "提交服务商：",
                        N.submittedAt ?? "待提交"
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
                        "服务商受理：",
                        N.providerAcceptedAt ?? "待受理"
                      ] }),
                      /* @__PURE__ */ s("div", { children: [
                        "服务商回执：",
                        N.providerReceiptAt ?? "待回执"
                      ] })
                    ] })
                  ]
                },
                N.channelId
              ))
            ] }),
            /* @__PURE__ */ s("div", { className: "grid grid-cols-1 md:grid-cols-3 gap-3 text-xs", children: [
              /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--background)] p-3", children: [
                /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)] mb-1.5", children: "待回复往来" }),
                /* @__PURE__ */ a("ul", { className: "space-y-1 text-[var(--muted-foreground)] list-disc pl-4", children: b.handover.pendingReplies.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
              ] }),
              /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--background)] p-3", children: [
                /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)] mb-1.5", children: "待处理草稿" }),
                /* @__PURE__ */ a("ul", { className: "space-y-1 text-[var(--muted-foreground)] list-disc pl-4", children: b.handover.pendingDrafts.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
              ] }),
              /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--background)] p-3", children: [
                /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)] mb-1.5", children: "发送结果待核" }),
                /* @__PURE__ */ a("ul", { className: "space-y-1 text-[var(--muted-foreground)] list-disc pl-4", children: b.handover.unknownSends.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
              ] })
            ] }),
            b.handover.acceptanceStatus === "pending_acceptance" && /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-2.5 text-xs text-[var(--warning-fg)]", children: [
              /* @__PURE__ */ s("span", { children: [
                "已指派接任人：",
                /* @__PURE__ */ a("strong", { children: b.handover.successorName }),
                "（等待对方确认签收）"
              ] }),
              /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  disabled: u,
                  onClick: () => void Ic(b.id),
                  className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                  children: "接任人确认签收"
                }
              )
            ] }),
            /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-4 text-xs space-y-2.5", children: [
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                /* @__PURE__ */ s("div", { className: "inline-flex items-center gap-1.5 font-bold text-[var(--foreground)]", children: [
                  /* @__PURE__ */ a(Zs, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                  "机外加密交接包元数据（在线端零私钥输入）"
                ] }),
                /* @__PURE__ */ s(
                  "a",
                  {
                    href: b.handover.packageMetadata.encryptedPackageDownloadUrl,
                    download: `${b.handover.packageMetadata.packageId}.tlpkg`,
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(Go, { className: "w-3 h-3 shrink-0" }),
                      "下载密文交接包"
                    ]
                  }
                )
              ] }),
              /* @__PURE__ */ a("div", { children: /* @__PURE__ */ s("span", { className: "inline-block rounded-full bg-[var(--card)] border border-[var(--border)] px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]", children: [
                "加密分区：",
                b.handover.packageMetadata.encryptedSections.join(" / ")
              ] }) }),
              /* @__PURE__ */ s("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[var(--muted-foreground)]", children: [
                /* @__PURE__ */ s("div", { children: [
                  "交接包编号：",
                  b.handover.packageMetadata.packageId
                ] }),
                /* @__PURE__ */ s("div", { children: [
                  "最近完整同步时间：",
                  b.handover.packageMetadata.lastCompleteSyncAt
                ] }),
                /* @__PURE__ */ s("div", { children: [
                  "签名指纹：",
                  b.handover.packageMetadata.signatureFingerprint
                ] }),
                /* @__PURE__ */ s("div", { children: [
                  "门限策略：",
                  b.handover.packageMetadata.quorumPolicy
                ] }),
                /* @__PURE__ */ s("div", { className: "sm:col-span-2 font-mono text-[11px] break-all", children: [
                  "清单 SHA-256：",
                  b.handover.packageMetadata.manifestSha256
                ] })
              ] }),
              /* @__PURE__ */ a("div", { className: "rounded-[10px] bg-[#031817] border border-[var(--border)] px-3 py-2 font-mono text-[11px] text-[#58dca2] overflow-x-auto", children: b.handover.packageMetadata.offlineCliCommand }),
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
              /* @__PURE__ */ a("ul", { className: "list-disc pl-5 space-y-1.5 text-xs text-[var(--muted-foreground)] leading-relaxed", children: b.allowed.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
            ] }),
            /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] p-4", children: [
              /* @__PURE__ */ a("h3", { className: "text-sm font-bold text-[var(--destructive-fg)] mb-2.5", children: "明确禁止的红线" }),
              /* @__PURE__ */ a("ul", { className: "list-disc pl-5 space-y-1.5 text-xs text-[var(--destructive-fg)] leading-relaxed", children: b.forbidden.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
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
                    /* @__PURE__ */ a(Hn, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                    "电子名片与签名档"
                  ] }),
                  /* @__PURE__ */ s(
                    "button",
                    {
                      type: "button",
                      onClick: () => zt("visual"),
                      className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                      children: [
                        /* @__PURE__ */ a(Hn, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
                        "编辑电子名片"
                      ]
                    }
                  )
                ] }),
                /* @__PURE__ */ a("div", { className: "flex flex-wrap items-center gap-2", children: /* @__PURE__ */ s(
                  "span",
                  {
                    className: `rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${yd((zi = b.torchlingBinding) == null ? void 0 : zi.status).cls}`,
                    children: [
                      yd((Fi = b.torchlingBinding) == null ? void 0 : Fi.status).text,
                      (Ui = b.torchlingBinding) != null && Ui.tokenHint ? `（${b.torchlingBinding.tokenHint}）` : ""
                    ]
                  }
                ) }),
                /* @__PURE__ */ s("div", { className: "space-y-2 text-xs", children: [
                  /* @__PURE__ */ s("div", { className: "flex flex-wrap gap-x-4 gap-y-1 text-[var(--muted-foreground)]", children: [
                    /* @__PURE__ */ s("span", { children: [
                      "名片名称：",
                      /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: ((Hi = b.businessCard) == null ? void 0 : Hi.displayName) || b.name })
                    ] }),
                    /* @__PURE__ */ s("span", { children: [
                      "头衔：",
                      /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: ((Vi = b.businessCard) == null ? void 0 : Vi.roleTitle) || b.role })
                    ] }),
                    /* @__PURE__ */ s("span", { children: [
                      "写信/代拟自动附带签名档：",
                      /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: ((Wi = b.businessCard) == null ? void 0 : Wi.autoAppendSignature) ?? !0 ? "已开启" : "已关闭" })
                    ] })
                  ] }),
                  /* @__PURE__ */ a("pre", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3 font-sans text-xs text-[var(--muted-foreground)] whitespace-pre-wrap leading-relaxed", children: ((qi = b.businessCard) == null ? void 0 : qi.signatureText) || `--
${b.name} | ${b.role}
${b.org} · ${b.mailbox}` })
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
                "aria-expanded": M,
                onClick: () => {
                  j((N) => {
                    const je = !N;
                    return je || se(), je;
                  });
                },
                className: "flex w-full items-center justify-between gap-2 text-left",
                children: [
                  /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 min-w-0", children: [
                    /* @__PURE__ */ a(Hs, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                    /* @__PURE__ */ a("span", { className: "text-sm font-bold text-[var(--foreground)]", children: "高级安全与核验设置" }),
                    /* @__PURE__ */ a("span", { className: "text-xs text-[var(--muted-foreground)]", children: "加密证书、身份编码与对外核验设置" })
                  ] }),
                  M ? /* @__PURE__ */ a(Ti, { className: "w-4 h-4 text-[var(--muted-foreground)] shrink-0" }) : /* @__PURE__ */ a(Ei, { className: "w-4 h-4 text-[var(--muted-foreground)] shrink-0" })
                ]
              }
            ),
            M && /* @__PURE__ */ s("div", { className: "mt-4 space-y-3.5 pt-3 border-t border-[var(--border)] text-xs", children: [
              /* @__PURE__ */ s(
                "section",
                {
                  "aria-label": "加密证书与密钥握手",
                  className: "rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 space-y-3",
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                      /* @__PURE__ */ s("div", { className: "inline-flex items-center gap-2 text-xs font-bold text-[var(--foreground)]", children: [
                        /* @__PURE__ */ a(Xa, { className: "w-4 h-4 text-[var(--success)] shrink-0" }),
                        "标准 X.509 / SSL 加密证书与密钥握手"
                      ] }),
                      /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                        b.certificate && /* @__PURE__ */ s(
                          "button",
                          {
                            type: "button",
                            onClick: oa,
                            className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                            children: [
                              /* @__PURE__ */ a(Go, { className: "w-3 h-3 shrink-0" }),
                              "下载公钥证书 (.pem)"
                            ]
                          }
                        ),
                        r.role === "manager" && b.status === "active" && /* @__PURE__ */ s(
                          "button",
                          {
                            type: "button",
                            disabled: u || ee,
                            onClick: () => void na(),
                            className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: [
                              /* @__PURE__ */ a(Xn, { className: "w-3 h-3 shrink-0" }),
                              b.certificate ? "轮换证书" : "签发证书"
                            ]
                          }
                        ),
                        /* @__PURE__ */ s(
                          "button",
                          {
                            type: "button",
                            disabled: u || ee,
                            onClick: () => void aa(),
                            className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: [
                              /* @__PURE__ */ a(Hs, { className: "w-3 h-3 shrink-0" }),
                              "一键密钥握手验证"
                            ]
                          }
                        )
                      ] })
                    ] }),
                    /* @__PURE__ */ a("div", { children: b.certificate ? /* @__PURE__ */ a(
                      "span",
                      {
                        className: `inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${b.certificate.status === "active" ? "bg-[var(--success-bg)] border-[var(--success-border)] text-[var(--success-fg)]" : "bg-[var(--destructive-bg)] border-[var(--destructive-border)] text-[var(--destructive-fg)]"}`,
                        children: b.certificate.status === "active" ? `证书有效（${b.certificate.algorithm}）` : "证书已吊销"
                      }
                    ) : /* @__PURE__ */ a("span", { className: "inline-block rounded-full bg-[var(--muted)] px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]", children: "尚未签发证书" }) }),
                    b.certificate ? /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-3 text-xs space-y-1.5", children: [
                      /* @__PURE__ */ s("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[var(--muted-foreground)]", children: [
                        /* @__PURE__ */ s("div", { children: [
                          "主体 DN：",
                          /* @__PURE__ */ a("span", { className: "font-mono text-[var(--foreground)]", children: b.certificate.subjectDn })
                        ] }),
                        /* @__PURE__ */ s("div", { children: [
                          "序列号：",
                          /* @__PURE__ */ a("span", { className: "font-mono text-[var(--foreground)]", children: b.certificate.serialNumber })
                        ] }),
                        /* @__PURE__ */ s("div", { className: "sm:col-span-2 break-all", children: [
                          "SHA-256 指纹：",
                          /* @__PURE__ */ a("span", { className: "font-mono text-[var(--foreground)]", children: b.certificate.sha256Fingerprint })
                        ] }),
                        /* @__PURE__ */ s("div", { children: [
                          "有效期起：",
                          b.certificate.notBefore.slice(0, 10)
                        ] }),
                        /* @__PURE__ */ s("div", { children: [
                          "有效期至：",
                          b.certificate.notAfter.slice(0, 10)
                        ] })
                      ] }),
                      /* @__PURE__ */ a("div", { className: "text-[11px] text-[var(--faint-foreground)]", children: "私钥由服务端加密托管且绝不出库，停用 Bot 时证书同步置为已吊销并拒绝一切握手挑战。" })
                    ] }) : /* @__PURE__ */ a("div", { className: "text-xs text-[var(--muted-foreground)]", children: "Bot 获批启用时将自动生成标准 X.509 密钥对与公钥证书，用于外部合作方或网关进行加密挑战-应答身份握手。" }),
                    X && /* @__PURE__ */ s(
                      "div",
                      {
                        role: "status",
                        "data-testid": "cert-handshake-receipt",
                        className: "rounded-[10px] border border-[var(--success-border)] bg-[var(--success-bg)] p-3 text-xs text-[var(--success-fg)] space-y-1",
                        children: [
                          /* @__PURE__ */ s("div", { className: "font-bold flex items-center gap-1.5", children: [
                            /* @__PURE__ */ a(rn, { className: "w-4 h-4 text-[var(--success)] shrink-0" }),
                            "密钥握手验证通过（",
                            X.algorithm,
                            " 真实签名验签成功）"
                          ] }),
                          /* @__PURE__ */ s("div", { className: "font-mono text-[11px] break-all", children: [
                            "挑战串：",
                            X.challenge
                          ] }),
                          /* @__PURE__ */ s("div", { className: "font-mono text-[11px] break-all", children: [
                            "数字签名：",
                            X.signatureBase64.slice(0, 48),
                            "…"
                          ] }),
                          /* @__PURE__ */ s("div", { className: "text-[11px] opacity-90", children: [
                            "验证时间：",
                            X.verifiedAt
                          ] })
                        ]
                      }
                    ),
                    ge && /* @__PURE__ */ a(
                      "div",
                      {
                        role: "alert",
                        className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-xs text-[var(--destructive-fg)]",
                        children: ge
                      }
                    )
                  ]
                }
              ),
              r.role === "manager" && b.status === "active" && /* @__PURE__ */ s(
                "section",
                {
                  "aria-label": "MCP 接入凭据",
                  "data-testid": "bot-mcp-credential-panel",
                  className: "rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 space-y-2.5",
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                      /* @__PURE__ */ s("div", { className: "inline-flex items-center gap-2 text-xs font-bold text-[var(--foreground)]", children: [
                        /* @__PURE__ */ a(Zs, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                        "MCP 接入凭据（签发 / 轮换）"
                      ] }),
                      /* @__PURE__ */ s(
                        "button",
                        {
                          type: "button",
                          "data-testid": "issue-mcp-credential-btn",
                          disabled: u || Ee,
                          onClick: () => void Ft(),
                          className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                          children: [
                            /* @__PURE__ */ a(Xn, { className: "w-3 h-3 shrink-0" }),
                            ((Zi = b.mcpGatewayCredential) == null ? void 0 : Zi.status) === "active" ? "轮换 MCP 凭据" : "签发 MCP 凭据"
                          ]
                        }
                      )
                    ] }),
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 text-[11px] text-[var(--muted-foreground)]", children: [
                      ((Gi = b.mcpGatewayCredential) == null ? void 0 : Gi.status) === "active" ? /* @__PURE__ */ s("span", { className: "rounded-full border border-[var(--success-border)] bg-[var(--success-bg)] px-2.5 py-0.5 font-semibold text-[var(--success-fg)]", children: [
                        "当前有效：",
                        b.mcpGatewayCredential.tokenHint
                      ] }) : /* @__PURE__ */ a("span", { className: "rounded-full border border-[var(--border)] bg-[var(--muted)] px-2.5 py-0.5 text-[var(--muted-foreground)]", children: "尚未签发 Per-Bot MCP 凭据" }),
                      /* @__PURE__ */ s("span", { children: [
                        "仅绑定本 Bot（",
                        b.mailbox,
                        "），服务端只存 SHA-256 摘要，停用或轮换即刻失效。"
                      ] })
                    ] }),
                    ue && ue.botId === b.id && /* @__PURE__ */ s(
                      "div",
                      {
                        role: "status",
                        "data-testid": "mcp-credential-onetime-box",
                        className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3 text-xs text-[var(--warning-fg)] space-y-2",
                        children: [
                          /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                            /* @__PURE__ */ a("span", { className: "font-bold", children: "一次性明文凭据（关闭或切换后不可再次查看）" }),
                            /* @__PURE__ */ s("div", { className: "flex items-center gap-1.5 shrink-0", children: [
                              /* @__PURE__ */ a(
                                "button",
                                {
                                  type: "button",
                                  onClick: () => void sr(),
                                  className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap",
                                  children: De ? /* @__PURE__ */ s(Gt, { children: [
                                    /* @__PURE__ */ a(Ia, { className: "w-3 h-3 text-[var(--success)] shrink-0" }),
                                    "已复制"
                                  ] }) : /* @__PURE__ */ s(Gt, { children: [
                                    /* @__PURE__ */ a(Us, { className: "w-3 h-3 shrink-0" }),
                                    "一键复制"
                                  ] })
                                }
                              ),
                              /* @__PURE__ */ a(
                                "button",
                                {
                                  type: "button",
                                  onClick: () => it(null),
                                  "aria-label": "收起一次性明文凭据",
                                  className: "rounded-[8px] border border-[var(--input)] bg-[var(--card)] p-1 text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
                                  children: /* @__PURE__ */ a(Pt, { className: "w-3 h-3" })
                                }
                              )
                            ] })
                          ] }),
                          /* @__PURE__ */ a("div", { className: "rounded-[8px] border border-[var(--border)] bg-[var(--card)] px-2.5 py-2 font-mono text-[11px] text-[var(--foreground)] break-all select-all", children: ue.gatewayToken }),
                          /* @__PURE__ */ a("p", { className: "text-[11px] opacity-90", children: ue.note })
                        ]
                      }
                    ),
                    $ && /* @__PURE__ */ a(
                      "div",
                      {
                        role: "alert",
                        className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-xs text-[var(--destructive-fg)]",
                        children: $
                      }
                    )
                  ]
                }
              ),
              /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3", children: [
                /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)]", children: "1. 企业内部编号" }),
                /* @__PURE__ */ a("div", { className: "mt-1 font-mono text-[var(--foreground)]", children: b.internalId }),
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
                        ((Xi = b.nationalAicSlots) == null ? void 0 : Xi.bindingState) === "official_bound" ? "已正式绑定" : "待官方 ARSP 申领"
                      ] }),
                      /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--card)] border border-[var(--border)] px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]", children: b.nationalAicSlot.status === "bound" ? `已绑定：${b.nationalAicSlot.code}` : "未接入（预留正式颁发槽位）" })
                    ] }),
                    /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)]", children: b.nationalAicSlot.note }),
                    Pc ? /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-[var(--muted-foreground)]", children: "该 Bot 已停用或处于停用核对中，已冻结并禁止绑定正式身份编码。" }) : /* @__PURE__ */ s("div", { className: "space-y-2", children: [
                      /* @__PURE__ */ a(
                        "input",
                        {
                          type: "text",
                          "aria-label": "正式国家身份码",
                          value: Pe,
                          onChange: (N) => et(N.target.value),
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
                            value: ye,
                            onChange: (N) => qe(N.target.value),
                            placeholder: "正式颁发机构（ARSP / CA）名称",
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "input",
                          {
                            type: "text",
                            "aria-label": "ARSP 颁发凭证编号",
                            value: pt,
                            onChange: (N) => ct(N.target.value),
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
                          onClick: () => void Tc(),
                          className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                          children: "校验凭证并绑定"
                        }
                      )
                    ] }),
                    Fe && /* @__PURE__ */ s(
                      "div",
                      {
                        role: "alert",
                        className: "flex items-start gap-1.5 rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-xs text-[var(--destructive-fg)]",
                        children: [
                          /* @__PURE__ */ a(Gl, { className: "w-4 h-4 shrink-0 text-[var(--destructive)]" }),
                          /* @__PURE__ */ a("span", { children: Fe })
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
                    b.e2PublicCard.publisherDomain,
                    " ·",
                    " ",
                    b.e2PublicCard.selfAssertedNote
                  ] })
                ] }),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    onClick: () => zt("e2_preview"),
                    className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: "预览对外页"
                  }
                )
              ] })
            ] })
          ] }),
          /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)]", children: [
            /* @__PURE__ */ a("h3", { className: "text-sm font-bold text-[var(--foreground)] mb-2", children: "变更与交接记录" }),
            /* @__PURE__ */ a("ul", { className: "space-y-1.5 text-xs text-[var(--muted-foreground)]", children: b.changes.map((N) => /* @__PURE__ */ s("li", { children: [
              "• ",
              N.replace(/\bL2a\s*/g, "")
            ] }, N)) }),
            /* @__PURE__ */ a("p", { className: "mt-3 text-[11.5px] text-[var(--faint-foreground)] leading-relaxed", children: "安全与保码说明：跨企业法人迁移强制启用新身份，绝不带走原企业权限、客户资料与历史记忆；底层模型升级不单方承诺外部 AIC 保码，换模型保码以目标 ARSP 书面规则为准；停用时仅影响所选对象，岗位邮箱仍可人工正常收发。" })
          ] })
        ] }) : /* @__PURE__ */ a("div", { className: "py-16 text-center text-sm text-[var(--faint-foreground)]", children: "请选择一个 Bot 查看身份详情" })
      ] })
    ] }),
    /* @__PURE__ */ a(Xt, { open: It, onOpenChange: Ot, children: /* @__PURE__ */ a(Kt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": c,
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
              children: /* @__PURE__ */ s(
                Jt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[94vw] max-w-lg max-h-[90vh] flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "shrink-0 flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ a(Qt, { className: "text-sm font-bold text-[var(--foreground)]", children: "申请新 Bot 身份" }),
                      /* @__PURE__ */ a(Mt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭添加 Bot 弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Pt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    /* @__PURE__ */ s("div", { className: "flex-1 min-h-0 overflow-y-auto p-5 space-y-3 text-xs", children: [
                      /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2.5 text-[var(--info-fg)]", children: [
                        "新申请的 Bot 初始状态为",
                        /* @__PURE__ */ a("strong", { children: "待批准" }),
                        "，管理员批准并自动开通独立邮箱前不可代发任何邮件；每个 Bot 分配唯一且永不复用的独立邮箱前缀。"
                      ] }),
                      lt && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3.5 py-2.5 text-[var(--destructive-fg)]",
                          children: lt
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
                              value: Le,
                              onChange: (N) => bt(N.target.value),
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
                              value: O,
                              onChange: (N) => te(N.target.value),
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
                              value: Ne,
                              onChange: (N) => st(N.target.value),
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
                            Ne.trim().toLowerCase() || "<prefix>",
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
                              value: pe,
                              onChange: (N) => wt(N.target.value),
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
                              value: E,
                              onChange: (N) => Q(N.target.value),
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
                            value: ae,
                            onChange: (N) => K(N.target.value),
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
                      /* @__PURE__ */ a(Mt, { asChild: !0, children: /* @__PURE__ */ a(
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
                          onClick: () => void On(),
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
      Xt,
      {
        open: !!ft,
        onOpenChange: (N) => {
          N || U(null);
        },
        children: /* @__PURE__ */ a(Kt, { children: /* @__PURE__ */ s(
          "div",
          {
            className: "torchlink-mount-root",
            "data-torchling-theme": "v3",
            "data-theme": c,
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
                  children: /* @__PURE__ */ s(
                    Jt,
                    {
                      "aria-describedby": void 0,
                      className: "relative pointer-events-auto w-[94vw] max-w-lg max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                      style: { position: "relative", pointerEvents: "auto" },
                      children: [
                        /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--success-border)] bg-[var(--success-bg)] px-5 py-3.5", children: [
                          /* @__PURE__ */ s(Qt, { className: "inline-flex items-center gap-2 text-sm font-bold text-[var(--success-fg)]", children: [
                            /* @__PURE__ */ a(rn, { className: "w-4 h-4 text-[var(--success)] shrink-0" }),
                            "审批通过 · 独立邮箱已自动开通"
                          ] }),
                          /* @__PURE__ */ a(Mt, { asChild: !0, children: /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "关闭签发回执弹窗",
                              className: "rounded-lg p-1 text-[var(--success-fg)] hover:opacity-80 whitespace-nowrap shrink-0",
                              children: /* @__PURE__ */ a(Pt, { className: "w-4 h-4 shrink-0" })
                            }
                          ) })
                        ] }),
                        ft && /* @__PURE__ */ s("div", { className: "p-5 space-y-3.5 text-xs", children: [
                          /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 space-y-1.5", children: [
                            /* @__PURE__ */ s("div", { children: [
                              /* @__PURE__ */ a("strong", { children: "① 已自动开通独立邮箱：" }),
                              /* @__PURE__ */ a("span", { className: "font-mono text-[var(--foreground)]", children: ft.provisionedMailbox })
                            ] }),
                            /* @__PURE__ */ s("div", { className: "text-[var(--muted-foreground)]", children: [
                              "邮局账户编号：",
                              /* @__PURE__ */ a("span", { className: "font-mono", children: ft.provisionedAccountId })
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
                                  children: ft.oneTimeBindingToken
                                }
                              ),
                              /* @__PURE__ */ s(
                                "button",
                                {
                                  type: "button",
                                  onClick: () => void Sc(),
                                  className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                                  children: [
                                    un ? /* @__PURE__ */ a(Ia, { className: "w-3.5 h-3.5 shrink-0" }) : /* @__PURE__ */ a(Us, { className: "w-3.5 h-3.5 shrink-0" }),
                                    un ? "已复制" : "一键复制"
                                  ]
                                }
                              )
                            ] }),
                            /* @__PURE__ */ a("p", { className: "text-[11px] text-[var(--warning-fg)] leading-relaxed", children: ft.bindingTokenNote }),
                            /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--warning-fg)] opacity-90", children: [
                              "有效期至：",
                              ft.bindingTokenExpiresAt
                            ] })
                          ] }),
                          /* @__PURE__ */ a("div", { className: "flex justify-end", children: /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              onClick: () => U(null),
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
    /* @__PURE__ */ a(Xt, { open: A, onOpenChange: T, children: /* @__PURE__ */ a(Kt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": c,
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
              children: /* @__PURE__ */ s(
                Jt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[96vw] max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3 shrink-0", children: [
                      /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-3", children: [
                        /* @__PURE__ */ s(Qt, { className: "text-sm font-bold text-[var(--foreground)]", children: [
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
                                onClick: () => J(N.id),
                                className: `rounded-[8px] px-3 py-1 font-semibold whitespace-nowrap shrink-0 ${D === N.id ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"}`,
                                children: N.label
                              },
                              N.id
                            ))
                          }
                        )
                      ] }),
                      /* @__PURE__ */ a(Mt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭企业名片弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Pt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    p && D === "visual" && /* @__PURE__ */ a(
                      ri,
                      {
                        active: A && D === "visual",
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
                        onSaveCanvas: fn,
                        onClose: () => T(!1)
                      }
                    ),
                    p && D === "basic" && /* @__PURE__ */ s("div", { className: "p-5 overflow-y-auto min-h-0 space-y-3 text-xs max-w-2xl", children: [
                      r.role !== "manager" && /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] px-3 py-2 text-[var(--muted-foreground)]", children: "当前账号仅可查看企业基础信息；如需修改请由企业管理员操作。" }),
                      Tt && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
                          children: Tt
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
                              value: Ue,
                              onChange: (N) => P(N.target.value),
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
                              value: F,
                              onChange: (N) => we(N.target.value),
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
                            value: We,
                            onChange: (N) => Ge(N.target.value),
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
                              value: ot,
                              onChange: (N) => xt(N.target.value),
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
                              value: R,
                              onChange: (N) => Z(N.target.value),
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
                            value: oe,
                            onChange: (N) => ce(N.target.value),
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
                            value: Ke,
                            onChange: (N) => $e(N.target.value),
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
                            value: Ze,
                            onChange: (N) => Ye(N.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] disabled:opacity-60"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("div", { className: "flex justify-end gap-2 pt-2", children: [
                        /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            onClick: () => T(!1),
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                            children: "关闭"
                          }
                        ),
                        r.role === "manager" && /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            disabled: u,
                            onClick: () => void ir(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: "保存企业名片"
                          }
                        )
                      ] })
                    ] }),
                    D === "public_preview" && /* @__PURE__ */ a("div", { className: "p-5 overflow-y-auto min-h-0 space-y-4 text-xs max-w-2xl", children: Je ? /* @__PURE__ */ s(Gt, { children: [
                      /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] px-3.5 py-2.5 text-[var(--muted-foreground)]", children: [
                        /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: "诚实声明：" }),
                        Je.selfAssertedDisclaimer
                      ] }),
                      /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--background)] p-4 space-y-2", children: [
                        /* @__PURE__ */ a("div", { className: "text-base font-bold text-[var(--foreground)]", children: Je.orgName }),
                        /* @__PURE__ */ s("div", { className: "text-[var(--muted-foreground)]", children: [
                          "法人主体：",
                          Je.legalEntityName
                        ] }),
                        /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: Je.publicStatement }),
                        /* @__PURE__ */ s("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[var(--muted-foreground)]", children: [
                          /* @__PURE__ */ s("div", { children: [
                            "官网：",
                            Je.officialWebsite
                          ] }),
                          /* @__PURE__ */ s("div", { children: [
                            "独立核验电话：",
                            /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: Je.independentVerifyPhone })
                          ] }),
                          /* @__PURE__ */ s("div", { className: "sm:col-span-2 text-[11px] text-[var(--faint-foreground)]", children: [
                            "电话来源：",
                            Je.verifyPhoneSource
                          ] })
                        ] }),
                        /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--dialog)] border border-[var(--border)] px-3 py-2 text-[var(--muted-foreground)]", children: [
                          "默认权限边界：",
                          Je.defaultBotBoundaryNote
                        ] })
                      ] }),
                      /* @__PURE__ */ s("div", { className: "space-y-2", children: [
                        /* @__PURE__ */ s("div", { className: "font-bold text-[var(--foreground)]", children: [
                          "已登记 Bot 公开目录（",
                          Je.bots.length,
                          " 个）"
                        ] }),
                        /* @__PURE__ */ a("div", { className: "divide-y divide-[var(--border)] rounded-[14px] border border-[var(--border)] overflow-hidden", children: Je.bots.map((N) => {
                          const je = ma(N.status);
                          return /* @__PURE__ */ s(
                            "div",
                            {
                              className: "p-3 bg-[var(--background)] flex flex-wrap items-center justify-between gap-2",
                              children: [
                                /* @__PURE__ */ s("div", { children: [
                                  /* @__PURE__ */ s("div", { className: "font-bold text-[var(--foreground)]", children: [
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
                                    className: `rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap shrink-0 ${je.cls}`,
                                    children: je.text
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
    /* @__PURE__ */ a(Xt, { open: qt, onOpenChange: ar, children: /* @__PURE__ */ a(Kt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": c,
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
              children: /* @__PURE__ */ s(
                Jt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[92vw] max-w-lg max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ s(Qt, { className: "text-sm font-bold text-[var(--destructive)]", children: [
                        "停用并交接 · ",
                        b == null ? void 0 : b.name
                      ] }),
                      /* @__PURE__ */ a(Mt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭停用弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Pt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    b && /* @__PURE__ */ s("div", { className: "p-5 space-y-3.5 text-xs", children: [
                      /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3.5 text-[var(--warning-fg)] space-y-1", children: [
                        /* @__PURE__ */ s("div", { className: "font-bold", children: [
                          "确认停用对象：",
                          b.name,
                          "（",
                          b.internalId,
                          "）"
                        ] }),
                        /* @__PURE__ */ s("p", { children: [
                          "• 停用后仅暂停「",
                          b.name,
                          "」的代发与自动协调工作，不影响名下其他运行中的 Bot。"
                        ] }),
                        /* @__PURE__ */ s("p", { children: [
                          "• 岗位邮箱 ",
                          /* @__PURE__ */ a("strong", { children: b.mailbox }),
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
                            value: St,
                            onChange: (N) => {
                              const je = N.target.value;
                              I(je), je === "human" && Y(
                                `${yn(r.name, r.userId)}（人工值班接管）`
                              ), je === "new_bot" && Y("采购助手 Bot-2（独立新身份）");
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
                      St !== "none" && /* @__PURE__ */ s("div", { children: [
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
                            value: q,
                            onChange: (N) => Y(N.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("div", { className: "flex justify-end gap-2 pt-2", children: [
                        /* @__PURE__ */ a(Mt, { asChild: !0, children: /* @__PURE__ */ a(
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
                            onClick: () => void Ac(),
                            className: "rounded-[10px] bg-[var(--destructive-fill)] px-4 py-2 text-xs font-semibold text-[var(--destructive-foreground)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: [
                              "立即停用 ",
                              b.name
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
    /* @__PURE__ */ a(Xt, { open: ie, onOpenChange: be, children: /* @__PURE__ */ a(Kt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": c,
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
              children: /* @__PURE__ */ s(
                Jt,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[96vw] max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3 shrink-0", children: [
                      /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-3", children: [
                        /* @__PURE__ */ s(Qt, { className: "text-sm font-bold text-[var(--foreground)]", children: [
                          "Bot 电子名片 · ",
                          b == null ? void 0 : b.name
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
                                onClick: () => ke(N.id),
                                className: `rounded-[8px] px-3 py-1 font-semibold whitespace-nowrap shrink-0 ${B === N.id ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"}`,
                                children: N.label
                              },
                              N.id
                            ))
                          }
                        )
                      ] }),
                      /* @__PURE__ */ a(Mt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭 Bot 电子名片弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Pt, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    b && B === "visual" && /* @__PURE__ */ a(
                      ri,
                      {
                        active: ie && B === "visual",
                        targetType: "bot",
                        initialCanvas: (Ki = b.businessCard) == null ? void 0 : Ki.cardDesign,
                        seedInfo: {
                          orgName: b.org || (p == null ? void 0 : p.orgName) || "TorchLink",
                          displayName: ((Yi = b.businessCard) == null ? void 0 : Yi.displayName) || b.name,
                          roleTitle: ((Ji = b.businessCard) == null ? void 0 : Ji.roleTitle) || b.role,
                          mailbox: b.mailbox || `rfq-01@${(p == null ? void 0 : p.botSubdomain) || "torchling.com"}`,
                          verifyPhone: ((Qi = b.businessCard) == null ? void 0 : Qi.verifyPhone) || (p == null ? void 0 : p.independentVerifyPhone) || "021-5500-9000",
                          website: p == null ? void 0 : p.officialWebsite,
                          boundarySummary: ((es = b.businessCard) == null ? void 0 : es.boundarySummary) || (p == null ? void 0 : p.defaultBotBoundaryNote)
                        },
                        onSaveCanvas: mn,
                        onClose: () => be(!1)
                      }
                    ),
                    b && B === "signature" && /* @__PURE__ */ s("div", { className: "p-5 overflow-y-auto min-h-0 space-y-3 text-xs max-w-2xl", children: [
                      x && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
                          children: x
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
                              value: Mr,
                              onChange: (N) => Gr(N.target.value),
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
                              value: tr,
                              onChange: (N) => rr(N.target.value),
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
                              value: xr,
                              onChange: (N) => Dr(N.target.value),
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
                              value: Lt,
                              onChange: (N) => yr(N.target.value),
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
                            value: Xr,
                            onChange: (N) => Kr(N.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] leading-relaxed focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("label", { className: "inline-flex items-center gap-2 text-[var(--foreground)] cursor-pointer", children: [
                        /* @__PURE__ */ a(
                          "input",
                          {
                            type: "checkbox",
                            checked: nr,
                            onChange: (N) => jr(N.target.checked),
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
                            onClick: () => be(!1),
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                            children: "取消"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            disabled: u,
                            onClick: () => void Ec(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: "保存电子名片"
                          }
                        )
                      ] })
                    ] }),
                    b && B === "e2_preview" && /* @__PURE__ */ s("div", { className: "p-5 overflow-y-auto min-h-0 space-y-3 text-xs max-w-2xl", children: [
                      !1,
                      Te ? /* @__PURE__ */ s(Gt, { children: [
                        /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--dialog)] border border-[var(--border)] px-3 py-2 text-[var(--muted-foreground)]", children: [
                          /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: "声明性质：" }),
                          "企业自述（由",
                          " ",
                          Te.publisherDomain,
                          " ",
                          "域名发布，未经第三方机构核验，不展示绿色权威认证勾）"
                        ] }),
                        /* @__PURE__ */ s(
                          "div",
                          {
                            "data-testid": "e2-status-card",
                            "data-tone": Te.statusTone,
                            className: `rounded-[14px] border p-4 space-y-1.5 ${Te.statusTone === "revoked" ? "border-[var(--destructive-border)] bg-[var(--destructive-bg)] text-[var(--destructive-fg)]" : Te.statusTone === "unreachable" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]"}`,
                            children: [
                              /* @__PURE__ */ s("div", { className: "text-sm font-bold", children: [
                                Te.botName,
                                " · ",
                                Te.statusBanner
                              ] }),
                              /* @__PURE__ */ s("div", { children: [
                                "所属企业：",
                                Te.org,
                                " ｜ 岗位邮箱：",
                                Te.mailbox
                              ] }),
                              /* @__PURE__ */ a("p", { className: "opacity-90 leading-relaxed", children: Te.scopeSummary }),
                              Te.successorNote && /* @__PURE__ */ a("div", { className: "mt-2 rounded-[10px] bg-[var(--card)] border border-[var(--border)] px-3 py-1.5 text-[var(--foreground)]", children: Te.successorNote })
                            ]
                          }
                        ),
                        /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--background)] p-3 space-y-1", children: [
                          /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)]", children: "已知撤销历史" }),
                          /* @__PURE__ */ a("ul", { className: "list-disc pl-4 space-y-1 text-[var(--muted-foreground)]", children: Te.knownRevocationHistory.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
                        ] }),
                        /* @__PURE__ */ a("div", { className: "text-[var(--muted-foreground)]", children: Te.independentVerifyGuidance })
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
const zg = 350, Fg = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]{2,}$/;
function Nc(t) {
  const e = t.trim();
  return !e || e.length > 254 || e.includes("..") ? !1 : Fg.test(e);
}
function Cc(t) {
  return t.split(/[,;，；\s]+/).map((e) => e.trim()).filter(Boolean);
}
function wo(t) {
  return Cc(t).filter(Nc);
}
function Ug(t) {
  if (!t || typeof t != "object") return !1;
  const e = t;
  return e.name === "AbortError" || e.code === "ABORT_ERR";
}
function Hg({
  open: t,
  preset: e,
  onOpenChange: r,
  onSentOrSaved: n,
  theme: o,
  hostTokensInherited: i,
  portalContainer: d
}) {
  var qt, ar, St;
  const {
    adapter: c,
    session: f,
    controlPlaneHealth: u,
    resolvedTheme: h,
    hostTokensInherited: v
  } = Tn(), m = o ?? h ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), k = i ?? v ?? !1, p = d ?? void 0, g = u.status === "offline", [_, S] = w([]), [M, j] = w([]), [L, C] = w(""), [A, T] = w(!1), [D, J] = w(!1), [ie, be] = w(""), [B, ke] = w("human"), [X, G] = w(""), [ge, xe] = w(""), [ee, Se] = w(""), [ue, it] = w(""), [Ee, Ie] = w(""), [De, Qe] = w(""), [$, fe] = w([]), [Pe, et] = w(!1), [ye, qe] = w(null), [pt, ct] = w(!1), [Fe, Ce] = w({}), [Ue, P] = w(!1), [F, we] = w(""), [We, Ge] = w(!1), [ot, xt] = w(!1), [R, Z] = w(!1), [oe, ce] = w(""), [Ke, $e] = w(!1), [Ze, Ye] = w(!1), [Tt, ht] = w(null), [Je, Be] = w(
    null
  ), It = vt({
    subject: "",
    body: "",
    attKey: "",
    senderKey: "human",
    sigText: ""
  }), Ot = vt(!1), Le = vt(""), bt = vt(!1), O = vt(0), te = vt(null), Ne = vt(null), st = (I = !0) => {
    te.current !== null && (clearTimeout(te.current), te.current = null), Ne.current && (Ne.current.abort(), Ne.current = null), I && (O.current += 1);
  };
  at(() => {
    if (!t) return;
    let I = !0;
    return Promise.all([
      c.listBots().catch(() => []),
      c.listMailTemplates().catch(() => [])
    ]).then(([q, Y]) => {
      if (!I) return;
      S(q), j(Y);
      const z = q.find((se) => se.status === "active");
      e != null && e.botId ? G(e.botId) : z && G(z.id);
    }), () => {
      I = !1;
    };
  }, [t, c, e == null ? void 0 : e.botId]);
  const pe = He(
    () => _.find((I) => I.id === X),
    [_, X]
  ), wt = He(
    () => yn(f.name, f.userId),
    [f.name, f.userId]
  ), E = He(
    () => B === "bot" || _.some((I) => I.status === "active" || I.status === "pending_approval"),
    [_, B]
  ), Q = B === "bot" ? (pe == null ? void 0 : pe.mailbox) || "尚未选择代发 Bot" : f.mailboxAddress;
  at(() => {
    var I, q;
    if (B !== "bot") {
      J(!1);
      return;
    }
    J(!!((I = pe == null ? void 0 : pe.businessCard) != null && I.autoAppendSignature && ((q = pe == null ? void 0 : pe.businessCard) != null && q.signatureText)));
  }, [B, pe == null ? void 0 : pe.id, (qt = pe == null ? void 0 : pe.businessCard) == null ? void 0 : qt.autoAppendSignature, (ar = pe == null ? void 0 : pe.businessCard) == null ? void 0 : ar.signatureText]), at(() => {
    var mn, na;
    if (!t) {
      Ot.current = !1, st(!0), bt.current = !1, ct(!1);
      return;
    }
    st(!0), bt.current = !1, ct(!1);
    const I = !e || e.mode === "new" && !e.draftId, q = (e == null ? void 0 : e.to) ?? "", Y = (e == null ? void 0 : e.subject) ?? "", z = (e == null ? void 0 : e.body) ?? "", se = e != null && e.attachments ? e.attachments.map((Ft) => ({ ...Ft })) : [], b = I ? "human" : (e == null ? void 0 : e.senderMode) || "human", _e = ((mn = e == null ? void 0 : e.draftId) == null ? void 0 : mn.trim()) || `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    Le.current = _e, be(_e), ke(b), xe(q), Se((e == null ? void 0 : e.cc) ?? ""), it(Y), Ie(z), C(""), T(!1), Qe((e == null ? void 0 : e.quotedText) ?? ""), fe(se), et(!!(e != null && e.botOriginated)), qe(null);
    const tt = e != null && e.perVendorOverrides ? structuredClone(e.perVendorOverrides) : {}, dt = {};
    for (const [Ft, sr] of Object.entries(tt)) {
      const aa = !!sr.subjectCustomized, oa = !!(sr.bodyCustomized ?? (sr.customized && !sr.subjectCustomized && !sr.attachmentsCustomized)), On = !!sr.attachmentsCustomized;
      dt[Ft] = {
        ...sr,
        subjectCustomized: aa,
        bodyCustomized: oa,
        attachmentsCustomized: On,
        customized: aa || oa || On,
        // 未独立定制附件的收件人始终与草稿当前共用附件保持同步
        attachments: On ? sr.attachments.map(($n) => ({ ...$n })) : se.map(($n) => ({ ...$n }))
      };
    }
    const or = wo(q), zt = (e == null ? void 0 : e.perVendorOverrides) !== void 0 && or.length >= 2 && or.some((Ft) => !dt[Ft]);
    Ce(dt), P(zt), we(or[0] || ""), Ge(!1), xt(!1), Z(!1), $e(!1), Ye(!1), ht(null), Be(
      zt ? {
        tone: "warn",
        text: "草稿分家数据恢复不完整，已禁止直接发送，请逐封核对并重新确认后再发。"
      } : null
    ), ce(`idem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const ir = e != null && e.botId ? _.find((Ft) => Ft.id === e.botId) : void 0, fn = b === "bot" && ((na = ir == null ? void 0 : ir.businessCard) != null && na.autoAppendSignature) ? ir.businessCard.signatureText.trim() : "";
    It.current = {
      subject: Y,
      body: z,
      attKey: se.map((Ft) => `${Ft.id}:${Ft.sha256}`).join(","),
      senderKey: b === "bot" ? `bot:${(e == null ? void 0 : e.botId) || ""}` : "human",
      sigText: fn
    }, Ot.current = !0;
  }, [t, e, c]);
  const ae = He(() => Cc(ge), [ge]), K = He(
    () => ae.filter(Nc),
    [ae]
  ), lt = He(
    () => $.map((I) => `${I.id}:${I.sha256}`).join(","),
    [$]
  ), ze = He(() => {
    var I, q;
    return B !== "bot" || !D ? "" : ((q = (I = pe == null ? void 0 : pe.businessCard) == null ? void 0 : I.signatureText) == null ? void 0 : q.trim()) || "";
  }, [B, D, pe]), ft = B === "bot" ? `bot:${X}` : "human";
  at(() => {
    if (!t || !Ot.current) return;
    const I = It.current, q = I.subject !== ue, Y = I.body !== Ee, z = I.attKey !== lt, se = I.senderKey !== ft || I.sigText !== ze;
    !q && !Y && !z && !se || (It.current = {
      subject: ue,
      body: Ee,
      attKey: lt,
      senderKey: ft,
      sigText: ze
    }, Ce((b) => {
      if (Object.keys(b).length === 0) return b;
      const _e = {};
      for (const [tt, dt] of Object.entries(b)) {
        const or = q && !dt.subjectCustomized, zt = Y && !dt.bodyCustomized, ir = z && !dt.attachmentsCustomized;
        if (!or && !zt && !ir && !se) {
          _e[tt] = dt;
          continue;
        }
        const fn = dt.humanConfirmed;
        _e[tt] = {
          ...dt,
          subject: or ? ue : dt.subject,
          body: zt ? Ee : dt.body,
          attachments: ir ? $.map((mn) => ({ ...mn })) : dt.attachments,
          humanConfirmed: !1,
          // 共用附件变更或发件身份/Bot/签名档变更时，曾已确认或已定制项必须恢复为待重新核查
          needsRecheck: dt.needsRecheck || ir && (fn || dt.bodyCustomized || dt.subjectCustomized) || se && (fn || dt.bodyCustomized || dt.subjectCustomized)
        };
      }
      return _e;
    }));
  }, [
    t,
    ue,
    Ee,
    lt,
    $,
    ft,
    ze
  ]);
  const U = (I, q = !0) => {
    let Y = I;
    return ze && !Y.includes(ze) && (Y = Y.trim() ? `${Y.trimEnd()}

${ze}` : ze), q && De && (Y = `${Y}

--- 原邮件引文 ---
${De}`), Y;
  }, un = (I) => {
    var Y;
    if (C(I), !I) return;
    const q = M.find((z) => z.id === I);
    q && (it(q.subjectTemplate), Ie(q.bodyTemplate), Ye(!0), B === "bot" && ((Y = pe == null ? void 0 : pe.businessCard) != null && Y.signatureText) && J(q.appendBotSignature), Ce((z) => {
      if (Object.keys(z).length === 0) return z;
      const se = {};
      for (const [b, _e] of Object.entries(z)) {
        const tt = _e.humanConfirmed || _e.subjectCustomized || _e.bodyCustomized;
        se[b] = {
          ..._e,
          subject: _e.subjectCustomized ? _e.subject : q.subjectTemplate,
          body: _e.bodyCustomized ? _e.body : q.bodyTemplate,
          humanConfirmed: !1,
          needsRecheck: _e.needsRecheck || tt
        };
      }
      return se;
    }));
  }, $r = (I) => {
    const q = {};
    for (const [Y, z] of Object.entries(I)) {
      const se = {};
      z.subjectCustomized && (se.subject = z.subject), z.bodyCustomized && (se.body = U(z.body, !1)), z.attachmentsCustomized && (se.attachments = z.attachments), Object.keys(se).length > 0 && (q[Y] = se);
    }
    return q;
  }, Mr = He(
    () => JSON.stringify(
      Object.entries(Fe).map(([I, q]) => [
        I,
        q.subjectCustomized,
        q.bodyCustomized,
        q.attachmentsCustomized,
        q.subject,
        q.body,
        q.attachments.map((Y) => `${Y.id}:${Y.sha256}`),
        q.needsRecheck
      ])
    ),
    [Fe]
  ), Gr = (I) => {
    bt.current = !1, ct(!1), qe(I), I.isCrossVendorRfq && (Ce((q) => {
      const Y = {};
      for (const z of I.isolatedPreviews) {
        const se = q[z.recipientEmail];
        se ? Y[z.recipientEmail] = {
          ...se,
          subject: se.subjectCustomized ? se.subject : ue,
          body: se.bodyCustomized ? se.body : Ee,
          attachments: se.attachmentsCustomized ? se.attachments : z.attachments.map((b) => ({ ...b })),
          systemChecked: z.systemChecked
        } : Y[z.recipientEmail] = {
          subject: ue,
          body: Ee,
          attachments: z.attachments.map((b) => ({ ...b })),
          customized: !1,
          subjectCustomized: !1,
          bodyCustomized: !1,
          attachmentsCustomized: !1,
          systemChecked: z.systemChecked,
          humanConfirmed: !1,
          needsRecheck: !1
        };
      }
      return Y;
    }), we(
      (q) => {
        var Y;
        return I.isolatedPreviews.some((z) => z.recipientEmail === q) ? q : ((Y = I.isolatedPreviews[0]) == null ? void 0 : Y.recipientEmail) || "";
      }
    ));
  }, tr = B === "bot" ? X : "";
  at(() => {
    if (!t) {
      st(!0);
      return;
    }
    if (st(!0), K.length === 0) {
      bt.current = !1, ct(!1), qe(null);
      return;
    }
    bt.current = !0, ct(!0);
    const I = $r(Fe), q = {
      draftId: ie,
      threadId: e == null ? void 0 : e.threadId,
      senderMode: B,
      botId: B === "bot" ? X : void 0,
      recipients: K,
      cc: ee ? wo(ee) : [],
      subject: ue,
      body: U(Ee, !0),
      quotedText: De,
      attachments: $,
      perVendorOverrides: Object.keys(I).length ? I : void 0
    };
    return te.current = setTimeout(() => {
      te.current = null;
      const Y = ++O.current, z = new AbortController();
      Ne.current = z, c.preSendCheck(q, { signal: z.signal }).then((se) => {
        Y !== O.current || z.signal.aborted || (Ne.current === z && (Ne.current = null), Gr(se));
      }).catch((se) => {
        Y !== O.current || z.signal.aborted || Ug(se) || (Ne.current === z && (Ne.current = null), Be({
          tone: "error",
          text: Rt(se, "发前核查失败，请稍后重试")
        }));
      });
    }, zg), () => {
      st(!0);
    };
  }, [
    t,
    c,
    ie,
    e == null ? void 0 : e.threadId,
    B,
    tr,
    ge,
    K.join(","),
    ee,
    ue,
    Ee,
    ze,
    De,
    lt,
    Mr
  ]);
  const rr = He(
    () => M.find((I) => I.id === L) ?? null,
    [M, L]
  ), xr = He(() => {
    if (!(rr != null && rr.visualDesign)) return null;
    try {
      return Id(rr.visualDesign);
    } catch {
      return null;
    }
  }, [rr]), Dr = () => {
    var q, Y;
    const I = ie.trim() || Le.current || ((q = e == null ? void 0 : e.draftId) == null ? void 0 : q.trim()) || `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    return Le.current || (Le.current = I), {
      id: I,
      mode: (e == null ? void 0 : e.mode) || "new",
      threadId: (Y = e == null ? void 0 : e.threadId) != null && Y.trim() ? e.threadId.trim() : void 0,
      senderMode: B,
      // Bug-3 fix: NEVER pass empty string botId (triggers PG FK violation on compose_drafts.bot_id)
      botId: B === "bot" && X.trim() ? X.trim() : void 0,
      to: ge ?? "",
      cc: ee.trim() ? ee.trim() : void 0,
      subject: ue ?? "",
      body: Ee ?? "",
      quotedText: De.trim() ? De : void 0,
      attachments: $,
      botOriginated: Pe,
      approvedByHuman: !1,
      // P0-1：完整持久化每封独立正文、独立附件与审核状态
      perVendorOverrides: Object.keys(Fe).length > 0 ? Fe : void 0
    };
  }, Lt = !!(ge.trim() || ue.trim() || Ee.trim() || $.length > 0);
  at(() => {
    if (!t || !Ze || !Lt || g) return;
    let I = !1;
    const q = setTimeout(() => {
      const Y = Dr();
      c.saveDraft(Y).then((z) => {
        I || (z != null && z.id && z.id !== Le.current && (Le.current = z.id, be(z.id)), ht("已自动保存草稿"), Ye(!1), n({
          savedDraftId: (z == null ? void 0 : z.id) || Y.id,
          threadId: (z == null ? void 0 : z.threadId) ?? Y.threadId,
          revision: z == null ? void 0 : z.updatedAt
        }));
      }).catch((z) => {
        if (I) return;
        const se = Rt(z, "草稿保存失败");
        ht(`自动保存失败（${se}），请点击“存草稿”重试`), Be({
          tone: "error",
          text: `自动保存草稿失败：${se}`
        });
      });
    }, 600);
    return () => {
      I = !0, clearTimeout(q);
    };
  }, [
    t,
    Ze,
    Lt,
    g,
    ie,
    B,
    X,
    ge,
    ee,
    ue,
    Ee,
    lt,
    Mr
  ]);
  const yr = (I, q, Y) => {
    Ye(!0), Ce((z) => {
      const se = z[I] || {
        subject: ue,
        body: Ee,
        attachments: $.map((tt) => ({ ...tt })),
        customized: !1,
        subjectCustomized: !1,
        bodyCustomized: !1,
        attachmentsCustomized: !1,
        systemChecked: !0,
        humanConfirmed: !1,
        needsRecheck: !1
      }, b = q === "subject" ? !0 : se.subjectCustomized, _e = q === "body" ? !0 : se.bodyCustomized;
      return {
        ...z,
        [I]: {
          ...se,
          [q]: Y,
          subjectCustomized: b,
          bodyCustomized: _e,
          customized: b || _e || se.attachmentsCustomized,
          // 改一封仅要求该封重审，且重置本人确认（不影响其他已确认封，也不固化未改过的附件）
          needsRecheck: !0,
          humanConfirmed: !1
        }
      };
    });
  }, Xr = async (I) => {
    const q = Fe[I];
    if (!q) return;
    const Y = q.subjectCustomized ? q.subject : ue, z = q.bodyCustomized ? q.body : Ee, se = q.attachmentsCustomized ? q.attachments : $;
    try {
      const b = await c.preSendCheck({
        draftId: ie,
        senderMode: B,
        botId: B === "bot" ? X : void 0,
        recipients: [I],
        subject: Y,
        body: U(z, !1),
        attachments: se
      });
      Ye(!0), Ce((_e) => ({
        ..._e,
        [I]: {
          ..._e[I],
          subject: Y,
          body: z,
          attachments: se.map((tt) => ({ ...tt })),
          needsRecheck: !1,
          systemChecked: b.canSendImmediately,
          humanConfirmed: b.canSendImmediately
        }
      })), b.highRiskDualApproval && qe(
        (_e) => _e ? {
          ..._e,
          canSendImmediately: !1,
          blockedReason: b.blockedReason,
          highRiskDualApproval: b.highRiskDualApproval
        } : b
      );
    } catch (b) {
      Be({
        tone: "error",
        text: `重新核查失败：${Rt(b, "请稍后重试")}`
      });
    }
  }, Kr = (I) => {
    Ye(!0), P(!1), Ce((q) => {
      const Y = q[I];
      return !Y || Y.needsRecheck || !Y.systemChecked ? q : {
        ...q,
        [I]: {
          ...Y,
          humanConfirmed: !0
        }
      };
    });
  }, nr = !!(ye != null && ye.isCrossVendorRfq && ye.isolatedPreviews.length >= 2), jr = nr && Object.values(Fe).some((I) => I.needsRecheck), x = !nr || ye.isolatedPreviews.length > 0 && ye.isolatedPreviews.every((I) => {
    const q = Fe[I.recipientEmail];
    return !!(q && q.systemChecked && !q.needsRecheck && q.humanConfirmed);
  }), W = async () => {
    try {
      const I = await c.saveDraft(Dr());
      return Ye(!1), ht("草稿已保存"), Be({ tone: "info", text: "草稿已保存（含分家独立内容与审核状态），可在草稿箱继续编辑。" }), n({
        savedDraftId: I.id,
        threadId: I.threadId,
        revision: I.updatedAt,
        message: "草稿已保存"
      }), !0;
    } catch (I) {
      const q = Rt(I, "保存草稿失败，已保留窗口防丢稿");
      return Be({
        tone: "error",
        text: `保存草稿失败：${q}`
      }), !1;
    }
  }, le = async (I) => {
    if (I) {
      r(!0);
      return;
    }
    Ze && Lt && !Ke && !await W() || r(!1);
  }, Me = () => {
    Ye(!0);
    const I = {
      id: `att_local_${Date.now()}`,
      name: `询价技术参数说明_${$.length + 1}.pdf`,
      sizeLabel: "128 KB",
      sha256: "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae",
      contentType: "application/pdf"
    };
    fe((q) => [...q, I]);
  }, Te = async () => {
    if (R || Ke || g) return;
    if (K.length === 0) {
      Be({ tone: "error", text: "请先填写至少一个有效的收件人邮箱地址。" });
      return;
    }
    if (ae.length > K.length) {
      Be({ tone: "error", text: "收件人中包含格式不完整的邮箱地址，请检查后再发送。" });
      return;
    }
    if (Ue) {
      Be({
        tone: "warn",
        text: "草稿恢复不完整，已禁止发送，请逐封核对并确认后再发。"
      });
      return;
    }
    if (jr) {
      Be({
        tone: "warn",
        text: "您修改了其中一封独立询价邮件，请先完成该封核查后再发送。"
      });
      return;
    }
    if (!x) {
      Be({
        tone: "warn",
        text: "跨供应商询价需逐封点开并完成“本人确认本封”后方可发送。"
      });
      return;
    }
    st(!0);
    const I = ++O.current;
    Z(!0), Be(null);
    try {
      const q = $r(Fe), Y = await c.preSendCheck({
        draftId: ie,
        threadId: e == null ? void 0 : e.threadId,
        senderMode: B,
        botId: B === "bot" ? X : void 0,
        recipients: K,
        cc: ee ? wo(ee) : [],
        subject: ue || "(无主题)",
        body: U(Ee, !0),
        quotedText: De,
        attachments: $,
        perVendorOverrides: Object.keys(q).length ? q : void 0
      });
      if (I !== O.current)
        return;
      if (Gr(Y), !Y.canSendImmediately) {
        Be({
          tone: "warn",
          text: Y.blockedReason || Y.botNotApprovedError || "发前核查未通过，已暂停发送"
        });
        return;
      }
      if (Y.isCrossVendorRfq && Y.isolatedPreviews.length >= 2 && !Y.isolatedPreviews.every((_e) => {
        const tt = Fe[_e.recipientEmail];
        return !!(tt && tt.systemChecked && !tt.needsRecheck && tt.humanConfirmed);
      })) {
        Be({
          tone: "warn",
          text: "跨供应商询价需逐封点开并完成“本人确认本封”后方可发送。"
        });
        return;
      }
      const z = [];
      let se = !1;
      for (const b of Y.isolatedPreviews) {
        const _e = b.approvalFreeze;
        if (!_e) {
          Be({ tone: "warn", text: "缺少审批冻结快照，已拦截发送。" });
          return;
        }
        const tt = await c.sendMailAction(_e.actionId, {
          approval_id: _e.approvalId,
          expected_binding_digest: _e.bindingDigest,
          idempotency_key: `${oe}:${b.recipientEmail}`,
          fencing_epoch: _e.fencingEpoch
        });
        if (tt.blocked) {
          Be({ tone: "warn", text: tt.message });
          return;
        }
        tt.actions.some((dt) => dt.state === "in_flight_unknown") && (se = !0);
        for (const dt of tt.createdThreads)
          z.push(dt.id);
      }
      if (Ye(!1), se) {
        $e(!0), Be({
          tone: "warn",
          text: Po
        }), n({
          createdThreadId: z[0],
          message: Po
        });
        return;
      }
      n({
        createdThreadId: z[0],
        message: Y.isCrossVendorRfq ? `已按单家隔离原则分别发送 ${z.length} 封独立询价邮件` : "邮件已提交，服务商已受理"
      }), r(!1);
    } catch (q) {
      Be({
        tone: "error",
        text: Rt(q, "发送失败，请稍后再试")
      });
    } finally {
      Z(!1);
    }
  }, _t = (e == null ? void 0 : e.mode) === "reply" ? "回复邮件" : (e == null ? void 0 : e.mode) === "reply_all" ? "全部回复" : (e == null ? void 0 : e.mode) === "forward" ? "转发邮件" : "写邮件";
  return /* @__PURE__ */ a(Xt, { open: t, onOpenChange: (I) => void le(I), children: /* @__PURE__ */ a(Kt, { container: p, children: /* @__PURE__ */ s(
    "div",
    {
      className: "torchlink-mount-root",
      "data-torchling-theme": "v3",
      "data-theme": m,
      "data-host-tokens": k ? "inherited" : "fallback",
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
            children: /* @__PURE__ */ s(
              Jt,
              {
                "aria-describedby": void 0,
                "data-precheck-stale": pt ? "true" : "false",
                className: "relative pointer-events-auto w-[95vw] max-w-2xl max-h-[90vh] flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl",
                style: { position: "relative", pointerEvents: "auto" },
                children: [
                  /* @__PURE__ */ s("div", { className: "shrink-0 flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 min-w-0", children: [
                      /* @__PURE__ */ a(Qt, { className: "text-sm font-bold text-[var(--foreground)]", children: _t }),
                      Pe && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--info-bg)] border border-[var(--info-border)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--info-fg)]", children: "由助手起草，等你确认" }),
                      Tt && /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--muted-foreground)]", children: Tt })
                    ] }),
                    /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        "aria-label": "关闭写信窗口",
                        onClick: () => void le(!1),
                        className: "rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                        children: /* @__PURE__ */ a(Pt, { className: "w-4 h-4 shrink-0" })
                      }
                    )
                  ] }),
                  /* @__PURE__ */ s(
                    "div",
                    {
                      "data-testid": "compose-dialog-scroll-body",
                      className: "flex-1 min-h-0 overflow-y-auto p-5 space-y-3.5",
                      children: [
                        g && /* @__PURE__ */ a(
                          "div",
                          {
                            role: "alert",
                            className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3.5 py-2.5 text-xs text-[var(--destructive-fg)]",
                            children: "控制面连接已中断，离线期间已暂停发送（可先保存草稿，或使用服务商后台逃生卡核对）。"
                          }
                        ),
                        E ? /* @__PURE__ */ s("div", { className: "space-y-2", children: [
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
                                      onChange: (I) => {
                                        ke(I.target.value), Ye(!0);
                                      },
                                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                                      children: [
                                        /* @__PURE__ */ s("option", { value: "human", children: [
                                          "我本人发送（",
                                          wt,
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
                                      value: X,
                                      onChange: (I) => {
                                        G(I.target.value), Ye(!0);
                                      },
                                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                                      children: _.map((I) => /* @__PURE__ */ s("option", { value: I.id, children: [
                                        I.name,
                                        "（",
                                        I.status === "active" ? "运行中" : I.status === "pending_approval" ? "待批准 · 不可代发" : "已停用",
                                        "）"
                                      ] }, I.id))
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
                                /* @__PURE__ */ a("span", { className: "font-mono font-medium text-[var(--foreground)] break-all", children: Q })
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
                                /* @__PURE__ */ a("span", { className: "inline-flex items-center rounded-md bg-[var(--primary-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--gold-fg)] shrink-0", children: wt }),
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
                        (ye == null ? void 0 : ye.botNotApprovedError) && /* @__PURE__ */ s(
                          "div",
                          {
                            role: "alert",
                            className: "flex items-start gap-2 rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3.5 py-2.5 text-xs text-[var(--destructive-fg)]",
                            children: [
                              /* @__PURE__ */ a(Gl, { className: "w-4 h-4 shrink-0 mt-0.5 text-[var(--destructive)]" }),
                              /* @__PURE__ */ a("span", { children: ye.botNotApprovedError })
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
                              value: ge,
                              onChange: (I) => {
                                xe(I.target.value), Ye(!0);
                              },
                              placeholder: "例如：sales@huaneng.example",
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        ee && /* @__PURE__ */ s("div", { children: [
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
                              value: ee,
                              onChange: (I) => {
                                Se(I.target.value), Ye(!0);
                              },
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        M.length > 0 && /* @__PURE__ */ s("div", { className: "space-y-2 rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] px-3 py-2", children: [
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
                                value: L,
                                onChange: (I) => {
                                  un(I.target.value), T(!1);
                                },
                                className: "flex-1 min-w-[180px] rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                                children: [
                                  /* @__PURE__ */ a("option", { value: "", children: "选择常用邮件模板（一键填充主题与正文）..." }),
                                  M.map((I) => /* @__PURE__ */ s("option", { value: I.id, children: [
                                    I.name,
                                    I.visualDesign ? " [品牌视觉信纸]" : "",
                                    " — ",
                                    I.subjectTemplate
                                  ] }, I.id))
                                ]
                              }
                            ),
                            xr && /* @__PURE__ */ s(
                              "button",
                              {
                                type: "button",
                                onClick: () => T((I) => !I),
                                className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--gold-border)] bg-[var(--gold-bg)] px-2.5 py-1.5 text-xs font-semibold text-[var(--gold-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
                                children: [
                                  /* @__PURE__ */ a(Za, { className: "w-3.5 h-3.5 shrink-0" }),
                                  A ? "收起视觉信纸预览" : "预览视觉信纸"
                                ]
                              }
                            )
                          ] }),
                          A && xr && /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-2", children: /* @__PURE__ */ a(
                            "iframe",
                            {
                              title: "写信视觉信纸预览",
                              sandbox: "",
                              referrerPolicy: "no-referrer",
                              srcDoc: xr,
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
                              value: ue,
                              onChange: (I) => {
                                it(I.target.value), Ye(!0);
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
                              value: Ee,
                              onChange: (I) => {
                                Ie(I.target.value), Ye(!0);
                              },
                              placeholder: "请输入邮件内容...",
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] leading-relaxed focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        B === "bot" && ((St = pe == null ? void 0 : pe.businessCard) == null ? void 0 : St.signatureText) && /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--jade-border)] bg-[var(--jade-bg)] p-3 space-y-2 text-xs", children: [
                          /* @__PURE__ */ s("label", { className: "inline-flex items-center gap-2 font-semibold text-[var(--jade-fg)] cursor-pointer", children: [
                            /* @__PURE__ */ a(
                              "input",
                              {
                                type: "checkbox",
                                "aria-label": "附带 Bot 电子名片签名档",
                                checked: D,
                                onChange: (I) => {
                                  J(I.target.checked), Ye(!0);
                                },
                                className: "shrink-0"
                              }
                            ),
                            "附带 Bot 电子名片签名档（",
                            pe.name,
                            " · ",
                            pe.mailbox,
                            "）"
                          ] }),
                          D && /* @__PURE__ */ a(
                            "pre",
                            {
                              "data-testid": "compose-bot-signature-preview",
                              className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-3 py-2 font-sans text-[11px] text-[var(--muted-foreground)] whitespace-pre-wrap leading-relaxed",
                              children: pe.businessCard.signatureText
                            }
                          )
                        ] }),
                        De && /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-3 text-xs text-[var(--muted-foreground)]", children: [
                          /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "原邮件引文预览" }),
                          /* @__PURE__ */ a("div", { className: "whitespace-pre-wrap line-clamp-4", children: De })
                        ] }),
                        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
                          /* @__PURE__ */ s(
                            "button",
                            {
                              type: "button",
                              onClick: Me,
                              className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                              children: [
                                /* @__PURE__ */ a(Wl, { className: "w-3.5 h-3.5 shrink-0" }),
                                "添加询价附件"
                              ]
                            }
                          ),
                          $.map((I) => /* @__PURE__ */ s(
                            "span",
                            {
                              className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-2.5 py-1 text-xs text-[var(--foreground)]",
                              children: [
                                /* @__PURE__ */ a(Ga, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
                                I.name,
                                " (",
                                I.sizeLabel,
                                ")",
                                /* @__PURE__ */ a(
                                  "button",
                                  {
                                    type: "button",
                                    "aria-label": `移除附件 ${I.name}`,
                                    onClick: () => {
                                      Ye(!0), fe((q) => q.filter((Y) => Y.id !== I.id));
                                    },
                                    className: "text-[var(--faint-foreground)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                                    children: /* @__PURE__ */ a(Pt, { className: "w-3 h-3 shrink-0" })
                                  }
                                )
                              ]
                            },
                            I.id
                          ))
                        ] }),
                        nr && ye && /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--info-border)] bg-[var(--info-bg)] p-4 space-y-3", children: [
                          /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                            /* @__PURE__ */ s("div", { className: "text-xs font-bold text-[var(--info-fg)]", children: [
                              "将分别发送 ",
                              ye.isolatedPreviews.length,
                              " 封 · 逐封查看（单家完全隔离）"
                            ] }),
                            /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--info-fg)] opacity-90", children: "每家仅见本方地址、引文与附件；需逐封查看并由本人确认后方可发送" })
                          ] }),
                          /* @__PURE__ */ a("div", { className: "flex flex-wrap gap-1.5", role: "tablist", "aria-label": "逐封独立预览", children: ye.isolatedPreviews.map((I, q) => {
                            const Y = Fe[I.recipientEmail], z = F === I.recipientEmail;
                            return /* @__PURE__ */ s(
                              "button",
                              {
                                type: "button",
                                role: "tab",
                                "aria-selected": z,
                                onClick: () => we(I.recipientEmail),
                                className: `inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium border whitespace-nowrap shrink-0 ${z ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" : "bg-[var(--card)] text-[var(--foreground)] border-[var(--input)] hover:bg-[var(--muted)]"}`,
                                children: [
                                  /* @__PURE__ */ s("span", { children: [
                                    "第 ",
                                    q + 1,
                                    " 封 · ",
                                    I.vendorName
                                  ] }),
                                  Y != null && Y.needsRecheck ? /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--warning-bg)] text-[var(--warning-fg)] px-1.5 text-[10px]", children: "需重审" }) : Y != null && Y.humanConfirmed ? /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-0.5 text-[10px] opacity-95", children: [
                                    /* @__PURE__ */ a(Ia, { className: "w-3 h-3 shrink-0" }),
                                    "本人已确认"
                                  ] }) : /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--muted)] text-[var(--muted-foreground)] px-1.5 text-[10px]", children: "待本人确认" })
                                ]
                              },
                              I.recipientEmail
                            );
                          }) }),
                          F && Fe[F] && /* @__PURE__ */ s(
                            "div",
                            {
                              role: "tabpanel",
                              className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-3.5 space-y-2.5",
                              children: [
                                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 text-xs", children: [
                                  /* @__PURE__ */ s("span", { className: "font-semibold text-[var(--foreground)]", children: [
                                    "独立收件人：",
                                    F
                                  ] }),
                                  /* @__PURE__ */ s("span", { className: "text-[11px] text-[var(--muted-foreground)]", children: [
                                    "系统检查：",
                                    Fe[F].systemChecked ? "已通过" : "未通过",
                                    " ｜ 本人确认：",
                                    Fe[F].humanConfirmed ? "已确认" : "待确认"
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
                                      value: Fe[F].subject,
                                      onChange: (I) => yr(F, "subject", I.target.value),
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
                                      value: Fe[F].body,
                                      onChange: (I) => yr(F, "body", I.target.value),
                                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                                    }
                                  )
                                ] }),
                                ze && /* @__PURE__ */ s(
                                  "div",
                                  {
                                    "data-testid": "vendor-effective-signature-preview",
                                    className: "rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-2.5 py-2 text-[11px] text-[var(--jade-fg)]",
                                    children: [
                                      /* @__PURE__ */ a("div", { className: "font-semibold mb-1", children: "本封发送时自动附带的 Bot 电子名片签名档预览" }),
                                      /* @__PURE__ */ a("pre", { className: "font-sans whitespace-pre-wrap leading-relaxed opacity-90", children: ze })
                                    ]
                                  }
                                ),
                                Fe[F].attachments.length > 0 && /* @__PURE__ */ s("div", { className: "flex flex-wrap gap-1.5 text-[11px] text-[var(--muted-foreground)]", children: [
                                  /* @__PURE__ */ a("span", { children: "本封附件：" }),
                                  Fe[F].attachments.map((I) => /* @__PURE__ */ a(
                                    "span",
                                    {
                                      className: "rounded bg-[var(--muted)] px-2 py-0.5 font-medium text-[var(--foreground)]",
                                      children: I.name
                                    },
                                    I.id
                                  ))
                                ] }),
                                Fe[F].needsRecheck ? /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--warning-bg)] border border-[var(--warning-border)] px-3 py-2 text-xs text-[var(--warning-fg)]", children: [
                                  /* @__PURE__ */ a("span", { children: "本封内容已修改，仅需重新核查这一封（其余封保持原状态）。" }),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      onClick: () => void Xr(F),
                                      className: "rounded-[10px] bg-[var(--primary)] px-2.5 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                                      children: "重新核查本封"
                                    }
                                  )
                                ] }) : Fe[F].humanConfirmed ? null : /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--info-bg)] border border-[var(--info-border)] px-3 py-2 text-xs text-[var(--info-fg)]", children: [
                                  /* @__PURE__ */ a("span", { children: "请核对本封地址、正文与附件后，点击确认本封内容。" }),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      onClick: () => Kr(F),
                                      className: "rounded-[10px] bg-[var(--primary)] px-2.5 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                                      children: "本人确认本封"
                                    }
                                  )
                                ] })
                              ]
                            }
                          )
                        ] }),
                        (ye == null ? void 0 : ye.highRiskDualApproval) && /* @__PURE__ */ s(
                          "div",
                          {
                            role: "alert",
                            className: "rounded-[14px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3.5 text-xs text-[var(--warning-fg)] space-y-2",
                            children: [
                              /* @__PURE__ */ s("div", { className: "flex items-start justify-between gap-2", children: [
                                /* @__PURE__ */ s("div", { className: "flex items-start gap-2", children: [
                                  /* @__PURE__ */ a(Sn, { className: "w-4 h-4 text-[var(--warning)] shrink-0 mt-0.5" }),
                                  /* @__PURE__ */ s("div", { children: [
                                    /* @__PURE__ */ a("div", { className: "font-semibold", children: "这句话可能表示同意留货，已暂停自动回复与直接发送" }),
                                    /* @__PURE__ */ s("p", { className: "mt-1 opacity-90", children: [
                                      "已同步提交",
                                      " ",
                                      /* @__PURE__ */ a("strong", { children: ye.highRiskDualApproval.routedTo.join(" 与 ") }),
                                      " ",
                                      "共同确认；切换为本人发送或等待超时均不会自动放行。"
                                    ] })
                                  ] })
                                ] }),
                                /* @__PURE__ */ a(
                                  "button",
                                  {
                                    type: "button",
                                    onClick: () => Ge((I) => !I),
                                    className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                                    children: We ? "收起原话" : "查看原话"
                                  }
                                )
                              ] }),
                              We && /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--warning-border)] px-3 py-2 text-xs text-[var(--foreground)]", children: [
                                "触发原话：",
                                ye.highRiskDualApproval.originalQuote
                              ] })
                            ]
                          }
                        ),
                        Je && /* @__PURE__ */ a(
                          "div",
                          {
                            role: "status",
                            className: `rounded-[10px] border px-3.5 py-2.5 text-xs ${Je.tone === "error" ? "border-[var(--destructive-border)] bg-[var(--destructive-bg)] text-[var(--destructive-fg)]" : Je.tone === "warn" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]"}`,
                            children: Je.text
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
                          /* @__PURE__ */ a("span", { children: B === "bot" && pe ? `由 ${pe.name} 起草/代发，需您明确点击确认` : "由您本人身份发送" }),
                          !1
                        ] }),
                        /* @__PURE__ */ s("div", { className: "flex items-center gap-2 shrink-0", children: [
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              onClick: () => void W(),
                              className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                              children: "存草稿"
                            }
                          ),
                          /* @__PURE__ */ s(
                            "button",
                            {
                              type: "button",
                              disabled: g || R || Ke || Ue || !!(ye != null && ye.highRiskDualApproval) || !!(ye != null && ye.botNotApprovedError) || jr || !x,
                              onClick: () => void Te(),
                              className: "inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
                              children: [
                                /* @__PURE__ */ a(Zl, { className: "w-3.5 h-3.5 shrink-0" }),
                                Ke ? "正在核对，请勿重发" : g ? "控制面离线 · 暂停发送" : nr && ye ? `分别发送 ${ye.isolatedPreviews.length} 封` : "发送邮件"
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
function kd({
  health: t,
  onRetry: e,
  defaultOpenEscapeCard: r = !1
}) {
  const [n, o] = w(r);
  return t.status !== "offline" ? null : /* @__PURE__ */ s(Gt, { children: [
    /* @__PURE__ */ s(
      "div",
      {
        role: "alert",
        className: "flex flex-wrap items-center justify-between gap-3 bg-[var(--destructive-fill)] px-4 py-2 text-xs text-[var(--destructive-foreground)] shrink-0",
        children: [
          /* @__PURE__ */ s("div", { className: "flex items-center gap-2 font-semibold min-w-0", children: [
            /* @__PURE__ */ a(Vs, { className: "w-4 h-4 shrink-0" }),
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
                  /* @__PURE__ */ a(Vs, { className: "w-4 h-4 text-[var(--destructive)] shrink-0" }),
                  "服务商后台应急逃生卡（预缓存 · 零明文凭据）"
                ] }),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    "aria-label": "关闭逃生卡",
                    onClick: () => o(!1),
                    className: "rounded-lg p-1 text-[var(--destructive-fg)] hover:opacity-80 whitespace-nowrap shrink-0",
                    children: /* @__PURE__ */ a(Pt, { className: "w-4 h-4 shrink-0" })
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
                        /* @__PURE__ */ a(Xo, { className: "w-3.5 h-3.5 shrink-0" }),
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
                        /* @__PURE__ */ a(Xo, { className: "w-3.5 h-3.5 shrink-0" }),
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
function ko() {
  return typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}
function No() {
  if (typeof window > "u" || typeof document > "u") return !1;
  try {
    return window.getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim().length > 0;
  } catch {
    return !1;
  }
}
function _c(t) {
  const [e, r] = w(ko), [n, o] = w(No);
  return at(() => {
    if (typeof document > "u" || (o(No()), t) || (r(ko()), typeof MutationObserver > "u")) return;
    const i = new MutationObserver(() => {
      r(ko()), o(No());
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
function Lr(t) {
  return typeof crypto < "u" && typeof crypto.randomUUID == "function" ? `${t}_${crypto.randomUUID()}` : `${t}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}
function Nd(t, e, r = 280) {
  const o = (t && t.trim().length > 0 ? t : (e ?? "").replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ").replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")).replace(/<[^>]+>/g, " ").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").replace(/\s+/g, " ").trim();
  return o.length <= r ? o : `${o.slice(0, Math.max(0, r - 1))}…`;
}
function Vg(t) {
  const e = ["mail.ready", "mail.sessionInvalid", "mail.draftSaved"];
  return t != null && t.toTask && e.push("mail.toTask"), t != null && t.toSchedule && e.push("mail.toSchedule"), t != null && t.saveAttachment && e.push("mail.saveAttachment"), t != null && t.pickMail && e.push("mail.referenceSelected"), t != null && t.calendarInvite && e.push("mail.inviteStatus"), e;
}
function Wg({
  adapter: t,
  onNavigateToHostOrgBot: e
}) {
  const [r, n] = w([]), [o, i] = w(!0), [d, c] = w(null);
  return at(() => {
    let f = !1;
    return i(!0), t.listBots().then((u) => {
      f || (n(u), c(null));
    }).catch((u) => {
      f || c(u instanceof Error ? u.message : "加载企业名片与交接记录失败");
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
                /* @__PURE__ */ a(Fs, { className: "w-3.5 h-3.5 shrink-0" })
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
            (v) => Un(v.state)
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
                        /* @__PURE__ */ a(Fs, { className: "w-3 h-3 shrink-0" })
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
const rx = ai(
  function({
    adapter: e,
    apiBaseUrl: r = "/api/v1/torchlink",
    hostMode: n = "standalone",
    activeApp: o = "mail",
    onNavigateApp: i,
    onNavigateToHostOrgBot: d,
    readOnlyDeadlines: c,
    milestoneSourceDisconnected: f = !1,
    globalSearch: u,
    onGlobalSearchChange: h,
    theme: v,
    hostCapabilities: m,
    visible: k = !0,
    onHostAction: p
  }, g) {
    const _ = He(
      () => e ? null : new Wf({ baseUrl: r }),
      [e, r]
    ), S = e ?? _, M = n === "torchling-embedded", { resolvedTheme: j, hostTokensInherited: L } = _c(v), [C, A] = w(null), [T, D] = w(null), [J, ie] = w(null), [be, B] = w(null), [ke, X] = w(""), [G, ge] = w(void 0), [xe, ee] = w(!1), [Se, ue] = w(null), [it, Ee] = w(!1), [Ie, De] = w(
      o === "contacts" ? "contacts" : "mail"
    ), [Qe, $] = w(0), [fe, Pe] = w(null), [et, ye] = w(""), [qe, pt] = w([]), [ct, Fe] = w(!1), [Ce, Ue] = w(null), P = vt(!1), F = vt(0), we = vt(0), We = vt(null), Ge = vt(null), ot = vt(void 0), xt = vt(k), R = vt(p);
    R.current = p;
    const Z = vt(m);
    Z.current = m;
    const oe = vt(null), ce = mt(
      async (O) => {
        const te = R.current;
        if (te)
          try {
            return await te(O);
          } catch {
            return;
          }
      },
      []
    ), Ke = mt(
      (O) => {
        const te = we.current;
        if (Ge.current === te) return;
        Ge.current = te;
        const Ne = di(O), st = O.status ?? (O.code === "401_UNAUTHENTICATED" ? 401 : 403);
        ce({
          v: 1,
          type: "mail.sessionInvalid",
          requestId: Lr("req"),
          nonce: Lr("nonce"),
          issuedAt: (/* @__PURE__ */ new Date()).toISOString(),
          ...ot.current ? { mailboxId: ot.current } : {},
          payload: {
            reason: (Ne == null ? void 0 : Ne.reason) ?? O.code,
            statusCode: st,
            authState: "invalid",
            sessionEpoch: te
          }
        });
      },
      [ce]
    ), $e = mt(() => {
      const O = oe.current;
      O && (oe.current = null, Pe(null), O.resolve({
        v: 1,
        type: "host.action.result",
        requestId: O.requestId,
        status: "cancelled"
      }));
    }, []), Ze = mt(
      (O) => {
        $e(), P.current = !1, A(null), B({ code: O.code, message: O.message }), Ke(O);
      },
      [Ke, $e]
    );
    at(() => () => {
      const O = oe.current;
      O && (oe.current = null, O.resolve({
        v: 1,
        type: "host.action.result",
        requestId: O.requestId,
        status: "cancelled"
      }));
    }, []), at(() => {
      M && (o === "bots" ? d == null || d() : o === "contacts" ? De("contacts") : o === "mail" && De("mail"));
    }, [M, o, d]);
    const Ye = u ?? ke, Tt = h ?? X, ht = mt(
      (O) => {
        (O.code === "401_UNAUTHENTICATED" || Fn(O, {
          source: "sub_api",
          sessionLoaded: P.current
        })) && Ze(O);
      },
      [Ze]
    ), Je = mt(async () => {
      const O = ++F.current;
      P.current || B(null);
      let te;
      try {
        te = await S.getSessionMe();
      } catch (E) {
        if (O !== F.current) return;
        if (E instanceof yt && (E.code === "401_UNAUTHENTICATED" || Fn(E, {
          source: "session",
          sessionLoaded: P.current
        }))) {
          Ze(E);
          return;
        }
        if (E instanceof yt && E.code === "403_FORBIDDEN" && P.current)
          return;
        D((Q) => ({
          status: "offline",
          lastHeartbeatAt: (Q == null ? void 0 : Q.lastHeartbeatAt) || "冷启动未连通",
          offlineMessage: "连接已中断 · 界面离线不代表 Bot 已停发",
          escapeCard: (Q == null ? void 0 : Q.escapeCard) || Cs
        }));
        return;
      }
      if (O !== F.current) return;
      const Ne = P.current;
      P.current = !0, ot.current = te.mailboxId, Ne || (we.current += 1);
      const st = we.current;
      B(null), A(te);
      const [pe, wt] = await Promise.allSettled([
        S.getControlPlaneHealth(),
        S.getMailboxSyncHealth(te.mailboxId)
      ]);
      if (O === F.current) {
        for (const E of [pe, wt])
          if (E.status === "rejected") {
            const Q = E.reason;
            if (Q instanceof yt && (Q.code === "401_UNAUTHENTICATED" || Fn(Q, {
              source: "sub_api",
              sessionLoaded: P.current
            }))) {
              Ze(Q);
              return;
            }
          }
        pe.status === "fulfilled" ? D(pe.value) : D((E) => ({
          status: "offline",
          lastHeartbeatAt: (E == null ? void 0 : E.lastHeartbeatAt) || "冷启动未连通",
          offlineMessage: "连接已中断 · 界面离线不代表 Bot 已停发",
          escapeCard: (E == null ? void 0 : E.escapeCard) || Cs
        })), wt.status === "fulfilled" ? ie(wt.value) : ie(
          (E) => E ?? {
            mailboxId: te.mailboxId,
            mailboxAddress: te.mailboxAddress,
            overallState: "error",
            summaryText: "邮箱同步状态暂不可用",
            lastSyncedAt: "未同步",
            directories: []
          }
        ), We.current !== st && (We.current = st, ce({
          v: 1,
          type: "mail.ready",
          requestId: Lr("req"),
          nonce: Lr("nonce"),
          issuedAt: (/* @__PURE__ */ new Date()).toISOString(),
          mailboxId: te.mailboxId,
          payload: {
            protocolVersion: 1,
            actions: Vg(Z.current),
            authState: "authenticated",
            sessionEpoch: st
          }
        }));
      }
    }, [S, ce, Ze]);
    at(() => {
      Je();
    }, [Je]), at(() => {
      const O = xt.current;
      if (xt.current = k, !k || !T || !C) return;
      const te = Hf(S, T, {
        intervalMs: 2e4,
        onHealthUpdate: (Ne) => D(Ne),
        onAuthError: (Ne) => Ze(Ne)
      });
      return te.start(), O || te.probe(), () => te.stop();
    }, [S, !!T, !!C, k, Ze]);
    const Be = mt(
      (O, te) => {
        if (M && O === "bots") {
          d == null || d(te == null ? void 0 : te.botId);
          return;
        }
        ge(te), M && (O === "contacts" && De("contacts"), O === "mail" && De("mail")), i == null || i(O);
      },
      [M, i, d]
    ), It = mt((O) => {
      ue(O ?? { mode: "new", senderMode: "human" }), ee(!0);
    }, []);
    at(() => {
      if (!fe) return;
      const O = new AbortController();
      return Fe(!0), Ue(null), S.listMailThreads(
        et.trim() ? { folder: "inbox", search: et.trim() } : { folder: "inbox" },
        { signal: O.signal }
      ).then((te) => {
        O.signal.aborted || pt((te ?? []).map((row) => ({ ...row, messages: Array.isArray(row.messages) ? row.messages : [] })));
      }).catch((te) => {
        O.signal.aborted || (te instanceof yt && ht(te), Ue(te instanceof Error ? te.message : "加载邮件列表失败"));
      }).finally(() => {
        O.signal.aborted || Fe(!1);
      }), () => O.abort();
    }, [S, fe, et, ht]);
    const Ot = mt(
      async (O, te) => {
        const Ne = oe.current;
        if (!Ne) return;
        let thread = O, message = te;
        if (!Array.isArray(O.messages) || O.messages.length === 0 || String(te.id).endsWith(":ref")) {
          const full = await S.getMailThread(O.id).catch(() => null);
          if (full) {
            thread = full;
            message = (full.messages && full.messages[full.messages.length - 1]) || te;
          }
        }
        oe.current = null, Pe(null);
        const st = (C == null ? void 0 : C.mailboxId) ?? ot.current, pe = Nd(message.bodyText, message.bodyHtml, 280), wt = $o({
          threadId: thread.id,
          messageId: message.id,
          subject: thread.subject,
          senderEmail: message.senderEmail,
          sentAtIso: message.sentAtIso,
          snippet: pe
        }), E = thread.revision ?? $o({
          threadId: thread.id,
          messageId: message.id,
          updatedAt: thread.updatedAt ?? message.sentAtIso
        }).slice(0, 16), Q = `torchlink:mail:${st ?? "default"}:${thread.id}:${message.id}`, ae = await ce({
          v: 1,
          type: "mail.referenceSelected",
          requestId: Ne.requestId,
          nonce: Lr("nonce"),
          issuedAt: (/* @__PURE__ */ new Date()).toISOString(),
          ...st ? { mailboxId: st } : {},
          threadId: thread.id,
          messageId: message.id,
          revision: E,
          payload: {
            subject: thread.subject,
            senderEmail: message.senderEmail,
            senderDisplay: message.senderDisplay,
            sentAtIso: message.sentAtIso,
            snippet: pe,
            contentDigest: wt,
            attachmentsMeta: (message.attachments ?? []).map((K) => ({
              id: K.id,
              name: K.name,
              contentType: K.contentType,
              sizeLabel: K.sizeLabel,
              ...typeof K.sizeBytes == "number" ? { byteLength: K.sizeBytes } : {},
              sha256: K.sha256
            }))
          }
        });
        Ne.resolve({
          v: 1,
          type: "host.action.result",
          requestId: Ne.requestId,
          status: (ae == null ? void 0 : ae.status) ?? "created",
          resourceRef: (ae == null ? void 0 : ae.resourceRef) ?? Q,
          ...ae != null && ae.errorCode ? { errorCode: ae.errorCode } : {},
          ...ae != null && ae.message ? { message: ae.message } : {}
        });
      },
      [ce, C == null ? void 0 : C.mailboxId]
    );
    at(() => {
      if (!fe) return;
      const O = (te) => {
        te.key === "Escape" && (te.preventDefault(), $e());
      };
      return window.addEventListener("keydown", O), () => window.removeEventListener("keydown", O);
    }, [fe, $e]), Dc(
      g,
      () => ({
        openDraft(O) {
          It({
            mode: (O == null ? void 0 : O.mode) ?? "new",
            draftId: O == null ? void 0 : O.id,
            threadId: O == null ? void 0 : O.threadId,
            senderMode: (O == null ? void 0 : O.senderMode) ?? "human",
            to: Array.isArray(O == null ? void 0 : O.to) ? O.to.join(", ") : "",
            cc: Array.isArray(O == null ? void 0 : O.cc) ? O.cc.join(", ") : "",
            subject: (O == null ? void 0 : O.subject) ?? "",
            body: (O == null ? void 0 : O.body) ?? ""
          });
        },
        pickMail(O) {
          var pe, wt;
          if (oe.current) {
            const E = oe.current;
            oe.current = null, E.resolve({
              v: 1,
              type: "host.action.result",
              requestId: E.requestId,
              status: "cancelled"
            });
          }
          const te = ((pe = O == null ? void 0 : O.requestId) == null ? void 0 : pe.trim()) || Lr("pick"), Ne = (O == null ? void 0 : O.query) ?? "", st = ((wt = O == null ? void 0 : O.title) == null ? void 0 : wt.trim()) || "选择要引用的邮件";
          return new Promise((E) => {
            const Q = {
              requestId: te,
              title: st,
              initialQuery: Ne,
              resolve: E
            };
            oe.current = Q, ye(Ne), Pe(Q);
          });
        },
        focusThread(O, te) {
          M && De("mail"), i == null || i("mail"), ge({ threadId: O, ...te ? { messageId: te } : {} });
        },
        async refresh() {
          await Je(), $((O) => O + 1);
        }
      }),
      [M, i, It, Je]
    );
    const Le = He(() => !C || !T || !J ? null : {
      adapter: S,
      dataMode: S.mode,
      runtimeMode: S.mode,
      milestoneMode: "torchling_injected",
      milestoneSourceDisconnected: f,
      hostKind: "torchling",
      hostMode: n,
      hostVisible: k,
      hostCapabilities: m,
      onHostAction: p,
      resolvedTheme: j,
      hostTokensInherited: L,
      session: C,
      controlPlaneHealth: T,
      syncHealth: J,
      activeApp: o,
      globalSearch: Ye,
      setGlobalSearch: Tt,
      navigateToApp: Be,
      navigationParams: G,
      clearNavigationParams: () => ge(void 0),
      openCompose: It,
      composeOpen: xe,
      externalReadOnlyDeadlines: c,
      refreshShellHealth: Je,
      onWorkspaceForbidden: ht
    }, [
      S,
      C,
      T,
      J,
      o,
      n,
      k,
      m,
      p,
      j,
      L,
      Ye,
      Tt,
      Be,
      G,
      It,
      xe,
      c,
      f,
      Je,
      ht
    ]), bt = {
      "data-torchling-theme": "v3",
      "data-theme": j,
      "data-host-mode": n,
      "data-host-tokens": L ? "inherited" : "fallback"
    };
    return be ? /* @__PURE__ */ s(
      "div",
      {
        ...bt,
        role: "alert",
        className: "torchlink-mount-root rounded-[14px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-6 text-center text-sm text-[var(--warning-fg)] space-y-2",
        children: [
          /* @__PURE__ */ a("div", { className: "font-bold", children: be.code === "403_FORBIDDEN" ? M ? "暂无访问权限（403）" : "权限隔离提示（403）" : "登录状态已失效（401）" }),
          /* @__PURE__ */ a("p", { className: "text-xs", children: be.message }),
          /* @__PURE__ */ a(
            "button",
            {
              type: "button",
              onClick: () => void Je(),
              className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
              children: M ? "重新加载" : "重试连接"
            }
          )
        ]
      }
    ) : Le ? /* @__PURE__ */ a(Fa.Provider, { value: Le, children: /* @__PURE__ */ s(
      "div",
      {
        ...bt,
        className: "torchlink-mount-root h-full bg-[var(--background)] text-[var(--foreground)] overflow-hidden flex flex-col",
        children: [
          /* @__PURE__ */ a(kd, { health: T, onRetry: () => void Je() }),
          M ? /* @__PURE__ */ s(Gt, { children: [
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
                        "aria-selected": Ie === "mail",
                        onClick: () => De("mail"),
                        className: `inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${Ie === "mail" ? "bg-[var(--primary-soft)] text-[var(--gold-fg)]" : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"}`,
                        children: [
                          /* @__PURE__ */ a(Pa, { className: "w-3.5 h-3.5 shrink-0" }),
                          "邮件"
                        ]
                      }
                    ),
                    /* @__PURE__ */ s(
                      "button",
                      {
                        type: "button",
                        role: "tab",
                        "aria-selected": Ie === "contacts",
                        onClick: () => De("contacts"),
                        className: `inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${Ie === "contacts" ? "bg-[var(--primary-soft)] text-[var(--gold-fg)]" : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"}`,
                        children: [
                          /* @__PURE__ */ a(ba, { className: "w-3.5 h-3.5 shrink-0" }),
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
                        onClick: () => Ee(!0),
                        className: "inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] shadow-[var(--shadow-card)] hover:bg-[var(--secondary)] whitespace-nowrap shrink-0",
                        children: [
                          /* @__PURE__ */ a(Ga, { className: "w-3.5 h-3.5 text-[var(--tone-gold)] shrink-0" }),
                          "邮件模板"
                        ]
                      }
                    ),
                    /* @__PURE__ */ s(
                      "button",
                      {
                        type: "button",
                        "aria-pressed": Ie === "ledger",
                        onClick: () => De((O) => O === "ledger" ? "mail" : "ledger"),
                        className: `inline-flex items-center gap-1 rounded-[10px] px-2.5 py-1.5 text-[11.5px] font-medium whitespace-nowrap shrink-0 ${Ie === "ledger" ? "bg-[var(--primary-soft)] text-[var(--gold-fg)]" : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"}`,
                        children: [
                          /* @__PURE__ */ a(Hn, { className: "w-3.5 h-3.5 shrink-0" }),
                          "企业名片与记录"
                        ]
                      }
                    )
                  ] })
                ]
              }
            ),
            /* @__PURE__ */ s("div", { className: "flex-1 min-h-0", children: [
              Ie === "mail" && /* @__PURE__ */ a(md, { refreshSignal: Qe }),
              Ie === "contacts" && /* @__PURE__ */ a(vd, { refreshSignal: Qe }),
              Ie === "ledger" && /* @__PURE__ */ a(
                Wg,
                {
                  adapter: S,
                  onNavigateToHostOrgBot: d
                }
              )
            ] }),
            /* @__PURE__ */ a(
              Yl,
              {
                open: it,
                onOpenChange: Ee,
                onSaved: () => $((O) => O + 1),
                theme: j,
                hostTokensInherited: L
              }
            )
          ] }) : /* @__PURE__ */ s("div", { className: "flex-1 min-h-0", children: [
            o === "mail" && /* @__PURE__ */ a(md, { refreshSignal: Qe }),
            o === "calendar" && /* @__PURE__ */ a(Og, { refreshSignal: Qe }),
            o === "contacts" && /* @__PURE__ */ a(vd, { refreshSignal: Qe }),
            o === "bots" && /* @__PURE__ */ a(Lg, { refreshSignal: Qe })
          ] }),
          /* @__PURE__ */ a(
            Hg,
            {
              open: xe,
              preset: Se,
              onOpenChange: ee,
              onSentOrSaved: (O) => {
                $((te) => te + 1), O != null && O.savedDraftId && M && R.current && ce({
                  v: 1,
                  type: "mail.draftSaved",
                  requestId: Lr("req"),
                  nonce: Lr("nonce"),
                  issuedAt: (/* @__PURE__ */ new Date()).toISOString(),
                  mailboxId: Le.session.mailboxId,
                  ...O.threadId ? { threadId: O.threadId } : {},
                  ...O.revision ? { revision: O.revision } : {},
                  payload: {
                    draftId: O.savedDraftId,
                    ...O.threadId ? { threadId: O.threadId } : {},
                    ...O.revision ? { revision: O.revision } : {}
                  }
                });
              },
              theme: j,
              hostTokensInherited: L
            }
          ),
          fe && /* @__PURE__ */ oi.createPortal(/* @__PURE__ */ a(
            "div",
            {
              ...bt,
              "data-testid": "torchling-pick-mail-backdrop",
              style: {
                position: "fixed",
                inset: 0,
                zIndex: 120,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: "rgba(15, 17, 21, 0.55)",
                padding: "16px"
              },
              onClick: (O) => {
                O.target === O.currentTarget && $e();
              },
              children: /* @__PURE__ */ s(
                "div",
                {
                  role: "dialog",
                  "aria-modal": "true",
                  "aria-label": fe.title,
                  "data-testid": "torchling-pick-mail-dialog",
                  className: "torchlink-mount-root w-full max-w-xl max-h-[80vh] rounded-[16px] border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] shadow-2xl flex flex-col overflow-hidden",
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3 shrink-0", children: [
                      /* @__PURE__ */ a("h3", { className: "text-sm font-bold text-[var(--foreground)] truncate", children: fe.title }),
                      /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "取消选邮",
                          onClick: $e,
                          className: "rounded-[8px] p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)]",
                          children: /* @__PURE__ */ a(Pt, { className: "w-4 h-4 shrink-0" })
                        }
                      )
                    ] }),
                    /* @__PURE__ */ a("div", { className: "border-b border-[var(--border)] px-4 py-2.5 shrink-0", children: /* @__PURE__ */ s("div", { className: "relative", children: [
                      /* @__PURE__ */ a(av, { className: "w-3.5 h-3.5 text-[var(--faint-foreground)] absolute left-3 top-1/2 -translate-y-1/2" }),
                      /* @__PURE__ */ a(
                        "input",
                        {
                          type: "text",
                          "aria-label": "检索邮件",
                          value: et,
                          onChange: (O) => ye(O.target.value),
                          placeholder: "按主题、发件人或关键词检索当前受权邮件…",
                          className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] pl-8 pr-3 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                        }
                      )
                    ] }) }),
                    /* @__PURE__ */ a("div", { className: "flex-1 min-h-0 overflow-y-auto divide-y divide-[var(--border)]", children: ct ? /* @__PURE__ */ a("div", { className: "p-6 text-center text-xs text-[var(--muted-foreground)]", children: "正在加载受权邮件列表…" }) : Ce ? /* @__PURE__ */ a(
                      "div",
                      {
                        role: "alert",
                        className: "m-4 rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] p-3 text-xs text-[var(--destructive-fg)]",
                        children: Ce
                      }
                    ) : qe.length === 0 ? /* @__PURE__ */ a("div", { className: "p-6 text-center text-xs text-[var(--muted-foreground)]", children: "未找到匹配的受权邮件" }) : qe.flatMap((O) => ((Array.isArray(O.messages) && O.messages.length > 0 ? O.messages : [{
                      id: `${O.id}:ref`,
                      senderDisplay: O.fromName,
                      senderEmail: O.fromEmail,
                      timeLabel: O.timeLabel,
                      bodyText: O.snippet || "",
                      sentAtIso: O.updatedAt || (/* @__PURE__ */ new Date()).toISOString(),
                      attachments: []
                    }])).map((Ne) => /* @__PURE__ */ s(
                      "button",
                      {
                        type: "button",
                        "data-testid": `pick-mail-option-${O.id}-${Ne.id}`,
                        onClick: () => void Ot(O, Ne),
                        className: "w-full text-left px-4 py-3 hover:bg-[var(--muted)]/70 transition-colors space-y-1",
                        children: [
                          /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
                            /* @__PURE__ */ a("span", { className: "text-xs font-bold text-[var(--foreground)] truncate", children: O.subject }),
                            /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--faint-foreground)] shrink-0 tabular-nums", children: Ne.timeLabel })
                          ] }),
                          /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--muted-foreground)] truncate", children: [
                            Ne.senderDisplay,
                            " <",
                            Ne.senderEmail,
                            ">"
                          ] }),
                          /* @__PURE__ */ a("div", { className: "text-xs text-[var(--muted-foreground)] line-clamp-2", children: Nd(Ne.bodyText, Ne.bodyHtml, 120) })
                        ]
                      },
                      `${O.id}:${Ne.id}`
                    ))) }),
                    /* @__PURE__ */ s("div", { className: "flex items-center justify-end gap-2 border-t border-[var(--border)] px-4 py-2.5 shrink-0", children: [
                      /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          onClick: () => {
                            $e();
                            It({ mode: "new", senderMode: "human" });
                          },
                          className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)]",
                          children: "写邮件草稿"
                        }
                      ),
                      /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          onClick: $e,
                          className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)]",
                          children: "取消"
                        }
                      )
                    ] })
                  ]
                }
              )
            }
          ), document.body)
        ]
      }
    ) }) : (T == null ? void 0 : T.status) === "offline" ? /* @__PURE__ */ s(
      "div",
      {
        ...bt,
        className: "torchlink-mount-root rounded-[14px] bg-[var(--card)] text-[var(--foreground)] shadow-[var(--shadow-card)] overflow-hidden",
        children: [
          /* @__PURE__ */ a(
            kd,
            {
              health: T,
              onRetry: () => void Je(),
              defaultOpenEscapeCard: !0
            }
          ),
          /* @__PURE__ */ a("div", { className: "p-8 text-center text-xs text-[var(--muted-foreground)]", children: M ? "当前邮件服务暂不可用，已切换为离线查看模式。" : "冷启动未能连接控制面，已进入离线逃生模式（写操作已暂停）。" })
        ]
      }
    ) : /* @__PURE__ */ a(
      "div",
      {
        ...bt,
        className: "torchlink-mount-root p-8 text-center text-sm text-[var(--faint-foreground)]",
        children: M ? /* @__PURE__ */ s("div", { className: "mx-auto max-w-md space-y-2.5 py-6", children: [
          /* @__PURE__ */ a("div", { className: "h-3 w-36 mx-auto rounded-full bg-[var(--muted)] animate-pulse" }),
          /* @__PURE__ */ a("div", { className: "text-xs text-[var(--faint-foreground)]", children: "正在加载邮件…" })
        ] }) : "正在加载邮件…"
      }
    );
  }
);
function qg(t) {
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
function nx({
  botId: t,
  adapter: e,
  canEdit: r = !1,
  onOpenMail: n,
  theme: o,
  className: i = ""
}) {
  var ee, Se, ue, it, Ee, Ie, De, Qe, $, fe, Pe, et, ye, qe, pt, ct, Fe;
  const { resolvedTheme: d, hostTokensInherited: c } = _c(o), [f, u] = w(!0), [h, v] = w(null), [m, k] = w(null), [p, g] = w(null), [_, S] = w([]), [M, j] = w(!1), [L, C] = w(null), A = mt(async () => {
    u(!0), v(null);
    try {
      const Ce = t.trim();
      let Ue = null;
      if (Ce) {
        const we = typeof e.listBotIdentities == "function" ? e.listBotIdentities.bind(e) : e.listBots.bind(e);
        Ue = (await we({ externalBotId: Ce })).find(
          (Ge) => Ge.externalBotId === Ce || Ge.id === Ce || Ge.internalId === Ce
        ) ?? null, Ue || (Ue = (await we()).find(
          (ot) => ot.id === Ce || ot.internalId === Ce || ot.externalBotId === Ce
        ) ?? null);
      }
      if (!Ue) {
        k(null), g(null), S([]);
        return;
      }
      k(Ue);
      const [P, F] = await Promise.allSettled([
        e.getBotPublicCardPreview(Ue.id),
        e.getBotRevocations(Ue.id)
      ]);
      g(P.status === "fulfilled" ? P.value : null), S(F.status === "fulfilled" ? F.value : []);
    } catch (Ce) {
      v(Ce instanceof Error ? Ce.message : "加载企业邮箱与电子名片失败");
    } finally {
      u(!1);
    }
  }, [e, t]);
  at(() => {
    A();
  }, [A]);
  const T = He(() => {
    var Ce, Ue, P, F, we, We;
    if (m)
      return (Ce = m.businessCard) != null && Ce.cardDesign ? m.businessCard.cardDesign : pa("minimal_white", {
        orgName: ((Ue = m.businessCard) == null ? void 0 : Ue.orgName) || m.org,
        displayName: ((P = m.businessCard) == null ? void 0 : P.displayName) || m.name,
        roleTitle: ((F = m.businessCard) == null ? void 0 : F.roleTitle) || m.role,
        mailbox: m.mailbox,
        verifyPhone: ((we = m.businessCard) == null ? void 0 : we.verifyPhone) || "021-5500-9000",
        boundarySummary: ((We = m.businessCard) == null ? void 0 : We.boundarySummary) || m.forbidden[0]
      });
  }, [m]), D = mt(
    async (Ce, Ue) => {
      var xt;
      if (!m) return;
      const P = m.businessCard, F = (P == null ? void 0 : P.displayName) || m.name, we = (P == null ? void 0 : P.roleTitle) || m.role, We = (P == null ? void 0 : P.boundarySummary) || m.forbidden.slice(0, 2).join("；") || "仅限一般商务协同", Ge = (P == null ? void 0 : P.verifyPhone) || "021-5500-9000", ot = ((xt = Ue == null ? void 0 : Ue.signatureText) == null ? void 0 : xt.trim()) || (P == null ? void 0 : P.signatureText) || ks({
        displayName: F,
        roleTitle: we,
        orgName: (P == null ? void 0 : P.orgName) || m.org,
        mailbox: m.mailbox,
        verifyPhone: Ge,
        boundarySummary: We,
        publicCardUrl: (P == null ? void 0 : P.publicCardUrl) || `https://${m.e2PublicCard.publisherDomain}`
      });
      await e.updateBotBusinessCard(m.id, {
        displayName: F,
        roleTitle: we,
        boundarySummary: We,
        verifyPhone: Ge,
        signatureText: ot,
        autoAppendSignature: (Ue == null ? void 0 : Ue.autoAppendSignature) ?? (P == null ? void 0 : P.autoAppendSignature) ?? !0,
        cardDesign: Ce
      }), C("电子名片与签名档已保存"), await A();
    },
    [e, m, A]
  ), J = {
    "data-torchling-theme": "v3",
    "data-theme": d,
    "data-host-tokens": c ? "inherited" : "fallback",
    "data-testid": "bot-communication-passport-card"
  };
  if (f)
    return /* @__PURE__ */ a(
      "div",
      {
        ...J,
        className: `torchlink-mount-root rounded-[14px] bg-[var(--card)] p-4 text-xs text-[var(--muted-foreground)] shadow-[var(--shadow-card)] ${i}`,
        children: "正在加载企业邮箱与电子名片…"
      }
    );
  if (h)
    return /* @__PURE__ */ s(
      "div",
      {
        ...J,
        role: "alert",
        className: `torchlink-mount-root rounded-[14px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] p-4 text-xs text-[var(--destructive-fg)] flex items-center justify-between gap-2 ${i}`,
        children: [
          /* @__PURE__ */ a("span", { children: h }),
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => void A(),
              className: "inline-flex items-center gap-1 rounded-[8px] bg-[var(--card)] px-2.5 py-1 font-semibold text-[var(--foreground)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Xn, { className: "w-3 h-3 shrink-0" }),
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
        ...J,
        className: `torchlink-mount-root rounded-[14px] bg-[var(--card)] p-4 text-xs text-[var(--muted-foreground)] shadow-[var(--shadow-card)] ${i}`,
        children: "该成员尚未开通企业邮箱与对外电子名片（审批通过后将自动启用）。"
      }
    );
  const ie = qg(m.status), be = m.status === "active" || m.status === "revoking" || m.status === "revoked", B = m.certificate, ke = m.handover, X = _.filter((Ce) => Un(Ce.state)).length, G = _.filter((Ce) => Ce.state === "revoked_confirmed").length, ge = ((ee = m.businessCard) == null ? void 0 : ee.publicCardUrl) || `https://${m.e2PublicCard.publisherDomain}/verify/${m.internalId}`, xe = ((Se = m.businessCard) == null ? void 0 : Se.signatureText) || ks({
    displayName: m.name,
    roleTitle: m.role,
    orgName: m.org,
    mailbox: m.mailbox,
    verifyPhone: ((ue = m.businessCard) == null ? void 0 : ue.verifyPhone) || "021-5500-9000",
    boundarySummary: m.forbidden.slice(0, 2).join("；"),
    publicCardUrl: ge
  });
  return /* @__PURE__ */ s(
    "div",
    {
      ...J,
      className: `torchlink-mount-root rounded-[14px] bg-[var(--card)] text-[var(--foreground)] shadow-[var(--shadow-card)] p-4 space-y-3.5 ${i}`,
      children: [
        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
          /* @__PURE__ */ s("div", { className: "flex items-center gap-2 min-w-0", children: [
            /* @__PURE__ */ a("span", { className: "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-foreground)]", children: /* @__PURE__ */ a(Hn, { className: "w-4 h-4 shrink-0" }) }),
            /* @__PURE__ */ s("div", { className: "min-w-0", children: [
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                /* @__PURE__ */ s("span", { className: "text-xs font-bold text-[var(--foreground)] truncate", children: [
                  "企业邮箱与电子名片 · ",
                  ((it = m.businessCard) == null ? void 0 : it.displayName) || m.name
                ] }),
                /* @__PURE__ */ a(
                  "span",
                  {
                    className: `rounded-full border px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap ${ie.cls}`,
                    children: ie.label
                  }
                )
              ] }),
              /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--muted-foreground)] truncate", children: [
                m.org,
                " · ",
                ((Ee = m.businessCard) == null ? void 0 : Ee.roleTitle) || m.role,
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
                  /* @__PURE__ */ a(Pa, { className: "w-3.5 h-3.5 shrink-0" }),
                  "打开邮箱"
                ]
              }
            ),
            r && /* @__PURE__ */ s(
              "button",
              {
                type: "button",
                "data-testid": "passport-edit-card-btn",
                onClick: () => j(!0),
                className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-[11.5px] font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                children: [
                  /* @__PURE__ */ a(fh, { className: "w-3.5 h-3.5 shrink-0" }),
                  "编辑名片与签名档"
                ]
              }
            )
          ] })
        ] }),
        L && /* @__PURE__ */ a(
          "div",
          {
            role: "status",
            className: "rounded-[10px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-1.5 text-[11px] text-[var(--success-fg)]",
            children: L
          }
        ),
        /* @__PURE__ */ s("div", { className: "grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs", children: [
          /* @__PURE__ */ s("div", { className: "rounded-[12px] bg-[var(--muted)] p-3 space-y-1", children: [
            /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
              /* @__PURE__ */ a("span", { className: "text-[11px] font-semibold text-[var(--muted-foreground)]", children: "发件邮箱" }),
              /* @__PURE__ */ a("span", { className: "text-[10.5px] font-semibold text-[var(--success-fg)]", children: be ? "已开通" : "待审批开通" })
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
                /* @__PURE__ */ a(Xa, { className: "w-3.5 h-3.5 shrink-0" }),
                "已生效（",
                B.algorithm,
                "）"
              ] }) : /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-1 text-[10.5px] font-semibold text-[var(--warning-fg)]", children: [
                /* @__PURE__ */ a(lv, { className: "w-3.5 h-3.5 shrink-0" }),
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
            T && /* @__PURE__ */ s(
              "div",
              {
                "data-testid": "passport-card-preview",
                className: "rounded-[10px] p-3 space-y-1 shadow-sm",
                style: {
                  background: T.backgroundGradientEnd ? `linear-gradient(135deg, ${T.backgroundColor}, ${T.backgroundGradientEnd})` : T.backgroundColor,
                  borderTop: `4px solid ${T.accentBarColor || T.accentColor}`
                },
                children: [
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: "text-xs font-bold truncate",
                      style: {
                        color: T.preset === "tech_dark" || T.preset === "brand_gradient" ? "#f3f4f6" : "#18181b"
                      },
                      children: ((De = m.businessCard) == null ? void 0 : De.displayName) || m.name
                    }
                  ),
                  /* @__PURE__ */ s(
                    "div",
                    {
                      className: "text-[11px] truncate",
                      style: {
                        color: T.preset === "tech_dark" || T.preset === "brand_gradient" ? "#d1d5db" : "#52525b"
                      },
                      children: [
                        ((Qe = m.businessCard) == null ? void 0 : Qe.orgName) || m.org,
                        " · ",
                        (($ = m.businessCard) == null ? void 0 : $.roleTitle) || m.role
                      ]
                    }
                  ),
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: "font-mono text-[10.5px] truncate",
                      style: {
                        color: T.preset === "tech_dark" || T.preset === "brand_gradient" ? "#fbbf24" : "#b45309"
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
              /* @__PURE__ */ a("span", { className: "text-[10.5px] text-[var(--faint-foreground)]", children: ((fe = m.businessCard) == null ? void 0 : fe.autoAppendSignature) !== !1 ? "发信自动附带" : "手动附带" })
            ] }),
            /* @__PURE__ */ a(
              "pre",
              {
                "data-testid": "passport-signature-preview",
                className: "max-h-24 overflow-y-auto whitespace-pre-wrap rounded-[8px] bg-[var(--card)] p-2 font-sans text-[11px] leading-relaxed text-[var(--foreground)]",
                children: xe
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ s("div", { className: "rounded-[12px] bg-[var(--muted)] p-3 flex flex-wrap items-center justify-between gap-2 text-[11px]", children: [
          /* @__PURE__ */ s("div", { className: "space-y-0.5 min-w-0", children: [
            /* @__PURE__ */ s("div", { className: "flex items-center gap-1.5 text-[var(--foreground)] font-semibold", children: [
              /* @__PURE__ */ a(rn, { className: "w-3.5 h-3.5 text-[var(--tone-gold)] shrink-0" }),
              /* @__PURE__ */ s("span", { children: [
                "名片公示状态：",
                (p == null ? void 0 : p.statusBanner) || m.e2PublicCard.selfAssertedNote
              ] })
            ] }),
            /* @__PURE__ */ s("div", { className: "text-[var(--muted-foreground)] truncate", children: [
              "历史交接记录：",
              ke ? `已于 ${ke.stoppedAt} 触发交接（签收状态：${ke.acceptanceStatus}，已确认撤权 ${G}/${_.length || ke.revocations.length}，待核 ${X}）` : "运行中，暂无停用交接记录"
            ] })
          ] }),
          /* @__PURE__ */ s(
            "a",
            {
              href: ge,
              target: "_blank",
              rel: "noreferrer",
              "data-testid": "passport-verify-link",
              className: "inline-flex items-center gap-1 font-semibold text-[var(--link)] hover:underline whitespace-nowrap shrink-0",
              children: [
                "查看公开名片页",
                /* @__PURE__ */ a(Xo, { className: "w-3 h-3 shrink-0" })
              ]
            }
          )
        ] }),
        r && /* @__PURE__ */ a(
          Bg,
          {
            open: M,
            onOpenChange: j,
            targetType: "bot",
            adapter: e,
            theme: d,
            hostTokensInherited: c,
            initialCanvas: (Pe = m.businessCard) == null ? void 0 : Pe.cardDesign,
            signatureText: xe,
            autoAppendSignature: ((et = m.businessCard) == null ? void 0 : et.autoAppendSignature) ?? !0,
            seedInfo: {
              orgName: ((ye = m.businessCard) == null ? void 0 : ye.orgName) || m.org,
              displayName: ((qe = m.businessCard) == null ? void 0 : qe.displayName) || m.name,
              roleTitle: ((pt = m.businessCard) == null ? void 0 : pt.roleTitle) || m.role,
              mailbox: m.mailbox,
              verifyPhone: ((ct = m.businessCard) == null ? void 0 : ct.verifyPhone) || "021-5500-9000",
              boundarySummary: ((Fe = m.businessCard) == null ? void 0 : Fe.boundarySummary) || m.forbidden[0]
            },
            onSaveCanvas: D
          }
        )
      ]
    }
  );
}
function Zg(t) {
  return lr(t) ? {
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
function Gg(t, e) {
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
function Xg(t) {
  const e = t.slots.map(
    (r) => Gg(r, t.privateAuthRevoked)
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
function Kg(t) {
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
        events: r.events.map(Zg)
      };
    },
    async fetchExternalFreeBusy(e) {
      const r = await t.getExternalAvailabilityPreview(e);
      return Xg(r);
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
function ax({
  adapter: t,
  weekStart: e,
  enabled: r = !0
}) {
  const n = He(() => Kg(t), [t]), [o, i] = w(!1), [d, c] = w(null), [f, u] = w(null), h = mt(async () => {
    if (r) {
      i(!0), c(null);
      try {
        const m = await n.fetchExternalEvents(e);
        u(m);
      } catch (m) {
        c(m instanceof Error ? m.message : "拉取外部邮件日程图层失败");
      } finally {
        i(!1);
      }
    }
  }, [r, n, e]);
  at(() => {
    h();
  }, [h]);
  const v = mt(
    async (m) => {
      const k = await n.quickReplyMeetingInvite(m);
      return await h(), k;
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
    quickReplyMeetingInvite: v
  };
}
export {
  nx as BotCommunicationPassportCard,
  Mf as CalendarInvitationAttendeeInputSchema,
  Lf as CalendarInvitationAttendeeRecordSchema,
  ui as CalendarInvitationAttendeeRoleSchema,
  Hd as CalendarInvitationAttendeeVisibilitySchema,
  Bf as CalendarInvitationConfirmRequestSchema,
  Of as CalendarInvitationDeliveryStatusSchema,
  ci as CalendarInvitationMethodSchema,
  $f as CalendarInvitationPartstatSchema,
  Df as CalendarInvitationPreviewAttendeeSchema,
  Vd as CalendarInvitationPreviewRequestSchema,
  jf as CalendarInvitationPreviewResponseSchema,
  Ns as CalendarInvitationRecordSchema,
  Rf as CalendarInvitationStatusSchema,
  Pd as GATEWAY_FORBIDDEN_FALLBACK_MESSAGE,
  Wf as HttpDataAdapter,
  rx as TorchlingMount,
  Kg as createTorchlinkCalendarLayer,
  Rt as formatActionErrorMessage,
  Iu as isGatewayHtmlForbiddenError,
  Xg as normalizeExternalFreeBusyPreview,
  Fn as shouldTriggerWorkspaceForbiddenLockout,
  ax as useTorchlinkCalendarLayer
};

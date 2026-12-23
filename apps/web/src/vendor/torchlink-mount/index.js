var gc = Object.defineProperty;
var Di = (t) => {
  throw TypeError(t);
};
var xc = (t, e, r) => e in t ? gc(t, e, { enumerable: !0, configurable: !0, writable: !0, value: r }) : t[e] = r;
var Or = (t, e, r) => xc(t, typeof e != "symbol" ? e + "" : e, r), Li = (t, e, r) => e.has(t) || Di("Cannot " + r);
var qa = (t, e, r) => (Li(t, e, "read from private field"), r ? r.call(t) : e.get(t)), zi = (t, e, r) => e.has(t) ? Di("Cannot add the same private member more than once") : e instanceof WeakSet ? e.add(t) : e.set(t, r), Wr = (t, e, r, n) => (Li(t, e, "write to private field"), n ? n.call(t, r) : e.set(t, r), r);
import { jsx as a, jsxs as s, Fragment as Yt } from "react/jsx-runtime";
import * as y from "react";
import { createContext as yc, useContext as Vo, useState as k, forwardRef as rd, createElement as uo, useMemo as De, useCallback as bt, useEffect as rt, useLayoutEffect as wc, useRef as rr } from "react";
import * as Ho from "react-dom";
var qe;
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
})(qe || (qe = {}));
var Fi;
(function(t) {
  t.mergeShapes = (e, r) => ({
    ...e,
    ...r
    // second overwrites first
  });
})(Fi || (Fi = {}));
const re = qe.arrayToEnum([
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
]), $r = (t) => {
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
}, L = qe.arrayToEnum([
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
class _r extends Error {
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
    if (!(e instanceof _r))
      throw new Error(`Not a ZodError: ${e}`);
  }
  toString() {
    return this.message;
  }
  get message() {
    return JSON.stringify(this.issues, qe.jsonStringifyReplacer, 2);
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
_r.create = (t) => new _r(t);
const fo = (t, e) => {
  let r;
  switch (t.code) {
    case L.invalid_type:
      t.received === re.undefined ? r = "Required" : r = `Expected ${t.expected}, received ${t.received}`;
      break;
    case L.invalid_literal:
      r = `Invalid literal value, expected ${JSON.stringify(t.expected, qe.jsonStringifyReplacer)}`;
      break;
    case L.unrecognized_keys:
      r = `Unrecognized key(s) in object: ${qe.joinValues(t.keys, ", ")}`;
      break;
    case L.invalid_union:
      r = "Invalid input";
      break;
    case L.invalid_union_discriminator:
      r = `Invalid discriminator value. Expected ${qe.joinValues(t.options)}`;
      break;
    case L.invalid_enum_value:
      r = `Invalid enum value. Expected ${qe.joinValues(t.options)}, received '${t.received}'`;
      break;
    case L.invalid_arguments:
      r = "Invalid function arguments";
      break;
    case L.invalid_return_type:
      r = "Invalid function return type";
      break;
    case L.invalid_date:
      r = "Invalid date";
      break;
    case L.invalid_string:
      typeof t.validation == "object" ? "includes" in t.validation ? (r = `Invalid input: must include "${t.validation.includes}"`, typeof t.validation.position == "number" && (r = `${r} at one or more positions greater than or equal to ${t.validation.position}`)) : "startsWith" in t.validation ? r = `Invalid input: must start with "${t.validation.startsWith}"` : "endsWith" in t.validation ? r = `Invalid input: must end with "${t.validation.endsWith}"` : qe.assertNever(t.validation) : t.validation !== "regex" ? r = `Invalid ${t.validation}` : r = "Invalid";
      break;
    case L.too_small:
      t.type === "array" ? r = `Array must contain ${t.exact ? "exactly" : t.inclusive ? "at least" : "more than"} ${t.minimum} element(s)` : t.type === "string" ? r = `String must contain ${t.exact ? "exactly" : t.inclusive ? "at least" : "over"} ${t.minimum} character(s)` : t.type === "number" ? r = `Number must be ${t.exact ? "exactly equal to " : t.inclusive ? "greater than or equal to " : "greater than "}${t.minimum}` : t.type === "bigint" ? r = `Number must be ${t.exact ? "exactly equal to " : t.inclusive ? "greater than or equal to " : "greater than "}${t.minimum}` : t.type === "date" ? r = `Date must be ${t.exact ? "exactly equal to " : t.inclusive ? "greater than or equal to " : "greater than "}${new Date(Number(t.minimum))}` : r = "Invalid input";
      break;
    case L.too_big:
      t.type === "array" ? r = `Array must contain ${t.exact ? "exactly" : t.inclusive ? "at most" : "less than"} ${t.maximum} element(s)` : t.type === "string" ? r = `String must contain ${t.exact ? "exactly" : t.inclusive ? "at most" : "under"} ${t.maximum} character(s)` : t.type === "number" ? r = `Number must be ${t.exact ? "exactly" : t.inclusive ? "less than or equal to" : "less than"} ${t.maximum}` : t.type === "bigint" ? r = `BigInt must be ${t.exact ? "exactly" : t.inclusive ? "less than or equal to" : "less than"} ${t.maximum}` : t.type === "date" ? r = `Date must be ${t.exact ? "exactly" : t.inclusive ? "smaller than or equal to" : "smaller than"} ${new Date(Number(t.maximum))}` : r = "Invalid input";
      break;
    case L.custom:
      r = "Invalid input";
      break;
    case L.invalid_intersection_types:
      r = "Intersection results could not be merged";
      break;
    case L.not_multiple_of:
      r = `Number must be a multiple of ${t.multipleOf}`;
      break;
    case L.not_finite:
      r = "Number must be finite";
      break;
    default:
      r = e.defaultError, qe.assertNever(t);
  }
  return { message: r };
};
let kc = fo;
function Nc() {
  return kc;
}
const _c = (t) => {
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
function K(t, e) {
  const r = Nc(), n = _c({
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
      r === fo ? void 0 : fo
      // then global default map
    ].filter((o) => !!o)
  });
  t.common.issues.push(n);
}
class Rt {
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
        return Ee;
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
    return Rt.mergeObjectSync(e, n);
  }
  static mergeObjectSync(e, r) {
    const n = {};
    for (const o of r) {
      const { key: i, value: d } = o;
      if (i.status === "aborted" || d.status === "aborted")
        return Ee;
      i.status === "dirty" && e.dirty(), d.status === "dirty" && e.dirty(), i.value !== "__proto__" && (typeof d.value < "u" || o.alwaysSet) && (n[i.value] = d.value);
    }
    return { status: e.value, value: n };
  }
}
const Ee = Object.freeze({
  status: "aborted"
}), An = (t) => ({ status: "dirty", value: t }), Zt = (t) => ({ status: "valid", value: t }), Ui = (t) => t.status === "aborted", Vi = (t) => t.status === "dirty", vn = (t) => t.status === "valid", da = (t) => typeof Promise < "u" && t instanceof Promise;
var ce;
(function(t) {
  t.errToObj = (e) => typeof e == "string" ? { message: e } : e || {}, t.toString = (e) => typeof e == "string" ? e : e == null ? void 0 : e.message;
})(ce || (ce = {}));
class ur {
  constructor(e, r, n, o) {
    this._cachedPath = [], this.parent = e, this.data = r, this._path = n, this._key = o;
  }
  get path() {
    return this._cachedPath.length || (Array.isArray(this._key) ? this._cachedPath.push(...this._path, ...this._key) : this._cachedPath.push(...this._path, this._key)), this._cachedPath;
  }
}
const Hi = (t, e) => {
  if (vn(e))
    return { success: !0, data: e.value };
  if (!t.common.issues.length)
    throw new Error("Validation failed but no issues detected.");
  return {
    success: !1,
    get error() {
      if (this._error)
        return this._error;
      const r = new _r(t.common.issues);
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
class He {
  get description() {
    return this._def.description;
  }
  _getType(e) {
    return $r(e.data);
  }
  _getOrReturnCtx(e, r) {
    return r || {
      common: e.parent.common,
      data: e.data,
      parsedType: $r(e.data),
      schemaErrorMap: this._def.errorMap,
      path: e.path,
      parent: e.parent
    };
  }
  _processInputParams(e) {
    return {
      status: new Rt(),
      ctx: {
        common: e.parent.common,
        data: e.data,
        parsedType: $r(e.data),
        schemaErrorMap: this._def.errorMap,
        path: e.path,
        parent: e.parent
      }
    };
  }
  _parseSync(e) {
    const r = this._parse(e);
    if (da(r))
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
      parsedType: $r(e)
    }, o = this._parseSync({ data: e, path: n.path, parent: n });
    return Hi(n, o);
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
      parsedType: $r(e)
    };
    if (!this["~standard"].async)
      try {
        const i = this._parseSync({ data: e, path: [], parent: r });
        return vn(i) ? {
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
    return this._parseAsync({ data: e, path: [], parent: r }).then((i) => vn(i) ? {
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
      parsedType: $r(e)
    }, o = this._parse({ data: e, path: n.path, parent: n }), i = await (da(o) ? o : Promise.resolve(o));
    return Hi(n, i);
  }
  refine(e, r) {
    const n = (o) => typeof r == "string" || typeof r > "u" ? { message: r } : typeof r == "function" ? r(o) : r;
    return this._refinement((o, i) => {
      const d = e(o), l = () => i.addIssue({
        code: L.custom,
        ...n(o)
      });
      return typeof Promise < "u" && d instanceof Promise ? d.then((f) => f ? !0 : (l(), !1)) : d ? !0 : (l(), !1);
    });
  }
  refinement(e, r) {
    return this._refinement((n, o) => e(n) ? !0 : (o.addIssue(typeof r == "function" ? r(n, o) : r), !1));
  }
  _refinement(e) {
    return new Dr({
      schema: this,
      typeName: Te.ZodEffects,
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
    return yr.create(this, this._def);
  }
  nullable() {
    return Qr.create(this, this._def);
  }
  nullish() {
    return this.nullable().optional();
  }
  array() {
    return cr.create(this);
  }
  promise() {
    return ha.create(this, this._def);
  }
  or(e) {
    return ca.create([this, e], this._def);
  }
  and(e) {
    return ua.create(this, e, this._def);
  }
  transform(e) {
    return new Dr({
      ...Be(this._def),
      schema: this,
      typeName: Te.ZodEffects,
      effect: { type: "transform", transform: e }
    });
  }
  default(e) {
    const r = typeof e == "function" ? e : () => e;
    return new va({
      ...Be(this._def),
      innerType: this,
      defaultValue: r,
      typeName: Te.ZodDefault
    });
  }
  brand() {
    return new id({
      typeName: Te.ZodBranded,
      type: this,
      ...Be(this._def)
    });
  }
  catch(e) {
    const r = typeof e == "function" ? e : () => e;
    return new ba({
      ...Be(this._def),
      innerType: this,
      catchValue: r,
      typeName: Te.ZodCatch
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
    return qo.create(this, e);
  }
  readonly() {
    return ga.create(this);
  }
  isOptional() {
    return this.safeParse(void 0).success;
  }
  isNullable() {
    return this.safeParse(null).success;
  }
}
const Cc = /^c[^\s-]{8,}$/i, Sc = /^[0-9a-z]+$/, Ec = /^[0-9A-HJKMNP-TV-Z]{26}$/i, Tc = /^[0-9a-fA-F]{8}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{12}$/i, Ac = /^[a-z0-9_-]{21}$/i, Pc = /^[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]*$/, Rc = /^[-+]?P(?!$)(?:(?:[-+]?\d+Y)|(?:[-+]?\d+[.,]\d+Y$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:(?:[-+]?\d+W)|(?:[-+]?\d+[.,]\d+W$))?(?:(?:[-+]?\d+D)|(?:[-+]?\d+[.,]\d+D$))?(?:T(?=[\d+-])(?:(?:[-+]?\d+H)|(?:[-+]?\d+[.,]\d+H$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:[-+]?\d+(?:[.,]\d+)?S)?)??$/, Ic = /^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-\.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9\-]*\.)+[A-Z]{2,}$/i, Oc = "^(\\p{Extended_Pictographic}|\\p{Emoji_Component})+$";
let Za;
const $c = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/, Mc = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/(3[0-2]|[12]?[0-9])$/, Bc = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))$/, jc = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/, Dc = /^([0-9a-zA-Z+/]{4})*(([0-9a-zA-Z+/]{2}==)|([0-9a-zA-Z+/]{3}=))?$/, Lc = /^([0-9a-zA-Z-_]{4})*(([0-9a-zA-Z-_]{2}(==)?)|([0-9a-zA-Z-_]{3}(=)?))?$/, nd = "((\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-((0[13578]|1[02])-(0[1-9]|[12]\\d|3[01])|(0[469]|11)-(0[1-9]|[12]\\d|30)|(02)-(0[1-9]|1\\d|2[0-8])))", zc = new RegExp(`^${nd}$`);
function ad(t) {
  let e = "[0-5]\\d";
  t.precision ? e = `${e}\\.\\d{${t.precision}}` : t.precision == null && (e = `${e}(\\.\\d+)?`);
  const r = t.precision ? "+" : "?";
  return `([01]\\d|2[0-3]):[0-5]\\d(:${e})${r}`;
}
function Fc(t) {
  return new RegExp(`^${ad(t)}$`);
}
function Uc(t) {
  let e = `${nd}T${ad(t)}`;
  const r = [];
  return r.push(t.local ? "Z?" : "Z"), t.offset && r.push("([+-]\\d{2}:?\\d{2})"), e = `${e}(${r.join("|")})`, new RegExp(`^${e}$`);
}
function Vc(t, e) {
  return !!((e === "v4" || !e) && $c.test(t) || (e === "v6" || !e) && Bc.test(t));
}
function Hc(t, e) {
  if (!Pc.test(t))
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
function Wc(t, e) {
  return !!((e === "v4" || !e) && Mc.test(t) || (e === "v6" || !e) && jc.test(t));
}
class xr extends He {
  _parse(e) {
    if (this._def.coerce && (e.data = String(e.data)), this._getType(e) !== re.string) {
      const i = this._getOrReturnCtx(e);
      return K(i, {
        code: L.invalid_type,
        expected: re.string,
        received: i.parsedType
      }), Ee;
    }
    const n = new Rt();
    let o;
    for (const i of this._def.checks)
      if (i.kind === "min")
        e.data.length < i.value && (o = this._getOrReturnCtx(e, o), K(o, {
          code: L.too_small,
          minimum: i.value,
          type: "string",
          inclusive: !0,
          exact: !1,
          message: i.message
        }), n.dirty());
      else if (i.kind === "max")
        e.data.length > i.value && (o = this._getOrReturnCtx(e, o), K(o, {
          code: L.too_big,
          maximum: i.value,
          type: "string",
          inclusive: !0,
          exact: !1,
          message: i.message
        }), n.dirty());
      else if (i.kind === "length") {
        const d = e.data.length > i.value, l = e.data.length < i.value;
        (d || l) && (o = this._getOrReturnCtx(e, o), d ? K(o, {
          code: L.too_big,
          maximum: i.value,
          type: "string",
          inclusive: !0,
          exact: !0,
          message: i.message
        }) : l && K(o, {
          code: L.too_small,
          minimum: i.value,
          type: "string",
          inclusive: !0,
          exact: !0,
          message: i.message
        }), n.dirty());
      } else if (i.kind === "email")
        Ic.test(e.data) || (o = this._getOrReturnCtx(e, o), K(o, {
          validation: "email",
          code: L.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "emoji")
        Za || (Za = new RegExp(Oc, "u")), Za.test(e.data) || (o = this._getOrReturnCtx(e, o), K(o, {
          validation: "emoji",
          code: L.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "uuid")
        Tc.test(e.data) || (o = this._getOrReturnCtx(e, o), K(o, {
          validation: "uuid",
          code: L.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "nanoid")
        Ac.test(e.data) || (o = this._getOrReturnCtx(e, o), K(o, {
          validation: "nanoid",
          code: L.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "cuid")
        Cc.test(e.data) || (o = this._getOrReturnCtx(e, o), K(o, {
          validation: "cuid",
          code: L.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "cuid2")
        Sc.test(e.data) || (o = this._getOrReturnCtx(e, o), K(o, {
          validation: "cuid2",
          code: L.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "ulid")
        Ec.test(e.data) || (o = this._getOrReturnCtx(e, o), K(o, {
          validation: "ulid",
          code: L.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "url")
        try {
          new URL(e.data);
        } catch {
          o = this._getOrReturnCtx(e, o), K(o, {
            validation: "url",
            code: L.invalid_string,
            message: i.message
          }), n.dirty();
        }
      else i.kind === "regex" ? (i.regex.lastIndex = 0, i.regex.test(e.data) || (o = this._getOrReturnCtx(e, o), K(o, {
        validation: "regex",
        code: L.invalid_string,
        message: i.message
      }), n.dirty())) : i.kind === "trim" ? e.data = e.data.trim() : i.kind === "includes" ? e.data.includes(i.value, i.position) || (o = this._getOrReturnCtx(e, o), K(o, {
        code: L.invalid_string,
        validation: { includes: i.value, position: i.position },
        message: i.message
      }), n.dirty()) : i.kind === "toLowerCase" ? e.data = e.data.toLowerCase() : i.kind === "toUpperCase" ? e.data = e.data.toUpperCase() : i.kind === "startsWith" ? e.data.startsWith(i.value) || (o = this._getOrReturnCtx(e, o), K(o, {
        code: L.invalid_string,
        validation: { startsWith: i.value },
        message: i.message
      }), n.dirty()) : i.kind === "endsWith" ? e.data.endsWith(i.value) || (o = this._getOrReturnCtx(e, o), K(o, {
        code: L.invalid_string,
        validation: { endsWith: i.value },
        message: i.message
      }), n.dirty()) : i.kind === "datetime" ? Uc(i).test(e.data) || (o = this._getOrReturnCtx(e, o), K(o, {
        code: L.invalid_string,
        validation: "datetime",
        message: i.message
      }), n.dirty()) : i.kind === "date" ? zc.test(e.data) || (o = this._getOrReturnCtx(e, o), K(o, {
        code: L.invalid_string,
        validation: "date",
        message: i.message
      }), n.dirty()) : i.kind === "time" ? Fc(i).test(e.data) || (o = this._getOrReturnCtx(e, o), K(o, {
        code: L.invalid_string,
        validation: "time",
        message: i.message
      }), n.dirty()) : i.kind === "duration" ? Rc.test(e.data) || (o = this._getOrReturnCtx(e, o), K(o, {
        validation: "duration",
        code: L.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "ip" ? Vc(e.data, i.version) || (o = this._getOrReturnCtx(e, o), K(o, {
        validation: "ip",
        code: L.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "jwt" ? Hc(e.data, i.alg) || (o = this._getOrReturnCtx(e, o), K(o, {
        validation: "jwt",
        code: L.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "cidr" ? Wc(e.data, i.version) || (o = this._getOrReturnCtx(e, o), K(o, {
        validation: "cidr",
        code: L.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "base64" ? Dc.test(e.data) || (o = this._getOrReturnCtx(e, o), K(o, {
        validation: "base64",
        code: L.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "base64url" ? Lc.test(e.data) || (o = this._getOrReturnCtx(e, o), K(o, {
        validation: "base64url",
        code: L.invalid_string,
        message: i.message
      }), n.dirty()) : qe.assertNever(i);
    return { status: n.value, value: e.data };
  }
  _regex(e, r, n) {
    return this.refinement((o) => e.test(o), {
      validation: r,
      code: L.invalid_string,
      ...ce.errToObj(n)
    });
  }
  _addCheck(e) {
    return new xr({
      ...this._def,
      checks: [...this._def.checks, e]
    });
  }
  email(e) {
    return this._addCheck({ kind: "email", ...ce.errToObj(e) });
  }
  url(e) {
    return this._addCheck({ kind: "url", ...ce.errToObj(e) });
  }
  emoji(e) {
    return this._addCheck({ kind: "emoji", ...ce.errToObj(e) });
  }
  uuid(e) {
    return this._addCheck({ kind: "uuid", ...ce.errToObj(e) });
  }
  nanoid(e) {
    return this._addCheck({ kind: "nanoid", ...ce.errToObj(e) });
  }
  cuid(e) {
    return this._addCheck({ kind: "cuid", ...ce.errToObj(e) });
  }
  cuid2(e) {
    return this._addCheck({ kind: "cuid2", ...ce.errToObj(e) });
  }
  ulid(e) {
    return this._addCheck({ kind: "ulid", ...ce.errToObj(e) });
  }
  base64(e) {
    return this._addCheck({ kind: "base64", ...ce.errToObj(e) });
  }
  base64url(e) {
    return this._addCheck({
      kind: "base64url",
      ...ce.errToObj(e)
    });
  }
  jwt(e) {
    return this._addCheck({ kind: "jwt", ...ce.errToObj(e) });
  }
  ip(e) {
    return this._addCheck({ kind: "ip", ...ce.errToObj(e) });
  }
  cidr(e) {
    return this._addCheck({ kind: "cidr", ...ce.errToObj(e) });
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
      ...ce.errToObj(e == null ? void 0 : e.message)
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
      ...ce.errToObj(e == null ? void 0 : e.message)
    });
  }
  duration(e) {
    return this._addCheck({ kind: "duration", ...ce.errToObj(e) });
  }
  regex(e, r) {
    return this._addCheck({
      kind: "regex",
      regex: e,
      ...ce.errToObj(r)
    });
  }
  includes(e, r) {
    return this._addCheck({
      kind: "includes",
      value: e,
      position: r == null ? void 0 : r.position,
      ...ce.errToObj(r == null ? void 0 : r.message)
    });
  }
  startsWith(e, r) {
    return this._addCheck({
      kind: "startsWith",
      value: e,
      ...ce.errToObj(r)
    });
  }
  endsWith(e, r) {
    return this._addCheck({
      kind: "endsWith",
      value: e,
      ...ce.errToObj(r)
    });
  }
  min(e, r) {
    return this._addCheck({
      kind: "min",
      value: e,
      ...ce.errToObj(r)
    });
  }
  max(e, r) {
    return this._addCheck({
      kind: "max",
      value: e,
      ...ce.errToObj(r)
    });
  }
  length(e, r) {
    return this._addCheck({
      kind: "length",
      value: e,
      ...ce.errToObj(r)
    });
  }
  /**
   * Equivalent to `.min(1)`
   */
  nonempty(e) {
    return this.min(1, ce.errToObj(e));
  }
  trim() {
    return new xr({
      ...this._def,
      checks: [...this._def.checks, { kind: "trim" }]
    });
  }
  toLowerCase() {
    return new xr({
      ...this._def,
      checks: [...this._def.checks, { kind: "toLowerCase" }]
    });
  }
  toUpperCase() {
    return new xr({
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
xr.create = (t) => new xr({
  checks: [],
  typeName: Te.ZodString,
  coerce: (t == null ? void 0 : t.coerce) ?? !1,
  ...Be(t)
});
function qc(t, e) {
  const r = (t.toString().split(".")[1] || "").length, n = (e.toString().split(".")[1] || "").length, o = r > n ? r : n, i = Number.parseInt(t.toFixed(o).replace(".", "")), d = Number.parseInt(e.toFixed(o).replace(".", ""));
  return i % d / 10 ** o;
}
class bn extends He {
  constructor() {
    super(...arguments), this.min = this.gte, this.max = this.lte, this.step = this.multipleOf;
  }
  _parse(e) {
    if (this._def.coerce && (e.data = Number(e.data)), this._getType(e) !== re.number) {
      const i = this._getOrReturnCtx(e);
      return K(i, {
        code: L.invalid_type,
        expected: re.number,
        received: i.parsedType
      }), Ee;
    }
    let n;
    const o = new Rt();
    for (const i of this._def.checks)
      i.kind === "int" ? qe.isInteger(e.data) || (n = this._getOrReturnCtx(e, n), K(n, {
        code: L.invalid_type,
        expected: "integer",
        received: "float",
        message: i.message
      }), o.dirty()) : i.kind === "min" ? (i.inclusive ? e.data < i.value : e.data <= i.value) && (n = this._getOrReturnCtx(e, n), K(n, {
        code: L.too_small,
        minimum: i.value,
        type: "number",
        inclusive: i.inclusive,
        exact: !1,
        message: i.message
      }), o.dirty()) : i.kind === "max" ? (i.inclusive ? e.data > i.value : e.data >= i.value) && (n = this._getOrReturnCtx(e, n), K(n, {
        code: L.too_big,
        maximum: i.value,
        type: "number",
        inclusive: i.inclusive,
        exact: !1,
        message: i.message
      }), o.dirty()) : i.kind === "multipleOf" ? qc(e.data, i.value) !== 0 && (n = this._getOrReturnCtx(e, n), K(n, {
        code: L.not_multiple_of,
        multipleOf: i.value,
        message: i.message
      }), o.dirty()) : i.kind === "finite" ? Number.isFinite(e.data) || (n = this._getOrReturnCtx(e, n), K(n, {
        code: L.not_finite,
        message: i.message
      }), o.dirty()) : qe.assertNever(i);
    return { status: o.value, value: e.data };
  }
  gte(e, r) {
    return this.setLimit("min", e, !0, ce.toString(r));
  }
  gt(e, r) {
    return this.setLimit("min", e, !1, ce.toString(r));
  }
  lte(e, r) {
    return this.setLimit("max", e, !0, ce.toString(r));
  }
  lt(e, r) {
    return this.setLimit("max", e, !1, ce.toString(r));
  }
  setLimit(e, r, n, o) {
    return new bn({
      ...this._def,
      checks: [
        ...this._def.checks,
        {
          kind: e,
          value: r,
          inclusive: n,
          message: ce.toString(o)
        }
      ]
    });
  }
  _addCheck(e) {
    return new bn({
      ...this._def,
      checks: [...this._def.checks, e]
    });
  }
  int(e) {
    return this._addCheck({
      kind: "int",
      message: ce.toString(e)
    });
  }
  positive(e) {
    return this._addCheck({
      kind: "min",
      value: 0,
      inclusive: !1,
      message: ce.toString(e)
    });
  }
  negative(e) {
    return this._addCheck({
      kind: "max",
      value: 0,
      inclusive: !1,
      message: ce.toString(e)
    });
  }
  nonpositive(e) {
    return this._addCheck({
      kind: "max",
      value: 0,
      inclusive: !0,
      message: ce.toString(e)
    });
  }
  nonnegative(e) {
    return this._addCheck({
      kind: "min",
      value: 0,
      inclusive: !0,
      message: ce.toString(e)
    });
  }
  multipleOf(e, r) {
    return this._addCheck({
      kind: "multipleOf",
      value: e,
      message: ce.toString(r)
    });
  }
  finite(e) {
    return this._addCheck({
      kind: "finite",
      message: ce.toString(e)
    });
  }
  safe(e) {
    return this._addCheck({
      kind: "min",
      inclusive: !0,
      value: Number.MIN_SAFE_INTEGER,
      message: ce.toString(e)
    })._addCheck({
      kind: "max",
      inclusive: !0,
      value: Number.MAX_SAFE_INTEGER,
      message: ce.toString(e)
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
    return !!this._def.checks.find((e) => e.kind === "int" || e.kind === "multipleOf" && qe.isInteger(e.value));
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
bn.create = (t) => new bn({
  checks: [],
  typeName: Te.ZodNumber,
  coerce: (t == null ? void 0 : t.coerce) || !1,
  ...Be(t)
});
class In extends He {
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
    const o = new Rt();
    for (const i of this._def.checks)
      i.kind === "min" ? (i.inclusive ? e.data < i.value : e.data <= i.value) && (n = this._getOrReturnCtx(e, n), K(n, {
        code: L.too_small,
        type: "bigint",
        minimum: i.value,
        inclusive: i.inclusive,
        message: i.message
      }), o.dirty()) : i.kind === "max" ? (i.inclusive ? e.data > i.value : e.data >= i.value) && (n = this._getOrReturnCtx(e, n), K(n, {
        code: L.too_big,
        type: "bigint",
        maximum: i.value,
        inclusive: i.inclusive,
        message: i.message
      }), o.dirty()) : i.kind === "multipleOf" ? e.data % i.value !== BigInt(0) && (n = this._getOrReturnCtx(e, n), K(n, {
        code: L.not_multiple_of,
        multipleOf: i.value,
        message: i.message
      }), o.dirty()) : qe.assertNever(i);
    return { status: o.value, value: e.data };
  }
  _getInvalidInput(e) {
    const r = this._getOrReturnCtx(e);
    return K(r, {
      code: L.invalid_type,
      expected: re.bigint,
      received: r.parsedType
    }), Ee;
  }
  gte(e, r) {
    return this.setLimit("min", e, !0, ce.toString(r));
  }
  gt(e, r) {
    return this.setLimit("min", e, !1, ce.toString(r));
  }
  lte(e, r) {
    return this.setLimit("max", e, !0, ce.toString(r));
  }
  lt(e, r) {
    return this.setLimit("max", e, !1, ce.toString(r));
  }
  setLimit(e, r, n, o) {
    return new In({
      ...this._def,
      checks: [
        ...this._def.checks,
        {
          kind: e,
          value: r,
          inclusive: n,
          message: ce.toString(o)
        }
      ]
    });
  }
  _addCheck(e) {
    return new In({
      ...this._def,
      checks: [...this._def.checks, e]
    });
  }
  positive(e) {
    return this._addCheck({
      kind: "min",
      value: BigInt(0),
      inclusive: !1,
      message: ce.toString(e)
    });
  }
  negative(e) {
    return this._addCheck({
      kind: "max",
      value: BigInt(0),
      inclusive: !1,
      message: ce.toString(e)
    });
  }
  nonpositive(e) {
    return this._addCheck({
      kind: "max",
      value: BigInt(0),
      inclusive: !0,
      message: ce.toString(e)
    });
  }
  nonnegative(e) {
    return this._addCheck({
      kind: "min",
      value: BigInt(0),
      inclusive: !0,
      message: ce.toString(e)
    });
  }
  multipleOf(e, r) {
    return this._addCheck({
      kind: "multipleOf",
      value: e,
      message: ce.toString(r)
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
In.create = (t) => new In({
  checks: [],
  typeName: Te.ZodBigInt,
  coerce: (t == null ? void 0 : t.coerce) ?? !1,
  ...Be(t)
});
class mo extends He {
  _parse(e) {
    if (this._def.coerce && (e.data = !!e.data), this._getType(e) !== re.boolean) {
      const n = this._getOrReturnCtx(e);
      return K(n, {
        code: L.invalid_type,
        expected: re.boolean,
        received: n.parsedType
      }), Ee;
    }
    return Zt(e.data);
  }
}
mo.create = (t) => new mo({
  typeName: Te.ZodBoolean,
  coerce: (t == null ? void 0 : t.coerce) || !1,
  ...Be(t)
});
class la extends He {
  _parse(e) {
    if (this._def.coerce && (e.data = new Date(e.data)), this._getType(e) !== re.date) {
      const i = this._getOrReturnCtx(e);
      return K(i, {
        code: L.invalid_type,
        expected: re.date,
        received: i.parsedType
      }), Ee;
    }
    if (Number.isNaN(e.data.getTime())) {
      const i = this._getOrReturnCtx(e);
      return K(i, {
        code: L.invalid_date
      }), Ee;
    }
    const n = new Rt();
    let o;
    for (const i of this._def.checks)
      i.kind === "min" ? e.data.getTime() < i.value && (o = this._getOrReturnCtx(e, o), K(o, {
        code: L.too_small,
        message: i.message,
        inclusive: !0,
        exact: !1,
        minimum: i.value,
        type: "date"
      }), n.dirty()) : i.kind === "max" ? e.data.getTime() > i.value && (o = this._getOrReturnCtx(e, o), K(o, {
        code: L.too_big,
        message: i.message,
        inclusive: !0,
        exact: !1,
        maximum: i.value,
        type: "date"
      }), n.dirty()) : qe.assertNever(i);
    return {
      status: n.value,
      value: new Date(e.data.getTime())
    };
  }
  _addCheck(e) {
    return new la({
      ...this._def,
      checks: [...this._def.checks, e]
    });
  }
  min(e, r) {
    return this._addCheck({
      kind: "min",
      value: e.getTime(),
      message: ce.toString(r)
    });
  }
  max(e, r) {
    return this._addCheck({
      kind: "max",
      value: e.getTime(),
      message: ce.toString(r)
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
la.create = (t) => new la({
  checks: [],
  coerce: (t == null ? void 0 : t.coerce) || !1,
  typeName: Te.ZodDate,
  ...Be(t)
});
class Wi extends He {
  _parse(e) {
    if (this._getType(e) !== re.symbol) {
      const n = this._getOrReturnCtx(e);
      return K(n, {
        code: L.invalid_type,
        expected: re.symbol,
        received: n.parsedType
      }), Ee;
    }
    return Zt(e.data);
  }
}
Wi.create = (t) => new Wi({
  typeName: Te.ZodSymbol,
  ...Be(t)
});
class po extends He {
  _parse(e) {
    if (this._getType(e) !== re.undefined) {
      const n = this._getOrReturnCtx(e);
      return K(n, {
        code: L.invalid_type,
        expected: re.undefined,
        received: n.parsedType
      }), Ee;
    }
    return Zt(e.data);
  }
}
po.create = (t) => new po({
  typeName: Te.ZodUndefined,
  ...Be(t)
});
class ho extends He {
  _parse(e) {
    if (this._getType(e) !== re.null) {
      const n = this._getOrReturnCtx(e);
      return K(n, {
        code: L.invalid_type,
        expected: re.null,
        received: n.parsedType
      }), Ee;
    }
    return Zt(e.data);
  }
}
ho.create = (t) => new ho({
  typeName: Te.ZodNull,
  ...Be(t)
});
class qi extends He {
  constructor() {
    super(...arguments), this._any = !0;
  }
  _parse(e) {
    return Zt(e.data);
  }
}
qi.create = (t) => new qi({
  typeName: Te.ZodAny,
  ...Be(t)
});
class Zi extends He {
  constructor() {
    super(...arguments), this._unknown = !0;
  }
  _parse(e) {
    return Zt(e.data);
  }
}
Zi.create = (t) => new Zi({
  typeName: Te.ZodUnknown,
  ...Be(t)
});
class jr extends He {
  _parse(e) {
    const r = this._getOrReturnCtx(e);
    return K(r, {
      code: L.invalid_type,
      expected: re.never,
      received: r.parsedType
    }), Ee;
  }
}
jr.create = (t) => new jr({
  typeName: Te.ZodNever,
  ...Be(t)
});
class Gi extends He {
  _parse(e) {
    if (this._getType(e) !== re.undefined) {
      const n = this._getOrReturnCtx(e);
      return K(n, {
        code: L.invalid_type,
        expected: re.void,
        received: n.parsedType
      }), Ee;
    }
    return Zt(e.data);
  }
}
Gi.create = (t) => new Gi({
  typeName: Te.ZodVoid,
  ...Be(t)
});
class cr extends He {
  _parse(e) {
    const { ctx: r, status: n } = this._processInputParams(e), o = this._def;
    if (r.parsedType !== re.array)
      return K(r, {
        code: L.invalid_type,
        expected: re.array,
        received: r.parsedType
      }), Ee;
    if (o.exactLength !== null) {
      const d = r.data.length > o.exactLength.value, l = r.data.length < o.exactLength.value;
      (d || l) && (K(r, {
        code: d ? L.too_big : L.too_small,
        minimum: l ? o.exactLength.value : void 0,
        maximum: d ? o.exactLength.value : void 0,
        type: "array",
        inclusive: !0,
        exact: !0,
        message: o.exactLength.message
      }), n.dirty());
    }
    if (o.minLength !== null && r.data.length < o.minLength.value && (K(r, {
      code: L.too_small,
      minimum: o.minLength.value,
      type: "array",
      inclusive: !0,
      exact: !1,
      message: o.minLength.message
    }), n.dirty()), o.maxLength !== null && r.data.length > o.maxLength.value && (K(r, {
      code: L.too_big,
      maximum: o.maxLength.value,
      type: "array",
      inclusive: !0,
      exact: !1,
      message: o.maxLength.message
    }), n.dirty()), r.common.async)
      return Promise.all([...r.data].map((d, l) => o.type._parseAsync(new ur(r, d, r.path, l)))).then((d) => Rt.mergeArray(n, d));
    const i = [...r.data].map((d, l) => o.type._parseSync(new ur(r, d, r.path, l)));
    return Rt.mergeArray(n, i);
  }
  get element() {
    return this._def.type;
  }
  min(e, r) {
    return new cr({
      ...this._def,
      minLength: { value: e, message: ce.toString(r) }
    });
  }
  max(e, r) {
    return new cr({
      ...this._def,
      maxLength: { value: e, message: ce.toString(r) }
    });
  }
  length(e, r) {
    return new cr({
      ...this._def,
      exactLength: { value: e, message: ce.toString(r) }
    });
  }
  nonempty(e) {
    return this.min(1, e);
  }
}
cr.create = (t, e) => new cr({
  type: t,
  minLength: null,
  maxLength: null,
  exactLength: null,
  typeName: Te.ZodArray,
  ...Be(e)
});
function ln(t) {
  if (t instanceof vt) {
    const e = {};
    for (const r in t.shape) {
      const n = t.shape[r];
      e[r] = yr.create(ln(n));
    }
    return new vt({
      ...t._def,
      shape: () => e
    });
  } else return t instanceof cr ? new cr({
    ...t._def,
    type: ln(t.element)
  }) : t instanceof yr ? yr.create(ln(t.unwrap())) : t instanceof Qr ? Qr.create(ln(t.unwrap())) : t instanceof Kr ? Kr.create(t.items.map((e) => ln(e))) : t;
}
class vt extends He {
  constructor() {
    super(...arguments), this._cached = null, this.nonstrict = this.passthrough, this.augment = this.extend;
  }
  _getCached() {
    if (this._cached !== null)
      return this._cached;
    const e = this._def.shape(), r = qe.objectKeys(e);
    return this._cached = { shape: e, keys: r }, this._cached;
  }
  _parse(e) {
    if (this._getType(e) !== re.object) {
      const u = this._getOrReturnCtx(e);
      return K(u, {
        code: L.invalid_type,
        expected: re.object,
        received: u.parsedType
      }), Ee;
    }
    const { status: n, ctx: o } = this._processInputParams(e), { shape: i, keys: d } = this._getCached(), l = [];
    if (!(this._def.catchall instanceof jr && this._def.unknownKeys === "strip"))
      for (const u in o.data)
        d.includes(u) || l.push(u);
    const f = [];
    for (const u of d) {
      const h = i[u], b = o.data[u];
      f.push({
        key: { status: "valid", value: u },
        value: h._parse(new ur(o, b, o.path, u)),
        alwaysSet: u in o.data
      });
    }
    if (this._def.catchall instanceof jr) {
      const u = this._def.unknownKeys;
      if (u === "passthrough")
        for (const h of l)
          f.push({
            key: { status: "valid", value: h },
            value: { status: "valid", value: o.data[h] }
          });
      else if (u === "strict")
        l.length > 0 && (K(o, {
          code: L.unrecognized_keys,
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
            new ur(o, b, o.path, h)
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
    }).then((u) => Rt.mergeObjectSync(n, u)) : Rt.mergeObjectSync(n, f);
  }
  get shape() {
    return this._def.shape();
  }
  strict(e) {
    return ce.errToObj, new vt({
      ...this._def,
      unknownKeys: "strict",
      ...e !== void 0 ? {
        errorMap: (r, n) => {
          var i, d;
          const o = ((d = (i = this._def).errorMap) == null ? void 0 : d.call(i, r, n).message) ?? n.defaultError;
          return r.code === "unrecognized_keys" ? {
            message: ce.errToObj(e).message ?? o
          } : {
            message: o
          };
        }
      } : {}
    });
  }
  strip() {
    return new vt({
      ...this._def,
      unknownKeys: "strip"
    });
  }
  passthrough() {
    return new vt({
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
    return new vt({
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
    return new vt({
      unknownKeys: e._def.unknownKeys,
      catchall: e._def.catchall,
      shape: () => ({
        ...this._def.shape(),
        ...e._def.shape()
      }),
      typeName: Te.ZodObject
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
    return new vt({
      ...this._def,
      catchall: e
    });
  }
  pick(e) {
    const r = {};
    for (const n of qe.objectKeys(e))
      e[n] && this.shape[n] && (r[n] = this.shape[n]);
    return new vt({
      ...this._def,
      shape: () => r
    });
  }
  omit(e) {
    const r = {};
    for (const n of qe.objectKeys(this.shape))
      e[n] || (r[n] = this.shape[n]);
    return new vt({
      ...this._def,
      shape: () => r
    });
  }
  /**
   * @deprecated
   */
  deepPartial() {
    return ln(this);
  }
  partial(e) {
    const r = {};
    for (const n of qe.objectKeys(this.shape)) {
      const o = this.shape[n];
      e && !e[n] ? r[n] = o : r[n] = o.optional();
    }
    return new vt({
      ...this._def,
      shape: () => r
    });
  }
  required(e) {
    const r = {};
    for (const n of qe.objectKeys(this.shape))
      if (e && !e[n])
        r[n] = this.shape[n];
      else {
        let i = this.shape[n];
        for (; i instanceof yr; )
          i = i._def.innerType;
        r[n] = i;
      }
    return new vt({
      ...this._def,
      shape: () => r
    });
  }
  keyof() {
    return od(qe.objectKeys(this.shape));
  }
}
vt.create = (t, e) => new vt({
  shape: () => t,
  unknownKeys: "strip",
  catchall: jr.create(),
  typeName: Te.ZodObject,
  ...Be(e)
});
vt.strictCreate = (t, e) => new vt({
  shape: () => t,
  unknownKeys: "strict",
  catchall: jr.create(),
  typeName: Te.ZodObject,
  ...Be(e)
});
vt.lazycreate = (t, e) => new vt({
  shape: t,
  unknownKeys: "strip",
  catchall: jr.create(),
  typeName: Te.ZodObject,
  ...Be(e)
});
class ca extends He {
  _parse(e) {
    const { ctx: r } = this._processInputParams(e), n = this._def.options;
    function o(i) {
      for (const l of i)
        if (l.result.status === "valid")
          return l.result;
      for (const l of i)
        if (l.result.status === "dirty")
          return r.common.issues.push(...l.ctx.common.issues), l.result;
      const d = i.map((l) => new _r(l.ctx.common.issues));
      return K(r, {
        code: L.invalid_union,
        unionErrors: d
      }), Ee;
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
      const l = d.map((f) => new _r(f));
      return K(r, {
        code: L.invalid_union,
        unionErrors: l
      }), Ee;
    }
  }
  get options() {
    return this._def.options;
  }
}
ca.create = (t, e) => new ca({
  options: t,
  typeName: Te.ZodUnion,
  ...Be(e)
});
const br = (t) => t instanceof ma ? br(t.schema) : t instanceof Dr ? br(t.innerType()) : t instanceof pa ? [t.value] : t instanceof Jr ? t.options : t instanceof bo ? qe.objectValues(t.enum) : t instanceof va ? br(t._def.innerType) : t instanceof po ? [void 0] : t instanceof ho ? [null] : t instanceof yr ? [void 0, ...br(t.unwrap())] : t instanceof Qr ? [null, ...br(t.unwrap())] : t instanceof id || t instanceof ga ? br(t.unwrap()) : t instanceof ba ? br(t._def.innerType) : [];
class Wo extends He {
  _parse(e) {
    const { ctx: r } = this._processInputParams(e);
    if (r.parsedType !== re.object)
      return K(r, {
        code: L.invalid_type,
        expected: re.object,
        received: r.parsedType
      }), Ee;
    const n = this.discriminator, o = r.data[n], i = this.optionsMap.get(o);
    return i ? r.common.async ? i._parseAsync({
      data: r.data,
      path: r.path,
      parent: r
    }) : i._parseSync({
      data: r.data,
      path: r.path,
      parent: r
    }) : (K(r, {
      code: L.invalid_union_discriminator,
      options: Array.from(this.optionsMap.keys()),
      path: [n]
    }), Ee);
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
      const d = br(i.shape[e]);
      if (!d.length)
        throw new Error(`A discriminator value for key \`${e}\` could not be extracted from all schema options`);
      for (const l of d) {
        if (o.has(l))
          throw new Error(`Discriminator property ${String(e)} has duplicate value ${String(l)}`);
        o.set(l, i);
      }
    }
    return new Wo({
      typeName: Te.ZodDiscriminatedUnion,
      discriminator: e,
      options: r,
      optionsMap: o,
      ...Be(n)
    });
  }
}
function vo(t, e) {
  const r = $r(t), n = $r(e);
  if (t === e)
    return { valid: !0, data: t };
  if (r === re.object && n === re.object) {
    const o = qe.objectKeys(e), i = qe.objectKeys(t).filter((l) => o.indexOf(l) !== -1), d = { ...t, ...e };
    for (const l of i) {
      const f = vo(t[l], e[l]);
      if (!f.valid)
        return { valid: !1 };
      d[l] = f.data;
    }
    return { valid: !0, data: d };
  } else if (r === re.array && n === re.array) {
    if (t.length !== e.length)
      return { valid: !1 };
    const o = [];
    for (let i = 0; i < t.length; i++) {
      const d = t[i], l = e[i], f = vo(d, l);
      if (!f.valid)
        return { valid: !1 };
      o.push(f.data);
    }
    return { valid: !0, data: o };
  } else return r === re.date && n === re.date && +t == +e ? { valid: !0, data: t } : { valid: !1 };
}
class ua extends He {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e), o = (i, d) => {
      if (Ui(i) || Ui(d))
        return Ee;
      const l = vo(i.value, d.value);
      return l.valid ? ((Vi(i) || Vi(d)) && r.dirty(), { status: r.value, value: l.data }) : (K(n, {
        code: L.invalid_intersection_types
      }), Ee);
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
ua.create = (t, e, r) => new ua({
  left: t,
  right: e,
  typeName: Te.ZodIntersection,
  ...Be(r)
});
class Kr extends He {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== re.array)
      return K(n, {
        code: L.invalid_type,
        expected: re.array,
        received: n.parsedType
      }), Ee;
    if (n.data.length < this._def.items.length)
      return K(n, {
        code: L.too_small,
        minimum: this._def.items.length,
        inclusive: !0,
        exact: !1,
        type: "array"
      }), Ee;
    !this._def.rest && n.data.length > this._def.items.length && (K(n, {
      code: L.too_big,
      maximum: this._def.items.length,
      inclusive: !0,
      exact: !1,
      type: "array"
    }), r.dirty());
    const i = [...n.data].map((d, l) => {
      const f = this._def.items[l] || this._def.rest;
      return f ? f._parse(new ur(n, d, n.path, l)) : null;
    }).filter((d) => !!d);
    return n.common.async ? Promise.all(i).then((d) => Rt.mergeArray(r, d)) : Rt.mergeArray(r, i);
  }
  get items() {
    return this._def.items;
  }
  rest(e) {
    return new Kr({
      ...this._def,
      rest: e
    });
  }
}
Kr.create = (t, e) => {
  if (!Array.isArray(t))
    throw new Error("You must pass an array of schemas to z.tuple([ ... ])");
  return new Kr({
    items: t,
    typeName: Te.ZodTuple,
    rest: null,
    ...Be(e)
  });
};
class fa extends He {
  get keySchema() {
    return this._def.keyType;
  }
  get valueSchema() {
    return this._def.valueType;
  }
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== re.object)
      return K(n, {
        code: L.invalid_type,
        expected: re.object,
        received: n.parsedType
      }), Ee;
    const o = [], i = this._def.keyType, d = this._def.valueType;
    for (const l in n.data)
      o.push({
        key: i._parse(new ur(n, l, n.path, l)),
        value: d._parse(new ur(n, n.data[l], n.path, l)),
        alwaysSet: l in n.data
      });
    return n.common.async ? Rt.mergeObjectAsync(r, o) : Rt.mergeObjectSync(r, o);
  }
  get element() {
    return this._def.valueType;
  }
  static create(e, r, n) {
    return r instanceof He ? new fa({
      keyType: e,
      valueType: r,
      typeName: Te.ZodRecord,
      ...Be(n)
    }) : new fa({
      keyType: xr.create(),
      valueType: e,
      typeName: Te.ZodRecord,
      ...Be(r)
    });
  }
}
class Xi extends He {
  get keySchema() {
    return this._def.keyType;
  }
  get valueSchema() {
    return this._def.valueType;
  }
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== re.map)
      return K(n, {
        code: L.invalid_type,
        expected: re.map,
        received: n.parsedType
      }), Ee;
    const o = this._def.keyType, i = this._def.valueType, d = [...n.data.entries()].map(([l, f], u) => ({
      key: o._parse(new ur(n, l, n.path, [u, "key"])),
      value: i._parse(new ur(n, f, n.path, [u, "value"]))
    }));
    if (n.common.async) {
      const l = /* @__PURE__ */ new Map();
      return Promise.resolve().then(async () => {
        for (const f of d) {
          const u = await f.key, h = await f.value;
          if (u.status === "aborted" || h.status === "aborted")
            return Ee;
          (u.status === "dirty" || h.status === "dirty") && r.dirty(), l.set(u.value, h.value);
        }
        return { status: r.value, value: l };
      });
    } else {
      const l = /* @__PURE__ */ new Map();
      for (const f of d) {
        const u = f.key, h = f.value;
        if (u.status === "aborted" || h.status === "aborted")
          return Ee;
        (u.status === "dirty" || h.status === "dirty") && r.dirty(), l.set(u.value, h.value);
      }
      return { status: r.value, value: l };
    }
  }
}
Xi.create = (t, e, r) => new Xi({
  valueType: e,
  keyType: t,
  typeName: Te.ZodMap,
  ...Be(r)
});
class On extends He {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== re.set)
      return K(n, {
        code: L.invalid_type,
        expected: re.set,
        received: n.parsedType
      }), Ee;
    const o = this._def;
    o.minSize !== null && n.data.size < o.minSize.value && (K(n, {
      code: L.too_small,
      minimum: o.minSize.value,
      type: "set",
      inclusive: !0,
      exact: !1,
      message: o.minSize.message
    }), r.dirty()), o.maxSize !== null && n.data.size > o.maxSize.value && (K(n, {
      code: L.too_big,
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
          return Ee;
        h.status === "dirty" && r.dirty(), u.add(h.value);
      }
      return { status: r.value, value: u };
    }
    const l = [...n.data.values()].map((f, u) => i._parse(new ur(n, f, n.path, u)));
    return n.common.async ? Promise.all(l).then((f) => d(f)) : d(l);
  }
  min(e, r) {
    return new On({
      ...this._def,
      minSize: { value: e, message: ce.toString(r) }
    });
  }
  max(e, r) {
    return new On({
      ...this._def,
      maxSize: { value: e, message: ce.toString(r) }
    });
  }
  size(e, r) {
    return this.min(e, r).max(e, r);
  }
  nonempty(e) {
    return this.min(1, e);
  }
}
On.create = (t, e) => new On({
  valueType: t,
  minSize: null,
  maxSize: null,
  typeName: Te.ZodSet,
  ...Be(e)
});
class ma extends He {
  get schema() {
    return this._def.getter();
  }
  _parse(e) {
    const { ctx: r } = this._processInputParams(e);
    return this._def.getter()._parse({ data: r.data, path: r.path, parent: r });
  }
}
ma.create = (t, e) => new ma({
  getter: t,
  typeName: Te.ZodLazy,
  ...Be(e)
});
class pa extends He {
  _parse(e) {
    if (e.data !== this._def.value) {
      const r = this._getOrReturnCtx(e);
      return K(r, {
        received: r.data,
        code: L.invalid_literal,
        expected: this._def.value
      }), Ee;
    }
    return { status: "valid", value: e.data };
  }
  get value() {
    return this._def.value;
  }
}
pa.create = (t, e) => new pa({
  value: t,
  typeName: Te.ZodLiteral,
  ...Be(e)
});
function od(t, e) {
  return new Jr({
    values: t,
    typeName: Te.ZodEnum,
    ...Be(e)
  });
}
class Jr extends He {
  _parse(e) {
    if (typeof e.data != "string") {
      const r = this._getOrReturnCtx(e), n = this._def.values;
      return K(r, {
        expected: qe.joinValues(n),
        received: r.parsedType,
        code: L.invalid_type
      }), Ee;
    }
    if (this._cache || (this._cache = new Set(this._def.values)), !this._cache.has(e.data)) {
      const r = this._getOrReturnCtx(e), n = this._def.values;
      return K(r, {
        received: r.data,
        code: L.invalid_enum_value,
        options: n
      }), Ee;
    }
    return Zt(e.data);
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
    return Jr.create(e, {
      ...this._def,
      ...r
    });
  }
  exclude(e, r = this._def) {
    return Jr.create(this.options.filter((n) => !e.includes(n)), {
      ...this._def,
      ...r
    });
  }
}
Jr.create = od;
class bo extends He {
  _parse(e) {
    const r = qe.getValidEnumValues(this._def.values), n = this._getOrReturnCtx(e);
    if (n.parsedType !== re.string && n.parsedType !== re.number) {
      const o = qe.objectValues(r);
      return K(n, {
        expected: qe.joinValues(o),
        received: n.parsedType,
        code: L.invalid_type
      }), Ee;
    }
    if (this._cache || (this._cache = new Set(qe.getValidEnumValues(this._def.values))), !this._cache.has(e.data)) {
      const o = qe.objectValues(r);
      return K(n, {
        received: n.data,
        code: L.invalid_enum_value,
        options: o
      }), Ee;
    }
    return Zt(e.data);
  }
  get enum() {
    return this._def.values;
  }
}
bo.create = (t, e) => new bo({
  values: t,
  typeName: Te.ZodNativeEnum,
  ...Be(e)
});
class ha extends He {
  unwrap() {
    return this._def.type;
  }
  _parse(e) {
    const { ctx: r } = this._processInputParams(e);
    if (r.parsedType !== re.promise && r.common.async === !1)
      return K(r, {
        code: L.invalid_type,
        expected: re.promise,
        received: r.parsedType
      }), Ee;
    const n = r.parsedType === re.promise ? r.data : Promise.resolve(r.data);
    return Zt(n.then((o) => this._def.type.parseAsync(o, {
      path: r.path,
      errorMap: r.common.contextualErrorMap
    })));
  }
}
ha.create = (t, e) => new ha({
  type: t,
  typeName: Te.ZodPromise,
  ...Be(e)
});
class Dr extends He {
  innerType() {
    return this._def.schema;
  }
  sourceType() {
    return this._def.schema._def.typeName === Te.ZodEffects ? this._def.schema.sourceType() : this._def.schema;
  }
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e), o = this._def.effect || null, i = {
      addIssue: (d) => {
        K(n, d), d.fatal ? r.abort() : r.dirty();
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
            return Ee;
          const f = await this._def.schema._parseAsync({
            data: l,
            path: n.path,
            parent: n
          });
          return f.status === "aborted" ? Ee : f.status === "dirty" || r.value === "dirty" ? An(f.value) : f;
        });
      {
        if (r.value === "aborted")
          return Ee;
        const l = this._def.schema._parseSync({
          data: d,
          path: n.path,
          parent: n
        });
        return l.status === "aborted" ? Ee : l.status === "dirty" || r.value === "dirty" ? An(l.value) : l;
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
        return l.status === "aborted" ? Ee : (l.status === "dirty" && r.dirty(), d(l.value), { status: r.value, value: l.value });
      } else
        return this._def.schema._parseAsync({ data: n.data, path: n.path, parent: n }).then((l) => l.status === "aborted" ? Ee : (l.status === "dirty" && r.dirty(), d(l.value).then(() => ({ status: r.value, value: l.value }))));
    }
    if (o.type === "transform")
      if (n.common.async === !1) {
        const d = this._def.schema._parseSync({
          data: n.data,
          path: n.path,
          parent: n
        });
        if (!vn(d))
          return Ee;
        const l = o.transform(d.value, i);
        if (l instanceof Promise)
          throw new Error("Asynchronous transform encountered during synchronous parse operation. Use .parseAsync instead.");
        return { status: r.value, value: l };
      } else
        return this._def.schema._parseAsync({ data: n.data, path: n.path, parent: n }).then((d) => vn(d) ? Promise.resolve(o.transform(d.value, i)).then((l) => ({
          status: r.value,
          value: l
        })) : Ee);
    qe.assertNever(o);
  }
}
Dr.create = (t, e, r) => new Dr({
  schema: t,
  typeName: Te.ZodEffects,
  effect: e,
  ...Be(r)
});
Dr.createWithPreprocess = (t, e, r) => new Dr({
  schema: e,
  effect: { type: "preprocess", transform: t },
  typeName: Te.ZodEffects,
  ...Be(r)
});
class yr extends He {
  _parse(e) {
    return this._getType(e) === re.undefined ? Zt(void 0) : this._def.innerType._parse(e);
  }
  unwrap() {
    return this._def.innerType;
  }
}
yr.create = (t, e) => new yr({
  innerType: t,
  typeName: Te.ZodOptional,
  ...Be(e)
});
class Qr extends He {
  _parse(e) {
    return this._getType(e) === re.null ? Zt(null) : this._def.innerType._parse(e);
  }
  unwrap() {
    return this._def.innerType;
  }
}
Qr.create = (t, e) => new Qr({
  innerType: t,
  typeName: Te.ZodNullable,
  ...Be(e)
});
class va extends He {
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
va.create = (t, e) => new va({
  innerType: t,
  typeName: Te.ZodDefault,
  defaultValue: typeof e.default == "function" ? e.default : () => e.default,
  ...Be(e)
});
class ba extends He {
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
    return da(o) ? o.then((i) => ({
      status: "valid",
      value: i.status === "valid" ? i.value : this._def.catchValue({
        get error() {
          return new _r(n.common.issues);
        },
        input: n.data
      })
    })) : {
      status: "valid",
      value: o.status === "valid" ? o.value : this._def.catchValue({
        get error() {
          return new _r(n.common.issues);
        },
        input: n.data
      })
    };
  }
  removeCatch() {
    return this._def.innerType;
  }
}
ba.create = (t, e) => new ba({
  innerType: t,
  typeName: Te.ZodCatch,
  catchValue: typeof e.catch == "function" ? e.catch : () => e.catch,
  ...Be(e)
});
class Yi extends He {
  _parse(e) {
    if (this._getType(e) !== re.nan) {
      const n = this._getOrReturnCtx(e);
      return K(n, {
        code: L.invalid_type,
        expected: re.nan,
        received: n.parsedType
      }), Ee;
    }
    return { status: "valid", value: e.data };
  }
}
Yi.create = (t) => new Yi({
  typeName: Te.ZodNaN,
  ...Be(t)
});
class id extends He {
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
class qo extends He {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.common.async)
      return (async () => {
        const i = await this._def.in._parseAsync({
          data: n.data,
          path: n.path,
          parent: n
        });
        return i.status === "aborted" ? Ee : i.status === "dirty" ? (r.dirty(), An(i.value)) : this._def.out._parseAsync({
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
      return o.status === "aborted" ? Ee : o.status === "dirty" ? (r.dirty(), {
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
    return new qo({
      in: e,
      out: r,
      typeName: Te.ZodPipeline
    });
  }
}
class ga extends He {
  _parse(e) {
    const r = this._def.innerType._parse(e), n = (o) => (vn(o) && (o.value = Object.freeze(o.value)), o);
    return da(r) ? r.then((o) => n(o)) : n(r);
  }
  unwrap() {
    return this._def.innerType;
  }
}
ga.create = (t, e) => new ga({
  innerType: t,
  typeName: Te.ZodReadonly,
  ...Be(e)
});
var Te;
(function(t) {
  t.ZodString = "ZodString", t.ZodNumber = "ZodNumber", t.ZodNaN = "ZodNaN", t.ZodBigInt = "ZodBigInt", t.ZodBoolean = "ZodBoolean", t.ZodDate = "ZodDate", t.ZodSymbol = "ZodSymbol", t.ZodUndefined = "ZodUndefined", t.ZodNull = "ZodNull", t.ZodAny = "ZodAny", t.ZodUnknown = "ZodUnknown", t.ZodNever = "ZodNever", t.ZodVoid = "ZodVoid", t.ZodArray = "ZodArray", t.ZodObject = "ZodObject", t.ZodUnion = "ZodUnion", t.ZodDiscriminatedUnion = "ZodDiscriminatedUnion", t.ZodIntersection = "ZodIntersection", t.ZodTuple = "ZodTuple", t.ZodRecord = "ZodRecord", t.ZodMap = "ZodMap", t.ZodSet = "ZodSet", t.ZodFunction = "ZodFunction", t.ZodLazy = "ZodLazy", t.ZodLiteral = "ZodLiteral", t.ZodEnum = "ZodEnum", t.ZodEffects = "ZodEffects", t.ZodNativeEnum = "ZodNativeEnum", t.ZodOptional = "ZodOptional", t.ZodNullable = "ZodNullable", t.ZodDefault = "ZodDefault", t.ZodCatch = "ZodCatch", t.ZodPromise = "ZodPromise", t.ZodBranded = "ZodBranded", t.ZodPipeline = "ZodPipeline", t.ZodReadonly = "ZodReadonly";
})(Te || (Te = {}));
const c = xr.create, dt = bn.create, Ie = mo.create;
jr.create;
const ve = cr.create, U = vt.create;
ca.create;
const sd = Wo.create;
ua.create;
Kr.create;
const Zc = fa.create, Cn = ma.create, pt = pa.create, ge = Jr.create;
ha.create;
yr.create;
Qr.create;
const Gc = Dr.createWithPreprocess, Xc = 7e5, Mr = c().trim().regex(/^#[0-9a-fA-F]{3,8}$/, "颜色值必须为合法十六进制色码（如 #1a73e8）"), Sa = c().trim().max(Xc, "图片体积过大，请上传不超过 512KB 的 PNG/JPG/WebP 图片").refine((t) => {
  if (!t) return !0;
  const e = t.toLowerCase();
  return e.startsWith("javascript:") || e.startsWith("vbscript:") || e.startsWith("data:text/") || e.startsWith("data:image/svg") ? !1 : t.startsWith("/") && !t.startsWith("//") && !t.includes("..") ? /^\/[a-zA-Z0-9._/-]+$/.test(t) : e.startsWith("https://") || e.startsWith("http://") ? !0 : /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(t);
}, "仅支持站内路径、HTTP(S) 图片或 <=512KB 的 PNG/JPEG/WebP Base64 图片"), Ea = c().trim().max(500).refine((t) => {
  if (!t) return !0;
  const e = t.toLowerCase();
  return e.startsWith("https://") || e.startsWith("http://") || e.startsWith("mailto:");
}, "链接仅支持 https://、http:// 或 mailto:，禁止 javascript: 等不安全协议"), dd = ge([
  "radar_dark",
  "official_letter",
  "business_rfq"
]), Yc = U({
  id: c().min(1).max(60),
  type: pt("headline"),
  visible: Ie().default(!0),
  text: c().trim().min(1).max(200),
  subtitle: c().trim().max(240).optional()
}), Kc = U({
  id: c().min(1).max(60),
  type: pt("callout"),
  visible: Ie().default(!0),
  label: c().trim().max(60).optional(),
  text: c().trim().min(1).max(600),
  tone: ge(["info", "accent", "warn"]).default("accent")
}), Jc = U({
  id: c().min(1).max(60),
  type: pt("kv_table"),
  visible: Ie().default(!0),
  title: c().trim().max(120).optional(),
  rows: ve(
    U({
      key: c().trim().min(1).max(80),
      value: c().trim().min(1).max(400)
    })
  ).min(1).max(16)
}), Qc = U({
  id: c().min(1).max(60),
  type: pt("paragraph"),
  visible: Ie().default(!0),
  text: c().trim().min(1).max(2e3)
}), eu = U({
  id: c().min(1).max(60),
  type: pt("numbered_section"),
  visible: Ie().default(!0),
  title: c().trim().min(1).max(120),
  items: ve(c().trim().min(1).max(400)).min(1).max(12)
}), tu = U({
  id: c().min(1).max(60),
  type: pt("cta_button"),
  visible: Ie().default(!0),
  label: c().trim().min(1).max(60),
  url: Ea
}), ru = U({
  id: c().min(1).max(60),
  type: pt("bot_card_footer"),
  visible: Ie().default(!0),
  botName: c().trim().max(80).optional(),
  botRole: c().trim().max(100).optional(),
  mailbox: c().trim().max(160).optional(),
  verifyPhone: c().trim().max(60).optional(),
  disclaimer: c().trim().max(300).optional()
}), nu = sd("type", [
  Yc,
  Kc,
  Jc,
  Qc,
  eu,
  tu,
  ru
]), zn = U({
  preset: dd,
  themeMode: ge(["light", "dark"]).default("light"),
  primaryColor: Mr,
  accentColor: Mr,
  accentBarColors: ve(Mr).max(6).optional(),
  brandTitle: c().trim().min(1).max(80),
  brandSubtitle: c().trim().max(120).optional(),
  logoUrl: Sa.optional(),
  blocks: ve(nu).min(1).max(20)
}).strict();
function Ht(t) {
  return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function ct(t, e) {
  return t;
}
function wt(t, e) {
  return Ht(ct(t)).replace(/\r?\n/g, "<br />");
}
function au(t) {
  if (!t || !t.trim()) return null;
  const e = t.trim(), r = e.toLowerCase();
  if (!(r.startsWith("https://") || r.startsWith("http://") || /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(e))) return null;
  const o = Sa.safeParse(e);
  return o.success ? Ht(o.data) : null;
}
function ou(t) {
  const e = t.replace(/^[\s【\[「『(（]+/, "").trim();
  return Array.from(e)[0] || "企";
}
function iu(t) {
  if (!t || !t.trim()) return null;
  const e = Ea.safeParse(t.trim());
  return !e.success || !e.data ? null : Ht(e.data);
}
function ld(t, e) {
  const r = zn.parse(t), n = r.themeMode === "dark", o = n ? "#0b1220" : "#f1f5f9", i = n ? "#111827" : "#ffffff", d = n ? "#1f2937" : "#e2e8f0", l = n ? "#f8fafc" : "#0f172a", f = n ? "#cbd5e1" : "#475569", u = n ? "#1e293b" : "#f8fafc", h = r.preset === "radar_dark" ? "#0f172a" : r.preset === "business_rfq" ? r.primaryColor : n ? "#0f172a" : "#ffffff", b = r.preset === "official_letter" && !n ? "#0f172a" : "#ffffff", m = r.preset === "official_letter" && !n ? "#64748b" : "#cbd5e1", _ = au(r.logoUrl), p = ct(r.brandTitle), v = ou(p), S = r.preset === "official_letter" && !n ? r.primaryColor : r.accentColor, E = r.preset === "official_letter" && !n ? r.primaryColor : "rgba(255,255,255,0.22)", P = r.accentBarColors && r.accentBarColors.length > 0 ? r.accentBarColors : [r.primaryColor, r.accentColor], M = Math.floor(100 / P.length), j = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;"><tr>${P.map(
    (T) => `<td width="${M}%" height="4" style="height:4px;line-height:4px;font-size:0;background-color:${Ht(T)};">&nbsp;</td>`
  ).join("")}</tr></table>`, C = r.blocks.filter((T) => T.visible).map((T) => {
    switch (T.type) {
      case "headline":
        return `<div style="margin:0 0 16px 0;">
            <h1 style="margin:0;font-size:20px;line-height:1.35;font-weight:700;color:${l};">${wt(T.text)}</h1>
            ${T.subtitle ? `<p style="margin:6px 0 0 0;font-size:13px;line-height:1.5;color:${f};">${wt(T.subtitle)}</p>` : ""}
          </div>`;
      case "callout": {
        const R = T.tone === "warn" ? "#f59e0b" : T.tone === "info" ? r.primaryColor : r.accentColor, D = T.tone === "warn" ? n ? "#2a1f0b" : "#fffbeb" : n ? "#172033" : "#f0f7ff";
        return `<div style="margin:0 0 16px 0;padding:12px 14px;border-left:4px solid ${Ht(R)};background-color:${D};border-radius:8px;">
            ${T.label ? `<div style="font-size:11px;font-weight:700;letter-spacing:0.04em;color:${Ht(R)};margin-bottom:4px;">${wt(T.label)}</div>` : ""}
            <div style="font-size:13.5px;line-height:1.6;color:${l};">${wt(T.text)}</div>
          </div>`;
      }
      case "kv_table":
        return `<div style="margin:0 0 18px 0;">
            ${T.title ? `<div style="font-size:12px;font-weight:700;color:${f};margin-bottom:8px;">${wt(T.title)}</div>` : ""}
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;border:1px solid ${d};border-radius:8px;overflow:hidden;">
              ${T.rows.map(
          (R, D) => `<tr>
                    <td width="34%" style="padding:9px 12px;font-size:12.5px;font-weight:600;color:${f};background-color:${u};border-bottom:${D < T.rows.length - 1 ? `1px solid ${d}` : "none"};vertical-align:top;">${wt(R.key)}</td>
                    <td width="66%" style="padding:9px 12px;font-size:13px;color:${l};background-color:${i};border-bottom:${D < T.rows.length - 1 ? `1px solid ${d}` : "none"};vertical-align:top;">${wt(R.value)}</td>
                  </tr>`
        ).join("")}
            </table>
          </div>`;
      case "paragraph":
        return `<p style="margin:0 0 14px 0;font-size:13.5px;line-height:1.7;color:${l};">${wt(T.text)}</p>`;
      case "numbered_section":
        return `<div style="margin:0 0 16px 0;padding:12px 14px;background-color:${u};border:1px solid ${d};border-radius:10px;">
            <div style="font-size:13px;font-weight:700;color:${l};margin-bottom:8px;">${wt(T.title)}</div>
            <ol style="margin:0;padding-left:20px;font-size:13px;line-height:1.65;color:${f};">
              ${T.items.map((R) => `<li style="margin-bottom:4px;">${wt(R)}</li>`).join("")}
            </ol>
          </div>`;
      case "cta_button": {
        const R = iu(ct(T.url));
        return R ? `<div style="margin:18px 0;">
            <a href="${R}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:10px 20px;border-radius:8px;background-color:${Ht(r.primaryColor)};color:#ffffff;font-size:13px;font-weight:700;text-decoration:none;">${wt(T.label)}</a>
          </div>` : "";
      }
      case "bot_card_footer":
        return `<div style="margin-top:20px;padding-top:14px;border-top:1px dashed ${d};font-size:12px;line-height:1.6;color:${f};">
            <div style="font-weight:700;color:${l};">${wt(T.botName || r.brandTitle)}${T.botRole ? ` · ${wt(T.botRole)}` : ""}</div>
            ${T.mailbox ? `<div>独立邮箱：${wt(T.mailbox)}</div>` : ""}
            ${T.verifyPhone ? `<div>独立核验总机：${wt(T.verifyPhone)}</div>` : ""}
            <div style="margin-top:4px;font-size:11px;opacity:0.85;">${wt(T.disclaimer || "企业自述，未经第三方机构核验。涉及价格确认或合同承诺请通过官网总机独立复核。")}</div>
          </div>`;
    }
  }).join(`
`);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${Ht(ct(r.brandTitle))}</title>
</head>
<body style="margin:0;padding:20px 12px;background-color:${o};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:640px;border-collapse:collapse;background-color:${i};border:1px solid ${d};border-radius:14px;overflow:hidden;">
          <tr>
            <td style="padding:18px 24px;background-color:${Ht(h)};">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">
                <tr>
                  ${_ ? `<td width="44" style="vertical-align:middle;padding-right:12px;"><img src="${_}" alt="" width="36" height="36" style="display:block;width:36px;height:36px;border-radius:8px;object-fit:contain;" /></td>` : `<td width="44" style="vertical-align:middle;padding-right:12px;"><div style="width:36px;height:36px;border-radius:9px;background-color:${Ht(S)};border:1px solid ${Ht(E)};color:#ffffff;font-size:16px;font-weight:800;line-height:34px;text-align:center;box-sizing:border-box;">${Ht(v)}</div></td>`}
                  <td style="vertical-align:middle;">
                    <div style="font-size:16px;font-weight:700;color:${b};line-height:1.3;">${wt(r.brandTitle)}</div>
                    ${r.brandSubtitle ? `<div style="font-size:12px;color:${m};margin-top:2px;">${wt(r.brandSubtitle)}</div>` : ""}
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
function Sn(t, e) {
  const r = zn.parse(t), n = [];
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
          for (const i of o.rows)
            n.push(`- ${ct(i.key)}：${ct(i.value)}`);
          n.push("");
          break;
        case "paragraph":
          n.push(ct(o.text)), n.push("");
          break;
        case "numbered_section":
          n.push(`■ ${ct(o.title)}`), o.items.forEach((i, d) => {
            n.push(`${d + 1}. ${ct(i)}`);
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
function su(t = "TorchLink 炬联 · 业务雷达") {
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
function du(t = "TorchLink 炬联 · 官方通知") {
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
function lu(t = "焱盛科技有限公司") {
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
function qn(t, e) {
  switch (t) {
    case "radar_dark":
      return su(e);
    case "official_letter":
      return du(e);
    case "business_rfq":
      return lu(e);
  }
}
const cu = ge([
  "minimal_white",
  "tech_dark",
  "brand_gradient",
  "classic_split"
]), uu = ge([
  "name",
  "title",
  "org",
  "mailbox",
  "phone",
  "website",
  "boundary",
  "badge",
  "custom"
]), fu = U({
  id: c().min(1).max(60),
  kind: uu,
  text: c().trim().max(240),
  x: dt().min(0).max(900),
  y: dt().min(0).max(540),
  fontSize: dt().min(10).max(64),
  fontWeight: ge(["normal", "medium", "semibold", "bold"]),
  color: Mr,
  align: ge(["left", "center", "right"]).default("left"),
  visible: Ie().default(!0)
}), Fn = U({
  width: pt(900).default(900),
  height: pt(540).default(540),
  preset: cu,
  backgroundColor: Mr,
  backgroundGradientEnd: Mr.optional(),
  accentColor: Mr,
  accentBarColor: Mr.optional(),
  logoUrl: Sa.optional(),
  logoX: dt().min(0).max(840).default(56),
  logoY: dt().min(0).max(480).default(44),
  logoSize: dt().min(28).max(120).default(56),
  showQrCode: Ie().default(!0),
  qrTargetUrl: Ea.optional(),
  complianceFootnote: c().trim().min(4).max(160),
  elements: ve(fu).min(1).max(16)
}).strict();
function ta(t, e) {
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
const cd = "请求被网关拦截或暂无此操作权限，请稍后重试或联系管理员", mu = /* @__PURE__ */ new Set([
  "tenant_not_found",
  "cross_tenant_collision",
  "principal_disabled",
  "principal_identity_conflict",
  "workspace_forbidden",
  "session_revoked"
]);
class Pt extends Error {
  constructor(r, n, o, i) {
    super(n);
    Or(this, "code");
    Or(this, "status");
    Or(this, "details");
    this.name = "TorchLinkHttpError", this.code = r, this.status = o, this.details = i;
  }
}
function ud(t) {
  if (t instanceof Pt && !(!t.details || typeof t.details != "object" || Array.isArray(t.details)))
    return t.details;
}
function pu(t) {
  if (!(t instanceof Pt) || t.code !== "403_FORBIDDEN")
    return !1;
  const e = ud(t);
  return e ? !!(e.isHtmlResponse || e.isGatewayBlock || e.isStructuredJson === !1) : !1;
}
function ra(t, e) {
  var i;
  if (!(t instanceof Pt) || t.code !== "403_FORBIDDEN")
    return !1;
  const r = ud(t), n = (i = r == null ? void 0 : r.method) == null ? void 0 : i.toUpperCase(), o = r == null ? void 0 : r.path;
  return e.source === "session" && !e.sessionLoaded ? !(n && n !== "GET") : n && n !== "GET" || !r || r.isStructuredJson !== !0 || r.isGatewayBlock || r.isHtmlResponse ? !1 : !e.sessionLoaded && (o === "/session/me" || o === "/auth/session") ? !0 : !!(r.serverCode === "403_FORBIDDEN" && r.reason && mu.has(r.reason));
}
function At(t, e) {
  if (t instanceof Pt) {
    if (pu(t))
      return cd;
    if (t.message.trim()) return t.message.trim();
  }
  return t instanceof Error && t.message.trim() ? t.message.trim() : e;
}
const Un = ge(["E0", "E1", "E2", "E3", "E4"]);
function fd(t) {
  return t === "E3" || t === "E4";
}
const md = ge([
  "synced",
  "syncing",
  "lagging",
  "stale",
  "error"
]), hu = ge(["INBOX", "Sent", "Drafts", "Junk"]), vu = U({
  directory: hu,
  label: c(),
  state: md,
  lastSyncedAt: c(),
  uidvalidity: dt().int().nonnegative(),
  lagMinutes: dt().optional(),
  detail: c()
}), bu = U({
  mailboxId: c(),
  mailboxAddress: c(),
  overallState: md,
  summaryText: c(),
  lastSyncedAt: c(),
  directories: ve(vu)
}), gu = ge([
  "draft",
  "pending_approval",
  "submitting",
  "accepted_by_provider",
  "in_flight_unknown",
  "reconciled_not_sent",
  "blocked_high_risk"
]), go = "正在核对，请勿重发；本系统不会自动重发，但不承诺外部服务商/收件方只投递一次", xu = ge([
  "revoked_confirmed",
  "pending_verification",
  "retry_scheduled",
  "failed_manual_required",
  "not_applicable"
]), yu = ge([
  "app_password",
  "oauth_token_consent",
  "active_session",
  "forwarding_filter_rule",
  "caldav_token",
  "mailbox_human_usability"
]);
function wu(t) {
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
function Pn(t) {
  return t === "pending_verification" || t === "retry_scheduled" || t === "failed_manual_required";
}
const ku = c().trim().min(6, "请填写 ARSP 正式颁发的国家智能体身份编码").refine(
  (t) => !t.startsWith("1.2.156.3088") && !t.includes("1.2.156.3088"),
  "非正式试验段（1.2.156.3088）不可填入正式身份码槽位，请移步下方开源 ACPs 沙箱区校验"
).refine(
  (t) => /^[A-Za-z0-9.:/_-]{6,128}$/.test(t),
  "身份编码仅允许包含标准字符（字母、数字及 . : / _ -）"
), Nu = U({
  aicCode: ku,
  arspIssuer: c().trim().min(2, "请填写正式颁发机构（ARSP）名称"),
  arspCredentialRef: c().trim().min(6, "请填写 ARSP 正式颁发凭证编号或核验凭据")
}), _u = U({
  providerName: c(),
  webmailUrl: c().url(),
  adminConsoleUrl: c().url(),
  emergencySteps: ve(c()),
  cachedAt: c(),
  note: c()
}), Cu = U({
  status: ge(["healthy", "degraded", "offline"]),
  lastHeartbeatAt: c(),
  latencyMs: dt().optional(),
  offlineMessage: c().optional(),
  escapeCard: _u
}), pd = U({
  userId: c(),
  principal_id: c(),
  tenant_id: c(),
  roles: ve(c()),
  authorized_project_ids: ve(c()),
  auth_mode: ge(["httponly_cookie", "mock_session", "host_assertion"]),
  active_bot_epoch: dt().int().positive(),
  name: c(),
  title: c(),
  orgName: c(),
  mailboxId: c(),
  mailboxAddress: c(),
  avatarText: c(),
  role: ge(["operator", "manager"])
}), Ta = U({
  id: c(),
  name: c(),
  sizeLabel: c(),
  sha256: c(),
  contentType: c()
}), hd = U({
  atSendTime: c(),
  currentStatus: c(),
  coverageGap: c(),
  inboundDomainCheck: U({
    level: Un,
    spf: ge(["pass", "fail", "none"]),
    dkim: ge(["pass", "fail", "none"]),
    dmarc: ge(["pass", "fail", "none"]),
    summary: c()
  })
}), Su = U({
  id: c(),
  outgoing: Ie(),
  senderDisplay: c(),
  senderEmail: c(),
  senderBotId: c().optional(),
  rfcMessageId: c().optional(),
  timeLabel: c(),
  sentAtIso: c(),
  bodyText: c(),
  bodyHtml: c().optional(),
  hasRemoteImages: Ie().optional(),
  attachments: ve(Ta),
  securitySnapshot: hd.optional()
}), Zo = U({
  actionId: c(),
  approvalId: c().optional(),
  threadId: c().optional(),
  recipient: c(),
  subject: c(),
  senderDisplay: c(),
  senderMode: ge(["human", "bot"]),
  botId: c().optional(),
  state: gu,
  idempotencyKey: c(),
  createdAt: c(),
  statusDetail: c(),
  requiresNewApprovalOnNotSent: Ie().optional()
}), un = U({
  id: c(),
  folder: ge(["inbox", "sent", "drafts", "archived"]),
  unread: Ie(),
  pending: Ie(),
  starred: Ie(),
  labels: ve(U({ id: c(), name: c(), color: c() })),
  fromName: c(),
  fromEmail: c(),
  participants: ve(c()),
  timeLabel: c(),
  subject: c(),
  snippet: c(),
  verificationLevel: Un,
  verifyLabel: c(),
  botHandling: Ie(),
  botId: c().optional(),
  botName: c().optional(),
  botQueuedAutoReplies: dt().int().nonnegative(),
  humanTakenOver: Ie(),
  takenOverBy: c().optional(),
  takenOverAt: c().optional(),
  botDraftReady: U({
    draftId: c(),
    botName: c(),
    body: c(),
    subject: c(),
    to: c(),
    approvedToSend: Ie()
  }).optional(),
  highRiskPause: U({
    triggeredPhrase: c(),
    friendlyNotice: c(),
    routedTo: ve(c()),
    originalQuote: c(),
    managerApproved: Ie(),
    legalApproved: Ie()
  }).optional(),
  pendingSendAction: Zo.optional(),
  noticeType: ge(["none", "blue", "warn"]),
  noticeText: c(),
  messages: ve(Su),
  securityDetails: hd,
  /** V2.2: Pure internal Bot-forward thread metadata (zero external recipients, max 3 hops) */
  internalForwardMeta: U({
    isInternalOnly: pt(!0),
    sourceThreadId: c(),
    targetBotId: c(),
    targetBotName: c(),
    targetBotMailbox: c(),
    hopCount: dt().int().positive(),
    maxHops: pt(3),
    visitedBotIds: ve(c()),
    externalRecipientsStripped: pt(!0)
  }).optional()
}), Eu = U({
  subject: c(),
  body: c(),
  attachments: ve(Ta),
  customized: Ie(),
  subjectCustomized: Ie().default(!1),
  bodyCustomized: Ie().default(!1),
  attachmentsCustomized: Ie().default(!1),
  systemChecked: Ie(),
  humanConfirmed: Ie(),
  needsRecheck: Ie()
}), Ki = U({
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
  attachments: ve(Ta),
  updatedAt: c(),
  botOriginated: Ie().optional(),
  approvedByHuman: Ie().optional(),
  perVendorOverrides: Zc(c(), Eu).optional()
}), Tu = U({
  mailboxAddress: c(),
  senderMode: ge(["human", "bot"]),
  botId: c().nullable(),
  fencingEpoch: dt().int().positive(),
  recipientEmail: c(),
  cc: ve(c()),
  subject: c(),
  bodyDigest: c(),
  attachmentsDigest: c(),
  quotedDigest: c(),
  isolatedThreadScope: c()
}), vd = U({
  actionId: c(),
  approvalId: c(),
  bindingDigest: c(),
  fencingEpoch: dt().int().positive(),
  expiresAt: c(),
  recipientEmail: c(),
  bindingSnapshot: Tu
}), Au = U({
  recipientEmail: c(),
  vendorName: c(),
  subject: c(),
  body: c(),
  quotedText: c().optional(),
  attachments: ve(Ta),
  isolatedThreadTitle: c(),
  highRiskMatch: U({
    phrase: c(),
    reason: c()
  }).optional(),
  systemChecked: Ie(),
  approvalFreeze: vd.optional()
}), Pu = U({
  canSendImmediately: Ie(),
  isCrossVendorRfq: Ie(),
  crossVendorBanner: c().optional(),
  isolatedPreviews: ve(Au),
  /** 向后兼容单封主冻结凭据（多封时每封各自携带 isolatedPreviews[i].approvalFreeze） */
  primaryFreeze: vd.optional(),
  blockedReason: c().optional(),
  highRiskDualApproval: U({
    phrase: c(),
    friendlyMessage: c(),
    originalQuote: c(),
    routedTo: ve(c()),
    cannotAutoRelease: pt(!0)
  }).optional(),
  botNotApprovedError: c().optional()
}), Ru = U({
  approval_id: c().min(1),
  expected_binding_digest: c().min(1),
  idempotency_key: c().min(1),
  fencing_epoch: dt().int().positive().optional()
}), Iu = U({
  actions: ve(Zo),
  createdThreads: ve(un),
  blocked: Ie(),
  message: c()
}), Ou = U({
  action: Zo,
  oldApprovalTokenVoided: Ie(),
  requiresNewApproval: Ie(),
  message: c()
}), Ji = ge([
  "NEEDS-ACTION",
  "ACCEPTED",
  "DECLINED",
  "TENTATIVE",
  "CANCELLED"
]), $u = U({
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
  imip_partstat: Ji,
  confirmed_status: ge(["confirmed", "unconfirmed", "declined", "cancelled"]),
  statusLabel: c(),
  attendeeEmail: c().optional(),
  attendeeName: c().optional(),
  detail: c(),
  canSendEmail: Ie(),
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
  previousImipPartstat: Ji.optional(),
  previousConfirmedStatus: ge(["confirmed", "unconfirmed", "declined", "cancelled"]).optional(),
  lastEmailNotification: U({
    to: c(),
    subject: c(),
    timeSummary: c(),
    sentAt: c()
  }).optional(),
  /** V2.2: Human-leading-multi-Bot calendar ownership */
  ownerType: ge(["human", "bot"]).optional(),
  ownerBotId: c().optional(),
  ownerBotName: c().optional()
}), Mu = U({
  id: c(),
  layer: pt("private"),
  date: c(),
  startTime: c(),
  endTime: c(),
  timezone: c(),
  busyStatus: ge(["BUSY", "TENTATIVE", "OOO"]),
  source: ge(["freebusy_only", "stripped_on_ingest"])
}).strict(), bd = sd("layer", [
  $u,
  Mu
]);
function sr(t) {
  return t.layer === "private";
}
const gd = U({
  id: c(),
  title: c(),
  date: c(),
  time: c(),
  timezone: c(),
  sourceLabel: c(),
  source_system: c(),
  writable: pt(!1),
  immutable: pt(!0)
}), Bu = ge(["authorized", "revoked"]), Qi = U({
  weekStart: c(),
  weekEnd: c(),
  timezone: c(),
  privateAuthState: Bu,
  privateCalendarSyncWarning: c().optional(),
  events: ve(bd),
  readOnlyDeadlines: ve(gd)
});
function xo(t) {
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
const ju = U({
  events: ve(bd),
  deadlines: ve(gd),
  deadlineConflictWarning: c().optional(),
  emailNotification: U({
    to: c(),
    subject: c(),
    timeSummary: c(),
    sentAt: c()
  }).optional()
}), Du = U({
  date: c(),
  dayLabel: c(),
  startTime: c(),
  endTime: c(),
  availability: ge(["available", "unavailable", "proposed", "unknown"]),
  displayText: c()
}), Lu = U({
  contactId: c().optional(),
  inviteeEmail: c(),
  inviteeName: c(),
  timezone: c(),
  privateAuthRevoked: Ie(),
  privacySummary: c(),
  slots: ve(Du)
}), zu = U({
  id: c(),
  email: c(),
  status: ge(["primary", "historical", "pending_review"]),
  effectiveFrom: c(),
  effectiveUntil: c().optional(),
  verifiedByReview: Ie(),
  note: c().optional()
}), Ga = U({
  id: c(),
  group: ge(["vendor", "internal_bot", "bot"]),
  kind: ge(["person", "organization", "internal_bot", "external_bot"]),
  name: c(),
  org: c(),
  roleLabel: c().optional(),
  internalBotId: c().optional(),
  identifiers: ve(zu),
  independentVerificationPhone: U({
    number: c(),
    source: c(),
    verifiedAt: c().optional()
  }).optional(),
  regularPhones: ve(c()),
  verificationLevel: Un,
  verifyLabel: c(),
  verifyEvidence: ve(c()),
  tags: ve(c()),
  note: c(),
  sameNamePeerIds: ve(c()).optional()
}), xd = U({
  channelId: c(),
  channelType: yu,
  channelName: c(),
  state: xu,
  updatedAt: c(),
  authorizationEndedAt: c(),
  internalBlockedAt: c(),
  submittedAt: c().nullable(),
  providerAcceptedAt: c().nullable(),
  providerReceiptAt: c().nullable(),
  detail: c()
}), Fu = U({
  packageId: c(),
  createdAt: c(),
  lastCompleteSyncAt: c(),
  revokedBotId: c(),
  revokedBotName: c(),
  mailbox: c(),
  manifestSha256: c(),
  encryptedSections: ve(ge(["ops", "sensitive"])),
  quorumPolicy: c(),
  encryptedPackageDownloadUrl: c(),
  signatureFingerprint: c(),
  pendingThreadsCount: dt().int().nonnegative(),
  pendingDraftsCount: dt().int().nonnegative(),
  unknownSendActionsCount: dt().int().nonnegative(),
  offlineCliCommand: c()
}), yo = U({
  handoverId: c(),
  botId: c(),
  botName: c(),
  stoppedAt: c(),
  mailboxRemainsHumanUsable: pt(!0),
  successorType: ge(["none", "human", "new_bot"]),
  successorName: c().optional(),
  acceptanceStatus: ge(["not_assigned", "pending_acceptance", "accepted"]),
  acceptedAt: c().optional(),
  pendingReplies: ve(c()),
  pendingDrafts: ve(c()),
  unknownSends: ve(c()),
  revocations: ve(xd),
  packageMetadata: Fu
});
function es(t) {
  if (typeof t != "string") return;
  const e = t.trim();
  return e.length > 0 ? e : void 0;
}
const yd = Gc(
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
).optional(), Gr = U({
  id: c(),
  externalBotId: yd,
  name: c(),
  status: ge(["pending_approval", "active", "revoking", "revoked"]),
  internalId: c(),
  org: c(),
  role: c(),
  mailbox: c(),
  approver: c(),
  since: c(),
  revokedAt: c().optional(),
  nationalAicSlot: U({
    status: ge(["unassigned", "bound"]),
    code: c().optional(),
    arspIssuer: c().optional(),
    arspCredentialRef: c().optional(),
    note: c()
  }),
  acpsSandbox: U({
    identifier: c().optional(),
    formatValid: Ie(),
    crc16Hex: c().optional(),
    note: c()
  }),
  e2PublicCard: U({
    publisherDomain: c(),
    verificationLevel: Un,
    selfAssertedNote: c(),
    successorBotId: c().optional(),
    successorBotName: c().optional(),
    knownRevocationHistory: ve(c())
  }),
  allowed: ve(c()),
  forbidden: ve(c()),
  changes: ve(c()),
  handover: yo.optional(),
  // V2.1 extensions (backward-compatible optional fields)
  businessCard: Cn(() => Xu).optional(),
  torchlingBinding: Cn(() => Ku).optional(),
  nationalAicSlots: Cn(() => Ju).optional(),
  // V2.2 extension: standard X.509 / SSL public certificate metadata (NEVER contains private key)
  certificate: Cn(() => kd).optional(),
  // V2.9 extension: masked Per-Bot MCP/gateway credential metadata (NEVER contains plaintext token)
  mcpGatewayCredential: Cn(() => uf).optional()
}), Uu = U({
  botId: c(),
  botName: c(),
  internalId: c(),
  org: c(),
  mailbox: c(),
  publisherDomain: c(),
  verificationLevel: Un,
  reachable: Ie(),
  statusBanner: c(),
  statusTone: ge(["info", "revoked", "unreachable"]),
  revokedAt: c().optional(),
  scopeSummary: c(),
  successorNote: c().optional(),
  knownRevocationHistory: ve(c()),
  independentVerifyGuidance: c()
}), Vu = [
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
], Hu = /^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$/, Wu = c().trim().toLowerCase().regex(
  Hu,
  "独立邮箱前缀须为 3-32 位小写字母、数字及 . _ - 组合，且首尾必须为字母或数字"
).refine((t) => !t.includes(".."), "独立邮箱前缀禁止包含连续点（..）").refine(
  (t) => !Vu.includes(t),
  "该前缀属于系统保留邮局前缀，严禁用于 Bot 邮箱，请更换业务前缀"
), ts = U({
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
  cardDesign: Fn.optional(),
  updatedAt: c()
}), qu = U({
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
  cardDesign: Fn.optional()
}), Zu = U({
  name: c(),
  role: c(),
  mailbox: c(),
  status: ge(["pending_approval", "active", "revoking", "revoked"]),
  e2Note: c()
}).strict(), Gu = U({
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
  bots: ve(Zu)
}).strict(), Xu = U({
  displayName: c().trim().min(1).max(80),
  roleTitle: c().trim().min(1).max(100),
  orgName: c().trim().min(1).max(120),
  boundarySummary: c().trim().min(1).max(400),
  verifyPhone: c().trim().min(3).max(40),
  publicCardUrl: c().trim().min(1).max(260),
  signatureText: c().max(1200),
  autoAppendSignature: Ie(),
  cardDesign: Fn.optional()
}), Yu = U({
  displayName: c().trim().min(1, "电子名片展示名不能为空").max(80),
  roleTitle: c().trim().min(1, "岗位职责头衔不能为空").max(100),
  boundarySummary: c().trim().min(1, "授权边界摘要不能为空").max(400),
  verifyPhone: c().trim().min(3, "请填写独立核验总机电话").max(40),
  signatureText: c().trim().min(2, "签名档文案不能为空").max(1200),
  autoAppendSignature: Ie(),
  cardDesign: Fn.optional()
}), Ku = U({
  status: ge(["unbound", "token_issued", "bound", "revoked"]),
  tokenHint: c().refine(
    (t) => !t || t.includes("****"),
    "绑定凭证摘要必须脱敏掩码（如 tlb_****a9f2），严禁包含明文"
  ).optional(),
  issuedAt: c().optional(),
  expiresAt: c().optional(),
  revokedAt: c().optional()
}), Ju = U({
  oidPrefix: pt("1.2.156.3088"),
  version: c().optional(),
  arspCode: c().optional(),
  requesterCode: c().optional(),
  ontologyCode: c().optional(),
  instanceCode: c().optional(),
  bindingState: ge(["unassigned", "sandbox_only", "official_bound"])
}), Qu = U({
  name: c().trim().min(2, "Bot 名称至少 2 个字符").max(60, "Bot 名称最多 60 个字符"),
  role: c().trim().min(2, "岗位职责至少 2 个字符").max(80, "岗位职责最多 80 个字符"),
  mailboxPrefix: Wu,
  allowed: ve(c().trim().min(1, "允许动作条目不可为空")).min(1, "请至少填写 1 项允许执行的动作"),
  forbidden: ve(c().trim().min(1, "禁止红线条目不可为空")).min(1, "请至少填写 1 项明确禁止的红线"),
  signatureText: c().trim().max(1200).optional(),
  acpsSandboxCode: c().trim().max(128).refine(
    (t) => !t || !t.includes("1.2.156.3088"),
    "申请阶段严禁自生成或提交 1.2.156.3088 正式国标编码，请获批后向官方 ARSP 申领或在沙箱区校验"
  ).optional(),
  /** V2.6：可选宿主 Bot ID（如炬灵 public.bots.id CUID），长度 1..128，空串视为 undefined */
  externalBotId: yd
}).strict(), ef = U({
  bot: Gr,
  provisionedMailbox: c().min(3),
  provisionedAccountId: c().min(1),
  oneTimeBindingToken: c().min(8),
  bindingTokenExpiresAt: c().min(1),
  bindingTokenNote: c().min(1)
}), Aa = ge([
  "rfq",
  "clarification",
  "reschedule",
  "handover",
  "compliance_decline",
  "general"
]), Xa = U({
  id: c().min(1),
  name: c().trim().min(1).max(80),
  category: Aa,
  subjectTemplate: c().trim().min(1).max(200),
  bodyTemplate: c().trim().min(1).max(4e3),
  appendBotSignature: Ie(),
  visualDesign: zn.optional(),
  updatedAt: c(),
  updatedBy: c()
}), tf = U({
  id: c().trim().min(1).optional(),
  name: c().trim().min(1, "模板名称不能为空").max(80),
  category: Aa,
  subjectTemplate: c().trim().min(1, "主题模板不能为空").max(200),
  bodyTemplate: c().trim().min(1, "正文模板不能为空").max(4e3),
  appendBotSignature: Ie(),
  visualDesign: zn.optional()
}), wd = ge(["llm", "builtin_engine"]), rf = U({
  prompt: c().trim().min(2, "请用一句话描述需要的邮件模板风格或用途").max(500),
  category: Aa.optional(),
  preferredPreset: dd.optional(),
  brandTitle: c().trim().max(80).optional(),
  themeMode: ge(["light", "dark"]).optional()
}), nf = U({
  engineSource: wd,
  name: c().min(1),
  category: Aa,
  subjectTemplate: c().min(1),
  bodyTemplate: c().min(1),
  visualDesign: zn,
  compiledHtml: c().min(1)
}), af = U({
  prompt: c().trim().min(2, "请用一句话描述需要的名片风格或品牌气质").max(500),
  targetType: ge(["enterprise", "bot"]),
  orgName: c().trim().min(1).max(120),
  displayName: c().trim().min(1).max(80),
  roleTitle: c().trim().min(1).max(100),
  mailbox: c().trim().max(160).optional(),
  verifyPhone: c().trim().min(3).max(40),
  website: Ea.optional(),
  boundarySummary: c().trim().max(300).optional(),
  logoUrl: Sa.optional()
}), of = U({
  id: c().min(1),
  title: c().min(1),
  styleTag: c().min(1),
  canvas: Fn
}), sf = U({
  engineSource: wd,
  candidates: ve(of).length(3)
}), kd = U({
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
}).strict(), df = U({
  verified: Ie(),
  certId: c().min(1),
  botId: c().min(1),
  algorithm: c().min(1),
  sha256Fingerprint: c().min(16),
  serialNumber: c().min(1),
  challenge: c().min(16),
  signatureBase64: c().min(1),
  verifiedAt: c().min(1)
}), lf = U({
  sourceThreadId: c().trim().min(1, "请选择源邮件会话"),
  targetBotId: c().trim().min(1, "请选择目标本企业内部 Bot"),
  internalNote: c().max(2e3).default(""),
  hopCount: dt().int().min(0).max(10).optional(),
  visitedBotIds: ve(c()).max(20).optional(),
  /** Explicitly rejected if caller attempts to smuggle any external recipient */
  externalRecipients: ve(c()).optional()
}).strict(), cf = U({
  thread: un,
  hopCount: dt().int().positive().max(3),
  maxHops: pt(3),
  visitedBotIds: ve(c()),
  externalRecipientsIsolated: pt(!0),
  message: c()
}), rs = U({
  principalId: c(),
  delegateBotId: c().nullable(),
  delegateBotName: c().nullable().optional(),
  delegateBotMailbox: c().nullable().optional(),
  updatedAt: c()
}), uf = U({
  credentialId: c().min(1),
  tokenHint: c().refine(
    (t) => t.includes("****"),
    "MCP 网关凭据摘要必须脱敏掩码（如 tlbot_****a9f2），严禁包含明文"
  ),
  label: c().min(1),
  fencingEpoch: dt().int().positive(),
  status: ge(["active", "revoked"]),
  issuedAt: c().min(1),
  expiresAt: c().optional(),
  lastUsedAt: c().optional(),
  revokedAt: c().optional()
}).strict(), ff = U({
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
U({
  botId: c().min(1),
  revokedCount: dt().int().nonnegative(),
  revokedAt: c().min(1),
  message: c().min(1)
}).strict();
function ns(t) {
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
const Pa = yc(null);
function xn() {
  const t = Vo(Pa);
  if (!t)
    throw new Error("useHost must be used inside a HostContext.Provider");
  return t;
}
const as = {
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
function mf(t, e, r) {
  const n = r.intervalMs, o = r.timeoutMs ?? 4500;
  let i = e.escapeCard, d = e.lastHeartbeatAt, l = null, f = null, u = !1;
  async function h() {
    f && f.abort();
    const b = new AbortController();
    f = b;
    let m = null;
    const _ = new Promise((p, v) => {
      m = setTimeout(() => {
        b.abort(), v(new Error("heartbeat_timeout"));
      }, o);
    });
    try {
      const p = await Promise.race([
        t.getControlPlaneHealth(b.signal),
        _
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
const pf = "torchlink-web-standalone", hf = U({
  authenticated: pt(!0),
  csrfToken: c().min(1),
  user: pd
});
var Xt;
class vf {
  constructor(e = {}) {
    Or(this, "mode", "http");
    Or(this, "baseUrl");
    Or(this, "fetchImpl");
    Or(this, "timeoutMs");
    zi(this, Xt, null);
    this.baseUrl = (e.baseUrl ?? "/api/v1").replace(/\/$/, ""), this.fetchImpl = e.fetchImpl ?? globalThis.fetch.bind(globalThis), this.timeoutMs = e.timeoutMs ?? 1e4;
  }
  async request(e, r, n = {}) {
    const o = new AbortController(), i = n.signal, d = () => o.abort();
    i && (i.aborted ? o.abort() : i.addEventListener("abort", d, { once: !0 }));
    let l = !1;
    const f = setTimeout(() => {
      l = !0, o.abort();
    }, this.timeoutMs), u = (n.method ?? "GET").toUpperCase(), h = u === "POST" || u === "PATCH" || u === "PUT" || u === "DELETE", b = {
      "X-TorchLink-Client": pf,
      ...n.headers
    };
    h && qa(this, Xt) && !("X-CSRF-Token" in b) && (b["X-CSRF-Token"] = qa(this, Xt)), n.body !== void 0 && !("Content-Type" in b) && (b["Content-Type"] = "application/json");
    let m;
    try {
      m = await this.fetchImpl(`${this.baseUrl}${e}`, {
        ...n,
        signal: o.signal,
        credentials: "include",
        headers: b
      });
    } catch (S) {
      if (l)
        throw new Pt("TIMEOUT", "控制面请求超时，请检查网络连接", void 0, S);
      if (i != null && i.aborted) {
        const E = new Error("Request aborted");
        throw E.name = "AbortError", E;
      }
      throw new Pt("NETWORK_ERROR", "网络连接失败，无法到达控制面服务", void 0, S);
    } finally {
      clearTimeout(f), i && i.removeEventListener("abort", d);
    }
    if (!m.ok) {
      const S = m.headers.get("content-type") ?? "";
      let E = "";
      try {
        E = await m.text();
      } catch {
        E = "";
      }
      let P = !1, M, j, C;
      if (E.trim())
        try {
          const D = JSON.parse(E);
          if (D && typeof D == "object" && !Array.isArray(D)) {
            P = !0;
            const W = D;
            typeof W.message == "string" && W.message.trim() && (M = W.message.trim()), typeof W.code == "string" && W.code.trim() && (j = W.code.trim()), typeof W.reason == "string" && W.reason.trim() && (C = W.reason.trim());
          }
        } catch {
        }
      const T = !P && (/text\/html|application\/xhtml/i.test(S) || /<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]/i.test(E)), R = {
        path: e,
        method: u,
        contentType: S || void 0,
        isStructuredJson: P,
        isGatewayBlock: !P,
        isHtmlResponse: T,
        serverCode: j,
        reason: C
      };
      throw m.status === 401 ? (Wr(this, Xt, null), new Pt(
        "401_UNAUTHENTICATED",
        M || "登录状态已失效，请重新登录",
        401,
        R
      )) : m.status === 403 ? new Pt(
        "403_FORBIDDEN",
        M || (T || !P ? cd : "当前账号无此操作权限"),
        403,
        R
      ) : new Pt(
        "HTTP_ERROR",
        M || `请求失败 (${m.status})`,
        m.status,
        R
      );
    }
    const _ = m.headers.get("x-csrf-token");
    if (_ && _.trim() && Wr(this, Xt, _.trim()), m.status === 204 || r === null)
      return;
    let p;
    try {
      p = await m.json();
    } catch (S) {
      throw new Pt("SCHEMA_MISMATCH", "服务端返回非合法 JSON 响应", m.status, S);
    }
    e === "/session/me" && p && typeof p == "object" && "csrfToken" in p && typeof p.csrfToken == "string" && p.csrfToken.trim() && Wr(this, Xt, p.csrfToken.trim());
    const v = r.safeParse(p);
    if (!v.success)
      throw new Pt(
        "SCHEMA_MISMATCH",
        "服务端返回数据结构与客户端安全契约不匹配",
        m.status,
        v.error.issues
      );
    return v.data;
  }
  // 0. POST /api/v1/auth/login & POST /api/v1/auth/logout (独立版会话认证控制器)
  async login(e) {
    Wr(this, Xt, null);
    const r = await this.request("/auth/login", hf, {
      method: "POST",
      body: JSON.stringify({
        username: e.username,
        password: e.password
      })
    });
    return Wr(this, Xt, r.csrfToken), r.user;
  }
  async logout() {
    try {
      await this.request("/auth/logout", null, {
        method: "POST"
      });
    } finally {
      Wr(this, Xt, null);
    }
  }
  // 1. GET /api/v1/session/me
  getSessionMe() {
    return this.request("/session/me", pd);
  }
  // 2. GET /api/v1/health/control-plane
  getControlPlaneHealth(e) {
    return this.request("/health/control-plane", Cu, { signal: e });
  }
  // 3. GET /api/v1/mailboxes/{id}/sync-health
  getMailboxSyncHealth(e) {
    return this.request(
      `/mailboxes/${encodeURIComponent(e)}/sync-health`,
      bu
    );
  }
  // 4. GET/PATCH /api/v1/mail/threads + GET /api/v1/mail/threads/{id} + drafts
  listMailThreads(e, r) {
    var i;
    const n = new URLSearchParams();
    e != null && e.folder && n.set("folder", e.folder), e != null && e.search && n.set("search", e.search), e != null && e.contactEmail && n.set("contactEmail", e.contactEmail), (i = e == null ? void 0 : e.confirmedEmailsOnly) != null && i.length && n.set("confirmedEmailsOnly", e.confirmedEmailsOnly.join(","));
    const o = n.toString();
    return this.request(`/mail/threads${o ? `?${o}` : ""}`, ve(un), {
      signal: r == null ? void 0 : r.signal
    });
  }
  getMailThread(e) {
    return this.request(`/mail/threads/${encodeURIComponent(e)}`, un.nullable());
  }
  updateMailThreads(e, r) {
    return this.request("/mail/threads", ve(un), {
      method: "PATCH",
      body: JSON.stringify({ threadIds: e, patch: r })
    });
  }
  listDrafts(e) {
    return this.request("/mail/drafts", ve(Ki), { signal: e == null ? void 0 : e.signal });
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
    return this.request("/mail/drafts", Ki, {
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
    return this.request(`/mail/threads/${encodeURIComponent(e)}/takeover`, un, {
      method: "POST",
      body: JSON.stringify({ reason: r })
    });
  }
  // 6. POST /api/v1/mail/actions/pre-send-check & POST /api/v1/mail/actions/{action_id}/send
  preSendCheck(e) {
    return this.request("/mail/actions/pre-send-check", Pu, {
      method: "POST",
      body: JSON.stringify(e)
    });
  }
  sendMailAction(e, r) {
    const n = Ru.parse(r);
    return this.request(
      `/mail/actions/${encodeURIComponent(e)}/send`,
      Iu,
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
      Ou,
      {
        method: "POST",
        body: JSON.stringify(r)
      }
    );
  }
  // 8. GET /api/v1/calendar/week
  getCalendarWeek(e) {
    const r = e ? `?weekStart=${encodeURIComponent(e)}` : "";
    return this.request(`/calendar/week${r}`, Qi);
  }
  setPrivateCalendarAuth(e) {
    return this.request("/calendar/private-auth", Qi, {
      method: "POST",
      body: JSON.stringify({ state: e })
    });
  }
  // 9. POST /api/v1/calendar/proposals/validate-and-send & GET /api/v1/calendar/external-preview?contact_id=
  async validateAndSendCalendarProposal(e) {
    const r = xo(e.attendeeEmail);
    if (!r.valid)
      throw new Error(r.error);
    return this.request("/calendar/proposals/validate-and-send", ju, {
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
      Lu
    );
  }
  // 10. GET/POST /api/v1/contacts & identifiers
  listContacts(e) {
    const r = new URLSearchParams();
    e != null && e.group && r.set("group", e.group), e != null && e.search && r.set("search", e.search);
    const n = r.toString();
    return this.request(`/contacts${n ? `?${n}` : ""}`, ve(Ga));
  }
  addContactIdentifier(e, r) {
    return this.request(
      `/contacts/${encodeURIComponent(e)}/identifiers`,
      Ga,
      {
        method: "POST",
        body: JSON.stringify(r)
      }
    );
  }
  reviewContactIdentifier(e, r, n) {
    return this.request(
      `/contacts/${encodeURIComponent(e)}/identifiers/${encodeURIComponent(r)}/review`,
      Ga,
      {
        method: "POST",
        body: JSON.stringify({ decision: n })
      }
    );
  }
  // 11. GET/POST /api/v1/bots / public-card-preview / stop-and-handover / revocations
  listBots(e, r) {
    const n = new URLSearchParams(), o = es(e == null ? void 0 : e.externalBotId);
    o && n.set("externalBotId", o);
    const i = n.toString();
    return this.request(`/bots${i ? `?${i}` : ""}`, ve(Gr), {
      signal: r == null ? void 0 : r.signal
    });
  }
  listBotIdentities(e) {
    return this.listBots(e);
  }
  createBot(e) {
    const r = es(e.externalBotId);
    if (r && r.length > 128)
      return Promise.reject(new Error("externalBotId 长度最多 128 个字符"));
    const n = {
      ...e,
      externalBotId: r
    };
    return this.request("/bots", Gr, {
      method: "POST",
      body: JSON.stringify(n)
    });
  }
  async approveBot(e) {
    return (await this.approveBotIdentity(e)).bot;
  }
  async approveBotIdentity(e) {
    return this.request(`/bots/${encodeURIComponent(e)}/approve`, ef, {
      method: "POST"
    });
  }
  async bindNationalAic(e, r) {
    var o;
    const n = Nu.safeParse(r);
    if (!n.success)
      throw new Error(((o = n.error.issues[0]) == null ? void 0 : o.message) || "正式身份编码或 ARSP 凭证校验未通过");
    return this.request(
      `/bots/${encodeURIComponent(e)}/national-aic`,
      Gr,
      {
        method: "POST",
        body: JSON.stringify(n.data)
      }
    );
  }
  updateAcpsSandbox(e, r) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/acps-sandbox`,
      Gr,
      {
        method: "POST",
        body: JSON.stringify({ identifier: r })
      }
    );
  }
  getBotPublicCardPreview(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/public-card-preview`,
      Uu
    );
  }
  stopAndHandoverBot(e, r) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/stop-and-handover`,
      yo,
      {
        method: "POST",
        body: JSON.stringify(r)
      }
    );
  }
  acceptHandover(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/handover/accept`,
      yo,
      {
        method: "POST"
      }
    );
  }
  getBotRevocations(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/revocations`,
      ve(xd)
    );
  }
  // 12. V2.1: Enterprise Profile & Public Enterprise Self-Asserted Card
  getEnterpriseProfile() {
    return this.request("/enterprise/profile", ts);
  }
  updateEnterpriseProfile(e) {
    var n;
    const r = qu.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "企业名片配置校验未通过");
    return this.request("/enterprise/profile", ts, {
      method: "PUT",
      body: JSON.stringify(r.data)
    });
  }
  async getPublicEnterpriseCardPreview() {
    const e = await this.getEnterpriseProfile();
    return this.request(
      `/public/enterprise-card/${encodeURIComponent(e.botSubdomain)}`,
      Gu
    );
  }
  // 13. V2.1: Bot Online Application & Business Card
  applyBotIdentity(e) {
    var n;
    const r = Qu.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "Bot 申请参数校验未通过");
    return this.request("/bots/applications", Gr, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  updateBotBusinessCard(e, r) {
    var o;
    const n = Yu.safeParse(r);
    if (!n.success)
      throw new Error(((o = n.error.issues[0]) == null ? void 0 : o.message) || "Bot 电子名片校验未通过");
    return this.request(
      `/bots/${encodeURIComponent(e)}/business-card`,
      Gr,
      {
        method: "PATCH",
        body: JSON.stringify(n.data)
      }
    );
  }
  // 14. V2.1: Mail Templates CRUD
  listMailTemplates() {
    return this.request("/mail/templates", ve(Xa));
  }
  saveMailTemplate(e) {
    var n;
    const r = tf.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "邮件模板参数校验未通过");
    return r.data.id ? this.request(
      `/mail/templates/${encodeURIComponent(r.data.id)}`,
      Xa,
      {
        method: "PUT",
        body: JSON.stringify(r.data)
      }
    ) : this.request("/mail/templates", Xa, {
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
    const r = rf.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "AI 模板生成参数无效");
    return this.request("/ai/generate-mail-template", nf, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  generateBusinessCardsWithAi(e) {
    var n;
    const r = af.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "AI 名片生成参数无效");
    return this.request("/ai/generate-business-cards", sf, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  // 16. V2.2: Standard X.509 / SSL Bot Certificate & Cryptographic Handshake
  issueBotCertificate(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/certificate/issue`,
      kd,
      { method: "POST" }
    );
  }
  handshakeBotCertificate(e, r) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/certificate/handshake`,
      df,
      {
        method: "POST",
        body: JSON.stringify({ challenge: r })
      }
    );
  }
  // 17. V2.2: Internal Bot Forward
  internalForwardToBot(e) {
    var n;
    const r = lf.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "内部转发参数无效");
    return this.request("/mail/actions/internal-forward", cf, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  // 18. V2.2: Human-Leading-Multi-Bot Calendar Delegation
  getCalendarDelegate() {
    return this.request("/calendar/delegate", rs);
  }
  setCalendarDelegate(e) {
    return this.request("/calendar/delegate", rs, {
      method: "PUT",
      body: JSON.stringify({ delegateBotId: e })
    });
  }
  // 19. V2.9: Per-Bot Least-Privilege MCP Gateway Credential Issue/Rotate (manager-only)
  issueBotGatewayToken(e, r) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/gateway-token/issue`,
      ff,
      {
        method: "POST",
        body: JSON.stringify(r ?? {})
      }
    );
  }
}
Xt = new WeakMap();
var Nd = !!(typeof window < "u" && window.document && window.document.createElement), bf = Object.defineProperty, yn = (t, e) => bf(t, "name", { value: e, configurable: !0 });
function qt(t, e, { checkForDefaultPrevented: r = !0 } = {}) {
  return /* @__PURE__ */ yn(function(o) {
    if (t == null || t(o), r === !1 || !o || !o.defaultPrevented)
      return e == null ? void 0 : e(o);
  }, "handleEvent");
}
yn(qt, "composeEventHandlers");
function gf(t) {
  var e;
  if (!Nd)
    throw new Error("Cannot access window outside of the DOM");
  return ((e = t == null ? void 0 : t.ownerDocument) == null ? void 0 : e.defaultView) ?? window;
}
yn(gf, "getOwnerWindow");
function wo(t) {
  if (!Nd)
    throw new Error("Cannot access document outside of the DOM");
  return (t == null ? void 0 : t.ownerDocument) ?? document;
}
yn(wo, "getOwnerDocument");
function _d(t, e = !1) {
  const { activeElement: r } = wo(t);
  if (!(r != null && r.nodeName))
    return null;
  if (Cd(r) && r.contentDocument)
    return _d(r.contentDocument.body, e);
  if (e) {
    const n = r.getAttribute("aria-activedescendant");
    if (n) {
      const o = wo(r).getElementById(n);
      if (o)
        return o;
    }
  }
  return r;
}
yn(_d, "getActiveElement");
function Cd(t) {
  return t.tagName === "IFRAME";
}
yn(Cd, "isFrame");
var xf = Object.defineProperty, Go = (t, e) => xf(t, "name", { value: e, configurable: !0 });
function ko(t, e) {
  if (typeof t == "function")
    return t(e);
  t != null && (t.current = e);
}
Go(ko, "setRef");
function Sd(...t) {
  return (e) => {
    let r = !1;
    const n = t.map((o) => {
      const i = ko(o, e);
      return !r && typeof i == "function" && (r = !0), i;
    });
    if (r)
      return () => {
        for (let o = 0; o < n.length; o++) {
          const i = n[o];
          typeof i == "function" ? i() : ko(t[o], null);
        }
      };
  };
}
Go(Sd, "composeRefs");
function nr(...t) {
  return y.useCallback(Sd(...t), t);
}
Go(nr, "useComposedRefs");
var yf = Object.defineProperty, Wt = (t, e) => yf(t, "name", { value: e, configurable: !0 });
// @__NO_SIDE_EFFECTS__
function wf(t, e) {
  const r = y.createContext(e);
  r.displayName = t + "Context";
  const n = /* @__PURE__ */ Wt((i) => {
    const { children: d, ...l } = i, f = y.useMemo(() => l, Object.values(l));
    return /* @__PURE__ */ a(r.Provider, { value: f, children: d });
  }, "Provider");
  n.displayName = t + "Provider";
  function o(i, d = {}) {
    const { optional: l = !1 } = d, f = y.useContext(r);
    if (f) return f;
    if (e !== void 0) return e;
    if (!l)
      throw new Error(`\`${i}\` must be used within \`${t}\``);
  }
  return Wt(o, "useContext"), [n, o];
}
Wt(wf, "createContext");
// @__NO_SIDE_EFFECTS__
function Ra(t, e = []) {
  let r = [];
  function n(i, d) {
    const l = y.createContext(d);
    l.displayName = i + "Context";
    const f = r.length;
    r = [...r, d];
    const u = /* @__PURE__ */ Wt((b) => {
      var E;
      const { scope: m, children: _, ...p } = b, v = ((E = m == null ? void 0 : m[t]) == null ? void 0 : E[f]) || l, S = y.useMemo(() => p, Object.values(p));
      return /* @__PURE__ */ a(v.Provider, { value: S, children: _ });
    }, "Provider");
    u.displayName = i + "Provider";
    function h(b, m, _ = {}) {
      var E;
      const { optional: p = !1 } = _, v = ((E = m == null ? void 0 : m[t]) == null ? void 0 : E[f]) || l, S = y.useContext(v);
      if (S) return S;
      if (d !== void 0) return d;
      if (!p)
        throw new Error(`\`${b}\` must be used within \`${i}\``);
    }
    return Wt(h, "useContext"), [u, h];
  }
  Wt(n, "createContext");
  const o = /* @__PURE__ */ Wt(() => {
    const i = r.map((d) => y.createContext(d));
    return /* @__PURE__ */ Wt(function(l) {
      const f = (l == null ? void 0 : l[t]) || i;
      return y.useMemo(
        () => ({ [`__scope${t}`]: { ...l, [t]: f } }),
        [l, f]
      );
    }, "useScope");
  }, "createScope");
  return o.scopeName = t, [n, Ed(o, ...e)];
}
Wt(Ra, "createContextScope");
function Ed(...t) {
  const e = t[0];
  if (t.length === 1) return e;
  const r = /* @__PURE__ */ Wt(() => {
    const n = t.map((o) => ({
      useScope: o(),
      scopeName: o.scopeName
    }));
    return /* @__PURE__ */ Wt(function(i) {
      const d = n.reduce((l, { useScope: f, scopeName: u }) => {
        const b = f(i)[`__scope${u}`];
        return { ...l, ...b };
      }, {});
      return y.useMemo(() => ({ [`__scope${e.scopeName}`]: d }), [d]);
    }, "useComposedScopes");
  }, "createScope");
  return r.scopeName = e.scopeName, r;
}
Wt(Ed, "composeContextScopes");
var Mt = globalThis != null && globalThis.document ? y.useLayoutEffect : () => {
}, kf = Object.defineProperty, Nf = (t, e) => kf(t, "name", { value: e, configurable: !0 }), _f = y[" useId ".trim().toString()] || (() => {
}), Cf = 0;
function mn(t) {
  const [e, r] = y.useState(_f());
  return Mt(() => {
    t || r((n) => n ?? String(Cf++));
  }, [t]), t || (e ? `radix-${e}` : "");
}
Nf(mn, "useId");
var Sf = Object.defineProperty, Ef = (t, e) => Sf(t, "name", { value: e, configurable: !0 }), os = y[" useEffectEvent ".trim().toString()], is = y[" useInsertionEffect ".trim().toString()];
function Td(t) {
  if (typeof os == "function")
    return os(t);
  const e = y.useRef(() => {
    throw new Error("Cannot call an event handler while rendering.");
  });
  return typeof is == "function" ? is(() => {
    e.current = t;
  }) : Mt(() => {
    e.current = t;
  }), y.useMemo(() => ((...r) => {
    var n;
    return (n = e.current) == null ? void 0 : n.call(e, ...r);
  }), []);
}
Ef(Td, "useEffectEvent");
var Tf = Object.defineProperty, Vn = (t, e) => Tf(t, "name", { value: e, configurable: !0 }), Af = y[" useInsertionEffect ".trim().toString()] || Mt;
function Xo({
  prop: t,
  defaultProp: e,
  onChange: r = /* @__PURE__ */ Vn(() => {
  }, "onChange"),
  caller: n
}) {
  const [o, i, d] = Ad({
    defaultProp: e,
    onChange: r
  }), l = t !== void 0, f = l ? t : o, u = y.useCallback(
    (h) => {
      var b;
      if (l) {
        const m = Pd(h) ? h(t) : h;
        m !== t && ((b = d.current) == null || b.call(d, m));
      } else
        i(h);
    },
    [l, t, i, d]
  );
  return [f, u];
}
Vn(Xo, "useControllableState");
function Ad({
  defaultProp: t,
  onChange: e
}) {
  const [r, n] = y.useState(t), o = y.useRef(r), i = y.useRef(e);
  return Af(() => {
    i.current = e;
  }, [e]), y.useEffect(() => {
    var d;
    o.current !== r && ((d = i.current) == null || d.call(i, r), o.current = r);
  }, [r, o]), [r, n, i];
}
Vn(Ad, "useUncontrolledState");
function Pd(t) {
  return typeof t == "function";
}
Vn(Pd, "isFunction");
var ss = Symbol("RADIX:SYNC_STATE");
function Pf(t, e, r, n) {
  const { prop: o, defaultProp: i, onChange: d, caller: l } = e, f = o !== void 0, u = Td(d), h = [{ ...r, state: i }];
  n && h.push(n);
  const [b, m] = y.useReducer(
    (S, E) => {
      if (E.type === ss)
        return { ...S, state: E.state };
      const P = t(S, E);
      return f && !Object.is(P.state, S.state) && u(P.state), P;
    },
    ...h
  ), _ = b.state, p = y.useRef(_);
  y.useEffect(() => {
    p.current !== _ && (p.current = _, f || u(_));
  }, [_, p, f]);
  const v = y.useMemo(() => o !== void 0 ? { ...b, state: o } : b, [b, o]);
  return y.useEffect(() => {
    f && !Object.is(o, b.state) && m({ type: ss, state: o });
  }, [o, b.state, f]), [v, m];
}
Vn(Pf, "useControllableStateReducer");
var Rf = Object.defineProperty, Rd = (t, e) => Rf(t, "name", { value: e, configurable: !0 });
function If(t) {
  return !(!t || {}.toString.call(t) !== "[object Function]");
}
Rd(If, "isFunction");
function Id(t) {
  return typeof t == "object" && t !== null && "then" in t;
}
Rd(Id, "isPromiseLike");
var Of = Object.defineProperty, Od = (t, e) => Of(t, "name", { value: e, configurable: !0 }), ds = y[" use ".trim().toString()], $f = Symbol.for("react.lazy");
function Yo(t) {
  return t != null && typeof t == "object" && "$$typeof" in t && t.$$typeof === $f && "_payload" in t && Id(t._payload);
}
Od(Yo, "isLazyComponent");
function $d(t) {
  let e = t;
  for (; Yo(e) && typeof ds == "function"; )
    e = ds(e._payload);
  return e;
}
Od($d, "useUnwrappedLazy");
var Mf = Object.defineProperty, pr = (t, e) => Mf(t, "name", { value: e, configurable: !0 }), ls = y[" use ".trim().toString()];
// @__NO_SIDE_EFFECTS__
function Ia(t) {
  const e = y.forwardRef((r, n) => {
    let { children: o, ...i } = r, d = null, l = !1;
    const f = [];
    o = $d(o), y.Children.forEach(o, (m) => {
      var _;
      if (Dd(m)) {
        l = !0;
        const p = m;
        let v = "child" in p.props ? p.props.child : p.props.children;
        for (; Yo(v) && typeof ls == "function"; )
          v = ls(v._payload);
        d = jf(p, v), f.push((_ = d == null ? void 0 : d.props) == null ? void 0 : _.children);
      } else
        f.push(m);
    }), d ? d = y.cloneElement(d, void 0, f) : (
      // A `Slottable` was found but it didn't resolve to a single element (e.g.
      // it wrapped multiple elements, text, or a render-prop `child` that
      // wasn't an element). Don't fall back to treating the `Slottable` wrapper
      // itself as the slot target — throw a descriptive error below instead.
      !l && y.Children.count(o) === 1 && y.isValidElement(o) && (d = o)
    );
    const u = d ? jd(d) : void 0, h = nr(n, u);
    if (!d) {
      if (o || o === 0)
        throw new Error(
          l ? Lf(t) : Df(t)
        );
      return o;
    }
    const b = Bd(i, d.props ?? {});
    return d.type !== y.Fragment && (b.ref = n ? h : u), y.cloneElement(d, b);
  });
  return e.displayName = `${t}.Slot`, e;
}
pr(Ia, "createSlot");
var Md = Symbol.for("radix.slottable");
// @__NO_SIDE_EFFECTS__
function Bf(t) {
  const e = /* @__PURE__ */ pr((r) => "child" in r ? r.children(r.child) : r.children, "Slottable");
  return e.displayName = `${t}.Slottable`, e.__radixId = Md, e;
}
pr(Bf, "createSlottable");
var jf = /* @__PURE__ */ pr((t, e) => "child" in t.props ? y.isValidElement(e) ? y.cloneElement(e, void 0, t.props.children(e.props.children)) : null : y.isValidElement(e) ? e : null, "getSlottableElementFromSlottable");
function Bd(t, e) {
  const r = { ...e };
  for (const n in e) {
    const o = t[n], i = e[n];
    /^on[A-Z]/.test(n) ? o && i ? r[n] = (...l) => {
      const f = i(...l);
      return o(...l), f;
    } : o && (r[n] = o) : n === "style" ? r[n] = { ...o, ...i } : n === "className" ? r[n] = [o, i].filter(Boolean).join(" ") : n === "aria-describedby" && (r[n] = Ld(i, o));
  }
  return { ...t, ...r };
}
pr(Bd, "mergeProps");
function jd(t) {
  var n, o;
  let e = (n = Object.getOwnPropertyDescriptor(t.props, "ref")) == null ? void 0 : n.get, r = e && "isReactWarning" in e && e.isReactWarning;
  return r ? t.ref : (e = (o = Object.getOwnPropertyDescriptor(t, "ref")) == null ? void 0 : o.get, r = e && "isReactWarning" in e && e.isReactWarning, r ? t.props.ref : t.props.ref || t.ref);
}
pr(jd, "getElementRef");
function Dd(t) {
  return y.isValidElement(t) && typeof t.type == "function" && "__radixId" in t.type && t.type.__radixId === Md;
}
pr(Dd, "isSlottable");
function Ld(...t) {
  const e = /* @__PURE__ */ new Set();
  for (const r of t)
    if (typeof r == "string")
      for (const n of String(r).trim().split(/\s+/))
        n && e.add(n);
  return e.size > 0 ? Array.from(e).join(" ") : void 0;
}
pr(Ld, "concatAriaDescribedby");
var Df = /* @__PURE__ */ pr((t) => `${t} failed to slot onto its children. Expected a single React element child or \`Slottable\`.`, "createSlotError"), Lf = /* @__PURE__ */ pr((t) => `${t} failed to slot onto its \`Slottable\`. Expected \`Slottable\` to receive a single React element child.`, "createSlottableError"), zf = Object.defineProperty, Ff = (t, e) => zf(t, "name", { value: e, configurable: !0 }), Uf = [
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
], hr = Uf.reduce((t, e) => {
  const r = /* @__PURE__ */ Ia(`Primitive.${e}`), n = y.forwardRef((o, i) => {
    const { asChild: d, ...l } = o, f = d ? r : e;
    return typeof window < "u" && (window[Symbol.for("radix-ui")] = !0), /* @__PURE__ */ a(f, { ...l, ref: i });
  });
  return n.displayName = `Primitive.${e}`, { ...t, [e]: n };
}, {});
function zd(t, e) {
  t && Ho.flushSync(() => t.dispatchEvent(e));
}
Ff(zd, "dispatchDiscreteCustomEvent");
var Vf = Object.defineProperty, Hf = (t, e) => Vf(t, "name", { value: e, configurable: !0 }), cs = y[" useInsertionEffect ".trim().toString()];
function en(t) {
  const e = y.useRef(t);
  return typeof cs == "function" ? cs(() => {
    e.current = t;
  }) : Mt(() => {
    e.current = t;
  }), y.useMemo(() => ((...r) => {
    var n;
    return (n = e.current) == null ? void 0 : n.call(e, ...r);
  }), []);
}
Hf(en, "useCallbackRef");
var Wf = Object.defineProperty, xt = (t, e) => Wf(t, "name", { value: e, configurable: !0 }), No = "dismissableLayer.update", qf = "dismissableLayer.pointerDownOutside", Zf = "dismissableLayer.focusOutside", us, Fd = y.createContext({
  layers: /* @__PURE__ */ new Set(),
  layersWithOutsidePointerEventsDisabled: /* @__PURE__ */ new Set(),
  branches: /* @__PURE__ */ new Set(),
  // Outside elements that belong to a layer's own dismiss affordance (eg, a
  // dialog overlay). Pressing them should dismiss the layer regardless of
  // whether or not they stop propagation.
  //
  // See https://github.com/radix-ui/primitives/issues/3346
  dismissableSurfaces: /* @__PURE__ */ new Set()
}), Ud = /* @__PURE__ */ y.forwardRef(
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
    } = e, b = y.useContext(Fd), [m, _] = y.useState(null), p = (m == null ? void 0 : m.ownerDocument) ?? (globalThis == null ? void 0 : globalThis.document), [, v] = y.useState({}), S = nr(r, _), E = Array.from(b.layers), [P] = [
      ...b.layersWithOutsidePointerEventsDisabled
    ].slice(-1), M = P ? E.indexOf(P) : -1, j = m ? E.indexOf(m) : -1, C = b.layersWithOutsidePointerEventsDisabled.size > 0 || n, T = j >= M, R = y.useRef(!1), D = Hd(
      (B) => {
        d == null || d(B), f == null || f(B), B.defaultPrevented || u == null || u();
      },
      {
        ownerDocument: p,
        deferPointerDownOutside: o,
        isDeferredPointerDownOutsideRef: R,
        dismissableSurfaces: b.dismissableSurfaces,
        shouldHandlePointerDownOutside: y.useCallback(
          (B) => {
            if (!(B instanceof Node))
              return !1;
            const fe = [...b.branches].some(
              (q) => q.contains(B)
            );
            return T && !fe;
          },
          [b.branches, T]
        )
      }
    ), W = Wd((B) => {
      if (o && R.current)
        return;
      const fe = B.target;
      [...b.branches].some((z) => z.contains(fe)) || (l == null || l(B), f == null || f(B), B.defaultPrevented || u == null || u());
    }, p), X = m ? j === E.length - 1 : !1, xe = en((B) => {
      B.key === "Escape" && (B.isComposing || B.keyCode === 229 || (i == null || i(B), !B.defaultPrevented && u && (B.preventDefault(), u())));
    });
    return y.useEffect(() => {
      if (X)
        return p.addEventListener("keydown", xe, { capture: !0 }), () => p.removeEventListener("keydown", xe, { capture: !0 });
    }, [p, X, xe]), y.useEffect(() => {
      if (m)
        return n && (b.layersWithOutsidePointerEventsDisabled.size === 0 && (us = p.body.style.pointerEvents, p.body.style.pointerEvents = "none"), b.layersWithOutsidePointerEventsDisabled.add(m)), b.layers.add(m), _o(), () => {
          n && (b.layersWithOutsidePointerEventsDisabled.delete(m), b.layersWithOutsidePointerEventsDisabled.size === 0 && (p.body.style.pointerEvents = us));
        };
    }, [m, p, n, b]), y.useEffect(() => () => {
      m && (b.layers.delete(m), b.layersWithOutsidePointerEventsDisabled.delete(m), _o());
    }, [m, b]), y.useEffect(() => {
      const B = /* @__PURE__ */ xt(() => v({}), "handleUpdate");
      return document.addEventListener(No, B), () => document.removeEventListener(No, B);
    }, []), /* @__PURE__ */ a(
      hr.div,
      {
        ...h,
        ref: S,
        style: {
          pointerEvents: C ? T ? "auto" : "none" : void 0,
          ...e.style
        },
        onFocusCapture: qt(e.onFocusCapture, W.onFocusCapture),
        onBlurCapture: qt(e.onBlurCapture, W.onBlurCapture),
        onPointerDownCapture: qt(
          e.onPointerDownCapture,
          D.onPointerDownCapture
        )
      }
    );
  }, "DismissableLayer")
), fs = /* @__PURE__ */ xt(() => {
}, "NOOP_CLICK_LISTENER_FOR_IOS_SAFARI_TAPS");
function Vd() {
  const t = y.useContext(Fd), [e, r] = y.useState(null);
  return y.useEffect(() => {
    if (e)
      return t.dismissableSurfaces.add(e), e.addEventListener("click", fs), () => {
        t.dismissableSurfaces.delete(e), e.removeEventListener("click", fs);
      };
  }, [e, t.dismissableSurfaces]), r;
}
xt(Vd, "useDismissableLayerSurface");
var Gf = /* @__PURE__ */ xt(() => !0, "IS_TRUE");
function Hd(t, e) {
  const {
    ownerDocument: r = globalThis == null ? void 0 : globalThis.document,
    deferPointerDownOutside: n = !1,
    isDeferredPointerDownOutsideRef: o,
    dismissableSurfaces: i,
    shouldHandlePointerDownOutside: d = Gf
  } = e, l = en(t), f = y.useRef(!1), u = y.useRef(!1), h = y.useRef(/* @__PURE__ */ new Map()), b = y.useRef((m) => {
  });
  return y.useEffect(() => {
    let m = !0;
    const _ = /* @__PURE__ */ new Set();
    function p() {
      u.current = !1, o.current = !1, h.current.clear();
    }
    xt(p, "resetOutsideInteraction");
    function v() {
      return Array.from(h.current.values()).some(Boolean);
    }
    xt(v, "isOutsideInteractionIntercepted");
    function S(C) {
      if (!u.current)
        return;
      const T = C.target;
      if (T instanceof Node && [...i].some((D) => D.contains(T)) || h.current.set(C.type, !0), C.type === "click") {
        const D = window.setTimeout(() => {
          _.delete(D), u.current && b.current(C);
        }, 0);
        _.add(D);
      }
    }
    xt(S, "handleInteractionCapture");
    function E(C) {
      u.current && h.current.set(C.type, !1);
    }
    xt(E, "handleInteractionBubble");
    const P = /* @__PURE__ */ xt((C) => {
      if (C.target && !f.current) {
        let T = function() {
          r.removeEventListener("click", b.current);
          const D = v();
          p(), D || Ko(
            qf,
            l,
            R,
            { discrete: !0 }
          );
        };
        if (xt(T, "handleAndDispatchPointerDownOutsideEvent"), !d(C.target)) {
          r.removeEventListener("click", b.current), p(), f.current = !1;
          return;
        }
        const R = { originalEvent: C };
        u.current = !0, o.current = n && C.button === 0, h.current.clear(), !n || C.button !== 0 ? T() : (r.removeEventListener("click", b.current), b.current = (D) => {
          if (D.isTrusted) {
            T();
            return;
          }
          queueMicrotask(() => {
            m && u.current && T();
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
    for (const C of M)
      r.addEventListener(C, S, !0), r.addEventListener(C, E);
    const j = window.setTimeout(() => {
      _.delete(j), r.addEventListener("pointerdown", P);
    }, 0);
    return _.add(j), () => {
      m = !1, p();
      for (const C of _)
        window.clearTimeout(C);
      r.removeEventListener("pointerdown", P), r.removeEventListener("click", b.current);
      for (const C of M)
        r.removeEventListener(C, S, !0), r.removeEventListener(C, E);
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
xt(Hd, "usePointerDownOutside");
function Wd(t, e = globalThis == null ? void 0 : globalThis.document) {
  const r = en(t), n = y.useRef(!1);
  return y.useEffect(() => {
    const o = /* @__PURE__ */ xt((i) => {
      i.target && !n.current && Ko(Zf, r, { originalEvent: i }, {
        discrete: !1
      });
    }, "handleFocus");
    return e.addEventListener("focusin", o), () => e.removeEventListener("focusin", o);
  }, [e, r]), {
    onFocusCapture: /* @__PURE__ */ xt(() => n.current = !0, "onFocusCapture"),
    onBlurCapture: /* @__PURE__ */ xt(() => n.current = !1, "onBlurCapture")
  };
}
xt(Wd, "useFocusOutside");
function _o() {
  const t = new CustomEvent(No);
  document.dispatchEvent(t);
}
xt(_o, "dispatchUpdate");
function Ko(t, e, r, { discrete: n }) {
  const o = r.originalEvent.target, i = new CustomEvent(t, { bubbles: !1, cancelable: !0, detail: r });
  e && o.addEventListener(t, e, { once: !0 }), n ? zd(o, i) : o.dispatchEvent(i);
}
xt(Ko, "handleAndDispatchCustomEvent");
var Xf = Object.defineProperty, gt = (t, e) => Xf(t, "name", { value: e, configurable: !0 }), Ya = "focusScope.autoFocusOnMount", Ka = "focusScope.autoFocusOnUnmount", ms = { bubbles: !1, cancelable: !0 }, qd = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ gt(function(e, r) {
    const {
      loop: n = !1,
      trapped: o = !1,
      branches: i,
      onMountAutoFocus: d,
      onUnmountAutoFocus: l,
      ...f
    } = e, [u, h] = y.useState(null), b = en(d), m = en(l), _ = y.useRef(null), p = nr(r, h), v = y.useRef(i);
    y.useEffect(() => {
      v.current = i;
    });
    const S = y.useCallback(
      (M) => {
        if (!M)
          return !1;
        if (u != null && u.contains(M))
          return !0;
        const j = v.current;
        return j ? j.some((C) => C.contains(M)) : !1;
      },
      [u]
    ), E = y.useRef({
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
      function M(R) {
        if (E.paused || !u)
          return;
        const D = R.target;
        S(D) ? _.current = D : gr(_.current, { select: !0 });
      }
      gt(M, "handleFocusIn");
      function j(R) {
        if (E.paused || !u)
          return;
        const D = R.relatedTarget;
        D !== null && (S(D) || gr(_.current, { select: !0 }));
      }
      gt(j, "handleFocusOut");
      function C(R) {
        if (document.activeElement === document.body && !S(_.current)) {
          for (const W of R)
            if (W.removedNodes.length > 0) {
              gr(u);
              return;
            }
        }
      }
      gt(C, "handleMutations"), document.addEventListener("focusin", M), document.addEventListener("focusout", j);
      const T = new MutationObserver(C);
      return u && T.observe(u, { childList: !0, subtree: !0 }), () => {
        document.removeEventListener("focusin", M), document.removeEventListener("focusout", j), T.disconnect();
      };
    }, [o, u, E.paused, S]), y.useEffect(() => {
      if (u) {
        ps.add(E);
        const M = document.activeElement;
        if (!u.contains(M)) {
          const C = new CustomEvent(Ya, ms);
          u.addEventListener(Ya, b), u.dispatchEvent(C), C.defaultPrevented || (Xd(el(ei(u)), { select: !0 }), document.activeElement === M && gr(u));
        }
        return () => {
          u.removeEventListener(Ya, b);
          const C = u.ownerDocument, T = CustomEvent;
          setTimeout(() => {
            const R = new T(Ka, ms);
            u.addEventListener(Ka, m), u.dispatchEvent(R), R.defaultPrevented || gr(M ?? C.body, { select: !0 }), u.removeEventListener(Ka, m), ps.remove(E);
          }, 0);
        };
      }
    }, [u, b, m, E]);
    const P = y.useCallback(
      (M) => {
        if (!n && !o || E.paused || M.nativeEvent.isComposing || M.keyCode === 229)
          return;
        const j = M.key === "Tab" && !M.altKey && !M.ctrlKey && !M.metaKey, C = document.activeElement;
        if (j && C) {
          const T = M.currentTarget, [R, D] = Yd(T);
          R && D ? !M.shiftKey && C === D ? (M.preventDefault(), n && gr(R, { select: !0 })) : M.shiftKey && C === R && (M.preventDefault(), n && gr(D, { select: !0 })) : C === T && M.preventDefault();
        }
      },
      [n, o, E.paused]
    );
    return /* @__PURE__ */ a(hr.div, { tabIndex: -1, ...f, ref: p, onKeyDown: P });
  }, "FocusScope")
), Zd = y.createContext(null);
function Jo({ registry: t, children: e }) {
  return t ? /* @__PURE__ */ a(Zd.Provider, { value: t, children: e }) : e;
}
gt(Jo, "FocusScopeBranchProvider");
function Qo() {
  const [t, e] = y.useState([]), r = y.useMemo(
    () => ({
      add: /* @__PURE__ */ gt((n) => e((o) => o.includes(n) ? o : [...o, n]), "add"),
      remove: /* @__PURE__ */ gt((n) => e((o) => o.filter((i) => i !== n)), "remove")
    }),
    []
  );
  return { nodes: t, registry: r };
}
gt(Qo, "useFocusScopeBranchRegistry");
function Gd(t) {
  const e = y.useContext(Zd);
  y.useEffect(() => {
    if (!(!t || !e))
      return e.add(t), () => e.remove(t);
  }, [t, e]);
}
gt(Gd, "useFocusScopeBranch");
function Xd(t, { select: e = !1 } = {}) {
  const r = document.activeElement;
  for (const n of t)
    if (gr(n, { select: e }), document.activeElement !== r) return;
}
gt(Xd, "focusFirst");
function Yd(t) {
  const e = ei(t), r = Co(e, t), n = Co(e.reverse(), t);
  return [r, n];
}
gt(Yd, "getTabbableEdges");
function ei(t) {
  const e = [], n = t.ownerDocument.createTreeWalker(t, NodeFilter.SHOW_ELEMENT, {
    acceptNode: /* @__PURE__ */ gt((o) => {
      const i = o.tagName === "INPUT" && o.type === "hidden";
      return o.disabled || o.hidden || i ? NodeFilter.FILTER_SKIP : o.tabIndex >= 0 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    }, "acceptNode")
  });
  for (; n.nextNode(); )
    e.push(n.currentNode);
  return e;
}
gt(ei, "getTabbableCandidates");
function Co(t, e) {
  const r = typeof e.checkVisibility == "function" && e.checkVisibility({ checkVisibilityCSS: !0 });
  for (const n of t)
    if (!(r ? !n.checkVisibility({ checkVisibilityCSS: !0 }) : Kd(n, { upTo: e })))
      return n;
}
gt(Co, "findVisible");
function Kd(t, { upTo: e }) {
  if (getComputedStyle(t).visibility === "hidden") return !0;
  for (; t; ) {
    if (e !== void 0 && t === e) return !1;
    if (getComputedStyle(t).display === "none") return !0;
    t = t.parentElement;
  }
  return !1;
}
gt(Kd, "isHidden");
function Jd(t) {
  return t.tagName === "INPUT" && typeof t.select == "function";
}
gt(Jd, "isSelectableInput");
function gr(t, { select: e = !1 } = {}) {
  if (t && t.focus) {
    const n = (t.ownerDocument ?? document).activeElement;
    t.focus({ preventScroll: !0 }), t !== n && Jd(t) && e && t.select();
  }
}
gt(gr, "focus");
var ps = Qd();
function Qd() {
  let t = [];
  return {
    add(e) {
      const r = t[0];
      e !== r && (r == null || r.pause()), t = So(t, e), t.unshift(e);
    },
    remove(e) {
      var r;
      t = So(t, e), (r = t[0]) == null || r.resume();
    }
  };
}
gt(Qd, "createFocusScopesStack");
function So(t, e) {
  const r = [...t], n = r.indexOf(e);
  return n !== -1 && r.splice(n, 1), r;
}
gt(So, "arrayRemove");
function el(t) {
  return t.filter((e) => e.tagName !== "A");
}
gt(el, "removeLinks");
var Yf = Object.defineProperty, Kf = (t, e) => Yf(t, "name", { value: e, configurable: !0 }), tl = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ Kf(function(e, r) {
    var f;
    const { container: n, ...o } = e, [i, d] = y.useState(!1);
    Mt(() => d(!0), []);
    const l = n || i && ((f = globalThis == null ? void 0 : globalThis.document) == null ? void 0 : f.body);
    return l ? Ho.createPortal(/* @__PURE__ */ a(hr.div, { ...o, ref: r }), l) : null;
  }, "Portal")
), Jf = Object.defineProperty, Cr = (t, e) => Jf(t, "name", { value: e, configurable: !0 });
function rl(t, e) {
  return y.useReducer((r, n) => e[r][n] ?? r, t);
}
Cr(rl, "useStateMachine");
var Hn = /* @__PURE__ */ Cr((t) => {
  const { present: e, children: r } = t, n = nl(e), o = typeof r == "function" ? r({ present: n.isPresent }) : y.Children.only(r), i = al(n.ref, ol(o));
  return typeof r == "function" || n.isPresent ? y.cloneElement(o, { ref: i }) : null;
}, "Presence");
function nl(t) {
  const [e, r] = y.useState(), n = y.useRef(null), o = y.useRef(t), i = y.useRef("none"), d = y.useRef(void 0), l = t ? "mounted" : "unmounted", [f, u] = rl(l, {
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
    f === "mounted" ? (i.current = d.current ?? cn(n.current), d.current = void 0) : i.current = "none";
  }, [f]), Mt(() => {
    const h = n.current, b = o.current;
    if (b !== t) {
      const _ = i.current, p = cn(h);
      t ? (d.current = p, u("MOUNT")) : p === "none" || (h == null ? void 0 : h.display) === "none" ? u("UNMOUNT") : u(b && _ !== p ? "ANIMATION_OUT" : "UNMOUNT"), o.current = t;
    }
  }, [t, u]), Mt(() => {
    if (e) {
      let h;
      const b = e.ownerDocument.defaultView ?? window, m = /* @__PURE__ */ Cr((p) => {
        const S = cn(n.current).includes(CSS.escape(p.animationName));
        if (p.target === e && S && (u("ANIMATION_END"), !o.current)) {
          const E = e.style.animationFillMode;
          e.style.animationFillMode = "forwards", h = b.setTimeout(() => {
            e.style.animationFillMode === "forwards" && (e.style.animationFillMode = E);
          });
        }
      }, "handleAnimationEnd"), _ = /* @__PURE__ */ Cr((p) => {
        p.target === e && (i.current = cn(n.current));
      }, "handleAnimationStart");
      return e.addEventListener("animationstart", _), e.addEventListener("animationcancel", m), e.addEventListener("animationend", m), () => {
        b.clearTimeout(h), e.removeEventListener("animationstart", _), e.removeEventListener("animationcancel", m), e.removeEventListener("animationend", m);
      };
    } else
      u("ANIMATION_END");
  }, [e, u]), {
    isPresent: ["mounted", "unmountSuspended"].includes(f),
    ref: y.useCallback((h) => {
      if (h) {
        const b = getComputedStyle(h);
        n.current = b, d.current = cn(b);
      } else
        n.current = null;
      r(h);
    }, [])
  };
}
Cr(nl, "usePresence");
function Eo(t, e) {
  if (typeof t == "function")
    return t(e);
  t != null && (t.current = e);
}
Cr(Eo, "setRef");
function al(...t) {
  const e = y.useRef(t);
  return e.current = t, y.useCallback((r) => {
    const n = e.current;
    let o = !1;
    const i = n.map((d) => {
      const l = Eo(d, r);
      return !o && typeof l == "function" && (o = !0), l;
    });
    if (o)
      return () => {
        for (let d = 0; d < i.length; d++) {
          const l = i[d];
          typeof l == "function" ? l() : Eo(n[d], null);
        }
      };
  }, []);
}
Cr(al, "useStableComposedRefs");
function cn(t) {
  return (t == null ? void 0 : t.animationName) || "none";
}
Cr(cn, "getAnimationName");
function ol(t) {
  var n, o;
  let e = (n = Object.getOwnPropertyDescriptor(t.props, "ref")) == null ? void 0 : n.get, r = e && "isReactWarning" in e && e.isReactWarning;
  return r ? t.ref : (e = (o = Object.getOwnPropertyDescriptor(t, "ref")) == null ? void 0 : o.get, r = e && "isReactWarning" in e && e.isReactWarning, r ? t.props.ref : t.props.ref || t.ref);
}
Cr(ol, "getElementRef");
var Qf = Object.defineProperty, ti = (t, e) => Qf(t, "name", { value: e, configurable: !0 }), Zn = 0, ir = null;
function em(t) {
  return Oa(), t.children;
}
ti(em, "FocusGuards");
function Oa() {
  y.useEffect(() => {
    ir || (ir = { start: To(), end: To() });
    const { start: t, end: e } = ir;
    return document.body.firstElementChild !== t && document.body.insertAdjacentElement("afterbegin", t), document.body.lastElementChild !== e && document.body.insertAdjacentElement("beforeend", e), Zn++, () => {
      Zn === 1 && (ir == null || ir.start.remove(), ir == null || ir.end.remove(), ir = null), Zn = Math.max(0, Zn - 1);
    };
  }, []);
}
ti(Oa, "useFocusGuards");
function To() {
  const t = document.createElement("span");
  return t.setAttribute("data-radix-focus-guard", ""), t.tabIndex = 0, t.style.outline = "none", t.style.opacity = "0", t.style.position = "fixed", t.style.pointerEvents = "none", t;
}
ti(To, "createFocusGuard");
var dr = function() {
  return dr = Object.assign || function(e) {
    for (var r, n = 1, o = arguments.length; n < o; n++) {
      r = arguments[n];
      for (var i in r) Object.prototype.hasOwnProperty.call(r, i) && (e[i] = r[i]);
    }
    return e;
  }, dr.apply(this, arguments);
};
function il(t, e) {
  var r = {};
  for (var n in t) Object.prototype.hasOwnProperty.call(t, n) && e.indexOf(n) < 0 && (r[n] = t[n]);
  if (t != null && typeof Object.getOwnPropertySymbols == "function")
    for (var o = 0, n = Object.getOwnPropertySymbols(t); o < n.length; o++)
      e.indexOf(n[o]) < 0 && Object.prototype.propertyIsEnumerable.call(t, n[o]) && (r[n[o]] = t[n[o]]);
  return r;
}
function tm(t, e, r) {
  if (r || arguments.length === 2) for (var n = 0, o = e.length, i; n < o; n++)
    (i || !(n in e)) && (i || (i = Array.prototype.slice.call(e, 0, n)), i[n] = e[n]);
  return t.concat(i || Array.prototype.slice.call(e));
}
var na = "right-scroll-bar-position", aa = "width-before-scroll-bar", rm = "with-scroll-bars-hidden", nm = "--removed-body-scroll-bar-size";
function Ja(t, e) {
  return typeof t == "function" ? t(e) : t && (t.current = e), t;
}
function am(t, e) {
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
var om = typeof window < "u" ? y.useLayoutEffect : y.useEffect, hs = /* @__PURE__ */ new WeakMap();
function im(t, e) {
  var r = am(null, function(n) {
    return t.forEach(function(o) {
      return Ja(o, n);
    });
  });
  return om(function() {
    var n = hs.get(r);
    if (n) {
      var o = new Set(n), i = new Set(t), d = r.current;
      o.forEach(function(l) {
        i.has(l) || Ja(l, null);
      }), i.forEach(function(l) {
        o.has(l) || Ja(l, d);
      });
    }
    hs.set(r, t);
  }, [t]), r;
}
function sm(t) {
  return t;
}
function dm(t, e) {
  e === void 0 && (e = sm);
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
function lm(t) {
  t === void 0 && (t = {});
  var e = dm(null);
  return e.options = dr({ async: !0, ssr: !1 }, t), e;
}
var sl = function(t) {
  var e = t.sideCar, r = il(t, ["sideCar"]);
  if (!e)
    throw new Error("Sidecar: please provide `sideCar` property to import the right car");
  var n = e.read();
  if (!n)
    throw new Error("Sidecar medium not found");
  return y.createElement(n, dr({}, r));
};
sl.isSideCarExport = !0;
function cm(t, e) {
  return t.useMedium(e), sl;
}
var dl = lm(), Qa = function() {
}, $a = y.forwardRef(function(t, e) {
  var r = y.useRef(null), n = y.useState({
    onScrollCapture: Qa,
    onWheelCapture: Qa,
    onTouchMoveCapture: Qa
  }), o = n[0], i = n[1], d = t.forwardProps, l = t.children, f = t.className, u = t.removeScrollBar, h = t.enabled, b = t.shards, m = t.sideCar, _ = t.noRelative, p = t.noIsolation, v = t.inert, S = t.allowPinchZoom, E = t.as, P = E === void 0 ? "div" : E, M = t.gapMode, j = il(t, ["forwardProps", "children", "className", "removeScrollBar", "enabled", "shards", "sideCar", "noRelative", "noIsolation", "inert", "allowPinchZoom", "as", "gapMode"]), C = m, T = im([r, e]), R = dr(dr({}, j), o);
  return y.createElement(
    y.Fragment,
    null,
    h && y.createElement(C, { sideCar: dl, removeScrollBar: u, shards: b, noRelative: _, noIsolation: p, inert: v, setCallbacks: i, allowPinchZoom: !!S, lockRef: r, gapMode: M }),
    d ? y.cloneElement(y.Children.only(l), dr(dr({}, R), { ref: T })) : y.createElement(P, dr({}, R, { className: f, ref: T }), l)
  );
});
$a.defaultProps = {
  enabled: !0,
  removeScrollBar: !0,
  inert: !1
};
$a.classNames = {
  fullWidth: aa,
  zeroRight: na
};
var um = function() {
  if (typeof __webpack_nonce__ < "u")
    return __webpack_nonce__;
};
function fm() {
  if (!document)
    return null;
  var t = document.createElement("style");
  t.type = "text/css";
  var e = um();
  return e && t.setAttribute("nonce", e), t;
}
function mm(t, e) {
  t.styleSheet ? t.styleSheet.cssText = e : t.appendChild(document.createTextNode(e));
}
function pm(t) {
  var e = document.head || document.getElementsByTagName("head")[0];
  e.appendChild(t);
}
var hm = function() {
  var t = 0, e = null;
  return {
    add: function(r) {
      t == 0 && (e = fm()) && (mm(e, r), pm(e)), t++;
    },
    remove: function() {
      t--, !t && e && (e.parentNode && e.parentNode.removeChild(e), e = null);
    }
  };
}, vm = function() {
  var t = hm();
  return function(e, r) {
    y.useEffect(function() {
      return t.add(e), function() {
        t.remove();
      };
    }, [e && r]);
  };
}, ll = function() {
  var t = vm(), e = function(r) {
    var n = r.styles, o = r.dynamic;
    return t(n, o), null;
  };
  return e;
}, bm = {
  left: 0,
  top: 0,
  right: 0,
  gap: 0
}, eo = function(t) {
  return parseInt(t || "", 10) || 0;
}, gm = function(t) {
  var e = window.getComputedStyle(document.body), r = e[t === "padding" ? "paddingLeft" : "marginLeft"], n = e[t === "padding" ? "paddingTop" : "marginTop"], o = e[t === "padding" ? "paddingRight" : "marginRight"];
  return [eo(r), eo(n), eo(o)];
}, xm = function(t) {
  if (t === void 0 && (t = "margin"), typeof window > "u")
    return bm;
  var e = gm(t), r = document.documentElement.clientWidth, n = window.innerWidth;
  return {
    left: e[0],
    top: e[1],
    right: e[2],
    gap: Math.max(0, n - r + e[2] - e[0])
  };
}, ym = ll(), pn = "data-scroll-locked", wm = function(t, e, r, n) {
  var o = t.left, i = t.top, d = t.right, l = t.gap;
  return r === void 0 && (r = "margin"), `
  .`.concat(rm, ` {
   overflow: hidden `).concat(n, `;
   padding-right: `).concat(l, "px ").concat(n, `;
  }
  body[`).concat(pn, `] {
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
  
  .`).concat(na, ` {
    right: `).concat(l, "px ").concat(n, `;
  }
  
  .`).concat(aa, ` {
    margin-right: `).concat(l, "px ").concat(n, `;
  }
  
  .`).concat(na, " .").concat(na, ` {
    right: 0 `).concat(n, `;
  }
  
  .`).concat(aa, " .").concat(aa, ` {
    margin-right: 0 `).concat(n, `;
  }
  
  body[`).concat(pn, `] {
    `).concat(nm, ": ").concat(l, `px;
  }
`);
}, vs = function() {
  var t = parseInt(document.body.getAttribute(pn) || "0", 10);
  return isFinite(t) ? t : 0;
}, km = function() {
  y.useEffect(function() {
    return document.body.setAttribute(pn, (vs() + 1).toString()), function() {
      var t = vs() - 1;
      t <= 0 ? document.body.removeAttribute(pn) : document.body.setAttribute(pn, t.toString());
    };
  }, []);
}, Nm = function(t) {
  var e = t.noRelative, r = t.noImportant, n = t.gapMode, o = n === void 0 ? "margin" : n;
  km();
  var i = y.useMemo(function() {
    return xm(o);
  }, [o]);
  return y.createElement(ym, { styles: wm(i, !e, o, r ? "" : "!important") });
}, Ao = !1;
if (typeof window < "u")
  try {
    var Gn = Object.defineProperty({}, "passive", {
      get: function() {
        return Ao = !0, !0;
      }
    });
    window.addEventListener("test", Gn, Gn), window.removeEventListener("test", Gn, Gn);
  } catch {
    Ao = !1;
  }
var sn = Ao ? { passive: !1 } : !1, _m = function(t) {
  return t.tagName === "TEXTAREA";
}, cl = function(t, e) {
  if (!(t instanceof Element))
    return !1;
  var r = window.getComputedStyle(t);
  return (
    // not-not-scrollable
    r[e] !== "hidden" && // contains scroll inside self
    !(r.overflowY === r.overflowX && !_m(t) && r[e] === "visible")
  );
}, Cm = function(t) {
  return cl(t, "overflowY");
}, Sm = function(t) {
  return cl(t, "overflowX");
}, bs = function(t, e) {
  var r = e.ownerDocument, n = e;
  do {
    typeof ShadowRoot < "u" && n instanceof ShadowRoot && (n = n.host);
    var o = ul(t, n);
    if (o) {
      var i = fl(t, n), d = i[1], l = i[2];
      if (d > l)
        return !0;
    }
    n = n.parentNode;
  } while (n && n !== r.body);
  return !1;
}, Em = function(t) {
  var e = t.scrollTop, r = t.scrollHeight, n = t.clientHeight;
  return [
    e,
    r,
    n
  ];
}, Tm = function(t) {
  var e = t.scrollLeft, r = t.scrollWidth, n = t.clientWidth;
  return [
    e,
    r,
    n
  ];
}, ul = function(t, e) {
  return t === "v" ? Cm(e) : Sm(e);
}, fl = function(t, e) {
  return t === "v" ? Em(e) : Tm(e);
}, Am = function(t, e) {
  return t === "h" && e === "rtl" ? -1 : 1;
}, Pm = function(t, e, r, n, o) {
  var i = Am(t, window.getComputedStyle(e).direction), d = i * n, l = r.target, f = e.contains(l), u = !1, h = d > 0, b = 0, m = 0;
  do {
    if (!l)
      break;
    var _ = fl(t, l), p = _[0], v = _[1], S = _[2], E = v - S - i * p;
    (p || E) && ul(t, l) && (b += E, m += p);
    var P = l.parentNode;
    l = P && P.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? P.host : P;
  } while (
    // portaled content
    !f && l !== document.body || // self content
    f && (e.contains(l) || e === l)
  );
  return (h && Math.abs(b) < 1 || !h && Math.abs(m) < 1) && (u = !0), u;
}, Xn = function(t) {
  return "changedTouches" in t ? [t.changedTouches[0].clientX, t.changedTouches[0].clientY] : [0, 0];
}, gs = function(t) {
  return [t.deltaX, t.deltaY];
}, xs = function(t) {
  return t && "current" in t ? t.current : t;
}, Rm = function(t, e) {
  return t[0] === e[0] && t[1] === e[1];
}, Im = function(t) {
  return `
  .block-interactivity-`.concat(t, ` {pointer-events: none;}
  .allow-interactivity-`).concat(t, ` {pointer-events: all;}
`);
}, Om = 0, dn = [];
function $m(t) {
  var e = y.useRef([]), r = y.useRef([0, 0]), n = y.useRef(), o = y.useState(Om++)[0], i = y.useState(ll)[0], d = y.useRef(t);
  y.useEffect(function() {
    d.current = t;
  }, [t]), y.useEffect(function() {
    if (t.inert) {
      document.body.classList.add("block-interactivity-".concat(o));
      var v = tm([t.lockRef.current], (t.shards || []).map(xs), !0).filter(Boolean);
      return v.forEach(function(S) {
        return S.classList.add("allow-interactivity-".concat(o));
      }), function() {
        document.body.classList.remove("block-interactivity-".concat(o)), v.forEach(function(S) {
          return S.classList.remove("allow-interactivity-".concat(o));
        });
      };
    }
  }, [t.inert, t.lockRef.current, t.shards]);
  var l = y.useCallback(function(v, S) {
    if ("touches" in v && v.touches.length === 2 || v.type === "wheel" && v.ctrlKey)
      return !d.current.allowPinchZoom;
    var E = Xn(v), P = r.current, M = "deltaX" in v ? v.deltaX : P[0] - E[0], j = "deltaY" in v ? v.deltaY : P[1] - E[1], C, T = v.target, R = Math.abs(M) > Math.abs(j) ? "h" : "v";
    if ("touches" in v && R === "h" && T.type === "range")
      return !1;
    var D = window.getSelection(), W = D && D.anchorNode, X = W ? W === T || W.contains(T) : !1;
    if (X)
      return !1;
    var xe = bs(R, T);
    if (!xe)
      return !0;
    if (xe ? C = R : (C = R === "v" ? "h" : "v", xe = bs(R, T)), !xe)
      return !1;
    if (!n.current && "changedTouches" in v && (M || j) && (n.current = C), !C)
      return !0;
    var B = n.current || C;
    return Pm(B, S, v, B === "h" ? M : j);
  }, []), f = y.useCallback(function(v) {
    var S = v;
    if (!(!dn.length || dn[dn.length - 1] !== i)) {
      var E = "deltaY" in S ? gs(S) : Xn(S), P = e.current.filter(function(C) {
        return C.name === S.type && (C.target === S.target || S.target === C.shadowParent) && Rm(C.delta, E);
      })[0];
      if (P && P.should) {
        S.cancelable && S.preventDefault();
        return;
      }
      if (!P) {
        var M = (d.current.shards || []).map(xs).filter(Boolean).filter(function(C) {
          return C.contains(S.target);
        }), j = M.length > 0 ? l(S, M[0]) : !d.current.noIsolation;
        j && S.cancelable && S.preventDefault();
      }
    }
  }, []), u = y.useCallback(function(v, S, E, P) {
    var M = { name: v, delta: S, target: E, should: P, shadowParent: Mm(E) };
    e.current.push(M), setTimeout(function() {
      e.current = e.current.filter(function(j) {
        return j !== M;
      });
    }, 1);
  }, []), h = y.useCallback(function(v) {
    r.current = Xn(v), n.current = void 0;
  }, []), b = y.useCallback(function(v) {
    u(v.type, gs(v), v.target, l(v, t.lockRef.current));
  }, []), m = y.useCallback(function(v) {
    u(v.type, Xn(v), v.target, l(v, t.lockRef.current));
  }, []);
  y.useEffect(function() {
    return dn.push(i), t.setCallbacks({
      onScrollCapture: b,
      onWheelCapture: b,
      onTouchMoveCapture: m
    }), document.addEventListener("wheel", f, sn), document.addEventListener("touchmove", f, sn), document.addEventListener("touchstart", h, sn), function() {
      dn = dn.filter(function(v) {
        return v !== i;
      }), document.removeEventListener("wheel", f, sn), document.removeEventListener("touchmove", f, sn), document.removeEventListener("touchstart", h, sn);
    };
  }, []);
  var _ = t.removeScrollBar, p = t.inert;
  return y.createElement(
    y.Fragment,
    null,
    p ? y.createElement(i, { styles: Im(o) }) : null,
    _ ? y.createElement(Nm, { noRelative: t.noRelative, gapMode: t.gapMode }) : null
  );
}
function Mm(t) {
  for (var e = null; t !== null; )
    t instanceof ShadowRoot && (e = t.host, t = t.host), t = t.parentNode;
  return e;
}
const Bm = cm(dl, $m);
var ri = y.forwardRef(function(t, e) {
  return y.createElement($a, dr({}, t, { ref: e, sideCar: Bm }));
});
ri.classNames = $a.classNames;
var jm = Object.defineProperty, Er = (t, e) => jm(t, "name", { value: e, configurable: !0 }), En = /* @__PURE__ */ new WeakMap(), Yn = /* @__PURE__ */ new WeakMap(), to = 0, ro = /* @__PURE__ */ new Map(), Dm = /* @__PURE__ */ new Set([
  //
  "link",
  "meta",
  "noscript",
  "script",
  "style",
  "template"
]), Lm = "[aria-live], [data-radix-aria-hidden-exclude]", Po = "radix-aria-hidden-exclude-mount", Ro = "radix-aria-hidden-exclude-unmount";
function zm(t) {
  t.dispatchEvent(new Event(Po, { bubbles: !0, composed: !0 }));
}
Er(zm, "notifyExcludedElementMounted");
function Fm(t) {
  t.dispatchEvent(
    new Event(Ro, { bubbles: !0, composed: !0 })
  );
}
Er(Fm, "notifyExcludedElementUnmounting");
function ni(t) {
  return t && (t.host || ni(t.parentNode));
}
Er(ni, "unwrapHost");
function ml(t, e) {
  const r = /* @__PURE__ */ new Set();
  for (const n of e)
    if (t.contains(n))
      r.add(n);
    else {
      const o = ni(n);
      o && t.contains(o) && r.add(o);
    }
  return r;
}
Er(ml, "correctTargets");
function ai(t, e, r, n) {
  const o = ml(e, t), i = ro.get(r) ?? /* @__PURE__ */ new WeakMap();
  ro.set(r, i);
  const d = /* @__PURE__ */ new Set(), l = /* @__PURE__ */ new WeakSet(), f = new Set(o);
  for (const C of e.querySelectorAll(Lm))
    f.add(C);
  let u = /* @__PURE__ */ new Set(), h = /* @__PURE__ */ new Set(), b = !1;
  return m(e, f), to++, e.addEventListener(Po, E), e.addEventListener(Ro, P), () => {
    b = !0, e.removeEventListener(Po, E), e.removeEventListener(Ro, P);
    for (const C of d)
      p(C);
    to--, to || (En = /* @__PURE__ */ new WeakMap(), Yn = /* @__PURE__ */ new WeakMap(), ro.clear());
  };
  function m(C, T) {
    u = /* @__PURE__ */ new Set(), h = new Set(f);
    for (const R of T)
      M(R);
    j(C), u.clear(), h.clear();
  }
  function _(C) {
    const T = C.getAttribute(n), R = n === "inert" ? T !== null : T !== null && T !== "false", D = (En.get(C) || 0) + 1, W = (i.get(C) || 0) + 1;
    En.set(C, D), i.set(C, W), d.add(C), D === 1 && R && Yn.set(C, !0), W === 1 && C.setAttribute(r, "true"), R || C.setAttribute(n, "true");
  }
  function p(C) {
    const T = En.get(C) - 1, R = i.get(C) - 1;
    En.set(C, T), i.set(C, R), d.delete(C), T || (Yn.has(C) || C.removeAttribute(n), Yn.delete(C)), R || C.removeAttribute(r);
  }
  function v(C) {
    for (const T of f)
      if (C.contains(T))
        return !0;
    return !1;
  }
  function S(C) {
    for (const T of f)
      if (T.contains(C))
        return !0;
    return !1;
  }
  function E(C) {
    const T = C.target;
    let R = null, D = !1, W = T;
    for (; W && W !== e; ) {
      if (d.has(W)) {
        R = W;
        break;
      }
      l.has(W) && (D = !0), W = W.parentElement;
    }
    R ? (f.add(T), p(R), m(R, [T])) : D && f.add(T);
  }
  function P(C) {
    const T = C.target;
    if (!f.has(T))
      return;
    const R = [];
    let D = T.parentElement;
    for (; D && D !== e; )
      R.push(D), D = D.parentElement;
    queueMicrotask(() => {
      if (b || T.isConnected)
        return;
      f.delete(T);
      let W = null;
      for (const X of R)
        if (X.isConnected) {
          if (v(X) || S(X))
            break;
          l.has(X) && (W = X);
        }
      if (W) {
        for (const X of d)
          W.contains(X) && p(X);
        _(W);
      }
    });
  }
  function M(C) {
    !C || u.has(C) || (u.add(C), M(C.parentNode));
  }
  function j(C) {
    if (!(!C || h.has(C))) {
      l.add(C);
      for (const T of C.children)
        if (!Dm.has(T.localName))
          if (u.has(T))
            j(T);
          else
            try {
              _(T);
            } catch {
            }
    }
  }
}
Er(ai, "applyAttributeToOthers");
function Ma(t, e, r = "data-aria-hidden") {
  return ai(t, e, r, "aria-hidden");
}
Er(Ma, "hideOthers");
function pl(t, e, r = "data-inert-ed") {
  return ai(t, e, r, "inert");
}
Er(pl, "inertOthers");
function hl() {
  return typeof HTMLElement < "u" && HTMLElement.prototype.hasOwnProperty("inert");
}
Er(hl, "supportsInert");
function Um(t, e, r = "data-suppressed") {
  return (hl() ? pl : Ma)(t, e, r);
}
Er(Um, "suppressOthers");
var Vm = Object.defineProperty, zt = (t, e) => Vm(t, "name", { value: e, configurable: !0 }), oi = "Dialog", [vl, fg] = /* @__PURE__ */ Ra(oi), [Hm, Tr] = vl(oi), Kt = /* @__PURE__ */ zt((t) => {
  const {
    __scopeDialog: e,
    children: r,
    open: n,
    defaultOpen: o,
    onOpenChange: i,
    modal: d = !0
  } = t, l = y.useRef(null), f = y.useRef(null), { nodes: u, registry: h } = Qo(), [b, m] = Xo({
    prop: n,
    defaultProp: o ?? !1,
    onChange: i,
    caller: oi
  }), _ = mn(), p = mn(), [v, S] = y.useState(_), [E, P] = y.useState(p), [M, j] = y.useState(() => /* @__PURE__ */ new Set()), [C, T] = y.useState(0);
  return /* @__PURE__ */ a(
    Hm,
    {
      scope: e,
      triggerRef: l,
      contentRef: f,
      contentId: E || p,
      setContentId: P,
      titleId: v || _,
      setTitleId: S,
      descriptionIds: M,
      setDescriptionIds: j,
      titlePresent: C > 0,
      descriptionPresent: M.size > 0,
      setTitleCount: T,
      open: b,
      onOpenChange: m,
      onOpenToggle: y.useCallback(() => m((R) => !R), [m]),
      modal: d,
      branchNodes: u,
      branchRegistry: h,
      children: r
    }
  );
}, "Dialog"), bl = "DialogPortal", [Wm, gl] = vl(bl, {
  forceMount: void 0
}), Jt = /* @__PURE__ */ zt((t) => {
  const { __scopeDialog: e, forceMount: r, children: n, container: o } = t, i = Tr(bl, e);
  return /* @__PURE__ */ a(Wm, { scope: e, forceMount: r, children: y.Children.map(n, (d) => /* @__PURE__ */ a(Hn, { present: r || i.open, children: /* @__PURE__ */ a(tl, { asChild: !0, container: o, children: d }) })) });
}, "DialogPortal"), Io = "DialogOverlay", Qt = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ zt(function(e, r) {
    const n = gl(Io, e.__scopeDialog), { forceMount: o = n.forceMount, ...i } = e, d = Tr(Io, e.__scopeDialog);
    return d.modal ? /* @__PURE__ */ a(Hn, { present: o || d.open, children: /* @__PURE__ */ a(Zm, { ...i, ref: r }) }) : null;
  }, "DialogOverlay")
), qm = /* @__PURE__ */ Ia("DialogOverlay.RemoveScroll"), Zm = /* @__PURE__ */ y.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ zt(function(e, r) {
    const { __scopeDialog: n, ...o } = e, i = Tr(Io, n), d = Vd(), l = nr(r, d);
    return (
      // Make sure `Content` is scrollable even when it doesn't live inside
      // `RemoveScroll` (eg. when `Overlay` and `Content` are siblings). Nested
      // layers are registered as branches and added as shards so they remain
      // scrollable too. See https://github.com/radix-ui/primitives/issues/3423
      /* @__PURE__ */ a(
        ri,
        {
          as: qm,
          allowPinchZoom: !0,
          shards: y.useMemo(
            () => [i.contentRef, ...i.branchNodes.map((f) => ({ current: f }))],
            [i.contentRef, i.branchNodes]
          ),
          children: /* @__PURE__ */ a(
            hr.div,
            {
              "data-state": ii(i.open),
              ...o,
              ref: l,
              style: { pointerEvents: "auto", ...o.style }
            }
          )
        }
      )
    );
  }, "DialogOverlayImpl")
), $n = "DialogContent", er = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ zt(function(e, r) {
    const n = gl($n, e.__scopeDialog), { forceMount: o = n.forceMount, ...i } = e, d = Tr($n, e.__scopeDialog);
    return /* @__PURE__ */ a(Hn, { present: o || d.open, children: d.modal ? /* @__PURE__ */ a(Gm, { ...i, ref: r }) : /* @__PURE__ */ a(Xm, { ...i, ref: r }) });
  }, "DialogContent")
), Gm = /* @__PURE__ */ y.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ zt(function(e, r) {
    const n = Tr($n, e.__scopeDialog), o = y.useRef(null), i = nr(r, n.contentRef, o);
    return y.useEffect(() => {
      const d = o.current;
      if (d) {
        const l = d.ownerDocument;
        return Ma(/* @__PURE__ */ new Set([d]), l.body);
      }
    }, []), /* @__PURE__ */ a(
      xl,
      {
        ...e,
        ref: i,
        trapFocus: n.open,
        disableOutsidePointerEvents: n.open,
        onCloseAutoFocus: qt(e.onCloseAutoFocus, (d) => {
          var l;
          d.preventDefault(), (l = n.triggerRef.current) == null || l.focus();
        }),
        onPointerDownOutside: qt(e.onPointerDownOutside, (d) => {
          const l = d.detail.originalEvent, f = l.button === 0 && l.ctrlKey === !0;
          (l.button === 2 || f) && d.preventDefault();
        }),
        onFocusOutside: qt(
          e.onFocusOutside,
          (d) => d.preventDefault()
        )
      }
    );
  }, "DialogContentModal")
), Xm = /* @__PURE__ */ y.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ zt(function(e, r) {
    const n = Tr($n, e.__scopeDialog), o = y.useRef(!1), i = y.useRef(!1);
    return /* @__PURE__ */ a(
      xl,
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
), xl = /* @__PURE__ */ y.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ zt(function(e, r) {
    const {
      __scopeDialog: n,
      trapFocus: o,
      onOpenAutoFocus: i,
      onCloseAutoFocus: d,
      "aria-describedby": l,
      children: f,
      id: u,
      ...h
    } = e, b = Tr($n, n);
    Oa();
    const { setContentId: m } = b;
    return Mt(() => (m(si(u) || void 0), () => m(void 0)), [u, m]), /* @__PURE__ */ a(Jo, { registry: b.branchRegistry, children: /* @__PURE__ */ a(
      qd,
      {
        asChild: !0,
        loop: !0,
        trapped: o,
        branches: b.branchNodes,
        onMountAutoFocus: i,
        onUnmountAutoFocus: d,
        children: /* @__PURE__ */ a(
          Ud,
          {
            role: "dialog",
            id: b.contentId,
            "aria-labelledby": b.titlePresent ? b.titleId : void 0,
            "aria-describedby": b.descriptionPresent ? yl(l, ...b.descriptionIds) : l,
            "data-state": ii(b.open),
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
), tr = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ zt(function(e, r) {
    const { __scopeDialog: n, id: o, ...i } = e, d = Tr("DialogTitle", n), { setTitleCount: l, setTitleId: f } = d;
    return Mt(() => (l((u) => u + 1), () => l((u) => u - 1)), [l]), Mt(() => (f(si(o) || void 0), () => f(void 0)), [o, f]), /* @__PURE__ */ a(hr.h2, { id: d.titleId, ...i, ref: r });
  }, "DialogTitle")
), Ym = "DialogClose", $t = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ zt(function(e, r) {
    const { __scopeDialog: n, ...o } = e, i = Tr(Ym, n);
    return /* @__PURE__ */ a(
      hr.button,
      {
        type: "button",
        ...o,
        ref: r,
        onClick: qt(e.onClick, () => i.onOpenChange(!1))
      }
    );
  }, "DialogClose")
);
function yl(...t) {
  const e = /* @__PURE__ */ new Set();
  for (const r of t)
    if (typeof r == "string")
      for (const n of r.trim().split(/\s+/))
        n && e.add(n);
  return e.size > 0 ? Array.from(e).join(" ") : void 0;
}
zt(yl, "concatAriaDescribedby");
function ii(t) {
  return t ? "open" : "closed";
}
zt(ii, "getState");
function si(t) {
  return typeof t == "number" ? String(t) : t;
}
zt(si, "toValidId");
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Km = (t) => t.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase(), wl = (...t) => t.filter((e, r, n) => !!e && e.trim() !== "" && n.indexOf(e) === r).join(" ").trim();
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
var Jm = {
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
const Qm = rd(
  ({
    color: t = "currentColor",
    size: e = 24,
    strokeWidth: r = 2,
    absoluteStrokeWidth: n,
    className: o = "",
    children: i,
    iconNode: d,
    ...l
  }, f) => uo(
    "svg",
    {
      ref: f,
      ...Jm,
      width: e,
      height: e,
      stroke: t,
      strokeWidth: n ? Number(r) * 24 / Number(e) : r,
      className: wl("lucide", o),
      ...l
    },
    [
      ...d.map(([u, h]) => uo(u, h)),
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
const ee = (t, e) => {
  const r = rd(
    ({ className: n, ...o }, i) => uo(Qm, {
      ref: i,
      iconNode: e,
      className: wl(`lucide-${Km(t)}`, n),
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
const ep = [
  ["path", { d: "M17 12H7", key: "16if0g" }],
  ["path", { d: "M19 18H5", key: "18s9l3" }],
  ["path", { d: "M21 6H3", key: "1jwq7v" }]
], tp = ee("AlignCenter", ep);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const rp = [
  ["path", { d: "M15 12H3", key: "6jk70r" }],
  ["path", { d: "M17 18H3", key: "1amg6g" }],
  ["path", { d: "M21 6H3", key: "1jwq7v" }]
], np = ee("AlignLeft", rp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const ap = [
  ["path", { d: "M21 12H9", key: "dn1m92" }],
  ["path", { d: "M21 18H7", key: "1ygte8" }],
  ["path", { d: "M21 6H3", key: "1jwq7v" }]
], op = ee("AlignRight", ap);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const ip = [
  ["rect", { width: "20", height: "5", x: "2", y: "3", rx: "1", key: "1wp1u1" }],
  ["path", { d: "M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8", key: "1s80jp" }],
  ["path", { d: "M10 12h4", key: "a56b0p" }]
], ys = ee("Archive", ip);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const sp = [
  ["path", { d: "M12 5v14", key: "s699le" }],
  ["path", { d: "m19 12-7 7-7-7", key: "1idqje" }]
], dp = ee("ArrowDown", sp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const lp = [
  ["path", { d: "m12 19-7-7 7-7", key: "1l729n" }],
  ["path", { d: "M19 12H5", key: "x3x0zl" }]
], cp = ee("ArrowLeft", lp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const up = [
  ["path", { d: "M7 7h10v10", key: "1tivn9" }],
  ["path", { d: "M7 17 17 7", key: "1vkiza" }]
], ws = ee("ArrowUpRight", up);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const fp = [
  ["path", { d: "m5 12 7-7 7 7", key: "hav0vg" }],
  ["path", { d: "M12 19V5", key: "x0mq9r" }]
], mp = ee("ArrowUp", fp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const pp = [
  ["path", { d: "M12 8V4H8", key: "hb8ula" }],
  ["rect", { width: "16", height: "12", x: "4", y: "8", rx: "2", key: "enze0r" }],
  ["path", { d: "M2 14h2", key: "vft8re" }],
  ["path", { d: "M20 14h2", key: "4cs60a" }],
  ["path", { d: "M15 13v2", key: "1xurst" }],
  ["path", { d: "M9 13v2", key: "rq6x2g" }]
], Yr = ee("Bot", pp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const hp = [
  ["path", { d: "M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z", key: "1b4qmf" }],
  ["path", { d: "M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2", key: "i71pzd" }],
  ["path", { d: "M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2", key: "10jefs" }],
  ["path", { d: "M10 6h4", key: "1itunk" }],
  ["path", { d: "M10 10h4", key: "tcdvrf" }],
  ["path", { d: "M10 14h4", key: "kelpxr" }],
  ["path", { d: "M10 18h4", key: "1ulq68" }]
], di = ee("Building2", hp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const vp = [
  ["path", { d: "M8 2v4", key: "1cmpym" }],
  ["path", { d: "M16 2v4", key: "4m81vk" }],
  ["rect", { width: "18", height: "18", x: "3", y: "4", rx: "2", key: "1hopcy" }],
  ["path", { d: "M3 10h18", key: "8toen8" }]
], bp = ee("Calendar", vp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const gp = [["path", { d: "M20 6 9 17l-5-5", key: "1gmf2c" }]], xa = ee("Check", gp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const xp = [["path", { d: "m6 9 6 6 6-6", key: "qrunsl" }]], li = ee("ChevronDown", xp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const yp = [["path", { d: "m15 18-6-6 6-6", key: "1wnfg3" }]], wp = ee("ChevronLeft", yp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const kp = [["path", { d: "m9 18 6-6-6-6", key: "mthhwq" }]], Np = ee("ChevronRight", kp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const _p = [["path", { d: "m18 15-6-6-6 6", key: "153udz" }]], ci = ee("ChevronUp", _p);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Cp = [
  ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
  ["path", { d: "m9 12 2 2 4-4", key: "dzmm74" }]
], Xr = ee("CircleCheck", Cp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Sp = [
  ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
  ["polyline", { points: "12 6 12 12 16 14", key: "68esgv" }]
], Oo = ee("Clock", Sp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ep = [
  ["rect", { width: "14", height: "14", x: "8", y: "8", rx: "2", ry: "2", key: "17jyea" }],
  ["path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2", key: "zix9uf" }]
], ks = ee("Copy", Ep);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Tp = [
  ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", key: "ih7n3h" }],
  ["polyline", { points: "7 10 12 15 17 10", key: "2ggqvy" }],
  ["line", { x1: "12", x2: "12", y1: "15", y2: "3", key: "1vk2je" }]
], $o = ee("Download", Tp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ap = [
  ["path", { d: "M15 3h6v6", key: "1q9fwt" }],
  ["path", { d: "M10 14 21 3", key: "gplh6r" }],
  ["path", { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6", key: "a6xqqp" }]
], Mo = ee("ExternalLink", Ap);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Pp = [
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
], kl = ee("EyeOff", Pp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Rp = [
  [
    "path",
    {
      d: "M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0",
      key: "1nclc0"
    }
  ],
  ["circle", { cx: "12", cy: "12", r: "3", key: "1v7zrd" }]
], Ba = ee("Eye", Rp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ip = [
  ["path", { d: "M12.5 22H18a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v9.5", key: "1couwa" }],
  ["path", { d: "M14 2v4a2 2 0 0 0 2 2h4", key: "tnqrlb" }],
  [
    "path",
    {
      d: "M13.378 15.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z",
      key: "1y4qbx"
    }
  ]
], Op = ee("FilePen", Ip);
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
], Mp = ee("FilePenLine", $p);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Bp = [
  ["path", { d: "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z", key: "1rqfz7" }],
  ["path", { d: "M14 2v4a2 2 0 0 0 2 2h4", key: "tnqrlb" }],
  ["path", { d: "M10 9H8", key: "b1mrlr" }],
  ["path", { d: "M16 13H8", key: "t4e002" }],
  ["path", { d: "M16 17H8", key: "z1uh3a" }]
], ja = ee("FileText", Bp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const jp = [
  ["polyline", { points: "15 17 20 12 15 7", key: "1w3sku" }],
  ["path", { d: "M4 18v-2a4 4 0 0 1 4-4h12", key: "jmiej9" }]
], Dp = ee("Forward", jp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Lp = [
  ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
  ["path", { d: "M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20", key: "13o1zl" }],
  ["path", { d: "M2 12h20", key: "9i4pu4" }]
], zp = ee("Globe", Lp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Fp = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "afitv7" }],
  ["path", { d: "M3 9h18", key: "1pudct" }],
  ["path", { d: "M3 15h18", key: "5xshup" }],
  ["path", { d: "M9 3v18", key: "fh3hqa" }],
  ["path", { d: "M15 3v18", key: "14nvp0" }]
], Up = ee("Grid3x3", Fp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Vp = [
  ["path", { d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", key: "1357e3" }],
  ["path", { d: "M3 3v5h5", key: "1xhq8a" }],
  ["path", { d: "M12 7v5l4 2", key: "1fdv2h" }]
], Hp = ee("History", Vp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Wp = [
  ["path", { d: "M16 10h2", key: "8sgtl7" }],
  ["path", { d: "M16 14h2", key: "epxaof" }],
  ["path", { d: "M6.17 15a3 3 0 0 1 5.66 0", key: "n6f512" }],
  ["circle", { cx: "9", cy: "11", r: "2", key: "yxgjnd" }],
  ["rect", { x: "2", y: "5", width: "20", height: "14", rx: "2", key: "qneu4z" }]
], Rn = ee("IdCard", Wp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const qp = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", ry: "2", key: "1m3agn" }],
  ["circle", { cx: "9", cy: "9", r: "2", key: "af1f0g" }],
  ["path", { d: "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21", key: "1xmnt7" }]
], Zp = ee("Image", qp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Gp = [
  ["polyline", { points: "22 12 16 12 14 15 10 15 8 12 2 12", key: "o97t9d" }],
  [
    "path",
    {
      d: "M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z",
      key: "oot6mr"
    }
  ]
], Xp = ee("Inbox", Gp);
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
      d: "M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z",
      key: "1s6t7t"
    }
  ],
  ["circle", { cx: "16.5", cy: "7.5", r: ".5", fill: "currentColor", key: "w0ekpg" }]
], Ns = ee("KeyRound", Yp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Kp = [
  ["rect", { width: "18", height: "11", x: "3", y: "11", rx: "2", ry: "2", key: "1w4ew1" }],
  ["path", { d: "M7 11V7a5 5 0 0 1 10 0v4", key: "fwvmzm" }]
], Jp = ee("Lock", Kp);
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
      d: "M21.2 8.4c.5.38.8.97.8 1.6v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V10a2 2 0 0 1 .8-1.6l8-6a2 2 0 0 1 2.4 0l8 6Z",
      key: "1jhwl8"
    }
  ],
  ["path", { d: "m22 10-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 10", key: "1qfld7" }]
], eh = ee("MailOpen", Qp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const th = [
  ["rect", { width: "20", height: "16", x: "2", y: "4", rx: "2", key: "18n3k1" }],
  ["path", { d: "m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7", key: "1ocrg3" }]
], ya = ee("Mail", th);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const rh = [
  ["line", { x1: "4", x2: "20", y1: "12", y2: "12", key: "1e0a9i" }],
  ["line", { x1: "4", x2: "20", y1: "6", y2: "6", key: "1owob3" }],
  ["line", { x1: "4", x2: "20", y1: "18", y2: "18", key: "yk5zj1" }]
], nh = ee("Menu", rh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const ah = [
  ["rect", { width: "20", height: "14", x: "2", y: "3", rx: "2", key: "48i651" }],
  ["line", { x1: "8", x2: "16", y1: "21", y2: "21", key: "1svkeh" }],
  ["line", { x1: "12", x2: "12", y1: "17", y2: "21", key: "vw1qmm" }]
], oh = ee("Monitor", ah);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const ih = [
  ["path", { d: "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z", key: "a7tn18" }]
], sh = ee("Moon", ih);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const dh = [
  ["path", { d: "M12 16h.01", key: "1drbdi" }],
  ["path", { d: "M12 8v4", key: "1got3b" }],
  [
    "path",
    {
      d: "M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z",
      key: "1fd625"
    }
  ]
], _s = ee("OctagonAlert", dh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const lh = [
  ["path", { d: "M13.234 20.252 21 12.3", key: "1cbrk9" }],
  [
    "path",
    {
      d: "m16 6-8.414 8.586a2 2 0 0 0 0 2.828 2 2 0 0 0 2.828 0l8.414-8.586a4 4 0 0 0 0-5.656 4 4 0 0 0-5.656 0l-8.415 8.585a6 6 0 1 0 8.486 8.486",
      key: "1pkts6"
    }
  ]
], Nl = ee("Paperclip", lh);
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
      d: "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z",
      key: "1a8usu"
    }
  ],
  ["path", { d: "m15 5 4 4", key: "1mk7zo" }]
], Cs = ee("Pencil", ch);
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
      d: "M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z",
      key: "foiqr5"
    }
  ],
  ["path", { d: "M14.05 2a9 9 0 0 1 8 7.94", key: "vmijpz" }],
  ["path", { d: "M14.05 6A5 5 0 0 1 18 10", key: "13nbpp" }]
], fh = ee("PhoneCall", uh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const mh = [
  [
    "path",
    {
      d: "M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z",
      key: "foiqr5"
    }
  ]
], _l = ee("Phone", mh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const ph = [
  ["path", { d: "M5 12h14", key: "1ays0h" }],
  ["path", { d: "M12 5v14", key: "s699le" }]
], Mn = ee("Plus", ph);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const hh = [
  ["path", { d: "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8", key: "v9h5vc" }],
  ["path", { d: "M21 3v5h-5", key: "1q7to0" }],
  ["path", { d: "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16", key: "3uifl3" }],
  ["path", { d: "M8 16H3v5", key: "1cv678" }]
], Bn = ee("RefreshCw", hh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const vh = [
  ["polyline", { points: "7 17 2 12 7 7", key: "t83bqg" }],
  ["polyline", { points: "12 17 7 12 12 7", key: "1g4ajm" }],
  ["path", { d: "M22 18v-2a4 4 0 0 0-4-4H7", key: "1fcyog" }]
], bh = ee("ReplyAll", vh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const gh = [
  ["polyline", { points: "9 17 4 12 9 7", key: "hvgpf2" }],
  ["path", { d: "M20 18v-2a4 4 0 0 0-4-4H4", key: "5vmcpk" }]
], xh = ee("Reply", gh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const yh = [
  ["path", { d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", key: "1357e3" }],
  ["path", { d: "M3 3v5h5", key: "1xhq8a" }]
], wh = ee("RotateCcw", yh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const kh = [
  [
    "path",
    {
      d: "M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z",
      key: "1ffxy3"
    }
  ],
  ["path", { d: "m21.854 2.147-10.94 10.939", key: "12cjpa" }]
], Cl = ee("Send", kh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Nh = [
  [
    "path",
    {
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "oel41y"
    }
  ],
  ["path", { d: "M12 8v4", key: "1got3b" }],
  ["path", { d: "M12 16h.01", key: "1drbdi" }]
], Sl = ee("ShieldAlert", Nh);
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
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "oel41y"
    }
  ],
  ["path", { d: "m9 12 2 2 4-4", key: "dzmm74" }]
], Da = ee("ShieldCheck", _h);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ch = [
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
], Sh = ee("ShieldOff", Ch);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Eh = [
  [
    "path",
    {
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "oel41y"
    }
  ],
  ["path", { d: "M9.1 9a3 3 0 0 1 5.82 1c0 2-3 3-3 3", key: "mhlwft" }],
  ["path", { d: "M12 17h.01", key: "p32p05" }]
], El = ee("ShieldQuestion", Eh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Th = [
  ["rect", { width: "14", height: "20", x: "5", y: "2", rx: "2", ry: "2", key: "1yt0o3" }],
  ["path", { d: "M12 18h.01", key: "mhygvu" }]
], Ah = ee("Smartphone", Th);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ph = [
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
], Bo = ee("Sparkles", Ph);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Rh = [
  [
    "path",
    {
      d: "M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z",
      key: "r04s7s"
    }
  ]
], Ss = ee("Star", Rh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ih = [
  ["circle", { cx: "12", cy: "12", r: "4", key: "4exip2" }],
  ["path", { d: "M12 2v2", key: "tus03m" }],
  ["path", { d: "M12 20v2", key: "1lh1kg" }],
  ["path", { d: "m4.93 4.93 1.41 1.41", key: "149t6j" }],
  ["path", { d: "m17.66 17.66 1.41 1.41", key: "ptbguv" }],
  ["path", { d: "M2 12h2", key: "1t8f8n" }],
  ["path", { d: "M20 12h2", key: "1q8mjw" }],
  ["path", { d: "m6.34 17.66-1.41 1.41", key: "1m8zz5" }],
  ["path", { d: "m19.07 4.93-1.41 1.41", key: "1shlcs" }]
], Oh = ee("Sun", Ih);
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
      d: "M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z",
      key: "vktsd0"
    }
  ],
  ["circle", { cx: "7.5", cy: "7.5", r: ".5", fill: "currentColor", key: "kqv944" }]
], Mh = ee("Tag", $h);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Bh = [
  ["polyline", { points: "4 17 10 11 4 5", key: "akl6gq" }],
  ["line", { x1: "12", x2: "20", y1: "19", y2: "19", key: "q2wloq" }]
], Es = ee("Terminal", Bh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const jh = [
  ["path", { d: "M3 6h18", key: "d0wm0j" }],
  ["path", { d: "M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6", key: "4alrt4" }],
  ["path", { d: "M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2", key: "v07s0e" }],
  ["line", { x1: "10", x2: "10", y1: "11", y2: "17", key: "1uufr5" }],
  ["line", { x1: "14", x2: "14", y1: "11", y2: "17", key: "xtxkd" }]
], jo = ee("Trash2", jh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Dh = [
  [
    "path",
    {
      d: "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3",
      key: "wmoenq"
    }
  ],
  ["path", { d: "M12 9v4", key: "juzpu7" }],
  ["path", { d: "M12 17h.01", key: "p32p05" }]
], gn = ee("TriangleAlert", Dh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Lh = [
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
], zh = ee("Unlink", Lh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Fh = [
  ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", key: "ih7n3h" }],
  ["polyline", { points: "17 8 12 3 7 8", key: "t8dd8p" }],
  ["line", { x1: "12", x2: "12", y1: "3", y2: "15", key: "widbto" }]
], Tl = ee("Upload", Fh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Uh = [
  ["path", { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", key: "1yyitq" }],
  ["circle", { cx: "9", cy: "7", r: "4", key: "nufk8" }],
  ["polyline", { points: "16 11 18 13 22 9", key: "1pwet4" }]
], Ts = ee("UserCheck", Uh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Vh = [
  ["path", { d: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2", key: "975kel" }],
  ["circle", { cx: "12", cy: "7", r: "4", key: "17ys0d" }]
], Hh = ee("User", Vh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Wh = [
  ["path", { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", key: "1yyitq" }],
  ["circle", { cx: "9", cy: "7", r: "4", key: "nufk8" }],
  ["path", { d: "M22 21v-2a4 4 0 0 0-3-3.87", key: "kshegd" }],
  ["path", { d: "M16 3.13a4 4 0 0 1 0 7.75", key: "1da9ce" }]
], oa = ee("Users", Wh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const qh = [
  ["path", { d: "M18 6 6 18", key: "1bl5f8" }],
  ["path", { d: "m6 6 12 12", key: "d8bk6v" }]
], Et = ee("X", qh), As = {
  rfq: "首轮询价",
  clarification: "技术澄清",
  reschedule: "会议改期",
  handover: "换岗交接",
  compliance_decline: "合规婉拒",
  general: "通用模板"
}, Ps = {
  headline: "大标题",
  callout: "高亮提示块",
  kv_table: "键值明细表",
  paragraph: "正文段落",
  numbered_section: "编号清单",
  cta_button: "行动按钮",
  bot_card_footer: "底部名片签"
}, Zh = 512 * 1024;
function Rs(t) {
  const e = t == null ? void 0 : t.trim();
  return e ? /^[a-z0-9][a-z0-9._:-]{1,63}$/i.test(e) && /[-_:]/.test(e) : !0;
}
function no(t) {
  const e = t == null ? void 0 : t.trim();
  return !e || e === "未命名企业" || e === "企业主体" ? null : e;
}
function Gh(t) {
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
function Al({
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
  } = xn(), b = n ?? u ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), m = o ?? h ?? !1, _ = l.status === "offline", [p, v] = k(null), [S, E] = k([]), [P, M] = k(null), [j, C] = k(""), [T, R] = k("rfq"), [D, W] = k(""), [X, xe] = k(""), [B, fe] = k(!0), [q, z] = k(null), [ie, me] = k(null), [Z, pe] = k(""), [ne, Ze] = k(!1), [_e, Oe] = k(null), [Le, Ke] = k("desktop"), [I, se] = k(
    "design"
  ), [Ce, Ge] = k("paragraph"), ue = De(() => {
    const O = no(p), V = no(d.orgName);
    return O && (Rs(V) || !V) || O ? O : V && !Rs(V) ? V : f === "torchling-embedded" ? "企业邮箱" : "TorchLink 炬联";
  }, [p, d.orgName, f]), je = bt(async () => {
    try {
      const O = await i.listMailTemplates();
      E(O);
    } catch {
      E([]);
    }
  }, [i]);
  rt(() => {
    if (t) {
      let O = !0;
      return me(null), Oe(null), je(), i.getEnterpriseProfile().then((V) => {
        O && v(no(V == null ? void 0 : V.orgName));
      }).catch(() => {
      }), () => {
        O = !1;
      };
    }
  }, [t, je, i]);
  const te = () => {
    M(null), C(""), R("rfq"), W(""), xe(""), fe(!0), z(null), Oe(null), me(null);
  }, Me = (O) => {
    M(O.id), C(O.name), R(O.category), W(O.subjectTemplate), xe(O.bodyTemplate), fe(O.appendBotSignature), z(O.visualDesign ? structuredClone(O.visualDesign) : null), se("design"), me(null);
  }, Qe = (O) => {
    const V = qn(O, ue);
    z(V), se("design"), j.trim() || C(
      O === "radar_dark" ? "品牌雷达通知卡" : O === "official_letter" ? "官方正式通知函" : "商务询价专用信纸"
    ), D.trim() || W(
      O === "radar_dark" ? "【业务雷达】项目核心进展与指标速报" : O === "official_letter" ? "【正式通知】项目技术澄清与会议时间安排" : "【询价】设备技术参数与含税报价邀请"
    ), xe(Sn(V));
  }, Se = async () => {
    if (!(_ || ne)) {
      if (!Z.trim()) {
        me("请先用一句话描述您希望生成的邮件版式风格或业务用途");
        return;
      }
      me(null), Ze(!0);
      try {
        const O = await i.generateMailTemplateWithAi({
          prompt: Z.trim(),
          category: T,
          brandTitle: ue
        });
        Oe(O.engineSource), C(O.name), R(O.category), W(O.subjectTemplate), xe(O.bodyTemplate), z(O.visualDesign), se("design");
      } catch (O) {
        me(O instanceof Error ? O.message : "AI 生成版式失败，请重试");
      } finally {
        Ze(!1);
      }
    }
  }, J = (O) => {
    var le;
    const V = (le = O.target.files) == null ? void 0 : le[0];
    if (!V) return;
    if (!/^image\/(png|jpeg|webp)$/.test(V.type)) {
      me("Logo 仅支持 PNG、JPEG 或 WebP 格式图片");
      return;
    }
    if (V.size > Zh) {
      me("Logo 图片超过 512KB 上限，请压缩后再上传");
      return;
    }
    const oe = new FileReader();
    oe.onload = () => {
      typeof oe.result == "string" && z(
        (Ye) => Ye ? { ...Ye, logoUrl: oe.result } : { ...qn("business_rfq", ue), logoUrl: oe.result }
      );
    }, oe.readAsDataURL(V);
  }, A = (O, V) => {
    z((oe) => {
      if (!oe) return oe;
      const le = oe.blocks.map((ae, et) => et === O ? V(ae) : ae), Ye = { ...oe, blocks: le };
      return xe(Sn(Ye)), Ye;
    });
  }, H = (O, V) => {
    z((oe) => {
      if (!oe) return oe;
      const le = O + V;
      if (le < 0 || le >= oe.blocks.length) return oe;
      const Ye = [...oe.blocks], [ae] = Ye.splice(O, 1);
      Ye.splice(le, 0, ae);
      const et = { ...oe, blocks: Ye };
      return xe(Sn(et)), et;
    });
  }, Ne = (O) => {
    z((V) => {
      if (!V || V.blocks.length <= 1) return V;
      const oe = V.blocks.filter((Ye, ae) => ae !== O), le = { ...V, blocks: oe };
      return xe(Sn(le)), le;
    });
  }, Xe = () => {
    z((O) => {
      const V = O ?? qn("business_rfq", ue), oe = {
        ...V,
        blocks: [...V.blocks, Gh(Ce)]
      };
      return xe(Sn(oe)), oe;
    });
  }, Je = De(() => {
    const O = q ?? qn("business_rfq", ue), V = I === "design" ? O.themeMode : I;
    try {
      return ld({
        ...O,
        themeMode: V
      });
    } catch {
      return "";
    }
  }, [q, I, ue]), ot = async () => {
    if (!_) {
      me(null);
      try {
        await i.saveMailTemplate({
          id: P ?? void 0,
          name: j,
          category: T,
          subjectTemplate: D,
          bodyTemplate: X,
          appendBotSignature: B,
          visualDesign: q ?? void 0
        }), await je(), te(), r == null || r("邮件模板已保存，可在写信窗口一键套用并预览视觉信纸效果。");
      } catch (O) {
        me(O instanceof Error ? O.message : "保存邮件模板失败");
      }
    }
  }, ut = async (O) => {
    if (!_) {
      me(null);
      try {
        await i.deleteMailTemplate(O), P === O && te(), await je();
      } catch (V) {
        me(V instanceof Error ? V.message : "删除邮件模板失败");
      }
    }
  };
  return /* @__PURE__ */ a(Kt, { open: t, onOpenChange: e, children: /* @__PURE__ */ a(Jt, { children: /* @__PURE__ */ s(
    "div",
    {
      className: "torchlink-mount-root",
      "data-torchling-theme": "v3",
      "data-theme": b,
      "data-host-tokens": m ? "inherited" : "fallback",
      children: [
        /* @__PURE__ */ a(
          Qt,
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
              er,
              {
                "aria-describedby": void 0,
                className: "relative pointer-events-auto w-[96vw] max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                style: { position: "relative", pointerEvents: "auto" },
                children: [
                  /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5 shrink-0", children: [
                    /* @__PURE__ */ s(tr, { className: "inline-flex items-center gap-2 text-sm font-bold text-[var(--foreground)]", children: [
                      /* @__PURE__ */ a(ja, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                      "品牌化 HTML 邮件模板工作室"
                    ] }),
                    /* @__PURE__ */ a($t, { asChild: !0, children: /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        "aria-label": "关闭邮件模板管理",
                        className: "rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                        children: /* @__PURE__ */ a(Et, { className: "w-4 h-4 shrink-0" })
                      }
                    ) })
                  ] }),
                  /* @__PURE__ */ s("div", { className: "grid grid-cols-1 lg:grid-cols-[220px_1fr_420px] flex-1 min-h-0 overflow-hidden divide-y lg:divide-y-0 lg:divide-x divide-[var(--border)]", children: [
                    /* @__PURE__ */ s("div", { className: "p-3.5 space-y-2.5 bg-[var(--sidebar)] overflow-y-auto min-h-0", children: [
                      /* @__PURE__ */ s(
                        "button",
                        {
                          type: "button",
                          onClick: te,
                          className: "flex w-full items-center justify-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                          children: [
                            /* @__PURE__ */ a(Mn, { className: "w-3.5 h-3.5 shrink-0" }),
                            "新建模板"
                          ]
                        }
                      ),
                      /* @__PURE__ */ a("div", { className: "space-y-1.5", children: S.length === 0 ? /* @__PURE__ */ a("div", { className: "py-6 text-center text-xs text-[var(--faint-foreground)]", children: "暂无邮件模板" }) : S.map((O) => /* @__PURE__ */ s(
                        "div",
                        {
                          className: `rounded-[10px] border p-2.5 text-xs ${P === O.id ? "border-[var(--primary-border)] bg-[var(--sidebar-accent)]" : "border-[var(--border)] bg-[var(--card)] hover:bg-[var(--muted)]"}`,
                          children: [
                            /* @__PURE__ */ s("div", { className: "flex items-start justify-between gap-2", children: [
                              /* @__PURE__ */ s(
                                "button",
                                {
                                  type: "button",
                                  onClick: () => Me(O),
                                  className: "flex-1 min-w-0 text-left",
                                  children: [
                                    /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)] truncate", children: O.name }),
                                    /* @__PURE__ */ a("div", { className: "text-[11px] text-[var(--muted-foreground)] truncate mt-0.5", children: O.subjectTemplate })
                                  ]
                                }
                              ),
                              /* @__PURE__ */ a(
                                "button",
                                {
                                  type: "button",
                                  "aria-label": `删除模板 ${O.name}`,
                                  disabled: _,
                                  onClick: () => void ut(O.id),
                                  className: "rounded p-1 text-[var(--faint-foreground)] hover:bg-[var(--destructive-bg)] hover:text-[var(--destructive)] disabled:opacity-50 whitespace-nowrap shrink-0",
                                  children: /* @__PURE__ */ a(jo, { className: "w-3.5 h-3.5 shrink-0" })
                                }
                              )
                            ] }),
                            /* @__PURE__ */ s("div", { className: "mt-1.5 flex flex-wrap items-center gap-1", children: [
                              /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--muted)] px-2 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]", children: As[O.category] }),
                              O.visualDesign && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--gold-bg)] border border-[var(--gold-border)] px-2 py-0.5 text-[10px] font-medium text-[var(--gold-fg)]", children: "品牌视觉信纸" })
                            ] })
                          ]
                        },
                        O.id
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
                                /* @__PURE__ */ a(Bo, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
                                "AI 一键生成版式"
                              ] }),
                              _e && /* @__PURE__ */ s(
                                "span",
                                {
                                  "data-testid": "ai-template-engine-source",
                                  className: "rounded-full bg-[var(--dialog)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--muted-foreground)]",
                                  children: [
                                    "引擎：",
                                    _e === "llm" ? "大模型设计引擎" : "内置语义设计引擎"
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
                                  onChange: (O) => pe(O.target.value),
                                  placeholder: "一句话描述需求，如：深色雷达风格光伏储能寻源周报，橙蓝配色",
                                  className: "flex-1 min-w-0 rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                                }
                              ),
                              /* @__PURE__ */ s(
                                "button",
                                {
                                  type: "button",
                                  disabled: _ || ne,
                                  onClick: () => void Se(),
                                  className: "whitespace-nowrap shrink-0 inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50",
                                  children: [
                                    /* @__PURE__ */ a(Bo, { className: "w-3.5 h-3.5 shrink-0" }),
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
                        ].map((O) => /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            onClick: () => Qe(O.id),
                            className: `rounded-full px-2.5 py-1 text-[11px] font-semibold border whitespace-nowrap shrink-0 ${(q == null ? void 0 : q.preset) === O.id ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" : "bg-[var(--card)] text-[var(--foreground)] border-[var(--input)] hover:bg-[var(--muted)]"}`,
                            children: O.label
                          },
                          O.id
                        ))
                      ] }),
                      ie && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
                          children: ie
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
                              onChange: (O) => C(O.target.value),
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
                              value: T,
                              onChange: (O) => R(O.target.value),
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                              children: Object.entries(As).map(([O, V]) => /* @__PURE__ */ a("option", { value: O, children: V }, O))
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
                            onChange: (O) => W(O.target.value),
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
                            value: X,
                            onChange: (O) => xe(O.target.value),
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
                              /* @__PURE__ */ a(Tl, { className: "w-3 h-3 shrink-0" }),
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
                            /* @__PURE__ */ a(
                              "button",
                              {
                                type: "button",
                                onClick: () => z(
                                  (O) => O && { ...O, themeMode: O.themeMode === "dark" ? "light" : "dark" }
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
                              onChange: (O) => z(
                                (V) => V && { ...V, brandTitle: O.target.value }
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
                                onChange: (O) => z(
                                  (V) => V && { ...V, primaryColor: O.target.value }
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
                                onChange: (O) => z(
                                  (V) => V && { ...V, accentColor: O.target.value }
                                ),
                                className: "h-5 w-7 cursor-pointer border-0 bg-transparent"
                              }
                            )
                          ] })
                        ] }),
                        /* @__PURE__ */ a("div", { className: "space-y-2", children: q.blocks.map((O, V) => /* @__PURE__ */ s(
                          "div",
                          {
                            className: "rounded-[10px] bg-[var(--dialog)] p-2.5 space-y-1.5",
                            children: [
                              /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
                                /* @__PURE__ */ s("span", { className: "font-semibold text-[var(--foreground)]", children: [
                                  V + 1,
                                  ". ",
                                  Ps[O.type]
                                ] }),
                                /* @__PURE__ */ s("div", { className: "flex items-center gap-1 shrink-0", children: [
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": "上移积木",
                                      disabled: V === 0,
                                      onClick: () => H(V, -1),
                                      className: "rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] disabled:opacity-30 whitespace-nowrap shrink-0",
                                      children: /* @__PURE__ */ a(mp, { className: "w-3 h-3 shrink-0" })
                                    }
                                  ),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": "下移积木",
                                      disabled: V === q.blocks.length - 1,
                                      onClick: () => H(V, 1),
                                      className: "rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] disabled:opacity-30 whitespace-nowrap shrink-0",
                                      children: /* @__PURE__ */ a(dp, { className: "w-3 h-3 shrink-0" })
                                    }
                                  ),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": O.visible ? "隐藏积木" : "显示积木",
                                      onClick: () => A(V, (oe) => ({ ...oe, visible: !oe.visible })),
                                      className: "rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                                      children: O.visible ? /* @__PURE__ */ a(Ba, { className: "w-3 h-3 shrink-0" }) : /* @__PURE__ */ a(kl, { className: "w-3 h-3 text-[var(--faint-foreground)] shrink-0" })
                                    }
                                  ),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": "删除积木",
                                      disabled: q.blocks.length <= 1,
                                      onClick: () => Ne(V),
                                      className: "rounded p-1 text-[var(--faint-foreground)] hover:bg-[var(--destructive-bg)] hover:text-[var(--destructive)] disabled:opacity-30 whitespace-nowrap shrink-0",
                                      children: /* @__PURE__ */ a(jo, { className: "w-3 h-3 shrink-0" })
                                    }
                                  )
                                ] })
                              ] }),
                              O.type === "headline" && /* @__PURE__ */ a(
                                "input",
                                {
                                  type: "text",
                                  value: O.text,
                                  onChange: (oe) => A(
                                    V,
                                    (le) => le.type === "headline" ? { ...le, text: oe.target.value } : le
                                  ),
                                  className: "w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                }
                              ),
                              O.type === "callout" && /* @__PURE__ */ a(
                                "textarea",
                                {
                                  rows: 2,
                                  value: O.text,
                                  onChange: (oe) => A(
                                    V,
                                    (le) => le.type === "callout" ? { ...le, text: oe.target.value } : le
                                  ),
                                  className: "w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                }
                              ),
                              O.type === "paragraph" && /* @__PURE__ */ a(
                                "textarea",
                                {
                                  rows: 2,
                                  value: O.text,
                                  onChange: (oe) => A(
                                    V,
                                    (le) => le.type === "paragraph" ? { ...le, text: oe.target.value } : le
                                  ),
                                  className: "w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                }
                              ),
                              O.type === "kv_table" && /* @__PURE__ */ a("div", { className: "space-y-1", children: O.rows.map((oe, le) => /* @__PURE__ */ s("div", { className: "grid grid-cols-[120px_1fr] gap-1.5", children: [
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: oe.key,
                                    onChange: (Ye) => A(V, (ae) => {
                                      if (ae.type !== "kv_table") return ae;
                                      const et = ae.rows.map(
                                        (yt, kt) => kt === le ? { ...yt, key: Ye.target.value } : yt
                                      );
                                      return { ...ae, rows: et };
                                    }),
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-[11px] text-[var(--foreground)]"
                                  }
                                ),
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: oe.value,
                                    onChange: (Ye) => A(V, (ae) => {
                                      if (ae.type !== "kv_table") return ae;
                                      const et = ae.rows.map(
                                        (yt, kt) => kt === le ? { ...yt, value: Ye.target.value } : yt
                                      );
                                      return { ...ae, rows: et };
                                    }),
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-[11px] text-[var(--foreground)]"
                                  }
                                )
                              ] }, le)) }),
                              O.type === "numbered_section" && /* @__PURE__ */ a(
                                "textarea",
                                {
                                  rows: 2,
                                  value: O.items.join(`
`),
                                  onChange: (oe) => A(
                                    V,
                                    (le) => le.type === "numbered_section" ? {
                                      ...le,
                                      items: oe.target.value.split(`
`).map((Ye) => Ye.trim()).filter(Boolean)
                                    } : le
                                  ),
                                  className: "w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                }
                              ),
                              O.type === "cta_button" && /* @__PURE__ */ s("div", { className: "grid grid-cols-2 gap-1.5", children: [
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: O.label,
                                    onChange: (oe) => A(
                                      V,
                                      (le) => le.type === "cta_button" ? { ...le, label: oe.target.value } : le
                                    ),
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                  }
                                ),
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "url",
                                    value: O.url,
                                    onChange: (oe) => A(
                                      V,
                                      (le) => le.type === "cta_button" ? { ...le, url: oe.target.value } : le
                                    ),
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                  }
                                )
                              ] }),
                              O.type === "bot_card_footer" && /* @__PURE__ */ s("div", { className: "grid grid-cols-2 gap-1.5", children: [
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: O.botName || "",
                                    onChange: (oe) => A(
                                      V,
                                      (le) => le.type === "bot_card_footer" ? { ...le, botName: oe.target.value } : le
                                    ),
                                    placeholder: "落款名",
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                  }
                                ),
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: O.mailbox || "",
                                    onChange: (oe) => A(
                                      V,
                                      (le) => le.type === "bot_card_footer" ? { ...le, mailbox: oe.target.value } : le
                                    ),
                                    placeholder: "落款邮箱",
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                  }
                                )
                              ] })
                            ]
                          },
                          O.id
                        )) }),
                        /* @__PURE__ */ s("div", { className: "flex items-center gap-2 pt-1", children: [
                          /* @__PURE__ */ a(
                            "select",
                            {
                              "aria-label": "新增积木类型",
                              value: Ce,
                              onChange: (O) => Ge(O.target.value),
                              className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs text-[var(--foreground)]",
                              children: Object.entries(Ps).map(([O, V]) => /* @__PURE__ */ a("option", { value: O, children: V }, O))
                            }
                          ),
                          /* @__PURE__ */ s(
                            "button",
                            {
                              type: "button",
                              onClick: Xe,
                              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                              children: [
                                /* @__PURE__ */ a(Mn, { className: "w-3 h-3 shrink-0" }),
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
                            onChange: (O) => fe(O.target.checked),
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
                            disabled: _,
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
                              onClick: () => Ke("desktop"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${Le === "desktop" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(oh, { className: "w-3.5 h-3.5 shrink-0" })
                            }
                          ),
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "手机端预览",
                              onClick: () => Ke("mobile"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${Le === "mobile" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(Ah, { className: "w-3.5 h-3.5 shrink-0" })
                            }
                          ),
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "浅色预览",
                              onClick: () => se("light"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${I === "light" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(Oh, { className: "w-3.5 h-3.5 shrink-0" })
                            }
                          ),
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "深色预览",
                              onClick: () => se("dark"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${I === "dark" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(sh, { className: "w-3.5 h-3.5 shrink-0" })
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
                          srcDoc: Je,
                          className: `flex-1 min-h-[360px] h-full rounded-[10px] border border-[var(--border)] bg-white shadow-sm transition-all ${Le === "mobile" ? "max-w-[340px]" : "w-full"}`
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
const Xh = ["top", "right", "bottom", "left"], Lr = Math.min, wr = Math.max, wa = Math.round, Kn = Math.floor, kr = (t) => ({
  x: t,
  y: t
}), Yh = {
  left: "right",
  right: "left",
  bottom: "top",
  top: "bottom"
};
function Pl(t, e, r) {
  return wr(t, Lr(e, r));
}
function Sr(t, e) {
  return typeof t == "function" ? t(e) : t;
}
function zr(t) {
  return t.split("-")[0];
}
function wn(t) {
  return t.split("-")[1];
}
function ui(t) {
  return t === "x" ? "y" : "x";
}
function fi(t) {
  return t === "y" ? "height" : "width";
}
function lr(t) {
  const e = t[0];
  return e === "t" || e === "b" ? "y" : "x";
}
function mi(t) {
  return ui(lr(t));
}
function Kh(t, e, r) {
  r === void 0 && (r = !1);
  const n = wn(t), o = mi(t), i = fi(o);
  let d = o === "x" ? n === (r ? "end" : "start") ? "right" : "left" : n === "start" ? "bottom" : "top";
  return e.reference[i] > e.floating[i] && (d = ka(d)), [d, ka(d)];
}
function Jh(t) {
  const e = ka(t);
  return [Do(t), e, Do(e)];
}
function Do(t) {
  return t.includes("start") ? t.replace("start", "end") : t.replace("end", "start");
}
const Is = ["left", "right"], Os = ["right", "left"], Qh = ["top", "bottom"], ev = ["bottom", "top"];
function tv(t, e, r) {
  switch (t) {
    case "top":
    case "bottom":
      return r ? e ? Os : Is : e ? Is : Os;
    case "left":
    case "right":
      return e ? Qh : ev;
    default:
      return [];
  }
}
function rv(t, e, r, n) {
  const o = wn(t);
  let i = tv(zr(t), r === "start", n);
  return o && (i = i.map((d) => d + "-" + o), e && (i = i.concat(i.map(Do)))), i;
}
function ka(t) {
  const e = zr(t);
  return Yh[e] + t.slice(e.length);
}
function nv(t) {
  var e, r, n, o;
  return {
    top: (e = t.top) != null ? e : 0,
    right: (r = t.right) != null ? r : 0,
    bottom: (n = t.bottom) != null ? n : 0,
    left: (o = t.left) != null ? o : 0
  };
}
function Rl(t) {
  return typeof t != "number" ? nv(t) : {
    top: t,
    right: t,
    bottom: t,
    left: t
  };
}
function Na(t) {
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
function $s(t, e, r) {
  let {
    reference: n,
    floating: o
  } = t;
  const i = lr(e), d = mi(e), l = fi(d), f = zr(e), u = i === "y", h = n.x + n.width / 2 - o.width / 2, b = n.y + n.height / 2 - o.height / 2, m = n[l] / 2 - o[l] / 2;
  let _;
  switch (f) {
    case "top":
      _ = {
        x: h,
        y: n.y - o.height
      };
      break;
    case "bottom":
      _ = {
        x: h,
        y: n.y + n.height
      };
      break;
    case "right":
      _ = {
        x: n.x + n.width,
        y: b
      };
      break;
    case "left":
      _ = {
        x: n.x - o.width,
        y: b
      };
      break;
    default:
      _ = {
        x: n.x,
        y: n.y
      };
  }
  const p = wn(e);
  return p && (_[d] += m * (p === "end" ? 1 : -1) * (r && u ? -1 : 1)), _;
}
async function av(t, e) {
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
    padding: _ = 0
  } = Sr(e, t), p = Rl(_), S = l[m ? b === "floating" ? "reference" : "floating" : b], E = Na(await i.getClippingRect({
    element: (r = await (i.isElement == null ? void 0 : i.isElement(S))) == null || r ? S : S.contextElement || await (i.getDocumentElement == null ? void 0 : i.getDocumentElement(l.floating)),
    boundary: u,
    rootBoundary: h,
    strategy: f
  })), P = b === "floating" ? {
    x: n,
    y: o,
    width: d.floating.width,
    height: d.floating.height
  } : d.reference, M = await (i.getOffsetParent == null ? void 0 : i.getOffsetParent(l.floating)), j = await (i.isElement == null ? void 0 : i.isElement(M)) && await (i.getScale == null ? void 0 : i.getScale(M)) || {
    x: 1,
    y: 1
  }, C = Na(i.convertOffsetParentRelativeRectToViewportRelativeRect ? await i.convertOffsetParentRelativeRectToViewportRelativeRect({
    elements: l,
    rect: P,
    offsetParent: M,
    strategy: f
  }) : P);
  return {
    top: (E.top - C.top + p.top) / j.y,
    bottom: (C.bottom - E.bottom + p.bottom) / j.y,
    left: (E.left - C.left + p.left) / j.x,
    right: (C.right - E.right + p.right) / j.x
  };
}
const ov = 50, iv = async (t, e, r) => {
  const {
    placement: n = "bottom",
    strategy: o = "absolute",
    middleware: i = [],
    platform: d
  } = r, l = d.detectOverflow ? d : {
    ...d,
    detectOverflow: av
  }, f = await (d.isRTL == null ? void 0 : d.isRTL(e));
  let u = await d.getElementRects({
    reference: t,
    floating: e,
    strategy: o
  }), {
    x: h,
    y: b
  } = $s(u, n, f), m = n, _ = 0;
  const p = {};
  for (let v = 0; v < i.length; v++) {
    const S = i[v];
    if (!S)
      continue;
    const {
      name: E,
      fn: P
    } = S, {
      x: M,
      y: j,
      data: C,
      reset: T
    } = await P({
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
      ...C
    }, T && _ < ov && (_++, typeof T == "object" && (T.placement && (m = T.placement), T.rects && (u = T.rects === !0 ? await d.getElementRects({
      reference: t,
      floating: e,
      strategy: o
    }) : T.rects), {
      x: h,
      y: b
    } = $s(u, m, f)), v = -1);
  }
  return {
    x: h,
    y: b,
    placement: m,
    strategy: o,
    middlewareData: p
  };
}, sv = (t) => ({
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
    } = Sr(t, e) || {};
    if (u == null)
      return {};
    const b = Rl(h), m = {
      x: r,
      y: n
    }, _ = mi(o), p = fi(_), v = await d.getDimensions(u), S = _ === "y", E = S ? "top" : "left", P = S ? "bottom" : "right", M = S ? "clientHeight" : "clientWidth", j = i.reference[p] + i.reference[_] - m[_] - i.floating[p], C = m[_] - i.reference[_], T = await (d.getOffsetParent == null ? void 0 : d.getOffsetParent(u));
    let R = T ? T[M] : 0;
    (!R || !await (d.isElement == null ? void 0 : d.isElement(T))) && (R = l.floating[M] || i.floating[p]);
    const D = j / 2 - C / 2, W = R / 2 - v[p] / 2 - 1, X = Lr(b[E], W), xe = Lr(b[P], W), B = R - v[p] - xe, fe = R / 2 - v[p] / 2 + D, q = Pl(X, fe, B), z = !f.arrow && wn(o) != null && fe !== q && i.reference[p] / 2 - (fe < X ? X : xe) - v[p] / 2 < 0, ie = z ? fe < X ? fe - X : fe - B : 0;
    return {
      [_]: m[_] + ie,
      data: {
        [_]: q,
        centerOffset: fe - q - ie,
        ...z && {
          alignmentOffset: ie
        }
      },
      reset: z
    };
  }
}), dv = function(t) {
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
        fallbackStrategy: _ = "bestFit",
        fallbackAxisSideDirection: p = "none",
        flipAlignment: v = !0,
        ...S
      } = Sr(t, e);
      if ((r = i.arrow) != null && r.alignmentOffset)
        return {};
      const E = zr(o), P = lr(l), M = zr(l) === l, j = await (f.isRTL == null ? void 0 : f.isRTL(u.floating)), C = m || (M || !v ? [ka(l)] : Jh(l)), T = p !== "none";
      !m && T && C.push(...rv(l, v, p, j));
      const R = [l, ...C], D = await f.detectOverflow(e, S), W = [];
      let X = ((n = i.flip) == null ? void 0 : n.overflows) || [];
      if (h && W.push(D[E]), b) {
        const q = Kh(o, d, j);
        W.push(D[q[0]], D[q[1]]);
      }
      if (X = [...X, {
        placement: o,
        overflows: W
      }], !W.every((q) => q <= 0)) {
        var xe, B;
        const q = (((xe = i.flip) == null ? void 0 : xe.index) || 0) + 1, z = R[q];
        if (z && (!(b === "alignment" ? P !== lr(z) : !1) || // We leave the current main axis only if every placement on that axis
        // overflows the main axis.
        X.every((Z) => lr(Z.placement) === P ? Z.overflows[0] > 0 : !0)))
          return {
            data: {
              index: q,
              overflows: X
            },
            reset: {
              placement: z
            }
          };
        let ie = (B = X.filter((me) => me.overflows[0] <= 0).sort((me, Z) => me.overflows[1] - Z.overflows[1])[0]) == null ? void 0 : B.placement;
        if (!ie)
          switch (_) {
            case "bestFit": {
              var fe;
              const me = (fe = X.filter((Z) => {
                if (T) {
                  const pe = lr(Z.placement);
                  return pe === P || // Create a bias to the `y` side axis due to horizontal
                  // reading directions favoring greater width.
                  pe === "y";
                }
                return !0;
              }).map((Z) => [Z.placement, Z.overflows.filter((pe) => pe > 0).reduce((pe, ne) => pe + ne, 0)]).sort((Z, pe) => Z[1] - pe[1])[0]) == null ? void 0 : fe[0];
              me && (ie = me);
              break;
            }
            case "initialPlacement":
              ie = l;
              break;
          }
        if (o !== ie)
          return {
            reset: {
              placement: ie
            }
          };
      }
      return {};
    }
  };
};
function Ms(t, e) {
  return {
    top: t.top - e.height,
    right: t.right - e.width,
    bottom: t.bottom - e.height,
    left: t.left - e.width
  };
}
function Bs(t) {
  return Xh.some((e) => t[e] >= 0);
}
const lv = function(t) {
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
      } = Sr(t, e);
      switch (o) {
        case "referenceHidden": {
          const d = await n.detectOverflow(e, {
            ...i,
            elementContext: "reference"
          }), l = Ms(d, r.reference);
          return {
            data: {
              referenceHiddenOffsets: l,
              referenceHidden: Bs(l)
            }
          };
        }
        case "escaped": {
          const d = await n.detectOverflow(e, {
            ...i,
            altBoundary: !0
          }), l = Ms(d, r.floating);
          return {
            data: {
              escapedOffsets: l,
              escaped: Bs(l)
            }
          };
        }
        default:
          return {};
      }
    }
  };
}, Il = /* @__PURE__ */ new Set(["left", "top"]);
async function cv(t, e) {
  const {
    placement: r,
    platform: n,
    elements: o
  } = t, i = await (n.isRTL == null ? void 0 : n.isRTL(o.floating)), d = zr(r), l = wn(r), f = lr(r) === "y", u = Il.has(d) ? -1 : 1, h = i && f ? -1 : 1, b = Sr(e, t);
  let {
    mainAxis: m,
    crossAxis: _,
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
  return l && typeof p == "number" && (_ = l === "end" ? p * -1 : p), f ? {
    x: _ * h,
    y: m * u
  } : {
    x: m * u,
    y: _ * h
  };
}
const uv = function(t) {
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
      } = e, f = await cv(e, t);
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
}, fv = function(t) {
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
          fn: (P) => {
            let {
              x: M,
              y: j
            } = P;
            return {
              x: M,
              y: j
            };
          }
        },
        ...u
      } = Sr(t, e), h = {
        x: r,
        y: n
      }, b = await i.detectOverflow(e, u), m = lr(o), _ = ui(m);
      let p = h[_], v = h[m];
      const S = (P, M) => Pl(M + b[P === "y" ? "top" : "left"], M, M - b[P === "y" ? "bottom" : "right"]);
      d && (p = S(_, p)), l && (v = S(m, v));
      const E = f.fn({
        ...e,
        [_]: p,
        [m]: v
      });
      return {
        ...E,
        data: {
          x: E.x - r,
          y: E.y - n,
          enabled: {
            [_]: d,
            [m]: l
          }
        }
      };
    }
  };
}, mv = function(t) {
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
      } = Sr(t, e), m = {
        x: o,
        y: i
      }, _ = lr(d), p = ui(_);
      let v = m[p], S = m[_];
      const E = Sr(u, e), P = typeof E == "number" ? {
        mainAxis: E,
        crossAxis: 0
      } : {
        mainAxis: (r = E.mainAxis) != null ? r : 0,
        crossAxis: (n = E.crossAxis) != null ? n : 0
      };
      if (h) {
        const C = p === "y" ? "height" : "width", T = l.reference[p] - l.floating[C] + P.mainAxis, R = l.reference[p] + l.reference[C] - P.mainAxis;
        v < T ? v = T : v > R && (v = R);
      }
      if (b) {
        var M, j;
        const C = p === "y" ? "width" : "height", T = Il.has(zr(d)), R = l.reference[_] - l.floating[C] + (T && ((M = f.offset) == null ? void 0 : M[_]) || 0) + (T ? 0 : P.crossAxis), D = l.reference[_] + l.reference[C] + (T ? 0 : ((j = f.offset) == null ? void 0 : j[_]) || 0) - (T ? P.crossAxis : 0);
        S < R ? S = R : S > D && (S = D);
      }
      return {
        [p]: v,
        [_]: S
      };
    }
  };
}, pv = function(t) {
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
      } = Sr(t, e), f = await o.detectOverflow(e, l), u = zr(r), h = wn(r), b = lr(r) === "y", {
        width: m,
        height: _
      } = n.floating;
      let p, v;
      u === "top" || u === "bottom" ? (p = u, v = h === (await (o.isRTL == null ? void 0 : o.isRTL(i.floating)) ? "start" : "end") ? "left" : "right") : (v = u, p = h === "end" ? "top" : "bottom");
      const S = _ - f.top - f.bottom, E = m - f.left - f.right, P = Lr(_ - f[p], S), M = Lr(m - f[v], E), j = e.middlewareData.shift, C = !j;
      let T = P, R = M;
      j != null && j.enabled.x && (R = E), j != null && j.enabled.y && (T = S), C && !h && (b ? R = m - 2 * wr(f.left, f.right) : T = _ - 2 * wr(f.top, f.bottom)), await d({
        ...e,
        availableWidth: R,
        availableHeight: T
      });
      const D = await o.getDimensions(i.floating);
      return m !== D.width || _ !== D.height ? {
        reset: {
          rects: !0
        }
      } : {};
    }
  };
};
function La() {
  return typeof window < "u";
}
function kn(t) {
  return Ol(t) ? (t.nodeName || "").toLowerCase() : "#document";
}
function Bt(t) {
  var e;
  return (t == null || (e = t.ownerDocument) == null ? void 0 : e.defaultView) || window;
}
function Ar(t) {
  var e;
  return (e = (Ol(t) ? t.ownerDocument : t.document) || window.document) == null ? void 0 : e.documentElement;
}
function Ol(t) {
  return La() ? t instanceof Node || t instanceof Bt(t).Node : !1;
}
function fr(t) {
  return La() ? t instanceof Element || t instanceof Bt(t).Element : !1;
}
function Fr(t) {
  return La() ? t instanceof HTMLElement || t instanceof Bt(t).HTMLElement : !1;
}
function js(t) {
  return !La() || typeof ShadowRoot > "u" ? !1 : t instanceof ShadowRoot || t instanceof Bt(t).ShadowRoot;
}
function za(t) {
  const {
    overflow: e,
    overflowX: r,
    overflowY: n,
    display: o
  } = mr(t);
  return /auto|scroll|overlay|hidden|clip/.test(e + n + r) && o !== "inline" && o !== "contents";
}
function hv(t) {
  return /^(table|td|th)$/.test(kn(t));
}
function Fa(t) {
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
const vv = /transform|translate|scale|rotate|perspective|filter/, bv = /paint|layout|strict|content/, qr = (t) => !!t && t !== "none";
let ao;
function pi(t) {
  const e = fr(t) ? mr(t) : t;
  return qr(e.transform) || qr(e.translate) || qr(e.scale) || qr(e.rotate) || qr(e.perspective) || !hi() && (qr(e.backdropFilter) || qr(e.filter)) || vv.test(e.willChange || "") || bv.test(e.contain || "");
}
function gv(t) {
  let e = tn(t);
  for (; Fr(e) && !jn(e); ) {
    if (pi(e))
      return e;
    if (Fa(e))
      return null;
    e = tn(e);
  }
  return null;
}
function hi() {
  return ao == null && (ao = typeof CSS < "u" && CSS.supports && CSS.supports("-webkit-backdrop-filter", "none")), ao;
}
function jn(t) {
  return /^(html|body|#document)$/.test(kn(t));
}
function mr(t) {
  return Bt(t).getComputedStyle(t);
}
function Ua(t) {
  return fr(t) ? {
    scrollLeft: t.scrollLeft,
    scrollTop: t.scrollTop
  } : {
    scrollLeft: t.scrollX,
    scrollTop: t.scrollY
  };
}
function tn(t) {
  if (kn(t) === "html")
    return t;
  const e = (
    // Step into the shadow DOM of the parent of a slotted node.
    t.assignedSlot || // DOM Element detected.
    t.parentNode || // ShadowRoot detected.
    js(t) && t.host || // Fallback.
    Ar(t)
  );
  return js(e) ? e.host : e;
}
function $l(t) {
  const e = tn(t);
  return jn(e) ? (t.ownerDocument || t).body : Fr(e) && za(e) ? e : $l(e);
}
function Dn(t, e, r) {
  var n;
  e === void 0 && (e = []), r === void 0 && (r = !0);
  const o = $l(t), i = o === ((n = t.ownerDocument) == null ? void 0 : n.body), d = Bt(o);
  if (i) {
    const l = Lo(d);
    return e.concat(d, d.visualViewport || [], za(o) ? o : [], l && r ? Dn(l) : []);
  } else
    return e.concat(o, Dn(o, [], r));
}
function Lo(t) {
  return t.parent && Object.getPrototypeOf(t.parent) ? t.frameElement : null;
}
function Ml(t) {
  const e = mr(t);
  let r = parseFloat(e.width) || 0, n = parseFloat(e.height) || 0;
  const o = Fr(t), i = o ? t.offsetWidth : r, d = o ? t.offsetHeight : n, l = wa(r) !== i || wa(n) !== d;
  return l && (r = i, n = d), {
    width: r,
    height: n,
    $: l
  };
}
function vi(t) {
  return fr(t) ? t : t.contextElement;
}
function hn(t) {
  const e = vi(t);
  if (!Fr(e))
    return kr(1);
  const r = e.getBoundingClientRect(), {
    width: n,
    height: o,
    $: i
  } = Ml(e);
  let d = (i ? wa(r.width) : r.width) / n, l = (i ? wa(r.height) : r.height) / o;
  return (!d || !Number.isFinite(d)) && (d = 1), (!l || !Number.isFinite(l)) && (l = 1), {
    x: d,
    y: l
  };
}
const xv = /* @__PURE__ */ kr(0);
function Bl(t) {
  const e = Bt(t);
  return !hi() || !e.visualViewport ? xv : {
    x: e.visualViewport.offsetLeft,
    y: e.visualViewport.offsetTop
  };
}
function yv(t, e, r) {
  return e === void 0 && (e = !1), !!r && e && r === Bt(t);
}
function rn(t, e, r, n) {
  e === void 0 && (e = !1), r === void 0 && (r = !1);
  const o = t.getBoundingClientRect(), i = vi(t);
  let d = kr(1);
  e && (n ? fr(n) && (d = hn(n)) : d = hn(t));
  const l = yv(i, r, n) ? Bl(i) : kr(0);
  let f = (o.left + l.x) / d.x, u = (o.top + l.y) / d.y, h = o.width / d.x, b = o.height / d.y;
  if (i && n) {
    const m = Bt(i), _ = fr(n) ? Bt(n) : n;
    let p = m, v = Lo(p);
    for (; v && _ !== p; ) {
      const S = hn(v), E = v.getBoundingClientRect(), P = mr(v), M = E.left + (v.clientLeft + parseFloat(P.paddingLeft)) * S.x, j = E.top + (v.clientTop + parseFloat(P.paddingTop)) * S.y;
      f *= S.x, u *= S.y, h *= S.x, b *= S.y, f += M, u += j, p = Bt(v), v = Lo(p);
    }
  }
  return Na({
    width: h,
    height: b,
    x: f,
    y: u
  });
}
function Va(t, e) {
  const r = Ua(t).scrollLeft;
  return e ? e.left + r : rn(Ar(t)).left + r;
}
function jl(t, e) {
  const r = t.getBoundingClientRect(), n = r.left + e.scrollLeft - Va(t, r), o = r.top + e.scrollTop;
  return {
    x: n,
    y: o
  };
}
function wv(t) {
  let {
    elements: e,
    rect: r,
    offsetParent: n,
    strategy: o
  } = t;
  const i = o === "fixed", d = Ar(n), l = e ? Fa(e.floating) : !1;
  if (n === d || l && i)
    return r;
  let f = {
    scrollLeft: 0,
    scrollTop: 0
  }, u = kr(1);
  const h = kr(0), b = Fr(n);
  if ((b || !i) && ((kn(n) !== "body" || za(d)) && (f = Ua(n)), b)) {
    const _ = rn(n);
    u = hn(n), h.x = _.x + n.clientLeft, h.y = _.y + n.clientTop;
  }
  const m = d && !b && !i ? jl(d, f) : kr(0);
  return {
    width: r.width * u.x,
    height: r.height * u.y,
    x: r.x * u.x - f.scrollLeft * u.x + h.x + m.x,
    y: r.y * u.y - f.scrollTop * u.y + h.y + m.y
  };
}
function kv(t) {
  return t.getClientRects ? Array.from(t.getClientRects()) : [];
}
function Nv(t) {
  const e = Ua(t), r = t.ownerDocument.body, n = wr(t.scrollWidth, t.clientWidth, r.scrollWidth, r.clientWidth), o = wr(t.scrollHeight, t.clientHeight, r.scrollHeight, r.clientHeight);
  let i = -e.scrollLeft + Va(t);
  const d = -e.scrollTop;
  return mr(r).direction === "rtl" && (i += wr(t.clientWidth, r.clientWidth) - n), {
    width: n,
    height: o,
    x: i,
    y: d
  };
}
const _v = 25;
function Cv(t, e, r) {
  r === void 0 && (r = "viewport");
  const n = r === "layoutViewport", o = Bt(t), i = Ar(t), d = o.visualViewport;
  let l = i.clientWidth, f = i.clientHeight, u = 0, h = 0;
  if (d) {
    const m = !hi() || e === "fixed";
    n ? m || (u = -d.offsetLeft, h = -d.offsetTop) : (l = d.width, f = d.height, m && (u = d.offsetLeft, h = d.offsetTop));
  }
  if (Va(i) <= 0) {
    const m = i.ownerDocument, _ = m.body, p = getComputedStyle(_), v = m.compatMode === "CSS1Compat" && parseFloat(p.marginLeft) + parseFloat(p.marginRight) || 0, S = Math.abs(i.clientWidth - _.clientWidth - v), E = getComputedStyle(i).scrollbarGutter === "stable both-edges" ? S / 2 : S;
    E <= _v && (l -= E);
  }
  return {
    width: l,
    height: f,
    x: u,
    y: h
  };
}
function Sv(t, e) {
  const r = rn(t, !0, e === "fixed"), n = r.top + t.clientTop, o = r.left + t.clientLeft, i = hn(t), d = t.clientWidth * i.x, l = t.clientHeight * i.y, f = o * i.x, u = n * i.y;
  return {
    width: d,
    height: l,
    x: f,
    y: u
  };
}
function Ds(t, e, r) {
  let n;
  if (e === "viewport" || e === "layoutViewport")
    n = Cv(t, r, e);
  else if (e === "document")
    n = Nv(Ar(t));
  else if (fr(e))
    n = Sv(e, r);
  else {
    const o = Bl(t);
    n = {
      x: e.x - o.x,
      y: e.y - o.y,
      width: e.width,
      height: e.height
    };
  }
  return Na(n);
}
function Ev(t, e) {
  const r = e.get(t);
  if (r)
    return r;
  let n = Dn(t, [], !1).filter((l) => fr(l) && kn(l) !== "body"), o = null;
  const i = mr(t).position === "fixed";
  let d = i ? tn(t) : t;
  for (; fr(d) && !jn(d); ) {
    const l = mr(d), f = pi(d), u = o ? o.position : i ? "fixed" : "";
    !f && (u === "fixed" || u === "absolute" && l.position === "static") ? n = n.filter((b) => b !== d) : o = l, d = tn(d);
  }
  return e.set(t, n), n;
}
function Tv(t) {
  let {
    element: e,
    boundary: r,
    rootBoundary: n,
    strategy: o
  } = t;
  const d = [...r === "clippingAncestors" ? Fa(e) ? [] : Ev(e, this._c) : [].concat(r), n], l = Ds(e, d[0], o);
  let f = l.top, u = l.right, h = l.bottom, b = l.left;
  for (let m = 1; m < d.length; m++) {
    const _ = Ds(e, d[m], o);
    f = wr(_.top, f), u = Lr(_.right, u), h = Lr(_.bottom, h), b = wr(_.left, b);
  }
  return {
    width: u - b,
    height: h - f,
    x: b,
    y: f
  };
}
function Av(t) {
  const {
    width: e,
    height: r
  } = Ml(t);
  return {
    width: e,
    height: r
  };
}
function Pv(t, e, r) {
  const n = Fr(e), o = Ar(e), i = r === "fixed", d = rn(t, !0, i, e);
  let l = {
    scrollLeft: 0,
    scrollTop: 0
  };
  const f = kr(0);
  if ((n || !i) && ((kn(e) !== "body" || za(o)) && (l = Ua(e)), n)) {
    const m = rn(e, !0, i, e);
    f.x = m.x + e.clientLeft, f.y = m.y + e.clientTop;
  }
  !n && o && (f.x = Va(o));
  const u = o && !n && !i ? jl(o, l) : kr(0), h = d.left + l.scrollLeft - f.x - u.x, b = d.top + l.scrollTop - f.y - u.y;
  return {
    x: h,
    y: b,
    width: d.width,
    height: d.height
  };
}
function oo(t) {
  return mr(t).position === "static";
}
function Ls(t, e) {
  if (!Fr(t) || mr(t).position === "fixed")
    return null;
  if (e)
    return e(t);
  let r = t.offsetParent;
  return Ar(t) === r && (r = r.ownerDocument.body), r;
}
function Dl(t, e) {
  const r = Bt(t);
  if (Fa(t))
    return r;
  if (!Fr(t)) {
    let o = tn(t);
    for (; o && !jn(o); ) {
      if (fr(o) && !oo(o))
        return o;
      o = tn(o);
    }
    return r;
  }
  let n = Ls(t, e);
  for (; n && hv(n) && oo(n); )
    n = Ls(n, e);
  return n && jn(n) && oo(n) && !pi(n) ? r : n || gv(t) || r;
}
const Rv = async function(t) {
  const e = this.getOffsetParent || Dl, r = this.getDimensions, n = await r(t.floating);
  return {
    reference: Pv(t.reference, await e(t.floating), t.strategy),
    floating: {
      x: 0,
      y: 0,
      width: n.width,
      height: n.height
    }
  };
};
function Iv(t) {
  return mr(t).direction === "rtl";
}
const Ov = {
  convertOffsetParentRelativeRectToViewportRelativeRect: wv,
  getDocumentElement: Ar,
  getClippingRect: Tv,
  getOffsetParent: Dl,
  getElementRects: Rv,
  getClientRects: kv,
  getDimensions: Av,
  getScale: hn,
  isElement: fr,
  isRTL: Iv
};
function Ll(t, e) {
  return t.x === e.x && t.y === e.y && t.width === e.width && t.height === e.height;
}
function $v(t, e, r) {
  let n = null, o;
  const i = Ar(t);
  function d() {
    var h;
    clearTimeout(o), (h = n) == null || h.disconnect(), n = null;
  }
  function l(h, b) {
    h === void 0 && (h = !1), b === void 0 && (b = 1), d();
    const m = t.getBoundingClientRect(), {
      left: _,
      top: p,
      width: v,
      height: S
    } = m;
    if (h || e(), !v || !S)
      return;
    const E = Kn(p), P = Kn(i.clientWidth - (_ + v)), M = Kn(i.clientHeight - (p + S)), j = Kn(_), T = {
      rootMargin: -E + "px " + -P + "px " + -M + "px " + -j + "px",
      threshold: wr(0, Lr(1, b)) || 1
    };
    let R = !0;
    function D(W) {
      const X = W[0].intersectionRatio;
      if (!Ll(m, t.getBoundingClientRect()))
        return l();
      if (X !== b) {
        if (!R)
          return l();
        X ? l(!1, X) : o = setTimeout(() => {
          l(!1, 1e-7);
        }, 1e3);
      }
      R = !1;
    }
    try {
      n = new IntersectionObserver(D, {
        ...T,
        // Handle <iframe>s
        root: i.ownerDocument
      });
    } catch {
      n = new IntersectionObserver(D, T);
    }
    n.observe(t);
  }
  const f = Bt(t), u = () => l(r);
  return f.addEventListener("resize", u), l(!0), () => {
    f.removeEventListener("resize", u), d();
  };
}
function Mv(t, e, r, n) {
  n === void 0 && (n = {});
  const {
    ancestorScroll: o = !0,
    ancestorResize: i = !0,
    elementResize: d = typeof ResizeObserver == "function",
    layoutShift: l = typeof IntersectionObserver == "function",
    animationFrame: f = !1
  } = n, u = vi(t), h = o || i ? [...u ? Dn(u) : [], ...e ? Dn(e) : []] : [];
  h.forEach((E) => {
    o && E.addEventListener("scroll", r), i && E.addEventListener("resize", r);
  });
  const b = u && l ? $v(u, r, i) : null;
  let m = -1, _ = null;
  d && (_ = new ResizeObserver((E) => {
    let [P] = E;
    P && P.target === u && _ && e && (_.unobserve(e), cancelAnimationFrame(m), m = requestAnimationFrame(() => {
      var M;
      (M = _) == null || M.observe(e);
    })), r();
  }), u && !f && _.observe(u), e && _.observe(e));
  let p, v = f ? rn(t) : null;
  f && S();
  function S() {
    const E = rn(t);
    v && !Ll(v, E) && r(), v = E, p = requestAnimationFrame(S);
  }
  return r(), () => {
    var E;
    h.forEach((P) => {
      o && P.removeEventListener("scroll", r), i && P.removeEventListener("resize", r);
    }), b == null || b(), (E = _) == null || E.disconnect(), _ = null, f && cancelAnimationFrame(p);
  };
}
const Bv = uv, jv = fv, Dv = dv, Lv = pv, zv = lv, zs = sv, Fv = mv, Uv = (t, e, r) => {
  const n = /* @__PURE__ */ new Map(), o = r ?? {}, i = {
    ...Ov,
    ...o.platform,
    _c: n
  };
  return iv(t, e, {
    ...o,
    platform: i
  });
};
var Vv = typeof document < "u", Hv = function() {
}, ia = Vv ? wc : Hv;
function _a(t, e) {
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
        if (!_a(t[n], e[n]))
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
      if (!(i === "_owner" && t.$$typeof) && !_a(t[i], e[i]))
        return !1;
    }
    return !0;
  }
  return t !== t && e !== e;
}
function zl(t) {
  return typeof window > "u" ? 1 : (t.ownerDocument.defaultView || window).devicePixelRatio || 1;
}
function Fs(t, e) {
  const r = zl(t);
  return Math.round(e * r) / r;
}
function io(t) {
  const e = y.useRef(t);
  return ia(() => {
    e.current = t;
  }), e;
}
function Wv(t) {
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
  } = t, [h, b] = y.useState({
    x: 0,
    y: 0,
    strategy: r,
    placement: e,
    middlewareData: {},
    isPositioned: !1
  }), [m, _] = y.useState(n);
  _a(m, n) || _(n);
  const [p, v] = y.useState(null), [S, E] = y.useState(null), P = y.useCallback((Z) => {
    Z !== T.current && (T.current = Z, v(Z));
  }, []), M = y.useCallback((Z) => {
    Z !== R.current && (R.current = Z, E(Z));
  }, []), j = i || p, C = d || S, T = y.useRef(null), R = y.useRef(null), D = y.useRef(h), W = f != null, X = io(f), xe = io(o), B = io(u), fe = y.useCallback(() => {
    if (!T.current || !R.current)
      return;
    const Z = {
      placement: e,
      strategy: r,
      middleware: m
    };
    xe.current && (Z.platform = xe.current), Uv(T.current, R.current, Z).then((pe) => {
      const ne = {
        ...pe,
        // The floating element's position may be recomputed while it's closed
        // but still mounted (such as when transitioning out). To ensure
        // `isPositioned` will be `false` initially on the next open, avoid
        // setting it to `true` when `open === false` (must be specified).
        isPositioned: B.current !== !1
      };
      q.current && !_a(D.current, ne) && (D.current = ne, Ho.flushSync(() => {
        b(ne);
      }));
    });
  }, [m, e, r, xe, B]);
  ia(() => {
    u === !1 && D.current.isPositioned && (D.current.isPositioned = !1, b((Z) => ({
      ...Z,
      isPositioned: !1
    })));
  }, [u]);
  const q = y.useRef(!1);
  ia(() => (q.current = !0, () => {
    q.current = !1;
  }), []), ia(() => {
    if (j && (T.current = j), C && (R.current = C), j && C) {
      if (X.current)
        return X.current(j, C, fe);
      fe();
    }
  }, [j, C, fe, X, W]);
  const z = y.useMemo(() => ({
    reference: T,
    floating: R,
    setReference: P,
    setFloating: M
  }), [P, M]), ie = y.useMemo(() => ({
    reference: j,
    floating: C
  }), [j, C]), me = y.useMemo(() => {
    const Z = {
      position: r,
      left: 0,
      top: 0
    };
    if (!ie.floating)
      return Z;
    const pe = Fs(ie.floating, h.x), ne = Fs(ie.floating, h.y);
    return l ? {
      ...Z,
      transform: "translate(" + pe + "px, " + ne + "px)",
      ...zl(ie.floating) >= 1.5 && {
        willChange: "transform"
      }
    } : {
      position: r,
      left: pe,
      top: ne
    };
  }, [r, l, ie.floating, h.x, h.y]);
  return y.useMemo(() => ({
    ...h,
    update: fe,
    refs: z,
    elements: ie,
    floatingStyles: me
  }), [h, fe, z, ie, me]);
}
const qv = (t) => {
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
      return n && e(n) ? n.current != null ? zs({
        element: n.current,
        padding: o
      }).fn(r) : {} : n ? zs({
        element: n,
        padding: o
      }).fn(r) : {};
    }
  };
}, Zv = (t, e) => {
  const r = Bv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, Gv = (t, e) => {
  const r = jv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, Xv = (t, e) => ({
  fn: Fv(t).fn,
  options: [t, e]
}), Yv = (t, e) => {
  const r = Dv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, Kv = (t, e) => {
  const r = Lv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, Jv = (t, e) => {
  const r = zv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, Qv = (t, e) => {
  const r = qv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
};
var eb = Object.defineProperty, tb = (t, e) => eb(t, "name", { value: e, configurable: !0 }), rb = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ tb(function(e, r) {
    const { children: n, width: o = 10, height: i = 5, ...d } = e;
    return /* @__PURE__ */ a(
      hr.svg,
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
), nb = Object.defineProperty, ab = (t, e) => nb(t, "name", { value: e, configurable: !0 });
function Fl(t) {
  const [e, r] = y.useState(void 0);
  return Mt(() => {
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
ab(Fl, "useSize");
var ob = Object.defineProperty, Nr = (t, e) => ob(t, "name", { value: e, configurable: !0 }), Us = {
  Partial: "partial"
}, Vs = {
  Optimized: "optimized",
  Always: "always"
}, Ul = "Popper", [Vl, Hl] = /* @__PURE__ */ Ra(Ul), [ib, Wl] = Vl(Ul), sb = /* @__PURE__ */ Nr((t) => {
  const { __scopePopper: e, children: r } = t, [n, o] = y.useState(null), [i, d] = y.useState(void 0);
  return /* @__PURE__ */ a(
    ib,
    {
      scope: e,
      anchor: n,
      onAnchorChange: o,
      placementState: i,
      setPlacementState: d,
      children: r
    }
  );
}, "Popper"), db = "PopperAnchor", lb = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ Nr(function(e, r) {
    const { __scopePopper: n, virtualRef: o, ...i } = e, d = Wl(db, n), l = y.useRef(null), f = d.onAnchorChange, u = y.useCallback(
      (v) => {
        l.current = v, v && f(v);
      },
      [f]
    ), h = nr(r, u), b = y.useRef(null);
    y.useEffect(() => {
      if (!o)
        return;
      const v = b.current;
      b.current = o.current, v !== b.current && f(b.current);
    });
    const m = d.placementState && Ha(d.placementState), _ = m == null ? void 0 : m[0], p = m == null ? void 0 : m[1];
    return o ? null : /* @__PURE__ */ a(
      hr.div,
      {
        "data-radix-popper-side": _,
        "data-radix-popper-align": p,
        ...i,
        ref: h
      }
    );
  }, "PopperAnchor")
), ql = "PopperContent", [cb, ub] = Vl(ql), fb = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ Nr(function(e, r) {
    var Ge, ue, je, te, Me, Qe, Se;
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
      sticky: m = Us.Partial,
      hideWhenDetached: _ = !1,
      updatePositionStrategy: p = Vs.Optimized,
      onPlaced: v,
      ...S
    } = e, E = Wl(ql, n), [P, M] = y.useState(null), j = nr(r, M), [C, T] = y.useState(null), R = Fl(C), D = (R == null ? void 0 : R.width) ?? 0, W = (R == null ? void 0 : R.height) ?? 0, X = o + (d !== "center" ? "-" + d : ""), xe = typeof b == "number" ? b : { top: 0, right: 0, bottom: 0, left: 0, ...b }, B = Array.isArray(h) ? h : [h], fe = B.length > 0, q = {
      padding: xe,
      boundary: B.filter(Zl),
      // with `strategy: 'fixed'`, this is the only way to get it to respect boundaries
      altBoundary: fe
    }, { refs: z, floatingStyles: ie, placement: me, isPositioned: Z, middlewareData: pe } = Wv({
      // default to `fixed` strategy so users don't have to pick and we also avoid focus scroll issues
      strategy: "fixed",
      placement: X,
      whileElementsMounted: /* @__PURE__ */ Nr((...J) => Mv(...J, {
        animationFrame: p === Vs.Always
      }), "whileElementsMounted"),
      elements: {
        reference: E.anchor
      },
      middleware: [
        Zv({ mainAxis: i + W, alignmentAxis: l }),
        u && Gv({
          mainAxis: !0,
          crossAxis: !1,
          // Spread rather than passing `limiter: undefined`, which
          // `exactOptionalPropertyTypes` rejects for Floating UI's optional option.
          ...m === Us.Partial ? { limiter: Xv() } : {},
          ...q
        }),
        u && Yv({ ...q }),
        Kv({
          ...q,
          apply: /* @__PURE__ */ Nr(({ elements: J, rects: A, availableWidth: H, availableHeight: Ne }) => {
            const { width: Xe, height: Je } = A.reference, ot = J.floating.style;
            ot.setProperty("--radix-popper-available-width", `${H}px`), ot.setProperty("--radix-popper-available-height", `${Ne}px`), ot.setProperty("--radix-popper-anchor-width", `${Xe}px`), ot.setProperty("--radix-popper-anchor-height", `${Je}px`);
          }, "apply")
        }),
        C && Qv({ element: C, padding: f }),
        vb({ arrowWidth: D, arrowHeight: W }),
        _ && // `hide` detects whether the anchor (reference) is clipped, so when
        // no explicit `collisionBoundary` is set we omit `boundary` entirely
        // and fall back to Floating UI's default clipping ancestors (e.g. a
        // scrollable menu). This lets an occluded submenu hide once its anchor
        // scrolls out of view (#3237). The collision/size middlewares
        // deliberately keep the viewport-based default to avoid clamping
        // content rendered inside transformed or overflow-clipping portal
        // containers. The key is omitted rather than set to `undefined`
        // because `exactOptionalPropertyTypes` rejects the explicit value.
        Jv(
          fe ? { strategy: "referenceHidden", ...q } : {
            strategy: "referenceHidden",
            padding: q.padding,
            altBoundary: q.altBoundary
          }
        )
      ]
    }), ne = E.setPlacementState;
    Mt(() => (ne(me), () => {
      ne(void 0);
    }), [me, ne]);
    const [Ze, _e] = Ha(me), Oe = en(v);
    Mt(() => {
      Z && (Oe == null || Oe());
    }, [Z, Oe]);
    const Le = (Ge = pe.arrow) == null ? void 0 : Ge.x, Ke = (ue = pe.arrow) == null ? void 0 : ue.y, I = ((je = pe.arrow) == null ? void 0 : je.centerOffset) !== 0, [se, Ce] = y.useState();
    return Mt(() => {
      P && Ce(window.getComputedStyle(P).zIndex);
    }, [P]), /* @__PURE__ */ a(
      "div",
      {
        ref: z.setFloating,
        "data-radix-popper-content-wrapper": "",
        style: {
          ...ie,
          transform: Z ? ie.transform : "translate(0, -200%)",
          // keep off the page when measuring
          minWidth: "max-content",
          zIndex: se,
          "--radix-popper-transform-origin": [
            (te = pe.transformOrigin) == null ? void 0 : te.x,
            (Me = pe.transformOrigin) == null ? void 0 : Me.y
          ].join(" "),
          // hide the content if using the hide middleware and should be hidden
          // set visibility to hidden and disable pointer events so the UI behaves
          // as if the PopperContent isn't there at all
          ...((Qe = pe.hide) == null ? void 0 : Qe.referenceHidden) && {
            visibility: "hidden",
            pointerEvents: "none"
          }
        },
        dir: e.dir,
        children: /* @__PURE__ */ a(
          cb,
          {
            scope: n,
            placedSide: Ze,
            placedAlign: _e,
            onArrowChange: T,
            arrowX: Le,
            arrowY: Ke,
            shouldHideArrow: I,
            children: /* @__PURE__ */ a(
              hr.div,
              {
                "data-side": Ze,
                "data-align": _e,
                ...S,
                ref: j,
                style: {
                  ...S.style,
                  // if the PopperContent hasn't been placed yet (not all
                  // measurements done) we prevent animations so that users'
                  // animations don't kick in too early from the wrong sides.
                  animation: Z ? (Se = S.style) == null ? void 0 : Se.animation : "none"
                }
              }
            )
          }
        )
      }
    );
  }, "PopperContent")
), mb = "PopperArrow", pb = {
  top: "bottom",
  right: "left",
  bottom: "top",
  left: "right"
}, hb = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ Nr(function(e, r) {
    const { __scopePopper: n, ...o } = e, i = ub(mb, n), d = pb[i.placedSide];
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
            rb,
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
function Zl(t) {
  return t !== null;
}
Nr(Zl, "isNotNull");
var vb = /* @__PURE__ */ Nr((t) => ({
  name: "transformOrigin",
  options: t,
  fn(e) {
    var S, E, P;
    const { placement: r, rects: n, middlewareData: o } = e, d = ((S = o.arrow) == null ? void 0 : S.centerOffset) !== 0, l = d ? 0 : t.arrowWidth, f = d ? 0 : t.arrowHeight, [u, h] = Ha(r), b = { start: "0%", center: "50%", end: "100%" }[h], m = (((E = o.arrow) == null ? void 0 : E.x) ?? 0) + l / 2, _ = (((P = o.arrow) == null ? void 0 : P.y) ?? 0) + f / 2;
    let p = "", v = "";
    return u === "bottom" ? (p = d ? b : `${m}px`, v = `${-f}px`) : u === "top" ? (p = d ? b : `${m}px`, v = `${n.floating.height + f}px`) : u === "right" ? (p = `${-f}px`, v = d ? b : `${_}px`) : u === "left" && (p = `${n.floating.width + f}px`, v = d ? b : `${_}px`), { data: { x: p, y: v } };
  }
}), "transformOrigin");
function Ha(t) {
  const [e, r = "center"] = t.split("-");
  return [e, r];
}
Nr(Ha, "getSideAndAlignFromPlacement");
var bb = Object.defineProperty, vr = (t, e) => bb(t, "name", { value: e, configurable: !0 }), bi = "Popover", [Gl, mg] = /* @__PURE__ */ Ra(bi, [
  Hl
]), Wa = Hl(), [gb, Nn] = Gl(bi), xb = /* @__PURE__ */ vr((t) => {
  const {
    __scopePopover: e,
    children: r,
    open: n,
    defaultOpen: o,
    onOpenChange: i,
    modal: d = !1
  } = t, l = Wa(e), f = y.useRef(null), [u, h] = y.useState(!1), [b, m] = y.useState(0), [_, p] = y.useState(0), [v, S] = Xo({
    prop: n,
    defaultProp: o ?? !1,
    onChange: i,
    caller: bi
  });
  return /* @__PURE__ */ a(sb, { ...l, children: /* @__PURE__ */ a(
    gb,
    {
      scope: e,
      contentId: mn(),
      titleId: mn(),
      descriptionId: mn(),
      titlePresent: b > 0,
      descriptionPresent: _ > 0,
      setTitleCount: m,
      setDescriptionCount: p,
      triggerRef: f,
      open: v,
      onOpenChange: S,
      onOpenToggle: y.useCallback(() => S((E) => !E), [S]),
      hasCustomAnchor: u,
      onCustomAnchorAdd: y.useCallback(() => h(!0), []),
      onCustomAnchorRemove: y.useCallback(() => h(!1), []),
      modal: d,
      children: r
    }
  ) });
}, "Popover"), yb = "PopoverTrigger", wb = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ vr(function(e, r) {
    const { __scopePopover: n, ...o } = e, i = Nn(yb, n), d = Wa(n), l = nr(r, i.triggerRef), f = /* @__PURE__ */ a(
      hr.button,
      {
        type: "button",
        "aria-haspopup": "dialog",
        "aria-expanded": i.open,
        "aria-controls": i.open ? i.contentId : void 0,
        "data-state": gi(i.open),
        ...o,
        ref: l,
        onClick: qt(e.onClick, i.onOpenToggle)
      }
    );
    return i.hasCustomAnchor ? f : /* @__PURE__ */ a(lb, { asChild: !0, ...d, children: f });
  }, "PopoverTrigger")
), Xl = "PopoverPortal", [kb, Nb] = Gl(Xl, {
  forceMount: void 0
}), _b = /* @__PURE__ */ vr((t) => {
  const { __scopePopover: e, forceMount: r, children: n, container: o } = t, i = Nn(Xl, e);
  return /* @__PURE__ */ a(kb, { scope: e, forceMount: r, children: /* @__PURE__ */ a(Hn, { present: r || i.open, children: /* @__PURE__ */ a(tl, { asChild: !0, container: o, children: n }) }) });
}, "PopoverPortal"), Ln = "PopoverContent", Cb = /* @__PURE__ */ y.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ vr(function(e, r) {
    const n = Nb(Ln, e.__scopePopover), { forceMount: o = n.forceMount, ...i } = e, d = Nn(Ln, e.__scopePopover);
    return /* @__PURE__ */ a(Hn, { present: o || d.open, children: d.modal ? /* @__PURE__ */ a(Eb, { ...i, ref: r }) : /* @__PURE__ */ a(Tb, { ...i, ref: r }) });
  }, "PopoverContent")
), Sb = /* @__PURE__ */ Ia("PopoverContent.RemoveScroll"), Eb = /* @__PURE__ */ y.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ vr(function(e, r) {
    const n = Nn(Ln, e.__scopePopover), o = y.useRef(null), i = nr(r, o), d = y.useRef(!1), { nodes: l, registry: f } = Qo();
    return y.useEffect(() => {
      const u = o.current;
      if (u) {
        const h = u.ownerDocument;
        return Ma(/* @__PURE__ */ new Set([u]), h.body);
      }
    }, []), /* @__PURE__ */ a(
      ri,
      {
        as: Sb,
        allowPinchZoom: !0,
        shards: y.useMemo(
          () => [o, ...l.map((u) => ({ current: u }))],
          [o, l]
        ),
        children: /* @__PURE__ */ a(
          Yl,
          {
            ...e,
            ref: i,
            branchNodes: l,
            branchRegistry: f,
            trapFocus: n.open,
            disableOutsidePointerEvents: !0,
            onCloseAutoFocus: qt(e.onCloseAutoFocus, (u) => {
              var h;
              u.preventDefault(), d.current || (h = n.triggerRef.current) == null || h.focus();
            }),
            onPointerDownOutside: qt(
              e.onPointerDownOutside,
              (u) => {
                const h = u.detail.originalEvent, b = h.button === 0 && h.ctrlKey === !0, m = h.button === 2 || b;
                d.current = m;
              },
              { checkForDefaultPrevented: !1 }
            ),
            onFocusOutside: qt(
              e.onFocusOutside,
              (u) => u.preventDefault(),
              { checkForDefaultPrevented: !1 }
            )
          }
        )
      }
    );
  }, "PopoverContentModal")
), Tb = /* @__PURE__ */ y.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ vr(function(e, r) {
    const n = Nn(Ln, e.__scopePopover), o = y.useRef(!1), i = y.useRef(!1);
    return /* @__PURE__ */ a(
      Yl,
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
), Yl = /* @__PURE__ */ y.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ vr(function(e, r) {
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
      branchNodes: _,
      branchRegistry: p,
      ...v
    } = e, S = Nn(Ln, n), E = Wa(n), [P, M] = y.useState(null), j = nr(r, M);
    return Gd(P), Oa(), /* @__PURE__ */ a(Jo, { registry: p, children: /* @__PURE__ */ a(
      qd,
      {
        asChild: !0,
        loop: !0,
        trapped: o,
        branches: _,
        onMountAutoFocus: i,
        onUnmountAutoFocus: d,
        children: /* @__PURE__ */ a(
          Ud,
          {
            asChild: !0,
            disableOutsidePointerEvents: l,
            onInteractOutside: b,
            onEscapeKeyDown: f,
            onPointerDownOutside: u,
            onFocusOutside: h,
            onDismiss: () => S.onOpenChange(!1),
            deferPointerDownOutside: !0,
            children: /* @__PURE__ */ a(
              fb,
              {
                "data-state": gi(S.open),
                role: "dialog",
                id: S.contentId,
                "aria-labelledby": S.titlePresent ? S.titleId : void 0,
                "aria-describedby": S.descriptionPresent ? Kl(m, S.descriptionId) : m,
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
), Ab = /* @__PURE__ */ y.forwardRef(
  /* @__PURE__ */ vr(function(e, r) {
    const { __scopePopover: n, ...o } = e, i = Wa(n);
    return /* @__PURE__ */ a(hb, { ...i, ...o, ref: r });
  }, "PopoverArrow")
);
function gi(t) {
  return t ? "open" : "closed";
}
vr(gi, "getState");
function Kl(...t) {
  const e = /* @__PURE__ */ new Set();
  for (const r of t)
    if (typeof r == "string")
      for (const n of String(r).trim().split(/\s+/))
        n && e.add(n);
  return e.size > 0 ? Array.from(e).join(" ") : void 0;
}
vr(Kl, "concatAriaDescribedby");
function Pb(t) {
  switch (t) {
    case "synced":
      return {
        text: "已同步",
        cls: "bg-[var(--success-bg)] text-[var(--success-fg)] border-[var(--success-border)]",
        icon: /* @__PURE__ */ a(Xr, { className: "w-3.5 h-3.5 text-[var(--success)] shrink-0" })
      };
    case "syncing":
      return {
        text: "同步中",
        cls: "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]",
        icon: /* @__PURE__ */ a(Bn, { className: "w-3.5 h-3.5 text-[var(--tone-sky)] animate-spin shrink-0" })
      };
    case "lagging":
      return {
        text: "存在滞后",
        cls: "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)]",
        icon: /* @__PURE__ */ a(Oo, { className: "w-3.5 h-3.5 text-[var(--warning)] shrink-0" })
      };
    case "stale":
      return {
        text: "较长时间未更新",
        cls: "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)]",
        icon: /* @__PURE__ */ a(Oo, { className: "w-3.5 h-3.5 text-[var(--warning)] shrink-0" })
      };
    case "error":
      return {
        text: "同步异常",
        cls: "bg-[var(--destructive-bg)] text-[var(--destructive-fg)] border-[var(--destructive-border)]",
        icon: /* @__PURE__ */ a(gn, { className: "w-3.5 h-3.5 text-[var(--destructive)] shrink-0" })
      };
  }
}
const Hs = "邮箱未开通", so = "当前登录邮箱尚未开通企业邮局，未同步收发目录；可切换名下已开通的协作 Bot 邮箱使用，或联系管理员开通";
function Rb(t) {
  return t.overallState === "error" && (t.summaryText.includes("尚未开通企业邮局") || t.directories.some((e) => e.detail.includes("尚未开通企业邮局")));
}
function Ib({
  syncHealth: t,
  onRefresh: e,
  compact: r = !1,
  theme: n,
  hostTokensInherited: o = !1
}) {
  const i = t.overallState !== "synced", d = t.overallState === "error", l = Rb(t), f = n ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), u = l ? Hs : r ? d ? "连接异常" : i ? "同步滞后" : t.summaryText : t.summaryText, h = l ? so : `邮箱同步状态：${t.summaryText}`, b = l ? `${Hs}：${so}` : "邮箱同步状态";
  return /* @__PURE__ */ s(xb, { children: [
    /* @__PURE__ */ a(wb, { asChild: !0, children: r && !i ? /* @__PURE__ */ s(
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
        "aria-label": b,
        className: `inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium border ${r ? "h-7" : ""} ${l ? "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)] hover:opacity-90" : d ? "bg-[var(--destructive-bg)] text-[var(--destructive-fg)] border-[var(--destructive-border)] hover:opacity-90" : i ? "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)] hover:opacity-90" : "bg-[var(--muted)] text-[var(--muted-foreground)] border-[var(--border)] hover:bg-[var(--secondary)]"}`,
        children: [
          l ? /* @__PURE__ */ a(
            gn,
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
    /* @__PURE__ */ a(_b, { children: /* @__PURE__ */ a(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": f,
        "data-host-tokens": o ? "inherited" : "fallback",
        children: /* @__PURE__ */ s(
          Cb,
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
              l ? /* @__PURE__ */ a(
                "div",
                {
                  "data-testid": "sync-health-unprovisioned-guide",
                  className: "mb-3 rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-2.5 text-[12px] leading-relaxed text-[var(--warning-fg)]",
                  children: so
                }
              ) : i ? /* @__PURE__ */ a(
                "div",
                {
                  className: `mb-3 rounded-[10px] border p-2.5 text-[12px] leading-relaxed ${d ? "border-[var(--destructive-border)] bg-[var(--destructive-bg)] text-[var(--destructive-fg)]" : "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]"}`,
                  children: t.summaryText
                }
              ) : null,
              /* @__PURE__ */ a("div", { className: "space-y-2", children: t.directories.map((m) => {
                const _ = l && m.state === "error" ? {
                  text: "未开通",
                  cls: "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)]",
                  icon: /* @__PURE__ */ a(gn, { className: "w-3.5 h-3.5 text-[var(--warning)] shrink-0" })
                } : Pb(m.state);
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
                            className: `inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 ${_.cls}`,
                            children: [
                              _.icon,
                              _.text,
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
              /* @__PURE__ */ a(Ab, { className: "fill-[var(--popover)]" })
            ]
          }
        )
      }
    ) })
  ] });
}
const Ob = 80, xi = /[\r\n\x00-\x1F\x7F\u2028\u2029]/, $b = /^(?:local[-_]?user[-_]?|usr[-_]|user[-_]|uid[-_]|prn[-_]|acct[-_]|member[-_]|cuid[-_]|tl\d*[-_]|sso:)/i, Mb = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, Bb = /^[0-9a-f]{32}$/i, Jl = /(?:^|[^0-9a-f])(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})(?=$|[^0-9a-f])/i, Ws = /\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})\b/gi, jb = /^\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})\s*(?:[(（<]\s*([^)）>]+?)\s*[)）>])?\s*$/i, Db = /^\s*((?:local[-_]?user[-_]?|usr[-_]|user[-_]|uid[-_]|prn[-_]|acct[-_]|member[-_]|cuid[-_]|tl\d*[-_])[a-z0-9._:@-]*)\s*(?:[(（<]\s*([^)）>]+?)\s*[)）>])?\s*$/i;
function zo(t, e = Ob) {
  const r = Array.from(t);
  return r.length > e ? r.slice(0, e).join("").trim() : t.trim();
}
function Br(t, e) {
  if (typeof t != "string" || xi.test(t)) return !0;
  const r = t.trim();
  if (!r || $b.test(r) || Mb.test(r) || Bb.test(r) || Jl.test(r)) return !0;
  const n = e == null ? void 0 : e.trim();
  return !!(n && r.toLowerCase() === n.toLowerCase() && /^[a-z0-9._:@-]+$/i.test(r) && /[\d_-]/.test(r));
}
function fn(t, e) {
  if (Br(t, e))
    return "本人";
  const r = zo(t.trim());
  return !r || Br(r, e) ? "本人" : r;
}
function Zr(t) {
  const e = (t == null ? void 0 : t.trim()) ?? "";
  if (!e || xi.test(e)) return "企业成员";
  const r = e.indexOf("@");
  if (r > 0) {
    const n = e.slice(0, r).trim();
    return n && !Br(n) ? e : "企业成员";
  }
  return Br(e) ? "企业成员" : e;
}
function sa(t, e) {
  if (typeof t != "string" || xi.test(t))
    return Zr(e);
  const r = t.trim();
  if (!r)
    return Zr(e);
  if (r.startsWith("发往 ")) {
    const l = r.slice(3).trim(), f = sa(l, e);
    return zo(`发往 ${f}`);
  }
  const n = r.match(jb);
  if (n)
    return Zr(n[2] || e);
  const o = r.match(Db);
  if (o)
    return Zr(o[2] || e);
  let i = r;
  if (Jl.test(r)) {
    const l = Zr(e), f = r.replace(Ws, "").replace(/\s{2,}/g, " ").trim();
    if (!f || /^(?:user|usr|uid|member|acct|local[-_]?user|id)$/i.test(f) || Br(f))
      return l;
    i = r.replace(Ws, l);
  } else if (Br(r))
    return Zr(e);
  const d = zo(i);
  return !d || Br(d) ? Zr(e) : d;
}
function Fo(t) {
  var r;
  return ((r = t.split("@")[0]) == null ? void 0 : r.trim()) || t;
}
function Lb(t) {
  var n;
  const e = Fo(t.mailbox);
  return `${t.name.includes("｜") && ((n = t.name.split("｜").pop()) == null ? void 0 : n.trim()) || t.name.trim()} · ${e}`;
}
function zb(t) {
  return `<!doctype html><html><head><meta charset="utf-8" /><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none';" /></head><body style="margin:0;padding:8px 10px;background:#fcfbf7;font-family:'PingFang SC','Hiragino Sans GB','Noto Sans SC','Microsoft YaHei',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:13.5px;color:#0e2b27;line-height:1.65;">${t.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "").replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, "").replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, "").replace(/<embed\b[^>]*\/?>/gi, "").replace(/<meta\b[^>]*\/?>/gi, "").replace(/<base\b[^>]*\/?>/gi, "").replace(/<\/?form\b[^>]*>/gi, "").replace(
    /<img\b[^>]*>/gi,
    '<span style="display:inline-block;padding:2px 8px;border-radius:6px;background:#eef2ee;color:#425f59;font-size:11px;border:1px solid #d5e0db;">[已默认隐藏外部远程图片]</span>'
  )}</body></html>`;
}
function Fb({ message: t }) {
  return t.bodyHtml ? /* @__PURE__ */ s("div", { className: "space-y-2", children: [
    t.hasRemoteImages && /* @__PURE__ */ a("div", { className: "inline-flex items-center gap-1.5 rounded-[8px] bg-[var(--muted)] border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--muted-foreground)]", children: "已默认隐藏外部远程图片，防止发件方追踪阅读记录" }),
    /* @__PURE__ */ a(
      "iframe",
      {
        title: `邮件正文-${t.id}`,
        sandbox: "",
        referrerPolicy: "no-referrer",
        srcDoc: zb(t.bodyHtml),
        className: "w-full min-h-[120px] rounded-[10px] border border-[var(--border)] bg-[#fcfbf7]"
      }
    )
  ] }) : /* @__PURE__ */ a("div", { className: "whitespace-pre-wrap text-[13.5px] text-[var(--foreground)] leading-relaxed", children: t.bodyText });
}
function qs({ refreshSignal: t = 0 }) {
  var Rr;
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
    onWorkspaceForbidden: m,
    resolvedTheme: _,
    hostTokensInherited: p
  } = xn(), v = _ ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), S = p ?? !1, E = n.status === "offline", [P, M] = k("inbox"), [j, C] = k(!1), [T, R] = k([]), [D, W] = k([]), [X, xe] = k([]), [B, fe] = k([]), [q, z] = k([]), [ie, me] = k("all"), [Z, pe] = k([]), [ne, Ze] = k(!1), [_e, Oe] = k(!1), [Le, Ke] = k(""), [I, se] = k(""), [Ce, Ge] = k(null), [ue, je] = k(!1), [te, Me] = k(null), [Qe, Se] = k([]), [J, A] = k(null), [H, Ne] = k({}), [Xe, Je] = k({}), [ot, ut] = k(null), [O, V] = k(""), [oe, le] = k(null), [Ye, ae] = k(null), [et, yt] = k(!1), kt = rr(null);
  kt.current = te;
  const nt = rr(!1), it = rr(0), jt = rr(null);
  rt(() => () => {
    var x;
    it.current += 1, (x = jt.current) == null || x.abort(), jt.current = null;
  }, []);
  const lt = (Rr = u == null ? void 0 : u.confirmedEmailsOnly) != null && Rr.length ? u.confirmedEmailsOnly : u != null && u.contactEmail ? [u.contactEmail] : void 0, Ae = (x) => x instanceof Error && x.name === "AbortError", Pe = bt(
    async (x) => {
      var $e;
      const Y = ++it.current;
      ($e = jt.current) == null || $e.abort();
      const we = new AbortController();
      jt.current = we;
      const ze = () => Y !== it.current || we.signal.aborted, Fe = {
        folder: lt || P === "drafts" ? void 0 : P,
        search: i,
        confirmedEmailsOnly: lt
      }, Ct = (G) => Ae(G) ? !1 : G instanceof Pt && (G.code === "401_UNAUTHENTICATED" || ra(G, {
        source: "sub_api",
        sessionLoaded: !0
      })) ? (m == null || m(G), !0) : !1, Ir = e.listMailThreads(Fe, { signal: we.signal }), $ = Promise.allSettled([
        e.listMailThreads(void 0, { signal: we.signal }),
        e.listDrafts({ signal: we.signal }),
        e.listBots(void 0, { signal: we.signal })
      ]);
      let F = !1, Q = null;
      try {
        let G = await Ir;
        if (ze()) return;
        const ke = kt.current;
        if (x != null && x.refreshActiveDetail && P !== "drafts" && ke && G.some((Ve) => Ve.id === ke))
          try {
            const Ve = await e.getMailThread(ke);
            if (ze()) return;
            Ve && (G = G.map((Ue) => Ue.id === Ve.id ? Ve : Ue));
          } catch {
          }
        if (ze()) return;
        F = !0, W(G), Me((Ve) => P === "drafts" || G.length === 0 ? null : u != null && u.threadId && G.some((Ue) => Ue.id === u.threadId) ? u.threadId : Ve && G.some((Ue) => Ue.id === Ve) ? Ve : G[0].id), P !== "drafts" && ae(null);
      } catch (G) {
        if (ze() || Ae(G) || Ct(G)) return;
        Q = At(G, "刷新邮件目录失败，请稍后重试");
      }
      const be = async () => {
        const [G, ke, Ve] = await $;
        if (ze()) return;
        for (const mt of [G, ke, Ve])
          if (mt.status === "rejected" && Ct(mt.reason))
            return;
        let Ue = Q;
        if (G.status === "fulfilled") {
          const mt = G.value;
          R(mt);
          const It = /* @__PURE__ */ new Map();
          for (const Ot of mt)
            for (const Lt of Ot.labels)
              It.has(Lt.id) || It.set(Lt.id, Lt);
          xe(Array.from(It.values()));
        } else !Ue && !Ae(G.reason) && (Ue = At(G.reason, "加载邮件列表失败，请稍后重试"));
        if (ke.status === "fulfilled" ? pe(ke.value) : !Ue && !Ae(ke.reason) && (Ue = At(ke.reason, "加载草稿列表失败，请稍后重试")), Ve.status === "fulfilled") {
          const mt = Ve.value;
          fe(mt), z(mt.filter((It) => It.status === "active"));
        } else !Ue && !Ae(Ve.reason) && (Ue = At(Ve.reason, "加载协作 Bot 列表失败，请稍后重试"));
        ze() || ae(F && P !== "drafts" ? null : Ue);
      };
      P === "sent" && !lt ? be() : await be();
    },
    [
      e,
      P,
      i,
      lt == null ? void 0 : lt.join(","),
      u == null ? void 0 : u.threadId,
      m
    ]
  ), Dt = bt(
    async (x) => {
      if (!nt.current) {
        nt.current = !0, x.manual && yt(!0);
        try {
          await Pe({ refreshActiveDetail: !0 });
        } catch {
        } finally {
          nt.current = !1, x.manual && yt(!1);
        }
      }
    },
    [Pe]
  );
  rt(() => {
    Pe();
  }, [Pe, t]), rt(() => {
    if (E || l) return;
    const x = 25e3, Y = () => typeof document > "u" || document.visibilityState === "visible", we = () => {
      Y() && Dt({ manual: !1 });
    }, ze = window.setInterval(we, x), Fe = () => {
      document.visibilityState === "visible" && we();
    };
    return document.addEventListener("visibilitychange", Fe), () => {
      window.clearInterval(ze), document.removeEventListener("visibilitychange", Fe);
    };
  }, [E, l, Dt]);
  const Ft = bt(
    (x) => {
      var ze;
      if (x.botId) {
        const Fe = B.find((Ct) => Ct.id === x.botId);
        if (Fe) return Fe;
      }
      const Y = (ze = x.messages.find((Fe) => !!Fe.senderBotId)) == null ? void 0 : ze.senderBotId;
      if (Y) {
        const Fe = B.find((Ct) => Ct.id === Y);
        if (Fe) return Fe;
      }
      const we = new Set(x.participants.map((Fe) => Fe.toLowerCase()));
      return B.find((Fe) => we.has(Fe.mailbox.toLowerCase()));
    },
    [B]
  ), Nt = bt(
    (x) => {
      if (ie === "all") return !0;
      if (ie === "human")
        return !Ft(x);
      const Y = B.find((ze) => ze.id === ie), we = Y == null ? void 0 : Y.mailbox.toLowerCase();
      return x.botId === ie || x.messages.some((ze) => ze.senderBotId === ie) || (we ? x.participants.some((ze) => ze.toLowerCase() === we) : !1);
    },
    [ie, B, Ft]
  ), ht = De(
    () => D.filter(Nt),
    [D, Nt]
  ), ft = De(() => ie === "all" ? Z : ie === "human" ? Z.filter((x) => x.senderMode !== "bot" && !x.botId) : Z.filter((x) => x.botId === ie), [Z, ie]), _t = De(() => {
    const x = T.filter(Nt);
    return {
      inbox: x.filter((Y) => Y.folder === "inbox").length,
      pending: x.filter((Y) => Y.pending).length,
      starred: x.filter((Y) => Y.starred).length,
      sent: x.filter((Y) => Y.folder === "sent").length,
      drafts: ft.length,
      archived: x.filter((Y) => Y.folder === "archived").length
    };
  }, [T, Nt, ft.length]), Gt = De(() => {
    const x = Fo(r.mailboxAddress);
    return Br(x, r.userId) ? "本人" : x;
  }, [r.mailboxAddress, r.userId]);
  rt(() => {
    P !== "drafts" && Me((x) => ht.length === 0 ? null : x && ht.some((Y) => Y.id === x) ? x : ht[0].id);
  }, [ht, P]);
  const g = De(
    () => ht.find((x) => x.id === te) ?? null,
    [ht, te]
  ), he = () => {
    Ze(!0);
  }, ye = () => {
    var x;
    !g || E || (Ke(((x = q[0]) == null ? void 0 : x.id) ?? ""), se(""), Ge(null), Oe(!0));
  }, de = async () => {
    if (!(!g || E || ue)) {
      if (!Le) {
        Ge("请选择一个运行中的本企业内部 Bot");
        return;
      }
      je(!0), Ge(null);
      try {
        const x = await e.internalForwardToBot({
          sourceThreadId: g.id,
          targetBotId: Le,
          internalNote: I
        });
        Oe(!1), le(x.message), await Pe(), Me(x.thread.id);
      } catch (x) {
        Ge(x instanceof Error ? x.message : "内部转发失败");
      } finally {
        je(!1);
      }
    }
  }, st = (x) => {
    Se(
      (Y) => Y.includes(x) ? Y.filter((we) => we !== x) : [...Y, x]
    );
  }, We = async (x, Y, we) => {
    if (Qe.length === 0 || E) return;
    const ze = [...Qe];
    try {
      ae(null), await e.updateMailThreads(ze, Y), Se([]), await Pe(), A({
        message: `已对 ${ze.length} 封邮件执行“${x}”`,
        undo: async () => {
          try {
            await e.updateMailThreads(ze, we), A(null), await Pe();
          } catch (Fe) {
            ae(At(Fe, "撤销操作失败，请稍后重试"));
          }
        }
      });
    } catch (Fe) {
      ae(At(Fe, `${x}操作失败，请稍后重试`));
    }
  }, at = async (x) => {
    if (!E)
      try {
        ae(null), await e.updateMailThreads([x.id], { starred: !x.starred }), await Pe();
      } catch (Y) {
        ae(At(Y, "更新星标状态失败，请稍后重试"));
      }
  }, Tt = async (x) => {
    if (!E)
      try {
        ae(null), await e.takeoverMailThread(x.id), le("已由你接手该会话，已立即停止该会话的 Bot 排队与自动回复。"), await Pe();
      } catch (Y) {
        ae(At(Y, "人工接管失败，请稍后重试"));
      }
  }, Ur = async (x, Y) => {
    if (!E)
      try {
        ae(null);
        const we = await e.manualReconcileMailAction(x, {
          finding: Y,
          checkedBy: fn(r.name, r.userId),
          note: O.trim() || (Y === "confirmed_in_sent" ? "已发箱可见" : "已发箱确认无此邮件")
        });
        ut(null), V(""), le(we.message), await Pe();
      } catch (we) {
        ae(At(we, "登记人工核验结果失败，请稍后重试"));
      }
  }, ar = (x, Y) => {
    const we = x.messages[x.messages.length - 1], ze = we ? `${sa(we.senderDisplay, we.senderEmail)} 于 ${we.timeLabel} 写道：
${we.bodyText}` : "", Fe = x.participants.filter(
      (Ct) => Ct.toLowerCase() !== r.mailboxAddress.toLowerCase()
    );
    d({
      mode: Y,
      threadId: x.id,
      senderMode: "human",
      to: Y === "forward" ? "" : x.fromEmail,
      cc: Y === "reply_all" && Fe.length > 1 ? Fe.slice(1).join(", ") : "",
      subject: Y === "forward" ? `Fwd: ${x.subject}` : x.subject.startsWith("Re:") ? x.subject : `Re: ${x.subject}`,
      body: "",
      quotedText: ze,
      attachments: Y === "forward" ? (we == null ? void 0 : we.attachments) || [] : []
    });
  }, or = De(() => {
    const x = {
      inbox: "收件箱",
      pending: "待我处理",
      starred: "星标邮件",
      sent: "已发送",
      drafts: "草稿箱",
      archived: "已归档"
    };
    if (x[P]) return x[P];
    const Y = X.find((we) => we.id === P);
    return Y ? `# ${Y.name}` : "邮件";
  }, [P, X]), Vr = X[0] ?? { id: "tag-pcs", name: "储能变流器询价", color: "#096459" }, Pr = (x) => {
    var we, ze;
    const Y = [];
    if (((we = x.pendingSendAction) == null ? void 0 : we.state) === "in_flight_unknown" && Y.push({
      key: "in_flight",
      label: "正在核对，请勿重发",
      cls: "bg-[var(--warning-bg)] border border-[var(--warning-border)] text-[var(--warning-fg)] font-semibold"
    }), x.highRiskPause && Y.push({
      key: "high_risk",
      label: "已暂停自动回复",
      cls: "bg-[var(--warning-bg)] border border-[var(--warning-border)] text-[var(--warning-fg)] font-medium"
    }), (ze = x.internalForwardMeta) != null && ze.isInternalOnly && Y.push({
      key: "internal_fwd",
      label: "内部转发",
      cls: "bg-[var(--info-bg)] border border-[var(--info-border)] text-[var(--info-fg)] font-semibold"
    }), ie === "all") {
      const Fe = Ft(x);
      Fe && Y.push({
        key: "bot_scope",
        label: `Bot · ${Fo(Fe.mailbox)}`,
        cls: "bg-[var(--violet-bg)] border border-[var(--violet-border)] text-[var(--violet-fg)] font-mono font-semibold"
      });
    }
    if (!x.highRiskPause && x.humanTakenOver ? Y.push({
      key: "taken_over",
      label: "已由你接手",
      cls: "bg-[var(--jade-bg)] border border-[var(--jade-border)] text-[var(--jade-fg)] font-medium"
    }) : !x.highRiskPause && !x.humanTakenOver && x.botHandling && Y.push({
      key: "bot_handling",
      label: `${x.botName || "采购助手 Bot"} 跟进中`,
      cls: "bg-[var(--info-bg)] border border-[var(--info-border)] text-[var(--info-fg)] font-medium"
    }), x.labels.length > 0) {
      const Fe = x.labels[0], Ct = Fe.id === "tag-internal";
      Y.push({
        key: `lbl_${Fe.id}`,
        label: Fe.name,
        cls: Ct ? "bg-[var(--info-bg)] border border-[var(--info-border)] text-[var(--info-fg)] font-medium" : "bg-[var(--muted)] border border-[var(--border)] text-[var(--muted-foreground)] font-medium"
      });
    }
    return Y.slice(0, 2);
  };
  return /* @__PURE__ */ s("div", { className: "grid grid-cols-1 md:grid-cols-[300px_1fr] lg:grid-cols-[232px_300px_1fr] xl:grid-cols-[232px_320px_1fr] min-h-0 h-full relative bg-[var(--background)] text-[var(--foreground)]", children: [
    /* @__PURE__ */ s(
      "nav",
      {
        "aria-label": "邮件目录",
        className: `${j ? "fixed inset-y-0 left-0 z-40 w-60 shadow-2xl flex" : "hidden lg:flex"} border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] p-3.5 flex-col overflow-y-auto`,
        children: [
          /* @__PURE__ */ s("div", { className: "flex items-center justify-between lg:hidden mb-2.5 px-1", children: [
            /* @__PURE__ */ a("span", { className: "text-xs font-bold text-[var(--sidebar-foreground)]", children: "邮件目录" }),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                onClick: () => C(!1),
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
                C(!1), d({ mode: "new" });
              },
              className: "mb-3.5 flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[var(--primary)] px-4 text-[13.5px] font-semibold text-[var(--primary-foreground)] shadow-sm hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Cs, { className: "w-4 h-4 shrink-0" }),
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
                value: ie,
                onChange: (x) => me(x.target.value),
                className: "h-9 w-full min-w-0 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 text-[12.5px] font-medium text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                children: [
                  /* @__PURE__ */ a("option", { value: "all", children: "全部邮箱（汇总）" }),
                  /* @__PURE__ */ s("option", { value: "human", children: [
                    "个人主邮箱 · ",
                    Gt
                  ] }),
                  B.filter((x) => x.status === "active" || x.status === "pending_approval").map((x) => /* @__PURE__ */ a("option", { value: x.id, children: Lb(x) }, x.id))
                ]
              }
            )
          ] }),
          /* @__PURE__ */ a("div", { className: "space-y-0.5", children: [
            { id: "inbox", label: "收件箱", count: _t.inbox, icon: Xp },
            { id: "pending", label: "待我处理", count: _t.pending, icon: Oo },
            { id: "starred", label: "星标邮件", count: _t.starred, icon: Ss },
            { id: "sent", label: "已发送", count: _t.sent, icon: Cl },
            { id: "drafts", label: "草稿箱", count: _t.drafts, icon: Op },
            {
              id: "archived",
              label: "已归档",
              count: _t.archived > 0 ? _t.archived : void 0,
              icon: ys
            }
          ].map((x) => {
            const Y = x.icon, we = P === x.id && !lt;
            return /* @__PURE__ */ s(
              "button",
              {
                type: "button",
                "aria-current": we ? "page" : void 0,
                onClick: () => {
                  h(), M(x.id), Se([]), C(!1);
                },
                className: `flex h-9 w-full items-center justify-between gap-2 rounded-[10px] px-2.5 text-[13px] whitespace-nowrap shrink-0 ${we ? "bg-[var(--sidebar-accent)] font-bold text-[var(--sidebar-accent-foreground)]" : "font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)]"}`,
                children: [
                  /* @__PURE__ */ s("span", { className: "flex items-center gap-2.5 min-w-0", children: [
                    /* @__PURE__ */ a(
                      Y,
                      {
                        className: `w-4 h-4 shrink-0 ${we ? "text-[var(--sidebar-accent-foreground)]" : "text-[var(--faint-foreground)]"}`
                      }
                    ),
                    /* @__PURE__ */ a("span", { className: "truncate", children: x.label })
                  ] }),
                  typeof x.count == "number" && /* @__PURE__ */ a(
                    "span",
                    {
                      className: `text-[11.5px] font-semibold tabular-nums shrink-0 ${we ? "text-[var(--sidebar-accent-foreground)]" : "text-[var(--faint-foreground)]"}`,
                      children: x.count
                    }
                  )
                ]
              },
              x.id
            );
          }) }),
          X.length > 0 && /* @__PURE__ */ s("div", { className: "mt-4 pt-3.5 border-t border-[var(--sidebar-border)]", children: [
            /* @__PURE__ */ a("div", { className: "mb-1.5 px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "业务标签" }),
            /* @__PURE__ */ a("div", { className: "space-y-0.5", children: X.map((x) => {
              const Y = P === x.id && !lt;
              return /* @__PURE__ */ s(
                "button",
                {
                  type: "button",
                  "aria-current": Y ? "page" : void 0,
                  onClick: () => {
                    h(), M(x.id), C(!1);
                  },
                  className: `flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-[13px] whitespace-nowrap shrink-0 ${Y ? "bg-[var(--sidebar-accent)] font-bold text-[var(--sidebar-accent-foreground)]" : "font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)]"}`,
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
                C(!1), he();
              },
              className: "flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-[13px] font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(ja, { className: "w-4 h-4 shrink-0 text-[var(--faint-foreground)]" }),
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
              onClick: () => C((x) => !x),
              className: "lg:hidden rounded-[10px] p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: /* @__PURE__ */ a(nh, { className: "w-4 h-4 shrink-0" })
            }
          ),
          /* @__PURE__ */ a("span", { className: "text-[13.5px] font-semibold text-[var(--foreground)] truncate", children: lt ? "联系人历史往来" : or })
        ] }),
        /* @__PURE__ */ s("div", { className: "flex items-center gap-1.5 shrink-0", children: [
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              "data-testid": "mail-refresh-btn",
              disabled: E || et,
              onClick: () => void Dt({ manual: !0 }),
              title: "刷新收信",
              className: "inline-flex h-7 items-center gap-1 whitespace-nowrap shrink-0 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2 text-[11px] font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50",
              children: [
                /* @__PURE__ */ a(
                  Bn,
                  {
                    className: `w-3 h-3 text-[var(--muted-foreground)] shrink-0 ${et ? "animate-spin" : ""}`
                  }
                ),
                et ? "刷新中" : "刷新收信"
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
                /* @__PURE__ */ a(Cs, { className: "w-3 h-3 shrink-0" }),
                "写信"
              ]
            }
          ),
          /* @__PURE__ */ a(
            Ib,
            {
              syncHealth: o,
              onRefresh: () => void b(),
              compact: !0,
              theme: v,
              hostTokensInherited: S
            }
          )
        ] })
      ] }),
      lt && /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2 border-b border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2 text-xs text-[var(--info-fg)] shrink-0", children: [
        /* @__PURE__ */ s("span", { className: "truncate", children: [
          "仅按已确认地址筛选：",
          lt.join(", ")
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
              /* @__PURE__ */ a(cp, { className: "w-3.5 h-3.5 shrink-0" }),
              "返回联系人"
            ]
          }
        )
      ] }),
      Qe.length > 0 && P !== "drafts" && /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5 border-b border-[var(--border)] bg-[var(--accent)] px-3 py-2 text-xs shrink-0", children: [
        /* @__PURE__ */ s("span", { className: "font-semibold text-[var(--accent-foreground)] mr-1", children: [
          "已选 ",
          Qe.length,
          " 封"
        ] }),
        /* @__PURE__ */ s(
          "button",
          {
            type: "button",
            disabled: E,
            onClick: () => void We("标为已读", { unread: !1 }, { unread: !0 }),
            className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: [
              /* @__PURE__ */ a(eh, { className: "w-3 h-3 shrink-0" }),
              " 已读"
            ]
          }
        ),
        /* @__PURE__ */ a(
          "button",
          {
            type: "button",
            disabled: E,
            onClick: () => void We("标为未读", { unread: !0 }, { unread: !1 }),
            className: "rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: "未读"
          }
        ),
        /* @__PURE__ */ s(
          "button",
          {
            type: "button",
            disabled: E,
            onClick: () => void We("归档", { folder: "archived" }, { folder: "inbox" }),
            className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: [
              /* @__PURE__ */ a(ys, { className: "w-3 h-3 shrink-0" }),
              " 归档"
            ]
          }
        ),
        /* @__PURE__ */ s(
          "button",
          {
            type: "button",
            disabled: E,
            onClick: () => void We("添加标签", { addLabel: Vr }, {}),
            className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: [
              /* @__PURE__ */ a(Mh, { className: "w-3 h-3 shrink-0" }),
              " 标签"
            ]
          }
        )
      ] }),
      Ye && /* @__PURE__ */ s(
        "div",
        {
          role: "alert",
          "data-testid": "mail-local-error-banner",
          className: "flex items-center justify-between gap-2 border-b border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3.5 py-2 text-xs text-[var(--destructive-fg)] shrink-0",
          children: [
            /* @__PURE__ */ a("span", { className: "min-w-0 break-words", children: Ye }),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "关闭错误提示",
                onClick: () => ae(null),
                className: "rounded p-0.5 text-[var(--destructive-fg)] hover:opacity-80 whitespace-nowrap shrink-0",
                children: /* @__PURE__ */ a(Et, { className: "w-3.5 h-3.5 shrink-0" })
              }
            )
          ]
        }
      ),
      J && /* @__PURE__ */ s("div", { className: "flex items-center justify-between bg-[var(--foreground)] px-3.5 py-2 text-xs text-[var(--background)] shrink-0", children: [
        /* @__PURE__ */ a("span", { className: "truncate", children: J.message }),
        /* @__PURE__ */ a(
          "button",
          {
            type: "button",
            onClick: () => void J.undo(),
            className: "font-semibold text-[var(--background)] underline hover:opacity-90 whitespace-nowrap shrink-0 ml-2",
            children: "撤销"
          }
        )
      ] }),
      P === "drafts" ? /* @__PURE__ */ a("div", { className: "divide-y divide-[var(--border)] overflow-y-auto flex-1 min-h-0", children: ft.length === 0 ? /* @__PURE__ */ a("div", { className: "p-8 text-center text-xs text-[var(--faint-foreground)]", children: "草稿箱为空" }) : ft.map((x) => /* @__PURE__ */ s("div", { className: "p-3.5 hover:bg-[var(--muted)]/60 space-y-2", children: [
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
                    ae(null), await e.deleteDraft(x.id), await Pe();
                  } catch (Y) {
                    ae(At(Y, "删除草稿失败，请稍后重试"));
                  }
                },
                className: "rounded-[10px] p-1 text-[var(--faint-foreground)] hover:bg-[var(--destructive-bg)] hover:text-[var(--destructive)] whitespace-nowrap shrink-0",
                children: /* @__PURE__ */ a(jo, { className: "w-3.5 h-3.5 shrink-0" })
              }
            )
          ] })
        ] })
      ] }, x.id)) }) : /* @__PURE__ */ a("div", { className: "divide-y divide-[var(--border)] overflow-y-auto flex-1 min-h-0", children: ht.length === 0 ? /* @__PURE__ */ a("div", { className: "p-8 text-center text-xs text-[var(--faint-foreground)]", children: "当前分类或搜索条件下暂无邮件" }) : ht.map((x) => {
        const Y = x.id === te, we = Pr(x);
        return /* @__PURE__ */ s(
          "div",
          {
            className: `flex items-start gap-2 px-3 py-3 cursor-pointer ${Y ? "bg-[var(--accent)] border-l-[3px] border-l-[var(--primary)] pl-[9px]" : "hover:bg-[var(--muted)]/60"}`,
            children: [
              /* @__PURE__ */ a(
                "input",
                {
                  type: "checkbox",
                  "aria-label": `选择邮件 ${x.subject}`,
                  checked: Qe.includes(x.id),
                  onChange: () => st(x.id),
                  className: "mt-1 shrink-0"
                }
              ),
              /* @__PURE__ */ s(
                "button",
                {
                  type: "button",
                  onClick: () => {
                    Me(x.id), le(null);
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
                            sa(x.fromName, x.fromEmail)
                          ]
                        }
                      ),
                      /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--faint-foreground)] shrink-0 tabular-nums", children: x.timeLabel })
                    ] }),
                    /* @__PURE__ */ a("div", { className: "text-xs font-semibold text-[var(--foreground)] truncate", children: x.subject }),
                    /* @__PURE__ */ a("div", { className: "text-xs text-[var(--muted-foreground)] truncate mt-0.5", children: x.snippet }),
                    we.length > 0 && /* @__PURE__ */ a("div", { className: "flex flex-wrap gap-1 mt-1.5", children: we.map((ze) => /* @__PURE__ */ a(
                      "span",
                      {
                        className: `rounded-full px-2 py-0.5 text-[10px] truncate max-w-[160px] ${ze.cls}`,
                        children: ze.label
                      },
                      ze.key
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
        children: P === "drafts" ? /* @__PURE__ */ a("div", { className: "flex h-full items-center justify-center text-sm text-[var(--faint-foreground)]", children: "请从左侧草稿箱选择一封草稿继续编辑，或点击“写邮件”起草新邮件。" }) : g ? /* @__PURE__ */ s("div", { className: "space-y-4", children: [
          /* @__PURE__ */ s("div", { children: [
            /* @__PURE__ */ s("div", { className: "flex items-start justify-between gap-2", children: [
              /* @__PURE__ */ a("h2", { className: "text-lg font-bold text-[var(--foreground)] leading-snug min-w-0 break-words", children: g.subject }),
              /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  disabled: E,
                  "aria-label": g.starred ? "取消星标" : "星标",
                  title: g.starred ? "取消星标" : "星标",
                  onClick: () => void at(g),
                  className: "inline-flex h-8 w-8 items-center justify-center rounded-[10px] border border-[var(--input)] bg-[var(--card)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                  children: /* @__PURE__ */ a(
                    Ss,
                    {
                      className: `w-4 h-4 shrink-0 ${g.starred ? "fill-[var(--tone-gold)] text-[var(--tone-gold)]" : "text-[var(--faint-foreground)]"}`
                    }
                  )
                }
              )
            ] }),
            /* @__PURE__ */ s("div", { className: "mt-2.5 flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border)]", children: [
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                g.labels.map((x) => /* @__PURE__ */ s(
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
                  const x = g.verifyLabel === "本企业内部 Bot", Y = g.verifyLabel === "本企业成员", we = Y || x, ze = fd(g.verificationLevel);
                  return /* @__PURE__ */ s(
                    "span",
                    {
                      "data-testid": "mail-verify-badge",
                      className: `inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${ze ? "bg-[var(--success-bg)] border-[var(--success-border)] text-[var(--success-fg)]" : we ? "bg-[var(--info-bg)] border-[var(--info-border)] text-[var(--info-fg)]" : "bg-[var(--muted)] border-[var(--border)] text-[var(--muted-foreground)]"}`,
                      children: [
                        ze ? /* @__PURE__ */ a(Da, { className: "w-3.5 h-3.5 text-[var(--success)] shrink-0" }) : x ? /* @__PURE__ */ a(Yr, { className: "w-3.5 h-3.5 text-[var(--info-fg)] shrink-0" }) : Y ? /* @__PURE__ */ a(Ts, { className: "w-3.5 h-3.5 text-[var(--info-fg)] shrink-0" }) : /* @__PURE__ */ a(El, { className: "w-3.5 h-3.5 text-[var(--faint-foreground)] shrink-0" }),
                        g.verifyLabel
                      ]
                    }
                  );
                })(),
                g.humanTakenOver && /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-1 rounded-full bg-[var(--success-bg)] border border-[var(--success-border)] px-2.5 py-0.5 text-xs font-semibold text-[var(--success-fg)]", children: [
                  /* @__PURE__ */ a(Ts, { className: "w-3.5 h-3.5 shrink-0" }),
                  "已由你接手（Bot 自动回复已立停）"
                ] }),
                !g.humanTakenOver && g.botHandling && /* @__PURE__ */ s("span", { className: "rounded-full bg-[var(--info-bg)] border border-[var(--info-border)] px-2.5 py-0.5 text-xs font-medium text-[var(--info-fg)]", children: [
                  g.botName || "采购助手 Bot",
                  " 协作中",
                  g.botQueuedAutoReplies > 0 ? ` · 待自动处理 ${g.botQueuedAutoReplies} 项` : ""
                ] })
              ] }),
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                !g.humanTakenOver && g.botHandling && /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: E,
                    onClick: () => void Tt(g),
                    className: "rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--jade-fg)] hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
                    children: "人工接管"
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => ar(g, "reply"),
                    className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(xh, { className: "w-3.5 h-3.5 shrink-0" }),
                      "回复"
                    ]
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => ar(g, "reply_all"),
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(bh, { className: "w-3.5 h-3.5 shrink-0" }),
                      "全部回复"
                    ]
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => ar(g, "forward"),
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(Dp, { className: "w-3.5 h-3.5 shrink-0" }),
                      "转发"
                    ]
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    disabled: E || q.length === 0,
                    onClick: ye,
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-2.5 py-1.5 text-xs font-semibold text-[var(--info-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(Yr, { className: "w-3.5 h-3.5 shrink-0" }),
                      "内部转发给 Bot"
                    ]
                  }
                )
              ] })
            ] })
          ] }),
          oe && /* @__PURE__ */ a(
            "div",
            {
              role: "status",
              className: "rounded-[14px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2.5 text-xs text-[var(--info-fg)]",
              children: oe
            }
          ),
          g.botDraftReady && !g.humanTakenOver && !g.highRiskPause && /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-4 py-3 text-xs text-[var(--jade-fg)]", children: [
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
                  threadId: g.id,
                  draftId: g.botDraftReady.draftId,
                  senderMode: "bot",
                  botId: g.botId,
                  to: g.botDraftReady.to,
                  subject: g.botDraftReady.subject,
                  body: g.botDraftReady.body,
                  botOriginated: !0
                }),
                className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                children: "查看草稿并确认"
              }
            )
          ] }),
          g.highRiskPause && /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3.5 text-xs text-[var(--warning-fg)] space-y-2 min-w-0", children: [
            /* @__PURE__ */ s("div", { className: "flex flex-wrap items-start justify-between gap-2 min-w-0", children: [
              /* @__PURE__ */ s("div", { className: "min-w-0 flex-1 break-words leading-relaxed", children: [
                /* @__PURE__ */ a("span", { className: "font-semibold", children: g.highRiskPause.friendlyNotice }),
                /* @__PURE__ */ s("span", { className: "ml-2 opacity-90 break-words", children: [
                  "· 已同步交 ",
                  g.highRiskPause.routedTo.join(" 与 "),
                  " 核认（切换发件人或超时均不自动放行）"
                ] })
              ] }),
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    onClick: () => Je((x) => ({
                      ...x,
                      [g.id]: !x[g.id]
                    })),
                    className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: Xe[g.id] ? "收起原话" : "查看原话"
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    onClick: () => ar(g, "reply"),
                    className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: "人工拟稿"
                  }
                )
              ] })
            ] }),
            Xe[g.id] && /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] px-3 py-2 text-[var(--foreground)]", children: [
              "原话摘录：",
              g.highRiskPause.originalQuote
            ] })
          ] }),
          g.pendingSendAction && /* @__PURE__ */ s(
            "div",
            {
              className: `rounded-[14px] border p-3.5 text-xs space-y-2.5 ${g.pendingSendAction.state === "in_flight_unknown" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : g.pendingSendAction.state === "reconciled_not_sent" ? "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]" : "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success-fg)]"}`,
              children: [
                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                  /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                    /* @__PURE__ */ a("div", { className: "font-bold", children: g.pendingSendAction.state === "in_flight_unknown" ? "正在核对，请勿重发" : g.pendingSendAction.state === "reconciled_not_sent" ? "已核对未发出（旧令牌已作废，须新建审批）" : "已确认服务商已受理" }),
                    /* @__PURE__ */ a("p", { className: "mt-0.5 opacity-90", children: g.pendingSendAction.state === "in_flight_unknown" ? go : g.pendingSendAction.statusDetail })
                  ] }),
                  g.pendingSendAction.state === "in_flight_unknown" && /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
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
                        disabled: E,
                        onClick: () => ut(
                          (x) => x === g.pendingSendAction.actionId ? null : g.pendingSendAction.actionId
                        ),
                        className: "rounded-[10px] bg-[var(--primary)] px-3 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                        children: "人工已发箱核验登记"
                      }
                    )
                  ] })
                ] }),
                ot === g.pendingSendAction.actionId && /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] p-3 space-y-2 text-[var(--foreground)]", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold", children: "受控人工已发箱核验登记（请先登录邮箱服务商已发箱核对）" }),
                  /* @__PURE__ */ a(
                    "input",
                    {
                      type: "text",
                      value: O,
                      onChange: (x) => V(x.target.value),
                      placeholder: "填写核验备注（例如：16:56 查腾讯企业邮已发箱无此邮件）",
                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                    }
                  ),
                  /* @__PURE__ */ s("div", { className: "flex flex-wrap gap-2", children: [
                    /* @__PURE__ */ s(
                      "button",
                      {
                        type: "button",
                        disabled: E,
                        onClick: () => void Ur(
                          g.pendingSendAction.actionId,
                          "confirmed_in_sent"
                        ),
                        className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--success-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                        children: [
                          /* @__PURE__ */ a(Xr, { className: "w-3.5 h-3.5 shrink-0" }),
                          "已发箱可见（确认已发）"
                        ]
                      }
                    ),
                    /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        disabled: E,
                        onClick: () => void Ur(
                          g.pendingSendAction.actionId,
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
          /* @__PURE__ */ a("div", { className: "space-y-3", children: g.messages.map((x) => /* @__PURE__ */ s(
            "article",
            {
              className: `rounded-[14px] border p-4 shadow-[var(--shadow-card)] ${x.outgoing ? "border-[var(--jade-border)] bg-[var(--dialog)]" : "border-[var(--border)] bg-[var(--card)]"}`,
              children: [
                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-start justify-between gap-2 mb-2.5 min-w-0", children: [
                  /* @__PURE__ */ a("div", { className: "text-[13px] font-bold text-[var(--foreground)] min-w-0 break-words", children: sa(x.senderDisplay, x.senderEmail) }),
                  /* @__PURE__ */ a("div", { className: "text-xs text-[var(--faint-foreground)] shrink-0 whitespace-nowrap tabular-nums", children: x.timeLabel })
                ] }),
                /* @__PURE__ */ a(Fb, { message: x }),
                x.attachments.length > 0 && /* @__PURE__ */ a("div", { className: "mt-3 flex flex-wrap gap-2", children: x.attachments.map((Y) => /* @__PURE__ */ s(
                  "span",
                  {
                    className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)]",
                    children: [
                      /* @__PURE__ */ a(Nl, { className: "w-3.5 h-3.5 text-[var(--faint-foreground)] shrink-0" }),
                      Y.name,
                      " (",
                      Y.sizeLabel,
                      ")"
                    ]
                  },
                  Y.id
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
                "aria-expanded": !!H[g.id],
                onClick: () => Ne((x) => ({
                  ...x,
                  [g.id]: !x[g.id]
                })),
                className: "inline-flex items-center gap-1.5 text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                children: [
                  /* @__PURE__ */ a("span", { children: "发件身份与安全核验详情" }),
                  H[g.id] ? /* @__PURE__ */ a(ci, { className: "w-3.5 h-3.5 shrink-0" }) : /* @__PURE__ */ a(li, { className: "w-3.5 h-3.5 shrink-0" })
                ]
              }
            ),
            H[g.id] && /* @__PURE__ */ s("div", { className: "mt-2.5 rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 text-xs space-y-3", children: [
              /* @__PURE__ */ s("div", { className: "grid grid-cols-1 md:grid-cols-3 gap-2.5", children: [
                /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "发信时状态" }),
                  /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: g.securityDetails.atSendTime })
                ] }),
                /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "当前状态" }),
                  /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: g.securityDetails.currentStatus })
                ] }),
                /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "覆盖缺口" }),
                  /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: g.securityDetails.coverageGap })
                ] })
              ] }),
              /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "入站域检依据" }),
                /* @__PURE__ */ s("div", { className: "flex flex-wrap gap-2 text-[11px] text-[var(--muted-foreground)] mb-1", children: [
                  /* @__PURE__ */ s("span", { children: [
                    "SPF: ",
                    g.securityDetails.inboundDomainCheck.spf
                  ] }),
                  /* @__PURE__ */ s("span", { children: [
                    "DKIM: ",
                    g.securityDetails.inboundDomainCheck.dkim
                  ] }),
                  /* @__PURE__ */ s("span", { children: [
                    "DMARC: ",
                    g.securityDetails.inboundDomainCheck.dmarc
                  ] }),
                  /* @__PURE__ */ s("span", { children: [
                    "核验状态：",
                    g.verifyLabel
                  ] })
                ] }),
                /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)]", children: g.securityDetails.inboundDomainCheck.summary })
              ] }),
              g.messages.some((x) => x.attachments.length > 0) && /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "附件 SHA-256 完整性指纹" }),
                /* @__PURE__ */ a("div", { className: "space-y-1", children: g.messages.flatMap((x) => x.attachments).map((x) => /* @__PURE__ */ s(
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
      Al,
      {
        open: ne,
        onOpenChange: Ze,
        onSaved: (x) => le(x)
      }
    ),
    /* @__PURE__ */ a(Kt, { open: _e, onOpenChange: Oe, children: /* @__PURE__ */ a(Jt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": v,
        "data-host-tokens": S ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            Qt,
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
                er,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[94vw] max-w-md max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ s(tr, { className: "inline-flex items-center gap-2 text-sm font-bold text-[var(--foreground)]", children: [
                        /* @__PURE__ */ a(Yr, { className: "w-4 h-4 text-[var(--tone-jade)] shrink-0" }),
                        "内部转发给本企业 Bot"
                      ] }),
                      /* @__PURE__ */ a($t, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭内部转发弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Et, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    /* @__PURE__ */ s("div", { className: "p-5 space-y-3 text-xs", children: [
                      /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2.5 text-[var(--info-fg)] leading-relaxed", children: "纯内部新线程，已自动隔离外部收件人，内置 ≤3 跳防循环保护（绝不向外部供应商泄露内部批注）。" }),
                      Ce && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
                          children: Ce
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
                            value: Le,
                            onChange: (x) => Ke(x.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                            children: q.map((x) => /* @__PURE__ */ s("option", { value: x.id, children: [
                              x.name,
                              "（",
                              x.mailbox,
                              "）"
                            ] }, x.id))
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
                            value: I,
                            onChange: (x) => se(x.target.value),
                            placeholder: "例如：请核对报价单中的 24 个月质保条款与交付周期，整理内部对比摘要。",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] leading-relaxed focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("div", { className: "flex justify-end gap-2 pt-2", children: [
                        /* @__PURE__ */ a($t, { asChild: !0, children: /* @__PURE__ */ a(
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
                            disabled: E || ue,
                            onClick: () => void de(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: ue ? "转发中..." : "确认内部转发"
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
function Ub() {
  return new Date(Date.now() + 288e5).toISOString().slice(0, 10);
}
function Vb(t) {
  const e = /* @__PURE__ */ new Date(`${t}T00:00:00Z`);
  if (Number.isNaN(e.getTime())) return t;
  const r = e.getUTCDay(), n = r === 0 ? -6 : 1 - r;
  return e.setUTCDate(e.getUTCDate() + n), e.toISOString().slice(0, 10);
}
function Tn(t, e) {
  const r = /* @__PURE__ */ new Date(`${t}T00:00:00Z`);
  return r.setUTCDate(r.getUTCDate() + e), r.toISOString().slice(0, 10);
}
function Hb(t) {
  const [e, r] = t.split("-"), n = Number.parseInt(e || "2026", 10), o = Number.parseInt(r || "12", 10), i = new Date(Date.UTC(n, o, 0)).getUTCDate(), d = `${n}-${String(o).padStart(2, "0")}`;
  return Array.from({ length: i }, (l, f) => ({
    date: `${d}-${String(f + 1).padStart(2, "0")}`,
    dayNum: f + 1
  }));
}
const Wb = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"], Ca = [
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
], qb = [
  { label: "10:00", startHour: 9, endHour: 12, defaultStart: "10:00", defaultEnd: "10:45" },
  { label: "14:00", startHour: 12, endHour: 16, defaultStart: "14:00", defaultEnd: "14:45" },
  { label: "16:00", startHour: 16, endHour: 20, defaultStart: "16:00", defaultEnd: "16:45" }
], Zb = {
  "NEEDS-ACTION": "待对方应答",
  ACCEPTED: "已接受",
  DECLINED: "已拒绝",
  TENTATIVE: "暂定",
  CANCELLED: "已取消"
};
function Gb(t) {
  const e = Number.parseInt(t.split(":")[0] || "10", 10);
  return Number.isNaN(e) ? 10 : e;
}
function Zs(t, e) {
  if (sr(t))
    return "bg-[var(--muted)] border-l-[var(--faint-foreground)] text-[var(--muted-foreground)]";
  if (t.status === "cancelled")
    return "bg-[var(--muted)] border-l-[var(--faint-foreground)] text-[var(--faint-foreground)]";
  if (t.status === "declined")
    return "bg-[var(--destructive-bg)] border-l-[var(--destructive)] text-[var(--destructive-fg)]";
  if (t.ownerType === "bot" || t.layer === "bot") {
    const r = t.ownerBotId ? e.get(t.ownerBotId) ?? 0 : 0;
    return Ca[r % Ca.length].pill;
  }
  return "bg-[var(--info-bg)] border-l-[var(--tone-sky)] text-[var(--info-fg)]";
}
function Jn(t) {
  return sr(t) ? "忙碌（私人日历）" : t.title;
}
function Gs(t) {
  return sr(t) ? t.busyStatus === "OOO" ? "对外仅显不可用（外出）" : t.busyStatus === "TENTATIVE" ? "对外仅显不可用（暂定）" : "对外仅显不可用" : t.statusLabel;
}
function Xb({ refreshSignal: t = 0 }) {
  const {
    adapter: e,
    controlPlaneHealth: r,
    externalReadOnlyDeadlines: n,
    milestoneSourceDisconnected: o,
    resolvedTheme: i,
    hostTokensInherited: d
  } = xn(), l = i ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), f = d ?? !1, u = r.status === "offline", h = De(() => Ub(), []), b = De(() => Vb(h), [h]), [m, _] = k(null), [p, v] = k([]), [S, E] = k([]), [P, M] = k("week"), [j, C] = k(0), [T, R] = k(b), [D, W] = k(!0), [X, xe] = k(!0), [B, fe] = k({}), [q, z] = k("ev1"), [ie, me] = k(null), [Z, pe] = k(!1), [ne, Ze] = k("create"), [_e, Oe] = k(void 0), [Le, Ke] = k(""), [I, se] = k(""), [Ce, Ge] = k(h), [ue, je] = k("16:00"), [te, Me] = k("16:45"), [Qe, Se] = k("GMT+8"), [J, A] = k(""), [H, Ne] = k("human"), [Xe, Je] = k(null), [ot, ut] = k(!1), [O, V] = k(""), [oe, le] = k(null), Ye = De(() => e.mode === "http" ? Tn(b, j * 7) : j === 0 ? void 0 : Tn(T, j * 7), [e.mode, b, T, j]), ae = De(
    () => Ye ?? (m == null ? void 0 : m.weekStart) ?? b,
    [Ye, m == null ? void 0 : m.weekStart, b]
  ), et = De(
    () => Wb.map((g, he) => {
      const ye = Tn(ae, he);
      return { date: ye, weekday: g, dayNum: ye.slice(8, 10) };
    }),
    [ae]
  ), yt = De(() => Hb(ae), [ae]), kt = De(() => {
    const [g, he] = ae.split("-");
    return `${g}年 ${Number.parseInt(he || "1", 10)}月`;
  }, [ae]), nt = De(
    () => new Map(S.map((g, he) => [g.id, he])),
    [S]
  ), it = bt(async () => {
    try {
      const [g, he, ye] = await Promise.all([
        e.getCalendarWeek(Ye),
        e.listContacts({ group: "all" }),
        e.listBots().catch(() => [])
      ]);
      _(g), j === 0 && g.weekStart && R(g.weekStart);
      const de = he.filter((We) => We.group !== "internal_bot");
      v(de);
      const st = ye.filter((We) => We.status === "active");
      E(st), fe((We) => {
        const at = { ...We };
        for (const Tt of st)
          Tt.id in at || (at[Tt.id] = !0);
        return at;
      }), V(
        (We) => {
          var at;
          return We && de.some((Tt) => Tt.id === We) ? We : ((at = de[0]) == null ? void 0 : at.id) ?? "";
        }
      ), z(
        (We) => {
          var at;
          return We && g.events.some((Tt) => Tt.id === We) ? We : ((at = g.events[0]) == null ? void 0 : at.id) ?? null;
        }
      );
    } catch (g) {
      me({
        tone: "warn",
        text: g instanceof Error ? g.message : "加载日历数据失败，请稍后重试"
      });
    }
  }, [e, Ye, j]);
  rt(() => {
    it();
  }, [it, t]);
  const jt = bt(
    async (g) => {
      var he;
      if (g)
        try {
          const ye = p.find((We) => We.id === g), de = (he = ye == null ? void 0 : ye.identifiers.find(
            (We) => We.status === "primary" && We.verifiedByReview
          )) == null ? void 0 : he.email, st = await e.getExternalAvailabilityPreview({
            contactId: g,
            inviteeEmail: de,
            weekStart: ae
          });
          le(st);
        } catch (ye) {
          me({
            tone: "warn",
            text: ye instanceof Error ? ye.message : "加载外部忙闲预览失败，请稍后重试"
          });
        }
    },
    [e, p, ae]
  );
  rt(() => {
    ot && O && jt(O);
  }, [ot, O, jt, m == null ? void 0 : m.privateAuthState]);
  const lt = De(
    () => n ?? (m == null ? void 0 : m.readOnlyDeadlines) ?? [],
    [n, m == null ? void 0 : m.readOnlyDeadlines]
  ), Ae = De(() => m ? m.events.filter((g) => sr(g) ? X : g.ownerType === "bot" || g.layer === "bot" ? g.ownerBotId && g.ownerBotId in B ? B[g.ownerBotId] : Object.values(B).length === 0 || Object.values(B).some(Boolean) : D) : [], [m, D, X, B]), Pe = De(
    () => (m == null ? void 0 : m.events.find((g) => g.id === q)) ?? null,
    [m, q]
  ), Dt = De(
    () => xo(I),
    [I]
  ), Ft = (g = ae, he = "10:00", ye = "10:45") => {
    u || (Ze("create"), Oe(void 0), Ke(""), se(""), Ge(g), je(he), Me(ye), Se("GMT+8"), A(""), Ne("human"), Je(null), pe(!0));
  }, Nt = (g, he) => {
    u || (Ze(he), Oe(g.id), Ke(g.title), se(g.attendeeEmail || ""), Ge(g.date), je("16:00"), Me("16:45"), Se(g.timezone || "GMT+8"), A(""), Je(null), pe(!0));
  }, ht = async () => {
    if (u) return;
    if (Je(null), !Le.trim()) {
      Je("请填写日程标题");
      return;
    }
    const g = xo(I);
    if (!g.valid) {
      Je(g.error || "单家隔离邀约每次仅可填写 1 个受邀邮箱");
      return;
    }
    try {
      const he = ne === "create" && H !== "human", ye = await e.validateAndSendCalendarProposal({
        mode: ne,
        eventId: _e,
        title: Le.trim(),
        attendeeEmail: g.email,
        date: Ce,
        startTime: ue,
        endTime: te,
        timezone: Qe,
        note: J.trim() || void 0,
        ownerType: he ? "bot" : "human",
        ownerBotId: he ? H : void 0,
        externalDeadlines: n
      });
      pe(!1), await it(), ye.deadlineConflictWarning ? me({ tone: "warn", text: ye.deadlineConflictWarning }) : ye.emailNotification ? me({
        tone: "info",
        text: `已发送单家隔离邮件通知至 ${ye.emailNotification.to}：${ye.emailNotification.subject}`
      }) : me({ tone: "info", text: "日程已保存并更新至周/月视图。" });
    } catch (he) {
      Je(he instanceof Error ? he.message : "保存日程失败");
    }
  }, ft = async (g, he) => {
    if (!u)
      try {
        const ye = await e.validateAndSendCalendarProposal({
          mode: he,
          eventId: g.id,
          title: g.title,
          attendeeEmail: g.attendeeEmail,
          date: g.date,
          startTime: g.startTime,
          endTime: g.endTime,
          timezone: g.timezone,
          externalDeadlines: n
        });
        await it(), me({
          tone: "info",
          text: ye.emailNotification ? `${he === "decline" ? "已拒绝该时段（未接受）" : "已取消该日程"}，并发送通知至 ${ye.emailNotification.to}：${ye.emailNotification.timeSummary}` : he === "decline" ? "已拒绝该时段（未接受）" : "已取消该日程"
        });
      } catch (ye) {
        me({
          tone: "warn",
          text: ye instanceof Error ? ye.message : "操作未能完成"
        });
      }
  }, _t = P === "month" ? kt : `${et[0].date} – ${et[et.length - 1].date}`, Gt = De(() => {
    const g = Tn(ae, -7);
    return Array.from({ length: 14 }, (he, ye) => {
      const de = Tn(g, ye);
      return { iso: de, dayNum: Number.parseInt(de.slice(8, 10), 10) };
    });
  }, [ae]);
  return /* @__PURE__ */ s("div", { className: "grid grid-cols-1 lg:grid-cols-[232px_1fr] min-h-0 h-full bg-[var(--background)] text-[var(--foreground)]", children: [
    /* @__PURE__ */ s("aside", { className: "border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] p-3.5 flex flex-col gap-4 overflow-y-auto", children: [
      /* @__PURE__ */ s(
        "button",
        {
          type: "button",
          disabled: u,
          onClick: () => Ft(
            h >= et[0].date && h <= et[6].date ? h : ae,
            "10:00",
            "10:45"
          ),
          className: "flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[var(--primary)] px-4 text-[13.5px] font-semibold text-[var(--primary-foreground)] shadow-sm hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
          children: [
            /* @__PURE__ */ a(Mn, { className: "w-4 h-4 shrink-0" }),
            "新建日程"
          ]
        }
      ),
      /* @__PURE__ */ s("div", { children: [
        /* @__PURE__ */ s("div", { className: "flex items-center justify-between px-1 text-xs font-bold text-[var(--sidebar-foreground)] mb-2", children: [
          /* @__PURE__ */ a("span", { children: kt }),
          /* @__PURE__ */ a("span", { className: "text-[var(--faint-foreground)] font-medium", children: "GMT+8" })
        ] }),
        /* @__PURE__ */ a("div", { className: "grid grid-cols-7 gap-0.5 text-center text-[11px] font-semibold text-[var(--faint-foreground)] mb-1", children: ["一", "二", "三", "四", "五", "六", "日"].map((g) => /* @__PURE__ */ a("span", { children: g }, g)) }),
        /* @__PURE__ */ a("div", { className: "grid grid-cols-7 gap-0.5 text-center text-[11px]", children: Gt.map((g) => {
          const he = g.iso === h, ye = g.iso >= et[0].date && g.iso <= et[et.length - 1].date;
          return /* @__PURE__ */ a(
            "span",
            {
              className: `rounded-full py-1 tabular-nums ${he ? "bg-[var(--primary)] font-bold text-[var(--primary-foreground)]" : ye ? "bg-[var(--sidebar-accent)] font-semibold text-[var(--sidebar-accent-foreground)]" : "text-[var(--muted-foreground)]"}`,
              children: g.dayNum
            },
            g.iso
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
                onChange: (g) => W(g.target.checked),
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
                    checked: X,
                    onChange: (g) => xe(g.target.checked),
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
        S.length === 0 ? /* @__PURE__ */ a("div", { className: "px-2.5 text-[11px] text-[var(--faint-foreground)]", children: "暂无运行中的 Bot 日历" }) : /* @__PURE__ */ a("div", { className: "space-y-1.5 px-1 text-xs text-[var(--sidebar-foreground)]", children: S.map((g, he) => {
          const ye = Ca[he % Ca.length];
          return /* @__PURE__ */ s("label", { className: "flex items-center gap-2 cursor-pointer min-w-0", children: [
            /* @__PURE__ */ a(
              "input",
              {
                type: "checkbox",
                checked: B[g.id] ?? !0,
                onChange: (de) => fe((st) => ({ ...st, [g.id]: de.target.checked })),
                className: "shrink-0"
              }
            ),
            /* @__PURE__ */ a(
              "span",
              {
                className: "w-2.5 h-2.5 rounded-full shrink-0",
                style: { backgroundColor: ye.dot }
              }
            ),
            /* @__PURE__ */ a("span", { className: "truncate", children: g.name })
          ] }, g.id);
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
                onClick: () => C((g) => g - 1),
                className: "p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                children: /* @__PURE__ */ a(wp, { className: "w-4 h-4 shrink-0" })
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "下一周期",
                onClick: () => C((g) => g + 1),
                className: "p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                children: /* @__PURE__ */ a(Np, { className: "w-4 h-4 shrink-0" })
              }
            )
          ] }),
          /* @__PURE__ */ a("h2", { className: "text-[13.5px] font-semibold text-[var(--foreground)]", children: _t }),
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
                className: `rounded-[8px] px-2.5 py-1 font-semibold whitespace-nowrap shrink-0 ${P === "week" ? "bg-[var(--card)] text-[var(--foreground)] shadow-sm" : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"}`,
                children: "周视图"
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                onClick: () => M("month"),
                className: `rounded-[8px] px-2.5 py-1 font-semibold whitespace-nowrap shrink-0 ${P === "month" ? "bg-[var(--card)] text-[var(--foreground)] shadow-sm" : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"}`,
                children: "月视图"
              }
            )
          ] }),
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => ut(!0),
              className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--jade-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Ba, { className: "w-3.5 h-3.5 shrink-0" }),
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
              /* @__PURE__ */ a(gn, { className: "w-4 h-4 text-[var(--warning)] shrink-0" }),
              /* @__PURE__ */ s("span", { children: [
                "私人日历读取授权已撤销：未排程时段当前为 ",
                /* @__PURE__ */ a("strong", { children: "可用性未知" }),
                "，系统绝不会对外推荐为空闲。"
              ] })
            ]
          }
        ),
        ie && /* @__PURE__ */ s(
          "div",
          {
            role: "status",
            "data-testid": "calendar-banner",
            className: `flex items-start justify-between gap-2 rounded-[14px] border px-3.5 py-2.5 text-xs ${ie.tone === "warn" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]"}`,
            children: [
              /* @__PURE__ */ a("span", { className: "min-w-0 leading-relaxed", children: ie.text }),
              /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  "aria-label": "关闭提示",
                  onClick: () => me(null),
                  className: "rounded-md p-0.5 opacity-75 hover:opacity-100 whitespace-nowrap shrink-0",
                  children: /* @__PURE__ */ a(Et, { className: "w-3.5 h-3.5 shrink-0" })
                }
              )
            ]
          }
        ),
        P === "week" ? /* @__PURE__ */ s("div", { className: "grid grid-cols-[54px_repeat(7,minmax(0,1fr))] rounded-[14px] border border-[var(--border)] bg-[var(--card)] overflow-hidden flex-1", children: [
          /* @__PURE__ */ a("div", { className: "flex items-center justify-center border-b border-r border-[var(--border)] bg-[var(--dialog)] text-[11px] text-[var(--faint-foreground)]", children: "时间" }),
          et.map((g) => {
            const he = lt.find((de) => de.date === g.date), ye = g.date === h;
            return /* @__PURE__ */ s(
              "div",
              {
                className: `min-w-0 border-b border-r border-[var(--border)] px-1.5 py-2.5 text-center ${ye ? "bg-[var(--primary-soft)]" : "bg-[var(--dialog)]"}`,
                children: [
                  /* @__PURE__ */ s(
                    "div",
                    {
                      className: `text-[11px] truncate ${ye ? "font-bold text-[var(--gold-fg)]" : "text-[var(--muted-foreground)]"}`,
                      children: [
                        g.weekday,
                        ye ? " · 今天" : ""
                      ]
                    }
                  ),
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: `text-base font-bold tabular-nums ${ye ? "text-[var(--gold-fg)]" : "text-[var(--foreground)]"}`,
                      children: g.dayNum
                    }
                  ),
                  he && /* @__PURE__ */ s(
                    "div",
                    {
                      "data-testid": "readonly-deadline-marker",
                      title: he.title,
                      className: "mt-1 inline-flex max-w-full flex-col items-center gap-0.5 rounded-[8px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--warning-fg)] overflow-hidden",
                      children: [
                        /* @__PURE__ */ s("span", { className: "inline-flex max-w-full items-center gap-1 truncate", children: [
                          /* @__PURE__ */ a(Jp, { className: "w-2.5 h-2.5 shrink-0" }),
                          /* @__PURE__ */ s("span", { className: "truncate", children: [
                            he.time,
                            " 截标截止"
                          ] })
                        ] }),
                        he.title && !he.title.includes("截标截止") && /* @__PURE__ */ a("span", { className: "text-[9.5px] font-normal opacity-90 truncate max-w-full", children: he.title })
                      ]
                    }
                  )
                ]
              },
              g.date
            );
          }),
          qb.map((g) => /* @__PURE__ */ s("div", { className: "contents", children: [
            /* @__PURE__ */ a("div", { className: "border-b border-r border-[var(--border)] bg-[var(--dialog)]/50 px-2 py-3 text-right text-[11px] text-[var(--faint-foreground)] tabular-nums", children: g.label }),
            et.map((he) => {
              const ye = Ae.filter((de) => {
                if (de.date !== he.date) return !1;
                const st = Gb(de.startTime);
                return st >= g.startHour && st < g.endHour;
              });
              return /* @__PURE__ */ a(
                "div",
                {
                  role: "button",
                  tabIndex: 0,
                  "aria-label": `空白时段 ${he.date} ${g.defaultStart}`,
                  onClick: (de) => {
                    de.target === de.currentTarget && !u && Ft(he.date, g.defaultStart, g.defaultEnd);
                  },
                  onKeyDown: (de) => {
                    (de.key === "Enter" || de.key === " ") && de.target === de.currentTarget && !u && (de.preventDefault(), Ft(he.date, g.defaultStart, g.defaultEnd));
                  },
                  className: "min-w-0 min-h-[96px] border-b border-r border-[var(--border)] p-1.5 hover:bg-[var(--muted)]/60 space-y-1.5 overflow-hidden",
                  children: ye.map((de) => {
                    const st = !sr(de) && de.status === "cancelled", We = `${de.startTime}–${de.endTime} · ${Gs(de)}`;
                    return /* @__PURE__ */ s(
                      "button",
                      {
                        type: "button",
                        onClick: (at) => {
                          at.stopPropagation(), z(de.id);
                        },
                        className: `block w-full min-w-0 text-left rounded-[8px] border-l-[3px] px-2 py-1.5 text-xs overflow-hidden ${Zs(
                          de,
                          nt
                        )} ${q === de.id ? "ring-2 ring-[var(--ring)]" : ""}`,
                        children: [
                          /* @__PURE__ */ s(
                            "div",
                            {
                              title: Jn(de),
                              className: `font-bold truncate ${st ? "line-through" : ""}`,
                              children: [
                                st ? "[已取消] " : "",
                                Jn(de)
                              ]
                            }
                          ),
                          /* @__PURE__ */ a(
                            "div",
                            {
                              title: We,
                              className: "text-[10.5px] opacity-85 truncate",
                              children: We
                            }
                          )
                        ]
                      },
                      de.id
                    );
                  })
                },
                `${he.date}-${g.label}`
              );
            })
          ] }, g.label))
        ] }) : /* @__PURE__ */ s("div", { className: "grid grid-cols-7 rounded-[14px] border border-[var(--border)] bg-[var(--card)] overflow-hidden flex-1", children: [
          ["周一", "周二", "周三", "周四", "周五", "周六", "周日"].map((g) => /* @__PURE__ */ a(
            "div",
            {
              className: "border-b border-r border-[var(--border)] bg-[var(--dialog)] py-2 text-center text-xs font-semibold text-[var(--muted-foreground)]",
              children: g
            },
            g
          )),
          yt.map((g) => {
            const he = Ae.filter((de) => de.date === g.date), ye = lt.find((de) => de.date === g.date);
            return /* @__PURE__ */ s(
              "div",
              {
                className: "min-w-0 min-h-[82px] border-b border-r border-[var(--border)] p-1.5 text-xs space-y-1 overflow-hidden",
                children: [
                  /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-1", children: [
                    /* @__PURE__ */ a("span", { className: "font-semibold text-[var(--foreground)] tabular-nums", children: g.dayNum }),
                    ye && /* @__PURE__ */ s("span", { className: "rounded bg-[var(--warning-bg)] px-1 text-[10px] font-semibold text-[var(--warning-fg)] truncate max-w-full", children: [
                      ye.time,
                      " 截止"
                    ] })
                  ] }),
                  he.map((de) => {
                    const st = !sr(de) && de.status === "cancelled";
                    return /* @__PURE__ */ s(
                      "button",
                      {
                        type: "button",
                        onClick: () => z(de.id),
                        className: `block w-full truncate rounded px-1.5 py-0.5 text-left text-[11px] border-l-2 ${Zs(
                          de,
                          nt
                        )} ${st ? "line-through" : ""}`,
                        children: [
                          st ? "[已取消] " : "",
                          de.startTime,
                          " ",
                          Jn(de)
                        ]
                      },
                      de.id
                    );
                  })
                ]
              },
              g.date
            );
          })
        ] }),
        Pe && /* @__PURE__ */ s(
          "div",
          {
            "data-testid": "calendar-event-detail",
            className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)] flex flex-wrap items-start justify-between gap-4",
            children: [
              /* @__PURE__ */ s("div", { className: "space-y-1 min-w-0 flex-1", children: [
                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
                  /* @__PURE__ */ a(bp, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                  /* @__PURE__ */ a("span", { className: "text-sm font-bold text-[var(--foreground)]", children: Jn(Pe) }),
                  /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--muted)] px-2.5 py-0.5 text-xs font-medium text-[var(--muted-foreground)]", children: Gs(Pe) })
                ] }),
                /* @__PURE__ */ s("div", { className: "text-xs text-[var(--muted-foreground)]", children: [
                  "时间：",
                  Pe.date,
                  " ",
                  Pe.startTime,
                  "–",
                  Pe.endTime,
                  " (",
                  Pe.timezone,
                  ")",
                  !sr(Pe) && Pe.attendeeEmail ? ` ｜ 受邀方：${Pe.attendeeEmail}` : ""
                ] }),
                sr(Pe) ? /* @__PURE__ */ a("p", { className: "text-xs text-[var(--muted-foreground)]", children: "来源：本人私人日历（仅同步忙闲状态，绝不记录或展示具体事项名称，且无外发邮件入口）。" }) : /* @__PURE__ */ s(Yt, { children: [
                  /* @__PURE__ */ a("p", { className: "text-xs text-[var(--muted-foreground)]", children: Pe.detail }),
                  /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--faint-foreground)]", children: [
                    "邀请应答：",
                    Zb[Pe.imip_partstat],
                    " ｜ 会期状态：",
                    Pe.confirmed_status === "confirmed" ? "已确认" : Pe.confirmed_status === "declined" ? "已拒绝" : Pe.confirmed_status === "cancelled" ? "已取消" : "待确认"
                  ] }),
                  Pe.lastEmailNotification && /* @__PURE__ */ s("div", { className: "mt-1.5 rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-2.5 py-1.5 text-[11.5px] text-[var(--info-fg)]", children: [
                    "已发通知至 ",
                    Pe.lastEmailNotification.to,
                    "：",
                    Pe.lastEmailNotification.subject,
                    "（",
                    Pe.lastEmailNotification.timeSummary,
                    "）"
                  ] })
                ] })
              ] }),
              !sr(Pe) && Pe.canSendEmail ? /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => Nt(Pe, "reschedule"),
                    className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: "改期"
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => Nt(Pe, "counter"),
                    className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: "另提时段"
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => void ft(Pe, "decline"),
                    className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--warning-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: "拒绝"
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => void ft(Pe, "cancel"),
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
    /* @__PURE__ */ a(Kt, { open: Z, onOpenChange: pe, children: /* @__PURE__ */ a(Jt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": l,
        "data-host-tokens": f ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            Qt,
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
                er,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[92vw] max-w-md max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ a(tr, { className: "text-sm font-bold text-[var(--foreground)]", children: ne === "create" ? "新建日程" : ne === "reschedule" ? "改期提议（保留原时段）" : "另提可选时段" }),
                      /* @__PURE__ */ a($t, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭日程窗口",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Et, { className: "w-4 h-4 shrink-0" })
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
                            value: H,
                            onChange: (g) => Ne(g.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                            children: [
                              /* @__PURE__ */ a("option", { value: "human", children: "我自己（个人工作日程）" }),
                              S.map((g) => /* @__PURE__ */ s("option", { value: g.id, children: [
                                "名下 Bot：",
                                g.name,
                                "（",
                                g.mailbox,
                                "）"
                              ] }, g.id))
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
                            value: Le,
                            onChange: (g) => Ke(g.target.value),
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
                            value: I,
                            onChange: (g) => {
                              se(g.target.value), Je(null);
                            },
                            placeholder: "例如：quote@beichen.example",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        ),
                        !Dt.valid && /* @__PURE__ */ a("div", { role: "alert", className: "mt-1 text-xs text-[var(--destructive)] font-medium", children: Dt.error })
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
                              value: Ce,
                              onChange: (g) => Ge(g.target.value),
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
                              value: Qe,
                              onChange: (g) => Se(g.target.value),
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
                              value: ue,
                              onChange: (g) => je(g.target.value),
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
                              value: te,
                              onChange: (g) => Me(g.target.value),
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
                            value: J,
                            onChange: (g) => A(g.target.value),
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
                      /* @__PURE__ */ s("div", { className: "flex justify-end gap-2 pt-2", children: [
                        /* @__PURE__ */ a($t, { asChild: !0, children: /* @__PURE__ */ a(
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
                            disabled: u || !Dt.valid,
                            onClick: () => void ht(),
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
    /* @__PURE__ */ a(Kt, { open: ot, onOpenChange: ut, children: /* @__PURE__ */ a(Jt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": l,
        "data-host-tokens": f ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            Qt,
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
                er,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[92vw] max-w-lg max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ a(tr, { className: "text-sm font-bold text-[var(--foreground)]", children: "外部受邀人看到的忙闲视图（按受邀人隔离预览）" }),
                      /* @__PURE__ */ a($t, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭忙闲预览",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Et, { className: "w-4 h-4 shrink-0" })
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
                            value: O,
                            onChange: (g) => V(g.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                            children: p.map((g) => {
                              var ye;
                              const he = g.identifiers.find(
                                (de) => de.status === "primary" && de.verifiedByReview
                              );
                              return /* @__PURE__ */ s("option", { value: g.id, children: [
                                g.name,
                                " · ",
                                (he == null ? void 0 : he.email) || ((ye = g.identifiers[0]) == null ? void 0 : ye.email)
                              ] }, g.id);
                            })
                          }
                        )
                      ] }),
                      oe && /* @__PURE__ */ s("div", { "data-testid": "external-preview-output", className: "space-y-3", children: [
                        /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2.5 text-xs text-[var(--info-fg)]", children: oe.privacySummary }),
                        /* @__PURE__ */ a("div", { className: "space-y-2", children: oe.slots.map((g) => /* @__PURE__ */ s(
                          "div",
                          {
                            className: "flex items-center justify-between gap-2 rounded-[10px] border border-[var(--border)] bg-[var(--background)] px-3.5 py-2.5 text-xs",
                            children: [
                              /* @__PURE__ */ s("span", { className: "font-medium text-[var(--foreground)]", children: [
                                g.dayLabel,
                                " ",
                                g.startTime,
                                "–",
                                g.endTime
                              ] }),
                              /* @__PURE__ */ a(
                                "span",
                                {
                                  className: `rounded-full px-2.5 py-0.5 font-semibold shrink-0 ${g.availability === "available" ? "bg-[var(--success-bg)] text-[var(--success-fg)]" : g.availability === "proposed" ? "bg-[var(--info-bg)] text-[var(--info-fg)]" : g.availability === "unknown" ? "bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "bg-[var(--muted)] text-[var(--muted-foreground)]"}`,
                                  children: g.displayText
                                }
                              )
                            ]
                          },
                          `${g.date}-${g.startTime}`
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
function Yb(t) {
  switch (t) {
    case "internal_bot":
      return {
        label: "内部 Bot",
        icon: /* @__PURE__ */ a(Yr, { className: "w-3.5 h-3.5 text-[var(--jade-fg)] shrink-0" }),
        cls: "bg-[var(--jade-bg)] border-[var(--jade-border)] text-[var(--jade-fg)]"
      };
    case "external_bot":
      return {
        label: "外部 Bot",
        icon: /* @__PURE__ */ a(Yr, { className: "w-3.5 h-3.5 text-[var(--tone-sky)] shrink-0" }),
        cls: "bg-[var(--info-bg)] border-[var(--info-border)] text-[var(--info-fg)]"
      };
    case "organization":
      return {
        label: "企业邮箱",
        icon: /* @__PURE__ */ a(di, { className: "w-3.5 h-3.5 text-[var(--muted-foreground)] shrink-0" }),
        cls: "bg-[var(--muted)] border-[var(--border)] text-[var(--muted-foreground)]"
      };
    case "person":
      return {
        label: "个人",
        icon: /* @__PURE__ */ a(Hh, { className: "w-3.5 h-3.5 text-[var(--muted-foreground)] shrink-0" }),
        cls: "bg-[var(--muted)] border-[var(--border)] text-[var(--muted-foreground)]"
      };
  }
}
function Xs({ refreshSignal: t = 0 }) {
  const {
    adapter: e,
    controlPlaneHealth: r,
    globalSearch: n,
    setGlobalSearch: o,
    openCompose: i,
    navigateToApp: d,
    navigationParams: l,
    clearNavigationParams: f
  } = xn(), u = r.status === "offline", [h, b] = k("all"), [m, _] = k([]), [p, v] = k({ all: 0, vendor: 0, internal_bot: 0, bot: 0 }), [S, E] = k(null), [P, M] = k(!1), [j, C] = k(!1), [T, R] = k(""), [D, W] = k("2026-12-18"), [X, xe] = k(""), [B, fe] = k(null), q = bt(async () => {
    const [I, se] = await Promise.all([
      e.listContacts({ group: "all" }),
      e.listContacts({ group: h, search: n })
    ]);
    v({
      all: I.length,
      vendor: I.filter((Ce) => Ce.group === "vendor").length,
      internal_bot: I.filter((Ce) => Ce.group === "internal_bot").length,
      bot: I.filter((Ce) => Ce.group === "bot").length
    }), _(se), E((Ce) => se.length === 0 ? null : l != null && l.returnToContactId && se.some((Ge) => Ge.id === l.returnToContactId) ? l.returnToContactId : Ce && se.some((Ge) => Ge.id === Ce) ? Ce : se[0].id);
  }, [e, h, n, l == null ? void 0 : l.returnToContactId]);
  rt(() => {
    q();
  }, [q, t]);
  const z = De(
    () => m.find((I) => I.id === S) ?? null,
    [m, S]
  ), ie = De(() => z ? z.identifiers.find((I) => I.status === "primary" && I.verifiedByReview) ?? z.identifiers.find((I) => I.verifiedByReview) ?? null : null, [z]), me = De(
    () => (z == null ? void 0 : z.identifiers.filter((I) => I.verifiedByReview).length) ?? 0,
    [z]
  ), Z = async () => {
    if (!(!z || !T.trim() || u))
      try {
        await e.addContactIdentifier(z.id, {
          email: T.trim(),
          effectiveFrom: D,
          note: X.trim() || void 0
        }), C(!1), R(""), xe(""), fe("已登记新邮箱（状态：待复核）。未完成复核前，系统不会自动改投至新地址。"), await q();
      } catch (I) {
        fe(I instanceof Error ? I.message : "添加失败");
      }
  }, pe = async (I, se) => {
    if (!(!z || u))
      try {
        await e.reviewContactIdentifier(z.id, I, se), fe(
          se === "approve_primary" ? "已完成独立复核：新邮箱已设为当前投递地址，原邮箱保留为历史记录。" : "已解除该邮箱关联。"
        ), await q();
      } catch (Ce) {
        fe(Ce instanceof Error ? Ce.message : "操作失败");
      }
  }, ne = n.trim(), Ze = ne.length > 0, _e = p.all === 0 && m.length === 0 && !Ze, Oe = p.all > 0 && m.length === 0 && !Ze, Le = _e || Oe, Ke = {
    all: "全部联系人",
    vendor: "外部联系人",
    internal_bot: "内部 Bot（本企业）",
    bot: "外部 Bot"
  };
  return /* @__PURE__ */ s(
    "div",
    {
      className: `grid grid-cols-1 ${Le ? "lg:grid-cols-[232px_1fr]" : "lg:grid-cols-[232px_1fr_360px]"} min-h-0 h-full bg-[var(--background)] text-[var(--foreground)]`,
      children: [
        /* @__PURE__ */ s(
          "nav",
          {
            "aria-label": "联系人分组",
            className: "border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] p-3.5 flex flex-col overflow-y-auto",
            children: [
              /* @__PURE__ */ a("div", { className: "mb-1.5 px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "通讯录分组" }),
              /* @__PURE__ */ a("div", { className: "space-y-0.5", children: [
                { id: "all", label: "全部联系人", count: p.all, icon: oa },
                { id: "vendor", label: "外部联系人", count: p.vendor, icon: di },
                {
                  id: "internal_bot",
                  label: "内部 Bot（本企业）",
                  count: p.internal_bot,
                  icon: Yr
                },
                { id: "bot", label: "外部 Bot", count: p.bot, icon: zp }
              ].map((I) => {
                const se = I.icon, Ce = h === I.id;
                return /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    "aria-current": Ce ? "page" : void 0,
                    onClick: () => {
                      f(), b(I.id), fe(null);
                    },
                    className: `flex h-9 w-full items-center justify-between gap-2 rounded-[10px] px-2.5 text-[13px] whitespace-nowrap shrink-0 ${Ce ? "bg-[var(--sidebar-accent)] font-bold text-[var(--sidebar-accent-foreground)]" : "font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)]"}`,
                    children: [
                      /* @__PURE__ */ s("span", { className: "flex items-center gap-2.5 min-w-0", children: [
                        /* @__PURE__ */ a(
                          se,
                          {
                            className: `w-4 h-4 shrink-0 ${Ce ? "text-[var(--sidebar-accent-foreground)]" : "text-[var(--faint-foreground)]"}`
                          }
                        ),
                        /* @__PURE__ */ a("span", { className: "truncate", children: I.label })
                      ] }),
                      /* @__PURE__ */ a(
                        "span",
                        {
                          className: `text-[11.5px] font-semibold tabular-nums shrink-0 ${Ce ? "text-[var(--sidebar-accent-foreground)]" : "text-[var(--faint-foreground)]"}`,
                          children: I.count
                        }
                      )
                    ]
                  },
                  I.id
                );
              }) })
            ]
          }
        ),
        /* @__PURE__ */ s(
          "div",
          {
            className: `${Le ? "" : "border-r border-[var(--border)]"} bg-[var(--background)] flex flex-col min-w-0 min-h-0`,
            children: [
              /* @__PURE__ */ s("div", { className: "flex h-12 shrink-0 items-center justify-between border-b border-[var(--border)] px-4", children: [
                /* @__PURE__ */ a("strong", { className: "text-[13.5px] font-semibold text-[var(--foreground)]", children: "联系人列表" }),
                /* @__PURE__ */ s("span", { className: "text-xs text-[var(--muted-foreground)] tabular-nums", children: [
                  "共 ",
                  m.length,
                  " 位联系人"
                ] })
              ] }),
              /* @__PURE__ */ a("div", { className: "divide-y divide-[var(--border)] overflow-y-auto flex-1 min-h-0 flex flex-col", children: m.length === 0 ? _e ? /* @__PURE__ */ a(
                "div",
                {
                  "data-testid": "contacts-empty-state",
                  className: "flex flex-1 items-center justify-center p-8",
                  children: /* @__PURE__ */ s("div", { className: "w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] px-6 py-8 text-center shadow-[var(--shadow-card)] space-y-3", children: [
                    /* @__PURE__ */ a("div", { className: "mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full bg-[var(--muted)] text-[var(--muted-foreground)]", children: /* @__PURE__ */ a(oa, { className: "w-5 h-5" }) }),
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
                          /* @__PURE__ */ a(ya, { className: "w-3.5 h-3.5 shrink-0" }),
                          "写一封邮件"
                        ]
                      }
                    ) })
                  ] })
                }
              ) : Oe ? /* @__PURE__ */ a(
                "div",
                {
                  "data-testid": "contacts-group-empty-state",
                  className: "flex flex-1 items-center justify-center p-8",
                  children: /* @__PURE__ */ s("div", { className: "w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] px-6 py-8 text-center shadow-[var(--shadow-card)] space-y-3", children: [
                    /* @__PURE__ */ a("div", { className: "mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full bg-[var(--muted)] text-[var(--muted-foreground)]", children: /* @__PURE__ */ a(oa, { className: "w-5 h-5" }) }),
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
                          f(), b("all"), fe(null);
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
              ) : m.map((I) => {
                const se = I.id === S, Ce = I.identifiers.find((je) => je.status === "primary" && je.verifiedByReview) ?? I.identifiers.find((je) => je.verifiedByReview), Ge = I.identifiers.some((je) => je.status === "pending_review"), ue = Yb(I.kind);
                return /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    "aria-label": `${I.name}（${I.org}）`,
                    onClick: () => {
                      E(I.id), M(!1), C(!1), fe(null);
                    },
                    className: `flex w-full items-center justify-between gap-3 px-4 py-3 text-left ${se ? "bg-[var(--accent)] border-l-[3px] border-l-[var(--primary)] pl-[13px]" : "bg-transparent hover:bg-[var(--muted)]/60"}`,
                    children: [
                      /* @__PURE__ */ s("div", { className: "flex items-center gap-3 min-w-0", children: [
                        /* @__PURE__ */ a(
                          "span",
                          {
                            className: "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold text-[var(--primary-foreground)]",
                            style: {
                              backgroundColor: I.kind === "internal_bot" ? "var(--tone-jade)" : I.kind === "external_bot" ? "var(--tone-sky)" : "var(--primary)"
                            },
                            children: I.name[0]
                          }
                        ),
                        /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                          /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                            /* @__PURE__ */ a("span", { className: "text-[13.5px] font-bold text-[var(--foreground)] truncate", children: I.name }),
                            /* @__PURE__ */ s(
                              "span",
                              {
                                className: `inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap shrink-0 ${ue.cls}`,
                                children: [
                                  ue.icon,
                                  ue.label
                                ]
                              }
                            ),
                            I.sameNamePeerIds && I.sameNamePeerIds.length > 0 && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--warning-bg)] border border-[var(--warning-border)] px-2 py-0.5 text-[10px] font-medium text-[var(--warning-fg)] whitespace-nowrap shrink-0", children: "同名独立主体" })
                          ] }),
                          /* @__PURE__ */ s("div", { className: "text-xs text-[var(--muted-foreground)] truncate mt-0.5", children: [
                            I.org,
                            " · ",
                            (Ce == null ? void 0 : Ce.email) || "无已复核地址"
                          ] }),
                          Ge && /* @__PURE__ */ a("div", { className: "text-[11px] font-medium text-[var(--warning)] mt-0.5 truncate", children: "存在待复核新邮箱（未复核前不自动改投）" })
                        ] })
                      ] }),
                      /* @__PURE__ */ a(
                        "span",
                        {
                          title: I.verifyLabel,
                          className: "shrink-0 max-w-[140px] truncate rounded-full border border-[var(--border)] bg-[var(--muted)] px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]",
                          children: I.verifyLabel
                        }
                      )
                    ]
                  },
                  I.id
                );
              }) })
            ]
          }
        ),
        !Le && /* @__PURE__ */ a(
          "div",
          {
            className: "bg-[var(--dialog)] p-5 overflow-y-auto min-h-0",
            "aria-label": "联系人详情",
            children: z ? /* @__PURE__ */ s("div", { className: "space-y-4", children: [
              /* @__PURE__ */ s("div", { className: "flex items-center gap-3", children: [
                /* @__PURE__ */ a(
                  "span",
                  {
                    className: "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-base font-bold text-[var(--primary-foreground)]",
                    style: {
                      backgroundColor: z.kind === "internal_bot" ? "var(--tone-jade)" : z.kind === "external_bot" ? "var(--tone-sky)" : "var(--primary)"
                    },
                    children: z.name[0]
                  }
                ),
                /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                  /* @__PURE__ */ a("div", { className: "text-base font-bold text-[var(--foreground)] truncate", children: z.name }),
                  /* @__PURE__ */ s("div", { className: "text-xs text-[var(--muted-foreground)] truncate", children: [
                    z.org,
                    z.roleLabel ? ` · ${z.roleLabel}` : ""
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
                    disabled: !ie,
                    onClick: () => {
                      ie && i({
                        mode: "new",
                        senderMode: "human",
                        to: ie.email,
                        subject: "",
                        body: ""
                      });
                    },
                    className: "inline-flex items-center justify-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(ya, { className: "w-3.5 h-3.5 shrink-0" }),
                      "写邮件"
                    ]
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => {
                      const I = z.identifiers.filter((se) => se.verifiedByReview).map((se) => se.email);
                      d("mail", {
                        confirmedEmailsOnly: I,
                        returnToContactId: z.id
                      });
                    },
                    className: "inline-flex items-center justify-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(Hp, { className: "w-3.5 h-3.5 shrink-0" }),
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
                      z.kind !== "internal_bot" && /* @__PURE__ */ s(
                        "button",
                        {
                          type: "button",
                          disabled: u,
                          onClick: () => C((I) => !I),
                          className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-[11.5px] font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                          children: [
                            /* @__PURE__ */ a(Mn, { className: "w-3.5 h-3.5 shrink-0" }),
                            "添加邮箱"
                          ]
                        }
                      )
                    ] }),
                    /* @__PURE__ */ a("div", { className: "space-y-2", children: z.identifiers.map((I) => {
                      const se = I.verifiedByReview && me <= 1;
                      return /* @__PURE__ */ s(
                        "div",
                        {
                          className: `rounded-[10px] border p-2.5 text-xs ${I.status === "pending_review" ? "border-[var(--warning-border)] bg-[var(--warning-bg)]" : I.status === "historical" ? "border-[var(--border)] bg-[var(--muted)]" : "border-[var(--jade-border)] bg-[var(--jade-bg)]"}`,
                          children: [
                            /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
                              /* @__PURE__ */ a("span", { className: "font-mono font-semibold text-[var(--foreground)] break-all", children: I.email }),
                              /* @__PURE__ */ a(
                                "span",
                                {
                                  className: `shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${I.status === "primary" ? "bg-[var(--card)] text-[var(--jade-fg)] border border-[var(--jade-border)]" : I.status === "historical" ? "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--border)]" : "bg-[var(--card)] text-[var(--warning-fg)] border border-[var(--warning-border)]"}`,
                                  children: I.status === "primary" ? "当前投递" : I.status === "historical" ? "历史旧邮箱" : "待复核（不自动改投）"
                                }
                              )
                            ] }),
                            /* @__PURE__ */ s("div", { className: "mt-1 text-[11px] text-[var(--muted-foreground)]", children: [
                              "生效时间：",
                              I.effectiveFrom,
                              I.effectiveUntil ? ` 至 ${I.effectiveUntil}` : " 起"
                            ] }),
                            I.note && /* @__PURE__ */ a("div", { className: "mt-0.5 text-[11px] text-[var(--muted-foreground)]", children: I.note }),
                            /* @__PURE__ */ s("div", { className: "mt-2 flex flex-wrap gap-1.5", children: [
                              I.status === "pending_review" && /* @__PURE__ */ s(
                                "button",
                                {
                                  type: "button",
                                  disabled: u,
                                  onClick: () => void pe(I.id, "approve_primary"),
                                  className: "inline-flex items-center gap-1 rounded-[8px] bg-[var(--primary)] px-2.5 py-1 text-[11px] font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                                  children: [
                                    /* @__PURE__ */ a(xa, { className: "w-3 h-3 shrink-0" }),
                                    "复核通过并启用"
                                  ]
                                }
                              ),
                              !se && /* @__PURE__ */ s(
                                "button",
                                {
                                  type: "button",
                                  disabled: u,
                                  onClick: () => void pe(I.id, "unlink"),
                                  className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                                  children: [
                                    /* @__PURE__ */ a(zh, { className: "w-3 h-3 shrink-0" }),
                                    "解除关联"
                                  ]
                                }
                              )
                            ] })
                          ]
                        },
                        I.id
                      );
                    }) }),
                    j && z.kind !== "internal_bot" && /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] p-3 space-y-2", children: [
                      /* @__PURE__ */ a("div", { className: "text-xs font-semibold text-[var(--info-fg)]", children: "登记新邮箱（待复核，不会立即改投）" }),
                      /* @__PURE__ */ a(
                        "input",
                        {
                          type: "email",
                          "aria-label": "新邮箱地址",
                          value: T,
                          onChange: (I) => R(I.target.value),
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
                          onChange: (I) => W(I.target.value),
                          className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                        }
                      ),
                      /* @__PURE__ */ a(
                        "input",
                        {
                          type: "text",
                          "aria-label": "换址备注",
                          value: X,
                          onChange: (I) => xe(I.target.value),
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
                      /* @__PURE__ */ a(fh, { className: "w-3.5 h-3.5 shrink-0" }),
                      /* @__PURE__ */ a("span", { children: "核验电话" })
                    ] }),
                    z.independentVerificationPhone ? /* @__PURE__ */ s(Yt, { children: [
                      /* @__PURE__ */ a("div", { className: "font-mono text-sm font-bold text-[var(--foreground)]", children: z.independentVerificationPhone.number }),
                      /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--success-fg)] opacity-90", children: [
                        "来源：",
                        z.independentVerificationPhone.source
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
                      /* @__PURE__ */ a(_l, { className: "w-3.5 h-3.5 text-[var(--faint-foreground)] shrink-0" }),
                      /* @__PURE__ */ a("span", { children: "联系电话" })
                    ] }),
                    z.regularPhones.length > 0 ? z.regularPhones.map((I) => /* @__PURE__ */ a("div", { className: "text-[var(--muted-foreground)]", children: I }, I)) : /* @__PURE__ */ a("div", { className: "text-[var(--faint-foreground)]", children: "暂无记录" })
                  ]
                }
              ),
              /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-3.5 shadow-[var(--shadow-card)] text-xs space-y-2", children: [
                /* @__PURE__ */ a("div", { className: "text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "身份核验" }),
                /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
                  /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-1.5 font-semibold text-[var(--foreground)] min-w-0", children: [
                    fd(z.verificationLevel) ? /* @__PURE__ */ a(Da, { className: "w-4 h-4 text-[var(--success)] shrink-0" }) : /* @__PURE__ */ a(El, { className: "w-4 h-4 text-[var(--faint-foreground)] shrink-0" }),
                    /* @__PURE__ */ a("span", { className: "truncate", title: z.verifyLabel, children: z.verifyLabel })
                  ] }),
                  /* @__PURE__ */ s(
                    "button",
                    {
                      type: "button",
                      onClick: () => M((I) => !I),
                      className: "inline-flex items-center gap-1 text-[var(--link)] font-medium hover:underline whitespace-nowrap shrink-0",
                      children: [
                        "核验依据",
                        P ? /* @__PURE__ */ a(ci, { className: "w-3.5 h-3.5 shrink-0" }) : /* @__PURE__ */ a(li, { className: "w-3.5 h-3.5 shrink-0" })
                      ]
                    }
                  )
                ] }),
                P && /* @__PURE__ */ a("ul", { className: "list-disc pl-4 space-y-1 text-[var(--muted-foreground)] pt-2 border-t border-[var(--border)]", children: z.verifyEvidence.map((I) => /* @__PURE__ */ a("li", { children: I }, I)) }),
                /* @__PURE__ */ s("div", { className: "pt-1 text-[var(--muted-foreground)]", children: [
                  "备注：",
                  z.note
                ] })
              ] })
            ] }) : /* @__PURE__ */ s("div", { className: "flex h-full flex-col items-center justify-center text-center text-[var(--faint-foreground)] py-16", children: [
              /* @__PURE__ */ a("div", { className: "text-sm font-medium text-[var(--muted-foreground)]", children: "未选中联系人" }),
              /* @__PURE__ */ a("p", { className: "mt-1 text-xs", children: Ze ? "当前搜索条件下暂无匹配联系人，请调整或清除搜索词。" : "请选择左侧联系人查看详情。" })
            ] })
          }
        )
      ]
    }
  );
}
const Kb = 512 * 1024, Ys = 1080, Ks = 648, Jb = {
  org: "企业名称",
  name: "姓名",
  title: "职位",
  mailbox: "邮箱",
  phone: "电话",
  website: "官网",
  boundary: "说明",
  badge: "标识",
  custom: "自定义"
}, Js = {
  left: "左对齐",
  center: "居中对齐",
  right: "右对齐"
};
function Ql(t) {
  if (!t || !t.trim()) return !1;
  const e = t.trim();
  return /^https?:\/\//i.test(e) || /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(e);
}
function ec(t, e) {
  var o, i;
  const n = (((i = (o = t.elements.find((d) => d.kind === "org")) == null ? void 0 : o.text) == null ? void 0 : i.trim()) || (e == null ? void 0 : e.trim()) || "企").replace(/^[\s【\[「『(（]+/, "").trim();
  return Array.from(n)[0] || "企";
}
async function Qb(t) {
  const e = document.createElement("canvas");
  e.width = Ys, e.height = Ks;
  const r = e.getContext("2d");
  if (!r)
    throw new Error("当前浏览器环境不支持 Canvas PNG 导出");
  const n = Ys / t.width, o = Ks / t.height;
  if (r.scale(n, o), t.backgroundGradientEnd) {
    const d = r.createLinearGradient(0, 0, t.width, t.height);
    d.addColorStop(0, t.backgroundColor), d.addColorStop(1, t.backgroundGradientEnd), r.fillStyle = d;
  } else
    r.fillStyle = t.backgroundColor;
  r.fillRect(0, 0, t.width, t.height), t.preset === "classic_split" && (r.fillStyle = t.accentColor, r.fillRect(0, 0, 290, t.height)), r.fillStyle = t.accentBarColor || t.accentColor, r.fillRect(0, 0, t.width, 10);
  const i = () => {
    const d = Math.min(12, Math.round(t.logoSize * 0.22)), l = t.logoX, f = t.logoY, u = t.logoSize;
    r.fillStyle = t.accentColor, r.beginPath(), r.moveTo(l + d, f), r.lineTo(l + u - d, f), r.quadraticCurveTo(l + u, f, l + u, f + d), r.lineTo(l + u, f + u - d), r.quadraticCurveTo(l + u, f + u, l + u - d, f + u), r.lineTo(l + d, f + u), r.quadraticCurveTo(l, f + u, l, f + u - d), r.lineTo(l, f + d), r.quadraticCurveTo(l, f, l + d, f), r.closePath(), r.fill(), r.fillStyle = "#ffffff", r.font = `700 ${Math.round(u * 0.48)}px "PingFang SC", "Microsoft YaHei", sans-serif`, r.textAlign = "center", r.textBaseline = "middle", r.fillText(ec(t), l + u / 2, f + u / 2 + 1);
  };
  if (Ql(t.logoUrl))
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
        const _ = b < 3 && m < 3 || b < 3 && m > 9 || b > 9 && m < 3, p = (b * 31 + m * 17 + h.length * 7) % 5 < 2;
        (_ || p) && r.fillRect(750 + m * u, 340 + b * u, u - 1, u - 1);
      }
  }
  for (const d of t.elements) {
    if (!d.visible) continue;
    const l = d.fontWeight === "bold" ? "700" : d.fontWeight === "semibold" ? "600" : d.fontWeight === "medium" ? "500" : "400";
    r.font = `${l} ${d.fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif`, r.fillStyle = d.color, r.textAlign = d.align, r.textBaseline = "top", r.fillText(d.text, d.x, d.y, 760);
  }
  return r.fillStyle = t.preset === "tech_dark" || t.preset === "brand_gradient" ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.05)", r.fillRect(0, 488, t.width, 52), r.font = '500 14px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif', r.fillStyle = t.preset === "tech_dark" || t.preset === "brand_gradient" ? "#cbd5e1" : "#475569", r.textAlign = "left", r.textBaseline = "middle", r.fillText(t.complianceFootnote, 56, 514, 790), e.toDataURL("image/png");
}
function Uo({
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
  const m = Vo(Pa), _ = d ?? (m == null ? void 0 : m.adapter), p = l ?? (m == null ? void 0 : m.controlPlaneHealth.status) === "offline", [v, S] = k(
    () => r ? structuredClone(r) : ta("minimal_white", n)
  ), [E, P] = k(f ?? ""), [M, j] = k(u ?? !0), C = f !== void 0, [T, R] = k("el_name"), [D, W] = k(!0), [X, xe] = k(""), [B, fe] = k(!1), [q, z] = k(null), [ie, me] = k([]), [Z, pe] = k(null), [ne, Ze] = k(!1), [_e, Oe] = k(null), Le = rr(null), Ke = rr(null);
  rt(() => {
    var H;
    if (!t) return;
    const A = r ? structuredClone(r) : ta("minimal_white", n);
    S(A), R(((H = A.elements[0]) == null ? void 0 : H.id) || "el_name"), pe(null), Oe(null), f !== void 0 && P(f), u !== void 0 && j(u);
  }, [t, r, n.displayName, n.orgName, f, u]);
  const I = De(
    () => v.elements.find((A) => A.id === T) ?? v.elements[0] ?? null,
    [v.elements, T]
  ), se = (A) => {
    I && S((H) => ({
      ...H,
      elements: H.elements.map(
        (Ne) => Ne.id === I.id ? { ...Ne, ...A } : Ne
      )
    }));
  }, Ce = (A) => {
    var Ne;
    const H = ta(A, {
      ...n,
      logoUrl: v.logoUrl
    });
    S(H), R(((Ne = H.elements[0]) == null ? void 0 : Ne.id) || "el_name"), pe(null);
  }, Ge = async () => {
    var A;
    if (!(p || B || !_)) {
      if (!X.trim()) {
        Oe("请先用一句话描述希望生成的名片风格或行业气质");
        return;
      }
      Oe(null), fe(!0);
      try {
        const H = await _.generateBusinessCardsWithAi({
          prompt: X.trim(),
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
        z(H.engineSource), me(H.candidates), H.candidates[0] && (S(structuredClone(H.candidates[0].canvas)), R(((A = H.candidates[0].canvas.elements[0]) == null ? void 0 : A.id) || "el_name")), pe(null);
      } catch (H) {
        Oe(H instanceof Error ? H.message : "AI 生成 3 套真名片失败");
      } finally {
        fe(!1);
      }
    }
  }, ue = (A) => {
    var Xe;
    const H = (Xe = A.target.files) == null ? void 0 : Xe[0];
    if (!H) return;
    if (!/^image\/(png|jpeg|webp)$/.test(H.type)) {
      Oe("Logo 仅支持 PNG、JPEG 或 WebP 格式图片");
      return;
    }
    if (H.size > Kb) {
      Oe("Logo 体积不能超过 512KB");
      return;
    }
    const Ne = new FileReader();
    Ne.onload = () => {
      typeof Ne.result == "string" && S((Je) => ({ ...Je, logoUrl: Ne.result }));
    }, Ne.readAsDataURL(H);
  }, je = (A, H) => {
    var Ne, Xe;
    A.stopPropagation(), R(H.id), Ke.current = {
      elId: H.id,
      startClientX: A.clientX,
      startClientY: A.clientY,
      origX: H.x,
      origY: H.y
    }, (Xe = (Ne = A.currentTarget).setPointerCapture) == null || Xe.call(Ne, A.pointerId);
  }, te = (A) => {
    const H = Ke.current, Ne = Le.current;
    if (!H || !Ne) return;
    const Xe = Ne.getBoundingClientRect();
    if (Xe.width <= 0 || Xe.height <= 0) return;
    const Je = (A.clientX - H.startClientX) / Xe.width * v.width, ot = (A.clientY - H.startClientY) / Xe.height * v.height;
    let ut = Math.max(0, Math.min(v.width - 40, H.origX + Je)), O = Math.max(0, Math.min(v.height - 60, H.origY + ot));
    D && (ut = Math.round(ut / 8) * 8, O = Math.round(O / 8) * 8), S((V) => ({
      ...V,
      elements: V.elements.map(
        (oe) => oe.id === H.elId ? { ...oe, x: Math.round(ut), y: Math.round(O) } : oe
      )
    }));
  }, Me = () => {
    Ke.current = null;
  }, Qe = async (A) => {
    Oe(null);
    try {
      const H = await Qb(v);
      if (pe(H), A) {
        const Ne = document.createElement("a");
        Ne.href = H, Ne.download = `${n.displayName || "torchlink-card"}-1080x648.png`, Ne.click();
      }
    } catch (H) {
      Oe(H instanceof Error ? H.message : "导出高清 PNG 名片失败");
    }
  }, Se = async () => {
    if (!(p || ne || !o)) {
      Ze(!0), Oe(null);
      try {
        await h(
          v,
          C ? { signatureText: E, autoAppendSignature: M } : void 0
        ), b == null || b();
      } catch (A) {
        Oe(A instanceof Error ? A.message : "保存默认名片失败");
      } finally {
        Ze(!1);
      }
    }
  }, J = v.backgroundGradientEnd ? {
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
                /* @__PURE__ */ a(Bo, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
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
                  value: X,
                  onChange: (A) => xe(A.target.value),
                  placeholder: "如：高端新能源暗黑科技风格，突出火焰品牌色",
                  className: "flex-1 min-w-0 rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                }
              ),
              /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  disabled: p || B,
                  onClick: () => void Ge(),
                  className: "whitespace-nowrap shrink-0 rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50",
                  children: B ? "生成中..." : "生成 3 套"
                }
              )
            ] }),
            ie.length > 0 && /* @__PURE__ */ a("div", { className: "grid grid-cols-3 gap-1.5 pt-1", "data-testid": "ai-card-candidates", children: ie.map((A) => /* @__PURE__ */ s(
              "button",
              {
                type: "button",
                onClick: () => {
                  var H;
                  S(structuredClone(A.canvas)), R(((H = A.canvas.elements[0]) == null ? void 0 : H.id) || "el_name"), pe(null);
                },
                className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-2 text-left hover:border-[var(--ring)]",
                children: [
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: "h-8 w-full rounded mb-1 border border-[var(--border)]",
                      style: {
                        background: A.canvas.backgroundGradientEnd ? `linear-gradient(135deg, ${A.canvas.backgroundColor}, ${A.canvas.backgroundGradientEnd})` : A.canvas.backgroundColor
                      }
                    }
                  ),
                  /* @__PURE__ */ a("div", { className: "font-bold text-[11px] text-[var(--foreground)] truncate", children: A.title }),
                  /* @__PURE__ */ a("div", { className: "text-[10px] text-[var(--muted-foreground)] truncate", children: A.styleTag })
                ]
              },
              A.id
            )) })
          ]
        }
      ),
      _e && /* @__PURE__ */ a(
        "div",
        {
          role: "alert",
          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
          children: _e
        }
      ),
      /* @__PURE__ */ s("div", { className: "space-y-2", children: [
        /* @__PURE__ */ a("div", { className: "font-bold text-[var(--muted-foreground)]", children: "快速风格预设" }),
        /* @__PURE__ */ a("div", { className: "grid grid-cols-2 gap-1.5", children: [
          { id: "minimal_white", label: "极简白瓷" },
          { id: "tech_dark", label: "深空科技" },
          { id: "brand_gradient", label: "品牌渐变" },
          { id: "classic_split", label: "经典双栏" }
        ].map((A) => /* @__PURE__ */ a(
          "button",
          {
            type: "button",
            onClick: () => Ce(A.id),
            className: `rounded-[10px] border px-2.5 py-1.5 font-semibold whitespace-nowrap shrink-0 ${v.preset === A.id ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" : "bg-[var(--card)] text-[var(--foreground)] border-[var(--input)] hover:bg-[var(--muted)]"}`,
            children: A.label
          },
          A.id
        )) }),
        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 pt-1", children: [
          /* @__PURE__ */ s("label", { className: "inline-flex items-center gap-1 cursor-pointer rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0", children: [
            /* @__PURE__ */ a(Tl, { className: "w-3 h-3 shrink-0" }),
            "上传 Logo",
            /* @__PURE__ */ a(
              "input",
              {
                type: "file",
                accept: "image/png,image/jpeg,image/webp",
                onChange: ue,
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
                onChange: (A) => S((H) => ({ ...H, showQrCode: A.target.checked })),
                className: "shrink-0"
              }
            ),
            "显示核验二维码"
          ] }),
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => W((A) => !A),
              className: `inline-flex items-center gap-1 rounded-[10px] border px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 ${D ? "border-[var(--jade-border)] bg-[var(--jade-bg)] text-[var(--jade-fg)]" : "border-[var(--input)] bg-[var(--card)] text-[var(--muted-foreground)]"}`,
              children: [
                /* @__PURE__ */ a(Up, { className: "w-3 h-3 shrink-0" }),
                "网格对齐"
              ]
            }
          ),
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => Ce(v.preset),
              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(wh, { className: "w-3 h-3 shrink-0" }),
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
                checked: M,
                onChange: (A) => j(A.target.checked)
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
            onChange: (A) => P(A.target.value),
            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
          }
        )
      ] }),
      I && /* @__PURE__ */ s("div", { className: "rounded-xl bg-[var(--dialog)] p-3 space-y-2.5", children: [
        /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
          /* @__PURE__ */ s("span", { className: "font-bold text-[var(--foreground)] truncate", children: [
            "选中图层微调（",
            Jb[I.kind],
            "）"
          ] }),
          /* @__PURE__ */ a(
            "button",
            {
              type: "button",
              onClick: () => se({ visible: !I.visible }),
              className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-0.5 text-[11px] text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: I.visible ? /* @__PURE__ */ s(Yt, { children: [
                /* @__PURE__ */ a(Ba, { className: "w-3 h-3 shrink-0" }),
                " 显示中"
              ] }) : /* @__PURE__ */ s(Yt, { children: [
                /* @__PURE__ */ a(kl, { className: "w-3 h-3 shrink-0" }),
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
            value: I.text,
            onChange: (A) => se({ text: A.target.value }),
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
                value: I.fontSize,
                onChange: (A) => se({
                  fontSize: Math.max(10, Math.min(64, Number(A.target.value) || 16))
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
                value: I.color,
                onChange: (A) => se({ color: A.target.value }),
                className: "h-7 w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)]"
              }
            )
          ] }),
          /* @__PURE__ */ s("div", { children: [
            /* @__PURE__ */ a("span", { className: "text-[10.5px] text-[var(--muted-foreground)] block", children: "对齐" }),
            /* @__PURE__ */ a("div", { className: "flex gap-1 mt-0.5", children: ["left", "center", "right"].map((A) => /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": Js[A],
                title: Js[A],
                onClick: () => se({ align: A }),
                className: `rounded-[8px] border p-1 whitespace-nowrap shrink-0 ${I.align === A ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" : "bg-[var(--background)] text-[var(--muted-foreground)] border-[var(--input)] hover:bg-[var(--muted)]"}`,
                children: A === "left" ? /* @__PURE__ */ a(np, { className: "w-3 h-3 shrink-0" }) : A === "center" ? /* @__PURE__ */ a(tp, { className: "w-3 h-3 shrink-0" }) : /* @__PURE__ */ a(op, { className: "w-3 h-3 shrink-0" })
              },
              A
            )) })
          ] })
        ] }),
        /* @__PURE__ */ s("div", { className: "flex items-center justify-between text-[11px] text-[var(--muted-foreground)]", children: [
          /* @__PURE__ */ s("span", { className: "tabular-nums", children: [
            "坐标：X=",
            Math.round(I.x),
            ", Y=",
            Math.round(I.y)
          ] }),
          /* @__PURE__ */ s("div", { className: "flex gap-1 shrink-0", children: [
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "向左微调",
                onClick: () => se({ x: Math.max(0, I.x - 8) }),
                className: "rounded border border-[var(--input)] bg-[var(--background)] px-1.5 py-0.5 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                children: "←"
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "向上微调",
                onClick: () => se({ y: Math.max(0, I.y - 8) }),
                className: "rounded border border-[var(--input)] bg-[var(--background)] px-1.5 py-0.5 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                children: "↑"
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "向下微调",
                onClick: () => se({ y: Math.min(480, I.y + 8) }),
                className: "rounded border border-[var(--input)] bg-[var(--background)] px-1.5 py-0.5 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                children: "↓"
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "向右微调",
                onClick: () => se({ x: Math.min(860, I.x + 8) }),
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
              onClick: () => void Qe(!1),
              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Zp, { className: "w-3.5 h-3.5 shrink-0" }),
                "实时图片预览"
              ]
            }
          ),
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => void Qe(!0),
              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-3 py-1.5 font-semibold text-[var(--jade-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a($o, { className: "w-3.5 h-3.5 shrink-0" }),
                "下载高清 PNG 名片（1080×648）"
              ]
            }
          )
        ] })
      ] }),
      /* @__PURE__ */ a("div", { className: "flex justify-center", children: /* @__PURE__ */ s(
        "div",
        {
          ref: Le,
          "data-testid": "business-card-stage",
          onPointerMove: te,
          onPointerUp: Me,
          onPointerLeave: Me,
          style: J,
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
            Ql(v.logoUrl) ? /* @__PURE__ */ a(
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
                children: ec(v, n.orgName)
              }
            ),
            v.elements.filter((A) => A.visible).map((A) => {
              const H = A.id === (I == null ? void 0 : I.id);
              return /* @__PURE__ */ a(
                "div",
                {
                  role: "button",
                  tabIndex: 0,
                  onPointerDown: (Ne) => je(Ne, A),
                  onClick: (Ne) => {
                    Ne.stopPropagation(), R(A.id);
                  },
                  style: {
                    left: `${A.x / v.width * 100}%`,
                    top: `${A.y / v.height * 100}%`,
                    color: A.color,
                    fontSize: `${Math.max(10, Math.round(A.fontSize * 0.66))}px`,
                    fontWeight: A.fontWeight === "bold" ? 700 : A.fontWeight === "semibold" ? 600 : A.fontWeight === "medium" ? 500 : 400,
                    textAlign: A.align
                  },
                  className: `absolute max-w-[78%] cursor-move rounded px-1 py-0.5 leading-snug transition ${H ? "ring-2 ring-orange-400 bg-orange-400/10" : "hover:ring-1 hover:ring-blue-300"}`,
                  children: A.text
                },
                A.id
              );
            }),
            v.showQrCode && /* @__PURE__ */ s("div", { className: "absolute right-[4%] bottom-[11%] flex flex-col items-end gap-1 pointer-events-none", children: [
              /* @__PURE__ */ a(
                "div",
                {
                  "aria-label": "名片核验二维码",
                  className: "w-[72px] aspect-square rounded-lg bg-white p-1 border border-slate-200 shadow-sm grid grid-cols-4 gap-0.5",
                  children: Array.from({ length: 16 }).map((A, H) => /* @__PURE__ */ a(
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
              onClick: () => void Se(),
              className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
              children: ne ? "保存中..." : "保存为默认名片"
            }
          )
        ] })
      ] })
    ] })
  ] });
}
function eg({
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
  autoAppendSignature: _,
  onSaveCanvas: p
}) {
  const v = Vo(Pa), S = u ?? (v == null ? void 0 : v.resolvedTheme) ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), E = h ?? (v == null ? void 0 : v.hostTokensInherited) ?? !1;
  return /* @__PURE__ */ a(Kt, { open: t, onOpenChange: e, children: /* @__PURE__ */ a(Jt, { container: b ?? void 0, children: /* @__PURE__ */ s(
    "div",
    {
      className: "torchlink-mount-root",
      "data-torchling-theme": "v3",
      "data-theme": S,
      "data-host-tokens": E ? "inherited" : "fallback",
      children: [
        /* @__PURE__ */ a(
          Qt,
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
              er,
              {
                "aria-describedby": void 0,
                className: "relative pointer-events-auto w-[96vw] max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                style: { position: "relative", pointerEvents: "auto" },
                children: [
                  /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5 shrink-0", children: [
                    /* @__PURE__ */ a(tr, { className: "text-sm font-bold text-[var(--foreground)]", children: r === "enterprise" ? "企业真名片视觉工作室（90×54mm · AI 生成 + 画布微调）" : "Bot 电子真名片视觉工作室（90×54mm · AI 生成 + 画布微调）" }),
                    /* @__PURE__ */ a($t, { asChild: !0, children: /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        "aria-label": "关闭名片工作室",
                        className: "rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                        children: /* @__PURE__ */ a(Et, { className: "w-4 h-4 shrink-0" })
                      }
                    ) })
                  ] }),
                  /* @__PURE__ */ a(
                    Uo,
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
                      autoAppendSignature: _,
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
function Qs(t) {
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
function ed() {
  return `bot-${Math.random().toString(36).replace(/[^a-z0-9]/g, "").slice(0, 4).padEnd(4, "0")}`;
}
function Qn(t) {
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
function tg({ refreshSignal: t = 0 }) {
  var wi, ki, Ni, _i, Ci, Si, Ei, Ti, Ai, Pi, Ri, Ii, Oi, $i, Mi, Bi;
  const {
    adapter: e,
    session: r,
    controlPlaneHealth: n,
    navigationParams: o,
    resolvedTheme: i,
    hostTokensInherited: d
  } = xn(), l = i ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), f = d ?? !1, u = n.status === "offline", [h, b] = k([]), [m, _] = k(null), [p, v] = k(null), [S, E] = k(
    null
  ), [P, M] = k(!1), [j, C] = k(!1), [T, R] = k(!1), [D, W] = k(
    "visual"
  ), [X, xe] = k(!1), [B, fe] = k("visual"), [q, z] = k(
    null
  ), [ie, me] = k(null), [Z, pe] = k(!1), [ne, Ze] = k(null), [_e, Oe] = k(!1), [Le, Ke] = k(!1), [I, se] = k(null), [Ce, Ge] = k(""), [ue, je] = k(""), [te, Me] = k(""), [Qe, Se] = k(null), [J, A] = k(""), [H, Ne] = k(""), [Xe, Je] = k(""), [ot, ut] = k(""), [O, V] = k(""), [oe, le] = k(""), [Ye, ae] = k(""), [et, yt] = k(""), [kt, nt] = k(null), [it, jt] = k(null), [lt, Ae] = k(!1), [Pe, Dt] = k(""), [Ft, Nt] = k("采购协助岗"), [ht, ft] = k(ed), [_t, Gt] = k(
    `一般商务询价草拟
单家隔离技术澄清与会期协调`
  ), [g, he] = k(
    `严禁单方作出采购承诺或签署合同
严禁外传内部底价或未公开商业条款`
  ), [ye, de] = k(""), [st, We] = k(null), [at, Tt] = k(null), [Ur, ar] = k(!1), [or, Vr] = k(""), [Pr, Rr] = k(""), [x, Y] = k(""), [we, ze] = k(""), [Fe, Ct] = k(""), [Ir, $] = k(!0), [F, Q] = k(null), [be, $e] = k(!1), [G, ke] = k(null), [Ve, Ue] = k(!1), [mt, It] = k("none"), [Ot, Lt] = k(
    `${fn(r.name, r.userId)}（人工值班接管）`
  ), St = bt(async () => {
    const [N, Re] = await Promise.all([
      e.listBots(),
      e.getEnterpriseProfile().catch(() => null)
    ]);
    b(N), Re && v(Re), _((tt) => {
      var Hr;
      return o != null && o.botId && N.some((on) => on.id === o.botId) ? o.botId : tt && N.some((on) => on.id === tt) ? tt : ((Hr = N[0]) == null ? void 0 : Hr.id) ?? null;
    });
  }, [e, o == null ? void 0 : o.botId]), Ut = bt(() => {
    Ze(null), Ke(!1), se(null);
  }, []);
  rt(() => {
    Ut(), St();
  }, [St, t, Ut]);
  const w = De(
    () => h.find((N) => N.id === m) ?? null,
    [h, m]
  );
  rt(() => {
    P || Ut();
  }, [P, Ut]), rt(() => {
    (!w || w.status !== "active") && Ut();
  }, [w == null ? void 0 : w.id, w == null ? void 0 : w.status, Ut]), rt(() => {
    var N, Re, tt, Hr, on, ji;
    Ut(), w && (Ge(w.nationalAicSlot.code || ""), je(w.nationalAicSlot.arspIssuer || ""), Me(w.nationalAicSlot.arspCredentialRef || ""), Se(null), z(null), me(null), Vr(((N = w.businessCard) == null ? void 0 : N.displayName) || w.name), Rr(((Re = w.businessCard) == null ? void 0 : Re.roleTitle) || w.role), Y(
      ((tt = w.businessCard) == null ? void 0 : tt.boundarySummary) || (p == null ? void 0 : p.defaultBotBoundaryNote) || "仅限日常商务询价与日程协调，无权单方作出采购承诺或签署合同"
    ), ze(
      ((Hr = w.businessCard) == null ? void 0 : Hr.verifyPhone) || (p == null ? void 0 : p.independentVerifyPhone) || "021-5500-9000"
    ), Ct(((on = w.businessCard) == null ? void 0 : on.signatureText) || ""), $(((ji = w.businessCard) == null ? void 0 : ji.autoAppendSignature) ?? !0), Q(null));
  }, [w == null ? void 0 : w.id, (wi = w == null ? void 0 : w.businessCard) == null ? void 0 : wi.signatureText, p == null ? void 0 : p.independentVerifyPhone]);
  const Vt = bt(
    async (N) => {
      const Re = await e.getBotPublicCardPreview(N);
      ke(Re);
    },
    [e]
  );
  rt(() => {
    X && B === "e2_preview" && w && Vt(w.id);
  }, [X, B, w, be, Vt]);
  const nn = bt(async () => {
    try {
      const N = await e.getPublicEnterpriseCardPreview();
      jt(N);
    } catch (N) {
      E({
        tone: "error",
        text: N instanceof Error ? N.message : "加载外部公开自述页失败"
      });
    }
  }, [e]);
  rt(() => {
    T && D === "public_preview" && nn();
  }, [T, D, nn]);
  const Wn = () => {
    Dt(""), Nt("采购协助岗"), ft(ed()), Gt(`一般商务询价草拟
单家隔离技术澄清与会期协调`), he(`严禁单方作出采购承诺或签署合同
严禁外传内部底价或未公开商业条款`), de(""), We(null), Ae(!0);
  }, _n = (N = "visual") => {
    p && (A(p.orgName), Ne(p.legalEntityName), Je(p.botSubdomain), ut(p.officialWebsite), V(p.independentVerifyPhone), le(p.verifyPhoneSource), ae(p.publicStatement), yt(p.defaultBotBoundaryNote), nt(null), W(N), R(!0), nn());
  }, an = (N = "visual") => {
    w && (Q(null), $e(!1), fe(N), xe(!0), Vt(w.id));
  }, rc = async () => {
    if (!u) {
      nt(null);
      try {
        const N = await e.updateEnterpriseProfile({
          orgName: J,
          legalEntityName: H,
          botSubdomain: Xe.trim().toLowerCase() || void 0,
          officialWebsite: ot,
          independentVerifyPhone: O,
          verifyPhoneSource: oe,
          publicStatement: Ye,
          defaultBotBoundaryNote: et,
          cardDesign: p == null ? void 0 : p.cardDesign
        });
        v(N), R(!1), E({ tone: "info", text: "企业对外身份介绍（公司总名片）已更新。" });
      } catch (N) {
        nt(N instanceof Error ? N.message : "更新企业名片失败");
      }
    }
  }, nc = async (N) => {
    if (!p) return;
    const Re = await e.updateEnterpriseProfile({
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
    v(Re), E({ tone: "info", text: "已保存企业默认真名片画布设计。" });
  }, ac = async (N) => {
    var Re;
    w && (await e.updateBotBusinessCard(w.id, {
      displayName: or || w.name,
      roleTitle: Pr || w.role,
      boundarySummary: x || (p == null ? void 0 : p.defaultBotBoundaryNote) || "仅限日常商务询价与日程协调，无权下单或签约",
      verifyPhone: we || (p == null ? void 0 : p.independentVerifyPhone) || "021-5500-9000",
      signatureText: Fe || ((Re = w.businessCard) == null ? void 0 : Re.signatureText) || `--
${w.name} | ${w.role}
${w.org} · ${w.mailbox}`,
      autoAppendSignature: Ir,
      cardDesign: N
    }), await St(), E({ tone: "info", text: `已保存「${w.name}」的默认电子真名片设计。` }));
  }, oc = async () => {
    if (!(!w || u || Z)) {
      pe(!0), me(null);
      try {
        await e.issueBotCertificate(w.id), await St(), E({ tone: "info", text: `已为「${w.name}」签发新的标准 X.509 加密证书。` });
      } catch (N) {
        me(N instanceof Error ? N.message : "签发加密证书失败");
      } finally {
        pe(!1);
      }
    }
  }, ic = async () => {
    if (!(!w || u || _e)) {
      Oe(!0), se(null), Ke(!1);
      try {
        const N = await e.issueBotGatewayToken(w.id, {
          label: "mcp-console"
        });
        Ze(N), await St(), E({
          tone: "info",
          text: `已为「${w.name}」签发新的 Per-Bot MCP 凭据（${N.tokenHint}），旧凭据已自动吊销。`
        });
      } catch (N) {
        se(N instanceof Error ? N.message : "签发 MCP 凭据失败");
      } finally {
        Oe(!1);
      }
    }
  }, sc = async () => {
    var N;
    if (ne)
      try {
        await ((N = navigator.clipboard) == null ? void 0 : N.writeText(ne.gatewayToken)), Ke(!0);
      } catch {
        Ke(!0);
      }
  }, dc = async () => {
    if (!(!w || Z)) {
      pe(!0), me(null), z(null);
      try {
        const N = `tl-handshake-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`, Re = await e.handshakeBotCertificate(w.id, N);
        z(Re);
      } catch (N) {
        me(N instanceof Error ? N.message : "证书密钥握手验证失败");
      } finally {
        pe(!1);
      }
    }
  }, lc = () => {
    if (!(w != null && w.certificate)) return;
    const N = new Blob([w.certificate.certificatePem], {
      type: "application/x-pem-file"
    }), Re = URL.createObjectURL(N), tt = document.createElement("a");
    tt.href = Re, tt.download = `${w.internalId.toLowerCase()}-cert.pem`, tt.click(), URL.revokeObjectURL(Re);
  }, cc = async () => {
    if (!Pe.trim() || u) return;
    We(null);
    const N = _t.split(`
`).map((tt) => tt.trim()).filter(Boolean), Re = g.split(`
`).map((tt) => tt.trim()).filter(Boolean);
    try {
      const tt = await e.applyBotIdentity({
        name: Pe.trim(),
        role: Ft.trim() || "采购协助岗",
        mailboxPrefix: ht.trim().toLowerCase(),
        allowed: N.length > 0 ? N : ["一般商务询价草拟"],
        forbidden: Re.length > 0 ? Re : ["严禁承诺留货、排产或正式下单"],
        signatureText: ye.trim() || void 0
      });
      Ae(!1), Dt(""), await St(), _(tt.id), E({
        tone: "info",
        text: `已提交「${tt.name}」申请（独立邮箱 ${tt.mailbox}），当前状态为待批准（批准前不可代发邮件）。`
      });
    } catch (tt) {
      We(tt instanceof Error ? tt.message : "提交 Bot 身份申请失败");
    }
  }, uc = async (N) => {
    if (!u)
      try {
        const Re = await e.approveBotIdentity(N.id);
        await St(), ar(!1), Tt(Re), E({
          tone: "info",
          text: `已批准启用「${N.name}」，独立邮箱 ${Re.provisionedMailbox} 已自动开通。`
        });
      } catch (Re) {
        E({
          tone: "error",
          text: Re instanceof Error ? Re.message : "审批并自动开通邮箱失败"
        });
      }
  }, fc = async () => {
    var N;
    if (at)
      try {
        await ((N = navigator.clipboard) == null ? void 0 : N.writeText(at.oneTimeBindingToken)), ar(!0);
      } catch {
        ar(!0);
      }
  }, mc = async () => {
    var N;
    if (!(!w || u)) {
      Q(null);
      try {
        await e.updateBotBusinessCard(w.id, {
          displayName: or,
          roleTitle: Pr,
          boundarySummary: x,
          verifyPhone: we,
          signatureText: Fe,
          autoAppendSignature: Ir,
          cardDesign: (N = w.businessCard) == null ? void 0 : N.cardDesign
        }), await St(), xe(!1), E({ tone: "info", text: `已保存「${w.name}」的电子名片与签名档设置。` });
      } catch (Re) {
        Q(Re instanceof Error ? Re.message : "保存电子名片失败");
      }
    }
  }, pc = async () => {
    if (!(!w || u)) {
      if (Se(null), w.status === "revoked" || w.status === "revoking") {
        Se("已停用或停用核对中的 Bot 禁止绑定正式国家身份编码");
        return;
      }
      try {
        await e.bindNationalAic(w.id, {
          aicCode: Ce,
          arspIssuer: ue,
          arspCredentialRef: te
        }), await St(), E({ tone: "info", text: "正式国家身份编码与 ARSP 颁发凭证已登记。" });
      } catch (N) {
        Se(N instanceof Error ? N.message : "国家身份编码校验失败");
      }
    }
  }, hc = async () => {
    if (!w || u) return;
    const N = mt === "none" ? void 0 : mt === "human" ? Ot.trim() || `${fn(r.name, r.userId)}（人工值班接管）` : Ot.trim() || "新接任 Bot（独立新身份）", Re = await e.stopAndHandoverBot(w.id, {
      successorType: mt,
      successorName: N
    });
    Ut(), Ue(!1), await St();
    const tt = Re.revocations.filter((Hr) => Pn(Hr.state)).length;
    E({
      tone: tt > 0 ? "warn" : "info",
      text: tt > 0 ? `「${Re.botName}」已停用生效，岗位邮箱 ${w.mailbox} 仍可人工收发；另有 ${tt} 项外围通道待核对。` : `「${Re.botName}」已停用生效，岗位邮箱 ${w.mailbox} 仍可人工收发。`
    });
  }, vc = async (N) => {
    u || (await e.acceptHandover(N), await St(), E({ tone: "info", text: "接任人已完成交接清单签收。" }));
  }, yi = De(() => w != null && w.handover ? w.handover.revocations.filter((N) => Pn(N.state)).length : 0, [w == null ? void 0 : w.handover]), bc = (w == null ? void 0 : w.status) === "revoked" || (w == null ? void 0 : w.status) === "revoking";
  return /* @__PURE__ */ s("div", { className: "grid grid-cols-1 lg:grid-cols-[232px_1fr] min-h-0 h-full bg-[var(--background)] text-[var(--foreground)]", children: [
    /* @__PURE__ */ s("aside", { className: "border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] p-3.5 flex flex-col min-h-0 overflow-y-auto", children: [
      /* @__PURE__ */ s(
        "button",
        {
          type: "button",
          disabled: u,
          onClick: Wn,
          className: "mb-3.5 flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[var(--primary)] px-4 text-[13.5px] font-semibold text-[var(--primary-foreground)] shadow-sm hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
          children: [
            /* @__PURE__ */ a(Mn, { className: "w-4 h-4 shrink-0" }),
            "申请新 Bot"
          ]
        }
      ),
      /* @__PURE__ */ a("div", { className: "mb-1.5 px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "名下智能体" }),
      /* @__PURE__ */ a("div", { className: "space-y-1 overflow-y-auto flex-1 min-h-0", children: h.map((N) => {
        const Re = Qn(N.status), tt = N.id === m;
        return /* @__PURE__ */ s(
          "button",
          {
            type: "button",
            "aria-current": tt ? "page" : void 0,
            onClick: () => {
              _(N.id), E(null), C(!1);
            },
            className: `flex w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-2.5 text-left ${tt ? "bg-[var(--sidebar-accent)] text-[var(--sidebar-accent-foreground)]" : "hover:bg-[var(--muted)] text-[var(--sidebar-foreground)]/85"}`,
            children: [
              /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                /* @__PURE__ */ a("div", { className: "text-[13px] font-bold truncate", children: N.name }),
                /* @__PURE__ */ a("div", { className: "text-[11px] text-[var(--muted-foreground)] truncate", children: N.role })
              ] }),
              /* @__PURE__ */ a(
                "span",
                {
                  className: `shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${Re.cls}`,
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
        /* @__PURE__ */ a("span", { className: "text-[13.5px] font-semibold text-[var(--foreground)] truncate", children: w ? `${w.name} · 身份与名片` : "我的 Bot" }),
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
                  /* @__PURE__ */ a(di, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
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
                    /* @__PURE__ */ a(_l, { className: "w-3 h-3 text-[var(--faint-foreground)] shrink-0" }),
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
                  onClick: () => _n("visual"),
                  className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                  children: [
                    /* @__PURE__ */ a(Rn, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
                    "企业名片"
                  ]
                }
              ) })
            ] })
          }
        ),
        w ? /* @__PURE__ */ s(Yt, { children: [
          S && /* @__PURE__ */ a(
            "div",
            {
              role: "status",
              className: `rounded-[14px] border px-4 py-2.5 text-xs ${S.tone === "error" ? "border-[var(--destructive-border)] bg-[var(--destructive-bg)] text-[var(--destructive-fg)]" : S.tone === "warn" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]"}`,
              children: S.text
            }
          ),
          /* @__PURE__ */ s(
            "section",
            {
              className: `rounded-[14px] border p-5 flex flex-wrap items-center justify-between gap-4 shadow-[var(--shadow-card)] ${w.status === "active" ? "border-[var(--jade-border)] bg-[var(--jade-bg)]" : w.status === "pending_approval" ? "border-[var(--warning-border)] bg-[var(--warning-bg)]" : "border-[var(--border)] bg-[var(--muted)]"}`,
              children: [
                /* @__PURE__ */ s("div", { className: "flex items-center gap-3.5 min-w-0", children: [
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: "flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-[var(--primary-foreground)]",
                      style: {
                        backgroundColor: w.status === "active" ? "var(--tone-jade)" : w.status === "pending_approval" ? "var(--warning)" : "var(--faint-foreground)"
                      },
                      children: /* @__PURE__ */ a(Yr, { className: "w-6 h-6 shrink-0" })
                    }
                  ),
                  /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
                      /* @__PURE__ */ a("h2", { className: "text-lg font-bold text-[var(--foreground)]", children: w.name }),
                      /* @__PURE__ */ a(
                        "span",
                        {
                          className: `rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${Qn(w.status).cls}`,
                          children: Qn(w.status).text
                        }
                      )
                    ] }),
                    /* @__PURE__ */ s("div", { className: "mt-1 text-xs text-[var(--muted-foreground)]", children: [
                      w.org,
                      " · ",
                      w.role,
                      " · 岗位邮箱：",
                      /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: w.mailbox })
                    ] }),
                    /* @__PURE__ */ s("div", { className: "mt-0.5 text-xs text-[var(--faint-foreground)]", children: [
                      "授权人：",
                      w.approver,
                      " ｜ ",
                      w.since
                    ] })
                  ] })
                ] }),
                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                  w.status === "pending_approval" && /* @__PURE__ */ a(
                    "button",
                    {
                      type: "button",
                      disabled: u,
                      onClick: () => void uc(w),
                      className: "rounded-[10px] bg-[var(--primary)] px-3.5 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                      children: "批准并自动开通邮箱"
                    }
                  ),
                  w.status === "active" && /* @__PURE__ */ a(
                    "button",
                    {
                      type: "button",
                      disabled: u,
                      onClick: () => {
                        It("none"), Lt(`${fn(r.name, r.userId)}（人工值班接管）`), Ue(!0);
                      },
                      className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--destructive-fg)] hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
                      children: "停用并交接"
                    }
                  )
                ] })
              ]
            }
          ),
          w.handover && /* @__PURE__ */ s("section", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-5 space-y-4 shadow-[var(--shadow-card)]", children: [
            /* @__PURE__ */ s("div", { className: "space-y-2", children: [
              /* @__PURE__ */ s("div", { children: [
                /* @__PURE__ */ s("h3", { className: "text-sm font-bold text-[var(--foreground)]", children: [
                  "停用与交接状态 · ",
                  w.handover.botName
                ] }),
                /* @__PURE__ */ s("p", { className: "text-xs text-[var(--muted-foreground)] mt-0.5", children: [
                  "停用生效时间：",
                  w.handover.stoppedAt,
                  " · 岗位邮箱",
                  " ",
                  /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: w.mailbox }),
                  " ",
                  "仍可由人工正常收发"
                ] })
              ] }),
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
                w.handover.acceptanceStatus === "pending_acceptance" && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--warning-bg)] border border-[var(--warning-border)] px-3 py-1 text-xs font-semibold text-[var(--warning-fg)]", children: "等待接任人签收（尚未完成移交）" }),
                w.handover.acceptanceStatus === "not_assigned" && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--muted)] border border-[var(--border)] px-3 py-1 text-xs font-semibold text-[var(--muted-foreground)]", children: "已停用 · 暂未指定接任人" }),
                w.handover.acceptanceStatus === "accepted" && /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-1 rounded-full bg-[var(--success-bg)] border border-[var(--success-border)] px-3 py-1 text-xs font-semibold text-[var(--success-fg)]", children: [
                  /* @__PURE__ */ a(Xr, { className: "w-3.5 h-3.5 shrink-0" }),
                  "接任人已签收（",
                  w.handover.acceptedAt,
                  "）"
                ] }),
                yi > 0 ? /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => C((N) => !N),
                    className: "inline-flex items-center gap-1 rounded-full border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-1 text-xs font-semibold text-[var(--warning-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(gn, { className: "w-3.5 h-3.5 text-[var(--warning)] shrink-0" }),
                      "还有 ",
                      yi,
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
                      /* @__PURE__ */ a(Xr, { className: "w-3.5 h-3.5 shrink-0" }),
                      "6 类通道均已确认撤销"
                    ]
                  }
                )
              ] })
            ] }),
            j && /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 space-y-2", children: [
              /* @__PURE__ */ a("div", { className: "text-xs font-bold text-[var(--foreground)]", children: "6 类撤销通道与五阶段时间戳核对详情" }),
              w.handover.revocations.map((N) => /* @__PURE__ */ s(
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
                          className: `rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap shrink-0 ${N.state === "revoked_confirmed" ? "bg-[var(--success-bg)] text-[var(--success-fg)]" : Pn(N.state) ? "bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "bg-[var(--muted)] text-[var(--muted-foreground)]"}`,
                          children: wu(N.state)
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
                /* @__PURE__ */ a("ul", { className: "space-y-1 text-[var(--muted-foreground)] list-disc pl-4", children: w.handover.pendingReplies.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
              ] }),
              /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--background)] p-3", children: [
                /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)] mb-1.5", children: "待处理草稿" }),
                /* @__PURE__ */ a("ul", { className: "space-y-1 text-[var(--muted-foreground)] list-disc pl-4", children: w.handover.pendingDrafts.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
              ] }),
              /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--background)] p-3", children: [
                /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)] mb-1.5", children: "发送结果待核" }),
                /* @__PURE__ */ a("ul", { className: "space-y-1 text-[var(--muted-foreground)] list-disc pl-4", children: w.handover.unknownSends.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
              ] })
            ] }),
            w.handover.acceptanceStatus === "pending_acceptance" && /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-2.5 text-xs text-[var(--warning-fg)]", children: [
              /* @__PURE__ */ s("span", { children: [
                "已指派接任人：",
                /* @__PURE__ */ a("strong", { children: w.handover.successorName }),
                "（等待对方确认签收）"
              ] }),
              /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  disabled: u,
                  onClick: () => void vc(w.id),
                  className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                  children: "接任人确认签收"
                }
              )
            ] }),
            /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-4 text-xs space-y-2.5", children: [
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                /* @__PURE__ */ s("div", { className: "inline-flex items-center gap-1.5 font-bold text-[var(--foreground)]", children: [
                  /* @__PURE__ */ a(Es, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                  "机外加密交接包元数据（在线端零私钥输入）"
                ] }),
                /* @__PURE__ */ s(
                  "a",
                  {
                    href: w.handover.packageMetadata.encryptedPackageDownloadUrl,
                    download: `${w.handover.packageMetadata.packageId}.tlpkg`,
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a($o, { className: "w-3 h-3 shrink-0" }),
                      "下载密文交接包"
                    ]
                  }
                )
              ] }),
              /* @__PURE__ */ a("div", { children: /* @__PURE__ */ s("span", { className: "inline-block rounded-full bg-[var(--card)] border border-[var(--border)] px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]", children: [
                "加密分区：",
                w.handover.packageMetadata.encryptedSections.join(" / ")
              ] }) }),
              /* @__PURE__ */ s("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[var(--muted-foreground)]", children: [
                /* @__PURE__ */ s("div", { children: [
                  "交接包编号：",
                  w.handover.packageMetadata.packageId
                ] }),
                /* @__PURE__ */ s("div", { children: [
                  "最近完整同步时间：",
                  w.handover.packageMetadata.lastCompleteSyncAt
                ] }),
                /* @__PURE__ */ s("div", { children: [
                  "签名指纹：",
                  w.handover.packageMetadata.signatureFingerprint
                ] }),
                /* @__PURE__ */ s("div", { children: [
                  "门限策略：",
                  w.handover.packageMetadata.quorumPolicy
                ] }),
                /* @__PURE__ */ s("div", { className: "sm:col-span-2 font-mono text-[11px] break-all", children: [
                  "清单 SHA-256：",
                  w.handover.packageMetadata.manifestSha256
                ] })
              ] }),
              /* @__PURE__ */ a("div", { className: "rounded-[10px] bg-[#031817] border border-[var(--border)] px-3 py-2 font-mono text-[11px] text-[#58dca2] overflow-x-auto", children: w.handover.packageMetadata.offlineCliCommand }),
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
              /* @__PURE__ */ a("ul", { className: "list-disc pl-5 space-y-1.5 text-xs text-[var(--muted-foreground)] leading-relaxed", children: w.allowed.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
            ] }),
            /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] p-4", children: [
              /* @__PURE__ */ a("h3", { className: "text-sm font-bold text-[var(--destructive-fg)] mb-2.5", children: "明确禁止的红线" }),
              /* @__PURE__ */ a("ul", { className: "list-disc pl-5 space-y-1.5 text-xs text-[var(--destructive-fg)] leading-relaxed", children: w.forbidden.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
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
                    /* @__PURE__ */ a(Rn, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                    "电子名片与签名档"
                  ] }),
                  /* @__PURE__ */ s(
                    "button",
                    {
                      type: "button",
                      onClick: () => an("visual"),
                      className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                      children: [
                        /* @__PURE__ */ a(Rn, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
                        "编辑电子名片"
                      ]
                    }
                  )
                ] }),
                /* @__PURE__ */ a("div", { className: "flex flex-wrap items-center gap-2", children: /* @__PURE__ */ s(
                  "span",
                  {
                    className: `rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${Qs((ki = w.torchlingBinding) == null ? void 0 : ki.status).cls}`,
                    children: [
                      Qs((Ni = w.torchlingBinding) == null ? void 0 : Ni.status).text,
                      (_i = w.torchlingBinding) != null && _i.tokenHint ? `（${w.torchlingBinding.tokenHint}）` : ""
                    ]
                  }
                ) }),
                /* @__PURE__ */ s("div", { className: "space-y-2 text-xs", children: [
                  /* @__PURE__ */ s("div", { className: "flex flex-wrap gap-x-4 gap-y-1 text-[var(--muted-foreground)]", children: [
                    /* @__PURE__ */ s("span", { children: [
                      "名片名称：",
                      /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: ((Ci = w.businessCard) == null ? void 0 : Ci.displayName) || w.name })
                    ] }),
                    /* @__PURE__ */ s("span", { children: [
                      "头衔：",
                      /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: ((Si = w.businessCard) == null ? void 0 : Si.roleTitle) || w.role })
                    ] }),
                    /* @__PURE__ */ s("span", { children: [
                      "写信/代拟自动附带签名档：",
                      /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: ((Ei = w.businessCard) == null ? void 0 : Ei.autoAppendSignature) ?? !0 ? "已开启" : "已关闭" })
                    ] })
                  ] }),
                  /* @__PURE__ */ a("pre", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3 font-sans text-xs text-[var(--muted-foreground)] whitespace-pre-wrap leading-relaxed", children: ((Ti = w.businessCard) == null ? void 0 : Ti.signatureText) || `--
${w.name} | ${w.role}
${w.org} · ${w.mailbox}` })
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
                "aria-expanded": P,
                onClick: () => {
                  M((N) => {
                    const Re = !N;
                    return Re || Ut(), Re;
                  });
                },
                className: "flex w-full items-center justify-between gap-2 text-left",
                children: [
                  /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 min-w-0", children: [
                    /* @__PURE__ */ a(Ns, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                    /* @__PURE__ */ a("span", { className: "text-sm font-bold text-[var(--foreground)]", children: "高级安全与核验设置" }),
                    /* @__PURE__ */ a("span", { className: "text-xs text-[var(--muted-foreground)]", children: "加密证书、身份编码与对外核验设置" })
                  ] }),
                  P ? /* @__PURE__ */ a(ci, { className: "w-4 h-4 text-[var(--muted-foreground)] shrink-0" }) : /* @__PURE__ */ a(li, { className: "w-4 h-4 text-[var(--muted-foreground)] shrink-0" })
                ]
              }
            ),
            P && /* @__PURE__ */ s("div", { className: "mt-4 space-y-3.5 pt-3 border-t border-[var(--border)] text-xs", children: [
              /* @__PURE__ */ s(
                "section",
                {
                  "aria-label": "加密证书与密钥握手",
                  className: "rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 space-y-3",
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                      /* @__PURE__ */ s("div", { className: "inline-flex items-center gap-2 text-xs font-bold text-[var(--foreground)]", children: [
                        /* @__PURE__ */ a(Da, { className: "w-4 h-4 text-[var(--success)] shrink-0" }),
                        "标准 X.509 / SSL 加密证书与密钥握手"
                      ] }),
                      /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                        w.certificate && /* @__PURE__ */ s(
                          "button",
                          {
                            type: "button",
                            onClick: lc,
                            className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                            children: [
                              /* @__PURE__ */ a($o, { className: "w-3 h-3 shrink-0" }),
                              "下载公钥证书 (.pem)"
                            ]
                          }
                        ),
                        r.role === "manager" && w.status === "active" && /* @__PURE__ */ s(
                          "button",
                          {
                            type: "button",
                            disabled: u || Z,
                            onClick: () => void oc(),
                            className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: [
                              /* @__PURE__ */ a(Bn, { className: "w-3 h-3 shrink-0" }),
                              w.certificate ? "轮换证书" : "签发证书"
                            ]
                          }
                        ),
                        /* @__PURE__ */ s(
                          "button",
                          {
                            type: "button",
                            disabled: u || Z,
                            onClick: () => void dc(),
                            className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: [
                              /* @__PURE__ */ a(Ns, { className: "w-3 h-3 shrink-0" }),
                              "一键密钥握手验证"
                            ]
                          }
                        )
                      ] })
                    ] }),
                    /* @__PURE__ */ a("div", { children: w.certificate ? /* @__PURE__ */ a(
                      "span",
                      {
                        className: `inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${w.certificate.status === "active" ? "bg-[var(--success-bg)] border-[var(--success-border)] text-[var(--success-fg)]" : "bg-[var(--destructive-bg)] border-[var(--destructive-border)] text-[var(--destructive-fg)]"}`,
                        children: w.certificate.status === "active" ? `证书有效（${w.certificate.algorithm}）` : "证书已吊销"
                      }
                    ) : /* @__PURE__ */ a("span", { className: "inline-block rounded-full bg-[var(--muted)] px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]", children: "尚未签发证书" }) }),
                    w.certificate ? /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-3 text-xs space-y-1.5", children: [
                      /* @__PURE__ */ s("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[var(--muted-foreground)]", children: [
                        /* @__PURE__ */ s("div", { children: [
                          "主体 DN：",
                          /* @__PURE__ */ a("span", { className: "font-mono text-[var(--foreground)]", children: w.certificate.subjectDn })
                        ] }),
                        /* @__PURE__ */ s("div", { children: [
                          "序列号：",
                          /* @__PURE__ */ a("span", { className: "font-mono text-[var(--foreground)]", children: w.certificate.serialNumber })
                        ] }),
                        /* @__PURE__ */ s("div", { className: "sm:col-span-2 break-all", children: [
                          "SHA-256 指纹：",
                          /* @__PURE__ */ a("span", { className: "font-mono text-[var(--foreground)]", children: w.certificate.sha256Fingerprint })
                        ] }),
                        /* @__PURE__ */ s("div", { children: [
                          "有效期起：",
                          w.certificate.notBefore.slice(0, 10)
                        ] }),
                        /* @__PURE__ */ s("div", { children: [
                          "有效期至：",
                          w.certificate.notAfter.slice(0, 10)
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
                            /* @__PURE__ */ a(Xr, { className: "w-4 h-4 text-[var(--success)] shrink-0" }),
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
                    ie && /* @__PURE__ */ a(
                      "div",
                      {
                        role: "alert",
                        className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-xs text-[var(--destructive-fg)]",
                        children: ie
                      }
                    )
                  ]
                }
              ),
              r.role === "manager" && w.status === "active" && /* @__PURE__ */ s(
                "section",
                {
                  "aria-label": "MCP 接入凭据",
                  "data-testid": "bot-mcp-credential-panel",
                  className: "rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 space-y-2.5",
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                      /* @__PURE__ */ s("div", { className: "inline-flex items-center gap-2 text-xs font-bold text-[var(--foreground)]", children: [
                        /* @__PURE__ */ a(Es, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                        "MCP 接入凭据（签发 / 轮换）"
                      ] }),
                      /* @__PURE__ */ s(
                        "button",
                        {
                          type: "button",
                          "data-testid": "issue-mcp-credential-btn",
                          disabled: u || _e,
                          onClick: () => void ic(),
                          className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                          children: [
                            /* @__PURE__ */ a(Bn, { className: "w-3 h-3 shrink-0" }),
                            ((Ai = w.mcpGatewayCredential) == null ? void 0 : Ai.status) === "active" ? "轮换 MCP 凭据" : "签发 MCP 凭据"
                          ]
                        }
                      )
                    ] }),
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 text-[11px] text-[var(--muted-foreground)]", children: [
                      ((Pi = w.mcpGatewayCredential) == null ? void 0 : Pi.status) === "active" ? /* @__PURE__ */ s("span", { className: "rounded-full border border-[var(--success-border)] bg-[var(--success-bg)] px-2.5 py-0.5 font-semibold text-[var(--success-fg)]", children: [
                        "当前有效：",
                        w.mcpGatewayCredential.tokenHint
                      ] }) : /* @__PURE__ */ a("span", { className: "rounded-full border border-[var(--border)] bg-[var(--muted)] px-2.5 py-0.5 text-[var(--muted-foreground)]", children: "尚未签发 Per-Bot MCP 凭据" }),
                      /* @__PURE__ */ s("span", { children: [
                        "仅绑定本 Bot（",
                        w.mailbox,
                        "），服务端只存 SHA-256 摘要，停用或轮换即刻失效。"
                      ] })
                    ] }),
                    ne && ne.botId === w.id && /* @__PURE__ */ s(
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
                                  onClick: () => void sc(),
                                  className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap",
                                  children: Le ? /* @__PURE__ */ s(Yt, { children: [
                                    /* @__PURE__ */ a(xa, { className: "w-3 h-3 text-[var(--success)] shrink-0" }),
                                    "已复制"
                                  ] }) : /* @__PURE__ */ s(Yt, { children: [
                                    /* @__PURE__ */ a(ks, { className: "w-3 h-3 shrink-0" }),
                                    "一键复制"
                                  ] })
                                }
                              ),
                              /* @__PURE__ */ a(
                                "button",
                                {
                                  type: "button",
                                  onClick: () => Ze(null),
                                  "aria-label": "收起一次性明文凭据",
                                  className: "rounded-[8px] border border-[var(--input)] bg-[var(--card)] p-1 text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
                                  children: /* @__PURE__ */ a(Et, { className: "w-3 h-3" })
                                }
                              )
                            ] })
                          ] }),
                          /* @__PURE__ */ a("div", { className: "rounded-[8px] border border-[var(--border)] bg-[var(--card)] px-2.5 py-2 font-mono text-[11px] text-[var(--foreground)] break-all select-all", children: ne.gatewayToken }),
                          /* @__PURE__ */ a("p", { className: "text-[11px] opacity-90", children: ne.note })
                        ]
                      }
                    ),
                    I && /* @__PURE__ */ a(
                      "div",
                      {
                        role: "alert",
                        className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-xs text-[var(--destructive-fg)]",
                        children: I
                      }
                    )
                  ]
                }
              ),
              /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3", children: [
                /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)]", children: "1. 企业内部编号" }),
                /* @__PURE__ */ a("div", { className: "mt-1 font-mono text-[var(--foreground)]", children: w.internalId }),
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
                        ((Ri = w.nationalAicSlots) == null ? void 0 : Ri.bindingState) === "official_bound" ? "已正式绑定" : "待官方 ARSP 申领"
                      ] }),
                      /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--card)] border border-[var(--border)] px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]", children: w.nationalAicSlot.status === "bound" ? `已绑定：${w.nationalAicSlot.code}` : "未接入（预留正式颁发槽位）" })
                    ] }),
                    /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)]", children: w.nationalAicSlot.note }),
                    bc ? /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-[var(--muted-foreground)]", children: "该 Bot 已停用或处于停用核对中，已冻结并禁止绑定正式身份编码。" }) : /* @__PURE__ */ s("div", { className: "space-y-2", children: [
                      /* @__PURE__ */ a(
                        "input",
                        {
                          type: "text",
                          "aria-label": "正式国家身份码",
                          value: Ce,
                          onChange: (N) => Ge(N.target.value),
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
                            value: ue,
                            onChange: (N) => je(N.target.value),
                            placeholder: "正式颁发机构（ARSP / CA）名称",
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "input",
                          {
                            type: "text",
                            "aria-label": "ARSP 颁发凭证编号",
                            value: te,
                            onChange: (N) => Me(N.target.value),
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
                          onClick: () => void pc(),
                          className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                          children: "校验凭证并绑定"
                        }
                      )
                    ] }),
                    Qe && /* @__PURE__ */ s(
                      "div",
                      {
                        role: "alert",
                        className: "flex items-start gap-1.5 rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-xs text-[var(--destructive-fg)]",
                        children: [
                          /* @__PURE__ */ a(Sl, { className: "w-4 h-4 shrink-0 text-[var(--destructive)]" }),
                          /* @__PURE__ */ a("span", { children: Qe })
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
                    w.e2PublicCard.publisherDomain,
                    " ·",
                    " ",
                    w.e2PublicCard.selfAssertedNote
                  ] })
                ] }),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    onClick: () => an("e2_preview"),
                    className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: "预览对外页"
                  }
                )
              ] })
            ] })
          ] }),
          /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)]", children: [
            /* @__PURE__ */ a("h3", { className: "text-sm font-bold text-[var(--foreground)] mb-2", children: "变更与交接记录" }),
            /* @__PURE__ */ a("ul", { className: "space-y-1.5 text-xs text-[var(--muted-foreground)]", children: w.changes.map((N) => /* @__PURE__ */ s("li", { children: [
              "• ",
              N.replace(/\bL2a\s*/g, "")
            ] }, N)) }),
            /* @__PURE__ */ a("p", { className: "mt-3 text-[11.5px] text-[var(--faint-foreground)] leading-relaxed", children: "安全与保码说明：跨企业法人迁移强制启用新身份，绝不带走原企业权限、客户资料与历史记忆；底层模型升级不单方承诺外部 AIC 保码，换模型保码以目标 ARSP 书面规则为准；停用时仅影响所选对象，岗位邮箱仍可人工正常收发。" })
          ] })
        ] }) : /* @__PURE__ */ a("div", { className: "py-16 text-center text-sm text-[var(--faint-foreground)]", children: "请选择一个 Bot 查看身份详情" })
      ] })
    ] }),
    /* @__PURE__ */ a(Kt, { open: lt, onOpenChange: Ae, children: /* @__PURE__ */ a(Jt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": l,
        "data-host-tokens": f ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            Qt,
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
                er,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[94vw] max-w-lg max-h-[90vh] flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "shrink-0 flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ a(tr, { className: "text-sm font-bold text-[var(--foreground)]", children: "申请新 Bot 身份" }),
                      /* @__PURE__ */ a($t, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭添加 Bot 弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Et, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    /* @__PURE__ */ s("div", { className: "flex-1 min-h-0 overflow-y-auto p-5 space-y-3 text-xs", children: [
                      /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2.5 text-[var(--info-fg)]", children: [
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
                              value: Pe,
                              onChange: (N) => Dt(N.target.value),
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
                              value: Ft,
                              onChange: (N) => Nt(N.target.value),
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
                              value: ht,
                              onChange: (N) => ft(N.target.value),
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
                            ht.trim().toLowerCase() || "<prefix>",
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
                              value: _t,
                              onChange: (N) => Gt(N.target.value),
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
                              value: g,
                              onChange: (N) => he(N.target.value),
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
                            value: ye,
                            onChange: (N) => de(N.target.value),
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
                      /* @__PURE__ */ a($t, { asChild: !0, children: /* @__PURE__ */ a(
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
                          onClick: () => void cc(),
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
      Kt,
      {
        open: !!at,
        onOpenChange: (N) => {
          N || Tt(null);
        },
        children: /* @__PURE__ */ a(Jt, { children: /* @__PURE__ */ s(
          "div",
          {
            className: "torchlink-mount-root",
            "data-torchling-theme": "v3",
            "data-theme": l,
            "data-host-tokens": f ? "inherited" : "fallback",
            children: [
              /* @__PURE__ */ a(
                Qt,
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
                    er,
                    {
                      "aria-describedby": void 0,
                      className: "relative pointer-events-auto w-[94vw] max-w-lg max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                      style: { position: "relative", pointerEvents: "auto" },
                      children: [
                        /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--success-border)] bg-[var(--success-bg)] px-5 py-3.5", children: [
                          /* @__PURE__ */ s(tr, { className: "inline-flex items-center gap-2 text-sm font-bold text-[var(--success-fg)]", children: [
                            /* @__PURE__ */ a(Xr, { className: "w-4 h-4 text-[var(--success)] shrink-0" }),
                            "审批通过 · 独立邮箱已自动开通"
                          ] }),
                          /* @__PURE__ */ a($t, { asChild: !0, children: /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "关闭签发回执弹窗",
                              className: "rounded-lg p-1 text-[var(--success-fg)] hover:opacity-80 whitespace-nowrap shrink-0",
                              children: /* @__PURE__ */ a(Et, { className: "w-4 h-4 shrink-0" })
                            }
                          ) })
                        ] }),
                        at && /* @__PURE__ */ s("div", { className: "p-5 space-y-3.5 text-xs", children: [
                          /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 space-y-1.5", children: [
                            /* @__PURE__ */ s("div", { children: [
                              /* @__PURE__ */ a("strong", { children: "① 已自动开通独立邮箱：" }),
                              /* @__PURE__ */ a("span", { className: "font-mono text-[var(--foreground)]", children: at.provisionedMailbox })
                            ] }),
                            /* @__PURE__ */ s("div", { className: "text-[var(--muted-foreground)]", children: [
                              "邮局账户编号：",
                              /* @__PURE__ */ a("span", { className: "font-mono", children: at.provisionedAccountId })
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
                                  children: at.oneTimeBindingToken
                                }
                              ),
                              /* @__PURE__ */ s(
                                "button",
                                {
                                  type: "button",
                                  onClick: () => void fc(),
                                  className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                                  children: [
                                    Ur ? /* @__PURE__ */ a(xa, { className: "w-3.5 h-3.5 shrink-0" }) : /* @__PURE__ */ a(ks, { className: "w-3.5 h-3.5 shrink-0" }),
                                    Ur ? "已复制" : "一键复制"
                                  ]
                                }
                              )
                            ] }),
                            /* @__PURE__ */ a("p", { className: "text-[11px] text-[var(--warning-fg)] leading-relaxed", children: at.bindingTokenNote }),
                            /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--warning-fg)] opacity-90", children: [
                              "有效期至：",
                              at.bindingTokenExpiresAt
                            ] })
                          ] }),
                          /* @__PURE__ */ a("div", { className: "flex justify-end", children: /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              onClick: () => Tt(null),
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
    /* @__PURE__ */ a(Kt, { open: T, onOpenChange: R, children: /* @__PURE__ */ a(Jt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": l,
        "data-host-tokens": f ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            Qt,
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
                er,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[96vw] max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3 shrink-0", children: [
                      /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-3", children: [
                        /* @__PURE__ */ s(tr, { className: "text-sm font-bold text-[var(--foreground)]", children: [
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
                                onClick: () => W(N.id),
                                className: `rounded-[8px] px-3 py-1 font-semibold whitespace-nowrap shrink-0 ${D === N.id ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"}`,
                                children: N.label
                              },
                              N.id
                            ))
                          }
                        )
                      ] }),
                      /* @__PURE__ */ a($t, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭企业名片弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Et, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    p && D === "visual" && /* @__PURE__ */ a(
                      Uo,
                      {
                        active: T && D === "visual",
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
                        onSaveCanvas: nc,
                        onClose: () => R(!1)
                      }
                    ),
                    p && D === "basic" && /* @__PURE__ */ s("div", { className: "p-5 overflow-y-auto min-h-0 space-y-3 text-xs max-w-2xl", children: [
                      r.role !== "manager" && /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] px-3 py-2 text-[var(--muted-foreground)]", children: "当前账号仅可查看企业基础信息；如需修改请由企业管理员操作。" }),
                      kt && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
                          children: kt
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
                              value: J,
                              onChange: (N) => A(N.target.value),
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
                              value: H,
                              onChange: (N) => Ne(N.target.value),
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
                            value: Xe,
                            onChange: (N) => Je(N.target.value),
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
                              onChange: (N) => ut(N.target.value),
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
                              value: O,
                              onChange: (N) => V(N.target.value),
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
                            onChange: (N) => le(N.target.value),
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
                            value: Ye,
                            onChange: (N) => ae(N.target.value),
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
                            value: et,
                            onChange: (N) => yt(N.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] disabled:opacity-60"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("div", { className: "flex justify-end gap-2 pt-2", children: [
                        /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            onClick: () => R(!1),
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                            children: "关闭"
                          }
                        ),
                        r.role === "manager" && /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            disabled: u,
                            onClick: () => void rc(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: "保存企业名片"
                          }
                        )
                      ] })
                    ] }),
                    D === "public_preview" && /* @__PURE__ */ a("div", { className: "p-5 overflow-y-auto min-h-0 space-y-4 text-xs max-w-2xl", children: it ? /* @__PURE__ */ s(Yt, { children: [
                      /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] px-3.5 py-2.5 text-[var(--muted-foreground)]", children: [
                        /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: "诚实声明：" }),
                        it.selfAssertedDisclaimer
                      ] }),
                      /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--background)] p-4 space-y-2", children: [
                        /* @__PURE__ */ a("div", { className: "text-base font-bold text-[var(--foreground)]", children: it.orgName }),
                        /* @__PURE__ */ s("div", { className: "text-[var(--muted-foreground)]", children: [
                          "法人主体：",
                          it.legalEntityName
                        ] }),
                        /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: it.publicStatement }),
                        /* @__PURE__ */ s("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[var(--muted-foreground)]", children: [
                          /* @__PURE__ */ s("div", { children: [
                            "官网：",
                            it.officialWebsite
                          ] }),
                          /* @__PURE__ */ s("div", { children: [
                            "独立核验电话：",
                            /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: it.independentVerifyPhone })
                          ] }),
                          /* @__PURE__ */ s("div", { className: "sm:col-span-2 text-[11px] text-[var(--faint-foreground)]", children: [
                            "电话来源：",
                            it.verifyPhoneSource
                          ] })
                        ] }),
                        /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--dialog)] border border-[var(--border)] px-3 py-2 text-[var(--muted-foreground)]", children: [
                          "默认权限边界：",
                          it.defaultBotBoundaryNote
                        ] })
                      ] }),
                      /* @__PURE__ */ s("div", { className: "space-y-2", children: [
                        /* @__PURE__ */ s("div", { className: "font-bold text-[var(--foreground)]", children: [
                          "已登记 Bot 公开目录（",
                          it.bots.length,
                          " 个）"
                        ] }),
                        /* @__PURE__ */ a("div", { className: "divide-y divide-[var(--border)] rounded-[14px] border border-[var(--border)] overflow-hidden", children: it.bots.map((N) => {
                          const Re = Qn(N.status);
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
                                    className: `rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap shrink-0 ${Re.cls}`,
                                    children: Re.text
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
    /* @__PURE__ */ a(Kt, { open: Ve, onOpenChange: Ue, children: /* @__PURE__ */ a(Jt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": l,
        "data-host-tokens": f ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            Qt,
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
                er,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[92vw] max-w-lg max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                      /* @__PURE__ */ s(tr, { className: "text-sm font-bold text-[var(--destructive)]", children: [
                        "停用并交接 · ",
                        w == null ? void 0 : w.name
                      ] }),
                      /* @__PURE__ */ a($t, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭停用弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Et, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    w && /* @__PURE__ */ s("div", { className: "p-5 space-y-3.5 text-xs", children: [
                      /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3.5 text-[var(--warning-fg)] space-y-1", children: [
                        /* @__PURE__ */ s("div", { className: "font-bold", children: [
                          "确认停用对象：",
                          w.name,
                          "（",
                          w.internalId,
                          "）"
                        ] }),
                        /* @__PURE__ */ s("p", { children: [
                          "• 停用后仅暂停「",
                          w.name,
                          "」的代发与自动协调工作，不影响名下其他运行中的 Bot。"
                        ] }),
                        /* @__PURE__ */ s("p", { children: [
                          "• 岗位邮箱 ",
                          /* @__PURE__ */ a("strong", { children: w.mailbox }),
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
                            value: mt,
                            onChange: (N) => {
                              const Re = N.target.value;
                              It(Re), Re === "human" && Lt(
                                `${fn(r.name, r.userId)}（人工值班接管）`
                              ), Re === "new_bot" && Lt("采购助手 Bot-2（独立新身份）");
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
                      mt !== "none" && /* @__PURE__ */ s("div", { children: [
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
                            value: Ot,
                            onChange: (N) => Lt(N.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("div", { className: "flex justify-end gap-2 pt-2", children: [
                        /* @__PURE__ */ a($t, { asChild: !0, children: /* @__PURE__ */ a(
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
                            onClick: () => void hc(),
                            className: "rounded-[10px] bg-[var(--destructive-fill)] px-4 py-2 text-xs font-semibold text-[var(--destructive-foreground)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: [
                              "立即停用 ",
                              w.name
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
    /* @__PURE__ */ a(Kt, { open: X, onOpenChange: xe, children: /* @__PURE__ */ a(Jt, { children: /* @__PURE__ */ s(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": l,
        "data-host-tokens": f ? "inherited" : "fallback",
        children: [
          /* @__PURE__ */ a(
            Qt,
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
                er,
                {
                  "aria-describedby": void 0,
                  className: "relative pointer-events-auto w-[96vw] max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl overflow-hidden",
                  style: { position: "relative", pointerEvents: "auto" },
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3 shrink-0", children: [
                      /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-3", children: [
                        /* @__PURE__ */ s(tr, { className: "text-sm font-bold text-[var(--foreground)]", children: [
                          "Bot 电子名片 · ",
                          w == null ? void 0 : w.name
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
                                onClick: () => fe(N.id),
                                className: `rounded-[8px] px-3 py-1 font-semibold whitespace-nowrap shrink-0 ${B === N.id ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"}`,
                                children: N.label
                              },
                              N.id
                            ))
                          }
                        )
                      ] }),
                      /* @__PURE__ */ a($t, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭 Bot 电子名片弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(Et, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    w && B === "visual" && /* @__PURE__ */ a(
                      Uo,
                      {
                        active: X && B === "visual",
                        targetType: "bot",
                        initialCanvas: (Ii = w.businessCard) == null ? void 0 : Ii.cardDesign,
                        seedInfo: {
                          orgName: w.org || (p == null ? void 0 : p.orgName) || "TorchLink",
                          displayName: ((Oi = w.businessCard) == null ? void 0 : Oi.displayName) || w.name,
                          roleTitle: (($i = w.businessCard) == null ? void 0 : $i.roleTitle) || w.role,
                          mailbox: w.mailbox || `rfq-01@${(p == null ? void 0 : p.botSubdomain) || "torchling.com"}`,
                          verifyPhone: ((Mi = w.businessCard) == null ? void 0 : Mi.verifyPhone) || (p == null ? void 0 : p.independentVerifyPhone) || "021-5500-9000",
                          website: p == null ? void 0 : p.officialWebsite,
                          boundarySummary: ((Bi = w.businessCard) == null ? void 0 : Bi.boundarySummary) || (p == null ? void 0 : p.defaultBotBoundaryNote)
                        },
                        onSaveCanvas: ac,
                        onClose: () => xe(!1)
                      }
                    ),
                    w && B === "signature" && /* @__PURE__ */ s("div", { className: "p-5 overflow-y-auto min-h-0 space-y-3 text-xs max-w-2xl", children: [
                      F && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
                          children: F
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
                              value: or,
                              onChange: (N) => Vr(N.target.value),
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
                              value: Pr,
                              onChange: (N) => Rr(N.target.value),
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
                              value: x,
                              onChange: (N) => Y(N.target.value),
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
                              value: we,
                              onChange: (N) => ze(N.target.value),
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
                            value: Fe,
                            onChange: (N) => Ct(N.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] leading-relaxed focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("label", { className: "inline-flex items-center gap-2 text-[var(--foreground)] cursor-pointer", children: [
                        /* @__PURE__ */ a(
                          "input",
                          {
                            type: "checkbox",
                            checked: Ir,
                            onChange: (N) => $(N.target.checked),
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
                            onClick: () => xe(!1),
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                            children: "取消"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "button",
                          {
                            type: "button",
                            disabled: u,
                            onClick: () => void mc(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: "保存电子名片"
                          }
                        )
                      ] })
                    ] }),
                    w && B === "e2_preview" && /* @__PURE__ */ s("div", { className: "p-5 overflow-y-auto min-h-0 space-y-3 text-xs max-w-2xl", children: [
                      !1,
                      G ? /* @__PURE__ */ s(Yt, { children: [
                        /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--dialog)] border border-[var(--border)] px-3 py-2 text-[var(--muted-foreground)]", children: [
                          /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: "声明性质：" }),
                          "企业自述（由",
                          " ",
                          G.publisherDomain,
                          " ",
                          "域名发布，未经第三方机构核验，不展示绿色权威认证勾）"
                        ] }),
                        /* @__PURE__ */ s(
                          "div",
                          {
                            "data-testid": "e2-status-card",
                            "data-tone": G.statusTone,
                            className: `rounded-[14px] border p-4 space-y-1.5 ${G.statusTone === "revoked" ? "border-[var(--destructive-border)] bg-[var(--destructive-bg)] text-[var(--destructive-fg)]" : G.statusTone === "unreachable" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]"}`,
                            children: [
                              /* @__PURE__ */ s("div", { className: "text-sm font-bold", children: [
                                G.botName,
                                " · ",
                                G.statusBanner
                              ] }),
                              /* @__PURE__ */ s("div", { children: [
                                "所属企业：",
                                G.org,
                                " ｜ 岗位邮箱：",
                                G.mailbox
                              ] }),
                              /* @__PURE__ */ a("p", { className: "opacity-90 leading-relaxed", children: G.scopeSummary }),
                              G.successorNote && /* @__PURE__ */ a("div", { className: "mt-2 rounded-[10px] bg-[var(--card)] border border-[var(--border)] px-3 py-1.5 text-[var(--foreground)]", children: G.successorNote })
                            ]
                          }
                        ),
                        /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--background)] p-3 space-y-1", children: [
                          /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)]", children: "已知撤销历史" }),
                          /* @__PURE__ */ a("ul", { className: "list-disc pl-4 space-y-1 text-[var(--muted-foreground)]", children: G.knownRevocationHistory.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
                        ] }),
                        /* @__PURE__ */ a("div", { className: "text-[var(--muted-foreground)]", children: G.independentVerifyGuidance })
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
function ea(t) {
  return t.split(/[,;，；\s]+/).map((e) => e.trim()).filter((e) => e.includes("@"));
}
function rg({
  open: t,
  preset: e,
  onOpenChange: r,
  onSentOrSaved: n,
  theme: o,
  hostTokensInherited: i,
  portalContainer: d
}) {
  var Fe, Ct, Ir;
  const {
    adapter: l,
    session: f,
    controlPlaneHealth: u,
    resolvedTheme: h,
    hostTokensInherited: b
  } = xn(), m = o ?? h ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), _ = i ?? b ?? !1, p = d ?? void 0, v = u.status === "offline", [S, E] = k([]), [P, M] = k([]), [j, C] = k(""), [T, R] = k(!1), [D, W] = k(!1), [X, xe] = k(""), [B, fe] = k("human"), [q, z] = k(""), [ie, me] = k(""), [Z, pe] = k(""), [ne, Ze] = k(""), [_e, Oe] = k(""), [Le, Ke] = k(""), [I, se] = k([]), [Ce, Ge] = k(!1), [ue, je] = k(null), [te, Me] = k({}), [Qe, Se] = k(!1), [J, A] = k(""), [H, Ne] = k(!1), [Xe, Je] = k(!1), [ot, ut] = k(!1), [O, V] = k(""), [oe, le] = k(!1), [Ye, ae] = k(!1), [et, yt] = k(null), [kt, nt] = k(
    null
  ), it = rr({
    subject: "",
    body: "",
    attKey: "",
    senderKey: "human",
    sigText: ""
  }), jt = rr(!1), lt = rr("");
  rt(() => {
    if (!t) return;
    let $ = !0;
    return Promise.all([
      l.listBots().catch(() => []),
      l.listMailTemplates().catch(() => [])
    ]).then(([F, Q]) => {
      if (!$) return;
      E(F), M(Q);
      const be = F.find(($e) => $e.status === "active");
      e != null && e.botId ? z(e.botId) : be && z(be.id);
    }), () => {
      $ = !1;
    };
  }, [t, l, e == null ? void 0 : e.botId]);
  const Ae = De(
    () => S.find(($) => $.id === q),
    [S, q]
  ), Pe = De(
    () => fn(f.name, f.userId),
    [f.name, f.userId]
  ), Dt = De(
    () => B === "bot" || S.some(($) => $.status === "active" || $.status === "pending_approval"),
    [S, B]
  ), Ft = B === "bot" ? (Ae == null ? void 0 : Ae.mailbox) || "尚未选择代发 Bot" : f.mailboxAddress;
  rt(() => {
    var $, F;
    if (B !== "bot") {
      W(!1);
      return;
    }
    W(!!(($ = Ae == null ? void 0 : Ae.businessCard) != null && $.autoAppendSignature && ((F = Ae == null ? void 0 : Ae.businessCard) != null && F.signatureText)));
  }, [B, Ae == null ? void 0 : Ae.id, (Fe = Ae == null ? void 0 : Ae.businessCard) == null ? void 0 : Fe.autoAppendSignature, (Ct = Ae == null ? void 0 : Ae.businessCard) == null ? void 0 : Ct.signatureText]), rt(() => {
    var St, Ut;
    if (!t) {
      jt.current = !1;
      return;
    }
    const $ = !e || e.mode === "new" && !e.draftId, F = (e == null ? void 0 : e.to) ?? "", Q = (e == null ? void 0 : e.subject) ?? "", be = (e == null ? void 0 : e.body) ?? "", $e = e != null && e.attachments ? e.attachments.map((w) => ({ ...w })) : [], G = $ ? "human" : (e == null ? void 0 : e.senderMode) || "human", ke = ((St = e == null ? void 0 : e.draftId) == null ? void 0 : St.trim()) || `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    lt.current = ke, xe(ke), fe(G), me(F), pe((e == null ? void 0 : e.cc) ?? ""), Ze(Q), Oe(be), C(""), R(!1), Ke((e == null ? void 0 : e.quotedText) ?? ""), se($e), Ge(!!(e != null && e.botOriginated)), je(null);
    const Ve = e != null && e.perVendorOverrides ? structuredClone(e.perVendorOverrides) : {}, Ue = {};
    for (const [w, Vt] of Object.entries(Ve)) {
      const nn = !!Vt.subjectCustomized, Wn = !!(Vt.bodyCustomized ?? (Vt.customized && !Vt.subjectCustomized && !Vt.attachmentsCustomized)), _n = !!Vt.attachmentsCustomized;
      Ue[w] = {
        ...Vt,
        subjectCustomized: nn,
        bodyCustomized: Wn,
        attachmentsCustomized: _n,
        customized: nn || Wn || _n,
        // 未独立定制附件的收件人始终与草稿当前共用附件保持同步
        attachments: _n ? Vt.attachments.map((an) => ({ ...an })) : $e.map((an) => ({ ...an }))
      };
    }
    const mt = ea(F), It = (e == null ? void 0 : e.perVendorOverrides) !== void 0 && mt.length >= 2 && mt.some((w) => !Ue[w]);
    Me(Ue), Se(It), A(mt[0] || ""), Ne(!1), Je(!1), ut(!1), le(!1), ae(!1), yt(null), nt(
      It ? {
        tone: "warn",
        text: "草稿分家数据恢复不完整，已禁止直接发送，请逐封核对并重新确认后再发。"
      } : null
    ), V(`idem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const Ot = e != null && e.botId ? S.find((w) => w.id === e.botId) : void 0, Lt = G === "bot" && ((Ut = Ot == null ? void 0 : Ot.businessCard) != null && Ut.autoAppendSignature) ? Ot.businessCard.signatureText.trim() : "";
    it.current = {
      subject: Q,
      body: be,
      attKey: $e.map((w) => `${w.id}:${w.sha256}`).join(","),
      senderKey: G === "bot" ? `bot:${(e == null ? void 0 : e.botId) || ""}` : "human",
      sigText: Lt
    }, jt.current = !0;
  }, [t, e, l]);
  const Nt = De(() => ea(ie), [ie]), ht = De(
    () => I.map(($) => `${$.id}:${$.sha256}`).join(","),
    [I]
  ), ft = De(() => {
    var $, F;
    return B !== "bot" || !D ? "" : ((F = ($ = Ae == null ? void 0 : Ae.businessCard) == null ? void 0 : $.signatureText) == null ? void 0 : F.trim()) || "";
  }, [B, D, Ae]), _t = B === "bot" ? `bot:${q}` : "human";
  rt(() => {
    if (!t || !jt.current) return;
    const $ = it.current, F = $.subject !== ne, Q = $.body !== _e, be = $.attKey !== ht, $e = $.senderKey !== _t || $.sigText !== ft;
    !F && !Q && !be && !$e || (it.current = {
      subject: ne,
      body: _e,
      attKey: ht,
      senderKey: _t,
      sigText: ft
    }, Me((G) => {
      if (Object.keys(G).length === 0) return G;
      const ke = {};
      for (const [Ve, Ue] of Object.entries(G)) {
        const mt = F && !Ue.subjectCustomized, It = Q && !Ue.bodyCustomized, Ot = be && !Ue.attachmentsCustomized;
        if (!mt && !It && !Ot && !$e) {
          ke[Ve] = Ue;
          continue;
        }
        const Lt = Ue.humanConfirmed;
        ke[Ve] = {
          ...Ue,
          subject: mt ? ne : Ue.subject,
          body: It ? _e : Ue.body,
          attachments: Ot ? I.map((St) => ({ ...St })) : Ue.attachments,
          humanConfirmed: !1,
          // 共用附件变更或发件身份/Bot/签名档变更时，曾已确认或已定制项必须恢复为待重新核查
          needsRecheck: Ue.needsRecheck || Ot && (Lt || Ue.bodyCustomized || Ue.subjectCustomized) || $e && (Lt || Ue.bodyCustomized || Ue.subjectCustomized)
        };
      }
      return ke;
    }));
  }, [
    t,
    ne,
    _e,
    ht,
    I,
    _t,
    ft
  ]);
  const Gt = ($, F = !0) => {
    let Q = $;
    return ft && !Q.includes(ft) && (Q = Q.trim() ? `${Q.trimEnd()}

${ft}` : ft), F && Le && (Q = `${Q}

--- 原邮件引文 ---
${Le}`), Q;
  }, g = ($) => {
    var Q;
    if (C($), !$) return;
    const F = P.find((be) => be.id === $);
    F && (Ze(F.subjectTemplate), Oe(F.bodyTemplate), ae(!0), B === "bot" && ((Q = Ae == null ? void 0 : Ae.businessCard) != null && Q.signatureText) && W(F.appendBotSignature), Me((be) => {
      if (Object.keys(be).length === 0) return be;
      const $e = {};
      for (const [G, ke] of Object.entries(be)) {
        const Ve = ke.humanConfirmed || ke.subjectCustomized || ke.bodyCustomized;
        $e[G] = {
          ...ke,
          subject: ke.subjectCustomized ? ke.subject : F.subjectTemplate,
          body: ke.bodyCustomized ? ke.body : F.bodyTemplate,
          humanConfirmed: !1,
          needsRecheck: ke.needsRecheck || Ve
        };
      }
      return $e;
    }));
  }, he = ($) => {
    const F = {};
    for (const [Q, be] of Object.entries($)) {
      const $e = {};
      be.subjectCustomized && ($e.subject = be.subject), be.bodyCustomized && ($e.body = Gt(be.body, !1)), be.attachmentsCustomized && ($e.attachments = be.attachments), Object.keys($e).length > 0 && (F[Q] = $e);
    }
    return F;
  }, ye = De(
    () => JSON.stringify(
      Object.entries(te).map(([$, F]) => [
        $,
        F.subjectCustomized,
        F.bodyCustomized,
        F.attachmentsCustomized,
        F.subject,
        F.body,
        F.attachments.map((Q) => `${Q.id}:${Q.sha256}`),
        F.needsRecheck
      ])
    ),
    [te]
  );
  rt(() => {
    if (!t) return;
    if (Nt.length === 0) {
      je(null);
      return;
    }
    let $ = !1;
    const F = he(te);
    return l.preSendCheck({
      draftId: X,
      threadId: e == null ? void 0 : e.threadId,
      senderMode: B,
      botId: B === "bot" ? q : void 0,
      recipients: Nt,
      cc: Z ? ea(Z) : [],
      subject: ne,
      body: Gt(_e, !0),
      quotedText: Le,
      attachments: I,
      perVendorOverrides: Object.keys(F).length ? F : void 0
    }).then((Q) => {
      $ || (je(Q), Q.isCrossVendorRfq && (Me((be) => {
        const $e = {};
        for (const G of Q.isolatedPreviews) {
          const ke = be[G.recipientEmail];
          ke ? $e[G.recipientEmail] = {
            ...ke,
            subject: ke.subjectCustomized ? ke.subject : ne,
            body: ke.bodyCustomized ? ke.body : _e,
            attachments: ke.attachmentsCustomized ? ke.attachments : G.attachments.map((Ve) => ({ ...Ve })),
            systemChecked: G.systemChecked
          } : $e[G.recipientEmail] = {
            subject: ne,
            body: _e,
            attachments: G.attachments.map((Ve) => ({ ...Ve })),
            customized: !1,
            subjectCustomized: !1,
            bodyCustomized: !1,
            attachmentsCustomized: !1,
            systemChecked: G.systemChecked,
            humanConfirmed: !1,
            needsRecheck: !1
          };
        }
        return $e;
      }), A(
        (be) => {
          var $e;
          return Q.isolatedPreviews.some((G) => G.recipientEmail === be) ? be : (($e = Q.isolatedPreviews[0]) == null ? void 0 : $e.recipientEmail) || "";
        }
      )));
    }).catch((Q) => {
      $ || nt({
        tone: "error",
        text: At(Q, "发前核查失败，请稍后重试")
      });
    }), () => {
      $ = !0;
    };
  }, [
    t,
    l,
    X,
    e == null ? void 0 : e.threadId,
    B,
    q,
    Nt.join(","),
    Z,
    ne,
    _e,
    ft,
    Le,
    ht,
    ye
  ]);
  const de = De(
    () => P.find(($) => $.id === j) ?? null,
    [P, j]
  ), st = De(() => {
    if (!(de != null && de.visualDesign)) return null;
    try {
      return ld(de.visualDesign);
    } catch {
      return null;
    }
  }, [de]), We = () => {
    var F, Q;
    const $ = X.trim() || lt.current || ((F = e == null ? void 0 : e.draftId) == null ? void 0 : F.trim()) || `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    return lt.current || (lt.current = $), {
      id: $,
      mode: (e == null ? void 0 : e.mode) || "new",
      threadId: (Q = e == null ? void 0 : e.threadId) != null && Q.trim() ? e.threadId.trim() : void 0,
      senderMode: B,
      // Bug-3 fix: NEVER pass empty string botId (triggers PG FK violation on compose_drafts.bot_id)
      botId: B === "bot" && q.trim() ? q.trim() : void 0,
      to: ie ?? "",
      cc: Z.trim() ? Z.trim() : void 0,
      subject: ne ?? "",
      body: _e ?? "",
      quotedText: Le.trim() ? Le : void 0,
      attachments: I,
      botOriginated: Ce,
      approvedByHuman: !1,
      // P0-1：完整持久化每封独立正文、独立附件与审核状态
      perVendorOverrides: Object.keys(te).length > 0 ? te : void 0
    };
  }, at = !!(ie.trim() || ne.trim() || _e.trim() || I.length > 0);
  rt(() => {
    if (!t || !Ye || !at || v) return;
    let $ = !1;
    const F = setTimeout(() => {
      const Q = We();
      l.saveDraft(Q).then((be) => {
        $ || (be != null && be.id && be.id !== lt.current && (lt.current = be.id, xe(be.id)), yt("已自动保存草稿"), ae(!1), n({ savedDraftId: (be == null ? void 0 : be.id) || Q.id }));
      }).catch((be) => {
        if ($) return;
        const $e = At(be, "草稿保存失败");
        yt(`自动保存失败（${$e}），请点击“存草稿”重试`), nt({
          tone: "error",
          text: `自动保存草稿失败：${$e}`
        });
      });
    }, 600);
    return () => {
      $ = !0, clearTimeout(F);
    };
  }, [
    t,
    Ye,
    at,
    v,
    X,
    B,
    q,
    ie,
    Z,
    ne,
    _e,
    ht,
    ye
  ]);
  const Tt = ($, F, Q) => {
    ae(!0), Me((be) => {
      const $e = be[$] || {
        subject: ne,
        body: _e,
        attachments: I.map((Ve) => ({ ...Ve })),
        customized: !1,
        subjectCustomized: !1,
        bodyCustomized: !1,
        attachmentsCustomized: !1,
        systemChecked: !0,
        humanConfirmed: !1,
        needsRecheck: !1
      }, G = F === "subject" ? !0 : $e.subjectCustomized, ke = F === "body" ? !0 : $e.bodyCustomized;
      return {
        ...be,
        [$]: {
          ...$e,
          [F]: Q,
          subjectCustomized: G,
          bodyCustomized: ke,
          customized: G || ke || $e.attachmentsCustomized,
          // 改一封仅要求该封重审，且重置本人确认（不影响其他已确认封，也不固化未改过的附件）
          needsRecheck: !0,
          humanConfirmed: !1
        }
      };
    });
  }, Ur = async ($) => {
    const F = te[$];
    if (!F) return;
    const Q = F.subjectCustomized ? F.subject : ne, be = F.bodyCustomized ? F.body : _e, $e = F.attachmentsCustomized ? F.attachments : I;
    try {
      const G = await l.preSendCheck({
        draftId: X,
        senderMode: B,
        botId: B === "bot" ? q : void 0,
        recipients: [$],
        subject: Q,
        body: Gt(be, !1),
        attachments: $e
      });
      ae(!0), Me((ke) => ({
        ...ke,
        [$]: {
          ...ke[$],
          subject: Q,
          body: be,
          attachments: $e.map((Ve) => ({ ...Ve })),
          needsRecheck: !1,
          systemChecked: G.canSendImmediately,
          humanConfirmed: G.canSendImmediately
        }
      })), G.highRiskDualApproval && je(
        (ke) => ke ? {
          ...ke,
          canSendImmediately: !1,
          blockedReason: G.blockedReason,
          highRiskDualApproval: G.highRiskDualApproval
        } : G
      );
    } catch (G) {
      nt({
        tone: "error",
        text: `重新核查失败：${At(G, "请稍后重试")}`
      });
    }
  }, ar = ($) => {
    ae(!0), Se(!1), Me((F) => {
      const Q = F[$];
      return !Q || Q.needsRecheck || !Q.systemChecked ? F : {
        ...F,
        [$]: {
          ...Q,
          humanConfirmed: !0
        }
      };
    });
  }, or = !!(ue != null && ue.isCrossVendorRfq && ue.isolatedPreviews.length >= 2), Vr = or && Object.values(te).some(($) => $.needsRecheck), Pr = !or || ue.isolatedPreviews.length > 0 && ue.isolatedPreviews.every(($) => {
    const F = te[$.recipientEmail];
    return !!(F && F.systemChecked && !F.needsRecheck && F.humanConfirmed);
  }), Rr = async () => {
    try {
      const $ = await l.saveDraft(We());
      return ae(!1), yt("草稿已保存"), nt({ tone: "info", text: "草稿已保存（含分家独立内容与审核状态），可在草稿箱继续编辑。" }), n({ savedDraftId: $.id, message: "草稿已保存" }), !0;
    } catch ($) {
      const F = At($, "保存草稿失败，已保留窗口防丢稿");
      return nt({
        tone: "error",
        text: `保存草稿失败：${F}`
      }), !1;
    }
  }, x = async ($) => {
    if ($) {
      r(!0);
      return;
    }
    Ye && at && !oe && !await Rr() || r(!1);
  }, Y = () => {
    ae(!0);
    const $ = {
      id: `att_local_${Date.now()}`,
      name: `询价技术参数说明_${I.length + 1}.pdf`,
      sizeLabel: "128 KB",
      sha256: "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae",
      contentType: "application/pdf"
    };
    se((F) => [...F, $]);
  }, we = async () => {
    if (!(ot || oe || v)) {
      if (Nt.length === 0) {
        nt({ tone: "error", text: "请先填写至少一个有效的收件人邮箱地址。" });
        return;
      }
      if (Qe) {
        nt({
          tone: "warn",
          text: "草稿恢复不完整，已禁止发送，请逐封核对并确认后再发。"
        });
        return;
      }
      if (Vr) {
        nt({
          tone: "warn",
          text: "您修改了其中一封独立询价邮件，请先完成该封核查后再发送。"
        });
        return;
      }
      if (!Pr) {
        nt({
          tone: "warn",
          text: "跨供应商询价需逐封点开并完成“本人确认本封”后方可发送。"
        });
        return;
      }
      ut(!0), nt(null);
      try {
        const $ = he(te), F = await l.preSendCheck({
          draftId: X,
          threadId: e == null ? void 0 : e.threadId,
          senderMode: B,
          botId: B === "bot" ? q : void 0,
          recipients: Nt,
          cc: Z ? ea(Z) : [],
          subject: ne || "(无主题)",
          body: Gt(_e, !0),
          quotedText: Le,
          attachments: I,
          perVendorOverrides: Object.keys($).length ? $ : void 0
        });
        if (!F.canSendImmediately) {
          je(F), nt({ tone: "warn", text: F.blockedReason || "发前核查未通过，已暂停发送" });
          return;
        }
        const Q = [];
        let be = !1;
        for (const $e of F.isolatedPreviews) {
          const G = $e.approvalFreeze;
          if (!G) {
            nt({ tone: "warn", text: "缺少审批冻结快照，已拦截发送。" });
            return;
          }
          const ke = await l.sendMailAction(G.actionId, {
            approval_id: G.approvalId,
            expected_binding_digest: G.bindingDigest,
            idempotency_key: `${O}:${$e.recipientEmail}`,
            fencing_epoch: G.fencingEpoch
          });
          if (ke.blocked) {
            nt({ tone: "warn", text: ke.message });
            return;
          }
          ke.actions.some((Ve) => Ve.state === "in_flight_unknown") && (be = !0);
          for (const Ve of ke.createdThreads)
            Q.push(Ve.id);
        }
        if (ae(!1), be) {
          le(!0), nt({
            tone: "warn",
            text: go
          }), n({
            createdThreadId: Q[0],
            message: go
          });
          return;
        }
        n({
          createdThreadId: Q[0],
          message: F.isCrossVendorRfq ? `已按单家隔离原则分别发送 ${Q.length} 封独立询价邮件` : "邮件已提交，服务商已受理"
        }), r(!1);
      } catch ($) {
        nt({
          tone: "error",
          text: At($, "发送失败，请稍后再试")
        });
      } finally {
        ut(!1);
      }
    }
  }, ze = (e == null ? void 0 : e.mode) === "reply" ? "回复邮件" : (e == null ? void 0 : e.mode) === "reply_all" ? "全部回复" : (e == null ? void 0 : e.mode) === "forward" ? "转发邮件" : "写邮件";
  return /* @__PURE__ */ a(Kt, { open: t, onOpenChange: ($) => void x($), children: /* @__PURE__ */ a(Jt, { container: p, children: /* @__PURE__ */ s(
    "div",
    {
      className: "torchlink-mount-root",
      "data-torchling-theme": "v3",
      "data-theme": m,
      "data-host-tokens": _ ? "inherited" : "fallback",
      children: [
        /* @__PURE__ */ a(
          Qt,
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
              er,
              {
                "aria-describedby": void 0,
                className: "relative pointer-events-auto w-[95vw] max-w-2xl max-h-[90vh] flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl",
                style: { position: "relative", pointerEvents: "auto" },
                children: [
                  /* @__PURE__ */ s("div", { className: "shrink-0 flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 min-w-0", children: [
                      /* @__PURE__ */ a(tr, { className: "text-sm font-bold text-[var(--foreground)]", children: ze }),
                      Ce && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--info-bg)] border border-[var(--info-border)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--info-fg)]", children: "由助手起草，等你确认" }),
                      et && /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--muted-foreground)]", children: et })
                    ] }),
                    /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        "aria-label": "关闭写信窗口",
                        onClick: () => void x(!1),
                        className: "rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                        children: /* @__PURE__ */ a(Et, { className: "w-4 h-4 shrink-0" })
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
                        Dt ? /* @__PURE__ */ s("div", { className: "space-y-2", children: [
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
                                      onChange: ($) => {
                                        fe($.target.value), ae(!0);
                                      },
                                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                                      children: [
                                        /* @__PURE__ */ s("option", { value: "human", children: [
                                          "我本人发送（",
                                          Pe,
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
                                      onChange: ($) => {
                                        z($.target.value), ae(!0);
                                      },
                                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                                      children: S.map(($) => /* @__PURE__ */ s("option", { value: $.id, children: [
                                        $.name,
                                        "（",
                                        $.status === "active" ? "运行中" : $.status === "pending_approval" ? "待批准 · 不可代发" : "已停用",
                                        "）"
                                      ] }, $.id))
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
                                /* @__PURE__ */ a("span", { className: "font-mono font-medium text-[var(--foreground)] break-all", children: Ft })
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
                                /* @__PURE__ */ a("span", { className: "inline-flex items-center rounded-md bg-[var(--primary-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--gold-fg)] shrink-0", children: Pe }),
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
                        (ue == null ? void 0 : ue.botNotApprovedError) && /* @__PURE__ */ s(
                          "div",
                          {
                            role: "alert",
                            className: "flex items-start gap-2 rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3.5 py-2.5 text-xs text-[var(--destructive-fg)]",
                            children: [
                              /* @__PURE__ */ a(Sl, { className: "w-4 h-4 shrink-0 mt-0.5 text-[var(--destructive)]" }),
                              /* @__PURE__ */ a("span", { children: ue.botNotApprovedError })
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
                              value: ie,
                              onChange: ($) => {
                                me($.target.value), ae(!0);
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
                              onChange: ($) => {
                                pe($.target.value), ae(!0);
                              },
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        P.length > 0 && /* @__PURE__ */ s("div", { className: "space-y-2 rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] px-3 py-2", children: [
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
                                onChange: ($) => {
                                  g($.target.value), R(!1);
                                },
                                className: "flex-1 min-w-[180px] rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                                children: [
                                  /* @__PURE__ */ a("option", { value: "", children: "选择常用邮件模板（一键填充主题与正文）..." }),
                                  P.map(($) => /* @__PURE__ */ s("option", { value: $.id, children: [
                                    $.name,
                                    $.visualDesign ? " [品牌视觉信纸]" : "",
                                    " — ",
                                    $.subjectTemplate
                                  ] }, $.id))
                                ]
                              }
                            ),
                            st && /* @__PURE__ */ s(
                              "button",
                              {
                                type: "button",
                                onClick: () => R(($) => !$),
                                className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--gold-border)] bg-[var(--gold-bg)] px-2.5 py-1.5 text-xs font-semibold text-[var(--gold-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
                                children: [
                                  /* @__PURE__ */ a(Ba, { className: "w-3.5 h-3.5 shrink-0" }),
                                  T ? "收起视觉信纸预览" : "预览视觉信纸"
                                ]
                              }
                            )
                          ] }),
                          T && st && /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-2", children: /* @__PURE__ */ a(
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
                              onChange: ($) => {
                                Ze($.target.value), ae(!0);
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
                              value: _e,
                              onChange: ($) => {
                                Oe($.target.value), ae(!0);
                              },
                              placeholder: "请输入邮件内容...",
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] leading-relaxed focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        B === "bot" && ((Ir = Ae == null ? void 0 : Ae.businessCard) == null ? void 0 : Ir.signatureText) && /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--jade-border)] bg-[var(--jade-bg)] p-3 space-y-2 text-xs", children: [
                          /* @__PURE__ */ s("label", { className: "inline-flex items-center gap-2 font-semibold text-[var(--jade-fg)] cursor-pointer", children: [
                            /* @__PURE__ */ a(
                              "input",
                              {
                                type: "checkbox",
                                "aria-label": "附带 Bot 电子名片签名档",
                                checked: D,
                                onChange: ($) => {
                                  W($.target.checked), ae(!0);
                                },
                                className: "shrink-0"
                              }
                            ),
                            "附带 Bot 电子名片签名档（",
                            Ae.name,
                            " · ",
                            Ae.mailbox,
                            "）"
                          ] }),
                          D && /* @__PURE__ */ a(
                            "pre",
                            {
                              "data-testid": "compose-bot-signature-preview",
                              className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-3 py-2 font-sans text-[11px] text-[var(--muted-foreground)] whitespace-pre-wrap leading-relaxed",
                              children: Ae.businessCard.signatureText
                            }
                          )
                        ] }),
                        Le && /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-3 text-xs text-[var(--muted-foreground)]", children: [
                          /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "原邮件引文预览" }),
                          /* @__PURE__ */ a("div", { className: "whitespace-pre-wrap line-clamp-4", children: Le })
                        ] }),
                        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
                          /* @__PURE__ */ s(
                            "button",
                            {
                              type: "button",
                              onClick: Y,
                              className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                              children: [
                                /* @__PURE__ */ a(Nl, { className: "w-3.5 h-3.5 shrink-0" }),
                                "添加询价附件"
                              ]
                            }
                          ),
                          I.map(($) => /* @__PURE__ */ s(
                            "span",
                            {
                              className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-2.5 py-1 text-xs text-[var(--foreground)]",
                              children: [
                                /* @__PURE__ */ a(ja, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
                                $.name,
                                " (",
                                $.sizeLabel,
                                ")",
                                /* @__PURE__ */ a(
                                  "button",
                                  {
                                    type: "button",
                                    "aria-label": `移除附件 ${$.name}`,
                                    onClick: () => {
                                      ae(!0), se((F) => F.filter((Q) => Q.id !== $.id));
                                    },
                                    className: "text-[var(--faint-foreground)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                                    children: /* @__PURE__ */ a(Et, { className: "w-3 h-3 shrink-0" })
                                  }
                                )
                              ]
                            },
                            $.id
                          ))
                        ] }),
                        or && ue && /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--info-border)] bg-[var(--info-bg)] p-4 space-y-3", children: [
                          /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                            /* @__PURE__ */ s("div", { className: "text-xs font-bold text-[var(--info-fg)]", children: [
                              "将分别发送 ",
                              ue.isolatedPreviews.length,
                              " 封 · 逐封查看（单家完全隔离）"
                            ] }),
                            /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--info-fg)] opacity-90", children: "每家仅见本方地址、引文与附件；需逐封查看并由本人确认后方可发送" })
                          ] }),
                          /* @__PURE__ */ a("div", { className: "flex flex-wrap gap-1.5", role: "tablist", "aria-label": "逐封独立预览", children: ue.isolatedPreviews.map(($, F) => {
                            const Q = te[$.recipientEmail], be = J === $.recipientEmail;
                            return /* @__PURE__ */ s(
                              "button",
                              {
                                type: "button",
                                role: "tab",
                                "aria-selected": be,
                                onClick: () => A($.recipientEmail),
                                className: `inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium border whitespace-nowrap shrink-0 ${be ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" : "bg-[var(--card)] text-[var(--foreground)] border-[var(--input)] hover:bg-[var(--muted)]"}`,
                                children: [
                                  /* @__PURE__ */ s("span", { children: [
                                    "第 ",
                                    F + 1,
                                    " 封 · ",
                                    $.vendorName
                                  ] }),
                                  Q != null && Q.needsRecheck ? /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--warning-bg)] text-[var(--warning-fg)] px-1.5 text-[10px]", children: "需重审" }) : Q != null && Q.humanConfirmed ? /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-0.5 text-[10px] opacity-95", children: [
                                    /* @__PURE__ */ a(xa, { className: "w-3 h-3 shrink-0" }),
                                    "本人已确认"
                                  ] }) : /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--muted)] text-[var(--muted-foreground)] px-1.5 text-[10px]", children: "待本人确认" })
                                ]
                              },
                              $.recipientEmail
                            );
                          }) }),
                          J && te[J] && /* @__PURE__ */ s(
                            "div",
                            {
                              role: "tabpanel",
                              className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-3.5 space-y-2.5",
                              children: [
                                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 text-xs", children: [
                                  /* @__PURE__ */ s("span", { className: "font-semibold text-[var(--foreground)]", children: [
                                    "独立收件人：",
                                    J
                                  ] }),
                                  /* @__PURE__ */ s("span", { className: "text-[11px] text-[var(--muted-foreground)]", children: [
                                    "系统检查：",
                                    te[J].systemChecked ? "已通过" : "未通过",
                                    " ｜ 本人确认：",
                                    te[J].humanConfirmed ? "已确认" : "待确认"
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
                                      value: te[J].subject,
                                      onChange: ($) => Tt(J, "subject", $.target.value),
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
                                      value: te[J].body,
                                      onChange: ($) => Tt(J, "body", $.target.value),
                                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                                    }
                                  )
                                ] }),
                                ft && /* @__PURE__ */ s(
                                  "div",
                                  {
                                    "data-testid": "vendor-effective-signature-preview",
                                    className: "rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-2.5 py-2 text-[11px] text-[var(--jade-fg)]",
                                    children: [
                                      /* @__PURE__ */ a("div", { className: "font-semibold mb-1", children: "本封发送时自动附带的 Bot 电子名片签名档预览" }),
                                      /* @__PURE__ */ a("pre", { className: "font-sans whitespace-pre-wrap leading-relaxed opacity-90", children: ft })
                                    ]
                                  }
                                ),
                                te[J].attachments.length > 0 && /* @__PURE__ */ s("div", { className: "flex flex-wrap gap-1.5 text-[11px] text-[var(--muted-foreground)]", children: [
                                  /* @__PURE__ */ a("span", { children: "本封附件：" }),
                                  te[J].attachments.map(($) => /* @__PURE__ */ a(
                                    "span",
                                    {
                                      className: "rounded bg-[var(--muted)] px-2 py-0.5 font-medium text-[var(--foreground)]",
                                      children: $.name
                                    },
                                    $.id
                                  ))
                                ] }),
                                te[J].needsRecheck ? /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--warning-bg)] border border-[var(--warning-border)] px-3 py-2 text-xs text-[var(--warning-fg)]", children: [
                                  /* @__PURE__ */ a("span", { children: "本封内容已修改，仅需重新核查这一封（其余封保持原状态）。" }),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      onClick: () => void Ur(J),
                                      className: "rounded-[10px] bg-[var(--primary)] px-2.5 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                                      children: "重新核查本封"
                                    }
                                  )
                                ] }) : te[J].humanConfirmed ? null : /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--info-bg)] border border-[var(--info-border)] px-3 py-2 text-xs text-[var(--info-fg)]", children: [
                                  /* @__PURE__ */ a("span", { children: "请核对本封地址、正文与附件后，点击确认本封内容。" }),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      onClick: () => ar(J),
                                      className: "rounded-[10px] bg-[var(--primary)] px-2.5 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                                      children: "本人确认本封"
                                    }
                                  )
                                ] })
                              ]
                            }
                          )
                        ] }),
                        (ue == null ? void 0 : ue.highRiskDualApproval) && /* @__PURE__ */ s(
                          "div",
                          {
                            role: "alert",
                            className: "rounded-[14px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3.5 text-xs text-[var(--warning-fg)] space-y-2",
                            children: [
                              /* @__PURE__ */ s("div", { className: "flex items-start justify-between gap-2", children: [
                                /* @__PURE__ */ s("div", { className: "flex items-start gap-2", children: [
                                  /* @__PURE__ */ a(gn, { className: "w-4 h-4 text-[var(--warning)] shrink-0 mt-0.5" }),
                                  /* @__PURE__ */ s("div", { children: [
                                    /* @__PURE__ */ a("div", { className: "font-semibold", children: "这句话可能表示同意留货，已暂停自动回复与直接发送" }),
                                    /* @__PURE__ */ s("p", { className: "mt-1 opacity-90", children: [
                                      "已同步提交",
                                      " ",
                                      /* @__PURE__ */ a("strong", { children: ue.highRiskDualApproval.routedTo.join(" 与 ") }),
                                      " ",
                                      "共同确认；切换为本人发送或等待超时均不会自动放行。"
                                    ] })
                                  ] })
                                ] }),
                                /* @__PURE__ */ a(
                                  "button",
                                  {
                                    type: "button",
                                    onClick: () => Ne(($) => !$),
                                    className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                                    children: H ? "收起原话" : "查看原话"
                                  }
                                )
                              ] }),
                              H && /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--warning-border)] px-3 py-2 text-xs text-[var(--foreground)]", children: [
                                "触发原话：",
                                ue.highRiskDualApproval.originalQuote
                              ] })
                            ]
                          }
                        ),
                        kt && /* @__PURE__ */ a(
                          "div",
                          {
                            role: "status",
                            className: `rounded-[10px] border px-3.5 py-2.5 text-xs ${kt.tone === "error" ? "border-[var(--destructive-border)] bg-[var(--destructive-bg)] text-[var(--destructive-fg)]" : kt.tone === "warn" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]"}`,
                            children: kt.text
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
                          /* @__PURE__ */ a("span", { children: B === "bot" && Ae ? `由 ${Ae.name} 起草/代发，需您明确点击确认` : "由您本人身份发送" }),
                          !1
                        ] }),
                        /* @__PURE__ */ s("div", { className: "flex items-center gap-2 shrink-0", children: [
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              onClick: () => void Rr(),
                              className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                              children: "存草稿"
                            }
                          ),
                          /* @__PURE__ */ s(
                            "button",
                            {
                              type: "button",
                              disabled: v || ot || oe || Qe || !!(ue != null && ue.highRiskDualApproval) || !!(ue != null && ue.botNotApprovedError) || Vr || !Pr,
                              onClick: () => void we(),
                              className: "inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
                              children: [
                                /* @__PURE__ */ a(Cl, { className: "w-3.5 h-3.5 shrink-0" }),
                                oe ? "正在核对，请勿重发" : v ? "控制面离线 · 暂停发送" : or && ue ? `分别发送 ${ue.isolatedPreviews.length} 封` : "发送邮件"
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
function td({
  health: t,
  onRetry: e,
  defaultOpenEscapeCard: r = !1
}) {
  const [n, o] = k(r);
  return t.status !== "offline" ? null : /* @__PURE__ */ s(Yt, { children: [
    /* @__PURE__ */ s(
      "div",
      {
        role: "alert",
        className: "flex flex-wrap items-center justify-between gap-3 bg-[var(--destructive-fill)] px-4 py-2 text-xs text-[var(--destructive-foreground)] shrink-0",
        children: [
          /* @__PURE__ */ s("div", { className: "flex items-center gap-2 font-semibold min-w-0", children: [
            /* @__PURE__ */ a(_s, { className: "w-4 h-4 shrink-0" }),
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
                  /* @__PURE__ */ a(_s, { className: "w-4 h-4 text-[var(--destructive)] shrink-0" }),
                  "服务商后台应急逃生卡（预缓存 · 零明文凭据）"
                ] }),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    "aria-label": "关闭逃生卡",
                    onClick: () => o(!1),
                    className: "rounded-lg p-1 text-[var(--destructive-fg)] hover:opacity-80 whitespace-nowrap shrink-0",
                    children: /* @__PURE__ */ a(Et, { className: "w-4 h-4 shrink-0" })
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
                        /* @__PURE__ */ a(Mo, { className: "w-3.5 h-3.5 shrink-0" }),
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
                        /* @__PURE__ */ a(Mo, { className: "w-3.5 h-3.5 shrink-0" }),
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
function lo() {
  return typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}
function co() {
  if (typeof window > "u" || typeof document > "u") return !1;
  try {
    return window.getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim().length > 0;
  } catch {
    return !1;
  }
}
function tc(t) {
  const [e, r] = k(lo), [n, o] = k(co);
  return rt(() => {
    if (typeof document > "u" || (o(co()), t) || (r(lo()), typeof MutationObserver > "u")) return;
    const i = new MutationObserver(() => {
      r(lo()), o(co());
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
function ng({
  adapter: t,
  onNavigateToHostOrgBot: e
}) {
  const [r, n] = k([]), [o, i] = k(!0), [d, l] = k(null);
  return rt(() => {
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
                /* @__PURE__ */ a(ws, { className: "w-3.5 h-3.5 shrink-0" })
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
            (b) => Pn(b.state)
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
                        /* @__PURE__ */ a(ws, { className: "w-3 h-3 shrink-0" })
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
function pg({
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
    () => t ? null : new vf({ baseUrl: e }),
    [t, e]
  ), m = t ?? b, _ = r === "torchling-embedded", { resolvedTheme: p, hostTokensInherited: v } = tc(h), [S, E] = k(null), [P, M] = k(null), [j, C] = k(null), [T, R] = k(null), [D, W] = k(""), [X, xe] = k(void 0), [B, fe] = k(!1), [q, z] = k(null), [ie, me] = k(!1), [Z, pe] = k(
    n === "contacts" ? "contacts" : "mail"
  ), [ne, Ze] = k(0), _e = rr(!1), Oe = rr(0);
  rt(() => {
    _ && (n === "bots" ? i == null || i() : n === "contacts" ? pe("contacts") : n === "mail" && pe("mail"));
  }, [_, n, i]);
  const Le = f ?? D, Ke = u ?? W, I = bt((te) => {
    (te.code === "401_UNAUTHENTICATED" || ra(te, {
      source: "sub_api",
      sessionLoaded: _e.current
    })) && (_e.current = !1, E(null), R({ code: te.code, message: te.message }));
  }, []), se = bt(async () => {
    const te = ++Oe.current;
    _e.current || R(null);
    let Me;
    try {
      Me = await m.getSessionMe();
    } catch (J) {
      if (te !== Oe.current) return;
      if (J instanceof Pt && (J.code === "401_UNAUTHENTICATED" || ra(J, {
        source: "session",
        sessionLoaded: _e.current
      }))) {
        _e.current = !1, E(null), R({ code: J.code, message: J.message });
        return;
      }
      if (J instanceof Pt && J.code === "403_FORBIDDEN" && _e.current)
        return;
      M((A) => ({
        status: "offline",
        lastHeartbeatAt: (A == null ? void 0 : A.lastHeartbeatAt) || "冷启动未连通",
        offlineMessage: "连接已中断 · 界面离线不代表 Bot 已停发",
        escapeCard: (A == null ? void 0 : A.escapeCard) || as
      }));
      return;
    }
    if (te !== Oe.current) return;
    _e.current = !0, R(null), E(Me);
    const [Qe, Se] = await Promise.allSettled([
      m.getControlPlaneHealth(),
      m.getMailboxSyncHealth(Me.mailboxId)
    ]);
    if (te === Oe.current) {
      for (const J of [Qe, Se])
        if (J.status === "rejected") {
          const A = J.reason;
          if (A instanceof Pt && (A.code === "401_UNAUTHENTICATED" || ra(A, {
            source: "sub_api",
            sessionLoaded: _e.current
          }))) {
            _e.current = !1, E(null), R({ code: A.code, message: A.message });
            return;
          }
        }
      Qe.status === "fulfilled" ? M(Qe.value) : M((J) => ({
        status: "offline",
        lastHeartbeatAt: (J == null ? void 0 : J.lastHeartbeatAt) || "冷启动未连通",
        offlineMessage: "连接已中断 · 界面离线不代表 Bot 已停发",
        escapeCard: (J == null ? void 0 : J.escapeCard) || as
      })), Se.status === "fulfilled" ? C(Se.value) : C(
        (J) => J ?? {
          mailboxId: Me.mailboxId,
          mailboxAddress: Me.mailboxAddress,
          overallState: "error",
          summaryText: "邮箱同步状态暂不可用",
          lastSyncedAt: "未同步",
          directories: []
        }
      );
    }
  }, [m]);
  rt(() => {
    se();
  }, [se]), rt(() => {
    if (!P || !S) return;
    const te = mf(m, P, {
      intervalMs: 2e4,
      onHealthUpdate: (Me) => M(Me)
    });
    return te.start(), () => te.stop();
  }, [m, !!P, !!S]);
  const Ce = bt(
    (te, Me) => {
      if (_ && te === "bots") {
        i == null || i(Me == null ? void 0 : Me.botId);
        return;
      }
      xe(Me), _ && (te === "contacts" && pe("contacts"), te === "mail" && pe("mail")), o == null || o(te);
    },
    [_, o, i]
  ), Ge = bt((te) => {
    z(te ?? { mode: "new", senderMode: "human" }), fe(!0);
  }, []), ue = De(() => !S || !P || !j ? null : {
    adapter: m,
    dataMode: m.mode,
    runtimeMode: m.mode,
    milestoneMode: "torchling_injected",
    milestoneSourceDisconnected: l,
    hostKind: "torchling",
    hostMode: r,
    resolvedTheme: p,
    hostTokensInherited: v,
    session: S,
    controlPlaneHealth: P,
    syncHealth: j,
    activeApp: n,
    globalSearch: Le,
    setGlobalSearch: Ke,
    navigateToApp: Ce,
    navigationParams: X,
    clearNavigationParams: () => xe(void 0),
    openCompose: Ge,
    composeOpen: B,
    externalReadOnlyDeadlines: d,
    refreshShellHealth: se,
    onWorkspaceForbidden: I
  }, [
    m,
    S,
    P,
    j,
    n,
    r,
    p,
    v,
    Le,
    Ke,
    Ce,
    X,
    Ge,
    B,
    d,
    l,
    se,
    I
  ]), je = {
    "data-torchling-theme": "v3",
    "data-theme": p,
    "data-host-mode": r,
    "data-host-tokens": v ? "inherited" : "fallback"
  };
  return T ? /* @__PURE__ */ s(
    "div",
    {
      ...je,
      role: "alert",
      className: "torchlink-mount-root rounded-[14px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-6 text-center text-sm text-[var(--warning-fg)] space-y-2",
      children: [
        /* @__PURE__ */ a("div", { className: "font-bold", children: T.code === "403_FORBIDDEN" ? _ ? "暂无访问权限（403）" : "权限隔离提示（403）" : "登录状态已失效（401）" }),
        /* @__PURE__ */ a("p", { className: "text-xs", children: T.message }),
        /* @__PURE__ */ a(
          "button",
          {
            type: "button",
            onClick: () => void se(),
            className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
            children: _ ? "重新加载" : "重试连接"
          }
        )
      ]
    }
  ) : ue ? /* @__PURE__ */ a(Pa.Provider, { value: ue, children: /* @__PURE__ */ s(
    "div",
    {
      ...je,
      className: "torchlink-mount-root h-full bg-[var(--background)] text-[var(--foreground)] overflow-hidden flex flex-col",
      children: [
        /* @__PURE__ */ a(td, { health: P, onRetry: () => void se() }),
        _ ? /* @__PURE__ */ s(Yt, { children: [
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
                      onClick: () => pe("mail"),
                      className: `inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${Z === "mail" ? "bg-[var(--primary-soft)] text-[var(--gold-fg)]" : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"}`,
                      children: [
                        /* @__PURE__ */ a(ya, { className: "w-3.5 h-3.5 shrink-0" }),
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
                      onClick: () => pe("contacts"),
                      className: `inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${Z === "contacts" ? "bg-[var(--primary-soft)] text-[var(--gold-fg)]" : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"}`,
                      children: [
                        /* @__PURE__ */ a(oa, { className: "w-3.5 h-3.5 shrink-0" }),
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
                      onClick: () => me(!0),
                      className: "inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] shadow-[var(--shadow-card)] hover:bg-[var(--secondary)] whitespace-nowrap shrink-0",
                      children: [
                        /* @__PURE__ */ a(ja, { className: "w-3.5 h-3.5 text-[var(--tone-gold)] shrink-0" }),
                        "邮件模板"
                      ]
                    }
                  ),
                  /* @__PURE__ */ s(
                    "button",
                    {
                      type: "button",
                      "aria-pressed": Z === "ledger",
                      onClick: () => pe((te) => te === "ledger" ? "mail" : "ledger"),
                      className: `inline-flex items-center gap-1 rounded-[10px] px-2.5 py-1.5 text-[11.5px] font-medium whitespace-nowrap shrink-0 ${Z === "ledger" ? "bg-[var(--primary-soft)] text-[var(--gold-fg)]" : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"}`,
                      children: [
                        /* @__PURE__ */ a(Rn, { className: "w-3.5 h-3.5 shrink-0" }),
                        "企业名片与记录"
                      ]
                    }
                  )
                ] })
              ]
            }
          ),
          /* @__PURE__ */ s("div", { className: "flex-1 min-h-0", children: [
            Z === "mail" && /* @__PURE__ */ a(qs, { refreshSignal: ne }),
            Z === "contacts" && /* @__PURE__ */ a(Xs, { refreshSignal: ne }),
            Z === "ledger" && /* @__PURE__ */ a(
              ng,
              {
                adapter: m,
                onNavigateToHostOrgBot: i
              }
            )
          ] }),
          /* @__PURE__ */ a(
            Al,
            {
              open: ie,
              onOpenChange: me,
              onSaved: () => Ze((te) => te + 1),
              theme: p,
              hostTokensInherited: v
            }
          )
        ] }) : /* @__PURE__ */ s("div", { className: "flex-1 min-h-0", children: [
          n === "mail" && /* @__PURE__ */ a(qs, { refreshSignal: ne }),
          n === "calendar" && /* @__PURE__ */ a(Xb, { refreshSignal: ne }),
          n === "contacts" && /* @__PURE__ */ a(Xs, { refreshSignal: ne }),
          n === "bots" && /* @__PURE__ */ a(tg, { refreshSignal: ne })
        ] }),
        /* @__PURE__ */ a(
          rg,
          {
            open: B,
            preset: q,
            onOpenChange: fe,
            onSentOrSaved: () => Ze((te) => te + 1),
            theme: p,
            hostTokensInherited: v
          }
        )
      ]
    }
  ) }) : (P == null ? void 0 : P.status) === "offline" ? /* @__PURE__ */ s(
    "div",
    {
      ...je,
      className: "torchlink-mount-root rounded-[14px] bg-[var(--card)] text-[var(--foreground)] shadow-[var(--shadow-card)] overflow-hidden",
      children: [
        /* @__PURE__ */ a(
          td,
          {
            health: P,
            onRetry: () => void se(),
            defaultOpenEscapeCard: !0
          }
        ),
        /* @__PURE__ */ a("div", { className: "p-8 text-center text-xs text-[var(--muted-foreground)]", children: _ ? "当前邮件服务暂不可用，已切换为离线查看模式。" : "冷启动未能连接控制面，已进入离线逃生模式（写操作已暂停）。" })
      ]
    }
  ) : /* @__PURE__ */ a(
    "div",
    {
      ...je,
      className: "torchlink-mount-root p-8 text-center text-sm text-[var(--faint-foreground)]",
      children: _ ? /* @__PURE__ */ s("div", { className: "mx-auto max-w-md space-y-2.5 py-6", children: [
        /* @__PURE__ */ a("div", { className: "h-3 w-36 mx-auto rounded-full bg-[var(--muted)] animate-pulse" }),
        /* @__PURE__ */ a("div", { className: "text-xs text-[var(--faint-foreground)]", children: "正在加载邮件…" })
      ] }) : "正在加载邮件…"
    }
  );
}
function ag(t) {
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
function hg({
  botId: t,
  adapter: e,
  canEdit: r = !1,
  onOpenMail: n,
  theme: o,
  className: i = ""
}) {
  var Z, pe, ne, Ze, _e, Oe, Le, Ke, I, se, Ce, Ge, ue, je, te, Me, Qe;
  const { resolvedTheme: d, hostTokensInherited: l } = tc(o), [f, u] = k(!0), [h, b] = k(null), [m, _] = k(null), [p, v] = k(null), [S, E] = k([]), [P, M] = k(!1), [j, C] = k(null), T = bt(async () => {
    u(!0), b(null);
    try {
      const Se = t.trim();
      let J = null;
      if (Se) {
        const Ne = typeof e.listBotIdentities == "function" ? e.listBotIdentities.bind(e) : e.listBots.bind(e);
        J = (await Ne({ externalBotId: Se })).find(
          (Je) => Je.externalBotId === Se || Je.id === Se || Je.internalId === Se
        ) ?? null, J || (J = (await Ne()).find(
          (ot) => ot.id === Se || ot.internalId === Se || ot.externalBotId === Se
        ) ?? null);
      }
      if (!J) {
        _(null), v(null), E([]);
        return;
      }
      _(J);
      const [A, H] = await Promise.allSettled([
        e.getBotPublicCardPreview(J.id),
        e.getBotRevocations(J.id)
      ]);
      v(A.status === "fulfilled" ? A.value : null), E(H.status === "fulfilled" ? H.value : []);
    } catch (Se) {
      b(Se instanceof Error ? Se.message : "加载企业邮箱与电子名片失败");
    } finally {
      u(!1);
    }
  }, [e, t]);
  rt(() => {
    T();
  }, [T]);
  const R = De(() => {
    var Se, J, A, H, Ne, Xe;
    if (m)
      return (Se = m.businessCard) != null && Se.cardDesign ? m.businessCard.cardDesign : ta("minimal_white", {
        orgName: ((J = m.businessCard) == null ? void 0 : J.orgName) || m.org,
        displayName: ((A = m.businessCard) == null ? void 0 : A.displayName) || m.name,
        roleTitle: ((H = m.businessCard) == null ? void 0 : H.roleTitle) || m.role,
        mailbox: m.mailbox,
        verifyPhone: ((Ne = m.businessCard) == null ? void 0 : Ne.verifyPhone) || "021-5500-9000",
        boundarySummary: ((Xe = m.businessCard) == null ? void 0 : Xe.boundarySummary) || m.forbidden[0]
      });
  }, [m]), D = bt(
    async (Se, J) => {
      var ut;
      if (!m) return;
      const A = m.businessCard, H = (A == null ? void 0 : A.displayName) || m.name, Ne = (A == null ? void 0 : A.roleTitle) || m.role, Xe = (A == null ? void 0 : A.boundarySummary) || m.forbidden.slice(0, 2).join("；") || "仅限一般商务协同", Je = (A == null ? void 0 : A.verifyPhone) || "021-5500-9000", ot = ((ut = J == null ? void 0 : J.signatureText) == null ? void 0 : ut.trim()) || (A == null ? void 0 : A.signatureText) || ns({
        displayName: H,
        roleTitle: Ne,
        orgName: (A == null ? void 0 : A.orgName) || m.org,
        mailbox: m.mailbox,
        verifyPhone: Je,
        boundarySummary: Xe,
        publicCardUrl: (A == null ? void 0 : A.publicCardUrl) || `https://${m.e2PublicCard.publisherDomain}`
      });
      await e.updateBotBusinessCard(m.id, {
        displayName: H,
        roleTitle: Ne,
        boundarySummary: Xe,
        verifyPhone: Je,
        signatureText: ot,
        autoAppendSignature: (J == null ? void 0 : J.autoAppendSignature) ?? (A == null ? void 0 : A.autoAppendSignature) ?? !0,
        cardDesign: Se
      }), C("电子名片与签名档已保存"), await T();
    },
    [e, m, T]
  ), W = {
    "data-torchling-theme": "v3",
    "data-theme": d,
    "data-host-tokens": l ? "inherited" : "fallback",
    "data-testid": "bot-communication-passport-card"
  };
  if (f)
    return /* @__PURE__ */ a(
      "div",
      {
        ...W,
        className: `torchlink-mount-root rounded-[14px] bg-[var(--card)] p-4 text-xs text-[var(--muted-foreground)] shadow-[var(--shadow-card)] ${i}`,
        children: "正在加载企业邮箱与电子名片…"
      }
    );
  if (h)
    return /* @__PURE__ */ s(
      "div",
      {
        ...W,
        role: "alert",
        className: `torchlink-mount-root rounded-[14px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] p-4 text-xs text-[var(--destructive-fg)] flex items-center justify-between gap-2 ${i}`,
        children: [
          /* @__PURE__ */ a("span", { children: h }),
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => void T(),
              className: "inline-flex items-center gap-1 rounded-[8px] bg-[var(--card)] px-2.5 py-1 font-semibold text-[var(--foreground)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Bn, { className: "w-3 h-3 shrink-0" }),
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
        ...W,
        className: `torchlink-mount-root rounded-[14px] bg-[var(--card)] p-4 text-xs text-[var(--muted-foreground)] shadow-[var(--shadow-card)] ${i}`,
        children: "该成员尚未开通企业邮箱与对外电子名片（审批通过后将自动启用）。"
      }
    );
  const X = ag(m.status), xe = m.status === "active" || m.status === "revoking" || m.status === "revoked", B = m.certificate, fe = m.handover, q = S.filter((Se) => Pn(Se.state)).length, z = S.filter((Se) => Se.state === "revoked_confirmed").length, ie = ((Z = m.businessCard) == null ? void 0 : Z.publicCardUrl) || `https://${m.e2PublicCard.publisherDomain}/verify/${m.internalId}`, me = ((pe = m.businessCard) == null ? void 0 : pe.signatureText) || ns({
    displayName: m.name,
    roleTitle: m.role,
    orgName: m.org,
    mailbox: m.mailbox,
    verifyPhone: ((ne = m.businessCard) == null ? void 0 : ne.verifyPhone) || "021-5500-9000",
    boundarySummary: m.forbidden.slice(0, 2).join("；"),
    publicCardUrl: ie
  });
  return /* @__PURE__ */ s(
    "div",
    {
      ...W,
      className: `torchlink-mount-root rounded-[14px] bg-[var(--card)] text-[var(--foreground)] shadow-[var(--shadow-card)] p-4 space-y-3.5 ${i}`,
      children: [
        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
          /* @__PURE__ */ s("div", { className: "flex items-center gap-2 min-w-0", children: [
            /* @__PURE__ */ a("span", { className: "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-foreground)]", children: /* @__PURE__ */ a(Rn, { className: "w-4 h-4 shrink-0" }) }),
            /* @__PURE__ */ s("div", { className: "min-w-0", children: [
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                /* @__PURE__ */ s("span", { className: "text-xs font-bold text-[var(--foreground)] truncate", children: [
                  "企业邮箱与电子名片 · ",
                  ((Ze = m.businessCard) == null ? void 0 : Ze.displayName) || m.name
                ] }),
                /* @__PURE__ */ a(
                  "span",
                  {
                    className: `rounded-full border px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap ${X.cls}`,
                    children: X.label
                  }
                )
              ] }),
              /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--muted-foreground)] truncate", children: [
                m.org,
                " · ",
                ((_e = m.businessCard) == null ? void 0 : _e.roleTitle) || m.role,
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
                  /* @__PURE__ */ a(ya, { className: "w-3.5 h-3.5 shrink-0" }),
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
                  /* @__PURE__ */ a(Mp, { className: "w-3.5 h-3.5 shrink-0" }),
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
              /* @__PURE__ */ a("span", { className: "text-[10.5px] font-semibold text-[var(--success-fg)]", children: xe ? "已开通" : "待审批开通" })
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
                /* @__PURE__ */ a(Da, { className: "w-3.5 h-3.5 shrink-0" }),
                "已生效（",
                B.algorithm,
                "）"
              ] }) : /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-1 text-[10.5px] font-semibold text-[var(--warning-fg)]", children: [
                /* @__PURE__ */ a(Sh, { className: "w-3.5 h-3.5 shrink-0" }),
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
                ((Oe = m.businessCard) == null ? void 0 : Oe.verifyPhone) || "待完善"
              ] })
            ] }),
            R && /* @__PURE__ */ s(
              "div",
              {
                "data-testid": "passport-card-preview",
                className: "rounded-[10px] p-3 space-y-1 shadow-sm",
                style: {
                  background: R.backgroundGradientEnd ? `linear-gradient(135deg, ${R.backgroundColor}, ${R.backgroundGradientEnd})` : R.backgroundColor,
                  borderTop: `4px solid ${R.accentBarColor || R.accentColor}`
                },
                children: [
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: "text-xs font-bold truncate",
                      style: {
                        color: R.preset === "tech_dark" || R.preset === "brand_gradient" ? "#f3f4f6" : "#18181b"
                      },
                      children: ((Le = m.businessCard) == null ? void 0 : Le.displayName) || m.name
                    }
                  ),
                  /* @__PURE__ */ s(
                    "div",
                    {
                      className: "text-[11px] truncate",
                      style: {
                        color: R.preset === "tech_dark" || R.preset === "brand_gradient" ? "#d1d5db" : "#52525b"
                      },
                      children: [
                        ((Ke = m.businessCard) == null ? void 0 : Ke.orgName) || m.org,
                        " · ",
                        ((I = m.businessCard) == null ? void 0 : I.roleTitle) || m.role
                      ]
                    }
                  ),
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: "font-mono text-[10.5px] truncate",
                      style: {
                        color: R.preset === "tech_dark" || R.preset === "brand_gradient" ? "#fbbf24" : "#b45309"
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
              /* @__PURE__ */ a("span", { className: "text-[10.5px] text-[var(--faint-foreground)]", children: ((se = m.businessCard) == null ? void 0 : se.autoAppendSignature) !== !1 ? "发信自动附带" : "手动附带" })
            ] }),
            /* @__PURE__ */ a(
              "pre",
              {
                "data-testid": "passport-signature-preview",
                className: "max-h-24 overflow-y-auto whitespace-pre-wrap rounded-[8px] bg-[var(--card)] p-2 font-sans text-[11px] leading-relaxed text-[var(--foreground)]",
                children: me
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ s("div", { className: "rounded-[12px] bg-[var(--muted)] p-3 flex flex-wrap items-center justify-between gap-2 text-[11px]", children: [
          /* @__PURE__ */ s("div", { className: "space-y-0.5 min-w-0", children: [
            /* @__PURE__ */ s("div", { className: "flex items-center gap-1.5 text-[var(--foreground)] font-semibold", children: [
              /* @__PURE__ */ a(Xr, { className: "w-3.5 h-3.5 text-[var(--tone-gold)] shrink-0" }),
              /* @__PURE__ */ s("span", { children: [
                "名片公示状态：",
                (p == null ? void 0 : p.statusBanner) || m.e2PublicCard.selfAssertedNote
              ] })
            ] }),
            /* @__PURE__ */ s("div", { className: "text-[var(--muted-foreground)] truncate", children: [
              "历史交接记录：",
              fe ? `已于 ${fe.stoppedAt} 触发交接（签收状态：${fe.acceptanceStatus}，已确认撤权 ${z}/${S.length || fe.revocations.length}，待核 ${q}）` : "运行中，暂无停用交接记录"
            ] })
          ] }),
          /* @__PURE__ */ s(
            "a",
            {
              href: ie,
              target: "_blank",
              rel: "noreferrer",
              "data-testid": "passport-verify-link",
              className: "inline-flex items-center gap-1 font-semibold text-[var(--link)] hover:underline whitespace-nowrap shrink-0",
              children: [
                "查看公开名片页",
                /* @__PURE__ */ a(Mo, { className: "w-3 h-3 shrink-0" })
              ]
            }
          )
        ] }),
        r && /* @__PURE__ */ a(
          eg,
          {
            open: P,
            onOpenChange: M,
            targetType: "bot",
            adapter: e,
            theme: d,
            hostTokensInherited: l,
            initialCanvas: (Ce = m.businessCard) == null ? void 0 : Ce.cardDesign,
            signatureText: me,
            autoAppendSignature: ((Ge = m.businessCard) == null ? void 0 : Ge.autoAppendSignature) ?? !0,
            seedInfo: {
              orgName: ((ue = m.businessCard) == null ? void 0 : ue.orgName) || m.org,
              displayName: ((je = m.businessCard) == null ? void 0 : je.displayName) || m.name,
              roleTitle: ((te = m.businessCard) == null ? void 0 : te.roleTitle) || m.role,
              mailbox: m.mailbox,
              verifyPhone: ((Me = m.businessCard) == null ? void 0 : Me.verifyPhone) || "021-5500-9000",
              boundarySummary: ((Qe = m.businessCard) == null ? void 0 : Qe.boundarySummary) || m.forbidden[0]
            },
            onSaveCanvas: D
          }
        )
      ]
    }
  );
}
function og(t) {
  return sr(t) ? {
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
function ig(t, e) {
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
function sg(t) {
  const e = t.slots.map(
    (r) => ig(r, t.privateAuthRevoked)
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
function dg(t) {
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
        events: r.events.map(og)
      };
    },
    async fetchExternalFreeBusy(e) {
      const r = await t.getExternalAvailabilityPreview(e);
      return sg(r);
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
function vg({
  adapter: t,
  weekStart: e,
  enabled: r = !0
}) {
  const n = De(() => dg(t), [t]), [o, i] = k(!1), [d, l] = k(null), [f, u] = k(null), h = bt(async () => {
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
  rt(() => {
    h();
  }, [h]);
  const b = bt(
    async (m) => {
      const _ = await n.quickReplyMeetingInvite(m);
      return await h(), _;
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
  hg as BotCommunicationPassportCard,
  cd as GATEWAY_FORBIDDEN_FALLBACK_MESSAGE,
  vf as HttpDataAdapter,
  pg as TorchlingMount,
  dg as createTorchlinkCalendarLayer,
  At as formatActionErrorMessage,
  pu as isGatewayHtmlForbiddenError,
  sg as normalizeExternalFreeBusyPreview,
  ra as shouldTriggerWorkspaceForbiddenLockout,
  vg as useTorchlinkCalendarLayer
};

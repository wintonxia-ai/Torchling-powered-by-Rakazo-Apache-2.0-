var yc = Object.defineProperty;
var Gi = (t) => {
  throw TypeError(t);
};
var wc = (t, e, r) => e in t ? yc(t, e, { enumerable: !0, configurable: !0, writable: !0, value: r }) : t[e] = r;
var jr = (t, e, r) => wc(t, typeof e != "symbol" ? e + "" : e, r), Xi = (t, e, r) => e.has(t) || Gi("Cannot " + r);
var to = (t, e, r) => (Xi(t, e, "read from private field"), r ? r.call(t) : e.get(t)), Yi = (t, e, r) => e.has(t) ? Gi("Cannot add the same private member more than once") : e instanceof WeakSet ? e.add(t) : e.set(t, r), Kr = (t, e, r, n) => (Xi(t, e, "write to private field"), n ? n.call(t, r) : e.set(t, r), r);
import { jsx as a, jsxs as s, Fragment as Yt } from "react/jsx-runtime";
import * as w from "react";
import { createContext as kc, useContext as Qo, useState as k, forwardRef as fd, createElement as wo, useMemo as je, useCallback as bt, useEffect as rt, useLayoutEffect as Nc, useRef as $t } from "react";
import * as ei from "react-dom";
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
var Ki;
(function(t) {
  t.mergeShapes = (e, r) => ({
    ...e,
    ...r
    // second overwrites first
  });
})(Ki || (Ki = {}));
const ee = qe.arrayToEnum([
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
]), Dr = (t) => {
  switch (typeof t) {
    case "undefined":
      return ee.undefined;
    case "string":
      return ee.string;
    case "number":
      return Number.isNaN(t) ? ee.nan : ee.number;
    case "boolean":
      return ee.boolean;
    case "function":
      return ee.function;
    case "bigint":
      return ee.bigint;
    case "symbol":
      return ee.symbol;
    case "object":
      return Array.isArray(t) ? ee.array : t === null ? ee.null : t.then && typeof t.then == "function" && t.catch && typeof t.catch == "function" ? ee.promise : typeof Map < "u" && t instanceof Map ? ee.map : typeof Set < "u" && t instanceof Set ? ee.set : typeof Date < "u" && t instanceof Date ? ee.date : ee.object;
    default:
      return ee.unknown;
  }
}, z = qe.arrayToEnum([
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
class Sr extends Error {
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
    if (!(e instanceof Sr))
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
Sr.create = (t) => new Sr(t);
const ko = (t, e) => {
  let r;
  switch (t.code) {
    case z.invalid_type:
      t.received === ee.undefined ? r = "Required" : r = `Expected ${t.expected}, received ${t.received}`;
      break;
    case z.invalid_literal:
      r = `Invalid literal value, expected ${JSON.stringify(t.expected, qe.jsonStringifyReplacer)}`;
      break;
    case z.unrecognized_keys:
      r = `Unrecognized key(s) in object: ${qe.joinValues(t.keys, ", ")}`;
      break;
    case z.invalid_union:
      r = "Invalid input";
      break;
    case z.invalid_union_discriminator:
      r = `Invalid discriminator value. Expected ${qe.joinValues(t.options)}`;
      break;
    case z.invalid_enum_value:
      r = `Invalid enum value. Expected ${qe.joinValues(t.options)}, received '${t.received}'`;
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
      typeof t.validation == "object" ? "includes" in t.validation ? (r = `Invalid input: must include "${t.validation.includes}"`, typeof t.validation.position == "number" && (r = `${r} at one or more positions greater than or equal to ${t.validation.position}`)) : "startsWith" in t.validation ? r = `Invalid input: must start with "${t.validation.startsWith}"` : "endsWith" in t.validation ? r = `Invalid input: must end with "${t.validation.endsWith}"` : qe.assertNever(t.validation) : t.validation !== "regex" ? r = `Invalid ${t.validation}` : r = "Invalid";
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
      r = e.defaultError, qe.assertNever(t);
  }
  return { message: r };
};
let Cc = ko;
function _c() {
  return Cc;
}
const Sc = (t) => {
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
function J(t, e) {
  const r = _c(), n = Sc({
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
      r === ko ? void 0 : ko
      // then global default map
    ].filter((o) => !!o)
  });
  t.common.issues.push(n);
}
class Bt {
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
        return Te;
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
    return Bt.mergeObjectSync(e, n);
  }
  static mergeObjectSync(e, r) {
    const n = {};
    for (const o of r) {
      const { key: i, value: d } = o;
      if (i.status === "aborted" || d.status === "aborted")
        return Te;
      i.status === "dirty" && e.dirty(), d.status === "dirty" && e.dirty(), i.value !== "__proto__" && (typeof d.value < "u" || o.alwaysSet) && (n[i.value] = d.value);
    }
    return { status: e.value, value: n };
  }
}
const Te = Object.freeze({
  status: "aborted"
}), jn = (t) => ({ status: "dirty", value: t }), qt = (t) => ({ status: "valid", value: t }), Ji = (t) => t.status === "aborted", Qi = (t) => t.status === "dirty", Nn = (t) => t.status === "valid", ba = (t) => typeof Promise < "u" && t instanceof Promise;
var se;
(function(t) {
  t.errToObj = (e) => typeof e == "string" ? { message: e } : e || {}, t.toString = (e) => typeof e == "string" ? e : e == null ? void 0 : e.message;
})(se || (se = {}));
class fr {
  constructor(e, r, n, o) {
    this._cachedPath = [], this.parent = e, this.data = r, this._path = n, this._key = o;
  }
  get path() {
    return this._cachedPath.length || (Array.isArray(this._key) ? this._cachedPath.push(...this._path, ...this._key) : this._cachedPath.push(...this._path, this._key)), this._cachedPath;
  }
}
const es = (t, e) => {
  if (Nn(e))
    return { success: !0, data: e.value };
  if (!t.common.issues.length)
    throw new Error("Validation failed but no issues detected.");
  return {
    success: !1,
    get error() {
      if (this._error)
        return this._error;
      const r = new Sr(t.common.issues);
      return this._error = r, this._error;
    }
  };
};
function De(t) {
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
    return Dr(e.data);
  }
  _getOrReturnCtx(e, r) {
    return r || {
      common: e.parent.common,
      data: e.data,
      parsedType: Dr(e.data),
      schemaErrorMap: this._def.errorMap,
      path: e.path,
      parent: e.parent
    };
  }
  _processInputParams(e) {
    return {
      status: new Bt(),
      ctx: {
        common: e.parent.common,
        data: e.data,
        parsedType: Dr(e.data),
        schemaErrorMap: this._def.errorMap,
        path: e.path,
        parent: e.parent
      }
    };
  }
  _parseSync(e) {
    const r = this._parse(e);
    if (ba(r))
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
      parsedType: Dr(e)
    }, o = this._parseSync({ data: e, path: n.path, parent: n });
    return es(n, o);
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
      parsedType: Dr(e)
    };
    if (!this["~standard"].async)
      try {
        const i = this._parseSync({ data: e, path: [], parent: r });
        return Nn(i) ? {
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
    return this._parseAsync({ data: e, path: [], parent: r }).then((i) => Nn(i) ? {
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
      parsedType: Dr(e)
    }, o = this._parse({ data: e, path: n.path, parent: n }), i = await (ba(o) ? o : Promise.resolve(o));
    return es(n, i);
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
    return new Ur({
      schema: this,
      typeName: Ae.ZodEffects,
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
    return kr.create(this, this._def);
  }
  nullable() {
    return on.create(this, this._def);
  }
  nullish() {
    return this.nullable().optional();
  }
  array() {
    return ur.create(this);
  }
  promise() {
    return Ca.create(this, this._def);
  }
  or(e) {
    return xa.create([this, e], this._def);
  }
  and(e) {
    return ya.create(this, e, this._def);
  }
  transform(e) {
    return new Ur({
      ...De(this._def),
      schema: this,
      typeName: Ae.ZodEffects,
      effect: { type: "transform", transform: e }
    });
  }
  default(e) {
    const r = typeof e == "function" ? e : () => e;
    return new _a({
      ...De(this._def),
      innerType: this,
      defaultValue: r,
      typeName: Ae.ZodDefault
    });
  }
  brand() {
    return new vd({
      typeName: Ae.ZodBranded,
      type: this,
      ...De(this._def)
    });
  }
  catch(e) {
    const r = typeof e == "function" ? e : () => e;
    return new Sa({
      ...De(this._def),
      innerType: this,
      catchValue: r,
      typeName: Ae.ZodCatch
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
    return ri.create(this, e);
  }
  readonly() {
    return Ea.create(this);
  }
  isOptional() {
    return this.safeParse(void 0).success;
  }
  isNullable() {
    return this.safeParse(null).success;
  }
}
const Ec = /^c[^\s-]{8,}$/i, Tc = /^[0-9a-z]+$/, Ac = /^[0-9A-HJKMNP-TV-Z]{26}$/i, Pc = /^[0-9a-fA-F]{8}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{12}$/i, Rc = /^[a-z0-9_-]{21}$/i, Ic = /^[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]*$/, Oc = /^[-+]?P(?!$)(?:(?:[-+]?\d+Y)|(?:[-+]?\d+[.,]\d+Y$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:(?:[-+]?\d+W)|(?:[-+]?\d+[.,]\d+W$))?(?:(?:[-+]?\d+D)|(?:[-+]?\d+[.,]\d+D$))?(?:T(?=[\d+-])(?:(?:[-+]?\d+H)|(?:[-+]?\d+[.,]\d+H$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:[-+]?\d+(?:[.,]\d+)?S)?)??$/, $c = /^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-\.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9\-]*\.)+[A-Z]{2,}$/i, Mc = "^(\\p{Extended_Pictographic}|\\p{Emoji_Component})+$";
let ro;
const Bc = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/, jc = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/(3[0-2]|[12]?[0-9])$/, Dc = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))$/, Lc = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/, zc = /^([0-9a-zA-Z+/]{4})*(([0-9a-zA-Z+/]{2}==)|([0-9a-zA-Z+/]{3}=))?$/, Fc = /^([0-9a-zA-Z-_]{4})*(([0-9a-zA-Z-_]{2}(==)?)|([0-9a-zA-Z-_]{3}(=)?))?$/, md = "((\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-((0[13578]|1[02])-(0[1-9]|[12]\\d|3[01])|(0[469]|11)-(0[1-9]|[12]\\d|30)|(02)-(0[1-9]|1\\d|2[0-8])))", Uc = new RegExp(`^${md}$`);
function pd(t) {
  let e = "[0-5]\\d";
  t.precision ? e = `${e}\\.\\d{${t.precision}}` : t.precision == null && (e = `${e}(\\.\\d+)?`);
  const r = t.precision ? "+" : "?";
  return `([01]\\d|2[0-3]):[0-5]\\d(:${e})${r}`;
}
function Vc(t) {
  return new RegExp(`^${pd(t)}$`);
}
function Hc(t) {
  let e = `${md}T${pd(t)}`;
  const r = [];
  return r.push(t.local ? "Z?" : "Z"), t.offset && r.push("([+-]\\d{2}:?\\d{2})"), e = `${e}(${r.join("|")})`, new RegExp(`^${e}$`);
}
function Wc(t, e) {
  return !!((e === "v4" || !e) && Bc.test(t) || (e === "v6" || !e) && Dc.test(t));
}
function qc(t, e) {
  if (!Ic.test(t))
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
function Zc(t, e) {
  return !!((e === "v4" || !e) && jc.test(t) || (e === "v6" || !e) && Lc.test(t));
}
class wr extends He {
  _parse(e) {
    if (this._def.coerce && (e.data = String(e.data)), this._getType(e) !== ee.string) {
      const i = this._getOrReturnCtx(e);
      return J(i, {
        code: z.invalid_type,
        expected: ee.string,
        received: i.parsedType
      }), Te;
    }
    const n = new Bt();
    let o;
    for (const i of this._def.checks)
      if (i.kind === "min")
        e.data.length < i.value && (o = this._getOrReturnCtx(e, o), J(o, {
          code: z.too_small,
          minimum: i.value,
          type: "string",
          inclusive: !0,
          exact: !1,
          message: i.message
        }), n.dirty());
      else if (i.kind === "max")
        e.data.length > i.value && (o = this._getOrReturnCtx(e, o), J(o, {
          code: z.too_big,
          maximum: i.value,
          type: "string",
          inclusive: !0,
          exact: !1,
          message: i.message
        }), n.dirty());
      else if (i.kind === "length") {
        const d = e.data.length > i.value, l = e.data.length < i.value;
        (d || l) && (o = this._getOrReturnCtx(e, o), d ? J(o, {
          code: z.too_big,
          maximum: i.value,
          type: "string",
          inclusive: !0,
          exact: !0,
          message: i.message
        }) : l && J(o, {
          code: z.too_small,
          minimum: i.value,
          type: "string",
          inclusive: !0,
          exact: !0,
          message: i.message
        }), n.dirty());
      } else if (i.kind === "email")
        $c.test(e.data) || (o = this._getOrReturnCtx(e, o), J(o, {
          validation: "email",
          code: z.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "emoji")
        ro || (ro = new RegExp(Mc, "u")), ro.test(e.data) || (o = this._getOrReturnCtx(e, o), J(o, {
          validation: "emoji",
          code: z.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "uuid")
        Pc.test(e.data) || (o = this._getOrReturnCtx(e, o), J(o, {
          validation: "uuid",
          code: z.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "nanoid")
        Rc.test(e.data) || (o = this._getOrReturnCtx(e, o), J(o, {
          validation: "nanoid",
          code: z.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "cuid")
        Ec.test(e.data) || (o = this._getOrReturnCtx(e, o), J(o, {
          validation: "cuid",
          code: z.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "cuid2")
        Tc.test(e.data) || (o = this._getOrReturnCtx(e, o), J(o, {
          validation: "cuid2",
          code: z.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "ulid")
        Ac.test(e.data) || (o = this._getOrReturnCtx(e, o), J(o, {
          validation: "ulid",
          code: z.invalid_string,
          message: i.message
        }), n.dirty());
      else if (i.kind === "url")
        try {
          new URL(e.data);
        } catch {
          o = this._getOrReturnCtx(e, o), J(o, {
            validation: "url",
            code: z.invalid_string,
            message: i.message
          }), n.dirty();
        }
      else i.kind === "regex" ? (i.regex.lastIndex = 0, i.regex.test(e.data) || (o = this._getOrReturnCtx(e, o), J(o, {
        validation: "regex",
        code: z.invalid_string,
        message: i.message
      }), n.dirty())) : i.kind === "trim" ? e.data = e.data.trim() : i.kind === "includes" ? e.data.includes(i.value, i.position) || (o = this._getOrReturnCtx(e, o), J(o, {
        code: z.invalid_string,
        validation: { includes: i.value, position: i.position },
        message: i.message
      }), n.dirty()) : i.kind === "toLowerCase" ? e.data = e.data.toLowerCase() : i.kind === "toUpperCase" ? e.data = e.data.toUpperCase() : i.kind === "startsWith" ? e.data.startsWith(i.value) || (o = this._getOrReturnCtx(e, o), J(o, {
        code: z.invalid_string,
        validation: { startsWith: i.value },
        message: i.message
      }), n.dirty()) : i.kind === "endsWith" ? e.data.endsWith(i.value) || (o = this._getOrReturnCtx(e, o), J(o, {
        code: z.invalid_string,
        validation: { endsWith: i.value },
        message: i.message
      }), n.dirty()) : i.kind === "datetime" ? Hc(i).test(e.data) || (o = this._getOrReturnCtx(e, o), J(o, {
        code: z.invalid_string,
        validation: "datetime",
        message: i.message
      }), n.dirty()) : i.kind === "date" ? Uc.test(e.data) || (o = this._getOrReturnCtx(e, o), J(o, {
        code: z.invalid_string,
        validation: "date",
        message: i.message
      }), n.dirty()) : i.kind === "time" ? Vc(i).test(e.data) || (o = this._getOrReturnCtx(e, o), J(o, {
        code: z.invalid_string,
        validation: "time",
        message: i.message
      }), n.dirty()) : i.kind === "duration" ? Oc.test(e.data) || (o = this._getOrReturnCtx(e, o), J(o, {
        validation: "duration",
        code: z.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "ip" ? Wc(e.data, i.version) || (o = this._getOrReturnCtx(e, o), J(o, {
        validation: "ip",
        code: z.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "jwt" ? qc(e.data, i.alg) || (o = this._getOrReturnCtx(e, o), J(o, {
        validation: "jwt",
        code: z.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "cidr" ? Zc(e.data, i.version) || (o = this._getOrReturnCtx(e, o), J(o, {
        validation: "cidr",
        code: z.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "base64" ? zc.test(e.data) || (o = this._getOrReturnCtx(e, o), J(o, {
        validation: "base64",
        code: z.invalid_string,
        message: i.message
      }), n.dirty()) : i.kind === "base64url" ? Fc.test(e.data) || (o = this._getOrReturnCtx(e, o), J(o, {
        validation: "base64url",
        code: z.invalid_string,
        message: i.message
      }), n.dirty()) : qe.assertNever(i);
    return { status: n.value, value: e.data };
  }
  _regex(e, r, n) {
    return this.refinement((o) => e.test(o), {
      validation: r,
      code: z.invalid_string,
      ...se.errToObj(n)
    });
  }
  _addCheck(e) {
    return new wr({
      ...this._def,
      checks: [...this._def.checks, e]
    });
  }
  email(e) {
    return this._addCheck({ kind: "email", ...se.errToObj(e) });
  }
  url(e) {
    return this._addCheck({ kind: "url", ...se.errToObj(e) });
  }
  emoji(e) {
    return this._addCheck({ kind: "emoji", ...se.errToObj(e) });
  }
  uuid(e) {
    return this._addCheck({ kind: "uuid", ...se.errToObj(e) });
  }
  nanoid(e) {
    return this._addCheck({ kind: "nanoid", ...se.errToObj(e) });
  }
  cuid(e) {
    return this._addCheck({ kind: "cuid", ...se.errToObj(e) });
  }
  cuid2(e) {
    return this._addCheck({ kind: "cuid2", ...se.errToObj(e) });
  }
  ulid(e) {
    return this._addCheck({ kind: "ulid", ...se.errToObj(e) });
  }
  base64(e) {
    return this._addCheck({ kind: "base64", ...se.errToObj(e) });
  }
  base64url(e) {
    return this._addCheck({
      kind: "base64url",
      ...se.errToObj(e)
    });
  }
  jwt(e) {
    return this._addCheck({ kind: "jwt", ...se.errToObj(e) });
  }
  ip(e) {
    return this._addCheck({ kind: "ip", ...se.errToObj(e) });
  }
  cidr(e) {
    return this._addCheck({ kind: "cidr", ...se.errToObj(e) });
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
      ...se.errToObj(e == null ? void 0 : e.message)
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
      ...se.errToObj(e == null ? void 0 : e.message)
    });
  }
  duration(e) {
    return this._addCheck({ kind: "duration", ...se.errToObj(e) });
  }
  regex(e, r) {
    return this._addCheck({
      kind: "regex",
      regex: e,
      ...se.errToObj(r)
    });
  }
  includes(e, r) {
    return this._addCheck({
      kind: "includes",
      value: e,
      position: r == null ? void 0 : r.position,
      ...se.errToObj(r == null ? void 0 : r.message)
    });
  }
  startsWith(e, r) {
    return this._addCheck({
      kind: "startsWith",
      value: e,
      ...se.errToObj(r)
    });
  }
  endsWith(e, r) {
    return this._addCheck({
      kind: "endsWith",
      value: e,
      ...se.errToObj(r)
    });
  }
  min(e, r) {
    return this._addCheck({
      kind: "min",
      value: e,
      ...se.errToObj(r)
    });
  }
  max(e, r) {
    return this._addCheck({
      kind: "max",
      value: e,
      ...se.errToObj(r)
    });
  }
  length(e, r) {
    return this._addCheck({
      kind: "length",
      value: e,
      ...se.errToObj(r)
    });
  }
  /**
   * Equivalent to `.min(1)`
   */
  nonempty(e) {
    return this.min(1, se.errToObj(e));
  }
  trim() {
    return new wr({
      ...this._def,
      checks: [...this._def.checks, { kind: "trim" }]
    });
  }
  toLowerCase() {
    return new wr({
      ...this._def,
      checks: [...this._def.checks, { kind: "toLowerCase" }]
    });
  }
  toUpperCase() {
    return new wr({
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
wr.create = (t) => new wr({
  checks: [],
  typeName: Ae.ZodString,
  coerce: (t == null ? void 0 : t.coerce) ?? !1,
  ...De(t)
});
function Gc(t, e) {
  const r = (t.toString().split(".")[1] || "").length, n = (e.toString().split(".")[1] || "").length, o = r > n ? r : n, i = Number.parseInt(t.toFixed(o).replace(".", "")), d = Number.parseInt(e.toFixed(o).replace(".", ""));
  return i % d / 10 ** o;
}
class Cn extends He {
  constructor() {
    super(...arguments), this.min = this.gte, this.max = this.lte, this.step = this.multipleOf;
  }
  _parse(e) {
    if (this._def.coerce && (e.data = Number(e.data)), this._getType(e) !== ee.number) {
      const i = this._getOrReturnCtx(e);
      return J(i, {
        code: z.invalid_type,
        expected: ee.number,
        received: i.parsedType
      }), Te;
    }
    let n;
    const o = new Bt();
    for (const i of this._def.checks)
      i.kind === "int" ? qe.isInteger(e.data) || (n = this._getOrReturnCtx(e, n), J(n, {
        code: z.invalid_type,
        expected: "integer",
        received: "float",
        message: i.message
      }), o.dirty()) : i.kind === "min" ? (i.inclusive ? e.data < i.value : e.data <= i.value) && (n = this._getOrReturnCtx(e, n), J(n, {
        code: z.too_small,
        minimum: i.value,
        type: "number",
        inclusive: i.inclusive,
        exact: !1,
        message: i.message
      }), o.dirty()) : i.kind === "max" ? (i.inclusive ? e.data > i.value : e.data >= i.value) && (n = this._getOrReturnCtx(e, n), J(n, {
        code: z.too_big,
        maximum: i.value,
        type: "number",
        inclusive: i.inclusive,
        exact: !1,
        message: i.message
      }), o.dirty()) : i.kind === "multipleOf" ? Gc(e.data, i.value) !== 0 && (n = this._getOrReturnCtx(e, n), J(n, {
        code: z.not_multiple_of,
        multipleOf: i.value,
        message: i.message
      }), o.dirty()) : i.kind === "finite" ? Number.isFinite(e.data) || (n = this._getOrReturnCtx(e, n), J(n, {
        code: z.not_finite,
        message: i.message
      }), o.dirty()) : qe.assertNever(i);
    return { status: o.value, value: e.data };
  }
  gte(e, r) {
    return this.setLimit("min", e, !0, se.toString(r));
  }
  gt(e, r) {
    return this.setLimit("min", e, !1, se.toString(r));
  }
  lte(e, r) {
    return this.setLimit("max", e, !0, se.toString(r));
  }
  lt(e, r) {
    return this.setLimit("max", e, !1, se.toString(r));
  }
  setLimit(e, r, n, o) {
    return new Cn({
      ...this._def,
      checks: [
        ...this._def.checks,
        {
          kind: e,
          value: r,
          inclusive: n,
          message: se.toString(o)
        }
      ]
    });
  }
  _addCheck(e) {
    return new Cn({
      ...this._def,
      checks: [...this._def.checks, e]
    });
  }
  int(e) {
    return this._addCheck({
      kind: "int",
      message: se.toString(e)
    });
  }
  positive(e) {
    return this._addCheck({
      kind: "min",
      value: 0,
      inclusive: !1,
      message: se.toString(e)
    });
  }
  negative(e) {
    return this._addCheck({
      kind: "max",
      value: 0,
      inclusive: !1,
      message: se.toString(e)
    });
  }
  nonpositive(e) {
    return this._addCheck({
      kind: "max",
      value: 0,
      inclusive: !0,
      message: se.toString(e)
    });
  }
  nonnegative(e) {
    return this._addCheck({
      kind: "min",
      value: 0,
      inclusive: !0,
      message: se.toString(e)
    });
  }
  multipleOf(e, r) {
    return this._addCheck({
      kind: "multipleOf",
      value: e,
      message: se.toString(r)
    });
  }
  finite(e) {
    return this._addCheck({
      kind: "finite",
      message: se.toString(e)
    });
  }
  safe(e) {
    return this._addCheck({
      kind: "min",
      inclusive: !0,
      value: Number.MIN_SAFE_INTEGER,
      message: se.toString(e)
    })._addCheck({
      kind: "max",
      inclusive: !0,
      value: Number.MAX_SAFE_INTEGER,
      message: se.toString(e)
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
Cn.create = (t) => new Cn({
  checks: [],
  typeName: Ae.ZodNumber,
  coerce: (t == null ? void 0 : t.coerce) || !1,
  ...De(t)
});
class zn extends He {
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
    if (this._getType(e) !== ee.bigint)
      return this._getInvalidInput(e);
    let n;
    const o = new Bt();
    for (const i of this._def.checks)
      i.kind === "min" ? (i.inclusive ? e.data < i.value : e.data <= i.value) && (n = this._getOrReturnCtx(e, n), J(n, {
        code: z.too_small,
        type: "bigint",
        minimum: i.value,
        inclusive: i.inclusive,
        message: i.message
      }), o.dirty()) : i.kind === "max" ? (i.inclusive ? e.data > i.value : e.data >= i.value) && (n = this._getOrReturnCtx(e, n), J(n, {
        code: z.too_big,
        type: "bigint",
        maximum: i.value,
        inclusive: i.inclusive,
        message: i.message
      }), o.dirty()) : i.kind === "multipleOf" ? e.data % i.value !== BigInt(0) && (n = this._getOrReturnCtx(e, n), J(n, {
        code: z.not_multiple_of,
        multipleOf: i.value,
        message: i.message
      }), o.dirty()) : qe.assertNever(i);
    return { status: o.value, value: e.data };
  }
  _getInvalidInput(e) {
    const r = this._getOrReturnCtx(e);
    return J(r, {
      code: z.invalid_type,
      expected: ee.bigint,
      received: r.parsedType
    }), Te;
  }
  gte(e, r) {
    return this.setLimit("min", e, !0, se.toString(r));
  }
  gt(e, r) {
    return this.setLimit("min", e, !1, se.toString(r));
  }
  lte(e, r) {
    return this.setLimit("max", e, !0, se.toString(r));
  }
  lt(e, r) {
    return this.setLimit("max", e, !1, se.toString(r));
  }
  setLimit(e, r, n, o) {
    return new zn({
      ...this._def,
      checks: [
        ...this._def.checks,
        {
          kind: e,
          value: r,
          inclusive: n,
          message: se.toString(o)
        }
      ]
    });
  }
  _addCheck(e) {
    return new zn({
      ...this._def,
      checks: [...this._def.checks, e]
    });
  }
  positive(e) {
    return this._addCheck({
      kind: "min",
      value: BigInt(0),
      inclusive: !1,
      message: se.toString(e)
    });
  }
  negative(e) {
    return this._addCheck({
      kind: "max",
      value: BigInt(0),
      inclusive: !1,
      message: se.toString(e)
    });
  }
  nonpositive(e) {
    return this._addCheck({
      kind: "max",
      value: BigInt(0),
      inclusive: !0,
      message: se.toString(e)
    });
  }
  nonnegative(e) {
    return this._addCheck({
      kind: "min",
      value: BigInt(0),
      inclusive: !0,
      message: se.toString(e)
    });
  }
  multipleOf(e, r) {
    return this._addCheck({
      kind: "multipleOf",
      value: e,
      message: se.toString(r)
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
zn.create = (t) => new zn({
  checks: [],
  typeName: Ae.ZodBigInt,
  coerce: (t == null ? void 0 : t.coerce) ?? !1,
  ...De(t)
});
class No extends He {
  _parse(e) {
    if (this._def.coerce && (e.data = !!e.data), this._getType(e) !== ee.boolean) {
      const n = this._getOrReturnCtx(e);
      return J(n, {
        code: z.invalid_type,
        expected: ee.boolean,
        received: n.parsedType
      }), Te;
    }
    return qt(e.data);
  }
}
No.create = (t) => new No({
  typeName: Ae.ZodBoolean,
  coerce: (t == null ? void 0 : t.coerce) || !1,
  ...De(t)
});
class ga extends He {
  _parse(e) {
    if (this._def.coerce && (e.data = new Date(e.data)), this._getType(e) !== ee.date) {
      const i = this._getOrReturnCtx(e);
      return J(i, {
        code: z.invalid_type,
        expected: ee.date,
        received: i.parsedType
      }), Te;
    }
    if (Number.isNaN(e.data.getTime())) {
      const i = this._getOrReturnCtx(e);
      return J(i, {
        code: z.invalid_date
      }), Te;
    }
    const n = new Bt();
    let o;
    for (const i of this._def.checks)
      i.kind === "min" ? e.data.getTime() < i.value && (o = this._getOrReturnCtx(e, o), J(o, {
        code: z.too_small,
        message: i.message,
        inclusive: !0,
        exact: !1,
        minimum: i.value,
        type: "date"
      }), n.dirty()) : i.kind === "max" ? e.data.getTime() > i.value && (o = this._getOrReturnCtx(e, o), J(o, {
        code: z.too_big,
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
    return new ga({
      ...this._def,
      checks: [...this._def.checks, e]
    });
  }
  min(e, r) {
    return this._addCheck({
      kind: "min",
      value: e.getTime(),
      message: se.toString(r)
    });
  }
  max(e, r) {
    return this._addCheck({
      kind: "max",
      value: e.getTime(),
      message: se.toString(r)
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
ga.create = (t) => new ga({
  checks: [],
  coerce: (t == null ? void 0 : t.coerce) || !1,
  typeName: Ae.ZodDate,
  ...De(t)
});
class ts extends He {
  _parse(e) {
    if (this._getType(e) !== ee.symbol) {
      const n = this._getOrReturnCtx(e);
      return J(n, {
        code: z.invalid_type,
        expected: ee.symbol,
        received: n.parsedType
      }), Te;
    }
    return qt(e.data);
  }
}
ts.create = (t) => new ts({
  typeName: Ae.ZodSymbol,
  ...De(t)
});
class Co extends He {
  _parse(e) {
    if (this._getType(e) !== ee.undefined) {
      const n = this._getOrReturnCtx(e);
      return J(n, {
        code: z.invalid_type,
        expected: ee.undefined,
        received: n.parsedType
      }), Te;
    }
    return qt(e.data);
  }
}
Co.create = (t) => new Co({
  typeName: Ae.ZodUndefined,
  ...De(t)
});
class _o extends He {
  _parse(e) {
    if (this._getType(e) !== ee.null) {
      const n = this._getOrReturnCtx(e);
      return J(n, {
        code: z.invalid_type,
        expected: ee.null,
        received: n.parsedType
      }), Te;
    }
    return qt(e.data);
  }
}
_o.create = (t) => new _o({
  typeName: Ae.ZodNull,
  ...De(t)
});
class rs extends He {
  constructor() {
    super(...arguments), this._any = !0;
  }
  _parse(e) {
    return qt(e.data);
  }
}
rs.create = (t) => new rs({
  typeName: Ae.ZodAny,
  ...De(t)
});
class ns extends He {
  constructor() {
    super(...arguments), this._unknown = !0;
  }
  _parse(e) {
    return qt(e.data);
  }
}
ns.create = (t) => new ns({
  typeName: Ae.ZodUnknown,
  ...De(t)
});
class Fr extends He {
  _parse(e) {
    const r = this._getOrReturnCtx(e);
    return J(r, {
      code: z.invalid_type,
      expected: ee.never,
      received: r.parsedType
    }), Te;
  }
}
Fr.create = (t) => new Fr({
  typeName: Ae.ZodNever,
  ...De(t)
});
class as extends He {
  _parse(e) {
    if (this._getType(e) !== ee.undefined) {
      const n = this._getOrReturnCtx(e);
      return J(n, {
        code: z.invalid_type,
        expected: ee.void,
        received: n.parsedType
      }), Te;
    }
    return qt(e.data);
  }
}
as.create = (t) => new as({
  typeName: Ae.ZodVoid,
  ...De(t)
});
class ur extends He {
  _parse(e) {
    const { ctx: r, status: n } = this._processInputParams(e), o = this._def;
    if (r.parsedType !== ee.array)
      return J(r, {
        code: z.invalid_type,
        expected: ee.array,
        received: r.parsedType
      }), Te;
    if (o.exactLength !== null) {
      const d = r.data.length > o.exactLength.value, l = r.data.length < o.exactLength.value;
      (d || l) && (J(r, {
        code: d ? z.too_big : z.too_small,
        minimum: l ? o.exactLength.value : void 0,
        maximum: d ? o.exactLength.value : void 0,
        type: "array",
        inclusive: !0,
        exact: !0,
        message: o.exactLength.message
      }), n.dirty());
    }
    if (o.minLength !== null && r.data.length < o.minLength.value && (J(r, {
      code: z.too_small,
      minimum: o.minLength.value,
      type: "array",
      inclusive: !0,
      exact: !1,
      message: o.minLength.message
    }), n.dirty()), o.maxLength !== null && r.data.length > o.maxLength.value && (J(r, {
      code: z.too_big,
      maximum: o.maxLength.value,
      type: "array",
      inclusive: !0,
      exact: !1,
      message: o.maxLength.message
    }), n.dirty()), r.common.async)
      return Promise.all([...r.data].map((d, l) => o.type._parseAsync(new fr(r, d, r.path, l)))).then((d) => Bt.mergeArray(n, d));
    const i = [...r.data].map((d, l) => o.type._parseSync(new fr(r, d, r.path, l)));
    return Bt.mergeArray(n, i);
  }
  get element() {
    return this._def.type;
  }
  min(e, r) {
    return new ur({
      ...this._def,
      minLength: { value: e, message: se.toString(r) }
    });
  }
  max(e, r) {
    return new ur({
      ...this._def,
      maxLength: { value: e, message: se.toString(r) }
    });
  }
  length(e, r) {
    return new ur({
      ...this._def,
      exactLength: { value: e, message: se.toString(r) }
    });
  }
  nonempty(e) {
    return this.min(1, e);
  }
}
ur.create = (t, e) => new ur({
  type: t,
  minLength: null,
  maxLength: null,
  exactLength: null,
  typeName: Ae.ZodArray,
  ...De(e)
});
function vn(t) {
  if (t instanceof vt) {
    const e = {};
    for (const r in t.shape) {
      const n = t.shape[r];
      e[r] = kr.create(vn(n));
    }
    return new vt({
      ...t._def,
      shape: () => e
    });
  } else return t instanceof ur ? new ur({
    ...t._def,
    type: vn(t.element)
  }) : t instanceof kr ? kr.create(vn(t.unwrap())) : t instanceof on ? on.create(vn(t.unwrap())) : t instanceof nn ? nn.create(t.items.map((e) => vn(e))) : t;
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
    if (this._getType(e) !== ee.object) {
      const u = this._getOrReturnCtx(e);
      return J(u, {
        code: z.invalid_type,
        expected: ee.object,
        received: u.parsedType
      }), Te;
    }
    const { status: n, ctx: o } = this._processInputParams(e), { shape: i, keys: d } = this._getCached(), l = [];
    if (!(this._def.catchall instanceof Fr && this._def.unknownKeys === "strip"))
      for (const u in o.data)
        d.includes(u) || l.push(u);
    const f = [];
    for (const u of d) {
      const h = i[u], b = o.data[u];
      f.push({
        key: { status: "valid", value: u },
        value: h._parse(new fr(o, b, o.path, u)),
        alwaysSet: u in o.data
      });
    }
    if (this._def.catchall instanceof Fr) {
      const u = this._def.unknownKeys;
      if (u === "passthrough")
        for (const h of l)
          f.push({
            key: { status: "valid", value: h },
            value: { status: "valid", value: o.data[h] }
          });
      else if (u === "strict")
        l.length > 0 && (J(o, {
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
            new fr(o, b, o.path, h)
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
    }).then((u) => Bt.mergeObjectSync(n, u)) : Bt.mergeObjectSync(n, f);
  }
  get shape() {
    return this._def.shape();
  }
  strict(e) {
    return se.errToObj, new vt({
      ...this._def,
      unknownKeys: "strict",
      ...e !== void 0 ? {
        errorMap: (r, n) => {
          var i, d;
          const o = ((d = (i = this._def).errorMap) == null ? void 0 : d.call(i, r, n).message) ?? n.defaultError;
          return r.code === "unrecognized_keys" ? {
            message: se.errToObj(e).message ?? o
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
      typeName: Ae.ZodObject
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
    return vn(this);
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
        for (; i instanceof kr; )
          i = i._def.innerType;
        r[n] = i;
      }
    return new vt({
      ...this._def,
      shape: () => r
    });
  }
  keyof() {
    return hd(qe.objectKeys(this.shape));
  }
}
vt.create = (t, e) => new vt({
  shape: () => t,
  unknownKeys: "strip",
  catchall: Fr.create(),
  typeName: Ae.ZodObject,
  ...De(e)
});
vt.strictCreate = (t, e) => new vt({
  shape: () => t,
  unknownKeys: "strict",
  catchall: Fr.create(),
  typeName: Ae.ZodObject,
  ...De(e)
});
vt.lazycreate = (t, e) => new vt({
  shape: t,
  unknownKeys: "strip",
  catchall: Fr.create(),
  typeName: Ae.ZodObject,
  ...De(e)
});
class xa extends He {
  _parse(e) {
    const { ctx: r } = this._processInputParams(e), n = this._def.options;
    function o(i) {
      for (const l of i)
        if (l.result.status === "valid")
          return l.result;
      for (const l of i)
        if (l.result.status === "dirty")
          return r.common.issues.push(...l.ctx.common.issues), l.result;
      const d = i.map((l) => new Sr(l.ctx.common.issues));
      return J(r, {
        code: z.invalid_union,
        unionErrors: d
      }), Te;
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
      const l = d.map((f) => new Sr(f));
      return J(r, {
        code: z.invalid_union,
        unionErrors: l
      }), Te;
    }
  }
  get options() {
    return this._def.options;
  }
}
xa.create = (t, e) => new xa({
  options: t,
  typeName: Ae.ZodUnion,
  ...De(e)
});
const xr = (t) => t instanceof ka ? xr(t.schema) : t instanceof Ur ? xr(t.innerType()) : t instanceof Na ? [t.value] : t instanceof an ? t.options : t instanceof Eo ? qe.objectValues(t.enum) : t instanceof _a ? xr(t._def.innerType) : t instanceof Co ? [void 0] : t instanceof _o ? [null] : t instanceof kr ? [void 0, ...xr(t.unwrap())] : t instanceof on ? [null, ...xr(t.unwrap())] : t instanceof vd || t instanceof Ea ? xr(t.unwrap()) : t instanceof Sa ? xr(t._def.innerType) : [];
class ti extends He {
  _parse(e) {
    const { ctx: r } = this._processInputParams(e);
    if (r.parsedType !== ee.object)
      return J(r, {
        code: z.invalid_type,
        expected: ee.object,
        received: r.parsedType
      }), Te;
    const n = this.discriminator, o = r.data[n], i = this.optionsMap.get(o);
    return i ? r.common.async ? i._parseAsync({
      data: r.data,
      path: r.path,
      parent: r
    }) : i._parseSync({
      data: r.data,
      path: r.path,
      parent: r
    }) : (J(r, {
      code: z.invalid_union_discriminator,
      options: Array.from(this.optionsMap.keys()),
      path: [n]
    }), Te);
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
      const d = xr(i.shape[e]);
      if (!d.length)
        throw new Error(`A discriminator value for key \`${e}\` could not be extracted from all schema options`);
      for (const l of d) {
        if (o.has(l))
          throw new Error(`Discriminator property ${String(e)} has duplicate value ${String(l)}`);
        o.set(l, i);
      }
    }
    return new ti({
      typeName: Ae.ZodDiscriminatedUnion,
      discriminator: e,
      options: r,
      optionsMap: o,
      ...De(n)
    });
  }
}
function So(t, e) {
  const r = Dr(t), n = Dr(e);
  if (t === e)
    return { valid: !0, data: t };
  if (r === ee.object && n === ee.object) {
    const o = qe.objectKeys(e), i = qe.objectKeys(t).filter((l) => o.indexOf(l) !== -1), d = { ...t, ...e };
    for (const l of i) {
      const f = So(t[l], e[l]);
      if (!f.valid)
        return { valid: !1 };
      d[l] = f.data;
    }
    return { valid: !0, data: d };
  } else if (r === ee.array && n === ee.array) {
    if (t.length !== e.length)
      return { valid: !1 };
    const o = [];
    for (let i = 0; i < t.length; i++) {
      const d = t[i], l = e[i], f = So(d, l);
      if (!f.valid)
        return { valid: !1 };
      o.push(f.data);
    }
    return { valid: !0, data: o };
  } else return r === ee.date && n === ee.date && +t == +e ? { valid: !0, data: t } : { valid: !1 };
}
class ya extends He {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e), o = (i, d) => {
      if (Ji(i) || Ji(d))
        return Te;
      const l = So(i.value, d.value);
      return l.valid ? ((Qi(i) || Qi(d)) && r.dirty(), { status: r.value, value: l.data }) : (J(n, {
        code: z.invalid_intersection_types
      }), Te);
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
ya.create = (t, e, r) => new ya({
  left: t,
  right: e,
  typeName: Ae.ZodIntersection,
  ...De(r)
});
class nn extends He {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== ee.array)
      return J(n, {
        code: z.invalid_type,
        expected: ee.array,
        received: n.parsedType
      }), Te;
    if (n.data.length < this._def.items.length)
      return J(n, {
        code: z.too_small,
        minimum: this._def.items.length,
        inclusive: !0,
        exact: !1,
        type: "array"
      }), Te;
    !this._def.rest && n.data.length > this._def.items.length && (J(n, {
      code: z.too_big,
      maximum: this._def.items.length,
      inclusive: !0,
      exact: !1,
      type: "array"
    }), r.dirty());
    const i = [...n.data].map((d, l) => {
      const f = this._def.items[l] || this._def.rest;
      return f ? f._parse(new fr(n, d, n.path, l)) : null;
    }).filter((d) => !!d);
    return n.common.async ? Promise.all(i).then((d) => Bt.mergeArray(r, d)) : Bt.mergeArray(r, i);
  }
  get items() {
    return this._def.items;
  }
  rest(e) {
    return new nn({
      ...this._def,
      rest: e
    });
  }
}
nn.create = (t, e) => {
  if (!Array.isArray(t))
    throw new Error("You must pass an array of schemas to z.tuple([ ... ])");
  return new nn({
    items: t,
    typeName: Ae.ZodTuple,
    rest: null,
    ...De(e)
  });
};
class wa extends He {
  get keySchema() {
    return this._def.keyType;
  }
  get valueSchema() {
    return this._def.valueType;
  }
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== ee.object)
      return J(n, {
        code: z.invalid_type,
        expected: ee.object,
        received: n.parsedType
      }), Te;
    const o = [], i = this._def.keyType, d = this._def.valueType;
    for (const l in n.data)
      o.push({
        key: i._parse(new fr(n, l, n.path, l)),
        value: d._parse(new fr(n, n.data[l], n.path, l)),
        alwaysSet: l in n.data
      });
    return n.common.async ? Bt.mergeObjectAsync(r, o) : Bt.mergeObjectSync(r, o);
  }
  get element() {
    return this._def.valueType;
  }
  static create(e, r, n) {
    return r instanceof He ? new wa({
      keyType: e,
      valueType: r,
      typeName: Ae.ZodRecord,
      ...De(n)
    }) : new wa({
      keyType: wr.create(),
      valueType: e,
      typeName: Ae.ZodRecord,
      ...De(r)
    });
  }
}
class os extends He {
  get keySchema() {
    return this._def.keyType;
  }
  get valueSchema() {
    return this._def.valueType;
  }
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== ee.map)
      return J(n, {
        code: z.invalid_type,
        expected: ee.map,
        received: n.parsedType
      }), Te;
    const o = this._def.keyType, i = this._def.valueType, d = [...n.data.entries()].map(([l, f], u) => ({
      key: o._parse(new fr(n, l, n.path, [u, "key"])),
      value: i._parse(new fr(n, f, n.path, [u, "value"]))
    }));
    if (n.common.async) {
      const l = /* @__PURE__ */ new Map();
      return Promise.resolve().then(async () => {
        for (const f of d) {
          const u = await f.key, h = await f.value;
          if (u.status === "aborted" || h.status === "aborted")
            return Te;
          (u.status === "dirty" || h.status === "dirty") && r.dirty(), l.set(u.value, h.value);
        }
        return { status: r.value, value: l };
      });
    } else {
      const l = /* @__PURE__ */ new Map();
      for (const f of d) {
        const u = f.key, h = f.value;
        if (u.status === "aborted" || h.status === "aborted")
          return Te;
        (u.status === "dirty" || h.status === "dirty") && r.dirty(), l.set(u.value, h.value);
      }
      return { status: r.value, value: l };
    }
  }
}
os.create = (t, e, r) => new os({
  valueType: e,
  keyType: t,
  typeName: Ae.ZodMap,
  ...De(r)
});
class Fn extends He {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.parsedType !== ee.set)
      return J(n, {
        code: z.invalid_type,
        expected: ee.set,
        received: n.parsedType
      }), Te;
    const o = this._def;
    o.minSize !== null && n.data.size < o.minSize.value && (J(n, {
      code: z.too_small,
      minimum: o.minSize.value,
      type: "set",
      inclusive: !0,
      exact: !1,
      message: o.minSize.message
    }), r.dirty()), o.maxSize !== null && n.data.size > o.maxSize.value && (J(n, {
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
          return Te;
        h.status === "dirty" && r.dirty(), u.add(h.value);
      }
      return { status: r.value, value: u };
    }
    const l = [...n.data.values()].map((f, u) => i._parse(new fr(n, f, n.path, u)));
    return n.common.async ? Promise.all(l).then((f) => d(f)) : d(l);
  }
  min(e, r) {
    return new Fn({
      ...this._def,
      minSize: { value: e, message: se.toString(r) }
    });
  }
  max(e, r) {
    return new Fn({
      ...this._def,
      maxSize: { value: e, message: se.toString(r) }
    });
  }
  size(e, r) {
    return this.min(e, r).max(e, r);
  }
  nonempty(e) {
    return this.min(1, e);
  }
}
Fn.create = (t, e) => new Fn({
  valueType: t,
  minSize: null,
  maxSize: null,
  typeName: Ae.ZodSet,
  ...De(e)
});
class ka extends He {
  get schema() {
    return this._def.getter();
  }
  _parse(e) {
    const { ctx: r } = this._processInputParams(e);
    return this._def.getter()._parse({ data: r.data, path: r.path, parent: r });
  }
}
ka.create = (t, e) => new ka({
  getter: t,
  typeName: Ae.ZodLazy,
  ...De(e)
});
class Na extends He {
  _parse(e) {
    if (e.data !== this._def.value) {
      const r = this._getOrReturnCtx(e);
      return J(r, {
        received: r.data,
        code: z.invalid_literal,
        expected: this._def.value
      }), Te;
    }
    return { status: "valid", value: e.data };
  }
  get value() {
    return this._def.value;
  }
}
Na.create = (t, e) => new Na({
  value: t,
  typeName: Ae.ZodLiteral,
  ...De(e)
});
function hd(t, e) {
  return new an({
    values: t,
    typeName: Ae.ZodEnum,
    ...De(e)
  });
}
class an extends He {
  _parse(e) {
    if (typeof e.data != "string") {
      const r = this._getOrReturnCtx(e), n = this._def.values;
      return J(r, {
        expected: qe.joinValues(n),
        received: r.parsedType,
        code: z.invalid_type
      }), Te;
    }
    if (this._cache || (this._cache = new Set(this._def.values)), !this._cache.has(e.data)) {
      const r = this._getOrReturnCtx(e), n = this._def.values;
      return J(r, {
        received: r.data,
        code: z.invalid_enum_value,
        options: n
      }), Te;
    }
    return qt(e.data);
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
    return an.create(e, {
      ...this._def,
      ...r
    });
  }
  exclude(e, r = this._def) {
    return an.create(this.options.filter((n) => !e.includes(n)), {
      ...this._def,
      ...r
    });
  }
}
an.create = hd;
class Eo extends He {
  _parse(e) {
    const r = qe.getValidEnumValues(this._def.values), n = this._getOrReturnCtx(e);
    if (n.parsedType !== ee.string && n.parsedType !== ee.number) {
      const o = qe.objectValues(r);
      return J(n, {
        expected: qe.joinValues(o),
        received: n.parsedType,
        code: z.invalid_type
      }), Te;
    }
    if (this._cache || (this._cache = new Set(qe.getValidEnumValues(this._def.values))), !this._cache.has(e.data)) {
      const o = qe.objectValues(r);
      return J(n, {
        received: n.data,
        code: z.invalid_enum_value,
        options: o
      }), Te;
    }
    return qt(e.data);
  }
  get enum() {
    return this._def.values;
  }
}
Eo.create = (t, e) => new Eo({
  values: t,
  typeName: Ae.ZodNativeEnum,
  ...De(e)
});
class Ca extends He {
  unwrap() {
    return this._def.type;
  }
  _parse(e) {
    const { ctx: r } = this._processInputParams(e);
    if (r.parsedType !== ee.promise && r.common.async === !1)
      return J(r, {
        code: z.invalid_type,
        expected: ee.promise,
        received: r.parsedType
      }), Te;
    const n = r.parsedType === ee.promise ? r.data : Promise.resolve(r.data);
    return qt(n.then((o) => this._def.type.parseAsync(o, {
      path: r.path,
      errorMap: r.common.contextualErrorMap
    })));
  }
}
Ca.create = (t, e) => new Ca({
  type: t,
  typeName: Ae.ZodPromise,
  ...De(e)
});
class Ur extends He {
  innerType() {
    return this._def.schema;
  }
  sourceType() {
    return this._def.schema._def.typeName === Ae.ZodEffects ? this._def.schema.sourceType() : this._def.schema;
  }
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e), o = this._def.effect || null, i = {
      addIssue: (d) => {
        J(n, d), d.fatal ? r.abort() : r.dirty();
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
            return Te;
          const f = await this._def.schema._parseAsync({
            data: l,
            path: n.path,
            parent: n
          });
          return f.status === "aborted" ? Te : f.status === "dirty" || r.value === "dirty" ? jn(f.value) : f;
        });
      {
        if (r.value === "aborted")
          return Te;
        const l = this._def.schema._parseSync({
          data: d,
          path: n.path,
          parent: n
        });
        return l.status === "aborted" ? Te : l.status === "dirty" || r.value === "dirty" ? jn(l.value) : l;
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
        return l.status === "aborted" ? Te : (l.status === "dirty" && r.dirty(), d(l.value), { status: r.value, value: l.value });
      } else
        return this._def.schema._parseAsync({ data: n.data, path: n.path, parent: n }).then((l) => l.status === "aborted" ? Te : (l.status === "dirty" && r.dirty(), d(l.value).then(() => ({ status: r.value, value: l.value }))));
    }
    if (o.type === "transform")
      if (n.common.async === !1) {
        const d = this._def.schema._parseSync({
          data: n.data,
          path: n.path,
          parent: n
        });
        if (!Nn(d))
          return Te;
        const l = o.transform(d.value, i);
        if (l instanceof Promise)
          throw new Error("Asynchronous transform encountered during synchronous parse operation. Use .parseAsync instead.");
        return { status: r.value, value: l };
      } else
        return this._def.schema._parseAsync({ data: n.data, path: n.path, parent: n }).then((d) => Nn(d) ? Promise.resolve(o.transform(d.value, i)).then((l) => ({
          status: r.value,
          value: l
        })) : Te);
    qe.assertNever(o);
  }
}
Ur.create = (t, e, r) => new Ur({
  schema: t,
  typeName: Ae.ZodEffects,
  effect: e,
  ...De(r)
});
Ur.createWithPreprocess = (t, e, r) => new Ur({
  schema: e,
  effect: { type: "preprocess", transform: t },
  typeName: Ae.ZodEffects,
  ...De(r)
});
class kr extends He {
  _parse(e) {
    return this._getType(e) === ee.undefined ? qt(void 0) : this._def.innerType._parse(e);
  }
  unwrap() {
    return this._def.innerType;
  }
}
kr.create = (t, e) => new kr({
  innerType: t,
  typeName: Ae.ZodOptional,
  ...De(e)
});
class on extends He {
  _parse(e) {
    return this._getType(e) === ee.null ? qt(null) : this._def.innerType._parse(e);
  }
  unwrap() {
    return this._def.innerType;
  }
}
on.create = (t, e) => new on({
  innerType: t,
  typeName: Ae.ZodNullable,
  ...De(e)
});
class _a extends He {
  _parse(e) {
    const { ctx: r } = this._processInputParams(e);
    let n = r.data;
    return r.parsedType === ee.undefined && (n = this._def.defaultValue()), this._def.innerType._parse({
      data: n,
      path: r.path,
      parent: r
    });
  }
  removeDefault() {
    return this._def.innerType;
  }
}
_a.create = (t, e) => new _a({
  innerType: t,
  typeName: Ae.ZodDefault,
  defaultValue: typeof e.default == "function" ? e.default : () => e.default,
  ...De(e)
});
class Sa extends He {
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
    return ba(o) ? o.then((i) => ({
      status: "valid",
      value: i.status === "valid" ? i.value : this._def.catchValue({
        get error() {
          return new Sr(n.common.issues);
        },
        input: n.data
      })
    })) : {
      status: "valid",
      value: o.status === "valid" ? o.value : this._def.catchValue({
        get error() {
          return new Sr(n.common.issues);
        },
        input: n.data
      })
    };
  }
  removeCatch() {
    return this._def.innerType;
  }
}
Sa.create = (t, e) => new Sa({
  innerType: t,
  typeName: Ae.ZodCatch,
  catchValue: typeof e.catch == "function" ? e.catch : () => e.catch,
  ...De(e)
});
class is extends He {
  _parse(e) {
    if (this._getType(e) !== ee.nan) {
      const n = this._getOrReturnCtx(e);
      return J(n, {
        code: z.invalid_type,
        expected: ee.nan,
        received: n.parsedType
      }), Te;
    }
    return { status: "valid", value: e.data };
  }
}
is.create = (t) => new is({
  typeName: Ae.ZodNaN,
  ...De(t)
});
class vd extends He {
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
class ri extends He {
  _parse(e) {
    const { status: r, ctx: n } = this._processInputParams(e);
    if (n.common.async)
      return (async () => {
        const i = await this._def.in._parseAsync({
          data: n.data,
          path: n.path,
          parent: n
        });
        return i.status === "aborted" ? Te : i.status === "dirty" ? (r.dirty(), jn(i.value)) : this._def.out._parseAsync({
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
      return o.status === "aborted" ? Te : o.status === "dirty" ? (r.dirty(), {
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
    return new ri({
      in: e,
      out: r,
      typeName: Ae.ZodPipeline
    });
  }
}
class Ea extends He {
  _parse(e) {
    const r = this._def.innerType._parse(e), n = (o) => (Nn(o) && (o.value = Object.freeze(o.value)), o);
    return ba(r) ? r.then((o) => n(o)) : n(r);
  }
  unwrap() {
    return this._def.innerType;
  }
}
Ea.create = (t, e) => new Ea({
  innerType: t,
  typeName: Ae.ZodReadonly,
  ...De(e)
});
var Ae;
(function(t) {
  t.ZodString = "ZodString", t.ZodNumber = "ZodNumber", t.ZodNaN = "ZodNaN", t.ZodBigInt = "ZodBigInt", t.ZodBoolean = "ZodBoolean", t.ZodDate = "ZodDate", t.ZodSymbol = "ZodSymbol", t.ZodUndefined = "ZodUndefined", t.ZodNull = "ZodNull", t.ZodAny = "ZodAny", t.ZodUnknown = "ZodUnknown", t.ZodNever = "ZodNever", t.ZodVoid = "ZodVoid", t.ZodArray = "ZodArray", t.ZodObject = "ZodObject", t.ZodUnion = "ZodUnion", t.ZodDiscriminatedUnion = "ZodDiscriminatedUnion", t.ZodIntersection = "ZodIntersection", t.ZodTuple = "ZodTuple", t.ZodRecord = "ZodRecord", t.ZodMap = "ZodMap", t.ZodSet = "ZodSet", t.ZodFunction = "ZodFunction", t.ZodLazy = "ZodLazy", t.ZodLiteral = "ZodLiteral", t.ZodEnum = "ZodEnum", t.ZodEffects = "ZodEffects", t.ZodNativeEnum = "ZodNativeEnum", t.ZodOptional = "ZodOptional", t.ZodNullable = "ZodNullable", t.ZodDefault = "ZodDefault", t.ZodCatch = "ZodCatch", t.ZodPromise = "ZodPromise", t.ZodBranded = "ZodBranded", t.ZodPipeline = "ZodPipeline", t.ZodReadonly = "ZodReadonly";
})(Ae || (Ae = {}));
const c = wr.create, lt = Cn.create, Ie = No.create;
Fr.create;
const me = ur.create, H = vt.create;
xa.create;
const bd = ti.create;
ya.create;
nn.create;
const Xc = wa.create, On = ka.create, mt = Na.create, ge = an.create;
Ca.create;
kr.create;
on.create;
const Yc = Ur.createWithPreprocess, Kc = 7e5, Lr = c().trim().regex(/^#[0-9a-fA-F]{3,8}$/, "颜色值必须为合法十六进制色码（如 #1a73e8）"), Ma = c().trim().max(Kc, "图片体积过大，请上传不超过 512KB 的 PNG/JPG/WebP 图片").refine((t) => {
  if (!t) return !0;
  const e = t.toLowerCase();
  return e.startsWith("javascript:") || e.startsWith("vbscript:") || e.startsWith("data:text/") || e.startsWith("data:image/svg") ? !1 : t.startsWith("/") && !t.startsWith("//") && !t.includes("..") ? /^\/[a-zA-Z0-9._/-]+$/.test(t) : e.startsWith("https://") || e.startsWith("http://") ? !0 : /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(t);
}, "仅支持站内路径、HTTP(S) 图片或 <=512KB 的 PNG/JPEG/WebP Base64 图片"), Ba = c().trim().max(500).refine((t) => {
  if (!t) return !0;
  const e = t.toLowerCase();
  return e.startsWith("https://") || e.startsWith("http://") || e.startsWith("mailto:");
}, "链接仅支持 https://、http:// 或 mailto:，禁止 javascript: 等不安全协议"), gd = ge([
  "radar_dark",
  "official_letter",
  "business_rfq"
]), Jc = H({
  id: c().min(1).max(60),
  type: mt("headline"),
  visible: Ie().default(!0),
  text: c().trim().min(1).max(200),
  subtitle: c().trim().max(240).optional()
}), Qc = H({
  id: c().min(1).max(60),
  type: mt("callout"),
  visible: Ie().default(!0),
  label: c().trim().max(60).optional(),
  text: c().trim().min(1).max(600),
  tone: ge(["info", "accent", "warn"]).default("accent")
}), eu = H({
  id: c().min(1).max(60),
  type: mt("kv_table"),
  visible: Ie().default(!0),
  title: c().trim().max(120).optional(),
  rows: me(
    H({
      key: c().trim().min(1).max(80),
      value: c().trim().min(1).max(400)
    })
  ).min(1).max(16)
}), tu = H({
  id: c().min(1).max(60),
  type: mt("paragraph"),
  visible: Ie().default(!0),
  text: c().trim().min(1).max(2e3)
}), ru = H({
  id: c().min(1).max(60),
  type: mt("numbered_section"),
  visible: Ie().default(!0),
  title: c().trim().min(1).max(120),
  items: me(c().trim().min(1).max(400)).min(1).max(12)
}), nu = H({
  id: c().min(1).max(60),
  type: mt("cta_button"),
  visible: Ie().default(!0),
  label: c().trim().min(1).max(60),
  url: Ba
}), au = H({
  id: c().min(1).max(60),
  type: mt("bot_card_footer"),
  visible: Ie().default(!0),
  botName: c().trim().max(80).optional(),
  botRole: c().trim().max(100).optional(),
  mailbox: c().trim().max(160).optional(),
  verifyPhone: c().trim().max(60).optional(),
  disclaimer: c().trim().max(300).optional()
}), ou = bd("type", [
  Jc,
  Qc,
  eu,
  tu,
  ru,
  nu,
  au
]), Gn = H({
  preset: gd,
  themeMode: ge(["light", "dark"]).default("light"),
  primaryColor: Lr,
  accentColor: Lr,
  accentBarColors: me(Lr).max(6).optional(),
  brandTitle: c().trim().min(1).max(80),
  brandSubtitle: c().trim().max(120).optional(),
  logoUrl: Ma.optional(),
  blocks: me(ou).min(1).max(20)
}).strict();
function Vt(t) {
  return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function ut(t, e) {
  return t;
}
function wt(t, e) {
  return Vt(ut(t)).replace(/\r?\n/g, "<br />");
}
function iu(t) {
  if (!t || !t.trim()) return null;
  const e = t.trim(), r = e.toLowerCase();
  if (!(r.startsWith("https://") || r.startsWith("http://") || /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(e))) return null;
  const o = Ma.safeParse(e);
  return o.success ? Vt(o.data) : null;
}
function su(t) {
  const e = t.replace(/^[\s【\[「『(（]+/, "").trim();
  return Array.from(e)[0] || "企";
}
function du(t) {
  if (!t || !t.trim()) return null;
  const e = Ba.safeParse(t.trim());
  return !e.success || !e.data ? null : Vt(e.data);
}
function xd(t, e) {
  const r = Gn.parse(t), n = r.themeMode === "dark", o = n ? "#0b1220" : "#f1f5f9", i = n ? "#111827" : "#ffffff", d = n ? "#1f2937" : "#e2e8f0", l = n ? "#f8fafc" : "#0f172a", f = n ? "#cbd5e1" : "#475569", u = n ? "#1e293b" : "#f8fafc", h = r.preset === "radar_dark" ? "#0f172a" : r.preset === "business_rfq" ? r.primaryColor : n ? "#0f172a" : "#ffffff", b = r.preset === "official_letter" && !n ? "#0f172a" : "#ffffff", m = r.preset === "official_letter" && !n ? "#64748b" : "#cbd5e1", C = iu(r.logoUrl), p = ut(r.brandTitle), v = su(p), S = r.preset === "official_letter" && !n ? r.primaryColor : r.accentColor, E = r.preset === "official_letter" && !n ? r.primaryColor : "rgba(255,255,255,0.22)", P = r.accentBarColors && r.accentBarColors.length > 0 ? r.accentBarColors : [r.primaryColor, r.accentColor], M = Math.floor(100 / P.length), j = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;"><tr>${P.map(
    (T) => `<td width="${M}%" height="4" style="height:4px;line-height:4px;font-size:0;background-color:${Vt(T)};">&nbsp;</td>`
  ).join("")}</tr></table>`, _ = r.blocks.filter((T) => T.visible).map((T) => {
    switch (T.type) {
      case "headline":
        return `<div style="margin:0 0 16px 0;">
            <h1 style="margin:0;font-size:20px;line-height:1.35;font-weight:700;color:${l};">${wt(T.text)}</h1>
            ${T.subtitle ? `<p style="margin:6px 0 0 0;font-size:13px;line-height:1.5;color:${f};">${wt(T.subtitle)}</p>` : ""}
          </div>`;
      case "callout": {
        const R = T.tone === "warn" ? "#f59e0b" : T.tone === "info" ? r.primaryColor : r.accentColor, D = T.tone === "warn" ? n ? "#2a1f0b" : "#fffbeb" : n ? "#172033" : "#f0f7ff";
        return `<div style="margin:0 0 16px 0;padding:12px 14px;border-left:4px solid ${Vt(R)};background-color:${D};border-radius:8px;">
            ${T.label ? `<div style="font-size:11px;font-weight:700;letter-spacing:0.04em;color:${Vt(R)};margin-bottom:4px;">${wt(T.label)}</div>` : ""}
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
        const R = du(ut(T.url));
        return R ? `<div style="margin:18px 0;">
            <a href="${R}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:10px 20px;border-radius:8px;background-color:${Vt(r.primaryColor)};color:#ffffff;font-size:13px;font-weight:700;text-decoration:none;">${wt(T.label)}</a>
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
  <title>${Vt(ut(r.brandTitle))}</title>
</head>
<body style="margin:0;padding:20px 12px;background-color:${o};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:640px;border-collapse:collapse;background-color:${i};border:1px solid ${d};border-radius:14px;overflow:hidden;">
          <tr>
            <td style="padding:18px 24px;background-color:${Vt(h)};">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">
                <tr>
                  ${C ? `<td width="44" style="vertical-align:middle;padding-right:12px;"><img src="${C}" alt="" width="36" height="36" style="display:block;width:36px;height:36px;border-radius:8px;object-fit:contain;" /></td>` : `<td width="44" style="vertical-align:middle;padding-right:12px;"><div style="width:36px;height:36px;border-radius:9px;background-color:${Vt(S)};border:1px solid ${Vt(E)};color:#ffffff;font-size:16px;font-weight:800;line-height:34px;text-align:center;box-sizing:border-box;">${Vt(v)}</div></td>`}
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
function $n(t, e) {
  const r = Gn.parse(t), n = [];
  n.push(`【${ut(r.brandTitle)}】${r.brandSubtitle ? ` · ${ut(r.brandSubtitle)}` : ""}`), n.push("");
  for (const o of r.blocks)
    if (o.visible)
      switch (o.type) {
        case "headline":
          n.push(ut(o.text)), o.subtitle && n.push(ut(o.subtitle)), n.push("");
          break;
        case "callout":
          n.push(
            `${o.label ? `[${ut(o.label)}] ` : ""}${ut(o.text)}`
          ), n.push("");
          break;
        case "kv_table":
          o.title && n.push(`■ ${ut(o.title)}`);
          for (const i of o.rows)
            n.push(`- ${ut(i.key)}：${ut(i.value)}`);
          n.push("");
          break;
        case "paragraph":
          n.push(ut(o.text)), n.push("");
          break;
        case "numbered_section":
          n.push(`■ ${ut(o.title)}`), o.items.forEach((i, d) => {
            n.push(`${d + 1}. ${ut(i)}`);
          }), n.push("");
          break;
        case "cta_button":
          n.push(`${ut(o.label)}：${ut(o.url)}`), n.push("");
          break;
        case "bot_card_footer":
          n.push("--"), n.push(
            `${ut(o.botName || r.brandTitle)}${o.botRole ? ` | ${ut(o.botRole)}` : ""}`
          ), o.mailbox && n.push(`独立邮箱：${ut(o.mailbox)}`), o.verifyPhone && n.push(`独立核验总机：${ut(o.verifyPhone)}`), n.push(
            ut(
              o.disclaimer || "企业自述，未经第三方机构核验。"
            )
          );
          break;
      }
  return n.join(`
`).trim();
}
function lu(t = "TorchLink 炬联 · 业务雷达") {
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
function cu(t = "TorchLink 炬联 · 官方通知") {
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
function uu(t = "焱盛科技有限公司") {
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
function ra(t, e) {
  switch (t) {
    case "radar_dark":
      return lu(e);
    case "official_letter":
      return cu(e);
    case "business_rfq":
      return uu(e);
  }
}
const fu = ge([
  "minimal_white",
  "tech_dark",
  "brand_gradient",
  "classic_split"
]), mu = ge([
  "name",
  "title",
  "org",
  "mailbox",
  "phone",
  "website",
  "boundary",
  "badge",
  "custom"
]), pu = H({
  id: c().min(1).max(60),
  kind: mu,
  text: c().trim().max(240),
  x: lt().min(0).max(900),
  y: lt().min(0).max(540),
  fontSize: lt().min(10).max(64),
  fontWeight: ge(["normal", "medium", "semibold", "bold"]),
  color: Lr,
  align: ge(["left", "center", "right"]).default("left"),
  visible: Ie().default(!0)
}), Xn = H({
  width: mt(900).default(900),
  height: mt(540).default(540),
  preset: fu,
  backgroundColor: Lr,
  backgroundGradientEnd: Lr.optional(),
  accentColor: Lr,
  accentBarColor: Lr.optional(),
  logoUrl: Ma.optional(),
  logoX: lt().min(0).max(840).default(56),
  logoY: lt().min(0).max(480).default(44),
  logoSize: lt().min(28).max(120).default(56),
  showQrCode: Ie().default(!0),
  qrTargetUrl: Ba.optional(),
  complianceFootnote: c().trim().min(4).max(160),
  elements: me(pu).min(1).max(16)
}).strict();
function ca(t, e) {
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
const yd = "请求被网关拦截或暂无此操作权限，请稍后重试或联系管理员", hu = /* @__PURE__ */ new Set([
  "tenant_not_found",
  "cross_tenant_collision",
  "principal_disabled",
  "principal_identity_conflict",
  "workspace_forbidden",
  "session_revoked"
]);
class Mt extends Error {
  constructor(r, n, o, i) {
    super(n);
    jr(this, "code");
    jr(this, "status");
    jr(this, "details");
    this.name = "TorchLinkHttpError", this.code = r, this.status = o, this.details = i;
  }
}
function wd(t) {
  if (t instanceof Mt && !(!t.details || typeof t.details != "object" || Array.isArray(t.details)))
    return t.details;
}
function vu(t) {
  if (!(t instanceof Mt) || t.code !== "403_FORBIDDEN")
    return !1;
  const e = wd(t);
  return e ? !!(e.isHtmlResponse || e.isGatewayBlock || e.isStructuredJson === !1) : !1;
}
function ua(t, e) {
  var i;
  if (!(t instanceof Mt) || t.code !== "403_FORBIDDEN")
    return !1;
  const r = wd(t), n = (i = r == null ? void 0 : r.method) == null ? void 0 : i.toUpperCase(), o = r == null ? void 0 : r.path;
  return e.source === "session" && !e.sessionLoaded ? !(n && n !== "GET") : n && n !== "GET" || !r || r.isStructuredJson !== !0 || r.isGatewayBlock || r.isHtmlResponse ? !1 : !e.sessionLoaded && (o === "/session/me" || o === "/auth/session") ? !0 : !!(r.serverCode === "403_FORBIDDEN" && r.reason && hu.has(r.reason));
}
function Ot(t, e) {
  if (t instanceof Mt) {
    if (vu(t))
      return yd;
    if (t.message.trim()) return t.message.trim();
  }
  return t instanceof Error && t.message.trim() ? t.message.trim() : e;
}
const Yn = ge(["E0", "E1", "E2", "E3", "E4"]);
function kd(t) {
  return t === "E3" || t === "E4";
}
const Nd = ge([
  "synced",
  "syncing",
  "lagging",
  "stale",
  "error"
]), bu = ge(["INBOX", "Sent", "Drafts", "Junk"]), gu = H({
  directory: bu,
  label: c(),
  state: Nd,
  lastSyncedAt: c(),
  uidvalidity: lt().int().nonnegative(),
  lagMinutes: lt().optional(),
  detail: c()
}), xu = H({
  mailboxId: c(),
  mailboxAddress: c(),
  overallState: Nd,
  summaryText: c(),
  lastSyncedAt: c(),
  directories: me(gu)
}), yu = ge([
  "draft",
  "pending_approval",
  "submitting",
  "accepted_by_provider",
  "in_flight_unknown",
  "reconciled_not_sent",
  "blocked_high_risk"
]), To = "正在核对，请勿重发；本系统不会自动重发，但不承诺外部服务商/收件方只投递一次", wu = ge([
  "revoked_confirmed",
  "pending_verification",
  "retry_scheduled",
  "failed_manual_required",
  "not_applicable"
]), ku = ge([
  "app_password",
  "oauth_token_consent",
  "active_session",
  "forwarding_filter_rule",
  "caldav_token",
  "mailbox_human_usability"
]);
function Nu(t) {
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
function Dn(t) {
  return t === "pending_verification" || t === "retry_scheduled" || t === "failed_manual_required";
}
const Cu = c().trim().min(6, "请填写 ARSP 正式颁发的国家智能体身份编码").refine(
  (t) => !t.startsWith("1.2.156.3088") && !t.includes("1.2.156.3088"),
  "非正式试验段（1.2.156.3088）不可填入正式身份码槽位，请移步下方开源 ACPs 沙箱区校验"
).refine(
  (t) => /^[A-Za-z0-9.:/_-]{6,128}$/.test(t),
  "身份编码仅允许包含标准字符（字母、数字及 . : / _ -）"
), _u = H({
  aicCode: Cu,
  arspIssuer: c().trim().min(2, "请填写正式颁发机构（ARSP）名称"),
  arspCredentialRef: c().trim().min(6, "请填写 ARSP 正式颁发凭证编号或核验凭据")
}), Su = H({
  providerName: c(),
  webmailUrl: c().url(),
  adminConsoleUrl: c().url(),
  emergencySteps: me(c()),
  cachedAt: c(),
  note: c()
}), Eu = H({
  status: ge(["healthy", "degraded", "offline"]),
  lastHeartbeatAt: c(),
  latencyMs: lt().optional(),
  offlineMessage: c().optional(),
  escapeCard: Su
}), Cd = H({
  userId: c(),
  principal_id: c(),
  tenant_id: c(),
  roles: me(c()),
  authorized_project_ids: me(c()),
  auth_mode: ge(["httponly_cookie", "mock_session", "host_assertion"]),
  active_bot_epoch: lt().int().positive(),
  name: c(),
  title: c(),
  orgName: c(),
  mailboxId: c(),
  mailboxAddress: c(),
  avatarText: c(),
  role: ge(["operator", "manager"])
}), ja = H({
  id: c(),
  name: c(),
  sizeLabel: c(),
  sha256: c(),
  contentType: c()
}), _d = H({
  atSendTime: c(),
  currentStatus: c(),
  coverageGap: c(),
  inboundDomainCheck: H({
    level: Yn,
    spf: ge(["pass", "fail", "none"]),
    dkim: ge(["pass", "fail", "none"]),
    dmarc: ge(["pass", "fail", "none"]),
    summary: c()
  })
}), Tu = H({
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
  attachments: me(ja),
  securitySnapshot: _d.optional()
}), ni = H({
  actionId: c(),
  approvalId: c().optional(),
  threadId: c().optional(),
  recipient: c(),
  subject: c(),
  senderDisplay: c(),
  senderMode: ge(["human", "bot"]),
  botId: c().optional(),
  state: yu,
  idempotencyKey: c(),
  createdAt: c(),
  statusDetail: c(),
  requiresNewApprovalOnNotSent: Ie().optional()
}), gn = H({
  id: c(),
  folder: ge(["inbox", "sent", "drafts", "archived"]),
  unread: Ie(),
  pending: Ie(),
  starred: Ie(),
  labels: me(H({ id: c(), name: c(), color: c() })),
  fromName: c(),
  fromEmail: c(),
  participants: me(c()),
  timeLabel: c(),
  subject: c(),
  snippet: c(),
  verificationLevel: Yn,
  verifyLabel: c(),
  botHandling: Ie(),
  botId: c().optional(),
  botName: c().optional(),
  botQueuedAutoReplies: lt().int().nonnegative(),
  humanTakenOver: Ie(),
  takenOverBy: c().optional(),
  takenOverAt: c().optional(),
  botDraftReady: H({
    draftId: c(),
    botName: c(),
    body: c(),
    subject: c(),
    to: c(),
    approvedToSend: Ie()
  }).optional(),
  highRiskPause: H({
    triggeredPhrase: c(),
    friendlyNotice: c(),
    routedTo: me(c()),
    originalQuote: c(),
    managerApproved: Ie(),
    legalApproved: Ie()
  }).optional(),
  pendingSendAction: ni.optional(),
  noticeType: ge(["none", "blue", "warn"]),
  noticeText: c(),
  messages: me(Tu),
  securityDetails: _d,
  /** V2.2: Pure internal Bot-forward thread metadata (zero external recipients, max 3 hops) */
  internalForwardMeta: H({
    isInternalOnly: mt(!0),
    sourceThreadId: c(),
    targetBotId: c(),
    targetBotName: c(),
    targetBotMailbox: c(),
    hopCount: lt().int().positive(),
    maxHops: mt(3),
    visitedBotIds: me(c()),
    externalRecipientsStripped: mt(!0)
  }).optional()
}), Au = H({
  subject: c(),
  body: c(),
  attachments: me(ja),
  customized: Ie(),
  subjectCustomized: Ie().default(!1),
  bodyCustomized: Ie().default(!1),
  attachmentsCustomized: Ie().default(!1),
  systemChecked: Ie(),
  humanConfirmed: Ie(),
  needsRecheck: Ie()
}), ss = H({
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
  attachments: me(ja),
  updatedAt: c(),
  botOriginated: Ie().optional(),
  approvedByHuman: Ie().optional(),
  perVendorOverrides: Xc(c(), Au).optional()
}), Pu = H({
  mailboxAddress: c(),
  senderMode: ge(["human", "bot"]),
  botId: c().nullable(),
  fencingEpoch: lt().int().positive(),
  recipientEmail: c(),
  cc: me(c()),
  subject: c(),
  bodyDigest: c(),
  attachmentsDigest: c(),
  quotedDigest: c(),
  isolatedThreadScope: c()
}), Sd = H({
  actionId: c(),
  approvalId: c(),
  bindingDigest: c(),
  fencingEpoch: lt().int().positive(),
  expiresAt: c(),
  recipientEmail: c(),
  bindingSnapshot: Pu
}), Ru = H({
  recipientEmail: c(),
  vendorName: c(),
  subject: c(),
  body: c(),
  quotedText: c().optional(),
  attachments: me(ja),
  isolatedThreadTitle: c(),
  highRiskMatch: H({
    phrase: c(),
    reason: c()
  }).optional(),
  systemChecked: Ie(),
  approvalFreeze: Sd.optional()
}), Iu = H({
  canSendImmediately: Ie(),
  isCrossVendorRfq: Ie(),
  crossVendorBanner: c().optional(),
  isolatedPreviews: me(Ru),
  /** 向后兼容单封主冻结凭据（多封时每封各自携带 isolatedPreviews[i].approvalFreeze） */
  primaryFreeze: Sd.optional(),
  blockedReason: c().optional(),
  highRiskDualApproval: H({
    phrase: c(),
    friendlyMessage: c(),
    originalQuote: c(),
    routedTo: me(c()),
    cannotAutoRelease: mt(!0)
  }).optional(),
  botNotApprovedError: c().optional()
}), Ou = H({
  approval_id: c().min(1),
  expected_binding_digest: c().min(1),
  idempotency_key: c().min(1),
  fencing_epoch: lt().int().positive().optional()
}), $u = H({
  actions: me(ni),
  createdThreads: me(gn),
  blocked: Ie(),
  message: c()
}), Mu = H({
  action: ni,
  oldApprovalTokenVoided: Ie(),
  requiresNewApproval: Ie(),
  message: c()
}), ds = ge([
  "NEEDS-ACTION",
  "ACCEPTED",
  "DECLINED",
  "TENTATIVE",
  "CANCELLED"
]), Bu = H({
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
  imip_partstat: ds,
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
  previousImipPartstat: ds.optional(),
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
}), ju = H({
  id: c(),
  layer: mt("private"),
  date: c(),
  startTime: c(),
  endTime: c(),
  timezone: c(),
  busyStatus: ge(["BUSY", "TENTATIVE", "OOO"]),
  source: ge(["freebusy_only", "stripped_on_ingest"])
}).strict(), Ed = bd("layer", [
  Bu,
  ju
]);
function dr(t) {
  return t.layer === "private";
}
const Td = H({
  id: c(),
  title: c(),
  date: c(),
  time: c(),
  timezone: c(),
  sourceLabel: c(),
  source_system: c(),
  writable: mt(!1),
  immutable: mt(!0)
}), Du = ge(["authorized", "revoked"]), ls = H({
  weekStart: c(),
  weekEnd: c(),
  timezone: c(),
  privateAuthState: Du,
  privateCalendarSyncWarning: c().optional(),
  events: me(Ed),
  readOnlyDeadlines: me(Td)
});
function Ao(t) {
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
const Lu = H({
  events: me(Ed),
  deadlines: me(Td),
  deadlineConflictWarning: c().optional(),
  emailNotification: H({
    to: c(),
    subject: c(),
    timeSummary: c(),
    sentAt: c()
  }).optional()
}), zu = H({
  date: c(),
  dayLabel: c(),
  startTime: c(),
  endTime: c(),
  availability: ge(["available", "unavailable", "proposed", "unknown"]),
  displayText: c()
}), Fu = H({
  contactId: c().optional(),
  inviteeEmail: c(),
  inviteeName: c(),
  timezone: c(),
  privateAuthRevoked: Ie(),
  privacySummary: c(),
  slots: me(zu)
}), Uu = H({
  id: c(),
  email: c(),
  status: ge(["primary", "historical", "pending_review"]),
  effectiveFrom: c(),
  effectiveUntil: c().optional(),
  verifiedByReview: Ie(),
  note: c().optional()
}), no = H({
  id: c(),
  group: ge(["vendor", "internal_bot", "bot"]),
  kind: ge(["person", "organization", "internal_bot", "external_bot"]),
  name: c(),
  org: c(),
  roleLabel: c().optional(),
  internalBotId: c().optional(),
  identifiers: me(Uu),
  independentVerificationPhone: H({
    number: c(),
    source: c(),
    verifiedAt: c().optional()
  }).optional(),
  regularPhones: me(c()),
  verificationLevel: Yn,
  verifyLabel: c(),
  verifyEvidence: me(c()),
  tags: me(c()),
  note: c(),
  sameNamePeerIds: me(c()).optional()
}), Ad = H({
  channelId: c(),
  channelType: ku,
  channelName: c(),
  state: wu,
  updatedAt: c(),
  authorizationEndedAt: c(),
  internalBlockedAt: c(),
  submittedAt: c().nullable(),
  providerAcceptedAt: c().nullable(),
  providerReceiptAt: c().nullable(),
  detail: c()
}), Vu = H({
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
  pendingThreadsCount: lt().int().nonnegative(),
  pendingDraftsCount: lt().int().nonnegative(),
  unknownSendActionsCount: lt().int().nonnegative(),
  offlineCliCommand: c()
}), Po = H({
  handoverId: c(),
  botId: c(),
  botName: c(),
  stoppedAt: c(),
  mailboxRemainsHumanUsable: mt(!0),
  successorType: ge(["none", "human", "new_bot"]),
  successorName: c().optional(),
  acceptanceStatus: ge(["not_assigned", "pending_acceptance", "accepted"]),
  acceptedAt: c().optional(),
  pendingReplies: me(c()),
  pendingDrafts: me(c()),
  unknownSends: me(c()),
  revocations: me(Ad),
  packageMetadata: Vu
});
function cs(t) {
  if (typeof t != "string") return;
  const e = t.trim();
  return e.length > 0 ? e : void 0;
}
const Pd = Yc(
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
).optional(), en = H({
  id: c(),
  externalBotId: Pd,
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
    formatValid: Ie(),
    crc16Hex: c().optional(),
    note: c()
  }),
  e2PublicCard: H({
    publisherDomain: c(),
    verificationLevel: Yn,
    selfAssertedNote: c(),
    successorBotId: c().optional(),
    successorBotName: c().optional(),
    knownRevocationHistory: me(c())
  }),
  allowed: me(c()),
  forbidden: me(c()),
  changes: me(c()),
  handover: Po.optional(),
  // V2.1 extensions (backward-compatible optional fields)
  businessCard: On(() => Ku).optional(),
  torchlingBinding: On(() => Qu).optional(),
  nationalAicSlots: On(() => ef).optional(),
  // V2.2 extension: standard X.509 / SSL public certificate metadata (NEVER contains private key)
  certificate: On(() => Id).optional(),
  // V2.9 extension: masked Per-Bot MCP/gateway credential metadata (NEVER contains plaintext token)
  mcpGatewayCredential: On(() => mf).optional()
}), Hu = H({
  botId: c(),
  botName: c(),
  internalId: c(),
  org: c(),
  mailbox: c(),
  publisherDomain: c(),
  verificationLevel: Yn,
  reachable: Ie(),
  statusBanner: c(),
  statusTone: ge(["info", "revoked", "unreachable"]),
  revokedAt: c().optional(),
  scopeSummary: c(),
  successorNote: c().optional(),
  knownRevocationHistory: me(c()),
  independentVerifyGuidance: c()
}), Wu = [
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
], qu = /^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$/, Zu = c().trim().toLowerCase().regex(
  qu,
  "独立邮箱前缀须为 3-32 位小写字母、数字及 . _ - 组合，且首尾必须为字母或数字"
).refine((t) => !t.includes(".."), "独立邮箱前缀禁止包含连续点（..）").refine(
  (t) => !Wu.includes(t),
  "该前缀属于系统保留邮局前缀，严禁用于 Bot 邮箱，请更换业务前缀"
), us = H({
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
  cardDesign: Xn.optional(),
  updatedAt: c()
}), Gu = H({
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
  cardDesign: Xn.optional()
}), Xu = H({
  name: c(),
  role: c(),
  mailbox: c(),
  status: ge(["pending_approval", "active", "revoking", "revoked"]),
  e2Note: c()
}).strict(), Yu = H({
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
  bots: me(Xu)
}).strict(), Ku = H({
  displayName: c().trim().min(1).max(80),
  roleTitle: c().trim().min(1).max(100),
  orgName: c().trim().min(1).max(120),
  boundarySummary: c().trim().min(1).max(400),
  verifyPhone: c().trim().min(3).max(40),
  publicCardUrl: c().trim().min(1).max(260),
  signatureText: c().max(1200),
  autoAppendSignature: Ie(),
  cardDesign: Xn.optional()
}), Ju = H({
  displayName: c().trim().min(1, "电子名片展示名不能为空").max(80),
  roleTitle: c().trim().min(1, "岗位职责头衔不能为空").max(100),
  boundarySummary: c().trim().min(1, "授权边界摘要不能为空").max(400),
  verifyPhone: c().trim().min(3, "请填写独立核验总机电话").max(40),
  signatureText: c().trim().min(2, "签名档文案不能为空").max(1200),
  autoAppendSignature: Ie(),
  cardDesign: Xn.optional()
}), Qu = H({
  status: ge(["unbound", "token_issued", "bound", "revoked"]),
  tokenHint: c().refine(
    (t) => !t || t.includes("****"),
    "绑定凭证摘要必须脱敏掩码（如 tlb_****a9f2），严禁包含明文"
  ).optional(),
  issuedAt: c().optional(),
  expiresAt: c().optional(),
  revokedAt: c().optional()
}), ef = H({
  oidPrefix: mt("1.2.156.3088"),
  version: c().optional(),
  arspCode: c().optional(),
  requesterCode: c().optional(),
  ontologyCode: c().optional(),
  instanceCode: c().optional(),
  bindingState: ge(["unassigned", "sandbox_only", "official_bound"])
}), tf = H({
  name: c().trim().min(2, "Bot 名称至少 2 个字符").max(60, "Bot 名称最多 60 个字符"),
  role: c().trim().min(2, "岗位职责至少 2 个字符").max(80, "岗位职责最多 80 个字符"),
  mailboxPrefix: Zu,
  allowed: me(c().trim().min(1, "允许动作条目不可为空")).min(1, "请至少填写 1 项允许执行的动作"),
  forbidden: me(c().trim().min(1, "禁止红线条目不可为空")).min(1, "请至少填写 1 项明确禁止的红线"),
  signatureText: c().trim().max(1200).optional(),
  acpsSandboxCode: c().trim().max(128).refine(
    (t) => !t || !t.includes("1.2.156.3088"),
    "申请阶段严禁自生成或提交 1.2.156.3088 正式国标编码，请获批后向官方 ARSP 申领或在沙箱区校验"
  ).optional(),
  /** V2.6：可选宿主 Bot ID（如炬灵 public.bots.id CUID），长度 1..128，空串视为 undefined */
  externalBotId: Pd
}).strict(), rf = H({
  bot: en,
  provisionedMailbox: c().min(3),
  provisionedAccountId: c().min(1),
  oneTimeBindingToken: c().min(8),
  bindingTokenExpiresAt: c().min(1),
  bindingTokenNote: c().min(1)
}), Da = ge([
  "rfq",
  "clarification",
  "reschedule",
  "handover",
  "compliance_decline",
  "general"
]), ao = H({
  id: c().min(1),
  name: c().trim().min(1).max(80),
  category: Da,
  subjectTemplate: c().trim().min(1).max(200),
  bodyTemplate: c().trim().min(1).max(4e3),
  appendBotSignature: Ie(),
  visualDesign: Gn.optional(),
  updatedAt: c(),
  updatedBy: c()
}), nf = H({
  id: c().trim().min(1).optional(),
  name: c().trim().min(1, "模板名称不能为空").max(80),
  category: Da,
  subjectTemplate: c().trim().min(1, "主题模板不能为空").max(200),
  bodyTemplate: c().trim().min(1, "正文模板不能为空").max(4e3),
  appendBotSignature: Ie(),
  visualDesign: Gn.optional()
}), Rd = ge(["llm", "builtin_engine"]), af = H({
  prompt: c().trim().min(2, "请用一句话描述需要的邮件模板风格或用途").max(500),
  category: Da.optional(),
  preferredPreset: gd.optional(),
  brandTitle: c().trim().max(80).optional(),
  themeMode: ge(["light", "dark"]).optional()
}), of = H({
  engineSource: Rd,
  name: c().min(1),
  category: Da,
  subjectTemplate: c().min(1),
  bodyTemplate: c().min(1),
  visualDesign: Gn,
  compiledHtml: c().min(1)
}), sf = H({
  prompt: c().trim().min(2, "请用一句话描述需要的名片风格或品牌气质").max(500),
  targetType: ge(["enterprise", "bot"]),
  orgName: c().trim().min(1).max(120),
  displayName: c().trim().min(1).max(80),
  roleTitle: c().trim().min(1).max(100),
  mailbox: c().trim().max(160).optional(),
  verifyPhone: c().trim().min(3).max(40),
  website: Ba.optional(),
  boundarySummary: c().trim().max(300).optional(),
  logoUrl: Ma.optional()
}), df = H({
  id: c().min(1),
  title: c().min(1),
  styleTag: c().min(1),
  canvas: Xn
}), lf = H({
  engineSource: Rd,
  candidates: me(df).length(3)
}), Id = H({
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
}).strict(), cf = H({
  verified: Ie(),
  certId: c().min(1),
  botId: c().min(1),
  algorithm: c().min(1),
  sha256Fingerprint: c().min(16),
  serialNumber: c().min(1),
  challenge: c().min(16),
  signatureBase64: c().min(1),
  verifiedAt: c().min(1)
}), uf = H({
  sourceThreadId: c().trim().min(1, "请选择源邮件会话"),
  targetBotId: c().trim().min(1, "请选择目标本企业内部 Bot"),
  internalNote: c().max(2e3).default(""),
  hopCount: lt().int().min(0).max(10).optional(),
  visitedBotIds: me(c()).max(20).optional(),
  /** Explicitly rejected if caller attempts to smuggle any external recipient */
  externalRecipients: me(c()).optional()
}).strict(), ff = H({
  thread: gn,
  hopCount: lt().int().positive().max(3),
  maxHops: mt(3),
  visitedBotIds: me(c()),
  externalRecipientsIsolated: mt(!0),
  message: c()
}), fs = H({
  principalId: c(),
  delegateBotId: c().nullable(),
  delegateBotName: c().nullable().optional(),
  delegateBotMailbox: c().nullable().optional(),
  updatedAt: c()
}), mf = H({
  credentialId: c().min(1),
  tokenHint: c().refine(
    (t) => t.includes("****"),
    "MCP 网关凭据摘要必须脱敏掩码（如 tlbot_****a9f2），严禁包含明文"
  ),
  label: c().min(1),
  fencingEpoch: lt().int().positive(),
  status: ge(["active", "revoked"]),
  issuedAt: c().min(1),
  expiresAt: c().optional(),
  lastUsedAt: c().optional(),
  revokedAt: c().optional()
}).strict(), pf = H({
  credentialId: c().min(1),
  botId: c().min(1),
  botName: c().min(1),
  mailbox: c().min(3),
  fencingEpoch: lt().int().positive(),
  /** One-time plaintext credential (tlbot_...); NEVER persisted in DB */
  gatewayToken: c().min(16),
  tokenHint: c().refine(
    (t) => t.includes("****"),
    "MCP 网关凭据摘要必须脱敏掩码（如 tlbot_****a9f2）"
  ),
  label: c().min(1),
  issuedAt: c().min(1),
  expiresAt: c().optional(),
  revokedPreviousCount: lt().int().nonnegative(),
  note: c().min(1)
}).strict();
H({
  botId: c().min(1),
  revokedCount: lt().int().nonnegative(),
  revokedAt: c().min(1),
  message: c().min(1)
}).strict();
function ms(t) {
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
const La = kc(null);
function Sn() {
  const t = Qo(La);
  if (!t)
    throw new Error("useHost must be used inside a HostContext.Provider");
  return t;
}
const ps = {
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
function hf(t, e, r) {
  const n = r.intervalMs, o = r.timeoutMs ?? 4500;
  let i = e.escapeCard, d = e.lastHeartbeatAt, l = null, f = null, u = !1;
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
const vf = "torchlink-web-standalone", bf = H({
  authenticated: mt(!0),
  csrfToken: c().min(1),
  user: Cd
});
var Xt;
class gf {
  constructor(e = {}) {
    jr(this, "mode", "http");
    jr(this, "baseUrl");
    jr(this, "fetchImpl");
    jr(this, "timeoutMs");
    Yi(this, Xt, null);
    this.baseUrl = (e.baseUrl ?? "/api/v1").replace(/\/$/, ""), this.fetchImpl = e.fetchImpl ?? globalThis.fetch.bind(globalThis), this.timeoutMs = e.timeoutMs ?? 1e4;
  }
  async request(e, r, n = {}) {
    const o = new AbortController(), i = n.signal, d = () => o.abort();
    i && (i.aborted ? o.abort() : i.addEventListener("abort", d, { once: !0 }));
    let l = !1;
    const f = setTimeout(() => {
      l = !0, o.abort();
    }, this.timeoutMs), u = (n.method ?? "GET").toUpperCase(), h = u === "POST" || u === "PATCH" || u === "PUT" || u === "DELETE", b = {
      "X-TorchLink-Client": vf,
      ...n.headers
    };
    h && to(this, Xt) && !("X-CSRF-Token" in b) && (b["X-CSRF-Token"] = to(this, Xt)), n.body !== void 0 && !("Content-Type" in b) && (b["Content-Type"] = "application/json");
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
        throw new Mt("TIMEOUT", "控制面请求超时，请检查网络连接", void 0, S);
      if (i != null && i.aborted) {
        const E = new Error("Request aborted");
        throw E.name = "AbortError", E;
      }
      throw new Mt("NETWORK_ERROR", "网络连接失败，无法到达控制面服务", void 0, S);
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
      let P = !1, M, j, _;
      if (E.trim())
        try {
          const D = JSON.parse(E);
          if (D && typeof D == "object" && !Array.isArray(D)) {
            P = !0;
            const W = D;
            typeof W.message == "string" && W.message.trim() && (M = W.message.trim()), typeof W.code == "string" && W.code.trim() && (j = W.code.trim()), typeof W.reason == "string" && W.reason.trim() && (_ = W.reason.trim());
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
        reason: _
      };
      throw m.status === 401 ? (Kr(this, Xt, null), new Mt(
        "401_UNAUTHENTICATED",
        M || "登录状态已失效，请重新登录",
        401,
        R
      )) : m.status === 403 ? new Mt(
        "403_FORBIDDEN",
        M || (T || !P ? yd : "当前账号无此操作权限"),
        403,
        R
      ) : new Mt(
        "HTTP_ERROR",
        M || `请求失败 (${m.status})`,
        m.status,
        R
      );
    }
    const C = m.headers.get("x-csrf-token");
    if (C && C.trim() && Kr(this, Xt, C.trim()), m.status === 204 || r === null)
      return;
    let p;
    try {
      p = await m.json();
    } catch (S) {
      throw new Mt("SCHEMA_MISMATCH", "服务端返回非合法 JSON 响应", m.status, S);
    }
    e === "/session/me" && p && typeof p == "object" && "csrfToken" in p && typeof p.csrfToken == "string" && p.csrfToken.trim() && Kr(this, Xt, p.csrfToken.trim());
    const v = r.safeParse(p);
    if (!v.success)
      throw new Mt(
        "SCHEMA_MISMATCH",
        "服务端返回数据结构与客户端安全契约不匹配",
        m.status,
        v.error.issues
      );
    return v.data;
  }
  // 0. POST /api/v1/auth/login & POST /api/v1/auth/logout (独立版会话认证控制器)
  async login(e) {
    Kr(this, Xt, null);
    const r = await this.request("/auth/login", bf, {
      method: "POST",
      body: JSON.stringify({
        username: e.username,
        password: e.password
      })
    });
    return Kr(this, Xt, r.csrfToken), r.user;
  }
  async logout() {
    try {
      await this.request("/auth/logout", null, {
        method: "POST"
      });
    } finally {
      Kr(this, Xt, null);
    }
  }
  // 1. GET /api/v1/session/me
  getSessionMe() {
    return this.request("/session/me", Cd);
  }
  // 2. GET /api/v1/health/control-plane
  getControlPlaneHealth(e) {
    return this.request("/health/control-plane", Eu, { signal: e });
  }
  // 3. GET /api/v1/mailboxes/{id}/sync-health
  getMailboxSyncHealth(e) {
    return this.request(
      `/mailboxes/${encodeURIComponent(e)}/sync-health`,
      xu
    );
  }
  // 4. GET/PATCH /api/v1/mail/threads + GET /api/v1/mail/threads/{id} + drafts
  listMailThreads(e, r) {
    var i;
    const n = new URLSearchParams();
    e != null && e.folder && n.set("folder", e.folder), e != null && e.search && n.set("search", e.search), e != null && e.contactEmail && n.set("contactEmail", e.contactEmail), (i = e == null ? void 0 : e.confirmedEmailsOnly) != null && i.length && n.set("confirmedEmailsOnly", e.confirmedEmailsOnly.join(","));
    const o = n.toString();
    return this.request(`/mail/threads${o ? `?${o}` : ""}`, me(gn), {
      signal: r == null ? void 0 : r.signal
    });
  }
  getMailThread(e) {
    return this.request(`/mail/threads/${encodeURIComponent(e)}`, gn.nullable());
  }
  updateMailThreads(e, r) {
    return this.request("/mail/threads", me(gn), {
      method: "PATCH",
      body: JSON.stringify({ threadIds: e, patch: r })
    });
  }
  listDrafts(e) {
    return this.request("/mail/drafts", me(ss), { signal: e == null ? void 0 : e.signal });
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
    return this.request("/mail/drafts", ss, {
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
    return this.request(`/mail/threads/${encodeURIComponent(e)}/takeover`, gn, {
      method: "POST",
      body: JSON.stringify({ reason: r })
    });
  }
  // 6. POST /api/v1/mail/actions/pre-send-check & POST /api/v1/mail/actions/{action_id}/send
  preSendCheck(e, r) {
    return this.request("/mail/actions/pre-send-check", Iu, {
      method: "POST",
      body: JSON.stringify(e),
      signal: r == null ? void 0 : r.signal
    });
  }
  sendMailAction(e, r) {
    const n = Ou.parse(r);
    return this.request(
      `/mail/actions/${encodeURIComponent(e)}/send`,
      $u,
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
      Mu,
      {
        method: "POST",
        body: JSON.stringify(r)
      }
    );
  }
  // 8. GET /api/v1/calendar/week
  getCalendarWeek(e) {
    const r = e ? `?weekStart=${encodeURIComponent(e)}` : "";
    return this.request(`/calendar/week${r}`, ls);
  }
  setPrivateCalendarAuth(e) {
    return this.request("/calendar/private-auth", ls, {
      method: "POST",
      body: JSON.stringify({ state: e })
    });
  }
  // 9. POST /api/v1/calendar/proposals/validate-and-send & GET /api/v1/calendar/external-preview?contact_id=
  async validateAndSendCalendarProposal(e) {
    const r = Ao(e.attendeeEmail);
    if (!r.valid)
      throw new Error(r.error);
    return this.request("/calendar/proposals/validate-and-send", Lu, {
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
      Fu
    );
  }
  // 10. GET/POST /api/v1/contacts & identifiers
  listContacts(e) {
    const r = new URLSearchParams();
    e != null && e.group && r.set("group", e.group), e != null && e.search && r.set("search", e.search);
    const n = r.toString();
    return this.request(`/contacts${n ? `?${n}` : ""}`, me(no));
  }
  addContactIdentifier(e, r) {
    return this.request(
      `/contacts/${encodeURIComponent(e)}/identifiers`,
      no,
      {
        method: "POST",
        body: JSON.stringify(r)
      }
    );
  }
  reviewContactIdentifier(e, r, n) {
    return this.request(
      `/contacts/${encodeURIComponent(e)}/identifiers/${encodeURIComponent(r)}/review`,
      no,
      {
        method: "POST",
        body: JSON.stringify({ decision: n })
      }
    );
  }
  // 11. GET/POST /api/v1/bots / public-card-preview / stop-and-handover / revocations
  listBots(e, r) {
    const n = new URLSearchParams(), o = cs(e == null ? void 0 : e.externalBotId);
    o && n.set("externalBotId", o);
    const i = n.toString();
    return this.request(`/bots${i ? `?${i}` : ""}`, me(en), {
      signal: r == null ? void 0 : r.signal
    });
  }
  listBotIdentities(e) {
    return this.listBots(e);
  }
  createBot(e) {
    const r = cs(e.externalBotId);
    if (r && r.length > 128)
      return Promise.reject(new Error("externalBotId 长度最多 128 个字符"));
    const n = {
      ...e,
      externalBotId: r
    };
    return this.request("/bots", en, {
      method: "POST",
      body: JSON.stringify(n)
    });
  }
  async approveBot(e) {
    return (await this.approveBotIdentity(e)).bot;
  }
  async approveBotIdentity(e) {
    return this.request(`/bots/${encodeURIComponent(e)}/approve`, rf, {
      method: "POST"
    });
  }
  async bindNationalAic(e, r) {
    var o;
    const n = _u.safeParse(r);
    if (!n.success)
      throw new Error(((o = n.error.issues[0]) == null ? void 0 : o.message) || "正式身份编码或 ARSP 凭证校验未通过");
    return this.request(
      `/bots/${encodeURIComponent(e)}/national-aic`,
      en,
      {
        method: "POST",
        body: JSON.stringify(n.data)
      }
    );
  }
  updateAcpsSandbox(e, r) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/acps-sandbox`,
      en,
      {
        method: "POST",
        body: JSON.stringify({ identifier: r })
      }
    );
  }
  getBotPublicCardPreview(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/public-card-preview`,
      Hu
    );
  }
  stopAndHandoverBot(e, r) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/stop-and-handover`,
      Po,
      {
        method: "POST",
        body: JSON.stringify(r)
      }
    );
  }
  acceptHandover(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/handover/accept`,
      Po,
      {
        method: "POST"
      }
    );
  }
  getBotRevocations(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/revocations`,
      me(Ad)
    );
  }
  // 12. V2.1: Enterprise Profile & Public Enterprise Self-Asserted Card
  getEnterpriseProfile() {
    return this.request("/enterprise/profile", us);
  }
  updateEnterpriseProfile(e) {
    var n;
    const r = Gu.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "企业名片配置校验未通过");
    return this.request("/enterprise/profile", us, {
      method: "PUT",
      body: JSON.stringify(r.data)
    });
  }
  async getPublicEnterpriseCardPreview() {
    const e = await this.getEnterpriseProfile();
    return this.request(
      `/public/enterprise-card/${encodeURIComponent(e.botSubdomain)}`,
      Yu
    );
  }
  // 13. V2.1: Bot Online Application & Business Card
  applyBotIdentity(e) {
    var n;
    const r = tf.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "Bot 申请参数校验未通过");
    return this.request("/bots/applications", en, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  updateBotBusinessCard(e, r) {
    var o;
    const n = Ju.safeParse(r);
    if (!n.success)
      throw new Error(((o = n.error.issues[0]) == null ? void 0 : o.message) || "Bot 电子名片校验未通过");
    return this.request(
      `/bots/${encodeURIComponent(e)}/business-card`,
      en,
      {
        method: "PATCH",
        body: JSON.stringify(n.data)
      }
    );
  }
  // 14. V2.1: Mail Templates CRUD
  listMailTemplates() {
    return this.request("/mail/templates", me(ao));
  }
  saveMailTemplate(e) {
    var n;
    const r = nf.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "邮件模板参数校验未通过");
    return r.data.id ? this.request(
      `/mail/templates/${encodeURIComponent(r.data.id)}`,
      ao,
      {
        method: "PUT",
        body: JSON.stringify(r.data)
      }
    ) : this.request("/mail/templates", ao, {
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
    const r = af.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "AI 模板生成参数无效");
    return this.request("/ai/generate-mail-template", of, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  generateBusinessCardsWithAi(e) {
    var n;
    const r = sf.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "AI 名片生成参数无效");
    return this.request("/ai/generate-business-cards", lf, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  // 16. V2.2: Standard X.509 / SSL Bot Certificate & Cryptographic Handshake
  issueBotCertificate(e) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/certificate/issue`,
      Id,
      { method: "POST" }
    );
  }
  handshakeBotCertificate(e, r) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/certificate/handshake`,
      cf,
      {
        method: "POST",
        body: JSON.stringify({ challenge: r })
      }
    );
  }
  // 17. V2.2: Internal Bot Forward
  internalForwardToBot(e) {
    var n;
    const r = uf.safeParse(e);
    if (!r.success)
      throw new Error(((n = r.error.issues[0]) == null ? void 0 : n.message) || "内部转发参数无效");
    return this.request("/mail/actions/internal-forward", ff, {
      method: "POST",
      body: JSON.stringify(r.data)
    });
  }
  // 18. V2.2: Human-Leading-Multi-Bot Calendar Delegation
  getCalendarDelegate() {
    return this.request("/calendar/delegate", fs);
  }
  setCalendarDelegate(e) {
    return this.request("/calendar/delegate", fs, {
      method: "PUT",
      body: JSON.stringify({ delegateBotId: e })
    });
  }
  // 19. V2.9: Per-Bot Least-Privilege MCP Gateway Credential Issue/Rotate (manager-only)
  issueBotGatewayToken(e, r) {
    return this.request(
      `/bots/${encodeURIComponent(e)}/gateway-token/issue`,
      pf,
      {
        method: "POST",
        body: JSON.stringify(r ?? {})
      }
    );
  }
}
Xt = new WeakMap();
var Od = !!(typeof window < "u" && window.document && window.document.createElement), xf = Object.defineProperty, En = (t, e) => xf(t, "name", { value: e, configurable: !0 });
function Wt(t, e, { checkForDefaultPrevented: r = !0 } = {}) {
  return /* @__PURE__ */ En(function(o) {
    if (t == null || t(o), r === !1 || !o || !o.defaultPrevented)
      return e == null ? void 0 : e(o);
  }, "handleEvent");
}
En(Wt, "composeEventHandlers");
function yf(t) {
  var e;
  if (!Od)
    throw new Error("Cannot access window outside of the DOM");
  return ((e = t == null ? void 0 : t.ownerDocument) == null ? void 0 : e.defaultView) ?? window;
}
En(yf, "getOwnerWindow");
function Ro(t) {
  if (!Od)
    throw new Error("Cannot access document outside of the DOM");
  return (t == null ? void 0 : t.ownerDocument) ?? document;
}
En(Ro, "getOwnerDocument");
function $d(t, e = !1) {
  const { activeElement: r } = Ro(t);
  if (!(r != null && r.nodeName))
    return null;
  if (Md(r) && r.contentDocument)
    return $d(r.contentDocument.body, e);
  if (e) {
    const n = r.getAttribute("aria-activedescendant");
    if (n) {
      const o = Ro(r).getElementById(n);
      if (o)
        return o;
    }
  }
  return r;
}
En($d, "getActiveElement");
function Md(t) {
  return t.tagName === "IFRAME";
}
En(Md, "isFrame");
var wf = Object.defineProperty, ai = (t, e) => wf(t, "name", { value: e, configurable: !0 });
function Io(t, e) {
  if (typeof t == "function")
    return t(e);
  t != null && (t.current = e);
}
ai(Io, "setRef");
function Bd(...t) {
  return (e) => {
    let r = !1;
    const n = t.map((o) => {
      const i = Io(o, e);
      return !r && typeof i == "function" && (r = !0), i;
    });
    if (r)
      return () => {
        for (let o = 0; o < n.length; o++) {
          const i = n[o];
          typeof i == "function" ? i() : Io(t[o], null);
        }
      };
  };
}
ai(Bd, "composeRefs");
function rr(...t) {
  return w.useCallback(Bd(...t), t);
}
ai(rr, "useComposedRefs");
var kf = Object.defineProperty, Ht = (t, e) => kf(t, "name", { value: e, configurable: !0 });
// @__NO_SIDE_EFFECTS__
function Nf(t, e) {
  const r = w.createContext(e);
  r.displayName = t + "Context";
  const n = /* @__PURE__ */ Ht((i) => {
    const { children: d, ...l } = i, f = w.useMemo(() => l, Object.values(l));
    return /* @__PURE__ */ a(r.Provider, { value: f, children: d });
  }, "Provider");
  n.displayName = t + "Provider";
  function o(i, d = {}) {
    const { optional: l = !1 } = d, f = w.useContext(r);
    if (f) return f;
    if (e !== void 0) return e;
    if (!l)
      throw new Error(`\`${i}\` must be used within \`${t}\``);
  }
  return Ht(o, "useContext"), [n, o];
}
Ht(Nf, "createContext");
// @__NO_SIDE_EFFECTS__
function za(t, e = []) {
  let r = [];
  function n(i, d) {
    const l = w.createContext(d);
    l.displayName = i + "Context";
    const f = r.length;
    r = [...r, d];
    const u = /* @__PURE__ */ Ht((b) => {
      var E;
      const { scope: m, children: C, ...p } = b, v = ((E = m == null ? void 0 : m[t]) == null ? void 0 : E[f]) || l, S = w.useMemo(() => p, Object.values(p));
      return /* @__PURE__ */ a(v.Provider, { value: S, children: C });
    }, "Provider");
    u.displayName = i + "Provider";
    function h(b, m, C = {}) {
      var E;
      const { optional: p = !1 } = C, v = ((E = m == null ? void 0 : m[t]) == null ? void 0 : E[f]) || l, S = w.useContext(v);
      if (S) return S;
      if (d !== void 0) return d;
      if (!p)
        throw new Error(`\`${b}\` must be used within \`${i}\``);
    }
    return Ht(h, "useContext"), [u, h];
  }
  Ht(n, "createContext");
  const o = /* @__PURE__ */ Ht(() => {
    const i = r.map((d) => w.createContext(d));
    return /* @__PURE__ */ Ht(function(l) {
      const f = (l == null ? void 0 : l[t]) || i;
      return w.useMemo(
        () => ({ [`__scope${t}`]: { ...l, [t]: f } }),
        [l, f]
      );
    }, "useScope");
  }, "createScope");
  return o.scopeName = t, [n, jd(o, ...e)];
}
Ht(za, "createContextScope");
function jd(...t) {
  const e = t[0];
  if (t.length === 1) return e;
  const r = /* @__PURE__ */ Ht(() => {
    const n = t.map((o) => ({
      useScope: o(),
      scopeName: o.scopeName
    }));
    return /* @__PURE__ */ Ht(function(i) {
      const d = n.reduce((l, { useScope: f, scopeName: u }) => {
        const b = f(i)[`__scope${u}`];
        return { ...l, ...b };
      }, {});
      return w.useMemo(() => ({ [`__scope${e.scopeName}`]: d }), [d]);
    }, "useComposedScopes");
  }, "createScope");
  return r.scopeName = e.scopeName, r;
}
Ht(jd, "composeContextScopes");
var Dt = globalThis != null && globalThis.document ? w.useLayoutEffect : () => {
}, Cf = Object.defineProperty, _f = (t, e) => Cf(t, "name", { value: e, configurable: !0 }), Sf = w[" useId ".trim().toString()] || (() => {
}), Ef = 0;
function yn(t) {
  const [e, r] = w.useState(Sf());
  return Dt(() => {
    t || r((n) => n ?? String(Ef++));
  }, [t]), t || (e ? `radix-${e}` : "");
}
_f(yn, "useId");
var Tf = Object.defineProperty, Af = (t, e) => Tf(t, "name", { value: e, configurable: !0 }), hs = w[" useEffectEvent ".trim().toString()], vs = w[" useInsertionEffect ".trim().toString()];
function Dd(t) {
  if (typeof hs == "function")
    return hs(t);
  const e = w.useRef(() => {
    throw new Error("Cannot call an event handler while rendering.");
  });
  return typeof vs == "function" ? vs(() => {
    e.current = t;
  }) : Dt(() => {
    e.current = t;
  }), w.useMemo(() => ((...r) => {
    var n;
    return (n = e.current) == null ? void 0 : n.call(e, ...r);
  }), []);
}
Af(Dd, "useEffectEvent");
var Pf = Object.defineProperty, Kn = (t, e) => Pf(t, "name", { value: e, configurable: !0 }), Rf = w[" useInsertionEffect ".trim().toString()] || Dt;
function oi({
  prop: t,
  defaultProp: e,
  onChange: r = /* @__PURE__ */ Kn(() => {
  }, "onChange"),
  caller: n
}) {
  const [o, i, d] = Ld({
    defaultProp: e,
    onChange: r
  }), l = t !== void 0, f = l ? t : o, u = w.useCallback(
    (h) => {
      var b;
      if (l) {
        const m = zd(h) ? h(t) : h;
        m !== t && ((b = d.current) == null || b.call(d, m));
      } else
        i(h);
    },
    [l, t, i, d]
  );
  return [f, u];
}
Kn(oi, "useControllableState");
function Ld({
  defaultProp: t,
  onChange: e
}) {
  const [r, n] = w.useState(t), o = w.useRef(r), i = w.useRef(e);
  return Rf(() => {
    i.current = e;
  }, [e]), w.useEffect(() => {
    var d;
    o.current !== r && ((d = i.current) == null || d.call(i, r), o.current = r);
  }, [r, o]), [r, n, i];
}
Kn(Ld, "useUncontrolledState");
function zd(t) {
  return typeof t == "function";
}
Kn(zd, "isFunction");
var bs = Symbol("RADIX:SYNC_STATE");
function If(t, e, r, n) {
  const { prop: o, defaultProp: i, onChange: d, caller: l } = e, f = o !== void 0, u = Dd(d), h = [{ ...r, state: i }];
  n && h.push(n);
  const [b, m] = w.useReducer(
    (S, E) => {
      if (E.type === bs)
        return { ...S, state: E.state };
      const P = t(S, E);
      return f && !Object.is(P.state, S.state) && u(P.state), P;
    },
    ...h
  ), C = b.state, p = w.useRef(C);
  w.useEffect(() => {
    p.current !== C && (p.current = C, f || u(C));
  }, [C, p, f]);
  const v = w.useMemo(() => o !== void 0 ? { ...b, state: o } : b, [b, o]);
  return w.useEffect(() => {
    f && !Object.is(o, b.state) && m({ type: bs, state: o });
  }, [o, b.state, f]), [v, m];
}
Kn(If, "useControllableStateReducer");
var Of = Object.defineProperty, Fd = (t, e) => Of(t, "name", { value: e, configurable: !0 });
function $f(t) {
  return !(!t || {}.toString.call(t) !== "[object Function]");
}
Fd($f, "isFunction");
function Ud(t) {
  return typeof t == "object" && t !== null && "then" in t;
}
Fd(Ud, "isPromiseLike");
var Mf = Object.defineProperty, Vd = (t, e) => Mf(t, "name", { value: e, configurable: !0 }), gs = w[" use ".trim().toString()], Bf = Symbol.for("react.lazy");
function ii(t) {
  return t != null && typeof t == "object" && "$$typeof" in t && t.$$typeof === Bf && "_payload" in t && Ud(t._payload);
}
Vd(ii, "isLazyComponent");
function Hd(t) {
  let e = t;
  for (; ii(e) && typeof gs == "function"; )
    e = gs(e._payload);
  return e;
}
Vd(Hd, "useUnwrappedLazy");
var jf = Object.defineProperty, hr = (t, e) => jf(t, "name", { value: e, configurable: !0 }), xs = w[" use ".trim().toString()];
// @__NO_SIDE_EFFECTS__
function Fa(t) {
  const e = w.forwardRef((r, n) => {
    let { children: o, ...i } = r, d = null, l = !1;
    const f = [];
    o = Hd(o), w.Children.forEach(o, (m) => {
      var C;
      if (Gd(m)) {
        l = !0;
        const p = m;
        let v = "child" in p.props ? p.props.child : p.props.children;
        for (; ii(v) && typeof xs == "function"; )
          v = xs(v._payload);
        d = Lf(p, v), f.push((C = d == null ? void 0 : d.props) == null ? void 0 : C.children);
      } else
        f.push(m);
    }), d ? d = w.cloneElement(d, void 0, f) : (
      // A `Slottable` was found but it didn't resolve to a single element (e.g.
      // it wrapped multiple elements, text, or a render-prop `child` that
      // wasn't an element). Don't fall back to treating the `Slottable` wrapper
      // itself as the slot target — throw a descriptive error below instead.
      !l && w.Children.count(o) === 1 && w.isValidElement(o) && (d = o)
    );
    const u = d ? Zd(d) : void 0, h = rr(n, u);
    if (!d) {
      if (o || o === 0)
        throw new Error(
          l ? Ff(t) : zf(t)
        );
      return o;
    }
    const b = qd(i, d.props ?? {});
    return d.type !== w.Fragment && (b.ref = n ? h : u), w.cloneElement(d, b);
  });
  return e.displayName = `${t}.Slot`, e;
}
hr(Fa, "createSlot");
var Wd = Symbol.for("radix.slottable");
// @__NO_SIDE_EFFECTS__
function Df(t) {
  const e = /* @__PURE__ */ hr((r) => "child" in r ? r.children(r.child) : r.children, "Slottable");
  return e.displayName = `${t}.Slottable`, e.__radixId = Wd, e;
}
hr(Df, "createSlottable");
var Lf = /* @__PURE__ */ hr((t, e) => "child" in t.props ? w.isValidElement(e) ? w.cloneElement(e, void 0, t.props.children(e.props.children)) : null : w.isValidElement(e) ? e : null, "getSlottableElementFromSlottable");
function qd(t, e) {
  const r = { ...e };
  for (const n in e) {
    const o = t[n], i = e[n];
    /^on[A-Z]/.test(n) ? o && i ? r[n] = (...l) => {
      const f = i(...l);
      return o(...l), f;
    } : o && (r[n] = o) : n === "style" ? r[n] = { ...o, ...i } : n === "className" ? r[n] = [o, i].filter(Boolean).join(" ") : n === "aria-describedby" && (r[n] = Xd(i, o));
  }
  return { ...t, ...r };
}
hr(qd, "mergeProps");
function Zd(t) {
  var n, o;
  let e = (n = Object.getOwnPropertyDescriptor(t.props, "ref")) == null ? void 0 : n.get, r = e && "isReactWarning" in e && e.isReactWarning;
  return r ? t.ref : (e = (o = Object.getOwnPropertyDescriptor(t, "ref")) == null ? void 0 : o.get, r = e && "isReactWarning" in e && e.isReactWarning, r ? t.props.ref : t.props.ref || t.ref);
}
hr(Zd, "getElementRef");
function Gd(t) {
  return w.isValidElement(t) && typeof t.type == "function" && "__radixId" in t.type && t.type.__radixId === Wd;
}
hr(Gd, "isSlottable");
function Xd(...t) {
  const e = /* @__PURE__ */ new Set();
  for (const r of t)
    if (typeof r == "string")
      for (const n of String(r).trim().split(/\s+/))
        n && e.add(n);
  return e.size > 0 ? Array.from(e).join(" ") : void 0;
}
hr(Xd, "concatAriaDescribedby");
var zf = /* @__PURE__ */ hr((t) => `${t} failed to slot onto its children. Expected a single React element child or \`Slottable\`.`, "createSlotError"), Ff = /* @__PURE__ */ hr((t) => `${t} failed to slot onto its \`Slottable\`. Expected \`Slottable\` to receive a single React element child.`, "createSlottableError"), Uf = Object.defineProperty, Vf = (t, e) => Uf(t, "name", { value: e, configurable: !0 }), Hf = [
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
], vr = Hf.reduce((t, e) => {
  const r = /* @__PURE__ */ Fa(`Primitive.${e}`), n = w.forwardRef((o, i) => {
    const { asChild: d, ...l } = o, f = d ? r : e;
    return typeof window < "u" && (window[Symbol.for("radix-ui")] = !0), /* @__PURE__ */ a(f, { ...l, ref: i });
  });
  return n.displayName = `Primitive.${e}`, { ...t, [e]: n };
}, {});
function Yd(t, e) {
  t && ei.flushSync(() => t.dispatchEvent(e));
}
Vf(Yd, "dispatchDiscreteCustomEvent");
var Wf = Object.defineProperty, qf = (t, e) => Wf(t, "name", { value: e, configurable: !0 }), ys = w[" useInsertionEffect ".trim().toString()];
function sn(t) {
  const e = w.useRef(t);
  return typeof ys == "function" ? ys(() => {
    e.current = t;
  }) : Dt(() => {
    e.current = t;
  }), w.useMemo(() => ((...r) => {
    var n;
    return (n = e.current) == null ? void 0 : n.call(e, ...r);
  }), []);
}
qf(sn, "useCallbackRef");
var Zf = Object.defineProperty, yt = (t, e) => Zf(t, "name", { value: e, configurable: !0 }), Oo = "dismissableLayer.update", Gf = "dismissableLayer.pointerDownOutside", Xf = "dismissableLayer.focusOutside", ws, Kd = w.createContext({
  layers: /* @__PURE__ */ new Set(),
  layersWithOutsidePointerEventsDisabled: /* @__PURE__ */ new Set(),
  branches: /* @__PURE__ */ new Set(),
  // Outside elements that belong to a layer's own dismiss affordance (eg, a
  // dialog overlay). Pressing them should dismiss the layer regardless of
  // whether or not they stop propagation.
  //
  // See https://github.com/radix-ui/primitives/issues/3346
  dismissableSurfaces: /* @__PURE__ */ new Set()
}), Jd = /* @__PURE__ */ w.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ yt(function(e, r) {
    const {
      disableOutsidePointerEvents: n = !1,
      deferPointerDownOutside: o = !1,
      onEscapeKeyDown: i,
      onPointerDownOutside: d,
      onFocusOutside: l,
      onInteractOutside: f,
      onDismiss: u,
      ...h
    } = e, b = w.useContext(Kd), [m, C] = w.useState(null), p = (m == null ? void 0 : m.ownerDocument) ?? (globalThis == null ? void 0 : globalThis.document), [, v] = w.useState({}), S = rr(r, C), E = Array.from(b.layers), [P] = [
      ...b.layersWithOutsidePointerEventsDisabled
    ].slice(-1), M = P ? E.indexOf(P) : -1, j = m ? E.indexOf(m) : -1, _ = b.layersWithOutsidePointerEventsDisabled.size > 0 || n, T = j >= M, R = w.useRef(!1), D = el(
      (B) => {
        d == null || d(B), f == null || f(B), B.defaultPrevented || u == null || u();
      },
      {
        ownerDocument: p,
        deferPointerDownOutside: o,
        isDeferredPointerDownOutsideRef: R,
        dismissableSurfaces: b.dismissableSurfaces,
        shouldHandlePointerDownOutside: w.useCallback(
          (B) => {
            if (!(B instanceof Node))
              return !1;
            const ce = [...b.branches].some(
              (q) => q.contains(B)
            );
            return T && !ce;
          },
          [b.branches, T]
        )
      }
    ), W = tl((B) => {
      if (o && R.current)
        return;
      const ce = B.target;
      [...b.branches].some((V) => V.contains(ce)) || (l == null || l(B), f == null || f(B), B.defaultPrevented || u == null || u());
    }, p), K = m ? j === E.length - 1 : !1, xe = sn((B) => {
      B.key === "Escape" && (B.isComposing || B.keyCode === 229 || (i == null || i(B), !B.defaultPrevented && u && (B.preventDefault(), u())));
    });
    return w.useEffect(() => {
      if (K)
        return p.addEventListener("keydown", xe, { capture: !0 }), () => p.removeEventListener("keydown", xe, { capture: !0 });
    }, [p, K, xe]), w.useEffect(() => {
      if (m)
        return n && (b.layersWithOutsidePointerEventsDisabled.size === 0 && (ws = p.body.style.pointerEvents, p.body.style.pointerEvents = "none"), b.layersWithOutsidePointerEventsDisabled.add(m)), b.layers.add(m), $o(), () => {
          n && (b.layersWithOutsidePointerEventsDisabled.delete(m), b.layersWithOutsidePointerEventsDisabled.size === 0 && (p.body.style.pointerEvents = ws));
        };
    }, [m, p, n, b]), w.useEffect(() => () => {
      m && (b.layers.delete(m), b.layersWithOutsidePointerEventsDisabled.delete(m), $o());
    }, [m, b]), w.useEffect(() => {
      const B = /* @__PURE__ */ yt(() => v({}), "handleUpdate");
      return document.addEventListener(Oo, B), () => document.removeEventListener(Oo, B);
    }, []), /* @__PURE__ */ a(
      vr.div,
      {
        ...h,
        ref: S,
        style: {
          pointerEvents: _ ? T ? "auto" : "none" : void 0,
          ...e.style
        },
        onFocusCapture: Wt(e.onFocusCapture, W.onFocusCapture),
        onBlurCapture: Wt(e.onBlurCapture, W.onBlurCapture),
        onPointerDownCapture: Wt(
          e.onPointerDownCapture,
          D.onPointerDownCapture
        )
      }
    );
  }, "DismissableLayer")
), ks = /* @__PURE__ */ yt(() => {
}, "NOOP_CLICK_LISTENER_FOR_IOS_SAFARI_TAPS");
function Qd() {
  const t = w.useContext(Kd), [e, r] = w.useState(null);
  return w.useEffect(() => {
    if (e)
      return t.dismissableSurfaces.add(e), e.addEventListener("click", ks), () => {
        t.dismissableSurfaces.delete(e), e.removeEventListener("click", ks);
      };
  }, [e, t.dismissableSurfaces]), r;
}
yt(Qd, "useDismissableLayerSurface");
var Yf = /* @__PURE__ */ yt(() => !0, "IS_TRUE");
function el(t, e) {
  const {
    ownerDocument: r = globalThis == null ? void 0 : globalThis.document,
    deferPointerDownOutside: n = !1,
    isDeferredPointerDownOutsideRef: o,
    dismissableSurfaces: i,
    shouldHandlePointerDownOutside: d = Yf
  } = e, l = sn(t), f = w.useRef(!1), u = w.useRef(!1), h = w.useRef(/* @__PURE__ */ new Map()), b = w.useRef((m) => {
  });
  return w.useEffect(() => {
    let m = !0;
    const C = /* @__PURE__ */ new Set();
    function p() {
      u.current = !1, o.current = !1, h.current.clear();
    }
    yt(p, "resetOutsideInteraction");
    function v() {
      return Array.from(h.current.values()).some(Boolean);
    }
    yt(v, "isOutsideInteractionIntercepted");
    function S(_) {
      if (!u.current)
        return;
      const T = _.target;
      if (T instanceof Node && [...i].some((D) => D.contains(T)) || h.current.set(_.type, !0), _.type === "click") {
        const D = window.setTimeout(() => {
          C.delete(D), u.current && b.current(_);
        }, 0);
        C.add(D);
      }
    }
    yt(S, "handleInteractionCapture");
    function E(_) {
      u.current && h.current.set(_.type, !1);
    }
    yt(E, "handleInteractionBubble");
    const P = /* @__PURE__ */ yt((_) => {
      if (_.target && !f.current) {
        let T = function() {
          r.removeEventListener("click", b.current);
          const D = v();
          p(), D || si(
            Gf,
            l,
            R,
            { discrete: !0 }
          );
        };
        if (yt(T, "handleAndDispatchPointerDownOutsideEvent"), !d(_.target)) {
          r.removeEventListener("click", b.current), p(), f.current = !1;
          return;
        }
        const R = { originalEvent: _ };
        u.current = !0, o.current = n && _.button === 0, h.current.clear(), !n || _.button !== 0 ? T() : (r.removeEventListener("click", b.current), b.current = (D) => {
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
    for (const _ of M)
      r.addEventListener(_, S, !0), r.addEventListener(_, E);
    const j = window.setTimeout(() => {
      C.delete(j), r.addEventListener("pointerdown", P);
    }, 0);
    return C.add(j), () => {
      m = !1, p();
      for (const _ of C)
        window.clearTimeout(_);
      r.removeEventListener("pointerdown", P), r.removeEventListener("click", b.current);
      for (const _ of M)
        r.removeEventListener(_, S, !0), r.removeEventListener(_, E);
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
    onPointerDownCapture: /* @__PURE__ */ yt(() => f.current = !0, "onPointerDownCapture")
  };
}
yt(el, "usePointerDownOutside");
function tl(t, e = globalThis == null ? void 0 : globalThis.document) {
  const r = sn(t), n = w.useRef(!1);
  return w.useEffect(() => {
    const o = /* @__PURE__ */ yt((i) => {
      i.target && !n.current && si(Xf, r, { originalEvent: i }, {
        discrete: !1
      });
    }, "handleFocus");
    return e.addEventListener("focusin", o), () => e.removeEventListener("focusin", o);
  }, [e, r]), {
    onFocusCapture: /* @__PURE__ */ yt(() => n.current = !0, "onFocusCapture"),
    onBlurCapture: /* @__PURE__ */ yt(() => n.current = !1, "onBlurCapture")
  };
}
yt(tl, "useFocusOutside");
function $o() {
  const t = new CustomEvent(Oo);
  document.dispatchEvent(t);
}
yt($o, "dispatchUpdate");
function si(t, e, r, { discrete: n }) {
  const o = r.originalEvent.target, i = new CustomEvent(t, { bubbles: !1, cancelable: !0, detail: r });
  e && o.addEventListener(t, e, { once: !0 }), n ? Yd(o, i) : o.dispatchEvent(i);
}
yt(si, "handleAndDispatchCustomEvent");
var Kf = Object.defineProperty, gt = (t, e) => Kf(t, "name", { value: e, configurable: !0 }), oo = "focusScope.autoFocusOnMount", io = "focusScope.autoFocusOnUnmount", Ns = { bubbles: !1, cancelable: !0 }, rl = /* @__PURE__ */ w.forwardRef(
  /* @__PURE__ */ gt(function(e, r) {
    const {
      loop: n = !1,
      trapped: o = !1,
      branches: i,
      onMountAutoFocus: d,
      onUnmountAutoFocus: l,
      ...f
    } = e, [u, h] = w.useState(null), b = sn(d), m = sn(l), C = w.useRef(null), p = rr(r, h), v = w.useRef(i);
    w.useEffect(() => {
      v.current = i;
    });
    const S = w.useCallback(
      (M) => {
        if (!M)
          return !1;
        if (u != null && u.contains(M))
          return !0;
        const j = v.current;
        return j ? j.some((_) => _.contains(M)) : !1;
      },
      [u]
    ), E = w.useRef({
      paused: !1,
      pause() {
        this.paused = !0;
      },
      resume() {
        this.paused = !1;
      }
    }).current;
    w.useEffect(() => {
      if (!o)
        return;
      function M(R) {
        if (E.paused || !u)
          return;
        const D = R.target;
        S(D) ? C.current = D : yr(C.current, { select: !0 });
      }
      gt(M, "handleFocusIn");
      function j(R) {
        if (E.paused || !u)
          return;
        const D = R.relatedTarget;
        D !== null && (S(D) || yr(C.current, { select: !0 }));
      }
      gt(j, "handleFocusOut");
      function _(R) {
        if (document.activeElement === document.body && !S(C.current)) {
          for (const W of R)
            if (W.removedNodes.length > 0) {
              yr(u);
              return;
            }
        }
      }
      gt(_, "handleMutations"), document.addEventListener("focusin", M), document.addEventListener("focusout", j);
      const T = new MutationObserver(_);
      return u && T.observe(u, { childList: !0, subtree: !0 }), () => {
        document.removeEventListener("focusin", M), document.removeEventListener("focusout", j), T.disconnect();
      };
    }, [o, u, E.paused, S]), w.useEffect(() => {
      if (u) {
        Cs.add(E);
        const M = document.activeElement;
        if (!u.contains(M)) {
          const _ = new CustomEvent(oo, Ns);
          u.addEventListener(oo, b), u.dispatchEvent(_), _.defaultPrevented || (ol(cl(ci(u)), { select: !0 }), document.activeElement === M && yr(u));
        }
        return () => {
          u.removeEventListener(oo, b);
          const _ = u.ownerDocument, T = CustomEvent;
          setTimeout(() => {
            const R = new T(io, Ns);
            u.addEventListener(io, m), u.dispatchEvent(R), R.defaultPrevented || yr(M ?? _.body, { select: !0 }), u.removeEventListener(io, m), Cs.remove(E);
          }, 0);
        };
      }
    }, [u, b, m, E]);
    const P = w.useCallback(
      (M) => {
        if (!n && !o || E.paused || M.nativeEvent.isComposing || M.keyCode === 229)
          return;
        const j = M.key === "Tab" && !M.altKey && !M.ctrlKey && !M.metaKey, _ = document.activeElement;
        if (j && _) {
          const T = M.currentTarget, [R, D] = il(T);
          R && D ? !M.shiftKey && _ === D ? (M.preventDefault(), n && yr(R, { select: !0 })) : M.shiftKey && _ === R && (M.preventDefault(), n && yr(D, { select: !0 })) : _ === T && M.preventDefault();
        }
      },
      [n, o, E.paused]
    );
    return /* @__PURE__ */ a(vr.div, { tabIndex: -1, ...f, ref: p, onKeyDown: P });
  }, "FocusScope")
), nl = w.createContext(null);
function di({ registry: t, children: e }) {
  return t ? /* @__PURE__ */ a(nl.Provider, { value: t, children: e }) : e;
}
gt(di, "FocusScopeBranchProvider");
function li() {
  const [t, e] = w.useState([]), r = w.useMemo(
    () => ({
      add: /* @__PURE__ */ gt((n) => e((o) => o.includes(n) ? o : [...o, n]), "add"),
      remove: /* @__PURE__ */ gt((n) => e((o) => o.filter((i) => i !== n)), "remove")
    }),
    []
  );
  return { nodes: t, registry: r };
}
gt(li, "useFocusScopeBranchRegistry");
function al(t) {
  const e = w.useContext(nl);
  w.useEffect(() => {
    if (!(!t || !e))
      return e.add(t), () => e.remove(t);
  }, [t, e]);
}
gt(al, "useFocusScopeBranch");
function ol(t, { select: e = !1 } = {}) {
  const r = document.activeElement;
  for (const n of t)
    if (yr(n, { select: e }), document.activeElement !== r) return;
}
gt(ol, "focusFirst");
function il(t) {
  const e = ci(t), r = Mo(e, t), n = Mo(e.reverse(), t);
  return [r, n];
}
gt(il, "getTabbableEdges");
function ci(t) {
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
gt(ci, "getTabbableCandidates");
function Mo(t, e) {
  const r = typeof e.checkVisibility == "function" && e.checkVisibility({ checkVisibilityCSS: !0 });
  for (const n of t)
    if (!(r ? !n.checkVisibility({ checkVisibilityCSS: !0 }) : sl(n, { upTo: e })))
      return n;
}
gt(Mo, "findVisible");
function sl(t, { upTo: e }) {
  if (getComputedStyle(t).visibility === "hidden") return !0;
  for (; t; ) {
    if (e !== void 0 && t === e) return !1;
    if (getComputedStyle(t).display === "none") return !0;
    t = t.parentElement;
  }
  return !1;
}
gt(sl, "isHidden");
function dl(t) {
  return t.tagName === "INPUT" && typeof t.select == "function";
}
gt(dl, "isSelectableInput");
function yr(t, { select: e = !1 } = {}) {
  if (t && t.focus) {
    const n = (t.ownerDocument ?? document).activeElement;
    t.focus({ preventScroll: !0 }), t !== n && dl(t) && e && t.select();
  }
}
gt(yr, "focus");
var Cs = ll();
function ll() {
  let t = [];
  return {
    add(e) {
      const r = t[0];
      e !== r && (r == null || r.pause()), t = Bo(t, e), t.unshift(e);
    },
    remove(e) {
      var r;
      t = Bo(t, e), (r = t[0]) == null || r.resume();
    }
  };
}
gt(ll, "createFocusScopesStack");
function Bo(t, e) {
  const r = [...t], n = r.indexOf(e);
  return n !== -1 && r.splice(n, 1), r;
}
gt(Bo, "arrayRemove");
function cl(t) {
  return t.filter((e) => e.tagName !== "A");
}
gt(cl, "removeLinks");
var Jf = Object.defineProperty, Qf = (t, e) => Jf(t, "name", { value: e, configurable: !0 }), ul = /* @__PURE__ */ w.forwardRef(
  /* @__PURE__ */ Qf(function(e, r) {
    var f;
    const { container: n, ...o } = e, [i, d] = w.useState(!1);
    Dt(() => d(!0), []);
    const l = n || i && ((f = globalThis == null ? void 0 : globalThis.document) == null ? void 0 : f.body);
    return l ? ei.createPortal(/* @__PURE__ */ a(vr.div, { ...o, ref: r }), l) : null;
  }, "Portal")
), em = Object.defineProperty, Er = (t, e) => em(t, "name", { value: e, configurable: !0 });
function fl(t, e) {
  return w.useReducer((r, n) => e[r][n] ?? r, t);
}
Er(fl, "useStateMachine");
var Jn = /* @__PURE__ */ Er((t) => {
  const { present: e, children: r } = t, n = ml(e), o = typeof r == "function" ? r({ present: n.isPresent }) : w.Children.only(r), i = pl(n.ref, hl(o));
  return typeof r == "function" || n.isPresent ? w.cloneElement(o, { ref: i }) : null;
}, "Presence");
function ml(t) {
  const [e, r] = w.useState(), n = w.useRef(null), o = w.useRef(t), i = w.useRef("none"), d = w.useRef(void 0), l = t ? "mounted" : "unmounted", [f, u] = fl(l, {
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
  return w.useEffect(() => {
    f === "mounted" ? (i.current = d.current ?? bn(n.current), d.current = void 0) : i.current = "none";
  }, [f]), Dt(() => {
    const h = n.current, b = o.current;
    if (b !== t) {
      const C = i.current, p = bn(h);
      t ? (d.current = p, u("MOUNT")) : p === "none" || (h == null ? void 0 : h.display) === "none" ? u("UNMOUNT") : u(b && C !== p ? "ANIMATION_OUT" : "UNMOUNT"), o.current = t;
    }
  }, [t, u]), Dt(() => {
    if (e) {
      let h;
      const b = e.ownerDocument.defaultView ?? window, m = /* @__PURE__ */ Er((p) => {
        const S = bn(n.current).includes(CSS.escape(p.animationName));
        if (p.target === e && S && (u("ANIMATION_END"), !o.current)) {
          const E = e.style.animationFillMode;
          e.style.animationFillMode = "forwards", h = b.setTimeout(() => {
            e.style.animationFillMode === "forwards" && (e.style.animationFillMode = E);
          });
        }
      }, "handleAnimationEnd"), C = /* @__PURE__ */ Er((p) => {
        p.target === e && (i.current = bn(n.current));
      }, "handleAnimationStart");
      return e.addEventListener("animationstart", C), e.addEventListener("animationcancel", m), e.addEventListener("animationend", m), () => {
        b.clearTimeout(h), e.removeEventListener("animationstart", C), e.removeEventListener("animationcancel", m), e.removeEventListener("animationend", m);
      };
    } else
      u("ANIMATION_END");
  }, [e, u]), {
    isPresent: ["mounted", "unmountSuspended"].includes(f),
    ref: w.useCallback((h) => {
      if (h) {
        const b = getComputedStyle(h);
        n.current = b, d.current = bn(b);
      } else
        n.current = null;
      r(h);
    }, [])
  };
}
Er(ml, "usePresence");
function jo(t, e) {
  if (typeof t == "function")
    return t(e);
  t != null && (t.current = e);
}
Er(jo, "setRef");
function pl(...t) {
  const e = w.useRef(t);
  return e.current = t, w.useCallback((r) => {
    const n = e.current;
    let o = !1;
    const i = n.map((d) => {
      const l = jo(d, r);
      return !o && typeof l == "function" && (o = !0), l;
    });
    if (o)
      return () => {
        for (let d = 0; d < i.length; d++) {
          const l = i[d];
          typeof l == "function" ? l() : jo(n[d], null);
        }
      };
  }, []);
}
Er(pl, "useStableComposedRefs");
function bn(t) {
  return (t == null ? void 0 : t.animationName) || "none";
}
Er(bn, "getAnimationName");
function hl(t) {
  var n, o;
  let e = (n = Object.getOwnPropertyDescriptor(t.props, "ref")) == null ? void 0 : n.get, r = e && "isReactWarning" in e && e.isReactWarning;
  return r ? t.ref : (e = (o = Object.getOwnPropertyDescriptor(t, "ref")) == null ? void 0 : o.get, r = e && "isReactWarning" in e && e.isReactWarning, r ? t.props.ref : t.props.ref || t.ref);
}
Er(hl, "getElementRef");
var tm = Object.defineProperty, ui = (t, e) => tm(t, "name", { value: e, configurable: !0 }), na = 0, sr = null;
function rm(t) {
  return Ua(), t.children;
}
ui(rm, "FocusGuards");
function Ua() {
  w.useEffect(() => {
    sr || (sr = { start: Do(), end: Do() });
    const { start: t, end: e } = sr;
    return document.body.firstElementChild !== t && document.body.insertAdjacentElement("afterbegin", t), document.body.lastElementChild !== e && document.body.insertAdjacentElement("beforeend", e), na++, () => {
      na === 1 && (sr == null || sr.start.remove(), sr == null || sr.end.remove(), sr = null), na = Math.max(0, na - 1);
    };
  }, []);
}
ui(Ua, "useFocusGuards");
function Do() {
  const t = document.createElement("span");
  return t.setAttribute("data-radix-focus-guard", ""), t.tabIndex = 0, t.style.outline = "none", t.style.opacity = "0", t.style.position = "fixed", t.style.pointerEvents = "none", t;
}
ui(Do, "createFocusGuard");
var lr = function() {
  return lr = Object.assign || function(e) {
    for (var r, n = 1, o = arguments.length; n < o; n++) {
      r = arguments[n];
      for (var i in r) Object.prototype.hasOwnProperty.call(r, i) && (e[i] = r[i]);
    }
    return e;
  }, lr.apply(this, arguments);
};
function vl(t, e) {
  var r = {};
  for (var n in t) Object.prototype.hasOwnProperty.call(t, n) && e.indexOf(n) < 0 && (r[n] = t[n]);
  if (t != null && typeof Object.getOwnPropertySymbols == "function")
    for (var o = 0, n = Object.getOwnPropertySymbols(t); o < n.length; o++)
      e.indexOf(n[o]) < 0 && Object.prototype.propertyIsEnumerable.call(t, n[o]) && (r[n[o]] = t[n[o]]);
  return r;
}
function nm(t, e, r) {
  if (r || arguments.length === 2) for (var n = 0, o = e.length, i; n < o; n++)
    (i || !(n in e)) && (i || (i = Array.prototype.slice.call(e, 0, n)), i[n] = e[n]);
  return t.concat(i || Array.prototype.slice.call(e));
}
var fa = "right-scroll-bar-position", ma = "width-before-scroll-bar", am = "with-scroll-bars-hidden", om = "--removed-body-scroll-bar-size";
function so(t, e) {
  return typeof t == "function" ? t(e) : t && (t.current = e), t;
}
function im(t, e) {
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
var sm = typeof window < "u" ? w.useLayoutEffect : w.useEffect, _s = /* @__PURE__ */ new WeakMap();
function dm(t, e) {
  var r = im(null, function(n) {
    return t.forEach(function(o) {
      return so(o, n);
    });
  });
  return sm(function() {
    var n = _s.get(r);
    if (n) {
      var o = new Set(n), i = new Set(t), d = r.current;
      o.forEach(function(l) {
        i.has(l) || so(l, null);
      }), i.forEach(function(l) {
        o.has(l) || so(l, d);
      });
    }
    _s.set(r, t);
  }, [t]), r;
}
function lm(t) {
  return t;
}
function cm(t, e) {
  e === void 0 && (e = lm);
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
function um(t) {
  t === void 0 && (t = {});
  var e = cm(null);
  return e.options = lr({ async: !0, ssr: !1 }, t), e;
}
var bl = function(t) {
  var e = t.sideCar, r = vl(t, ["sideCar"]);
  if (!e)
    throw new Error("Sidecar: please provide `sideCar` property to import the right car");
  var n = e.read();
  if (!n)
    throw new Error("Sidecar medium not found");
  return w.createElement(n, lr({}, r));
};
bl.isSideCarExport = !0;
function fm(t, e) {
  return t.useMedium(e), bl;
}
var gl = um(), lo = function() {
}, Va = w.forwardRef(function(t, e) {
  var r = w.useRef(null), n = w.useState({
    onScrollCapture: lo,
    onWheelCapture: lo,
    onTouchMoveCapture: lo
  }), o = n[0], i = n[1], d = t.forwardProps, l = t.children, f = t.className, u = t.removeScrollBar, h = t.enabled, b = t.shards, m = t.sideCar, C = t.noRelative, p = t.noIsolation, v = t.inert, S = t.allowPinchZoom, E = t.as, P = E === void 0 ? "div" : E, M = t.gapMode, j = vl(t, ["forwardProps", "children", "className", "removeScrollBar", "enabled", "shards", "sideCar", "noRelative", "noIsolation", "inert", "allowPinchZoom", "as", "gapMode"]), _ = m, T = dm([r, e]), R = lr(lr({}, j), o);
  return w.createElement(
    w.Fragment,
    null,
    h && w.createElement(_, { sideCar: gl, removeScrollBar: u, shards: b, noRelative: C, noIsolation: p, inert: v, setCallbacks: i, allowPinchZoom: !!S, lockRef: r, gapMode: M }),
    d ? w.cloneElement(w.Children.only(l), lr(lr({}, R), { ref: T })) : w.createElement(P, lr({}, R, { className: f, ref: T }), l)
  );
});
Va.defaultProps = {
  enabled: !0,
  removeScrollBar: !0,
  inert: !1
};
Va.classNames = {
  fullWidth: ma,
  zeroRight: fa
};
var mm = function() {
  if (typeof __webpack_nonce__ < "u")
    return __webpack_nonce__;
};
function pm() {
  if (!document)
    return null;
  var t = document.createElement("style");
  t.type = "text/css";
  var e = mm();
  return e && t.setAttribute("nonce", e), t;
}
function hm(t, e) {
  t.styleSheet ? t.styleSheet.cssText = e : t.appendChild(document.createTextNode(e));
}
function vm(t) {
  var e = document.head || document.getElementsByTagName("head")[0];
  e.appendChild(t);
}
var bm = function() {
  var t = 0, e = null;
  return {
    add: function(r) {
      t == 0 && (e = pm()) && (hm(e, r), vm(e)), t++;
    },
    remove: function() {
      t--, !t && e && (e.parentNode && e.parentNode.removeChild(e), e = null);
    }
  };
}, gm = function() {
  var t = bm();
  return function(e, r) {
    w.useEffect(function() {
      return t.add(e), function() {
        t.remove();
      };
    }, [e && r]);
  };
}, xl = function() {
  var t = gm(), e = function(r) {
    var n = r.styles, o = r.dynamic;
    return t(n, o), null;
  };
  return e;
}, xm = {
  left: 0,
  top: 0,
  right: 0,
  gap: 0
}, co = function(t) {
  return parseInt(t || "", 10) || 0;
}, ym = function(t) {
  var e = window.getComputedStyle(document.body), r = e[t === "padding" ? "paddingLeft" : "marginLeft"], n = e[t === "padding" ? "paddingTop" : "marginTop"], o = e[t === "padding" ? "paddingRight" : "marginRight"];
  return [co(r), co(n), co(o)];
}, wm = function(t) {
  if (t === void 0 && (t = "margin"), typeof window > "u")
    return xm;
  var e = ym(t), r = document.documentElement.clientWidth, n = window.innerWidth;
  return {
    left: e[0],
    top: e[1],
    right: e[2],
    gap: Math.max(0, n - r + e[2] - e[0])
  };
}, km = xl(), wn = "data-scroll-locked", Nm = function(t, e, r, n) {
  var o = t.left, i = t.top, d = t.right, l = t.gap;
  return r === void 0 && (r = "margin"), `
  .`.concat(am, ` {
   overflow: hidden `).concat(n, `;
   padding-right: `).concat(l, "px ").concat(n, `;
  }
  body[`).concat(wn, `] {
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
  
  .`).concat(fa, ` {
    right: `).concat(l, "px ").concat(n, `;
  }
  
  .`).concat(ma, ` {
    margin-right: `).concat(l, "px ").concat(n, `;
  }
  
  .`).concat(fa, " .").concat(fa, ` {
    right: 0 `).concat(n, `;
  }
  
  .`).concat(ma, " .").concat(ma, ` {
    margin-right: 0 `).concat(n, `;
  }
  
  body[`).concat(wn, `] {
    `).concat(om, ": ").concat(l, `px;
  }
`);
}, Ss = function() {
  var t = parseInt(document.body.getAttribute(wn) || "0", 10);
  return isFinite(t) ? t : 0;
}, Cm = function() {
  w.useEffect(function() {
    return document.body.setAttribute(wn, (Ss() + 1).toString()), function() {
      var t = Ss() - 1;
      t <= 0 ? document.body.removeAttribute(wn) : document.body.setAttribute(wn, t.toString());
    };
  }, []);
}, _m = function(t) {
  var e = t.noRelative, r = t.noImportant, n = t.gapMode, o = n === void 0 ? "margin" : n;
  Cm();
  var i = w.useMemo(function() {
    return wm(o);
  }, [o]);
  return w.createElement(km, { styles: Nm(i, !e, o, r ? "" : "!important") });
}, Lo = !1;
if (typeof window < "u")
  try {
    var aa = Object.defineProperty({}, "passive", {
      get: function() {
        return Lo = !0, !0;
      }
    });
    window.addEventListener("test", aa, aa), window.removeEventListener("test", aa, aa);
  } catch {
    Lo = !1;
  }
var pn = Lo ? { passive: !1 } : !1, Sm = function(t) {
  return t.tagName === "TEXTAREA";
}, yl = function(t, e) {
  if (!(t instanceof Element))
    return !1;
  var r = window.getComputedStyle(t);
  return (
    // not-not-scrollable
    r[e] !== "hidden" && // contains scroll inside self
    !(r.overflowY === r.overflowX && !Sm(t) && r[e] === "visible")
  );
}, Em = function(t) {
  return yl(t, "overflowY");
}, Tm = function(t) {
  return yl(t, "overflowX");
}, Es = function(t, e) {
  var r = e.ownerDocument, n = e;
  do {
    typeof ShadowRoot < "u" && n instanceof ShadowRoot && (n = n.host);
    var o = wl(t, n);
    if (o) {
      var i = kl(t, n), d = i[1], l = i[2];
      if (d > l)
        return !0;
    }
    n = n.parentNode;
  } while (n && n !== r.body);
  return !1;
}, Am = function(t) {
  var e = t.scrollTop, r = t.scrollHeight, n = t.clientHeight;
  return [
    e,
    r,
    n
  ];
}, Pm = function(t) {
  var e = t.scrollLeft, r = t.scrollWidth, n = t.clientWidth;
  return [
    e,
    r,
    n
  ];
}, wl = function(t, e) {
  return t === "v" ? Em(e) : Tm(e);
}, kl = function(t, e) {
  return t === "v" ? Am(e) : Pm(e);
}, Rm = function(t, e) {
  return t === "h" && e === "rtl" ? -1 : 1;
}, Im = function(t, e, r, n, o) {
  var i = Rm(t, window.getComputedStyle(e).direction), d = i * n, l = r.target, f = e.contains(l), u = !1, h = d > 0, b = 0, m = 0;
  do {
    if (!l)
      break;
    var C = kl(t, l), p = C[0], v = C[1], S = C[2], E = v - S - i * p;
    (p || E) && wl(t, l) && (b += E, m += p);
    var P = l.parentNode;
    l = P && P.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? P.host : P;
  } while (
    // portaled content
    !f && l !== document.body || // self content
    f && (e.contains(l) || e === l)
  );
  return (h && Math.abs(b) < 1 || !h && Math.abs(m) < 1) && (u = !0), u;
}, oa = function(t) {
  return "changedTouches" in t ? [t.changedTouches[0].clientX, t.changedTouches[0].clientY] : [0, 0];
}, Ts = function(t) {
  return [t.deltaX, t.deltaY];
}, As = function(t) {
  return t && "current" in t ? t.current : t;
}, Om = function(t, e) {
  return t[0] === e[0] && t[1] === e[1];
}, $m = function(t) {
  return `
  .block-interactivity-`.concat(t, ` {pointer-events: none;}
  .allow-interactivity-`).concat(t, ` {pointer-events: all;}
`);
}, Mm = 0, hn = [];
function Bm(t) {
  var e = w.useRef([]), r = w.useRef([0, 0]), n = w.useRef(), o = w.useState(Mm++)[0], i = w.useState(xl)[0], d = w.useRef(t);
  w.useEffect(function() {
    d.current = t;
  }, [t]), w.useEffect(function() {
    if (t.inert) {
      document.body.classList.add("block-interactivity-".concat(o));
      var v = nm([t.lockRef.current], (t.shards || []).map(As), !0).filter(Boolean);
      return v.forEach(function(S) {
        return S.classList.add("allow-interactivity-".concat(o));
      }), function() {
        document.body.classList.remove("block-interactivity-".concat(o)), v.forEach(function(S) {
          return S.classList.remove("allow-interactivity-".concat(o));
        });
      };
    }
  }, [t.inert, t.lockRef.current, t.shards]);
  var l = w.useCallback(function(v, S) {
    if ("touches" in v && v.touches.length === 2 || v.type === "wheel" && v.ctrlKey)
      return !d.current.allowPinchZoom;
    var E = oa(v), P = r.current, M = "deltaX" in v ? v.deltaX : P[0] - E[0], j = "deltaY" in v ? v.deltaY : P[1] - E[1], _, T = v.target, R = Math.abs(M) > Math.abs(j) ? "h" : "v";
    if ("touches" in v && R === "h" && T.type === "range")
      return !1;
    var D = window.getSelection(), W = D && D.anchorNode, K = W ? W === T || W.contains(T) : !1;
    if (K)
      return !1;
    var xe = Es(R, T);
    if (!xe)
      return !0;
    if (xe ? _ = R : (_ = R === "v" ? "h" : "v", xe = Es(R, T)), !xe)
      return !1;
    if (!n.current && "changedTouches" in v && (M || j) && (n.current = _), !_)
      return !0;
    var B = n.current || _;
    return Im(B, S, v, B === "h" ? M : j);
  }, []), f = w.useCallback(function(v) {
    var S = v;
    if (!(!hn.length || hn[hn.length - 1] !== i)) {
      var E = "deltaY" in S ? Ts(S) : oa(S), P = e.current.filter(function(_) {
        return _.name === S.type && (_.target === S.target || S.target === _.shadowParent) && Om(_.delta, E);
      })[0];
      if (P && P.should) {
        S.cancelable && S.preventDefault();
        return;
      }
      if (!P) {
        var M = (d.current.shards || []).map(As).filter(Boolean).filter(function(_) {
          return _.contains(S.target);
        }), j = M.length > 0 ? l(S, M[0]) : !d.current.noIsolation;
        j && S.cancelable && S.preventDefault();
      }
    }
  }, []), u = w.useCallback(function(v, S, E, P) {
    var M = { name: v, delta: S, target: E, should: P, shadowParent: jm(E) };
    e.current.push(M), setTimeout(function() {
      e.current = e.current.filter(function(j) {
        return j !== M;
      });
    }, 1);
  }, []), h = w.useCallback(function(v) {
    r.current = oa(v), n.current = void 0;
  }, []), b = w.useCallback(function(v) {
    u(v.type, Ts(v), v.target, l(v, t.lockRef.current));
  }, []), m = w.useCallback(function(v) {
    u(v.type, oa(v), v.target, l(v, t.lockRef.current));
  }, []);
  w.useEffect(function() {
    return hn.push(i), t.setCallbacks({
      onScrollCapture: b,
      onWheelCapture: b,
      onTouchMoveCapture: m
    }), document.addEventListener("wheel", f, pn), document.addEventListener("touchmove", f, pn), document.addEventListener("touchstart", h, pn), function() {
      hn = hn.filter(function(v) {
        return v !== i;
      }), document.removeEventListener("wheel", f, pn), document.removeEventListener("touchmove", f, pn), document.removeEventListener("touchstart", h, pn);
    };
  }, []);
  var C = t.removeScrollBar, p = t.inert;
  return w.createElement(
    w.Fragment,
    null,
    p ? w.createElement(i, { styles: $m(o) }) : null,
    C ? w.createElement(_m, { noRelative: t.noRelative, gapMode: t.gapMode }) : null
  );
}
function jm(t) {
  for (var e = null; t !== null; )
    t instanceof ShadowRoot && (e = t.host, t = t.host), t = t.parentNode;
  return e;
}
const Dm = fm(gl, Bm);
var fi = w.forwardRef(function(t, e) {
  return w.createElement(Va, lr({}, t, { ref: e, sideCar: Dm }));
});
fi.classNames = Va.classNames;
var Lm = Object.defineProperty, Ar = (t, e) => Lm(t, "name", { value: e, configurable: !0 }), Mn = /* @__PURE__ */ new WeakMap(), ia = /* @__PURE__ */ new WeakMap(), uo = 0, fo = /* @__PURE__ */ new Map(), zm = /* @__PURE__ */ new Set([
  //
  "link",
  "meta",
  "noscript",
  "script",
  "style",
  "template"
]), Fm = "[aria-live], [data-radix-aria-hidden-exclude]", zo = "radix-aria-hidden-exclude-mount", Fo = "radix-aria-hidden-exclude-unmount";
function Um(t) {
  t.dispatchEvent(new Event(zo, { bubbles: !0, composed: !0 }));
}
Ar(Um, "notifyExcludedElementMounted");
function Vm(t) {
  t.dispatchEvent(
    new Event(Fo, { bubbles: !0, composed: !0 })
  );
}
Ar(Vm, "notifyExcludedElementUnmounting");
function mi(t) {
  return t && (t.host || mi(t.parentNode));
}
Ar(mi, "unwrapHost");
function Nl(t, e) {
  const r = /* @__PURE__ */ new Set();
  for (const n of e)
    if (t.contains(n))
      r.add(n);
    else {
      const o = mi(n);
      o && t.contains(o) && r.add(o);
    }
  return r;
}
Ar(Nl, "correctTargets");
function pi(t, e, r, n) {
  const o = Nl(e, t), i = fo.get(r) ?? /* @__PURE__ */ new WeakMap();
  fo.set(r, i);
  const d = /* @__PURE__ */ new Set(), l = /* @__PURE__ */ new WeakSet(), f = new Set(o);
  for (const _ of e.querySelectorAll(Fm))
    f.add(_);
  let u = /* @__PURE__ */ new Set(), h = /* @__PURE__ */ new Set(), b = !1;
  return m(e, f), uo++, e.addEventListener(zo, E), e.addEventListener(Fo, P), () => {
    b = !0, e.removeEventListener(zo, E), e.removeEventListener(Fo, P);
    for (const _ of d)
      p(_);
    uo--, uo || (Mn = /* @__PURE__ */ new WeakMap(), ia = /* @__PURE__ */ new WeakMap(), fo.clear());
  };
  function m(_, T) {
    u = /* @__PURE__ */ new Set(), h = new Set(f);
    for (const R of T)
      M(R);
    j(_), u.clear(), h.clear();
  }
  function C(_) {
    const T = _.getAttribute(n), R = n === "inert" ? T !== null : T !== null && T !== "false", D = (Mn.get(_) || 0) + 1, W = (i.get(_) || 0) + 1;
    Mn.set(_, D), i.set(_, W), d.add(_), D === 1 && R && ia.set(_, !0), W === 1 && _.setAttribute(r, "true"), R || _.setAttribute(n, "true");
  }
  function p(_) {
    const T = Mn.get(_) - 1, R = i.get(_) - 1;
    Mn.set(_, T), i.set(_, R), d.delete(_), T || (ia.has(_) || _.removeAttribute(n), ia.delete(_)), R || _.removeAttribute(r);
  }
  function v(_) {
    for (const T of f)
      if (_.contains(T))
        return !0;
    return !1;
  }
  function S(_) {
    for (const T of f)
      if (T.contains(_))
        return !0;
    return !1;
  }
  function E(_) {
    const T = _.target;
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
  function P(_) {
    const T = _.target;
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
      for (const K of R)
        if (K.isConnected) {
          if (v(K) || S(K))
            break;
          l.has(K) && (W = K);
        }
      if (W) {
        for (const K of d)
          W.contains(K) && p(K);
        C(W);
      }
    });
  }
  function M(_) {
    !_ || u.has(_) || (u.add(_), M(_.parentNode));
  }
  function j(_) {
    if (!(!_ || h.has(_))) {
      l.add(_);
      for (const T of _.children)
        if (!zm.has(T.localName))
          if (u.has(T))
            j(T);
          else
            try {
              C(T);
            } catch {
            }
    }
  }
}
Ar(pi, "applyAttributeToOthers");
function Ha(t, e, r = "data-aria-hidden") {
  return pi(t, e, r, "aria-hidden");
}
Ar(Ha, "hideOthers");
function Cl(t, e, r = "data-inert-ed") {
  return pi(t, e, r, "inert");
}
Ar(Cl, "inertOthers");
function _l() {
  return typeof HTMLElement < "u" && HTMLElement.prototype.hasOwnProperty("inert");
}
Ar(_l, "supportsInert");
function Hm(t, e, r = "data-suppressed") {
  return (_l() ? Cl : Ha)(t, e, r);
}
Ar(Hm, "suppressOthers");
var Wm = Object.defineProperty, Ft = (t, e) => Wm(t, "name", { value: e, configurable: !0 }), hi = "Dialog", [Sl, bg] = /* @__PURE__ */ za(hi), [qm, Pr] = Sl(hi), Kt = /* @__PURE__ */ Ft((t) => {
  const {
    __scopeDialog: e,
    children: r,
    open: n,
    defaultOpen: o,
    onOpenChange: i,
    modal: d = !0
  } = t, l = w.useRef(null), f = w.useRef(null), { nodes: u, registry: h } = li(), [b, m] = oi({
    prop: n,
    defaultProp: o ?? !1,
    onChange: i,
    caller: hi
  }), C = yn(), p = yn(), [v, S] = w.useState(C), [E, P] = w.useState(p), [M, j] = w.useState(() => /* @__PURE__ */ new Set()), [_, T] = w.useState(0);
  return /* @__PURE__ */ a(
    qm,
    {
      scope: e,
      triggerRef: l,
      contentRef: f,
      contentId: E || p,
      setContentId: P,
      titleId: v || C,
      setTitleId: S,
      descriptionIds: M,
      setDescriptionIds: j,
      titlePresent: _ > 0,
      descriptionPresent: M.size > 0,
      setTitleCount: T,
      open: b,
      onOpenChange: m,
      onOpenToggle: w.useCallback(() => m((R) => !R), [m]),
      modal: d,
      branchNodes: u,
      branchRegistry: h,
      children: r
    }
  );
}, "Dialog"), El = "DialogPortal", [Zm, Tl] = Sl(El, {
  forceMount: void 0
}), Jt = /* @__PURE__ */ Ft((t) => {
  const { __scopeDialog: e, forceMount: r, children: n, container: o } = t, i = Pr(El, e);
  return /* @__PURE__ */ a(Zm, { scope: e, forceMount: r, children: w.Children.map(n, (d) => /* @__PURE__ */ a(Jn, { present: r || i.open, children: /* @__PURE__ */ a(ul, { asChild: !0, container: o, children: d }) })) });
}, "DialogPortal"), Uo = "DialogOverlay", Qt = /* @__PURE__ */ w.forwardRef(
  /* @__PURE__ */ Ft(function(e, r) {
    const n = Tl(Uo, e.__scopeDialog), { forceMount: o = n.forceMount, ...i } = e, d = Pr(Uo, e.__scopeDialog);
    return d.modal ? /* @__PURE__ */ a(Jn, { present: o || d.open, children: /* @__PURE__ */ a(Xm, { ...i, ref: r }) }) : null;
  }, "DialogOverlay")
), Gm = /* @__PURE__ */ Fa("DialogOverlay.RemoveScroll"), Xm = /* @__PURE__ */ w.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ Ft(function(e, r) {
    const { __scopeDialog: n, ...o } = e, i = Pr(Uo, n), d = Qd(), l = rr(r, d);
    return (
      // Make sure `Content` is scrollable even when it doesn't live inside
      // `RemoveScroll` (eg. when `Overlay` and `Content` are siblings). Nested
      // layers are registered as branches and added as shards so they remain
      // scrollable too. See https://github.com/radix-ui/primitives/issues/3423
      /* @__PURE__ */ a(
        fi,
        {
          as: Gm,
          allowPinchZoom: !0,
          shards: w.useMemo(
            () => [i.contentRef, ...i.branchNodes.map((f) => ({ current: f }))],
            [i.contentRef, i.branchNodes]
          ),
          children: /* @__PURE__ */ a(
            vr.div,
            {
              "data-state": vi(i.open),
              ...o,
              ref: l,
              style: { pointerEvents: "auto", ...o.style }
            }
          )
        }
      )
    );
  }, "DialogOverlayImpl")
), Un = "DialogContent", er = /* @__PURE__ */ w.forwardRef(
  /* @__PURE__ */ Ft(function(e, r) {
    const n = Tl(Un, e.__scopeDialog), { forceMount: o = n.forceMount, ...i } = e, d = Pr(Un, e.__scopeDialog);
    return /* @__PURE__ */ a(Jn, { present: o || d.open, children: d.modal ? /* @__PURE__ */ a(Ym, { ...i, ref: r }) : /* @__PURE__ */ a(Km, { ...i, ref: r }) });
  }, "DialogContent")
), Ym = /* @__PURE__ */ w.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ Ft(function(e, r) {
    const n = Pr(Un, e.__scopeDialog), o = w.useRef(null), i = rr(r, n.contentRef, o);
    return w.useEffect(() => {
      const d = o.current;
      if (d) {
        const l = d.ownerDocument;
        return Ha(/* @__PURE__ */ new Set([d]), l.body);
      }
    }, []), /* @__PURE__ */ a(
      Al,
      {
        ...e,
        ref: i,
        trapFocus: n.open,
        disableOutsidePointerEvents: n.open,
        onCloseAutoFocus: Wt(e.onCloseAutoFocus, (d) => {
          var l;
          d.preventDefault(), (l = n.triggerRef.current) == null || l.focus();
        }),
        onPointerDownOutside: Wt(e.onPointerDownOutside, (d) => {
          const l = d.detail.originalEvent, f = l.button === 0 && l.ctrlKey === !0;
          (l.button === 2 || f) && d.preventDefault();
        }),
        onFocusOutside: Wt(
          e.onFocusOutside,
          (d) => d.preventDefault()
        )
      }
    );
  }, "DialogContentModal")
), Km = /* @__PURE__ */ w.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ Ft(function(e, r) {
    const n = Pr(Un, e.__scopeDialog), o = w.useRef(!1), i = w.useRef(!1);
    return /* @__PURE__ */ a(
      Al,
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
), Al = /* @__PURE__ */ w.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ Ft(function(e, r) {
    const {
      __scopeDialog: n,
      trapFocus: o,
      onOpenAutoFocus: i,
      onCloseAutoFocus: d,
      "aria-describedby": l,
      children: f,
      id: u,
      ...h
    } = e, b = Pr(Un, n);
    Ua();
    const { setContentId: m } = b;
    return Dt(() => (m(bi(u) || void 0), () => m(void 0)), [u, m]), /* @__PURE__ */ a(di, { registry: b.branchRegistry, children: /* @__PURE__ */ a(
      rl,
      {
        asChild: !0,
        loop: !0,
        trapped: o,
        branches: b.branchNodes,
        onMountAutoFocus: i,
        onUnmountAutoFocus: d,
        children: /* @__PURE__ */ a(
          Jd,
          {
            role: "dialog",
            id: b.contentId,
            "aria-labelledby": b.titlePresent ? b.titleId : void 0,
            "aria-describedby": b.descriptionPresent ? Pl(l, ...b.descriptionIds) : l,
            "data-state": vi(b.open),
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
), tr = /* @__PURE__ */ w.forwardRef(
  /* @__PURE__ */ Ft(function(e, r) {
    const { __scopeDialog: n, id: o, ...i } = e, d = Pr("DialogTitle", n), { setTitleCount: l, setTitleId: f } = d;
    return Dt(() => (l((u) => u + 1), () => l((u) => u - 1)), [l]), Dt(() => (f(bi(o) || void 0), () => f(void 0)), [o, f]), /* @__PURE__ */ a(vr.h2, { id: d.titleId, ...i, ref: r });
  }, "DialogTitle")
), Jm = "DialogClose", jt = /* @__PURE__ */ w.forwardRef(
  /* @__PURE__ */ Ft(function(e, r) {
    const { __scopeDialog: n, ...o } = e, i = Pr(Jm, n);
    return /* @__PURE__ */ a(
      vr.button,
      {
        type: "button",
        ...o,
        ref: r,
        onClick: Wt(e.onClick, () => i.onOpenChange(!1))
      }
    );
  }, "DialogClose")
);
function Pl(...t) {
  const e = /* @__PURE__ */ new Set();
  for (const r of t)
    if (typeof r == "string")
      for (const n of r.trim().split(/\s+/))
        n && e.add(n);
  return e.size > 0 ? Array.from(e).join(" ") : void 0;
}
Ft(Pl, "concatAriaDescribedby");
function vi(t) {
  return t ? "open" : "closed";
}
Ft(vi, "getState");
function bi(t) {
  return typeof t == "number" ? String(t) : t;
}
Ft(bi, "toValidId");
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Qm = (t) => t.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase(), Rl = (...t) => t.filter((e, r, n) => !!e && e.trim() !== "" && n.indexOf(e) === r).join(" ").trim();
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
var ep = {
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
const tp = fd(
  ({
    color: t = "currentColor",
    size: e = 24,
    strokeWidth: r = 2,
    absoluteStrokeWidth: n,
    className: o = "",
    children: i,
    iconNode: d,
    ...l
  }, f) => wo(
    "svg",
    {
      ref: f,
      ...ep,
      width: e,
      height: e,
      stroke: t,
      strokeWidth: n ? Number(r) * 24 / Number(e) : r,
      className: Rl("lucide", o),
      ...l
    },
    [
      ...d.map(([u, h]) => wo(u, h)),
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
  const r = fd(
    ({ className: n, ...o }, i) => wo(tp, {
      ref: i,
      iconNode: e,
      className: Rl(`lucide-${Qm(t)}`, n),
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
const rp = [
  ["path", { d: "M17 12H7", key: "16if0g" }],
  ["path", { d: "M19 18H5", key: "18s9l3" }],
  ["path", { d: "M21 6H3", key: "1jwq7v" }]
], np = Q("AlignCenter", rp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const ap = [
  ["path", { d: "M15 12H3", key: "6jk70r" }],
  ["path", { d: "M17 18H3", key: "1amg6g" }],
  ["path", { d: "M21 6H3", key: "1jwq7v" }]
], op = Q("AlignLeft", ap);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const ip = [
  ["path", { d: "M21 12H9", key: "dn1m92" }],
  ["path", { d: "M21 18H7", key: "1ygte8" }],
  ["path", { d: "M21 6H3", key: "1jwq7v" }]
], sp = Q("AlignRight", ip);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const dp = [
  ["rect", { width: "20", height: "5", x: "2", y: "3", rx: "1", key: "1wp1u1" }],
  ["path", { d: "M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8", key: "1s80jp" }],
  ["path", { d: "M10 12h4", key: "a56b0p" }]
], Ps = Q("Archive", dp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const lp = [
  ["path", { d: "M12 5v14", key: "s699le" }],
  ["path", { d: "m19 12-7 7-7-7", key: "1idqje" }]
], cp = Q("ArrowDown", lp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const up = [
  ["path", { d: "m12 19-7-7 7-7", key: "1l729n" }],
  ["path", { d: "M19 12H5", key: "x3x0zl" }]
], fp = Q("ArrowLeft", up);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const mp = [
  ["path", { d: "M7 7h10v10", key: "1tivn9" }],
  ["path", { d: "M7 17 17 7", key: "1vkiza" }]
], Rs = Q("ArrowUpRight", mp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const pp = [
  ["path", { d: "m5 12 7-7 7 7", key: "hav0vg" }],
  ["path", { d: "M12 19V5", key: "x0mq9r" }]
], hp = Q("ArrowUp", pp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const vp = [
  ["path", { d: "M12 8V4H8", key: "hb8ula" }],
  ["rect", { width: "16", height: "12", x: "4", y: "8", rx: "2", key: "enze0r" }],
  ["path", { d: "M2 14h2", key: "vft8re" }],
  ["path", { d: "M20 14h2", key: "4cs60a" }],
  ["path", { d: "M15 13v2", key: "1xurst" }],
  ["path", { d: "M9 13v2", key: "rq6x2g" }]
], rn = Q("Bot", vp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const bp = [
  ["path", { d: "M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z", key: "1b4qmf" }],
  ["path", { d: "M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2", key: "i71pzd" }],
  ["path", { d: "M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2", key: "10jefs" }],
  ["path", { d: "M10 6h4", key: "1itunk" }],
  ["path", { d: "M10 10h4", key: "tcdvrf" }],
  ["path", { d: "M10 14h4", key: "kelpxr" }],
  ["path", { d: "M10 18h4", key: "1ulq68" }]
], gi = Q("Building2", bp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const gp = [
  ["path", { d: "M8 2v4", key: "1cmpym" }],
  ["path", { d: "M16 2v4", key: "4m81vk" }],
  ["rect", { width: "18", height: "18", x: "3", y: "4", rx: "2", key: "1hopcy" }],
  ["path", { d: "M3 10h18", key: "8toen8" }]
], xp = Q("Calendar", gp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const yp = [["path", { d: "M20 6 9 17l-5-5", key: "1gmf2c" }]], Ta = Q("Check", yp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const wp = [["path", { d: "m6 9 6 6 6-6", key: "qrunsl" }]], xi = Q("ChevronDown", wp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const kp = [["path", { d: "m15 18-6-6 6-6", key: "1wnfg3" }]], Np = Q("ChevronLeft", kp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Cp = [["path", { d: "m9 18 6-6-6-6", key: "mthhwq" }]], _p = Q("ChevronRight", Cp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Sp = [["path", { d: "m18 15-6-6-6 6", key: "153udz" }]], yi = Q("ChevronUp", Sp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ep = [
  ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
  ["path", { d: "m9 12 2 2 4-4", key: "dzmm74" }]
], tn = Q("CircleCheck", Ep);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Tp = [
  ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
  ["polyline", { points: "12 6 12 12 16 14", key: "68esgv" }]
], Vo = Q("Clock", Tp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ap = [
  ["rect", { width: "14", height: "14", x: "8", y: "8", rx: "2", ry: "2", key: "17jyea" }],
  ["path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2", key: "zix9uf" }]
], Is = Q("Copy", Ap);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Pp = [
  ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", key: "ih7n3h" }],
  ["polyline", { points: "7 10 12 15 17 10", key: "2ggqvy" }],
  ["line", { x1: "12", x2: "12", y1: "15", y2: "3", key: "1vk2je" }]
], Ho = Q("Download", Pp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Rp = [
  ["path", { d: "M15 3h6v6", key: "1q9fwt" }],
  ["path", { d: "M10 14 21 3", key: "gplh6r" }],
  ["path", { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6", key: "a6xqqp" }]
], Wo = Q("ExternalLink", Rp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ip = [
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
], Il = Q("EyeOff", Ip);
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
      d: "M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0",
      key: "1nclc0"
    }
  ],
  ["circle", { cx: "12", cy: "12", r: "3", key: "1v7zrd" }]
], Wa = Q("Eye", Op);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const $p = [
  ["path", { d: "M12.5 22H18a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v9.5", key: "1couwa" }],
  ["path", { d: "M14 2v4a2 2 0 0 0 2 2h4", key: "tnqrlb" }],
  [
    "path",
    {
      d: "M13.378 15.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z",
      key: "1y4qbx"
    }
  ]
], Mp = Q("FilePen", $p);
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
], jp = Q("FilePenLine", Bp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Dp = [
  ["path", { d: "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z", key: "1rqfz7" }],
  ["path", { d: "M14 2v4a2 2 0 0 0 2 2h4", key: "tnqrlb" }],
  ["path", { d: "M10 9H8", key: "b1mrlr" }],
  ["path", { d: "M16 13H8", key: "t4e002" }],
  ["path", { d: "M16 17H8", key: "z1uh3a" }]
], qa = Q("FileText", Dp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Lp = [
  ["polyline", { points: "15 17 20 12 15 7", key: "1w3sku" }],
  ["path", { d: "M4 18v-2a4 4 0 0 1 4-4h12", key: "jmiej9" }]
], zp = Q("Forward", Lp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Fp = [
  ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
  ["path", { d: "M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20", key: "13o1zl" }],
  ["path", { d: "M2 12h20", key: "9i4pu4" }]
], Up = Q("Globe", Fp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Vp = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "afitv7" }],
  ["path", { d: "M3 9h18", key: "1pudct" }],
  ["path", { d: "M3 15h18", key: "5xshup" }],
  ["path", { d: "M9 3v18", key: "fh3hqa" }],
  ["path", { d: "M15 3v18", key: "14nvp0" }]
], Hp = Q("Grid3x3", Vp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Wp = [
  ["path", { d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", key: "1357e3" }],
  ["path", { d: "M3 3v5h5", key: "1xhq8a" }],
  ["path", { d: "M12 7v5l4 2", key: "1fdv2h" }]
], qp = Q("History", Wp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Zp = [
  ["path", { d: "M16 10h2", key: "8sgtl7" }],
  ["path", { d: "M16 14h2", key: "epxaof" }],
  ["path", { d: "M6.17 15a3 3 0 0 1 5.66 0", key: "n6f512" }],
  ["circle", { cx: "9", cy: "11", r: "2", key: "yxgjnd" }],
  ["rect", { x: "2", y: "5", width: "20", height: "14", rx: "2", key: "qneu4z" }]
], Ln = Q("IdCard", Zp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Gp = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", ry: "2", key: "1m3agn" }],
  ["circle", { cx: "9", cy: "9", r: "2", key: "af1f0g" }],
  ["path", { d: "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21", key: "1xmnt7" }]
], Xp = Q("Image", Gp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Yp = [
  ["polyline", { points: "22 12 16 12 14 15 10 15 8 12 2 12", key: "o97t9d" }],
  [
    "path",
    {
      d: "M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z",
      key: "oot6mr"
    }
  ]
], Kp = Q("Inbox", Yp);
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
      d: "M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z",
      key: "1s6t7t"
    }
  ],
  ["circle", { cx: "16.5", cy: "7.5", r: ".5", fill: "currentColor", key: "w0ekpg" }]
], Os = Q("KeyRound", Jp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Qp = [
  ["rect", { width: "18", height: "11", x: "3", y: "11", rx: "2", ry: "2", key: "1w4ew1" }],
  ["path", { d: "M7 11V7a5 5 0 0 1 10 0v4", key: "fwvmzm" }]
], eh = Q("Lock", Qp);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const th = [
  [
    "path",
    {
      d: "M21.2 8.4c.5.38.8.97.8 1.6v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V10a2 2 0 0 1 .8-1.6l8-6a2 2 0 0 1 2.4 0l8 6Z",
      key: "1jhwl8"
    }
  ],
  ["path", { d: "m22 10-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 10", key: "1qfld7" }]
], rh = Q("MailOpen", th);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const nh = [
  ["rect", { width: "20", height: "16", x: "2", y: "4", rx: "2", key: "18n3k1" }],
  ["path", { d: "m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7", key: "1ocrg3" }]
], Aa = Q("Mail", nh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const ah = [
  ["line", { x1: "4", x2: "20", y1: "12", y2: "12", key: "1e0a9i" }],
  ["line", { x1: "4", x2: "20", y1: "6", y2: "6", key: "1owob3" }],
  ["line", { x1: "4", x2: "20", y1: "18", y2: "18", key: "yk5zj1" }]
], oh = Q("Menu", ah);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const ih = [
  ["rect", { width: "20", height: "14", x: "2", y: "3", rx: "2", key: "48i651" }],
  ["line", { x1: "8", x2: "16", y1: "21", y2: "21", key: "1svkeh" }],
  ["line", { x1: "12", x2: "12", y1: "17", y2: "21", key: "vw1qmm" }]
], sh = Q("Monitor", ih);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const dh = [
  ["path", { d: "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z", key: "a7tn18" }]
], lh = Q("Moon", dh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const ch = [
  ["path", { d: "M12 16h.01", key: "1drbdi" }],
  ["path", { d: "M12 8v4", key: "1got3b" }],
  [
    "path",
    {
      d: "M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z",
      key: "1fd625"
    }
  ]
], $s = Q("OctagonAlert", ch);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const uh = [
  ["path", { d: "M13.234 20.252 21 12.3", key: "1cbrk9" }],
  [
    "path",
    {
      d: "m16 6-8.414 8.586a2 2 0 0 0 0 2.828 2 2 0 0 0 2.828 0l8.414-8.586a4 4 0 0 0 0-5.656 4 4 0 0 0-5.656 0l-8.415 8.585a6 6 0 1 0 8.486 8.486",
      key: "1pkts6"
    }
  ]
], Ol = Q("Paperclip", uh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const fh = [
  [
    "path",
    {
      d: "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z",
      key: "1a8usu"
    }
  ],
  ["path", { d: "m15 5 4 4", key: "1mk7zo" }]
], Ms = Q("Pencil", fh);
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
  ],
  ["path", { d: "M14.05 2a9 9 0 0 1 8 7.94", key: "vmijpz" }],
  ["path", { d: "M14.05 6A5 5 0 0 1 18 10", key: "13nbpp" }]
], ph = Q("PhoneCall", mh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const hh = [
  [
    "path",
    {
      d: "M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z",
      key: "foiqr5"
    }
  ]
], $l = Q("Phone", hh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const vh = [
  ["path", { d: "M5 12h14", key: "1ays0h" }],
  ["path", { d: "M12 5v14", key: "s699le" }]
], Vn = Q("Plus", vh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const bh = [
  ["path", { d: "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8", key: "v9h5vc" }],
  ["path", { d: "M21 3v5h-5", key: "1q7to0" }],
  ["path", { d: "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16", key: "3uifl3" }],
  ["path", { d: "M8 16H3v5", key: "1cv678" }]
], Hn = Q("RefreshCw", bh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const gh = [
  ["polyline", { points: "7 17 2 12 7 7", key: "t83bqg" }],
  ["polyline", { points: "12 17 7 12 12 7", key: "1g4ajm" }],
  ["path", { d: "M22 18v-2a4 4 0 0 0-4-4H7", key: "1fcyog" }]
], xh = Q("ReplyAll", gh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const yh = [
  ["polyline", { points: "9 17 4 12 9 7", key: "hvgpf2" }],
  ["path", { d: "M20 18v-2a4 4 0 0 0-4-4H4", key: "5vmcpk" }]
], wh = Q("Reply", yh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const kh = [
  ["path", { d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", key: "1357e3" }],
  ["path", { d: "M3 3v5h5", key: "1xhq8a" }]
], Nh = Q("RotateCcw", kh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ch = [
  [
    "path",
    {
      d: "M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z",
      key: "1ffxy3"
    }
  ],
  ["path", { d: "m21.854 2.147-10.94 10.939", key: "12cjpa" }]
], Ml = Q("Send", Ch);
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
  ["path", { d: "M12 8v4", key: "1got3b" }],
  ["path", { d: "M12 16h.01", key: "1drbdi" }]
], Bl = Q("ShieldAlert", _h);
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
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "oel41y"
    }
  ],
  ["path", { d: "m9 12 2 2 4-4", key: "dzmm74" }]
], Za = Q("ShieldCheck", Sh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Eh = [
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
], Th = Q("ShieldOff", Eh);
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
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "oel41y"
    }
  ],
  ["path", { d: "M9.1 9a3 3 0 0 1 5.82 1c0 2-3 3-3 3", key: "mhlwft" }],
  ["path", { d: "M12 17h.01", key: "p32p05" }]
], jl = Q("ShieldQuestion", Ah);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ph = [
  ["rect", { width: "14", height: "20", x: "5", y: "2", rx: "2", ry: "2", key: "1yt0o3" }],
  ["path", { d: "M12 18h.01", key: "mhygvu" }]
], Rh = Q("Smartphone", Ph);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Ih = [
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
], qo = Q("Sparkles", Ih);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Oh = [
  [
    "path",
    {
      d: "M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z",
      key: "r04s7s"
    }
  ]
], Bs = Q("Star", Oh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const $h = [
  ["circle", { cx: "12", cy: "12", r: "4", key: "4exip2" }],
  ["path", { d: "M12 2v2", key: "tus03m" }],
  ["path", { d: "M12 20v2", key: "1lh1kg" }],
  ["path", { d: "m4.93 4.93 1.41 1.41", key: "149t6j" }],
  ["path", { d: "m17.66 17.66 1.41 1.41", key: "ptbguv" }],
  ["path", { d: "M2 12h2", key: "1t8f8n" }],
  ["path", { d: "M20 12h2", key: "1q8mjw" }],
  ["path", { d: "m6.34 17.66-1.41 1.41", key: "1m8zz5" }],
  ["path", { d: "m19.07 4.93-1.41 1.41", key: "1shlcs" }]
], Mh = Q("Sun", $h);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Bh = [
  [
    "path",
    {
      d: "M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z",
      key: "vktsd0"
    }
  ],
  ["circle", { cx: "7.5", cy: "7.5", r: ".5", fill: "currentColor", key: "kqv944" }]
], jh = Q("Tag", Bh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Dh = [
  ["polyline", { points: "4 17 10 11 4 5", key: "akl6gq" }],
  ["line", { x1: "12", x2: "20", y1: "19", y2: "19", key: "q2wloq" }]
], js = Q("Terminal", Dh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Lh = [
  ["path", { d: "M3 6h18", key: "d0wm0j" }],
  ["path", { d: "M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6", key: "4alrt4" }],
  ["path", { d: "M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2", key: "v07s0e" }],
  ["line", { x1: "10", x2: "10", y1: "11", y2: "17", key: "1uufr5" }],
  ["line", { x1: "14", x2: "14", y1: "11", y2: "17", key: "xtxkd" }]
], Zo = Q("Trash2", Lh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const zh = [
  [
    "path",
    {
      d: "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3",
      key: "wmoenq"
    }
  ],
  ["path", { d: "M12 9v4", key: "juzpu7" }],
  ["path", { d: "M12 17h.01", key: "p32p05" }]
], _n = Q("TriangleAlert", zh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Fh = [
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
], Uh = Q("Unlink", Fh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Vh = [
  ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", key: "ih7n3h" }],
  ["polyline", { points: "17 8 12 3 7 8", key: "t8dd8p" }],
  ["line", { x1: "12", x2: "12", y1: "3", y2: "15", key: "widbto" }]
], Dl = Q("Upload", Vh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Hh = [
  ["path", { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", key: "1yyitq" }],
  ["circle", { cx: "9", cy: "7", r: "4", key: "nufk8" }],
  ["polyline", { points: "16 11 18 13 22 9", key: "1pwet4" }]
], Ds = Q("UserCheck", Hh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Wh = [
  ["path", { d: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2", key: "975kel" }],
  ["circle", { cx: "12", cy: "7", r: "4", key: "17ys0d" }]
], qh = Q("User", Wh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Zh = [
  ["path", { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", key: "1yyitq" }],
  ["circle", { cx: "9", cy: "7", r: "4", key: "nufk8" }],
  ["path", { d: "M22 21v-2a4 4 0 0 0-3-3.87", key: "kshegd" }],
  ["path", { d: "M16 3.13a4 4 0 0 1 0 7.75", key: "1da9ce" }]
], pa = Q("Users", Zh);
/**
 * @license lucide-react v0.483.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */
const Gh = [
  ["path", { d: "M18 6 6 18", key: "1bl5f8" }],
  ["path", { d: "m6 6 12 12", key: "d8bk6v" }]
], At = Q("X", Gh), Ls = {
  rfq: "首轮询价",
  clarification: "技术澄清",
  reschedule: "会议改期",
  handover: "换岗交接",
  compliance_decline: "合规婉拒",
  general: "通用模板"
}, zs = {
  headline: "大标题",
  callout: "高亮提示块",
  kv_table: "键值明细表",
  paragraph: "正文段落",
  numbered_section: "编号清单",
  cta_button: "行动按钮",
  bot_card_footer: "底部名片签"
}, Xh = 512 * 1024;
function Fs(t) {
  const e = t == null ? void 0 : t.trim();
  return e ? /^[a-z0-9][a-z0-9._:-]{1,63}$/i.test(e) && /[-_:]/.test(e) : !0;
}
function mo(t) {
  const e = t == null ? void 0 : t.trim();
  return !e || e === "未命名企业" || e === "企业主体" ? null : e;
}
function Yh(t) {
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
function Ll({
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
  } = Sn(), b = n ?? u ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), m = o ?? h ?? !1, C = l.status === "offline", [p, v] = k(null), [S, E] = k([]), [P, M] = k(null), [j, _] = k(""), [T, R] = k("rfq"), [D, W] = k(""), [K, xe] = k(""), [B, ce] = k(!0), [q, V] = k(null), [re, ue] = k(null), [Z, fe] = k(""), [te, Ze] = k(!1), [_e, Oe] = k(null), [Fe, Je] = k("desktop"), [$, ae] = k(
    "design"
  ), [Se, Ge] = k("paragraph"), de = je(() => {
    const O = mo(p), U = mo(d.orgName);
    return O && (Fs(U) || !U) || O ? O : U && !Fs(U) ? U : f === "torchling-embedded" ? "企业邮箱" : "TorchLink 炬联";
  }, [p, d.orgName, f]), Le = bt(async () => {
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
      return ue(null), Oe(null), Le(), i.getEnterpriseProfile().then((U) => {
        O && v(mo(U == null ? void 0 : U.orgName));
      }).catch(() => {
      }), () => {
        O = !1;
      };
    }
  }, [t, Le, i]);
  const Ne = () => {
    M(null), _(""), R("rfq"), W(""), xe(""), ce(!0), V(null), Oe(null), ue(null);
  }, $e = (O) => {
    M(O.id), _(O.name), R(O.category), W(O.subjectTemplate), xe(O.bodyTemplate), ce(O.appendBotSignature), V(O.visualDesign ? structuredClone(O.visualDesign) : null), ae("design"), ue(null);
  }, Ee = (O) => {
    const U = ra(O, de);
    V(U), ae("design"), j.trim() || _(
      O === "radar_dark" ? "品牌雷达通知卡" : O === "official_letter" ? "官方正式通知函" : "商务询价专用信纸"
    ), D.trim() || W(
      O === "radar_dark" ? "【业务雷达】项目核心进展与指标速报" : O === "official_letter" ? "【正式通知】项目技术澄清与会议时间安排" : "【询价】设备技术参数与含税报价邀请"
    ), xe($n(U));
  }, ye = async () => {
    if (!(C || te)) {
      if (!Z.trim()) {
        ue("请先用一句话描述您希望生成的邮件版式风格或业务用途");
        return;
      }
      ue(null), Ze(!0);
      try {
        const O = await i.generateMailTemplateWithAi({
          prompt: Z.trim(),
          category: T,
          brandTitle: de
        });
        Oe(O.engineSource), _(O.name), R(O.category), W(O.subjectTemplate), xe(O.bodyTemplate), V(O.visualDesign), ae("design");
      } catch (O) {
        ue(O instanceof Error ? O.message : "AI 生成版式失败，请重试");
      } finally {
        Ze(!1);
      }
    }
  }, le = (O) => {
    var ie;
    const U = (ie = O.target.files) == null ? void 0 : ie[0];
    if (!U) return;
    if (!/^image\/(png|jpeg|webp)$/.test(U.type)) {
      ue("Logo 仅支持 PNG、JPEG 或 WebP 格式图片");
      return;
    }
    if (U.size > Xh) {
      ue("Logo 图片超过 512KB 上限，请压缩后再上传");
      return;
    }
    const oe = new FileReader();
    oe.onload = () => {
      typeof oe.result == "string" && V(
        (Xe) => Xe ? { ...Xe, logoUrl: oe.result } : { ...ra("business_rfq", de), logoUrl: oe.result }
      );
    }, oe.readAsDataURL(U);
  }, A = (O, U) => {
    V((oe) => {
      if (!oe) return oe;
      const ie = oe.blocks.map((ke, Qe) => Qe === O ? U(ke) : ke), Xe = { ...oe, blocks: ie };
      return xe($n(Xe)), Xe;
    });
  }, L = (O, U) => {
    V((oe) => {
      if (!oe) return oe;
      const ie = O + U;
      if (ie < 0 || ie >= oe.blocks.length) return oe;
      const Xe = [...oe.blocks], [ke] = Xe.splice(O, 1);
      Xe.splice(ie, 0, ke);
      const Qe = { ...oe, blocks: Xe };
      return xe($n(Qe)), Qe;
    });
  }, we = (O) => {
    V((U) => {
      if (!U || U.blocks.length <= 1) return U;
      const oe = U.blocks.filter((Xe, ke) => ke !== O), ie = { ...U, blocks: oe };
      return xe($n(ie)), ie;
    });
  }, We = () => {
    V((O) => {
      const U = O ?? ra("business_rfq", de), oe = {
        ...U,
        blocks: [...U.blocks, Yh(Se)]
      };
      return xe($n(oe)), oe;
    });
  }, Ye = je(() => {
    const O = q ?? ra("business_rfq", de), U = $ === "design" ? O.themeMode : $;
    try {
      return xd({
        ...O,
        themeMode: U
      });
    } catch {
      return "";
    }
  }, [q, $, de]), it = async () => {
    if (!C) {
      ue(null);
      try {
        await i.saveMailTemplate({
          id: P ?? void 0,
          name: j,
          category: T,
          subjectTemplate: D,
          bodyTemplate: K,
          appendBotSignature: B,
          visualDesign: q ?? void 0
        }), await Le(), Ne(), r == null || r("邮件模板已保存，可在写信窗口一键套用并预览视觉信纸效果。");
      } catch (O) {
        ue(O instanceof Error ? O.message : "保存邮件模板失败");
      }
    }
  }, xt = async (O) => {
    if (!C) {
      ue(null);
      try {
        await i.deleteMailTemplate(O), P === O && Ne(), await Le();
      } catch (U) {
        ue(U instanceof Error ? U.message : "删除邮件模板失败");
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
                      /* @__PURE__ */ a(qa, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                      "品牌化 HTML 邮件模板工作室"
                    ] }),
                    /* @__PURE__ */ a(jt, { asChild: !0, children: /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        "aria-label": "关闭邮件模板管理",
                        className: "rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                        children: /* @__PURE__ */ a(At, { className: "w-4 h-4 shrink-0" })
                      }
                    ) })
                  ] }),
                  /* @__PURE__ */ s("div", { className: "grid grid-cols-1 lg:grid-cols-[220px_1fr_420px] flex-1 min-h-0 overflow-hidden divide-y lg:divide-y-0 lg:divide-x divide-[var(--border)]", children: [
                    /* @__PURE__ */ s("div", { className: "p-3.5 space-y-2.5 bg-[var(--sidebar)] overflow-y-auto min-h-0", children: [
                      /* @__PURE__ */ s(
                        "button",
                        {
                          type: "button",
                          onClick: Ne,
                          className: "flex w-full items-center justify-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                          children: [
                            /* @__PURE__ */ a(Vn, { className: "w-3.5 h-3.5 shrink-0" }),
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
                                  onClick: () => $e(O),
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
                                  disabled: C,
                                  onClick: () => void xt(O.id),
                                  className: "rounded p-1 text-[var(--faint-foreground)] hover:bg-[var(--destructive-bg)] hover:text-[var(--destructive)] disabled:opacity-50 whitespace-nowrap shrink-0",
                                  children: /* @__PURE__ */ a(Zo, { className: "w-3.5 h-3.5 shrink-0" })
                                }
                              )
                            ] }),
                            /* @__PURE__ */ s("div", { className: "mt-1.5 flex flex-wrap items-center gap-1", children: [
                              /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--muted)] px-2 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]", children: Ls[O.category] }),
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
                                /* @__PURE__ */ a(qo, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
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
                                  onChange: (O) => fe(O.target.value),
                                  placeholder: "一句话描述需求，如：深色雷达风格光伏储能寻源周报，橙蓝配色",
                                  className: "flex-1 min-w-0 rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                                }
                              ),
                              /* @__PURE__ */ s(
                                "button",
                                {
                                  type: "button",
                                  disabled: C || te,
                                  onClick: () => void ye(),
                                  className: "whitespace-nowrap shrink-0 inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50",
                                  children: [
                                    /* @__PURE__ */ a(qo, { className: "w-3.5 h-3.5 shrink-0" }),
                                    te ? "生成中..." : "AI 一键生成版式"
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
                            onClick: () => Ee(O.id),
                            className: `rounded-full px-2.5 py-1 text-[11px] font-semibold border whitespace-nowrap shrink-0 ${(q == null ? void 0 : q.preset) === O.id ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" : "bg-[var(--card)] text-[var(--foreground)] border-[var(--input)] hover:bg-[var(--muted)]"}`,
                            children: O.label
                          },
                          O.id
                        ))
                      ] }),
                      re && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
                          children: re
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
                              onChange: (O) => _(O.target.value),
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
                              children: Object.entries(Ls).map(([O, U]) => /* @__PURE__ */ a("option", { value: O, children: U }, O))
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
                            value: K,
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
                              /* @__PURE__ */ a(Dl, { className: "w-3 h-3 shrink-0" }),
                              "上传 Logo",
                              /* @__PURE__ */ a(
                                "input",
                                {
                                  type: "file",
                                  accept: "image/png,image/jpeg,image/webp",
                                  onChange: le,
                                  className: "sr-only"
                                }
                              )
                            ] }),
                            /* @__PURE__ */ a(
                              "button",
                              {
                                type: "button",
                                onClick: () => V(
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
                              onChange: (O) => V(
                                (U) => U && { ...U, brandTitle: O.target.value }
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
                                onChange: (O) => V(
                                  (U) => U && { ...U, primaryColor: O.target.value }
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
                                onChange: (O) => V(
                                  (U) => U && { ...U, accentColor: O.target.value }
                                ),
                                className: "h-5 w-7 cursor-pointer border-0 bg-transparent"
                              }
                            )
                          ] })
                        ] }),
                        /* @__PURE__ */ a("div", { className: "space-y-2", children: q.blocks.map((O, U) => /* @__PURE__ */ s(
                          "div",
                          {
                            className: "rounded-[10px] bg-[var(--dialog)] p-2.5 space-y-1.5",
                            children: [
                              /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
                                /* @__PURE__ */ s("span", { className: "font-semibold text-[var(--foreground)]", children: [
                                  U + 1,
                                  ". ",
                                  zs[O.type]
                                ] }),
                                /* @__PURE__ */ s("div", { className: "flex items-center gap-1 shrink-0", children: [
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": "上移积木",
                                      disabled: U === 0,
                                      onClick: () => L(U, -1),
                                      className: "rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] disabled:opacity-30 whitespace-nowrap shrink-0",
                                      children: /* @__PURE__ */ a(hp, { className: "w-3 h-3 shrink-0" })
                                    }
                                  ),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": "下移积木",
                                      disabled: U === q.blocks.length - 1,
                                      onClick: () => L(U, 1),
                                      className: "rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] disabled:opacity-30 whitespace-nowrap shrink-0",
                                      children: /* @__PURE__ */ a(cp, { className: "w-3 h-3 shrink-0" })
                                    }
                                  ),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": O.visible ? "隐藏积木" : "显示积木",
                                      onClick: () => A(U, (oe) => ({ ...oe, visible: !oe.visible })),
                                      className: "rounded p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                                      children: O.visible ? /* @__PURE__ */ a(Wa, { className: "w-3 h-3 shrink-0" }) : /* @__PURE__ */ a(Il, { className: "w-3 h-3 text-[var(--faint-foreground)] shrink-0" })
                                    }
                                  ),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      "aria-label": "删除积木",
                                      disabled: q.blocks.length <= 1,
                                      onClick: () => we(U),
                                      className: "rounded p-1 text-[var(--faint-foreground)] hover:bg-[var(--destructive-bg)] hover:text-[var(--destructive)] disabled:opacity-30 whitespace-nowrap shrink-0",
                                      children: /* @__PURE__ */ a(Zo, { className: "w-3 h-3 shrink-0" })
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
                                    U,
                                    (ie) => ie.type === "headline" ? { ...ie, text: oe.target.value } : ie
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
                                    U,
                                    (ie) => ie.type === "callout" ? { ...ie, text: oe.target.value } : ie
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
                                    U,
                                    (ie) => ie.type === "paragraph" ? { ...ie, text: oe.target.value } : ie
                                  ),
                                  className: "w-full rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)]"
                                }
                              ),
                              O.type === "kv_table" && /* @__PURE__ */ a("div", { className: "space-y-1", children: O.rows.map((oe, ie) => /* @__PURE__ */ s("div", { className: "grid grid-cols-[120px_1fr] gap-1.5", children: [
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: oe.key,
                                    onChange: (Xe) => A(U, (ke) => {
                                      if (ke.type !== "kv_table") return ke;
                                      const Qe = ke.rows.map(
                                        (Ke, Pt) => Pt === ie ? { ...Ke, key: Xe.target.value } : Ke
                                      );
                                      return { ...ke, rows: Qe };
                                    }),
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-[11px] text-[var(--foreground)]"
                                  }
                                ),
                                /* @__PURE__ */ a(
                                  "input",
                                  {
                                    type: "text",
                                    value: oe.value,
                                    onChange: (Xe) => A(U, (ke) => {
                                      if (ke.type !== "kv_table") return ke;
                                      const Qe = ke.rows.map(
                                        (Ke, Pt) => Pt === ie ? { ...Ke, value: Xe.target.value } : Ke
                                      );
                                      return { ...ke, rows: Qe };
                                    }),
                                    className: "rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-1 text-[11px] text-[var(--foreground)]"
                                  }
                                )
                              ] }, ie)) }),
                              O.type === "numbered_section" && /* @__PURE__ */ a(
                                "textarea",
                                {
                                  rows: 2,
                                  value: O.items.join(`
`),
                                  onChange: (oe) => A(
                                    U,
                                    (ie) => ie.type === "numbered_section" ? {
                                      ...ie,
                                      items: oe.target.value.split(`
`).map((Xe) => Xe.trim()).filter(Boolean)
                                    } : ie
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
                                      U,
                                      (ie) => ie.type === "cta_button" ? { ...ie, label: oe.target.value } : ie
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
                                      U,
                                      (ie) => ie.type === "cta_button" ? { ...ie, url: oe.target.value } : ie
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
                                      U,
                                      (ie) => ie.type === "bot_card_footer" ? { ...ie, botName: oe.target.value } : ie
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
                                      U,
                                      (ie) => ie.type === "bot_card_footer" ? { ...ie, mailbox: oe.target.value } : ie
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
                              value: Se,
                              onChange: (O) => Ge(O.target.value),
                              className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs text-[var(--foreground)]",
                              children: Object.entries(zs).map(([O, U]) => /* @__PURE__ */ a("option", { value: O, children: U }, O))
                            }
                          ),
                          /* @__PURE__ */ s(
                            "button",
                            {
                              type: "button",
                              onClick: We,
                              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                              children: [
                                /* @__PURE__ */ a(Vn, { className: "w-3 h-3 shrink-0" }),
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
                            onChange: (O) => ce(O.target.checked),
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
                            disabled: C,
                            onClick: () => void it(),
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
                              onClick: () => Je("desktop"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${Fe === "desktop" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(sh, { className: "w-3.5 h-3.5 shrink-0" })
                            }
                          ),
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "手机端预览",
                              onClick: () => Je("mobile"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${Fe === "mobile" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(Rh, { className: "w-3.5 h-3.5 shrink-0" })
                            }
                          ),
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "浅色预览",
                              onClick: () => ae("light"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${$ === "light" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(Mh, { className: "w-3.5 h-3.5 shrink-0" })
                            }
                          ),
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "深色预览",
                              onClick: () => ae("dark"),
                              className: `rounded-[8px] p-1.5 whitespace-nowrap shrink-0 ${$ === "dark" ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--input)] hover:bg-[var(--muted)]"}`,
                              children: /* @__PURE__ */ a(lh, { className: "w-3.5 h-3.5 shrink-0" })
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
                          className: `flex-1 min-h-[360px] h-full rounded-[10px] border border-[var(--border)] bg-white shadow-sm transition-all ${Fe === "mobile" ? "max-w-[340px]" : "w-full"}`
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
const Kh = ["top", "right", "bottom", "left"], Vr = Math.min, Nr = Math.max, Pa = Math.round, sa = Math.floor, Cr = (t) => ({
  x: t,
  y: t
}), Jh = {
  left: "right",
  right: "left",
  bottom: "top",
  top: "bottom"
};
function zl(t, e, r) {
  return Nr(t, Vr(e, r));
}
function Tr(t, e) {
  return typeof t == "function" ? t(e) : t;
}
function Hr(t) {
  return t.split("-")[0];
}
function Tn(t) {
  return t.split("-")[1];
}
function wi(t) {
  return t === "x" ? "y" : "x";
}
function ki(t) {
  return t === "y" ? "height" : "width";
}
function cr(t) {
  const e = t[0];
  return e === "t" || e === "b" ? "y" : "x";
}
function Ni(t) {
  return wi(cr(t));
}
function Qh(t, e, r) {
  r === void 0 && (r = !1);
  const n = Tn(t), o = Ni(t), i = ki(o);
  let d = o === "x" ? n === (r ? "end" : "start") ? "right" : "left" : n === "start" ? "bottom" : "top";
  return e.reference[i] > e.floating[i] && (d = Ra(d)), [d, Ra(d)];
}
function ev(t) {
  const e = Ra(t);
  return [Go(t), e, Go(e)];
}
function Go(t) {
  return t.includes("start") ? t.replace("start", "end") : t.replace("end", "start");
}
const Us = ["left", "right"], Vs = ["right", "left"], tv = ["top", "bottom"], rv = ["bottom", "top"];
function nv(t, e, r) {
  switch (t) {
    case "top":
    case "bottom":
      return r ? e ? Vs : Us : e ? Us : Vs;
    case "left":
    case "right":
      return e ? tv : rv;
    default:
      return [];
  }
}
function av(t, e, r, n) {
  const o = Tn(t);
  let i = nv(Hr(t), r === "start", n);
  return o && (i = i.map((d) => d + "-" + o), e && (i = i.concat(i.map(Go)))), i;
}
function Ra(t) {
  const e = Hr(t);
  return Jh[e] + t.slice(e.length);
}
function ov(t) {
  var e, r, n, o;
  return {
    top: (e = t.top) != null ? e : 0,
    right: (r = t.right) != null ? r : 0,
    bottom: (n = t.bottom) != null ? n : 0,
    left: (o = t.left) != null ? o : 0
  };
}
function Fl(t) {
  return typeof t != "number" ? ov(t) : {
    top: t,
    right: t,
    bottom: t,
    left: t
  };
}
function Ia(t) {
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
function Hs(t, e, r) {
  let {
    reference: n,
    floating: o
  } = t;
  const i = cr(e), d = Ni(e), l = ki(d), f = Hr(e), u = i === "y", h = n.x + n.width / 2 - o.width / 2, b = n.y + n.height / 2 - o.height / 2, m = n[l] / 2 - o[l] / 2;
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
  const p = Tn(e);
  return p && (C[d] += m * (p === "end" ? 1 : -1) * (r && u ? -1 : 1)), C;
}
async function iv(t, e) {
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
    padding: C = 0
  } = Tr(e, t), p = Fl(C), S = l[m ? b === "floating" ? "reference" : "floating" : b], E = Ia(await i.getClippingRect({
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
  }, _ = Ia(i.convertOffsetParentRelativeRectToViewportRelativeRect ? await i.convertOffsetParentRelativeRectToViewportRelativeRect({
    elements: l,
    rect: P,
    offsetParent: M,
    strategy: f
  }) : P);
  return {
    top: (E.top - _.top + p.top) / j.y,
    bottom: (_.bottom - E.bottom + p.bottom) / j.y,
    left: (E.left - _.left + p.left) / j.x,
    right: (_.right - E.right + p.right) / j.x
  };
}
const sv = 50, dv = async (t, e, r) => {
  const {
    placement: n = "bottom",
    strategy: o = "absolute",
    middleware: i = [],
    platform: d
  } = r, l = d.detectOverflow ? d : {
    ...d,
    detectOverflow: iv
  }, f = await (d.isRTL == null ? void 0 : d.isRTL(e));
  let u = await d.getElementRects({
    reference: t,
    floating: e,
    strategy: o
  }), {
    x: h,
    y: b
  } = Hs(u, n, f), m = n, C = 0;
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
      data: _,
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
      ..._
    }, T && C < sv && (C++, typeof T == "object" && (T.placement && (m = T.placement), T.rects && (u = T.rects === !0 ? await d.getElementRects({
      reference: t,
      floating: e,
      strategy: o
    }) : T.rects), {
      x: h,
      y: b
    } = Hs(u, m, f)), v = -1);
  }
  return {
    x: h,
    y: b,
    placement: m,
    strategy: o,
    middlewareData: p
  };
}, lv = (t) => ({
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
    } = Tr(t, e) || {};
    if (u == null)
      return {};
    const b = Fl(h), m = {
      x: r,
      y: n
    }, C = Ni(o), p = ki(C), v = await d.getDimensions(u), S = C === "y", E = S ? "top" : "left", P = S ? "bottom" : "right", M = S ? "clientHeight" : "clientWidth", j = i.reference[p] + i.reference[C] - m[C] - i.floating[p], _ = m[C] - i.reference[C], T = await (d.getOffsetParent == null ? void 0 : d.getOffsetParent(u));
    let R = T ? T[M] : 0;
    (!R || !await (d.isElement == null ? void 0 : d.isElement(T))) && (R = l.floating[M] || i.floating[p]);
    const D = j / 2 - _ / 2, W = R / 2 - v[p] / 2 - 1, K = Vr(b[E], W), xe = Vr(b[P], W), B = R - v[p] - xe, ce = R / 2 - v[p] / 2 + D, q = zl(K, ce, B), V = !f.arrow && Tn(o) != null && ce !== q && i.reference[p] / 2 - (ce < K ? K : xe) - v[p] / 2 < 0, re = V ? ce < K ? ce - K : ce - B : 0;
    return {
      [C]: m[C] + re,
      data: {
        [C]: q,
        centerOffset: ce - q - re,
        ...V && {
          alignmentOffset: re
        }
      },
      reset: V
    };
  }
}), cv = function(t) {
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
        fallbackStrategy: C = "bestFit",
        fallbackAxisSideDirection: p = "none",
        flipAlignment: v = !0,
        ...S
      } = Tr(t, e);
      if ((r = i.arrow) != null && r.alignmentOffset)
        return {};
      const E = Hr(o), P = cr(l), M = Hr(l) === l, j = await (f.isRTL == null ? void 0 : f.isRTL(u.floating)), _ = m || (M || !v ? [Ra(l)] : ev(l)), T = p !== "none";
      !m && T && _.push(...av(l, v, p, j));
      const R = [l, ..._], D = await f.detectOverflow(e, S), W = [];
      let K = ((n = i.flip) == null ? void 0 : n.overflows) || [];
      if (h && W.push(D[E]), b) {
        const q = Qh(o, d, j);
        W.push(D[q[0]], D[q[1]]);
      }
      if (K = [...K, {
        placement: o,
        overflows: W
      }], !W.every((q) => q <= 0)) {
        var xe, B;
        const q = (((xe = i.flip) == null ? void 0 : xe.index) || 0) + 1, V = R[q];
        if (V && (!(b === "alignment" ? P !== cr(V) : !1) || // We leave the current main axis only if every placement on that axis
        // overflows the main axis.
        K.every((Z) => cr(Z.placement) === P ? Z.overflows[0] > 0 : !0)))
          return {
            data: {
              index: q,
              overflows: K
            },
            reset: {
              placement: V
            }
          };
        let re = (B = K.filter((ue) => ue.overflows[0] <= 0).sort((ue, Z) => ue.overflows[1] - Z.overflows[1])[0]) == null ? void 0 : B.placement;
        if (!re)
          switch (C) {
            case "bestFit": {
              var ce;
              const ue = (ce = K.filter((Z) => {
                if (T) {
                  const fe = cr(Z.placement);
                  return fe === P || // Create a bias to the `y` side axis due to horizontal
                  // reading directions favoring greater width.
                  fe === "y";
                }
                return !0;
              }).map((Z) => [Z.placement, Z.overflows.filter((fe) => fe > 0).reduce((fe, te) => fe + te, 0)]).sort((Z, fe) => Z[1] - fe[1])[0]) == null ? void 0 : ce[0];
              ue && (re = ue);
              break;
            }
            case "initialPlacement":
              re = l;
              break;
          }
        if (o !== re)
          return {
            reset: {
              placement: re
            }
          };
      }
      return {};
    }
  };
};
function Ws(t, e) {
  return {
    top: t.top - e.height,
    right: t.right - e.width,
    bottom: t.bottom - e.height,
    left: t.left - e.width
  };
}
function qs(t) {
  return Kh.some((e) => t[e] >= 0);
}
const uv = function(t) {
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
      } = Tr(t, e);
      switch (o) {
        case "referenceHidden": {
          const d = await n.detectOverflow(e, {
            ...i,
            elementContext: "reference"
          }), l = Ws(d, r.reference);
          return {
            data: {
              referenceHiddenOffsets: l,
              referenceHidden: qs(l)
            }
          };
        }
        case "escaped": {
          const d = await n.detectOverflow(e, {
            ...i,
            altBoundary: !0
          }), l = Ws(d, r.floating);
          return {
            data: {
              escapedOffsets: l,
              escaped: qs(l)
            }
          };
        }
        default:
          return {};
      }
    }
  };
}, Ul = /* @__PURE__ */ new Set(["left", "top"]);
async function fv(t, e) {
  const {
    placement: r,
    platform: n,
    elements: o
  } = t, i = await (n.isRTL == null ? void 0 : n.isRTL(o.floating)), d = Hr(r), l = Tn(r), f = cr(r) === "y", u = Ul.has(d) ? -1 : 1, h = i && f ? -1 : 1, b = Tr(e, t);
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
const mv = function(t) {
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
      } = e, f = await fv(e, t);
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
}, pv = function(t) {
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
      } = Tr(t, e), h = {
        x: r,
        y: n
      }, b = await i.detectOverflow(e, u), m = cr(o), C = wi(m);
      let p = h[C], v = h[m];
      const S = (P, M) => zl(M + b[P === "y" ? "top" : "left"], M, M - b[P === "y" ? "bottom" : "right"]);
      d && (p = S(C, p)), l && (v = S(m, v));
      const E = f.fn({
        ...e,
        [C]: p,
        [m]: v
      });
      return {
        ...E,
        data: {
          x: E.x - r,
          y: E.y - n,
          enabled: {
            [C]: d,
            [m]: l
          }
        }
      };
    }
  };
}, hv = function(t) {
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
      } = Tr(t, e), m = {
        x: o,
        y: i
      }, C = cr(d), p = wi(C);
      let v = m[p], S = m[C];
      const E = Tr(u, e), P = typeof E == "number" ? {
        mainAxis: E,
        crossAxis: 0
      } : {
        mainAxis: (r = E.mainAxis) != null ? r : 0,
        crossAxis: (n = E.crossAxis) != null ? n : 0
      };
      if (h) {
        const _ = p === "y" ? "height" : "width", T = l.reference[p] - l.floating[_] + P.mainAxis, R = l.reference[p] + l.reference[_] - P.mainAxis;
        v < T ? v = T : v > R && (v = R);
      }
      if (b) {
        var M, j;
        const _ = p === "y" ? "width" : "height", T = Ul.has(Hr(d)), R = l.reference[C] - l.floating[_] + (T && ((M = f.offset) == null ? void 0 : M[C]) || 0) + (T ? 0 : P.crossAxis), D = l.reference[C] + l.reference[_] + (T ? 0 : ((j = f.offset) == null ? void 0 : j[C]) || 0) - (T ? P.crossAxis : 0);
        S < R ? S = R : S > D && (S = D);
      }
      return {
        [p]: v,
        [C]: S
      };
    }
  };
}, vv = function(t) {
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
      } = Tr(t, e), f = await o.detectOverflow(e, l), u = Hr(r), h = Tn(r), b = cr(r) === "y", {
        width: m,
        height: C
      } = n.floating;
      let p, v;
      u === "top" || u === "bottom" ? (p = u, v = h === (await (o.isRTL == null ? void 0 : o.isRTL(i.floating)) ? "start" : "end") ? "left" : "right") : (v = u, p = h === "end" ? "top" : "bottom");
      const S = C - f.top - f.bottom, E = m - f.left - f.right, P = Vr(C - f[p], S), M = Vr(m - f[v], E), j = e.middlewareData.shift, _ = !j;
      let T = P, R = M;
      j != null && j.enabled.x && (R = E), j != null && j.enabled.y && (T = S), _ && !h && (b ? R = m - 2 * Nr(f.left, f.right) : T = C - 2 * Nr(f.top, f.bottom)), await d({
        ...e,
        availableWidth: R,
        availableHeight: T
      });
      const D = await o.getDimensions(i.floating);
      return m !== D.width || C !== D.height ? {
        reset: {
          rects: !0
        }
      } : {};
    }
  };
};
function Ga() {
  return typeof window < "u";
}
function An(t) {
  return Vl(t) ? (t.nodeName || "").toLowerCase() : "#document";
}
function Lt(t) {
  var e;
  return (t == null || (e = t.ownerDocument) == null ? void 0 : e.defaultView) || window;
}
function Rr(t) {
  var e;
  return (e = (Vl(t) ? t.ownerDocument : t.document) || window.document) == null ? void 0 : e.documentElement;
}
function Vl(t) {
  return Ga() ? t instanceof Node || t instanceof Lt(t).Node : !1;
}
function mr(t) {
  return Ga() ? t instanceof Element || t instanceof Lt(t).Element : !1;
}
function Wr(t) {
  return Ga() ? t instanceof HTMLElement || t instanceof Lt(t).HTMLElement : !1;
}
function Zs(t) {
  return !Ga() || typeof ShadowRoot > "u" ? !1 : t instanceof ShadowRoot || t instanceof Lt(t).ShadowRoot;
}
function Xa(t) {
  const {
    overflow: e,
    overflowX: r,
    overflowY: n,
    display: o
  } = pr(t);
  return /auto|scroll|overlay|hidden|clip/.test(e + n + r) && o !== "inline" && o !== "contents";
}
function bv(t) {
  return /^(table|td|th)$/.test(An(t));
}
function Ya(t) {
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
const gv = /transform|translate|scale|rotate|perspective|filter/, xv = /paint|layout|strict|content/, Jr = (t) => !!t && t !== "none";
let po;
function Ci(t) {
  const e = mr(t) ? pr(t) : t;
  return Jr(e.transform) || Jr(e.translate) || Jr(e.scale) || Jr(e.rotate) || Jr(e.perspective) || !_i() && (Jr(e.backdropFilter) || Jr(e.filter)) || gv.test(e.willChange || "") || xv.test(e.contain || "");
}
function yv(t) {
  let e = dn(t);
  for (; Wr(e) && !Wn(e); ) {
    if (Ci(e))
      return e;
    if (Ya(e))
      return null;
    e = dn(e);
  }
  return null;
}
function _i() {
  return po == null && (po = typeof CSS < "u" && CSS.supports && CSS.supports("-webkit-backdrop-filter", "none")), po;
}
function Wn(t) {
  return /^(html|body|#document)$/.test(An(t));
}
function pr(t) {
  return Lt(t).getComputedStyle(t);
}
function Ka(t) {
  return mr(t) ? {
    scrollLeft: t.scrollLeft,
    scrollTop: t.scrollTop
  } : {
    scrollLeft: t.scrollX,
    scrollTop: t.scrollY
  };
}
function dn(t) {
  if (An(t) === "html")
    return t;
  const e = (
    // Step into the shadow DOM of the parent of a slotted node.
    t.assignedSlot || // DOM Element detected.
    t.parentNode || // ShadowRoot detected.
    Zs(t) && t.host || // Fallback.
    Rr(t)
  );
  return Zs(e) ? e.host : e;
}
function Hl(t) {
  const e = dn(t);
  return Wn(e) ? (t.ownerDocument || t).body : Wr(e) && Xa(e) ? e : Hl(e);
}
function qn(t, e, r) {
  var n;
  e === void 0 && (e = []), r === void 0 && (r = !0);
  const o = Hl(t), i = o === ((n = t.ownerDocument) == null ? void 0 : n.body), d = Lt(o);
  if (i) {
    const l = Xo(d);
    return e.concat(d, d.visualViewport || [], Xa(o) ? o : [], l && r ? qn(l) : []);
  } else
    return e.concat(o, qn(o, [], r));
}
function Xo(t) {
  return t.parent && Object.getPrototypeOf(t.parent) ? t.frameElement : null;
}
function Wl(t) {
  const e = pr(t);
  let r = parseFloat(e.width) || 0, n = parseFloat(e.height) || 0;
  const o = Wr(t), i = o ? t.offsetWidth : r, d = o ? t.offsetHeight : n, l = Pa(r) !== i || Pa(n) !== d;
  return l && (r = i, n = d), {
    width: r,
    height: n,
    $: l
  };
}
function Si(t) {
  return mr(t) ? t : t.contextElement;
}
function kn(t) {
  const e = Si(t);
  if (!Wr(e))
    return Cr(1);
  const r = e.getBoundingClientRect(), {
    width: n,
    height: o,
    $: i
  } = Wl(e);
  let d = (i ? Pa(r.width) : r.width) / n, l = (i ? Pa(r.height) : r.height) / o;
  return (!d || !Number.isFinite(d)) && (d = 1), (!l || !Number.isFinite(l)) && (l = 1), {
    x: d,
    y: l
  };
}
const wv = /* @__PURE__ */ Cr(0);
function ql(t) {
  const e = Lt(t);
  return !_i() || !e.visualViewport ? wv : {
    x: e.visualViewport.offsetLeft,
    y: e.visualViewport.offsetTop
  };
}
function kv(t, e, r) {
  return e === void 0 && (e = !1), !!r && e && r === Lt(t);
}
function ln(t, e, r, n) {
  e === void 0 && (e = !1), r === void 0 && (r = !1);
  const o = t.getBoundingClientRect(), i = Si(t);
  let d = Cr(1);
  e && (n ? mr(n) && (d = kn(n)) : d = kn(t));
  const l = kv(i, r, n) ? ql(i) : Cr(0);
  let f = (o.left + l.x) / d.x, u = (o.top + l.y) / d.y, h = o.width / d.x, b = o.height / d.y;
  if (i && n) {
    const m = Lt(i), C = mr(n) ? Lt(n) : n;
    let p = m, v = Xo(p);
    for (; v && C !== p; ) {
      const S = kn(v), E = v.getBoundingClientRect(), P = pr(v), M = E.left + (v.clientLeft + parseFloat(P.paddingLeft)) * S.x, j = E.top + (v.clientTop + parseFloat(P.paddingTop)) * S.y;
      f *= S.x, u *= S.y, h *= S.x, b *= S.y, f += M, u += j, p = Lt(v), v = Xo(p);
    }
  }
  return Ia({
    width: h,
    height: b,
    x: f,
    y: u
  });
}
function Ja(t, e) {
  const r = Ka(t).scrollLeft;
  return e ? e.left + r : ln(Rr(t)).left + r;
}
function Zl(t, e) {
  const r = t.getBoundingClientRect(), n = r.left + e.scrollLeft - Ja(t, r), o = r.top + e.scrollTop;
  return {
    x: n,
    y: o
  };
}
function Nv(t) {
  let {
    elements: e,
    rect: r,
    offsetParent: n,
    strategy: o
  } = t;
  const i = o === "fixed", d = Rr(n), l = e ? Ya(e.floating) : !1;
  if (n === d || l && i)
    return r;
  let f = {
    scrollLeft: 0,
    scrollTop: 0
  }, u = Cr(1);
  const h = Cr(0), b = Wr(n);
  if ((b || !i) && ((An(n) !== "body" || Xa(d)) && (f = Ka(n)), b)) {
    const C = ln(n);
    u = kn(n), h.x = C.x + n.clientLeft, h.y = C.y + n.clientTop;
  }
  const m = d && !b && !i ? Zl(d, f) : Cr(0);
  return {
    width: r.width * u.x,
    height: r.height * u.y,
    x: r.x * u.x - f.scrollLeft * u.x + h.x + m.x,
    y: r.y * u.y - f.scrollTop * u.y + h.y + m.y
  };
}
function Cv(t) {
  return t.getClientRects ? Array.from(t.getClientRects()) : [];
}
function _v(t) {
  const e = Ka(t), r = t.ownerDocument.body, n = Nr(t.scrollWidth, t.clientWidth, r.scrollWidth, r.clientWidth), o = Nr(t.scrollHeight, t.clientHeight, r.scrollHeight, r.clientHeight);
  let i = -e.scrollLeft + Ja(t);
  const d = -e.scrollTop;
  return pr(r).direction === "rtl" && (i += Nr(t.clientWidth, r.clientWidth) - n), {
    width: n,
    height: o,
    x: i,
    y: d
  };
}
const Sv = 25;
function Ev(t, e, r) {
  r === void 0 && (r = "viewport");
  const n = r === "layoutViewport", o = Lt(t), i = Rr(t), d = o.visualViewport;
  let l = i.clientWidth, f = i.clientHeight, u = 0, h = 0;
  if (d) {
    const m = !_i() || e === "fixed";
    n ? m || (u = -d.offsetLeft, h = -d.offsetTop) : (l = d.width, f = d.height, m && (u = d.offsetLeft, h = d.offsetTop));
  }
  if (Ja(i) <= 0) {
    const m = i.ownerDocument, C = m.body, p = getComputedStyle(C), v = m.compatMode === "CSS1Compat" && parseFloat(p.marginLeft) + parseFloat(p.marginRight) || 0, S = Math.abs(i.clientWidth - C.clientWidth - v), E = getComputedStyle(i).scrollbarGutter === "stable both-edges" ? S / 2 : S;
    E <= Sv && (l -= E);
  }
  return {
    width: l,
    height: f,
    x: u,
    y: h
  };
}
function Tv(t, e) {
  const r = ln(t, !0, e === "fixed"), n = r.top + t.clientTop, o = r.left + t.clientLeft, i = kn(t), d = t.clientWidth * i.x, l = t.clientHeight * i.y, f = o * i.x, u = n * i.y;
  return {
    width: d,
    height: l,
    x: f,
    y: u
  };
}
function Gs(t, e, r) {
  let n;
  if (e === "viewport" || e === "layoutViewport")
    n = Ev(t, r, e);
  else if (e === "document")
    n = _v(Rr(t));
  else if (mr(e))
    n = Tv(e, r);
  else {
    const o = ql(t);
    n = {
      x: e.x - o.x,
      y: e.y - o.y,
      width: e.width,
      height: e.height
    };
  }
  return Ia(n);
}
function Av(t, e) {
  const r = e.get(t);
  if (r)
    return r;
  let n = qn(t, [], !1).filter((l) => mr(l) && An(l) !== "body"), o = null;
  const i = pr(t).position === "fixed";
  let d = i ? dn(t) : t;
  for (; mr(d) && !Wn(d); ) {
    const l = pr(d), f = Ci(d), u = o ? o.position : i ? "fixed" : "";
    !f && (u === "fixed" || u === "absolute" && l.position === "static") ? n = n.filter((b) => b !== d) : o = l, d = dn(d);
  }
  return e.set(t, n), n;
}
function Pv(t) {
  let {
    element: e,
    boundary: r,
    rootBoundary: n,
    strategy: o
  } = t;
  const d = [...r === "clippingAncestors" ? Ya(e) ? [] : Av(e, this._c) : [].concat(r), n], l = Gs(e, d[0], o);
  let f = l.top, u = l.right, h = l.bottom, b = l.left;
  for (let m = 1; m < d.length; m++) {
    const C = Gs(e, d[m], o);
    f = Nr(C.top, f), u = Vr(C.right, u), h = Vr(C.bottom, h), b = Nr(C.left, b);
  }
  return {
    width: u - b,
    height: h - f,
    x: b,
    y: f
  };
}
function Rv(t) {
  const {
    width: e,
    height: r
  } = Wl(t);
  return {
    width: e,
    height: r
  };
}
function Iv(t, e, r) {
  const n = Wr(e), o = Rr(e), i = r === "fixed", d = ln(t, !0, i, e);
  let l = {
    scrollLeft: 0,
    scrollTop: 0
  };
  const f = Cr(0);
  if ((n || !i) && ((An(e) !== "body" || Xa(o)) && (l = Ka(e)), n)) {
    const m = ln(e, !0, i, e);
    f.x = m.x + e.clientLeft, f.y = m.y + e.clientTop;
  }
  !n && o && (f.x = Ja(o));
  const u = o && !n && !i ? Zl(o, l) : Cr(0), h = d.left + l.scrollLeft - f.x - u.x, b = d.top + l.scrollTop - f.y - u.y;
  return {
    x: h,
    y: b,
    width: d.width,
    height: d.height
  };
}
function ho(t) {
  return pr(t).position === "static";
}
function Xs(t, e) {
  if (!Wr(t) || pr(t).position === "fixed")
    return null;
  if (e)
    return e(t);
  let r = t.offsetParent;
  return Rr(t) === r && (r = r.ownerDocument.body), r;
}
function Gl(t, e) {
  const r = Lt(t);
  if (Ya(t))
    return r;
  if (!Wr(t)) {
    let o = dn(t);
    for (; o && !Wn(o); ) {
      if (mr(o) && !ho(o))
        return o;
      o = dn(o);
    }
    return r;
  }
  let n = Xs(t, e);
  for (; n && bv(n) && ho(n); )
    n = Xs(n, e);
  return n && Wn(n) && ho(n) && !Ci(n) ? r : n || yv(t) || r;
}
const Ov = async function(t) {
  const e = this.getOffsetParent || Gl, r = this.getDimensions, n = await r(t.floating);
  return {
    reference: Iv(t.reference, await e(t.floating), t.strategy),
    floating: {
      x: 0,
      y: 0,
      width: n.width,
      height: n.height
    }
  };
};
function $v(t) {
  return pr(t).direction === "rtl";
}
const Mv = {
  convertOffsetParentRelativeRectToViewportRelativeRect: Nv,
  getDocumentElement: Rr,
  getClippingRect: Pv,
  getOffsetParent: Gl,
  getElementRects: Ov,
  getClientRects: Cv,
  getDimensions: Rv,
  getScale: kn,
  isElement: mr,
  isRTL: $v
};
function Xl(t, e) {
  return t.x === e.x && t.y === e.y && t.width === e.width && t.height === e.height;
}
function Bv(t, e, r) {
  let n = null, o;
  const i = Rr(t);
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
      height: S
    } = m;
    if (h || e(), !v || !S)
      return;
    const E = sa(p), P = sa(i.clientWidth - (C + v)), M = sa(i.clientHeight - (p + S)), j = sa(C), T = {
      rootMargin: -E + "px " + -P + "px " + -M + "px " + -j + "px",
      threshold: Nr(0, Vr(1, b)) || 1
    };
    let R = !0;
    function D(W) {
      const K = W[0].intersectionRatio;
      if (!Xl(m, t.getBoundingClientRect()))
        return l();
      if (K !== b) {
        if (!R)
          return l();
        K ? l(!1, K) : o = setTimeout(() => {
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
  const f = Lt(t), u = () => l(r);
  return f.addEventListener("resize", u), l(!0), () => {
    f.removeEventListener("resize", u), d();
  };
}
function jv(t, e, r, n) {
  n === void 0 && (n = {});
  const {
    ancestorScroll: o = !0,
    ancestorResize: i = !0,
    elementResize: d = typeof ResizeObserver == "function",
    layoutShift: l = typeof IntersectionObserver == "function",
    animationFrame: f = !1
  } = n, u = Si(t), h = o || i ? [...u ? qn(u) : [], ...e ? qn(e) : []] : [];
  h.forEach((E) => {
    o && E.addEventListener("scroll", r), i && E.addEventListener("resize", r);
  });
  const b = u && l ? Bv(u, r, i) : null;
  let m = -1, C = null;
  d && (C = new ResizeObserver((E) => {
    let [P] = E;
    P && P.target === u && C && e && (C.unobserve(e), cancelAnimationFrame(m), m = requestAnimationFrame(() => {
      var M;
      (M = C) == null || M.observe(e);
    })), r();
  }), u && !f && C.observe(u), e && C.observe(e));
  let p, v = f ? ln(t) : null;
  f && S();
  function S() {
    const E = ln(t);
    v && !Xl(v, E) && r(), v = E, p = requestAnimationFrame(S);
  }
  return r(), () => {
    var E;
    h.forEach((P) => {
      o && P.removeEventListener("scroll", r), i && P.removeEventListener("resize", r);
    }), b == null || b(), (E = C) == null || E.disconnect(), C = null, f && cancelAnimationFrame(p);
  };
}
const Dv = mv, Lv = pv, zv = cv, Fv = vv, Uv = uv, Ys = lv, Vv = hv, Hv = (t, e, r) => {
  const n = /* @__PURE__ */ new Map(), o = r ?? {}, i = {
    ...Mv,
    ...o.platform,
    _c: n
  };
  return dv(t, e, {
    ...o,
    platform: i
  });
};
var Wv = typeof document < "u", qv = function() {
}, ha = Wv ? Nc : qv;
function Oa(t, e) {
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
        if (!Oa(t[n], e[n]))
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
      if (!(i === "_owner" && t.$$typeof) && !Oa(t[i], e[i]))
        return !1;
    }
    return !0;
  }
  return t !== t && e !== e;
}
function Yl(t) {
  return typeof window > "u" ? 1 : (t.ownerDocument.defaultView || window).devicePixelRatio || 1;
}
function Ks(t, e) {
  const r = Yl(t);
  return Math.round(e * r) / r;
}
function vo(t) {
  const e = w.useRef(t);
  return ha(() => {
    e.current = t;
  }), e;
}
function Zv(t) {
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
  } = t, [h, b] = w.useState({
    x: 0,
    y: 0,
    strategy: r,
    placement: e,
    middlewareData: {},
    isPositioned: !1
  }), [m, C] = w.useState(n);
  Oa(m, n) || C(n);
  const [p, v] = w.useState(null), [S, E] = w.useState(null), P = w.useCallback((Z) => {
    Z !== T.current && (T.current = Z, v(Z));
  }, []), M = w.useCallback((Z) => {
    Z !== R.current && (R.current = Z, E(Z));
  }, []), j = i || p, _ = d || S, T = w.useRef(null), R = w.useRef(null), D = w.useRef(h), W = f != null, K = vo(f), xe = vo(o), B = vo(u), ce = w.useCallback(() => {
    if (!T.current || !R.current)
      return;
    const Z = {
      placement: e,
      strategy: r,
      middleware: m
    };
    xe.current && (Z.platform = xe.current), Hv(T.current, R.current, Z).then((fe) => {
      const te = {
        ...fe,
        // The floating element's position may be recomputed while it's closed
        // but still mounted (such as when transitioning out). To ensure
        // `isPositioned` will be `false` initially on the next open, avoid
        // setting it to `true` when `open === false` (must be specified).
        isPositioned: B.current !== !1
      };
      q.current && !Oa(D.current, te) && (D.current = te, ei.flushSync(() => {
        b(te);
      }));
    });
  }, [m, e, r, xe, B]);
  ha(() => {
    u === !1 && D.current.isPositioned && (D.current.isPositioned = !1, b((Z) => ({
      ...Z,
      isPositioned: !1
    })));
  }, [u]);
  const q = w.useRef(!1);
  ha(() => (q.current = !0, () => {
    q.current = !1;
  }), []), ha(() => {
    if (j && (T.current = j), _ && (R.current = _), j && _) {
      if (K.current)
        return K.current(j, _, ce);
      ce();
    }
  }, [j, _, ce, K, W]);
  const V = w.useMemo(() => ({
    reference: T,
    floating: R,
    setReference: P,
    setFloating: M
  }), [P, M]), re = w.useMemo(() => ({
    reference: j,
    floating: _
  }), [j, _]), ue = w.useMemo(() => {
    const Z = {
      position: r,
      left: 0,
      top: 0
    };
    if (!re.floating)
      return Z;
    const fe = Ks(re.floating, h.x), te = Ks(re.floating, h.y);
    return l ? {
      ...Z,
      transform: "translate(" + fe + "px, " + te + "px)",
      ...Yl(re.floating) >= 1.5 && {
        willChange: "transform"
      }
    } : {
      position: r,
      left: fe,
      top: te
    };
  }, [r, l, re.floating, h.x, h.y]);
  return w.useMemo(() => ({
    ...h,
    update: ce,
    refs: V,
    elements: re,
    floatingStyles: ue
  }), [h, ce, V, re, ue]);
}
const Gv = (t) => {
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
      return n && e(n) ? n.current != null ? Ys({
        element: n.current,
        padding: o
      }).fn(r) : {} : n ? Ys({
        element: n,
        padding: o
      }).fn(r) : {};
    }
  };
}, Xv = (t, e) => {
  const r = Dv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, Yv = (t, e) => {
  const r = Lv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, Kv = (t, e) => ({
  fn: Vv(t).fn,
  options: [t, e]
}), Jv = (t, e) => {
  const r = zv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, Qv = (t, e) => {
  const r = Fv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, eb = (t, e) => {
  const r = Uv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
}, tb = (t, e) => {
  const r = Gv(t);
  return {
    name: r.name,
    fn: r.fn,
    options: [t, e]
  };
};
var rb = Object.defineProperty, nb = (t, e) => rb(t, "name", { value: e, configurable: !0 }), ab = /* @__PURE__ */ w.forwardRef(
  /* @__PURE__ */ nb(function(e, r) {
    const { children: n, width: o = 10, height: i = 5, ...d } = e;
    return /* @__PURE__ */ a(
      vr.svg,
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
), ob = Object.defineProperty, ib = (t, e) => ob(t, "name", { value: e, configurable: !0 });
function Kl(t) {
  const [e, r] = w.useState(void 0);
  return Dt(() => {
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
ib(Kl, "useSize");
var sb = Object.defineProperty, _r = (t, e) => sb(t, "name", { value: e, configurable: !0 }), Js = {
  Partial: "partial"
}, Qs = {
  Optimized: "optimized",
  Always: "always"
}, Jl = "Popper", [Ql, ec] = /* @__PURE__ */ za(Jl), [db, tc] = Ql(Jl), lb = /* @__PURE__ */ _r((t) => {
  const { __scopePopper: e, children: r } = t, [n, o] = w.useState(null), [i, d] = w.useState(void 0);
  return /* @__PURE__ */ a(
    db,
    {
      scope: e,
      anchor: n,
      onAnchorChange: o,
      placementState: i,
      setPlacementState: d,
      children: r
    }
  );
}, "Popper"), cb = "PopperAnchor", ub = /* @__PURE__ */ w.forwardRef(
  /* @__PURE__ */ _r(function(e, r) {
    const { __scopePopper: n, virtualRef: o, ...i } = e, d = tc(cb, n), l = w.useRef(null), f = d.onAnchorChange, u = w.useCallback(
      (v) => {
        l.current = v, v && f(v);
      },
      [f]
    ), h = rr(r, u), b = w.useRef(null);
    w.useEffect(() => {
      if (!o)
        return;
      const v = b.current;
      b.current = o.current, v !== b.current && f(b.current);
    });
    const m = d.placementState && Qa(d.placementState), C = m == null ? void 0 : m[0], p = m == null ? void 0 : m[1];
    return o ? null : /* @__PURE__ */ a(
      vr.div,
      {
        "data-radix-popper-side": C,
        "data-radix-popper-align": p,
        ...i,
        ref: h
      }
    );
  }, "PopperAnchor")
), rc = "PopperContent", [fb, mb] = Ql(rc), pb = /* @__PURE__ */ w.forwardRef(
  /* @__PURE__ */ _r(function(e, r) {
    var Ge, de, Le, Ne, $e, Ee, ye;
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
      sticky: m = Js.Partial,
      hideWhenDetached: C = !1,
      updatePositionStrategy: p = Qs.Optimized,
      onPlaced: v,
      ...S
    } = e, E = tc(rc, n), [P, M] = w.useState(null), j = rr(r, M), [_, T] = w.useState(null), R = Kl(_), D = (R == null ? void 0 : R.width) ?? 0, W = (R == null ? void 0 : R.height) ?? 0, K = o + (d !== "center" ? "-" + d : ""), xe = typeof b == "number" ? b : { top: 0, right: 0, bottom: 0, left: 0, ...b }, B = Array.isArray(h) ? h : [h], ce = B.length > 0, q = {
      padding: xe,
      boundary: B.filter(nc),
      // with `strategy: 'fixed'`, this is the only way to get it to respect boundaries
      altBoundary: ce
    }, { refs: V, floatingStyles: re, placement: ue, isPositioned: Z, middlewareData: fe } = Zv({
      // default to `fixed` strategy so users don't have to pick and we also avoid focus scroll issues
      strategy: "fixed",
      placement: K,
      whileElementsMounted: /* @__PURE__ */ _r((...le) => jv(...le, {
        animationFrame: p === Qs.Always
      }), "whileElementsMounted"),
      elements: {
        reference: E.anchor
      },
      middleware: [
        Xv({ mainAxis: i + W, alignmentAxis: l }),
        u && Yv({
          mainAxis: !0,
          crossAxis: !1,
          // Spread rather than passing `limiter: undefined`, which
          // `exactOptionalPropertyTypes` rejects for Floating UI's optional option.
          ...m === Js.Partial ? { limiter: Kv() } : {},
          ...q
        }),
        u && Jv({ ...q }),
        Qv({
          ...q,
          apply: /* @__PURE__ */ _r(({ elements: le, rects: A, availableWidth: L, availableHeight: we }) => {
            const { width: We, height: Ye } = A.reference, it = le.floating.style;
            it.setProperty("--radix-popper-available-width", `${L}px`), it.setProperty("--radix-popper-available-height", `${we}px`), it.setProperty("--radix-popper-anchor-width", `${We}px`), it.setProperty("--radix-popper-anchor-height", `${Ye}px`);
          }, "apply")
        }),
        _ && tb({ element: _, padding: f }),
        gb({ arrowWidth: D, arrowHeight: W }),
        C && // `hide` detects whether the anchor (reference) is clipped, so when
        // no explicit `collisionBoundary` is set we omit `boundary` entirely
        // and fall back to Floating UI's default clipping ancestors (e.g. a
        // scrollable menu). This lets an occluded submenu hide once its anchor
        // scrolls out of view (#3237). The collision/size middlewares
        // deliberately keep the viewport-based default to avoid clamping
        // content rendered inside transformed or overflow-clipping portal
        // containers. The key is omitted rather than set to `undefined`
        // because `exactOptionalPropertyTypes` rejects the explicit value.
        eb(
          ce ? { strategy: "referenceHidden", ...q } : {
            strategy: "referenceHidden",
            padding: q.padding,
            altBoundary: q.altBoundary
          }
        )
      ]
    }), te = E.setPlacementState;
    Dt(() => (te(ue), () => {
      te(void 0);
    }), [ue, te]);
    const [Ze, _e] = Qa(ue), Oe = sn(v);
    Dt(() => {
      Z && (Oe == null || Oe());
    }, [Z, Oe]);
    const Fe = (Ge = fe.arrow) == null ? void 0 : Ge.x, Je = (de = fe.arrow) == null ? void 0 : de.y, $ = ((Le = fe.arrow) == null ? void 0 : Le.centerOffset) !== 0, [ae, Se] = w.useState();
    return Dt(() => {
      P && Se(window.getComputedStyle(P).zIndex);
    }, [P]), /* @__PURE__ */ a(
      "div",
      {
        ref: V.setFloating,
        "data-radix-popper-content-wrapper": "",
        style: {
          ...re,
          transform: Z ? re.transform : "translate(0, -200%)",
          // keep off the page when measuring
          minWidth: "max-content",
          zIndex: ae,
          "--radix-popper-transform-origin": [
            (Ne = fe.transformOrigin) == null ? void 0 : Ne.x,
            ($e = fe.transformOrigin) == null ? void 0 : $e.y
          ].join(" "),
          // hide the content if using the hide middleware and should be hidden
          // set visibility to hidden and disable pointer events so the UI behaves
          // as if the PopperContent isn't there at all
          ...((Ee = fe.hide) == null ? void 0 : Ee.referenceHidden) && {
            visibility: "hidden",
            pointerEvents: "none"
          }
        },
        dir: e.dir,
        children: /* @__PURE__ */ a(
          fb,
          {
            scope: n,
            placedSide: Ze,
            placedAlign: _e,
            onArrowChange: T,
            arrowX: Fe,
            arrowY: Je,
            shouldHideArrow: $,
            children: /* @__PURE__ */ a(
              vr.div,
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
                  animation: Z ? (ye = S.style) == null ? void 0 : ye.animation : "none"
                }
              }
            )
          }
        )
      }
    );
  }, "PopperContent")
), hb = "PopperArrow", vb = {
  top: "bottom",
  right: "left",
  bottom: "top",
  left: "right"
}, bb = /* @__PURE__ */ w.forwardRef(
  /* @__PURE__ */ _r(function(e, r) {
    const { __scopePopper: n, ...o } = e, i = mb(hb, n), d = vb[i.placedSide];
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
            ab,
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
function nc(t) {
  return t !== null;
}
_r(nc, "isNotNull");
var gb = /* @__PURE__ */ _r((t) => ({
  name: "transformOrigin",
  options: t,
  fn(e) {
    var S, E, P;
    const { placement: r, rects: n, middlewareData: o } = e, d = ((S = o.arrow) == null ? void 0 : S.centerOffset) !== 0, l = d ? 0 : t.arrowWidth, f = d ? 0 : t.arrowHeight, [u, h] = Qa(r), b = { start: "0%", center: "50%", end: "100%" }[h], m = (((E = o.arrow) == null ? void 0 : E.x) ?? 0) + l / 2, C = (((P = o.arrow) == null ? void 0 : P.y) ?? 0) + f / 2;
    let p = "", v = "";
    return u === "bottom" ? (p = d ? b : `${m}px`, v = `${-f}px`) : u === "top" ? (p = d ? b : `${m}px`, v = `${n.floating.height + f}px`) : u === "right" ? (p = `${-f}px`, v = d ? b : `${C}px`) : u === "left" && (p = `${n.floating.width + f}px`, v = d ? b : `${C}px`), { data: { x: p, y: v } };
  }
}), "transformOrigin");
function Qa(t) {
  const [e, r = "center"] = t.split("-");
  return [e, r];
}
_r(Qa, "getSideAndAlignFromPlacement");
var xb = Object.defineProperty, br = (t, e) => xb(t, "name", { value: e, configurable: !0 }), Ei = "Popover", [ac, gg] = /* @__PURE__ */ za(Ei, [
  ec
]), eo = ec(), [yb, Pn] = ac(Ei), wb = /* @__PURE__ */ br((t) => {
  const {
    __scopePopover: e,
    children: r,
    open: n,
    defaultOpen: o,
    onOpenChange: i,
    modal: d = !1
  } = t, l = eo(e), f = w.useRef(null), [u, h] = w.useState(!1), [b, m] = w.useState(0), [C, p] = w.useState(0), [v, S] = oi({
    prop: n,
    defaultProp: o ?? !1,
    onChange: i,
    caller: Ei
  });
  return /* @__PURE__ */ a(lb, { ...l, children: /* @__PURE__ */ a(
    yb,
    {
      scope: e,
      contentId: yn(),
      titleId: yn(),
      descriptionId: yn(),
      titlePresent: b > 0,
      descriptionPresent: C > 0,
      setTitleCount: m,
      setDescriptionCount: p,
      triggerRef: f,
      open: v,
      onOpenChange: S,
      onOpenToggle: w.useCallback(() => S((E) => !E), [S]),
      hasCustomAnchor: u,
      onCustomAnchorAdd: w.useCallback(() => h(!0), []),
      onCustomAnchorRemove: w.useCallback(() => h(!1), []),
      modal: d,
      children: r
    }
  ) });
}, "Popover"), kb = "PopoverTrigger", Nb = /* @__PURE__ */ w.forwardRef(
  /* @__PURE__ */ br(function(e, r) {
    const { __scopePopover: n, ...o } = e, i = Pn(kb, n), d = eo(n), l = rr(r, i.triggerRef), f = /* @__PURE__ */ a(
      vr.button,
      {
        type: "button",
        "aria-haspopup": "dialog",
        "aria-expanded": i.open,
        "aria-controls": i.open ? i.contentId : void 0,
        "data-state": Ti(i.open),
        ...o,
        ref: l,
        onClick: Wt(e.onClick, i.onOpenToggle)
      }
    );
    return i.hasCustomAnchor ? f : /* @__PURE__ */ a(ub, { asChild: !0, ...d, children: f });
  }, "PopoverTrigger")
), oc = "PopoverPortal", [Cb, _b] = ac(oc, {
  forceMount: void 0
}), Sb = /* @__PURE__ */ br((t) => {
  const { __scopePopover: e, forceMount: r, children: n, container: o } = t, i = Pn(oc, e);
  return /* @__PURE__ */ a(Cb, { scope: e, forceMount: r, children: /* @__PURE__ */ a(Jn, { present: r || i.open, children: /* @__PURE__ */ a(ul, { asChild: !0, container: o, children: n }) }) });
}, "PopoverPortal"), Zn = "PopoverContent", Eb = /* @__PURE__ */ w.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ br(function(e, r) {
    const n = _b(Zn, e.__scopePopover), { forceMount: o = n.forceMount, ...i } = e, d = Pn(Zn, e.__scopePopover);
    return /* @__PURE__ */ a(Jn, { present: o || d.open, children: d.modal ? /* @__PURE__ */ a(Ab, { ...i, ref: r }) : /* @__PURE__ */ a(Pb, { ...i, ref: r }) });
  }, "PopoverContent")
), Tb = /* @__PURE__ */ Fa("PopoverContent.RemoveScroll"), Ab = /* @__PURE__ */ w.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ br(function(e, r) {
    const n = Pn(Zn, e.__scopePopover), o = w.useRef(null), i = rr(r, o), d = w.useRef(!1), { nodes: l, registry: f } = li();
    return w.useEffect(() => {
      const u = o.current;
      if (u) {
        const h = u.ownerDocument;
        return Ha(/* @__PURE__ */ new Set([u]), h.body);
      }
    }, []), /* @__PURE__ */ a(
      fi,
      {
        as: Tb,
        allowPinchZoom: !0,
        shards: w.useMemo(
          () => [o, ...l.map((u) => ({ current: u }))],
          [o, l]
        ),
        children: /* @__PURE__ */ a(
          ic,
          {
            ...e,
            ref: i,
            branchNodes: l,
            branchRegistry: f,
            trapFocus: n.open,
            disableOutsidePointerEvents: !0,
            onCloseAutoFocus: Wt(e.onCloseAutoFocus, (u) => {
              var h;
              u.preventDefault(), d.current || (h = n.triggerRef.current) == null || h.focus();
            }),
            onPointerDownOutside: Wt(
              e.onPointerDownOutside,
              (u) => {
                const h = u.detail.originalEvent, b = h.button === 0 && h.ctrlKey === !0, m = h.button === 2 || b;
                d.current = m;
              },
              { checkForDefaultPrevented: !1 }
            ),
            onFocusOutside: Wt(
              e.onFocusOutside,
              (u) => u.preventDefault(),
              { checkForDefaultPrevented: !1 }
            )
          }
        )
      }
    );
  }, "PopoverContentModal")
), Pb = /* @__PURE__ */ w.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ br(function(e, r) {
    const n = Pn(Zn, e.__scopePopover), o = w.useRef(!1), i = w.useRef(!1);
    return /* @__PURE__ */ a(
      ic,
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
), ic = /* @__PURE__ */ w.forwardRef(
  // blank line to reduce diff noise
  /* @__PURE__ */ br(function(e, r) {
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
      branchNodes: C,
      branchRegistry: p,
      ...v
    } = e, S = Pn(Zn, n), E = eo(n), [P, M] = w.useState(null), j = rr(r, M);
    return al(P), Ua(), /* @__PURE__ */ a(di, { registry: p, children: /* @__PURE__ */ a(
      rl,
      {
        asChild: !0,
        loop: !0,
        trapped: o,
        branches: C,
        onMountAutoFocus: i,
        onUnmountAutoFocus: d,
        children: /* @__PURE__ */ a(
          Jd,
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
              pb,
              {
                "data-state": Ti(S.open),
                role: "dialog",
                id: S.contentId,
                "aria-labelledby": S.titlePresent ? S.titleId : void 0,
                "aria-describedby": S.descriptionPresent ? sc(m, S.descriptionId) : m,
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
), Rb = /* @__PURE__ */ w.forwardRef(
  /* @__PURE__ */ br(function(e, r) {
    const { __scopePopover: n, ...o } = e, i = eo(n);
    return /* @__PURE__ */ a(bb, { ...i, ...o, ref: r });
  }, "PopoverArrow")
);
function Ti(t) {
  return t ? "open" : "closed";
}
br(Ti, "getState");
function sc(...t) {
  const e = /* @__PURE__ */ new Set();
  for (const r of t)
    if (typeof r == "string")
      for (const n of String(r).trim().split(/\s+/))
        n && e.add(n);
  return e.size > 0 ? Array.from(e).join(" ") : void 0;
}
br(sc, "concatAriaDescribedby");
function Ib(t) {
  switch (t) {
    case "synced":
      return {
        text: "已同步",
        cls: "bg-[var(--success-bg)] text-[var(--success-fg)] border-[var(--success-border)]",
        icon: /* @__PURE__ */ a(tn, { className: "w-3.5 h-3.5 text-[var(--success)] shrink-0" })
      };
    case "syncing":
      return {
        text: "同步中",
        cls: "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]",
        icon: /* @__PURE__ */ a(Hn, { className: "w-3.5 h-3.5 text-[var(--tone-sky)] animate-spin shrink-0" })
      };
    case "lagging":
      return {
        text: "存在滞后",
        cls: "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)]",
        icon: /* @__PURE__ */ a(Vo, { className: "w-3.5 h-3.5 text-[var(--warning)] shrink-0" })
      };
    case "stale":
      return {
        text: "较长时间未更新",
        cls: "bg-[var(--warning-bg)] text-[var(--warning-fg)] border-[var(--warning-border)]",
        icon: /* @__PURE__ */ a(Vo, { className: "w-3.5 h-3.5 text-[var(--warning)] shrink-0" })
      };
    case "error":
      return {
        text: "同步异常",
        cls: "bg-[var(--destructive-bg)] text-[var(--destructive-fg)] border-[var(--destructive-border)]",
        icon: /* @__PURE__ */ a(_n, { className: "w-3.5 h-3.5 text-[var(--destructive)] shrink-0" })
      };
  }
}
const ed = "邮箱未开通", bo = "当前登录邮箱尚未开通企业邮局，未同步收发目录；可切换名下已开通的协作 Bot 邮箱使用，或联系管理员开通";
function Ob(t) {
  return t.overallState === "error" && (t.summaryText.includes("尚未开通企业邮局") || t.directories.some((e) => e.detail.includes("尚未开通企业邮局")));
}
function $b({
  syncHealth: t,
  onRefresh: e,
  compact: r = !1,
  theme: n,
  hostTokensInherited: o = !1
}) {
  const i = t.overallState !== "synced", d = t.overallState === "error", l = Ob(t), f = n ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), u = l ? ed : r ? d ? "连接异常" : i ? "同步滞后" : t.summaryText : t.summaryText, h = l ? bo : `邮箱同步状态：${t.summaryText}`, b = l ? `${ed}：${bo}` : "邮箱同步状态";
  return /* @__PURE__ */ s(wb, { children: [
    /* @__PURE__ */ a(Nb, { asChild: !0, children: r && !i ? /* @__PURE__ */ s(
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
            _n,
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
    /* @__PURE__ */ a(Sb, { children: /* @__PURE__ */ a(
      "div",
      {
        className: "torchlink-mount-root",
        "data-torchling-theme": "v3",
        "data-theme": f,
        "data-host-tokens": o ? "inherited" : "fallback",
        children: /* @__PURE__ */ s(
          Eb,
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
                  children: bo
                }
              ) : i ? /* @__PURE__ */ a(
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
                  icon: /* @__PURE__ */ a(_n, { className: "w-3.5 h-3.5 text-[var(--warning)] shrink-0" })
                } : Ib(m.state);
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
              /* @__PURE__ */ a(Rb, { className: "fill-[var(--popover)]" })
            ]
          }
        )
      }
    ) })
  ] });
}
const Mb = 80, Ai = /[\r\n\x00-\x1F\x7F\u2028\u2029]/, Bb = /^(?:local[-_]?user[-_]?|usr[-_]|user[-_]|uid[-_]|prn[-_]|acct[-_]|member[-_]|cuid[-_]|tl\d*[-_]|sso:)/i, jb = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, Db = /^[0-9a-f]{32}$/i, dc = /(?:^|[^0-9a-f])(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})(?=$|[^0-9a-f])/i, td = /\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})\b/gi, Lb = /^\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})\s*(?:[(（<]\s*([^)）>]+?)\s*[)）>])?\s*$/i, zb = /^\s*((?:local[-_]?user[-_]?|usr[-_]|user[-_]|uid[-_]|prn[-_]|acct[-_]|member[-_]|cuid[-_]|tl\d*[-_])[a-z0-9._:@-]*)\s*(?:[(（<]\s*([^)）>]+?)\s*[)）>])?\s*$/i;
function Yo(t, e = Mb) {
  const r = Array.from(t);
  return r.length > e ? r.slice(0, e).join("").trim() : t.trim();
}
function zr(t, e) {
  if (typeof t != "string" || Ai.test(t)) return !0;
  const r = t.trim();
  if (!r || Bb.test(r) || jb.test(r) || Db.test(r) || dc.test(r)) return !0;
  const n = e == null ? void 0 : e.trim();
  return !!(n && r.toLowerCase() === n.toLowerCase() && /^[a-z0-9._:@-]+$/i.test(r) && /[\d_-]/.test(r));
}
function xn(t, e) {
  if (zr(t, e))
    return "本人";
  const r = Yo(t.trim());
  return !r || zr(r, e) ? "本人" : r;
}
function Qr(t) {
  const e = (t == null ? void 0 : t.trim()) ?? "";
  if (!e || Ai.test(e)) return "企业成员";
  const r = e.indexOf("@");
  if (r > 0) {
    const n = e.slice(0, r).trim();
    return n && !zr(n) ? e : "企业成员";
  }
  return zr(e) ? "企业成员" : e;
}
function va(t, e) {
  if (typeof t != "string" || Ai.test(t))
    return Qr(e);
  const r = t.trim();
  if (!r)
    return Qr(e);
  if (r.startsWith("发往 ")) {
    const l = r.slice(3).trim(), f = va(l, e);
    return Yo(`发往 ${f}`);
  }
  const n = r.match(Lb);
  if (n)
    return Qr(n[2] || e);
  const o = r.match(zb);
  if (o)
    return Qr(o[2] || e);
  let i = r;
  if (dc.test(r)) {
    const l = Qr(e), f = r.replace(td, "").replace(/\s{2,}/g, " ").trim();
    if (!f || /^(?:user|usr|uid|member|acct|local[-_]?user|id)$/i.test(f) || zr(f))
      return l;
    i = r.replace(td, l);
  } else if (zr(r))
    return Qr(e);
  const d = Yo(i);
  return !d || zr(d) ? Qr(e) : d;
}
function Ko(t) {
  var r;
  return ((r = t.split("@")[0]) == null ? void 0 : r.trim()) || t;
}
function Fb(t) {
  var n;
  const e = Ko(t.mailbox);
  return `${t.name.includes("｜") && ((n = t.name.split("｜").pop()) == null ? void 0 : n.trim()) || t.name.trim()} · ${e}`;
}
function Ub(t) {
  return `<!doctype html><html><head><meta charset="utf-8" /><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none';" /></head><body style="margin:0;padding:8px 10px;background:#fcfbf7;font-family:'PingFang SC','Hiragino Sans GB','Noto Sans SC','Microsoft YaHei',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:13.5px;color:#0e2b27;line-height:1.65;">${t.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "").replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, "").replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, "").replace(/<embed\b[^>]*\/?>/gi, "").replace(/<meta\b[^>]*\/?>/gi, "").replace(/<base\b[^>]*\/?>/gi, "").replace(/<\/?form\b[^>]*>/gi, "").replace(
    /<img\b[^>]*>/gi,
    '<span style="display:inline-block;padding:2px 8px;border-radius:6px;background:#eef2ee;color:#425f59;font-size:11px;border:1px solid #d5e0db;">[已默认隐藏外部远程图片]</span>'
  )}</body></html>`;
}
function Vb({ message: t }) {
  return t.bodyHtml ? /* @__PURE__ */ s("div", { className: "space-y-2", children: [
    t.hasRemoteImages && /* @__PURE__ */ a("div", { className: "inline-flex items-center gap-1.5 rounded-[8px] bg-[var(--muted)] border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--muted-foreground)]", children: "已默认隐藏外部远程图片，防止发件方追踪阅读记录" }),
    /* @__PURE__ */ a(
      "iframe",
      {
        title: `邮件正文-${t.id}`,
        sandbox: "",
        referrerPolicy: "no-referrer",
        srcDoc: Ub(t.bodyHtml),
        className: "w-full min-h-[120px] rounded-[10px] border border-[var(--border)] bg-[#fcfbf7]"
      }
    )
  ] }) : /* @__PURE__ */ a("div", { className: "whitespace-pre-wrap text-[13.5px] text-[var(--foreground)] leading-relaxed", children: t.bodyText });
}
function rd({ refreshSignal: t = 0 }) {
  var Gt;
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
    resolvedTheme: C,
    hostTokensInherited: p
  } = Sn(), v = C ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), S = p ?? !1, E = n.status === "offline", [P, M] = k("inbox"), [j, _] = k(!1), [T, R] = k([]), [D, W] = k([]), [K, xe] = k([]), [B, ce] = k([]), [q, V] = k([]), [re, ue] = k("all"), [Z, fe] = k([]), [te, Ze] = k(!1), [_e, Oe] = k(!1), [Fe, Je] = k(""), [$, ae] = k(""), [Se, Ge] = k(null), [de, Le] = k(!1), [Ne, $e] = k(null), [Ee, ye] = k([]), [le, A] = k(null), [L, we] = k({}), [We, Ye] = k({}), [it, xt] = k(null), [O, U] = k(""), [oe, ie] = k(null), [Xe, ke] = k(null), [Qe, Ke] = k(!1), Pt = $t(null);
  Pt.current = Ne;
  const Rt = $t(!1), ot = $t(0), et = $t(null);
  rt(() => () => {
    var y;
    ot.current += 1, (y = et.current) == null || y.abort(), et.current = null;
  }, []);
  const pt = (Gt = u == null ? void 0 : u.confirmedEmailsOnly) != null && Gt.length ? u.confirmedEmailsOnly : u != null && u.contactEmail ? [u.contactEmail] : void 0, Et = (y) => y instanceof Error && y.name === "AbortError", Ce = bt(
    async (y) => {
      var cn;
      const Y = ++ot.current;
      (cn = et.current) == null || cn.abort();
      const be = new AbortController();
      et.current = be;
      const ze = () => Y !== ot.current || be.signal.aborted, Ve = {
        folder: pt || P === "drafts" ? void 0 : P,
        search: i,
        confirmedEmailsOnly: pt
      }, It = (Be) => Et(Be) ? !1 : Be instanceof Mt && (Be.code === "401_UNAUTHENTICATED" || ua(Be, {
        source: "sub_api",
        sessionLoaded: !0
      })) ? (m == null || m(Be), !0) : !1, nr = e.listMailThreads(Ve, { signal: be.signal }), Gr = Promise.allSettled([
        e.listMailThreads(void 0, { signal: be.signal }),
        e.listDrafts({ signal: be.signal }),
        e.listBots(void 0, { signal: be.signal })
      ]);
      let $r = !1, ar = null;
      try {
        let Be = await nr;
        if (ze()) return;
        const zt = Pt.current;
        if (y != null && y.refreshActiveDetail && P !== "drafts" && zt && Be.some((ht) => ht.id === zt))
          try {
            const ht = await e.getMailThread(zt);
            if (ze()) return;
            ht && (Be = Be.map((ft) => ft.id === ht.id ? ht : ft));
          } catch {
          }
        if (ze()) return;
        $r = !0, W(Be), $e((ht) => P === "drafts" || Be.length === 0 ? null : u != null && u.threadId && Be.some((ft) => ft.id === u.threadId) ? u.threadId : ht && Be.some((ft) => ft.id === ht) ? ht : Be[0].id), P !== "drafts" && ke(null);
      } catch (Be) {
        if (ze() || Et(Be) || It(Be)) return;
        ar = Ot(Be, "刷新邮件目录失败，请稍后重试");
      }
      const Xr = async () => {
        const [Be, zt, ht] = await Gr;
        if (ze()) return;
        for (const St of [Be, zt, ht])
          if (St.status === "rejected" && It(St.reason))
            return;
        let ft = ar;
        if (Be.status === "fulfilled") {
          const St = Be.value;
          R(St);
          const I = /* @__PURE__ */ new Map();
          for (const F of St)
            for (const G of F.labels)
              I.has(G.id) || I.set(G.id, G);
          xe(Array.from(I.values()));
        } else !ft && !Et(Be.reason) && (ft = Ot(Be.reason, "加载邮件列表失败，请稍后重试"));
        if (zt.status === "fulfilled" ? fe(zt.value) : !ft && !Et(zt.reason) && (ft = Ot(zt.reason, "加载草稿列表失败，请稍后重试")), ht.status === "fulfilled") {
          const St = ht.value;
          ce(St), V(St.filter((I) => I.status === "active"));
        } else !ft && !Et(ht.reason) && (ft = Ot(ht.reason, "加载协作 Bot 列表失败，请稍后重试"));
        ze() || ke($r && P !== "drafts" ? null : ft);
      };
      P === "sent" && !pt ? Xr() : await Xr();
    },
    [
      e,
      P,
      i,
      pt == null ? void 0 : pt.join(","),
      u == null ? void 0 : u.threadId,
      m
    ]
  ), kt = bt(
    async (y) => {
      if (!Rt.current) {
        Rt.current = !0, y.manual && Ke(!0);
        try {
          await Ce({ refreshActiveDetail: !0 });
        } catch {
        } finally {
          Rt.current = !1, y.manual && Ke(!1);
        }
      }
    },
    [Ce]
  );
  rt(() => {
    Ce();
  }, [Ce, t]), rt(() => {
    if (E || l) return;
    const y = 25e3, Y = () => typeof document > "u" || document.visibilityState === "visible", be = () => {
      Y() && kt({ manual: !1 });
    }, ze = window.setInterval(be, y), Ve = () => {
      document.visibilityState === "visible" && be();
    };
    return document.addEventListener("visibilitychange", Ve), () => {
      window.clearInterval(ze), document.removeEventListener("visibilitychange", Ve);
    };
  }, [E, l, kt]);
  const Nt = bt(
    (y) => {
      var ze;
      if (y.botId) {
        const Ve = B.find((It) => It.id === y.botId);
        if (Ve) return Ve;
      }
      const Y = (ze = y.messages.find((Ve) => !!Ve.senderBotId)) == null ? void 0 : ze.senderBotId;
      if (Y) {
        const Ve = B.find((It) => It.id === Y);
        if (Ve) return Ve;
      }
      const be = new Set(y.participants.map((Ve) => Ve.toLowerCase()));
      return B.find((Ve) => be.has(Ve.mailbox.toLowerCase()));
    },
    [B]
  ), Tt = bt(
    (y) => {
      if (re === "all") return !0;
      if (re === "human")
        return !Nt(y);
      const Y = B.find((ze) => ze.id === re), be = Y == null ? void 0 : Y.mailbox.toLowerCase();
      return y.botId === re || y.messages.some((ze) => ze.senderBotId === re) || (be ? y.participants.some((ze) => ze.toLowerCase() === be) : !1);
    },
    [re, B, Nt]
  ), ct = je(
    () => D.filter(Tt),
    [D, Tt]
  ), Ct = je(() => re === "all" ? Z : re === "human" ? Z.filter((y) => y.senderMode !== "bot" && !y.botId) : Z.filter((y) => y.botId === re), [Z, re]), Pe = je(() => {
    const y = T.filter(Tt);
    return {
      inbox: y.filter((Y) => Y.folder === "inbox").length,
      pending: y.filter((Y) => Y.pending).length,
      starred: y.filter((Y) => Y.starred).length,
      sent: y.filter((Y) => Y.folder === "sent").length,
      drafts: Ct.length,
      archived: y.filter((Y) => Y.folder === "archived").length
    };
  }, [T, Tt, Ct.length]), gr = je(() => {
    const y = Ko(r.mailboxAddress);
    return zr(y, r.userId) ? "本人" : y;
  }, [r.mailboxAddress, r.userId]);
  rt(() => {
    P !== "drafts" && $e((y) => ct.length === 0 ? null : y && ct.some((Y) => Y.id === y) ? y : ct[0].id);
  }, [ct, P]);
  const x = je(
    () => ct.find((y) => y.id === Ne) ?? null,
    [ct, Ne]
  ), pe = () => {
    Ze(!0);
  }, ve = () => {
    var y;
    !x || E || (Je(((y = q[0]) == null ? void 0 : y.id) ?? ""), ae(""), Ge(null), Oe(!0));
  }, ne = async () => {
    if (!(!x || E || de)) {
      if (!Fe) {
        Ge("请选择一个运行中的本企业内部 Bot");
        return;
      }
      Le(!0), Ge(null);
      try {
        const y = await e.internalForwardToBot({
          sourceThreadId: x.id,
          targetBotId: Fe,
          internalNote: $
        });
        Oe(!1), ie(y.message), await Ce(), $e(y.thread.id);
      } catch (y) {
        Ge(y instanceof Error ? y.message : "内部转发失败");
      } finally {
        Le(!1);
      }
    }
  }, at = (y) => {
    ye(
      (Y) => Y.includes(y) ? Y.filter((be) => be !== y) : [...Y, y]
    );
  }, Me = async (y, Y, be) => {
    if (Ee.length === 0 || E) return;
    const ze = [...Ee];
    try {
      ke(null), await e.updateMailThreads(ze, Y), ye([]), await Ce(), A({
        message: `已对 ${ze.length} 封邮件执行“${y}”`,
        undo: async () => {
          try {
            await e.updateMailThreads(ze, be), A(null), await Ce();
          } catch (Ve) {
            ke(Ot(Ve, "撤销操作失败，请稍后重试"));
          }
        }
      });
    } catch (Ve) {
      ke(Ot(Ve, `${y}操作失败，请稍后重试`));
    }
  }, nt = async (y) => {
    if (!E)
      try {
        ke(null), await e.updateMailThreads([y.id], { starred: !y.starred }), await Ce();
      } catch (Y) {
        ke(Ot(Y, "更新星标状态失败，请稍后重试"));
      }
  }, _t = async (y) => {
    if (!E)
      try {
        ke(null), await e.takeoverMailThread(y.id), ie("已由你接手该会话，已立即停止该会话的 Bot 排队与自动回复。"), await Ce();
      } catch (Y) {
        ke(Ot(Y, "人工接管失败，请稍后重试"));
      }
  }, qr = async (y, Y) => {
    if (!E)
      try {
        ke(null);
        const be = await e.manualReconcileMailAction(y, {
          finding: Y,
          checkedBy: xn(r.name, r.userId),
          note: O.trim() || (Y === "confirmed_in_sent" ? "已发箱可见" : "已发箱确认无此邮件")
        });
        xt(null), U(""), ie(be.message), await Ce();
      } catch (be) {
        ke(Ot(be, "登记人工核验结果失败，请稍后重试"));
      }
  }, Zt = (y, Y) => {
    const be = y.messages[y.messages.length - 1], ze = be ? `${va(be.senderDisplay, be.senderEmail)} 于 ${be.timeLabel} 写道：
${be.bodyText}` : "", Ve = y.participants.filter(
      (It) => It.toLowerCase() !== r.mailboxAddress.toLowerCase()
    );
    d({
      mode: Y,
      threadId: y.id,
      senderMode: "human",
      to: Y === "forward" ? "" : y.fromEmail,
      cc: Y === "reply_all" && Ve.length > 1 ? Ve.slice(1).join(", ") : "",
      subject: Y === "forward" ? `Fwd: ${y.subject}` : y.subject.startsWith("Re:") ? y.subject : `Re: ${y.subject}`,
      body: "",
      quotedText: ze,
      attachments: Y === "forward" ? (be == null ? void 0 : be.attachments) || [] : []
    });
  }, Ir = je(() => {
    const y = {
      inbox: "收件箱",
      pending: "待我处理",
      starred: "星标邮件",
      sent: "已发送",
      drafts: "草稿箱",
      archived: "已归档"
    };
    if (y[P]) return y[P];
    const Y = K.find((be) => be.id === P);
    return Y ? `# ${Y.name}` : "邮件";
  }, [P, K]), Or = K[0] ?? null, Zr = (y) => {
    var be, ze;
    const Y = [];
    if (((be = y.pendingSendAction) == null ? void 0 : be.state) === "in_flight_unknown" && Y.push({
      key: "in_flight",
      label: "正在核对，请勿重发",
      cls: "bg-[var(--warning-bg)] border border-[var(--warning-border)] text-[var(--warning-fg)] font-semibold"
    }), y.highRiskPause && Y.push({
      key: "high_risk",
      label: "已暂停自动回复",
      cls: "bg-[var(--warning-bg)] border border-[var(--warning-border)] text-[var(--warning-fg)] font-medium"
    }), (ze = y.internalForwardMeta) != null && ze.isInternalOnly && Y.push({
      key: "internal_fwd",
      label: "内部转发",
      cls: "bg-[var(--info-bg)] border border-[var(--info-border)] text-[var(--info-fg)] font-semibold"
    }), re === "all") {
      const Ve = Nt(y);
      Ve && Y.push({
        key: "bot_scope",
        label: `Bot · ${Ko(Ve.mailbox)}`,
        cls: "bg-[var(--violet-bg)] border border-[var(--violet-border)] text-[var(--violet-fg)] font-mono font-semibold"
      });
    }
    if (!y.highRiskPause && y.humanTakenOver ? Y.push({
      key: "taken_over",
      label: "已由你接手",
      cls: "bg-[var(--jade-bg)] border border-[var(--jade-border)] text-[var(--jade-fg)] font-medium"
    }) : !y.highRiskPause && !y.humanTakenOver && y.botHandling && Y.push({
      key: "bot_handling",
      label: `${y.botName || "采购助手 Bot"} 跟进中`,
      cls: "bg-[var(--info-bg)] border border-[var(--info-border)] text-[var(--info-fg)] font-medium"
    }), y.labels.length > 0) {
      const Ve = y.labels[0], It = Ve.id === "tag-internal";
      Y.push({
        key: `lbl_${Ve.id}`,
        label: Ve.name,
        cls: It ? "bg-[var(--info-bg)] border border-[var(--info-border)] text-[var(--info-fg)] font-medium" : "bg-[var(--muted)] border border-[var(--border)] text-[var(--muted-foreground)] font-medium"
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
                onClick: () => _(!1),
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
                _(!1), d({ mode: "new" });
              },
              className: "mb-3.5 flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[var(--primary)] px-4 text-[13.5px] font-semibold text-[var(--primary-foreground)] shadow-sm hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Ms, { className: "w-4 h-4 shrink-0" }),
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
                value: re,
                onChange: (y) => ue(y.target.value),
                className: "h-9 w-full min-w-0 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 text-[12.5px] font-medium text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                children: [
                  /* @__PURE__ */ a("option", { value: "all", children: "全部邮箱（汇总）" }),
                  /* @__PURE__ */ s("option", { value: "human", children: [
                    "个人主邮箱 · ",
                    gr
                  ] }),
                  B.filter((y) => y.status === "active" || y.status === "pending_approval").map((y) => /* @__PURE__ */ a("option", { value: y.id, children: Fb(y) }, y.id))
                ]
              }
            )
          ] }),
          /* @__PURE__ */ a("div", { className: "space-y-0.5", children: [
            { id: "inbox", label: "收件箱", count: Pe.inbox, icon: Kp },
            { id: "pending", label: "待我处理", count: Pe.pending, icon: Vo },
            { id: "starred", label: "星标邮件", count: Pe.starred, icon: Bs },
            { id: "sent", label: "已发送", count: Pe.sent, icon: Ml },
            { id: "drafts", label: "草稿箱", count: Pe.drafts, icon: Mp },
            {
              id: "archived",
              label: "已归档",
              count: Pe.archived > 0 ? Pe.archived : void 0,
              icon: Ps
            }
          ].map((y) => {
            const Y = y.icon, be = P === y.id && !pt;
            return /* @__PURE__ */ s(
              "button",
              {
                type: "button",
                "aria-current": be ? "page" : void 0,
                onClick: () => {
                  h(), M(y.id), ye([]), _(!1);
                },
                className: `flex h-9 w-full items-center justify-between gap-2 rounded-[10px] px-2.5 text-[13px] whitespace-nowrap shrink-0 ${be ? "bg-[var(--sidebar-accent)] font-bold text-[var(--sidebar-accent-foreground)]" : "font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)]"}`,
                children: [
                  /* @__PURE__ */ s("span", { className: "flex items-center gap-2.5 min-w-0", children: [
                    /* @__PURE__ */ a(
                      Y,
                      {
                        className: `w-4 h-4 shrink-0 ${be ? "text-[var(--sidebar-accent-foreground)]" : "text-[var(--faint-foreground)]"}`
                      }
                    ),
                    /* @__PURE__ */ a("span", { className: "truncate", children: y.label })
                  ] }),
                  typeof y.count == "number" && /* @__PURE__ */ a(
                    "span",
                    {
                      className: `text-[11.5px] font-semibold tabular-nums shrink-0 ${be ? "text-[var(--sidebar-accent-foreground)]" : "text-[var(--faint-foreground)]"}`,
                      children: y.count
                    }
                  )
                ]
              },
              y.id
            );
          }) }),
          K.length > 0 && /* @__PURE__ */ s("div", { className: "mt-4 pt-3.5 border-t border-[var(--sidebar-border)]", children: [
            /* @__PURE__ */ a("div", { className: "mb-1.5 px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "业务标签" }),
            /* @__PURE__ */ a("div", { className: "space-y-0.5", children: K.map((y) => {
              const Y = P === y.id && !pt;
              return /* @__PURE__ */ s(
                "button",
                {
                  type: "button",
                  "aria-current": Y ? "page" : void 0,
                  onClick: () => {
                    h(), M(y.id), _(!1);
                  },
                  className: `flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-[13px] whitespace-nowrap shrink-0 ${Y ? "bg-[var(--sidebar-accent)] font-bold text-[var(--sidebar-accent-foreground)]" : "font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)]"}`,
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
                _(!1), pe();
              },
              className: "flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-[13px] font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(qa, { className: "w-4 h-4 shrink-0 text-[var(--faint-foreground)]" }),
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
              onClick: () => _((y) => !y),
              className: "lg:hidden rounded-[10px] p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: /* @__PURE__ */ a(oh, { className: "w-4 h-4 shrink-0" })
            }
          ),
          /* @__PURE__ */ a("span", { className: "text-[13.5px] font-semibold text-[var(--foreground)] truncate", children: pt ? "联系人历史往来" : Ir })
        ] }),
        /* @__PURE__ */ s("div", { className: "flex items-center gap-1.5 shrink-0", children: [
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              "data-testid": "mail-refresh-btn",
              disabled: E || Qe,
              onClick: () => void kt({ manual: !0 }),
              title: "刷新收信",
              className: "inline-flex h-7 items-center gap-1 whitespace-nowrap shrink-0 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2 text-[11px] font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50",
              children: [
                /* @__PURE__ */ a(
                  Hn,
                  {
                    className: `w-3 h-3 text-[var(--muted-foreground)] shrink-0 ${Qe ? "animate-spin" : ""}`
                  }
                ),
                Qe ? "刷新中" : "刷新收信"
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
                /* @__PURE__ */ a(Ms, { className: "w-3 h-3 shrink-0" }),
                "写信"
              ]
            }
          ),
          /* @__PURE__ */ a(
            $b,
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
      pt && /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2 border-b border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2 text-xs text-[var(--info-fg)] shrink-0", children: [
        /* @__PURE__ */ s("span", { className: "truncate", children: [
          "仅按已确认地址筛选：",
          pt.join(", ")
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
              /* @__PURE__ */ a(fp, { className: "w-3.5 h-3.5 shrink-0" }),
              "返回联系人"
            ]
          }
        )
      ] }),
      Ee.length > 0 && P !== "drafts" && /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5 border-b border-[var(--border)] bg-[var(--accent)] px-3 py-2 text-xs shrink-0", children: [
        /* @__PURE__ */ s("span", { className: "font-semibold text-[var(--accent-foreground)] mr-1", children: [
          "已选 ",
          Ee.length,
          " 封"
        ] }),
        /* @__PURE__ */ s(
          "button",
          {
            type: "button",
            disabled: E,
            onClick: () => void Me("标为已读", { unread: !1 }, { unread: !0 }),
            className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: [
              /* @__PURE__ */ a(rh, { className: "w-3 h-3 shrink-0" }),
              " 已读"
            ]
          }
        ),
        /* @__PURE__ */ a(
          "button",
          {
            type: "button",
            disabled: E,
            onClick: () => void Me("标为未读", { unread: !0 }, { unread: !1 }),
            className: "rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: "未读"
          }
        ),
        /* @__PURE__ */ s(
          "button",
          {
            type: "button",
            disabled: E,
            onClick: () => void Me("归档", { folder: "archived" }, { folder: "inbox" }),
            className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: [
              /* @__PURE__ */ a(Ps, { className: "w-3 h-3 shrink-0" }),
              " 归档"
            ]
          }
        ),
        Or && /* @__PURE__ */ s(
          "button",
          {
            type: "button",
            disabled: E,
            onClick: () => void Me("添加标签", { addLabel: Or }, {}),
            className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
            children: [
              /* @__PURE__ */ a(jh, { className: "w-3 h-3 shrink-0" }),
              " 标签"
            ]
          }
        )
      ] }),
      Xe && /* @__PURE__ */ s(
        "div",
        {
          role: "alert",
          "data-testid": "mail-local-error-banner",
          className: "flex items-center justify-between gap-2 border-b border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3.5 py-2 text-xs text-[var(--destructive-fg)] shrink-0",
          children: [
            /* @__PURE__ */ a("span", { className: "min-w-0 break-words", children: Xe }),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "关闭错误提示",
                onClick: () => ke(null),
                className: "rounded p-0.5 text-[var(--destructive-fg)] hover:opacity-80 whitespace-nowrap shrink-0",
                children: /* @__PURE__ */ a(At, { className: "w-3.5 h-3.5 shrink-0" })
              }
            )
          ]
        }
      ),
      le && /* @__PURE__ */ s("div", { className: "flex items-center justify-between bg-[var(--foreground)] px-3.5 py-2 text-xs text-[var(--background)] shrink-0", children: [
        /* @__PURE__ */ a("span", { className: "truncate", children: le.message }),
        /* @__PURE__ */ a(
          "button",
          {
            type: "button",
            onClick: () => void le.undo(),
            className: "font-semibold text-[var(--background)] underline hover:opacity-90 whitespace-nowrap shrink-0 ml-2",
            children: "撤销"
          }
        )
      ] }),
      P === "drafts" ? /* @__PURE__ */ a("div", { className: "divide-y divide-[var(--border)] overflow-y-auto flex-1 min-h-0", children: Ct.length === 0 ? /* @__PURE__ */ a("div", { className: "p-8 text-center text-xs text-[var(--faint-foreground)]", children: "草稿箱为空" }) : Ct.map((y) => /* @__PURE__ */ s("div", { className: "p-3.5 hover:bg-[var(--muted)]/60 space-y-2", children: [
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
                  try {
                    ke(null), await e.deleteDraft(y.id), await Ce();
                  } catch (Y) {
                    ke(Ot(Y, "删除草稿失败，请稍后重试"));
                  }
                },
                className: "rounded-[10px] p-1 text-[var(--faint-foreground)] hover:bg-[var(--destructive-bg)] hover:text-[var(--destructive)] whitespace-nowrap shrink-0",
                children: /* @__PURE__ */ a(Zo, { className: "w-3.5 h-3.5 shrink-0" })
              }
            )
          ] })
        ] })
      ] }, y.id)) }) : /* @__PURE__ */ a("div", { className: "divide-y divide-[var(--border)] overflow-y-auto flex-1 min-h-0", children: ct.length === 0 ? /* @__PURE__ */ a("div", { className: "p-8 text-center text-xs text-[var(--faint-foreground)]", children: "当前分类或搜索条件下暂无邮件" }) : ct.map((y) => {
        const Y = y.id === Ne, be = Zr(y);
        return /* @__PURE__ */ s(
          "div",
          {
            className: `flex items-start gap-2 px-3 py-3 cursor-pointer ${Y ? "bg-[var(--accent)] border-l-[3px] border-l-[var(--primary)] pl-[9px]" : "hover:bg-[var(--muted)]/60"}`,
            children: [
              /* @__PURE__ */ a(
                "input",
                {
                  type: "checkbox",
                  "aria-label": `选择邮件 ${y.subject}`,
                  checked: Ee.includes(y.id),
                  onChange: () => at(y.id),
                  className: "mt-1 shrink-0"
                }
              ),
              /* @__PURE__ */ s(
                "button",
                {
                  type: "button",
                  onClick: () => {
                    $e(y.id), ie(null);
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
                            va(y.fromName, y.fromEmail)
                          ]
                        }
                      ),
                      /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--faint-foreground)] shrink-0 tabular-nums", children: y.timeLabel })
                    ] }),
                    /* @__PURE__ */ a("div", { className: "text-xs font-semibold text-[var(--foreground)] truncate", children: y.subject }),
                    /* @__PURE__ */ a("div", { className: "text-xs text-[var(--muted-foreground)] truncate mt-0.5", children: y.snippet }),
                    be.length > 0 && /* @__PURE__ */ a("div", { className: "flex flex-wrap gap-1 mt-1.5", children: be.map((ze) => /* @__PURE__ */ a(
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
          y.id
        );
      }) })
    ] }),
    /* @__PURE__ */ a(
      "div",
      {
        className: "bg-[var(--background)] p-5 overflow-y-auto min-w-0 min-h-0",
        "aria-label": "邮件阅读区",
        children: P === "drafts" ? /* @__PURE__ */ a("div", { className: "flex h-full items-center justify-center text-sm text-[var(--faint-foreground)]", children: "请从左侧草稿箱选择一封草稿继续编辑，或点击“写邮件”起草新邮件。" }) : x ? /* @__PURE__ */ s("div", { className: "space-y-4", children: [
          /* @__PURE__ */ s("div", { children: [
            /* @__PURE__ */ s("div", { className: "flex items-start justify-between gap-2", children: [
              /* @__PURE__ */ a("h2", { className: "text-lg font-bold text-[var(--foreground)] leading-snug min-w-0 break-words", children: x.subject }),
              /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  disabled: E,
                  "aria-label": x.starred ? "取消星标" : "星标",
                  title: x.starred ? "取消星标" : "星标",
                  onClick: () => void nt(x),
                  className: "inline-flex h-8 w-8 items-center justify-center rounded-[10px] border border-[var(--input)] bg-[var(--card)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                  children: /* @__PURE__ */ a(
                    Bs,
                    {
                      className: `w-4 h-4 shrink-0 ${x.starred ? "fill-[var(--tone-gold)] text-[var(--tone-gold)]" : "text-[var(--faint-foreground)]"}`
                    }
                  )
                }
              )
            ] }),
            /* @__PURE__ */ s("div", { className: "mt-2.5 flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border)]", children: [
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                x.labels.map((y) => /* @__PURE__ */ s(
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
                (() => {
                  const y = x.verifyLabel === "本企业内部 Bot", Y = x.verifyLabel === "本企业成员", be = Y || y, ze = kd(x.verificationLevel);
                  return /* @__PURE__ */ s(
                    "span",
                    {
                      "data-testid": "mail-verify-badge",
                      className: `inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${ze ? "bg-[var(--success-bg)] border-[var(--success-border)] text-[var(--success-fg)]" : be ? "bg-[var(--info-bg)] border-[var(--info-border)] text-[var(--info-fg)]" : "bg-[var(--muted)] border-[var(--border)] text-[var(--muted-foreground)]"}`,
                      children: [
                        ze ? /* @__PURE__ */ a(Za, { className: "w-3.5 h-3.5 text-[var(--success)] shrink-0" }) : y ? /* @__PURE__ */ a(rn, { className: "w-3.5 h-3.5 text-[var(--info-fg)] shrink-0" }) : Y ? /* @__PURE__ */ a(Ds, { className: "w-3.5 h-3.5 text-[var(--info-fg)] shrink-0" }) : /* @__PURE__ */ a(jl, { className: "w-3.5 h-3.5 text-[var(--faint-foreground)] shrink-0" }),
                        x.verifyLabel
                      ]
                    }
                  );
                })(),
                x.humanTakenOver && /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-1 rounded-full bg-[var(--success-bg)] border border-[var(--success-border)] px-2.5 py-0.5 text-xs font-semibold text-[var(--success-fg)]", children: [
                  /* @__PURE__ */ a(Ds, { className: "w-3.5 h-3.5 shrink-0" }),
                  "已由你接手（Bot 自动回复已立停）"
                ] }),
                !x.humanTakenOver && x.botHandling && /* @__PURE__ */ s("span", { className: "rounded-full bg-[var(--info-bg)] border border-[var(--info-border)] px-2.5 py-0.5 text-xs font-medium text-[var(--info-fg)]", children: [
                  x.botName || "采购助手 Bot",
                  " 协作中",
                  x.botQueuedAutoReplies > 0 ? ` · 待自动处理 ${x.botQueuedAutoReplies} 项` : ""
                ] })
              ] }),
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                !x.humanTakenOver && x.botHandling && /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: E,
                    onClick: () => void _t(x),
                    className: "rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--jade-fg)] hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
                    children: "人工接管"
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => Zt(x, "reply"),
                    className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(wh, { className: "w-3.5 h-3.5 shrink-0" }),
                      "回复"
                    ]
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => Zt(x, "reply_all"),
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(xh, { className: "w-3.5 h-3.5 shrink-0" }),
                      "全部回复"
                    ]
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => Zt(x, "forward"),
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(zp, { className: "w-3.5 h-3.5 shrink-0" }),
                      "转发"
                    ]
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    disabled: E || q.length === 0,
                    onClick: ve,
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-2.5 py-1.5 text-xs font-semibold text-[var(--info-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(rn, { className: "w-3.5 h-3.5 shrink-0" }),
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
          x.botDraftReady && !x.humanTakenOver && !x.highRiskPause && /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-4 py-3 text-xs text-[var(--jade-fg)]", children: [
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
                  threadId: x.id,
                  draftId: x.botDraftReady.draftId,
                  senderMode: "bot",
                  botId: x.botId,
                  to: x.botDraftReady.to,
                  subject: x.botDraftReady.subject,
                  body: x.botDraftReady.body,
                  botOriginated: !0
                }),
                className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                children: "查看草稿并确认"
              }
            )
          ] }),
          x.highRiskPause && /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3.5 text-xs text-[var(--warning-fg)] space-y-2 min-w-0", children: [
            /* @__PURE__ */ s("div", { className: "flex flex-wrap items-start justify-between gap-2 min-w-0", children: [
              /* @__PURE__ */ s("div", { className: "min-w-0 flex-1 break-words leading-relaxed", children: [
                /* @__PURE__ */ a("span", { className: "font-semibold", children: x.highRiskPause.friendlyNotice }),
                /* @__PURE__ */ s("span", { className: "ml-2 opacity-90 break-words", children: [
                  "· 已同步交 ",
                  x.highRiskPause.routedTo.join(" 与 "),
                  " 核认（切换发件人或超时均不自动放行）"
                ] })
              ] }),
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    onClick: () => Ye((y) => ({
                      ...y,
                      [x.id]: !y[x.id]
                    })),
                    className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: We[x.id] ? "收起原话" : "查看原话"
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    onClick: () => Zt(x, "reply"),
                    className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: "人工拟稿"
                  }
                )
              ] })
            ] }),
            We[x.id] && /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] px-3 py-2 text-[var(--foreground)]", children: [
              "原话摘录：",
              x.highRiskPause.originalQuote
            ] })
          ] }),
          x.pendingSendAction && /* @__PURE__ */ s(
            "div",
            {
              className: `rounded-[14px] border p-3.5 text-xs space-y-2.5 ${x.pendingSendAction.state === "in_flight_unknown" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : x.pendingSendAction.state === "reconciled_not_sent" ? "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]" : "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success-fg)]"}`,
              children: [
                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                  /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                    /* @__PURE__ */ a("div", { className: "font-bold", children: x.pendingSendAction.state === "in_flight_unknown" ? "正在核对，请勿重发" : x.pendingSendAction.state === "reconciled_not_sent" ? "已核对未发出（旧令牌已作废，须新建审批）" : "已确认服务商已受理" }),
                    /* @__PURE__ */ a("p", { className: "mt-0.5 opacity-90", children: x.pendingSendAction.state === "in_flight_unknown" ? To : x.pendingSendAction.statusDetail })
                  ] }),
                  x.pendingSendAction.state === "in_flight_unknown" && /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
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
                        onClick: () => xt(
                          (y) => y === x.pendingSendAction.actionId ? null : x.pendingSendAction.actionId
                        ),
                        className: "rounded-[10px] bg-[var(--primary)] px-3 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                        children: "人工已发箱核验登记"
                      }
                    )
                  ] })
                ] }),
                it === x.pendingSendAction.actionId && /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] p-3 space-y-2 text-[var(--foreground)]", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold", children: "受控人工已发箱核验登记（请先登录邮箱服务商已发箱核对）" }),
                  /* @__PURE__ */ a(
                    "input",
                    {
                      type: "text",
                      value: O,
                      onChange: (y) => U(y.target.value),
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
                        onClick: () => void qr(
                          x.pendingSendAction.actionId,
                          "confirmed_in_sent"
                        ),
                        className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--success-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                        children: [
                          /* @__PURE__ */ a(tn, { className: "w-3.5 h-3.5 shrink-0" }),
                          "已发箱可见（确认已发）"
                        ]
                      }
                    ),
                    /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        disabled: E,
                        onClick: () => void qr(
                          x.pendingSendAction.actionId,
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
          /* @__PURE__ */ a("div", { className: "space-y-3", children: x.messages.map((y) => /* @__PURE__ */ s(
            "article",
            {
              className: `rounded-[14px] border p-4 shadow-[var(--shadow-card)] ${y.outgoing ? "border-[var(--jade-border)] bg-[var(--dialog)]" : "border-[var(--border)] bg-[var(--card)]"}`,
              children: [
                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-start justify-between gap-2 mb-2.5 min-w-0", children: [
                  /* @__PURE__ */ a("div", { className: "text-[13px] font-bold text-[var(--foreground)] min-w-0 break-words", children: va(y.senderDisplay, y.senderEmail) }),
                  /* @__PURE__ */ a("div", { className: "text-xs text-[var(--faint-foreground)] shrink-0 whitespace-nowrap tabular-nums", children: y.timeLabel })
                ] }),
                /* @__PURE__ */ a(Vb, { message: y }),
                y.attachments.length > 0 && /* @__PURE__ */ a("div", { className: "mt-3 flex flex-wrap gap-2", children: y.attachments.map((Y) => /* @__PURE__ */ s(
                  "span",
                  {
                    className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)]",
                    children: [
                      /* @__PURE__ */ a(Ol, { className: "w-3.5 h-3.5 text-[var(--faint-foreground)] shrink-0" }),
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
            y.id
          )) }),
          /* @__PURE__ */ s("div", { className: "border-t border-dashed border-[var(--border)] pt-3", children: [
            /* @__PURE__ */ s(
              "button",
              {
                type: "button",
                "aria-expanded": !!L[x.id],
                onClick: () => we((y) => ({
                  ...y,
                  [x.id]: !y[x.id]
                })),
                className: "inline-flex items-center gap-1.5 text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                children: [
                  /* @__PURE__ */ a("span", { children: "发件身份与安全核验详情" }),
                  L[x.id] ? /* @__PURE__ */ a(yi, { className: "w-3.5 h-3.5 shrink-0" }) : /* @__PURE__ */ a(xi, { className: "w-3.5 h-3.5 shrink-0" })
                ]
              }
            ),
            L[x.id] && /* @__PURE__ */ s("div", { className: "mt-2.5 rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 text-xs space-y-3", children: [
              /* @__PURE__ */ s("div", { className: "grid grid-cols-1 md:grid-cols-3 gap-2.5", children: [
                /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "发信时状态" }),
                  /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: x.securityDetails.atSendTime })
                ] }),
                /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "当前状态" }),
                  /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: x.securityDetails.currentStatus })
                ] }),
                /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                  /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "覆盖缺口" }),
                  /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: x.securityDetails.coverageGap })
                ] })
              ] }),
              /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "入站域检依据" }),
                /* @__PURE__ */ s("div", { className: "flex flex-wrap gap-2 text-[11px] text-[var(--muted-foreground)] mb-1", children: [
                  /* @__PURE__ */ s("span", { children: [
                    "SPF: ",
                    x.securityDetails.inboundDomainCheck.spf
                  ] }),
                  /* @__PURE__ */ s("span", { children: [
                    "DKIM: ",
                    x.securityDetails.inboundDomainCheck.dkim
                  ] }),
                  /* @__PURE__ */ s("span", { children: [
                    "DMARC: ",
                    x.securityDetails.inboundDomainCheck.dmarc
                  ] }),
                  /* @__PURE__ */ s("span", { children: [
                    "核验状态：",
                    x.verifyLabel
                  ] })
                ] }),
                /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)]", children: x.securityDetails.inboundDomainCheck.summary })
              ] }),
              x.messages.some((y) => y.attachments.length > 0) && /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--border)] p-2.5", children: [
                /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "附件 SHA-256 完整性指纹" }),
                /* @__PURE__ */ a("div", { className: "space-y-1", children: x.messages.flatMap((y) => y.attachments).map((y) => /* @__PURE__ */ s(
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
      Ll,
      {
        open: te,
        onOpenChange: Ze,
        onSaved: (y) => ie(y)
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
                        /* @__PURE__ */ a(rn, { className: "w-4 h-4 text-[var(--tone-jade)] shrink-0" }),
                        "内部转发给本企业 Bot"
                      ] }),
                      /* @__PURE__ */ a(jt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭内部转发弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(At, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    /* @__PURE__ */ s("div", { className: "p-5 space-y-3 text-xs", children: [
                      /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2.5 text-[var(--info-fg)] leading-relaxed", children: "纯内部新线程，已自动隔离外部收件人，内置 ≤3 跳防循环保护（绝不向外部供应商泄露内部批注）。" }),
                      Se && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
                          children: Se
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
                            value: Fe,
                            onChange: (y) => Je(y.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                            children: q.map((y) => /* @__PURE__ */ s("option", { value: y.id, children: [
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
                            value: $,
                            onChange: (y) => ae(y.target.value),
                            placeholder: "例如：请核对报价单中的 24 个月质保条款与交付周期，整理内部对比摘要。",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] leading-relaxed focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("div", { className: "flex justify-end gap-2 pt-2", children: [
                        /* @__PURE__ */ a(jt, { asChild: !0, children: /* @__PURE__ */ a(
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
                            disabled: E || de,
                            onClick: () => void ne(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: de ? "转发中..." : "确认内部转发"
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
function Hb() {
  return new Date(Date.now() + 288e5).toISOString().slice(0, 10);
}
function Wb(t) {
  const e = /* @__PURE__ */ new Date(`${t}T00:00:00Z`);
  if (Number.isNaN(e.getTime())) return t;
  const r = e.getUTCDay(), n = r === 0 ? -6 : 1 - r;
  return e.setUTCDate(e.getUTCDate() + n), e.toISOString().slice(0, 10);
}
function Bn(t, e) {
  const r = /* @__PURE__ */ new Date(`${t}T00:00:00Z`);
  return r.setUTCDate(r.getUTCDate() + e), r.toISOString().slice(0, 10);
}
function qb(t) {
  const [e, r] = t.split("-"), n = Number.parseInt(e || "2026", 10), o = Number.parseInt(r || "12", 10), i = new Date(Date.UTC(n, o, 0)).getUTCDate(), d = `${n}-${String(o).padStart(2, "0")}`;
  return Array.from({ length: i }, (l, f) => ({
    date: `${d}-${String(f + 1).padStart(2, "0")}`,
    dayNum: f + 1
  }));
}
const Zb = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"], $a = [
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
], Gb = [
  { label: "10:00", startHour: 9, endHour: 12, defaultStart: "10:00", defaultEnd: "10:45" },
  { label: "14:00", startHour: 12, endHour: 16, defaultStart: "14:00", defaultEnd: "14:45" },
  { label: "16:00", startHour: 16, endHour: 20, defaultStart: "16:00", defaultEnd: "16:45" }
], Xb = {
  "NEEDS-ACTION": "待对方应答",
  ACCEPTED: "已接受",
  DECLINED: "已拒绝",
  TENTATIVE: "暂定",
  CANCELLED: "已取消"
};
function Yb(t) {
  const e = Number.parseInt(t.split(":")[0] || "10", 10);
  return Number.isNaN(e) ? 10 : e;
}
function nd(t, e) {
  if (dr(t))
    return "bg-[var(--muted)] border-l-[var(--faint-foreground)] text-[var(--muted-foreground)]";
  if (t.status === "cancelled")
    return "bg-[var(--muted)] border-l-[var(--faint-foreground)] text-[var(--faint-foreground)]";
  if (t.status === "declined")
    return "bg-[var(--destructive-bg)] border-l-[var(--destructive)] text-[var(--destructive-fg)]";
  if (t.ownerType === "bot" || t.layer === "bot") {
    const r = t.ownerBotId ? e.get(t.ownerBotId) ?? 0 : 0;
    return $a[r % $a.length].pill;
  }
  return "bg-[var(--info-bg)] border-l-[var(--tone-sky)] text-[var(--info-fg)]";
}
function da(t) {
  return dr(t) ? "忙碌（私人日历）" : t.title;
}
function ad(t) {
  return dr(t) ? t.busyStatus === "OOO" ? "对外仅显不可用（外出）" : t.busyStatus === "TENTATIVE" ? "对外仅显不可用（暂定）" : "对外仅显不可用" : t.statusLabel;
}
function Kb({ refreshSignal: t = 0 }) {
  const {
    adapter: e,
    controlPlaneHealth: r,
    externalReadOnlyDeadlines: n,
    milestoneSourceDisconnected: o,
    resolvedTheme: i,
    hostTokensInherited: d
  } = Sn(), l = i ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), f = d ?? !1, u = r.status === "offline", h = je(() => Hb(), []), b = je(() => Wb(h), [h]), [m, C] = k(null), [p, v] = k([]), [S, E] = k([]), [P, M] = k("week"), [j, _] = k(0), [T, R] = k(b), [D, W] = k(!0), [K, xe] = k(!0), [B, ce] = k({}), [q, V] = k("ev1"), [re, ue] = k(null), [Z, fe] = k(!1), [te, Ze] = k("create"), [_e, Oe] = k(void 0), [Fe, Je] = k(""), [$, ae] = k(""), [Se, Ge] = k(h), [de, Le] = k("16:00"), [Ne, $e] = k("16:45"), [Ee, ye] = k("GMT+8"), [le, A] = k(""), [L, we] = k("human"), [We, Ye] = k(null), [it, xt] = k(!1), [O, U] = k(""), [oe, ie] = k(null), Xe = je(() => e.mode === "http" ? Bn(b, j * 7) : j === 0 ? void 0 : Bn(T, j * 7), [e.mode, b, T, j]), ke = je(
    () => Xe ?? (m == null ? void 0 : m.weekStart) ?? b,
    [Xe, m == null ? void 0 : m.weekStart, b]
  ), Qe = je(
    () => Zb.map((x, pe) => {
      const ve = Bn(ke, pe);
      return { date: ve, weekday: x, dayNum: ve.slice(8, 10) };
    }),
    [ke]
  ), Ke = je(() => qb(ke), [ke]), Pt = je(() => {
    const [x, pe] = ke.split("-");
    return `${x}年 ${Number.parseInt(pe || "1", 10)}月`;
  }, [ke]), Rt = je(
    () => new Map(S.map((x, pe) => [x.id, pe])),
    [S]
  ), ot = bt(async () => {
    try {
      const [x, pe, ve] = await Promise.all([
        e.getCalendarWeek(Xe),
        e.listContacts({ group: "all" }),
        e.listBots().catch(() => [])
      ]);
      C(x), j === 0 && x.weekStart && R(x.weekStart);
      const ne = pe.filter((Me) => Me.group !== "internal_bot");
      v(ne);
      const at = ve.filter((Me) => Me.status === "active");
      E(at), ce((Me) => {
        const nt = { ...Me };
        for (const _t of at)
          _t.id in nt || (nt[_t.id] = !0);
        return nt;
      }), U(
        (Me) => {
          var nt;
          return Me && ne.some((_t) => _t.id === Me) ? Me : ((nt = ne[0]) == null ? void 0 : nt.id) ?? "";
        }
      ), V(
        (Me) => {
          var nt;
          return Me && x.events.some((_t) => _t.id === Me) ? Me : ((nt = x.events[0]) == null ? void 0 : nt.id) ?? null;
        }
      );
    } catch (x) {
      ue({
        tone: "warn",
        text: x instanceof Error ? x.message : "加载日历数据失败，请稍后重试"
      });
    }
  }, [e, Xe, j]);
  rt(() => {
    ot();
  }, [ot, t]);
  const et = bt(
    async (x) => {
      var pe;
      if (x)
        try {
          const ve = p.find((Me) => Me.id === x), ne = (pe = ve == null ? void 0 : ve.identifiers.find(
            (Me) => Me.status === "primary" && Me.verifiedByReview
          )) == null ? void 0 : pe.email, at = await e.getExternalAvailabilityPreview({
            contactId: x,
            inviteeEmail: ne,
            weekStart: ke
          });
          ie(at);
        } catch (ve) {
          ue({
            tone: "warn",
            text: ve instanceof Error ? ve.message : "加载外部忙闲预览失败，请稍后重试"
          });
        }
    },
    [e, p, ke]
  );
  rt(() => {
    it && O && et(O);
  }, [it, O, et, m == null ? void 0 : m.privateAuthState]);
  const pt = je(
    () => n ?? (m == null ? void 0 : m.readOnlyDeadlines) ?? [],
    [n, m == null ? void 0 : m.readOnlyDeadlines]
  ), Et = je(() => m ? m.events.filter((x) => dr(x) ? K : x.ownerType === "bot" || x.layer === "bot" ? x.ownerBotId && x.ownerBotId in B ? B[x.ownerBotId] : Object.values(B).length === 0 || Object.values(B).some(Boolean) : D) : [], [m, D, K, B]), Ce = je(
    () => (m == null ? void 0 : m.events.find((x) => x.id === q)) ?? null,
    [m, q]
  ), kt = je(
    () => Ao($),
    [$]
  ), Nt = (x = ke, pe = "10:00", ve = "10:45") => {
    u || (Ze("create"), Oe(void 0), Je(""), ae(""), Ge(x), Le(pe), $e(ve), ye("GMT+8"), A(""), we("human"), Ye(null), fe(!0));
  }, Tt = (x, pe) => {
    u || (Ze(pe), Oe(x.id), Je(x.title), ae(x.attendeeEmail || ""), Ge(x.date), Le("16:00"), $e("16:45"), ye(x.timezone || "GMT+8"), A(""), Ye(null), fe(!0));
  }, ct = async () => {
    if (u) return;
    if (Ye(null), !Fe.trim()) {
      Ye("请填写日程标题");
      return;
    }
    const x = Ao($);
    if (!x.valid) {
      Ye(x.error || "单家隔离邀约每次仅可填写 1 个受邀邮箱");
      return;
    }
    try {
      const pe = te === "create" && L !== "human", ve = await e.validateAndSendCalendarProposal({
        mode: te,
        eventId: _e,
        title: Fe.trim(),
        attendeeEmail: x.email,
        date: Se,
        startTime: de,
        endTime: Ne,
        timezone: Ee,
        note: le.trim() || void 0,
        ownerType: pe ? "bot" : "human",
        ownerBotId: pe ? L : void 0,
        externalDeadlines: n
      });
      fe(!1), await ot(), ve.deadlineConflictWarning ? ue({ tone: "warn", text: ve.deadlineConflictWarning }) : ve.emailNotification ? ue({
        tone: "info",
        text: `已发送单家隔离邮件通知至 ${ve.emailNotification.to}：${ve.emailNotification.subject}`
      }) : ue({ tone: "info", text: "日程已保存并更新至周/月视图。" });
    } catch (pe) {
      Ye(pe instanceof Error ? pe.message : "保存日程失败");
    }
  }, Ct = async (x, pe) => {
    if (!u)
      try {
        const ve = await e.validateAndSendCalendarProposal({
          mode: pe,
          eventId: x.id,
          title: x.title,
          attendeeEmail: x.attendeeEmail,
          date: x.date,
          startTime: x.startTime,
          endTime: x.endTime,
          timezone: x.timezone,
          externalDeadlines: n
        });
        await ot(), ue({
          tone: "info",
          text: ve.emailNotification ? `${pe === "decline" ? "已拒绝该时段（未接受）" : "已取消该日程"}，并发送通知至 ${ve.emailNotification.to}：${ve.emailNotification.timeSummary}` : pe === "decline" ? "已拒绝该时段（未接受）" : "已取消该日程"
        });
      } catch (ve) {
        ue({
          tone: "warn",
          text: ve instanceof Error ? ve.message : "操作未能完成"
        });
      }
  }, Pe = P === "month" ? Pt : `${Qe[0].date} – ${Qe[Qe.length - 1].date}`, gr = je(() => {
    const x = Bn(ke, -7);
    return Array.from({ length: 14 }, (pe, ve) => {
      const ne = Bn(x, ve);
      return { iso: ne, dayNum: Number.parseInt(ne.slice(8, 10), 10) };
    });
  }, [ke]);
  return /* @__PURE__ */ s("div", { className: "grid grid-cols-1 lg:grid-cols-[232px_1fr] min-h-0 h-full bg-[var(--background)] text-[var(--foreground)]", children: [
    /* @__PURE__ */ s("aside", { className: "border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] p-3.5 flex flex-col gap-4 overflow-y-auto", children: [
      /* @__PURE__ */ s(
        "button",
        {
          type: "button",
          disabled: u,
          onClick: () => Nt(
            h >= Qe[0].date && h <= Qe[6].date ? h : ke,
            "10:00",
            "10:45"
          ),
          className: "flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[var(--primary)] px-4 text-[13.5px] font-semibold text-[var(--primary-foreground)] shadow-sm hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
          children: [
            /* @__PURE__ */ a(Vn, { className: "w-4 h-4 shrink-0" }),
            "新建日程"
          ]
        }
      ),
      /* @__PURE__ */ s("div", { children: [
        /* @__PURE__ */ s("div", { className: "flex items-center justify-between px-1 text-xs font-bold text-[var(--sidebar-foreground)] mb-2", children: [
          /* @__PURE__ */ a("span", { children: Pt }),
          /* @__PURE__ */ a("span", { className: "text-[var(--faint-foreground)] font-medium", children: "GMT+8" })
        ] }),
        /* @__PURE__ */ a("div", { className: "grid grid-cols-7 gap-0.5 text-center text-[11px] font-semibold text-[var(--faint-foreground)] mb-1", children: ["一", "二", "三", "四", "五", "六", "日"].map((x) => /* @__PURE__ */ a("span", { children: x }, x)) }),
        /* @__PURE__ */ a("div", { className: "grid grid-cols-7 gap-0.5 text-center text-[11px]", children: gr.map((x) => {
          const pe = x.iso === h, ve = x.iso >= Qe[0].date && x.iso <= Qe[Qe.length - 1].date;
          return /* @__PURE__ */ a(
            "span",
            {
              className: `rounded-full py-1 tabular-nums ${pe ? "bg-[var(--primary)] font-bold text-[var(--primary-foreground)]" : ve ? "bg-[var(--sidebar-accent)] font-semibold text-[var(--sidebar-accent-foreground)]" : "text-[var(--muted-foreground)]"}`,
              children: x.dayNum
            },
            x.iso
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
                onChange: (x) => W(x.target.checked),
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
                    onChange: (x) => xe(x.target.checked),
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
        S.length === 0 ? /* @__PURE__ */ a("div", { className: "px-2.5 text-[11px] text-[var(--faint-foreground)]", children: "暂无运行中的 Bot 日历" }) : /* @__PURE__ */ a("div", { className: "space-y-1.5 px-1 text-xs text-[var(--sidebar-foreground)]", children: S.map((x, pe) => {
          const ve = $a[pe % $a.length];
          return /* @__PURE__ */ s("label", { className: "flex items-center gap-2 cursor-pointer min-w-0", children: [
            /* @__PURE__ */ a(
              "input",
              {
                type: "checkbox",
                checked: B[x.id] ?? !0,
                onChange: (ne) => ce((at) => ({ ...at, [x.id]: ne.target.checked })),
                className: "shrink-0"
              }
            ),
            /* @__PURE__ */ a(
              "span",
              {
                className: "w-2.5 h-2.5 rounded-full shrink-0",
                style: { backgroundColor: ve.dot }
              }
            ),
            /* @__PURE__ */ a("span", { className: "truncate", children: x.name })
          ] }, x.id);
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
                onClick: () => _((x) => x - 1),
                className: "p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                children: /* @__PURE__ */ a(Np, { className: "w-4 h-4 shrink-0" })
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "下一周期",
                onClick: () => _((x) => x + 1),
                className: "p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                children: /* @__PURE__ */ a(_p, { className: "w-4 h-4 shrink-0" })
              }
            )
          ] }),
          /* @__PURE__ */ a("h2", { className: "text-[13.5px] font-semibold text-[var(--foreground)]", children: Pe }),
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
              onClick: () => xt(!0),
              className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--jade-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Wa, { className: "w-3.5 h-3.5 shrink-0" }),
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
              /* @__PURE__ */ a(_n, { className: "w-4 h-4 text-[var(--warning)] shrink-0" }),
              /* @__PURE__ */ s("span", { children: [
                "私人日历读取授权已撤销：未排程时段当前为 ",
                /* @__PURE__ */ a("strong", { children: "可用性未知" }),
                "，系统绝不会对外推荐为空闲。"
              ] })
            ]
          }
        ),
        re && /* @__PURE__ */ s(
          "div",
          {
            role: "status",
            "data-testid": "calendar-banner",
            className: `flex items-start justify-between gap-2 rounded-[14px] border px-3.5 py-2.5 text-xs ${re.tone === "warn" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]"}`,
            children: [
              /* @__PURE__ */ a("span", { className: "min-w-0 leading-relaxed", children: re.text }),
              /* @__PURE__ */ a(
                "button",
                {
                  type: "button",
                  "aria-label": "关闭提示",
                  onClick: () => ue(null),
                  className: "rounded-md p-0.5 opacity-75 hover:opacity-100 whitespace-nowrap shrink-0",
                  children: /* @__PURE__ */ a(At, { className: "w-3.5 h-3.5 shrink-0" })
                }
              )
            ]
          }
        ),
        P === "week" ? /* @__PURE__ */ s("div", { className: "grid grid-cols-[54px_repeat(7,minmax(0,1fr))] rounded-[14px] border border-[var(--border)] bg-[var(--card)] overflow-hidden flex-1", children: [
          /* @__PURE__ */ a("div", { className: "flex items-center justify-center border-b border-r border-[var(--border)] bg-[var(--dialog)] text-[11px] text-[var(--faint-foreground)]", children: "时间" }),
          Qe.map((x) => {
            const pe = pt.find((ne) => ne.date === x.date), ve = x.date === h;
            return /* @__PURE__ */ s(
              "div",
              {
                className: `min-w-0 border-b border-r border-[var(--border)] px-1.5 py-2.5 text-center ${ve ? "bg-[var(--primary-soft)]" : "bg-[var(--dialog)]"}`,
                children: [
                  /* @__PURE__ */ s(
                    "div",
                    {
                      className: `text-[11px] truncate ${ve ? "font-bold text-[var(--gold-fg)]" : "text-[var(--muted-foreground)]"}`,
                      children: [
                        x.weekday,
                        ve ? " · 今天" : ""
                      ]
                    }
                  ),
                  /* @__PURE__ */ a(
                    "div",
                    {
                      className: `text-base font-bold tabular-nums ${ve ? "text-[var(--gold-fg)]" : "text-[var(--foreground)]"}`,
                      children: x.dayNum
                    }
                  ),
                  pe && /* @__PURE__ */ s(
                    "div",
                    {
                      "data-testid": "readonly-deadline-marker",
                      title: pe.title,
                      className: "mt-1 inline-flex max-w-full flex-col items-center gap-0.5 rounded-[8px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--warning-fg)] overflow-hidden",
                      children: [
                        /* @__PURE__ */ s("span", { className: "inline-flex max-w-full items-center gap-1 truncate", children: [
                          /* @__PURE__ */ a(eh, { className: "w-2.5 h-2.5 shrink-0" }),
                          /* @__PURE__ */ s("span", { className: "truncate", children: [
                            pe.time,
                            " 截标截止"
                          ] })
                        ] }),
                        pe.title && !pe.title.includes("截标截止") && /* @__PURE__ */ a("span", { className: "text-[9.5px] font-normal opacity-90 truncate max-w-full", children: pe.title })
                      ]
                    }
                  )
                ]
              },
              x.date
            );
          }),
          Gb.map((x) => /* @__PURE__ */ s("div", { className: "contents", children: [
            /* @__PURE__ */ a("div", { className: "border-b border-r border-[var(--border)] bg-[var(--dialog)]/50 px-2 py-3 text-right text-[11px] text-[var(--faint-foreground)] tabular-nums", children: x.label }),
            Qe.map((pe) => {
              const ve = Et.filter((ne) => {
                if (ne.date !== pe.date) return !1;
                const at = Yb(ne.startTime);
                return at >= x.startHour && at < x.endHour;
              });
              return /* @__PURE__ */ a(
                "div",
                {
                  role: "button",
                  tabIndex: 0,
                  "aria-label": `空白时段 ${pe.date} ${x.defaultStart}`,
                  onClick: (ne) => {
                    ne.target === ne.currentTarget && !u && Nt(pe.date, x.defaultStart, x.defaultEnd);
                  },
                  onKeyDown: (ne) => {
                    (ne.key === "Enter" || ne.key === " ") && ne.target === ne.currentTarget && !u && (ne.preventDefault(), Nt(pe.date, x.defaultStart, x.defaultEnd));
                  },
                  className: "min-w-0 min-h-[96px] border-b border-r border-[var(--border)] p-1.5 hover:bg-[var(--muted)]/60 space-y-1.5 overflow-hidden",
                  children: ve.map((ne) => {
                    const at = !dr(ne) && ne.status === "cancelled", Me = `${ne.startTime}–${ne.endTime} · ${ad(ne)}`;
                    return /* @__PURE__ */ s(
                      "button",
                      {
                        type: "button",
                        onClick: (nt) => {
                          nt.stopPropagation(), V(ne.id);
                        },
                        className: `block w-full min-w-0 text-left rounded-[8px] border-l-[3px] px-2 py-1.5 text-xs overflow-hidden ${nd(
                          ne,
                          Rt
                        )} ${q === ne.id ? "ring-2 ring-[var(--ring)]" : ""}`,
                        children: [
                          /* @__PURE__ */ s(
                            "div",
                            {
                              title: da(ne),
                              className: `font-bold truncate ${at ? "line-through" : ""}`,
                              children: [
                                at ? "[已取消] " : "",
                                da(ne)
                              ]
                            }
                          ),
                          /* @__PURE__ */ a(
                            "div",
                            {
                              title: Me,
                              className: "text-[10.5px] opacity-85 truncate",
                              children: Me
                            }
                          )
                        ]
                      },
                      ne.id
                    );
                  })
                },
                `${pe.date}-${x.label}`
              );
            })
          ] }, x.label))
        ] }) : /* @__PURE__ */ s("div", { className: "grid grid-cols-7 rounded-[14px] border border-[var(--border)] bg-[var(--card)] overflow-hidden flex-1", children: [
          ["周一", "周二", "周三", "周四", "周五", "周六", "周日"].map((x) => /* @__PURE__ */ a(
            "div",
            {
              className: "border-b border-r border-[var(--border)] bg-[var(--dialog)] py-2 text-center text-xs font-semibold text-[var(--muted-foreground)]",
              children: x
            },
            x
          )),
          Ke.map((x) => {
            const pe = Et.filter((ne) => ne.date === x.date), ve = pt.find((ne) => ne.date === x.date);
            return /* @__PURE__ */ s(
              "div",
              {
                className: "min-w-0 min-h-[82px] border-b border-r border-[var(--border)] p-1.5 text-xs space-y-1 overflow-hidden",
                children: [
                  /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-1", children: [
                    /* @__PURE__ */ a("span", { className: "font-semibold text-[var(--foreground)] tabular-nums", children: x.dayNum }),
                    ve && /* @__PURE__ */ s("span", { className: "rounded bg-[var(--warning-bg)] px-1 text-[10px] font-semibold text-[var(--warning-fg)] truncate max-w-full", children: [
                      ve.time,
                      " 截止"
                    ] })
                  ] }),
                  pe.map((ne) => {
                    const at = !dr(ne) && ne.status === "cancelled";
                    return /* @__PURE__ */ s(
                      "button",
                      {
                        type: "button",
                        onClick: () => V(ne.id),
                        className: `block w-full truncate rounded px-1.5 py-0.5 text-left text-[11px] border-l-2 ${nd(
                          ne,
                          Rt
                        )} ${at ? "line-through" : ""}`,
                        children: [
                          at ? "[已取消] " : "",
                          ne.startTime,
                          " ",
                          da(ne)
                        ]
                      },
                      ne.id
                    );
                  })
                ]
              },
              x.date
            );
          })
        ] }),
        Ce && /* @__PURE__ */ s(
          "div",
          {
            "data-testid": "calendar-event-detail",
            className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)] flex flex-wrap items-start justify-between gap-4",
            children: [
              /* @__PURE__ */ s("div", { className: "space-y-1 min-w-0 flex-1", children: [
                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
                  /* @__PURE__ */ a(xp, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                  /* @__PURE__ */ a("span", { className: "text-sm font-bold text-[var(--foreground)]", children: da(Ce) }),
                  /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--muted)] px-2.5 py-0.5 text-xs font-medium text-[var(--muted-foreground)]", children: ad(Ce) })
                ] }),
                /* @__PURE__ */ s("div", { className: "text-xs text-[var(--muted-foreground)]", children: [
                  "时间：",
                  Ce.date,
                  " ",
                  Ce.startTime,
                  "–",
                  Ce.endTime,
                  " (",
                  Ce.timezone,
                  ")",
                  !dr(Ce) && Ce.attendeeEmail ? ` ｜ 受邀方：${Ce.attendeeEmail}` : ""
                ] }),
                dr(Ce) ? /* @__PURE__ */ a("p", { className: "text-xs text-[var(--muted-foreground)]", children: "来源：本人私人日历（仅同步忙闲状态，绝不记录或展示具体事项名称，且无外发邮件入口）。" }) : /* @__PURE__ */ s(Yt, { children: [
                  /* @__PURE__ */ a("p", { className: "text-xs text-[var(--muted-foreground)]", children: Ce.detail }),
                  /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--faint-foreground)]", children: [
                    "邀请应答：",
                    Xb[Ce.imip_partstat],
                    " ｜ 会期状态：",
                    Ce.confirmed_status === "confirmed" ? "已确认" : Ce.confirmed_status === "declined" ? "已拒绝" : Ce.confirmed_status === "cancelled" ? "已取消" : "待确认"
                  ] }),
                  Ce.lastEmailNotification && /* @__PURE__ */ s("div", { className: "mt-1.5 rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-2.5 py-1.5 text-[11.5px] text-[var(--info-fg)]", children: [
                    "已发通知至 ",
                    Ce.lastEmailNotification.to,
                    "：",
                    Ce.lastEmailNotification.subject,
                    "（",
                    Ce.lastEmailNotification.timeSummary,
                    "）"
                  ] })
                ] })
              ] }),
              !dr(Ce) && Ce.canSendEmail ? /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => Tt(Ce, "reschedule"),
                    className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: "改期"
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => Tt(Ce, "counter"),
                    className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: "另提时段"
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => void Ct(Ce, "decline"),
                    className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--warning-fg)] hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: "拒绝"
                  }
                ),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    disabled: u,
                    onClick: () => void Ct(Ce, "cancel"),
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
    /* @__PURE__ */ a(Kt, { open: Z, onOpenChange: fe, children: /* @__PURE__ */ a(Jt, { children: /* @__PURE__ */ s(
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
                      /* @__PURE__ */ a(tr, { className: "text-sm font-bold text-[var(--foreground)]", children: te === "create" ? "新建日程" : te === "reschedule" ? "改期提议（保留原时段）" : "另提可选时段" }),
                      /* @__PURE__ */ a(jt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭日程窗口",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(At, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    /* @__PURE__ */ s("div", { className: "p-5 space-y-3", children: [
                      te === "create" && /* @__PURE__ */ s("div", { children: [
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
                            value: L,
                            onChange: (x) => we(x.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                            children: [
                              /* @__PURE__ */ a("option", { value: "human", children: "我自己（个人工作日程）" }),
                              S.map((x) => /* @__PURE__ */ s("option", { value: x.id, children: [
                                "名下 Bot：",
                                x.name,
                                "（",
                                x.mailbox,
                                "）"
                              ] }, x.id))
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
                            value: Fe,
                            onChange: (x) => Je(x.target.value),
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
                            onChange: (x) => {
                              ae(x.target.value), Ye(null);
                            },
                            placeholder: "例如：quote@beichen.example",
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        ),
                        !kt.valid && /* @__PURE__ */ a("div", { role: "alert", className: "mt-1 text-xs text-[var(--destructive)] font-medium", children: kt.error })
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
                              value: Se,
                              onChange: (x) => Ge(x.target.value),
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
                              value: Ee,
                              onChange: (x) => ye(x.target.value),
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
                              value: de,
                              onChange: (x) => Le(x.target.value),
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
                              value: Ne,
                              onChange: (x) => $e(x.target.value),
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
                            value: le,
                            onChange: (x) => A(x.target.value),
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
                        /* @__PURE__ */ a(jt, { asChild: !0, children: /* @__PURE__ */ a(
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
                            disabled: u || !kt.valid,
                            onClick: () => void ct(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
                            children: te === "create" ? "创建并发送邀请" : "提交新时段并通知"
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
    /* @__PURE__ */ a(Kt, { open: it, onOpenChange: xt, children: /* @__PURE__ */ a(Jt, { children: /* @__PURE__ */ s(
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
                      /* @__PURE__ */ a(jt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭忙闲预览",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(At, { className: "w-4 h-4 shrink-0" })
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
                            onChange: (x) => U(x.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                            children: p.map((x) => {
                              var ve;
                              const pe = x.identifiers.find(
                                (ne) => ne.status === "primary" && ne.verifiedByReview
                              );
                              return /* @__PURE__ */ s("option", { value: x.id, children: [
                                x.name,
                                " · ",
                                (pe == null ? void 0 : pe.email) || ((ve = x.identifiers[0]) == null ? void 0 : ve.email)
                              ] }, x.id);
                            })
                          }
                        )
                      ] }),
                      oe && /* @__PURE__ */ s("div", { "data-testid": "external-preview-output", className: "space-y-3", children: [
                        /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2.5 text-xs text-[var(--info-fg)]", children: oe.privacySummary }),
                        /* @__PURE__ */ a("div", { className: "space-y-2", children: oe.slots.map((x) => /* @__PURE__ */ s(
                          "div",
                          {
                            className: "flex items-center justify-between gap-2 rounded-[10px] border border-[var(--border)] bg-[var(--background)] px-3.5 py-2.5 text-xs",
                            children: [
                              /* @__PURE__ */ s("span", { className: "font-medium text-[var(--foreground)]", children: [
                                x.dayLabel,
                                " ",
                                x.startTime,
                                "–",
                                x.endTime
                              ] }),
                              /* @__PURE__ */ a(
                                "span",
                                {
                                  className: `rounded-full px-2.5 py-0.5 font-semibold shrink-0 ${x.availability === "available" ? "bg-[var(--success-bg)] text-[var(--success-fg)]" : x.availability === "proposed" ? "bg-[var(--info-bg)] text-[var(--info-fg)]" : x.availability === "unknown" ? "bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "bg-[var(--muted)] text-[var(--muted-foreground)]"}`,
                                  children: x.displayText
                                }
                              )
                            ]
                          },
                          `${x.date}-${x.startTime}`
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
function Jb(t) {
  switch (t) {
    case "internal_bot":
      return {
        label: "内部 Bot",
        icon: /* @__PURE__ */ a(rn, { className: "w-3.5 h-3.5 text-[var(--jade-fg)] shrink-0" }),
        cls: "bg-[var(--jade-bg)] border-[var(--jade-border)] text-[var(--jade-fg)]"
      };
    case "external_bot":
      return {
        label: "外部 Bot",
        icon: /* @__PURE__ */ a(rn, { className: "w-3.5 h-3.5 text-[var(--tone-sky)] shrink-0" }),
        cls: "bg-[var(--info-bg)] border-[var(--info-border)] text-[var(--info-fg)]"
      };
    case "organization":
      return {
        label: "企业邮箱",
        icon: /* @__PURE__ */ a(gi, { className: "w-3.5 h-3.5 text-[var(--muted-foreground)] shrink-0" }),
        cls: "bg-[var(--muted)] border-[var(--border)] text-[var(--muted-foreground)]"
      };
    case "person":
      return {
        label: "个人",
        icon: /* @__PURE__ */ a(qh, { className: "w-3.5 h-3.5 text-[var(--muted-foreground)] shrink-0" }),
        cls: "bg-[var(--muted)] border-[var(--border)] text-[var(--muted-foreground)]"
      };
  }
}
function od({ refreshSignal: t = 0 }) {
  const {
    adapter: e,
    controlPlaneHealth: r,
    globalSearch: n,
    setGlobalSearch: o,
    openCompose: i,
    navigateToApp: d,
    navigationParams: l,
    clearNavigationParams: f
  } = Sn(), u = r.status === "offline", [h, b] = k("all"), [m, C] = k([]), [p, v] = k({ all: 0, vendor: 0, internal_bot: 0, bot: 0 }), [S, E] = k(null), [P, M] = k(!1), [j, _] = k(!1), [T, R] = k(""), [D, W] = k("2026-12-18"), [K, xe] = k(""), [B, ce] = k(null), q = bt(async () => {
    const [$, ae] = await Promise.all([
      e.listContacts({ group: "all" }),
      e.listContacts({ group: h, search: n })
    ]);
    v({
      all: $.length,
      vendor: $.filter((Se) => Se.group === "vendor").length,
      internal_bot: $.filter((Se) => Se.group === "internal_bot").length,
      bot: $.filter((Se) => Se.group === "bot").length
    }), C(ae), E((Se) => ae.length === 0 ? null : l != null && l.returnToContactId && ae.some((Ge) => Ge.id === l.returnToContactId) ? l.returnToContactId : Se && ae.some((Ge) => Ge.id === Se) ? Se : ae[0].id);
  }, [e, h, n, l == null ? void 0 : l.returnToContactId]);
  rt(() => {
    q();
  }, [q, t]);
  const V = je(
    () => m.find(($) => $.id === S) ?? null,
    [m, S]
  ), re = je(() => V ? V.identifiers.find(($) => $.status === "primary" && $.verifiedByReview) ?? V.identifiers.find(($) => $.verifiedByReview) ?? null : null, [V]), ue = je(
    () => (V == null ? void 0 : V.identifiers.filter(($) => $.verifiedByReview).length) ?? 0,
    [V]
  ), Z = async () => {
    if (!(!V || !T.trim() || u))
      try {
        await e.addContactIdentifier(V.id, {
          email: T.trim(),
          effectiveFrom: D,
          note: K.trim() || void 0
        }), _(!1), R(""), xe(""), ce("已登记新邮箱（状态：待复核）。未完成复核前，系统不会自动改投至新地址。"), await q();
      } catch ($) {
        ce($ instanceof Error ? $.message : "添加失败");
      }
  }, fe = async ($, ae) => {
    if (!(!V || u))
      try {
        await e.reviewContactIdentifier(V.id, $, ae), ce(
          ae === "approve_primary" ? "已完成独立复核：新邮箱已设为当前投递地址，原邮箱保留为历史记录。" : "已解除该邮箱关联。"
        ), await q();
      } catch (Se) {
        ce(Se instanceof Error ? Se.message : "操作失败");
      }
  }, te = n.trim(), Ze = te.length > 0, _e = p.all === 0 && m.length === 0 && !Ze, Oe = p.all > 0 && m.length === 0 && !Ze, Fe = _e || Oe, Je = {
    all: "全部联系人",
    vendor: "外部联系人",
    internal_bot: "内部 Bot（本企业）",
    bot: "外部 Bot"
  };
  return /* @__PURE__ */ s(
    "div",
    {
      className: `grid grid-cols-1 ${Fe ? "lg:grid-cols-[232px_1fr]" : "lg:grid-cols-[232px_1fr_360px]"} min-h-0 h-full bg-[var(--background)] text-[var(--foreground)]`,
      children: [
        /* @__PURE__ */ s(
          "nav",
          {
            "aria-label": "联系人分组",
            className: "border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] p-3.5 flex flex-col overflow-y-auto",
            children: [
              /* @__PURE__ */ a("div", { className: "mb-1.5 px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "通讯录分组" }),
              /* @__PURE__ */ a("div", { className: "space-y-0.5", children: [
                { id: "all", label: "全部联系人", count: p.all, icon: pa },
                { id: "vendor", label: "外部联系人", count: p.vendor, icon: gi },
                {
                  id: "internal_bot",
                  label: "内部 Bot（本企业）",
                  count: p.internal_bot,
                  icon: rn
                },
                { id: "bot", label: "外部 Bot", count: p.bot, icon: Up }
              ].map(($) => {
                const ae = $.icon, Se = h === $.id;
                return /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    "aria-current": Se ? "page" : void 0,
                    onClick: () => {
                      f(), b($.id), ce(null);
                    },
                    className: `flex h-9 w-full items-center justify-between gap-2 rounded-[10px] px-2.5 text-[13px] whitespace-nowrap shrink-0 ${Se ? "bg-[var(--sidebar-accent)] font-bold text-[var(--sidebar-accent-foreground)]" : "font-medium text-[var(--sidebar-foreground)]/85 hover:bg-[var(--muted)]"}`,
                    children: [
                      /* @__PURE__ */ s("span", { className: "flex items-center gap-2.5 min-w-0", children: [
                        /* @__PURE__ */ a(
                          ae,
                          {
                            className: `w-4 h-4 shrink-0 ${Se ? "text-[var(--sidebar-accent-foreground)]" : "text-[var(--faint-foreground)]"}`
                          }
                        ),
                        /* @__PURE__ */ a("span", { className: "truncate", children: $.label })
                      ] }),
                      /* @__PURE__ */ a(
                        "span",
                        {
                          className: `text-[11.5px] font-semibold tabular-nums shrink-0 ${Se ? "text-[var(--sidebar-accent-foreground)]" : "text-[var(--faint-foreground)]"}`,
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
            className: `${Fe ? "" : "border-r border-[var(--border)]"} bg-[var(--background)] flex flex-col min-w-0 min-h-0`,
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
                    /* @__PURE__ */ a("div", { className: "mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full bg-[var(--muted)] text-[var(--muted-foreground)]", children: /* @__PURE__ */ a(pa, { className: "w-5 h-5" }) }),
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
                          /* @__PURE__ */ a(Aa, { className: "w-3.5 h-3.5 shrink-0" }),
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
                    /* @__PURE__ */ a("div", { className: "mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full bg-[var(--muted)] text-[var(--muted-foreground)]", children: /* @__PURE__ */ a(pa, { className: "w-5 h-5" }) }),
                    /* @__PURE__ */ s("div", { className: "space-y-1.5", children: [
                      /* @__PURE__ */ s("div", { className: "text-sm font-semibold text-[var(--foreground)]", children: [
                        "「",
                        Je[h],
                        "」暂无联系人"
                      ] }),
                      /* @__PURE__ */ a("p", { className: "text-xs leading-relaxed text-[var(--muted-foreground)]", children: "当前分组下暂无联系人记录，可切换至全部联系人查看已有通讯录。" })
                    ] }),
                    /* @__PURE__ */ a("div", { className: "pt-1", children: /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        onClick: () => {
                          f(), b("all"), ce(null);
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
                        te,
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
                const ae = $.id === S, Se = $.identifiers.find((Le) => Le.status === "primary" && Le.verifiedByReview) ?? $.identifiers.find((Le) => Le.verifiedByReview), Ge = $.identifiers.some((Le) => Le.status === "pending_review"), de = Jb($.kind);
                return /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    "aria-label": `${$.name}（${$.org}）`,
                    onClick: () => {
                      E($.id), M(!1), _(!1), ce(null);
                    },
                    className: `flex w-full items-center justify-between gap-3 px-4 py-3 text-left ${ae ? "bg-[var(--accent)] border-l-[3px] border-l-[var(--primary)] pl-[13px]" : "bg-transparent hover:bg-[var(--muted)]/60"}`,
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
                                className: `inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap shrink-0 ${de.cls}`,
                                children: [
                                  de.icon,
                                  de.label
                                ]
                              }
                            ),
                            $.sameNamePeerIds && $.sameNamePeerIds.length > 0 && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--warning-bg)] border border-[var(--warning-border)] px-2 py-0.5 text-[10px] font-medium text-[var(--warning-fg)] whitespace-nowrap shrink-0", children: "同名独立主体" })
                          ] }),
                          /* @__PURE__ */ s("div", { className: "text-xs text-[var(--muted-foreground)] truncate mt-0.5", children: [
                            $.org,
                            " · ",
                            (Se == null ? void 0 : Se.email) || "无已复核地址"
                          ] }),
                          Ge && /* @__PURE__ */ a("div", { className: "text-[11px] font-medium text-[var(--warning)] mt-0.5 truncate", children: "存在待复核新邮箱（未复核前不自动改投）" })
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
        !Fe && /* @__PURE__ */ a(
          "div",
          {
            className: "bg-[var(--dialog)] p-5 overflow-y-auto min-h-0",
            "aria-label": "联系人详情",
            children: V ? /* @__PURE__ */ s("div", { className: "space-y-4", children: [
              /* @__PURE__ */ s("div", { className: "flex items-center gap-3", children: [
                /* @__PURE__ */ a(
                  "span",
                  {
                    className: "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-base font-bold text-[var(--primary-foreground)]",
                    style: {
                      backgroundColor: V.kind === "internal_bot" ? "var(--tone-jade)" : V.kind === "external_bot" ? "var(--tone-sky)" : "var(--primary)"
                    },
                    children: V.name[0]
                  }
                ),
                /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                  /* @__PURE__ */ a("div", { className: "text-base font-bold text-[var(--foreground)] truncate", children: V.name }),
                  /* @__PURE__ */ s("div", { className: "text-xs text-[var(--muted-foreground)] truncate", children: [
                    V.org,
                    V.roleLabel ? ` · ${V.roleLabel}` : ""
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
                    disabled: !re,
                    onClick: () => {
                      re && i({
                        mode: "new",
                        senderMode: "human",
                        to: re.email,
                        subject: "",
                        body: ""
                      });
                    },
                    className: "inline-flex items-center justify-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(Aa, { className: "w-3.5 h-3.5 shrink-0" }),
                      "写邮件"
                    ]
                  }
                ),
                /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => {
                      const $ = V.identifiers.filter((ae) => ae.verifiedByReview).map((ae) => ae.email);
                      d("mail", {
                        confirmedEmailsOnly: $,
                        returnToContactId: V.id
                      });
                    },
                    className: "inline-flex items-center justify-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(qp, { className: "w-3.5 h-3.5 shrink-0" }),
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
                      V.kind !== "internal_bot" && /* @__PURE__ */ s(
                        "button",
                        {
                          type: "button",
                          disabled: u,
                          onClick: () => _(($) => !$),
                          className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-[11.5px] font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                          children: [
                            /* @__PURE__ */ a(Vn, { className: "w-3.5 h-3.5 shrink-0" }),
                            "添加邮箱"
                          ]
                        }
                      )
                    ] }),
                    /* @__PURE__ */ a("div", { className: "space-y-2", children: V.identifiers.map(($) => {
                      const ae = $.verifiedByReview && ue <= 1;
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
                                  onClick: () => void fe($.id, "approve_primary"),
                                  className: "inline-flex items-center gap-1 rounded-[8px] bg-[var(--primary)] px-2.5 py-1 text-[11px] font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                                  children: [
                                    /* @__PURE__ */ a(Ta, { className: "w-3 h-3 shrink-0" }),
                                    "复核通过并启用"
                                  ]
                                }
                              ),
                              !ae && /* @__PURE__ */ s(
                                "button",
                                {
                                  type: "button",
                                  disabled: u,
                                  onClick: () => void fe($.id, "unlink"),
                                  className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                                  children: [
                                    /* @__PURE__ */ a(Uh, { className: "w-3 h-3 shrink-0" }),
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
                    j && V.kind !== "internal_bot" && /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] p-3 space-y-2", children: [
                      /* @__PURE__ */ a("div", { className: "text-xs font-semibold text-[var(--info-fg)]", children: "登记新邮箱（待复核，不会立即改投）" }),
                      /* @__PURE__ */ a(
                        "input",
                        {
                          type: "email",
                          "aria-label": "新邮箱地址",
                          value: T,
                          onChange: ($) => R($.target.value),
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
                          onChange: ($) => W($.target.value),
                          className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                        }
                      ),
                      /* @__PURE__ */ a(
                        "input",
                        {
                          type: "text",
                          "aria-label": "换址备注",
                          value: K,
                          onChange: ($) => xe($.target.value),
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
                      /* @__PURE__ */ a(ph, { className: "w-3.5 h-3.5 shrink-0" }),
                      /* @__PURE__ */ a("span", { children: "核验电话" })
                    ] }),
                    V.independentVerificationPhone ? /* @__PURE__ */ s(Yt, { children: [
                      /* @__PURE__ */ a("div", { className: "font-mono text-sm font-bold text-[var(--foreground)]", children: V.independentVerificationPhone.number }),
                      /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--success-fg)] opacity-90", children: [
                        "来源：",
                        V.independentVerificationPhone.source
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
                      /* @__PURE__ */ a($l, { className: "w-3.5 h-3.5 text-[var(--faint-foreground)] shrink-0" }),
                      /* @__PURE__ */ a("span", { children: "联系电话" })
                    ] }),
                    V.regularPhones.length > 0 ? V.regularPhones.map(($) => /* @__PURE__ */ a("div", { className: "text-[var(--muted-foreground)]", children: $ }, $)) : /* @__PURE__ */ a("div", { className: "text-[var(--faint-foreground)]", children: "暂无记录" })
                  ]
                }
              ),
              /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-3.5 shadow-[var(--shadow-card)] text-xs space-y-2", children: [
                /* @__PURE__ */ a("div", { className: "text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "身份核验" }),
                /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
                  /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-1.5 font-semibold text-[var(--foreground)] min-w-0", children: [
                    kd(V.verificationLevel) ? /* @__PURE__ */ a(Za, { className: "w-4 h-4 text-[var(--success)] shrink-0" }) : /* @__PURE__ */ a(jl, { className: "w-4 h-4 text-[var(--faint-foreground)] shrink-0" }),
                    /* @__PURE__ */ a("span", { className: "truncate", title: V.verifyLabel, children: V.verifyLabel })
                  ] }),
                  /* @__PURE__ */ s(
                    "button",
                    {
                      type: "button",
                      onClick: () => M(($) => !$),
                      className: "inline-flex items-center gap-1 text-[var(--link)] font-medium hover:underline whitespace-nowrap shrink-0",
                      children: [
                        "核验依据",
                        P ? /* @__PURE__ */ a(yi, { className: "w-3.5 h-3.5 shrink-0" }) : /* @__PURE__ */ a(xi, { className: "w-3.5 h-3.5 shrink-0" })
                      ]
                    }
                  )
                ] }),
                P && /* @__PURE__ */ a("ul", { className: "list-disc pl-4 space-y-1 text-[var(--muted-foreground)] pt-2 border-t border-[var(--border)]", children: V.verifyEvidence.map(($) => /* @__PURE__ */ a("li", { children: $ }, $)) }),
                /* @__PURE__ */ s("div", { className: "pt-1 text-[var(--muted-foreground)]", children: [
                  "备注：",
                  V.note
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
const Qb = 512 * 1024, id = 1080, sd = 648, eg = {
  org: "企业名称",
  name: "姓名",
  title: "职位",
  mailbox: "邮箱",
  phone: "电话",
  website: "官网",
  boundary: "说明",
  badge: "标识",
  custom: "自定义"
}, dd = {
  left: "左对齐",
  center: "居中对齐",
  right: "右对齐"
};
function lc(t) {
  if (!t || !t.trim()) return !1;
  const e = t.trim();
  return /^https?:\/\//i.test(e) || /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(e);
}
function cc(t, e) {
  var o, i;
  const n = (((i = (o = t.elements.find((d) => d.kind === "org")) == null ? void 0 : o.text) == null ? void 0 : i.trim()) || (e == null ? void 0 : e.trim()) || "企").replace(/^[\s【\[「『(（]+/, "").trim();
  return Array.from(n)[0] || "企";
}
async function tg(t) {
  const e = document.createElement("canvas");
  e.width = id, e.height = sd;
  const r = e.getContext("2d");
  if (!r)
    throw new Error("当前浏览器环境不支持 Canvas PNG 导出");
  const n = id / t.width, o = sd / t.height;
  if (r.scale(n, o), t.backgroundGradientEnd) {
    const d = r.createLinearGradient(0, 0, t.width, t.height);
    d.addColorStop(0, t.backgroundColor), d.addColorStop(1, t.backgroundGradientEnd), r.fillStyle = d;
  } else
    r.fillStyle = t.backgroundColor;
  r.fillRect(0, 0, t.width, t.height), t.preset === "classic_split" && (r.fillStyle = t.accentColor, r.fillRect(0, 0, 290, t.height)), r.fillStyle = t.accentBarColor || t.accentColor, r.fillRect(0, 0, t.width, 10);
  const i = () => {
    const d = Math.min(12, Math.round(t.logoSize * 0.22)), l = t.logoX, f = t.logoY, u = t.logoSize;
    r.fillStyle = t.accentColor, r.beginPath(), r.moveTo(l + d, f), r.lineTo(l + u - d, f), r.quadraticCurveTo(l + u, f, l + u, f + d), r.lineTo(l + u, f + u - d), r.quadraticCurveTo(l + u, f + u, l + u - d, f + u), r.lineTo(l + d, f + u), r.quadraticCurveTo(l, f + u, l, f + u - d), r.lineTo(l, f + d), r.quadraticCurveTo(l, f, l + d, f), r.closePath(), r.fill(), r.fillStyle = "#ffffff", r.font = `700 ${Math.round(u * 0.48)}px "PingFang SC", "Microsoft YaHei", sans-serif`, r.textAlign = "center", r.textBaseline = "middle", r.fillText(cc(t), l + u / 2, f + u / 2 + 1);
  };
  if (lc(t.logoUrl))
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
function Jo({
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
  const m = Qo(La), C = d ?? (m == null ? void 0 : m.adapter), p = l ?? (m == null ? void 0 : m.controlPlaneHealth.status) === "offline", [v, S] = k(
    () => r ? structuredClone(r) : ca("minimal_white", n)
  ), [E, P] = k(f ?? ""), [M, j] = k(u ?? !0), _ = f !== void 0, [T, R] = k("el_name"), [D, W] = k(!0), [K, xe] = k(""), [B, ce] = k(!1), [q, V] = k(null), [re, ue] = k([]), [Z, fe] = k(null), [te, Ze] = k(!1), [_e, Oe] = k(null), Fe = $t(null), Je = $t(null);
  rt(() => {
    var L;
    if (!t) return;
    const A = r ? structuredClone(r) : ca("minimal_white", n);
    S(A), R(((L = A.elements[0]) == null ? void 0 : L.id) || "el_name"), fe(null), Oe(null), f !== void 0 && P(f), u !== void 0 && j(u);
  }, [t, r, n.displayName, n.orgName, f, u]);
  const $ = je(
    () => v.elements.find((A) => A.id === T) ?? v.elements[0] ?? null,
    [v.elements, T]
  ), ae = (A) => {
    $ && S((L) => ({
      ...L,
      elements: L.elements.map(
        (we) => we.id === $.id ? { ...we, ...A } : we
      )
    }));
  }, Se = (A) => {
    var we;
    const L = ca(A, {
      ...n,
      logoUrl: v.logoUrl
    });
    S(L), R(((we = L.elements[0]) == null ? void 0 : we.id) || "el_name"), fe(null);
  }, Ge = async () => {
    var A;
    if (!(p || B || !C)) {
      if (!K.trim()) {
        Oe("请先用一句话描述希望生成的名片风格或行业气质");
        return;
      }
      Oe(null), ce(!0);
      try {
        const L = await C.generateBusinessCardsWithAi({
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
        V(L.engineSource), ue(L.candidates), L.candidates[0] && (S(structuredClone(L.candidates[0].canvas)), R(((A = L.candidates[0].canvas.elements[0]) == null ? void 0 : A.id) || "el_name")), fe(null);
      } catch (L) {
        Oe(L instanceof Error ? L.message : "AI 生成 3 套真名片失败");
      } finally {
        ce(!1);
      }
    }
  }, de = (A) => {
    var We;
    const L = (We = A.target.files) == null ? void 0 : We[0];
    if (!L) return;
    if (!/^image\/(png|jpeg|webp)$/.test(L.type)) {
      Oe("Logo 仅支持 PNG、JPEG 或 WebP 格式图片");
      return;
    }
    if (L.size > Qb) {
      Oe("Logo 体积不能超过 512KB");
      return;
    }
    const we = new FileReader();
    we.onload = () => {
      typeof we.result == "string" && S((Ye) => ({ ...Ye, logoUrl: we.result }));
    }, we.readAsDataURL(L);
  }, Le = (A, L) => {
    var we, We;
    A.stopPropagation(), R(L.id), Je.current = {
      elId: L.id,
      startClientX: A.clientX,
      startClientY: A.clientY,
      origX: L.x,
      origY: L.y
    }, (We = (we = A.currentTarget).setPointerCapture) == null || We.call(we, A.pointerId);
  }, Ne = (A) => {
    const L = Je.current, we = Fe.current;
    if (!L || !we) return;
    const We = we.getBoundingClientRect();
    if (We.width <= 0 || We.height <= 0) return;
    const Ye = (A.clientX - L.startClientX) / We.width * v.width, it = (A.clientY - L.startClientY) / We.height * v.height;
    let xt = Math.max(0, Math.min(v.width - 40, L.origX + Ye)), O = Math.max(0, Math.min(v.height - 60, L.origY + it));
    D && (xt = Math.round(xt / 8) * 8, O = Math.round(O / 8) * 8), S((U) => ({
      ...U,
      elements: U.elements.map(
        (oe) => oe.id === L.elId ? { ...oe, x: Math.round(xt), y: Math.round(O) } : oe
      )
    }));
  }, $e = () => {
    Je.current = null;
  }, Ee = async (A) => {
    Oe(null);
    try {
      const L = await tg(v);
      if (fe(L), A) {
        const we = document.createElement("a");
        we.href = L, we.download = `${n.displayName || "torchlink-card"}-1080x648.png`, we.click();
      }
    } catch (L) {
      Oe(L instanceof Error ? L.message : "导出高清 PNG 名片失败");
    }
  }, ye = async () => {
    if (!(p || te || !o)) {
      Ze(!0), Oe(null);
      try {
        await h(
          v,
          _ ? { signatureText: E, autoAppendSignature: M } : void 0
        ), b == null || b();
      } catch (A) {
        Oe(A instanceof Error ? A.message : "保存默认名片失败");
      } finally {
        Ze(!1);
      }
    }
  }, le = v.backgroundGradientEnd ? {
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
                /* @__PURE__ */ a(qo, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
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
            re.length > 0 && /* @__PURE__ */ a("div", { className: "grid grid-cols-3 gap-1.5 pt-1", "data-testid": "ai-card-candidates", children: re.map((A) => /* @__PURE__ */ s(
              "button",
              {
                type: "button",
                onClick: () => {
                  var L;
                  S(structuredClone(A.canvas)), R(((L = A.canvas.elements[0]) == null ? void 0 : L.id) || "el_name"), fe(null);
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
            onClick: () => Se(A.id),
            className: `rounded-[10px] border px-2.5 py-1.5 font-semibold whitespace-nowrap shrink-0 ${v.preset === A.id ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" : "bg-[var(--card)] text-[var(--foreground)] border-[var(--input)] hover:bg-[var(--muted)]"}`,
            children: A.label
          },
          A.id
        )) }),
        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 pt-1", children: [
          /* @__PURE__ */ s("label", { className: "inline-flex items-center gap-1 cursor-pointer rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0", children: [
            /* @__PURE__ */ a(Dl, { className: "w-3 h-3 shrink-0" }),
            "上传 Logo",
            /* @__PURE__ */ a(
              "input",
              {
                type: "file",
                accept: "image/png,image/jpeg,image/webp",
                onChange: de,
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
                onChange: (A) => S((L) => ({ ...L, showQrCode: A.target.checked })),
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
                /* @__PURE__ */ a(Hp, { className: "w-3 h-3 shrink-0" }),
                "网格对齐"
              ]
            }
          ),
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => Se(v.preset),
              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Nh, { className: "w-3 h-3 shrink-0" }),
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
      $ && /* @__PURE__ */ s("div", { className: "rounded-xl bg-[var(--dialog)] p-3 space-y-2.5", children: [
        /* @__PURE__ */ s("div", { className: "flex items-center justify-between gap-2", children: [
          /* @__PURE__ */ s("span", { className: "font-bold text-[var(--foreground)] truncate", children: [
            "选中图层微调（",
            eg[$.kind],
            "）"
          ] }),
          /* @__PURE__ */ a(
            "button",
            {
              type: "button",
              onClick: () => ae({ visible: !$.visible }),
              className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--background)] px-2 py-0.5 text-[11px] text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: $.visible ? /* @__PURE__ */ s(Yt, { children: [
                /* @__PURE__ */ a(Wa, { className: "w-3 h-3 shrink-0" }),
                " 显示中"
              ] }) : /* @__PURE__ */ s(Yt, { children: [
                /* @__PURE__ */ a(Il, { className: "w-3 h-3 shrink-0" }),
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
            onChange: (A) => ae({ text: A.target.value }),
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
                onChange: (A) => ae({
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
                value: $.color,
                onChange: (A) => ae({ color: A.target.value }),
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
                "aria-label": dd[A],
                title: dd[A],
                onClick: () => ae({ align: A }),
                className: `rounded-[8px] border p-1 whitespace-nowrap shrink-0 ${$.align === A ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" : "bg-[var(--background)] text-[var(--muted-foreground)] border-[var(--input)] hover:bg-[var(--muted)]"}`,
                children: A === "left" ? /* @__PURE__ */ a(op, { className: "w-3 h-3 shrink-0" }) : A === "center" ? /* @__PURE__ */ a(np, { className: "w-3 h-3 shrink-0" }) : /* @__PURE__ */ a(sp, { className: "w-3 h-3 shrink-0" })
              },
              A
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
                onClick: () => ae({ x: Math.max(0, $.x - 8) }),
                className: "rounded border border-[var(--input)] bg-[var(--background)] px-1.5 py-0.5 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                children: "←"
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "向上微调",
                onClick: () => ae({ y: Math.max(0, $.y - 8) }),
                className: "rounded border border-[var(--input)] bg-[var(--background)] px-1.5 py-0.5 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                children: "↑"
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "向下微调",
                onClick: () => ae({ y: Math.min(480, $.y + 8) }),
                className: "rounded border border-[var(--input)] bg-[var(--background)] px-1.5 py-0.5 hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                children: "↓"
              }
            ),
            /* @__PURE__ */ a(
              "button",
              {
                type: "button",
                "aria-label": "向右微调",
                onClick: () => ae({ x: Math.min(860, $.x + 8) }),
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
              onClick: () => void Ee(!1),
              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Xp, { className: "w-3.5 h-3.5 shrink-0" }),
                "实时图片预览"
              ]
            }
          ),
          /* @__PURE__ */ s(
            "button",
            {
              type: "button",
              onClick: () => void Ee(!0),
              className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-3 py-1.5 font-semibold text-[var(--jade-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
              children: [
                /* @__PURE__ */ a(Ho, { className: "w-3.5 h-3.5 shrink-0" }),
                "下载高清 PNG 名片（1080×648）"
              ]
            }
          )
        ] })
      ] }),
      /* @__PURE__ */ a("div", { className: "flex justify-center", children: /* @__PURE__ */ s(
        "div",
        {
          ref: Fe,
          "data-testid": "business-card-stage",
          onPointerMove: Ne,
          onPointerUp: $e,
          onPointerLeave: $e,
          style: le,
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
            lc(v.logoUrl) ? /* @__PURE__ */ a(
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
                children: cc(v, n.orgName)
              }
            ),
            v.elements.filter((A) => A.visible).map((A) => {
              const L = A.id === ($ == null ? void 0 : $.id);
              return /* @__PURE__ */ a(
                "div",
                {
                  role: "button",
                  tabIndex: 0,
                  onPointerDown: (we) => Le(we, A),
                  onClick: (we) => {
                    we.stopPropagation(), R(A.id);
                  },
                  style: {
                    left: `${A.x / v.width * 100}%`,
                    top: `${A.y / v.height * 100}%`,
                    color: A.color,
                    fontSize: `${Math.max(10, Math.round(A.fontSize * 0.66))}px`,
                    fontWeight: A.fontWeight === "bold" ? 700 : A.fontWeight === "semibold" ? 600 : A.fontWeight === "medium" ? 500 : 400,
                    textAlign: A.align
                  },
                  className: `absolute max-w-[78%] cursor-move rounded px-1 py-0.5 leading-snug transition ${L ? "ring-2 ring-orange-400 bg-orange-400/10" : "hover:ring-1 hover:ring-blue-300"}`,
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
                  children: Array.from({ length: 16 }).map((A, L) => /* @__PURE__ */ a(
                    "span",
                    {
                      className: L % 3 === 0 || L === 1 || L === 4 || L === 14 ? "bg-slate-900 rounded-[1px]" : "bg-slate-100 rounded-[1px]"
                    },
                    L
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
              disabled: p || te,
              onClick: () => void ye(),
              className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
              children: te ? "保存中..." : "保存为默认名片"
            }
          )
        ] })
      ] })
    ] })
  ] });
}
function rg({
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
  autoAppendSignature: C,
  onSaveCanvas: p
}) {
  const v = Qo(La), S = u ?? (v == null ? void 0 : v.resolvedTheme) ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), E = h ?? (v == null ? void 0 : v.hostTokensInherited) ?? !1;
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
                    /* @__PURE__ */ a(jt, { asChild: !0, children: /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        "aria-label": "关闭名片工作室",
                        className: "rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                        children: /* @__PURE__ */ a(At, { className: "w-4 h-4 shrink-0" })
                      }
                    ) })
                  ] }),
                  /* @__PURE__ */ a(
                    Jo,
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
function ld(t) {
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
function cd() {
  return `bot-${Math.random().toString(36).replace(/[^a-z0-9]/g, "").slice(0, 4).padEnd(4, "0")}`;
}
function la(t) {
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
function ng({ refreshSignal: t = 0 }) {
  var Ri, Ii, Oi, $i, Mi, Bi, ji, Di, Li, zi, Fi, Ui, Vi, Hi, Wi, qi;
  const {
    adapter: e,
    session: r,
    controlPlaneHealth: n,
    navigationParams: o,
    resolvedTheme: i,
    hostTokensInherited: d
  } = Sn(), l = i ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), f = d ?? !1, u = n.status === "offline", [h, b] = k([]), [m, C] = k(null), [p, v] = k(null), [S, E] = k(
    null
  ), [P, M] = k(!1), [j, _] = k(!1), [T, R] = k(!1), [D, W] = k(
    "visual"
  ), [K, xe] = k(!1), [B, ce] = k("visual"), [q, V] = k(
    null
  ), [re, ue] = k(null), [Z, fe] = k(!1), [te, Ze] = k(null), [_e, Oe] = k(!1), [Fe, Je] = k(!1), [$, ae] = k(null), [Se, Ge] = k(""), [de, Le] = k(""), [Ne, $e] = k(""), [Ee, ye] = k(null), [le, A] = k(""), [L, we] = k(""), [We, Ye] = k(""), [it, xt] = k(""), [O, U] = k(""), [oe, ie] = k(""), [Xe, ke] = k(""), [Qe, Ke] = k(""), [Pt, Rt] = k(null), [ot, et] = k(null), [pt, Et] = k(!1), [Ce, kt] = k(""), [Nt, Tt] = k("采购协助岗"), [ct, Ct] = k(cd), [Pe, gr] = k(
    `一般商务询价草拟
单家隔离技术澄清与会期协调`
  ), [x, pe] = k(
    `严禁单方作出采购承诺或签署合同
严禁外传内部底价或未公开商业条款`
  ), [ve, ne] = k(""), [at, Me] = k(null), [nt, _t] = k(null), [qr, Zt] = k(!1), [Ir, Or] = k(""), [Zr, Gt] = k(""), [y, Y] = k(""), [be, ze] = k(""), [Ve, It] = k(""), [nr, Gr] = k(!0), [$r, ar] = k(null), [Xr, cn] = k(!1), [Be, zt] = k(null), [ht, ft] = k(!1), [St, I] = k("none"), [F, G] = k(
    `${xn(r.name, r.userId)}（人工值班接管）`
  ), X = bt(async () => {
    const [N, Re] = await Promise.all([
      e.listBots(),
      e.getEnterpriseProfile().catch(() => null)
    ]);
    b(N), Re && v(Re), C((tt) => {
      var Yr;
      return o != null && o.botId && N.some((mn) => mn.id === o.botId) ? o.botId : tt && N.some((mn) => mn.id === tt) ? tt : ((Yr = N[0]) == null ? void 0 : Yr.id) ?? null;
    });
  }, [e, o == null ? void 0 : o.botId]), he = bt(() => {
    Ze(null), Je(!1), ae(null);
  }, []);
  rt(() => {
    he(), X();
  }, [X, t, he]);
  const g = je(
    () => h.find((N) => N.id === m) ?? null,
    [h, m]
  );
  rt(() => {
    P || he();
  }, [P, he]), rt(() => {
    (!g || g.status !== "active") && he();
  }, [g == null ? void 0 : g.id, g == null ? void 0 : g.status, he]), rt(() => {
    var N, Re, tt, Yr, mn, Zi;
    he(), g && (Ge(g.nationalAicSlot.code || ""), Le(g.nationalAicSlot.arspIssuer || ""), $e(g.nationalAicSlot.arspCredentialRef || ""), ye(null), V(null), ue(null), Or(((N = g.businessCard) == null ? void 0 : N.displayName) || g.name), Gt(((Re = g.businessCard) == null ? void 0 : Re.roleTitle) || g.role), Y(
      ((tt = g.businessCard) == null ? void 0 : tt.boundarySummary) || (p == null ? void 0 : p.defaultBotBoundaryNote) || "仅限日常商务询价与日程协调，无权单方作出采购承诺或签署合同"
    ), ze(
      ((Yr = g.businessCard) == null ? void 0 : Yr.verifyPhone) || (p == null ? void 0 : p.independentVerifyPhone) || "021-5500-9000"
    ), It(((mn = g.businessCard) == null ? void 0 : mn.signatureText) || ""), Gr(((Zi = g.businessCard) == null ? void 0 : Zi.autoAppendSignature) ?? !0), ar(null));
  }, [g == null ? void 0 : g.id, (Ri = g == null ? void 0 : g.businessCard) == null ? void 0 : Ri.signatureText, p == null ? void 0 : p.independentVerifyPhone]);
  const Ue = bt(
    async (N) => {
      const Re = await e.getBotPublicCardPreview(N);
      zt(Re);
    },
    [e]
  );
  rt(() => {
    K && B === "e2_preview" && g && Ue(g.id);
  }, [K, B, g, Xr, Ue]);
  const st = bt(async () => {
    try {
      const N = await e.getPublicEnterpriseCardPreview();
      et(N);
    } catch (N) {
      E({
        tone: "error",
        text: N instanceof Error ? N.message : "加载外部公开自述页失败"
      });
    }
  }, [e]);
  rt(() => {
    T && D === "public_preview" && st();
  }, [T, D, st]);
  const dt = () => {
    kt(""), Tt("采购协助岗"), Ct(cd()), gr(`一般商务询价草拟
单家隔离技术澄清与会期协调`), pe(`严禁单方作出采购承诺或签署合同
严禁外传内部底价或未公开商业条款`), ne(""), Me(null), Et(!0);
  }, Mr = (N = "visual") => {
    p && (A(p.orgName), we(p.legalEntityName), Ye(p.botSubdomain), xt(p.officialWebsite), U(p.independentVerifyPhone), ie(p.verifyPhoneSource), ke(p.publicStatement), Ke(p.defaultBotBoundaryNote), Rt(null), W(N), R(!0), st());
  }, Br = (N = "visual") => {
    g && (ar(null), cn(!1), ce(N), xe(!0), Ue(g.id));
  }, or = async () => {
    if (!u) {
      Rt(null);
      try {
        const N = await e.updateEnterpriseProfile({
          orgName: le,
          legalEntityName: L,
          botSubdomain: We.trim().toLowerCase() || void 0,
          officialWebsite: it,
          independentVerifyPhone: O,
          verifyPhoneSource: oe,
          publicStatement: Xe,
          defaultBotBoundaryNote: Qe,
          cardDesign: p == null ? void 0 : p.cardDesign
        });
        v(N), R(!1), E({ tone: "info", text: "企业对外身份介绍（公司总名片）已更新。" });
      } catch (N) {
        Rt(N instanceof Error ? N.message : "更新企业名片失败");
      }
    }
  }, un = async (N) => {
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
  }, fn = async (N) => {
    var Re;
    g && (await e.updateBotBusinessCard(g.id, {
      displayName: Ir || g.name,
      roleTitle: Zr || g.role,
      boundarySummary: y || (p == null ? void 0 : p.defaultBotBoundaryNote) || "仅限日常商务询价与日程协调，无权下单或签约",
      verifyPhone: be || (p == null ? void 0 : p.independentVerifyPhone) || "021-5500-9000",
      signatureText: Ve || ((Re = g.businessCard) == null ? void 0 : Re.signatureText) || `--
${g.name} | ${g.role}
${g.org} · ${g.mailbox}`,
      autoAppendSignature: nr,
      cardDesign: N
    }), await X(), E({ tone: "info", text: `已保存「${g.name}」的默认电子真名片设计。` }));
  }, Qn = async () => {
    if (!(!g || u || Z)) {
      fe(!0), ue(null);
      try {
        await e.issueBotCertificate(g.id), await X(), E({ tone: "info", text: `已为「${g.name}」签发新的标准 X.509 加密证书。` });
      } catch (N) {
        ue(N instanceof Error ? N.message : "签发加密证书失败");
      } finally {
        fe(!1);
      }
    }
  }, Ut = async () => {
    if (!(!g || u || _e)) {
      Oe(!0), ae(null), Je(!1);
      try {
        const N = await e.issueBotGatewayToken(g.id, {
          label: "mcp-console"
        });
        Ze(N), await X(), E({
          tone: "info",
          text: `已为「${g.name}」签发新的 Per-Bot MCP 凭据（${N.tokenHint}），旧凭据已自动吊销。`
        });
      } catch (N) {
        ae(N instanceof Error ? N.message : "签发 MCP 凭据失败");
      } finally {
        Oe(!1);
      }
    }
  }, ir = async () => {
    var N;
    if (te)
      try {
        await ((N = navigator.clipboard) == null ? void 0 : N.writeText(te.gatewayToken)), Je(!0);
      } catch {
        Je(!0);
      }
  }, ea = async () => {
    if (!(!g || Z)) {
      fe(!0), ue(null), V(null);
      try {
        const N = `tl-handshake-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`, Re = await e.handshakeBotCertificate(g.id, N);
        V(Re);
      } catch (N) {
        ue(N instanceof Error ? N.message : "证书密钥握手验证失败");
      } finally {
        fe(!1);
      }
    }
  }, ta = () => {
    if (!(g != null && g.certificate)) return;
    const N = new Blob([g.certificate.certificatePem], {
      type: "application/x-pem-file"
    }), Re = URL.createObjectURL(N), tt = document.createElement("a");
    tt.href = Re, tt.download = `${g.internalId.toLowerCase()}-cert.pem`, tt.click(), URL.revokeObjectURL(Re);
  }, Rn = async () => {
    if (!Ce.trim() || u) return;
    Me(null);
    const N = Pe.split(`
`).map((tt) => tt.trim()).filter(Boolean), Re = x.split(`
`).map((tt) => tt.trim()).filter(Boolean);
    try {
      const tt = await e.applyBotIdentity({
        name: Ce.trim(),
        role: Nt.trim() || "采购协助岗",
        mailboxPrefix: ct.trim().toLowerCase(),
        allowed: N.length > 0 ? N : ["一般商务询价草拟"],
        forbidden: Re.length > 0 ? Re : ["严禁承诺留货、排产或正式下单"],
        signatureText: ve.trim() || void 0
      });
      Et(!1), kt(""), await X(), C(tt.id), E({
        tone: "info",
        text: `已提交「${tt.name}」申请（独立邮箱 ${tt.mailbox}），当前状态为待批准（批准前不可代发邮件）。`
      });
    } catch (tt) {
      Me(tt instanceof Error ? tt.message : "提交 Bot 身份申请失败");
    }
  }, In = async (N) => {
    if (!u)
      try {
        const Re = await e.approveBotIdentity(N.id);
        await X(), Zt(!1), _t(Re), E({
          tone: "info",
          text: `已批准启用「${N.name}」，独立邮箱 ${Re.provisionedMailbox} 已自动开通。`
        });
      } catch (Re) {
        E({
          tone: "error",
          text: Re instanceof Error ? Re.message : "审批并自动开通邮箱失败"
        });
      }
  }, pc = async () => {
    var N;
    if (nt)
      try {
        await ((N = navigator.clipboard) == null ? void 0 : N.writeText(nt.oneTimeBindingToken)), Zt(!0);
      } catch {
        Zt(!0);
      }
  }, hc = async () => {
    var N;
    if (!(!g || u)) {
      ar(null);
      try {
        await e.updateBotBusinessCard(g.id, {
          displayName: Ir,
          roleTitle: Zr,
          boundarySummary: y,
          verifyPhone: be,
          signatureText: Ve,
          autoAppendSignature: nr,
          cardDesign: (N = g.businessCard) == null ? void 0 : N.cardDesign
        }), await X(), xe(!1), E({ tone: "info", text: `已保存「${g.name}」的电子名片与签名档设置。` });
      } catch (Re) {
        ar(Re instanceof Error ? Re.message : "保存电子名片失败");
      }
    }
  }, vc = async () => {
    if (!(!g || u)) {
      if (ye(null), g.status === "revoked" || g.status === "revoking") {
        ye("已停用或停用核对中的 Bot 禁止绑定正式国家身份编码");
        return;
      }
      try {
        await e.bindNationalAic(g.id, {
          aicCode: Se,
          arspIssuer: de,
          arspCredentialRef: Ne
        }), await X(), E({ tone: "info", text: "正式国家身份编码与 ARSP 颁发凭证已登记。" });
      } catch (N) {
        ye(N instanceof Error ? N.message : "国家身份编码校验失败");
      }
    }
  }, bc = async () => {
    if (!g || u) return;
    const N = St === "none" ? void 0 : St === "human" ? F.trim() || `${xn(r.name, r.userId)}（人工值班接管）` : F.trim() || "新接任 Bot（独立新身份）", Re = await e.stopAndHandoverBot(g.id, {
      successorType: St,
      successorName: N
    });
    he(), ft(!1), await X();
    const tt = Re.revocations.filter((Yr) => Dn(Yr.state)).length;
    E({
      tone: tt > 0 ? "warn" : "info",
      text: tt > 0 ? `「${Re.botName}」已停用生效，岗位邮箱 ${g.mailbox} 仍可人工收发；另有 ${tt} 项外围通道待核对。` : `「${Re.botName}」已停用生效，岗位邮箱 ${g.mailbox} 仍可人工收发。`
    });
  }, gc = async (N) => {
    u || (await e.acceptHandover(N), await X(), E({ tone: "info", text: "接任人已完成交接清单签收。" }));
  }, Pi = je(() => g != null && g.handover ? g.handover.revocations.filter((N) => Dn(N.state)).length : 0, [g == null ? void 0 : g.handover]), xc = (g == null ? void 0 : g.status) === "revoked" || (g == null ? void 0 : g.status) === "revoking";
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
            /* @__PURE__ */ a(Vn, { className: "w-4 h-4 shrink-0" }),
            "申请新 Bot"
          ]
        }
      ),
      /* @__PURE__ */ a("div", { className: "mb-1.5 px-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground)]", children: "名下智能体" }),
      /* @__PURE__ */ a("div", { className: "space-y-1 overflow-y-auto flex-1 min-h-0", children: h.map((N) => {
        const Re = la(N.status), tt = N.id === m;
        return /* @__PURE__ */ s(
          "button",
          {
            type: "button",
            "aria-current": tt ? "page" : void 0,
            onClick: () => {
              C(N.id), E(null), _(!1);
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
                  /* @__PURE__ */ a(gi, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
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
                    /* @__PURE__ */ a($l, { className: "w-3 h-3 text-[var(--faint-foreground)] shrink-0" }),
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
                  onClick: () => Mr("visual"),
                  className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                  children: [
                    /* @__PURE__ */ a(Ln, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
                    "企业名片"
                  ]
                }
              ) })
            ] })
          }
        ),
        g ? /* @__PURE__ */ s(Yt, { children: [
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
                      children: /* @__PURE__ */ a(rn, { className: "w-6 h-6 shrink-0" })
                    }
                  ),
                  /* @__PURE__ */ s("div", { className: "min-w-0", children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
                      /* @__PURE__ */ a("h2", { className: "text-lg font-bold text-[var(--foreground)]", children: g.name }),
                      /* @__PURE__ */ a(
                        "span",
                        {
                          className: `rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${la(g.status).cls}`,
                          children: la(g.status).text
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
                      onClick: () => void In(g),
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
                        I("none"), G(`${xn(r.name, r.userId)}（人工值班接管）`), ft(!0);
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
                  /* @__PURE__ */ a(tn, { className: "w-3.5 h-3.5 shrink-0" }),
                  "接任人已签收（",
                  g.handover.acceptedAt,
                  "）"
                ] }),
                Pi > 0 ? /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => _((N) => !N),
                    className: "inline-flex items-center gap-1 rounded-full border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-1 text-xs font-semibold text-[var(--warning-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(_n, { className: "w-3.5 h-3.5 text-[var(--warning)] shrink-0" }),
                      "还有 ",
                      Pi,
                      " 项待核对"
                    ]
                  }
                ) : /* @__PURE__ */ s(
                  "button",
                  {
                    type: "button",
                    onClick: () => _((N) => !N),
                    className: "inline-flex items-center gap-1 rounded-full border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-1 text-xs font-semibold text-[var(--success-fg)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(tn, { className: "w-3.5 h-3.5 shrink-0" }),
                      "6 类通道均已确认撤销"
                    ]
                  }
                )
              ] })
            ] }),
            j && /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 space-y-2", children: [
              /* @__PURE__ */ a("div", { className: "text-xs font-bold text-[var(--foreground)]", children: "6 类撤销通道与五阶段时间戳核对详情" }),
              g.handover.revocations.map((N) => /* @__PURE__ */ s(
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
                          className: `rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap shrink-0 ${N.state === "revoked_confirmed" ? "bg-[var(--success-bg)] text-[var(--success-fg)]" : Dn(N.state) ? "bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "bg-[var(--muted)] text-[var(--muted-foreground)]"}`,
                          children: Nu(N.state)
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
                /* @__PURE__ */ a("ul", { className: "space-y-1 text-[var(--muted-foreground)] list-disc pl-4", children: g.handover.pendingReplies.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
              ] }),
              /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--background)] p-3", children: [
                /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)] mb-1.5", children: "待处理草稿" }),
                /* @__PURE__ */ a("ul", { className: "space-y-1 text-[var(--muted-foreground)] list-disc pl-4", children: g.handover.pendingDrafts.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
              ] }),
              /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--background)] p-3", children: [
                /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)] mb-1.5", children: "发送结果待核" }),
                /* @__PURE__ */ a("ul", { className: "space-y-1 text-[var(--muted-foreground)] list-disc pl-4", children: g.handover.unknownSends.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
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
                  onClick: () => void gc(g.id),
                  className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                  children: "接任人确认签收"
                }
              )
            ] }),
            /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-4 text-xs space-y-2.5", children: [
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                /* @__PURE__ */ s("div", { className: "inline-flex items-center gap-1.5 font-bold text-[var(--foreground)]", children: [
                  /* @__PURE__ */ a(js, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                  "机外加密交接包元数据（在线端零私钥输入）"
                ] }),
                /* @__PURE__ */ s(
                  "a",
                  {
                    href: g.handover.packageMetadata.encryptedPackageDownloadUrl,
                    download: `${g.handover.packageMetadata.packageId}.tlpkg`,
                    className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: [
                      /* @__PURE__ */ a(Ho, { className: "w-3 h-3 shrink-0" }),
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
              /* @__PURE__ */ a("ul", { className: "list-disc pl-5 space-y-1.5 text-xs text-[var(--muted-foreground)] leading-relaxed", children: g.allowed.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
            ] }),
            /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] p-4", children: [
              /* @__PURE__ */ a("h3", { className: "text-sm font-bold text-[var(--destructive-fg)] mb-2.5", children: "明确禁止的红线" }),
              /* @__PURE__ */ a("ul", { className: "list-disc pl-5 space-y-1.5 text-xs text-[var(--destructive-fg)] leading-relaxed", children: g.forbidden.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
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
                    /* @__PURE__ */ a(Ln, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                    "电子名片与签名档"
                  ] }),
                  /* @__PURE__ */ s(
                    "button",
                    {
                      type: "button",
                      onClick: () => Br("visual"),
                      className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                      children: [
                        /* @__PURE__ */ a(Ln, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
                        "编辑电子名片"
                      ]
                    }
                  )
                ] }),
                /* @__PURE__ */ a("div", { className: "flex flex-wrap items-center gap-2", children: /* @__PURE__ */ s(
                  "span",
                  {
                    className: `rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${ld((Ii = g.torchlingBinding) == null ? void 0 : Ii.status).cls}`,
                    children: [
                      ld((Oi = g.torchlingBinding) == null ? void 0 : Oi.status).text,
                      ($i = g.torchlingBinding) != null && $i.tokenHint ? `（${g.torchlingBinding.tokenHint}）` : ""
                    ]
                  }
                ) }),
                /* @__PURE__ */ s("div", { className: "space-y-2 text-xs", children: [
                  /* @__PURE__ */ s("div", { className: "flex flex-wrap gap-x-4 gap-y-1 text-[var(--muted-foreground)]", children: [
                    /* @__PURE__ */ s("span", { children: [
                      "名片名称：",
                      /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: ((Mi = g.businessCard) == null ? void 0 : Mi.displayName) || g.name })
                    ] }),
                    /* @__PURE__ */ s("span", { children: [
                      "头衔：",
                      /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: ((Bi = g.businessCard) == null ? void 0 : Bi.roleTitle) || g.role })
                    ] }),
                    /* @__PURE__ */ s("span", { children: [
                      "写信/代拟自动附带签名档：",
                      /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: ((ji = g.businessCard) == null ? void 0 : ji.autoAppendSignature) ?? !0 ? "已开启" : "已关闭" })
                    ] })
                  ] }),
                  /* @__PURE__ */ a("pre", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3 font-sans text-xs text-[var(--muted-foreground)] whitespace-pre-wrap leading-relaxed", children: ((Di = g.businessCard) == null ? void 0 : Di.signatureText) || `--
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
                "aria-expanded": P,
                onClick: () => {
                  M((N) => {
                    const Re = !N;
                    return Re || he(), Re;
                  });
                },
                className: "flex w-full items-center justify-between gap-2 text-left",
                children: [
                  /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 min-w-0", children: [
                    /* @__PURE__ */ a(Os, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                    /* @__PURE__ */ a("span", { className: "text-sm font-bold text-[var(--foreground)]", children: "高级安全与核验设置" }),
                    /* @__PURE__ */ a("span", { className: "text-xs text-[var(--muted-foreground)]", children: "加密证书、身份编码与对外核验设置" })
                  ] }),
                  P ? /* @__PURE__ */ a(yi, { className: "w-4 h-4 text-[var(--muted-foreground)] shrink-0" }) : /* @__PURE__ */ a(xi, { className: "w-4 h-4 text-[var(--muted-foreground)] shrink-0" })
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
                        /* @__PURE__ */ a(Za, { className: "w-4 h-4 text-[var(--success)] shrink-0" }),
                        "标准 X.509 / SSL 加密证书与密钥握手"
                      ] }),
                      /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 shrink-0", children: [
                        g.certificate && /* @__PURE__ */ s(
                          "button",
                          {
                            type: "button",
                            onClick: ta,
                            className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                            children: [
                              /* @__PURE__ */ a(Ho, { className: "w-3 h-3 shrink-0" }),
                              "下载公钥证书 (.pem)"
                            ]
                          }
                        ),
                        r.role === "manager" && g.status === "active" && /* @__PURE__ */ s(
                          "button",
                          {
                            type: "button",
                            disabled: u || Z,
                            onClick: () => void Qn(),
                            className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: [
                              /* @__PURE__ */ a(Hn, { className: "w-3 h-3 shrink-0" }),
                              g.certificate ? "轮换证书" : "签发证书"
                            ]
                          }
                        ),
                        /* @__PURE__ */ s(
                          "button",
                          {
                            type: "button",
                            disabled: u || Z,
                            onClick: () => void ea(),
                            className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: [
                              /* @__PURE__ */ a(Os, { className: "w-3 h-3 shrink-0" }),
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
                            /* @__PURE__ */ a(tn, { className: "w-4 h-4 text-[var(--success)] shrink-0" }),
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
                    re && /* @__PURE__ */ a(
                      "div",
                      {
                        role: "alert",
                        className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-xs text-[var(--destructive-fg)]",
                        children: re
                      }
                    )
                  ]
                }
              ),
              r.role === "manager" && g.status === "active" && /* @__PURE__ */ s(
                "section",
                {
                  "aria-label": "MCP 接入凭据",
                  "data-testid": "bot-mcp-credential-panel",
                  className: "rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 space-y-2.5",
                  children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                      /* @__PURE__ */ s("div", { className: "inline-flex items-center gap-2 text-xs font-bold text-[var(--foreground)]", children: [
                        /* @__PURE__ */ a(js, { className: "w-4 h-4 text-[var(--primary)] shrink-0" }),
                        "MCP 接入凭据（签发 / 轮换）"
                      ] }),
                      /* @__PURE__ */ s(
                        "button",
                        {
                          type: "button",
                          "data-testid": "issue-mcp-credential-btn",
                          disabled: u || _e,
                          onClick: () => void Ut(),
                          className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] disabled:opacity-50 whitespace-nowrap shrink-0",
                          children: [
                            /* @__PURE__ */ a(Hn, { className: "w-3 h-3 shrink-0" }),
                            ((Li = g.mcpGatewayCredential) == null ? void 0 : Li.status) === "active" ? "轮换 MCP 凭据" : "签发 MCP 凭据"
                          ]
                        }
                      )
                    ] }),
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 text-[11px] text-[var(--muted-foreground)]", children: [
                      ((zi = g.mcpGatewayCredential) == null ? void 0 : zi.status) === "active" ? /* @__PURE__ */ s("span", { className: "rounded-full border border-[var(--success-border)] bg-[var(--success-bg)] px-2.5 py-0.5 font-semibold text-[var(--success-fg)]", children: [
                        "当前有效：",
                        g.mcpGatewayCredential.tokenHint
                      ] }) : /* @__PURE__ */ a("span", { className: "rounded-full border border-[var(--border)] bg-[var(--muted)] px-2.5 py-0.5 text-[var(--muted-foreground)]", children: "尚未签发 Per-Bot MCP 凭据" }),
                      /* @__PURE__ */ s("span", { children: [
                        "仅绑定本 Bot（",
                        g.mailbox,
                        "），服务端只存 SHA-256 摘要，停用或轮换即刻失效。"
                      ] })
                    ] }),
                    te && te.botId === g.id && /* @__PURE__ */ s(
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
                                  onClick: () => void ir(),
                                  className: "inline-flex items-center gap-1 rounded-[8px] border border-[var(--input)] bg-[var(--card)] px-2 py-1 text-[11px] font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap",
                                  children: Fe ? /* @__PURE__ */ s(Yt, { children: [
                                    /* @__PURE__ */ a(Ta, { className: "w-3 h-3 text-[var(--success)] shrink-0" }),
                                    "已复制"
                                  ] }) : /* @__PURE__ */ s(Yt, { children: [
                                    /* @__PURE__ */ a(Is, { className: "w-3 h-3 shrink-0" }),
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
                                  children: /* @__PURE__ */ a(At, { className: "w-3 h-3" })
                                }
                              )
                            ] })
                          ] }),
                          /* @__PURE__ */ a("div", { className: "rounded-[8px] border border-[var(--border)] bg-[var(--card)] px-2.5 py-2 font-mono text-[11px] text-[var(--foreground)] break-all select-all", children: te.gatewayToken }),
                          /* @__PURE__ */ a("p", { className: "text-[11px] opacity-90", children: te.note })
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
                        ((Fi = g.nationalAicSlots) == null ? void 0 : Fi.bindingState) === "official_bound" ? "已正式绑定" : "待官方 ARSP 申领"
                      ] }),
                      /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--card)] border border-[var(--border)] px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]", children: g.nationalAicSlot.status === "bound" ? `已绑定：${g.nationalAicSlot.code}` : "未接入（预留正式颁发槽位）" })
                    ] }),
                    /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)]", children: g.nationalAicSlot.note }),
                    xc ? /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-[var(--muted-foreground)]", children: "该 Bot 已停用或处于停用核对中，已冻结并禁止绑定正式身份编码。" }) : /* @__PURE__ */ s("div", { className: "space-y-2", children: [
                      /* @__PURE__ */ a(
                        "input",
                        {
                          type: "text",
                          "aria-label": "正式国家身份码",
                          value: Se,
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
                            value: de,
                            onChange: (N) => Le(N.target.value),
                            placeholder: "正式颁发机构（ARSP / CA）名称",
                            className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        ),
                        /* @__PURE__ */ a(
                          "input",
                          {
                            type: "text",
                            "aria-label": "ARSP 颁发凭证编号",
                            value: Ne,
                            onChange: (N) => $e(N.target.value),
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
                          onClick: () => void vc(),
                          className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                          children: "校验凭证并绑定"
                        }
                      )
                    ] }),
                    Ee && /* @__PURE__ */ s(
                      "div",
                      {
                        role: "alert",
                        className: "flex items-start gap-1.5 rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-xs text-[var(--destructive-fg)]",
                        children: [
                          /* @__PURE__ */ a(Bl, { className: "w-4 h-4 shrink-0 text-[var(--destructive)]" }),
                          /* @__PURE__ */ a("span", { children: Ee })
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
                    onClick: () => Br("e2_preview"),
                    className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                    children: "预览对外页"
                  }
                )
              ] })
            ] })
          ] }),
          /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)]", children: [
            /* @__PURE__ */ a("h3", { className: "text-sm font-bold text-[var(--foreground)] mb-2", children: "变更与交接记录" }),
            /* @__PURE__ */ a("ul", { className: "space-y-1.5 text-xs text-[var(--muted-foreground)]", children: g.changes.map((N) => /* @__PURE__ */ s("li", { children: [
              "• ",
              N.replace(/\bL2a\s*/g, "")
            ] }, N)) }),
            /* @__PURE__ */ a("p", { className: "mt-3 text-[11.5px] text-[var(--faint-foreground)] leading-relaxed", children: "安全与保码说明：跨企业法人迁移强制启用新身份，绝不带走原企业权限、客户资料与历史记忆；底层模型升级不单方承诺外部 AIC 保码，换模型保码以目标 ARSP 书面规则为准；停用时仅影响所选对象，岗位邮箱仍可人工正常收发。" })
          ] })
        ] }) : /* @__PURE__ */ a("div", { className: "py-16 text-center text-sm text-[var(--faint-foreground)]", children: "请选择一个 Bot 查看身份详情" })
      ] })
    ] }),
    /* @__PURE__ */ a(Kt, { open: pt, onOpenChange: Et, children: /* @__PURE__ */ a(Jt, { children: /* @__PURE__ */ s(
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
                      /* @__PURE__ */ a(jt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭添加 Bot 弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(At, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    /* @__PURE__ */ s("div", { className: "flex-1 min-h-0 overflow-y-auto p-5 space-y-3 text-xs", children: [
                      /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3.5 py-2.5 text-[var(--info-fg)]", children: [
                        "新申请的 Bot 初始状态为",
                        /* @__PURE__ */ a("strong", { children: "待批准" }),
                        "，管理员批准并自动开通独立邮箱前不可代发任何邮件；每个 Bot 分配唯一且永不复用的独立邮箱前缀。"
                      ] }),
                      at && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3.5 py-2.5 text-[var(--destructive-fg)]",
                          children: at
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
                              value: Ce,
                              onChange: (N) => kt(N.target.value),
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
                              value: Nt,
                              onChange: (N) => Tt(N.target.value),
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
                              value: ct,
                              onChange: (N) => Ct(N.target.value),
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
                            ct.trim().toLowerCase() || "<prefix>",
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
                              value: Pe,
                              onChange: (N) => gr(N.target.value),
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
                              value: x,
                              onChange: (N) => pe(N.target.value),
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
                            value: ve,
                            onChange: (N) => ne(N.target.value),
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
                      /* @__PURE__ */ a(jt, { asChild: !0, children: /* @__PURE__ */ a(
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
                          onClick: () => void Rn(),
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
        open: !!nt,
        onOpenChange: (N) => {
          N || _t(null);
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
                            /* @__PURE__ */ a(tn, { className: "w-4 h-4 text-[var(--success)] shrink-0" }),
                            "审批通过 · 独立邮箱已自动开通"
                          ] }),
                          /* @__PURE__ */ a(jt, { asChild: !0, children: /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              "aria-label": "关闭签发回执弹窗",
                              className: "rounded-lg p-1 text-[var(--success-fg)] hover:opacity-80 whitespace-nowrap shrink-0",
                              children: /* @__PURE__ */ a(At, { className: "w-4 h-4 shrink-0" })
                            }
                          ) })
                        ] }),
                        nt && /* @__PURE__ */ s("div", { className: "p-5 space-y-3.5 text-xs", children: [
                          /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] p-3.5 space-y-1.5", children: [
                            /* @__PURE__ */ s("div", { children: [
                              /* @__PURE__ */ a("strong", { children: "① 已自动开通独立邮箱：" }),
                              /* @__PURE__ */ a("span", { className: "font-mono text-[var(--foreground)]", children: nt.provisionedMailbox })
                            ] }),
                            /* @__PURE__ */ s("div", { className: "text-[var(--muted-foreground)]", children: [
                              "邮局账户编号：",
                              /* @__PURE__ */ a("span", { className: "font-mono", children: nt.provisionedAccountId })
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
                                  children: nt.oneTimeBindingToken
                                }
                              ),
                              /* @__PURE__ */ s(
                                "button",
                                {
                                  type: "button",
                                  onClick: () => void pc(),
                                  className: "inline-flex items-center gap-1 rounded-[10px] bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                                  children: [
                                    qr ? /* @__PURE__ */ a(Ta, { className: "w-3.5 h-3.5 shrink-0" }) : /* @__PURE__ */ a(Is, { className: "w-3.5 h-3.5 shrink-0" }),
                                    qr ? "已复制" : "一键复制"
                                  ]
                                }
                              )
                            ] }),
                            /* @__PURE__ */ a("p", { className: "text-[11px] text-[var(--warning-fg)] leading-relaxed", children: nt.bindingTokenNote }),
                            /* @__PURE__ */ s("div", { className: "text-[11px] text-[var(--warning-fg)] opacity-90", children: [
                              "有效期至：",
                              nt.bindingTokenExpiresAt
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
                      /* @__PURE__ */ a(jt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭企业名片弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(At, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    p && D === "visual" && /* @__PURE__ */ a(
                      Jo,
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
                        onSaveCanvas: un,
                        onClose: () => R(!1)
                      }
                    ),
                    p && D === "basic" && /* @__PURE__ */ s("div", { className: "p-5 overflow-y-auto min-h-0 space-y-3 text-xs max-w-2xl", children: [
                      r.role !== "manager" && /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] px-3 py-2 text-[var(--muted-foreground)]", children: "当前账号仅可查看企业基础信息；如需修改请由企业管理员操作。" }),
                      Pt && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
                          children: Pt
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
                              value: le,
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
                              value: L,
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
                            onChange: (N) => Ye(N.target.value),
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
                              value: it,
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
                              value: O,
                              onChange: (N) => U(N.target.value),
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
                            onChange: (N) => ie(N.target.value),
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
                            value: Xe,
                            onChange: (N) => ke(N.target.value),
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
                            onChange: (N) => Ke(N.target.value),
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
                            onClick: () => void or(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: "保存企业名片"
                          }
                        )
                      ] })
                    ] }),
                    D === "public_preview" && /* @__PURE__ */ a("div", { className: "p-5 overflow-y-auto min-h-0 space-y-4 text-xs max-w-2xl", children: ot ? /* @__PURE__ */ s(Yt, { children: [
                      /* @__PURE__ */ s("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--dialog)] px-3.5 py-2.5 text-[var(--muted-foreground)]", children: [
                        /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: "诚实声明：" }),
                        ot.selfAssertedDisclaimer
                      ] }),
                      /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--background)] p-4 space-y-2", children: [
                        /* @__PURE__ */ a("div", { className: "text-base font-bold text-[var(--foreground)]", children: ot.orgName }),
                        /* @__PURE__ */ s("div", { className: "text-[var(--muted-foreground)]", children: [
                          "法人主体：",
                          ot.legalEntityName
                        ] }),
                        /* @__PURE__ */ a("p", { className: "text-[var(--muted-foreground)] leading-relaxed", children: ot.publicStatement }),
                        /* @__PURE__ */ s("div", { className: "grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[var(--muted-foreground)]", children: [
                          /* @__PURE__ */ s("div", { children: [
                            "官网：",
                            ot.officialWebsite
                          ] }),
                          /* @__PURE__ */ s("div", { children: [
                            "独立核验电话：",
                            /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: ot.independentVerifyPhone })
                          ] }),
                          /* @__PURE__ */ s("div", { className: "sm:col-span-2 text-[11px] text-[var(--faint-foreground)]", children: [
                            "电话来源：",
                            ot.verifyPhoneSource
                          ] })
                        ] }),
                        /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--dialog)] border border-[var(--border)] px-3 py-2 text-[var(--muted-foreground)]", children: [
                          "默认权限边界：",
                          ot.defaultBotBoundaryNote
                        ] })
                      ] }),
                      /* @__PURE__ */ s("div", { className: "space-y-2", children: [
                        /* @__PURE__ */ s("div", { className: "font-bold text-[var(--foreground)]", children: [
                          "已登记 Bot 公开目录（",
                          ot.bots.length,
                          " 个）"
                        ] }),
                        /* @__PURE__ */ a("div", { className: "divide-y divide-[var(--border)] rounded-[14px] border border-[var(--border)] overflow-hidden", children: ot.bots.map((N) => {
                          const Re = la(N.status);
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
    /* @__PURE__ */ a(Kt, { open: ht, onOpenChange: ft, children: /* @__PURE__ */ a(Jt, { children: /* @__PURE__ */ s(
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
                        g == null ? void 0 : g.name
                      ] }),
                      /* @__PURE__ */ a(jt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭停用弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(At, { className: "w-4 h-4 shrink-0" })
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
                            value: St,
                            onChange: (N) => {
                              const Re = N.target.value;
                              I(Re), Re === "human" && G(
                                `${xn(r.name, r.userId)}（人工值班接管）`
                              ), Re === "new_bot" && G("采购助手 Bot-2（独立新身份）");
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
                            value: F,
                            onChange: (N) => G(N.target.value),
                            className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ s("div", { className: "flex justify-end gap-2 pt-2", children: [
                        /* @__PURE__ */ a(jt, { asChild: !0, children: /* @__PURE__ */ a(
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
                            onClick: () => void bc(),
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
    /* @__PURE__ */ a(Kt, { open: K, onOpenChange: xe, children: /* @__PURE__ */ a(Jt, { children: /* @__PURE__ */ s(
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
                            ].map((N) => /* @__PURE__ */ a(
                              "button",
                              {
                                type: "button",
                                role: "tab",
                                "aria-selected": B === N.id,
                                onClick: () => ce(N.id),
                                className: `rounded-[8px] px-3 py-1 font-semibold whitespace-nowrap shrink-0 ${B === N.id ? "bg-[var(--primary)] text-[var(--primary-foreground)]" : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"}`,
                                children: N.label
                              },
                              N.id
                            ))
                          }
                        )
                      ] }),
                      /* @__PURE__ */ a(jt, { asChild: !0, children: /* @__PURE__ */ a(
                        "button",
                        {
                          type: "button",
                          "aria-label": "关闭 Bot 电子名片弹窗",
                          className: "rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                          children: /* @__PURE__ */ a(At, { className: "w-4 h-4 shrink-0" })
                        }
                      ) })
                    ] }),
                    g && B === "visual" && /* @__PURE__ */ a(
                      Jo,
                      {
                        active: K && B === "visual",
                        targetType: "bot",
                        initialCanvas: (Ui = g.businessCard) == null ? void 0 : Ui.cardDesign,
                        seedInfo: {
                          orgName: g.org || (p == null ? void 0 : p.orgName) || "TorchLink",
                          displayName: ((Vi = g.businessCard) == null ? void 0 : Vi.displayName) || g.name,
                          roleTitle: ((Hi = g.businessCard) == null ? void 0 : Hi.roleTitle) || g.role,
                          mailbox: g.mailbox || `rfq-01@${(p == null ? void 0 : p.botSubdomain) || "torchling.com"}`,
                          verifyPhone: ((Wi = g.businessCard) == null ? void 0 : Wi.verifyPhone) || (p == null ? void 0 : p.independentVerifyPhone) || "021-5500-9000",
                          website: p == null ? void 0 : p.officialWebsite,
                          boundarySummary: ((qi = g.businessCard) == null ? void 0 : qi.boundarySummary) || (p == null ? void 0 : p.defaultBotBoundaryNote)
                        },
                        onSaveCanvas: fn,
                        onClose: () => xe(!1)
                      }
                    ),
                    g && B === "signature" && /* @__PURE__ */ s("div", { className: "p-5 overflow-y-auto min-h-0 space-y-3 text-xs max-w-2xl", children: [
                      $r && /* @__PURE__ */ a(
                        "div",
                        {
                          role: "alert",
                          className: "rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3 py-2 text-[var(--destructive-fg)]",
                          children: $r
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
                              value: Ir,
                              onChange: (N) => Or(N.target.value),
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
                              value: Zr,
                              onChange: (N) => Gt(N.target.value),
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
                              value: y,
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
                              value: be,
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
                            value: Ve,
                            onChange: (N) => It(N.target.value),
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
                            onChange: (N) => Gr(N.target.checked),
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
                            onClick: () => void hc(),
                            className: "rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0",
                            children: "保存电子名片"
                          }
                        )
                      ] })
                    ] }),
                    g && B === "e2_preview" && /* @__PURE__ */ s("div", { className: "p-5 overflow-y-auto min-h-0 space-y-3 text-xs max-w-2xl", children: [
                      !1,
                      Be ? /* @__PURE__ */ s(Yt, { children: [
                        /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--dialog)] border border-[var(--border)] px-3 py-2 text-[var(--muted-foreground)]", children: [
                          /* @__PURE__ */ a("strong", { className: "text-[var(--foreground)]", children: "声明性质：" }),
                          "企业自述（由",
                          " ",
                          Be.publisherDomain,
                          " ",
                          "域名发布，未经第三方机构核验，不展示绿色权威认证勾）"
                        ] }),
                        /* @__PURE__ */ s(
                          "div",
                          {
                            "data-testid": "e2-status-card",
                            "data-tone": Be.statusTone,
                            className: `rounded-[14px] border p-4 space-y-1.5 ${Be.statusTone === "revoked" ? "border-[var(--destructive-border)] bg-[var(--destructive-bg)] text-[var(--destructive-fg)]" : Be.statusTone === "unreachable" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]"}`,
                            children: [
                              /* @__PURE__ */ s("div", { className: "text-sm font-bold", children: [
                                Be.botName,
                                " · ",
                                Be.statusBanner
                              ] }),
                              /* @__PURE__ */ s("div", { children: [
                                "所属企业：",
                                Be.org,
                                " ｜ 岗位邮箱：",
                                Be.mailbox
                              ] }),
                              /* @__PURE__ */ a("p", { className: "opacity-90 leading-relaxed", children: Be.scopeSummary }),
                              Be.successorNote && /* @__PURE__ */ a("div", { className: "mt-2 rounded-[10px] bg-[var(--card)] border border-[var(--border)] px-3 py-1.5 text-[var(--foreground)]", children: Be.successorNote })
                            ]
                          }
                        ),
                        /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--background)] p-3 space-y-1", children: [
                          /* @__PURE__ */ a("div", { className: "font-bold text-[var(--foreground)]", children: "已知撤销历史" }),
                          /* @__PURE__ */ a("ul", { className: "list-disc pl-4 space-y-1 text-[var(--muted-foreground)]", children: Be.knownRevocationHistory.map((N) => /* @__PURE__ */ a("li", { children: N }, N)) })
                        ] }),
                        /* @__PURE__ */ a("div", { className: "text-[var(--muted-foreground)]", children: Be.independentVerifyGuidance })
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
const ag = 350, og = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]{2,}$/;
function uc(t) {
  const e = t.trim();
  return !e || e.length > 254 || e.includes("..") ? !1 : og.test(e);
}
function fc(t) {
  return t.split(/[,;，；\s]+/).map((e) => e.trim()).filter(Boolean);
}
function go(t) {
  return fc(t).filter(uc);
}
function ig(t) {
  if (!t || typeof t != "object") return !1;
  const e = t;
  return e.name === "AbortError" || e.code === "ABORT_ERR";
}
function sg({
  open: t,
  preset: e,
  onOpenChange: r,
  onSentOrSaved: n,
  theme: o,
  hostTokensInherited: i,
  portalContainer: d
}) {
  var ht, ft, St;
  const {
    adapter: l,
    session: f,
    controlPlaneHealth: u,
    resolvedTheme: h,
    hostTokensInherited: b
  } = Sn(), m = o ?? h ?? (typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"), C = i ?? b ?? !1, p = d ?? void 0, v = u.status === "offline", [S, E] = k([]), [P, M] = k([]), [j, _] = k(""), [T, R] = k(!1), [D, W] = k(!1), [K, xe] = k(""), [B, ce] = k("human"), [q, V] = k(""), [re, ue] = k(""), [Z, fe] = k(""), [te, Ze] = k(""), [_e, Oe] = k(""), [Fe, Je] = k(""), [$, ae] = k([]), [Se, Ge] = k(!1), [de, Le] = k(null), [Ne, $e] = k(!1), [Ee, ye] = k({}), [le, A] = k(!1), [L, we] = k(""), [We, Ye] = k(!1), [it, xt] = k(!1), [O, U] = k(!1), [oe, ie] = k(""), [Xe, ke] = k(!1), [Qe, Ke] = k(!1), [Pt, Rt] = k(null), [ot, et] = k(
    null
  ), pt = $t({
    subject: "",
    body: "",
    attKey: "",
    senderKey: "human",
    sigText: ""
  }), Et = $t(!1), Ce = $t(""), kt = $t(!1), Nt = $t(0), Tt = $t(null), ct = $t(null), Ct = (I = !0) => {
    Tt.current !== null && (clearTimeout(Tt.current), Tt.current = null), ct.current && (ct.current.abort(), ct.current = null), I && (Nt.current += 1);
  };
  rt(() => {
    if (!t) return;
    let I = !0;
    return Promise.all([
      l.listBots().catch(() => []),
      l.listMailTemplates().catch(() => [])
    ]).then(([F, G]) => {
      if (!I) return;
      E(F), M(G);
      const X = F.find((he) => he.status === "active");
      e != null && e.botId ? V(e.botId) : X && V(X.id);
    }), () => {
      I = !1;
    };
  }, [t, l, e == null ? void 0 : e.botId]);
  const Pe = je(
    () => S.find((I) => I.id === q),
    [S, q]
  ), gr = je(
    () => xn(f.name, f.userId),
    [f.name, f.userId]
  ), x = je(
    () => B === "bot" || S.some((I) => I.status === "active" || I.status === "pending_approval"),
    [S, B]
  ), pe = B === "bot" ? (Pe == null ? void 0 : Pe.mailbox) || "尚未选择代发 Bot" : f.mailboxAddress;
  rt(() => {
    var I, F;
    if (B !== "bot") {
      W(!1);
      return;
    }
    W(!!((I = Pe == null ? void 0 : Pe.businessCard) != null && I.autoAppendSignature && ((F = Pe == null ? void 0 : Pe.businessCard) != null && F.signatureText)));
  }, [B, Pe == null ? void 0 : Pe.id, (ht = Pe == null ? void 0 : Pe.businessCard) == null ? void 0 : ht.autoAppendSignature, (ft = Pe == null ? void 0 : Pe.businessCard) == null ? void 0 : ft.signatureText]), rt(() => {
    var fn, Qn;
    if (!t) {
      Et.current = !1, Ct(!0), kt.current = !1, $e(!1);
      return;
    }
    Ct(!0), kt.current = !1, $e(!1);
    const I = !e || e.mode === "new" && !e.draftId, F = (e == null ? void 0 : e.to) ?? "", G = (e == null ? void 0 : e.subject) ?? "", X = (e == null ? void 0 : e.body) ?? "", he = e != null && e.attachments ? e.attachments.map((Ut) => ({ ...Ut })) : [], g = I ? "human" : (e == null ? void 0 : e.senderMode) || "human", Ue = ((fn = e == null ? void 0 : e.draftId) == null ? void 0 : fn.trim()) || `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    Ce.current = Ue, xe(Ue), ce(g), ue(F), fe((e == null ? void 0 : e.cc) ?? ""), Ze(G), Oe(X), _(""), R(!1), Je((e == null ? void 0 : e.quotedText) ?? ""), ae(he), Ge(!!(e != null && e.botOriginated)), Le(null);
    const st = e != null && e.perVendorOverrides ? structuredClone(e.perVendorOverrides) : {}, dt = {};
    for (const [Ut, ir] of Object.entries(st)) {
      const ea = !!ir.subjectCustomized, ta = !!(ir.bodyCustomized ?? (ir.customized && !ir.subjectCustomized && !ir.attachmentsCustomized)), Rn = !!ir.attachmentsCustomized;
      dt[Ut] = {
        ...ir,
        subjectCustomized: ea,
        bodyCustomized: ta,
        attachmentsCustomized: Rn,
        customized: ea || ta || Rn,
        // 未独立定制附件的收件人始终与草稿当前共用附件保持同步
        attachments: Rn ? ir.attachments.map((In) => ({ ...In })) : he.map((In) => ({ ...In }))
      };
    }
    const Mr = go(F), Br = (e == null ? void 0 : e.perVendorOverrides) !== void 0 && Mr.length >= 2 && Mr.some((Ut) => !dt[Ut]);
    ye(dt), A(Br), we(Mr[0] || ""), Ye(!1), xt(!1), U(!1), ke(!1), Ke(!1), Rt(null), et(
      Br ? {
        tone: "warn",
        text: "草稿分家数据恢复不完整，已禁止直接发送，请逐封核对并重新确认后再发。"
      } : null
    ), ie(`idem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const or = e != null && e.botId ? S.find((Ut) => Ut.id === e.botId) : void 0, un = g === "bot" && ((Qn = or == null ? void 0 : or.businessCard) != null && Qn.autoAppendSignature) ? or.businessCard.signatureText.trim() : "";
    pt.current = {
      subject: G,
      body: X,
      attKey: he.map((Ut) => `${Ut.id}:${Ut.sha256}`).join(","),
      senderKey: g === "bot" ? `bot:${(e == null ? void 0 : e.botId) || ""}` : "human",
      sigText: un
    }, Et.current = !0;
  }, [t, e, l]);
  const ve = je(() => fc(re), [re]), ne = je(
    () => ve.filter(uc),
    [ve]
  ), at = je(
    () => $.map((I) => `${I.id}:${I.sha256}`).join(","),
    [$]
  ), Me = je(() => {
    var I, F;
    return B !== "bot" || !D ? "" : ((F = (I = Pe == null ? void 0 : Pe.businessCard) == null ? void 0 : I.signatureText) == null ? void 0 : F.trim()) || "";
  }, [B, D, Pe]), nt = B === "bot" ? `bot:${q}` : "human";
  rt(() => {
    if (!t || !Et.current) return;
    const I = pt.current, F = I.subject !== te, G = I.body !== _e, X = I.attKey !== at, he = I.senderKey !== nt || I.sigText !== Me;
    !F && !G && !X && !he || (pt.current = {
      subject: te,
      body: _e,
      attKey: at,
      senderKey: nt,
      sigText: Me
    }, ye((g) => {
      if (Object.keys(g).length === 0) return g;
      const Ue = {};
      for (const [st, dt] of Object.entries(g)) {
        const Mr = F && !dt.subjectCustomized, Br = G && !dt.bodyCustomized, or = X && !dt.attachmentsCustomized;
        if (!Mr && !Br && !or && !he) {
          Ue[st] = dt;
          continue;
        }
        const un = dt.humanConfirmed;
        Ue[st] = {
          ...dt,
          subject: Mr ? te : dt.subject,
          body: Br ? _e : dt.body,
          attachments: or ? $.map((fn) => ({ ...fn })) : dt.attachments,
          humanConfirmed: !1,
          // 共用附件变更或发件身份/Bot/签名档变更时，曾已确认或已定制项必须恢复为待重新核查
          needsRecheck: dt.needsRecheck || or && (un || dt.bodyCustomized || dt.subjectCustomized) || he && (un || dt.bodyCustomized || dt.subjectCustomized)
        };
      }
      return Ue;
    }));
  }, [
    t,
    te,
    _e,
    at,
    $,
    nt,
    Me
  ]);
  const _t = (I, F = !0) => {
    let G = I;
    return Me && !G.includes(Me) && (G = G.trim() ? `${G.trimEnd()}

${Me}` : Me), F && Fe && (G = `${G}

--- 原邮件引文 ---
${Fe}`), G;
  }, qr = (I) => {
    var G;
    if (_(I), !I) return;
    const F = P.find((X) => X.id === I);
    F && (Ze(F.subjectTemplate), Oe(F.bodyTemplate), Ke(!0), B === "bot" && ((G = Pe == null ? void 0 : Pe.businessCard) != null && G.signatureText) && W(F.appendBotSignature), ye((X) => {
      if (Object.keys(X).length === 0) return X;
      const he = {};
      for (const [g, Ue] of Object.entries(X)) {
        const st = Ue.humanConfirmed || Ue.subjectCustomized || Ue.bodyCustomized;
        he[g] = {
          ...Ue,
          subject: Ue.subjectCustomized ? Ue.subject : F.subjectTemplate,
          body: Ue.bodyCustomized ? Ue.body : F.bodyTemplate,
          humanConfirmed: !1,
          needsRecheck: Ue.needsRecheck || st
        };
      }
      return he;
    }));
  }, Zt = (I) => {
    const F = {};
    for (const [G, X] of Object.entries(I)) {
      const he = {};
      X.subjectCustomized && (he.subject = X.subject), X.bodyCustomized && (he.body = _t(X.body, !1)), X.attachmentsCustomized && (he.attachments = X.attachments), Object.keys(he).length > 0 && (F[G] = he);
    }
    return F;
  }, Ir = je(
    () => JSON.stringify(
      Object.entries(Ee).map(([I, F]) => [
        I,
        F.subjectCustomized,
        F.bodyCustomized,
        F.attachmentsCustomized,
        F.subject,
        F.body,
        F.attachments.map((G) => `${G.id}:${G.sha256}`),
        F.needsRecheck
      ])
    ),
    [Ee]
  ), Or = (I) => {
    kt.current = !1, $e(!1), Le(I), I.isCrossVendorRfq && (ye((F) => {
      const G = {};
      for (const X of I.isolatedPreviews) {
        const he = F[X.recipientEmail];
        he ? G[X.recipientEmail] = {
          ...he,
          subject: he.subjectCustomized ? he.subject : te,
          body: he.bodyCustomized ? he.body : _e,
          attachments: he.attachmentsCustomized ? he.attachments : X.attachments.map((g) => ({ ...g })),
          systemChecked: X.systemChecked
        } : G[X.recipientEmail] = {
          subject: te,
          body: _e,
          attachments: X.attachments.map((g) => ({ ...g })),
          customized: !1,
          subjectCustomized: !1,
          bodyCustomized: !1,
          attachmentsCustomized: !1,
          systemChecked: X.systemChecked,
          humanConfirmed: !1,
          needsRecheck: !1
        };
      }
      return G;
    }), we(
      (F) => {
        var G;
        return I.isolatedPreviews.some((X) => X.recipientEmail === F) ? F : ((G = I.isolatedPreviews[0]) == null ? void 0 : G.recipientEmail) || "";
      }
    ));
  }, Zr = B === "bot" ? q : "";
  rt(() => {
    if (!t) {
      Ct(!0);
      return;
    }
    if (Ct(!0), ne.length === 0) {
      kt.current = !1, $e(!1), Le(null);
      return;
    }
    kt.current = !0, $e(!0);
    const I = Zt(Ee), F = {
      draftId: K,
      threadId: e == null ? void 0 : e.threadId,
      senderMode: B,
      botId: B === "bot" ? q : void 0,
      recipients: ne,
      cc: Z ? go(Z) : [],
      subject: te,
      body: _t(_e, !0),
      quotedText: Fe,
      attachments: $,
      perVendorOverrides: Object.keys(I).length ? I : void 0
    };
    return Tt.current = setTimeout(() => {
      Tt.current = null;
      const G = ++Nt.current, X = new AbortController();
      ct.current = X, l.preSendCheck(F, { signal: X.signal }).then((he) => {
        G !== Nt.current || X.signal.aborted || (ct.current === X && (ct.current = null), Or(he));
      }).catch((he) => {
        G !== Nt.current || X.signal.aborted || ig(he) || (ct.current === X && (ct.current = null), et({
          tone: "error",
          text: Ot(he, "发前核查失败，请稍后重试")
        }));
      });
    }, ag), () => {
      Ct(!0);
    };
  }, [
    t,
    l,
    K,
    e == null ? void 0 : e.threadId,
    B,
    Zr,
    re,
    ne.join(","),
    Z,
    te,
    _e,
    Me,
    Fe,
    at,
    Ir
  ]);
  const Gt = je(
    () => P.find((I) => I.id === j) ?? null,
    [P, j]
  ), y = je(() => {
    if (!(Gt != null && Gt.visualDesign)) return null;
    try {
      return xd(Gt.visualDesign);
    } catch {
      return null;
    }
  }, [Gt]), Y = () => {
    var F, G;
    const I = K.trim() || Ce.current || ((F = e == null ? void 0 : e.draftId) == null ? void 0 : F.trim()) || `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    return Ce.current || (Ce.current = I), {
      id: I,
      mode: (e == null ? void 0 : e.mode) || "new",
      threadId: (G = e == null ? void 0 : e.threadId) != null && G.trim() ? e.threadId.trim() : void 0,
      senderMode: B,
      // Bug-3 fix: NEVER pass empty string botId (triggers PG FK violation on compose_drafts.bot_id)
      botId: B === "bot" && q.trim() ? q.trim() : void 0,
      to: re ?? "",
      cc: Z.trim() ? Z.trim() : void 0,
      subject: te ?? "",
      body: _e ?? "",
      quotedText: Fe.trim() ? Fe : void 0,
      attachments: $,
      botOriginated: Se,
      approvedByHuman: !1,
      // P0-1：完整持久化每封独立正文、独立附件与审核状态
      perVendorOverrides: Object.keys(Ee).length > 0 ? Ee : void 0
    };
  }, be = !!(re.trim() || te.trim() || _e.trim() || $.length > 0);
  rt(() => {
    if (!t || !Qe || !be || v) return;
    let I = !1;
    const F = setTimeout(() => {
      const G = Y();
      l.saveDraft(G).then((X) => {
        I || (X != null && X.id && X.id !== Ce.current && (Ce.current = X.id, xe(X.id)), Rt("已自动保存草稿"), Ke(!1), n({ savedDraftId: (X == null ? void 0 : X.id) || G.id }));
      }).catch((X) => {
        if (I) return;
        const he = Ot(X, "草稿保存失败");
        Rt(`自动保存失败（${he}），请点击“存草稿”重试`), et({
          tone: "error",
          text: `自动保存草稿失败：${he}`
        });
      });
    }, 600);
    return () => {
      I = !0, clearTimeout(F);
    };
  }, [
    t,
    Qe,
    be,
    v,
    K,
    B,
    q,
    re,
    Z,
    te,
    _e,
    at,
    Ir
  ]);
  const ze = (I, F, G) => {
    Ke(!0), ye((X) => {
      const he = X[I] || {
        subject: te,
        body: _e,
        attachments: $.map((st) => ({ ...st })),
        customized: !1,
        subjectCustomized: !1,
        bodyCustomized: !1,
        attachmentsCustomized: !1,
        systemChecked: !0,
        humanConfirmed: !1,
        needsRecheck: !1
      }, g = F === "subject" ? !0 : he.subjectCustomized, Ue = F === "body" ? !0 : he.bodyCustomized;
      return {
        ...X,
        [I]: {
          ...he,
          [F]: G,
          subjectCustomized: g,
          bodyCustomized: Ue,
          customized: g || Ue || he.attachmentsCustomized,
          // 改一封仅要求该封重审，且重置本人确认（不影响其他已确认封，也不固化未改过的附件）
          needsRecheck: !0,
          humanConfirmed: !1
        }
      };
    });
  }, Ve = async (I) => {
    const F = Ee[I];
    if (!F) return;
    const G = F.subjectCustomized ? F.subject : te, X = F.bodyCustomized ? F.body : _e, he = F.attachmentsCustomized ? F.attachments : $;
    try {
      const g = await l.preSendCheck({
        draftId: K,
        senderMode: B,
        botId: B === "bot" ? q : void 0,
        recipients: [I],
        subject: G,
        body: _t(X, !1),
        attachments: he
      });
      Ke(!0), ye((Ue) => ({
        ...Ue,
        [I]: {
          ...Ue[I],
          subject: G,
          body: X,
          attachments: he.map((st) => ({ ...st })),
          needsRecheck: !1,
          systemChecked: g.canSendImmediately,
          humanConfirmed: g.canSendImmediately
        }
      })), g.highRiskDualApproval && Le(
        (Ue) => Ue ? {
          ...Ue,
          canSendImmediately: !1,
          blockedReason: g.blockedReason,
          highRiskDualApproval: g.highRiskDualApproval
        } : g
      );
    } catch (g) {
      et({
        tone: "error",
        text: `重新核查失败：${Ot(g, "请稍后重试")}`
      });
    }
  }, It = (I) => {
    Ke(!0), A(!1), ye((F) => {
      const G = F[I];
      return !G || G.needsRecheck || !G.systemChecked ? F : {
        ...F,
        [I]: {
          ...G,
          humanConfirmed: !0
        }
      };
    });
  }, nr = !!(de != null && de.isCrossVendorRfq && de.isolatedPreviews.length >= 2), Gr = nr && Object.values(Ee).some((I) => I.needsRecheck), $r = !nr || de.isolatedPreviews.length > 0 && de.isolatedPreviews.every((I) => {
    const F = Ee[I.recipientEmail];
    return !!(F && F.systemChecked && !F.needsRecheck && F.humanConfirmed);
  }), ar = async () => {
    try {
      const I = await l.saveDraft(Y());
      return Ke(!1), Rt("草稿已保存"), et({ tone: "info", text: "草稿已保存（含分家独立内容与审核状态），可在草稿箱继续编辑。" }), n({ savedDraftId: I.id, message: "草稿已保存" }), !0;
    } catch (I) {
      const F = Ot(I, "保存草稿失败，已保留窗口防丢稿");
      return et({
        tone: "error",
        text: `保存草稿失败：${F}`
      }), !1;
    }
  }, Xr = async (I) => {
    if (I) {
      r(!0);
      return;
    }
    Qe && be && !Xe && !await ar() || r(!1);
  }, cn = () => {
    Ke(!0);
    const I = {
      id: `att_local_${Date.now()}`,
      name: `询价技术参数说明_${$.length + 1}.pdf`,
      sizeLabel: "128 KB",
      sha256: "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae",
      contentType: "application/pdf"
    };
    ae((F) => [...F, I]);
  }, Be = async () => {
    if (O || Xe || v) return;
    if (ne.length === 0) {
      et({ tone: "error", text: "请先填写至少一个有效的收件人邮箱地址。" });
      return;
    }
    if (ve.length > ne.length) {
      et({ tone: "error", text: "收件人中包含格式不完整的邮箱地址，请检查后再发送。" });
      return;
    }
    if (le) {
      et({
        tone: "warn",
        text: "草稿恢复不完整，已禁止发送，请逐封核对并确认后再发。"
      });
      return;
    }
    if (Gr) {
      et({
        tone: "warn",
        text: "您修改了其中一封独立询价邮件，请先完成该封核查后再发送。"
      });
      return;
    }
    if (!$r) {
      et({
        tone: "warn",
        text: "跨供应商询价需逐封点开并完成“本人确认本封”后方可发送。"
      });
      return;
    }
    Ct(!0);
    const I = ++Nt.current;
    U(!0), et(null);
    try {
      const F = Zt(Ee), G = await l.preSendCheck({
        draftId: K,
        threadId: e == null ? void 0 : e.threadId,
        senderMode: B,
        botId: B === "bot" ? q : void 0,
        recipients: ne,
        cc: Z ? go(Z) : [],
        subject: te || "(无主题)",
        body: _t(_e, !0),
        quotedText: Fe,
        attachments: $,
        perVendorOverrides: Object.keys(F).length ? F : void 0
      });
      if (I !== Nt.current)
        return;
      if (Or(G), !G.canSendImmediately) {
        et({
          tone: "warn",
          text: G.blockedReason || G.botNotApprovedError || "发前核查未通过，已暂停发送"
        });
        return;
      }
      if (G.isCrossVendorRfq && G.isolatedPreviews.length >= 2 && !G.isolatedPreviews.every((Ue) => {
        const st = Ee[Ue.recipientEmail];
        return !!(st && st.systemChecked && !st.needsRecheck && st.humanConfirmed);
      })) {
        et({
          tone: "warn",
          text: "跨供应商询价需逐封点开并完成“本人确认本封”后方可发送。"
        });
        return;
      }
      const X = [];
      let he = !1;
      for (const g of G.isolatedPreviews) {
        const Ue = g.approvalFreeze;
        if (!Ue) {
          et({ tone: "warn", text: "缺少审批冻结快照，已拦截发送。" });
          return;
        }
        const st = await l.sendMailAction(Ue.actionId, {
          approval_id: Ue.approvalId,
          expected_binding_digest: Ue.bindingDigest,
          idempotency_key: `${oe}:${g.recipientEmail}`,
          fencing_epoch: Ue.fencingEpoch
        });
        if (st.blocked) {
          et({ tone: "warn", text: st.message });
          return;
        }
        st.actions.some((dt) => dt.state === "in_flight_unknown") && (he = !0);
        for (const dt of st.createdThreads)
          X.push(dt.id);
      }
      if (Ke(!1), he) {
        ke(!0), et({
          tone: "warn",
          text: To
        }), n({
          createdThreadId: X[0],
          message: To
        });
        return;
      }
      n({
        createdThreadId: X[0],
        message: G.isCrossVendorRfq ? `已按单家隔离原则分别发送 ${X.length} 封独立询价邮件` : "邮件已提交，服务商已受理"
      }), r(!1);
    } catch (F) {
      et({
        tone: "error",
        text: Ot(F, "发送失败，请稍后再试")
      });
    } finally {
      U(!1);
    }
  }, zt = (e == null ? void 0 : e.mode) === "reply" ? "回复邮件" : (e == null ? void 0 : e.mode) === "reply_all" ? "全部回复" : (e == null ? void 0 : e.mode) === "forward" ? "转发邮件" : "写邮件";
  return /* @__PURE__ */ a(Kt, { open: t, onOpenChange: (I) => void Xr(I), children: /* @__PURE__ */ a(Jt, { container: p, children: /* @__PURE__ */ s(
    "div",
    {
      className: "torchlink-mount-root",
      "data-torchling-theme": "v3",
      "data-theme": m,
      "data-host-tokens": C ? "inherited" : "fallback",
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
                "data-precheck-stale": Ne ? "true" : "false",
                className: "relative pointer-events-auto w-[95vw] max-w-2xl max-h-[90vh] flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--dialog)] text-[var(--foreground)] shadow-2xl",
                style: { position: "relative", pointerEvents: "auto" },
                children: [
                  /* @__PURE__ */ s("div", { className: "shrink-0 flex items-center justify-between border-b border-[var(--border)] bg-[var(--dialog)] px-5 py-3.5", children: [
                    /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2 min-w-0", children: [
                      /* @__PURE__ */ a(tr, { className: "text-sm font-bold text-[var(--foreground)]", children: zt }),
                      Se && /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--info-bg)] border border-[var(--info-border)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--info-fg)]", children: "由助手起草，等你确认" }),
                      Pt && /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--muted-foreground)]", children: Pt })
                    ] }),
                    /* @__PURE__ */ a(
                      "button",
                      {
                        type: "button",
                        "aria-label": "关闭写信窗口",
                        onClick: () => void Xr(!1),
                        className: "rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                        children: /* @__PURE__ */ a(At, { className: "w-4 h-4 shrink-0" })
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
                        x ? /* @__PURE__ */ s("div", { className: "space-y-2", children: [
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
                                        ce(I.target.value), Ke(!0);
                                      },
                                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                                      children: [
                                        /* @__PURE__ */ s("option", { value: "human", children: [
                                          "我本人发送（",
                                          gr,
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
                                      onChange: (I) => {
                                        V(I.target.value), Ke(!0);
                                      },
                                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                                      children: S.map((I) => /* @__PURE__ */ s("option", { value: I.id, children: [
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
                                /* @__PURE__ */ a("span", { className: "font-mono font-medium text-[var(--foreground)] break-all", children: pe })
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
                                /* @__PURE__ */ a("span", { className: "inline-flex items-center rounded-md bg-[var(--primary-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--gold-fg)] shrink-0", children: gr }),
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
                        (de == null ? void 0 : de.botNotApprovedError) && /* @__PURE__ */ s(
                          "div",
                          {
                            role: "alert",
                            className: "flex items-start gap-2 rounded-[10px] border border-[var(--destructive-border)] bg-[var(--destructive-bg)] px-3.5 py-2.5 text-xs text-[var(--destructive-fg)]",
                            children: [
                              /* @__PURE__ */ a(Bl, { className: "w-4 h-4 shrink-0 mt-0.5 text-[var(--destructive)]" }),
                              /* @__PURE__ */ a("span", { children: de.botNotApprovedError })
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
                              value: re,
                              onChange: (I) => {
                                ue(I.target.value), Ke(!0);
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
                              onChange: (I) => {
                                fe(I.target.value), Ke(!0);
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
                                onChange: (I) => {
                                  qr(I.target.value), R(!1);
                                },
                                className: "flex-1 min-w-[180px] rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none",
                                children: [
                                  /* @__PURE__ */ a("option", { value: "", children: "选择常用邮件模板（一键填充主题与正文）..." }),
                                  P.map((I) => /* @__PURE__ */ s("option", { value: I.id, children: [
                                    I.name,
                                    I.visualDesign ? " [品牌视觉信纸]" : "",
                                    " — ",
                                    I.subjectTemplate
                                  ] }, I.id))
                                ]
                              }
                            ),
                            y && /* @__PURE__ */ s(
                              "button",
                              {
                                type: "button",
                                onClick: () => R((I) => !I),
                                className: "inline-flex items-center gap-1 rounded-[10px] border border-[var(--gold-border)] bg-[var(--gold-bg)] px-2.5 py-1.5 text-xs font-semibold text-[var(--gold-fg)] hover:opacity-90 whitespace-nowrap shrink-0",
                                children: [
                                  /* @__PURE__ */ a(Wa, { className: "w-3.5 h-3.5 shrink-0" }),
                                  T ? "收起视觉信纸预览" : "预览视觉信纸"
                                ]
                              }
                            )
                          ] }),
                          T && y && /* @__PURE__ */ a("div", { className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-2", children: /* @__PURE__ */ a(
                            "iframe",
                            {
                              title: "写信视觉信纸预览",
                              sandbox: "",
                              referrerPolicy: "no-referrer",
                              srcDoc: y,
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
                              value: te,
                              onChange: (I) => {
                                Ze(I.target.value), Ke(!0);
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
                              onChange: (I) => {
                                Oe(I.target.value), Ke(!0);
                              },
                              placeholder: "请输入邮件内容...",
                              className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--faint-foreground)] leading-relaxed focus:border-[var(--ring)] focus:outline-none"
                            }
                          )
                        ] }),
                        B === "bot" && ((St = Pe == null ? void 0 : Pe.businessCard) == null ? void 0 : St.signatureText) && /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--jade-border)] bg-[var(--jade-bg)] p-3 space-y-2 text-xs", children: [
                          /* @__PURE__ */ s("label", { className: "inline-flex items-center gap-2 font-semibold text-[var(--jade-fg)] cursor-pointer", children: [
                            /* @__PURE__ */ a(
                              "input",
                              {
                                type: "checkbox",
                                "aria-label": "附带 Bot 电子名片签名档",
                                checked: D,
                                onChange: (I) => {
                                  W(I.target.checked), Ke(!0);
                                },
                                className: "shrink-0"
                              }
                            ),
                            "附带 Bot 电子名片签名档（",
                            Pe.name,
                            " · ",
                            Pe.mailbox,
                            "）"
                          ] }),
                          D && /* @__PURE__ */ a(
                            "pre",
                            {
                              "data-testid": "compose-bot-signature-preview",
                              className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-3 py-2 font-sans text-[11px] text-[var(--muted-foreground)] whitespace-pre-wrap leading-relaxed",
                              children: Pe.businessCard.signatureText
                            }
                          )
                        ] }),
                        Fe && /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--border)] bg-[var(--dialog)] p-3 text-xs text-[var(--muted-foreground)]", children: [
                          /* @__PURE__ */ a("div", { className: "font-semibold text-[var(--foreground)] mb-1", children: "原邮件引文预览" }),
                          /* @__PURE__ */ a("div", { className: "whitespace-pre-wrap line-clamp-4", children: Fe })
                        ] }),
                        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-2", children: [
                          /* @__PURE__ */ s(
                            "button",
                            {
                              type: "button",
                              onClick: cn,
                              className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                              children: [
                                /* @__PURE__ */ a(Ol, { className: "w-3.5 h-3.5 shrink-0" }),
                                "添加询价附件"
                              ]
                            }
                          ),
                          $.map((I) => /* @__PURE__ */ s(
                            "span",
                            {
                              className: "inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--muted)] px-2.5 py-1 text-xs text-[var(--foreground)]",
                              children: [
                                /* @__PURE__ */ a(qa, { className: "w-3.5 h-3.5 text-[var(--primary)] shrink-0" }),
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
                                      Ke(!0), ae((F) => F.filter((G) => G.id !== I.id));
                                    },
                                    className: "text-[var(--faint-foreground)] hover:text-[var(--foreground)] whitespace-nowrap shrink-0",
                                    children: /* @__PURE__ */ a(At, { className: "w-3 h-3 shrink-0" })
                                  }
                                )
                              ]
                            },
                            I.id
                          ))
                        ] }),
                        nr && de && /* @__PURE__ */ s("div", { className: "rounded-[14px] border border-[var(--info-border)] bg-[var(--info-bg)] p-4 space-y-3", children: [
                          /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
                            /* @__PURE__ */ s("div", { className: "text-xs font-bold text-[var(--info-fg)]", children: [
                              "将分别发送 ",
                              de.isolatedPreviews.length,
                              " 封 · 逐封查看（单家完全隔离）"
                            ] }),
                            /* @__PURE__ */ a("span", { className: "text-[11px] text-[var(--info-fg)] opacity-90", children: "每家仅见本方地址、引文与附件；需逐封查看并由本人确认后方可发送" })
                          ] }),
                          /* @__PURE__ */ a("div", { className: "flex flex-wrap gap-1.5", role: "tablist", "aria-label": "逐封独立预览", children: de.isolatedPreviews.map((I, F) => {
                            const G = Ee[I.recipientEmail], X = L === I.recipientEmail;
                            return /* @__PURE__ */ s(
                              "button",
                              {
                                type: "button",
                                role: "tab",
                                "aria-selected": X,
                                onClick: () => we(I.recipientEmail),
                                className: `inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium border whitespace-nowrap shrink-0 ${X ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" : "bg-[var(--card)] text-[var(--foreground)] border-[var(--input)] hover:bg-[var(--muted)]"}`,
                                children: [
                                  /* @__PURE__ */ s("span", { children: [
                                    "第 ",
                                    F + 1,
                                    " 封 · ",
                                    I.vendorName
                                  ] }),
                                  G != null && G.needsRecheck ? /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--warning-bg)] text-[var(--warning-fg)] px-1.5 text-[10px]", children: "需重审" }) : G != null && G.humanConfirmed ? /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-0.5 text-[10px] opacity-95", children: [
                                    /* @__PURE__ */ a(Ta, { className: "w-3 h-3 shrink-0" }),
                                    "本人已确认"
                                  ] }) : /* @__PURE__ */ a("span", { className: "rounded-full bg-[var(--muted)] text-[var(--muted-foreground)] px-1.5 text-[10px]", children: "待本人确认" })
                                ]
                              },
                              I.recipientEmail
                            );
                          }) }),
                          L && Ee[L] && /* @__PURE__ */ s(
                            "div",
                            {
                              role: "tabpanel",
                              className: "rounded-[10px] border border-[var(--border)] bg-[var(--card)] p-3.5 space-y-2.5",
                              children: [
                                /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 text-xs", children: [
                                  /* @__PURE__ */ s("span", { className: "font-semibold text-[var(--foreground)]", children: [
                                    "独立收件人：",
                                    L
                                  ] }),
                                  /* @__PURE__ */ s("span", { className: "text-[11px] text-[var(--muted-foreground)]", children: [
                                    "系统检查：",
                                    Ee[L].systemChecked ? "已通过" : "未通过",
                                    " ｜ 本人确认：",
                                    Ee[L].humanConfirmed ? "已确认" : "待确认"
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
                                      value: Ee[L].subject,
                                      onChange: (I) => ze(L, "subject", I.target.value),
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
                                      value: Ee[L].body,
                                      onChange: (I) => ze(L, "body", I.target.value),
                                      className: "w-full rounded-[10px] border border-[var(--input)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--ring)] focus:outline-none"
                                    }
                                  )
                                ] }),
                                Me && /* @__PURE__ */ s(
                                  "div",
                                  {
                                    "data-testid": "vendor-effective-signature-preview",
                                    className: "rounded-[10px] border border-[var(--jade-border)] bg-[var(--jade-bg)] px-2.5 py-2 text-[11px] text-[var(--jade-fg)]",
                                    children: [
                                      /* @__PURE__ */ a("div", { className: "font-semibold mb-1", children: "本封发送时自动附带的 Bot 电子名片签名档预览" }),
                                      /* @__PURE__ */ a("pre", { className: "font-sans whitespace-pre-wrap leading-relaxed opacity-90", children: Me })
                                    ]
                                  }
                                ),
                                Ee[L].attachments.length > 0 && /* @__PURE__ */ s("div", { className: "flex flex-wrap gap-1.5 text-[11px] text-[var(--muted-foreground)]", children: [
                                  /* @__PURE__ */ a("span", { children: "本封附件：" }),
                                  Ee[L].attachments.map((I) => /* @__PURE__ */ a(
                                    "span",
                                    {
                                      className: "rounded bg-[var(--muted)] px-2 py-0.5 font-medium text-[var(--foreground)]",
                                      children: I.name
                                    },
                                    I.id
                                  ))
                                ] }),
                                Ee[L].needsRecheck ? /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--warning-bg)] border border-[var(--warning-border)] px-3 py-2 text-xs text-[var(--warning-fg)]", children: [
                                  /* @__PURE__ */ a("span", { children: "本封内容已修改，仅需重新核查这一封（其余封保持原状态）。" }),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      onClick: () => void Ve(L),
                                      className: "rounded-[10px] bg-[var(--primary)] px-2.5 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                                      children: "重新核查本封"
                                    }
                                  )
                                ] }) : Ee[L].humanConfirmed ? null : /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--info-bg)] border border-[var(--info-border)] px-3 py-2 text-xs text-[var(--info-fg)]", children: [
                                  /* @__PURE__ */ a("span", { children: "请核对本封地址、正文与附件后，点击确认本封内容。" }),
                                  /* @__PURE__ */ a(
                                    "button",
                                    {
                                      type: "button",
                                      onClick: () => It(L),
                                      className: "rounded-[10px] bg-[var(--primary)] px-2.5 py-1 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
                                      children: "本人确认本封"
                                    }
                                  )
                                ] })
                              ]
                            }
                          )
                        ] }),
                        (de == null ? void 0 : de.highRiskDualApproval) && /* @__PURE__ */ s(
                          "div",
                          {
                            role: "alert",
                            className: "rounded-[14px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3.5 text-xs text-[var(--warning-fg)] space-y-2",
                            children: [
                              /* @__PURE__ */ s("div", { className: "flex items-start justify-between gap-2", children: [
                                /* @__PURE__ */ s("div", { className: "flex items-start gap-2", children: [
                                  /* @__PURE__ */ a(_n, { className: "w-4 h-4 text-[var(--warning)] shrink-0 mt-0.5" }),
                                  /* @__PURE__ */ s("div", { children: [
                                    /* @__PURE__ */ a("div", { className: "font-semibold", children: "这句话可能表示同意留货，已暂停自动回复与直接发送" }),
                                    /* @__PURE__ */ s("p", { className: "mt-1 opacity-90", children: [
                                      "已同步提交",
                                      " ",
                                      /* @__PURE__ */ a("strong", { children: de.highRiskDualApproval.routedTo.join(" 与 ") }),
                                      " ",
                                      "共同确认；切换为本人发送或等待超时均不会自动放行。"
                                    ] })
                                  ] })
                                ] }),
                                /* @__PURE__ */ a(
                                  "button",
                                  {
                                    type: "button",
                                    onClick: () => Ye((I) => !I),
                                    className: "rounded-[10px] border border-[var(--warning-border)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                                    children: We ? "收起原话" : "查看原话"
                                  }
                                )
                              ] }),
                              We && /* @__PURE__ */ s("div", { className: "rounded-[10px] bg-[var(--card)] border border-[var(--warning-border)] px-3 py-2 text-xs text-[var(--foreground)]", children: [
                                "触发原话：",
                                de.highRiskDualApproval.originalQuote
                              ] })
                            ]
                          }
                        ),
                        ot && /* @__PURE__ */ a(
                          "div",
                          {
                            role: "status",
                            className: `rounded-[10px] border px-3.5 py-2.5 text-xs ${ot.tone === "error" ? "border-[var(--destructive-border)] bg-[var(--destructive-bg)] text-[var(--destructive-fg)]" : ot.tone === "warn" ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]" : "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]"}`,
                            children: ot.text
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
                          /* @__PURE__ */ a("span", { children: B === "bot" && Pe ? `由 ${Pe.name} 起草/代发，需您明确点击确认` : "由您本人身份发送" }),
                          !1
                        ] }),
                        /* @__PURE__ */ s("div", { className: "flex items-center gap-2 shrink-0", children: [
                          /* @__PURE__ */ a(
                            "button",
                            {
                              type: "button",
                              onClick: () => void ar(),
                              className: "rounded-[10px] border border-[var(--input)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--muted)] whitespace-nowrap shrink-0",
                              children: "存草稿"
                            }
                          ),
                          /* @__PURE__ */ s(
                            "button",
                            {
                              type: "button",
                              disabled: v || O || Xe || le || !!(de != null && de.highRiskDualApproval) || !!(de != null && de.botNotApprovedError) || Gr || !$r,
                              onClick: () => void Be(),
                              className: "inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0",
                              children: [
                                /* @__PURE__ */ a(Ml, { className: "w-3.5 h-3.5 shrink-0" }),
                                Xe ? "正在核对，请勿重发" : v ? "控制面离线 · 暂停发送" : nr && de ? `分别发送 ${de.isolatedPreviews.length} 封` : "发送邮件"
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
function ud({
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
            /* @__PURE__ */ a($s, { className: "w-4 h-4 shrink-0" }),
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
                  /* @__PURE__ */ a($s, { className: "w-4 h-4 text-[var(--destructive)] shrink-0" }),
                  "服务商后台应急逃生卡（预缓存 · 零明文凭据）"
                ] }),
                /* @__PURE__ */ a(
                  "button",
                  {
                    type: "button",
                    "aria-label": "关闭逃生卡",
                    onClick: () => o(!1),
                    className: "rounded-lg p-1 text-[var(--destructive-fg)] hover:opacity-80 whitespace-nowrap shrink-0",
                    children: /* @__PURE__ */ a(At, { className: "w-4 h-4 shrink-0" })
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
                        /* @__PURE__ */ a(Wo, { className: "w-3.5 h-3.5 shrink-0" }),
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
                        /* @__PURE__ */ a(Wo, { className: "w-3.5 h-3.5 shrink-0" }),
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
function xo() {
  return typeof document < "u" && document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}
function yo() {
  if (typeof window > "u" || typeof document > "u") return !1;
  try {
    return window.getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim().length > 0;
  } catch {
    return !1;
  }
}
function mc(t) {
  const [e, r] = k(xo), [n, o] = k(yo);
  return rt(() => {
    if (typeof document > "u" || (o(yo()), t) || (r(xo()), typeof MutationObserver > "u")) return;
    const i = new MutationObserver(() => {
      r(xo()), o(yo());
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
function dg({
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
                /* @__PURE__ */ a(Rs, { className: "w-3.5 h-3.5 shrink-0" })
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
            (b) => Dn(b.state)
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
                        /* @__PURE__ */ a(Rs, { className: "w-3 h-3 shrink-0" })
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
function xg({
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
  const b = je(
    () => t ? null : new gf({ baseUrl: e }),
    [t, e]
  ), m = t ?? b, C = r === "torchling-embedded", { resolvedTheme: p, hostTokensInherited: v } = mc(h), [S, E] = k(null), [P, M] = k(null), [j, _] = k(null), [T, R] = k(null), [D, W] = k(""), [K, xe] = k(void 0), [B, ce] = k(!1), [q, V] = k(null), [re, ue] = k(!1), [Z, fe] = k(
    n === "contacts" ? "contacts" : "mail"
  ), [te, Ze] = k(0), _e = $t(!1), Oe = $t(0);
  rt(() => {
    C && (n === "bots" ? i == null || i() : n === "contacts" ? fe("contacts") : n === "mail" && fe("mail"));
  }, [C, n, i]);
  const Fe = f ?? D, Je = u ?? W, $ = bt((Ne) => {
    (Ne.code === "401_UNAUTHENTICATED" || ua(Ne, {
      source: "sub_api",
      sessionLoaded: _e.current
    })) && (_e.current = !1, E(null), R({ code: Ne.code, message: Ne.message }));
  }, []), ae = bt(async () => {
    const Ne = ++Oe.current;
    _e.current || R(null);
    let $e;
    try {
      $e = await m.getSessionMe();
    } catch (le) {
      if (Ne !== Oe.current) return;
      if (le instanceof Mt && (le.code === "401_UNAUTHENTICATED" || ua(le, {
        source: "session",
        sessionLoaded: _e.current
      }))) {
        _e.current = !1, E(null), R({ code: le.code, message: le.message });
        return;
      }
      if (le instanceof Mt && le.code === "403_FORBIDDEN" && _e.current)
        return;
      M((A) => ({
        status: "offline",
        lastHeartbeatAt: (A == null ? void 0 : A.lastHeartbeatAt) || "冷启动未连通",
        offlineMessage: "连接已中断 · 界面离线不代表 Bot 已停发",
        escapeCard: (A == null ? void 0 : A.escapeCard) || ps
      }));
      return;
    }
    if (Ne !== Oe.current) return;
    _e.current = !0, R(null), E($e);
    const [Ee, ye] = await Promise.allSettled([
      m.getControlPlaneHealth(),
      m.getMailboxSyncHealth($e.mailboxId)
    ]);
    if (Ne === Oe.current) {
      for (const le of [Ee, ye])
        if (le.status === "rejected") {
          const A = le.reason;
          if (A instanceof Mt && (A.code === "401_UNAUTHENTICATED" || ua(A, {
            source: "sub_api",
            sessionLoaded: _e.current
          }))) {
            _e.current = !1, E(null), R({ code: A.code, message: A.message });
            return;
          }
        }
      Ee.status === "fulfilled" ? M(Ee.value) : M((le) => ({
        status: "offline",
        lastHeartbeatAt: (le == null ? void 0 : le.lastHeartbeatAt) || "冷启动未连通",
        offlineMessage: "连接已中断 · 界面离线不代表 Bot 已停发",
        escapeCard: (le == null ? void 0 : le.escapeCard) || ps
      })), ye.status === "fulfilled" ? _(ye.value) : _(
        (le) => le ?? {
          mailboxId: $e.mailboxId,
          mailboxAddress: $e.mailboxAddress,
          overallState: "error",
          summaryText: "邮箱同步状态暂不可用",
          lastSyncedAt: "未同步",
          directories: []
        }
      );
    }
  }, [m]);
  rt(() => {
    ae();
  }, [ae]), rt(() => {
    if (!P || !S) return;
    const Ne = hf(m, P, {
      intervalMs: 2e4,
      onHealthUpdate: ($e) => M($e)
    });
    return Ne.start(), () => Ne.stop();
  }, [m, !!P, !!S]);
  const Se = bt(
    (Ne, $e) => {
      if (C && Ne === "bots") {
        i == null || i($e == null ? void 0 : $e.botId);
        return;
      }
      xe($e), C && (Ne === "contacts" && fe("contacts"), Ne === "mail" && fe("mail")), o == null || o(Ne);
    },
    [C, o, i]
  ), Ge = bt((Ne) => {
    V(Ne ?? { mode: "new", senderMode: "human" }), ce(!0);
  }, []), de = je(() => !S || !P || !j ? null : {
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
    globalSearch: Fe,
    setGlobalSearch: Je,
    navigateToApp: Se,
    navigationParams: K,
    clearNavigationParams: () => xe(void 0),
    openCompose: Ge,
    composeOpen: B,
    externalReadOnlyDeadlines: d,
    refreshShellHealth: ae,
    onWorkspaceForbidden: $
  }, [
    m,
    S,
    P,
    j,
    n,
    r,
    p,
    v,
    Fe,
    Je,
    Se,
    K,
    Ge,
    B,
    d,
    l,
    ae,
    $
  ]), Le = {
    "data-torchling-theme": "v3",
    "data-theme": p,
    "data-host-mode": r,
    "data-host-tokens": v ? "inherited" : "fallback"
  };
  return T ? /* @__PURE__ */ s(
    "div",
    {
      ...Le,
      role: "alert",
      className: "torchlink-mount-root rounded-[14px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-6 text-center text-sm text-[var(--warning-fg)] space-y-2",
      children: [
        /* @__PURE__ */ a("div", { className: "font-bold", children: T.code === "403_FORBIDDEN" ? C ? "暂无访问权限（403）" : "权限隔离提示（403）" : "登录状态已失效（401）" }),
        /* @__PURE__ */ a("p", { className: "text-xs", children: T.message }),
        /* @__PURE__ */ a(
          "button",
          {
            type: "button",
            onClick: () => void ae(),
            className: "rounded-[10px] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] whitespace-nowrap shrink-0",
            children: C ? "重新加载" : "重试连接"
          }
        )
      ]
    }
  ) : de ? /* @__PURE__ */ a(La.Provider, { value: de, children: /* @__PURE__ */ s(
    "div",
    {
      ...Le,
      className: "torchlink-mount-root h-full bg-[var(--background)] text-[var(--foreground)] overflow-hidden flex flex-col",
      children: [
        /* @__PURE__ */ a(ud, { health: P, onRetry: () => void ae() }),
        C ? /* @__PURE__ */ s(Yt, { children: [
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
                        /* @__PURE__ */ a(Aa, { className: "w-3.5 h-3.5 shrink-0" }),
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
                        /* @__PURE__ */ a(pa, { className: "w-3.5 h-3.5 shrink-0" }),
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
                      onClick: () => ue(!0),
                      className: "inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] shadow-[var(--shadow-card)] hover:bg-[var(--secondary)] whitespace-nowrap shrink-0",
                      children: [
                        /* @__PURE__ */ a(qa, { className: "w-3.5 h-3.5 text-[var(--tone-gold)] shrink-0" }),
                        "邮件模板"
                      ]
                    }
                  ),
                  /* @__PURE__ */ s(
                    "button",
                    {
                      type: "button",
                      "aria-pressed": Z === "ledger",
                      onClick: () => fe((Ne) => Ne === "ledger" ? "mail" : "ledger"),
                      className: `inline-flex items-center gap-1 rounded-[10px] px-2.5 py-1.5 text-[11.5px] font-medium whitespace-nowrap shrink-0 ${Z === "ledger" ? "bg-[var(--primary-soft)] text-[var(--gold-fg)]" : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"}`,
                      children: [
                        /* @__PURE__ */ a(Ln, { className: "w-3.5 h-3.5 shrink-0" }),
                        "企业名片与记录"
                      ]
                    }
                  )
                ] })
              ]
            }
          ),
          /* @__PURE__ */ s("div", { className: "flex-1 min-h-0", children: [
            Z === "mail" && /* @__PURE__ */ a(rd, { refreshSignal: te }),
            Z === "contacts" && /* @__PURE__ */ a(od, { refreshSignal: te }),
            Z === "ledger" && /* @__PURE__ */ a(
              dg,
              {
                adapter: m,
                onNavigateToHostOrgBot: i
              }
            )
          ] }),
          /* @__PURE__ */ a(
            Ll,
            {
              open: re,
              onOpenChange: ue,
              onSaved: () => Ze((Ne) => Ne + 1),
              theme: p,
              hostTokensInherited: v
            }
          )
        ] }) : /* @__PURE__ */ s("div", { className: "flex-1 min-h-0", children: [
          n === "mail" && /* @__PURE__ */ a(rd, { refreshSignal: te }),
          n === "calendar" && /* @__PURE__ */ a(Kb, { refreshSignal: te }),
          n === "contacts" && /* @__PURE__ */ a(od, { refreshSignal: te }),
          n === "bots" && /* @__PURE__ */ a(ng, { refreshSignal: te })
        ] }),
        /* @__PURE__ */ a(
          sg,
          {
            open: B,
            preset: q,
            onOpenChange: ce,
            onSentOrSaved: () => Ze((Ne) => Ne + 1),
            theme: p,
            hostTokensInherited: v
          }
        )
      ]
    }
  ) }) : (P == null ? void 0 : P.status) === "offline" ? /* @__PURE__ */ s(
    "div",
    {
      ...Le,
      className: "torchlink-mount-root rounded-[14px] bg-[var(--card)] text-[var(--foreground)] shadow-[var(--shadow-card)] overflow-hidden",
      children: [
        /* @__PURE__ */ a(
          ud,
          {
            health: P,
            onRetry: () => void ae(),
            defaultOpenEscapeCard: !0
          }
        ),
        /* @__PURE__ */ a("div", { className: "p-8 text-center text-xs text-[var(--muted-foreground)]", children: C ? "当前邮件服务暂不可用，已切换为离线查看模式。" : "冷启动未能连接控制面，已进入离线逃生模式（写操作已暂停）。" })
      ]
    }
  ) : /* @__PURE__ */ a(
    "div",
    {
      ...Le,
      className: "torchlink-mount-root p-8 text-center text-sm text-[var(--faint-foreground)]",
      children: C ? /* @__PURE__ */ s("div", { className: "mx-auto max-w-md space-y-2.5 py-6", children: [
        /* @__PURE__ */ a("div", { className: "h-3 w-36 mx-auto rounded-full bg-[var(--muted)] animate-pulse" }),
        /* @__PURE__ */ a("div", { className: "text-xs text-[var(--faint-foreground)]", children: "正在加载邮件…" })
      ] }) : "正在加载邮件…"
    }
  );
}
function lg(t) {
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
function yg({
  botId: t,
  adapter: e,
  canEdit: r = !1,
  onOpenMail: n,
  theme: o,
  className: i = ""
}) {
  var Z, fe, te, Ze, _e, Oe, Fe, Je, $, ae, Se, Ge, de, Le, Ne, $e, Ee;
  const { resolvedTheme: d, hostTokensInherited: l } = mc(o), [f, u] = k(!0), [h, b] = k(null), [m, C] = k(null), [p, v] = k(null), [S, E] = k([]), [P, M] = k(!1), [j, _] = k(null), T = bt(async () => {
    u(!0), b(null);
    try {
      const ye = t.trim();
      let le = null;
      if (ye) {
        const we = typeof e.listBotIdentities == "function" ? e.listBotIdentities.bind(e) : e.listBots.bind(e);
        le = (await we({ externalBotId: ye })).find(
          (Ye) => Ye.externalBotId === ye || Ye.id === ye || Ye.internalId === ye
        ) ?? null, le || (le = (await we()).find(
          (it) => it.id === ye || it.internalId === ye || it.externalBotId === ye
        ) ?? null);
      }
      if (!le) {
        C(null), v(null), E([]);
        return;
      }
      C(le);
      const [A, L] = await Promise.allSettled([
        e.getBotPublicCardPreview(le.id),
        e.getBotRevocations(le.id)
      ]);
      v(A.status === "fulfilled" ? A.value : null), E(L.status === "fulfilled" ? L.value : []);
    } catch (ye) {
      b(ye instanceof Error ? ye.message : "加载企业邮箱与电子名片失败");
    } finally {
      u(!1);
    }
  }, [e, t]);
  rt(() => {
    T();
  }, [T]);
  const R = je(() => {
    var ye, le, A, L, we, We;
    if (m)
      return (ye = m.businessCard) != null && ye.cardDesign ? m.businessCard.cardDesign : ca("minimal_white", {
        orgName: ((le = m.businessCard) == null ? void 0 : le.orgName) || m.org,
        displayName: ((A = m.businessCard) == null ? void 0 : A.displayName) || m.name,
        roleTitle: ((L = m.businessCard) == null ? void 0 : L.roleTitle) || m.role,
        mailbox: m.mailbox,
        verifyPhone: ((we = m.businessCard) == null ? void 0 : we.verifyPhone) || "021-5500-9000",
        boundarySummary: ((We = m.businessCard) == null ? void 0 : We.boundarySummary) || m.forbidden[0]
      });
  }, [m]), D = bt(
    async (ye, le) => {
      var xt;
      if (!m) return;
      const A = m.businessCard, L = (A == null ? void 0 : A.displayName) || m.name, we = (A == null ? void 0 : A.roleTitle) || m.role, We = (A == null ? void 0 : A.boundarySummary) || m.forbidden.slice(0, 2).join("；") || "仅限一般商务协同", Ye = (A == null ? void 0 : A.verifyPhone) || "021-5500-9000", it = ((xt = le == null ? void 0 : le.signatureText) == null ? void 0 : xt.trim()) || (A == null ? void 0 : A.signatureText) || ms({
        displayName: L,
        roleTitle: we,
        orgName: (A == null ? void 0 : A.orgName) || m.org,
        mailbox: m.mailbox,
        verifyPhone: Ye,
        boundarySummary: We,
        publicCardUrl: (A == null ? void 0 : A.publicCardUrl) || `https://${m.e2PublicCard.publisherDomain}`
      });
      await e.updateBotBusinessCard(m.id, {
        displayName: L,
        roleTitle: we,
        boundarySummary: We,
        verifyPhone: Ye,
        signatureText: it,
        autoAppendSignature: (le == null ? void 0 : le.autoAppendSignature) ?? (A == null ? void 0 : A.autoAppendSignature) ?? !0,
        cardDesign: ye
      }), _("电子名片与签名档已保存"), await T();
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
                /* @__PURE__ */ a(Hn, { className: "w-3 h-3 shrink-0" }),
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
  const K = lg(m.status), xe = m.status === "active" || m.status === "revoking" || m.status === "revoked", B = m.certificate, ce = m.handover, q = S.filter((ye) => Dn(ye.state)).length, V = S.filter((ye) => ye.state === "revoked_confirmed").length, re = ((Z = m.businessCard) == null ? void 0 : Z.publicCardUrl) || `https://${m.e2PublicCard.publisherDomain}/verify/${m.internalId}`, ue = ((fe = m.businessCard) == null ? void 0 : fe.signatureText) || ms({
    displayName: m.name,
    roleTitle: m.role,
    orgName: m.org,
    mailbox: m.mailbox,
    verifyPhone: ((te = m.businessCard) == null ? void 0 : te.verifyPhone) || "021-5500-9000",
    boundarySummary: m.forbidden.slice(0, 2).join("；"),
    publicCardUrl: re
  });
  return /* @__PURE__ */ s(
    "div",
    {
      ...W,
      className: `torchlink-mount-root rounded-[14px] bg-[var(--card)] text-[var(--foreground)] shadow-[var(--shadow-card)] p-4 space-y-3.5 ${i}`,
      children: [
        /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center justify-between gap-2", children: [
          /* @__PURE__ */ s("div", { className: "flex items-center gap-2 min-w-0", children: [
            /* @__PURE__ */ a("span", { className: "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-foreground)]", children: /* @__PURE__ */ a(Ln, { className: "w-4 h-4 shrink-0" }) }),
            /* @__PURE__ */ s("div", { className: "min-w-0", children: [
              /* @__PURE__ */ s("div", { className: "flex flex-wrap items-center gap-1.5", children: [
                /* @__PURE__ */ s("span", { className: "text-xs font-bold text-[var(--foreground)] truncate", children: [
                  "企业邮箱与电子名片 · ",
                  ((Ze = m.businessCard) == null ? void 0 : Ze.displayName) || m.name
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
                  /* @__PURE__ */ a(Aa, { className: "w-3.5 h-3.5 shrink-0" }),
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
                  /* @__PURE__ */ a(jp, { className: "w-3.5 h-3.5 shrink-0" }),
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
                /* @__PURE__ */ a(Za, { className: "w-3.5 h-3.5 shrink-0" }),
                "已生效（",
                B.algorithm,
                "）"
              ] }) : /* @__PURE__ */ s("span", { className: "inline-flex items-center gap-1 text-[10.5px] font-semibold text-[var(--warning-fg)]", children: [
                /* @__PURE__ */ a(Th, { className: "w-3.5 h-3.5 shrink-0" }),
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
                      children: ((Fe = m.businessCard) == null ? void 0 : Fe.displayName) || m.name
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
                        ((Je = m.businessCard) == null ? void 0 : Je.orgName) || m.org,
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
              /* @__PURE__ */ a("span", { className: "text-[10.5px] text-[var(--faint-foreground)]", children: ((ae = m.businessCard) == null ? void 0 : ae.autoAppendSignature) !== !1 ? "发信自动附带" : "手动附带" })
            ] }),
            /* @__PURE__ */ a(
              "pre",
              {
                "data-testid": "passport-signature-preview",
                className: "max-h-24 overflow-y-auto whitespace-pre-wrap rounded-[8px] bg-[var(--card)] p-2 font-sans text-[11px] leading-relaxed text-[var(--foreground)]",
                children: ue
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ s("div", { className: "rounded-[12px] bg-[var(--muted)] p-3 flex flex-wrap items-center justify-between gap-2 text-[11px]", children: [
          /* @__PURE__ */ s("div", { className: "space-y-0.5 min-w-0", children: [
            /* @__PURE__ */ s("div", { className: "flex items-center gap-1.5 text-[var(--foreground)] font-semibold", children: [
              /* @__PURE__ */ a(tn, { className: "w-3.5 h-3.5 text-[var(--tone-gold)] shrink-0" }),
              /* @__PURE__ */ s("span", { children: [
                "名片公示状态：",
                (p == null ? void 0 : p.statusBanner) || m.e2PublicCard.selfAssertedNote
              ] })
            ] }),
            /* @__PURE__ */ s("div", { className: "text-[var(--muted-foreground)] truncate", children: [
              "历史交接记录：",
              ce ? `已于 ${ce.stoppedAt} 触发交接（签收状态：${ce.acceptanceStatus}，已确认撤权 ${V}/${S.length || ce.revocations.length}，待核 ${q}）` : "运行中，暂无停用交接记录"
            ] })
          ] }),
          /* @__PURE__ */ s(
            "a",
            {
              href: re,
              target: "_blank",
              rel: "noreferrer",
              "data-testid": "passport-verify-link",
              className: "inline-flex items-center gap-1 font-semibold text-[var(--link)] hover:underline whitespace-nowrap shrink-0",
              children: [
                "查看公开名片页",
                /* @__PURE__ */ a(Wo, { className: "w-3 h-3 shrink-0" })
              ]
            }
          )
        ] }),
        r && /* @__PURE__ */ a(
          rg,
          {
            open: P,
            onOpenChange: M,
            targetType: "bot",
            adapter: e,
            theme: d,
            hostTokensInherited: l,
            initialCanvas: (Se = m.businessCard) == null ? void 0 : Se.cardDesign,
            signatureText: ue,
            autoAppendSignature: ((Ge = m.businessCard) == null ? void 0 : Ge.autoAppendSignature) ?? !0,
            seedInfo: {
              orgName: ((de = m.businessCard) == null ? void 0 : de.orgName) || m.org,
              displayName: ((Le = m.businessCard) == null ? void 0 : Le.displayName) || m.name,
              roleTitle: ((Ne = m.businessCard) == null ? void 0 : Ne.roleTitle) || m.role,
              mailbox: m.mailbox,
              verifyPhone: (($e = m.businessCard) == null ? void 0 : $e.verifyPhone) || "021-5500-9000",
              boundarySummary: ((Ee = m.businessCard) == null ? void 0 : Ee.boundarySummary) || m.forbidden[0]
            },
            onSaveCanvas: D
          }
        )
      ]
    }
  );
}
function cg(t) {
  return dr(t) ? {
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
function ug(t, e) {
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
function fg(t) {
  const e = t.slots.map(
    (r) => ug(r, t.privateAuthRevoked)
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
function mg(t) {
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
        events: r.events.map(cg)
      };
    },
    async fetchExternalFreeBusy(e) {
      const r = await t.getExternalAvailabilityPreview(e);
      return fg(r);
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
function wg({
  adapter: t,
  weekStart: e,
  enabled: r = !0
}) {
  const n = je(() => mg(t), [t]), [o, i] = k(!1), [d, l] = k(null), [f, u] = k(null), h = bt(async () => {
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
  yg as BotCommunicationPassportCard,
  yd as GATEWAY_FORBIDDEN_FALLBACK_MESSAGE,
  gf as HttpDataAdapter,
  xg as TorchlingMount,
  mg as createTorchlinkCalendarLayer,
  Ot as formatActionErrorMessage,
  vu as isGatewayHtmlForbiddenError,
  fg as normalizeExternalFreeBusyPreview,
  ua as shouldTriggerWorkspaceForbiddenLockout,
  wg as useTorchlinkCalendarLayer
};

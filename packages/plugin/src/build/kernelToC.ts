// @ts-nocheck: a small compiler over TypeScript's own syntax tree; its public face, `kernelToC`, is typed in index.ts. Types for the inside are still to come.
// Turns one dsp() module spec (the object the library itself serialises into a worklet) into C: one struct per instance, an init and a process function.
// Anything outside the supported subset throws; nothing is converted on a guess.
import { KernelError } from "./errors";
import ts from "typescript";
const K = ts.SyntaxKind;
const MATH1 = {
  abs: "fabs",
  floor: "floor",
  ceil: "ceil",
  trunc: "trunc",
  sqrt: "sqrt",
  cbrt: "cbrt",
  sin: "sin",
  cos: "cos",
  tan: "tan",
  tanh: "tanh",
  sinh: "sinh",
  cosh: "cosh",
  asin: "asin",
  acos: "acos",
  atan: "atan",
  exp: "exp",
  expm1: "expm1",
  log: "log",
  log2: "log2",
  log10: "log10",
  log1p: "log1p",
  round: "js_round",
  sign: "js_sign",
  fround: "js_fround",
};
const MATHC = ["PI", "E", "LN2", "LN10", "LOG2E", "LOG10E", "SQRT2", "SQRT1_2"];
const num = (n) =>
  Number.isNaN(n)
    ? "NAN"
    : n === Infinity
      ? "INFINITY"
      : n === -Infinity
        ? "(-INFINITY)"
        : Object.is(n, -0)
          ? "(-0.0)"
          : ((s) => (/[.e]/.test(s) ? (n < 0 ? `(${s})` : s) : n < 0 ? `(${s}.0)` : s + ".0"))(String(n));
const id = (s) => "v_" + s.replace(/\$/g, "_S_");
export function parseFn(fn) {
  let t = Function.prototype.toString.call(fn).trim();
  const wrap = /^(async\s+)?function\b/.test(t) || t.startsWith("(") || /^[A-Za-z_$][\w$]*\s*=>/.test(t) ? `(${t})` : `(function ${t})`;
  const sf = ts.createSourceFile("k.js", wrap, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
  let e = sf.statements[0].expression;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return e;
}
/** `states`: how many voices it holds. `live: false`: its tables never change, so every instance shares one copy that `<name>_tables()` fills once. */
function toC(spec, P = spec.type.replace(/[^a-z0-9]/gi, "_"), { states = 16, live = true, reportBase = 0 } = {}) {
  const { kernel, inputs, outputs, params, mods, type } = spec;
  const fail = (n, w) => {
    throw new KernelError(`${type}: ${w}: \`${n.getText().slice(0, 90)}\``);
  };
  // ---- prelude: constants are evaluated, helper functions translated on demand
  const pre = ts.createSourceFile("p.js", kernel.prelude ?? "", ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
  const preConst = new Map(),
    preFn = new Map(),
    topC = [],
    fnDone = new Map(),
    constDone = new Map();
  for (const st of pre.statements) {
    if (ts.isVariableStatement(st))
      for (const d of st.declarationList.declarations)
        if (ts.isIdentifier(d.name) && d.initializer)
          preConst.set(d.name.text, { node: d, isConst: !!(st.declarationList.flags & ts.NodeFlags.Const) });
    if (ts.isFunctionDeclaration(st)) preFn.set(st.name.text, st);
  }
  const constText = [...preConst].map(([k, v]) => `const ${k}=${v.node.initializer.getText()};`).join("");
  // what follows from the sample rate is worked out in C when the DAW tells the rate; everything else is a constant now
  const rated = new Set(["sampleRate"]);
  const mentions = (n, localRate) => {
    let yes = false;
    const walk = (x) => {
      const named =
        (ts.isPropertyAccessExpression(x.parent ?? x) && x.parent.name === x) || (ts.isPropertyAssignment(x.parent ?? x) && x.parent.name === x);
      if (ts.isIdentifier(x) && !named && (rated.has(x.text) || x.text === localRate)) yes = true;
      ts.forEachChild(x, walk);
    };
    walk(n);
    return yes;
  };
  for (let before = -1; before !== rated.size; ) {
    before = rated.size;
    for (const [k, v] of preConst) if (mentions(v.node.initializer)) rated.add(k);
    for (const [k, f] of preFn) if (mentions(f.body)) rated.add(k);
  }
  const rateConsts = [];
  const evalConst = (name) => new Function("sampleRate", constText + `return ${name}`)(48000);
  // ---- derive each storage layout from one call, leaving rate-dependent fields for the host.
  const shape = (v, where) => {
    if (typeof v === "number") return { t: "num", init: num(v) };
    if (typeof v === "boolean") return { t: "bool", init: v ? "1" : "0" };
    if (
      v instanceof Float32Array ||
      v instanceof Float64Array ||
      v instanceof Int32Array ||
      (Array.isArray(v) && v.length && v.every((x) => typeof x === "number"))
    ) {
      const el = v instanceof Float32Array ? "float" : v instanceof Int32Array ? "int" : "double";
      return { t: "arr", el, len: v.length, init: v.every((x) => x === 0) ? "{0}" : `{${Array.from(v, num).join(",")}}` };
    }
    throw new KernelError(`${type}: ${where} has a value of a kind not handled (${Object.prototype.toString.call(v)})`);
  };
  function layout(kind) {
    const fields = new Map();
    const factory = kernel[kind];
    if (!factory) return fields;
    const made = parseFn(factory);
    let localRate, context;
    if (kind === "shared" && made.parameters.length) {
      const arg = made.parameters[0].name;
      if (ts.isIdentifier(arg)) context = arg.text;
      else if (
        ts.isObjectBindingPattern(arg) &&
        arg.elements.length === 1 &&
        (arg.elements[0].propertyName ?? arg.elements[0].name).text === "sampleRate"
      )
        localRate = arg.elements[0].name.text;
      else fail(arg, "shared expects a context or { sampleRate }");
    }
    let body = made.body;
    if (ts.isBlock(body) && body.statements.length === 1 && ts.isReturnStatement(body.statements[0])) body = body.statements[0].expression;
    while (body && ts.isParenthesizedExpression(body)) body = body.expression;
    const late = new Map(); // fields that follow from the sample rate
    if (mentions(made.body, localRate ?? context)) {
      if (!ts.isObjectLiteralExpression(body))
        throw new KernelError(
          `${type}: its ${kind} depends on the sample rate, so ${kind}() must be one object literal, such as () => ({ line: new Float32Array(SIZE) })`,
        );
      for (const p of body.properties) {
        if (!mentions(p, localRate ?? context)) continue;
        if (!ts.isPropertyAssignment(p)) fail(p, `${kind} that depends on the sample rate must be written as name: value`);
        late.set(p.name.text, p.initializer);
      }
    }
    const s = new Function(
      "sampleRate",
      "currentFrame",
      `${kernel.prelude ?? ""}; return (${asExpression(factory)})(${kind === "shared" ? "{sampleRate}" : ""});`,
    )(48000, 0);
    if (kind === "shared" && (!s || Object.getPrototypeOf(s) !== Object.prototype))
      throw new KernelError(`${type}: shared() must return a plain object of numbers, booleans or numeric arrays`);
    for (const k in s) {
      const n = late.get(k);
      if (!n) fields.set(k, shape(s[k], `${kind} ${k}`));
      else if (typeof s[k] === "number") fields.set(k, { t: "num", init: "0", late: n, localRate, context });
      else {
        const el = { Float32Array: "float", Float64Array: "double", Int32Array: "int" }[ts.isNewExpression(n) ? n.expression.getText() : ""];
        if (!el || typeof s[k] !== "object" || n.arguments?.length !== 1 || !s[k].every((x) => x === 0))
          fail(n, `${kind} ${k} depends on the sample rate; that can be a number or a new Float32Array, Float64Array or Int32Array of a length`);
        fields.set(k, { t: "arr", el, len: `n_${k.replace(/\$/g, "_S_")}`, dyn: true, late: n.arguments[0], localRate, context });
      }
    }
    return fields;
  }
  const fields = layout("state");
  const shared = layout("shared");
  const tables = Object.entries(kernel.tables ?? {}).map(([name, t], i) => ({
    name,
    i,
    len: t.length,
    init: t.init,
    data: live
      ? Float32Array.from({ length: t.length }, (_, k) => {
          const v = t.init ? t.init(k, t.length) : 0;
          return v - v === 0 ? v : 0;
        })
      : undefined,
  }));
  const reports = [];
  const repId = (p) => {
    let i = reports.indexOf(p);
    if (i < 0) {
      reports.push(p);
      i = reports.length - 1;
    }
    return i + reportBase;
  };
  // ---- expressions. A value is {t:'num'|'bool'|'arr'|'sym', c}
  const N = (v, n) => (v.t === "num" ? v.c : v.t === "bool" ? `(double)(${v.c})` : fail(n, `a ${v.t} used as a number`));
  const B = (v, n) => (v.t === "bool" ? v.c : v.t === "num" ? `js_truthy(${v.c})` : fail(n, `a ${v.t} used as a condition`));
  function mk(fnScope) {
    let scope = [new Map()];
    const look = (n) => {
      for (let i = scope.length - 1; i >= 0; i--) if (scope[i].has(n)) return scope[i].get(n);
    };
    let uniq = 0;
    const member = (o, key, n) => {
      if (o.t !== "sym")
        return o.t === "arr" && key === "length"
          ? o.dyn
            ? { t: "num", c: `(double)${o.len}`, i: o.len }
            : { t: "num", c: num(o.len) }
          : fail(n, "property of a value");
      switch (o.sym) {
        case "context":
          if (key === "sampleRate") return { t: "num", c: "m->sr" };
          break;
        case "io":
          if (fnScope.body && ["state", "voice", "inputs"].includes(key)) fail(n, "body cannot read voice data");
          if (key === "shared" && kernel.shared) return { t: "sym", sym: key };
          if (["inputs", "outputs", "params", "connected", "tables", "state", "report"].includes(key)) return { t: "sym", sym: key };
          if (key === "voice") return { t: "num", c: "(double)voice" };
          if (key === "sampleRate") return { t: "num", c: "m->sr" };
          break;
        case "inputs": {
          const p = inputs.findIndex((x) => x.key === key);
          if (p < 0 || mods.some((m) => m.port === p)) fail(n, "reads an input that does not exist or moves a param");
          return { t: "num", c: `in_${p}` };
        }
        case "outputs": {
          const p = outputs.findIndex((x) => x.key === key);
          if (p < 0) fail(n, "writes an output that does not exist");
          return { t: "num", c: `out_${p}`, lv: 1 };
        }
        case "params": {
          const p = params.findIndex((x) => x.key === key);
          if (p < 0) fail(n, "no such param");
          return { t: "num", c: `par_${p}` };
        }
        case "connected": {
          const p = inputs.findIndex((x) => x.key === key);
          if (p < 0) fail(n, "no such input");
          return { t: "bool", c: `m->conn[${p}]` };
        }
        case "state":
        case "shared": {
          const f = (o.sym === "state" ? fields : shared).get(key);
          if (!f) fail(n, `a ${o.sym} field that ${o.sym}() does not make`);
          const ptr = o.sym === "state" ? "s" : "b";
          return { t: f.t, el: f.el, len: f.dyn ? `${ptr}->${f.len}` : f.len, dyn: f.dyn, c: `${ptr}->${id(key)}`, lv: 1 };
        }
        case "tables": {
          const t = tables.find((x) => x.name === key);
          if (!t) fail(n, "no such table");
          return { t: "sym", sym: "table", table: t };
        }
        case "table":
          if (key === "length") return { t: "num", c: num(o.table.len) };
          return { t: "sym", sym: "tablefn", table: o.table, fn: key };
        case "Math":
          if (MATHC.includes(key)) return { t: "num", c: num(Math[key]) };
          return { t: "sym", sym: "mathfn", fn: key };
        case "Number":
          return { t: "sym", sym: "numfn", fn: key };
      }
      fail(n, "unknown property");
    };
    const ident = (n) => {
      const v = look(n.text);
      if (v) return v;
      if (n.text === "Math" || n.text === "Number") return { t: "sym", sym: n.text };
      if (n.text === "NaN") return { t: "num", c: "NAN" };
      if (n.text === "Infinity") return { t: "num", c: "INFINITY" };
      if (n.text === "sampleRate") {
        if (!fnScope.rate) fail(n, "the sample rate inside a table's init");
        return { t: "num", c: "m->sr" };
      }
      if (preFn.has(n.text)) return { t: "sym", sym: "prefn", fn: n.text };
      if (preConst.has(n.text)) {
        if (!preConst.get(n.text).isConst) fail(n, "a prelude variable that can change");
        if (rated.has(n.text)) {
          if (!fnScope.rate) fail(n, "the sample rate inside a table's init");
          if (!constDone.has(n.text)) {
            const init = preConst.get(n.text).node.initializer;
            if (typeof evalConst(n.text) !== "number")
              fail(init, "a prelude value that depends on the sample rate and is not a number; make it in state()");
            const c = N(mk({ helper: true, rate: true }).ex(init), init);
            rateConsts.push({ name: n.text, c });
            constDone.set(n.text, { t: "num", c: `m->k_${n.text}` });
          }
          return constDone.get(n.text);
        }
        if (!constDone.has(n.text)) {
          const v = evalConst(n.text);
          if (typeof v === "number" || typeof v === "boolean")
            constDone.set(n.text, {
              t: typeof v === "number" ? "num" : "bool",
              c: typeof v === "number" ? num(v) : v ? "1" : "0",
              ...(Number.isInteger(v) && Math.abs(v) < 1e6 ? { i: `(${v})` } : {}),
            });
          else {
            const a = shape(v, n.text);
            if (a.t !== "arr") fail(n, "prelude value");
            topC.push(`static ${a.el} ${P}_p_${n.text}[${a.len}]=${a.init};`);
            constDone.set(n.text, { t: "arr", el: a.el, len: a.len, c: `${P}_p_${n.text}` });
          }
        }
        return constDone.get(n.text);
      }
      fail(n, "unknown name");
    };
    const ex = (n) => {
      if (ts.isParenthesizedExpression(n)) {
        const v = ex(n.expression);
        return v.c !== undefined ? { ...v, c: v.lv ? v.c : `(${v.c})` } : v;
      }
      if (ts.isNumericLiteral(n)) {
        const v = Number(n.text);
        return { t: "num", c: num(v), ...(Number.isInteger(v) && v < 1e6 ? { i: String(v) } : {}) };
      }
      if (n.kind === K.TrueKeyword) return { t: "bool", c: "1" };
      if (n.kind === K.FalseKeyword) return { t: "bool", c: "0" };
      if (ts.isIdentifier(n)) return ident(n);
      if (ts.isPropertyAccessExpression(n)) return member(ex(n.expression), n.name.text, n);
      if (ts.isElementAccessExpression(n)) {
        const o = ex(n.expression);
        if (o.t === "sym" && ts.isStringLiteral(n.argumentExpression)) return member(o, n.argumentExpression.text, n);
        if (o.t !== "arr") fail(n, "index of a non-array");
        const ix = ex(n.argumentExpression);
        return ix.i
          ? {
              t: "num",
              arr: o,
              ix: ix.i,
              int: 1,
              c: `rdi_${o.el}(${o.c},${o.len},${ix.i})`,
              lv: 1,
              ...(o.el === "int" ? { i: `rdx_int(${o.c},${o.len},${ix.i})` } : {}),
            }
          : { t: "num", arr: o, ix: N(ix, n), c: `rd_${o.el}(${o.c},${o.len},${N(ix, n)})`, lv: 1 };
      }
      if (ts.isPrefixUnaryExpression(n)) {
        if (n.operator === K.PlusPlusToken || n.operator === K.MinusMinusToken)
          return assign(n.operand, n.operator === K.PlusPlusToken ? "+" : "-", { t: "num", c: "1.0" }, n);
        const v = ex(n.operand);
        return n.operator === K.MinusToken
          ? { t: "num", c: `(-${N(v, n)})` }
          : n.operator === K.PlusToken
            ? { t: "num", c: `(${N(v, n)})` }
            : n.operator === K.ExclamationToken
              ? { t: "bool", c: `(!${B(v, n)})` }
              : n.operator === K.TildeToken
                ? { t: "num", c: `(double)(~js_i32(${N(v, n)}))` }
                : fail(n, "operator");
      }
      if (ts.isPostfixUnaryExpression(n)) {
        if (!ts.isExpressionStatement(n.parent) && !ts.isForStatement(n.parent)) fail(n, "x++ used as a value");
        return assign(n.operand, n.operator === K.PlusPlusToken ? "+" : "-", { t: "num", c: "1.0" }, n);
      }
      if (ts.isConditionalExpression(n)) {
        const c = B(ex(n.condition), n),
          a = ex(n.whenTrue),
          b = ex(n.whenFalse);
        return a.t === "bool" && b.t === "bool" ? { t: "bool", c: `(${c}?${a.c}:${b.c})` } : { t: "num", c: `(${c}?${N(a, n)}:${N(b, n)})` };
      }
      if (ts.isBinaryExpression(n)) {
        const op = n.operatorToken.getText();
        const as = {
          "=": "",
          "+=": "+",
          "-=": "-",
          "*=": "*",
          "/=": "/",
          "%=": "%",
          "**=": "**",
          "|=": "|",
          "&=": "&",
          "^=": "^",
          "<<=": "<<",
          ">>=": ">>",
        };
        if (op in as) return assign(n.left, as[op], ex(n.right), n);
        const a = ex(n.left),
          b = ex(n.right);
        return bin(op, a, b, n);
      }
      if (ts.isCallExpression(n)) {
        const f = ex(n.expression);
        const A = n.arguments;
        const arg = (i) => (i < A.length ? N(ex(A[i]), n) : "NAN");
        if (f.t !== "sym") fail(n, "call");
        if (f.sym === "mathfn") {
          if (MATH1[f.fn]) return { t: "num", c: `${MATH1[f.fn]}(${arg(0)})` };
          if (f.fn === "pow") return { t: "num", c: `js_pow(${arg(0)},${arg(1)})` };
          if (f.fn === "atan2") return { t: "num", c: `atan2(${arg(0)},${arg(1)})` };
          if (f.fn === "hypot" && A.length === 2) return { t: "num", c: `hypot(${arg(0)},${arg(1)})` };
          if ((f.fn === "min" || f.fn === "max") && A.length)
            return { t: "num", c: [...A].slice(1).reduce((c, x) => `js_${f.fn}(${c},${N(ex(x), n)})`, arg(0)) };
          fail(n, "Math function");
        }
        if (f.sym === "numfn") {
          if (f.fn === "isFinite") return { t: "bool", c: `isfinite(${arg(0)})` };
          if (f.fn === "isNaN") return { t: "bool", c: `isnan(${arg(0)})` };
          fail(n, "Number function");
        }
        if (f.sym === "tablefn") {
          if (f.fn === "read" || f.fn === "at") return { t: "num", c: `tab_${f.fn}(&m->tab[${f.table.i}],${arg(0)})` };
          fail(n, "table function");
        }
        if (f.sym === "prefn") {
          const want = preFn.get(f.fn).parameters.length;
          const vs = Array.from({ length: want }, (_, i) => (i < A.length ? ex(A[i]) : { t: "num", c: "NAN" }));
          const h = helper(f.fn, n, vs);
          if (h.void && !ts.isExpressionStatement(n.parent)) fail(n, "uses the result of a helper that returns nothing");
          return {
            t: h.void ? "void" : "num",
            c: `${h.name}(${[...(h.rate ? ["m"] : []), ...vs.map((v) => (v.sym === "state" ? "s" : v.sym === "shared" ? "b" : v.t === "arr" ? (v.dyn ? `${v.c},${v.len}` : v.c) : N(v, n)))].join(",")})`,
          };
        }
        if (f.sym === "report") {
          if (!ts.isExpressionStatement(n.parent) && !ts.isArrowFunction(n.parent)) fail(n, "report used as a value");
          const o = A[0];
          if (!o || !ts.isObjectLiteralExpression(o)) fail(n, "report needs an object literal");
          return {
            t: "void",
            c: o.properties
              .map((p) => {
                if (ts.isShorthandPropertyAssignment(p)) {
                  const v = ident(p.name);
                  return `host_report(${repId(p.name.text)},-1,${v.t === "bool" ? 1 : 0},${N(v, p)})`;
                }
                if (!ts.isPropertyAssignment(p)) fail(p, "report property");
                let key,
                  ix = "-1";
                if (ts.isComputedPropertyName(p.name)) {
                  const e = p.name.expression;
                  if (ts.isBinaryExpression(e) && e.operatorToken.kind === K.PlusToken && ts.isStringLiteral(e.left)) {
                    key = e.left.text + "*";
                    ix = `(int)${N(ex(e.right), p)}`;
                  } else fail(p, "computed report key");
                } else key = p.name.text;
                const v = ex(p.initializer);
                return `host_report(${repId(key)},${ix},${v.t === "bool" ? 1 : 0},${N(v, p)})`;
              })
              .join(","),
          };
        }
        fail(n, "call");
      }
      fail(n, "syntax " + K[n.kind]);
    };
    const bin = (op, a, b, n) => {
      const x = () => N(a, n),
        y = () => N(b, n);
      switch (op) {
        case "+":
        case "-":
          if (a.i && b.i) return { t: "num", c: `(${x()} ${op} ${y()})`, i: `(${a.i} ${op} ${b.i})` };
        case "*":
        case "/":
          return { t: "num", c: `(${x()} ${op} ${y()})` };
        case "%":
          return { t: "num", c: `fmod(${x()},${y()})` };
        case "**":
          return { t: "num", c: `js_pow(${x()},${y()})` };
        case "<":
        case ">":
        case "<=":
        case ">=":
          return { t: "bool", c: `(${x()} ${op} ${y()})` };
        case "===":
        case "!==":
        case "==":
        case "!=":
          if (a.t !== b.t) fail(n, "compares a number with a boolean");
          return { t: "bool", c: `(${a.c} ${op.slice(0, 2)} ${b.c})` };
        case "&&":
          if (a.t === "bool" && b.t === "bool") return { t: "bool", c: `(${a.c} && ${b.c})` };
          return { t: "num", c: `(${B(a, n)}?${y()}:${x()})` };
        case "||":
          if (a.t === "bool" && b.t === "bool") return { t: "bool", c: `(${a.c} || ${b.c})` };
          return { t: "num", c: `(${B(a, n)}?${x()}:${y()})` };
        case "|":
        case "&":
        case "^": {
          const i = `(js_i32(${x()}) ${op} js_i32(${y()}))`;
          return { t: "num", c: `(double)${i}`, i };
        }
        case "<<":
          return { t: "num", c: `(double)(int32_t)((uint32_t)js_i32(${x()}) << (js_i32(${y()})&31))` };
        case ">>":
          return { t: "num", c: `(double)(js_i32(${x()}) >> (js_i32(${y()})&31))` };
        case ">>>":
          return { t: "num", c: `(double)((uint32_t)js_i32(${x()}) >> (js_i32(${y()})&31))` };
      }
      fail(n, "operator " + op);
    };
    const assign = (target, op, v, n) => {
      const l = ex(target);
      if (!l.lv) fail(n, "writes something read-only");
      const r = op ? bin(op, l, v, n) : v;
      if (l.arr) {
        return { t: "num", c: `wr${l.int ? "i" : ""}_${l.arr.el}(${l.arr.c},${l.arr.len},${l.ix},${N(r, n)})` };
      }
      if (l.t !== r.t) fail(n, `a ${l.t} variable gets a ${r.t}`);
      return { t: l.t, c: `(${l.c} = ${r.c})` };
    };
    const countLoop = (n) => {
      const d = n.initializer,
        c = n.condition,
        k = n.incrementor;
      if (
        !d ||
        !c ||
        !k ||
        !ts.isVariableDeclarationList(d) ||
        d.declarations.length !== 1 ||
        !d.declarations[0].initializer ||
        !ts.isBinaryExpression(c) ||
        !["<", "<="].includes(c.operatorToken.getText())
      )
        return;
      const name = d.declarations[0].name.text;
      if (
        !ts.isIdentifier(c.left) ||
        c.left.text !== name ||
        !(ts.isPostfixUnaryExpression(k) || ts.isPrefixUnaryExpression(k)) ||
        k.operator !== K.PlusPlusToken ||
        k.operand.getText() !== name
      )
        return;
      let writes = false;
      const walk = (x) => {
        if (ts.isBinaryExpression(x) && /^[^=!<>]*=$/.test(x.operatorToken.getText()) && x.left.getText() === name) writes = true;
        if (
          (ts.isPrefixUnaryExpression(x) || ts.isPostfixUnaryExpression(x)) &&
          [K.PlusPlusToken, K.MinusMinusToken].includes(x.operator) &&
          x.operand.getText() === name
        )
          writes = true;
        ts.forEachChild(x, walk);
      };
      walk(n.statement);
      return writes ? undefined : { name, from: d.declarations[0].initializer, to: c.right, op: c.operatorToken.getText() };
    };
    const bindPattern = (pat, v) => {
      if (ts.isIdentifier(pat)) {
        scope.at(-1).set(pat.text, v);
        return;
      }
      if (!ts.isObjectBindingPattern(pat)) fail(pat, "pattern");
      for (const e of pat.elements) {
        if (e.dotDotDotToken || e.initializer) fail(e, "pattern");
        bindPattern(e.name, member(v, (e.propertyName ?? e.name).text, e));
      }
    };
    const decl = (list) =>
      list.declarations
        .map((d) => {
          if (ts.isObjectBindingPattern(d.name)) {
            bindPattern(d.name, ex(d.initializer));
            return "";
          }
          if (!d.initializer) fail(d, "a variable with no starting value");
          const v = ex(d.initializer);
          if (v.t === "sym" || v.t === "arr") {
            if (!(list.flags & ts.NodeFlags.Const)) fail(d, "alias must be const");
            scope.at(-1).set(d.name.text, { ...v, lv: 0 });
            return "";
          }
          const c = `${id(d.name.text)}_${uniq++}`;
          if (v.i && !ts.isNumericLiteral(d.initializer) && list.flags & ts.NodeFlags.Const) {
            scope.at(-1).set(d.name.text, { t: "num", c: `(double)${c}`, i: c });
            return `const int ${c} = ${v.i};`;
          }
          scope.at(-1).set(d.name.text, { t: v.t, c, lv: !(list.flags & ts.NodeFlags.Const) });
          return `${v.t === "bool" ? "int" : "double"} ${c} = ${v.c};`;
        })
        .join(" ");
    const st = (n) => {
      if (ts.isBlock(n)) {
        scope.push(new Map());
        const r = `{ ${n.statements.map(st).join("\n")} }`;
        scope.pop();
        return r;
      }
      if (ts.isVariableStatement(n)) return decl(n.declarationList);
      if (ts.isExpressionStatement(n)) {
        let e = n.expression;
        while (ts.isParenthesizedExpression(e)) e = e.expression;
        if (ts.isBinaryExpression(e) && e.operatorToken.kind === K.CommaToken) {
          const f = (x) => (ts.isBinaryExpression(x) && x.operatorToken.kind === K.CommaToken ? [...f(x.left), ...f(x.right)] : [x]);
          return f(e)
            .map((x) => ex(x).c + ";")
            .join(" ");
        }
        return ex(e).c + ";";
      }
      if (ts.isIfStatement(n))
        return `if (${B(ex(n.expression), n)}) { ${st(n.thenStatement)} }${n.elseStatement ? ` else { ${st(n.elseStatement)} }` : ""}`;
      if (ts.isForStatement(n)) {
        const cf = countLoop(n);
        if (cf) {
          scope.push(new Map());
          const c = `${id(cf.name)}_${uniq++}`;
          const from = ex(cf.from),
            to0 = (scope.at(-1).set(cf.name, { t: "num", c: `(double)${c}`, i: c }), ex(cf.to));
          if (from.i) {
            const r = `for (int ${c}=${from.i}; ${to0.i ? `${c} ${cf.op} ${to0.i}` : `(double)${c} ${cf.op} ${N(to0, n)}`}; ${c}++) { ${st(n.statement)} }`;
            scope.pop();
            return r;
          }
          scope.pop();
        }
        scope.push(new Map());
        const i = n.initializer ? (ts.isVariableDeclarationList(n.initializer) ? decl(n.initializer) : ex(n.initializer).c + ";") : "";
        const c = n.condition ? B(ex(n.condition), n) : "1";
        const inc = n.incrementor ? ex(n.incrementor).c : "";
        const r = `{ ${i} for (;${c};${inc}) { ${st(n.statement)} } }`;
        scope.pop();
        return r;
      }
      if (ts.isWhileStatement(n)) return `while (${B(ex(n.expression), n)}) { ${st(n.statement)} }`;
      if (ts.isReturnStatement(n))
        return n.expression
          ? fnScope.ret
            ? `return ${N(ex(n.expression), n)};`
            : fail(n, "returns a value")
          : fnScope.ret
            ? fail(n, "empty return in a helper")
            : "return;";
      if (n.kind === K.BreakStatement && !n.label) return "break;";
      if (n.kind === K.ContinueStatement && !n.label) return "continue;";
      if (ts.isEmptyStatement(n)) return "";
      fail(n, "statement " + K[n.kind]);
    };
    return { scope, bindPattern, st, ex, N };
  }
  function helper(name, at, args) {
    const tag = args
      .map((a) => (a.sym === "state" ? "s" : a.sym === "shared" ? "b" : a.t === "arr" ? `${a.el[0]}${a.dyn ? "v" : a.len}` : "n"))
      .join("");
    const key = name + "_" + tag;
    const had = fnDone.get(key);
    if (had === "busy") fail(at, "a recursive helper");
    if (had) return had;
    fnDone.set(key, "busy");
    const f = preFn.get(name);
    let hasRet = false;
    const walk = (x) => {
      if (ts.isReturnStatement(x) && x.expression) hasRet = true;
      ts.forEachChild(x, walk);
    };
    walk(f.body);
    const rate = rated.has(name);
    const m = mk({ ret: hasRet, helper: true, rate });
    const ps = f.parameters.map((p, i) => {
      if (!ts.isIdentifier(p.name) || p.initializer) fail(p, "helper parameter");
      const a = args[i];
      if (a.sym === "state" || a.sym === "shared") {
        m.scope[0].set(p.name.text, a);
        return a.sym === "state" ? `${P}_state *s` : `${P}_shared *b`;
      }
      if (a.t === "arr") {
        m.scope[0].set(p.name.text, { t: "arr", el: a.el, len: a.dyn ? `n${i}` : a.len, dyn: a.dyn, c: `a${i}` });
        return a.dyn ? `${a.el} *a${i}, int n${i}` : `${a.el} *a${i}`;
      }
      m.scope[0].set(p.name.text, { t: "num", c: `a${i}`, lv: 1 });
      return `double a${i}`;
    });
    const cn = `${P}_h_${key}`;
    const body = m.st(f.body);
    topC.push(
      `static ${hasRet ? "double" : "void"} ${cn}(${[...(rate ? [`const ${P}_t *m`] : []), ...ps].join(",") || "void"}) { ${body} ${hasRet ? "return NAN;" : ""} }`,
    );
    const r = { name: cn, void: !hasRet, rate };
    fnDone.set(key, r);
    return r;
  }
  function compileStep(fn, body) {
    const f = parseFn(fn);
    const m = mk({ ret: false, rate: true, body });
    if (f.parameters.length) m.bindPattern(f.parameters[0].name, { t: "sym", sym: "io" });
    const code = ts.isBlock(f.body) ? m.st(f.body) : m.ex(f.body).c + ";";
    return code.replace(/\bout_(\d+)\b/g, "(*o_$1)");
  }
  const sample = compileStep(kernel.sample, false);
  const body = kernel.body ? compileStep(kernel.body, true) : "";
  // a shared table: its init function becomes C and runs once
  if (!live)
    for (const t of tables) {
      if (!t.init) continue;
      const fi = parseFn(t.init);
      const mi = mk({ ret: true, helper: true });
      fi.parameters.forEach((p, i) => mi.scope[0].set(p.name.text, { t: "num", c: `a${i}`, lv: 1 }));
      const b = ts.isBlock(fi.body) ? mi.st(fi.body) : `return ${mi.N(mi.ex(fi.body), fi.body)};`;
      topC.push(`static double ${P}_i${t.i}(double a0, double a1) { (void)a0; (void)a1; ${b} }`);
    }
  // what follows from the sample rate, in the order it is needed. Arrays of such a length lie in memory the plugin gives
  const cLate = (v) => {
    const m = mk({ helper: true, rate: true });
    if (v.localRate) m.scope[0].set(v.localRate, { t: "num", c: "m->sr" });
    if (v.context) m.scope[0].set(v.context, { t: "sym", sym: "context" });
    return N(m.ex(v.late), v.late);
  };
  // Each voice owns one state. Only one bank of shared fields is allocated per instance.
  function storage(kind, fields) {
    const initName = kind === "state" ? `${P}_INIT` : `${P}_shared_INIT`;
    const all = [...fields];
    const lengths = all.filter(([, v]) => v.dyn).map(([k, v]) => ({ c: id(k), n: `s->${v.len}`, el: v.el, len: cLate(v) }));
    const lateNums = all.filter(([, v]) => v.late && !v.dyn).map(([k, v]) => `s->${id(k)}=${cLate(v)};`);
    const decl = `typedef struct { ${all.map(([k, v]) => (v.dyn ? `${v.el} *${id(k)}; int ${v.len};` : v.t === "arr" ? `${v.el} ${id(k)}[${v.len}];` : `${v.t === "bool" ? "int" : "double"} ${id(k)};`)).join(" ") || "int unused;"} } ${P}_${kind};
static const ${P}_${kind} ${initName} = { ${all.map(([, v]) => (v.dyn ? "0, 0" : v.init)).join(", ") || "0"} };`;
    const fresh = `static void ${P}_${kind}_fresh(${P}_t *m, ${P}_${kind} *s) { (void)m; ${lengths.map((x, i) => `${x.el} *d${i}=s->${x.c}; const int l${i}=${x.n};`).join(" ")} *s=${initName}; ${lengths.map((x, i) => `s->${x.c}=d${i}; ${x.n}=l${i}; memset(d${i},0,(size_t)l${i}*sizeof *d${i});`).join(" ")} ${lateNums.join(" ")} }`;
    const room = lengths.map((x) => `n+=room_of(js_length(${x.len}),sizeof(${x.el}));`).join(" ");
    const init =
      lengths.map((x) => `s->${x.c}=(${x.el} *)(void *)mem; ${x.n}=js_length(${x.len}); mem+=room_of(${x.n},sizeof(${x.el}));`).join(" ") +
      ` ${P}_${kind}_fresh(m,s);`;
    return { decl, fresh, room, init };
  }
  const voice = storage("state", fields);
  const bank = kernel.shared ? storage("shared", shared) : undefined;
  const rateLines = rateConsts.map((x) => `m->k_${x.name}=${x.c};`).join(" ");
  const fresh = `${voice.fresh}
${bank?.fresh ?? ""}
static size_t ${P}_room(${P}_t *m, int voices, double sr) { m->sr=sr; ${rateLines} size_t n=0; ${voice.room} n*=(size_t)voices; ${bank?.room ?? ""} return n; }`;
  // ---- the C file: same block loop as the library's generated worklet
  const moved = (k) => mods.filter((x) => x.param === k);
  const parExpr = params.map((p, i) => {
    const ms = p.kind === "number" ? moved(p.key) : [];
    if (!ms.length) return `(double)m->par[${i}]`;
    const rd = (x) => `(double)m->in[${x.port}][${inputs[x.port].voices ? "voice" : "0"}][i]`;
    let sum = `(double)m->par[${i}]`;
    for (const x of ms) if (typeof x.depth === "number") sum += ` + ${num(x.depth)} * ${rd(x)}`;
    const oct = ms.filter((x) => typeof x.depth !== "number");
    return oct.length ? `(${sum}) * js_pow(2.0, ${oct.map((x) => `${num(x.depth.octaves)} * ${rd(x)}`).join(" + ")})` : sum;
  });
  const NI = Math.max(1, inputs.length),
    NO = Math.max(1, outputs.length),
    NP = Math.max(1, params.length),
    NT = tables.length;
  const frameFirst = kernel.shared || kernel.body;
  const frames = `for(int i=a;i<e;i++){ ${NT ? "tab_fi=i;" : ""}`;
  const voices = `for(int voice=0;voice<act;voice++){ ${P}_state *s=&m->st[voice]; m->live[voice]=1;`;
  const sharedPtr = bank ? `${P}_shared *b=&m->shared;` : "";
  const args = params.map((_, i) => `, double par_${i}`).join("") + outputs.map((_, i) => `, double *o_${i}`).join("");
  const results = outputs.map((_, k) => `double r${k}=0.0;`).join(" ");
  const resultArgs = outputs.map((_, k) => `,&r${k}`).join("");
  const c = `/* generated from the dsp kernel "${type}" */
${voice.decl}
${bank?.decl ?? ""}
typedef struct { float in[${NI}][MAXV][128], out[${NO}][MAXV][128], par[${NP}]; int conn[${NI}], nv, live[MAXV]; double sr${rateConsts.map((x) => `, k_${x.name}`).join("")}; ${P}_state st[${states}]; ${bank ? `${P}_shared shared;` : ""} ${NT ? `Table tab[${NT}]; ${live ? tables.map((t) => `float t${t.i}[8][${t.len}];`).join(" ") : ""}` : ""} } ${P}_t;
${tables
  .map((t) =>
    !live
      ? `static float ${P}_t${t.i}[${t.len}];`
      : `static const float ${P}_t${t.i}[${t.len}] = {${Array.from(t.data, (x) => num(x) + "f")
          .join(",")
          .replaceAll(")f", ")")}};`,
  )
  .join("\n")}
${topC.join("\n")}
${fresh}
${live ? "" : `static void ${P}_tables(void) { ${tables.map((t) => (t.init ? `for (int i = 0; i < ${t.len}; i++) { const double v = ${P}_i${t.i}((double)i, ${t.len}.0); ${P}_t${t.i}[i] = v - v == 0 ? (float)v : 0.0f; }` : "")).join(" ")} }`}
static inline void ${P}_kernel(${P}_t *m, ${P}_state *s, int voice${inputs.map((_, i) => `, double in_${i}`).join("")}${args}) {
${sharedPtr}
${sample}
}
${
  kernel.body
    ? `static inline void ${P}_body(${P}_t *m${args}) {
${sharedPtr}
${body}
}`
    : ""
}
static char *${P}_init(${P}_t *m, int voices, double sr, char *mem) { memset(m,0,sizeof *m); m->nv=voices; m->sr=sr; ${rateLines} for(int v=0;v<${states};v++){ ${P}_state *s=&m->st[v]; ${voice.init} m->live[v]=1;} ${bank ? `{ ${P}_shared *s=&m->shared; ${bank.init} }` : ""} ${params.map((p, i) => `m->par[${i}]=${num(p.default)};`).join(" ")} ${tables.map((t) => (live ? `memcpy(m->t${t.i}[0],${P}_t${t.i},sizeof ${P}_t${t.i}); tab_init(&m->tab[${t.i}],&m->t${t.i}[0][0],${t.len});` : `tab_init(&m->tab[${t.i}],${P}_t${t.i},${t.len});`)).join(" ")} return mem; }
static void ${P}_process(${P}_t *m, int act, double frame0, int n) {
  if(act<1)act=1; if(act>m->nv)act=m->nv;
  for(int v=act;v<m->nv;v++) if(m->live[v]){${P}_state_fresh(m,&m->st[v]);m->live[v]=0;}
  int a=0; while(a<n){ int e=n;
  ${NT ? `for(int t=0;t<${NT};t++){int x=tab_step(&m->tab[t],frame0+a,frame0,a,n); if(x<e)e=x;}` : ""}
  ${frameFirst ? frames : voices}
    ${frameFirst ? voices : frames}
      ${results}
      ${P}_kernel(m,s,voice${inputs.map((p, k) => `,(double)m->in[${k}][${p.voices ? "voice" : "0"}][i]`).join("")}${parExpr.map((x) => "," + x).join("")}${resultArgs});
      ${outputs.map((p, k) => (p.voices ? `m->out[${k}][voice][i]=(float)r${k};` : kernel.body ? "" : `if(voice==0) m->out[${k}][0][i]=(float)r${k};`)).join(" ")}
    }
    ${
      kernel.body
        ? `${results}
    ${P}_body(m${params.map((_, k) => `,(double)m->par[${k}]`).join("")}${resultArgs});
    ${outputs.map((p, k) => (p.voices ? "" : `m->out[${k}][0][i]=(float)r${k};`)).join(" ")}`
        : ""
    }
  }
  a=e; }
}
`;
  return { c, name: P, reports };
}

const asExpression = (fn) => {
  const t = Function.prototype.toString.call(fn).trim();
  return /^(function\b|\(|[A-Za-z_$][\w$]*\s*=>)/.test(t) ? t : `function ${t}`;
};
export { toC as kernelToC };

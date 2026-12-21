import { globSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { check } from "./local.mjs";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const schemas = "('public','torchling_governance','graphile_worker','rakazo_private')";
export async function inventory(c) {
  const tables = (
    await c.query(`SELECT n.nspname||'.'||c.relname AS name,c.relrowsecurity AS rls,c.relkind AS kind,
    jsonb_object_agg(x.op,
     CASE WHEN has_table_privilege('rakazo_app',c.oid,x.op) THEN '*'
      WHEN x.op='DELETE' THEN ''
      ELSE coalesce((SELECT string_agg(a.attname,',' ORDER BY a.attnum) FROM pg_attribute a
        WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped AND has_column_privilege('rakazo_app',c.oid,a.attnum,x.op)), '') END) AS rights
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) x(op)
 WHERE n.nspname IN ${schemas} AND c.relkind IN ('r','v','m','p','f') GROUP BY n.nspname,c.oid ORDER BY 1`)
  ).rows;
  const sequences = (
    await c.query(`SELECT n.nspname||'.'||c.relname AS name,concat_ws('.',t.relname,a.attname) AS field,
  a.attidentity<>'' AS identity,
  concat(CASE WHEN has_sequence_privilege('rakazo_app',c.oid,'USAGE') THEN 'G' END,
         CASE WHEN has_sequence_privilege('rakazo_app',c.oid,'SELECT') THEN 'S' END,
         CASE WHEN has_sequence_privilege('rakazo_app',c.oid,'UPDATE') THEN 'U' END) AS rights
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 LEFT JOIN pg_depend d ON d.objid=c.oid AND d.classid='pg_class'::regclass AND d.refclassid='pg_class'::regclass
 LEFT JOIN pg_class t ON t.oid=d.refobjid LEFT JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=d.refobjsubid
 WHERE c.relkind='S' AND n.nspname IN ${schemas} ORDER BY 1`)
  ).rows;
  const functions = (
    await c.query(`SELECT n.nspname||'.'||p.proname AS name,oidvectortypes(p.proargtypes) AS args,prosecdef AS definer,
 has_function_privilege('rakazo_app',p.oid,'EXECUTE') AS callable,
 EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public,
 pg_get_userbyid(p.proowner) AS owner,md5(p.prosrc) AS body
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ${schemas}
 AND NOT EXISTS(SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e') ORDER BY 1,2`)
  ).rows;
  const policies = (
    await c.query(`SELECT c.oid::regclass::text AS name,polname,polcmd,polroles,polpermissive,
  md5(concat_ws('/',pg_get_expr(polqual,c.oid),pg_get_expr(polwithcheck,c.oid))) AS body
 FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid ORDER BY 1,2`)
  ).rows;
  return { tables, sequences, functions, policies };
}
const ops = ["SELECT", "INSERT", "UPDATE", "DELETE"];
const code = { SELECT: "S", INSERT: "I", UPDATE: "U", DELETE: "D" };
const compact = (o) =>
  ops.map((k) => (o[k] ? code[k] + (o[k] === "*" ? "" : "⁺") : "")).join("") || "—";
function usage() {
  const schema = readFileSync(join(root, "packages/db/prisma/schema.prisma"), "utf8");
  const models = new Map();
  for (const [, model, body] of schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    const table = /@@map\("([^"]+)"\)/.exec(body)?.[1] ?? model;
    models.set(model.charAt(0).toLowerCase() + model.slice(1), "public." + table);
  }
  const refs = new Map();
  const counts = [];
  for (const [label, dir] of [
    ["A", "apps/api"],
    ["W", "apps/worker"],
    ["D", "packages/db"],
    ["P", "packages/adapters"],
  ]) {
    let count = 0;
    for (const path of globSync(dir + "/src/**/*.{ts,mts,js,mjs}", { cwd: root })) {
      const normal = path.replaceAll("\\", "/");
      if (
        /(?:\.test|\.spec|\.probe|\.eval|\.d\.ts|\/generated\/|\/__tests__\/|test-support|test-fixture)/.test(
          normal,
        )
      )
        continue;
      count++;
      const src = readFileSync(join(root, path), "utf8");
      const mark = (key, op, at) => {
        if (!refs.has(key)) refs.set(key, new Map());
        const hits = refs.get(key);
        if (!hits.has(label + op))
          hits.set(
            label + op,
            normal.split("/").at(-1) + "#" + src.slice(0, at).split("\n").length,
          );
      };
      for (const m of src.matchAll(
        /\b(from|join|insert\s+into|update|delete\s+from)\s+(?:(public|torchling_governance|graphile_worker)\.)?"?(\w+)"?/gi,
      )) {
        const op = m[1].toUpperCase().split(/\s/)[0];
        mark((m[2] ?? "public") + "." + m[3], code[op] ?? "S", m.index);
      }
      for (const m of src.matchAll(/\b(public|torchling_governance|graphile_worker)\.(\w+)\s*\(/g))
        mark(m[1] + "." + m[2], "X", m.index);
      for (const m of src.matchAll(
        /\.(\w+)\s*\.\s*(find\w+|count|groupBy|aggregate|create\w*|delete\w*|update\w*|upsert)\s*(?:<[^>]*>)?\s*\(/g,
      )) {
        const table = models.get(m[1]);
        if (!table) continue;
        const op =
          m[2] === "upsert"
            ? "SIU"
            : m[2].startsWith("create")
              ? "I"
              : m[2].startsWith("update")
                ? "U"
                : m[2].startsWith("delete")
                  ? "D"
                  : "S";
        for (const k of op) mark(table, k.toLowerCase(), m.index);
      }
    }
    counts.push(label + " " + count);
  }
  return { counts, refs };
}

export function report(before, after) {
  check(JSON.stringify(before.policies) === JSON.stringify(after.policies), "policy drift");
  check(JSON.stringify(before.sequences) === JSON.stringify(after.sequences), "sequence drift");
  const { counts, refs } = usage();
  const hits = (name, fn = false) => {
    const found = refs.get(name);
    if (!found) return "—";
    return (
      ["A", "W", "D", "P"]
        .map((x) => {
          const entries = [...found.keys()]
            .filter((k) => k.startsWith(x) && (fn ? k[1] === "X" : k[1] !== "X"))
            .sort();
          if (!entries.length) return "";
          return x + "·" + entries.map((k) => k[1]).join("") + " " + found.get(entries[0]);
        })
        .filter(Boolean)
        .join("<br>") || "—"
    );
  };
  const lines = [
    "# 实库 ACL 差异矩阵",
    "",
    "由 verify.mjs --matrix 对 PG15 隔离克隆读取。A 为 apps/api，W 为 apps/worker，D 为 packages/db，P 为 packages/adapters，扫描 src 文件数依次为 " +
      counts.join("、") +
      "。排除生成文件和测试辅助。每组只列一个命中的文件及行号。大写 SIUD 为 SQL 读、增、改、删，小写为 Prisma 委托调用，X 为函数调用。⁺ 表示只有列权限，变更栏给出新增列。星号表示整表。R 表示开启 RLS，V 表示视图。",
    "",
    "静态检索只识别字面关系和模型调用。动态表名、别名、嵌套关系、触发器、锁和冲突更新需结合 README 手工核对。命中非 pi 管理或维护代码不会据此授权。空白不证明没有调用。",
    "",
    "router_settings 的冲突更新直接绑定已核验的 adminId，updated_by 只写。available_router_models 和三张工作流表的单列更新仅用于 FOR SHARE，pi_lock_only 拒绝实际改写。current_private_coordinators 是不可直接更新的连接视图。router_plans 仅通过 pi_route_plan。详见 README。",
    "",
    "03 通过 pi_bind_project_dispatch 绑定新任务与授权，草稿生产、领取和回写各有受限入口。04 仅补申请与规格发布列，pi_publish_guard 校验申请人、管理人及当前租户。05 复用 gov_requests、gov_transition 的原授权，pi_appointment_bot 仅供原 reader 使用，保留 gov_bots 受众过滤。06 撤销 appointments、appointment_audit 的应用角色直接 SELECT，−S(*) 表示撤销整表读取。未计入 D 的成员增量。",
    "",
    "## 表与视图（" + after.tables.length + "）",
    "",
    "|关系|属性|调用线索|原权限|现权限|增量|",
    "|---|---|---|---|---|---|",
  ];
  let changed = 0;
  for (const t of after.tables) {
    const prior = before.tables.find((r) => r.name === t.name);
    check(prior && prior.rls === t.rls, "table or RLS drift");
    const delta = ops
      .filter((k) => prior.rights[k] !== t.rights[k])
      .map((k) => {
        if (!t.rights[k]) return "−" + code[k] + "(" + prior.rights[k] + ")";
        const values = t.rights[k]
          .split(",")
          .filter((v) => !prior.rights[k].split(",").includes(v));
        return code[k] + "(" + values.join(",") + ")";
      });
    if (delta.length) changed++;
    lines.push(
      `|${t.name}|${t.rls ? "R" : t.kind === "v" ? "V" : "—"}|${hits(t.name)}|${compact(prior.rights)}|${compact(t.rights)}|${delta.join("<br>") || "—"}|`,
    );
  }
  lines.push(
    "",
    "## 序列（" + after.sequences.length + "）",
    "",
    "G 为 USAGE，S 为 SELECT，U 为 UPDATE。两轮无新增序列授权，identity 隐式写入无需另授 nextval。",
    "",
    "|序列|所属列|identity|权限|",
    "|---|---|---|---|",
  );
  for (const s of after.sequences)
    lines.push(`|${s.name}|${s.field}|${s.identity ? "是" : "—"}|${s.rights || "—"}|`);
  lines.push(
    "",
    "## 非扩展函数（" + after.functions.length + "）",
    "",
    "X 为应用有效 EXECUTE，P 为 PUBLIC EXECUTE，D 为 SECURITY DEFINER。触发器函数的执行权限与直接调用能力要分别判断。",
    "",
    "|函数|属主|调用线索|原权限|现权限|变化|",
    "|---|---|---|---|---|---|",
  );
  const flags = (f) =>
    f ? [f.callable ? "X" : "", f.public ? "P" : "", f.definer ? "D" : ""].join("") || "—" : "无";
  for (const f of after.functions) {
    const old = before.functions.find((r) => r.name === f.name && r.args === f.args);
    lines.push(
      `|${f.name}(${f.args})|${f.owner}|${hits(f.name, true)}|${flags(old)}|${flags(f)}|${!old ? "新增" : old.body !== f.body ? "函数体" : "—"}|`,
    );
  }
  console.log(
    "inventory",
    after.tables.length,
    "tables/views",
    changed,
    "grants changed",
    after.sequences.length,
    "sequences",
    after.functions.length,
    "functions",
    after.policies.length,
    "policies",
  );
  if (process.argv.includes("--matrix"))
    writeFileSync(new URL("./matrix.md", import.meta.url), lines.join("\n") + "\n");
}

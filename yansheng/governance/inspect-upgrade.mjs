import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export function inspectUpgrade(cwd, oldUpstream, newUpstream, custom) {
  const git = (...args) => execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
  });
  function resolve(ref) {
    if (!ref) throw Error("Expected old upstream, new upstream and customized revision");
    return git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").trim();
  }
  const [old, next, current] = [oldUpstream, newUpstream, custom].map(resolve);
  function changed(from, to) {
    const fields = git("diff", "--no-ext-diff", "--name-status", "-z", "-M", from, to, "--").split("\0");
    fields.pop();
    const rows = [];
    for (let i = 0; i < fields.length;) {
      const status = fields[i++];
      const source = fields[i++];
      const target = status.startsWith("R") ? fields[i++] : source;
      rows.push({ status, source, target });
    }
    return rows;
  }
  const upstream = changed(old, next);
  const customization = changed(old, current);
  const localPaths = new Set(customization.flatMap(({source, target}) => [source, target]));
  const migration = /(^|\/)migrations\//;
  return {
    revisions: { old, next, current }, upstream, customization,
    candidateDifferences: changed(next, current),
    upstreamOverlaps: upstream.filter(({source,target}) => localPaths.has(source) || localPaths.has(target)),
    upstreamMigrations: upstream.filter(({source,target}) => migration.test(source) || migration.test(target)),
    reviewStatus: "requires_call_path_review",
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(inspectUpgrade(process.cwd(), ...process.argv.slice(2)), null, 2));
}

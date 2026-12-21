export type BootProfile = "development" | "demo" | "production";
export type ConfigSource = `${BootProfile}-config` | `${BootProfile}-keystore`;
export type KeyTrustDomain = `${BootProfile}-keys`;

export interface BootProvenance {
  readonly sources: readonly ConfigSource[];
  readonly keyTrustDomain: KeyTrustDomain;
}

export interface IsolationBindings {
  readonly dataSource: `${BootProfile}:data-source`;
  readonly storage: `${BootProfile}:storage`;
  readonly queue: `${BootProfile}:queue`;
  readonly modelConnector: `${BootProfile}:model`;
  readonly keyTrustDomain: KeyTrustDomain;
}

export interface BootPolicy extends IsolationBindings {
  readonly configSource: ConfigSource;
  readonly keySource: ConfigSource;
  readonly modelEndpoint: `${BootProfile}:pi`;
  readonly signingMaterial: `${BootProfile}:signer`;
}

export { bootPolicy } from "./validate.js";

export type FlagMap = Readonly<Record<string, string | boolean>>;

export type WebBundleFlags =
  | FlagMap
  | { readonly flags: FlagMap; readonly testFlags: readonly string[] };

export interface ResolvedBootConfig extends IsolationBindings {
  readonly AGENT_RUNTIME: "pi" | "scripted";
  readonly modelAdapter: "pi" | "mock" | "fake";
  readonly modelEndpoint: BootPolicy["modelEndpoint"];
  readonly signingMaterial: BootPolicy["signingMaterial"];
  readonly flags: FlagMap;
  readonly webFlags: WebBundleFlags;
}

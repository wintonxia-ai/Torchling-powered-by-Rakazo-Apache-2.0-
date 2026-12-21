import { configuration as sharedConfiguration } from "@rakazo/core/node/torchlink-assertion";

export { issueAssertion, type Scope } from "@rakazo/core/node/torchlink-assertion";
export function configuration(env = process.env) {
  return sharedConfiguration(env);
}

// Medium cases use the Easy helpers with their own state file and name prefix.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCase } from "../easy/lib.mjs";

const stateFile = path.join(path.dirname(fileURLToPath(import.meta.url)), "state.json");
export const runMd = (spec) => runCase({ ...spec, stateFile, prefix: "QA-MD" });
export * from "../easy/lib.mjs";

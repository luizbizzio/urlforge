import { readFileSync, writeFileSync } from "node:fs";
import { trainStructuredQuery } from "./query-structured-training.js";

const [corpus = "../url-atomic-corpus.json", output = "src/structured-query-model-v1.json"] = process.argv.slice(2);
const { sets } = JSON.parse(readFileSync(corpus, "utf8"));
const urls = Object.values(sets.train).flat();
const model = trainStructuredQuery(urls);
const entries = Object.entries(model).map(([name, value]) => `  ${JSON.stringify(name)}: ${JSON.stringify(value)}`);
writeFileSync(output, `{\n${entries.join(",\n")}\n}\n`);
console.log({ trainingUrls: urls.length, keys: model.keys.length, keyContexts: model.context.length });

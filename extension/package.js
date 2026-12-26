import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

// Pack a build for its store without a zip dependency: node extension/package.js [firefox]
const firefox = process.argv[2] === "firefox";
const dist = new URL(firefox ? "./dist-firefox/" : "./dist-chrome/", import.meta.url);
const store = new URL("./store/", import.meta.url);
const { version } = JSON.parse(readFileSync(new URL("manifest.json", dist), "utf8"));
const names = readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => relative(fileURLToPath(dist), join(entry.parentPath, entry.name)).replaceAll(sep, "/"))
  .sort();

const files = [], directory = [];
let offset = 0;
for (const name of names) {
  const content = readFileSync(new URL(name, dist)), data = deflateRawSync(content, { level: 9 }), path = Buffer.from(name);
  // Fields shared by the local and central headers. A fixed date keeps builds identical.
  const fields = Buffer.alloc(26);
  fields.writeUInt16LE(20, 0);
  fields.writeUInt16LE(0x0800, 2);
  fields.writeUInt16LE(8, 4);
  fields.writeUInt16LE(0x21, 8);
  fields.writeUInt32LE(crc32(content), 10);
  fields.writeUInt32LE(data.length, 14);
  fields.writeUInt32LE(content.length, 18);
  fields.writeUInt16LE(path.length, 22);
  const position = Buffer.alloc(14);
  position.writeUInt32LE(offset, 10);
  directory.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), fields, position, path);
  files.push(Buffer.from("PK\x03\x04", "latin1"), fields, path, data);
  offset += 30 + path.length + data.length;
}

const central = Buffer.concat(directory), end = Buffer.alloc(22);
end.write("PK\x05\x06", "latin1");
end.writeUInt16LE(names.length, 8);
end.writeUInt16LE(names.length, 10);
end.writeUInt32LE(central.length, 12);
end.writeUInt32LE(offset, 16);

const archive = `urlforge-${firefox ? "firefox" : "chrome"}-${version}.zip`;
mkdirSync(store, { recursive: true });
writeFileSync(new URL(archive, store), Buffer.concat([...files, central, end]));
console.log(`extension/store/${archive}: ${names.length} files`);

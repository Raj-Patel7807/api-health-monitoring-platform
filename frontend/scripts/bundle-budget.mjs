import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";

const dist = resolve("dist");
const manifest = JSON.parse(
    readFileSync(resolve(dist, ".vite/manifest.json"), "utf8"),
);
const entry = Object.keys(manifest).find(
    (key) => manifest[key].isEntry && key === "index.html",
);
if (!entry)
    throw new Error("Build PulseWatch before checking its bundle budget.");

const visited = new Set();
const initialAssets = new Set();
function addEntry(key) {
    if (visited.has(key)) return;
    visited.add(key);
    const chunk = manifest[key];
    initialAssets.add(chunk.file);
    for (const stylesheet of chunk.css ?? []) initialAssets.add(stylesheet);
    for (const imported of chunk.imports ?? []) addEntry(imported);
}
addEntry(entry);

const allCode = readdirSync(resolve(dist, "assets"))
    .filter((name) => /\.(js|css)$/.test(name))
    .map((name) => "assets/" + name);
const gzipSize = (files) =>
    [...files].reduce(
        (size, file) =>
            size + gzipSync(readFileSync(resolve(dist, file))).length,
        0,
    );

const budgets = [
    ["Initial JS and CSS (gzip)", gzipSize(initialAssets), 125],
    ["All JS and CSS chunks (gzip)", gzipSize(allCode), 195],
];
for (const [label, bytes, limit] of budgets) {
    const kib = bytes / 1024;
    console.log(`${label}: ${kib.toFixed(1)} KiB / ${limit} KiB`);
    if (kib > limit) process.exitCode = 1;
}

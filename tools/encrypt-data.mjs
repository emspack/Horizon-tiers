// Einmalige Umstellung: verschlüsselt data.json mit dem gemeinsamen Kennwort zu data.enc.
// Aufruf im Projektordner (am besten in PowerShell oder im VS-Code-Terminal, damit die Eingabe verdeckt ist):
//   node tools/encrypt-data.mjs [eingabe.json] [ausgabe.enc]
// Das Kennwort wird abgefragt und nirgends gespeichert. Danach data.json löschen (git rm data.json).
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(import.meta.url);
const HC = require("../crypto.js");
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const input = process.argv[2] || path.join(root, "data.json");
const output = process.argv[3] || path.join(root, "data.enc");

// Ohne Terminal (z. B. per Pipe): alle Zeilen einmal lesen und nacheinander ausgeben
let pipedLines = null;
async function readPipedLine(){
  if(!pipedLines){ let all = ""; process.stdin.setEncoding("utf8"); for await (const d of process.stdin) all += d; pipedLines = all.split(/\r?\n/); }
  return pipedLines.shift() ?? "";
}
// Verdeckte Eingabe im Terminal
function ask(question){
  process.stdout.write(question);
  if(!process.stdin.isTTY) return readPipedLine().then(v => { process.stdout.write("\n"); return v; });
  return new Promise(resolve => {
    const stdin = process.stdin;
    let value = "";
    stdin.setRawMode(true); stdin.setEncoding("utf8"); stdin.resume();
    const onData = ch => {
      for(const c of ch){
        if(c === "\r" || c === "\n"){ stdin.setRawMode(false); stdin.pause(); stdin.off("data", onData); process.stdout.write("\n"); return resolve(value); }
        if(c === "\u0003"){ process.stdout.write("\n"); process.exit(1); }
        if(c === "\u007f" || c === "\b"){ if(value){ value = value.slice(0, -1); process.stdout.write("\b \b"); } continue; }
        value += c; process.stdout.write("*");
      }
    };
    stdin.on("data", onData);
  });
}

const text = readFileSync(input, "utf8");
JSON.parse(text); // bricht ab, wenn die Eingabe kein gültiges JSON ist

const password = await ask("Gemeinsames Kennwort (mindestens 12 Zeichen): ");
if(password.length < 12){ console.error("Abbruch: Kennwort zu kurz."); process.exit(1); }
if(await ask("Kennwort wiederholen: ") !== password){ console.error("Abbruch: Eingaben stimmen nicht überein."); process.exit(1); }

const access = await HC.create(password);
const file = await HC.encrypt(access, text);
if((await HC.open(password, file)).text !== text){ console.error("Abbruch: Prüfung der Verschlüsselung fehlgeschlagen."); process.exit(1); }
writeFileSync(output, file);
console.log(`Geschrieben: ${output}`);
console.log("Jetzt data.json löschen (git rm data.json) und data.enc committen.");

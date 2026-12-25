// Verschlüsselung der Daten mit dem gemeinsamen Kennwort.
// AES-256-GCM, Schlüssel per PBKDF2-SHA256 aus dem Kennwort abgeleitet.
// Dateiformat data.enc: {"v":1,"iter":600000,"salt":"<b64>","iv":"<b64>","ct":"<b64>"}
// Läuft im Browser (window.HC) und in Node (require), siehe tools/encrypt-data.mjs.
(function(root){
  const c = root.crypto, enc = new TextEncoder(), dec = new TextDecoder();
  const ITER = 600000;
  const SESSION = "horizonAccess"; // Freigabe im Tab (sessionStorage)

  const b64 = bytes => { let s = ""; for(const b of new Uint8Array(bytes)) s += String.fromCharCode(b); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), ch => ch.charCodeAt(0));
  const newSalt = () => b64(c.getRandomValues(new Uint8Array(16)));

  async function deriveKey(password, salt, iter = ITER){
    const base = await c.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
    return c.subtle.deriveKey({name:"PBKDF2", hash:"SHA-256", salt:unb64(salt), iterations:iter},
      base, {name:"AES-GCM", length:256}, true, ["encrypt","decrypt"]);
  }
  const exportKey = async key => b64(await c.subtle.exportKey("raw", key));
  const importKey = raw => c.subtle.importKey("raw", unb64(raw), "AES-GCM", true, ["encrypt","decrypt"]);

  // Text verschlüsseln, liefert den Inhalt von data.enc (JSON-Text). Jedes Mal neue IV.
  async function encrypt(access, text){
    const iv = c.getRandomValues(new Uint8Array(12));
    const ct = await c.subtle.encrypt({name:"AES-GCM", iv}, access.key, enc.encode(text));
    return JSON.stringify({v:1, iter:access.iter, salt:access.salt, iv:b64(iv), ct:b64(ct)});
  }
  // Inhalt von data.enc entschlüsseln. Wirft bei falschem Schlüssel.
  async function decrypt(key, file){
    const f = typeof file === "string" ? JSON.parse(file) : file;
    return dec.decode(await c.subtle.decrypt({name:"AES-GCM", iv:unb64(f.iv)}, key, unb64(f.ct)));
  }
  // Mit Kennwort öffnen: liefert {key, salt, iter, text}. Wirft bei falschem Kennwort.
  async function open(password, file){
    const f = JSON.parse(file);
    const key = await deriveKey(password, f.salt, f.iter);
    return {key, salt:f.salt, iter:f.iter, text: await decrypt(key, f)};
  }
  // Neuen Zugang (neues Salt) für ein neues Kennwort erzeugen
  async function create(password){ const salt = newSalt(); return {key: await deriveKey(password, salt), salt, iter:ITER}; }

  // Freigabe im Tab: Schlüssel und Zeitpunkt der Einwilligung, gelöscht beim Schließen des Tabs
  async function saveSession(access, consent){
    const old = readSession();
    sessionStorage.setItem(SESSION, JSON.stringify({key: await exportKey(access.key), salt:access.salt, iter:access.iter,
      consent: consent || (old && old.consent) || new Date().toISOString()}));
  }
  function readSession(){ try { return JSON.parse(sessionStorage.getItem(SESSION)); } catch(e){ return null; } }
  async function loadSession(){
    const s = readSession();
    if(!s || !s.key || !s.consent) return null;
    return {key: await importKey(s.key), salt:s.salt, iter:s.iter};
  }
  function logout(){ try { sessionStorage.removeItem(SESSION); } catch(e){} location.replace("index.html"); }

  const HC = {ITER, SESSION, b64, unb64, deriveKey, encrypt, decrypt, open, create, saveSession, readSession, loadSession, logout};
  if(typeof module !== "undefined" && module.exports) module.exports = HC; else root.HC = HC;
})(globalThis);

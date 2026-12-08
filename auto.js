/* auto.js — تجهيز مسودة طلب تلقائية للنواقص (لا يرسل شيئاً أبداً) */
import { getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, setDoc, addDoc, onSnapshot, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, tries = 100) {
  for (let i = 0; i < tries; i++) { const v = fn(); if (v) return v; await sleep(100); }
  return null;
}
const app = await waitFor(() => { try { return getApp(); } catch { return null; } });
const ready = await waitFor(() => $("s-order") && $("s-home") && $("orderText"));
if (!app || !ready) throw new Error("not ready");
const auth = getAuth(app), db = getFirestore(app);

$("s-home").insertAdjacentHTML("afterbegin", `<div class="box hide" id="autoDraft"><h2>🤖 مسودة طلب تلقائية</h2><p class="sub" id="autoMsg"></p><button id="autoOpen">فتح المسودة ومراجعتها</button></div>`);
$("s-order").querySelector(".box").insertAdjacentHTML("afterbegin", `<label style="display:flex;gap:8px;align-items:center;font-weight:500;margin-bottom:10px"><input type="checkbox" id="autoOn" style="width:auto"> تجهيز مسودة طلب تلقائياً عند وجود نقص</label>`);

let uid = null, meds = [], limits = {}, gotM = false, gotL = false, unsubs = [], timer = null, busy = false, draft = "";
const norm = s => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
const keyOf = m => String(m.barcode || "").trim() || norm(m.name);
const idOf = k => "p_" + String(k).replace(/[\/.]/g, "-");
const daysLeft = x => { const t = new Date(); t.setHours(0,0,0,0); return Math.round((new Date(x + "T00:00:00") - t) / 86400000); };

function shortages() {
  const g = {};
  meds.forEach(m => {
    const k = keyOf(m); if (!k || !m.expiry) return;
    const x = g[k] || (g[k] = { key: k, name: m.name, form: m.form || "", stock: 0 });
    if (daysLeft(m.expiry) >= 0) x.stock += (+m.qty) || 1;
  });
  return Object.values(g).map(x => {
    const l = limits[idOf(x.key)] || limits[idOf(norm(x.name))] || {};
    x.min = +l.min || 0; x.target = +l.target || 0;
    x.need = (x.min > 0 && x.stock < x.min) ? Math.max(x.target, x.min) - x.stock : 0;
    return x;
  }).filter(x => x.need > 0);
}

function localOrder(lines) {
  const out = ["طلب تجهيز أدوية", "التاريخ: " + new Date().toISOString().slice(0, 10), ""];
  lines.forEach((l, i) => out.push(`${i + 1}) ${l.name}${l.form ? " (" + l.form + ")" : ""} — ${l.qty}`));
  out.push("", "يرجى تأكيد التوفر وموعد التسليم. شكراً لكم.");
  return out.join("\n");
}

async function run() {
  if (!uid || !gotM || !gotL || busy) return;
  busy = true;
  try {
    const low = shortages(), banner = $("autoDraft");
    if (!low.length) { banner.classList.add("hide"); return; }
    const sref = doc(db, "users", uid, "settings", "autoOrder");
    const s = (await getDoc(sref)).data() || {};
    $("autoOn").checked = s.enabled !== false;
    if (s.enabled === false) { banner.classList.add("hide"); return; }
    const sig = low.map(x => x.key + ":" + x.need).sort().join("|");
    if (s.sig === sig && s.orderId) {
      const o = await getDoc(doc(db, "pharmacies", uid, "orders", s.orderId));
      draft = o.exists() ? (o.data().text || "") : "";
    } else {
      const lines = low.map(x => ({ name: x.name, form: x.form, qty: x.need }));
      let text = localOrder(lines);
      const A = await waitFor(() => window.__drugAI, 30);
      if (A && A.on) {
        try {
          const t = (await A.ask(`المذخر: غير محدد\nالأصناف: ${JSON.stringify(lines)}\nملاحظات: لا توجد`, A.SYS_ORDER)).trim();
          if (lines.every(l => t.includes(l.name) && t.includes(String(l.qty)))) text = t;
        } catch {}
      }
      const r = await addDoc(collection(db, "pharmacies", uid, "orders"), { distributor: "", lines, text, status: "draft", auto: true, sig, createdAt: serverTimestamp() });
      await setDoc(sref, { sig, orderId: r.id, enabled: true }, { merge: true });
      draft = text;
    }
    $("autoMsg").textContent = `تم تجهيز مسودة بـ ${low.length} أصناف ناقصة. لم يُرسل شيء، راجعها ثم أرسلها بنفسك.`;
    banner.classList.remove("hide");
  } catch (e) { /* تجاهل */ }
  finally { busy = false; }
}
const schedule = () => { clearTimeout(timer); timer = setTimeout(run, 2000); };

$("autoOpen").onclick = () => {
  $("orderText").value = draft;
  $("orderText").classList.remove("hide"); $("orderActs").classList.remove("hide");
  $("orderMsg").textContent = "هذه مسودة تلقائية، راجعها وعدّلها قبل الإرسال.";
  document.querySelector('#nav [data-go="order"]').click();
};
$("autoOn").onchange = async () => {
  if (!uid) return;
  try { await setDoc(doc(db, "users", uid, "settings", "autoOrder"), { enabled: $("autoOn").checked }, { merge: true }); } catch {}
  if ($("autoOn").checked) schedule(); else $("autoDraft").classList.add("hide");
};

onAuthStateChanged(auth, u => {
  unsubs.forEach(f => f()); unsubs = []; meds = []; limits = {}; gotM = gotL = false;
  uid = u ? u.uid : null; $("autoDraft").classList.add("hide");
  if (!u) return;
  unsubs.push(onSnapshot(collection(db, "users", uid, "medicines"), s => { meds = s.docs.map(d => d.data()); gotM = true; schedule(); }, () => {}));
  unsubs.push(onSnapshot(collection(db, "users", uid, "limits"), s => { limits = {}; s.docs.forEach(d => limits[d.id] = d.data()); gotL = true; schedule(); }, () => {}));
});

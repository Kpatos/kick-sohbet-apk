// Pencere "Üstte tut" ile taşınsa da erişebilmek için referansları baştan al
const el = {};
document.querySelectorAll("[id]").forEach(e => el[e.id] = e);

const API = "https://web.kick.com/api/v1/realtime";
const oku = (k, v) => { try { return JSON.parse(localStorage.getItem(k)) ?? v; } catch { return v; } };
const yaz = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

const yediTv = new Map(), kickIfade = new Map();
let oda = 0, yetkili = false, yanit = null, nesil = 0, ws, zamanlayici, tazele, bekleme = 1000;
let slug = "", rozetler = [], mod = {}, takip = true, canli = false;

const durum = t => el.durum.textContent = t;

async function json(url, secenek) {
  const r = await fetch(url, secenek);
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}
const post = (url, body) => json(url, { method: "POST", credentials: "omit",
  headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) });

async function baslat(ad, elleId) {
  const n = ++nesil;
  clearTimeout(zamanlayici); clearTimeout(tazele); ws?.close();
  slug = ad; yaz("kanal", ad);
  el.liste.textContent = ""; rozetler = []; mod = {}; canli = false; bekleme = 1000;
  el.elle.hidden = true; oda = 0; yetkili = false; yanitla(null); el.menu.hidden = true; el.metin.disabled = el.gonderBtn.disabled = true; basligiCiz(); durum("Kanal bilgisi alınıyor…");
  let kanalId, odaId, yayinciId;
  yediTv.clear(); kickIfade.clear();
  try {
    if (elleId) [kanalId, odaId] = elleId;
    else {
      const k = await json(`https://kick.com/api/v2/channels/${encodeURIComponent(ad)}`, { credentials: "include" });
      if (n !== nesil) return;
      kanalId = k.id; odaId = k.chatroom.id; yayinciId = k.user_id;
      canli = !!k.livestream;
      rozetler = (k.subscriber_badges || []).slice().sort((a, b) => a.months - b.months);
      const c = k.chatroom;
      mod = { yavas: c.slow_mode ? c.message_interval : 0, takipci: c.followers_mode ? c.following_min_duration : null };
    }
  } catch (e) {
    if (n !== nesil) return;
    el.elle.hidden = false;
    el.apiLink.href = `https://kick.com/api/v2/channels/${encodeURIComponent(ad)}`;
    return durum("Kanal alınamadı: " + e.message);
  }
  basligiCiz();
  oda = odaId; yazmayiAc(n, ad);
  await ifadeleriYukle(n, ad, yayinciId);
  if (n !== nesil) return;
  try { // son mesajlar (olmazsa sorun değil)
    const g = await json(`https://kick.com/api/v2/channels/${kanalId}/messages`, { credentials: "include" });
    if (n !== nesil) return;
    (g.data?.messages || []).slice().sort((a, b) => new Date(a.created_at) - new Date(b.created_at)).forEach(mesaj);
  } catch {}
  if (n === nesil) baglan(n, kanalId, odaId);
}

async function baglan(n, kanalId, odaId) {
  const yeniden = () => {
    if (n !== nesil) return;
    clearTimeout(tazele); clearTimeout(zamanlayici);
    zamanlayici = setTimeout(() => baglan(n, kanalId, odaId), bekleme);
    bekleme = Math.min(bekleme * 2, 60000);
  };
  try {
    durum("Bağlanılıyor…");
    const clientId = crypto.randomUUID();
    const c = await post(`${API}/channels/${kanalId}/chat/connection`,
      { client: { id: clientId, type: "web" }, capabilities: { accepted_providers: [{ provider: "centrifugo" }] } });
    const url = c.data.connections.find(x => x.provider === "centrifugo").credentials.url;
    const tokenAl = async () => (await post(`${API}/auth/connection`, { client_id: clientId })).data.token;
    const token = await tokenAl();
    if (n !== nesil) return;
    const s = ws = new WebSocket(url);
    let id = 1;
    const gonder = o => s.readyState === 1 && s.send(JSON.stringify(o));
    const yenilemeKur = ttl => { if (ttl) tazele = setTimeout(async () => {
      try { gonder({ id: ++id, refresh: { token: await tokenAl() } }); } catch {} }, Math.max(ttl - 120, 30) * 1000); };
    s.onopen = () => gonder({ id, connect: { token, name: "js" } });
    s.onclose = e => { if (n === nesil) { durum(`Bağlantı koptu (${e.code}), tekrar denenecek…`); yeniden(); } };
    s.onmessage = e => {
      if (n !== nesil) return;
      for (const satir of String(e.data).split("\n")) {
        if (!satir.trim()) continue;
        if (satir.trim() === "{}") { s.send("{}"); continue; }
        let m; try { m = JSON.parse(satir); } catch { continue; }
        if (m.error) { durum("Kick hatası: " + m.error.code + " " + m.error.message); if (m.id === 1) s.close(); }
        if (m.connect) {
          bekleme = 1000; durum("Bağlandı: " + slug); yenilemeKur(m.connect.ttl);
          for (const kanal of [`chatrooms.${odaId}.v2`, `chatroom_${odaId}`, `channel.${kanalId}`])
            gonder({ id: ++id, subscribe: { channel: kanal } });
        }
        if (m.refresh) yenilemeKur(m.refresh.ttl);
        if (m.push?.disconnect) s.close();
        const z = m.push?.pub?.data;
        if (z?.event) {
          try { olay(z.event.split("\\").pop(), typeof z.data === "string" ? JSON.parse(z.data) : z.data); }
          catch (hata) { console.warn(z.event, hata); }
        }
      }
    };
  } catch (e) { durum("Bağlanamadı: " + e.message); yeniden(); }
}

function olay(ad, d) {
  if (ad === "ChatMessageEvent") mesaj(d);
  else if (ad === "MessageDeletedEvent") isaretle(x => x.dataset.id === d.message?.id);
  else if (ad === "UserBannedEvent") isaretle(x => x.dataset.kim === d.user?.username);
  else if (ad === "ChatroomClearEvent") el.liste.textContent = "";
  else if (ad === "ChatroomUpdatedEvent") {
    mod = { yavas: d.slow_mode?.enabled ? d.slow_mode.message_interval : 0,
            takipci: d.followers_mode?.enabled ? d.followers_mode.min_duration : null };
    basligiCiz();
  }
  else if (ad === "StreamerIsLive") { canli = true; basligiCiz(); }
  else if (ad === "StopStreamBroadcast") { canli = false; basligiCiz(); }
}
const isaretle = f => [...el.liste.children].filter(f).forEach(x => x.classList.add("silindi"));

function yeni_(tag, sinif, metin) {
  const e = document.createElement(tag);
  if (sinif) e.className = sinif;
  if (metin != null) e.textContent = metin;
  return e;
}

const CHIP = { broadcaster: ["#ff4d4d", "YY"], moderator: ["#53fc18", "M"], vip: ["#ff8ad8", "V"], og: ["#00e5ff", "OG"],
  verified: ["#1ec8ff", "✓"], founder: ["#ffd000", "K"], sub_gifter: ["#c58bff", "H"], subscriber: ["#ffa53d", "A"], staff: ["#fff", "K"] };

function rozet(b) {
  if (b.type === "subscriber") {
    const r = rozetler.filter(x => x.months <= (b.count || 1)).pop();
    if (r?.badge_image?.src) { const i = yeni_("img", "rozet"); i.src = r.badge_image.src; i.title = b.text || ""; return i; }
  }
  const [renk, harf] = CHIP[b.type] || ["#999", "•"];
  const s = yeni_("span", "chip", harf); s.style.background = renk; s.title = b.text || b.type; return s;
}

// [emote:123:isim] biçimindeki ifadeleri resme çevirir
function icerik(hedefEl, metin) {
  const re = /\[emote:(\d+):([^\]]*)\]/g;
  let son = 0, m;
  while ((m = re.exec(metin))) {
    baglantilar(hedefEl, metin.slice(son, m.index));
    const i = yeni_("img"); i.src = `https://files.kick.com/emotes/${m[1]}/fullsize`; i.alt = i.title = m[2];
    hedefEl.append(i); son = re.lastIndex;
  }
  baglantilar(hedefEl, metin.slice(son));
}

// 7TV ifadeleri düz yazı olarak gelir (ör. KEKW); kelimeyi resme çeviririz
function baglantilar(hedefEl, metin) {
  metin.split(/(\s+)/).forEach(kelime => {
    const id = yediTv.get(kelime);
    if (!id) return linkler(hedefEl, kelime);
    const i = yeni_("img"); i.src = `https://cdn.7tv.app/emote/${id}/2x.webp`; i.alt = i.title = kelime;
    hedefEl.append(i);
  });
}

function linkler(hedefEl, metin) {
  metin.split(/((?:https?:\/\/|www\.)[^\s<]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|tv|gg|io|me|be|ly|co|tr)\b(?:\/[^\s<]*)?)/gi).forEach((p, i) => {
    if (!(i % 2)) return hedefEl.append(p);
    const a = yeni_("a", "", p);
    a.href = /^https?:/i.test(p) ? p : "https://" + p;
    a.target = "_blank"; a.rel = "noopener noreferrer";
    hedefEl.append(a);
  });
}

function mesaj(d) {
  const kim = d.sender?.username || "?", kimlik = d.sender?.identity || {};
  let meta = d.metadata;
  if (typeof meta === "string") { try { meta = JSON.parse(meta); } catch { meta = null; } }
  const kutu = yeni_("div", "m");
  kutu.dataset.id = d.id; kutu.dataset.kim = kim;
  if (meta?.original_sender) {
    const t = (meta.original_message?.content || "").replace(/\[emote:\d+:([^\]]*)\]/g, "$1");
    kutu.append(yeni_("div", "yanit", `╭ Yanıt: @${meta.original_sender.username}: ${t}`));
  }
  const saat = new Date(d.created_at || Date.now()).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
  kutu.append(yeni_("span", "saat", saat), ...(kimlik.badges || []).map(rozet));
  const ad = yeni_("span", "ad", kim); ad.style.color = kimlik.color || "#53fc18";
  ad.onclick = () => menuAc(d.id, d.sender);
  kutu.append(ad, ": ");
  icerik(kutu, d.content || "");
  if (slug && (d.content || "").toLowerCase().includes("@" + slug.toLowerCase())) kutu.classList.add("etiket");
  ekle(kutu);
}

function suz(x) { x.hidden = !x.textContent.toLocaleLowerCase("tr").includes(el.ara.value.toLocaleLowerCase("tr")); }
function ekle(x) {
  suz(x); el.liste.append(x);
  while (el.liste.children.length > 400) el.liste.firstChild.remove();
  if (takip) enAlta();
}
const enAlta = () => el.liste.scrollTop = el.liste.scrollHeight;

function basligiCiz() {
  el.baslik.textContent = slug ? slug + (canli ? " (canlı)" : "") : "Sohbet";
  const p = [];
  if (mod.yavas) p.push(`Yavaş: ${mod.yavas} sn`);
  if (mod.takipci != null) p.push(`Takipçi: ${mod.takipci} dk`);
  el.modlar.textContent = p.join(", ");
}

el.baglan.onsubmit = e => { e.preventDefault(); const a = el.kanal.value.trim().replace(/.*kick\.com\//, "").replace(/\/.*/, ""); if (a) baslat(a.toLowerCase()); };
el.elle.onsubmit = e => { e.preventDefault(); const k = +el.kanalId.value, o = +el.odaId.value; if (k && o) baslat(slug, [k, o]); };
el.araBtn.onclick = () => { el.ara.hidden = !el.ara.hidden; if (el.ara.hidden) el.ara.value = ""; else el.ara.focus(); [...el.liste.children].forEach(suz); };
el.ara.oninput = () => [...el.liste.children].forEach(suz);
el.liste.onscroll = () => { takip = el.liste.scrollHeight - el.liste.scrollTop - el.liste.clientHeight < 40; el.asagi.hidden = takip; };
el.asagi.onclick = () => { takip = true; el.asagi.hidden = true; enAlta(); };

let pip;
el.ustte.onclick = async () => {
  if (pip) return pip.close();
  if (!window.documentPictureInPicture) return durum("Tarayıcı desteklemiyor. PowerToys ile Win+Ctrl+T kullanabilirsin.");
  try {
    const p = await documentPictureInPicture.requestWindow({ width: 400, height: 700 });
    const css = p.document.createElement("link"); css.rel = "stylesheet"; css.href = new URL("chat.css", location.href).href;
    p.document.head.append(css);
    pip = p; p.document.body.append(el.app); el.ustte.textContent = "Ana pencere";
    p.addEventListener("pagehide", () => { document.body.prepend(el.app); el.ustte.textContent = "Üstte tut"; pip = null; if (takip) enAlta(); });
  } catch (e) { durum("Üstte tutulamadı (" + e.message + "). PowerToys: Win+Ctrl+T"); }
};

el.kanal.value = oku("kanal", "");

// ---- Yazma ve moderasyon: tarayıcıdaki kendi Kick oturumunla, yalnızca kick.com'a ----
async function oturum() {
  if (window.Android) return Android.sessionToken() || null; // telefon uygulaması
  const c = await chrome.cookies.get({ url: "https://kick.com", name: "session_token" });
  return c ? decodeURIComponent(c.value) : null;
}

async function kick(yol, method = "GET", body) {
  const t = await oturum();
  if (!t) throw new Error("kick.com'da giriş yapmamışsın");
  const r = await fetch("https://kick.com/api/v2" + yol, { method, credentials: "include",
    headers: { authorization: "Bearer " + t, accept: "application/json", "content-type": "application/json", "x-app-platform": "web" },
    body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || j.status?.message || "HTTP " + r.status);
  return j;
}

async function yazmayiAc(n, ad) {
  const t = await oturum();
  if (n !== nesil) return;
  el.metin.disabled = el.gonderBtn.disabled = !t;
  el.metin.placeholder = t ? "Mesaj gönder" : "Yazmak için kick.com'da giriş yap, sonra tekrar Bağlan";
  if (!t) return;
  try {
    const ben = await kick(`/channels/${encodeURIComponent(ad)}/me`);
    if (n === nesil) yetkili = !!(ben.is_moderator || ben.is_broadcaster || ben.is_super_admin);
  } catch (e) { console.warn("Yetki okunamadı", e); }
}

function yanitla(h) {
  yanit = h;
  el.yanitBar.hidden = !h;
  if (h) { el.yanitKime.textContent = `Yanıt: @${h.sender.username}: ${h.content}`; el.metin.focus(); }
}

const bans = () => `/channels/${encodeURIComponent(slug)}/bans`;
const banla = kim => kick(bans(), "POST", { permanent: true, banned_username: kim, reason: null });
const sustur = (kim, dk) => kick(bans(), "POST", { permanent: false, banned_username: kim, duration: dk, reason: null });
const banKaldir = kim => kick(`${bans()}/${encodeURIComponent(kim)}`, "DELETE");

async function yap(is, tamam) {
  try { await is(); durum(tamam); return true; }
  catch (e) { durum("Olmadı: " + e.message); return false; }
}

function menuAc(mesajId, sender) {
  const kim = sender.username;
  el.menu.textContent = "";
  el.menu.append(yeni_("b", "", kim));
  const dugme = (yazi, is, onayIste) => {
    const b = yeni_("button", onayIste ? "tehlike" : "", yazi);
    b.type = "button";
    b.onclick = () => {
      // Ban için ikinci tıklama onaydır
      if (onayIste && !b.dataset.onay) { b.dataset.onay = 1; b.textContent = "Emin misin? Tekrar bas"; return; }
      el.menu.hidden = true; is();
    };
    el.menu.append(b);
  };
  const metin = [...el.liste.children].find(x => x.dataset.id === mesajId);
  dugme("Yanıtla", () => yanitla({ id: mesajId, sender, content: metin?.textContent.split(": ").slice(1).join(": ") || "" }));
  dugme("Profil", () => window.open(`https://kick.com/${encodeURIComponent(sender.slug || kim)}`, "_blank", "noopener"));
  if (yetkili) {
    dugme("Mesajı sil", () => yap(() => kick(`/chatrooms/${oda}/messages/${mesajId}`, "DELETE"), "Mesaj silindi"));
    for (const [yazi, dk] of [["1 dk", 1], ["10 dk", 10], ["1 saat", 60], ["1 gün", 1440]])
      dugme("Sustur " + yazi, () => yap(() => sustur(kim, dk), `${kim} susturuldu (${yazi})`));
    dugme("Banla", () => yap(() => banla(kim), kim + " banlandı"), true);
    dugme("Banı kaldır", () => yap(() => banKaldir(kim), kim + " banı kaldırıldı"));
  }
  dugme("Kapat", () => {});
  el.menu.hidden = false;
}

el.yanitIptal.onclick = () => yanitla(null);
el.yaz.onsubmit = async e => {
  e.preventDefault();
  const yazi = el.metin.value.trim();
  if (!yazi || !oda || el.gonderBtn.disabled) return;
  const [komut, hedefAd = "", sure] = yazi.split(/\s+/);
  const kim = hedefAd.replace(/^@/, "");
  let is, tamam = "Gönderildi";
  if (["/ban", "/unban", "/timeout"].includes(komut)) {
    if (!kim) return durum("Kullanım: " + komut + " kullanıcıadı" + (komut === "/timeout" ? " dakika" : ""));
    if (komut === "/ban") is = () => banla(kim);
    else if (komut === "/unban") is = () => banKaldir(kim);
    else is = () => sustur(kim, Math.min(Math.max(parseInt(sure) || 5, 1), 10080));
    tamam = `${komut} ${kim} uygulandı`;
  } else {
    // Kick ifadesinin adını yazdıysan Kick'in anladığı biçime çevir (7TV'ninkiler yazı olarak kalır)
    const icerikMetni = yazi.split(/(\s+)/).map(k => !yediTv.has(k) && kickIfade.has(k) ? `[emote:${kickIfade.get(k)}:${k}]` : k).join("");
    const govde = { content: icerikMetni, type: "message", message_ref: String(Date.now()) };
    if (yanit) Object.assign(govde, { type: "reply", metadata: {
      original_message: { id: yanit.id, content: yanit.content },
      original_sender: { id: yanit.sender.id, username: yanit.sender.username } } });
    is = () => kick(`/messages/send/${oda}`, "POST", govde);
  }
  el.gonderBtn.disabled = true;
  if (await yap(is, tamam)) { el.metin.value = ""; yanitla(null); }
  el.gonderBtn.disabled = false;
};

async function ifadeleriYukle(n, ad, yayinciId) {
  const al = url => json(url, { signal: AbortSignal.timeout(5000) }).catch(e => (console.warn(url, e), null));
  const [genel, kanal, kickSet] = await Promise.all([
    al("https://7tv.io/v3/emote-sets/global"),
    yayinciId ? al(`https://7tv.io/v3/users/kick/${yayinciId}`) : null,
    al(`https://kick.com/emotes/${encodeURIComponent(ad)}`)
  ]);
  if (n !== nesil) return;
  // Kanalın seti geneli ezer
  for (const e of [...(genel?.emotes || []), ...(kanal?.emote_set?.emotes || [])]) yediTv.set(e.name, e.id);
  for (const grup of Array.isArray(kickSet) ? kickSet : [])
    for (const e of grup.emotes || []) kickIfade.set(e.name, e.id);
}

// ---- Telefon uygulaması (APK) ----
if (window.Android) {
  el.ustte.hidden = true;     // "Üstte tut" telefonda anlamsız
  el.giris.hidden = false;    // yerine "Giriş" düğmesi
  el.giris.onclick = () => Android.login();
}

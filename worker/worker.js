// 簡譜辨識代理（Cloudflare Worker）
// 站長的 Gemini API 金鑰放在 Worker secret（GEMINI_API_KEY），訪客不需要、也看不到金鑰。
// 安全設計：辨識 prompt 固定寫在這裡，不接受前端傳入任意 prompt，
// 避免代理被拿去當免費的通用 LLM 介面盜用站長額度。
//
// 環境變數（wrangler.toml [vars] 或 Dashboard 設定）：
//   ALLOWED_ORIGIN   允許的網站來源，逗號分隔，如 https://你的帳號.github.io
//   GEMINI_MODEL     模型，預設 gemini-2.5-flash
//   DAILY_CAP        每日辨識段數上限，預設 300
//   PER_IP_PER_MIN   每 IP 每分鐘上限，預設 20
//   MAX_IMAGE_BYTES  單段圖片 base64 長度上限，預設 4000000
// Secret（wrangler secret put <名稱>）：
//   GEMINI_API_KEY   站長自己的 Gemini API 金鑰
//   INVITE_CODE      邀請碼（站長自訂）：設定後，只有帶正確 X-Invite-Code header
//                    的請求才能辨識，避免陌生人消耗站長額度；未設定則任何人都能辨識（不建議）
// 可選 KV binding：RATE_KV（綁定後每日計數跨 isolate 精確計算；未綁定用記憶體計數，僅供粗略防護）

const PROMPT = `你是簡譜（數字譜）辨識專家。圖片是簡譜的一部分（可能只是整頁的上半部或下半部）。
請仔細辨識，規則：
- 右手（主旋律）在上、左手（伴奏）在下；綠色文字是和弦記號（如 6m、4maj7、5）。
- 每個小節左上角淡淡的小數字是小節編號，務必讀出並填入 number；真的看不到才填 null。
- 段落標題（如前奏、主歌、副歌、間奏、尾奏）填入該段第一小節的 section，其餘小節 section 填空字串。
- 音符：d 是音階數字 1-7，0 是休止符；o 是高低音點（數字上方一點=+1、兩點=+2，下方一點=-1、兩點=-2，無點=0）；
  a 是升降記號（♯=+1、♭=-1、無=0）；b 是時值拍數（以四分音符=1 拍：數字下無線=1、一條底線=0.5、兩條=0.25、
  附點乘 1.5、數字後每個「—」加 1 拍；例如 5— 是 2 拍，5——— 是 4 拍）。
- 只辨識完整可見的小節；被圖片邊緣切掉一半的小節不要輸出。
- 若看得到曲名、副標題、調性（如 1=C）、拍速（如 ♩=76）、拍號（如 4/4），一併填入；看不到填 null。
只輸出 JSON，不要任何說明文字，格式：
{"title":null,"subtitle":null,"keyName":null,"tempo":null,"timeNum":null,"timeDen":null,
 "measures":[{"number":1,"section":"","chord":"6m","rh":[{"d":5,"o":1,"a":0,"b":1}],"lh":[{"d":6,"o":-1,"a":0,"b":2}]}]}`;

// 記憶體限流（每個 isolate 各自計算，粗略防護；精確每日上限請綁 KV）
const ipHits = new Map(); // ip -> [timestamps]
let memDay = '', memCount = 0;

function corsHeaders(env, request) {
  const allowed = (env.ALLOWED_ORIGIN || '*').split(',').map(s => s.trim()).filter(Boolean);
  const origin = request.headers.get('Origin') || '';
  const allow = allowed.includes('*') ? '*' : (allowed.includes(origin) ? origin : allowed[0]);
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Invite-Code',
    'Vary': 'Origin'
  };
}
function json(env, request, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(env, request) }
  });
}
function originAllowed(env, request) {
  const allowed = (env.ALLOWED_ORIGIN || '*').split(',').map(s => s.trim()).filter(Boolean);
  if (allowed.includes('*')) return true;
  const origin = request.headers.get('Origin') || '';
  return allowed.includes(origin);
}
async function checkDailyCap(env) {
  const cap = Number(env.DAILY_CAP || 300);
  const today = new Date().toISOString().slice(0, 10);
  if (env.RATE_KV) {
    const key = 'count:' + today;
    const count = Number(await env.RATE_KV.get(key) || 0);
    if (count >= cap) return false;
    await env.RATE_KV.put(key, String(count + 1), { expirationTtl: 172800 });
    return true;
  }
  if (memDay !== today) { memDay = today; memCount = 0; }
  if (memCount >= cap) return false;
  memCount++;
  return true;
}
/* 邀請碼比對（長度不同也走完整迴圈，避免以回應時間猜測） */
function inviteCodeOk(env, request) {
  const expected = env.INVITE_CODE || '';
  if (!expected) return true; // 未設定邀請碼：開放辨識（README 建議站長設定）
  const given = request.headers.get('X-Invite-Code') || '';
  let diff = given.length ^ expected.length;
  const len = Math.max(given.length, expected.length);
  for (let i = 0; i < len; i++) {
    diff |= (given.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
  }
  return diff === 0;
}
function checkIpRate(env, request) {
  const limit = Number(env.PER_IP_PER_MIN || 20);
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const now = Date.now();
  const hits = (ipHits.get(ip) || []).filter(t => now - t < 60000);
  if (hits.length >= limit) return false;
  hits.push(now);
  ipHits.set(ip, hits);
  return true;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(env, request) });
    }
    const url = new URL(request.url);
    if (request.method !== 'POST' || url.pathname !== '/recognize') {
      return json(env, request, 404, { error: '只接受 POST /recognize' });
    }
    if (!originAllowed(env, request)) {
      return json(env, request, 403, { error: '來源未被允許' });
    }
    if (!inviteCodeOk(env, request)) {
      const given = request.headers.get('X-Invite-Code');
      return json(env, request, 401, {
        error: given
          ? '邀請碼不正確，請確認後重新輸入，或向站長索取邀請碼。'
          : '需要邀請碼才能使用辨識功能，請向站長索取邀請碼後輸入。',
        code: 'INVITE_REQUIRED'
      });
    }
    if (!env.GEMINI_API_KEY) {
      return json(env, request, 500, { error: '站長尚未設定 GEMINI_API_KEY secret' });
    }
    if (!checkIpRate(env, request)) {
      return json(env, request, 429, { error: '請求太頻繁，請稍等一分鐘再試' });
    }

    let body;
    try { body = await request.json(); }
    catch (e) { return json(env, request, 400, { error: '請求格式錯誤（需 JSON）' }); }

    const image = body && body.image;
    const mimeType = (body && body.mimeType) || 'image/jpeg';
    if (typeof image !== 'string' || !image) {
      return json(env, request, 400, { error: '缺少 image（base64）' });
    }
    if (!/^image\/(jpeg|png|webp)$/.test(mimeType)) {
      return json(env, request, 400, { error: '不支援的圖片格式' });
    }
    const maxBytes = Number(env.MAX_IMAGE_BYTES || 4000000);
    if (image.length > maxBytes) {
      return json(env, request, 413, { error: '圖片太大，請縮小後再上傳' });
    }
    if (!(await checkDailyCap(env))) {
      return json(env, request, 429, { error: '今日辨識額度已用完，請明天再來（站長免費額度有限）' });
    }

    const model = env.GEMINI_MODEL || 'gemini-2.5-flash';
    const upstream = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/' +
        encodeURIComponent(model) + ':generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
        body: JSON.stringify({
          contents: [{
            parts: [
              { text: PROMPT },
              { inline_data: { mime_type: mimeType, data: image } }
            ]
          }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0 }
        })
      }
    );
    if (!upstream.ok) {
      let detail = '';
      try { const e = await upstream.json(); detail = (e.error && e.error.message) || ''; } catch (_) {}
      const status = upstream.status === 429 ? 429 : 502;
      return json(env, request, status, {
        error: upstream.status === 429
          ? '辨識服務額度暫時用完，請稍後再試'
          : '辨識服務錯誤' + (detail ? '：' + detail : '')
      });
    }
    const data = await upstream.json();
    const text = (((data.candidates || [])[0] || {}).content || {}).parts
      ?.map(p => p.text || '').join('') || '';
    try {
      const result = JSON.parse(text.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim());
      return json(env, request, 200, { result });
    } catch (e) {
      return json(env, request, 502, { error: '辨識結果格式異常，請重試這一段' });
    }
  }
};

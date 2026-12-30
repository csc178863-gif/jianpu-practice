# 簡譜練習空間 🎹

上傳拍照的簡譜，AI 辨識成可彈奏的譜面；可以**消主旋律**（留伴奏練右手）或**消伴奏**（留主旋律練左手），像簡譜 App 一樣練習鋼琴。

純靜態網站（HTML/CSS/JS，無建置步驟），可直接部署到 GitHub Pages。辨識透過站長部署的 Cloudflare Worker 代理，**訪客不需要填任何 API 金鑰**；站長可設定邀請碼，**只有拿到邀請碼的朋友能使用站長的辨識額度**，其他人只能播放示範譜。

## 功能

- **上傳辨識**：一次選多頁、也可分次累加選取；每頁切上／下兩段逐段辨識，即時顯示進度（已完成 X/Y 頁、目前小節數、等待時間），失敗自動重試、跳過後可按「繼續辨識」續跑。
- **順序不用排**：辨識會讀譜上淡淡的小節編號，自動組裝、合併重疊小節、跳過重複頁，並提醒缺少哪幾小節。
- **譜面**：右手在上、左手在下、綠色和弦、段落跳轉列（前奏／主歌／副歌…）、移調、拍速調整、簡譜／原圖切換。
- **練習播放**：平台鋼琴實錄取樣（有重錘感）、消主旋律／消伴奏、左右手音量、節拍器、預備拍、段落／全曲循環、目前小節高亮跟隨。只有主旋律加和弦的譜，會依和弦自動生成伴奏。
- **修正編輯**：點音符即可改數字、高低音點、升降記號、時值，自動儲存。
- **譜庫**：收藏、重新命名、刪除；譜保存在訪客自己的瀏覽器（IndexedDB），不上傳到任何伺服器。內建示範譜《小星星》與《蝶戀》（64 小節）可立即播放練習。

## 訪客使用方式

1. 打開站長分享的連結（可能附邀請碼，見下方），點「＋ 上傳簡譜」。
2. 選擇簡譜照片（可分次選，順序不用排），按「開始辨識」。若跳出邀請碼輸入框，輸入站長給你的邀請碼即可，輸入一次就會記住。
3. 辨識完成後按播放練習；辨識有誤的地方用「✏️ 編輯」點音符修正。

不需要註冊、不需要金鑰。沒有邀請碼也可以播放內建示範譜，只是不能辨識新譜。

## 站長部署（一次性）

架構：GitHub Pages 放前端，Cloudflare Worker 當辨識代理。站長的 Gemini API 金鑰放在 Worker 的 secret 裡，訪客看不到、也不用填；**辨識的額度與費用算站長的**，免費額度用完當天就辨識不了（Worker 有每日上限保護，見下）。

### 1. 申請免費 Gemini API 金鑰

到 [Google AI Studio](https://aistudio.google.com/apikey) 登入，點「Create API key」。免費方案有每日請求上限（依模型而定），個人分享給朋友用通常足夠；一首 64 小節的譜約需 16 段辨識請求。

### 2. 部署 Cloudflare Worker 代理

需要免費的 Cloudflare 帳號與 Node.js：

```bash
cd worker
# 先編輯 wrangler.toml：把 ALLOWED_ORIGIN 改成你的 GitHub Pages 網域
#   例：ALLOWED_ORIGIN = "https://你的帳號.github.io"
npx wrangler login
npx wrangler secret put GEMINI_API_KEY   # 貼上你的 Gemini 金鑰（不會進版控）
npx wrangler secret put INVITE_CODE      # 自己想一組邀請碼貼上（不會進版控）
npx wrangler deploy
```

**邀請碼很重要**：設定後，只有帶正確邀請碼的請求才能辨識，只有你分享邀請碼的朋友會消耗你的額度；不設定 `INVITE_CODE` 的話，任何人打開網站都能辨識、用你的額度（不建議）。邀請碼外流或想換一組時，重新 `npx wrangler secret put INVITE_CODE` 貼上新碼即可，舊碼立刻失效，朋友重新輸入新碼就好。

部署後會得到類似 `https://jianpu-recognize.你的帳號.workers.dev` 的網址。

Worker 內建防護（`worker/worker.js`，參數在 `wrangler.toml`）：

- 邀請碼門控：設定 `INVITE_CODE` secret 後，辨識請求必須帶正確邀請碼，否則回 401
- 只允許 `ALLOWED_ORIGIN` 來源呼叫（CORS + 來源檢查）
- 每 IP 每分鐘請求上限、每日總段數上限（`DAILY_CAP`，預設 300 段）
- 單段圖片大小上限
- 辨識 prompt 固定在 Worker 內，不接受前端傳入，避免代理被當免費通用 LLM 盜用額度
- 可選綁定 KV（`RATE_KV`）讓每日計數更精確，說明見 `wrangler.toml` 註解

### 3. 填入代理網址

編輯根目錄 `config.js`：

```js
window.JIANPU_CONFIG = {
  RECOGNITION_PROXY_URL: 'https://jianpu-recognize.你的帳號.workers.dev'
};
```

### 4. 部署到 GitHub Pages

1. 把整個專案推上 GitHub repo。
2. Repo → Settings → Pages → Source 選 `Deploy from a branch`，分支選 `main`、目錄選 `/ (root)`。
3. 等一兩分鐘，網站會出現在 `https://你的帳號.github.io/repo名稱/`。
4. 確認 `worker/wrangler.toml` 的 `ALLOWED_ORIGIN` 是 `https://你的帳號.github.io`（只填網域）；改過要重新 `npx wrangler deploy`。

本機預覽：`python3 -m http.server 8000` 後開 `http://localhost:8000`（辨識代理的 `ALLOWED_ORIGIN` 需另加 `http://localhost:8000` 才能在本機測辨識）。

### 5. 分享給朋友

把邀請碼附在連結後面分享，朋友打開就會自動存好邀請碼、不用手動輸入：

```
https://你的帳號.github.io/jianpu-practice/?code=你的邀請碼
```

（repo 名稱不同就換成你的 repo 名稱。）也可以只給網站連結、另外告訴朋友邀請碼，他第一次辨識時輸入一次即可。邀請碼存在朋友瀏覽器的 localStorage，可在右上角 ⚙️ 查看、修改或清除。

## 進階：自備金鑰（可選）

訪客若想用自己的 Gemini 金鑰（例如站長當天額度用完），點網站右上角 ⚙️ 填入即可，金鑰只存在該瀏覽器的 localStorage，照片改由瀏覽器直接送 Google。清除金鑰後回到站長代理。

## 隱私說明

- 譜庫（辨識結果、原圖、修正）只存在訪客瀏覽器的 IndexedDB，不會上傳。
- 辨識時，簡譜照片會送到站長的 Cloudflare Worker，再轉送 Google Gemini 辨識；Worker 不保存照片，只做轉送與額度計數。
- 站長的 API 金鑰與邀請碼只存在 Cloudflare secret，不會出現在前端程式碼或 repo 裡。請勿把金鑰或邀請碼寫進 `config.js` 或任何檔案提交到 GitHub；邀請碼只透過分享連結（`?code=`）或口頭告訴朋友，朋友的瀏覽器存下後會把網址上的邀請碼清掉。

## 已知限制

- 辨識品質取決於照片清晰度與 Gemini 模型能力：高低音點、底線時值、切分音最容易錯，請用編輯模式修正；正拍、光線均勻的照片辨識較準。
- 免費額度有限：站長的 Gemini 免費額度與 Worker 每日上限用完，當天就無法辨識（已辨識的譜仍可正常播放練習）。
- 辨識佇列存在瀏覽器記憶體：辨識中途重新整理頁面，未完成的段落需重新加入照片（已完成的小節會保留，重複頁會自動跳過）。
- 鋼琴取樣由公開 CDN 載入，離線或 CDN 不可用時自動改用合成音。

## 音源出處

鋼琴取樣：[Salamander Grand Piano](https://archive.org/details/SalamanderGrandPianoV3)（Yamaha C5 實錄，作者 Alexander Holm，CC BY 3.0），經 Tone.js 公開 CDN（`tonejs.github.io/audio/salamander/`）載入。

## 授權

MIT License，見 [LICENSE](LICENSE)。

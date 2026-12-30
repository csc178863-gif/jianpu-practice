// 站長設定：部署好 Cloudflare Worker 代理（見 worker/ 與 README）後，
// 把 Worker 的網址填在這裡，訪客就能直接上傳辨識，不需要填任何 API 金鑰。
// 例：RECOGNITION_PROXY_URL: 'https://jianpu-recognize.你的帳號.workers.dev'
// 留空時，訪客需在設定裡自備 Gemini API 金鑰（進階模式）。
window.JIANPU_CONFIG = {
  RECOGNITION_PROXY_URL: 'https://jianpu-practice.csc178863.workers.dev'
};

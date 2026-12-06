# 台股智能盯盤與低基期選股助手

基於 React + Vite + Tailwind CSS 的深色看盤風格響應式網頁應用，串接 Google Apps Script (GAS) Web App 與 TradingView Advanced Real-Time Chart，支援手機單手操作與桌面瀏覽。

## 功能特色

- **我的追蹤與技術圖表**：
  - 自選股卡片清單（上市 `TSE` / 上櫃 `OTC`、現價、進場／停利／停損價位、與目標價距離百分比、備註）。
  - 到價警示徽章（停損紅、停利綠、進場藍）與已通知狀態一鍵「重置提醒」。
  - 內嵌 TradingView 深色繁體中文日線 K 線圖（含 MA 均線與成交量），自動對應 `TWSE:` / `TPEX:` 代號。
  - 下單前「防衝動 3 題檢查表」折疊區塊，建立交易紀律。
- **低基期潛力股名單**：
  - 顯示盤後篩出的低基期轉強標的（收盤價、漲跌幅、量能倍數、20日位階%、三大法人買賣超、參考防守價）。
  - 支援「一鍵加入追蹤」（自動帶入參考防守價為停損價）與「查看 K 線圖」。
- **篩選條件與通知設定**：
  - 線上開關盤中到價提醒、設定收件信箱與低基期選股門檻，即時寫回 Google 試算表。

## 本地開發

```bash
npm install
npm run dev
```

## 環境變數（選填）

預設已內建 GAS Web App API 網址，如需覆蓋可於 `.env` 或 Vercel 專案環境變數設定：

```env
VITE_GAS_API_URL=https://script.google.com/macros/s/.../exec
```

## 部署至 Vercel

1. 將此專案推送至 GitHub `main` 分支。
2. 至 Vercel 匯入此 GitHub 倉庫，Framework Preset 選擇 **Vite**。
3. 直接點擊 Deploy 即可完成部署（已內建 `vercel.json` SPA Rewrite 設定）。

# API 與未來 ESP32 契約

基底網址 `http://127.0.0.1:3000`。v2.3.1 延續伺服器端登入及權限。寫入使用 `Content-Type: application/json`，上限 16 KiB；回應為 UTF-8 JSON，不使用快取。本版限本機教學，跨電腦共用與 HTTPS 暫緩。

## 訊號模擬路由（v2.3.0）

`node scripts/start-presentation.js`／`報告展示.cmd` 啟動 `http://127.0.0.1:3001/presentation`。日常模式的模擬API回404。模擬服務使用獨立SQLite及 `pump_presentation_session` Cookie；人員session、同源、CSRF、角色檢查不變。health/state包含presentationMode。護理員可讀，所有情境控制僅管理員。

- `GET /api/presentation`：回傳scenarioId、cursor、version（模擬版本）、businessRevision（業務版本）、deviceId、deviceIds、device、samples、prediction、run及journey。樣本含deviceId；兩台同行各保存三閘道樣本，畫面曲線顯示首台的同行數列。journey含需求病房／數量、source、requestId、deviceIds、phase、direction、recommendation、blocked。source固定teaching_simulation、bleConfirmed固定false。
- `POST /api/presentation/control`：JSON例如 `{ "action":"reserve", "expectedVersion":2, "expectedRevision":0 }`。版本均使用最新快照。只接受action、scenarioId、expectedVersion、expectedRevision；不能從此接口指定病房、設備、RSSI或來源。

| action | 條件與結果 |
| --- | --- |
| select | scenarioId為stationary／move／lost或loan-a／loan-two／loan-b／loan-interrupted／loan-shortage。建立新輪次；整合情境先建立需求，不自動預約、不重設設備。 |
| recommend | new／recommended／shortage可用；由既有recommend依當前設備、登錄位置、保留量重新計算，保存推薦設備版本。 |
| reserve | recommended才可；沿用reserveDevices再次檢查推薦／設備版本／保留量，新增真實模擬庫預約及署名事件。 |
| pickup／cancel | reserved才可；所有設備沿用transitionDevice。取件完成才允許播放。 |
| next | 前進一秒；整合情境需inuse且每台仍屬這筆借用。寫入固定模擬樣本；null不補值，結尾不再新增。 |
| reset | 純訊號另開一輪。整合情境僅inuse可重播當前去程／回程，重置該段游標與樣本，不新增預約。 |
| returnTrip | 去程播放結束且仍inuse，切換回程、游標歸零；去程樣本保留於leg=0。 |
| return | 回程播放結束後才可，按原服務歸還來源病房，狀態cleaning。 |
| clean | cleaning才可，按原服務清潔；不補登人工位置。 |
| resetDevices | 管理員明確還原模擬設備；需expectedRevision，沿用resetDemo，結束進行中借還但保留帳號與歷史，重新建立當前情境輪次。 |

所有操作都需要expectedVersion；recommend／reserve／pickup／cancel／returnTrip／return／clean及resetDevices另需expectedRevision。過期版本或非法階段回409，錯誤／多餘參數回400；不自動重送。整合步驟在同一IMMEDIATE交易內呼叫原服務的SAVEPOINT，任一設備失敗整筆回滾。位置推估不觸發借還、人工位置登錄或BLE接收。最多保存20輪模擬樣本，業務歷史不受此上限刪除。規則與資料表見 [操作指南](PRESENTATION-GUIDE.md)。

## 登入與授權

靜態登入畫面、`GET /api/health`、`POST /api/auth/login` 不需要登入；其餘資料 API 都需要有效 `pump_session` Cookie。寫入另需 `X-CSRF-Token`，由登入或 session 查詢回傳，僅保留於前端記憶體。

| 方法／路徑 | 輸入／輸出 |
| --- | --- |
| POST `/api/auth/login` | body 為 username、password；成功 200 回 user、csrfToken、expiresAt，並以 Set-Cookie 設定隨機 session。錯誤帳號／密碼統一 401，10 次失敗後當前服務對該來源暫停登入 1 分鐘，回 429。 |
| GET `/api/auth/session` | 回 user、csrfToken、expiresAt；無效、停用或過期回 401。 |
| POST `/api/auth/logout` | body `{}` 並附 CSRF；刪除伺服器 session、清除 Cookie，立即失效。 |

user 僅含 id、username、displayName、role、ward、isDemo；不含密碼雜湊。expiresAt 是 UTC epoch 毫秒，期限 8 小時，不滑動延長。Cookie 為 HttpOnly、SameSite=Strict、Path=/；本機 HTTP 預設沒有 Secure，未來 HTTPS 可用 COOKIE_SECURE=1。session token 不以 JSON 回傳，SQLite 僅存其 SHA-256 雜湊。

教學帳號：admin、nurse-a、nurse-b、nurse-c；公開教學密碼皆為 `PumpDemo2026!`。密碼資料僅存 scrypt 雜湊，參數 N=32768、r=8、p=3，每帳號獨立 salt。

管理員可操作全部病房及所有原有流程。護理員可讀全部資料；只可替自己的 ward 預約，並對 usedBy 屬於自己的設備執行 pickup、cancel、return。歸還目的地可依原流程選既有病房；不能藉此歸還其他病房正借用的設備。clean、fixed、torepair、manual-location、demo/reset 僅限管理員。權限從資料庫重新讀取，不採信 body 中的 user、role、created_by 或 actor。

寫入在讀取 request body 後再次驗證 session，避免等待內容期間已登出或過期卻繼續寫入。Cookie 過期、角色變更或 CSRF 不符時，前端重新取得身分或要求登入，禁止自動重送先前操作。

## API 一覽

| 方法 | 路徑 | 功能 |
| --- | --- | --- |
| GET | `/api/health` | SQLite 服務健康狀態及教學／BLE 停用標記 |
| POST | `/api/auth/login` | 登入公開教學帳號 |
| GET | `/api/auth/session` | 驗證並取得目前登入資訊 |
| POST | `/api/auth/logout` | 立即撤銷目前 session |
| GET | `/api/state?target=A&qty=1&crossOnly=false` | 同一讀取快照中的設備、病房、距離、統計、推薦、版本、最近 200 筆事件及總筆數 |
| GET | `/api/recommendation?target=A&qty=1&crossOnly=false` | 單獨取得後端推薦與可送出的設備編號／版本 selection |
| POST | `/api/reservations` | 交易內重新推薦、檢查來源和版本後預約；成功 201 |
| POST | `/api/devices/:id/actions/:action` | 執行合法的狀態轉換；成功 200 |
| POST | `/api/devices/:id/manual-location` | 人工位置歷史新增，業務狀態不變；成功 201 |
| GET | `/api/reservations?limit=200&before=2` | 預約歷史及各設備明細；before 為預約單號的數字部分，依新到舊分頁 |
| GET | `/api/events?limit=200&before=10` | 事件歷史；before 為事件 id，依新到舊分頁 |
| POST | `/api/demo/reset` | 版本吻合才重設共用展示資料，保留歷史 |
| GET | `/api/ble/contract` | 未來 ESP32 接收契約、欄位、啟用前需求 |
| POST | `/api/ble/observations` | **接收停用**；未登入 401、CSRF 不符 403，通過既有保護後仍回 501，不儲存內容 |

`target` 僅 A／B／C，`qty` 僅整數 1～5，`crossOnly` 查詢參數僅 true／false。分頁 limit 為 1～200；`nextBefore` 不為 null 時可用來讀下一頁。事件及預約歷史不因清潔或重設而消失。

state 新增 user、sessionExpiresAt；事件新增 actorId、actorName；預約歷史新增 created_by、creator_name、creatorName（供顯示）。原有空署名顯示「舊版紀錄」，不補造帳號。新種子事件的 actorName 是「系統初始化」，不是人員。

## 建立預約

先 GET 推薦，取回 selection，然後提交：

```json
{
  "target": "A",
  "qty": 1,
  "crossOnly": false,
  "devices": [{ "id": "P07", "version": 0 }]
}
```

這是乾淨種子資料的範例；請使用 GET 實際回傳版本，不要固定填 0。

成功：

```json
{
  "requestId": "R-001",
  "deviceIds": ["P07"],
  "source": "C",
  "target": "A",
  "revision": 1
}
```

後端不信任瀏覽器的推薦選擇。必須符合當下重新計算結果、狀態、位置與保留量；任何一台失敗，整筆不成立。

## 狀態轉換

| action | 允許來源 | 結果 | JSON |
| --- | --- | --- | --- |
| pickup | reserved | inuse | `{ "version": 1 }` |
| cancel | reserved | avail | `{ "version": 1 }` |
| return | inuse | cleaning | `{ "version": 2, "ward": "A" }` |
| clean | cleaning | avail | `{ "version": 3 }` |
| fixed | repair | cleaning | `{ "version": 0 }` |
| torepair | avail | repair | `{ "version": 0 }` |

例如 `POST /api/devices/P07/actions/pickup`。版本須使用最新 API 回應值。歸還只改帳上病房，不改位置；清潔完成也只有登錄位置吻合時才納入該病房可用數。

## 人工登錄

`POST /api/devices/P07/manual-location`：

```json
{ "area": "A 病房", "version": 2 }
```

area 僅 A 病房、B 病房、C 病房、走廊、清潔室、維修室。時間由伺服器產生；來源固定 manual；拒絕 body 中的 source、bleConfirmed 欄位。此操作新增歷史、更新設備版本，但不自動取件或歸還。

資料快照中的 `loc`、`locTime`、`locSource` 取自最新人工／種子歷史，`bleConfirmed` 固定 false。`locMatchesWard` 僅表示字面登錄區域與帳上病房相符，不代表硬體量測。

## 重設

`POST /api/demo/reset`：

```json
{ "expectedRevision": 5 }
```

僅管理員，必須是最新全域版本。所有設備回種子狀態；有效預約標記取消，有效借用標記已結束；保留帳號、原單與明細、所有事件和位置歷史。單號繼續遞增。前端在提交前明示共享影響。

## 錯誤格式

```json
{
  "error": {
    "code": "STALE_DEVICE",
    "message": "P07 已被其他操作更新，請依最新資料重試。"
  }
}
```

400 參數／格式錯誤、401 未登入／失效／錯誤密碼、403 跨來源／CSRF／角色或病房越權、404 資源不存在、405 方法錯誤、409 過期版本／不合法狀態／推薦變更／供應不足、413 太大、415 非 JSON、429 登入失敗過多、501 BLE 尚未實作、503 SQLite 忙碌。409 後先重新 GET，再讓使用者確認；不自動替換設備或重送預約。

## ESP32／BLE：韌體已撰寫，接收尚未啟用

保留路徑 `POST /api/ble/observations`。未來預定欄位如下；**沒有範例訊號產生器，也不會把下列格式當作本階段實測資料送出**。

| 欄位 | 未來規格 |
| --- | --- |
| observationId | UUID，閘道產生；去重、防重放 |
| gatewayId | 已登錄並具權限的 ESP32 閘道編號 |
| deviceId | 已登錄的設備編號，需建立廣播識別與設備對照 |
| rssi | 整數 -127～0 dBm，只是觀測強度 |
| observedAt | 帶時區的 ISO 8601 觀測時間 |
| receivedAt | 由伺服器接收時產生，不由閘道指定 |

啟用前需完成閘道驗證與授權、HTTPS、時間偏差規則、觀測去重、速率限制、硬體實測與位置模型校準。觀測只寫 `ble_observations`，不覆寫人工表。只有後續經實測和品質規則驗證的位置結果，才可能標示為 BLE 已確認。

目前 `501 BLE_NOT_IMPLEMENTED` 明確告知未開放；因此本階段不是 ESP32 端到端整合，也沒有 BLE 定位準確度結果。

### Arduino 韌體與欄位對應（v2.1.0）

標籤及閘道以同一 PumpProtocol 1.0.0 定義 Service UUID 與 4-byte payload，廣播總長 25 bytes；僅 P01～P10。詳見 [韌體格式與編譯說明](../firmware/README.md)。

| 欄位 | 韌體來源／規則 |
| --- | --- |
| observationId | 真正觀測取出佇列時產生 UUID v4，該筆重試不更換 |
| gatewayId | 設定範本 GW-A；未來 GW-B／GW-C，不直接當作設備病房 |
| deviceId | 從正確 UUID、版本 1 與長度 4 的廣播解析 P01～P10 |
| rssi | 真正 BLE callback 的 getRSSI()，檢查整數 -127～0；沒有掃描結果不產生資料 |
| observedAt | callback 當下時間，必須先收到真實 SNTP 同步通知；UTC ISO 8601 + Z，未同步捨棄 |

預設 ENABLE_UPLOAD=false；無硬體只編譯及執行編譯期純函式斷言，測試資料不送往正式 DB。最多 16 筆佇列加 1 筆待處理、保存 60 秒；HTTP 最多 3 次，重送同一 JSON。401／403／501 視為未接收，停止上傳；202／重新導向也不當成已收件。200／201／204 只表示 HTTP 收件，不能標示位置確認。

### 未來獨立閘道驗證設計（本版未實作）

1. 管理員另行登錄 gatewayId 與允許的硬體，發給每台閘道獨立高熵金鑰，伺服器僅保存金鑰雜湊、啟停、輪替與撤銷狀態，不使用人員帳密或 session。
2. 在有 HTTPS 的專用機器驗證層檢查 `Authorization: Bearer <gateway token>`，金鑰必須綁定 body 的 gatewayId；禁止用 A 閘道金鑰冒用 B。網站 session／CSRF 保護繼續使用原機制。
3. 驗證已登錄設備、RSSI、時區／時間偏差、內容大小／速率；以 observationId 唯一性去重，同 ID 不同內容拒絕；記錄 receivedAt 及接收稽核。
4. 只保存 ble_observations，不覆寫人工位置、不自動改設備借用狀態。完成真實硬體與品質規則驗證後才另行設計位置推估。

目前伺服器**沒有**上述 Bearer 驗證入口，韌體內只有未來傳輸介面。不得將管理員帳密、Cookie、CSRF 或人員 session 放到 ESP32，也不能為方便測試移除現有保護。

ESP32 的 127.0.0.1 是板子自身；未來網址應是後端電腦的網路位址。本階段仍只監聽 127.0.0.1，未調整防火牆、對外監聽或部署。HTTPS 模式要求設定 CA，沒有跳過憑證驗證；HTTP 需另行顯式開啟，並不是本版已完成的整合。

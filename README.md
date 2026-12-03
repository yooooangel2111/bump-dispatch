# 智慧醫療設備定位與調度系統

## 快速開始（Windows／macOS／Linux 通用）

不用先安裝任何東西。啟動器會先找電腦上的 Node.js 24+；沒有的話，自動從 nodejs.org 下載官方可攜版 Node.js 24.23.0 到 `tools/runtime/`，並核對 SHA-256（只在第一次需要網路，不改系統、不需管理員權限）。

1. 在 GitHub 按綠色 **Code → Download ZIP**，完整解壓（或 `git clone`）。
2. 依電腦雙擊：

| 電腦 | 雙擊這個檔案 | 第一次被擋時 |
| --- | --- | --- |
| Windows 10/11（64 位元） | `START-Windows.cmd` | SmartScreen 按「其他資訊 → 仍要執行」 |
| macOS（Apple 晶片或 Intel） | `START-Mac.command` | 按右鍵 → 打開；或在終端機執行 `bash START-Mac.command` |
| Linux | 終端機執行 `bash tools/run.sh` | — |

3. 選單輸入 `1` 啟動網站，瀏覽器會自動開啟 `http://127.0.0.1:3000`（3000 被占用時自動改用下一個空閒埠，以視窗顯示的網址為準）。
   - `2` 訊號模擬（預設 3001，獨立資料庫）　`3` 備份資料庫　`4` 執行全部 79 項測試
4. 教學帳號：`admin`、`nurse-a`、`nurse-b`、`nurse-c`；密碼 `PumpDemo2026!`。
5. 使用時保持視窗開啟，按 **Ctrl+C** 停止。

第一次啟動會自動建立 `data/pump-dispatch.sqlite` 教學資料庫（資料庫不放在 GitHub，各人資料各自獨立）。

> 手機／平板無法直接執行這個網站（它需要 Node.js 伺服器）。要讓任何裝置用瀏覽器開啟，需要另外部署到雲端主機並加上 HTTPS，見 [部署要求](docs/DEPLOYMENT-REQUIREMENTS.md)。
>
> `啟動網站.cmd`、`報告展示.cmd` 是原本的 Windows 啟動檔（需自行安裝 Node.js 24），保留不變；`RELEASE-MANIFEST.json` 記錄的是 v2.3.1 原始 ZIP 交付內容。

以使用者提供的 `pump-dispatch.html` 為基礎，保留深藍頁首、病房看板、護理站調度／設備管理頁籤、推薦說明、操作表格、右側事件紀錄與原有響應式 CSS，將資料與業務邏輯移到 Node.js／SQLite。

推薦區以摘要卡片呈現：推薦病房、設備、數量與展示步行時間分欄顯示，原因縮成一句；完整病房比較、詳細原因及調度規則可按需展開。

**本專案全部是教學展示資料。尚未完成 BLE 定位；沒有購買、連接硬體，也沒有產生假 BLE 訊號。** 可用數依設備狀態及人工／教學登錄位置計算；畫面不以「現場可用」宣稱已確認實際位置。

## v2.3.1 文件交付（2026-12-03）

2026-12-03 已依使用者指示解除文件凍結，功能保持v2.3.0，文件／交付版本更新為v2.3.1。

- [專案製作簡介摘要 PDF](docs/pump-dispatch-專案製作簡介摘要.pdf)：12頁、六部分；其中6頁以BLE識別、掃描、時間、佇列、重試及教學位置推估為核心。
- [完整專案與程式碼圖解](docs/完整專案與程式碼圖解.pdf)：逐檔索引與全部程式分段圖，含訊號模擬、整合借用及巢狀交易；實際頁數與覆蓋數見GUIDE-COVERAGE.json。
- [一頁版本簡介](docs/版本更新簡介.pdf)：啟動、公開教學帳號與本版交付重點。

摘要與完整圖解分開保存。全部程式圖取自最終來源並附行號；畫面來自獨立QA教學庫。摘要來源見SUMMARY-COVERAGE.json，逐頁檢查見PDF-VERIFICATION.json。

## 既有：v2.3.0 借用與搬運連動（2026-12-02）

訊號模擬新增五個整合情境：A借1台、A借2台、B跨病房借1台、搬運中斷訊恢復、A需求3台不足。按「取得推薦 → 確認預約 → 確認取件並搬運」，由既有後端演算法決定來源與實際設備，再播放對應路線的RSSI。可接著回程搬運、確認歸還與清潔；另保留三個純訊號情境。

仍從 `報告展示.cmd`／`START-PRESENTATION.cmd` 啟動，以admin登入。所有借還只影響模擬專用資料庫；訊號不寫入人工位置或BLE表。切換情境不會清除先前借用；需要回復初始設備時，按「還原模擬設備」並確認，帳號及歷史仍保留。操作指南見 [PRESENTATION-GUIDE.md](docs/PRESENTATION-GUIDE.md)。當時依指示暫緩圖解；本次v2.3.1已統一更新。

## 既有：v2.2.1 文案收尾（2026-12-02）

介面名稱改為「訊號模擬」，移除網站內的報告講稿、教學提示橫幅、來源標籤及BLE確認欄；講稿只放在外部[操作指南](docs/PRESENTATION-GUIDE.md)。功能、演算法、登入與資料隔離不變，啟動檔與API不更名。當時圖解維持原版；本次v2.3.1已更新。

## 既有：訊號模擬（v2.2.0，2026-12-01）

雙擊 `報告展示.cmd`，開啟 `http://127.0.0.1:3001/presentation`，以 admin／PumpDemo2026! 操作「停留C」「C移往A」「訊號消失」。提供病房示意圖、三閘道RSSI曲線、播放／暫停／逐秒／2倍及追溯。**全部是固定教學情境資料，非 BLE 實測，不發射無線訊號。**

使用獨立 `data/presentation.sqlite` 與 `pump_presentation_session` Cookie，不改日常資料或登入。推估不寫人工位置或BLE表；接收仍停用。按「設備借還」可在展示庫示範原有推薦與借還。含Node安裝包另提供 `START-PRESENTATION.cmd`。講稿、資料表及程式說明見 [報告展示指南](docs/PRESENTATION-GUIDE.md)。

## 目前交付範圍（2026-12-01 更新）

**使用者已將跨電腦共用與 HTTPS 改為暫緩，不再作為本次本機版的完工條件。** 網站維持在使用者自己的電腦執行，預設使用 `http://127.0.0.1:3000`；同一台電腦可以用不同瀏覽器登入及同步。朋友取得 ZIP 後在自己的電腦啟動，使用的是各自獨立的資料庫，不會自動共用資料。暫緩方案留存於 [部署要求](docs/DEPLOYMENT-REQUIREMENTS.md)。

目前版本為 v2.3.1，保留 Windows 啟動檔、快速使用指南、完整圖解 PDF 與逐檔覆蓋核對表，新增獨立報告展示。實際驗收及未完成的瀏覽器品牌檢查見 [測試報告](docs/TEST-REPORT.md)；範圍見 [本機版收尾要求](docs/LOCAL-FINALIZATION-REQUIREMENTS.md)。

**本次已授權統一更新完整圖解書及製作摘要。** GUIDE-STATUS.json記錄本版完成狀態；舊版v2.1.1僅留作歷史對照，不作新版覆蓋證據。下方功能章節保留其原始版本，v2.3.1不新增硬體或部署功能。

## 這一版新增：ESP32 Arduino 韌體（v2.1.0）

新增 BLE 設備識別標籤與病房掃描閘道兩份 Arduino 程式，使用固定 ESP32 核心、共用 25-byte 廣播格式、有界佇列、真正時間同步及有限重試。上傳預設關閉，後端接收仍停用；不改網站的登入、角色或 CSRF 保護。

兩份韌體已實際編譯成功，32 項 C++ 編譯期斷言及 53 項網站測試全數通過；尚未燒錄或實測。編譯用的 Flash／靜態 RAM 與真正執行時用量不同，詳見驗證報告。

目標為經典 ESP32-WROOM-32／4 MB、FQBN `esp32:esp32:esp32:PartitionScheme=huge_app`，Arduino CLI 1.3.1、核心 `esp32:esp32@2.0.17`。不是支援所有 ESP32 型號。設定、每個韌體檔案解說、編譯指令及未來硬體步驟見 [firmware/README.md](firmware/README.md)，實際結果見 [編譯報告](firmware/verification/BUILD-REPORT.md)。

## 既有：登入、權限與操作追溯（v2.0.0）

所有資料 API 需登入；寫入同時檢查 session、CSRF、角色及病房。預約保存建立者，各種業務事件保存操作者與時間，舊版無署名事件顯示「舊版紀錄」。新增登入頁與頁首身分、角色、病房及登出按鈕，保留簡潔推薦卡片。

## 首次登入與角色

| 公開教學帳號 | 角色／病房 | 可操作範圍 |
| --- | --- | --- |
| admin | 管理人員／全部病房 | 全部借用流程、清潔、維修、人工位置及重設 |
| nurse-a | 護理人員／A | 查看全部病房；替 A 預約、取件、取消、歸還 A 正在借用的設備 |
| nurse-b | 護理人員／B | 查看全部病房；替 B 預約、取件、取消、歸還 B 正在借用的設備 |
| nurse-c | 護理人員／C | 查看全部病房；替 C 預約、取件、取消、歸還 C 正在借用的設備 |

**教學密碼皆為 `PumpDemo2026!`**。這是公開、本機展示用密碼；資料庫和初始化程式只保存獨立 salt 的 scrypt 雜湊，不保存明文密碼。登入頁可展開教學帳號說明。

登入後先選數量並確認預約，再確認取件。護理員的需求病房固定；歸還時只能處理自己病房正借用的設備，歸還目的地仍可依原流程選 A／B／C。清潔、維修、人工位置與展示重設由管理員完成。

密碼欄右側可按「顯示／隱藏」核對輸入，不會清除內容或提交表單；登入送出後恢復遮罩，登入成功／失敗或登出時會清空並恢復隱藏。

Session 最長 8 小時，不滑動延長。重新整理或伺服器重啟後，未到期 session 仍有效；登出立即刪除伺服器 session。過期顯示登入頁，尚未確認操作不會自動重送。多個同瀏覽器分頁共用 Cookie，切換帳號會重新確認身分與需求；要同時比較不同角色，使用不同瀏覽器或獨立瀏覽器設定檔。

## 執行方式

需要 **Node.js 24 以上**，開發驗證版本為 Node.js 24.22.3。使用內建 `node:http`、`node:sqlite` 與 `node:test`，**沒有第三方套件，不必執行 npm install**。Node.js 24 的 SQLite API 可能印出實驗性功能提示，這不是測試失敗。

完整解壓後，可雙擊 `啟動網站.cmd`：它會檢查 Node.js 24、切到正確資料夾，固定 HOST 為 127.0.0.1、COOKIE_SECURE 為 0；未指定 PORT 時使用 3000。使用期間保持視窗開啟，Ctrl+C 停止。快速操作見 [本機使用指南](docs/LOCAL-USER-GUIDE.md)。也可以在專案資料夾開啟 PowerShell，執行：

```powershell
node src/server.js
```

打開 [本機調度台](http://127.0.0.1:3000)。請透過這個網址使用，不要直接雙擊 HTML，否則無法呼叫 API。按 `Ctrl+C` 停止伺服器。

若電腦有 npm，也可用 `npm start`；效果相同。若系統找不到 `node`，請使用已安裝 Node.js 的終端機，或將 Node.js 安裝目錄加入 PATH。

測試請另開一個終端機，在同一資料夾執行：

```powershell
node --test test/*.test.js
```

有 npm 時也可用 `npm test`。測試使用記憶體或獨立暫存 SQLite，不會修改日常展示資料庫。

可選環境變數：

```powershell
$env:PORT = '3001'
$env:DB_PATH = 'data/another-demo.sqlite'
node src/server.js
```

`PORT` 預設 3000，`HOST` 預設 `127.0.0.1`。多個同電腦瀏覽器請連同一網址、共用同一個伺服器。此階段只供本機教學，沒有院內網路或雲端部署。`COOKIE_SECURE=1` 可供未來 HTTPS 環境設定 Secure Cookie，本版沒有建置 HTTPS，直接使用本機 HTTP 時維持預設。

## 資料保存與同步

- 主資料庫預設在 `data/pump-dispatch.sqlite`，是實際 SQLite 檔案；不存在時自動建立並載入種子資料。重新整理及重啟伺服器不會重新初始化。
- `DB_PATH` 相對路徑以啟動時所在資料夾為準；預設路徑則固定在專案的 `data/` 下。
- 啟用 WAL、外鍵與 5 秒忙碌等待。執行時可能出現 `-wal`、`-shm` 檔；不要只複製執行中的主檔當備份。執行 `node scripts/backup-db.js` 使用 SQLite online backup API，收錄已提交 WAL 內容並驗證完整性；預設存至 `backups/`。
- 可見的頁面每 2 秒讀取最新快照；切回頁面、視窗取得焦點或按「同步最新資料」也會刷新。背景分頁可能受瀏覽器節流，重新開啟後會同步。這是輪詢更新，尚未使用 WebSocket。
- 瀏覽器只保留需求、頁籤及下拉選擇等介面狀態；設備、位置、預約與事件不依賴 localStorage。
- API 失敗時顯示錯誤；斷線時停用寫入。寫入結果未確認時提示先同步，避免直接重送。
- 「重設展示」僅限管理員，會影響所有連線；設備回復初始展示狀態，但保留帳號、預約、位置和事件歷史，單號繼續遞增。

升級使用 `schema_migrations` 記錄版本，於同一 SQLite 交易新增表及可空欄位，啟動可重複執行，不重設舊資料或帳號。原有紀錄沒有操作者的欄位保持 NULL，不補造署名。此次升級前已完成 online backup；備份和實際遷移比對報告存於本機 `backups/`，不加入交付包。

## 教學展示設定

| 病房 | 初始設備 | 初始狀態 | 最低保留 |
| --- | --- | --- | --- |
| A | P01、P02、P03 | 3 台借用中 | 1 台登錄可用備機 |
| B | P04、P05、P06 | 可用、借用中、維修中各 1 台 | 1 台登錄可用備機 |
| C | P07、P08、P09、P10 | 可用 3 台、待清潔 1 台 | 1 台登錄可用備機 |

步行距離仍為 A↔B 1 分鐘、B↔C 2 分鐘、A↔C 3 分鐘，全部為展示設定，未經實地量測。

一般模式優先使用需求病房本身設備；**本病房自用不受外借保留限制**。需跨病房時，依距離尋找可一次完整供應的來源，扣除至少 1 台備機，不拆單。設備依編號選取，維持原版規則。

初始狀態下，A 需求 1 台時：B 僅有 P04，必須保留；因此推薦 C 的 P07。

## 狀態與位置是兩件事

```text
可用 → 預約 → 借用中 → 待清潔 → 可用
          ↘ 取消 → 可用
可用 → 維修中 → 待清潔 → 可用
```

歸還會改變帳上病房歸屬及清潔狀態，**不自動更改人工位置**。例如 P07 從 C 借到 A，歸還計入 A 後，必須清潔完成且位置登錄為 A 病房，才計入 A 的可用數。

位置來源只有：

- `teaching_seed`：初始或重設的教學種子位置。
- `manual`：操作人員人工確認後登錄，保存歷史。

兩者都顯示「未經 BLE 確認」。未來 BLE 觀測獨立存入 `ble_observations`；目前該表為空，接收端點回應 `501 BLE_NOT_IMPLEMENTED`。單一 RSSI 觀測也不能直接當作已確認的位置。

## 每個程式檔案的用途

| 檔案 | 用途 |
| --- | --- |
| `public/index.html` | 保留原 HTML 樣式與版面；增補教學／人工來源文字、連線資訊、同步按鈕；載入 app.js。原手機表格標籤 MutationObserver 仍保留。 |
| `public/app.js` | 介面渲染、按鈕、API 呼叫、錯誤提示、2 秒同步；只呈現後端推薦與病房統計，不在瀏覽器執行調度或狀態變更。 |
| `src/server.js` | HTTP 入口、靜態檔案白名單、路由、JSON 解析、大小限制、同源寫入與錯誤回應。 |
| `src/schema.sql` | SQLite 表、外鍵、狀態欄位限制、同設備有效預約唯一索引及 BLE 預留表。 |
| `src/db.js` | 開啟資料庫、初始化教學資料、同步交易、持久化資料版本與事件新增。 |
| `src/dispatch.js` | 從原 HTML 移出的純推薦演算法，以及登錄可用數、待確認位置與外借量計算。 |
| `src/journey.js` | 五個整合借用需求、動態搬運路線及借還步驟；重用既有推薦與業務服務。 |
| `src/presentation.js` | 模擬庫隔離、樣本遷移、播放控制、位置推估與一致快照。 |
| `public/presentation.html`／`.css`／`.js` | 整合情境介面、借用進度、訊號圖及序列播放。 |
| `scripts/start-presentation.js`／`報告展示.cmd` | 另開僅限本機的模擬服務及資料庫。 |
| `test/journey.test.js` | 12項借還與訊號連動、交易回滾、遷移及API測試。 |
| `test/presentation.test.js` | 14項既有純訊號、登入、隔離、併發與持久測試。 |
| `src/service.js` | 伺服器驗證、建立預約、狀態守衛、人工位置、展示重設、資料快照與 BLE 契約。 |
| `src/auth.js` | scrypt 密碼驗證、隨機 session、Cookie、CSRF 驗證與 session 過期。 |
| `src/permissions.js` | 從資料庫重新檢查啟用帳號、管理員及病房操作權限。 |
| `src/migrations.js` | 版本 2 遷移、帳號／session 表、操作者欄位與教學雜湊初始化。 |
| `src/errors.js` | 共用 API 錯誤型別。 |
| `scripts/backup-db.js` | 可線上執行的一致 SQLite 備份及完整性驗證，不覆寫既有備份。 |
| `scripts/prepare-release.js` | 白名單複製原始碼及文件，重新建立乾淨教學資料庫及交付雜湊清單。 |
| `firmware/` | 兩份 Arduino 韌體、共用格式函式庫、設定範本、固定版本工具安裝／編譯腳本、編譯期測試及驗證結果；逐檔用途見其 README。 |
| `test/dispatch.test.js` | 推薦演算法、距離、保留量、本病房優先、不拆單與位置排除測試。 |
| `test/service.test.js` | 完整生命週期、非法狀態、版本衝突、輸入驗證、回滾及歷史保存測試。 |
| `test/api.test.js` | HTTP 整合、同時預約／取件、不同連線更新、重啟、BLE 停用、分頁與輸入防護測試。 |
| `test/persistence.test.js` | 實際 SQLite 檔案關閉重開，以及兩個 worker 同時爭用設備的測試。 |
| `test/helpers.js` | 測試資料庫、臨時伺服器與安全清理的共用工具。 |
| `test/fixtures/reserve-worker.js` | 真正的並行測試工作執行緒，開獨立 SQLite 連線；僅用於測試，不模擬 BLE。 |
| `test/auth.test.js` | 登入、密碼、Cookie、登出／過期、CSRF、角色與病房越權及操作者驗證。 |
| `test/migrations.test.js` | 舊版資料逐筆保存、重複遷移與 WAL online backup 測試。 |
| `test/release.test.js` | 交付包沒有使用中 session、私人紀錄或備份。 |
| `test/fixtures/schema-v1.sql` | 升級前 schema 原樣副本，實際建立舊版資料進行遷移測試。 |
| `reference/pump-dispatch.original.html` | 未修改的使用者原稿備份，供對照，不是正式執行入口。 |
| `package.json` | Node 版本需求、啟動與測試指令；無外部依賴。 |
| `啟動網站.cmd` | Windows 前景啟動捷徑，檢查 Node 並固定本機監聽，不安裝常駐服務。 |
| `.gitattributes` | Git取出與加入時保留原始位元組，避免換行轉換破壞PDF及程式雜湊。 |
| `.gitignore` | 排除執行中資料庫、暫存檔與 node_modules。 |

文件：`docs/HTML-REVIEW.md` 是原稿檢查與最小修改範圍；`docs/CODE-EXPLAINED.md` 提供繁體中文 Code 解說；`docs/API.md` 提供 API 與 ESP32 契約；`docs/TEST-REPORT.md` 記錄測試和限制。

交接用一頁簡介：`docs/版本更新簡介.pdf`，整理本版更動與啟動方式。傳送完整 `pump-dispatch.zip` 即包含上述程式、初始展示資料及 PDF。

完整書籍：[完整專案與程式碼圖解 PDF](docs/完整專案與程式碼圖解.pdf)。逐檔解釋網站製作與資料流程，所有程式／設定檔按邏輯區塊附實際原始碼圖及行號；長行只視覺折行，不刪節。目錄、書籤及 [GUIDE-COVERAGE.json](docs/GUIDE-COVERAGE.json) 提供檔案與區塊頁碼、行覆蓋及原始碼雜湊。最終頁數與覆蓋數以核對表為準；規格見 [最後 PDF 交付要求](docs/FINAL-PDF-REQUIREMENTS.md)。

交付資料庫由 `node scripts/prepare-release.js` 在獨立暫存交付資料夾全新建立，不使用本機 `data/`；只有 4 個教學帳號、3 病房、10 設備、初始位置及系統種子事件，session、預約及 BLE 觀測均為 0。`RELEASE-MANIFEST.json` 提供檔案雜湊和乾淨資料檢查摘要。備份、QA 資料庫及本機 session 不會打包。

韌體已加入交付白名單，包含原始碼、公開設定範本、版本、腳本與驗證結果；私人 config.h／pump_tag_config.h／pump_gateway_config.h、金鑰、工具鏈、大型快取及編譯產物都不進 ZIP。

## 已完成與尚未完成

已完成 Node.js、真實 SQLite、後端推薦、狀態轉換、併發保護、持久化、多瀏覽器輪詢、人工位置分流與自動化測試。完整結果見測試報告。

ESP32 韌體已撰寫，編譯狀態及資源用量以韌體驗證報告為準。尚未燒錄、接硬體實測、啟用 BLE 接收、進行位置推估、現場校準或定位準確度驗證。帳號管理／修改密碼 UI、HTTPS、院內部署、備份排程與臨床流程驗證亦屬後續工作。公開教學帳號的署名不能等同真實醫護個人身分；事件不是不可竄改的正式醫療稽核系統。

其中跨電腦共用與 HTTPS 已依使用者最新指示暫緩，本次以本機教學版完成驗收及完整 PDF／ZIP 交付；其餘後續擴充依各自確認的範圍辦理。

實作參照：[Node.js SQLite 官方文件](https://nodejs.org/docs/latest-v24.x/api/sqlite.html)、[SQLite 交易官方說明](https://www.sqlite.org/lang_transaction.html)。

認證實作參照：[Node.js crypto](https://nodejs.org/docs/latest-v24.x/api/crypto.html)、[OWASP Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)、[OWASP Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)。

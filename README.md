# tools.aioz.cc

团队内部工具集合，部署于 Cloudflare Pages，访问地址：<https://tools.aioz.cc>

## 开发署名

项目初版及部分早期工具由 Claude 辅助开发。后续开发主要使用 Antigravity 和 Codex，涉及 Gemini 系列及 GPT-5.6／GPT-6 系列模型。

## 源码与许可

Copyright (c) 2026 26eg

AIOZ 自有站点、通用网页工具、构建与测试代码，以及「Amazon Sign-in Blocker」「产品信息采集」的自有脚本代码，采用 [AGPL-3.0-only](LICENSE)。允许个人和商业使用。对外分发时按许可提供对应源码。若修改版支持通过网络交互，则向这些用户提供免费的对应源码获取途径。提供副本或支持服务可收费，接收者继续享有许可证赋予的权利。

`tampermonkey-scripts/amazon-category-insights-json-capture/`、`tampermonkey-scripts/amazon-category-node-mapper/` 和 `tampermonkey-scripts/sellersprite-competitor-lookup-analyzer/` 的自有代码由 26eg 保留权利，许可范围另行确认。官方安装入口提供脚本副本供正常使用。第三方组件适用 [各自的许可与版权声明](THIRD-PARTY-NOTICES.md)。项目标识使用见 [品牌声明](BRAND.md)。对第三方网站、接口和数据的访问与使用以各自适用规则为准。

正式部署通过「源码与许可」页链接到对应的 Git 提交，其中包含可修改源码、依赖锁文件和构建脚本。自行分发或部署修改版时，提供其实际版本的对应源码。静态发布命令与输出目录见下方 Cloudflare Pages 配置。

## 目录结构

| 路径 | 说明 |
|---|---|
| `index.html` | 总导航页，列出所有工具 |
| `xlsx-desensitizer/` | 工作簿脱敏、工作簿恢复、HTML 报告解密（全程浏览器内存处理） |
| `xlsx-workbook-merger/` | XLSX 工作簿批量合并工具（按表头对齐、纯前端本地处理） |
| `xlsx-image-link-to-image-tool/` | XLSX 图片链接转图片工具（纯前端，本地处理） |
| `tampermonkey-scripts/` | 篡改猴（Tampermonkey）用户脚本合集及其导航页 |
| `lottery-tool/` | 大屏抽奖工具（支持多主题扩展，内置扭蛋礼物交换主题，全程本地离线处理） |
| `scripts/build-manifest.mjs` | 构建脚本：扫描 `*.user.js` 元数据生成 `manifest.json` |

## 添加 / 更新篡改猴脚本

1. 在 `tampermonkey-scripts/<脚本英文名>/` 下放置 `<脚本英文名>.user.js`（**文件名固定，不带版本号**）。
2. 脚本头部必须包含 `@name`、`@version`、`@description`，以及指向自身固定 URL 的 `@updateURL` 和 `@downloadURL`：
   ```
   // @updateURL    https://tools.aioz.cc/tampermonkey-scripts/<脚本英文名>/<脚本英文名>.user.js
   // @downloadURL  https://tools.aioz.cc/tampermonkey-scripts/<脚本英文名>/<脚本英文名>.user.js
   ```
3. 每次修改脚本内容时**必须递增 `@version`**（如 `1.2.0` → `1.2.1`），否则已安装用户不会收到更新。
4. 提交并 push 到 `main`，Cloudflare Pages 会自动构建部署；导航页清单（`manifest.json`）在构建时自动重新生成，无需手工维护。

已安装脚本的用户由篡改猴自动检查更新（默认每天一次），检测到新版本后按各自设置自动更新或弹出确认。

脚本卡片的更新日期取自该 `.user.js` 文件最后一次 Git 提交的日期，沿用提交中的时区；不使用部署时间或文件检出时间。构建器遇到浅克隆会先从 `origin` 补齐历史，补齐失败则停止构建，避免把所有脚本误标为最近部署日。无 Git 历史的源码副本或尚未提交的新脚本显示“更新日期未知”。GitHub Actions 使用完整历史检出；Cloudflare Pages 继续使用原构建命令即可。

## 本地预览

```bash
npm ci                 # Node.js 22+，使用锁定依赖
npm run typecheck
npm run build          # 生成清单和脱敏工具浏览器包
npm test               # 既有合并工具测试 + 脱敏/恢复边界测试
npm run dev            # http://127.0.0.1:4175/xlsx-desensitizer/
```

## 工作簿脱敏与恢复

入口：`/xlsx-desensitizer/`。三个功能共用同一种带版本、批次与 SHA-256 完整性检查的 XLSX 字典。

- **数据脱敏**：支持多选 XLSX；逐文件选择工作表，默认第一张。表头在第 1 行，扫描选中表的全部已存储单元格。在并排工作表字段面板中连线关联同义字段、核对处理策略后，输出各脱敏工作簿、一份统一完整字典与批次清单。未选表不进入输出并明确提示。
- **工作簿恢复**：以完整编码匹配原值，支持排序或筛选后的数据子集；恢复名称、原工作表名。按用户确认，舍入后的数值、转换后的真实日期与已清理的真空白不回退。单文件输出 XLSX，多文件输出 ZIP。
- **报告解密**：接受 UTF-8 HTML 和对应字典，恢复正文、普通属性、内嵌 JSON、JavaScript 字符串中的编码。按语法上下文转义，不执行报告。JSON 只替换字符串片段，保留原数值文本与其精度。输出一个 HTML。

文件名：`原输入文件名_已脱密_YYYYMMDD-HHmmss-SSS.zip/.xlsx`、`原输入文件名_脱密字典_时间戳.xlsx`、`当前输入文件名_已解密_时间戳.xlsx/.html`。恢复使用当前传入文件的名称，所以原有后缀也会保留。

规则：

1. `销售员`、所有以 `销售员` 开头的字段、`IPD`、`GTM` 共用人名映射；编码为简短直观的 `人1`、`人2`…，跨列共享映射；按完整原文匹配，不擅自删除姓名内外空格或拆分多人字符串。
2. `店铺` 按完整原值去重，批次编码格式为「S + 递增序号 + 原末尾 3 个字符」（例如 `S1-US`、`S2_DE`、`S3旗舰店`）；不足 3 个保留全部。相同后缀的不同店铺序号不同，绝不混淆。
3. 普通文本在相同语义字段内按原文精确匹配，共用 `X1`、`X2` 等编码。同名表头默认提出同一语义字段，异名表头通过字段圆点连线关联，关联后自动对齐；不同语义字段独立。重复或无表头的列默认独立。编码避开全批选中表已有文本。原值不自动 trim、改大小写或去前导零。
4. 逐文件选择一张或多张表，默认第一张，未选表不输出。输出表名为 `工作表1`、`工作表2`…，通过各文件标记恢复原表名。显式选择隐藏表时，输出至少一张可见表；不承诺恢复原隐藏状态。
5. 数值不脱敏；按底层值四舍五入到 2 位，半值远离零（`1.005 → 1.01`、`-1.005 → -1.01`），比例 `0.1372 → 0.14`。数值字符串只在确定为数值列时转换；前导零、长数字文本和标识字段按文本处理。原始数字已丢失的前导零无法推断补回。
6. 日期列不脱敏；有效日期与 `0001-01-01` 混合时仍识别为日期列，超范围占位值原样保留并提示。明确且合法的年/月/日或 ISO 风格文本日期转为 Excel 数值日期，支持 1900/1904 日期系统。`03/04/2024`、无效日期、含时区日期等保留并提示。纯空字符串、空格、NBSP、零宽空白清为真空白；`0`、`false`、`NULL`、`N/A` 不当作空白。
7. 共享字符串全部展开到单元格后清除缓存，删除作者/人员/自定义属性、页眉页脚、自定义名称等可能残留明文的位置；仅添加无敏感内容的批次标记。保持列宽、行高、冻结窗格、筛选和普通样式；富文本恢复为普通文本。**文件名、表头、数值和店铺后缀仍保留原意，分享前需检查。**

新版字典为版本 2，在旧版三张表基础上增加 `批次扩展`，保存系列 ID、修订号、文件标记、表名对应、字段别名与策略。仍支持读取版本 1 字典，旧版单文件引擎接口保留原格式。字典里是原始明文，应与脱敏文件分开保管，不能将整个 ZIP 对外发送。SHA-256 用来检查内容损坏/误改，不是对抗蓄意篡改的签名。报告使用的编码必须完整；字典不匹配、未知批次、冲突映射、已识别的残缺编码等会报错，不生成部分成功的结果。

字段关联：工作表横向并排、字段纵向按行对齐；新字段与缺项明确展示。点击“选择对应字段”可在固定源字段的搜索面板中查找同表或其他工作表的字段，不必滚动到目标卡片；也可拖动两侧圆点或依次点击圆点建立关联，Esc 取消；普通字段点击连线或“独立处理”可断开。搜索框可输入 `ASIN | 商品编号` 同时查找。日常界面不需要编辑内部语义域，连线不会改表头。异名店铺/人员文本可继承对应专用规则，固定字段保留既有规则；不兼容链接拒绝。规则说明位于选择文件之前，默认折叠；拖入区和选表网格采用紧凑布局。失败文件和搜索无匹配工作表保留列位。选表变更会重建该文件配置，需重新核对。

续批：脱敏模式可选导入已有字典；沿用旧值编码并追加新值，原字典不修改，导出更新后的完整字典。新版字典可恢复同系列此前文件。旧版字典首次续批需确认旧映射域对应的语义字段；同值多编码合并冲突、策略冲突或原始数据碰到已有编码时明确拒绝。请沿用最新完整字典，独立分支产生的字典不自动合并。新版字典恢复需要保留文件批次标记；外部软件删除标记后会拒绝，防止选错表名映射。

批次保护阈值：1–30 文件、输入合计 150 MiB、结果合计 150 MiB、完整字典最多 100,000 映射、累计 1,000 文件；唯一文本最多 500,000 项 / 16,000,000 UTF-16 字符。逐文件解析，仍需在内存保存共享映射和下载结果。阈值不是成功保证，受浏览器及 PC 可用内存限制；超限请缩小批次并续用字典，当前不自动拆分 ZIP。失败整批不提供下载，不宣称部分成功。每阶段/文件 300 秒超时，可取消。

兼容范围：单文件 50 MB，HTML 20 MB，XLSX 解压后 250 MB，最多 2,000,000 个已存储单元格。仅支持标准 `.xlsx` 数据表；公式、合并、超链接、数据验证、条件格式、保护、图表、透视缓存、嵌入对象等会明确拒绝，需先在 Excel 中导出值表。绘图、批注等非数据辅助部件将自动安全清理。HTML 图片文字、外部脚本数据、Base64/压缩数据、跨标签编码、CSS/URL 中的编码及带插值的模板文字不自动恢复。纯数值工作簿可通过批次标记恢复表名。

实现：TypeScript strict、fflate ZIP/CRC 校验、xmldom OOXML 定向修改、parse5/Acorn HTML 与脚本字符串解析。CPU 密集任务在 Web Worker 运行，可取消；文件只保存在会话内存，没有上传 API、远程依赖、遥测、localStorage 或 IndexedDB。页面及 Worker 的 CSP 设定 `connect-src 'none'`。页面加载后，三项功能可以断网运行；刷新页面仍需要静态资源。

验证命令（测试源、解密结果均不得提交到仓库）：

```bash
# 自带的 Node 单元/集成测试使用合成数据。
npm test
# 私有样本回归。先在本地设置 AIOZ_REAL_SAMPLE_FILE 和 AIOZ_REAL_SAMPLE_DIR。
npm run test:sample
npm run test:batch-sample
AIOZ_BROWSER_CHANNEL=chrome npm run test:current-samples
# 可选位置参数覆盖单文件样本及输出目录。
npm run test:sample -- "$AIOZ_REAL_SAMPLE_FILE" "$AIOZ_BROWSER_OUTPUT"
# 浏览器实测：首次需要安装 Chromium；已有 Chrome 时可设置 AIOZ_BROWSER_CHANNEL=chrome。
npx playwright install chromium
npm run test:browser -- "$AIOZ_REAL_SAMPLE_FILE"
# 独立读回与数值核验：Python 3.11+，需要 openpyxl。
python3.11 scripts/verify-desensitizer-output.py "/path/to/test-results"
python3.11 scripts/verify-desensitizer-batch-output.py "/path/to/batch-test-results"
```

`test:browser` 验证基础三项下载、多文件异名字段、选表与排除、批量恢复、新旧字典续批、80,008 单元格性能样本、断网运行、无上传请求、控制台、390px 布局、清空、拖放和取消。浏览器证据默认存入已忽略的 `.test-output/`。`test:sample` 显式读取本地源文件，默认输出到已忽略的 `.test-output/`，并校验原始样本未被改写。当前验收记录见 `xlsx-desensitizer/VALIDATION.md`。

恢复记录：2026-11-04 从原会话重放恢复 2026-10-15 本地版本；保留其他工具的在线更新。原源码、恢复前备份与验收证据位于仓库外本地项目目录。

### 矩阵工作台本地预览

默认按映射组×工作表显示；每格支持同表多个字段。通过“添加字段”跨表多选，或整组/单字段勾选后批量移组，支持查看独立与保留列。固定底栏显示生成、取消及下载；配置变化撤销旧下载。原按表视图保留为辅助。

ZIP 新增 `字段关联说明.md` / `字段关联清单.json`，来自本次实际逐列配置，含字典系列、稳定组 ID、输出文件/工作表、原表头、列号与策略，不含原始单元格值或恢复映射。可以与脱敏工作簿一起交给 LLM；恢复字典不得随同共享。字段名和文件名仍需检查是否敏感。

```bash
# 先在本地设置 AIOZ_REAL_SAMPLE_DIR。
AIOZ_BROWSER_CHANNEL=chrome npm run test:matrix-browser
```

## 大屏抽奖字体

抽奖页先呈现内联启动卡片。配置界面样式就绪后即可操作，字体和扭蛋素材的加载单独显示状态。浏览器先尝试通过 `local()` 匹配已安装的同款寒蝉全圆体，再使用 AIOZ Gift Round 自托管分包。常规体和粗体各有一个首包，覆盖 GB2312 一级汉字、抽奖界面已知字符、ASCII 和标点。其余字形通过 `unicode-range` 按需加载，原字体缺字时由浏览器回退。发布目录只复制生成的样式和其引用的字体文件。

更新抽奖界面固定文案或原始字体后，使用 Python 3.11+ 和 `fonttools[woff]` 重新生成 `lottery-tool/assets/fonts/web/`。普通 Node 构建和 Cloudflare 部署直接使用已生成的资源。

```sh
python3 -m pip install 'fonttools[woff]==4.69.1' 'brotli==1.2.1'
python3 scripts/build-lottery-fonts.py
```

发布时包含最新 `fonts.css` 及其中引用的哈希命名字体文件。若本地 `.pages-dist` 留有上一版文件，可先将目录移到工作区其他位置再构建。

## Cloudflare Pages 构建配置

- 构建命令：`node scripts/build-manifest.mjs`
- 构建输出目录：`/`（仓库根目录）

保持现有 Pages 构建配置可直接发布：`xlsx-desensitizer/dist/` 的浏览器包和组件许可已纳入 Git，开发修改后必须先 `npm run build` 并提交生成包。无需生产服务器解析任何 XLSX/HTML。Pages 的 `node_modules` 排除行为参见 [官方上传实现](https://github.com/cloudflare/workers-sdk/blob/main/packages/wrangler/src/pages/validate.ts)；隐私响应头由根目录 `_headers` 仅作用于新工具路由，参见 [Cloudflare Pages headers 文档](https://developers.cloudflare.com/pages/configuration/headers/)。

### 最小化发布目录预览

```bash
node scripts/build-pages.mjs
node scripts/serve-local.mjs .pages-dist
```

### Cloudflare Workers（Static Assets）兼容构建配置

本仓库同时兼容 Cloudflare Pages 与 Cloudflare Workers（Static Assets，无需编写 Worker 运行时脚本，纯静态资源仍遵循 `_headers`、`_redirects` 与 `404.html`）。

- 配置文件：`wrangler.jsonc`（指向白名单构建目录 `./.pages-dist`）
- 构建命令：`node scripts/build-pages.mjs`
- 部署命令：`npx wrangler deploy`
- 环境变量：`scripts/build-manifest.mjs` 同时支持 `CF_PAGES_COMMIT_SHA` 与 `WORKERS_CI_COMMIT_SHA`，自动生成对应提交的源码链接。

本地预览地址为 `http://127.0.0.1:4175/`。启动预览后，在另一终端运行 `node scripts/test-pages-browser.mjs`，截图默认写入 `.test-output/pages-preview/`。该构建从显式清单复制运行资源并在输出目录生成脚本清单。审阅通过后，Cloudflare Pages 的构建命令设为 `node scripts/build-pages.mjs`，输出目录设为 `.pages-dist`。两项配置需在同一次发布切换。

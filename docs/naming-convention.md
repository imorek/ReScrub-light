# 文件命名规范

本规范采用**代码开发的通用规则**，不引入本项目特有的编号体系。目的只有一个：让人（和工具）能预测文件名，且任何平台都不会因为文件名出问题。

## 1. 基本规则

| 项 | 规则 | 正例 | 反例 |
|---|---|---|---|
| 大小写 | 一律小写 | `server.py` | `Server.py` |
| 分词 | 多单词用连字符 `-` | `bench.js`、`optimization-plan.md` | `optimizationPlan.md`、`optimization_plan.md` |
| 空格 | 禁止 | `task-plan.md` | `task plan.md` |
| 非 ASCII | 文件名不用中文 | `docs/project.md` | `项目文档.md` |
| 序号前缀 | **一律不加**，包括 `js/` 与 `css/` | `js/formula.js`、`docs/task-plan.md` | `js/05-formula.js`、`docs/01-task-plan.md` |
| 前导下划线 | 不用 | `dialog-probe.js` | `_dlg-probe.js` |

## 2. 加载顺序由 `index.html` 显式维护

文件名不编码顺序。`<script>` 与 `<link>` 在 `index.html` 中的**排列先后**才是加载顺序：项目无构建步骤，浏览器按该顺序执行普通脚本和应用样式。新增、删除或调整资源时必须显式修改 `index.html`，不能依赖目录字典序或文件名序号。

加载正确性由 `test/smoke.js`（23 个脚本、boot 阶段、顶层符号）和 `test/guard.assert.js`（缺文件故障注入）验证，不再通过编号空缺推断文件缺失。

## 3. 生态既定名（不参与上述规则）

这些名字由工具链约定，改了反而更难用：

- `README.md` — 各目录的说明入口
- `LICENSE` — 许可证
- `index.html` — Web 服务器默认文档
- `vendors/` — 第三方库（不放本项目代码）

## 4. 测试文件命名

统一放在 `test/`，用「被测对象 + 类型」的通用形式：

| 文件名 | 含义 |
|---|---|
| `smoke.js` | 加载冒烟：页面能否完整启动 |
| `formula.assert.js` | 公式引擎断言 |
| `security.assert.js` | 安全断言（转义、口令不落盘） |
| `guard.assert.js` | 加载期防护断言（故障注入） |
| `server.assert.py` | 可选后端接口断言 |
| `bench.js` | 规模基准 |
| `ci.sh` | 一键门禁 |
| `dialog-probe.js` | 被 `smoke.js` 复用的对话框体检探针 |
| `README.md` | 本目录使用说明 |

`.assert.js` / `.assert.py` 后缀表示「断言集」，与普通脚本区分；运行时用 `node test/xxx.assert.js` 或 `python3 test/xxx.assert.py`。

## 5. 文档命名

`docs/` 下只用描述性名字，不编号：

| 文件名 | 内容 |
|---|---|
| `project.md` | 项目主文档（架构 / 功能清单 / 使用指南 / 维护约定） |
| `task-plan.md` | 任务清单与改进计划 |
| `optimization-plan.md` | 30 万行规模优化方案 |
| `naming-convention.md` | 本文件 |

## 6. 新增文件的流程

1. 选目录：`js/` · `css/` · `docs/` · `test/` · `server/` · `vendors/`
2. 所有目录都直接使用描述性名字，不取序号
3. 按第 1 节规则命名（小写 + 连字符）；新增 `js/` / `css/` 资源时在 `index.html` 中显式选择加载位置
4. 若放在 `test/`，在 `test/README.md` 登记一行说明

## 7. 变更记录

- 2026-12-12：删除 `js/` 22 个文件与 `css/` 11 个文件的数字前缀，加载顺序继续由 `index.html` 显式维护。
- 本规范取代了早期的「01/02/03 编号」方案。已按本规范重命名：`01-task-plan.md` → `task-plan.md`、`02-optimization-plan.md` → 并入 `optimization-plan.md`、`03-naming-convention.md` → `naming-convention.md`、`01-smoke-load.js` → `smoke.js`、`02-formula-spec.js` → `formula.assert.js`、`03-bench-300k.js` → `bench.js`、`run-all.sh` → `ci.sh`、`_dlg-probe.js` → `dialog-probe.js`；根目录 `项目文档.md` → `docs/project.md`。
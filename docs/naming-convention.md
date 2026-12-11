# 文件命名规范

本规范采用**代码开发的通用规则**，不引入本项目特有的编号体系。目的只有一个：让人（和工具）能预测文件名，且任何平台都不会因为文件名出问题。

## 1. 基本规则

| 项 | 规则 | 正例 | 反例 |
|---|---|---|---|
| 大小写 | 一律小写 | `server.py` | `Server.py` |
| 分词 | 多单词用连字符 `-` | `bench.js`、`optimization-plan.md` | `optimizationPlan.md`、`optimization_plan.md` |
| 空格 | 禁止 | `task-plan.md` | `task plan.md` |
| 非 ASCII | 文件名不用中文 | `docs/project.md` | `项目文档.md` |
| 序号前缀 | **不加**，除非顺序是语义的一部分 | `docs/task-plan.md` | `docs/01-task-plan.md` |
| 前导下划线 | 不用 | `dialog-probe.js` | `_dlg-probe.js` |

## 2. 唯一的例外：`js/` 与 `css/` 保留序号

`js/01-core.js` … `js/22-errorlog.js`、`css/01-tokens-base.css` … `css/11-errorlog.css` 的序号**必须保留**，因为这里的序号就是 `<script>` / `<link>` 的加载顺序，调换即功能失效。序号是**语义**，不是装饰。

> 因此 `js/11-dialogs.js` 的空缺曾表现为「10 之后直接跳到 12」——那正是缺失的信号。修复方式是**把文件写回来**，而不是把 12~22 全部前移一位：后者会让 11 个受控文件集体改名、`git blame` 断裂，还会把「这里曾经缺过一个文件」这个事实从仓库里抹掉。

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
2. `js/` / `css/` 取下一个未占用序号；其它目录直接用描述性名字
3. 按第 1 节规则命名（小写 + 连字符）
4. 若放在 `test/`，在 `test/README.md` 登记一行说明

## 7. 变更记录

- 本规范取代了早期的「01/02/03 编号」方案。已按本规范重命名：`01-task-plan.md` → `task-plan.md`、`02-optimization-plan.md` → 并入 `optimization-plan.md`、`03-naming-convention.md` → `naming-convention.md`、`01-smoke-load.js` → `smoke.js`、`02-formula-spec.js` → `formula.assert.js`、`03-bench-300k.js` → `bench.js`、`run-all.sh` → `ci.sh`、`_dlg-probe.js` → `dialog-probe.js`；根目录 `项目文档.md` → `docs/project.md`。
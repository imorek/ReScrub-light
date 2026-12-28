# 后端安全评审与加固（2026-12-22）

> 状态：已完成（两处高危已修，均有回归断言 + 实机验证）
> 范围：`server/server.py`（可选本地数据增强服务，14 个 `/api/*` 端点）
> 相关：`README.md` §八「安全边界」、`test/server.assert.py`（28 条）

## 1. 威胁模型：为什么「只监听 127.0.0.1」不等于安全

服务绑定回环地址，看起来只有本机能访问。但实际有两个攻击者位置：

1. **本机任意进程** —— 无 Origin 头即可调用（这是设计允许的，CLI/测试脚本要用）；
2. **用户浏览器里打开的任意网页** —— 网页可以向 `http://127.0.0.1:PORT` 发请求。
   浏览器**会**发出这种请求；能不能读到响应取决于 CORS，而能不能**造成副作用**只取决于服务端是否放行。

第 2 条是关键：一个用户随手打开的恶意网页，就能驱动他本机的这个服务。

## 2. 发现一：数据库网关执行**任意 SQL**（高危，已修）

`/api/db/query` 把请求里的 `sql` 字段交给 `_db_norm_sql()` 处理后直接执行。
原实现**只检查语句的首个单词**：

```python
first = t.split()[0].lower()
if first in ("select", "show", "with", "describe", "desc", "pragma",
             "explain", "values", "table") or "(" in first:
    return t          # ← 原样放行
return "SELECT * FROM " + t
```

首词在白名单里就**原样放行**。实测（直接调用该函数，非推断）下列输入全部通过：

| 输入 | 后果 |
| --- | --- |
| `SELECT 1 INTO OUTFILE '/tmp/pwned.txt'` | MySQL **任意文件写** |
| `SELECT '<?php system($_GET[c]);?>' INTO DUMPFILE '/var/www/s.php'` | 直接落 **webshell** |
| `WITH x AS (SELECT 1) DELETE FROM users` | PostgreSQL 借 CTE **删数据** |
| `WITH x AS (SELECT 1) UPDATE users SET role=1` | PostgreSQL 借 CTE **改数据** |
| `SELECT 1; DROP TABLE users` | **语句堆叠**（是否生效视驱动而定） |
| `PRAGMA journal_mode=DELETE` | SQLite **写操作** |
| `SELECT 1; ATTACH '/tmp/x' AS x` | SQLite **挂载/创建外部库文件** |

`select` / `with` / `pragma` 都在白名单里，所以这些语句一个都拦不住。

### 修复：`_db_assert_readonly()`

该端点定位是**查询工具**，因此强制只读：

1. **语句堆叠** —— 去掉末尾分号后，中间仍有分号且后面还有内容 → 拒绝；
2. **`INTO OUTFILE` / `INTO DUMPFILE`** → 拒绝；
3. **`PRAGMA`** 只放行只读子集（`table_info` / `index_list` / `database_list` 等）；
4. **写关键字**（`insert|update|delete|drop|create|alter|truncate|replace|merge|grant|revoke|rename|attach|detach|vacuum|reindex|copy|call|exec|execute`）→ 拒绝。

**关键实现细节**：扫描前先用 `_SQL_LITERAL_RE` 把**字符串字面量与引号标识符替换成空格**，
否则会产生假阳性 —— `SELECT update_time FROM logs`（`\b` 词边界不切 `update_time`，因为 `_` 属 `\w`）、
`WHERE note = 'please delete me'`、``SELECT `update` FROM `delete_log` `` 都必须正常放行。

实测：**9 条恶意输入全部拒绝，8 条正常查询全部放行、零假阳性** ✓

## 3. 发现二：`Origin: null` 被无条件放行（高危，已修）

```python
org = self.headers.get("Origin")
if not org or org == "null":
    return True                      # ← 无条件放行
```

浏览器对 **`sandbox` iframe、`file://`、`data:`** 页面都发送 `Origin: null`。
更糟的是 `_cors()` 会把它**回显**成 `Access-Control-Allow-Origin: null`。

实测（起真实服务 + 发请求）：

| Origin | HTTP | ACAO | 含义 |
| --- | --- | --- | --- |
| `null` | **200** | **`null`** | ⚠️ **放行且响应可被跨站读取** |
| `http://evil.com` | 403 | 无 | ✓ 拦住 |
| `http://127.0.0.1.evil.com` | 403 | 无 | ✓ 正则锚定正确，无子串绕过 |
| （无 Origin） | 200 | `*` | 本机 CLI，设计如此 |

组合起来的攻击链：**恶意网页开一个 `sandbox` iframe → iframe 里 fetch 本机 `/api/db/query`
→ 服务端看到 `Origin: null` 放行 → 响应带 `ACAO: null` → iframe 里的 JS 能读回结果**。
再叠加发现一，就是「任意网页可在用户本机执行任意 SQL 并读回数据 / 写文件」。

### 修复：默认拒绝 + 显式开关（用户决定的取舍）

难点在于**本项目支持 `file://` 直接打开 `index.html`**（脚本按普通 script 顺序加载组织，
不是 ES Module），那种情况下**前端自己发的也是 `Origin: null`** —— 一刀切禁掉会让
file:// 用户的数据增强功能直接失效。

按用户选择采用**安全默认 + 显式opt-in**：

- 默认**拒绝** `Origin: null`；
- 新增 `--allow-null-origin` 开关，file:// 场景显式开启，启动时记 WARNING；
- 被拒绝时返回**可操作提示**（含 `hint: "--allow-null-origin"`），而不是笼统的「校验未通过」——
  否则 file:// 用户只会以为功能坏了；
- 开关**不放宽外部 Origin**：`http://evil.com` 仍一律 403 ✓。

实测两种模式共 7 条判定全部符合预期 ✓

## 4. 顺带订正的文档漂移

README 写「接口共 8 个」，按代码实测是 **14 个**（漏了 `/api/csv/summary`、`/api/logs`、
`/api/db/types`、`/api/db/test`、`/api/db/tables`、`/api/db/query`）。已订正 ✓

## 5. 验证

`test/server.assert.py`：18 → **28 条**（新增 10 条，已进 CI）

- 写操作 SQL 全部被拒（9 条恶意输入）；
- 只读 SQL 全部放行、无假阳性（8 条正常查询）；
- 只读守卫函数存在；
- `_db_norm_sql` 的**两条返回路径都过了守卫**（防将来重构时被摘掉）；
- 默认拒绝 `Origin: null` + 不回显 ACAO；
- `--allow-null-origin` 时放行 + 回显 `null`；
- 开关不放宽外部 Origin；开关不影响无 Origin 的本机 CLI。

完整 `bash test/ci.sh` 全部通过 ✓

## 6. 仍未解决（诚实清单）

- **无 Origin 的请求一律放行**：这是设计取舍（CLI / 测试脚本需要），但意味着
  **本机任意进程**都能调用全部端点。若要收紧，需要引入启动时生成的一次性令牌
  （写入本地文件、前端读取后随请求带上）—— 改动面较大，本轮未做 ⚠️。
- **只读守卫是关键字级的**，不是真正的 SQL 解析器。已用「先剥离字面量与引号标识符 + `\b` 词边界」
  压掉主要假阳性，但**方言差异**（各家数据库的注释语法 `/* */`、`--`、条件注释 `/*! */`，
  以及 MySQL 的 `HANDLER`、`LOAD DATA LOCAL INFILE` 等）没有逐一覆盖 ⚠️。
  彻底做法是用驱动侧的只读连接/只读账号，或引入 SQL 解析器 —— 均属后续立项。
- **未验证真实数据库上的行为**：本机没有可连的 MySQL/PostgreSQL 实例，
  所以「`INTO OUTFILE` 真能写文件」是**基于语义的推断**，实测只证明了
  「这类语句此前会被原样放行、现在会被拒绝」✓。
- **前端评审未完成**：`frontend-review` 两次委派因 provider 超时失败、零产出，
  已改用云端模型重派，结果待回收。

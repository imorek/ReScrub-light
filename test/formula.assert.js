#!/usr/bin/env node
/* ===========================================================================
 * test/formula.assert.js —— 公式引擎断言（P1-2 回归基线）
 * ---------------------------------------------------------------------------
 * 在 jsdom 里真机加载工程版，逐条写入公式并核对计算结果，覆盖：
 *   · 百分号语义（50% → 0.5）
 *   · TEXTJOIN 首参为分隔符（不再把分隔符混入内容）
 *   · YEAR / MONTH / DAY 读取引用单元格的日期
 *   · 除零 #DIV/0!、越界引用 #REF!、负数开方 #NUM! 错误码
 *   · IFERROR 延迟求值与异常后的参数边界、ROW/COLUMN 当前位置
 *   · IS* 区分公式字面量、直接录入数字、文本与空白单元格
 *   · SUM/ROUND/文本函数、IF 分支完整性与公式语法检查（共 178 条）
 *   · F1.3：所有延迟分支均做 dry-run 语法验证，但不触发其中的求值错误
 *   · F2.2：按实际执行分支校验 #REF!，覆盖上游引用与正反向区域
 *   · F2.1：跨格错误传播、IFERROR 捕获、VLOOKUP #N/A 与错误旧值清理
 *   · 单用例可用 setup 先写入上游单元格；所有错误用例同时要求值为空
 *   · text:true 表示以 # 开头的正常文本，而非错误码
 * 运行：node test/formula.assert.js
 * =========================================================================== */
'use strict';
const path = require('path');

function resolveJsdom() {
  const cands = ['jsdom',
    path.join(__dirname, 'node_modules', 'jsdom'),
    path.join(__dirname, '..', '..', '_verify', 'node_modules', 'jsdom')];
  for (const c of cands) { try { return require(c); } catch (e) {} }
  console.error('× 未找到 jsdom 依赖：请在 test/ 目录执行 `npm i jsdom`。');
  process.exit(2);
}
const { JSDOM, VirtualConsole } = resolveJsdom();

const ROOT = path.resolve(__dirname, '..');
const CUR_YEAR = new Date().getFullYear();

/* 前置数据：A2=甲 A3=乙 A4=2020/3/5 A5=10 A6=20（列号 0 起） */
const SETUP = [
  { r: 1, c: 0, v: '甲' }, { r: 2, c: 0, v: '乙' },
  { r: 3, c: 0, v: '2020/3/5' },
  { r: 4, c: 0, v: '10' }, { r: 5, c: 0, v: '20' },
];

/* 断言用例：input 写入 (r,c)，expect 为期望结果；以 # 开头表示期望错误码 */
const CASES = [
  { n: '百分号相加 =50%+50%', r: 0, c: 1, input: '=50%+50%', expect: 1 },
  { n: '纯百分号 =100%', r: 1, c: 1, input: '=100%', expect: 1 },
  { n: '百分号乘法 =200%*2', r: 2, c: 1, input: '=200%*2', expect: 4 },
  { n: '整数加百分号 =1+50%', r: 3, c: 1, input: '=1+50%', expect: 1.5 },
  { n: '百分号乘整数 =25%*4', r: 4, c: 1, input: '=25%*4', expect: 1 },
  { n: '单个百分号 =50%', r: 5, c: 1, input: '=50%', expect: 0.5 },
  { n: '百分号与区域求和', r: 6, c: 1, input: '=10%+20%', expect: 0.3 },

  { n: 'TEXTJOIN 短横分隔', r: 7, c: 1, input: '=TEXTJOIN("-",TRUE,A2:A3)', expect: '甲-乙' },
  { n: 'TEXTJOIN 逗号分隔', r: 8, c: 1, input: '=TEXTJOIN(",",TRUE,A2:A3)', expect: '甲,乙' },
  { n: 'TEXTJOIN 多文本参数', r: 9, c: 1, input: '=TEXTJOIN("-",TRUE,"x","y")', expect: 'x-y' },
  { n: 'TEXTJOIN 空分隔符', r: 10, c: 1, input: '=TEXTJOIN("",TRUE,A2:A3)', expect: '甲乙' },
  { n: 'TEXTJOIN 忽略空值', r: 11, c: 1, input: '=TEXTJOIN("-",FALSE,A2:A3)', expect: '甲-乙' },

  { n: 'YEAR 读引用日期', r: 12, c: 1, input: '=YEAR(A4)', expect: 2020 },
  { n: 'MONTH 读引用日期', r: 13, c: 1, input: '=MONTH(A4)', expect: 3 },
  { n: 'DAY 读引用日期', r: 14, c: 1, input: '=DAY(A4)', expect: 5 },
  { n: 'YEAR 读文本日期', r: 15, c: 1, input: '=YEAR("2021-06-15")', expect: 2021 },
  { n: 'MONTH 读文本日期', r: 16, c: 1, input: '=MONTH("2021-06-15")', expect: 6 },
  { n: 'YEAR(TODAY()) 为当年', r: 17, c: 1, input: '=YEAR(TODAY())', expect: CUR_YEAR },

  { n: '除零 =1/0', r: 18, c: 1, input: '=1/0', expect: '#DIV/0!' },
  { n: '除零 =(5/(3-3))', r: 19, c: 1, input: '=5/(3-3)', expect: '#DIV/0!' },
  { n: '除零 =A5/0', r: 20, c: 1, input: '=A5/0', expect: '#DIV/0!' },
  { n: 'MOD 除零', r: 21, c: 1, input: '=MOD(7,0)', expect: '#DIV/0!' },
  { n: '越界行 =A600', r: 22, c: 1, input: '=A600', expect: '#REF!' },
  { n: '越界列 =ZZ1', r: 23, c: 1, input: '=ZZ1', expect: '#REF!' },

  { n: '优先级 =1+2*3', r: 24, c: 1, input: '=1+2*3', expect: 7 },
  { n: '括号 =(1+2)*3', r: 25, c: 1, input: '=(1+2)*3', expect: 9 },
  { n: '幂运算 =2^10', r: 26, c: 1, input: '=2^10', expect: 1024 },
  { n: 'SUM 区域', r: 27, c: 1, input: '=SUM(A5:A6)', expect: 30 },
  { n: 'AVERAGE 区域', r: 28, c: 1, input: '=AVERAGE(A5:A6)', expect: 15 },
  { n: 'MAX 区域', r: 29, c: 1, input: '=MAX(A5:A6)', expect: 20 },
  { n: 'MIN 区域', r: 30, c: 1, input: '=MIN(A5:A6)', expect: 10 },
  { n: 'COUNT 数值计数', r: 31, c: 1, input: '=COUNT(A5:A6)', expect: 2 },
  { n: 'COUNTA 非空计数', r: 32, c: 1, input: '=COUNTA(A2:A3)', expect: 2 },
  { n: 'IF 真分支', r: 33, c: 1, input: '=IF(1>0,"是","否")', expect: '是' },
  { n: 'IF 假分支', r: 34, c: 1, input: '=IF(1>2,"是","否")', expect: '否' },
  { n: 'ROUND 保留两位', r: 35, c: 1, input: '=ROUND(3.14159,2)', expect: 3.14 },
  { n: 'ABS 绝对值', r: 36, c: 1, input: '=ABS(-5)', expect: 5 },
  { n: 'INT 向下取整', r: 37, c: 1, input: '=INT(3.9)', expect: 3 },
  { n: 'MOD 正常取余', r: 38, c: 1, input: '=MOD(7,3)', expect: 1 },
  { n: 'LEN 文本长度', r: 39, c: 1, input: '=LEN("abc")', expect: 3 },
  { n: 'LEFT 截取', r: 40, c: 1, input: '=LEFT("hello",2)', expect: 'he' },
  { n: 'RIGHT 截取', r: 41, c: 1, input: '=RIGHT("hello",2)', expect: 'lo' },
  { n: 'UPPER 大写', r: 42, c: 1, input: '=UPPER("ab")', expect: 'AB' },
  { n: 'LOWER 小写', r: 43, c: 1, input: '=LOWER("AB")', expect: 'ab' },
  { n: 'TRIM 去空白', r: 44, c: 1, input: '=TRIM("  x  ")', expect: 'x' },
  { n: 'CONCATENATE 拼接', r: 45, c: 1, input: '=CONCATENATE("a","b")', expect: 'ab' },
  { n: 'CONCAT 区域拼接', r: 46, c: 1, input: '=CONCAT(A2:A3)', expect: '甲乙' },
  { n: '文本连接符 &', r: 47, c: 1, input: '="a"&"b"', expect: 'ab' },
  { n: '比较运算 <>', r: 48, c: 1, input: '=1<>2', expect: 1 },
  { n: 'SQRT 开方', r: 49, c: 1, input: '=SQRT(9)', expect: 3 },
  { n: 'POWER 乘方', r: 50, c: 1, input: '=POWER(2,3)', expect: 8 },
  { n: '普通除法 =1/4', r: 51, c: 1, input: '=1/4', expect: 0.25 },
  { n: '自引用不死循环', r: 52, c: 1, input: '=B53', expect: 0 },

  { n: 'SQRT 负数返回 #NUM!', r: 53, c: 1, input: '=SQRT(-4)', expect: '#NUM!' },
  { n: 'DAYS 引用日期且同日差为零', r: 54, c: 1, input: '=DAYS(A4,A4)', expect: 0 },
  { n: 'IFERROR 捕获除零错误', r: 55, c: 1, input: '=IFERROR(1/0,99)', expect: 99 },
  { n: 'ROW/COLUMN 返回当前位置', r: 56, c: 1, input: '=ROW()+COLUMN()', expect: 59 },
  { n: 'ISTEXT 解包字符串字面量', r: 57, c: 1, input: '=ISTEXT("a")', expect: 1 },
  { n: 'ISBLANK 解包空字符串', r: 58, c: 1, input: '=ISBLANK("")', expect: 1 },
  { n: 'ISNUMBER 不把数字文本当数值', r: 59, c: 1, input: '=ISNUMBER("5")', expect: 0 },

  /* 双树交叉复核：防止采纳对照组的数值判断时带回其 ISTEXT 矛盾。 */
  { n: 'ISNUMBER 识别直接录入数字', r: 60, c: 1, input: '=ISNUMBER(A5)', expect: 1 },
  { n: 'ISTEXT 不把直接录入数字当文本', r: 61, c: 1, input: '=ISTEXT(A5)', expect: 0 },
  { n: 'ISNUMBER 拒绝文本单元格', r: 62, c: 1, input: '=ISNUMBER(A2)', expect: 0 },
  { n: 'ISTEXT 识别文本单元格', r: 63, c: 1, input: '=ISTEXT(A2)', expect: 1 },
  { n: 'ISTEXT 空白单元格不是文本', r: 64, c: 1, input: '=ISTEXT(A100)', expect: 0 },

  /* 对照 argThunk 在这些公式上分别返回 2、0、3；必须保持当前实现。 */
  { n: 'IFERROR 异常后跳过当前参数余下表达式', r: 65, c: 1, input: '=IFERROR(1/0+2,99)', expect: 99 },
  { n: 'IFERROR 捕获括号内异常', r: 66, c: 1, input: '=IFERROR((1/0),99)', expect: 99 },
  { n: 'IFERROR 不求值未使用分支', r: 67, c: 1, input: '=IFERROR(1,UNKNOWN+2)', expect: 1 },

  /* F1.1：IF 只求值条件与实际选中的分支。 */
  { n: 'IF 真分支不执行备用分支', r: 68, c: 1, input: '=IF(1,2,1/0)', expect: 2 },
  { n: 'IF 假分支不执行备用分支', r: 69, c: 1, input: '=IF(0,1/0,2)', expect: 2 },
  { n: 'IF 嵌套分支保持惰性', r: 70, c: 1, input: '=IF(1,IF(0,1/0,3),1/0)', expect: 3 },
  { n: 'IF 未使用分支不解析未知名称', r: 71, c: 1, input: '=IF(1,2,UNKNOWN+2)', expect: 2 },

  /* F1.2：语法错误不能被当作 0、残余前缀或 IFERROR 的正常回退。 */
  { n: '公式末尾残余 token 报错', r: 72, c: 1, input: '=1 2', expect: '#ERROR!' },
  { n: '函数缺少右括号报错', r: 73, c: 1, input: '=SUM(1,2', expect: '#ERROR!' },
  { n: '成组括号缺少右括号报错', r: 74, c: 1, input: '=(1+2', expect: '#ERROR!' },
  { n: 'IFERROR 不捕获参数语法错误', r: 75, c: 1, input: '=IFERROR(1 2,99)', expect: '#ERROR!' },
  { n: 'IF 选中参数残余 token 报错', r: 76, c: 1, input: '=IF(1,2 3,4)', expect: '#ERROR!' },
  { n: '公式多余右括号报错', r: 77, c: 1, input: '=1)', expect: '#ERROR!' },

  /* F1 双树复核：吸收对照组前两条测试，并补足双方共同盲区。 */
  { n: '未知字符不能形成残余表达式', r: 78, c: 1, input: '=1@2', expect: '#ERROR!' },
  { n: '语法错误穿透嵌套 IFERROR', r: 79, c: 1, input: '=IF(1,IFERROR(1 2,99),0)', expect: '#ERROR!' },
  { n: '未知字符在公式开头报错', r: 80, c: 1, input: '=@1', expect: '#ERROR!' },
  { n: '未知字符在公式末尾报错', r: 81, c: 1, input: '=1@', expect: '#ERROR!' },
  { n: '延迟参数中的未知字符报错', r: 82, c: 1, input: '=IFERROR(1@,99)', expect: '#ERROR!' },
  { n: 'IF 缺少全部参数报错', r: 83, c: 1, input: '=IF()', expect: '#ERROR!' },
  { n: 'IF 缺少真分支报错', r: 84, c: 1, input: '=IF(1)', expect: '#ERROR!' },
  { n: 'IF 未使用空参数也报错', r: 85, c: 1, input: '=IF(1,2,)', expect: '#ERROR!' },
  { n: 'IFERROR 未使用空备用参数也报错', r: 86, c: 1, input: '=IFERROR(1,)', expect: '#ERROR!' },

  /* F2.1：错误沿单元格引用传播；IF/IFERROR 只处理实际执行的分支。 */
  { n: '跨格引用传播除零错误', r: 87, c: 1, input: '=A10', setup: [{ r: 9, c: 0, v: '=1/0' }], expect: '#DIV/0!' },
  { n: '跨格错误参与算术仍传播', r: 88, c: 1, input: '=A10+1', setup: [{ r: 9, c: 0, v: '=1/0' }], expect: '#DIV/0!' },
  { n: 'IFERROR 捕获跨格除零错误', r: 89, c: 1, input: '=IFERROR(A10,99)', setup: [{ r: 9, c: 0, v: '=1/0' }], expect: 99 },
  { n: 'IFERROR 备用分支错误继续传播', r: 90, c: 1, input: '=IFERROR(A10,A11)', setup: [{ r: 9, c: 0, v: '=1/0' }, { r: 10, c: 0, v: '=SQRT(-4)' }], expect: '#NUM!' },
  { n: 'IF 真分支不读取错误备用格', r: 91, c: 1, input: '=IF(1,2,A10)', setup: [{ r: 9, c: 0, v: '=1/0' }], expect: 2 },
  { n: 'IF 假分支不读取错误备用格', r: 92, c: 1, input: '=IF(0,A10,2)', setup: [{ r: 9, c: 0, v: '=1/0' }], expect: 2 },
  { n: '区域引用传播单元格错误', r: 93, c: 1, input: '=SUM(A10:A10)', setup: [{ r: 9, c: 0, v: '=1/0' }], expect: '#DIV/0!' },
  { n: 'VLOOKUP 未命中返回 #N/A', r: 94, c: 1, input: '=VLOOKUP("x",A2:A3,1)', expect: '#N/A' },
  { n: 'IFERROR 捕获 VLOOKUP #N/A', r: 95, c: 1, input: '=IFERROR(VLOOKUP("x",A2:A3,1),99)', expect: 99 },
  { n: 'IFERROR 捕获上游 #NAME?', r: 96, c: 1, input: '=IFERROR(A10,99)', setup: [{ r: 9, c: 0, v: '=NO_SUCH_FN()' }], expect: 99 },
  { n: '跨格语法错误不被 IFERROR 吞掉', r: 97, c: 1, input: '=IFERROR(A10,99)', setup: [{ r: 9, c: 0, v: '=1 2' }], expect: '#ERROR!' },
  { n: '跨格引用传播 #N/A', r: 98, c: 1, input: '=A10', setup: [{ r: 9, c: 0, v: '=VLOOKUP("x",A2:A3,1)' }], expect: '#N/A' },
  { n: '公式出错时清理旧值', r: 99, c: 1, input: '=1/0', setup: [{ r: 99, c: 1, v: '=1' }], expect: '#DIV/0!' },

  /* F2.1 双树复核：吸收对照组补充场景，并固定 # 文本的非错误语义。 */
  { n: 'IFERROR 备用参为同一错误格', r: 100, c: 1, input: '=IFERROR(A10,A10)', setup: [{ r: 9, c: 0, v: '=1/0' }], expect: '#DIV/0!' },
  { n: '错误格参与文本拼接仍传播', r: 101, c: 1, input: '=A10&"x"', setup: [{ r: 9, c: 0, v: '=1/0' }], expect: '#DIV/0!' },
  { n: '正常数字格引用保持求值', r: 102, c: 1, input: '=A5*2', expect: 20 },
  { n: '正常文本格引用保持原文', r: 103, c: 1, input: '=A2&"!"', expect: '甲!' },
  { n: 'IFERROR 正常分支不读备用错误格', r: 104, c: 1, input: '=IFERROR(A5,A10)', setup: [{ r: 9, c: 0, v: '=1/0' }], expect: '10' },
  { n: '公式中的 # 开头文本不是错误', r: 105, c: 1, input: '="#hello"', expect: '#hello', text: true },
  { n: '引用原始 # 开头文本不是错误', r: 106, c: 1, input: '=A10', setup: [{ r: 9, c: 0, v: '#hello' }], expect: '#hello', text: true },

  /* F2.2：引用只有实际执行时才校验；区域两端均检查，合法反向区域仍可求值。 */
  { n: 'IFERROR 捕获直接越界引用', r: 107, c: 1, input: '=IFERROR(A600,99)', expect: 99 },
  { n: 'IFERROR 未使用越界备用分支不失败', r: 108, c: 1, input: '=IFERROR(1,A600)', expect: 1 },
  { n: 'IF 真分支跳过越界备用引用', r: 109, c: 1, input: '=IF(1,2,A600)', expect: 2 },
  { n: 'IF 假分支跳过越界备用引用', r: 110, c: 1, input: '=IF(0,A600,2)', expect: 2 },
  { n: '正向越界区域报错', r: 111, c: 1, input: '=SUM(A1:A600)', expect: '#REF!' },
  { n: '反向越界行区域报错', r: 112, c: 1, input: '=SUM(A600:A1)', expect: '#REF!' },
  { n: '反向越界列区域报错', r: 113, c: 1, input: '=SUM(ZZ1:A1)', expect: '#REF!' },
  { n: 'IFERROR 捕获反向越界区域', r: 114, c: 1, input: '=IFERROR(SUM(A600:A1),99)', expect: 99 },
  { n: '上游越界引用传播 #REF!', r: 115, c: 1, input: '=A10', setup: [{ r: 9, c: 0, v: '=A600' }], expect: '#REF!' },
  { n: 'IFERROR 捕获上游 #REF!', r: 116, c: 1, input: '=IFERROR(A10,99)', setup: [{ r: 9, c: 0, v: '=A600' }], expect: 99 },
  { n: '区域引用传播上游 #REF!', r: 117, c: 1, input: '=SUM(A10:A10)', setup: [{ r: 9, c: 0, v: '=A600' }], expect: '#REF!' },
  { n: '第零行引用报错', r: 118, c: 1, input: '=A0', expect: '#REF!' },
  { n: '反向区域第零行端点报错', r: 119, c: 1, input: '=SUM(A1:A0)', expect: '#REF!' },
  { n: '合法反向数值区域正常求和', r: 120, c: 1, input: '=SUM(A6:A5)', expect: 30 },
  { n: '最大合法行不越界', r: 121, c: 1, input: '=A500', expect: '' },
  { n: 'ROW 显式越界引用报错', r: 122, c: 1, input: '=ROW(A600)', expect: '#REF!' },
  { n: 'IFERROR 捕获 ROW 越界引用', r: 123, c: 1, input: '=IFERROR(ROW(A600),99)', expect: 99 },
  { n: 'IF 未使用 ROW 越界分支不失败', r: 124, c: 1, input: '=IF(1,2,ROW(A600))', expect: 2 },

  /* F2.2 双树复核：吸收对照组互补边界场景。 */
  { n: 'IFERROR 正常原始格不读越界备用', r: 125, c: 1, input: '=IFERROR(A1,A600)', setup: [{ r: 0, c: 0, v: '7' }], expect: '7' },
  { n: 'IFERROR 两分支都越界仍传播', r: 126, c: 1, input: '=IFERROR(A600,A601)', expect: '#REF!' },
  { n: 'IFERROR 捕获越界列', r: 127, c: 1, input: '=IFERROR(ZZ1,99)', expect: 99 },
  { n: '最大行加一即越界', r: 128, c: 1, input: '=IFERROR(A501,99)', expect: 99 },
  { n: '最大合法行区域可求和', r: 129, c: 1, input: '=SUM(A500:A500)', expect: 0 },

  /* F2.2 独立审查：错误不能被兄弟 IFERROR 清除；语法检查先于引用错误。 */
  { n: '兄弟 IFERROR 不清除前置 #REF!', r: 130, c: 1, input: '=SUM(A600,IFERROR(1,2))', expect: '#REF!' },
  { n: '算术右支 IFERROR 不清除前置 #REF!', r: 131, c: 1, input: '=A600+IFERROR(1,2)', expect: '#REF!' },
  { n: '兄弟 IFERROR 捕获其他错误也不清除 #REF!', r: 132, c: 1, input: '=SUM(A600,IFERROR(1/0,2))', expect: '#REF!' },
  { n: '外层 IFERROR 捕获整个组合表达式的 #REF!', r: 133, c: 1, input: '=IFERROR(SUM(A600,IFERROR(1,2)),99)', expect: 99 },
  { n: '组合公式上游 #REF! 跨格传播', r: 134, c: 1, input: '=A10', setup: [{ r: 9, c: 0, v: '=A600+IFERROR(1,2)' }], expect: '#REF!' },
  { n: 'IFERROR 不用 #REF! 吞掉参数残余 token', r: 135, c: 1, input: '=IFERROR(A600 2,99)', expect: '#ERROR!' },
  { n: 'IFERROR 不用 #REF! 吞掉未知字符', r: 136, c: 1, input: '=IFERROR(A600@,99)', expect: '#ERROR!' },
  { n: '越界引用后的残余 token 优先报语法错误', r: 137, c: 1, input: '=A600 2', expect: '#ERROR!' },
  { n: '越界引用后合法运算仍可被 IFERROR 捕获', r: 138, c: 1, input: '=IFERROR(A600+2,99)', expect: 99 },
  { n: '括号中的越界引用仍可被 IFERROR 捕获', r: 139, c: 1, input: '=IFERROR((A600),99)', expect: 99 },

  /* F1.3：未使用分支必须语法正确，但 dry-run 不执行其中的函数或引用。 */
  { n: 'IF 未使用真分支残余 token 报错', r: 140, c: 1, input: '=IF(1,2,3 4)', expect: '#ERROR!' },
  { n: 'IF 未使用假分支残余 token 报错', r: 141, c: 1, input: '=IF(0,2 3,4)', expect: '#ERROR!' },
  { n: 'IFERROR 未使用备用分支残余 token 报错', r: 142, c: 1, input: '=IFERROR(1,2 3)', expect: '#ERROR!' },
  { n: 'IF 未使用嵌套函数空参数报错', r: 143, c: 1, input: '=IF(1,2,SUM(1,))', expect: '#ERROR!' },
  { n: 'IFERROR 未使用嵌套函数空参数报错', r: 144, c: 1, input: '=IFERROR(1,SUM(1,))', expect: '#ERROR!' },
  { n: '未使用嵌套 IF 参数数量错误', r: 145, c: 1, input: '=IF(1,2,IF(1))', expect: '#ERROR!' },
  { n: '未使用嵌套 IFERROR 参数数量错误', r: 146, c: 1, input: '=IFERROR(1,IFERROR(1))', expect: '#ERROR!' },
  { n: '未使用 ROW 多参数报错', r: 147, c: 1, input: '=IF(1,2,ROW(A1,A2))', expect: '#ERROR!' },
  { n: '未使用分支未知字符报错', r: 148, c: 1, input: '=IF(1,2,@1)', expect: '#ERROR!' },
  { n: 'dry-run 不执行未知函数', r: 149, c: 1, input: '=IF(1,2,UNKNOWN(1,2))', expect: 2 },
  { n: 'dry-run 不执行嵌套 IFERROR', r: 150, c: 1, input: '=IF(1,2,IFERROR(1/0,3))', expect: 2 },
  { n: 'dry-run 支持括号与算术优先级', r: 151, c: 1, input: '=IF(1,2,(1+2)*3)', expect: 2 },
  { n: 'dry-run 允许无参数普通函数', r: 152, c: 1, input: '=IF(1,2,SUM())', expect: 2 },
  { n: 'dry-run 允许无参数 ROW', r: 153, c: 1, input: '=IF(1,2,ROW())', expect: 2 },

  /* F1.3 双树复核：吸收对照组更细的语法与求值隔离场景。 */
  { n: '未使用真分支另一形态残余报错', r: 154, c: 1, input: '=IF(0,3 4,2)', expect: '#ERROR!' },
  { n: '未使用分支内函数参数残余报错', r: 155, c: 1, input: '=IF(1,2,SUM(3 4))', expect: '#ERROR!' },
  { n: '未使用分支内未知字符报错', r: 156, c: 1, input: '=IFERROR(1,2@)', expect: '#ERROR!' },
  { n: '未使用分支内坏 token 报错', r: 157, c: 1, input: '=IF(1,2,1@2)', expect: '#ERROR!' },
  { n: '未使用分支引用后残余报错', r: 158, c: 1, input: '=IF(1,2,A600 2)', expect: '#ERROR!' },
  { n: '未使用分支括号内残余报错', r: 159, c: 1, input: '=IF(1,2,(3 4))', expect: '#ERROR!' },
  { n: '未使用分支嵌套 IF 残余报错', r: 160, c: 1, input: '=IF(0,IF(1,2 3,4),5)', expect: '#ERROR!' },
  { n: '未使用分支嵌套 IFERROR 残余报错', r: 161, c: 1, input: '=IF(1,2,IFERROR(1 2,99))', expect: '#ERROR!' },
  { n: '备用分支嵌套 IF 残余报错', r: 162, c: 1, input: '=IFERROR(1,IF(0,2 3,4))', expect: '#ERROR!' },
  { n: '未使用分支合法函数后残余报错', r: 163, c: 1, input: '=IF(1,2,SUM(A1:A2) 5)', expect: '#ERROR!' },
  { n: '未使用分支除零不报求值错误', r: 164, c: 1, input: '=IF(1,2,IF(0,1/0,4))', expect: 2 },
  { n: '未使用分支越界区域不报', r: 165, c: 1, input: '=IF(1,2,SUM(A600:A601))', expect: 2 },
  { n: '未使用分支未知名称不报', r: 166, c: 1, input: '=IF(1,2,IF(0,UNKNOWN,3))', expect: 2 },
  { n: '未使用分支 ROW 越界不报', r: 167, c: 1, input: '=IFERROR(1,ROW(A600))', expect: 1 },
  { n: '未使用分支合法区域函数放行', r: 168, c: 1, input: '=IF(1,2,SUM(A5:A6))', expect: 2 },
  { n: '未使用备用分支合法区域放行', r: 169, c: 1, input: '=IFERROR(1,SUM(A5:A6))', expect: 1 },
  { n: '条件真时真分支正常取值', r: 170, c: 1, input: '=IF(1,SUM(A5:A6),1/0)', expect: 30 },
  { n: '未使用分支合法引用运算放行', r: 171, c: 1, input: '=IF(1,2,A5+A6)', expect: 2 },
  { n: '未使用分支百分号放行', r: 172, c: 1, input: '=IF(1,2,50%)', expect: 2 },
  { n: '未使用分支一元负号放行', r: 173, c: 1, input: '=IF(1,2,-A5)', expect: 2 },
  { n: '未使用分支字符串放行', r: 174, c: 1, input: '=IF(1,2,"文本")', expect: 2 },
  { n: '未使用分支区域引用放行', r: 175, c: 1, input: '=IF(1,2,A1:A2)', expect: 2 },
  { n: '未使用分支比较运算放行', r: 176, c: 1, input: '=IF(1,2,1<2)', expect: 2 },
  { n: '未使用分支幂与百分号组合放行', r: 177, c: 1, input: '=IF(1,2,2^3+50%)', expect: 2 },
];

let pass = 0, fail = 0;
const bad = [];

JSDOM.fromFile(path.join(ROOT, 'index.html'), {
  runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true,
  virtualConsole: new VirtualConsole(),
}).then(dom => {
  const w = dom.window;
  const run = () => setTimeout(() => {
    const res = w.eval(`(function(){
      var setup = ${JSON.stringify(SETUP)};
      setup.forEach(function (s) { setCellInput(s.r, s.c, s.v); });
      var cases = ${JSON.stringify(CASES)};
      var out = [];
      cases.forEach(function (c) {
        if (c.setup) c.setup.forEach(function (s) { setCellInput(s.r, s.c, s.v); });
        try { setCellInput(c.r, c.c, c.input); } catch (e) {}
        var ct = getCell(c.r, c.c);
        out.push({ n: c.n, expect: c.expect, text: !!c.text, v: ct ? ct.v : undefined, err: ct ? ct.err : undefined });
      });
      return out;
    })()`);

    res.forEach(t => {
      let got = t.v, isErr = !t.text && (typeof t.expect === 'string' && t.expect.charAt(0) === '#');
      if (isErr) got = t.err;
      let good;
      if (isErr) good = String(got) === String(t.expect) && t.v === '';
      else if (typeof t.expect === 'number') good = typeof got === 'number' && Math.abs(got - t.expect) < 1e-9 && !t.err;
      else good = String(got) === String(t.expect) && !t.err;
      const actual = isErr
        ? (t.err ? String(t.err) : '(无错误码)') + (t.v === '' ? '' : '，v=' + JSON.stringify(t.v))
        : String(t.v) + (t.err ? '（错误码=' + t.err + '）' : '');
      if (good) { pass++; console.log('  \u2713 ' + t.n); }
      else { fail++; bad.push(t.n + ' → 实际 ' + actual + '，期望 ' + t.expect); console.log('  \u2717 ' + t.n + ' → 实际 ' + actual + '，期望 ' + t.expect); }
    });
    console.log('\n=== 公式断言汇总 ===');
    console.log('PASS ' + pass + ' / FAIL ' + fail + '（共 ' + CASES.length + ' 条）');
    process.exit(fail ? 1 : 0);
  }, 900);
  if (w.document.readyState === 'complete') run();
  else w.addEventListener('load', run);
}).catch(e => { console.error(e); process.exit(1); });

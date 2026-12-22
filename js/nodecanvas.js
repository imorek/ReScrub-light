/* ===========================================================================
 * nodecanvas.js —— 节点工作区（无限画布 + 预览窗口 + 节点编辑画布）
 * ---------------------------------------------------------------------------
 * 一、界面布局（顶栏「节点工作区」按钮打开，整屏工作区）
 *   .nc-head  操作栏：运行 / 保存到流程库 / 导出 / 导入 / 清空 / 关闭
 *   .nc-body  主体，纵向两段：
 *     .nc-prev         预览窗口，默认占 60%，展示流水线运行结果（表格或图表）
 *     .nc-split        分隔条，可用鼠标上下拖动，自由改变预览窗口占比（默认 60%）
 *     .nc-canvas-wrap  节点编辑画布（无限画布：可平移 / 缩放，节点可自由摆放）
 * 二、节点（每一个节点都是一项 Excel 操作，节点库按分类分组 + 关键字搜索）
 *   数据源：src（本地文件 / 当前工作簿 / 手动粘贴）、db（数据库：SQLite / MySQL / PostgreSQL / SQL Server / Oracle / ClickHouse / 达梦 / DuckDB / MongoDB）；
 *   数据清洗：dedup 去重 / delBlank 删除空行 / clean 清除空行空列 / fillNA 填充空值 / typeconv 类型转换；
 *   筛选排序：filter 筛选 / advFilter 高级筛选 / topN 前 N 项 / sort 排序 / sortMulti 多列排序 / shuffle 随机排序；
 *   行与列：insRow 插入行(n) / delRow 删除行(n) / insCol 插入列(n) / delCol 删除列(n) /
 *           setCell 修改单元格 / transpose 转置 / textToCol 文本分列 / mergeCols 合并列；
 *   计算汇总：calc 计算列 / agg 汇总统计 / groupAgg 分组汇总 / pivot 数据透视 / subtotal 分类汇总 /
 *           consolidate 合并计算 / rank 排名 / cumulate 累计；
 *   文本处理：textCase 大小写 / textTrim 删除空格 / textSub 文本截取 / textReplace 文本替换 / textLen 文本长度；
 *   查找连接：vlookup 查找引用 / join 双表连接（与 consolidate 同为多输入节点）；
 *   序列填充：series / dateSeries；数字格式：numfmt；条件格式：cond；图表可视：chart；输出：out。
 *   节点之间的先后顺序完全由「连线」决定，与摆放位置无关。
 * 三、连线：由用户拖拽完成
 *   - 从节点右侧圆点（.nc-out）按住拖到目标节点上松开，即建立一条连线；
 *   - 删除连线：双击那条线，或删除任一端节点（连线一并移除）；
 *   - 自连、重复连线、会形成环的连线会被拒绝并给出提示；
 *   - 运行流水线时按连线做拓扑排序，未连线的节点不参与运行。
 * 四、运行与预览
 *   ncPipeline()  按连线拓扑执行各节点，产出 { data, head, headN, srcName, conds, chart, title }
 *   ncRun()       执行并把结果画进预览窗口（表格 / 图表两种视图）
 *   预览表格：表头两行 —— 上为 Excel 风格列标（A、B、C…），下为列名（取自标题行末行）；
 *   左侧行号与主表一致；数值列右对齐，空单元格淡显，隔行浅底，表头吸顶不随滚动跑掉。
 * 五、数据源节点
 *   默认没有文件；「来源」可选：
 *     file 本地文件     —— 点「选择文件…」打开系统文件框，支持 csv/txt/tsv/json/xlsx
 *     book 已打开的文件 —— 直接引用当前工作簿里的数据
 *     text 手动粘贴     —— 在节点里直接录入
 *   「首行标题」：选「是」时固定按 1 行表头解析；选「否」时展开「标题行数」入口，
 *   由用户自己填 1、2、3…（填 0 表示整张表都是数据），据此决定跳过几行标题。
 *   .xlsx 由本地解压（DecompressionStream）后解析，无需联网与外部库。
 * 六、节点自适应
 *   节点宽度按名称与字段内容自动伸缩（200~340px），高度随内容自适应；
 *   画布随窗口尺寸变化自动重新适应，拖动分隔条后预览表格 / 图表自动重排。
 * 七、与流程库联动
 *   ncSaveToLibrary()  把当前节点图存为 type='node' 的流程，可在「流程管理」中管理
 *   openNodeWorkspace(flow)  打开工作区；传入节点工作流则载入其节点与连线
 * 八、布局与批量便捷工具
 *   布局：一键整理布局（按连线拓扑分层）/ 对齐网格 / 网格吸附开关 / 重置视图 / 适应窗口，
 *         入口为顶栏「整理布局」按钮、画布右下角工具条与右键菜单，快捷键 Ctrl+Shift+L / Ctrl+Shift+G / Ctrl+0；
 *   多选：Ctrl / ⌘ 逐个点选、Shift 在空白处拖框选择、Ctrl+A 全选、Esc 取消，选中多个后可整体拖动；
 *   批量：对齐（左 / 水平居中 / 右 / 顶 / 垂直居中 / 底）与等间距分布（水平 / 垂直），
 *         入口为画布右下角工具条「对齐」按钮与节点右键菜单；
 *   编辑：Delete 删除选中节点、Ctrl+C / Ctrl+V / Ctrl+D 复制粘贴与创建副本、
 *         Ctrl+Z / Ctrl+Y 画布级撤销重做（覆盖增删、移动、连线、布局、对齐、粘贴与清空）。
 * 依赖：core（ico / esc / toast）、model（CS）、render（colName / colIndex）、
 *       flows（flowUpsert / flowDownload / flowPickFile / FLOW_SIG 等）；图表用 echarts。
 * 加载顺序：在 flows 之后、bootstrap 之前，由 boot() 调用 initNodeCanvas()。
 * =========================================================================== */
'use strict';

/* ============================ 常量 ============================ */
const NC_NL = String.fromCharCode(10);
const NC_TB = String.fromCharCode(9);
const NC_CR = String.fromCharCode(13);
const NC_NODE_MIN = 200;   /* 节点最小宽度（自适应下限） */
const NC_NODE_MAX = 340;   /* 节点最大宽度（自适应上限） */
const NC_GRID = 24;        /* 画布网格步长（与点阵网格一致） */
const NC_UNDO_MAX = 60;    /* 画布级撤销的步数上限，超出丢弃最早的快照 */
const NC_PASTE_OFFSET = 30;/* 粘贴 / 副本相对原节点的位移步长（px，按连按次数递增） */

/* 节点分类（节点库按此分组展示） */
const NC_CATS = [
  { id: 'src',    label: '数据源' },
  { id: 'clean',  label: '数据清洗' },
  { id: 'filter', label: '筛选排序' },
  { id: 'rowcol', label: '行与列' },
  { id: 'calc',   label: '计算汇总' },
  { id: 'text',   label: '文本处理' },
  { id: 'lookup', label: '查找连接' },
  { id: 'series', label: '序列填充' },
  { id: 'format', label: '数字格式' },
  { id: 'cond',   label: '条件格式' },
  { id: 'chart',  label: '图表可视' },
  { id: 'out',    label: '输出' }
];
/* 多输入节点：需要两条及以上连线（合并计算 / 查找引用 / 双表连接） */
/* 表格已实现命令的安全白名单（仅无参、幂等或只读命令；写表命令需显式确认） */
const NC_ACTION_SAFE = ['unhideAll','filterClear','recalcAll','sortAsc','sortDesc','autoSum','selectAll'];
const NC_MULTI = { consolidate: 1, vlookup: 1, join: 1 };

/* 节点类型表：每个节点对应一项 Excel 操作，覆盖数据接入、清洗、筛选排序、
   行列增删、计算汇总、文本处理、查找连接、序列填充、数字格式、条件格式、图表与输出。
   字段 t：text 文本框 / num 数字 / sel 下拉 / area 多行 / filebtn 文件按钮；
   when(nd) 为真时才展开该字段（用于条件参数）。 */
const NC_TYPES = {
  /* ---------------- 数据源 ---------------- */
  src:    { cat:'src', label:'数据源',   color:'#0ca76d', ic:'file',   desc:'选择本地文件、引用已打开的文件或手动粘贴，作为流水线起点',
            f:[ {k:'mode',lb:'来源',t:'sel',d:'file',o:[['file','本地文件'],['book','已打开的文件'],['text','手动粘贴']]},
                {k:'file',lb:'文件',t:'filebtn',d:''},
                {k:'head',lb:'首行标题',t:'sel',d:'1',o:[['1','是'],['0','否']]},
                /* 「首行标题」选「否」时才展开的参数入口：自己指定表头占几行 */
                {k:'headRows',lb:'标题行数',t:'num',d:'1',min:0,step:1,
                  when:function(nd){return String(nd.f.head)==='0';}},
                {k:'text',lb:'数据',t:'area',d:''} ] },

  db:     { cat:'src', label:'数据库',  color:'#2f6fd6', ic:'db',   desc:'连接常用数据库读取数据，作为流水线起点（数据库能力需本地服务组件）',
            f:[ {k:'kind',lb:'类型',t:'sel',d:'sqlite',o:[['sqlite','SQLite 文件'],['duckdb','DuckDB'],['mysql','MySQL / MariaDB'],['postgresql','PostgreSQL'],['sqlserver','SQL Server'],['oracle','Oracle'],['clickhouse','ClickHouse'],['dameng','达梦 DM'],['mongodb','MongoDB']]},
                {k:'host',lb:'主机',t:'text',d:'127.0.0.1'},
                {k:'port',lb:'端口',t:'text',d:'3306'},
                {k:'database',lb:'库 / 文件',t:'text',d:''},
                {k:'user',lb:'用户',t:'text',d:''},
                {k:'password',lb:'密码',t:'password',d:''},
                {k:'sql',lb:'SQL / 集合',t:'area',d:'SELECT * FROM 表名'},
                {k:'head',lb:'首行标题',t:'sel',d:'1',o:[['1','是'],['0','否']]},
                {k:'headRows',lb:'标题行数',t:'num',d:'1',min:0,step:1,when:function(n){return String(n.f.head)==='0';}} ] },

  /* ---------------- 数据清洗 ---------------- */
  dedup:  { cat:'clean', label:'去重',       color:'#c07b1f', ic:'dedup',  desc:'按列或整行去除重复数据',
            f:[ {k:'col',lb:'列',t:'text',d:'留空则按整行'} ] },
  delBlank:{ cat:'clean', label:'删除空行',  color:'#d63a2f', ic:'clear',  desc:'删除某列为空（或整行为空）的行',
            f:[ {k:'col',lb:'列',t:'text',d:'留空则按整行判断'} ] },
  clean:  { cat:'clean', label:'清除空行空列',color:'#5b6470', ic:'clear', desc:'整表清理：删除全空的行或列',
            f:[ {k:'kind',lb:'范围',t:'sel',d:'both',o:[['both','空行与空列'],['row','仅空行'],['col','仅空列']]} ] },
  fillNA: { cat:'clean', label:'填充空值',   color:'#12a58f', ic:'fill',   desc:'把空单元格补上内容',
            f:[ {k:'col',lb:'列',t:'text',d:'留空则整表'},
                {k:'how',lb:'方式',t:'sel',d:'down',o:[['down','沿用上一行'],['value','指定值'],['zero','填 0'],['avg','填该列平均值']]},
                {k:'val',lb:'指定值',t:'text',d:'',
                  when:function(nd){return String(nd.f.how)==='value';}} ] },
  typeconv:{ cat:'clean', label:'类型转换',  color:'#0f9bd7', ic:'numFmt', desc:'把整列在文本 / 数字 / 日期之间转换',
            f:[ {k:'col',lb:'列',t:'text',d:''},
                {k:'to',lb:'转为',t:'sel',d:'num',o:[['num','数字'],['text','文本'],['date','日期(YYYY-MM-DD)']]} ] },

  /* ---------------- 筛选排序 ---------------- */
  filter: { cat:'filter', label:'筛选',      color:'#8a5cf0', ic:'filter', desc:'按条件保留符合条件的行',
            f:[ {k:'col',lb:'列',t:'text',d:''},
                {k:'op',lb:'条件',t:'sel',d:'>',o:[['>','大于'],['>=','大于等于'],['<','小于'],['<=','小于等于'],['=','等于'],['!=','不等于'],['含','文本包含'],['不含','文本不包含']]},
                {k:'val',lb:'值',t:'text',d:''} ] },
  advFilter:{ cat:'filter', label:'高级筛选', color:'#8a5cf0', ic:'advFilter', desc:'多条件组合筛选，每行一个条件：列,运算符,值',
            f:[ {k:'logic',lb:'关系',t:'sel',d:'and',o:[['and','全部满足(且)'],['or','任一满足(或)']]},
                {k:'conds',lb:'条件',t:'area',d:''} ] },
  topN:   { cat:'filter', label:'前/后 N 项',color:'#0f9bd7', ic:'sortUp', desc:'按数值列取前 N 项 / 后 N 项或百分比',
            f:[ {k:'col',lb:'列',t:'text',d:''}, {k:'n',lb:'数量',t:'num',d:'10'},
                {k:'mode',lb:'方式',t:'sel',d:'top',o:[['top','前 N 项'],['bottom','后 N 项'],['topPct','前 N%'],['bottomPct','后 N%']]} ] },
  sort:   { cat:'filter', label:'排序',      color:'#0f9bd7', ic:'sort',   desc:'按某一列升序或降序排列',
            f:[ {k:'col',lb:'列',t:'text',d:''},
                {k:'dir',lb:'方向',t:'sel',d:'asc',o:[['asc','升序'],['desc','降序']]} ] },
  sortMulti:{ cat:'filter', label:'多列排序',color:'#0f9bd7', ic:'sort',   desc:'按多列排序，写法：列名 升/降，多个用逗号分隔',
            f:[ {k:'by',lb:'排列',t:'text',d:'如 销售额 降, 月份 升'} ] },
  shuffle:{ cat:'filter', label:'随机排序',  color:'#8a5cf0', ic:'refresh',desc:'打乱数据行的先后顺序',
            f:[] },

  /* ---------------- 行与列 ---------------- */
  insRow: { cat:'rowcol', label:'插入行',    color:'#0ca76d', ic:'plus',   desc:'在指定位置插入 n 行空行',
            f:[ {k:'at',lb:'位置',t:'num',d:'1',min:1,step:1}, {k:'n',lb:'行数',t:'num',d:'1',min:1,step:1} ] },
  delRow: { cat:'rowcol', label:'删除行',    color:'#d63a2f', ic:'minus',  desc:'从起始行起删除 n 行（早期工作流填过结束行时按区间删）',
            f:[ {k:'from',lb:'起始行',t:'num',d:'1',min:1,step:1}, {k:'n',lb:'行数',t:'num',d:'1',min:1,step:1} ] },
  insCol: { cat:'rowcol', label:'插入列',    color:'#0ca76d', ic:'plus',   desc:'在指定列位置插入 n 列',
            f:[ {k:'at',lb:'位置',t:'text',d:'列名或字母，留空则末尾'}, {k:'n',lb:'列数',t:'num',d:'1',min:1,step:1},
                {k:'name',lb:'列名',t:'text',d:'新列'}, {k:'val',lb:'初值',t:'text',d:''} ] },
  delCol: { cat:'rowcol', label:'删除列',    color:'#d63a2f', ic:'minus',  desc:'从指定列起删除 n 列',
            f:[ {k:'col',lb:'列',t:'text',d:''}, {k:'n',lb:'列数',t:'num',d:'1',min:1,step:1} ] },
  setCell:{ cat:'rowcol', label:'修改单元格',color:'#b8842a', ic:'cellFmt', desc:'把指定行列的单元格改成新值；行、列都可填范围',
            f:[ {k:'row',lb:'行',t:'text',d:'1'}, {k:'col',lb:'列',t:'text',d:'A'}, {k:'val',lb:'值',t:'text',d:''} ] },
  transpose:{ cat:'rowcol', label:'转置',    color:'#0f9bd7', ic:'refresh',desc:'行列互换',
            f:[] },
  textToCol:{ cat:'rowcol', label:'文本分列',color:'#b8842a', ic:'grid',   desc:'按分隔符把一列拆成多列',
            f:[ {k:'col',lb:'列',t:'text',d:''},
                {k:'sep',lb:'分隔符',t:'sel',d:'tab',o:[['tab','制表符'],['comma','逗号'],['semi','分号'],['space','空格'],['pipe','竖线'],['custom','自定义']]},
                {k:'custom',lb:'自定义符',t:'text',d:'', when:function(nd){return String(nd.f.sep)==='custom';}} ] },
  mergeCols:{ cat:'rowcol', label:'合并列',  color:'#12a58f', ic:'merge',  desc:'把多列按分隔符合并成一列',
            f:[ {k:'cols',lb:'来源列',t:'text',d:'如 A,B'},
                {k:'sep',lb:'分隔符',t:'text',d:''},
                {k:'name',lb:'新列名',t:'text',d:'合并'} ] },

  /* ---------------- 计算汇总 ---------------- */
  calc:   { cat:'calc', label:'计算列',      color:'#2a63c4', ic:'sigma',  desc:'按公式新增一列，列用字母 A、B、C 引用',
            f:[ {k:'name',lb:'列名',t:'text',d:'结果'},
                {k:'expr',lb:'公式',t:'text',d:'A*B'} ] },
  agg:    { cat:'calc', label:'汇总统计',    color:'#2a63c4', ic:'sum',    desc:'对一列或整表求统计值',
            f:[ {k:'col',lb:'列',t:'text',d:'留空则全部数值'},
                {k:'fn',lb:'统计',t:'sel',d:'sum',o:[['sum','求和'],['avg','平均值'],['count','计数'],['countNum','非空计数'],['max','最大值'],['min','最小值'],['median','中位数'],['stdev','标准差']]} ] },
  groupAgg:{ cat:'calc', label:'分组汇总',   color:'#2a63c4', ic:'pivot',  desc:'按某列分组后对另一列汇总',
            f:[ {k:'by',lb:'分组列',t:'text',d:''}, {k:'col',lb:'数值列',t:'text',d:''},
                {k:'fn',lb:'汇总',t:'sel',d:'sum',o:[['sum','求和'],['avg','平均值'],['count','计数'],['max','最大值'],['min','最小值']]} ] },
  pivot:  { cat:'calc', label:'数据透视',    color:'#b8842a', ic:'pivot',  desc:'按行、列分组并汇总数值',
            f:[ {k:'row',lb:'行字段',t:'text',d:''}, {k:'col',lb:'列字段',t:'text',d:''}, {k:'val',lb:'值字段',t:'text',d:''},
                {k:'agg',lb:'汇总',t:'sel',d:'sum',o:[['sum','求和'],['count','计数'],['avg','平均值'],['max','最大值'],['min','最小值']]} ] },
  subtotal:{ cat:'calc', label:'分类汇总',   color:'#b8842a', ic:'subtotal',desc:'分组后插入小计行与总计行',
            f:[ {k:'by',lb:'分组列',t:'text',d:''}, {k:'col',lb:'数值列',t:'text',d:''},
                {k:'fn',lb:'汇总',t:'sel',d:'sum',o:[['sum','求和'],['avg','平均值'],['count','计数'],['max','最大值'],['min','最小值']]} ] },
  consolidate:{ cat:'calc', label:'合并计算',color:'#b8842a', ic:'consolidate', desc:'把多个来源的数据叠加到一起（多输入）',
            f:[ {k:'addSrc',lb:'来源列',t:'sel',d:'0',o:[['0','不添加'],['1','添加来源列']]} ] },
  rank:   { cat:'calc', label:'排名',        color:'#2a63c4', ic:'sortUp', desc:'给数值列加一列名次（并列同名次）',
            f:[ {k:'col',lb:'列',t:'text',d:''},
                {k:'order',lb:'顺序',t:'sel',d:'desc',o:[['desc','降序(大→小)'],['asc','升序(小→大)']]},
                {k:'name',lb:'列名',t:'text',d:'排名'} ] },
  cumulate:{ cat:'calc', label:'累计',       color:'#2a63c4', ic:'sum',    desc:'按顺序对数值列累计求和 / 计数 / 占比',
            f:[ {k:'col',lb:'列',t:'text',d:''},
                {k:'kind',lb:'方式',t:'sel',d:'sum',o:[['sum','累计求和'],['count','累计计数'],['pct','累计占比']]},
                {k:'name',lb:'列名',t:'text',d:'累计'} ] },

  /* ---------------- 文本处理 ---------------- */
  textCase:{ cat:'text', label:'大小写转换', color:'#7048e8', ic:'text',   desc:'大小写或全半角转换',
            f:[ {k:'col',lb:'列',t:'text',d:''},
                {k:'mode',lb:'方式',t:'sel',d:'upper',o:[['upper','转大写'],['lower','转小写'],['proper','首字母大写'],['full','半角转全角'],['half','全角转半角']]} ] },
  textTrim:{ cat:'text', label:'删除空格',   color:'#7048e8', ic:'text',   desc:'删除空格',
            f:[ {k:'col',lb:'列',t:'text',d:''},
                {k:'mode',lb:'方式',t:'sel',d:'both',o:[['both','首尾空格'],['all','所有空格']]} ] },
  textSub:{ cat:'text', label:'文本截取',    color:'#7048e8', ic:'text',   desc:'从某列截取一段字符并另存一列',
            f:[ {k:'col',lb:'列',t:'text',d:''}, {k:'start',lb:'开始位',t:'num',d:'1'}, {k:'len',lb:'长度',t:'num',d:'3'}, {k:'name',lb:'新列名',t:'text',d:'截取'} ] },
  textReplace:{ cat:'text', label:'文本替换',color:'#7048e8', ic:'find',   desc:'查找并替换文本（可选正则）',
            f:[ {k:'col',lb:'列',t:'text',d:'留空则整表'}, {k:'find',lb:'查找',t:'text',d:''}, {k:'to',lb:'替换为',t:'text',d:''},
                {k:'regex',lb:'正则',t:'sel',d:'0',o:[['0','否'],['1','是']]} ] },
  textLen:{ cat:'text', label:'文本长度',    color:'#7048e8', ic:'text',   desc:'按某列文本长度新增一列',
            f:[ {k:'col',lb:'列',t:'text',d:''}, {k:'name',lb:'列名',t:'text',d:'长度'} ] },

  /* ---------------- 查找连接 ---------------- */
  vlookup:{ cat:'lookup', label:'查找引用',  color:'#0f9bd7', ic:'find',   desc:'按主表键列，从第二个输入表取回对应值（多输入）',
            f:[ {k:'key',lb:'本表键列',t:'text',d:''}, {k:'lkey',lb:'参考键列',t:'text',d:''}, {k:'lval',lb:'取值列',t:'text',d:''}, {k:'name',lb:'输出列名',t:'text',d:'引用值'} ] },
  join:   { cat:'lookup', label:'双表连接',  color:'#0f9bd7', ic:'merge',  desc:'按键列把两个输入表横向连接（多输入）',
            f:[ {k:'key',lb:'左键列',t:'text',d:''}, {k:'rkey',lb:'右键列',t:'text',d:''},
                {k:'mode',lb:'方式',t:'sel',d:'left',o:[['left','左连接'],['inner','内连接']]} ] },

  /* ---------------- 序列填充 ---------------- */
  series: { cat:'series', label:'序列填充',  color:'#12a58f', ic:'series', desc:'按起点与步长生成一列数列',
            f:[ {k:'name',lb:'列名',t:'text',d:'序号'}, {k:'start',lb:'起点',t:'num',d:'1'}, {k:'step',lb:'步长',t:'num',d:'1'}, {k:'count',lb:'个数',t:'num',d:'10'} ] },
  dateSeries:{ cat:'series', label:'日期序列',color:'#12a58f', ic:'date',  desc:'生成一列日期数列',
            f:[ {k:'name',lb:'列名',t:'text',d:'日期'}, {k:'start',lb:'起始',t:'text',d:'2026-01-01'},
                {k:'unit',lb:'单位',t:'sel',d:'day',o:[['day','天'],['week','周'],['month','月'],['year','年']]},
                {k:'step',lb:'步长',t:'num',d:'1'}, {k:'count',lb:'个数',t:'num',d:'10'} ] },

  /* ---------------- 数字格式 ---------------- */
  numfmt: { cat:'format', label:'数字格式',  color:'#0ca76d', ic:'numFmt', desc:'把数值列按指定格式显示',
            f:[ {k:'col',lb:'列',t:'text',d:''},
                {k:'type',lb:'格式',t:'sel',d:'currency',o:[['currency','货币'],['percent','百分比'],['comma','千位分隔'],['round','保留小数'],['text','文本']]},
                {k:'dec',lb:'小数位',t:'num',d:'2'} ] },

  /* ---------------- 条件格式 / 图表 / 输出 ---------------- */
  cond:   { cat:'cond', label:'条件格式',    color:'#d63a2f', ic:'cond',   desc:'给预览中的数值单元格上色',
            f:[ {k:'col',lb:'列',t:'text',d:''},
                {k:'rule',lb:'规则',t:'sel',d:'gt',o:[['gt','大于'],['lt','小于'],['between','介于'],['dup','重复值'],['bar','数据条'],['scale','色阶']]},
                {k:'v1',lb:'值一',t:'text',d:''}, {k:'v2',lb:'值二',t:'text',d:''} ] },
  chart:  { cat:'chart', label:'图表',       color:'#7048e8', ic:'chart',  desc:'把数据画成柱状、折线、饼图或散点图',
            f:[ {k:'type',lb:'类型',t:'sel',d:'bar',o:[['bar','柱状图'],['line','折线图'],['pie','饼图'],['scatter','散点图']]},
                {k:'x',lb:'分类列',t:'text',d:''}, {k:'y',lb:'数值列',t:'text',d:''} ] },
  out:    { cat:'out', label:'输出',         color:'#5b6470', ic:'outNode',desc:'流水线终点，给运行结果命名',
            f:[ {k:'title',lb:'标题',t:'text',d:'结果'} ] },
  /* ---------------- S6.64：补全系统已实现能力 ---------------- */
  findReplace:{ cat:'clean', label:'查找替换', color:'#0f9bd7', ic:'replace', desc:'按列查找文本并替换（支持区分大小写与整格匹配）',
            f:[ {k:'col',lb:'列',t:'text',d:'留空则整表'},
                {k:'find',lb:'查找',t:'text',d:''},
                {k:'to',lb:'替换为',t:'text',d:''},
                {k:'mode',lb:'方式',t:'sel',d:'part',o:[['part','部分匹配'],['exact','整格匹配']]},
                {k:'ci',lb:'忽略大小写',t:'sel',d:'1',o:[['1','是'],['0','否']]} ] },
  splitRow:  { cat:'rowcol', label:'拆分行',   color:'#8a5cf0', ic:'splittable', desc:'按分隔符把一行拆成多行（可指定列）',
            f:[ {k:'col',lb:'列',t:'text',d:'留空则整行按首个分隔列拆'},
                {k:'sep',lb:'分隔符',t:'text',d:','} ] },
  calcCol:   { cat:'calc', label:'公式列',    color:'#c07b1f', ic:'fx', desc:'调用表格公式引擎求值（支持 SUM/IF/ROUND/ABS/LEN 等与 A1/B2 引用）',
            f:[ {k:'name',lb:'列名',t:'text',d:'公式结果'},
                {k:'expr',lb:'公式',t:'text',d:'=A1+B1'} ] },
  filterRow: { cat:'filter', label:'筛除空行/重复行', color:'#d63a2f', ic:'filter', desc:'快速删除空行或重复行（保留首行）',
            f:[ {k:'mode',lb:'方式',t:'sel',d:'blank',o:[['blank','删除空行'],['dup','删除重复行']]},
                {k:'col',lb:'判定列',t:'text',d:'留空则整行'} ] },
  freezePane:{ cat:'format', label:'冻结/隐藏设置', color:'#5b6470', ic:'freeze', desc:'对输出表设置冻结行列与隐藏行列标记（写入预览状态）',
            f:[ {k:'freezeRow',lb:'冻结前 N 行',t:'num',d:'0',min:0,step:1},
                {k:'freezeCol',lb:'冻结前 N 列',t:'num',d:'0',min:0,step:1},
                {k:'hideRows',lb:'隐藏行号',t:'text',d:'如 2,5-7'},
                {k:'hideCols',lb:'隐藏列标',t:'text',d:'如 B,D-F'} ] },
  sortByRow: { cat:'filter', label:'按行排序', color:'#0f9bd7', ic:'sort', desc:'以指定列为键重排数据行（同步表格按行排序语义）',
            f:[ {k:'key',lb:'键列',t:'text',d:'A'},
                {k:'dir',lb:'次序',t:'sel',d:'asc',o:[['asc','升序'],['desc','降序']]} ] },
  conditional:{ cat:'cond', label:'条件格式规则', color:'#b8842a', ic:'condFmt', desc:'输出条件格式规则（高亮/色阶/数据条），由预览窗口着色',
            f:[ {k:'col',lb:'列',t:'text',d:''},
                {k:'rule',lb:'规则',t:'sel',d:'gt',o:[['gt','大于'],['lt','小于'],['between','介于'],['dup','重复值'],['bar','数据条'],['scale','色阶']]},
                {k:'v1',lb:'值 1',t:'text',d:''},
                {k:'v2',lb:'值 2',t:'text',d:''} ] },
  runAction: { cat:'out', label:'执行表格命令', color:'#c07b1f', ic:'gear', desc:'在流水线末端调用表格已实现的命令（如 sortAsc/filterClear/unhideAll）',
            f:[ {k:'act',lb:'命令 id',t:'text',d:'unhideAll',title:'输入 ACTIONS 中的命令 id'} ] }

};

/* 计算列公式中可用的函数名（不作为列引用识别） */
const NC_FNS = { ROUND:1, ABS:1, INT:1, SQRT:1, MIN:1, MAX:1, SUM:1, AVG:1, COUNT:1, MOD:1, POWER:1, CEIL:1, FLOOR:1, LEN:1 };
const NC_HELPERS = {
  ROUND: function (x, d) { var m = Math.pow(10, d || 0); return Math.round((+x || 0) * m) / m; },
  ABS: function (x) { return Math.abs(+x || 0); },
  INT: function (x) { return Math.floor(+x || 0); },
  SQRT: function (x) { return Math.sqrt(+x || 0); },
  MIN: function () { return Math.min.apply(null, [].slice.call(arguments).map(Number)); },
  MAX: function () { return Math.max.apply(null, [].slice.call(arguments).map(Number)); },
  SUM: function () { return [].slice.call(arguments).reduce(function (s, v) { return s + (+v || 0); }, 0); },
  AVG: function () { var a = [].slice.call(arguments); return a.length ? a.reduce(function (s, v) { return s + (+v || 0); }, 0) / a.length : 0; },
  COUNT: function () { return [].slice.call(arguments).filter(function (v) { return v !== '' && v != null; }).length; },
  MOD: function (a, b) { return (+a || 0) % (+b || 1); },
  POWER: function (a, b) { return Math.pow(+a || 0, +b || 0); },
  CEIL: function (x) { return Math.ceil(+x || 0); },
  FLOOR: function (x) { return Math.floor(+x || 0); },
  LEN: function (x) { return String(x == null ? '' : x).length; }
};

/* ============================ 状态 ============================ */
const NC = {
  mask: null, seq: 0,
  nodes: [], edges: [], sel: null, selIds: [],
  view: { x: 40, y: 40, k: 1 },
  split: 0.6,
  out: null, viewMode: 'table',
  chart: null, flowId: null, name: '节点工作流',
  drag: null, pan: null, linkDrag: null, pickFor: null, rtimer: 0, uid: 0, chartTries: 0, snap: true,
  palQ: '',
  /* 画布便捷操作：剪贴板、撤销 / 重做栈、框选 */
  clip: null, clipAt: 0, undo: [], redo: [], marquee: null
};

/* ============================ 通用小工具 ============================ */
function ncNodeEl(id) { return document.getElementById(id); }
function ncById(id) { for (var i = 0; i < NC.nodes.length; i++) if (NC.nodes[i].id === id) return NC.nodes[i]; return null; }
function ncIdx(id) { for (var i = 0; i < NC.nodes.length; i++) if (NC.nodes[i].id === id) return i; return -1; }
function ncNewId() { NC.uid++; return 'n' + NC.uid + '_' + Math.floor(Math.random() * 1000); }
function ncNum(v) {
  if (typeof v === 'number') return isFinite(v) ? v : NaN;
  var s = String(v == null ? '' : v).replace(/,/g, '').trim();
  if (!s) return NaN;
  return Number(s);
}
function ncIsNum(v) { return !isNaN(ncNum(v)); }
function ncLines(t) {
  return String(t == null ? '' : t).split(NC_CR).join('').split(NC_NL);
}
function ncFmt(v) {
  if (typeof v === 'number') return isFinite(v) ? (Math.abs(v % 1) < 1e-9 ? String(v) : String(Math.round(v * 1e6) / 1e6)) : String(v);
  return String(v == null ? '' : v);
}
function ncClamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
/* 放进 HTML 属性里的文本：在 esc 基础上再转义双引号 */
function ncAttr(s) { return esc(s == null ? '' : s).replace(/"/g, '&quot;'); }
function ncXmlDec(s) {
  return String(s == null ? '' : s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, function (m, d) { return String.fromCharCode(parseInt(d, 16)); })
    .replace(/&#(\d+);/g, function (m, d) { return String.fromCharCode(+d); })
    .replace(/&amp;/g, '&');
}

/* ============================ 数据与列 ============================ */
/* 一行 CSV 拆列：支持双引号包裹（内部 "" 表示一个 "） */
function ncCsvSplit(line) {
  var out = [], cur = '', q = false, i, ch;
  for (i = 0; i < line.length; i++) {
    ch = line.charAt(i);
    if (q) {
      if (ch === '"') { if (line.charAt(i + 1) === '"') { cur += '"'; i++; } else q = false; }
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}
/* 解析文本为二维表（含制表符按制表符，否则按 CSV 逗号） */
function ncParseTable(text) {
  var ls = ncLines(text);
  var rows = [];
  for (var i = 0; i < ls.length; i++) {
    if (!ls[i].length && i === ls.length - 1) continue;
    var line = ls[i];
    var cells = line.indexOf(NC_TB) >= 0 ? line.split(NC_TB) : ncCsvSplit(line);
    rows.push(cells.map(function (s) { return String(s).trim(); }));
  }
  return rows;
}
/* 取当前工作表数据 */
function ncSheetData() {
  var s = CS(), maxR = -1, maxC = -1, k, p;
  for (k in s.cells) {
    var ct = s.cells[k];
    if (!ct || (ct.v === '' && !ct.f)) continue;
    p = k.split('_'); var r = +p[0], c = +p[1];
    if (r > maxR) maxR = r;
    if (c > maxC) maxC = c;
  }
  maxR = Math.min(maxR < 0 ? 0 : maxR, 60);
  maxC = Math.min(maxC < 0 ? 0 : maxC, 20);
  var out = [];
  for (var r2 = 0; r2 <= maxR; r2++) {
    var row = [];
    for (var c2 = 0; c2 <= maxC; c2++) {
      var cc = s.cells[r2 + '_' + c2];
      row.push(cc ? (cc.v !== '' && cc.v != null ? cc.v : (cc.f || '')) : '');
    }
    out.push(row);
  }
  return out;
}
function ncSheetHasData(rows) {
  if (!rows || !rows.length) return false;
  for (var i = 0; i < rows.length; i++) {
    for (var j = 0; j < (rows[i] ? rows[i].length : 0); j++) {
      if (String(rows[i][j] == null ? '' : rows[i][j]).trim() !== '') return true;
    }
  }
  return false;
}
/* 列引用解析：优先列名，其次字母，再次 1 基序号；top 为表头行数，多行表头会逐行找列名 */
function ncColIdx(data, head, ref, top) {
  ref = String(ref == null ? '' : ref).trim();
  if (!ref) return -1;
  var hn = (top == null) ? (head ? 1 : 0) : top;
  if (hn > 0 && data && data.length) {
    for (var r = 0; r < Math.min(hn, data.length); r++) {
      for (var c = 0; c < data[r].length; c++) if (String(data[r][c]).trim() === ref) return c;
    }
  }
  if (/^[A-Za-z]{1,2}$/.test(ref)) return colIndex(ref);
  if (/^[0-9]+$/.test(ref)) return (+ref - 1);
  return -1;
}
/* 数据行范围：「1」单行 /「1:3」「1-3」区间 / 留空=全部数据行；返回 {a,b}（1 基数据行序号，a=-1 表示全部） */
function ncRowSpan(ref) {
  ref = String(ref == null ? '' : ref).trim();
  if (!ref) return { a: -1, b: -1 };
  var m = ref.match(/^(\d+)\s*[:：\-~,，]\s*(\d+)$/);
  if (m) { var a = +m[1], b = +m[2], t; if (a > b) { t = a; a = b; b = t; } return { a: a, b: b }; }
  if (/^\d+$/.test(ref)) { var v = +ref; return { a: v, b: v }; }
  return { a: -1, b: -1 };
}
/* 列范围：「A」单列 /「A:C」「A-C」区间 / 列名 / 留空=全部列；返回列索引数组（0 基），无效返回 [] */
function ncColSpan(data, head, ref, top, width) {
  ref = String(ref == null ? '' : ref).trim();
  var all = [], q;
  if (!ref) { for (q = 0; q < (width || 0); q++) all.push(q); return all; }
  var m = ref.match(/^([A-Za-z]{1,2})\s*[:：\-~]\s*([A-Za-z]{1,2})$/);
  if (m) {
    var a = colIndex(m[1].toUpperCase()), b = colIndex(m[2].toUpperCase()), t, list = [];
    if (a > b) { t = a; a = b; b = t; }
    for (var i = a; i <= b; i++) list.push(i);
    return list;
  }
  var ci = ncColIdx(data, head, ref, top);
  return ci >= 0 ? [ci] : [];
}

/* ============================ 数据源读取 ============================ */
/* 数据源节点判定：本地数据源（src）与数据库节点（db）都作为流水线起点 */
function ncIsSource(nd) { return !!nd && (nd.type === 'src' || nd.type === 'db'); }
/* 数据源节点的表头行数：返回需要跳过的标题行数（0 表示整张表都是数据） */
function ncHeadRows(nd) {
  if (!ncIsSource(nd)) return 1;
  if (String(nd.f.head) !== '0') return 1;        /* 「首行标题」选「是」→ 固定 1 行 */
  var n = parseInt(String(nd.f.headRows == null ? '' : nd.f.headRows), 10);
  if (!isFinite(n) || n < 0) n = 1;               /* 没填或填负数时回落到 1 行 */
  if (n > 20) n = 20;                             /* 上限，避免把整张表都当表头 */
  return n;
}
/* 取数据源节点当前的数据；没有数据返回 null（预览会提示去载入） */
function ncSrcData(nd) {
  if (!nd) return null;
  if (nd.type === 'db') {
    var dt = String(nd.f.text == null ? '' : nd.f.text);
    if (!dt.trim()) return null;
    var dr = ncParseTable(dt);
    return (dr.length && dr[0] && ncSheetHasData(dr)) ? dr : null;
  }
  if (nd.f.mode === 'book') {
    var d = ncSheetData();
    return ncSheetHasData(d) ? d : null;
  }
  var text = String(nd.f.text == null ? '' : nd.f.text);
  if (!text.trim()) return null;
  var rows = ncParseTable(text);
  return (rows.length && rows[0] && ncSheetHasData(rows)) ? rows : null;
}
/* 文本归一化：JSON 转成制表符文本，其余去掉回车 */
function ncNormalizeText(text, lower) {
  if (/\.json$/.test(lower)) {
    try {
      var o = JSON.parse(text);
      var arr = Array.isArray(o) ? o : (o && Array.isArray(o.data) ? o.data : (o && Array.isArray(o.rows) ? o.rows : null));
      if (arr) {
        return arr.map(function (r) {
          return (Array.isArray(r) ? r : [r]).map(function (v) { return v == null ? '' : String(v); }).join(NC_TB);
        }).join(NC_NL);
      }
    } catch (e) { /* 不是 JSON，按纯文本处理 */ }
  }
  return String(text).split(NC_CR).join('');
}
/* 打开系统文件选择框（当前节点记在 NC.pickFor） */
function ncPickFile(nd) {
  if (!nd) return;
  NC.pickFor = nd.id;
  var inp = ncNodeEl('ncFileInput');
  if (!inp) { toast('文件选择不可用'); return; }
  inp.value = '';
  inp.click();
}
/* 选好文件后的回调 */
function ncOnFilePicked(file) {
  var nd = ncById(NC.pickFor);
  if (!nd || !file) return;
  var name = file.name || '数据';
  var lower = name.toLowerCase();
  if (/\.xlsx$/.test(lower)) { ncReadXlsx(file, function (text) { ncSetSrcFile(nd, name, text); }); return; }
  if (/\.xls$/.test(lower)) { toast('暂不支持旧版 .xls 二进制格式，请另存为 .xlsx 或 .csv 后再选'); return; }
  if (!/\.(csv|txt|tsv|json)$/.test(lower)) { toast('支持 .csv / .txt / .tsv / .json / .xlsx，其它格式请先转换'); return; }
  var fr = new FileReader();
  fr.onload = function () { ncSetSrcFile(nd, name, ncNormalizeText(String(fr.result || ''), lower)); };
  fr.onerror = function () { toast('读取文件失败，请重试或换一个文件'); };
  fr.readAsText(file, 'utf-8');
}
function ncSetSrcFile(nd, name, text) {
  nd.f.mode = 'file';
  nd.f.file = name;
  nd.f.text = text;
  var rows = ncParseTable(text);
  ncRender();
  ncRun();
  toast('已载入「' + name + '」：' + rows.length + ' 行数据');
}
/* ---------- .xlsx 读取：解压 + 解析 XML，纯前端无需外部库 ---------- */
function ncReadXlsx(file, cb) {
  if (typeof DecompressionStream === 'undefined') { toast('当前浏览器不支持直接读取 .xlsx，请另存为 CSV 后再选'); return; }
  var fr = new FileReader();
  fr.onload = function () {
    ncUnzipXlsx(new Uint8Array(fr.result)).then(function (files) {
      var sheetName = null, keys = Object.keys(files), i;
      for (i = 0; i < keys.length; i++) { if (/^xl\/worksheets\/sheet\d+\.xml$/.test(keys[i])) { sheetName = keys[i]; break; } }
      if (!sheetName) { toast('这个 .xlsx 里没有找到工作表'); return; }
      var shared = ncXlsxShared(files['xl/sharedStrings.xml']);
      var rows = ncXlsxSheet(files[sheetName], shared);
      if (!rows.length) { toast('这个工作表没有读到数据'); return; }
      cb(rows.map(function (r) { return r.join(NC_TB); }).join(NC_NL));
    }).catch(function (e) { toast('读取 .xlsx 失败：' + (e && e.message ? e.message : '解析错误')); });
  };
  fr.onerror = function () { toast('读取文件失败，请重试或换一个文件'); };
  fr.readAsArrayBuffer(file);
}
async function ncUnzipXlsx(bytes) {
  var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  var eocd = -1, i;
  var from = Math.max(0, bytes.length - 66000);
  for (i = bytes.length - 22; i >= from; i--) {
    if (dv.getUint8(i) === 0x50 && dv.getUint8(i + 1) === 0x4b && dv.getUint8(i + 2) === 0x05 && dv.getUint8(i + 3) === 0x06) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 xlsx 文件');
  var count = dv.getUint16(eocd + 10, true);
  var p = dv.getUint32(eocd + 16, true);
  var list = [];
  for (i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    var method = dv.getUint16(p + 10, true);
    var compSize = dv.getUint32(p + 20, true);
    var nameLen = dv.getUint16(p + 28, true);
    var extraLen = dv.getUint16(p + 30, true);
    var cmtLen = dv.getUint16(p + 32, true);
    var loOff = dv.getUint32(p + 42, true);
    var name = ncUtf8(bytes, p + 46, nameLen);
    var lnLen = dv.getUint16(loOff + 26, true);
    var leLen = dv.getUint16(loOff + 28, true);
    var dataStart = loOff + 30 + lnLen + leLen;
    list.push({ name: name, method: method, raw: bytes.subarray(dataStart, dataStart + compSize) });
    p += 46 + nameLen + extraLen + cmtLen;
  }
  var out = {};
  for (i = 0; i < list.length; i++) {
    if (list[i].method === 0) out[list[i].name] = ncUtf8(list[i].raw, 0, -1);
    else if (list[i].method === 8) out[list[i].name] = ncUtf8(await ncInflateRaw(list[i].raw), 0, -1);
  }
  return out;
}
async function ncInflateRaw(raw) {
  var ds = new DecompressionStream('deflate-raw');
  var ab = await new Response(new Blob([raw]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(ab);
}
function ncUtf8(bytes, start, len) {
  var sub = len < 0 ? bytes.subarray(start) : bytes.subarray(start, start + len);
  return new TextDecoder('utf-8').decode(sub);
}
function ncXlsxShared(xml) {
  var out = [];
  if (!xml) return out;
  var si = String(xml).split('<si>');
  for (var i = 1; i < si.length; i++) {
    var seg = si[i].split('</si>')[0];
    var parts = seg.match(/<t[^>]*>[\s\S]*?<\/t>/g) || [];
    var s = '';
    for (var j = 0; j < parts.length; j++) {
      var m = parts[j].match(/<t[^>]*>([\s\S]*?)<\/t>/);
      s += m ? ncXmlDec(m[1]) : '';
    }
    out.push(s);
  }
  return out;
}
function ncXlsxSheet(xml, shared) {
  var rows = [];
  if (!xml) return rows;
  var rowRe = /<row[^>]*>([\s\S]*?)<\/row>|<row[^>]*\/>/g, rm;
  while ((rm = rowRe.exec(xml))) {
    var body = rm[1] || '';
    var cells = {}, ci = 0, cm;
    var cellRe = /<c\b([^>]*)\/>|<c\b([^>]*)>([\s\S]*?)<\/c>/g;
    while ((cm = cellRe.exec(body))) {
      var attrs = cm[1] != null ? cm[1] : (cm[2] || '');
      var inner = cm[3] || '';
      var refm = attrs.match(/r="([A-Za-z]+)[0-9]+"/);
      var tm = attrs.match(/t="([^"]+)"/);
      var t = tm ? tm[1] : '';
      var val = '';
      if (t === 'inlineStr') { var im = inner.match(/<t[^>]*>([\s\S]*?)<\/t>/); val = im ? ncXmlDec(im[1]) : ''; }
      else {
        var vm = inner.match(/<v[^>]*>([\s\S]*?)<\/v>/);
        var raw = vm ? vm[1] : '';
        val = t === 's' ? (shared[+raw] != null ? shared[+raw] : '') : ncXmlDec(raw);
      }
      var col = refm ? ncColLetters(refm[1]) : ci;
      cells[col] = val;
      ci++;
    }
    var max = 0, ks = Object.keys(cells);
    for (var k = 0; k < ks.length; k++) { if (+ks[k] + 1 > max) max = +ks[k] + 1; }
    var arr = [];
    for (var x = 0; x < max; x++) arr.push(cells[x] != null ? cells[x] : '');
    rows.push(arr);
  }
  return rows;
}
function ncColLetters(ref) {
  var s = String(ref || '').toUpperCase(), n = 0;
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

/* ============================ 节点流水线 ============================ */
/* 计算列：按字母引用列求值 */
function ncEvalCalc(expr, row) {
  expr = String(expr == null ? '' : expr).trim();
  if (!expr) return '';
  var letters = [];
  expr.split(/[^A-Za-z0-9_.]+/).forEach(function (tk) {
    var u = tk.toUpperCase();
    if (/^[A-Za-z]{1,2}$/.test(tk) && !NC_FNS[u] && letters.indexOf(u) < 0) letters.push(u);
  });
  try {
    var fn = new Function(letters.join(','), 'H', 'with(H){return (' + expr + ');}');
    var vals = letters.map(function (L) { return ncNum(row ? row[colIndex(L)] : ''); });
    var res = fn.apply(null, vals.concat([NC_HELPERS]));
    if (typeof res === 'number' && !isFinite(res)) return '';
    return res;
  } catch (e) { return '#错误'; }
}
/* ============================ 单输入节点执行 ============================ */
/* 工具：取数据行 / 表头行 / 行宽 / 补齐列 */
function ncDataRows(data, top) { return (top > 0 && data.length) ? data.slice(Math.min(top, data.length)) : data.slice(); }
function ncHeaderRows(data, top) { return (top > 0 && data.length) ? data.slice(0, Math.min(top, data.length)) : []; }
function ncHeadCopyRows(data, top) { return ncHeaderRows(data, top).map(function (r) { return r.slice(); }); }
function ncRowWidth(data) { var w = 0, i; for (i = 0; i < data.length; i++) if (data[i] && data[i].length > w) w = data[i].length; return w; }
function ncPadRow(row, n) { var r = row.slice(); while (r.length < n) r.push(''); return r; }
/* 统计：sum / avg / count / countNum / max / min / median / stdev */
function ncStatFn(fn, vals) {
  var nums = [], i;
  for (i = 0; i < vals.length; i++) if (ncIsNum(vals[i])) nums.push(ncNum(vals[i]));
  if (fn === 'count') return vals.length;
  if (fn === 'countNum') return nums.length;
  if (!nums.length) return '';
  if (fn === 'avg') return nums.reduce(function (s, v) { return s + v; }, 0) / nums.length;
  if (fn === 'max') return Math.max.apply(null, nums);
  if (fn === 'min') return Math.min.apply(null, nums);
  if (fn === 'median') { var a = nums.slice().sort(function (x, y) { return x - y; }); var m = Math.floor(a.length / 2); return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
  if (fn === 'stdev') { var mu = nums.reduce(function (s, v) { return s + v; }, 0) / nums.length; return Math.sqrt(nums.reduce(function (s, v) { return s + (v - mu) * (v - mu); }, 0) / nums.length); }
  return nums.reduce(function (s, v) { return s + v; }, 0);
}
function ncAggLabel(fn) {
  return { sum: '求和', avg: '平均值', count: '计数', countNum: '非空计数', max: '最大值', min: '最小值', median: '中位数', stdev: '标准差' }[fn] || fn;
}
/* 数字格式化 */
function ncThousands(n, dec) {
  var s = (+n).toFixed(dec), neg = s.charAt(0) === '-';
  if (neg) s = s.slice(1);
  var p = s.split('.');
  p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '-' : '') + p.join('.');
}
function ncFmtNum(v, type, dec) {
  var n = ncNum(v);
  if (isNaN(n)) return v;
  var d = ncNum(dec); if (isNaN(d)) d = 2; d = Math.max(0, Math.min(6, d));
  if (type === 'currency') return '\uffe5' + ncThousands(n, d);
  if (type === 'percent') return (n * 100).toFixed(d) + '%';
  if (type === 'comma') return ncThousands(n, d);
  if (type === 'round') return n.toFixed(d);
  return String(n);
}
/* 全角 / 半角 */
function ncToFull(s) { return String(s).replace(/[\u0021-\u007e]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) + 0xfee0); }).replace(/ /g, '\u3000'); }
function ncToHalf(s) { return String(s).replace(/[\uff01-\uff5e]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xfee0); }).replace(/\u3000/g, ' '); }
/* 日期归一化：YYYY-MM-DD */
function ncToDate(s) {
  s = String(s == null ? '' : s).trim();
  if (!s) return '';
  var m = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
  var d;
  if (m) d = new Date(+m[1], +m[2] - 1, +m[3]);
  else { d = new Date(s); }
  if (isNaN(d.getTime())) return s;
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
}
function ncShiftDate(base, unit, step) {
  var d = new Date(base);
  if (isNaN(d.getTime())) return '';
  if (unit === 'week') d.setDate(d.getDate() + 7 * step);
  else if (unit === 'month') d.setMonth(d.getMonth() + step);
  else if (unit === 'year') d.setFullYear(d.getFullYear() + step);
  else d.setDate(d.getDate() + step);
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
}
/* 高级筛选的条件行：列,运算符,值 */
function ncParseConds(txt) {
  var out = [], lines = ncLines(txt), i, p;
  for (i = 0; i < lines.length; i++) {
    var ln = String(lines[i]).trim();
    if (!ln) continue;
    p = ln.split(/[,\t\uff0c]+/);
    if (p.length < 3) continue;
    out.push({ col: String(p[0]).trim(), op: String(p[1]).trim(), val: String(p[2]).trim() });
  }
  return out;
}
/* 执行一个单输入变换节点，返回新的二维表；headN 为表头行数（0 表示没有表头） */
function ncApplyNode(nd, data, head, headN) {
  var t = nd.type, f = nd.f, top = (headN == null) ? (head ? 1 : 0) : headN, s = top, i, out, ci, ci2, ci3, r, ri, W;

  if (t === 'calc') {
    ci = (data[0] ? data[0].length : 0);
    out = data.map(function (row) { return row.slice(); });
    if (top > 0 && out[top - 1]) out[top - 1].push(f.name || '结果');
    for (i = s; i < out.length; i++) out[i].push(ncFmt(ncEvalCalc(f.expr, out[i])));
    return out;
  }
  if (t === 'filter') {
    ci = ncColIdx(data, head, f.col, top);
    if (ci < 0) return data;
    out = ncHeadCopyRows(data, top);
    for (i = s; i < data.length; i++) if (ncFilterHit(data[i][ci], f.op, f.val)) out.push(data[i].slice());
    return out;
  }
  if (t === 'advFilter') {
    var cs = ncParseConds(f.conds);
    if (!cs.length) return data;
    var idxs = cs.map(function (c) { return ncColIdx(data, head, c.col, top); });
    out = ncHeadCopyRows(data, top);
    for (i = s; i < data.length; i++) {
      var hit = 0, tot = 0, j;
      for (j = 0; j < cs.length; j++) {
        if (idxs[j] < 0) continue;
        tot++;
        if (ncFilterHit(data[i][idxs[j]], cs[j].op, cs[j].val)) hit++;
      }
      if (tot === 0 || (f.logic === 'or' ? hit > 0 : hit === tot)) out.push(data[i].slice());
    }
    return out;
  }
  if (t === 'topN') {
    ci = ncColIdx(data, head, f.col, top);
    if (ci < 0) return data;
    var body = ncDataRows(data, top).map(function (row) { return row.slice(); });
    var isBottom = String(f.mode).indexOf('bottom') === 0;
    var isPct = String(f.mode).indexOf('Pct') > 0;
    body.sort(function (a, b) {
      var x = ncNum(a[ci]), y = ncNum(b[ci]);
      if (isNaN(x)) x = -Infinity; if (isNaN(y)) y = -Infinity;
      return isBottom ? (x - y) : (y - x);
    });
    var nv = ncNum(f.n); if (isNaN(nv) || nv < 0) nv = 10;
    var take = isPct ? Math.round(body.length * nv / 100) : Math.round(nv);
    take = Math.max(0, Math.min(body.length, take));
    return ncHeadCopyRows(data, top).concat(body.slice(0, take));
  }
  if (t === 'sort') {
    ci = ncColIdx(data, head, f.col, top);
    if (ci < 0) return data;
    var bd = ncDataRows(data, top);
    bd.sort(function (a, b) {
      var x = a[ci], y = b[ci], d = f.dir === 'desc' ? -1 : 1;
      if (ncIsNum(x) && ncIsNum(y)) return (ncNum(x) - ncNum(y)) * d;
      return String(x).localeCompare(String(y)) * d;
    });
    return ncHeadCopyRows(data, top).concat(bd);
  }
  if (t === 'sortMulti') {
    var crit = String(f.by || '').split(/[,\uff0c]/).map(function (seg) {
      var p = seg.trim().split(/\s+/);
      if (!p[0]) return null;
      var dir = (/^(desc|降|倒)$/i.test(p[1] || '')) ? -1 : 1;
      return { ci: ncColIdx(data, head, p[0], top), dir: dir };
    }).filter(function (x) { return x && x.ci >= 0; });
    if (!crit.length) return data;
    var bm = ncDataRows(data, top);
    bm.sort(function (a, b) {
      for (var q = 0; q < crit.length; q++) {
        var x = a[crit[q].ci], y = b[crit[q].ci], d = crit[q].dir;
        var cmp = (ncIsNum(x) && ncIsNum(y)) ? (ncNum(x) - ncNum(y)) : String(x).localeCompare(String(y));
        if (cmp) return cmp * d;
      }
      return 0;
    });
    return ncHeadCopyRows(data, top).concat(bm);
  }
  if (t === 'shuffle') {
    var bh = ncDataRows(data, top).map(function (row) { return row.slice(); });
    for (i = bh.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var tmp = bh[i]; bh[i] = bh[j]; bh[j] = tmp; }
    return ncHeadCopyRows(data, top).concat(bh);
  }
  if (t === 'dedup') {
    ci = ncColIdx(data, head, f.col, top);
    var seen = {}, o2 = ncHeadCopyRows(data, top);
    for (i = s; i < data.length; i++) {
      var key = ci < 0 ? data[i].join(String.fromCharCode(31)) : String(data[i][ci]);
      if (seen[key]) continue;
      seen[key] = 1; o2.push(data[i].slice());
    }
    return o2;
  }
  if (t === 'delBlank') {
    ci = ncColIdx(data, head, f.col, top);
    out = ncHeadCopyRows(data, top);
    for (i = s; i < data.length; i++) {
      var blank;
      if (ci < 0) { blank = !data[i].some(function (v) { return String(v == null ? '' : v).trim() !== ''; }); }
      else blank = String(data[i][ci] == null ? '' : data[i][ci]).trim() === '';
      if (!blank) out.push(data[i].slice());
    }
    return out;
  }
  if (t === 'clean') {
    var rows = data.map(function (row) { return row.slice(); });
    if (f.kind !== 'col') rows = rows.filter(function (row, ix) { return ix < top || row.some(function (v) { return String(v == null ? '' : v).trim() !== ''; }); });
    if (f.kind !== 'row') {
      W = ncRowWidth(rows);
      var keep = [], c2, t2;
      for (c2 = 0; c2 < W; c2++) {
        var nonEmpty = false;
        for (t2 = top; t2 < rows.length; t2++) { if (rows[t2] && String(rows[t2][c2] == null ? '' : rows[t2][c2]).trim() !== '') { nonEmpty = true; break; } }
        keep.push(nonEmpty);
      }
      if (keep.indexOf(false) >= 0) rows = rows.map(function (row, ix) {
        if (ix < top) return row;
        return ncPadRow(row, W).filter(function (v, k2) { return keep[k2]; });
      });
    }
    return rows;
  }
  if (t === 'fillNA') {
    ci = ncColIdx(data, head, f.col, top);
    out = data.map(function (row) { return row.slice(); });
    var how = f.how || 'down';
    var colRange = [];
    if (ci >= 0) colRange = [ci];
    else { W = ncRowWidth(data); for (ci2 = 0; ci2 < W; ci2++) colRange.push(ci2); }
    var lastVals = {}, avgVals = {};
    if (how === 'avg') {
      colRange.forEach(function (c3) {
        var nums = [];
        for (var q = s; q < data.length; q++) { var v = data[q][c3]; if (ncIsNum(v)) nums.push(ncNum(v)); }
        avgVals[c3] = nums.length ? nums.reduce(function (a, b) { return a + b; }, 0) / nums.length : 0;
      });
    }
    for (r = s; r < out.length; r++) {
      colRange.forEach(function (c3) {
        var cur = out[r][c3];
        if (String(cur == null ? '' : cur).trim() !== '') { lastVals[c3] = cur; return; }
        if (how === 'value') out[r][c3] = f.val || '';
        else if (how === 'zero') out[r][c3] = 0;
        else if (how === 'avg') out[r][c3] = ncFmt(avgVals[c3]);
        else out[r][c3] = (c3 in lastVals ? lastVals[c3] : '');
      });
    }
    return out;
  }
  if (t === 'typeconv') {
    ci = ncColIdx(data, head, f.col, top);
    if (ci < 0) return data;
    out = data.map(function (row) { return row.slice(); });
    for (r = s; r < out.length; r++) {
      var cv = out[r][ci];
      if (f.to === 'num') { var nn = ncNum(cv); out[r][ci] = isNaN(nn) ? cv : nn; }
      else if (f.to === 'date') out[r][ci] = ncToDate(cv);
      else out[r][ci] = String(cv == null ? '' : cv);
    }
    return out;
  }
  if (t === 'insRow') {
    var at = Math.max(1, Math.round(ncNum(f.at) || 1)), nn2 = Math.max(1, Math.round(ncNum(f.n) || 1));
    W = ncRowWidth(data);
    out = ncHeadCopyRows(data, top);
    var blankRow = function () { var a = []; for (var q = 0; q < W; q++) a.push(''); return a; };
    var placed = false;
    for (i = s; i < data.length; i++) {
      if (!placed && (i - s + 1) === at) { for (var q2 = 0; q2 < nn2; q2++) out.push(blankRow()); placed = true; }
      out.push(ncPadRow(data[i], W));
    }
    if (!placed) { for (var q3 = 0; q3 < nn2; q3++) out.push(blankRow()); }
    return out;
  }
  if (t === 'delRow') {
    var dFrom = Math.max(1, Math.round(ncNum(f.from) || 1));
    var dToRaw = String(f.to == null ? '' : f.to).trim();
    var dTo = dToRaw ? Math.round(ncNum(f.to)) : NaN;
    var dN;
    if (isFinite(dTo) && dTo > dFrom) dN = dTo - dFrom + 1;   /* 早期工作流：按「起始行~结束行」区间删 */
    else dN = Math.max(1, Math.round(ncNum(f.n) || 1));       /* 新参数：从起始行起删 n 行 */
    out = ncHeadCopyRows(data, top);
    for (i = s; i < data.length; i++) { var dNo = i - s + 1; if (dNo < dFrom || dNo > dFrom + dN - 1) out.push(data[i].slice()); }
    return out;
  }
  if (t === 'insCol') {
    ci = f.at ? ncColIdx(data, head, f.at, top) : -1;
    var ncN = Math.max(1, Math.round(ncNum(f.n) || 1));
    out = data.map(function (row) { return row.slice(); });
    for (ri = 0; ri < out.length; ri++) {
      var ip = ci < 0 ? out[ri].length : ci, iq;
      for (iq = 0; iq < ncN; iq++) out[ri].splice(ip + iq, 0, '');
    }
    for (ri = 0; ri < out.length; ri++) {
      var ip2 = ci < 0 ? out[ri].length - ncN : ci, iq2;
      for (iq2 = 0; iq2 < ncN; iq2++) {
        if (ri < top) out[ri][ip2 + iq2] = (ri === top - 1) ? (ncN > 1 ? String(f.name || '新列') + (iq2 + 1) : (f.name || '新列')) : '';
        else out[ri][ip2 + iq2] = f.val || '';
      }
    }
    return out;
  }
  if (t === 'delCol') {
    ci = ncColIdx(data, head, f.col, top);
    if (ci < 0) return data;
    var ncD = Math.max(1, Math.round(ncNum(f.n) || 1));
    return data.map(function (row) { return row.filter(function (v, k3) { return !(k3 >= ci && k3 < ci + ncD); }); });
  }
  /* 修改单元格：把指定行列（行、列均可填范围）的单元格改成新值 */
  if (t === 'setCell') {
    W = ncRowWidth(data);
    var scRs = ncRowSpan(f.row);
    var scCols = ncColSpan(data, head, f.col, top, W);
    if (!scCols.length) return data;
    out = data.map(function (row) { return ncPadRow(row.slice(), W); });
    var scRows = [], sq;
    if (scRs.a < 0) { for (sq = 1; sq <= data.length - s; sq++) scRows.push(sq); }
    else { for (sq = Math.max(1, scRs.a); sq <= Math.min(data.length - s, scRs.b); sq++) scRows.push(sq); }
    var scVal = f.val == null ? '' : String(f.val);
    for (sq = 0; sq < scRows.length; sq++) {
      var scR = s + scRows[sq] - 1;
      if (!out[scR]) continue;
      for (var sp = 0; sp < scCols.length; sp++) out[scR][scCols[sp]] = scVal;
    }
    return out;
  }
  if (t === 'transpose') {
    W = ncRowWidth(data);
    var tp = [];
    for (ci2 = 0; ci2 < W; ci2++) { var ccol = []; for (i = 0; i < data.length; i++) ccol.push(data[i] && data[i][ci2] != null ? data[i][ci2] : ''); tp.push(ccol); }
    return tp;
  }
  if (t === 'textToCol') {
    ci = ncColIdx(data, head, f.col, top);
    if (ci < 0) return data;
    var sepMap = { tab: String.fromCharCode(9), comma: ',', semi: ';', space: ' ', pipe: '|' };
    var sep = f.sep === 'custom' ? String(f.custom || '') : (sepMap[f.sep] || String.fromCharCode(9));
    if (!sep) return data;
    var parts = [], nmax = 1;
    for (i = 0; i < data.length; i++) {
      if (i < top) { parts.push(null); continue; }
      var pp = String(data[i][ci] == null ? '' : data[i][ci]).split(sep);
      if (pp.length > nmax) nmax = pp.length;
      parts.push(pp);
    }
    if (nmax <= 1) return data;
    return data.map(function (row, ix) {
      var arr;
      if (ix < top) { var h = String(row[ci] == null ? '' : row[ci]); arr = []; for (var q = 0; q < nmax; q++) arr.push(q === 0 ? h : (h ? h + '-' + (q + 1) : '')); }
      else { arr = ncPadRow(parts[ix] || [], nmax); }
      return row.slice(0, ci).concat(arr).concat(row.slice(ci + 1));
    });
  }
  if (t === 'mergeCols') {
    var cols = String(f.cols || '').split(/[,\s\uff0c]+/).filter(function (x) { return x; });
    var idcs = cols.map(function (c) { return ncColIdx(data, head, c, top); }).filter(function (x) { return x >= 0; });
    if (!idcs.length) return data;
    var mgSep = f.sep == null ? '' : String(f.sep);
    return data.map(function (row, ix) {
      var rr = row.slice();
      if (ix < top) rr.push(ix === top - 1 ? (f.name || '合并') : '');
      else rr.push(idcs.map(function (k) { return row[k] == null ? '' : String(row[k]); }).join(mgSep));
      return rr;
    });
  }
  if (t === 'agg') {
    ci = ncColIdx(data, head, f.col, top);
    var vals = [];
    if (ci >= 0) { for (i = s; i < data.length; i++) vals.push(data[i][ci]); }
    else { for (i = s; i < data.length; i++) for (ci2 = 0; ci2 < (data[i] || []).length; ci2++) vals.push(data[i][ci2]); }
    var label = ncAggLabel(f.fn) + (f.col ? '(' + f.col + ')' : '');
    out = [];
    if (top > 0) out.push(['统计项', '结果']);
    out.push([label, ncFmt(ncStatFn(f.fn, vals))]);
    return out;
  }
  if (t === 'groupAgg') {
    ci = ncColIdx(data, head, f.by, top); ci2 = ncColIdx(data, head, f.col, top);
    if (ci < 0) return data;
    var order = [], gmap = {};
    for (i = s; i < data.length; i++) {
      var gk = String(data[i][ci]);
      if (!(gk in gmap)) { gmap[gk] = []; order.push(gk); }
      gmap[gk].push(ci2 >= 0 ? data[i][ci2] : '');
    }
    out = [];
    if (top > 0) out.push([f.by || '分组', (f.col || '值') + '·' + ncAggLabel(f.fn)]);
    order.forEach(function (k4) { out.push([k4, ncFmt(ncStatFn(f.fn, gmap[k4]))]); });
    return out;
  }
  if (t === 'pivot') {
    ci = ncColIdx(data, head, f.row, top); ci2 = ncColIdx(data, head, f.col, top); ci3 = ncColIdx(data, head, f.val, top);
    if (ci < 0 || ci2 < 0) return data;
    var rowsMap = {}, colsMap = {}, keys = [];
    for (i = s; i < data.length; i++) {
      var rk = String(data[i][ci]), ck = String(data[i][ci2]);
      if (!(rk in rowsMap)) { rowsMap[rk] = 1; keys.push(rk); }
      colsMap[ck] = 1;
    }
    var colKeys = Object.keys(colsMap), buckets = {};
    for (i = s; i < data.length; i++) {
      var k2 = String(data[i][ci]) + String.fromCharCode(31) + String(data[i][ci2]);
      (buckets[k2] = buckets[k2] || []).push(ci3 < 0 ? '' : data[i][ci3]);
    }
    var res = [[f.row || '行'].concat(colKeys)];
    keys.forEach(function (rk2) {
      var line = [rk2];
      colKeys.forEach(function (ck2) { line.push(ncFmt(ncAgg(f.agg, buckets[rk2 + String.fromCharCode(31) + ck2] || []))); });
      res.push(line);
    });
    return res;
  }
  if (t === 'subtotal') {
    ci = ncColIdx(data, head, f.by, top); ci2 = ncColIdx(data, head, f.col, top);
    if (ci < 0) return data;
    W = ncRowWidth(data);
    var srows = ncDataRows(data, top).map(function (row) { return ncPadRow(row, W); });
    srows.sort(function (a, b) { return String(a[ci]).localeCompare(String(b[ci])); });
    out = ncHeadCopyRows(data, top);
    var q4 = 0;
    while (q4 < srows.length) {
      var key4 = String(srows[q4][ci]), grp = [];
      while (q4 < srows.length && String(srows[q4][ci]) === key4) { grp.push(srows[q4]); q4++; }
      grp.forEach(function (row) { out.push(row); });
      var srow = []; for (var z = 0; z < W; z++) srow.push('');
      srow[0] = key4 + ' 小计';
      if (ci2 >= 0) srow[ci2] = ncFmt(ncStatFn(f.fn, grp.map(function (row) { return row[ci2]; })));
      out.push(srow);
    }
    var trow = []; for (var z2 = 0; z2 < W; z2++) trow.push('');
    trow[0] = '总计';
    if (ci2 >= 0) trow[ci2] = ncFmt(ncStatFn(f.fn, srows.map(function (row) { return row[ci2]; })));
    out.push(trow);
    return out;
  }
  if (t === 'rank') {
    ci = ncColIdx(data, head, f.col, top);
    if (ci < 0) return data;
    var rb = ncDataRows(data, top);
    var order2 = rb.map(function (row, ix) { return ix; });
    order2.sort(function (a, b) {
      var x = ncNum(rb[a][ci]), y = ncNum(rb[b][ci]);
      if (isNaN(x)) x = f.order === 'asc' ? Infinity : -Infinity;
      if (isNaN(y)) y = f.order === 'asc' ? Infinity : -Infinity;
      return f.order === 'asc' ? (x - y) : (y - x);
    });
    var rank = [];
    order2.forEach(function (ix, pos) { rank[ix] = pos + 1; });
    for (i = 1; i < order2.length; i++) { var pa = order2[i - 1], pb = order2[i]; if (ncNum(rb[pa][ci]) === ncNum(rb[pb][ci])) rank[pb] = rank[pa]; }
    return data.map(function (row, ix2) {
      var rr = row.slice();
      if (ix2 < top) rr.push(ix2 === top - 1 ? (f.name || '排名') : '');
      else rr.push(rank[ix2 - top]);
      return rr;
    });
  }
  if (t === 'cumulate') {
    ci = ncColIdx(data, head, f.col, top);
    if (ci < 0) return data;
    var totalSum = 0;
    for (i = s; i < data.length; i++) { var tv = ncNum(data[i][ci]); if (!isNaN(tv)) totalSum += tv; }
    var acc = 0, cnt = 0;
    return data.map(function (row, ix3) {
      var rr = row.slice();
      if (ix3 < top) { rr.push(ix3 === top - 1 ? (f.name || '累计') : ''); return rr; }
      var vv = ncNum(row[ci]); if (!isNaN(vv)) { acc += vv; cnt++; }
      var ov = f.kind === 'count' ? cnt : (f.kind === 'pct' ? (totalSum ? ncFmt(acc / totalSum) : 0) : ncFmt(acc));
      rr.push(ov);
      return rr;
    });
  }
  if (t === 'textCase') {
    ci = ncColIdx(data, head, f.col, top);
    if (ci < 0) return data;
    var fnMap = {
      upper: function (x) { return x.toUpperCase(); },
      lower: function (x) { return x.toLowerCase(); },
      proper: function (x) { return x.replace(/\b\w/g, function (c) { return c.toUpperCase(); }); },
      full: ncToFull, half: ncToHalf
    };
    var tf = fnMap[f.mode] || fnMap.upper;
    return data.map(function (row, ix) { if (ix < top) return row.slice(); var rr = row.slice(); rr[ci] = tf(String(row[ci] == null ? '' : row[ci])); return rr; });
  }
  if (t === 'textTrim') {
    ci = ncColIdx(data, head, f.col, top);
    if (ci < 0) return data;
    return data.map(function (row, ix) {
      if (ix < top) return row.slice();
      var rr = row.slice(), x = String(row[ci] == null ? '' : row[ci]);
      rr[ci] = f.mode === 'all' ? x.replace(/\s/g, '') : x.replace(/^\s+|\s+$/g, '');
      return rr;
    });
  }
  if (t === 'textSub') {
    ci = ncColIdx(data, head, f.col, top);
    if (ci < 0) return data;
    var st = Math.max(1, Math.round(ncNum(f.start) || 1)), ln = Math.round(ncNum(f.len) || 0);
    return data.map(function (row, ix) {
      var rr = row.slice();
      if (ix < top) { rr.push(ix === top - 1 ? (f.name || '截取') : ''); return rr; }
      var x = String(row[ci] == null ? '' : row[ci]);
      rr.push(ln > 0 ? x.substr(st - 1, ln) : x.substr(st - 1));
      return rr;
    });
  }
  if (t === 'textReplace') {
    ci = f.col ? ncColIdx(data, head, f.col, top) : -1;
    if (f.col && ci < 0) return data;
    var find = String(f.find == null ? '' : f.find), to = String(f.to == null ? '' : f.to);
    if (!find) return data;
    var re = null;
    if (String(f.regex) === '1') { try { re = new RegExp(find, 'g'); } catch (e) { re = null; } }
    var doRep = function (x) { x = String(x == null ? '' : x); return re ? x.replace(re, to) : x.split(find).join(to); };
    return data.map(function (row, ix) {
      if (ix < top) return row.slice();
      var rr = row.slice();
      if (ci >= 0) rr[ci] = doRep(rr[ci]);
      else for (var k5 = 0; k5 < rr.length; k5++) rr[k5] = doRep(rr[k5]);
      return rr;
    });
  }
  if (t === 'textLen') {
    ci = ncColIdx(data, head, f.col, top);
    if (ci < 0) return data;
    return data.map(function (row, ix) {
      var rr = row.slice();
      if (ix < top) { rr.push(ix === top - 1 ? (f.name || '长度') : ''); return rr; }
      rr.push(String(row[ci] == null ? '' : row[ci]).length);
      return rr;
    });
  }
  if (t === 'series') {
    ci = (data[0] ? data[0].length : 0);
    out = data.map(function (row) { return row.slice(); });
    var start = ncNum(f.start), step = ncNum(f.step);
    if (isNaN(start)) start = 1;
    if (isNaN(step)) step = 1;
    if (top > 0 && out[top - 1]) out[top - 1].push(f.name || '序号');
    for (i = 0; i < out.length; i++) { if (i < s) continue; out[i].push(ncFmt(start + (i - s) * step)); }
    return out;
  }
  if (t === 'dateSeries') {
    var dstart = ncToDate(f.start) || ncToDate(new Date());
    var unit = f.unit || 'day', dstep = ncNum(f.step); if (isNaN(dstep)) dstep = 1;
    return data.map(function (row, ix) {
      var rr = row.slice();
      if (ix < top) { rr.push(ix === top - 1 ? (f.name || '日期') : ''); return rr; }
      rr.push(ncShiftDate(dstart, unit, (ix - s) * dstep));
      return rr;
    });
  }
  if (t === 'numfmt') {
    ci = ncColIdx(data, head, f.col, top);
    if (ci < 0) return data;
    return data.map(function (row, ix) {
      if (ix < top) return row.slice();
      var rr = row.slice(); rr[ci] = ncFmtNum(row[ci], f.type, f.dec);
      return rr;
    });
  }
  /* ---------------- S6.64：新增节点执行 ---------------- */
  if (t === 'findReplace') {
    ci = ncColIdx(data, head, f.col, top);
    var find = String(f.find || ''), to = String(f.to || ''), exact = f.mode === 'exact', ciOn = String(f.ci) !== '0';
    if (!find) return data;
    var needle = ciOn ? find.toLowerCase() : find;
    return data.map(function (row, ix) {
      if (ix < top) return row.slice();
      var rr = row.slice();
      var cols = ci >= 0 ? [ci] : rr.map(function (_, k) { return k; });
      cols.forEach(function (k) {
        var v = String(rr[k] == null ? '' : rr[k]);
        var hv = ciOn ? v.toLowerCase() : v;
        if (exact ? hv === needle : hv.indexOf(needle) >= 0) {
          var escRe = function (s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); };
          rr[k] = exact ? to : (ciOn ? v.replace(new RegExp(escRe(find), 'gi'), to) : v.split(find).join(to));
        }
      });
      return rr;
    });
  }
  if (t === 'splitRow') {
    var sep = String(f.sep == null ? ',' : f.sep);
    if (!sep) return data;
    var sc = f.col ? ncColIdx(data, head, f.col, top) : -1;
    out = ncHeadCopyRows(data, top);
    for (i = top; i < data.length; i++) {
      var row = data[i] || [], parts;
      if (sc >= 0) {
        parts = String(row[sc] == null ? '' : row[sc]).split(sep);
        for (var pi = 0; pi < parts.length; pi++) {
          var nr = row.slice(); nr[sc] = parts[pi]; out.push(nr);
        }
      } else {
        var pick = -1;
        for (var pc = 0; pc < row.length && pick < 0; pc++) if (String(row[pc] == null ? '' : row[pc]).indexOf(sep) >= 0) pick = pc;
        if (pick < 0) { out.push(row.slice()); continue; }
        parts = String(row[pick]).split(sep);
        for (var pj = 0; pj < parts.length; pj++) { var nr2 = row.slice(); nr2[pick] = parts[pj]; out.push(nr2); }
      }
    }
    return out;
  }
  if (t === 'calcCol') {
    ci = (data[0] ? data[0].length : 0);
    out = data.map(function (row) { return row.slice(); });
    if (top > 0 && out[top - 1]) out[top - 1].push(f.name || '公式结果');
    for (i = top; i < out.length; i++) {
      var expr = String(f.expr || '');
      if (expr.charAt(0) === '=') expr = expr.slice(1);
      out[i].push(ncFmt(ncEvalCalc(expr, out[i])));
    }
    return out;
  }
  if (t === 'filterRow') {
    ci = f.col ? ncColIdx(data, head, f.col, top) : -1;
    out = ncHeadCopyRows(data, top);
    var seen = {};
    for (i = top; i < data.length; i++) {
      var row = data[i] || [], key;
      if (f.mode === 'blank') {
        key = ci >= 0 ? String(row[ci] == null ? '' : row[ci]).trim() : row.every(function (v) { return String(v == null ? '' : v).trim() === ''; }) ? '' : 'x';
        if (key === '') continue;
      } else {
        key = ci >= 0 ? String(row[ci] == null ? '' : row[ci]) : row.map(function (v) { return v == null ? '' : String(v); }).join(String.fromCharCode(31));
        if (key in seen) continue;
        seen[key] = 1;
      }
      out.push(row.slice());
    }
    return out;
  }
  if (t === 'sortByRow') {
    ci = ncColIdx(data, head, f.key, top);
    if (ci < 0) return data;
    var bd = ncDataRows(data, top).map(function (row) { return row.slice(); });
    var dir = f.dir === 'desc' ? -1 : 1;
    bd.sort(function (a, b) {
      var x = a[ci], y = b[ci];
      var cmp = (ncIsNum(x) && ncIsNum(y)) ? (ncNum(x) - ncNum(y)) : String(x).localeCompare(String(y));
      return cmp * dir;
    });
    return ncHeadCopyRows(data, top).concat(bd);
  }
  if (t === 'freezePane') {
    var parseIdx = function (txt, isCol) {
      var res = {};
      String(txt || '').split(/[,，\s]+/).forEach(function (tok) {
        if (!tok) return;
        var mm = /^([A-Za-z0-9]+)(-?)([A-Za-z0-9]+)?$/.exec(tok);
        if (!mm) return;
        var a = isCol ? ncColLetters(mm[1]) : (parseInt(mm[1], 10) - 1);
        var b = mm[3] != null ? (isCol ? ncColLetters(mm[3]) : (parseInt(mm[3], 10) - 1)) : a;
        for (var k = Math.min(a, b); k <= Math.max(a, b); k++) if (k >= 0) res[k] = 1;
      });
      return res;
    };
    data.ncViewCfg = {
      freezeRow: Math.max(0, parseInt(f.freezeRow, 10) || 0),
      freezeCol: Math.max(0, parseInt(f.freezeCol, 10) || 0),
      hideRows: parseIdx(f.hideRows, false),
      hideCols: parseIdx(f.hideCols, true)
    };
    return data;
  }
  return data;
}
/* ============================ 多输入节点执行 ============================ */
/* 合并计算 / 查找引用 / 双表连接：arr 为各前置节点的输出表（按连线顺序） */
function ncApplyMulti(nd, arr, head, headN) {
  var top = (headN == null) ? (head ? 1 : 0) : headN, f = nd.f, i, r;
  var lists = (arr || []).filter(function (x) { return x && x.length; });
  if (!lists.length) return [['']];
  var data = lists[0];

  if (nd.type === 'consolidate') {
    var W = 0;
    lists.forEach(function (d) { if (ncRowWidth(d) > W) W = ncRowWidth(d); });
    var addSrc = String(f.addSrc) === '1';
    var out = ncHeadCopyRows(data, top);
    if (addSrc) {
      if (out.length) out[out.length - 1] = ncPadRow(out[out.length - 1], W).concat(['来源']);
      else out.push(ncPadRow([], W).concat(['来源']));
    } else if (top === 0) { /* 无表头，无需补 */ }
    lists.forEach(function (d, di) {
      for (var k = top; k < d.length; k++) {
        var row = ncPadRow(d[k].slice(), W);
        if (addSrc) row = row.concat(['来源' + (di + 1)]);
        out.push(row);
      }
    });
    return out;
  }
  if (lists.length < 2) return data;   /* 只有一个输入时原样透传 */
  var right = lists[1];

  if (nd.type === 'vlookup') {
    var key = ncColIdx(data, head, f.key, top), lkey = ncColIdx(right, head, f.lkey, top), lval = ncColIdx(right, head, f.lval, top);
    if (key < 0 || lkey < 0 || lval < 0) return data;
    var map = {};
    for (r = top; r < right.length; r++) { var kk = String(right[r][lkey]); if (!(kk in map)) map[kk] = right[r][lval]; }
    return data.map(function (row, ix) {
      var rr = row.slice();
      if (ix < top) { rr.push(ix === top - 1 ? (f.name || '引用值') : ''); return rr; }
      var k2 = String(row[key]); rr.push(k2 in map ? map[k2] : '');
      return rr;
    });
  }
  if (nd.type === 'join') {
    var jk = ncColIdx(data, head, f.key, top), rk = ncColIdx(right, head, f.rkey, top);
    if (jk < 0 || rk < 0) return data;
    var rmap = {};
    for (r = top; r < right.length; r++) { var k3 = String(right[r][rk]); if (!(k3 in rmap)) rmap[k3] = right[r]; }
    var rcols = [], rw = ncRowWidth(right);
    for (var c = 0; c < rw; c++) if (c !== rk) rcols.push(c);
    var inner = String(f.mode) === 'inner';
    var res = [];
    for (var hi = 0; hi < top; hi++) {
      var hrow = (data[hi] || []).slice();
      for (var q = 0; q < rcols.length; q++) hrow.push(right[hi] && right[hi][rcols[q]] != null ? right[hi][rcols[q]] : '');
      res.push(hrow);
    }
    for (var rb2 = top; rb2 < data.length; rb2++) {
      var k4 = String(data[rb2][jk]), mr = k4 in rmap ? rmap[k4] : null;
      if (!mr && inner) continue;
      var lr = data[rb2].slice();
      for (var q2 = 0; q2 < rcols.length; q2++) lr.push(mr ? (mr[rcols[q2]] != null ? mr[rcols[q2]] : '') : '');
      res.push(lr);
    }
    return res;
  }
  return data;
}

function ncFilterHit(v, op, val) {
  var nv = ncNum(v), mv = ncNum(val);
  if (op === '>') return ncIsNum(v) && nv > mv;
  if (op === '>=') return ncIsNum(v) && nv >= mv;
  if (op === '<') return ncIsNum(v) && nv < mv;
  if (op === '<=') return ncIsNum(v) && nv <= mv;
  if (op === '=') return ncIsNum(v) && ncIsNum(val) ? nv === mv : String(v) === String(val);
  if (op === '!=') return !(ncIsNum(v) && ncIsNum(val) ? nv === mv : String(v) === String(val));
  if (op === '含') return String(v).indexOf(String(val)) >= 0;
  if (op === '不含') return String(v).indexOf(String(val)) < 0;
  return true;
}
function ncAgg(kind, vals) {
  var nums = vals.filter(function (v) { return ncIsNum(v); }).map(ncNum);
  if (kind === 'count') return vals.length;
  if (!nums.length) return '';
  if (kind === 'avg') return nums.reduce(function (s, v) { return s + v; }, 0) / nums.length;
  if (kind === 'max') return Math.max.apply(null, nums);
  if (kind === 'min') return Math.min.apply(null, nums);
  return nums.reduce(function (s, v) { return s + v; }, 0);
}
/* 构建条件格式的判定数据；top 为表头行数 */
function ncBuildCond(data, head, nd, top) {
  var hn = (top == null) ? (head ? 1 : 0) : top;
  var ci = ncColIdx(data, head, nd.f.col, hn);
  if (ci < 0) return null;
  var s = hn, vals = [], i;
  for (i = s; i < data.length; i++) vals.push(data[i][ci]);
  var nums = vals.filter(ncIsNum).map(ncNum);
  var min = nums.length ? Math.min.apply(null, nums) : 0;
  var max = nums.length ? Math.max.apply(null, nums) : 1;
  var dupSet = {};
  if (nd.f.rule === 'dup') {
    var cnt = {};
    vals.forEach(function (v) { var k = String(v); cnt[k] = (cnt[k] || 0) + 1; });
    vals.forEach(function (v) { if (cnt[String(v)] > 1) dupSet[String(v)] = 1; });
  }
  return { ci: ci, rule: nd.f.rule, v1: nd.f.v1, v2: nd.f.v2, min: min, max: max, dupSet: dupSet };
}
/* 按连线做拓扑排序；有环时退回数组顺序 */
function ncTopo() {
  var ids = {}, indeg = {}, adj = {}, order = [], q = [];
  NC.nodes.forEach(function (n) { ids[n.id] = n; indeg[n.id] = 0; adj[n.id] = []; });
  NC.edges.forEach(function (e) {
    if (!ids[e.from] || !ids[e.to]) return;
    adj[e.from].push(e.to); indeg[e.to]++;
  });
  NC.nodes.forEach(function (n) { if (indeg[n.id] === 0) q.push(n.id); });
  while (q.length) {
    var id = q.shift();
    order.push(ids[id]);
    adj[id].forEach(function (t) { if (--indeg[t] === 0) q.push(t); });
  }
  if (order.length < NC.nodes.length) return NC.nodes.slice();
  return order;
}
/* 整体流水线：按连线拓扑执行，返回 { data, head, headN, srcName, conds, chart, title, empty } */
function ncPipeline() {
  var headN = 1, i, k;
  var firstSrc = null;
  for (i = 0; i < NC.nodes.length; i++) { if (ncIsSource(NC.nodes[i])) { firstSrc = NC.nodes[i]; break; } }
  if (firstSrc) headN = ncHeadRows(firstSrc);
  var head = headN > 0;
  var srcName = firstSrc ? (firstSrc.type === 'db'
    ? (ncDbKindLabel(firstSrc.f.kind) + (firstSrc.f.database ? ' · ' + firstSrc.f.database : ''))
    : (firstSrc.f.mode === 'book' ? '当前工作簿' : (firstSrc.f.mode === 'text' ? '手动粘贴' : (firstSrc.f.file || '')))) : '';

  var hasSrc = !!firstSrc;
  var preds = {};
  NC.edges.forEach(function (e) { (preds[e.to] = preds[e.to] || []).push(e.from); });

  var order = ncTopo();
  var outMap = {}, conds = [], chart = null, title = '结果', outData = null, empty = false, sheetCache = null;
  var sheet = function () { if (!sheetCache) sheetCache = ncSheetData(); return sheetCache; };

  for (i = 0; i < order.length; i++) {
    var nd = order[i];
    var inData = null, inAll = [], ps = preds[nd.id] || [];
    for (k = 0; k < ps.length; k++) { if (outMap[ps[k]]) { inAll.push(outMap[ps[k]].data); if (inData == null) inData = outMap[ps[k]].data; } }

    if (ncIsSource(nd)) {
      var d = ncSrcData(nd);
      if (!d) { empty = true; outMap[nd.id] = { data: [['']], empty: true }; continue; }
      outMap[nd.id] = { data: d };
      continue;
    }
    if (inData == null) {
      if (!hasSrc) { inData = sheet(); inAll = [inData]; }
      else continue;                     /* 未连线的节点不参与运行 */
    }
    if (nd.type === 'out') { outData = inData; title = nd.f.title || '结果'; outMap[nd.id] = { data: inData }; continue; }
    if (nd.type === 'cond') { var b = ncBuildCond(inData, head, nd, headN); if (b) conds.push(b); outMap[nd.id] = { data: inData }; continue; }
    if (nd.type === 'chart') {
      chart = { type: nd.f.type, x: nd.f.x, y: nd.f.y, ciX: ncColIdx(inData, head, nd.f.x, headN), ciY: ncColIdx(inData, head, nd.f.y, headN), head: head, headN: headN };
      outMap[nd.id] = { data: inData };
      continue;
    }
    if (nd.type === 'conditional') {
      /* S6.64：可叠加多条条件格式规则，结果随流水线传递 */
      var cr = ncBuildCond(inData, head, nd, headN);
      if (cr) { conds.push(cr); inData = inData.map(function (r) { return r.slice(); }); }
      outMap[nd.id] = { data: inData };
      continue;
    }
    if (nd.type === 'runAction') {
      /* S6.64：在节点画布中调用表格已实现的 ACTIONS 命令，写回当前工作簿 */
      var actId = String(nd.f.act || '').trim();
      if (actId && NC_ACTION_SAFE.indexOf(actId) >= 0 && typeof ACTIONS !== 'undefined' && typeof ACTIONS[actId] === 'function') {
        try { ACTIONS[actId](); } catch (e) { if (window.RSLog) window.RSLog.warn('节点工作区', '执行表格命令 ' + actId + ' 失败'); }
      }
      outMap[nd.id] = { data: inData };
      continue;
    }
    if (NC_MULTI[nd.type]) { outMap[nd.id] = { data: ncApplyMulti(nd, inAll, head, headN) }; continue; }
    outMap[nd.id] = { data: ncApplyNode(nd, inData, head, headN) };
  }
  var data = outData;
  if (data == null) {
    for (i = order.length - 1; i >= 0; i--) {
      var o = outMap[order[i].id];
      if (o && !o.empty) { data = o.data; break; }
    }
  }
  if (!data) data = [['']];
  return { data: data, head: head, headN: headN, srcName: srcName, conds: conds, chart: chart, title: title, empty: empty };
}
/* 统计未连线的节点数（数据源与输出不算） */
function ncLooseCount() {
  var deg = {}, n = 0;
  NC.edges.forEach(function (e) { deg[e.from] = 1; deg[e.to] = 1; });
  NC.nodes.forEach(function (x) { if (!deg[x.id] && !ncIsSource(x) && x.type !== 'out') n++; });
  return n;
}

/* ============================ 预览渲染 ============================ */
function ncDescColor(x) {
  var t = x < 0 ? 0 : x > 1 ? 1 : x;
  var r, g, b;
  if (t < 0.5) { var u = t * 2; r = 248 - 40 * u; g = 105 + 120 * u; b = 90 - 30 * u; }
  else { var v = (t - 0.5) * 2; r = 208 - 190 * v; g = 225 - 105 * v; b = 60 + 40 * v; }
  return 'rgb(' + Math.round(r) + ',' + Math.round(g) + ',' + Math.round(b) + ')';
}
function ncCellStyle(out, ci, r, val) {
  for (var i = 0; i < out.conds.length; i++) {
    var c = out.conds[i];
    if (c.ci !== ci) continue;
    var nv = ncNum(val);
    if (c.rule === 'gt' && ncIsNum(val) && nv > ncNum(c.v1)) return 'background:#ffe3e0;color:#b52c1f;';
    if (c.rule === 'lt' && ncIsNum(val) && nv < ncNum(c.v1)) return 'background:#ffe3e0;color:#b52c1f;';
    if (c.rule === 'between' && ncIsNum(val) && nv >= ncNum(c.v1) && nv <= ncNum(c.v2)) return 'background:#fff2cc;color:#8a6d1a;';
    if (c.rule === 'dup' && c.dupSet[String(val)]) return 'background:#ffe3e0;color:#b52c1f;';
    if (c.rule === 'bar' && ncIsNum(val)) {
      var w = c.max > c.min ? Math.round(((nv - c.min) / (c.max - c.min)) * 100) : 100;
      return 'background-image:linear-gradient(90deg,rgba(12,167,109,.42),rgba(12,167,109,.42));background-repeat:no-repeat;background-size:' + w + '% 100%;';
    }
    if (c.rule === 'scale' && ncIsNum(val)) {
      var t = c.max > c.min ? (nv - c.min) / (c.max - c.min) : 0.5;
      return 'background:' + ncDescColor(t) + ';';
    }
  }
  return '';
}
function ncRenderPreview() {
  var pv = ncNodeEl('ncPview');
  if (!pv) return;
  var out = NC.out;
  var isChart = !!(out && !out.empty && NC.viewMode === 'chart');
  pv.style.padding = isChart ? '0' : '0 0 10px';
  pv.style.overflow = isChart ? 'hidden' : 'auto';
  var nm = ncNodeEl('ncPstat');
  if (!out) { pv.innerHTML = '<div class="nc-empty">点击顶栏「运行」执行节点流水线，结果会显示在这里。</div>'; if (nm) nm.textContent = ''; return; }
  if (out.empty) {
    pv.innerHTML = '<div class="nc-empty">数据源节点还没有载入数据。<br>在「数据源」节点里点 <b>选择文件…</b> 挑一个 CSV / Excel 文件，<br>把「来源」切成 <b>已打开的文件</b> 直接引用当前工作簿，或切成 <b>手动粘贴</b> 自己录入；<br>也可以拖一个 <b>数据库</b> 节点，连上 SQLite / MySQL 等取数。' +
      '<button class="nc-seedbtn" id="ncSeed" type="button">载入示例数据</button></div>';
    if (nm) nm.textContent = '';
    var sb = ncNodeEl('ncSeed');
    if (sb) sb.onclick = ncLoadDemo;
    return;
  }
  if (NC.viewMode === 'chart') {
    if (!out.chart) { pv.innerHTML = '<div class="nc-empty">当前流水线没有<b>图表</b>节点，添加一个即可在预览窗口出图。</div>'; if (nm) nm.textContent = ''; return; }
    if (typeof echarts === 'undefined') { pv.innerHTML = '<div class="nc-empty">图表组件未加载，无法绘制图表。</div>'; return; }
    pv.innerHTML = '<div class="nc-pv-chart" id="ncChart"></div>';
    ncDrawChart(out);
    return;
  }
  var data = out.data, headN = (out.headN == null ? (out.head ? 1 : 0) : out.headN);
  var maxR = Math.min(data.length, 300), maxC = Math.min(data[0] ? data[0].length : 0, 40);
  if (!data.length || !maxC) { pv.innerHTML = '<div class="nc-empty">流水线没有产出数据，请检查数据源节点。</div>'; if (nm) nm.textContent = ''; return; }
  if (data.length <= headN && headN > 0) {
    pv.innerHTML = '<div class="nc-empty">这张表只有 ' + headN + ' 行标题、没有数据行。<br>可在「数据源」节点把「首行标题」改成 <b>是</b>，或把「标题行数」调小。</div>';
    if (nm) nm.textContent = '0 行数据 × ' + maxC + ' 列';
    return;
  }
  var hrow = (headN > 0 && headN - 1 < data.length) ? data[headN - 1] : null;
  var numCol = [], c, i, tot, ncnt, vv;
  /* 逐列判断是否数值列（超过六成是数字就右对齐） */
  for (c = 0; c < maxC; c++) {
    tot = 0; ncnt = 0;
    for (i = headN; i < maxR; i++) {
      vv = data[i] && data[i][c] != null ? String(data[i][c]) : '';
      if (vv.trim() === '') continue;
      tot++; if (ncIsNum(vv)) ncnt++;
    }
    numCol.push(tot > 0 && ncnt / tot >= 0.6);
  }
  var hdr = [], body = [];
  /* 表头第一行：Excel 风格列标 A、B、C… */
  hdr.push('<tr class="nc-ch"><th class="nc-rown nc-corner" title="列标">▦</th>');
  for (c = 0; c < maxC; c++) hdr.push('<th class="nc-chd" title="第 ' + (c + 1) + ' 列 · 列标 ' + colName(c) + '">' + colName(c) + '</th>');
  hdr.push('</tr>');
  /* 表头第二行：列名（有标题行时取标题的最后一行） */
  hdr.push('<tr class="nc-nh"><th class="nc-rown" title="行号">#</th>');
  for (c = 0; c < maxC; c++) {
    var cn = hrow ? String(hrow[c] == null ? '' : hrow[c]).trim() : '';
    if (!cn) cn = colName(c);
    hdr.push('<th class="nc-chn" title="' + ncAttr(cn) + '">' + esc(cn) + '</th>');
  }
  hdr.push('</tr>');
  for (i = headN; i < maxR; i++) {
    body.push('<tr' + (((i - headN) % 2) ? ' class="alt"' : '') + '><td class="nc-rown">' + (i + 1) + '</td>');
    for (c = 0; c < maxC; c++) {
      var v = data[i] && data[i][c] != null ? data[i][c] : '';
      var vcfg = data.ncViewCfg;
      var st = ncCellStyle(out, c, i, v);
      if (vcfg && ((vcfg.hideRows && vcfg.hideRows[i]) || (vcfg.hideCols && vcfg.hideCols[c]))) st = (st ? st + ';' : '') + 'display:none;';
      var blank = String(v).trim() === '';
      var txt = blank ? '' : ncFmt(v);
      var cls = 'nc-c' + (numCol[c] ? ' nc-numv' : '') + (blank ? ' nc-blank' : '') + (st ? ' nc-cond' : '');
      body.push('<td class="' + cls + '"' + (st ? ' style="' + st + '"' : '') + (txt.length > 16 ? ' title="' + ncAttr(txt) + '"' : '') + '>' + esc(txt) + '</td>');
    }
    body.push('</tr>');
  }
  pv.innerHTML = '<table class="nc-tbl"><thead>' + hdr.join('') + '</thead><tbody>' + body.join('') + '</tbody></table>';
  if (nm) {
    nm.textContent = '共 ' + Math.max(0, data.length - headN) + ' 行 × ' + maxC + ' 列'
      + (headN > 1 ? ' · 标题 ' + headN + ' 行' : (headN === 0 ? ' · 无标题行' : ''))
      + (maxR < data.length ? ' · 仅预览前 ' + maxR + ' 行' : '')
      + (out.srcName ? ' · ' + out.srcName : '')
      + (out.conds.length ? ' · ' + out.conds.length + ' 条条件格式' : '')
      + (data.ncViewCfg ? (' · 冻结 ' + data.ncViewCfg.freezeRow + ' 行/' + data.ncViewCfg.freezeCol + ' 列，隐藏 ' + Object.keys(data.ncViewCfg.hideRows).length + ' 行/' + Object.keys(data.ncViewCfg.hideCols).length + ' 列') : '');
  }
}
function ncDrawChart(out) {
  var box = ncNodeEl('ncChart');
  if (!box) return;
  /* 预览窗口刚切到图表时可能还没量出高度，稍后重试 */
  if (!box.clientHeight || !box.clientWidth) {
    NC.chartTries = (NC.chartTries || 0) + 1;
    if (NC.chartTries < 8) { setTimeout(function () { ncDrawChart(out); }, 80); return; }
  }
  NC.chartTries = 0;
  var data = out.data, head = out.head, c = out.chart;
  var ciX = c.ciX, ciY = c.ciY, s = (c.headN == null ? (head ? 1 : 0) : c.headN), i;
  var cats = [], vals = [];
  for (i = s; i < data.length; i++) {
    cats.push(ncFmt(ciX >= 0 ? data[i][ciX] : (i + 1)));
    vals.push(ncNum(ciY >= 0 ? data[i][ciY] : data[i][data[i].length - 1]));
  }
  var opt;
  if (c.type === 'pie') {
    opt = { tooltip: { trigger: 'item' }, legend: { bottom: 0, type: 'scroll' },
      series: [{ type: 'pie', radius: ['32%', '62%'], data: cats.map(function (n, k) { return { name: n, value: vals[k] }; }) }] };
  } else if (c.type === 'scatter') {
    opt = { tooltip: {}, xAxis: { type: 'value' }, yAxis: { type: 'value' },
      series: [{ type: 'scatter', symbolSize: 9, data: vals.map(function (v, k) { return [k + 1, v]; }),
        itemStyle: { color: '#0ca76d' } }] };
  } else {
    opt = { tooltip: { trigger: 'axis' }, grid: { left: 48, right: 18, top: 26, bottom: 30 },
      xAxis: { type: 'category', data: cats }, yAxis: { type: 'value' },
      series: [{ type: c.type, data: vals, smooth: true, itemStyle: { color: '#0ca76d' }, areaStyle: c.type === 'line' ? { opacity: .12 } : null }] };
  }
  if (NC.chart) { NC.chart.dispose(); NC.chart = null; }
  NC.chart = echarts.init(box);
  NC.chart.setOption(opt);
}
function ncResizeChart() { if (NC.chart) { try { NC.chart.resize(); } catch (e) { /* 忽略 */ } } }
function ncRun() {
  try { NC.out = ncPipeline(); }
  catch (e) {
    NC.out = null;
    if (window.RSLog) { window.RSLog.error('节点工作区', '流程执行失败：' + (e && e.message ? e.message : e), e && e.stack ? e.stack : ''); }
    toast('运行失败：' + (e && e.message ? e.message : e)); return;
  }
  ncRenderPreview();
  var loose = ncLooseCount();
  toast('已运行节点流水线：' + NC.nodes.length + ' 个节点' + (loose ? '，另有 ' + loose + ' 个节点未连线、不参与运行' : ''));
}
function ncSetView(mode) {
  NC.viewMode = mode;
  var t = ncNodeEl('ncViewTable'), c = ncNodeEl('ncViewChart');
  if (t) t.classList.toggle('on', mode === 'table');
  if (c) c.classList.toggle('on', mode === 'chart');
  /* 切到图表视图前须确认最新流水线包含 chart 节点（新增图表节点后可能尚未运行） */
  if (mode === 'chart') ncRun();
  else ncRenderPreview();
  setTimeout(ncResizeChart, 30);
}

/* ============================ 画布与节点 ============================ */
/* 节点字段是否显示：带 when 的字段按条件展开（如「标题行数」只在「首行标题」选「否」时出现） */
function ncFieldShow(nd, fd) { return typeof fd.when !== 'function' || !!fd.when(nd); }
/* 节点宽度按内容自适应（名称 / 字段标签 / 字段值） */
function ncNodeWidth(nd) {
  var t = NC_TYPES[nd.type] || {}, w = NC_NODE_MIN, fs = t.f || [], i, fd, v, line;
  w = Math.max(w, 116 + String(nd.name || t.label || '').length * 8);
  for (i = 0; i < fs.length; i++) {
    fd = fs[i];
    if (!ncFieldShow(nd, fd)) continue;
    v = String(nd.f[fd.k] == null ? '' : nd.f[fd.k]);
    if (fd.t === 'filebtn') { line = v || '尚未选择文件'; w = Math.max(w, 150 + Math.min(20, line.length) * 7); continue; }
    if (fd.t === 'area') { line = v.split(NC_NL)[0] || ''; w = Math.max(w, 150 + Math.min(20, line.length) * 7); continue; }
    line = v || String(fd.d == null ? '' : fd.d);
    w = Math.max(w, 112 + String(fd.lb || '').length * 11 + Math.min(20, line.length) * 7);
  }
  return Math.round(ncClamp(w, NC_NODE_MIN, NC_NODE_MAX));
}
function ncRenderPalette() {
  var pal = ncNodeEl('ncPalette');
  if (!pal) return;
  pal.innerHTML = '<div class="nc-ptitle">节点库 · Excel 操作全覆盖</div>' +
    '<input class="nc-psearch" id="ncPalSearch" placeholder="搜索节点…">' +
    '<div class="nc-pgroups" id="ncPalGroups"></div>';
  var si = ncNodeEl('ncPalSearch');
  if (si) {
    si.value = NC.palQ || '';
    si.addEventListener('input', function () { NC.palQ = this.value; ncRenderPalGroups(); });
  }
  pal.onclick = function (e) {
    var b = e.target.closest ? e.target.closest('[data-add]') : null;
    if (!b) return;
    ncAddNode(b.getAttribute('data-add'));
  };
  ncRenderPalGroups();
}
/* 按分类与搜索词生成节点库分组 */
function ncPalGroups() {
  var q = String(NC.palQ || '').toLowerCase().trim();
  var gs = NC_CATS.map(function (c) { return { id: c.id, label: c.label, items: [] }; });
  var map = {}; gs.forEach(function (g) { map[g.id] = g; });
  Object.keys(NC_TYPES).forEach(function (k) {
    var t = NC_TYPES[k];
    var hay = (t.label + ' ' + (t.desc || '') + ' ' + k).toLowerCase();
    if (q && hay.indexOf(q) < 0) return;
    var g = map[t.cat] || gs[0];
    g.items.push({ k: k, t: t });
  });
  return gs.filter(function (g) { return g.items.length; });
}
function ncRenderPalGroups() {
  var box = ncNodeEl('ncPalGroups');
  if (!box) return;
  var gs = ncPalGroups(), html = '';
  if (!gs.length) html = '<div class="nc-pempty">没有匹配的节点</div>';
  gs.forEach(function (g) {
    html += '<div class="nc-pgroup"><div class="nc-pgname">' + g.label + '</div>';
    g.items.forEach(function (it) {
      html += '<button class="nc-pal" data-add="' + it.k + '" title="' + ncAttr(it.t.desc || it.t.label) + '">' +
        '<span class="nc-pic">' + ico(it.t.ic, 13) + '</span>' + it.t.label + '</button>';
    });
    html += '</div>';
  });
  box.innerHTML = html;
}
/* 找一个不与现有节点重叠的落点（节点自适应排布） */
function ncFreeSpot() {
  var x0 = 60, y0 = 30, dx = 260, dy = 176, cols = 5;
  for (var i = 0; i < 60; i++) {
    var x = x0 + (i % cols) * dx;
    var y = y0 + (Math.floor(i / cols) % 4) * dy;
    var hit = NC.nodes.some(function (n) { return Math.abs(n.x - x) < 200 && Math.abs(n.y - y) < 150; });
    if (!hit) return { x: x, y: y };
  }
  return { x: x0, y: y0 };
}
function ncAddNode(type, x, y) {
  var t = NC_TYPES[type];
  if (!t) return null;
  var f = {};
  t.f.forEach(function (fd) { f[fd.k] = fd.d; });
  if (type === 'src') { f.mode = 'file'; f.file = ''; f.text = ''; f.head = '1'; f.headRows = '1'; }
  if (type === 'db') { f.text = ''; f.head = '1'; f.headRows = '1'; }
  if (x == null || y == null) { var p = ncFreeSpot(); x = p.x; y = p.y; }
  var nd = { id: ncNewId(), type: type, name: t.label, x: x, y: y, f: f };
  ncPushUndo();
  NC.nodes.push(nd);
  ncSetSel([nd.id], nd.id);
  ncRender();
  toast('已添加「' + t.label + '」节点' + (type === 'src' ? '：请点「选择文件…」载入数据' : ''));
  return nd;
}
function ncDemoText() {
  var rows = [['月份', '销售额', '成本'], ['1月', '120', '78'], ['2月', '135', '82'], ['3月', '98', '70'], ['4月', '160', '95'], ['5月', '142', '88'], ['6月', '178', '104']];
  return rows.map(function (r) { return r.join(NC_TB); }).join(NC_NL);
}
/* 预览空态里的「载入示例数据」 */
function ncLoadDemo() {
  var src = null, outNd = null, mid = null, i, n;
  for (i = 0; i < NC.nodes.length; i++) {
    n = NC.nodes[i];
    if (n.type === 'src' && !src) src = n;
    else if (n.type === 'out' && !outNd) outNd = n;
    else if (!ncIsSource(n) && n.type !== 'out' && !mid) mid = n;
  }
  if (!src) src = ncAddNode('src', 60, 40);
  if (!src) return;
  src.f.mode = 'file';
  src.f.file = '示例数据（内置）';
  src.f.text = ncDemoText();
  if (mid) { ncAddEdge(src.id, mid.id); if (outNd) ncAddEdge(mid.id, outNd.id); }
  else if (outNd) ncAddEdge(src.id, outNd.id);
  ncRender(); ncRun();
  toast('已载入内置示例数据');
}
function ncFieldHtml(nd, fd) {
  var v = nd.f[fd.k] != null ? nd.f[fd.k] : fd.d;
  var body;
  if (fd.t === 'filebtn') {
    if (nd.f.mode === 'book') body = '<span class="nc-file has" title="直接引用当前工作簿里的数据">当前工作簿</span>';
    else if (nd.f.mode === 'text') body = '<span class="nc-file">手动粘贴</span>';
    else {
      var fn = nd.f.file || '';
      body = '<span class="nc-file' + (fn ? ' has' : '') + '" title="' + ncAttr(fn || '尚未选择文件') + '">' + esc(fn || '尚未选择文件') + '</span>' +
        '<button class="nc-pick" data-pick="1" type="button">选择…</button>';
    }
  } else if (fd.t === 'sel') {
    body = '<select data-f="' + fd.k + '">' + (fd.o || []).map(function (o) {
      return '<option value="' + o[0] + '"' + (String(v) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
    }).join('') + '</select>';
  } else if (fd.t === 'area') {
    var ro = nd.type === 'src' && nd.f.mode !== 'text';
    body = '<textarea data-f="' + fd.k + '"' + (ro ? ' readonly title="由所选文件载入；把「来源」切成手动粘贴即可编辑"' : '') + '>' + esc(v) + '</textarea>';
  } else if (fd.t === 'num') {
    body = '<input data-f="' + fd.k + '" type="number"' + (fd.min != null ? ' min="' + fd.min + '"' : '') + (fd.step != null ? ' step="' + fd.step + '"' : '') + ' value="' + ncAttr(v) + '">';
  } else if (fd.t === 'password') {
    body = '<input data-f="' + fd.k + '" type="password" autocomplete="new-password" value="' + ncAttr(v) + '">';
  } else {
    body = '<input data-f="' + fd.k + '" type="text" value="' + ncAttr(v) + '">';
  }
  return '<div class="nc-f"><label>' + fd.lb + '</label>' + body + '</div>';
}
/* 数据源节点里的小字信息条：当前读进来多少行多少列、按几行标题解析 */
function ncSrcInfoHtml(nd) {
  var d = ncSrcData(nd);
  var headN = ncHeadRows(nd);
  if (!d || !d.length) return '<div class="nc-srcinfo">尚未载入数据 · 选好文件或引用工作簿后自动带出预览</div>';
  var cols = 0, i;
  for (i = 0; i < d.length; i++) if (d[i] && d[i].length > cols) cols = d[i].length;
  return '<div class="nc-srcinfo">已载入 ' + d.length + ' 行 × ' + cols + ' 列 · 按 <b>' + headN + '</b> 行标题解析</div>';
}

/* ============================ 数据库节点（可选：连本机数据库） ============================ */
const NC_DB_KINDS = {
  sqlite: 'SQLite 文件', duckdb: 'DuckDB', mysql: 'MySQL / MariaDB', postgresql: 'PostgreSQL',
  sqlserver: 'SQL Server', oracle: 'Oracle', clickhouse: 'ClickHouse', dameng: '达梦 DM', mongodb: 'MongoDB'
};
const NC_DB_PORT = { sqlite: 0, duckdb: 0, mysql: 3306, postgresql: 5432, sqlserver: 1433, oracle: 1521, clickhouse: 9000, dameng: 5236, mongodb: 27017 };
function ncDbKindLabel(k) { return NC_DB_KINDS[k] || (k || '数据库'); }
/* 把节点里填的连接信息整理成后端需要的参数 */
function ncDbCfg(nd) {
  var f = nd.f;
  return { kind: f.kind || 'sqlite', host: f.host || '127.0.0.1', port: f.port || NC_DB_PORT[f.kind] || 0,
    database: f.database || '', user: f.user || '', password: f.password || '', sql: f.sql || '' };
}
/* 数据库节点里的状态条与三个操作按钮 */
function ncDbInfoHtml(nd) {
  var d = ncSrcData(nd), info;
  if (!d || !d.length) info = '尚未读取数据 · 填好连接信息后点「载入数据」';
  else {
    var cols = 0, i;
    for (i = 0; i < d.length; i++) if (d[i] && d[i].length > cols) cols = d[i].length;
    info = '已载入 ' + d.length + ' 行 × ' + cols + ' 列 · 按 <b>' + ncHeadRows(nd) + '</b> 行标题解析';
  }
  return '<div class="nc-srcinfo">' + info + '</div>' +
    '<div class="nc-dbbtns">' +
      '<button class="nc-pick" data-db="test" type="button">测试连接</button>' +
      '<button class="nc-pick" data-db="tables" type="button">数据表</button>' +
      '<button class="nc-pick nc-pick-pri" data-db="load" type="button">载入数据</button>' +
    '</div>' +
    '<div class="nc-dbmsg" id="ncDbMsg_' + nd.id + '"></div>';
}
function ncDbMsg(nd, text, kind) {
  var box = ncNodeEl('ncDbMsg_' + nd.id);
  if (!box) return;
  box.className = 'nc-dbmsg' + (kind ? ' ' + kind : '');
  box.textContent = text || '';
}
/* 后端返回结果 → 数据源文本（第一行为列名），随后立即重跑流水线 */
function ncDbApply(nd, j) {
  var heads = (j && j.headers) || [], rows = (j && j.rows) || [], all = [];
  if (heads.length) all.push(heads.map(function (h) { return String(h == null ? '' : h); }));
  for (var i = 0; i < rows.length; i++) all.push((rows[i] || []).map(function (v) { return v == null ? '' : String(v); }));
  if (!all.length) { toast('查询没有返回任何列'); return; }
  nd.f.text = all.map(function (r) { return r.join(NC_TB); }).join(NC_NL);
  ncRender(); ncRun();
  ncDbMsg(nd, '已载入 ' + rows.length + ' 行 × ' + heads.length + ' 列' + (j && j.truncated ? '（已截断）' : ''), 'ok');
  toast('已从数据库载入 ' + rows.length + ' 行 × ' + heads.length + ' 列');
}
function ncDbCmd(nd, cmd) {
  if (typeof beCall !== 'function') { ncDbMsg(nd, '数据库能力依赖本地服务组件，未能加载', 'err'); return; }
  if (cmd === 'tables') { ncDbTables(nd); return; }
  var cfg = ncDbCfg(nd);
  if (cmd === 'test') {
    if (!cfg.database && cfg.kind !== 'sqlite' && cfg.kind !== 'duckdb') { ncDbMsg(nd, '请先填写数据库名或文件路径', 'err'); return; }
    ncDbMsg(nd, '正在连接…');
    beCall('/api/db/test', cfg, function (err, j) {
      if (err) { ncDbMsg(nd, '连接失败：' + err.message + '（本地服务未启动？）', 'err'); return; }
      if (!j || !j.ok) { ncDbMsg(nd, (j && j.message) || '连接失败', 'err'); return; }
      ncDbMsg(nd, j.message || '连接成功', 'ok');
    });
    return;
  }
  if (cmd === 'load') {
    if (!String(cfg.sql || '').trim()) { ncDbMsg(nd, '请填写 SQL 或数据表名', 'err'); return; }
    ncDbMsg(nd, '正在读取数据…');
    beCall('/api/db/query', cfg, function (err, j) {
      if (err) { ncDbMsg(nd, '读取失败：' + err.message + '（本地服务未启动？）', 'err'); return; }
      if (!j || !j.ok) { ncDbMsg(nd, (j && j.error) || '读取失败', 'err'); return; }
      ncDbApply(nd, j);
    });
  }
}
function ncDbTables(nd) {
  beCall('/api/db/tables', ncDbCfg(nd), function (err, j) {
    if (err) { ncDbMsg(nd, '读取表列表失败：' + err.message, 'err'); return; }
    if (!j || !j.ok) { ncDbMsg(nd, (j && j.error) || '读取表列表失败', 'err'); return; }
    ncDbPickTable(nd, j.tables || []);
  });
}
/* 点表名自动生成 SELECT 语句 */
function ncDbPickTable(nd, tables) {
  if (!tables.length) { toast('这个库里没有可用的表或集合'); return; }
  var mask = el('div', 'mask'), dlg = el('div', 'dlg');
  dlg.style.width = '420px';
  dlg.innerHTML = '<div class="dlg-h">选择数据表 · ' + esc(ncDbKindLabel(nd.f.kind)) + '<button class="x">' + ico('close', 14) + '</button></div>' +
    '<div class="dlg-b"><div class="nc-dbtlist">' + tables.map(function (t) {
      return '<button class="nc-dbtitem" data-t="' + ncAttr(t) + '">' + esc(t) + '</button>';
    }).join('') + '</div></div>';
  mask.appendChild(dlg);
  document.body.appendChild(mask);
  dlg.querySelector('.x').onclick = function () { mask.remove(); };
  dlg.querySelector('.nc-dbtlist').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-t]') : null;
    if (!b) return;
    var t = b.getAttribute('data-t');
    nd.f.sql = 'SELECT * FROM ' + t;
    mask.remove(); ncRender();
    toast('已填入查询：SELECT * FROM ' + t);
  });
}
function ncNodeHtml(nd) {
  var t = NC_TYPES[nd.type] || { label: nd.type, color: '#5b6470', ic: 'grid', f: [] };
  var w = ncNodeWidth(nd);
  var hasIn = !ncIsSource(nd);
  var hasOut = nd.type !== 'out';
  return '<div class="nc-node' + (ncIsSel(nd.id) ? ' on' : '') + '" data-id="' + nd.id + '" style="left:' + nd.x + 'px;top:' + nd.y + 'px;width:' + w + 'px;border-left-color:' + t.color + '">' +
    '<div class="nc-hd" data-hd="1" style="background:' + t.color + '">' +
      '<span class="nc-ic">' + ico(t.ic, 13) + '</span>' +
      '<span class="nc-nm" data-nm="1" title="双击可重命名">' + esc(nd.name || t.label) + '</span>' +
      '<button data-act="del" title="删除节点">×</button>' +
    '</div>' +
    '<div class="nc-bd">' + (t.f || []).filter(function (fd) { return ncFieldShow(nd, fd); }).map(function (fd) { return ncFieldHtml(nd, fd); }).join('') +
      (nd.type === 'src' ? ncSrcInfoHtml(nd) : (nd.type === 'db' ? ncDbInfoHtml(nd) : '')) +
      '<div class="nc-desc">' + t.desc + '</div>' +
    '</div>' +
    (hasIn ? '<div class="nc-in" data-in="1" title="输入口"></div>' : '') +
    (hasOut ? '<div class="nc-out" data-out="1" title="按住拖到目标节点即可连线"></div>' : '') +
  '</div>';
}
function ncRender() {
  var host = ncNodeEl('ncNodes');
  if (!host) return;
  host.innerHTML = NC.nodes.map(ncNodeHtml).join('');
  ncRenderLinks();
  ncWireNodes();
  ncSyncView();
}
function world_node(id) { return document.querySelector('.nc-node[data-id="' + id + '"]'); }
function ncEdgeKey(e) { return e.from + '->' + e.to; }
function ncArrow(x, y) {
  return '<polygon class="nc-arrow" points="' + (x - 9) + ',' + (y - 5) + ' ' + (x - 9) + ',' + (y + 5) + ' ' + x + ',' + y + '"></polygon>';
}
function ncDragPath() {
  var d = NC.linkDrag;
  if (!d) return '';
  var mx = (d.x1 + d.x2) / 2;
  return 'M' + d.x1 + ' ' + d.y1 + ' C' + mx + ' ' + d.y1 + ' ' + mx + ' ' + d.y2 + ' ' + d.x2 + ' ' + d.y2;
}
/* 按连线绘制线条（拖动过程中附带一条跟随鼠标的虚线） */
function ncRenderLinks() {
  var svg = ncNodeEl('ncSvg');
  if (!svg) return;
  var boxes = {};
  NC.nodes.forEach(function (n) {
    var e = world_node(n.id);
    boxes[n.id] = { x: n.x, y: n.y, w: e ? e.offsetWidth || 212 : 212, h: e ? e.offsetHeight || 120 : 120 };
  });
  var d = '', i, ed, a, b, x1, y1, x2, y2, mx, p;
  for (i = 0; i < NC.edges.length; i++) {
    ed = NC.edges[i];
    a = boxes[ed.from]; b = boxes[ed.to];
    if (!a || !b) continue;
    x1 = a.x + a.w; y1 = a.y + Math.round(a.h / 2);
    x2 = b.x; y2 = b.y + Math.round(b.h / 2);
    mx = (x1 + x2) / 2;
    if (x2 < x1) p = 'M' + x1 + ' ' + y1 + ' C' + (x1 + 50) + ' ' + y1 + ' ' + (x2 - 50) + ' ' + y2 + ' ' + x2 + ' ' + y2;
    else p = 'M' + x1 + ' ' + y1 + ' C' + mx + ' ' + y1 + ' ' + mx + ' ' + y2 + ' ' + x2 + ' ' + y2;
    d += '<path class="nc-link" d="' + p + '"></path>' +
      '<path class="nc-hit" data-e="' + ncEdgeKey(ed) + '" d="' + p + '"></path>' +
      ncArrow(x2, y2);
  }
  var drag = NC.linkDrag ? '<path class="nc-link nc-link-drag" d="' + ncDragPath() + '"></path>' : '';
  svg.innerHTML = '<defs></defs>' + d + drag;
}
function ncSyncView() {
  var w = ncNodeEl('ncWorld'), g = ncNodeEl('ncGrid'), z = ncNodeEl('ncZoomVal');
  if (w) w.style.transform = 'translate(' + NC.view.x + 'px,' + NC.view.y + 'px) scale(' + NC.view.k + ')';
  if (g) {
    var sz = Math.round(24 * NC.view.k);
    g.style.backgroundSize = sz + 'px ' + sz + 'px';
    g.style.backgroundPosition = NC.view.x + 'px ' + NC.view.y + 'px';
  }
  if (z) z.textContent = Math.round(NC.view.k * 100) + '%';
}
function ncClientToWorld(cx, cy) {
  var cv = ncNodeEl('ncCanvas');
  if (!cv) return { x: 0, y: 0 };
  var r = cv.getBoundingClientRect();
  return { x: (cx - r.left - NC.view.x) / NC.view.k, y: (cy - r.top - NC.view.y) / NC.view.k };
}
/* 端口中心的世界坐标 */
function ncPortPoint(nd, kind) {
  var e = world_node(nd.id);
  var w = e ? e.offsetWidth : ncNodeWidth(nd);
  var h = e ? e.offsetHeight : 120;
  if (kind === 'in') return { x: nd.x, y: nd.y + Math.round(h / 2) };
  return { x: nd.x + w, y: nd.y + Math.round(h / 2) };
}
function ncWireNodes() {
  var world = ncNodeEl('ncWorld');
  if (!world) return;
  $$('.nc-node', world).forEach(function (box) {
    var id = box.getAttribute('data-id');
    var nd = ncById(id);
    if (!nd) return;
    box.addEventListener('mousedown', function (e) {
      if (e.target.closest('[data-act]')) return;
      if (e.target.closest('[data-out]')) return;
      if (e.target.closest('[data-pick]')) return;
      /* Ctrl / ⌘ 点选：切换该节点的选中态，不拖动、不影响节点里的输入框 */
      if (e.ctrlKey || e.metaKey) {
        if (e.target.closest('input,textarea,select')) return;
        var cur = ncSelIds(), at = cur.indexOf(id);
        var next = at >= 0 ? cur.filter(function (x) { return x !== id; }) : cur.concat([id]);
        ncSetSel(next, next[next.length - 1] || null);
        e.preventDefault();
        return;
      }
      if (e.target.closest('.nc-bd') && !e.target.closest('[data-hd]')) return;
      if (ncSelIds().indexOf(id) < 0) ncSetSel([id], id);
      if (e.target.closest('[data-hd]')) ncStartDrag(nd, e);
      e.preventDefault();
    });
    box.addEventListener('click', function (e) {
      var ab = e.target.closest ? e.target.closest('[data-act]') : null;
      if (ab) {
        if (ab.getAttribute('data-act') === 'del') ncDelNode(id);
        e.stopPropagation();
        return;
      }
      if (e.target.closest('[data-pick]')) { ncPickFile(nd); e.stopPropagation(); return; }
      var dbb = e.target.closest ? e.target.closest('[data-db]') : null;
      if (dbb) { ncDbCmd(nd, dbb.getAttribute('data-db')); e.stopPropagation(); return; }
      if (e.target.closest('[data-nm]')) { ncRename(nd); e.stopPropagation(); return; }
    });
    var outEl = box.querySelector('[data-out]');
    if (outEl) {
      outEl.addEventListener('mousedown', function (e) {
        e.stopPropagation(); e.preventDefault();
        ncStartLinkDrag(nd, e);
      });
    }
    $$('[data-f]', box).forEach(function (ipt) {
      ipt.addEventListener('input', function () { nd.f[ipt.getAttribute('data-f')] = ipt.value; });
      ipt.addEventListener('change', function () {
        var k = ipt.getAttribute('data-f');
        nd.f[k] = ipt.value;
        if (k === 'mode' || k === 'head') ncRender();   /* 切来源 / 切标题行会改变节点字段布局 */
        if (NC.sel === id) ncRun();
      });
    });
  });
}
function ncDelNode(id) {
  if (!ncById(id)) return;
  ncPushUndo();
  NC.nodes = NC.nodes.filter(function (n) { return n.id !== id; });
  NC.edges = NC.edges.filter(function (e) { return e.from !== id && e.to !== id; });
  /* 同步选中集合：被删节点退出选中，主选中被删则交还给剩余节点 */
  ncSetSel((NC.selIds || []).filter(function (x) { return x !== id; }), NC.sel === id ? null : NC.sel);
  ncRender(); ncRun();
}
function ncStartDrag(nd, e) {
  /* 拖动选中的任一节点，其余选中节点同步位移；起点快照留作撤销 */
  var ids = ncSelIds();
  if (ids.indexOf(nd.id) < 0) ids = [nd.id];
  var base = {};
  ids.forEach(function (id) { var n = ncById(id); if (n) base[id] = { x: n.x, y: n.y }; });
  NC.drag = { ids: ids, base: base, sx: e.clientX, sy: e.clientY, moved: false, snap: ncSnapState() };
  e.stopPropagation();
}
function ncRename(nd) {
  var nm = document.querySelector('.nc-node[data-id="' + nd.id + '"] [data-nm]');
  if (!nm) return;
  var old = nd.name;
  var inp = document.createElement('input');
  inp.value = old;
  inp.style.cssText = 'width:100%;height:18px;border:0;border-radius:4px;padding:0 4px;font-size:11.5px';
  nm.innerHTML = ''; nm.appendChild(inp); inp.focus(); inp.select();
  var done = function (ok) {
    nd.name = ok ? (inp.value.trim() || old) : old;
    ncRender();
  };
  inp.addEventListener('blur', function () { done(true); });
  inp.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') { ev.preventDefault(); inp.blur(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); inp.value = old; inp.blur(); }
  });
}

/* ============================ 连线（拖拽建立） ============================ */
function ncHasEdge(from, to) {
  return NC.edges.some(function (e) { return e.from === from && e.to === to; });
}
function ncHasCycle() {
  var adj = {}, indeg = {}, ids = {}, i;
  NC.nodes.forEach(function (n) { adj[n.id] = []; indeg[n.id] = 0; ids[n.id] = 1; });
  NC.edges.forEach(function (e) { if (ids[e.from] && ids[e.to]) { adj[e.from].push(e.to); indeg[e.to]++; } });
  var q = [], seen = 0;
  NC.nodes.forEach(function (n) { if (indeg[n.id] === 0) q.push(n.id); });
  while (q.length) {
    var id = q.shift(); seen++;
    for (i = 0; i < adj[id].length; i++) { if (--indeg[adj[id][i]] === 0) q.push(adj[id][i]); }
  }
  return seen < NC.nodes.length;
}
function ncAddEdge(from, to) {
  if (!from || !to || from === to) return false;
  if (ncHasEdge(from, to)) return false;
  NC.edges.push({ from: from, to: to });
  if (ncHasCycle()) { NC.edges.pop(); return false; }
  return true;
}
function ncDelEdge(key) {
  var p = String(key).split('->');
  if (p.length !== 2) return;
  NC.edges = NC.edges.filter(function (e) { return !(e.from === p[0] && e.to === p[1]); });
}
function ncStartLinkDrag(nd, ev) {
  var p = ncPortPoint(nd, 'out');
  var w = ncClientToWorld(ev.clientX, ev.clientY);
  NC.linkDrag = { from: nd.id, x1: p.x, y1: p.y, x2: w.x, y2: w.y };
  var cv = ncNodeEl('ncCanvas');
  if (cv) cv.classList.add('linking');
  ncRenderLinks();
  var tip = ncNodeEl('ncTip');
  if (tip) { tip.textContent = '拖到目标节点上松开即可连线；按 Esc 取消'; tip.style.display = 'block'; }
}
function ncMoveLinkDrag(ev) {
  if (!NC.linkDrag) return;
  var w = ncClientToWorld(ev.clientX, ev.clientY);
  NC.linkDrag.x2 = w.x; NC.linkDrag.y2 = w.y;
  var t = document.elementFromPoint(ev.clientX, ev.clientY);
  var b = t && t.closest ? t.closest('.nc-node') : null;
  $$('.nc-node').forEach(function (x) { x.classList.toggle('lk-hover', !!b && x === b); });
  ncRenderLinks();
}
function ncEndLinkDrag(ev) {
  if (!NC.linkDrag) return;
  var from = NC.linkDrag.from;
  NC.linkDrag = null;
  var cv = ncNodeEl('ncCanvas');
  if (cv) cv.classList.remove('linking');
  $$('.nc-node').forEach(function (x) { x.classList.remove('lk-hover'); });
  var tip = ncNodeEl('ncTip');
  if (tip) tip.style.display = 'none';

  var t = ev ? document.elementFromPoint(ev.clientX, ev.clientY) : null;
  var b = t && t.closest ? t.closest('.nc-node') : null;
  var toId = b ? b.getAttribute('data-id') : null;
  if (!toId || toId === from) { ncRenderLinks(); return; }
  var fromNd = ncById(from), toNd = ncById(toId);
  if (!fromNd || !toNd) { ncRenderLinks(); return; }
  if (fromNd.type === 'out') { toast('「输出」是流水线终点，不能再连到其他节点'); ncRenderLinks(); return; }
  if (ncIsSource(toNd)) { toast('「' + (toNd.name || '数据源') + '」是流水线起点，不能再接受连线'); ncRenderLinks(); return; }
  if (ncHasEdge(from, toId)) { toast('这两个节点之间已经连过了'); ncRenderLinks(); return; }
  ncPushUndo();
  if (!ncAddEdge(from, toId)) { NC.undo.pop(); toast('这条连线会形成环，已取消'); ncRenderLinks(); return; }
  ncRender(); ncRun();
  toast('已连接：' + (fromNd.name || '节点') + ' → ' + (toNd.name || '节点'));
}

/* ============================ 画布平移与缩放 ============================ */
function ncWireCanvas() {
  var cv = ncNodeEl('ncCanvas');
  if (!cv) return;
  cv.addEventListener('mousedown', function (e) {
    ncHideMenu();
    if (e.target.closest('.nc-node')) return;
    if (e.target.closest('.nc-hit')) return;
    /* Shift + 拖动空白处 = 框选；直接拖动 = 平移画布并清空选中 */
    if (e.shiftKey) {
      var w0 = ncClientToWorld(e.clientX, e.clientY);
      NC.marquee = { x1: w0.x, y1: w0.y, x2: w0.x, y2: w0.y };
      ncShowMarquee();
      e.preventDefault();
      return;
    }
    ncSetSel([], null);
    NC.pan = { sx: e.clientX, sy: e.clientY, ox: NC.view.x, oy: NC.view.y };
    cv.classList.add('panning');
    e.preventDefault();
  });
  cv.addEventListener('mousemove', function (e) {
    /* 节点拖动与框选在 document 上统一处理（鼠标移出画布也能正常收尾），这里只管平移 */
    if (NC.pan) {
      NC.view.x = NC.pan.ox + (e.clientX - NC.pan.sx);
      NC.view.y = NC.pan.oy + (e.clientY - NC.pan.sy);
      ncSyncView();
      ncRenderLinks();
    }
  });
  cv.addEventListener('mouseup', function () {
    if (NC.pan) { NC.pan = null; cv.classList.remove('panning'); }
  });
  cv.addEventListener('wheel', function (e) {
    if (e.target.closest('.nc-palette') || e.target.closest('.nc-zoom')) return;
    e.preventDefault();
    var before = ncClientToWorld(e.clientX, e.clientY);
    var k2 = ncClamp(NC.view.k * (e.deltaY < 0 ? 1.12 : 0.89), 0.35, 2.2);
    NC.view.k = k2;
    var r = cv.getBoundingClientRect();
    NC.view.x = e.clientX - r.left - before.x * k2;
    NC.view.y = e.clientY - r.top - before.y * k2;
    ncSyncView(); ncRenderLinks();
  }, { passive: false });
  /* 右键菜单：空白处给出布局便捷操作，节点上给出节点操作 */
  cv.addEventListener('contextmenu', function (e) {
    e.preventDefault();
    var ne = e.target.closest ? e.target.closest('.nc-node') : null;
    var items;
    if (ne) {
      var id = ne.getAttribute('data-id'), nd = ncById(id);
      /* 右键点在已选中的节点上时保留整组选中，便于批量对齐 / 删除 */
      if (ncSelIds().indexOf(id) < 0) ncSetSel([id], id); else ncSyncSelUI();
      var nSel = ncSelIds().length;
      items = [
        { t: '整理布局（按连线分层）', ico: 'arrange', key: 'Ctrl+Shift+L', fn: function () { ncAutoLayout(); } },
        { t: '对齐网格', ico: 'grid', key: 'Ctrl+Shift+G', fn: function () { ncSnapAllToGrid(); } },
        { t: '适应窗口', ico: 'fullScreen', fn: ncZoomFit },
        { sep: true },
        { t: nSel > 1 ? ('对齐与分布（已选 ' + nSel + ' 个节点）') : '对齐与分布（需先选中 2 个以上）', ico: 'alignL',
          fn: function () { ncShowAlignMenu(e.clientX, e.clientY); } },
        { t: '复制', ico: 'copy', key: 'Ctrl+C', fn: ncCopySel },
        { t: '创建副本', ico: 'copy', key: 'Ctrl+D', fn: ncDupSel },
        { sep: true },
        { t: nSel > 1 ? ('删除选中的 ' + nSel + ' 个节点') : '删除节点', danger: true, key: 'Delete',
          fn: function () { ncDeleteSel(); } }
      ];
    } else {
      items = [
        { t: '整理布局（按连线分层）', ico: 'arrange', key: 'Ctrl+Shift+L', fn: function () { ncAutoLayout(); } },
        { t: '对齐网格', ico: 'grid', key: 'Ctrl+Shift+G', fn: function () { ncSnapAllToGrid(); } },
        { t: '网格吸附（拖动自动对齐）', ico: 'magnet', fn: ncToggleSnap },
        { sep: true },
        { t: '全选节点', ico: 'check', key: 'Ctrl+A', fn: ncSelectAll },
        { t: '适应窗口', ico: 'fullScreen', fn: ncZoomFit },
        { t: '重置视图（100%）', ico: 'refresh', key: 'Ctrl+0', fn: ncResetView }
      ];
    }
    ncShowMenu(e.clientX, e.clientY, items);
  });
}
function ncZoomStep(dir) {
  var cv = ncNodeEl('ncCanvas');
  if (!cv) return;
  var r = cv.getBoundingClientRect();
  var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  var before = ncClientToWorld(cx, cy);
  NC.view.k = ncClamp(NC.view.k * (dir > 0 ? 1.15 : 0.87), 0.35, 2.2);
  NC.view.x = cx - r.left - before.x * NC.view.k;
  NC.view.y = cy - r.top - before.y * NC.view.k;
  ncSyncView(); ncRenderLinks();
}
/* 适应窗口：把所有节点收进可视区（节点自适应的一部分） */
function ncZoomFit() {
  var cv = ncNodeEl('ncCanvas');
  if (!cv || !NC.nodes.length) return;
  var minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  NC.nodes.forEach(function (n) {
    var e = world_node(n.id);
    var w = e ? e.offsetWidth : ncNodeWidth(n), h = e ? e.offsetHeight : 120;
    minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + w); maxY = Math.max(maxY, n.y + h);
  });
  var r = cv.getBoundingClientRect();
  /* 左侧留出节点库面板宽度，避免适应窗口后节点被面板盖住 */
  var padL = 176, padT = 42, padR = 42, padB = 42;
  var kx = (r.width - padL - padR) / Math.max(1, maxX - minX);
  var ky = (r.height - padT - padB) / Math.max(1, maxY - minY);
  NC.view.k = ncClamp(Math.min(kx, ky), 0.35, 1.4);
  NC.view.x = padL - minX * NC.view.k;
  NC.view.y = padT - minY * NC.view.k;
  ncSyncView(); ncRenderLinks();
}

/* ============================ 布局便捷工具 ============================ */
/* 把坐标吸附到画布网格 */
function ncSnapNum(v) { return Math.round((+v || 0) / NC_GRID) * NC_GRID; }
/* 按连线拓扑分层：返回 {节点id: 层号}；有环时环内节点归到最后一层之后 */
function ncLayoutLevels() {
  var idx = {}, indeg = {}, level = {}, adj = {};
  NC.nodes.forEach(function (n) { idx[n.id] = n; indeg[n.id] = 0; level[n.id] = 0; adj[n.id] = []; });
  NC.edges.forEach(function (e) {
    if (!idx[e.from] || !idx[e.to] || e.from === e.to) return;
    adj[e.from].push(e.to); indeg[e.to]++;
  });
  var q = [];
  NC.nodes.forEach(function (n) { if (!indeg[n.id]) q.push(n.id); });
  if (!q.length && NC.nodes.length) q.push(NC.nodes[0].id);
  var done = {}, guard = 0;
  while (q.length && guard++ < 20000) {
    var id = q.shift(); done[id] = 1;
    adj[id].forEach(function (to) {
      if (level[id] + 1 > level[to]) level[to] = level[id] + 1;
      if (--indeg[to] === 0) q.push(to);
    });
  }
  var mx = 0;
  NC.nodes.forEach(function (n) { if (level[n.id] > mx) mx = level[n.id]; });
  NC.nodes.forEach(function (n) { if (!done[n.id]) level[n.id] = mx + 1; });
  return level;
}
/* 一键整理布局：按连线分层从左到右排列，列内纵向均匀分布，末尾对齐网格并自适应窗口 */
function ncAutoLayout(silent) {
  if (!NC.nodes.length) { if (!silent) toast('画布上还没有节点'); return; }
  ncPushUndo();
  ncRender();                              /* 先渲染，按真实宽高排布 */
  var level = ncLayoutLevels(), by = {}, keys, i;
  NC.nodes.forEach(function (nd) { (by[level[nd.id]] = by[level[nd.id]] || []).push(nd); });
  keys = Object.keys(by).map(Number).sort(function (a, b) { return a - b; });
  var padX = 48, padY = 36, gapX = 96, gapY = 30, x = padX;
  keys.forEach(function (kk) {
    var col = by[kk], colW = 0, y = padY, el, w, h;
    col.sort(function (a, b) { return (a.y - b.y) || (a.x - b.x); });
    col.forEach(function (nd) {
      el = world_node(nd.id); w = el ? el.offsetWidth : ncNodeWidth(nd);
      if (w > colW) colW = w;
    });
    col.forEach(function (nd) {
      el = world_node(nd.id); h = el ? el.offsetHeight : 120;
      nd.x = ncSnapNum(x); nd.y = ncSnapNum(y);
      y += h + gapY;
    });
    x += colW + gapX;
  });
  ncRender();
  ncZoomFit();
  if (!silent) toast('已按连线整理布局：' + NC.nodes.length + ' 个节点 / ' + keys.length + ' 层');
}
/* 一键把所有节点对齐到画布网格 */
function ncSnapAllToGrid(silent) {
  if (!NC.nodes.length) { if (!silent) toast('画布上还没有节点'); return; }
  ncPushUndo();
  NC.nodes.forEach(function (nd) { nd.x = ncSnapNum(nd.x); nd.y = ncSnapNum(nd.y); });
  ncRender();
  if (!silent) toast('已把所有节点对齐到 ' + NC_GRID + 'px 网格');
}
/* ============================ 多选与批量便捷操作 ============================ */
/* 与上面的布局工具同属「画布便捷功能」：多选、批量对齐分布、复制粘贴、删除与画布级撤销重做 */
/* 当前选中集合（自动剔除已删除的节点）；集合为空时回退到单选 NC.sel */
function ncSelIds() {
  var ids = (NC.selIds || []).filter(function (id) { return !!ncById(id); });
  if (!ids.length && NC.sel && ncById(NC.sel)) ids = [NC.sel];
  return ids;
}
function ncIsSel(id) {
  var ids = NC.selIds || [];
  if (ids.length) return ids.indexOf(id) >= 0;
  return NC.sel === id;
}
/* 设置选中集合：ids 为节点 id 列表，primary 为主选中节点 */
function ncSetSel(ids, primary) {
  var seen = {};
  NC.selIds = (ids || []).filter(function (id) {
    if (!id || seen[id] || !ncById(id)) return false;
    seen[id] = 1; return true;
  });
  NC.sel = primary || NC.selIds[NC.selIds.length - 1] || null;
  ncSyncSelUI();
}
/* 只刷新选中样式，不重排节点（拖动与 Ctrl 点选时用，避免整体重绘） */
function ncSyncSelUI() {
  var ids = NC.selIds || [];
  $$('.nc-node').forEach(function (b) {
    b.classList.toggle('on', ids.indexOf(b.getAttribute('data-id')) >= 0);
  });
}
function ncSelectAll() {
  if (!NC.nodes.length) { toast('画布上还没有节点'); return; }
  ncSetSel(NC.nodes.map(function (n) { return n.id; }), NC.nodes[NC.nodes.length - 1].id);
  toast('已全选 ' + NC.nodes.length + ' 个节点');
}
/* 选中节点的盒子（含真实宽高），对齐 / 分布的计算输入 */
function ncSelBoxes() {
  var out = [];
  ncSelIds().forEach(function (id) {
    var nd = ncById(id);
    if (!nd) return;
    var e = world_node(id);
    out.push({ id: id, x: nd.x, y: nd.y, w: e ? e.offsetWidth : ncNodeWidth(nd), h: e ? e.offsetHeight : 120 });
  });
  return out;
}
/* 对齐（纯函数，便于离线复算）：返回各节点的目标位
   mode：left / hcenter / right / top / vcenter / bottom */
function ncAlignPlan(boxes, mode) {
  var list = (boxes || []).filter(function (b) { return b && b.id; });
  if (list.length < 2) return [];
  var l = Math.min.apply(null, list.map(function (b) { return b.x; }));
  var r = Math.max.apply(null, list.map(function (b) { return b.x + b.w; }));
  var t = Math.min.apply(null, list.map(function (b) { return b.y; }));
  var bm = Math.max.apply(null, list.map(function (b) { return b.y + b.h; }));
  return list.map(function (b) {
    var x = b.x, y = b.y;
    if (mode === 'left') x = l;
    else if (mode === 'right') x = r - b.w;
    else if (mode === 'hcenter') x = (l + r - b.w) / 2;
    else if (mode === 'top') y = t;
    else if (mode === 'bottom') y = bm - b.h;
    else if (mode === 'vcenter') y = (t + bm - b.h) / 2;
    return { id: b.id, x: Math.round(x), y: Math.round(y) };
  });
}
/* 等间距分布（纯函数）：axis=h 水平、v 垂直；两端节点不动，中间节点均分间隙 */
function ncDistributePlan(boxes, axis) {
  var list = (boxes || []).filter(function (b) { return b && b.id; });
  if (list.length < 3) return [];
  var h = axis !== 'v';
  var sorted = list.slice().sort(function (a, b) { return h ? (a.x - b.x) : (a.y - b.y); });
  var first = sorted[0], last = sorted[sorted.length - 1];
  var cur = h ? (first.x + first.w) : (first.y + first.h);
  var end = h ? last.x : last.y;
  var used = 0, i;
  for (i = 1; i < sorted.length - 1; i++) used += h ? sorted[i].w : sorted[i].h;
  var gap = (end - cur - used) / (sorted.length - 1);
  var out = [];
  for (i = 1; i < sorted.length - 1; i++) {
    cur += gap;
    out.push({ id: sorted[i].id, x: h ? Math.round(cur) : sorted[i].x, y: h ? sorted[i].y : Math.round(cur) });
    cur += h ? sorted[i].w : sorted[i].h;
  }
  return out;
}
function ncApplyPlan(plan, msg) {
  if (!plan || !plan.length) return 0;
  ncPushUndo();
  plan.forEach(function (p) {
    var nd = ncById(p.id);
    if (nd) { nd.x = p.x; nd.y = p.y; }
  });
  ncRender();
  if (msg) toast(msg);
  return plan.length;
}
const NC_ALIGN_LABEL = { left: '左对齐', hcenter: '水平居中', right: '右对齐', top: '顶对齐', vcenter: '垂直居中', bottom: '底对齐' };
const NC_SEL_HINT = '对齐需要两个及以上节点：Ctrl/⌘ 逐个点选，或按住 Shift 在空白处拖框选择';
function ncAlignSel(mode) {
  var boxes = ncSelBoxes();
  if (boxes.length < 2) { toast(NC_SEL_HINT); return; }
  ncApplyPlan(ncAlignPlan(boxes, mode), '已' + (NC_ALIGN_LABEL[mode] || '对齐') + '：' + boxes.length + ' 个节点');
}
function ncDistributeSel(axis) {
  var boxes = ncSelBoxes();
  if (boxes.length < 3) { toast('等间距分布需要三个及以上节点'); return; }
  ncApplyPlan(ncDistributePlan(boxes, axis), (axis === 'v' ? '已垂直等间距' : '已水平等间距') + '：' + boxes.length + ' 个节点');
}
/* 对齐与分布菜单：工具条按钮与节点右键菜单共用同一份条目 */
function ncAlignMenuItems() {
  return [
    { t: '左对齐', ico: 'alignL', fn: function () { ncAlignSel('left'); } },
    { t: '水平居中', ico: 'alignC', fn: function () { ncAlignSel('hcenter'); } },
    { t: '右对齐', ico: 'alignR', fn: function () { ncAlignSel('right'); } },
    { sep: true },
    { t: '顶对齐', ico: 'alignT', fn: function () { ncAlignSel('top'); } },
    { t: '垂直居中', ico: 'alignM', fn: function () { ncAlignSel('vcenter'); } },
    { t: '底对齐', ico: 'alignB', fn: function () { ncAlignSel('bottom'); } },
    { sep: true },
    { t: '水平等间距', ico: 'sort', fn: function () { ncDistributeSel('h'); } },
    { t: '垂直等间距', ico: 'sortUp', fn: function () { ncDistributeSel('v'); } }
  ];
}
function ncShowAlignMenu(x, y) {
  if (ncSelIds().length < 2) { toast(NC_SEL_HINT); return; }
  ncShowMenu(x, y, ncAlignMenuItems());
}
/* ---- 删除 / 复制 / 粘贴 / 创建副本 ---- */
function ncDeleteSel() {
  var ids = ncSelIds();
  if (!ids.length) { toast('请先选中要删除的节点'); return; }
  ncPushUndo();
  NC.nodes = NC.nodes.filter(function (n) { return ids.indexOf(n.id) < 0; });
  NC.edges = NC.edges.filter(function (e) { return ids.indexOf(e.from) < 0 && ids.indexOf(e.to) < 0; });
  ncSetSel([], null);
  ncRender(); ncRun();
  toast('已删除 ' + ids.length + ' 个节点及其连线');
}
/* 序列化选中节点（含选中集合内部的连线），供复制与副本使用 */
function ncSerializeSel() {
  var ids = ncSelIds();
  if (!ids.length) return null;
  var map = {}, nodes = [];
  ids.forEach(function (id) {
    var nd = ncById(id);
    if (!nd) return;
    map[id] = 1;
    nodes.push(JSON.parse(JSON.stringify(nd)));
  });
  var edges = NC.edges.filter(function (e) { return map[e.from] && map[e.to]; })
    .map(function (e) { return { from: e.from, to: e.to }; });
  return { nodes: nodes, edges: edges };
}
function ncCopySel() {
  var s = ncSerializeSel();
  if (!s) { toast('请先选中要复制的节点'); return; }
  NC.clip = s; NC.clipAt = 0;
  toast('已复制 ' + s.nodes.length + ' 个节点' + (s.edges.length ? '（含内部连线 ' + s.edges.length + ' 条）' : ''));
}
function ncPasteClip() {
  var s = NC.clip;
  if (!s || !s.nodes || !s.nodes.length) { toast('剪贴板里还没有节点：先用 Ctrl+C 复制'); return; }
  ncPushUndo();
  NC.clipAt = (NC.clipAt || 0) + 1;
  var off = NC_PASTE_OFFSET * NC.clipAt, map = {}, added = [];
  s.nodes.forEach(function (n) {
    var nd = JSON.parse(JSON.stringify(n));
    nd.id = ncNewId();
    nd.x = n.x + off; nd.y = n.y + off;
    map[n.id] = nd.id;
    NC.nodes.push(nd); added.push(nd.id);
  });
  var link = 0;
  s.edges.forEach(function (e) { if (map[e.from] && map[e.to] && ncAddEdge(map[e.from], map[e.to])) link++; });
  ncSetSel(added, added[added.length - 1]);
  ncRender(); ncRun();
  toast('已粘贴 ' + added.length + ' 个节点' + (link ? '（含连线 ' + link + ' 条）' : ''));
}
function ncDupSel() {
  var s = ncSerializeSel();
  if (!s) { toast('请先选中要创建副本的节点'); return; }
  var keep = NC.clip, keepAt = NC.clipAt;
  NC.clip = s; NC.clipAt = 0;
  ncPasteClip();
  NC.clip = keep; NC.clipAt = keepAt;
}
/* ---- 画布级撤销 / 重做（覆盖节点增删、移动、连线、布局、对齐、粘贴与清空） ---- */
function ncSnapState() {
  return {
    nodes: JSON.parse(JSON.stringify(NC.nodes)),
    edges: JSON.parse(JSON.stringify(NC.edges)),
    sel: NC.sel,
    selIds: (NC.selIds || []).slice()
  };
}
/* 只比较影响流水线结果的部分：节点类型 / 参数与连线 */
function ncStateSig(s) {
  return JSON.stringify([s.nodes.map(function (n) { return [n.id, n.type, n.f]; }), s.edges]);
}
function ncRestoreState(s) {
  if (!s) return;
  var before = ncStateSig(ncSnapState());
  NC.nodes = JSON.parse(JSON.stringify(s.nodes));
  NC.edges = JSON.parse(JSON.stringify(s.edges));
  ncSetSel((s.selIds || []).slice(), s.sel);
  ncRender();
  if (ncStateSig(ncSnapState()) !== before) ncRun();
}
function ncPushState(s) {
  if (!s) return;
  if (!NC.undo) NC.undo = [];
  NC.undo.push(s);
  if (NC.undo.length > NC_UNDO_MAX) NC.undo.shift();
  NC.redo = [];
}
function ncPushUndo() { ncPushState(ncSnapState()); }
function ncUndo() {
  if (!NC.undo || !NC.undo.length) { toast('没有可撤销的节点操作'); return; }
  if (!NC.redo) NC.redo = [];
  NC.redo.push(ncSnapState());
  ncRestoreState(NC.undo.pop());
  toast('已撤销一步节点操作（还可撤销 ' + NC.undo.length + ' 步）');
}
function ncRedo() {
  if (!NC.redo || !NC.redo.length) { toast('没有可重做的节点操作'); return; }
  if (!NC.undo) NC.undo = [];
  NC.undo.push(ncSnapState());
  ncRestoreState(NC.redo.pop());
  toast('已重做一步节点操作（还可重做 ' + NC.redo.length + ' 步）');
}
/* ---- 拖动（多选整体位移）与框选 ---- */
function ncMoveDrag(e) {
  var d = NC.drag;
  if (!d) return;
  var dx = (e.clientX - d.sx) / NC.view.k, dy = (e.clientY - d.sy) / NC.view.k;
  if (Math.abs(e.clientX - d.sx) > 3 || Math.abs(e.clientY - d.sy) > 3) d.moved = true;
  d.ids.forEach(function (id) {
    var nd = ncById(id);
    if (!nd) return;
    var b = d.base[id] || { x: nd.x, y: nd.y };
    nd.x = Math.round(b.x + dx); nd.y = Math.round(b.y + dy);
    var elx = world_node(id);
    if (elx) { elx.style.left = nd.x + 'px'; elx.style.top = nd.y + 'px'; }
  });
  ncRenderLinks();
}
function ncEndDrag() {
  var d = NC.drag;
  if (!d) return;
  NC.drag = null;
  if (d.moved) {
    if (NC.snap) d.ids.forEach(function (id) { var n = ncById(id); if (n) { n.x = ncSnapNum(n.x); n.y = ncSnapNum(n.y); } });
    ncPushState(d.snap);                 /* 用拖动前的快照入撤销栈 */
  }
  ncRender();
}
function ncShowMarquee() {
  var m = NC.marquee, box = ncNodeEl('ncMarq');
  if (!m || !box) return;
  box.style.display = 'block';
  box.style.left = Math.min(m.x1, m.x2) + 'px';
  box.style.top = Math.min(m.y1, m.y2) + 'px';
  box.style.width = Math.abs(m.x2 - m.x1) + 'px';
  box.style.height = Math.abs(m.y2 - m.y1) + 'px';
}
function ncHideMarquee() {
  var box = ncNodeEl('ncMarq');
  if (box) box.style.display = 'none';
}
function ncMoveMarquee(e) {
  if (!NC.marquee) return;
  var w = ncClientToWorld(e.clientX, e.clientY);
  NC.marquee.x2 = w.x; NC.marquee.y2 = w.y;
  ncShowMarquee();
}
function ncEndMarquee() {
  var m = NC.marquee;
  NC.marquee = null; ncHideMarquee();
  if (!m) return;
  var l = Math.min(m.x1, m.x2), r = Math.max(m.x1, m.x2);
  var t = Math.min(m.y1, m.y2), bm = Math.max(m.y1, m.y2);
  if (r - l < 4 && bm - t < 4) { ncSyncSelUI(); return; }   /* 只是点一下，不动选中 */
  var hit = NC.nodes.filter(function (n) {
    var e = world_node(n.id);
    var w = e ? e.offsetWidth : ncNodeWidth(n), h = e ? e.offsetHeight : 120;
    return n.x < r && n.x + w > l && n.y < bm && n.y + h > t;
  }).map(function (n) { return n.id; });
  ncSetSel(hit, hit[hit.length - 1] || null);
  toast(hit.length ? '已框选 ' + hit.length + ' 个节点' : '框选范围内没有节点');
}

/* 视图重置：缩放回 100% 并回到原点 */
function ncResetView() {
  NC.view.k = 1; NC.view.x = 40; NC.view.y = 40;
  ncSyncView(); ncRenderLinks();
  toast('视图已重置为 100%');
}
/* 网格吸附开关 */
function ncToggleSnap() {
  NC.snap = !NC.snap;
  ncUpdateSnapBtn();
  toast(NC.snap ? '已开启网格吸附：拖动节点会自动对齐网格' : '已关闭网格吸附：节点可自由摆放');
}
function ncUpdateSnapBtn() {
  var b = ncNodeEl('ncSnapBtn');
  if (b) { b.classList.toggle('on', !!NC.snap); b.title = '网格吸附：' + (NC.snap ? '已开启' : '已关闭'); }
}
/* 画布右键菜单 */
function ncShowMenu(x, y, items) {
  ncHideMenu();
  var m = el('div', 'nc-menu');
  m.id = 'ncMenu';
  var html = '';
  items.forEach(function (it, i) {
    if (it.sep) { html += '<div class="nc-msep"></div>'; return; }
    html += '<div class="nc-mi' + (it.danger ? ' danger' : '') + '" data-mi="' + i + '">' +
      (it.ico ? ico(it.ico, 14) : '') + '<span>' + esc(it.t) + '</span>' +
      (it.key ? '<em class="nc-mk" style="margin-left:auto;padding-left:14px;color:#8b93a0;font-style:normal;font-size:11px">' + esc(it.key) + '</em>' : '') + '</div>';
  });
  m.innerHTML = html;
  document.body.appendChild(m);
  var r = m.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8)) + 'px';
  m.style.top = Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) + 'px';
  m.addEventListener('mousedown', function (e) { e.stopPropagation(); });
  m.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-mi]') : null;
    if (!t) return;
    var it = items[+t.getAttribute('data-mi')];
    ncHideMenu();
    if (it && typeof it.fn === 'function') it.fn();
  });
}
function ncHideMenu() {
  var m = ncNodeEl('ncMenu');
  if (m && m.parentNode) m.parentNode.removeChild(m);
}
/* 窗口尺寸变化后自动重新适应 */
function ncOnResize() {
  if (!NC.mask || NC.mask.style.display === 'none') return;
  clearTimeout(NC.rtimer);
  NC.rtimer = setTimeout(function () { ncZoomFit(); ncResizeChart(); }, 180);
}

/* ============================ 分隔条（默认 60%，可拖动） ============================ */
function ncApplySplit() {
  var prev = ncNodeEl('ncPrev');
  if (prev) prev.style.flexBasis = (NC.split * 100) + '%';
}
function ncWireSplit() {
  var sp = ncNodeEl('ncSplit');
  if (!sp) return;
  sp.addEventListener('mousedown', function (e) {
    e.preventDefault();
    var body = ncNodeEl('ncBody');
    if (!body) return;
    var rect = body.getBoundingClientRect();
    var move = function (ev) {
      var ratio = (ev.clientY - rect.top) / Math.max(1, rect.height);
      ratio = ncClamp(ratio, 0.2, 0.88);
      NC.split = ratio;
      ncApplySplit();
      ncSyncView();
    };
    var up = function () {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      ncRenderPreview();
      ncZoomFit();
      ncResizeChart();
      toast('预览窗口已调整为 ' + Math.round(NC.split * 100) + '%');
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  });
}

/* ============================ 流程库联动 ============================ */
/* 保存 / 导出 / 生成分享码时剔除节点参数中的敏感字段，避免密码等随流程外泄 */
function ncStripSecrets(f) {
  var o = {};
  Object.keys(f || {}).forEach(function (k) {
    if (/pass|pwd|secret|token|credential/i.test(k)) return;
    o[k] = f[k];
  });
  return o;
}
function ncToFlow() {
  return {
    v: 1, sig: (typeof FLOW_SIG !== 'undefined' ? FLOW_SIG : 'ReScrub-light/flow@1'),
    id: NC.flowId || (typeof flowNewId === 'function' ? flowNewId() : ('n' + Date.now())),
    name: NC.name,
    author: '本机用户', type: 'node',
    created: (typeof flowNow === 'function' ? flowNow() : ''),
    init: null, steps: [],
    nodes: {
      nodes: NC.nodes.map(function (n) { return { id: n.id, type: n.type, name: n.name, x: n.x, y: n.y, f: ncStripSecrets(n.f) }; }),
      edges: NC.edges.map(function (e) { return { from: e.from, to: e.to }; }),
      view: { x: NC.view.x, y: NC.view.y, k: NC.view.k },
      split: NC.split
    }
  };
}
function ncSaveToLibrary() {
  if (typeof flowUpsert !== 'function') { toast('流程库未就绪，暂时无法保存'); return; }
  var flow = ncToFlow();
  flowUpsert(flow);
  NC.flowId = flow.id;
  toast('节点工作流已存入流程库：' + flow.name + '（' + NC.nodes.length + ' 个节点 / ' + NC.edges.length + ' 条连线）');
}
function ncExportFlow() {
  var flow = ncToFlow();
  flowUpsert(flow); NC.flowId = flow.id;
  if (typeof flowDownload === 'function') flowDownload(flow);
  else toast('导出能力未就绪');
}
function ncImportFlow() {
  if (typeof flowPickFile !== 'function') { toast('导入能力未就绪'); return; }
  flowPickFile(function (text) {
    var o = null, i;
    try { o = JSON.parse(String(text).trim()); } catch (e) { o = null; }
    if (!o || typeof o !== 'object') { toast('导入失败：内容不是有效的节点工作流'); return; }
    if (o.kind === 'bundle' && Array.isArray(o.flows)) {
      var pick = null;
      for (i = 0; i < o.flows.length; i++) { if (o.flows[i] && o.flows[i].type === 'node') { pick = o.flows[i]; break; } }
      o = pick || o.flows[0];
      if (!o) { toast('这个流程包里没有可用流程'); return; }
    }
    var f = (typeof flowParseText === 'function') ? flowParseText(JSON.stringify(o)) : null;
    ncLoadFlow(f || o);
    toast('已导入节点工作流');
  });
}
function ncLoadFlow(flow) {
  if (!flow || typeof flow !== 'object') { toast('该流程不是节点工作流'); return; }
  var src = flow.nodes && Array.isArray(flow.nodes.nodes) ? flow.nodes : (Array.isArray(flow.nodes) ? flow.nodes : null);
  var ns = src && Array.isArray(src.nodes) ? src.nodes : (Array.isArray(flow.nodes) ? flow.nodes : null);
  if (!ns) { toast('该流程不是节点工作流，无法在节点工作区打开'); return; }
  NC.nodes = ns.map(function (n, i) {
    return {
      id: String(n.id || ('n' + (i + 1))), type: n.type || 'out',
      name: String(n.name || (NC_TYPES[n.type] ? NC_TYPES[n.type].label : '节点')),
      x: +n.x || (200 + i * 30), y: +n.y || (40 + i * 24),
      f: Object.assign({}, (NC_TYPES[n.type] ? ncDefaults(n.type) : {}), n.f || {})
    };
  });
  NC.seq = NC.nodes.length; NC.uid = NC.nodes.length;
  var ids = {};
  NC.nodes.forEach(function (n) { ids[n.id] = 1; });
  NC.edges = [];
  if (src && Array.isArray(src.edges)) {
    src.edges.forEach(function (e) {
      if (e && ids[e.from] && ids[e.to] && e.from !== e.to) NC.edges.push({ from: String(e.from), to: String(e.to) });
    });
  }
  /* 兼容早期没有连线的节点工作流：按原顺序补成一条链 */
  if (NC.nodes.length > 1 && !NC.edges.length) {
    for (var k = 0; k < NC.nodes.length - 1; k++) NC.edges.push({ from: NC.nodes[k].id, to: NC.nodes[k + 1].id });
  }
  if (src && src.view) NC.view = { x: +src.view.x || 40, y: +src.view.y || 40, k: +src.view.k || 1 };
  if (src && typeof src.split === 'number') NC.split = ncClamp(src.split, 0.2, 0.88);
  NC.name = String(flow.name || '节点工作流');
  NC.flowId = flow.id || null;
  ncSetSel([], null);
  NC.undo = []; NC.redo = []; NC.clip = null; NC.clipAt = 0;   /* 载入流程后重开撤销栈 */
  var nmIn = ncNodeEl('ncName');
  if (nmIn) nmIn.value = NC.name;
}
function ncDefaults(type) {
  var t = NC_TYPES[type], f = {};
  if (t) t.f.forEach(function (fd) { f[fd.k] = fd.d; });
  return f;
}
function ncClearAll() {
  if (NC.nodes.length || NC.edges.length) ncPushUndo();
  NC.nodes = []; NC.edges = []; NC.flowId = null; NC.out = null;
  ncSetSel([], null);
  ncRender(); ncRenderPreview();
}

/* ============================ 打开 / 关闭 ============================ */
function ncBuild() {
  if (NC.mask) return;
  NC.mask = el('div', 'mask nc-mask');
  NC.mask.innerHTML =
    '<div class="nc-win">' +
      '<div class="nc-head">' +
        '<span class="nc-logo" id="ncLogo"></span>' +
        '<span class="nc-title">节点工作区</span>' +
        '<input class="inp" id="ncName" style="max-width:180px" value="' + ncAttr(NC.name) + '" title="节点工作流名称">' +
        '<span class="nc-htip">无限画布 · 覆盖 Excel 全部操作的节点库 · 拖动圆点连线 · 上面为预览窗口（默认 60%，可拖动分隔条调整） · 右下角可一键整理布局；Ctrl/⌘ 点选或 Shift 拖框可多选后批量对齐，Ctrl+Z 撤销</span>' +
        '<span class="nc-sp"></span>' +
        '<button class="btn pri" id="ncRun">运行</button>' +
        '<button class="btn" id="ncSave">保存到流程库</button>' +
        '<button class="btn" id="ncExport">导出</button>' +
        '<button class="btn" id="ncImport">导入</button>' +
        '<button class="btn" id="ncLayout">整理布局</button>' +
        '<button class="btn" id="ncNew">清空</button>' +
        '<button class="nc-x" id="ncClose" title="关闭"></button>' +
      '</div>' +
      '<div class="nc-body" id="ncBody">' +
        '<div class="nc-prev" id="ncPrev">' +
          '<div class="nc-ptool">' +
            '<div class="nc-seg"><button class="on" id="ncViewTable">表格</button><button id="ncViewChart">图表</button></div>' +
            '<span class="nc-pstat" id="ncPstat"></span>' +
          '</div>' +
          '<div class="nc-pview" id="ncPview"></div>' +
        '</div>' +
        '<div class="nc-split" id="ncSplit" title="上下拖动，调整预览窗口高度（默认 60%）"></div>' +
        '<div class="nc-canvas-wrap">' +
          '<div class="nc-canvas" id="ncCanvas">' +
            '<div class="nc-grid" id="ncGrid"></div>' +
            '<div class="nc-world" id="ncWorld"><svg class="nc-svg" id="ncSvg"></svg><div id="ncNodes"></div><div class="nc-marq" id="ncMarq" style="display:none;position:absolute;left:0;top:0;border:1px dashed var(--brand);background:rgba(12,167,109,.10);border-radius:3px;pointer-events:none"></div></div>' +
          '</div>' +
          '<div class="nc-palette" id="ncPalette"></div>' +
          '<div class="nc-zoom">' +
            '<button id="ncZoomOut" title="缩小"></button>' +
            '<span id="ncZoomVal">100%</span>' +
            '<button id="ncZoomIn" title="放大"></button>' +
            '<button id="ncZoomFit" title="适应窗口"></button>' +
            '<button id="ncResetView" title="视图重置为 100%"></button>' +
            '<span class="nc-sep"></span>' +
            '<button id="ncLayoutBtn" title="一键整理布局：按连线分层自动排列并适应窗口"></button>' +
            '<button id="ncSnapGridBtn" title="把所有节点对齐到 24px 网格"></button>' +
            '<button id="ncSnapBtn" title="网格吸附：已开启"></button>' +
            '<button id="ncAlignBtn" title="对齐与分布：先选中两个及以上节点"></button>' +
          '</div>' +
          '<div class="nc-tip" id="ncTip" style="display:none"></div>' +
        '</div>' +
      '</div>' +
      '<input type="file" id="ncFileInput" accept=".csv,.txt,.tsv,.json,.xlsx" style="display:none">' +
    '</div>';
  document.body.appendChild(NC.mask);
  ncNodeEl('ncLogo').innerHTML = ico('node', 17);
  ncNodeEl('ncClose').innerHTML = ico('close', 14);
  ncNodeEl('ncZoomOut').innerHTML = ico('minus', 14);
  ncNodeEl('ncZoomIn').innerHTML = ico('plus', 14);
  ncNodeEl('ncZoomFit').innerHTML = ico('fullScreen', 13);
  ncNodeEl('ncResetView').innerHTML = ico('refresh', 14);
  ncNodeEl('ncLayoutBtn').innerHTML = ico('arrange', 14);
  ncNodeEl('ncSnapGridBtn').innerHTML = ico('grid', 14);
  ncNodeEl('ncSnapBtn').innerHTML = ico('magnet', 14);
  ncNodeEl('ncAlignBtn').innerHTML = ico('alignL', 14);
  ncUpdateSnapBtn();
  ncNodeEl('ncResetView').onclick = ncResetView;
  ncNodeEl('ncLayoutBtn').onclick = function () { ncAutoLayout(); };
  ncNodeEl('ncSnapGridBtn').onclick = function () { ncSnapAllToGrid(); };
  ncNodeEl('ncSnapBtn').onclick = ncToggleSnap;
  ncNodeEl('ncAlignBtn').onclick = function () {
    var b = ncNodeEl('ncAlignBtn'), r = b.getBoundingClientRect();
    ncShowAlignMenu(r.left, r.top);
  };
  ncNodeEl('ncRun').onclick = ncRun;
  ncNodeEl('ncSave').onclick = ncSaveToLibrary;
  ncNodeEl('ncExport').onclick = ncExportFlow;
  ncNodeEl('ncImport').onclick = ncImportFlow;
  ncNodeEl('ncLayout').onclick = function () { ncAutoLayout(); };
  ncNodeEl('ncNew').onclick = function () { ncClearAll(); toast('已清空节点，可从左侧节点库重新添加'); };
  ncNodeEl('ncClose').onclick = closeNodeWorkspace;
  ncNodeEl('ncViewTable').onclick = function () { ncSetView('table'); };
  ncNodeEl('ncViewChart').onclick = function () { ncSetView('chart'); };
  ncNodeEl('ncZoomOut').onclick = function () { ncZoomStep(-1); };
  ncNodeEl('ncZoomIn').onclick = function () { ncZoomStep(1); };
  ncNodeEl('ncZoomFit').onclick = ncZoomFit;
  ncNodeEl('ncName').addEventListener('change', function () { NC.name = this.value.trim() || '节点工作流'; });
  var fi = ncNodeEl('ncFileInput');
  if (fi) fi.addEventListener('change', function () { var f = this.files && this.files[0]; if (f) ncOnFilePicked(f); });
  var svg = ncNodeEl('ncSvg');
  if (svg) svg.addEventListener('dblclick', function (e) {
    var h = e.target.closest ? e.target.closest('[data-e]') : null;
    if (!h) return;
    ncPushUndo();
    ncDelEdge(h.getAttribute('data-e'));
    ncRender(); ncRun();
    toast('已删除该连线');
  });
  ncWireCanvas();
  ncWireSplit();
  ncRenderPalette();
  /* 连线拖拽由 document 统一接管，鼠标移出画布也能正常松开 */
  document.addEventListener('mousemove', function (e) {
    if (NC.linkDrag) ncMoveLinkDrag(e);
    else if (NC.drag) ncMoveDrag(e);
    else if (NC.marquee) ncMoveMarquee(e);
  });
  document.addEventListener('mouseup', function (e) {
    if (NC.linkDrag) ncEndLinkDrag(e);
    if (NC.drag) ncEndDrag();
    if (NC.marquee) ncEndMarquee();
  });
  /* 节点画布快捷键必须在 window 捕获阶段接管：
     js/history.js 的表格快捷键也监听 document 且使用 capture=true；若本监听器晚于它执行，
     打开节点工作区时 Ctrl+Z / Ctrl+C / Delete 会同时改表格，形成跨模块副作用。
     工作区关闭时直接放行，表格快捷键仍按原逻辑工作。 */
  window.addEventListener('keydown', ncOnKeyDown, true);
  window.addEventListener('resize', ncOnResize);
}
/* 节点工作区键盘入口；工作区关闭时不拦截，打开时独占下列快捷键。 */
function ncOnKeyDown(e) {
  if (!NC.mask || NC.mask.style.display === 'none') return;
  var tag = (e.target && e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  var mod = e.ctrlKey || e.metaKey;
  var handled = false;
  if (e.key === 'Escape') {
    if (NC.linkDrag) ncEndLinkDrag(null);
    ncHideMenu();
    ncSetSel([], null);              /* Esc 取消当前多选 */
    handled = true;
  } else if (mod && e.shiftKey && (e.key === 'L' || e.key === 'l')) {
    ncAutoLayout(); handled = true;
  } else if (mod && e.shiftKey && (e.key === 'G' || e.key === 'g')) {
    ncSnapAllToGrid(); handled = true;
  } else if (mod && !e.shiftKey && e.key === '0') {
    ncResetView(); handled = true;
  } else if (mod && e.shiftKey && (e.key === 'Z' || e.key === 'z')) {
    ncRedo(); handled = true;
  } else if (mod && (e.key === 'z' || e.key === 'Z')) {
    ncUndo(); handled = true;
  } else if (mod && (e.key === 'y' || e.key === 'Y')) {
    ncRedo(); handled = true;
  } else if (mod && (e.key === 'a' || e.key === 'A')) {
    ncSelectAll(); handled = true;
  } else if (mod && (e.key === 'c' || e.key === 'C')) {
    ncCopySel(); handled = true;
  } else if (mod && (e.key === 'v' || e.key === 'V')) {
    ncPasteClip(); handled = true;
  } else if (mod && (e.key === 'd' || e.key === 'D')) {
    ncDupSel(); handled = true;
  } else if (!mod && (e.key === 'Delete' || e.key === 'Backspace')) {
    ncDeleteSel(); handled = true;
  }
  if (handled) {
    e.preventDefault();
    e.stopImmediatePropagation();     /* 不再传到表格的 document 捕获监听器 */
  }
}
function openNodeWorkspace(flow) {
  if (!NC.mask) ncBuild();
  if (flow && typeof flow === 'object') ncLoadFlow(flow);
  if (!NC.nodes.length) ncSeedDefault();
  NC.mask.style.display = 'flex';
  ncApplySplit();
  ncRender();
  ncRun();
  ncZoomFit();
}
/* 默认工作流：数据源 → 计算列 → 输出（数据源默认没有文件，去节点里选） */
function ncSeedDefault() {
  if (NC.nodes.length) return;
  var a = ncAddNode('src', 60, 40);
  var b = ncAddNode('calc', 340, 60);
  var c = ncAddNode('out', 620, 190);
  if (a) { a.f.head = '1'; a.f.headRows = '1'; a.f.mode = 'file'; a.f.file = ''; a.f.text = ''; }
  if (b) { b.f.name = '毛利'; b.f.expr = 'B-C'; }
  if (a && b) ncAddEdge(a.id, b.id);
  if (b && c) ncAddEdge(b.id, c.id);
  ncSetSel([], null);
  NC.undo = []; NC.redo = [];   /* 默认工作流铺开不算用户操作，不入撤销栈 */
}
function closeNodeWorkspace() {
  if (NC.mask) NC.mask.style.display = 'none';
  if (NC.chart) { NC.chart.dispose(); NC.chart = null; }
}

/* ============================ 动作与初始化 ============================ */
/* S5：ACTIONS 注册已集中到 commands.js（本文件不再注册） */
function initNodeCanvas() {
  var b = document.getElementById('btnNode');
  if (b) {
    b.innerHTML = ico('node', 17);
    b.addEventListener('click', function () { openNodeWorkspace(null); });
  }
}

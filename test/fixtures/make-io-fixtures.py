# -*- coding: utf-8 -*-
"""生成「打开文件」验收用样本：GBK/UTF-8/UTF-8-BOM 的 CSV，以及两份 xlsx。
book.xlsx 手工构造，覆盖共享串空项、内联字符串、行号跳跃、布尔、同表公式、跨表公式；
real.xlsx 由 openpyxl 生成，覆盖真实软件产出的结构（inlineStr、中文表名、空工作表）。"""
import io, os, zipfile
BASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'io')

rows = [['姓名', '部门', '金额', '备注'],
        ['张三', '销售部', '1200', '第一季度'],
        ['李小四', '研发部', '980', '含"引号"测试'],
        ['王五', '财务部', '1500', '跨行\n备注']]
csv_text = ''
for r in rows:
    out = []
    for v in r:
        out.append('"' + v.replace('"', '""') + '"' if (',' in v or '"' in v or '\n' in v) else v)
    csv_text += ','.join(out) + '\r\n'
open(os.path.join(BASE, 'gbk.csv'), 'wb').write(csv_text.encode('gbk'))
open(os.path.join(BASE, 'utf8.csv'), 'wb').write(csv_text.encode('utf-8'))
open(os.path.join(BASE, 'utf8bom.csv'), 'wb').write(b'\xef\xbb\xbf' + csv_text.encode('utf-8'))

CT = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
      '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
      '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>')
RELS = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
WB = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      '<sheets><sheet name="销售数据" sheetId="1" r:id="rId1"/><sheet name="汇总 &amp; 备注" sheetId="2" r:id="rId2"/></sheets></workbook>')
WBR = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
       '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
       '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
       '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>'
       '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>')
# 索引 1 是空共享串 <si/>：解析若漏掉它，后面所有索引都会整体前移一格
SS = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="5" uniqueCount="5">'
      '<si><t>姓名</t></si><si/><si><t>金额</t></si><si><t>张三</t></si>'
      '<si><r><t>富</t></r><r><t>文本</t></r></si></sst>')
S1 = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>2</v></c>'
      '<c r="C1" t="inlineStr"><is><t>备注</t></is></c></row>'
      '<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2"><v>1200</v></c><c r="C2" t="s"><v>4</v></c></row>'
      '<row r="3"><c r="B3"><f>B2*2</f><v>2400</v></c></row>'
      '<row r="4"><c r="A4" t="inlineStr"><is><t>跳行</t></is></c><c r="B4" t="b"><v>1</v></c></row>'
      '</sheetData></worksheet>')
S2 = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
      '<row r="1"><c r="A1" t="inlineStr"><is><t>合计</t></is></c><c r="B1"><v>3680</v></c></row>'
      '<row r="2"><c r="B2"><f>SUM(销售数据!B2:B2)</f><v>1200</v></c></row>'
      '</sheetData></worksheet>')

buf = io.BytesIO()
with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
    for name, text in [('[Content_Types].xml', CT), ('_rels/.rels', RELS), ('xl/workbook.xml', WB),
                       ('xl/_rels/workbook.xml.rels', WBR), ('xl/sharedStrings.xml', SS),
                       ('xl/worksheets/sheet1.xml', S1), ('xl/worksheets/sheet2.xml', S2)]:
        z.writestr(name, text.encode('utf-8'))
open(os.path.join(BASE, 'book.xlsx'), 'wb').write(buf.getvalue())

from openpyxl import Workbook
wb = Workbook()
ws = wb.active; ws.title = '销售数据'
ws['A1'] = '姓名'; ws['B1'] = '部门'; ws['C1'] = '金额'
ws['A2'] = '张三'; ws['B2'] = '销售部'; ws['C2'] = 1200
ws['A3'] = '李小四'; ws['B3'] = '研发部'; ws['C3'] = 980.5
ws['A5'] = '王五'; ws['C5'] = 1500
ws2 = wb.create_sheet('汇总 & 备注')
ws2['A1'] = '合计'; ws2['B1'] = 3680
ws2['B2'] = '=SUM(销售数据!C2:C3)'
wb.create_sheet('空表')
wb.save(os.path.join(BASE, 'real.xlsx'))
print('fixtures written to', BASE)

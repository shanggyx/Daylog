'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {decode,passages}=require('../lib/text-passages.cjs')

test('严格解码 UTF-8、带 BOM 的 UTF-16 和 GB18030，拒绝截断和二进制',()=>{
  const original='本地资料 😃'
  for(const s of [original,'\ufeff'+original])assert.equal(decode(Buffer.from(s)),original)
  for(const b of [Buffer.from('\ufeff'+original,'utf16le'),Buffer.from('\ufeff'+original,'utf16le').swap16()])assert.equal(decode(b),original)
  assert.equal(decode(Buffer.from('d6d0cec4','hex')),'中文')
  for(const input of ['fffe42','efbbbf80','009939','504b0304','ffd8ff','01020304'])
    assert.throws(()=>decode(Buffer.from(input,'hex')))
})

test('短答案保留紧邻命令而不混入弱匹配，概览覆盖文档后段',()=>{
  const text='工具清单\nFFmpeg 视频转码\nffmpeg -i source.mov output.mp4\n视频裁剪示例\nffmpeg -ss 00:10 -i input.mp4 clip.mp4\n其他\n结束标记'
  const r=passages(text,'视频转码')
  assert.match(r.answer,/第 2–3 行/)
  assert.match(r.answer,/source\.mov/)
  assert.doesNotMatch(r.answer,/裁剪/)
  assert.equal(r.rows.length,2)
  assert.match(passages(text,'').answer,/第 7 行 · 结束标记/)
})
const doc=[
  '常用工具笔记',
  '7-Zip：解压缩',
  'PowerToys：窗口管理',
  '截图：ShareX',
  'FFmpeg：视频格式转换和转码',
  'Git：版本管理',
  '用 git status 看状态',
  'C++ 安装路径',
  'https://example.invalid/tools?id=2'
].join('\r\n')
test('自然问句按词组与位置排序，引用实际行号，避免工具名子串误命中',()=>{
  for(const [q,line] of [
    ['有没有好用的截图工具？',4],['告诉我视频转码用什么软件',5],['请帮我找一下 FFmpeg 的命令',5],
    ['怎么解压缩？',2],['what is git status?',7],['C++',8],['ＰｏｗｅｒＴｏｙｓ',3],['版本管理',6],
    ['Git',6],['Zip',2],['图',4],['截图工具',4]
  ]){
    const r=passages(doc,q)
    assert.equal(r.rows[0]?.line,line,q)
    assert.match(r.answer,new RegExp('第 '+line+' 行'),q)
    assert.equal(r.lines,9)
  }
  for(const q of ['go','git','rg','xxxyyyzzz','根本不存在的工具']){
    const r=passages('Google target digital 工具',q)
    assert.equal(r.total,0,q)
    assert.match(r.answer,/未找到/)
  }
})
test('原文模式不解释正则和停用词，保留空白、大小写、行序和实际总数',()=>{
  const text=' \r\n\n - [a-z]* abc\rA\r\nA\nａ'
  assert.equal(passages(text,'',{mode:'all'}).lines,6)
  assert.deepEqual(passages(text,'[a-z]*',{mode:'all'}).rows.map(row=>row.line),[3])
  const page=passages(text,'A',{mode:'all',offset:1,limit:2})
  assert.equal(page.total,4)
  assert.deepEqual(page.rows.map(row=>row.line),[4,5])
  assert.equal(passages(text,'a',{mode:'all',offset:3}).rows[0].text,'ａ')
  assert.match(passages(doc,'').answer,/常用工具笔记/)
  assert.match(passages('', '').answer,/没有可读内容/)
  assert.equal(passages('x\n'.repeat(300),'',{mode:'all',limit:1000}).rows.length,100)
  assert.throws(()=>passages(text,'hello',{offset:-3}))
  assert.throws(()=>passages(text,'hello',{limit:0}))
  assert.throws(()=>passages(text,'x'.repeat(513)))
})
test('长行分块不拆表情，跨边界命中仍可定位，末尾匹配能进入答案',()=>{
  const text='首行\n'+'文'.repeat(998)+'关键证据'+'🙂'.repeat(3000)+'结束标记'
  for(const mode of ['rank','all']){
    const r=passages(text,'关键证据',{mode})
    assert.equal(r.rows[0].line,2)
    assert.match(r.answer,/关键证据/)
    const end=passages(text,'结束标记',{mode})
    assert.match(end.answer,/结束标记/)
    assert(end.answer.isWellFormed())
    const chunks=passages(text,'',{mode}).rows
    assert(chunks.every(row=>row.text.length<=1000&&row.text.isWellFormed()))
    assert.equal(chunks.slice(1).map(row=>row.text).join(''),text.slice(3))
  }
})

test('问答保留标题后的原文依据，原文模式保持精确行号，没有指定工具时不冒充命中',()=>{
  const text='安装软件的常用命令\nFFmpeg：\r\n  ffmpeg -i input.mp4 out.mp3\r\n其他工具'
  const r=passages(text,'FFmpeg 怎么用？')
  assert.equal(r.rows[0].line,2)
  assert.equal(r.rows[0].end,3)
  assert.equal(r.rows[0].text,'FFmpeg：\r\n  ffmpeg -i input.mp4 out.mp3')
  assert.match(r.answer,/input\.mp4/)
  assert.equal(passages(text,'FFmpeg',{mode:'all'}).rows[0].text,'FFmpeg：')
  assert.equal(passages(text,'怎么安装 Go 语言环境？').total,0)
  assert.equal(passages(text,'😊').total,0)
  assert.match(passages(text,'这份文件里都写了什么？').answer,/安装软件/)
})

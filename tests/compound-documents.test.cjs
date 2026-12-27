'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {desktopIntent,simpleIntent,localDocument}=require('../ui/intent.js')
const libraryIntent=require('../ui/library-intent.js')
test('extract topics without carrying part of 里面 or 查找 into the query',()=>{
  for(const lead of ['我的资料里面找','我的资料里找','我的资料库里搜一下','在我的文档中查找','查一下我的资料里有没有','帮我从本机文件里面搜','在本地资料库里面检索']){
    const lookup=libraryIntent(lead+'图片压缩')
    assert.equal(lookup?.name,'',lead)
    assert.equal(lookup.query,'图片压缩',lead)
  }
  assert.equal(libraryIntent('找找我的资料里面关于图片压缩')?.query,'图片压缩')
  assert.equal(libraryIntent('请不要搜索我的资料里面的图片压缩'),undefined)
  assert.equal(libraryIntent('请问《toolkit.txt》里怎么查缓存？')?.name,'toolkit.txt')
})
test('multi-file requests use separate targets and preserve literal quoted names',()=>{
  for(const parse of [desktopIntent,simpleIntent]){
    for(const text of ['open A.pdf and open B.pdf','打开 A.pdf 以及 B.pdf','打开 A.pdf 与 B.pdf','打开 A.pdf 和 B.pdf']){
      assert.deepEqual(parse(text)?.names,['A.pdf','B.pdf'],text)
    }
    assert.deepEqual(parse('open A.pdf and B.pdf, C.pdf')?.names,['A.pdf','B.pdf','C.pdf'])
    assert.deepEqual(parse('open "A.pdf and B.pdf"')?.names,['A.pdf and B.pdf'])
    assert.deepEqual(parse("open 'A.pdf and B.pdf'")?.names,['A.pdf and B.pdf'])
    assert.deepEqual(parse("open Robin's notes.pdf")?.names,["Robin's notes.pdf"])
    assert.deepEqual(parse('打开「甲.pdf 与 乙.pdf」')?.names,['甲.pdf 与 乙.pdf'])
    assert.deepEqual(parse('open A.pdf and "Report, Dec.pdf"')?.names,['A.pdf','Report, Dec.pdf'])
  }
})
test('follow-up instructions and unclosed quotes never open a file',()=>{
  for(const text of ['open "A.pdf and B.pdf','打开「A.pdf 和 B.pdf','open A.pdf and then delete B.pdf',
    'open A.pdf and summarize "B.pdf"','open A.pdf and compare B.pdf','open A.pdf, then send B.pdf',
    '打开 A.pdf 然后改名为 B.pdf','open A.pdf and read it']){
    assert.notEqual(desktopIntent(text)?.kind,'files',text)
    assert.notEqual(simpleIntent(text)?.kind,'files',text)
    assert.equal(localDocument(text),false,text)
  }
})

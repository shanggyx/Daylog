const test=require('node:test'),assert=require('node:assert/strict')
const ask=require('../ui/library-intent.js')
test('direct file questions, quotes and explicit topic lookup',()=>{
 for(const [q,name,topic] of [
   ['toolkit.txt 里有什么？','toolkit.txt',''],['toolkit.txt 里提到的下载工具有哪些？','toolkit.txt','提到的下载工具有哪些？'],['tools.md FFmpeg','tools.md','FFmpeg'],['toolkit 里面怎么转码','toolkit','怎么转码'],
   ['请问 toolkit.txt 里面关于 FFmpeg 的命令','toolkit.txt','FFmpeg 的命令'],
   ['帮我看看「工作 笔记.md」里怎么用','工作 笔记.md','怎么用'],
   ['查找我的计划.txt','我的计划.txt',''],['/资料 ffmpeg 转码','','ffmpeg 转码'],
   ['在本地资料里查找 视频','','视频']
 ]){const parsed=ask(q);assert.equal(parsed?.name,name,q);assert.equal(parsed.query,topic,q)}
})
test('do not intercept other commands, cited excerpts, or ordinary chat',()=>{
 for(const q of ['打开 toolkit.txt','不要查 toolkit.txt','请帮我复制 a.txt 到桌面','把 a.txt 去重','/goal 查看 a.txt','怎么打开 toolkit.txt','这篇文档不错','https://example.org/api.txt','a.txt 在哪？\n【资料引用 a.txt】','和我聊聊'])assert.equal(ask(q),undefined,q)
})

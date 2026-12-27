const {randomUUID,createHash}=require('node:crypto')
const tools=[
 ['json','JSON 格式化','braces','缩进与语法检查'],
 ['dedupe','文本去重','list-filter','去掉重复行和空行'],
 ['count','字数统计','whole-word','字符、单词与行数'],
 ['base64','Base64 编码','binary','文本转 Base64'],
 ['unbase64','Base64 解码','file-code','还原 UTF-8 文本'],
 ['url','URL 编码','link','转义链接参数'],
 ['unurl','URL 解码','unlink','还原链接参数'],
 ['uuid','生成 UUID','fingerprint','生成随机标识符'],
 ['hash','SHA-256','hash','计算文本摘要'],
 ['time','时间戳转换','clock','日期与时间戳互转'],
 ['sort','文本排序','arrow-down-a-z','按行自然排序'],
 ['whitespace','空白清理','eraser','整理空格与换行'],
 ['csv','CSV 转 JSON','table','首行作为字段名']
]
function run(id,s,p){
  if(p?.kind==='tool')return require('./workflow.cjs').runText(p,s)
  return runBuiltin(id,s)
}
function runBuiltin(id,s,p) {
  if(typeof s!=='string'||s.length>(p?100000:2000000))throw Error('文本过长，请使用文件输入')
  switch(id) {
    case 'json':return require('./tool-formats.cjs').json()(s,true)
    case 'dedupe':return [...new Set(s.split(/\r?\n/).map(l=>l.trim()).filter(Boolean))].join('\n')
    case 'count':return '字符 '+[...s].length+' · 汉字 '+(s.match(/\p{Script=Han}/gu)||[]).length+' · 英文单词 '+(s.match(/[a-z]+/ig)||[]).length+' · 行数 '+(s?s.split('\n').length:0)
    case 'base64':return Buffer.from(s).toString('base64')
    case 'unbase64': {
      const b=Buffer.from(s,'base64')
      if(b.toString('base64')!==s.replace(/\s/g,'')) throw Error('无效的 Base64')
      return new TextDecoder('utf-8',{fatal:true}).decode(b)
    }
    case 'url':return encodeURIComponent(s)
    case 'unurl':return decodeURIComponent(s)
    case 'uuid':return randomUUID()
    case 'hash':return createHash('sha256').update(s).digest('hex')
    case 'time':{
      s=s.trim()
      const calendar=/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T]|$)/i.exec(s)
      if(calendar){
        const [y,m,d]=calendar.slice(1).map(Number),check=new Date(Date.UTC(y,m-1,d))
        if(check.getUTCFullYear()!==y||check.getUTCMonth()+1!==m||check.getUTCDate()!==d)
          throw Error('日期无效，请核对年月日')
      }
      const date=new Date(!s?Date.now():/^\d{10}$/.test(s)?+s*1000:/^\d{13}$/.test(s)?+s:s)
      if(!Number.isFinite(+date))throw Error('无法识别日期或时间戳')
      return date.toISOString()+'\n'+date.toLocaleString('zh-CN')+'\n毫秒 '+date.getTime()
    }
    case 'sort':return s.split(/\r?\n/).sort(new Intl.Collator('zh',{numeric:true}).compare).join('\n')
    case 'whitespace':return s.trim().replace(/[ \t]+/g,' ').replace(/ *\r?\n */g,'\n').replace(/\n{3,}/g,'\n\n')
    case 'csv':return require('./tool-formats.cjs').csv()(s.replace(/^\uFEFF/,''),true)
    default:{
      if(!p||p.kind!=='tool'||p.adapter!=='lines')throw Error('工具未启用')
      let lines=s.split(/\r?\n/)
      if(lines.length>10000)throw Error('上限 10,000 行')
      if(p.trim)lines=lines.map(l=>l.trim()).filter(Boolean)
      if(p.unique)lines=[...new Set(lines)]
      if(p.sort)lines.sort()
      return lines.map(l=>(p.prefix||'')+l+(p.suffix||'')).join('\n')
    }
  }
}
module.exports={tools,run,runBuiltin}

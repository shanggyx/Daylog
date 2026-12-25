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
function run(id,s,p) {
  if(typeof s!=='string'||s.length>100000)throw Error('请输入 10 万字符以内的文本')
  switch(id) {
    case 'json':{
      const object=JSON.parse(s)
      const check=(v,level)=>{
        if(level>64)throw Error('JSON 最大深度为 64 层')
        if(v&&typeof v==='object')for(const child of Object.values(v))check(child,level+1)
      }
      check(object,0)
      return JSON.stringify(object,null,2)
    }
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
      const date=new Date(!s?Date.now():/^\d{10}$/.test(s)?+s*1000:/^\d{13}$/.test(s)?+s:s)
      if(!Number.isFinite(+date))throw Error('无法识别日期或时间戳')
      return date.toISOString()+'\n'+date.toLocaleString('zh-CN')+'\n毫秒 '+date.getTime()
    }
    case 'sort':return s.split(/\r?\n/).sort(new Intl.Collator('zh',{numeric:true}).compare).join('\n')
    case 'whitespace':return s.trim().replace(/[ \t]+/g,' ').replace(/ *\r?\n */g,'\n').replace(/\n{3,}/g,'\n\n')
    case 'csv': {
      if(s.includes('"'))throw Error('仅支持无引号的简单 CSV')
      const [header,...rows]=s.trim().split(/\r?\n/).map(r=>r.split(','))
      if(header.includes('')||new Set(header).size!==header.length||rows.some(r=>r.length!==header.length))throw Error('表头或列数无效')
      return JSON.stringify(rows.map(r=>Object.fromEntries(header.map((k,i)=>[k,r[i]]))),null,2)
    }
    default:{
      if(['file-copy','files','form'].includes(p?.adapter))throw Error('请在工具箱中点击「使用」填写输入或选择文件')
      if(p?.kind==='tool'&&p.adapter==='pipeline')return p.steps.reduce((text,step)=>run(step,text),s)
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
module.exports={tools,run}

'use strict'
// Stateful formatters. Neither a byte chunk nor a newline necessarily ends a record.
function csv(){
  let header,field='',row=[],quoted=false,closed=false,cr=false,record=0,out=''
  function fail(reason){throw Error('CSV 第 '+(record+1)+' 条记录，'+reason)}
  function push(){row.push(field);field='';closed=false}
  function finish(){
    if(!row.length&&!field&&!closed)return
    push()
    if(!header){
      if(row.includes('')||new Set(row).size!==row.length)fail('表头为空或重复')
      header=row
    }else{
      if(row.length!==header.length)fail('列数与表头不符')
      const body=header.map((k,i)=>'    '+JSON.stringify(k)+': '+JSON.stringify(row[i])).join(',\n')
      out+=(record===1?'[\n':',\n')+'  {\n'+body+'\n  }'
    }
    row=[];record++
  }
  return (s,end=false)=>{
    out=''
    for(let i=0;i<s.length;i++){
      const c=s[i]
      if(cr){cr=false;if(c==='\n')continue}
      if(quoted){
        if(c==='"'){quoted=false;closed=true}
        else field+=c
      }else if(c==='"'){
        if(closed){field+='"';closed=false}
        else if(field)fail('未转义的双引号')
        quoted=true
      }else if(c===',')push()
      else if(c==='\r'||c==='\n'){finish();cr=c==='\r'}
      else if(closed)fail('结束引号后应为分隔符或换行')
      else field+=c
    }
    if(end){
      if(quoted)fail('字段引号未闭合')
      finish()
      if(!header)fail('缺少表头')
      out+=record===1?'[]':'\n]'
    }
    return out
  }
}

// Validate JSON as tokens and preserve the literal spelling of numbers (including large IDs).
function json(){
  const stack=[]
  let state='value',quote=false,escape=false,hex=0,word='',pos=0,out=''
  const fail=()=>{throw Error('JSON 格式错误，字符位置 '+pos)}
  const indent=()=>'\n'+'  '.repeat(stack.length)
  const done=()=>{state=stack.length?'separator':'done'}
  function literal(){
    if(!/^(?:null|true|false|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)$/.test(word))fail()
    out+=word;word='';done()
  }
  return (s,end=false)=>{
    out=''
    for(let i=0;i<s.length;i++){
      const c=s[i]
      pos++
      if(quote){
        if(hex){if(!/[0-9a-f]/i.test(c))fail();hex--}
        else if(escape){
          if(c==='u')hex=4
          else if(!'"\\/bfnrt'.includes(c))fail()
          escape=false
        }else if(c==='\\')escape=true
        else if(c==='"'){quote=false;if(state==='key')state='colon';else done()}
        else if(c<' ')fail()
        out+=c
        continue
      }
      if(word){
        if(/[a-zA-Z0-9+.-]/.test(c)){word+=c;continue}
        literal()
      }
      if(' \t\r\n'.includes(c))continue
      if(c===']'||c==='}'){
        if(stack.pop()!==c||!['empty','separator'].includes(state))fail()
        out+=(state==='empty'?'':indent())+c;done()
      }else if(state==='colon'){
        if(c!==':')fail()
        out+=': ';state='value'
      }else if(state==='separator'){
        if(c!==',')fail()
        out+=',';state='next'
      }else{
        if(state==='done')fail()
        if(state==='empty'||state==='next'){
          state=stack.at(-1)==='}'?'key':'value'
          out+=indent()
        }
        if(c==='"'){quote=true;out+=c}
        else if(state==='key')fail()
        else if(c==='['||c==='{'){
          if(stack.length>=64)throw Error('JSON 最大深度为 64 层')
          stack.push(c==='['?']':'}');out+=c;state='empty'
        }else if(/[nft0-9-]/.test(c))word=c
        else fail()
      }
    }
    if(end){
      if(word)literal()
      if(state!=='done'||quote||stack.length)fail()
    }
    return out
  }
}
module.exports={csv,json}

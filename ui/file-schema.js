'use strict'
// Shared by main, worker and renderer. Paths are never part of model output.
const fileToolSchema=(()=>{
  const choice=(label,items)=>({type:'select',label,items,default:items[0][0]})
  const text=(label,max=60)=>({type:'text',label,max,default:''})
  const source=choice('选择对象',[['file','单个文件'],['folder','文件夹']])
  const params={
    from:{type:'path',label:'源位置',picker:'source',required:true},
    parent:{type:'path',label:'目标文件夹',picker:'folder',required:true},
    scope:choice('处理范围',[['whole','整个文件夹'],['matched','仅处理筛选出的文件']]),
    recursive:{type:'boolean',label:'包含子文件夹',default:true},
    extensions:{type:'extensions',label:'扩展名',placeholder:'如 pdf, docx',default:[],max:1055},
    contains:text('文件名包含'),exclude:text('文件名排除'),
    minKB:{type:'integer',label:'最小大小（KB）',default:0},
    maxKB:{type:'integer',label:'最大大小（KB）',default:0},
    prefix:{...text('文件名前缀',32),type:'segment'},
    suffix:{...text('文件名后缀',32),type:'segment'},
    newName:{...text('新名称（含扩展名）',255),type:'segment',required:true},
    groupBy:choice('分组方式',[['none','保留目录结构'],['extension','按扩展名'],['month','按修改月份']]),
    format:choice('输出内容',[['relative','相对路径'],['absolute','完整路径'],['name','文件名'],['detail','路径、大小和修改时间']]),
    order:choice('排列顺序',[['name','按名称'],['recent','最新修改优先'],['size','大文件优先']]),
    breakdown:choice('统计维度',[['extension','扩展名'],['month','修改月份'],['directory','所在文件夹']])
  }
  const filters=['recursive','extensions','contains','exclude','minKB','maxKB']
  const operations={
    copy:{label:'复制',effect:'write',paths:['from','parent'],common:['prefix','suffix'],folder:[...filters,'groupBy'],hint:'保留原件，目标有同名项时停止。'},
    move:{label:'移动',effect:'move',paths:['from','parent'],folder:['scope'],matched:filters,hint:'移动到目标文件夹，不覆盖同名项。'},
    delete:{label:'删除到回收站',effect:'trash',paths:['from'],folder:['scope'],matched:filters,hint:'交给 Windows 回收站处理。取消确认不会更改文件。'},
    rename:{label:'重命名',effect:'move',paths:['from'],common:['newName'],hint:'只更改名称，保留原位置，不覆盖同名项。'},
    list:{label:'生成清单',effect:'read',paths:['from'],common:['format','order'],folder:filters,hint:'只读列出文件，可复制结果。'},
    stats:{label:'统计数量与大小',effect:'read',paths:['from'],common:['breakdown'],folder:filters,hint:'只读汇总文件数量和字节数。'}
  }
  function fields({operation,source,scope}){
    if(typeof operation!=='string'||!Object.hasOwn(operations,operation)||!['file','folder'].includes(source))throw Error('请选择有效的文件操作和对象')
    const op=operations[operation]
    return [...op.paths,...(op.common||[]),...(source==='folder'?op.folder||[]:[]),
      ...(source==='folder'&&scope==='matched'?op.matched||[]:[])]
  }
  const operation=choice('处理方式',Object.entries(operations).map(([k,v])=>[k,v.label]))
  function prompt(){
    const choices=Object.entries(params).filter(([,p])=>p.type!=='path').map(([k,p])=>
      k+'('+p.label+'):'+(p.items?p.items.map(v=>v[0]).join('|'):p.type==='extensions'?'扩展名字符串数组':p.type))
    return '文件工具示例 {"name":"备份目录","adapter":"files","source":"folder","operation":"copy"}。source=file 或 folder。operation 及可选参数如下。'+
      Object.entries(operations).map(([key,o])=>key+' '+o.label+' '+(o.common||[]).join(',')+(o.folder?' 文件夹可用 '+o.folder.join(','):'')+(o.matched?' 仅 scope=matched 时可用 '+o.matched.join(','):'')).join('；')+
      '。'+choices.join('；')+'。recursive 默认 true，大小 0 不限。移动和删除文件夹时，涉及筛选必须写 scope=matched，否则为整个目录。只可回收，不能永久删除。路径由用户运行时选择，禁止写入具体路径。'
  }
  return {version:1,source,operation,params,operations,fields,filters,prompt}
})()
if(typeof module!=='undefined')module.exports=fileToolSchema

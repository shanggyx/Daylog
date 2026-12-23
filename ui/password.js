'use strict'
function passwordStrength(value,username=''){
  const s=String(value||'').trim(),normal=s.normalize('NFKC').toLowerCase()
  const classes=[/[A-Z]/,/[a-z]/,/\d/,/[^\sa-zA-Z0-9]/].filter(r=>r.test(s)).length
  const name=username.normalize('NFKC').toLowerCase().trim()
  const weak=s.length<12||s.length>128||new Set(normal).size<7||/^(.{1,12})\1+$/.test(normal)||
    /password|qwerty|123456|abcdef|letmein|iloveyou|admin123|daylog|111111/.test(normal)||
    (name.length>=3&&normal.includes(name))||classes<3&&!(s.length>=16&&classes>=2)&&!(s.length>=20&&s.split(/\s+/).length>=4)
  return weak?0:s.length>=16&&classes>=3?2:1
}
if(typeof module!=='undefined')module.exports={passwordStrength}

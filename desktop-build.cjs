'use strict'
// Preserve the installed bootstrap and installer runtime fingerprint for in-app updates.
const path=require('node:path')
const appOnly=process.argv.includes('--app-only')
const dir=path.join(__dirname,'dist','Daylog')
require('./build.cjs')(dir,appOnly)
if(!appOnly)require('./installer.cjs').brand(dir,true).catch(err=>{console.error(err);process.exitCode=1})

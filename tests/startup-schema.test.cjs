'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {DatabaseSync}=require('node:sqlite')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {randomBytes}=require('node:crypto')
const {Accounts}=require('../lib/accounts.cjs')
const {connect}=require('../lib/vault.cjs')

function fresh(t){
  const parent=fs.realpathSync.native(os.tmpdir())
  const dir=fs.mkdtempSync(path.join(parent,'daylog-txn-'))
  t.after(()=>{
    assert.equal(path.dirname(dir),parent)
    assert.equal(fs.realpathSync.native(dir),dir)
    fs.rmSync(dir,{recursive:true})
  })
  return dir
}
function inspect(file,fn){
  const db=new DatabaseSync(file)
  try{return fn(db)}finally{db.close()}
}
test('incomplete account setup rolls back as a unit and does not leave a writer lock', t=>{
  const home=fresh(t),file=path.join(home,'daylog.sqlite')
  inspect(file,db=>db.exec('CREATE TABLE prior(v); INSERT INTO prior VALUES(57); CREATE INDEX reopen ON prior(v)'))
  assert.throws(()=>new Accounts(home),/reopen/i)
  inspect(file,db=>{
    assert.deepEqual(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(x=>x.name),['prior'])
    assert.equal(db.prepare('SELECT v FROM prior').get().v,57)
    db.exec('DROP INDEX reopen')
  })
  const acc=new Accounts(home)
  try{
    assert.equal(acc.configured,false)
    assert.equal(acc.db.isTransaction,false)
    // Existing databases must not compete for a write lock during startup.
    acc.db.exec('BEGIN IMMEDIATE')
    const other=new Accounts(home)
    try{assert.equal(other.db.isTransaction,false)}finally{other.db.close()}
    acc.db.exec('ROLLBACK')
  }finally{acc.db.close()}
})
test('workspace setup is atomic, keeps full durability and reopens without schema writes', t=>{
  const dir=fresh(t),file=path.join(dir,'new.sqlite'),key=randomBytes(32)
  inspect(file,db=>db.exec('CREATE TABLE inventory(x)'))
  assert.throws(()=>connect(file,key,'create'),/inventory/i)
  inspect(file,db=>{
    assert.deepEqual(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(x=>x.name),['inventory'])
    db.exec('DROP TABLE inventory')
  })
  for(const role of ['create','worker','tasks']){
    const db=connect(file,key,role)
    try{
      assert.equal(db.isTransaction,false)
      assert.equal(db.prepare('PRAGMA synchronous').get().synchronous,2)
      assert.equal(db.prepare('SELECT count(*) AS n FROM marker').get().n,1)
      assert.equal(db.prepare('PRAGMA quick_check').get().quick_check,'ok')
    }finally{db.close()}
  }
})

"use strict";
const assert=require("node:assert/strict");
const path=require("node:path");
// Metadata-only inspection: no database initialize(), connection or secrets.
const inspect = async (buildRoot) => {
  Object.assign(process.env, {
    NODE_ENV:"test", DB_HOST:"127.0.0.1", DB_PORT:"43357",
    DB_NAME:"cto_security_test", DB_USER:"fixture", DB_PASSWORD:"fixture",
    DB_SYNCHRONIZE:"false",
  });
  const { dataSource } = require(path.resolve(buildRoot,"src/database/data-source.js"));
  assert.equal(dataSource.isInitialized,false);
  await dataSource.buildMetadatas();
  const driver=dataSource.driver;
  const sortByName=rows=>rows.sort((a,b)=>a.name.localeCompare(b.name));
  const names=columns=>columns.map(c=>c.databaseName);
  return sortByName(dataSource.entityMetadatas.map(e=>({
    name:e.tableName,
    columns:sortByName(e.columns.map(c=>({
      name:c.databaseName, type:driver.normalizeType(c), length:driver.getColumnLength(c)||"",
      default:driver.normalizeDefault(c)??null,
      precision:c.precision??null, scale:c.scale??null,
      nullable:c.isNullable, primary:c.isPrimary, generated:c.isGenerated,
      generationStrategy:c.generationStrategy??null, unsigned:c.unsigned??false,
      unique:driver.normalizeIsUnique(c), select:c.isSelect,
      charset:c.charset??null,collation:c.collation??null, enum:c.enum??null,
    }))),
    indices:sortByName(e.indices.map(i=>({ name:i.name,columns:names(i.columns),unique:i.isUnique,where:i.where??null }))),
    uniques:sortByName(e.uniques.map(i=>({ name:i.name,columns:names(i.columns) }))),
    foreignKeys:sortByName(e.foreignKeys.map(f=>({name:f.name,columns:names(f.columns),
      referencedTable:f.referencedEntityMetadata.tableName,referencedColumns:names(f.referencedColumns),
      onDelete:f.onDelete??null,onUpdate:f.onUpdate??null}))),
  })));
};
(async()=>{
  const root=process.argv[2]||path.resolve(__dirname,"../build");
  const actual=await inspect(root);
  if(process.argv[3]==="--capture"){process.stdout.write(JSON.stringify(actual,null,2)+"\n");return;}
  const expected=require("./cto15-schema-baseline.json");
  assert.deepEqual(actual,expected,"CTO14 SQL metadata changed; no deployment allowed");
  console.log("CTO15 SQL metadata identical: "+actual.length+" tables, "+actual.reduce((n,t)=>n+t.columns.length,0)+" columns, relations and indices unchanged.");
})().catch(err=>{console.error(err.message);process.exitCode=1;});
